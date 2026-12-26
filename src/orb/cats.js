// 球里有什么：数据从哪读，八类各列什么、每件能点什么。样子和转动在 page.js。
// 一件 = { id, face, lead, tail, top[], state, call, text, more, acts[], load(it) 停到它才现读一句, level() 再往里一层, go() 全文／说话／填表 }
window.OrbCats = ui => {
  const api = window.mass, { refresh, toast } = ui;
  const call = async p => { const r = await p; if (!r.ok) throw new Error(r.error); return r.value; };
  const first = t => String(t || '').split('\n').map(x => x.replace(/^[#>\-*\s]+/, '').replace(/[*`]/g, '').trim()).find(Boolean) || '';
  const span = ms => { const m = Math.max(0, ms / 60e3); return m < 1 ? '刚刚' : m < 60 ? `${Math.floor(m)} 分钟` : m < 1440 ? `${Math.floor(m / 60)} 小时` : `${Math.floor(m / 1440)} 天`; };
  const ago = t => span(Date.now() - new Date(t)), did = t => (Date.now() - new Date(t) < 6e4 ? '刚开始' : `做了 ${ago(t)}`);
  const day = d => `${+d.slice(5, 7)}月${+d.slice(8)}日`, act = (t, fn, main) => ({ t, fn, main });

  // ---------------------------------------------------------------- 数据
  const D = { now: { open: [], loose: [], stops: [], away: [], busy: {} }, inbox: [], cal: null, projects: [], team: { bots: [], quota: {} }, rel: null, box: null, repos: null, ais: null, plan: null };
  const face = name => { const b = D.team.bots.find(x => x.name === name || x.id === name); return b ? b.look ?? 0 : null; };
  const needsMe = r => (r.status === 'ask' && !r.via) || (r.status !== 'running' && !r.seen);
  const asks = () => D.inbox.filter(r => r.type !== 'brain' && needsMe(r) && !['waiting', 'remote'].includes(r.status));
  const mine = () => { const a = asks(); return D.now.open.filter(w => w.waiting === '你' && !w.idle && w.s?.state !== 'doing' && !a.some(r => r.work?.id === w.id)); };
  const count = () => asks().length + mine().length;
  const working = () => [...new Set([...Object.keys(D.now.busy), ...D.now.away.filter(j => j.state === 'running').map(j => j.bot)])].map(face).filter(f => f !== null);
  /** 收着的时候只读这两样，够写数字、摆头像 */
  async function light() { const [now, inbox] = await Promise.all([call(api.now()), call(api.inbox())]); Object.assign(D, { now, inbox }); }
  async function full() {
    const iso = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const [, cal, projects, team, rel] = await Promise.all([light(), call(api.calendar(iso(-1), iso(75))), call(api.projects()), call(api.team()), call(api.release('view', {}))]);
    Object.assign(D, { cal, projects, team, rel });
  }
  const team = async () => { D.team = await call(api.team()); };
  const details = new Map();
  const detail = w => { if (!details.has(w.id)) details.set(w.id, call(api.work(w.projectId, w.id))); return details.get(w.id); };
  // 工具、仓库点到才读。作废了先接着显示旧的，读到新的再换：装插件时一直在报进度，清空了列表就一闪一闪地没
  const LAZY = { toolbox: ['box', () => api.toolbox('view', {})], repos: ['repos', () => api.repos('list', {})], ais: ['ais', () => api.ais('view')], plan: ['plan', () => api.plan('view')] }, old = new Set(Object.keys(LAZY));
  const fresh = async type => { if (!old.has(type)) return; old.delete(type); const [key, read] = LAZY[type]; try { D[key] = await call(read()); } catch (e) { old.add(type); throw e; } };
  const stale = type => { details.clear(); if (LAZY[type]) old.add(type); if (['changed', 'synced'].includes(type)) old.add('plan'); if (['features', 'synced', 'toolbox'].includes(type)) old.add('ais'); };

  // ---------------------------------------------------------------- 在做的：现在做到哪、多久了、插一句、停
  /** 正在跑的那一次：在这台的是运行，在另一台的是单子 */
  function runOf(key) {
    const here = [...D.now.stops, ...D.now.loose].find(r => r.id === key), away = D.now.away.find(j => j.id === key);
    if (!here && !away) return null;
    const read = async () => { const r = here ? (await call(api.runTrace(here.botId, here.id))).steps : await call(api.jobTrace(away.id)); return (r || []).map(s => ({ text: s.text, who: s.who, sub: (s.child?.steps || []).map(k => k.text) })); };
    return { id: key, bot: here?.botName || away.bot, at: here?.startedAt || away.at, queued: away?.state === 'queued', read, stop: () => call(here ? api.stopTask(here.id) : api.jobAct(away.id, 'stop')), say: t => call(api.sayTask(key, t)) };
  }
  const usual = u => { const m = x => Math.max(1, Math.round(x / 60e3)); return u.hi < 90 * 60e3 ? (m(u.lo) === m(u.hi) ? `平常 ${m(u.lo)} 分钟` : `平常 ${m(u.lo)}～${m(u.hi)} 分钟`) : `平常 ${Math.max(1, Math.round(u.lo / 36e5))}～${Math.round(u.hi / 36e5)} 小时`; };
  const lastStep = async run => { const s = (await run.read()).at(-1); return s ? first(s.text) : ''; };
  /** after：这次跑完了，这一页换成什么 */
  const livePage = (title, run, big, after) => ({ live: () => !!runOf(run.id), after, title, sub: `${run.bot} ${run.queued ? '在排队' : did(run.at)}`, steps: run.read, big, ask: '插一句', send: async t => { await run.say(t); toast('送过去了'); }, stay: true, acts: [act('停', async () => { await run.stop(); toast('停了'); })] });

  // ---------------------------------------------------------------- 一件事
  const STATE = { check: '待检查', broke: '断了', ask: '问你', you: '轮到你', redo: '要重做', doing: '在做', todo: '没开始' };
  function workItem(w) {
    const s = w.s, state = s?.state, step = fn => async () => { const v = (await detail(w)).v; details.delete(w.id); return fn(v.now); };
    const run = state === 'doing' && s.key ? runOf(s.key) : null, base = { id: `w:${w.id}`, face: face(s?.who), text: w.title, call: w.waiting === '你', ring: state === 'doing' ? 'work' : '' }, big = { project: w.projectId, work: w.id };
    if (run) return {
      ...base, top: [run.bot, run.queued ? '在排队' : did(run.at), !run.queued && s.usual ? (Date.now() - new Date(run.at) > s.usual.late ? '比平常久' : usual(s.usual)) : ''], state: s.of > 1 ? `${s.n} / ${s.of}` : '', more: s.text === w.title ? '' : s.text, fresh: true,
      load: async it => { it.more = await lastStep(run) || it.more; }, acts: [act('停', run.stop)], go: async () => livePage(w.title, run, big, () => { const x = D.now.open.find(y => y.id === w.id); return x && workItem(x).go(); }),
    };
    const over = !s || state === 'done';   // 每一步都过了，就差整件收掉
    return {
      ...base, top: [s?.who || w.projectName, s?.who && w.projectName, w.lastEventAt && ago(w.lastEventAt)], state: STATE[state] || (over && w.waiting === '你' ? '都做完了' : ''),
      load: async it => { it.more = first((await detail(w)).v.now?.out); },
      acts: w.waiting !== '你' ? [] : state === 'check' ? [act('没问题', step(x => call(api.stepPlan(w.id, { op: 'ok', ids: [x.id] }))), true), act('重做', step(x => call(api.stepGo(w.id, x.id))))] : state === 'you' ? [act('做好了', step(x => call(api.stepPlan(w.id, { op: 'ok', ids: [x.id] }))), true)] : ['broke', 'redo'].includes(state) ? [act('重派', step(x => call(api.stepGo(w.id, x.id))), true)] : !over ? [] : D.projects.find(p => p.id === w.projectId)?.room === 'editorial' ? [act('去看稿子', () => { ui.big(big); return 'stay'; }, true)] : [act('收掉', () => call(api.doneWork(w.projectId, w.id, { who: '你' })), true)],
      go: async () => {
        const x = await detail(w), n = x.v.now, piece = D.projects.find(p => p.id === w.projectId)?.room === 'editorial' ? await call(api.piece(w.projectId, w.id)).catch(() => null) : null;
        const page = { title: w.title, sub: [w.projectName, n && `${n.who || '没定人'} ${STATE[n.state] || ''}`].filter(Boolean).join('，'), text: n?.out || n?.text || first(x.events[0]?.text) || '还没有内容', big, ask: '说一句，或者改要求', send: t => call(api.roomSay(w.projectId, w.id, t)) };
        if (!piece?.piece || !piece.text) return page;
        return { ...page, title: piece.title || w.title, text: piece.text, acts: [act('复制正文', async () => { await navigator.clipboard.writeText(piece.text); toast('复制了'); }, true), ...(piece.hasMedia ? [act('素材文件夹', () => call(api.showPath(piece.media)))] : [])] };
      },
    };
  }
  const runItem = r => {
    const label = o => (typeof o === 'string' ? o : o.label), ask = r.status === 'ask';
    return {
      id: `r:${r.id}`, face: face(r.botName), top: [r.botName, r.work?.projectName, ago(r.updatedAt)], state: ask ? '问你' : r.status === 'failed' ? '出错了' : '交回了', call: true, text: first(ask ? r.question : r.work?.title || r.title || r.text), more: ask ? '' : first(r.text),
      acts: ask ? (r.options || []).slice(0, 3).map((o, i) => act(label(o), () => call(api.reply(r.botId, r.id, label(o))), !i)) : [act('知道了', () => call(api.seen(r.botId, r.id)), true)],
      go: async () => ({ title: first(r.work?.title || r.title || (ask ? r.question : r.text)), sub: r.botName, text: ask ? r.question : r.text, ...(ask ? { ask: '回答', send: t => call(api.reply(r.botId, r.id, t)) } : {}) }),
    };
  };
  const doingItem = r => { const run = runOf(r.id); return { id: `d:${r.id}`, face: face(r.botName), ring: 'work', top: [r.botName, did(r.startedAt)], text: r.title || '在做', more: '', fresh: true, load: async it => { it.more = await lastStep(run); }, acts: [act('停', run.stop)], go: async () => livePage(r.title || '在做', run, null, () => { const x = D.inbox.find(y => y.id === r.id); return x && x.type !== 'brain' && runItem(x).go(); }) }; };

  // ---------------------------------------------------------------- 日历
  const today = () => D.cal?.date || '', days = d => Math.round((Date.parse(d) - Date.parse(today())) / 864e5), gap = d => { const n = days(d); return n < 0 ? `过了 ${-n} 天` : n === 0 ? '今天' : n === 1 ? '明天' : `${n} 天后`; };
  const wait = () => (D.cal?.items || []).filter(i => i.state !== 'done' && i.date >= today()).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  /** 「1-8」「1月8日」「明天」→ 2027-01-08；没写年的取最近的将来 */
  function when(t) {
    const now = today(), add = n => new Date(Date.parse(now) + n * 864e5).toISOString().slice(0, 10), word = { 今天: 0, 明天: 1, 后天: 2 }[t]; if (word !== undefined) return add(word);
    const m = /^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?$/.exec(t); if (!m) throw new Error('日子写成 1-8、1月8日 或者 明天');
    const make = y => `${y}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, d = make(m[1] || now.slice(0, 4)); return m[1] || d >= now ? d : make(+now.slice(0, 4) + 1);
  }
  const calForm = i => ({ title: i ? i.title : '记一条', form: [{ k: 'title', label: '什么事', value: i?.title || '' }, { k: 'date', label: '哪天', value: i ? day(i.date) : '', hint: '1-8、明天' }, { k: 'time', label: '几点', value: i?.time || '', hint: '可以不写' }], done: '记下', submit: async v => { await call(api.saveCalendar({ ...(i ? { id: i.id } : {}), title: v.title, date: when(v.date), time: v.time })); toast('记下了'); } });
  const calItem = i => ({
    id: `c:${i.id}`, lead: day(i.date), big: { n: +i.date.slice(8), a: `${+i.date.slice(5, 7)}月 周${'日一二三四五六'[new Date(`${i.date}T00:00Z`).getUTCDay()]}${i.time ? ` ${i.time}` : ''}`, b: gap(i.date), call: days(i.date) <= 3 }, top: [], state: gap(i.date), text: i.title, more: first(i.note),
    acts: [act('办完了', () => call(api.saveCalendar({ id: i.id, done: true })), true)], go: async () => ({ title: i.title, sub: [i.projectName, `${day(i.date)}${i.time ? ` ${i.time}` : ''}`, gap(i.date)].filter(Boolean).join('，'), text: i.note || '没有备注', acts: [act('改', () => { ui.open(calForm(i)); return 'stay'; })] }),
  });

  // ---------------------------------------------------------------- 发行：等你定的、要跟进的、激活码
  function keyForm(k, v = {}) {
    return { title: `给一个《${k.gameName}》`, sub: [k.edition, k.color && `${k.color}码`, `剩 ${k.left}`].filter(Boolean).join('，') + (k.color === '黄' ? '，不能卖' : ''), form: [{ k: 'to', label: '给谁', value: v.to || '' }, { k: 'note', label: '备注', value: v.note || '', hint: '可以不写' }], done: v.again ? '再给一个' : '取出来', submit: async x => {
      try { const id = await call(api.release('give', { kind: k.id, game: k.game, edition: k.edition, to: x.to, note: x.note, count: 1, again: v.again && x.to === v.to })); await navigator.clipboard.writeText((await call(api.release('codes', { id }))).join('\n')); toast('复制了，去粘给对方'); }
      catch (e) { if (!/已经拿过/.test(e.message)) throw e; toast(e.message.split('。')[0]); ui.swap(keyForm(k, { ...x, again: true })); return 'stay'; }
    } };
  }
  const keysLevel = () => ({ name: '激活码', none: '还没有激活码', source: () => (D.rel?.kinds || []).map(k => ({ id: `g:${k.id}`, tail: k.left, big: { n: k.left, a: '还剩', b: `一共 ${k.total}` }, top: [k.edition, k.color && `${k.color}码`], text: k.gameName, acts: k.left && k.color !== '红' ? [act('给一个', () => { ui.open(keyForm(k)); return 'stay'; }, true)] : [] })) });
  function relItems() {
    const r = D.rel; if (!r) return [];
    return [...r.advice.filter(x => x.status === '等你定').map(x => { const set = status => () => call(api.release('decide', { id: x.id, status }));
      return { id: `a:${x.id}`, face: face(x.by), top: [x.game, x.cost], state: '等你定', call: true, text: x.title, more: first(x.why), acts: [act('做', set('做'), true), act('先放着', set('先放着')), act('不做', set('不做'))], go: async () => ({ title: x.title, sub: x.game, text: [`**为什么** ${x.why}`, `**怎么做** ${x.how}`, x.cost && `**要花** ${x.cost}`, x.risk && `**风险** ${x.risk}`].filter(Boolean).join('\n\n') }) }; }),
      { id: 'keys', tail: r.left, big: { n: r.left, a: '还剩', b: r.due.length ? `${r.due.length} 个要跟进` : '', call: true }, top: [], text: '激活码', level: keysLevel }];
  }

  // ---------------------------------------------------------------- 项目、代码仓库
  const ROOMS = new Set(['code', 'art', 'plan', 'test', 'legacy', 'intern', 'publishing']);
  // 还没派出去的待办：等你的在前，再按先后
  const PRI = { P0: 0, P1: 1 }, todosOf = p => { const ids = D.plan?.projects.find(x => x.id === p.id)?.ids || []; return (D.plan?.rows || []).filter(r => ids.includes(r.project) && (r.state === '待办' || r.state === '进行中')).sort((a, b) => !!b.need - !!a.need || (PRI[a.priority] ?? 2) - (PRI[b.priority] ?? 2) || b.updatedAt.localeCompare(a.updatedAt)); };
  const todoItem = r => ({
    id: `td:${r.id}`, ico: 0xE73A, top: [r.group, r.state === '进行中' && '在做', ago(r.updatedAt)], state: r.need ? `等你${r.need}` : r.priority === 'P0' ? '先做' : '', call: !!r.need, text: r.title, more: '',
    load: async it => { const x = await call(api.plan('item', { id: r.id })); it.more = first(x.log.at(-1)?.text || x.body); },
    acts: [act('做完了', async () => { await call(api.plan('log', { id: r.id, status: '完成', text: '' })); stale('plan'); }, r.need === '验收')],
    go: async () => { const x = await call(api.plan('item', { id: r.id })); return { title: r.title, sub: [r.projectName, r.group, r.type].filter(Boolean).join('，'), text: [x.body, ...x.log.slice(-5).reverse().map(e => `**${e.at.slice(5, 10)} ${e.who}** ${e.text}`)].filter(Boolean).join('\n\n') || '没写说明', big: { page: 'todo', id: r.id, project: '' }, ask: '记一句', send: async t => { await call(api.plan('log', { id: r.id, text: t })); toast('记下了'); stale('plan'); } }; },
  });
  const projItem = p => {
    const last = (D.cal?.posts || []).filter(x => x.project === p.id).sort((a, b) => b.date.localeCompare(a.date))[0], wn = mine().filter(w => w.projectId === p.id).length;
    return { id: `p:${p.id}`, tail: p.open || '', ...(p.open ? { big: { n: p.open, a: '件没做完', b: wn ? `${wn} 件等你` : '', call: true } } : { ico: 0xE73E }), top: [p.open ? '' : '都做完了'], state: wn ? `${wn} 件等你` : '', call: !!wn, text: p.name, more: last ? `${day(last.date)} 发了 ${last.platform || last.name}` : '', level: () => ({ name: p.name, none: '没有没做完的', load: () => fresh('plan'), source: () => { const on = D.now.open.filter(w => w.projectId === p.id).sort((a, b) => a.idle - b.idle), ids = new Set(on.map(w => w.id)); return [...on.map(workItem), ...todosOf(p).filter(r => !ids.has(r.id)).map(todoItem)]; } }) };
  };
  const repoItem = r => {
    const n = r.shipping?.on ? r.shipping.text : r.error ? '读不出来' : [r.count && `${r.count} 个没提交`, r.behind && `${r.behind} 个没拉`, r.ahead && r.remote && `${r.ahead} 个没推`].filter(Boolean).join('，') || (r.remote ? '都同步了' : '只在这台电脑上'), run = (op, a) => async () => { const v = await call(api.repos(op, { path: r.path, ...a })); stale('repos'); if (v?.clash) throw new Error('两边都改了，去大窗口里选用哪边'); };
    return { id: `g:${r.path}`, ico: 0xE943, top: [r.branch, r.auto && '自动提交'], state: n, text: r.name, more: r.error || r.blocked || r.shipping?.fail || r.fail || '', acts: r.error || r.blocked || r.shipping?.on ? [] : [...(r.behind ? [act('拉', run('pull'), true)] : []), ...(!r.count && r.ahead && r.remote ? [act('推', run('push'), !r.behind)] : []), ...(r.count ? [act('去提交', () => { ui.big({ page: 'git' }); return 'stay'; })] : r.ship && !r.behind ? [act('去发版', () => { ui.big({ page: 'git' }); return 'stay'; })] : [])] };
  };
  const reposLevel = () => ({ name: '代码仓库', none: '还没有加代码仓库', source: () => [...(D.repos || []).map(repoItem), { id: 'g:+', top: [], ico: 0xE710, text: '加一个文件夹', acts: [act('选文件夹', async () => { const n = await call(api.repos('add', {})); stale('repos'); await ui.show(); if (n === 0) toast('那里没有新的仓库'); })] }], load: () => fresh('repos') });

  // ---------------------------------------------------------------- 工具、记忆、和一个 bot 说话
  const toolItem = x => ({ id: `t:${x.id}`, ico: 0xE90F, top: [x.status, x.use], text: x.name, more: x.summary, acts: x.url ? [act('打开网页', () => call(api.toolbox('open', { url: x.url })))] : [], go: async () => ({ title: x.name, sub: x.use || x.license, text: [x.summary, x.why && `**为什么记** ${x.why}`, x.verdict && `**用下来** ${x.verdict}`, x.notes].filter(Boolean).join('\n\n') }) });
  // 自己的插件：能用没有、装、打开文件夹；怎么用点进去看
  const plugItem = p => {
    const o = p.own, busy = o?.job?.busy, ok = o ? o.state === '好了' : p.here, op = (name, a) => async () => { await call(api.toolbox(name, a)); stale('toolbox'); };
    return { id: `pl:${p.id}`, ico: 0xE90F, top: [p.group], state: busy ? '在装' : ok ? '' : o?.state === '要升级' ? '要升级' : '这台没装', text: p.name, more: o?.job?.error || p.what,
      acts: [...(!busy && !ok && o?.setup ? [act(o.state === '要升级' ? '升级' : '安装', op('install', { id: p.id }), true)] : []), ...(p.here ? [act('打开文件夹', () => call(api.toolbox('open', { plugin: p.id })))] : [])],
      go: async () => ({ title: p.name, sub: ok ? '这台电脑能用' : busy ? o.job.step : o?.state || '这台电脑没装', text: [p.what, p.how && `**怎么用** ${p.how}`, p.path && `**文件夹** ${p.path}`].filter(Boolean).join('\n\n'), big: { page: 'box', tab: 'plugins' } }) };
  };
  // 手上的 AI：能干什么、还剩多少、谁在用；登录、填 key、加一家去大窗口
  const BY = { codex: api.loginCodex, claude: api.loginClaude, agy: api.loginAgy };
  const aiItem = e => {
    const q = e.tone === 'ok' && e.quota?.tight, who = [...new Set([...e.bots, ...e.spare])].join('、'), big = { page: 'ai', id: e.id };
    const acts = e.login?.active ? [act('打开登录页', () => call(api.loginOpen(e.id)), true)] : BY[e.id] && e.installed && !e.loggedIn && !e.busy ? [act('登录', () => call(BY[e.id]()), true)] : [];
    return { id: `ai:${e.id}`, ...(q ? { ring: q.left < 15 ? 'low' : 'left', left: q.left, big: { n: q.left, a: '%', b: q.label } } : { ico: 0xE945 }), top: [e.can.join(' ')], state: e.tone === 'off' && e.elsewhere.length ? `${e.elsewhere[0]} 能用` : e.state, call: e.tone === 'bad', text: e.name, more: who || e.fact || e.note || '',
      acts: [...acts, ...(e.url && !['own', 'mcp'].includes(e.way) ? [act('打开网页', () => call(api.ais('open', { id: e.id })))] : [])], go: async () => ui.big(big) };
  };
  const aiLevel = () => ({ name: 'AI', load: () => fresh('ais'), source: () => [...(D.ais?.items || []).map(aiItem), { id: 'ai:+', top: [], ico: 0xE710, text: '加一家', go: async () => ui.big({ page: 'ai' }) }] });
  const brains = () => D.inbox.filter(r => r.type === 'brain');
  async function talk(b) {
    const read = async () => { const v = await call(api.open(b.id)); return v.messages.filter(m => ['user', 'assistant', 'remote'].includes(m.kind) && m.text).slice(-12).map(m => (m.kind === 'user' || m.role === 'user' ? { me: m.text } : { it: m.text })); };
    return { title: b.name, sub: b.here ? b.model.split('/').pop() : `在 ${b.device} 上`, talk: await read(), again: read, bot: b.id, busy: !!D.now.busy[b.id], ask: '说一句', send: t => call(api.send(b.id, t, [], [])), stay: true };
  }

  const CATS = [
    { key: 'now', ico: 0xE945, name: '现在', n: count, call: true, none: '没有要你处理的', items: () => {
      const m = mine(), busy = D.now.open.filter(w => w.s?.state === 'doing' && !m.includes(w)), asked = new Set(asks().map(r => r.work?.id)), rest = D.now.open.filter(w => !w.idle && !m.includes(w) && !busy.includes(w) && !asked.has(w.id)), on = new Set(busy.map(w => w.s.key));
      return [...asks().map(runItem), ...m.map(workItem), ...busy.map(workItem), ...D.now.loose.filter(r => !on.has(r.id)).map(doingItem), ...rest.map(workItem)];
    } },
    { key: 'cal', ico: 0xE787, badge: () => (D.cal && wait().length ? gap(wait()[0].date).replace(' 天后', '天') : ''), name: '日历', n: () => (D.cal && wait().length ? gap(wait()[0].date) : ''), items: () => [...wait().map(calItem), { id: 'c:+', top: [], text: '记一条', ico: 0xE710, acts: [act('写', () => { ui.open(calForm()); return 'stay'; })] }] },
    { key: 'proj', ico: 0xE8B7, name: '项目', n: () => '', items: () => [...D.projects.filter(p => !ROOMS.has(p.room)).map(projItem), { id: 'repos', top: [], ico: 0xE943, text: '代码仓库', more: '', level: reposLevel }] },
    { key: 'team', ico: 0xE716, badge: () => working().length, name: '团队', n: () => { const k = working().length; return k ? `${k} 个在做` : ''; }, none: '还没有 bot', items: () => D.team.bots.map(b => {
      const q = D.team.quota[b.id], left = q?.tight ? `${q.tight.label.replace('每', '')}还剩 ${q.tight.left}%` : '', doing = D.now.busy[b.id];
      return { id: `b:${b.id}`, face: b.look ?? 0, ...(doing ? { ring: 'work' } : q?.tight ? { ring: q.tight.left < 15 ? 'low' : 'left', left: q.tight.left } : {}), top: [b.model.split('/').pop(), left], text: b.name, more: doing ? `在做：${doing}` : b.here ? '空闲' : `在 ${b.device} 上`, go: () => talk(b) };
    }) },
    { key: 'say', ico: 0xE8BD, name: '说', n: () => '' },
    { key: 'box', ico: 0xE90F, name: '工具', n: () => '', none: '工具箱是空的', load: () => Promise.all([fresh('toolbox'), fresh('ais').catch(() => {})]), items: () => [...(D.ais ? [(n => ({ id: 'k:ais', tail: n, big: { n, a: '家能用', b: '' }, top: [], text: 'AI', more: D.ais.items.filter(e => e.tone === 'ok').slice(0, 3).map(e => e.name).join('、'), level: aiLevel }))(D.ais.items.filter(e => e.tone === 'ok').length)] : []), ...(D.box?.plugins?.length ? [{ id: 'k:plugins', tail: D.box.plugins.length, big: { n: D.box.plugins.length, a: '个', b: '' }, top: [], text: '我们的插件', more: D.box.plugins.slice(0, 3).map(x => x.name).join('、'), level: () => ({ name: '插件', source: () => (D.box?.plugins || []).map(plugItem), load: () => fresh('toolbox') }) }] : []), ...(D.box?.kinds || []).map(k => ({ k, l: D.box.items.filter(x => x.kind === k) })).filter(x => x.l.length).map(({ k, l }) => ({ id: `k:${k}`, tail: l.length, big: { n: l.length, a: '样', b: '' }, top: [], text: k, more: l.slice(0, 3).map(x => x.name).join('、'), level: () => ({ name: k, items: l.map(toolItem) }) }))] },
    { key: 'rel', ico: 0xE789, name: '发行', n: () => (D.rel?.advice || []).filter(x => x.status === '等你定').length || '', call: true, items: relItems },
    { key: 'brain', ico: 0xE82D, name: '记忆', n: () => brains().length || '', none: '没有待验收的', items: () => brains().map(r => ({
      id: `m:${r.id}`, top: [r.title, ago(r.updatedAt)], text: r.question, more: first(String(r.text).split('\n\n')[1]), acts: [act('通过', () => call(api.brainAccept(r.id)), true), act('不要', () => call(api.brainReject(r.id)))], go: async () => ({ title: r.question, sub: r.title, text: String(r.text).split('\n\n').slice(1).join('\n\n') }) })) },
  ];
  return { D, CATS, call, first, face, count, working, light, full, team, stale, when };
};
