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
  const D = { now: { open: [], loose: [], stops: [], away: [], busy: {} }, inbox: [], cal: null, projects: [], team: { bots: [], quota: {} }, rel: null, box: null, repos: null, ais: null, plan: null, brain: null, cards: [] };
  // 脸：bot 是一颗星球（数字），分工是一个图标（i 加编号）
  const lookOf = b => (b.hand ? `i${b.ico}` : b.look ?? 0), isHand = id => /^do-/.test(id || '');
  const face = name => { const b = D.team.bots.find(x => x.name === name || x.id === name); return b ? lookOf(b) : null; };
  const needsMe = r => (r.status === 'ask' && !r.via) || (r.status !== 'running' && !r.seen);
  const asks = () => D.inbox.filter(r => needsMe(r) && !['waiting', 'remote'].includes(r.status));
  const mine = () => { const a = asks(); return D.now.open.filter(w => w.waiting === '你' && !w.idle && w.s?.state !== 'doing' && !a.some(r => r.work?.id === w.id)); };
  const count = () => asks().length + mine().length;
  const working = () => [...new Set([...Object.keys(D.now.busy), ...D.now.away.filter(j => j.state === 'running').map(j => j.bot)].map(face))].filter(f => f !== null);
  /** 助理派到后台、还没做完的活 */
  const jobs = () => [...[...D.now.stops, ...D.now.loose].filter(r => r.kind).map(r => ({ id: r.id, kind: r.kind, title: first(D.now.open.find(w => w.id === r.work)?.title || r.title), at: r.startedAt, queued: r.queued, rest: r.rest })),
    ...D.now.away.filter(j => D.team.bots.some(b => b.hand && b.name === j.bot)).map(j => ({ id: j.id, kind: j.bot, title: first(D.now.open.find(w => w.id === j.work?.id)?.title || j.title), at: j.at, queued: j.state === 'queued' }))];
  /** 收着的时候只读这两样，够写数字、摆头像 */
  async function light() { const [now, inbox] = await Promise.all([call(api.now()), call(api.inbox())]); Object.assign(D, { now, inbox }); }
  async function full() {
    const iso = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const [, cal, projects, team, rel, cards] = await Promise.all([light(), call(api.calendar(iso(-1), iso(75))), call(api.projects()), call(api.team()), call(api.release('view', {})), call(api.cards()).catch(() => [])]);
    Object.assign(D, { cal, projects, team, rel, cards });
  }
  const team = async () => { D.team = await call(api.team()); };
  const details = new Map();
  const detail = w => { if (!details.has(w.id)) details.set(w.id, call(api.work(w.projectId, w.id))); return details.get(w.id); };
  // 工具、仓库点到才读。作废了先接着显示旧的，读到新的再换：装插件时一直在报进度，清空了列表就一闪一闪地没
  const LAZY = { skills: ['skills', () => api.skillList()], plug: ['plug', () => api.plug('view')], routines: ['routines', () => api.routines()], toolbox: ['box', () => api.toolbox('view', {})], repos: ['repos', () => api.repos('list', {})], ais: ['ais', () => api.ais('view')], plan: ['plan', () => api.plan('view')], brain: ['brain', () => api.brainBrowse({ status: '现行' })] }, old = new Set(Object.keys(LAZY));
  const fresh = async type => { if (!old.has(type)) return; old.delete(type); const [key, read] = LAZY[type]; try { D[key] = await call(read()); } catch (e) { old.add(type); throw e; } };
  const stale = type => { details.clear(); if (LAZY[type]) old.add(type); if (['changed', 'synced', 'calendar'].includes(type)) for (const k of ['plan', 'brain', 'skills', 'routines']) old.add(k); if (['features', 'synced', 'toolbox'].includes(type)) for (const k of ['ais', 'plug']) old.add(k); };

  // ---------------------------------------------------------------- 在做的：现在做到哪、多久了、插一句、停
  /** 正在跑的那一次：在这台的是运行，在另一台的是单子 */
  function runOf(key) {
    const here = [...D.now.stops, ...D.now.loose].find(r => r.id === key), away = D.now.away.find(j => j.id === key);
    if (!here && !away) return null;
    const read = async () => { const r = here ? (await call(api.runTrace(here.botId, here.id))).steps : await call(api.jobTrace(away.id)); return (r || []).map(s => ({ text: s.text, who: s.who, sub: (s.child?.steps || []).map(k => k.text) })); };
    return { id: key, bot: here?.botName || away.bot, at: here?.startedAt || away.at, queued: here ? !!here.queued : away.state === 'queued', rest: here?.rest || '', ai: here?.ai || '', read, stop: () => call(here ? api.stopTask(here.id) : api.jobAct(away.id, 'stop')), say: t => call(api.sayTask(key, t)) };
  }
  const how = r => (r.queued ? '在排队' : r.rest ? `等额度，${r.rest} 接着做` : did(r.at || r.startedAt));   // 排着、等额度恢复、做了多久
  const usual = u => { const m = x => Math.max(1, Math.round(x / 60e3)); return u.hi < 90 * 60e3 ? (m(u.lo) === m(u.hi) ? `平常 ${m(u.lo)} 分钟` : `平常 ${m(u.lo)}～${m(u.hi)} 分钟`) : `平常 ${Math.max(1, Math.round(u.lo / 36e5))}～${Math.round(u.hi / 36e5)} 小时`; };
  const lastStep = async run => { const s = (await run.read()).at(-1); return s ? first(s.text) : ''; };
  /** after：这次跑完了，这一页换成什么 */
  const livePage = (title, run, big, after, more = []) => ({ live: () => !!runOf(run.id), after, title, sub: [run.bot, run.ai, how(run)].filter(Boolean).join(' '), steps: run.read, big, ask: '插一句', send: async t => { await run.say(t); toast('送过去了'); }, stay: true, acts: [...more, act('停', async () => { await run.stop(); toast('停了'); })] });

  // ---------------------------------------------------------------- 一件事
  const STATE = { check: '待检查', broke: '断了', ask: '问你', you: '轮到你', redo: '要重做', doing: '在做', todo: '没开始' };
  const shut = (w, main) => act('收掉', async () => { const { left = [] } = await call(api.workLeft(w.id)).catch(() => ({})) || {}; await call(api.doneWork(w.projectId, w.id, { who: '你' })); toast(left.length ? `收掉了。还没标已发布：${left.join('、')}` : '收掉了'); }, main);   // 不做了、不用管了
  function workItem(w) {
    const s = w.s, state = s?.state, step = fn => async () => { const v = (await detail(w)).v; details.delete(w.id); return fn(v.now); };
    const run = state === 'doing' && s.key ? runOf(s.key) : null, base = { id: `w:${w.id}`, face: face(s?.who), text: w.title, call: w.waiting === '你', ring: state === 'doing' ? 'work' : '' }, big = { project: w.projectId, work: w.id };
    // 有稿子的，什么时候都能打开看：正在配图也一样（12-29 用户：「从哪里打开文章查看页」）
    const look = act('看稿子', async () => { await call(api.reader('open', { work: w.id })); ui.shut(); return 'stay'; }, w.piece !== '已通过' && !w.site), 
      toSite = w.site ? [act(w.site, async () => { await call(api.pieceToSite(w.projectId, w.id)); toast('在发了，网站上看得到了再告诉你'); }, true)] : [], kit = w.kit ? [act('素材', async () => { await call(api.tray('open', { work: w.id })); ui.shut(); return 'stay'; }, !w.draft)] : [], paper = w.draft ? [...toSite, look, ...kit] : kit;
    if (run) return {
      ...base, top: [run.bot, how(run), !run.queued && !run.rest && s.usual ? (Date.now() - new Date(run.at) > s.usual.late ? '比平常久' : usual(s.usual)) : ''], state: s.of > 1 ? `${s.n} / ${s.of}` : '', more: s.text === w.title ? '' : s.text, fresh: true,
      load: async it => { it.more = await lastStep(run) || it.more; }, acts: [...paper, act('停', run.stop)], go: async () => livePage(w.title, run, big, () => { const x = D.now.open.find(y => y.id === w.id); return x && workItem(x).go(); }, paper),
    };
    // 稿子等你审、等你说去配图：看过几遍都还在，点了才走
    const draft = w.waiting === '你' && (['待你审', '已通过'].includes(w.piece) || w.site && state === 'check') && [...(w.site ? toSite : w.piece === '已通过' ? [act('去配图', async () => { toast(`交给${await call(api.pieceToEditor(w.projectId, w.id))}了`); }, true)] : []), look, ...kit, shut(w)];
    const todo = state === 'you' && s.text && s.text !== w.title ? s.text : '';   // 轮到你做哪一步
    const over = !s || state === 'done';   // 每一步都过了，就差整件收掉
    return {
      ...base, top: [s?.who || w.projectName, s?.who && w.projectName, w.lastEventAt && ago(w.lastEventAt)], state: draft ? w.piece || '图配好了' : STATE[state] || (over && w.waiting === '你' ? '都做完了' : ''),
      more: todo, load: async it => { it.more = todo || first((await detail(w)).v.now?.out); },
      acts: draft || [...(over && w.waiting === '你' ? [] : paper), ...(w.waiting !== '你' ? [] : state === 'check' ? [act('没问题', step(x => call(api.stepPlan(w.id, { op: 'ok', ids: [x.id] }))), true), act('重做', step(x => call(api.stepGo(w.id, x.id))))] : state === 'you' ? w.kit && !w.draft ? [] : [act('做好了', step(x => call(api.stepPlan(w.id, { op: 'ok', ids: [x.id] }))), true)] : ['broke', 'redo'].includes(state) ? [act('重派', step(x => call(api.stepGo(w.id, x.id))), true)] : !over ? [] : w.draft ? [look] : [shut(w, true)]), ...(over && w.waiting === '你' || ['doing', 'ask'].includes(state) ? [] : [shut(w)])],
      go: async () => {
        const x = await detail(w), n = x.v.now, piece = D.projects.find(p => p.id === w.projectId)?.room === 'editorial' ? await call(api.piece(w.projectId, w.id)).catch(() => null) : null;
        const page = { title: w.title, sub: [w.projectName, n && `${n.who || '没定人'} ${STATE[n.state] || ''}`].filter(Boolean).join('，'), text: n?.out || n?.text || first(x.events[0]?.text) || '还没有内容', big, ask: '说一句，或者改要求', send: t => call(api.roomSay(w.projectId, w.id, t)) };
        if (!piece?.piece || !piece.text) return page;
        return { ...page, title: piece.title || w.title, text: piece.text, read: { work: w.id }, acts: [act('复制正文', async () => { await navigator.clipboard.writeText(piece.text); toast('复制了'); }), ...(piece.hasMedia ? [act('素材文件夹', () => call(api.showPath(piece.media)))] : [])] };
      },
    };
  }
  const runItem = r => {
    const label = o => (typeof o === 'string' ? o : o.label), ask = r.status === 'ask', piece = !ask && r.work && D.projects.find(p => p.id === r.work.project)?.room === 'editorial', seen = () => call(api.seen(r.botId, r.id));
    // 稿子、长的回话：拿到桌面上那一块看，看了就算知道了
    const read = async () => { await call(api.reader('open', { title: first(r.work?.title || r.title), sub: r.botName, text: r.text, work: r.work?.id })); await seen(); ui.shut(); return 'stay'; };
    return {
      id: `r:${r.id}`, face: face(r.botName), top: [r.botName, r.work?.projectName, ago(r.updatedAt)], state: ask ? '问你' : r.status === 'failed' ? '出错了' : r.type === 'talk' ? '回你了' : '交回了', call: true, text: first(ask ? r.question : r.type === 'talk' ? r.text : r.work?.title || r.title || r.text), more: ask || r.type === 'talk' ? '' : first(r.text),
      acts: ask ? (r.options || []).slice(0, 3).map((o, i) => act(label(o), () => call(api.reply(r.botId, r.id, label(o))), !i)) : piece || String(r.text || '').length > T.LONG ? [act(piece ? '看稿子' : '打开看', read, true), act('知道了', seen)] : [act('知道了', seen, true)],
      go: async () => T.page(botOf(r) || { id: r.botId, name: r.botName, model: '', here: true }, r.id),   // 就是那个 bot 的对话，停在这一条
    };
  };
  const doingItem = r => { const run = runOf(r.id); return { id: `d:${r.id}`, face: face(r.botName), ring: r.queued || r.rest ? '' : 'work', top: [r.botName, how(r)], text: r.title || '在做', more: '', fresh: true, load: async it => { it.more = await lastStep(run); }, acts: [act('停', run.stop)], go: async () => livePage(r.title || '在做', run, null, () => { const x = D.inbox.find(y => y.id === r.id); return x && runItem(x).go(); }) }; };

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

  // ---------------------------------------------------------------- 例行：到点做的、有动静就做的
  const WATCH = { page: 0xE774, github: 0xE943, folder: 0xE8B7 }, talkLead = say => { const b = lead(); if (!b) throw new Error('还没有助理'); const L = T.page(b); if (say) L.draft = say; return L; };
  const routineItem = r => {
    const op = (name, said) => async () => { const t = await call(api.routineAct(name, r.botId, r.id)); stale('routines'); await fresh('routines'); toast(said || String(t).split('。')[0]); };
    const state = r.off ? '停着' : r.doing ? '在做' : r.error ? '看不到了' : r.full ? '今天够多了' : r.next || '在盯';
    return { id: `rt:${r.id}`, ico: r.watch ? WATCH[r.watch] : 0xE823, top: [r.when, r.device && `在 ${r.device}`], state, text: r.name, more: r.error || (r.last ? `${r.last.status === 'done' ? '上次' : '上次没做成'}：${r.last.text}` : r.lastAt ? `上次 ${ago(r.lastAt)}` : '还没做过'),
      acts: [...(r.off ? [act('接着跑', op('on'), true)] : [...(r.doing || r.device ? [] : [act('试一次', op('try', '开始做了，结果在和助理的对话里'), true)]), act('停', op('off'))])],
      go: async () => ({ title: r.name, sub: [r.when, r.who, state].filter(Boolean).join('，'), text: [r.what, r.src && `**盯着** ${r.src}`, r.error && `**看不到** ${r.error}`, r.last && `**上次** ${r.last.text}`].filter(Boolean).join('\n\n'), acts: [act('改', () => { ui.open(talkLead(`把「${r.name}」改成`)); return 'stay'; }), act('删掉', op('remove'))] }) };
  };
  const routineLevel = () => ({ name: '例行', load: () => fresh('routines'), source: () => [...(D.routines || []).slice().sort((a, b) => a.off - b.off).map(routineItem), { id: 'rt:+', top: [], ico: 0xE710, text: '加一条', more: '跟助理说', go: async () => talkLead() }] });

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
  const ROOMS = new Set(['intern', 'publishing']);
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
    return { id: `p:${p.id}`, tail: p.open || '', ...(p.open ? { big: { n: p.open, a: '件没做完', b: wn ? `${wn} 件等你` : '', call: true } } : { ico: 0xE73E }), top: [p.open ? '' : '都做完了'], state: wn ? `${wn} 件等你` : '', call: !!wn, text: p.name, more: last ? `${day(last.date)} 发了 ${last.platform || last.name}` : '', acts: p.room !== 'dev' ? [] : [act(p.off ? '放回来' : '收起来', async () => { await call(api.offProject(p.id, !p.off)); D.projects = await call(api.projects()); toast(p.off ? '放回来了' : '收起来了'); }, !!p.off)], level: () => ({ name: p.name, none: '没有没做完的', load: () => fresh('plan'), source: () => { const on = D.now.open.filter(w => w.projectId === p.id).sort((a, b) => a.idle - b.idle), ids = new Set(on.map(w => w.id)); return [...on.map(workItem), ...todosOf(p).filter(r => !ids.has(r.id)).map(todoItem)]; } }) };
  };
  const offItem = () => { const l = D.projects.filter(p => p.off); return l.length ? [{ id: 'p:off', top: [], ico: 0xE7B8, text: '收起来的', more: l.map(p => p.name).join('、'), tail: l.length, level: () => ({ name: '收起来的', none: '没有收起来的', source: () => D.projects.filter(p => p.off).map(projItem) }) }] : []; };
  const repoItem = r => {
    const n = r.shipping?.on ? r.shipping.text : r.error ? '读不出来' : [r.count && `${r.count} 个没提交`, r.behind && `${r.behind} 个没拉`, r.ahead && r.remote && `${r.ahead} 个没推`].filter(Boolean).join('，') || (r.remote ? '都同步了' : '只在这台电脑上'), run = (op, a) => async () => { const v = await call(api.repos(op, { path: r.path, ...a })); stale('repos'); if (v?.clash) throw new Error('两边都改了，去大窗口里选用哪边'); };
    return { id: `g:${r.path}`, ico: 0xE943, top: [r.branch, r.auto && '自动提交'], state: n, text: r.name, more: r.error || r.blocked || r.shipping?.fail || r.fail || '', acts: r.error || r.blocked || r.shipping?.on ? [] : [...(r.behind ? [act('拉', run('pull'), true)] : []), ...(!r.count && r.ahead && r.remote ? [act('推', run('push'), !r.behind)] : []), ...(r.count ? [act('去提交', () => { ui.big({ page: 'git' }); return 'stay'; })] : r.ship && !r.behind ? [act('去发版', () => { ui.big({ page: 'git' }); return 'stay'; })] : [])] };
  };
  const reposLevel = () => ({ name: '代码仓库', none: '还没有加代码仓库', source: () => [...(D.repos || []).map(repoItem), { id: 'g:+', top: [], ico: 0xE710, text: '加一个文件夹', acts: [act('选文件夹', async () => { const n = await call(api.repos('add', {})); stale('repos'); await ui.show(); if (n === 0) toast('那里没有新的仓库'); })] }], load: () => fresh('repos') });

  // ---------------------------------------------------------------- 工具、记忆、和一个 bot 说话
  const toolItem = x => ({ id: `t:${x.id}`, ico: 0xE90F, top: [x.status, x.use], text: x.name, more: x.summary, acts: [...(x.url ? [act('打开网页', () => call(api.toolbox('open', { id: x.id })))] : []), act(x.off ? '放回来' : '收起来', async () => { await call(api.toolbox('save', { id: x.id, off: !x.off, ...(x.off && ['看到了', '不行'].includes(x.status) ? { status: '想试' } : {}) })); stale('toolbox'); toast(x.off ? '放回来了' : '收起来了'); })], go: async () => ({ title: x.name, sub: x.use || x.license, text: [x.summary, x.why && `**为什么记** ${x.why}`, x.verdict && `**用下来** ${x.verdict}`, x.notes].filter(Boolean).join('\n\n') }) });
  // 外面找来的：按用途分，不用的收在最后一格
  const boxLevel = () => ({ name: '工具箱', none: '工具箱是空的', load: () => fresh('toolbox'), source: () => {
    const all = D.box?.items || [], shelf = (id, name, pick) => { const l = all.filter(pick); return l.length ? [{ id, tail: l.length, big: { n: l.length, a: '样', b: '' }, top: [], text: name, more: l.slice(0, 3).map(x => x.name).join('、'), level: () => ({ name, none: '都拿走了', load: () => fresh('toolbox'), source: () => (D.box?.items || []).filter(pick).map(toolItem) }) }] : []; };
    return [...(D.box?.kinds || []).flatMap(k => shelf(`k:${k}`, k, x => !x.off && x.kind === k)), ...shelf('k:off', '收起来的', x => x.off)];
  } });
  const plugs = () => (D.box?.plugins || []).filter(p => p.group !== '环境' || p.own?.state !== '好了');   // Python、Godot 这些底子装好了就不摆
  // 自己的插件：能用没有、装、打开文件夹；怎么用点进去看
  const plugItem = p => {
    const o = p.own, busy = o?.job?.busy, ok = o ? o.state === '好了' : p.here, op = (name, a) => async () => { await call(api.toolbox(name, a)); stale('toolbox'); };
    return { id: `pl:${p.id}`, ico: 0xE90F, top: [p.group], state: busy ? '在装' : ok ? '' : o?.state === '要升级' ? '要升级' : '这台没装', text: p.name, more: o?.job?.error || p.what,
      acts: [...(!busy && !ok && o?.setup ? [act(o.state === '要升级' ? '升级' : '安装', op('install', { id: p.id }), true)] : []), ...(p.here ? [act('打开文件夹', () => call(api.toolbox('open', { plugin: p.id })))] : [])],
      go: async () => ({ title: p.name, sub: ok ? '这台电脑能用' : busy ? o.job.step : o?.state || '这台电脑没装', text: [p.what, p.how && `**怎么用** ${p.how}`, p.path && `**文件夹** ${p.path}`].filter(Boolean).join('\n\n'), big: { page: 'box', tab: 'plugins' } }) };
  };
  // 技能：点开看怎么做，打一句就照它做一次
  const skillItem = s => ({ id: `sk:${s.id}`, ico: 0xE8FD, top: [s.own ? '自己存的' : s.group], text: s.name, more: s.out || s.in,
    acts: s.own ? [act('去掉', async () => { await call(api.removeSkill(s.id)); stale('skills'); await fresh('skills'); toast('去掉了，回收站里还在'); })] : [],
    go: async () => ({ title: s.name, sub: s.own ? '自己存的' : s.group, text: await call(api.readSkill(s.id)), ask: '这次做什么', send: async t => { const L = talkLead(); L.first = `照技能「${s.name}」（${s.id}）做：${t}`; ui.open(L); }, stay: true }) });
  const skillLevel = () => ({ name: '技能', none: '还没有技能', load: () => fresh('skills'), source: () => [...(D.skills || [])].sort((a, b) => !!b.own - !!a.own).map(skillItem) });
  // 手上的 AI：能干什么、还剩多少、谁在用；登录、填 key、加一家去大窗口
  const BY = { codex: api.loginCodex, claude: api.loginClaude, agy: api.loginAgy };
  const aiItem = e => {
    const q = e.tone === 'ok' && e.quota?.tight, who = [...new Set([...e.bots, ...e.spare])].join('、'), big = { page: 'ai', id: e.id };
    const acts = e.login?.active ? [act('打开登录页', () => call(api.loginOpen(e.id)), true)] : BY[e.id] && e.installed && !e.loggedIn && !e.busy ? [act('登录', () => call(BY[e.id]()), true)] : [];
    return { id: `ai:${e.id}`, ...(q ? { ring: q.left < 15 ? 'low' : 'left', left: q.left, big: { n: q.left, a: '%', b: q.label } } : { ico: 0xE945 }), top: [e.can.join(' ')], state: e.tone === 'off' && e.elsewhere.length ? `${e.elsewhere[0]} 能用` : e.state, call: e.tone === 'bad', text: e.name, logo: { id: e.id, from: e.from, name: e.name }, more: who || e.fact || e.note || '',
      acts: [...acts, ...(e.url && !['own', 'mcp'].includes(e.way) ? [act('打开网页', () => call(api.ais('open', { id: e.id })))] : [])], go: async () => ui.big(big) };
  };
  /** 填稿子的 Chrome 插件：Chrome 只让用户自己装，地址和文件夹替他复制好 */
  const chromeItem = () => ({ id: 'k:chrome', ico: 0xE774, top: ['Chrome 插件'], state: D.plug.seen ? '装好了' : '没装', text: '填稿子', more: '公众号、小黑盒、小红书、X', go: async () => ({ title: '填稿子', sub: D.plug.seen ? `装好了，${D.plug.seen.version}` : '没装',
    text: D.plug.seen ? '打开公众号或小黑盒写文章的页，点 Chrome 右上角的 Mass 图标，选一篇。' : '1. 点「打开 Chrome」，在地址栏粘贴，回车\n2. 打开右上角的「开发者模式」\n3. 点「加载未打包的扩展程序」，在文件夹那一栏粘贴地址，选定',
    acts: [act('打开 Chrome', async () => { await call(api.plug('open')); toast('地址复制好了，粘贴到地址栏'); return 'stay'; }, !D.plug.seen), act('复制文件夹地址', async () => { await navigator.clipboard.writeText(D.plug.dir); toast('复制了'); return 'stay'; })] }) });
  const aiLevel = () => ({ name: 'AI', load: () => fresh('ais'), source: () => [...(D.ais?.items || []).map(aiItem), { id: 'ai:+', top: [], ico: 0xE710, text: '加一家', go: async () => ui.big({ page: 'ai' }) }] });
  // 记忆：新交的 Mass 自己审。这里只列牵涉你定过的规矩、非你定不可的，和最近记下的
  const cardItem = c => {
    const keep = c.entries.length > 1 && c.action === '核实' ? c.entries : [], one = c.entries[0], done = (t, how, id, main) => act(t, async () => { toast(await call(api.cardDecide(c.id, how, id || ''))); D.cards = await call(api.cards()); }, main);
    return { id: `m:${c.id}`, top: [c.kind, one.scope], call: true, text: c.why, more: keep.length ? keep.slice(0, 2).map((e, i) => `${'一二'[i]}、${e.title}`).join('；') : c.entries.map(e => e.title).join('；'),
      acts: [...(keep.length ? keep.slice(0, 2).map((e, i) => done(`留${'一二'[i]}`, 'keep', e.id)) : c.action === '核实' ? [done('还对', 'accept', '', true), done('废弃', 'retire')] : (c.action === '合并' || c.action === '改写') && !c.title ? [] : [done({ 废弃: '废弃', 合并: '合并', 改写: '照这样改' }[c.action], 'accept', '', true)]), done(keep.length ? '都留' : '不动', 'decline')],
      go: async () => ({ title: c.why, sub: c.kind, text: c.entries.map(e => `${e.title}\n${e.body || ''}`).join('\n\n') }) };
  };
  const madeItem = e => ({ id: `e:${e.id}`, top: [e.kind, e.scope, ago(e.createdAt)], text: e.title, more: first(e.body), acts: [act('不要', async () => { await call(api.brainReject(e.id)); stale('changed'); await fresh('brain'); toast('去掉了'); })], go: async () => ({ title: e.title, sub: `${e.kind}，${e.scope}`, text: e.body || '没有正文' }) });
  const madeLevel = () => ({ name: '最近记下的', load: () => fresh('brain'), source: () => [...(D.brain?.items || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 30).map(madeItem) });
  const T = window.OrbTalk({ api, call, D, first, live: r => { const run = runOf(r.id); return run ? livePage(first(r.work?.title || r.title) || '在做', run, null, () => null) : null; } });
  const lead = () => D.team.bots.find(b => b.lead);
  const botOf = r => (isHand(r.botId || r.forBot) && lead()) || D.team.bots.find(b => b.id === (r.botId || r.forBot)) || D.team.bots.find(b => b.name === r.botName);
  // 权限：每台电脑哪些文件夹不能碰、哪些事不再问（设置里那一块的同一份）
  const perm = async (op, a) => { D.perm = await call(api.perm(op, a)); };
  const permLevel = () => ({ name: '权限', load: () => perm('view'), source: () => [
    ...(D.perm || []).flatMap(d => [...d.never.map(f => ({ id: `pn:${d.id}:${f}`, ico: 0xE72E, top: [d.name], state: '不能碰', text: f, acts: [act('放开', () => perm('free', { device: d.id, key: f }))] })), ...d.always.map(g => ({ id: `pa:${d.id}:${g.kind}:${g.key}`, ico: 0xE73E, top: [d.name], state: '不再问', text: g.label, acts: [act('以后再问', () => perm('drop', { device: d.id, kind: g.kind, key: g.key }))] }))]),
    { id: 'pn:+', ico: 0xE710, top: [], text: '加一个不能碰的文件夹', acts: [act('选文件夹', async () => { const f = await call(api.chooseFolder()); if (f) await perm('never', { key: f }); await ui.show(); })] }] });

  // ---------------------------------------------------------------- 分工：每种活用哪个 AI，点开换
  const EFFORT = { low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '超强', persistent: '持续' };
  const engine = m => String(m || '').split('/')[0], short = m => { const id = Object.values(D.team.modelIds || {}).find(x => x?.[m])?.[m]; return id ? id.replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, '-$1.$2') : String(m || '').split('/').pop(); };
  const maker = e => D.ais?.items.find(x => x.id === e)?.name || D.state?.engines?.[e] || e;
  /** 在哪台跑得了：这台能就不写 */
  const where = m => (D.state?.runnable.includes(m) ? '' : (d => (d ? `在 ${d.name}` : '现在用不了'))((D.state?.devices || []).find(d => d.models?.includes(m))));
  const change = async (b, x, said) => { const r = await call(api.patchBots([b.id], x)); if (r.failed[0]) throw new Error(r.failed[0]); toast(r.notes?.[0] || said); await team(); };
  function pickLevel(id) {
    const me = () => D.team.bots.find(b => b.id === id), can = () => { const s = D.state || { models: [] }; return s.models.filter(m => !s.free.includes(engine(m)) && (!s.hiddenModels.includes(m) || m === me().model) && !(me().line === 'editorial-writer' && !/gemini/i.test(m))); };
    const model = m => { const b = me(), on = m === b.model, back = m === b.fallback; return { id: `m:${m}`, face: null, top: [maker(engine(m)), where(m)], state: on ? '在用' : back ? '候补' : '', text: short(m), acts: [...(on ? [] : [act('用它', () => change(b, { model: m }, `${b.name}换成 ${short(m)}`), true)]), ...(on || back || engine(m) === engine(b.model) ? [] : [act('当候补', () => change(b, { fallback: m }, `候补是 ${short(m)}`))])] }; };
    const effort = v => { const b = me(); return { id: `e:${v}`, top: ['思考强度'], state: (b.effort || '') === v ? '在用' : '', text: v ? EFFORT[v] || v : '默认', acts: (b.effort || '') === v ? [] : [act('用它', () => change(b, { effort: v }, '换好了'), true)] }; };
    return { name: me().name, load: async () => { const [s] = await Promise.all([call(api.state()), fresh('ais').catch(() => {})]); D.state = s; }, source: () => {
      const b = me(), l = can(), levels = D.state?.efforts?.[b.model] || [];
      return [{ id: 'p:on', face: lookOf(b), top: [maker(engine(b.model)), where(b.model)], state: '在用', text: short(b.model), more: b.duty }, ...(levels.length ? [{ id: 'p:effort', top: ['思考强度'], text: b.effort ? EFFORT[b.effort] || b.effort : '默认', more: '点开换一档', level: () => ({ name: '强度', source: () => ['', ...levels].map(effort) }) }] : []),
        { id: 'p:back', top: ['候补'], text: b.fallback ? short(b.fallback) : '没有候补', more: '用不了的时候换它', acts: b.fallback ? [act('去掉', () => change(b, { fallback: '' }, '去掉了'))] : [] },
        ...[...new Set(l.map(engine))].map(e => ({ e, of: l.filter(m => engine(m) === e) })).map(({ e, of }) => ({ id: `p:${e}`, tail: of.length, top: [`${of.length} 个`], text: maker(e), more: of.slice(0, 3).map(short).join('、'), level: () => ({ name: maker(e), source: () => can().filter(m => engine(m) === e).map(model) }) }))];
    } };
  }
  const botItem = b => {
    const q = D.team.quota[b.id], left = q?.tight ? `${q.tight.label.replace('每', '')}还剩 ${q.tight.left}%` : '', s = T.stateOf(b), going = b.hand ? jobs().filter(j => j.kind === b.name) : [], doing = b.hand ? going.length : s.k === 'work';
    return { id: `b:${b.id}`, face: lookOf(b), ...(doing ? { ring: 'work' } : q?.tight ? { ring: q.tight.left < 15 ? 'low' : 'left', left: q.tight.left } : {}), top: [short(b.model), b.hand && b.device ? `在 ${b.device}` : '', left], text: b.name,
      ...(b.hand ? { state: going.length ? `在做 ${going.length} 件` : '', more: going[0]?.title || b.duty, level: () => pickLevel(b.id) } : { state: T.WORD[s.k] || '', call: s.k === 'ask', more: s.text || (b.here ? '空闲' : `在 ${b.device}`), go: () => T.page(b) }) };
  };
  const split = () => D.team.bots.some(b => b.hand);

  const CATS = [
    { key: 'now', ico: 0xE945, name: '现在', n: count, call: true, none: '没有要你处理的', items: () => {
      // 只有等你的和真在做的。停着的、搁置的、等外面 agent 的不摆（12-27 用户：「怎么还有这么多东西要我确认的」），在各自项目里看得到
      const m = mine(), has = new Set([...asks(), ...m].map(x => x.work?.id || x.id)), runs = new Set([...D.now.stops.map(r => r.work), ...D.now.away.map(j => j.work?.id)]);
      const busy = D.now.open.filter(w => !has.has(w.id) && (w.s?.state === 'doing' || runs.has(w.id))), on = new Set(busy.map(w => w.s?.key));
      return [...asks().map(runItem), ...m.map(workItem), ...busy.map(workItem), ...D.now.loose.filter(r => !on.has(r.id)).map(doingItem)];
    } },
    { key: 'cal', ico: 0xE787, badge: () => (D.cal && wait().length ? gap(wait()[0].date).replace(' 天后', '天') : ''), name: '日历', n: () => (D.cal && wait().length ? gap(wait()[0].date) : ''), load: () => fresh('routines').catch(() => {}), items: () => [{ id: 'c:rt', tail: D.routines?.length || '', top: [], ico: 0xE823, text: '例行', more: (D.routines || []).filter(r => !r.off).slice(0, 3).map(r => r.name).join('、'), level: routineLevel }, ...wait().map((e, i) => ({ ...calItem(e), start: !i })), { id: 'c:+', top: [], text: '记一条', ico: 0xE710, acts: [act('写', () => { ui.open(calForm()); return 'stay'; })] }] },
    { key: 'proj', ico: 0xE8B7, name: '项目', n: () => '', items: () => [...D.projects.filter(p => !ROOMS.has(p.room) && !p.off).map(projItem), ...offItem(), { id: 'repos', top: [], ico: 0xE943, text: '代码仓库', more: '', level: reposLevel }] },
    { key: 'team', ico: 0xE716, badge: () => working().length, get name() { return split() ? '分工' : '团队'; }, n: () => { const k = working().length; return k ? `${k} 个在做` : ''; }, none: '还没有 bot', items: () => [...D.team.bots.filter(b => !b.paused).map(botItem),
      { id: 'perm', ico: 0xE72E, top: [], text: '权限', more: '不能碰的文件夹、不再问的事', level: permLevel }] },
    { key: 'say', ico: 0xE8BD, name: '说', n: () => '' },
    { key: 'box', ico: 0xE90F, name: '工具', n: () => '', none: '工具箱是空的', load: () => Promise.all([fresh('toolbox'), fresh('ais').catch(() => {}), fresh('skills').catch(() => {}), fresh('plug').catch(() => {})]), items: () => [...(D.plug?.dir && !D.plug.seen ? [chromeItem()] : []), ...(D.skills?.length ? [{ id: 'k:skills', tail: D.skills.length, big: { n: D.skills.length, a: '个', b: '' }, top: [], text: '技能', more: D.skills.filter(s => s.own).concat(D.skills).slice(0, 3).map(s => s.name).join('、'), level: skillLevel }] : []), ...(D.ais ? [(n => ({ id: 'k:ais', tail: n, big: { n, a: '家能用', b: '' }, top: [], text: 'AI', more: D.ais.items.filter(e => e.tone === 'ok').slice(0, 3).map(e => e.name).join('、'), level: aiLevel }))(D.ais.items.filter(e => e.tone === 'ok').length)] : []), ...(plugs().length ? [{ id: 'k:plugins', tail: plugs().length, big: { n: plugs().length, a: '个', b: '' }, top: [], text: '我们的插件', more: plugs().slice(0, 3).map(x => x.name).join('、'), level: () => ({ name: '插件', source: () => plugs().map(plugItem), load: () => fresh('toolbox') }) }] : []), ...(D.plug?.seen ? [chromeItem()] : []), ...(D.box?.items?.length ? [(l => ({ id: 'k:box', tail: l.length, big: { n: l.length, a: '样', b: '' }, top: [], text: '工具箱', more: l.slice(0, 3).map(x => x.name).join('、'), level: boxLevel }))(D.box.items.filter(x => !x.off))] : [])] },
    { key: 'rel', ico: 0xE789, name: '发行', n: () => (D.rel?.advice || []).filter(x => x.status === '等你定').length || '', items: relItems },
    { key: 'brain', ico: 0xE82D, name: '记忆', n: () => D.cards.length || '', items: () => [...D.cards.map(cardItem), { id: 'k:made', top: [], ico: 0xE82D, text: '最近记下的', more: '', level: madeLevel }] },
  ];
  return { D, CATS, T, call, first, face, lookOf, jobs, did, count, working, light, full, team, stale, when, live: id => { const run = runOf(id); return run && livePage(jobs().find(j => j.id === id)?.title || '在做', run, null, () => null); } };
};
