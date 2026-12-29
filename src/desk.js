// 审稿桌（12-21 用户定）：编辑部里打开一件稿子就是这一页。左边稿件架，中间像成品一样排的正文，右边标题 / 大纲 / 版本 / 记录。
// 不滚动：正文按段分页，卡片多了也翻页。改了一半的大纲、批注都留在这里，别处刷新不会冲掉正在打的字。
(() => {
  const TABS = [['审稿', '审稿'], ['标题', '标题'], ['大纲', '大纲'], ['版本', '版本'], ['记录', '记录']];
  const blank = work => ({ work, tab: '审稿', page: 0, side: 0, rack: 0, ver: 0, para: -1, own: false, text: '', notes: {}, hint: '', titles: [], given: [], titleOpen: false, titleText: '', cards: null, noteOpen: -1, hash: '', topic: '', doing: '' });
  let st = blank(null), ctx = null, drag = -1, stale = false, shown = '';
  const root = () => document.querySelector('#project .desk');
  const btn = (act, text, cls = '', extra = '') => `<button type="button" class="dk-btn ${cls}" data-dk="${act}" ${extra}>${text}</button>`;
  const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const paras = text => String(text || '').trim().split(/\n\s*\n/).map(t => t.trim()).filter(Boolean);
  const busy = () => st.doing || ctx.piece.busy || '';
  const pagerHtml = (key, n, all) => `<div class="dk-pager" data-key="${key}">${btn('pg', '‹', '', `data-d="-1" aria-label="上一页"${n ? '' : ' disabled'}`)}<span>${n + 1} / ${all}</span>${btn('pg', '›', '', `data-d="1" aria-label="下一页"${n < all - 1 ? '' : ' disabled'}`)}</div>`;

  /** 这件事用不用审稿桌：有稿子，或者定过大纲 */
  const isDesk = w => (w.events || []).some(e => (e.kind === '提交' && e.ref?.hash && !e.ref?.action) || Array.isArray(e.ref?.outline) || (e.kind === '备注' && /^大纲[：:].*\n.*[|｜]/.test(e.text || '')));
  const headOf = w => { const s = [...(w.events || [])].reverse().find(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action); return s?.text.match(/^#\s+(.+)/)?.[1] || w.title; };
  function stageOf(w) {
    const ev = w.events || [], subs = ev.filter(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action), last = subs[subs.length - 1];
    if (!last) return '大纲';
    if (ev.some(e => e.kind === '动手' && e.ref?.url && e.ref?.platform && e.ref.platform !== '网站')) return '已发布';
    const mine = [...ev].reverse().find(e => e.who === '你' && e.ref && 'approved' in e.ref);
    return mine?.ref.approved === last.ref.hash ? '已通过' : mine && mine.at >= last.at ? '打回了' : '待你审';
  }

  // ---------------------------------------------------------------- 左：稿件架
  function rackHtml() {
    const list = ctx.works.filter(w => w.status !== 'done' && isDesk(w)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const per = 7, all = Math.max(1, Math.ceil(list.length / per));
    st.rack = Math.min(st.rack, all - 1);
    return `<aside class="dk-rack"><button type="button" class="dk-back" data-act="p-back">‹ ${esc(ctx.p.roomTitle || ctx.p.name)}</button>
      ${list.slice(st.rack * per, (st.rack + 1) * per).map(w => `<button type="button" class="dk-item${w.id === ctx.w.id ? ' on' : ''}" data-act="p-work" data-work="${esc(w.id)}"><b>${esc(headOf(w))}</b><span><em data-stage="${stageOf(w)}">${stageOf(w)}</em>${w.waiting && w.waiting !== '你' && stageOf(w) !== '待你审' ? `等${esc(w.waiting.split('@')[0])}` : ''}</span></button>`).join('')}
      ${all > 1 ? pagerHtml('rack', st.rack, all) : ''}</aside>`;
  }

  // ---------------------------------------------------------------- 中：正文
  function pageHtml() {
    const c = ctx.piece;
    if (!c.piece) return outlineFirstHtml();
    const vs = c.versions, v = st.ver ? vs[st.ver - 1] : vs[vs.length - 1], prev = vs[v.n - 2];
    const before = prev && new Set(paras(prev.text)), now = v.n === vs.length;
    let sec = 0;
    const body = paras(v.text).map((t, i) => {
      if (i === 0 && /^#\s/.test(t)) return '';
      const h = t.match(/^#{2,4}\s+(.+)/), img = t.match(/^\[配图[：:]?\s*(.*?)\]$/);
      if (h) sec++;
      const fresh = before && !before.has(t) ? ' new' : '', note = now && st.notes[i];
      if (/^-{3,}$/.test(t)) return '<hr class="dk-p">';
      const inner = h ? `<h2>${rich(h[1])}</h2>` : img ? `<div class="dk-img">${esc(img[1] || '配图')}</div>` : t.split('\n').map(l => (/^\s*[-*]\s+/.test(l) ? `<div class="dk-li">${rich(l.replace(/^\s*[-*]\s+/, ''))}</div>` : `<div>${rich(l)}</div>`)).join('');
      const open = now && st.para === i ? `<div class="dk-ed">${st.own ? `<textarea class="dk-own" data-f="text" rows="${Math.min(9, 2 + Math.ceil(t.length / 45))}" aria-label="这一段">${esc(st.text)}</textarea>${btn('own-ok', '改好了', 'go')}` : `<input data-f="text" value="${esc(st.text)}" placeholder="这段要怎么改" aria-label="这段要怎么改" autocomplete="off">${btn('note-ok', '记下', 'go')}${btn('own', '我自己改')}`}${btn('para-x', '取消')}</div>` : '';
      return `<div class="dk-p${fresh}${note ? ' noted' : ''}${now ? ' can' : ''}" data-i="${i}" data-sec="s${sec}">${inner}${note && st.para !== i ? `<div class="dk-note">${esc(note)}${btn('note-x', '×', 'x', `data-i="${i}" aria-label="去掉这条批注"`)}</div>` : ''}${open}</div>`;
    }).join('');
    const title = (v.text.match(/^#\s+(.+)/) || [])[1] || ctx.w.title;
    return `<main class="dk-paper">
      <div class="dk-top">${st.titleOpen && now ? `<input class="dk-title-in" data-f="titleText" value="${esc(st.titleText)}" aria-label="标题" autocomplete="off">${btn('title-ok', '换上', 'go')}${btn('title-x', '取消')}` : `<h1${now ? ' data-dk="title-edit" title="点一下自己改"' : ''}>${esc(title)}</h1>`}</div>
      ${now ? '' : `<div class="dk-old">这是第 ${v.n} 版，现在是第 ${vs.length} 版 ${btn('ver-use', '用回这一版', 'go', `data-n="${v.n}"`)}${btn('ver', '看现在的', '', 'data-n="0"')}</div>`}
      <div class="dk-text">${body}</div><div class="dk-foot"></div></main>`;
  }
  function outlineFirstHtml() {
    return `<main class="dk-paper"><div class="dk-top"><h1>${esc(ctx.w.title)}</h1></div>
      <p class="dk-hint">先定大纲，再写正文。顺序、小标题、每节讲什么都能改，也可以插一节、删一节。</p>
      <div class="dk-cards wide">${cardsHtml()}</div><div class="dk-foot"></div></main>`;
  }

  // ---------------------------------------------------------------- 大纲卡片
  const source = () => (ctx.piece.piece ? ctx.piece.outline.map(o => ({ id: o.id, h: o.h, gist: o.gist, imgs: o.imgs, note: '' })) : (ctx.piece.draft || []).map(o => ({ h: o.h, note: o.note || '' })));
  const cards = () => st.cards || source();
  const touch = () => (st.cards ||= source());
  const changed = () => !!st.cards && JSON.stringify(st.cards) !== JSON.stringify(source());
  function cardsHtml() {
    const list = cards(), draft = !ctx.piece.piece, off = busy() ? ' disabled' : '';
    return list.map((c, i) => `<div class="dk-card${c.id ? '' : draft ? '' : ' fresh'}${c.note && !draft ? ' noted' : ''}" data-i="${i}"${busy() ? '' : ' draggable="true"'}>
        <i class="dk-grip" title="拖着换位置"></i>
        <div class="dk-card-in">${c.id === 's0' ? '<b>开头</b>' : `<input data-f="card-h" data-i="${i}" value="${esc(c.h)}" placeholder="小标题" aria-label="小标题" autocomplete="off"${off}>`}
          ${c.gist && !(st.noteOpen === i || c.note) ? `<span>${esc(c.gist)}</span>` : ''}
          ${draft || !c.id || st.noteOpen === i || c.note ? `<input class="dk-card-note" data-f="card-note" data-i="${i}" value="${esc(c.note)}" placeholder="${c.id ? '这一节要怎么改' : '这一节讲什么、你的看法'}" aria-label="意见" autocomplete="off"${off}>` : ''}</div>
        <div class="dk-card-acts">${c.id && !c.note && st.noteOpen !== i ? btn('card-note', '意见', '', `data-i="${i}"${off}`) : ''}${btn('card-add', '＋', '', `data-i="${i}" title="在下面插一节" aria-label="在下面插一节"${off}`)}${btn('card-x', '×', '', `data-i="${i}" title="删掉这一节" aria-label="删掉这一节"${off}`)}</div></div>`).join('');
  }

  // ---------------------------------------------------------------- 右
  function sideHtml() {
    const c = ctx.piece, now = busy();
    const wait = now ? `<div class="dk-busy">${esc(now)}…</div>` : '';
    if (!c.piece) return `<aside class="dk-side"><section class="dk-box">${wait}
        <textarea data-f="topic" rows="3" placeholder="想写什么、一定要讲到什么" aria-label="想写什么">${esc(st.topic)}</textarea>
        <div class="dk-row">${btn('outline', '重新起大纲', '', now ? 'disabled' : '')}</div></section>
      <section class="dk-box">${btn('write', '大纲定了，写正文', 'go big', now ? 'disabled' : '')}</section></aside>`;
    const tabs = `<nav class="dk-tabs">${TABS.map(([id, name]) => `<button type="button" data-dk="tab" data-tab="${id}"${id === st.tab ? ' class="on"' : ''}>${name}${id === '大纲' && changed() ? '<i></i>' : ''}</button>`).join('')}</nav>`;
    const body = { 审稿: reviewHtml, 标题: titleHtml, 大纲: outlineHtml, 版本: versionHtml, 记录: logHtml }[st.tab]();
    return `<aside class="dk-side">${tabs}${wait}<div class="dk-tab" data-tab="${st.tab}">${body}</div><div class="dk-side-foot"></div>${tellHtml()}</aside>`;
  }
  /** 谁在做这件事，往里补一句。哪个标签页都在 */
  const tellHtml = () => `<div class="dk-tell">${doingHtml(ctx.w.id)}<div>${tellOptions(ctx.p, ctx.w)}<input data-f="tell" value="${esc(st.tell || '')}" placeholder="补一句" aria-label="补一句" autocomplete="off">${btn('tell', '送')}</div></div>`;
  function reviewHtml() {
    const c = ctx.piece, n = Object.keys(st.notes).length, off = busy() ? ' disabled' : '';
    const links = c.links.map(l => `<a class="pc-link" href="${esc(l.url)}" data-act="pc-open">${esc(l.platform)}</a>`).join('');
    const chars = paras(c.text).join('').length;
    const act = c.stage === '待你审' && !n ? `<button type="button" class="dk-btn go big" data-act="pc-ok"${off}>通过</button>`
      : (c.stage === '已通过' || (c.stage === '已发布' && c.approved && !c.cleaned)) && !n ? (c.editor ? `<button type="button" class="dk-btn go big" data-act="pc-edit"${off}>${c.stage === '已发布' ? `让${esc(c.editor)}核对、发剩下的平台` : `交给${esc(c.editor)}配图、填发布页`}</button>` : '<p class="dk-hint">没有标签是「编辑」的 bot，给一个写上就能交过去</p>')
        : '';
    return `<div class="dk-stage"><em data-stage="${esc(c.stage)}">${esc(c.stage)}</em><span>第 ${c.version} 版 · ${esc(nameOf(c.by))} · ${chars} 字</span></div>
      ${waitsHtml(ctx.w)}${sendRows(ctx.w, ['ready'], 'dk-btn')}${links ? `<div class="dk-links">已发：${links}</div>` : ''}
      ${(c.unsure || []).map(p => `<div class="dk-row dk-unsure"><b title="填到一半断了，看不出发出去没有。先去${esc(p)}看一眼">${esc(p)} 发没发？</b>${[['1', '发了'], ['0', '没发']].map(([v, t]) => `<button type="button" class="dk-btn" data-act="pc-sure" data-platform="${esc(p)}" data-sent="${v}"${off}>${t}</button>`).join('')}</div>`).join('')}
      ${(c.unsure || []).length ? '<p class="dk-hint">填到一半断了，看不出发出去没有。先去看一眼，点了再往下。</p>' : `${n ? `<div class="dk-box"><b>批注 ${n} 处</b>${btn('notes-go', '按批注改', 'go big', off)}${btn('notes-x', '全去掉', '', off)}</div>` : `<p class="dk-hint">点正文里的一段，写要怎么改，或者自己动手改。</p>${act}`}
      ${c.stage === '打回了' ? '<p class="dk-hint">等主笔改好再交一版</p>' : ''}
      <div class="dk-box"><textarea class="pc-note" data-f="reject" rows="3" placeholder="整篇的意见，要重新查资料的也写这里" aria-label="打回意见">${esc(st.reject || '')}</textarea><button type="button" class="dk-btn" data-act="pc-no"${off}>打回给主笔重写</button></div>`}
      ${c.archive?.error ? `<p class="dk-hint bad">文稿仓库没存上：${esc(c.archive.error)}</p>` : ''}`;
  }
  function titleHtml() {
    const c = ctx.piece, off = busy() ? ' disabled' : '', old = [...new Set(c.versions.map(v => (v.text.match(/^#\s+(.+)/) || [])[1]).filter(t => t && t !== c.title))].reverse().slice(0, 4);
    const row = t => `<button type="button" class="dk-t" data-dk="title-use" data-t="${esc(t)}"${off}>${esc(t)}</button>`;
    return `<div class="dk-box"><input data-f="hint" value="${esc(st.hint)}" placeholder="想要什么样的，可以不写" aria-label="提示" autocomplete="off"${off}>${btn('titles', st.titles.length ? '再换三个' : '随机来三个', 'go big', off)}</div>
      ${st.titles.length ? `<div class="dk-list">${st.titles.map(row).join('')}</div><p class="dk-hint">点一个就换上，正文不动。</p>` : ''}
      ${old.length ? `<h4>用过的</h4><div class="dk-list old">${old.map(row).join('')}</div>` : ''}`;
  }
  function outlineHtml() {
    const off = busy() ? ' disabled' : '', gone = st.cards ? source().filter(o => !st.cards.some(x => x.id === o.id)) : [];
    return `<div class="dk-cards">${cardsHtml()}</div>
      ${gone.length ? `<p class="dk-hint" data-keep>删掉：${gone.map(g => btn('card-back', esc(g.h), '', `data-id="${g.id}" title="放回来"`)).join('')}</p>` : ''}
      <div class="dk-row" data-keep>${btn('cards-go', '按大纲改稿', 'go', changed() && !busy() ? '' : 'disabled')}${changed() ? btn('cards-x', '还原', '', off) : ''}</div>`;
  }
  const versionHtml = () => [...ctx.piece.versions].reverse().map(v => `<button type="button" class="dk-v${(st.ver || ctx.piece.versions.length) === v.n ? ' on' : ''}" data-dk="ver" data-n="${v.n === ctx.piece.versions.length ? 0 : v.n}"><b>第 ${v.n} 版</b><span>${esc(v.why || (v.n === 1 ? '第一次交稿' : '改稿'))}</span><em>${esc(nameOf(v.who))} · ${when(v.at)}</em></button>`).join('');
  const logHtml = () => `${[...ctx.w.events].reverse().map(e => `<div class="dk-ev"><b>${esc(nameOf(e.who))}</b> ${esc(e.kind)}<em>${when(e.at)}</em><span>${esc(e.kind === '提交' ? e.ref?.why || '交了一版' : String(e.text).replace(/\*\*/g, '').split('\n')[0].slice(0, 70))}</span></div>`).join('')}
    <div class="dk-row" data-keep><button type="button" class="dk-btn" data-dk="raw">步骤和聊天</button>${ctx.w.status === 'done' ? '<button type="button" class="dk-btn" data-act="p-reopen">重开</button>' : `<button type="button" class="dk-btn" data-act="p-finish" data-name="这件事做完了">${proj.finish === ctx.w.id ? '还是做完' : '这件事做完了'}</button>`}</div>`;

  // ---------------------------------------------------------------- 画、分页
  function html(p, works, w, piece) {
    if (st.work !== w.id) st = blank(w.id);
    ctx = { p, works, w, piece };
    if (piece.piece && st.hash !== piece.hash) {   // 有新的一版：批注和改了一半的大纲是对着上一版的，作废
      if (st.hash) Object.assign(st, { notes: {}, cards: null, para: -1, ver: 0, noteOpen: -1, titleOpen: false });
      st.hash = piece.hash;
    }
    return `<div class="desk${piece.piece ? '' : ' first'}">${rackHtml()}${pageHtml()}${sideHtml()}</div>`;
  }
  /** 按盒子高度分页；最后一条放不下就到下一页。keep 的一直在 */
  function split(box, foot, key, items) {
    if (!box || !foot) return;
    items.forEach(x => { x.hidden = false; });
    foot.innerHTML = '';
    const limit = box.clientHeight, keep = [...box.querySelectorAll(':scope > [data-keep]')].reduce((s, x) => s + x.offsetHeight + 8, 0), pages = [[]];
    let top = null;
    for (const x of items) {
      if (top === null) top = x.offsetTop;
      if (pages[pages.length - 1].length && x.offsetTop + x.offsetHeight - top > limit - keep) { pages.push([]); top = x.offsetTop; }
      pages[pages.length - 1].push(x);
    }
    // 小标题别孤零零留在页底
    for (let i = 0; i < pages.length - 1; i++) { const l = pages[i][pages[i].length - 1]; if (pages[i].length > 1 && l.querySelector(':scope > h2')) { pages[i].pop(); pages[i + 1].unshift(l); } }
    st[key] = Math.max(0, Math.min(st[key], pages.length - 1));
    pages.forEach((pg, n) => pg.forEach(x => { x.hidden = n !== st[key]; }));
    if (pages.length > 1) foot.innerHTML = pagerHtml(key, st[key], pages.length);
  }
  function fit() {
    const d = root();
    if (!d) return;
    if (ctx.piece.piece) split(d.querySelector('.dk-text'), d.querySelector('.dk-foot'), 'page', [...d.querySelectorAll('.dk-text > .dk-p')]);
    else split(d.querySelector('.dk-cards'), d.querySelector('.dk-foot'), 'page', [...d.querySelectorAll('.dk-cards > .dk-card')]);
    const tab = d.querySelector('.dk-tab');
    if (tab && st.tab === '大纲') { const box = tab.querySelector('.dk-cards'); split(box, d.querySelector('.dk-side-foot'), 'side', [...box.children]); }
    else if (tab && ['版本', '记录'].includes(st.tab)) split(tab, d.querySelector('.dk-side-foot'), 'side', [...tab.children].filter(x => !x.hasAttribute('data-keep')));
  }
  function draw() {
    const d = root();
    if (!d) return;
    const f = d.contains(document.activeElement) ? document.activeElement : null, at = f?.dataset.f && [f.dataset.f, f.dataset.i, f.selectionStart];
    d.outerHTML = shown = html(ctx.p, ctx.works, ctx.w, ctx.piece);
    fit();
    if (at) { const x = root().querySelector(`[data-f="${at[0]}"]${at[1] ? `[data-i="${at[1]}"]` : ''}`); x?.focus(); try { x?.setSelectionRange(at[2], at[2]); } catch { /* 没有光标的 */ } }
  }
  /** 外面来的刷新：跟屏幕上一样就不重画 */
  function show(p, works, w, piece) {
    const h = html(p, works, w, piece);
    if (h === shown && root()) return;
    box.innerHTML = shown = h;
    fit();
  }
  /** 正在这页打字：外面来的刷新先记着，打完再画 */
  const typing = id => { const a = document.activeElement; const y = st.work === id && !!a?.dataset?.f && !!root()?.contains(a); if (y) stale = true; return y; };

  // ---------------------------------------------------------------- 点
  const sync = async () => { stale = false; await loadProjects(); };
  async function run(doing, fn) {
    if (busy()) return toast(`${busy()}，等它做完`);
    const id = st.work, my = st;
    st.doing = doing; draw();
    try { return await fn(id); }
    finally { my.doing = ''; if (st === my) { document.activeElement?.blur?.(); await sync(); } }
  }
  const pid = () => ctx.p.id;
  const ACTS = {
    tab: b => { st.tab = b.dataset.tab; st.side = 0; draw(); },
    pg: b => { const k = b.closest('.dk-pager').dataset.key; st[k] += +b.dataset.d; if (k === 'rack') draw(); else fit(); },
    ver: b => { st.ver = +b.dataset.n; st.page = 0; st.para = -1; draw(); },
    'ver-use': b => run('正在换回去', async id => { await call(window.mass.restorePiece(pid(), id, +b.dataset.n)); toast(`用回第 ${b.dataset.n} 版了`); }),
    tell: async () => {
      const id = st.work, my = st, text = (st.tell || '').trim();
      if (!text) return toast('写一句');
      await tellWork(id, root().querySelector('.tell-to')?.value, text);   // 没送成：写的字留着
      my.tell = ''; document.activeElement?.blur?.();
      await loadInbox(); await sync();
    },
    raw: () => { proj.raw = true; return renderProject(); },
    // 标题
    'title-edit': () => { st.titleOpen = true; st.titleText = ctx.piece.title || ctx.w.title; draw(); root().querySelector('.dk-title-in').focus(); },
    'title-x': () => { st.titleOpen = false; draw(); },
    'title-ok': () => useTitle(st.titleText),
    'title-use': b => useTitle(b.dataset.t),
    titles: () => run('正在想标题', async id => {
      const my = st, got = await call(window.mass.pieceTitles(pid(), id, my.hint, my.given));
      my.titles = got; my.given.push(...got);
    }),
    // 正文里的一段
    'para-x': () => { st.para = -1; draw(); },
    own: () => { st.own = true; st.text = paras(ctx.piece.text)[st.para]; draw(); root().querySelector('.dk-own').focus(); },
    'note-ok': () => { const t = st.text.trim(); if (t) st.notes[st.para] = t; else delete st.notes[st.para]; st.para = -1; st.tab = '审稿'; draw(); },
    'own-ok': () => run('正在存', async id => { await call(window.mass.editPiece(pid(), id, paras(ctx.piece.text)[st.para], st.text, ctx.piece.hash)); }),
    'note-x': b => { delete st.notes[b.dataset.i]; draw(); },
    'notes-x': () => { st.notes = {}; draw(); },
    'notes-go': () => {
      const list = paras(ctx.piece.text), by = {};
      for (const [i, t] of Object.entries(st.notes)) { const s = root().querySelector(`.dk-p[data-i="${i}"]`)?.dataset.sec || 's0'; (by[s] ||= []).push(`针对「${list[i].slice(0, 80)}」这一段：${t}`); }
      return rewrite(ctx.piece.outline.map(o => ({ id: o.id, h: o.h, note: (by[o.id] || []).join('\n') })), `按 ${Object.keys(st.notes).length} 处批注改`);
    },
    // 大纲
    'card-note': b => { st.noteOpen = +b.dataset.i; draw(); root().querySelector(`[data-f="card-note"][data-i="${b.dataset.i}"]`)?.focus(); },
    'card-add': b => { const i = +b.dataset.i + 1; touch().splice(i, 0, { h: '', note: '' }); st.noteOpen = -1; draw(); root().querySelector(`[data-f="card-h"][data-i="${i}"]`)?.focus(); },
    'card-x': b => { if (cards().length < 2) return toast('至少留一节'); touch().splice(+b.dataset.i, 1); st.noteOpen = -1; draw(); },
    'card-back': b => { const all = source(), k = all.findIndex(o => o.id === b.dataset.id), prev = all.slice(0, k).reverse().find(o => st.cards.some(x => x.id === o.id)); st.cards.splice(prev ? st.cards.findIndex(x => x.id === prev.id) + 1 : 0, 0, all[k]); draw(); },
    'cards-x': () => { st.cards = null; st.noteOpen = -1; draw(); },
    'cards-go': () => rewrite(cards().map(({ id, h, note }) => ({ id, h, note })), '按大纲改'),
    outline: () => run('正在起大纲', async id => { const my = st; await call(window.mass.pieceOutline(pid(), id, my.topic)); my.cards = null; my.page = 0; }),
    write: () => run('正在交给主笔', async id => { const who = await call(window.mass.writePiece(pid(), id, cards())); st.cards = null; toast(`交给${who}写了，写好会放在这里等你审`); }),
  };
  const useTitle = t => run('正在换标题', async id => {
    const my = st;
    if (await call(window.mass.setPieceTitle(pid(), id, t, ctx.piece.hash))) toast(ctx.piece.links.length || ctx.w.events.some(e => e.who === '编辑') ? '标题换了。编辑已经填好的发布页还是旧标题，要再交给编辑换' : '标题换了');
    my.titles = my.titles.filter(x => x !== t); my.titleOpen = false;
  });
  const rewrite = (list, why) => run('正在改稿', async id => { await call(window.mass.rewritePiece(pid(), id, list, ctx.piece.hash, why)); toast('改好了，变了的段落左边有一道绿线'); });

  const box = document.querySelector('#project');
  box.addEventListener('click', async e => {
    if (!e.target.closest('.desk')) return;
    const b = e.target.closest('[data-dk]');
    if (b) { if (b.disabled) return; try { await ACTS[b.dataset.dk](b); } catch (error) { toast(error.message); } return; }
    if (e.target.closest('.dk-ed, [data-act], button, a')) return;
    const p = e.target.closest('.dk-p.can');
    if (!p || busy() || String(getSelection()).trim()) return;   // 在选字，不是要改
    Object.assign(st, { para: st.para === +p.dataset.i ? -1 : +p.dataset.i, own: false, text: st.notes[p.dataset.i] || '' });
    draw(); root().querySelector('.dk-ed input')?.focus();
  });
  box.addEventListener('input', e => {
    const f = e.target.dataset?.f;
    if (!f || !e.target.closest('.desk')) return;
    if (f === 'card-h' || f === 'card-note') {
      const c = touch()[+e.target.dataset.i]; c[f === 'card-h' ? 'h' : 'note'] = e.target.value;
      const go = root().querySelector('[data-dk="cards-go"]'); if (go) go.disabled = !changed() || !!busy();
    } else st[f] = e.target.value;
  });
  box.addEventListener('keydown', e => {
    const f = e.target.dataset?.f;
    if (!f || !e.target.closest('.desk') || e.isComposing) return;
    if (e.key === 'Escape') { e.stopPropagation(); e.target.blur(); st.para = -1; st.titleOpen = false; return draw(); }
    if (e.key !== 'Enter' || e.target.matches('textarea')) return;
    e.preventDefault();
    const go = { text: 'note-ok', titleText: 'title-ok', hint: 'titles', tell: 'tell' }[f];
    if (go) Promise.resolve(ACTS[go]()).catch(error => toast(error.message)); else { e.target.blur(); draw(); }
  });
  box.addEventListener('focusout', e => { if (stale && e.target.dataset?.f) setTimeout(() => { if (stale && !typing(st.work)) sync().catch(() => {}); }, 150); });
  // 拖着换位置
  box.addEventListener('dragstart', e => { const c = e.target.closest?.('.dk-card'); if (!c) return; drag = +c.dataset.i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); c.classList.add('drag'); });
  box.addEventListener('dragover', e => {
    const c = drag >= 0 && e.target.closest?.('.dk-card');
    if (!c) return;
    e.preventDefault();
    const r = c.getBoundingClientRect(), low = e.clientY > r.top + r.height / 2;
    for (const x of root().querySelectorAll('.dk-card')) { x.classList.toggle('up', x === c && !low); x.classList.toggle('down', x === c && low); }
  });
  box.addEventListener('drop', e => {
    const c = drag >= 0 && e.target.closest?.('.dk-card');
    if (!c) return;
    e.preventDefault();
    move(drag, +c.dataset.i + (c.classList.contains('down') ? 1 : 0));
    drag = -1;
  });
  box.addEventListener('dragend', () => { if (drag >= 0) { drag = -1; draw(); } });
  function move(from, to) { const list = touch(), [x] = list.splice(from, 1); list.splice(to > from ? to - 1 : to, 0, x); st.noteOpen = -1; draw(); }
  addEventListener('resize', () => requestAnimationFrame(fit));

  window.MassDesk = { isDesk, show, fit, typing, move };
})();
