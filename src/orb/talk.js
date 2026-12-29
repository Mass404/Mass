// 球里和一个 bot 的一整段对话（12-27 用户：照 Grok Bot，球是核心）：以前聊的、派给它的活和结果、它问你的、要你点头的，按时间排成一条。
// 数据怎么拼在 line.js；住在另一台的 bot 问那台要（farchat.js），连不上就只看得到派过去的活。画出来、滚动、点击在 page.js。
window.OrbTalk = ({ api, call, D, first, live }) => {
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const rich = t => esc(t).replace(/```[^\n]*\n?/g, '').replace(/^#+\s*(.+)$/gm, '<b>$1</b>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`\n]+)`/g, '<code>$1</code>');
  const TOOL = { bash: '跑命令', powershell: '跑命令', read: '看文件', edit: '改文件', write: '写文件', grep: '找东西', websearch: '搜网页', webfetch: '看网页', ask_bot: '找同事' }, toolName = n => TOOL[String(n || '').toLowerCase()] || n || '';

  // ---------------------------------------------------------------- 三种状态：等你、有新结果、在干活
  const hand = id => /^do-/.test(id || '');   // 助理派到后台的活，都算在和助理的对话里
  const runsOf = b => D.inbox.filter(r => [r.botId, r.forBot].some(id => id && (id === b.id || (b.lead && hand(id)))));
  const DOING = ['running', 'waiting', 'remote'], doing = r => DOING.includes(r.status);
  function stateOf(b) {
    const l = runsOf(b), ask = l.find(r => r.status === 'ask' && !r.via); if (ask) return { k: 'ask', text: first(ask.question) };
    const here = D.now.busy[b.id] || (b.lead && Object.entries(D.now.busy).find(([id]) => hand(id))?.[1]), away = D.now.away.find(j => (j.bot === b.name || (b.lead && l.length && D.team.bots.some(x => x.hand && x.name === j.bot))) && j.state === 'running'); if (here || away) return { k: 'work', text: here && here !== true ? here : away?.title || '' };
    const news = l.find(r => !doing(r) && r.status !== 'ask' && !r.seen); return news ? { k: 'new', text: first(news.type === 'talk' ? news.text : news.work?.title || news.title || news.text) } : { k: '', text: '' };
  }
  const WORD = { ask: '等你', new: '有新结果', work: '在做' };

  // ---------------------------------------------------------------- 一整段
  const day = t => { const d = new Date(t), n = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5); return n === 0 ? '今天' : n === 1 ? '昨天' : `${d.getMonth() + 1}月${d.getDate()}日`; };
  /** 以前的和这次的按时间排好，变成一行一行 */
  function rowsOf(past, now) {
    let at = 0, last = ''; const out = [];
    const all = [...past.items, ...now.map(m => ({ at: at = Math.max(at, m.at || 0) || Date.now(), m }))].map((x, i) => ({ ...x, i })).sort((a, b) => a.at - b.at || a.i - b.i);
    for (const x of all) {
      const text = x.m ? x.m.text || (x.m.images?.length ? '（图片）' : x.m.docs?.length ? '（文件）' : '') : '';
      if (x.m && (x.m.kind === 'tool' || x.m.live || !text)) continue;
      const d = x.at ? day(x.at) : ''; if (d && d !== last) out.push({ k: 'day', t: last = d });
      if (x.run) out.push({ k: 'run', r: x.run }); else if (x.mail) out.push({ k: 'mail', m: x.mail }); else if (x.note) out.push({ k: 'note', t: x.note });
      else out.push({ k: x.m.kind === 'error' ? 'bad' : x.m.kind === 'user' || x.m.role === 'user' ? 'me' : 'it', t: text });
    }
    return out;
  }
  const label = o => (typeof o === 'string' ? o : o.label);
  /** 问题后面抄了一遍选项的，去掉：下面有按钮 */
  const bare = r => { const l = String(r.question || '').trimEnd().split('\n'), has = new Set((r.options || []).map(label)); while (l.length > 1 && (!l.at(-1).trim() || has.has(l.at(-1).replace(/^\s*(?:\d+[.、)）]|[-*])\s*/, '').trim()))) l.pop(); return l.join('\n'); };
  const LONG = 600;   // 比这长的在圆里只露开头，点开到桌面上那一块看
  const more = i => `<button type="button" class="unroll" data-read="${i}">打开看</button>`;
  function runHtml(r, open, i) {
    const ask = r.status === 'ask', live = doing(r), own = r.id.startsWith('chat:'), from = r.trial ? '试一次' : r.event ? '有动静' : r.scheduleId ? '定时' : '', who = r.kind || r.via || r.from || from, body = ask ? bare(r) : live ? '' : r.text;
    const long = String(body || '').length > LONG, name = own ? '' : first(r.work?.title || String(r.title || '').replace(/^来自[^：:\n]{1,40}[：:]\s*/, '')), took = Date.parse(r.updatedAt) - Date.parse(r.startedAt), used = r.ai ? [r.ai, from, !ask && !live && took > 0 ? `用了${took < 6e4 ? '不到 1 分钟' : took < 54e5 ? ` ${Math.round(took / 6e4)} 分钟` : ` ${Math.round(took / 36e5)} 小时`}` : ''].filter(Boolean).join('，') : '', tag = ask ? '等你' : r.status === 'waiting' ? '在排队' : live ? '在做' : r.status === 'failed' ? '出错了' : '做完了';
    return `<div class="job${ask ? ' yours' : live ? ' live' : ''}${open || ask ? ' open' : ''}${long ? ' long' : ''}" data-run="${esc(r.id)}"${long && !ask ? ` data-read="${i}"` : ''}><div class="job-top"><span>${esc([who, name].filter(Boolean).join('：'))}</span><em>${tag}</em></div>${used ? `<small class="job-ai">${esc(used)}</small>` : ''}`
      + `${body ? `<div class="job-text">${rich(long ? body.slice(0, 700) : body)}</div>${long ? more(i) : ''}` : ''}${ask && r.options?.length ? `<div class="job-acts">${r.options.slice(0, 4).map((o, i) => `<button type="button" data-opt="${i}"${i ? '' : ' class="main"'}>${esc(label(o))}</button>`).join('')}</div>` : ''}</div>`;
  }
  // ---------------------------------------------------------------- 它写好的信：摆在这里，点「发送」就发
  function mailHtml(L, m, i) {
    const got = L.mails.get(m.draft) || {}, v = got.v, state = v?.state || m.state, btn = (op, t, main) => `<button type="button" data-post="${op}"${main ? ' class="main"' : ''}>${t}</button>`;
    if (state === 'gone') return '<div class="mute">草稿已经不在了：发过了，或者删了</div>';
    const wrap = (cls, tag, body) => `<div class="job mail ${cls}" data-mail="${i}"><div class="job-top"><span>${v?.to ? `给 ${esc(v.to)}` : '邮件'}</span><em>${tag}</em></div>${body}</div>`;
    if (!v || got.err) return wrap('open', state === 'sent' ? '发出去了' : '', got.err ? `<div class="job-text">${esc(got.err)}</div><div class="job-acts">${btn('again', '再试一次')}${btn('open', '去 Gmail')}</div>` : '<div class="job-text">…</div>');
    if (state === 'off') return `<div class="mute">没发：${esc(v.subject || '没写标题')}<button type="button" class="undo" data-post="on" data-mail="${i}">拿回来</button></div>`;
    const sent = state === 'sent', long = !sent && (v.text?.length > 180 || v.text?.split('\n').length > 5), none = !v.to && !v.cc && !v.bcc;
    const line = (k, t) => (t ? `<small class="job-ai">${k} ${esc(t)}</small>` : ''), body = v.subject === undefined ? '' : `${line('抄送', v.cc)}${line('密送', v.bcc)}<b class="mail-title">${esc(v.subject || '没写标题')}</b><div class="job-text">${esc((sent ? v.text?.replace(/\n{2,}/g, '\n') : v.text) || '没写正文')}</div>${v.files?.length ? line('附件', v.files.map(f => f.name).join('、')) : ''}`;
    if (sent) return wrap('', '发出去了', body);
    return wrap(`yours open${long ? ' long' : ''}`, none ? '没写收件人' : '等你发', `${body}<div class="job-acts">${none ? '' : btn('send', '发送', true)}${long ? `<button type="button" data-read="${i}">看全文</button>` : ''}${btn('open', '去 Gmail')}${btn('off', '不发了')}</div>`);
  }
  const html = L => (L.past?.more ? '<button type="button" class="mute" data-more>更早的</button>' : '') + L.rows.map((x, i) => (x.k === 'mail' ? mailHtml(L, x.m, i) : x.k === 'run' ? runHtml(x.r, L.opened.has(x.r.id), i) : x.k === 'it' && x.t.length > LONG ? `<div class="b long" data-read="${i}"><div class="job-text">${rich(x.t.slice(0, 700))}</div>${more(i)}</div>` : x.k === 'day' || x.k === 'note' ? `<div class="mute">${esc(x.t)}</div>` : `<div class="b ${x.k === 'it' ? '' : x.k}">${rich(x.t)}</div>`)).join('');
  /** 会一直变的那一截：刚说出去还没记上的、正在出的字、在用什么工具 */
  const tail = L => L.sent.map(t => `<div class="b me">${rich(t)}</div>`).join('')
    + (L.busy ? `<div class="b">${L.live ? rich(L.live) : ''}<span class="busy">${esc(L.tool || (L.live ? '' : '在想'))}</span><button type="button" data-stop>停</button></div>` : '')
    + (L.fail ? `<div class="b bad">${esc(L.fail)}</div>` : '') + (!L.ready ? '<div class="mute">…</div>' : !L.rows.length && !L.busy && !L.sent.length && !L.fail ? '<div class="mute">还没说过话</div>' : '');

  // 信只露开头几行：收件人、标题、「发送」要一眼看全，免得发错人
  /** 点开一个 bot 的那一页。at：直接停到哪件活 */
  function page(b, at) {
    const far = !b.here, ask = (op, a) => call(api.far(b.id, op, a));
    const L = { title: b.name, sub: far ? `在 ${b.device}` : '', talk: true, bot: b.id, lead: !!b.lead, far, at, rows: [], sent: [], mails: new Map(), opened: new Set(), auto: '', n: 40, past: null, now: [], busy: false, live: '', tool: '', fail: '', ready: false };
    // 助理手上可能同时有好几件，停在问题上的不一定是你正要说的：只有最底下那条在问，打的字才算回答它
    const waiting = () => (b.lead ? L.rows.slice(-1) : L.rows).filter(x => x.k === 'run' && x.r.status === 'ask').at(-1)?.r;
    L.hint = () => (waiting() ? '回答' : '说一句');
    const readPast = async () => { try { L.past = await (far ? ask('past', { n: L.n }) : call(api.past(b.id, L.n))); } catch (e) { if (!far) throw e; L.off = e.message; L.past ||= await call(api.past(b.id, L.n)); } };
    const readNow = async () => { try { const v = await (far ? ask('open') : call(api.open(b.id))); L.now = v.messages; if (far) { const was = L.busy; L.busy = !!v.busy; L.live = v.streaming || ''; L.tool = v.busy && !v.streaming ? toolName(v.messages.filter(m => m.kind === 'tool').at(-1)?.name) : ''; return was && !L.busy; } L.busy = !!v.busy; L.live ||= v.streaming || ''; } catch (e) { if (!far) throw e; L.off = e.message; L.busy = false; L.live = L.tool = ''; } return false; };
    const lay = () => { L.rows = rowsOf(L.past || { items: [] }, L.now); L.sent = L.sent.filter(t => !L.rows.slice(-8).some(x => x.k === 'me' && x.t.trim() === t)); const z = L.rows.at(-1)?.r; if (z && !doing(z) && L.auto !== z.id) L.opened.add(L.auto = z.id); };   // 最后一条是活的结果：直接摊开
    /** what：'now' 只看这次的；不写就全读 */
    L.load = async what => {
      L.off = '';
      const ended = await readNow(); if (what !== 'now' || !L.past || ended) await readPast();
      call(api.seen(b.id, `talk:${b.id}`)).catch(() => {});
      lay(); L.ready = true; pull(); if (far && L.off) L.fail = L.off; else if (far) L.fail = '';
      for (const x of L.rows) if (x.k === 'run' && !x.r.seen && !doing(x.r) && x.r.status !== 'ask') { x.r.seen = true; (far && !L.off ? ask('seen', { run: x.r.id }) : call(api.seen(x.r.botId, x.r.id))).catch(() => {}); }   // 摆出来就算看过了
      if (far) for (const r of runsOf(b)) if (/^job:.*:end$/.test(r.id) && !r.seen) { r.seen = true; call(api.seen(r.botId, r.id)).catch(() => {}); }
    };
    /** 信的内容现问 Gmail，问到了再补画；半分钟内问过、又没改过的不再问 */
    const one = (m, fresh) => { const h = L.mails.get(m.draft); if (h?.wait || (!fresh && h && h.at === m.at && h.state === m.state && !h.err && Date.now() - h.t < 30e3)) return null;
      const n = { ...h, wait: true, at: m.at, state: m.state }; L.mails.set(m.draft, n);
      return call(api.mail('read', m)).then(v => { n.v = v.state === 'draft' && m.state === 'off' ? { ...v, state: 'off' } : v; n.err = ''; }, e => { n.err = e.message; }).then(() => { n.wait = false; n.t = Date.now(); L.paint?.(); }); };
    const pull = () => { for (const x of L.rows.filter(x => x.k === 'mail').slice(-8)) one(x.m); };
    /** 点了信上的按钮。返回要说的一句 */
    L.post = async (i, op) => {
      const m = L.rows[i]?.m, h = m && L.mails.get(m.draft); if (!h) throw new Error('这一封已经变了，再点一次');
      if (op === 'again') { await one(m, true); return ''; }
      if (op === 'open') { await call(api.mail('open', m)); return ''; }
      const r = await call(api.mail(op, { ...m, stamp: h.v?.stamp }));
      if (op !== 'send') { m.state = h.state = r.state; h.v = { ...h.v, state: r.state }; return ''; }
      h.v = r.state === 'sent' ? { ...h.v, state: 'sent' } : r; if (r.state === 'sent') m.state = h.state = 'sent';
      return r.state === 'sent' ? '发出去了' : r.state === 'gone' ? '草稿已经不在了' : '草稿刚改过，看一眼再发';
    };
    L.reply = (id, text) => { const r = L.rows.find(x => x.r?.id === id)?.r; if (!r) throw new Error('这一问已经过去了'); return far && !L.off ? ask('reply', { run: id, answer: text }) : call(api.reply(r.botId || '', id, text)); };
    L.press = (id, i) => L.reply(id, label(L.rows.find(x => x.r?.id === id).r.options[i]));
    /** 有一问在等就算回答它，不然就是说话 */
    L.send = text => { const w = waiting(); return w ? L.reply(w.id, text) : L.give(text); };
    /** 新说一句，不管有没有一问在等 */
    L.give = async text => {
      L.sent.push(text); L.fail = '';
      try { await (far ? ask('say', { text }) : call(api.send(b.id, text, [], []))); L.busy = true; } catch (e) { L.sent = L.sent.filter(t => t !== text); throw e; }
    };
    /** 正在做的那件：点开看做到哪一步 */
    L.job = id => { const r = L.rows.find(x => x.r?.id === id)?.r; return r && doing(r) ? live(r) : null; };
    /** 第几行要拿出去看：活的结果带着是哪件事，是稿子的就直接看稿子 */
    L.reading = i => { const x = L.rows[i], r = x?.r; if (!x) throw new Error('这一条已经变了，再点一次'); if (x.k === 'mail') { const v = L.mails.get(x.m.draft)?.v || {}; return { title: v.subject || '没写标题', sub: v.to ? `给 ${v.to}` : '邮件', text: v.text || '' }; } return r ? { title: first(r.work?.title || r.title), sub: r.kind || r.via || r.from || '', text: r.status === 'ask' ? bare(r) : r.text, work: r.work?.id } : { title: '', sub: b.name, text: x.t }; };
    L.stop = () => (far ? ask('stop') : call(api.abort(b.id)));
    return L;
  }
  return { LONG, page, stateOf, runsOf, WORD, html, tail, rowsOf, rich, esc, toolName };
};
