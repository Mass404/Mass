// 发行部的六页：策略建议、激活码、联系人，加上 shipui.js 里的上传、反馈、翻译。从发行部房间左下角进。数据和规矩在 steamkeys.js、contacts.js。
(() => {
  const page = $('#rel'), run = (op, a) => call(window.mass.release(op, a));
  let tab = 'keys', data = null, side = { kind: 'list' }, pageNo = { main: 0, side: 0 }, q = '', status = '', busy = false;
  const day = v => String(v || '').slice(0, 10), opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const input = (name, label, value = '', more = '') => `<label>${label}<input name="${name}" autocomplete="off" value="${esc(value)}" ${more}></label>`;
  const select = (name, label, list, cur) => `<label>${label}<select name="${name}">${list.map(x => (Array.isArray(x) ? opt(x[0], x[1], cur) : opt(x, x, cur))).join('')}</select></label>`;

  const ships = window.MassShip, ship = {}, S = () => ships[tab];   // 后三页各取各的数据，打开那页才取
  async function load() { const t = tab, [v, d] = await Promise.all([run('view', {}), S()?.load(run)]); data = v; if (d) ship[t] = d; draw(); return d; }
  const api = { run, pager: w => pager(w), redraw: () => { if (S() && !page.querySelector('.cal-side form')) drawSide(true); } };
  const ctx = () => ({ d: ship[tab], side, go, run, load });
  const shown = () => data.contacts.filter(c => (!status || c.status === status) && (!q || [c.name, c.platform, c.kind, c.note, ...c.games, ...c.ways.map(w => w.value), ...c.links].join('\n').toLowerCase().includes(q.toLowerCase())));

  /** 放得下几行就几行，剩下的翻页 */
  function fill(box, rows, which, empty) {
    const list = box.querySelector('.cal-list'), pager = box.querySelector('.cal-pager');
    if (!list) return;
    list.innerHTML = rows.length ? rows[0] : `<p class="muted">${empty}</p>`;
    pager.hidden = true;
    if (!rows.length) return;
    const per = Math.max(1, Math.floor(list.clientHeight / (list.firstElementChild.offsetHeight || 1))), pages = Math.ceil(rows.length / per);
    const at = pageNo[which] = Math.min(pageNo[which], pages - 1);
    list.innerHTML = rows.slice(at * per, at * per + per).join('');
    if (pages > 1) { pager.hidden = false; pager.children[1].textContent = `${at + 1} / ${pages}`; pager.firstElementChild.disabled = !at; pager.lastElementChild.disabled = at === pages - 1; }
  }
  const pager = which => `<i class="hr-gap"></i><span class="cal-pager" hidden><button type="button" class="cal-turn" data-pg="-1" data-w="${which}" aria-label="上一页">‹</button><span></span><button type="button" class="cal-turn" data-pg="1" data-w="${which}" aria-label="下一页">›</button></span>`;

  // ---- 左边
  const kindName = k => [k.gameName, k.edition, k.color, k.source === '收到' ? '别人发来的' : ''].filter(Boolean).join(' ');
  const kindRow = k => `<button type="button" class="cal-row rel-row${side.kind === 'give' && side.of === k.id ? ' on' : ''}" data-act="kind" data-id="${esc(k.id)}"${k.left && k.color !== '红' ? '' : ' disabled'}><span class="rel-dot" data-c="${esc(k.color)}"></span><span class="cal-t"><b>${esc(k.gameName)}</b><small>${esc([k.edition, k.color ? `${k.color}码` : '', k.source === '收到' ? '别人发来的' : ''].filter(Boolean).join(' · '))}</small></span><span class="rel-n"><b>${k.left}</b> / ${k.total}</span></button>`;
  const contactRow = c => `<button type="button" class="cal-row rel-row rel-c${side.id === c.id ? ' on' : ''}" data-act="open-c" data-id="${esc(c.id)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(c.name)}</b><small>${esc([c.kind, c.platform, c.ways[0]?.value].filter(Boolean).join(' · '))}</small></span><span class="rel-n" data-s="${esc(c.status)}">${esc(c.status)}</span></button>`;
  const adviceRow = x => `<button type="button" class="cal-row rel-row${side.id === x.id ? ' on' : ''}" data-act="open-a" data-id="${esc(x.id)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(x.title)}</b><small>${esc([x.game, x.cost].join(' · '))}</small></span><span class="rel-n" data-a="${esc(x.status)}">${esc(x.status)}</span></button>`;
  function drawMain() {
    const box = page.querySelector('.cal-main');
    if (S()) { if (ship[tab]) { fill(box, S().rows(ship[tab], side), 'main', S().empty); box.querySelector('.ship-foot').innerHTML = S().foot(ship[tab]); } }
    else if (tab === 'advice') fill(box, data.advice.map(adviceRow), 'main', '还没有建议。发行专员每天找机会时，值得做的会放到这里');
    else if (tab === 'keys') {
      fill(box, data.kinds.map(kindRow), 'main', '还没有激活码，点「导入」贴进来');
    } else fill(box, shown().map(contactRow), 'main', q || status ? '没搜到' : '还没有联系人');
  }
  function draw() {
    if (!data || view !== 'rel') return;
    page.dataset.tab = tab;
    const kinds = [['advice', '建议', data.advice.filter(x => x.status === '等你定').length], ['keys', '激活码', data.left], ['contacts', '联系人', data.contacts.length], ...Object.entries(ships).map(([k, s]) => [k, s.name, ship[k] ? s.count(ship[k]) : data.ship?.[k] ?? null])];
    const box = page.querySelector('.cal-main'), typing = document.activeElement?.id === 'rel-q';
    if (box.dataset.tab !== tab) {
      box.dataset.tab = tab;
      box.innerHTML = `<header class="cal-head rel-head"><button type="button" class="link-quiet" data-act="home">‹ 发行部</button><span class="rel-tabs"></span><span class="ship-head"></span>
        ${tab === 'contacts' ? `<select id="rel-s" aria-label="状态">${opt('', '全部状态', status)}${data.statuses.map(s => opt(s, s, status)).join('')}</select><input id="rel-q" type="search" placeholder="搜名字、地址" aria-label="搜联系人" autocomplete="off" value="${esc(q)}">` : ''}</header>
        <div class="cal-list"></div><footer>${tab === 'keys' ? '<button type="button" class="button primary" data-act="import">导入</button><button type="button" class="button subtle" data-act="give">导出</button>' : tab === 'advice' ? '' : S() ? '<span class="ship-foot"></span>' : '<button type="button" class="button primary" data-act="add-c">加一个</button>'}${pager('main')}</footer>`;
    }
    box.querySelector('.rel-tabs').innerHTML = kinds.map(([k, name, n]) => `<button type="button" class="mem-kind ${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${name}${n === null ? '' : `<b>${n}</b>`}</button>`).join('');
    const h = page.querySelector('.ship-head'); if (h && !h.contains(document.activeElement)) h.innerHTML = S()?.head && ship[tab] ? S().head(ship[tab]) : '';
    drawMain();
    if (typing) $('#rel-q')?.focus();
    drawSide();
  }

  // ---- 右边
  const giveRow = g => `<button type="button" class="cal-row rel-row${g.returnedAt ? ' done' : ''}" data-act="open-g" data-id="${esc(g.id)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(g.to)}</b><small>${esc([day(g.at), g.gameName, g.edition === '正式版' ? '' : g.edition, g.returnedAt ? '退回了' : g.contentUrl ? '出了内容' : g.activatedAt ? '激活了' : ''].filter(Boolean).join(' · '))}</small></span><span class="rel-n">${g.count} 个</span></button>`;
  const games = () => [...new Map(data.stock.map(b => [b.game, b.gameName]))];
  const formEnd = (ok, more = '') => `<p class="error"></p><menu>${more}<i class="hr-gap"></i><button type="button" class="button subtle" data-act="back">取消</button><button class="button primary">${ok}</button></menu>`;
  const SIDE = {
    list() {
      const warn = data.clashes.length ? `<p class="error">有 ${data.clashes.length} 个码发重了：${esc(data.clashes[0].code)} 给了 ${esc(data.clashes[0].to.join('、'))}</p>` : '';
      return { html: `<h3>发出去的</h3>${warn}<div class="cal-list"></div><footer>${pager('side')}</footer>`, rows: data.gives.map(giveRow), empty: '还没发过' };
    },
    give() {   // 导出：从一种里取几个，记下给了谁，免得发重
      const left = data.kinds.filter(k => k.left && k.color !== '红'), of = left.find(k => k.id === side.of) || left[0];
      if (!of) return { html: '<p class="muted rel-pick">没有能导出的激活码</p>' };
      return { html: `<form class="cal-form" data-op="give"><h3>导出</h3><label>哪一种<select name="kind">${left.map(k => opt(k.id, `${kindName(k)}（${k.left}）`, of.id)).join('')}</select></label>
        ${input('to', '给谁', side.to || '', 'maxlength="80"')}<div class="cal-two">${input('count', '几个', '1', 'inputmode="numeric"')}${input('note', '备注', '', 'maxlength="200"')}</div>
        ${side.again ? '<label class="rel-check"><input type="checkbox" name="again"> 拿过了，再给一次</label>' : ''}${side.pre ? '<label class="rel-check"><input type="checkbox" name="pre"> 给媒体、测试用的，不会拿去卖</label>' : ''}${formEnd('导出')}</form>` };
    },
    import() {
      return { html: `<form class="cal-form" data-op="import"><h3>导入一批</h3>${select('game', '游戏', [...games(), ['', '别的游戏']], games()[0]?.[0] || '')}
        <div class="cal-two rel-new">${input('gameName', '游戏名')}${input('appid', 'Steam 链接')}</div><div class="cal-two">${select('edition', '版本', data.editions, '正式版')}${select('color', '颜色', [['', '不知道'], ...data.colors], '蓝')}</div>
        <div class="cal-two">${select('source', '来源', data.sources, '自有')}<span class="rel-got">${input('from', '谁发来的')}</span></div><label class="cal-note">激活码<textarea name="text" spellcheck="false" placeholder="整个文件贴进来就行，会自己挑出码"></textarea></label>${formEnd('导入')}</form>` };
    },
    got() {   // 刚取出来的 / 点开一条看
      const g = side.give, live = !g.returnedAt;
      return { html: `<h3>${esc(g.to)}</h3><div class="rel-facts"><p>${esc(`《${g.gameName}》${g.edition}　${g.count} 个`)}</p><p class="muted">${esc([day(g.at), g.by === '你' ? '' : g.by, g.note].filter(Boolean).join(' · '))}</p>
        ${g.code ? `<p class="rel-code">${esc(g.code)}</p>` : ''}${!live ? '<p class="muted">已经退回库存</p>' : `<p>${g.count > 1 ? `激活了 ${g.activated} 个` : g.activatedAt ? `${esc(g.activatedAt)} 激活` : '还没激活'}</p>`}
        ${g.contentUrl ? `<p class="rel-url" title="${esc(g.contentUrl)}">${esc(g.contentUrl)}</p>` : ''}</div>
        ${live && g.code ? `<form class="cal-form rel-mark" data-op="mark">${input('activated', '哪天激活的', g.activatedAt || '', 'placeholder="2026-12-24，没激活就空着"')}${input('url', '对方做的内容', g.contentUrl || '', 'placeholder="视频、文章的网址"')}<p class="error"></p><menu><button class="button subtle">记下</button></menu></form>` : '<i class="hr-gap"></i>'}
        <footer><button type="button" class="link-quiet" data-act="back">‹ 返回</button><i class="hr-gap"></i>${live && g.activated < g.count ? '<button type="button" class="link-quiet danger" data-act="return">退回库存</button>' : ''}${live ? '<button type="button" class="button primary" data-act="save">存成文件</button><button type="button" class="button subtle" data-act="copy">复制</button>' : ''}</footer>` };
    },
    advice() {
      const x = data.advice.find(y => y.id === side.id);
      if (!x) { side = home(); return SIDE[side.kind](); }
      const p = (t, v) => `<p class="adv-p"><b>${t}</b>${esc(v)}</p>`, open = x.status === '等你定';
      const links = x.links.map(l => `<a href="${esc(l)}" title="${esc(l)}">${esc(l.replace(/^https?:\/\/(www\.)?/, '').split('/')[0])}</a>`).join('');
      return { html: `<h3>${esc(x.title)}</h3><div class="adv"><p class="muted adv-meta"><span>${esc([x.game, x.by, day(x.createdAt)].join(' · '))}</span>${links}</p>
        ${open ? '' : `<p class="adv-meta"><span>你定的：${esc([x.status, x.reply].filter(Boolean).join('，'))}</span>${x.work ? '<button type="button" class="link-quiet" data-act="adv-work">看这件事</button>' : ''}</p>`}
        ${p('为什么', x.why)}${p('怎么做', x.how)}${open ? `<div class="adv-two">${p('要花多少', x.cost)}${p('做不成', x.risk)}</div>` : ''}</div>
        <i class="hr-gap"></i><footer>${[['做', 'button primary'], ['先放着', 'button subtle'], ['不做', 'button subtle']].filter(([s]) => s !== x.status).map(([s, c]) => `<button type="button" class="${c}" data-act="decide" data-s="${s}">${s}</button>`).join('')}<form class="cal-form adv-say" data-op="none"><input name="reply" autocomplete="off" maxlength="60" aria-label="补一句" placeholder="${open ? '想补一句就写' : '改主意就写一句'}"></form></footer>` };
    },
    pick() { if (tab === 'advice') return { html: '<p class="muted rel-pick">点左边一条看为什么、怎么做、要花多少</p>' }; return { html: '<p class="muted rel-pick">点左边一个人看联系记录</p>' }; },
    contact() {
      const c = data.contacts.find(x => x.id === side.id);
      if (!c) { side = { kind: 'pick' }; return SIDE.pick(); }
      const had = data.gives.filter(g => !g.returnedAt && g.to.toLowerCase() === c.name.toLowerCase());
      const rows = [...c.log].reverse().map(l => `<div class="cal-row rel-row rel-log"><span class="cal-dot"></span><span class="cal-t" title="${esc(l.text)}"><b>${esc(l.text)}</b><small>${esc(`${l.date} · ${l.dir === '对方' ? '对方' : '我发的'}`)}</small></span></div>`);
      return { html: `<h3>${esc(c.name)}</h3><div class="rel-facts"><p class="muted">${esc([c.status, c.kind, c.platform, ...c.games].filter(Boolean).join(' · '))}</p>${c.ways.slice(0, 3).map(w => `<p class="rel-way"><span>${esc(w.kind)}</span><b title="${esc(w.value)}">${esc(w.value)}</b></p>`).join('')}${c.ways.length > 3 ? `<p class="muted">还有 ${c.ways.length - 3} 个，点「改」看</p>` : ''}${c.note ? `<p class="rel-memo" title="${esc(c.note)}">${esc(c.note)}</p>` : ''}${had.length ? `<p class="muted">拿过码：${esc(had.map(g => `《${g.gameName}》${day(g.at)}`).join('、'))}</p>` : ''}</div>
        <div class="cal-list"></div><footer><button type="button" class="button primary" data-act="log">记一笔</button><button type="button" class="button subtle" data-act="give-c">给激活码</button><button type="button" class="link-quiet" data-act="edit-c">改</button>${pager('side')}</footer>`, rows, empty: '还没有联系记录' };
    },
    log() { return { html: `<form class="cal-form" data-op="log"><h3>${esc(side.name)}</h3><div class="cal-two">${select('dir', '谁发的', [['我', '我'], ['对方', '对方']], '我')}${input('date', '哪天', data.today)}</div><label class="cal-note">说了什么<textarea name="text" maxlength="500"></textarea></label>${formEnd('记下')}</form>` }; },
    edit() {
      const c = data.contacts.find(x => x.id === side.id) || { ways: [], links: [], games: [] };
      return { html: `<form class="cal-form" data-op="contact"><h3>${c.id ? '改联系人' : '加联系人'}</h3>${input('name', '名字', c.name, 'maxlength="80"')}<div class="cal-two">${select('kind', '类型', data.contactKinds, c.kind || '主播')}${select('status', '状态', data.statuses, c.status || '没联系')}</div>
        ${input('platform', '主要在哪', c.platform, 'maxlength="30" placeholder="YouTube、B站……"')}<label class="cal-note">联系方式，一行一个<textarea name="ways" spellcheck="false" placeholder="邮箱 a@b.com">${esc(c.ways.map(w => `${w.kind} ${w.value}`).join('\n'))}</textarea></label>${input('note', '备注', c.note, 'maxlength="500"')}${formEnd('保存', c.id ? '<button type="button" class="link-quiet danger" data-act="del-c">删除</button>' : '')}</form>` };
    },
  };
  function drawSide(force) {
    const box = page.querySelector('.cal-side');
    if (!force && box.querySelector('form')?.matches(':focus-within, [data-dirty]')) return;   // 正在填：别冲掉
    if (S() && !ship[tab]) { box.innerHTML = ''; return; }
    const r = S() ? (S().side[side.kind] || S().side.none)(ship[tab], side, api) : SIDE[side.kind]();
    box.innerHTML = r.html;
    if (r.rows) fill(box, r.rows, 'side', r.empty);
    if (r.long) longText(box);
    const f = box.querySelector('form');
    if (!f) return;
    if (S()) { f.querySelector('input:not([readonly], [type=hidden]), textarea, select')?.focus(); f.addEventListener('input', () => { f.dataset.dirty = '1'; }); return; }
    if (!['got', 'advice'].includes(side.kind)) f.querySelector('input, textarea, select')?.focus();
    const show = () => { const n = f.querySelector('.rel-new'), g = f.querySelector('.rel-got'); if (n) n.hidden = !!f.game.value; if (g) g.hidden = f.source.value !== '收到'; };
    f.addEventListener('change', show); show();
    f.addEventListener('input', () => { f.dataset.dirty = '1'; });
  }
  /** 长文字按栏翻页，不滚动 */
  function longText(box) {
    const t = box.querySelector('.rel-long'), pg = box.querySelector('.cal-pager'); t.style.columnWidth = `${t.clientWidth}px`;
    const n = Math.max(1, Math.round(t.scrollWidth / (t.clientWidth || 1))), i = pageNo.side = Math.min(pageNo.side, n - 1);
    t.scrollLeft = i * t.clientWidth; pg.hidden = n < 2; pg.children[1].textContent = `${i + 1} / ${n}`; pg.firstElementChild.disabled = !i; pg.lastElementChild.disabled = i === n - 1;
  }
  const go = (next, keep) => { side = next; if (!keep) pageNo.side = 0; drawMain(); drawSide(true); };
  const home = () => {
    if (S()) return ship[tab] ? S().home(ship[tab]) : { kind: 'none' };
    const first = tab === 'advice' && data?.advice.find(x => x.status === '等你定');   // 有等着定的，直接打开第一条
    return first ? { kind: 'advice', id: first.id } : { kind: tab === 'keys' ? 'list' : 'pick' };
  };
  const say = (f, m) => { f.querySelector('.error').textContent = m; };

  page.innerHTML = '<div class="cal-main"></div><aside class="cal-side"></aside>';
  page.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (busy) return;   // 连点两下不能发两个
    const f = ev.target, op = f.dataset.op, v = Object.fromEntries(new FormData(f));
    busy = true;
    try {
      if (S()) return await S().submit(op, v, f, ctx());
      if (op === 'give') {
        const [game, edition] = v.kind.split('|'), id = await run('give', { ...v, game, edition, again: v.again === 'on', pre: v.pre === 'on' });
        await load(); go({ kind: 'got', give: data.gives.find(g => g.id === id) });
      } else if (op === 'import') {
        const r = await run('import', v);
        await load(); go({ kind: 'list' }); toast(`导入 ${r.added} 个${r.skipped ? `，${r.skipped} 个已经有了` : ''}`);
      } else if (op === 'mark') {
        const id = side.give.id;
        await run('mark', { code: side.give.code, ...v });
        await load(); go({ kind: 'got', give: data.gives.find(g => g.id === id) }); toast('记下了');
      } else if (op === 'log') { const id = side.id; await run('log', { id, ...v }); await load(); go({ kind: 'contact', id }); }
      else if (op === 'contact') { const id = await run('contact', { ...(side.id ? { id: side.id } : {}), ...v }); await load(); go({ kind: 'contact', id }); }
    } catch (e) {
      if (op === 'give' && /已经拿过/.test(e.message) && !side.again || op === 'give' && /黄码/.test(e.message) && !side.pre) {   // 补一个勾，填的不丢
        side = { ...side, ...(/黄码/.test(e.message) ? { pre: true } : { again: true }) };
        drawSide(true);
        const n = page.querySelector('.cal-side form');
        for (const [k, x] of Object.entries(v)) if (n.elements[k] && n.elements[k].type !== 'checkbox') n.elements[k].value = x; else if (n.elements[k]) n.elements[k].checked = true;
        return say(n, e.message);
      }
      say(f, e.message);
    } finally { busy = false; }
  });
  page.addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    try {
      if (b.dataset.pg) { pageNo[b.dataset.w] += +b.dataset.pg; return b.dataset.w === 'main' ? drawMain() : drawSide(true); }
      if (act === 'home') { const p = projects.find(x => x.room === 'publishing'); return p && openProject(p.id); }
      if (act === 'tab') { tab = b.dataset.tab; pageNo = { main: 0, side: 0 }; side = home(); draw(); drawSide(true); if (S()) { const had = ship[tab]; await load(); if (!had) go(home()); } return; }
      if (S()) return await S().act(act, b, ctx());
      if (act === 'back') return go(side.id && side.kind !== 'contact' ? { kind: 'contact', id: side.id } : home());
      if (act === 'give' || act === 'import') return go({ kind: act });
      if (act === 'kind') return go({ kind: 'give', of: id });
      if (act === 'save') { const n = await run('save', { id: side.give.id }); return n && toast(`存好了 ${n} 个`); }
      if (act === 'open-g') return go({ kind: 'got', give: data.gives.find(g => g.id === id) });
      if (act === 'open-a') return go({ kind: 'advice', id });
      if (act === 'adv-work') { const w = data.advice.find(y => y.id === side.id).work; return openProject(w.project, w.id); }
      if (act === 'decide') {
        const x = await run('decide', { id: side.id, status: b.dataset.s, reply: page.querySelector('.adv-say [name=reply]').value });
        toast(x.status === '做' ? '在发行部开了一件事，点进去派给谁' : x.status === '不做' ? '记下了，以后不再提' : '先放着');
        await load(); return go(x.status === '做' ? { kind: 'advice', id: x.id } : home());
      }
      if (act === 'open-c') return go({ kind: 'contact', id });
      if (act === 'add-c') return go({ kind: 'edit' });
      if (act === 'edit-c') return go({ kind: 'edit', id: side.id });
      if (act === 'log') return go({ kind: 'log', id: side.id, name: data.contacts.find(c => c.id === side.id).name });
      if (act === 'give-c') return go({ kind: 'give', id: side.id, to: data.contacts.find(c => c.id === side.id).name });
      if (act === 'copy') { const list = await run('codes', { id: side.give.id }); await navigator.clipboard.writeText(list.join('\n')); return toast(`复制了 ${list.length} 个`); }
      if (act === 'return' || act === 'del-c') {
        if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = act === 'return' ? '再点一次退回' : '再点一次删除'; return; }
        if (act === 'return') { const n = await run('back', { id: side.give.id }); toast(`退回 ${n} 个`); } else await run('del-contact', { id: side.id });
        await load(); return go(home());
      }
    } catch (e) { toast(e.message); }
  });
  let timer = 0;
  page.addEventListener('input', ev => { if (ev.target.id !== 'rel-q') return; clearTimeout(timer); timer = setTimeout(() => { q = $('#rel-q').value.trim(); pageNo.main = 0; drawMain(); }, 150); });
  page.addEventListener('change', async ev => {
    if (ev.target.id === 'ship-game') { S().pick(ev.target.value); ev.target.blur(); pageNo = { main: 0, side: 0 }; try { await load(); go(home()); } catch (e) { toast(e.message); } return; }
    if (S()) return S().change?.(ev, ctx());
    if (ev.target.id === 'rel-s') { status = ev.target.value; pageNo.main = 0; drawMain(); } });
  let soon = 0;
  window.mass.onEvent(e => { if (!['release', 'synced'].includes(e?.type) || view !== 'rel' || soon) return; soon = setTimeout(() => { soon = 0; load().catch(() => {}); }, 300); });
  new ResizeObserver(() => { if (view === 'rel' && data) { drawMain(); drawSide(); } }).observe(page);
  window.MassRelease = { open: async (t, id) => { tab = t || tab;   /* 不说哪页就回上次那页 */ side = home(); pageNo = { main: 0, side: 0 }; page.querySelector('.cal-main').dataset.tab = ''; showView('rel'); try { await load(); go(id ? { kind: 'advice', id } : home()); } catch (e) { toast(e.message); } } };
})();
