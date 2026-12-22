// 「团队」页：洞洞板上每个 bot 一张员工证，点了翻面，右边没人做的事拖到证上就派给它。
// 数据每次整份从主进程取（team:get），画的时候按 bot / 事的编号就地更新：证和纸条的元素不重建，
// 翻着的不会翻回去、正拖着的不会断、动效不会从头播。
(() => {
  const page = $('#team'), nav = $('#team-link');
  const wall = document.createElement('div');
  wall.className = 'tb-wall';
  wall.innerHTML = '<div class="tb-rack"></div>';
  const rack = wall.firstChild;
  const tray = document.createElement('aside');
  tray.className = 'tb-tray';
  tray.innerHTML = '<div class="tb-slips"></div><nav class="tb-pager" hidden><button type="button" data-page="-1" aria-label="上一页">‹</button><span></span><button type="button" data-page="1" aria-label="下一页">›</button></nav>';
  const slipBox = tray.firstChild, pager = tray.lastChild;
  page.append(wall, tray);

  const svg = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const icons = {
    chip: svg('<rect x="5.5" y="5.5" width="9" height="9" rx="2"/><path d="M8 2.5v3M12 2.5v3M8 14.5v3M12 14.5v3M2.5 8h3M2.5 12h3M14.5 8h3M14.5 12h3"/>'),
    pc: svg('<rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7.5 17h5M10 13.5V17"/>'),
    unplug: svg('<rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7.5 17h5M10 13.5V17M8 6.8l4 4M12 6.8l-4 4"/>'),
    done: svg('<circle cx="10" cy="10" r="7"/><path d="m6.8 10.2 2.3 2.3 4.2-4.6"/>'),
  };
  const emote = {
    waiting: '<span class="tb-emote"><b>?</b></span>',
    error: '<span class="tb-emote"><b>!</b></span>',
    offline: '<span class="tb-zzz"><i>z</i><i>z</i><i>Z</i></span>',
  };
  const LABEL = { idle: '空闲', working: '干活中', waiting: '等你', offline: '那台不在线', paused: '停用', error: '出错' };
  const NOTE = { run: '在做', ask: '等你', wait: '排队', bad: '没做成', off: '没做', ok: '' };
  const HUES = [158, 24, 268, 205, 330, 46];
  const money = n => `$${n.toFixed(n < 0.01 ? 4 : 2)}`;
  const barcode = id => {
    let n = [...id].reduce((s, c) => (s * 31 + c.codePointAt(0)) % 251, 7), x = 0, out = '';
    while (x < 92) { n = (n * 73 + 41) % 251; const w = 1 + n % 3; out += `M${x} 0h${w}v14h-${w}z`; x += w + 1 + (n >> 3) % 3; }
    return `<svg class="tb-bar" viewBox="0 0 96 14" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="${out}"/></svg>`;
  };

  // ------------------------------------------------ 工牌 / 办公室，两种看法吃同一份 data
  const looks = document.createElement('div');
  looks.className = 'tb-looks';
  looks.innerHTML = `
    <button type="button" data-look="badges" title="工牌" aria-label="工牌">${svg('<rect x="4.5" y="4.5" width="11" height="13" rx="2"/><path d="M8 2.5v2h4v-2"/><circle cx="10" cy="9.5" r="1.8"/><path d="M7.5 14h5"/>')}</button>
    <button type="button" data-look="office" title="办公室" aria-label="办公室">${svg('<path d="M2.5 11h15M4 11v6M16 11v6"/><rect x="6" y="3.5" width="8" height="5.5" rx="1"/>')}</button>`;
  page.append(looks);
  const office = window.MassOffice({ page, label: LABEL, hue: b => HUES[b.face], money, icon: icons.done, arrange, onPick: pick });
  function setLook(look) {
    const inOffice = look === 'office';
    wall.hidden = tray.hidden = inOffice;
    for (const b of looks.children) b.setAttribute('aria-pressed', String(b.dataset.look === look));
    office.show(inOffice);
  }
  looks.addEventListener('click', e => {
    const b = e.target.closest('[data-look]');
    if (b) setLook(b.dataset.look);
  });
  let spot = null, spotTimer = null;
  /** 办公室里点了谁：回到工牌，滚到那张证，亮一下 */
  function pick(id) {
    setLook('badges');
    const h = hangs.get(id);
    if (!h) return;
    h.badge.focus({ preventScroll: true });
    const r = h.el.getBoundingClientRect(), w = wall.getBoundingClientRect();
    wall.scrollTop += r.top - w.top - Math.max(0, (w.height - r.height) / 2);
    clearTimeout(spotTimer);
    spot?.classList.remove('spot');
    spot = h.el;
    spot.classList.add('spot');
    spotTimer = setTimeout(() => { spot?.classList.remove('spot'); spot = null; }, 1600);
  }

  // ------------------------------------------------ 工牌墙一屏放下：每种列数都试一遍，取缩得最少的；一样时取列少的
  // 一张证 212 宽，挂绳露出 37 高 + 证 310（主管 335）；列间 24、排间 16。悬停会放大 3.5%，四周留一点
  const MIN_K = .55;   // 再小字就看不清了：只有人多到这一步才不得不滚
  function fitWall() {
    const cs = getComputedStyle(wall);
    const W = wall.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16;
    const H = wall.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 16;
    if (wall.hidden || W <= 0 || H <= 0) return;
    const n = Math.max(1, data.bots.length), lead = data.bots.some(b => b.lead) ? 25 : 0;
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const k = Math.min(1, W / (cols * 212 + (cols - 1) * 24), H / (rows * 347 + lead + (rows - 1) * 16));
      if (!best || k > best.k + 1e-3) best = { cols, k };
    }
    rack.style.setProperty('--cols', best.cols);
    rack.style.setProperty('--k', Math.max(MIN_K, best.k).toFixed(3));
    wall.style.overflowY = best.k < MIN_K ? 'auto' : '';
  }
  new ResizeObserver(fitWall).observe(wall);

  let data = { bots: [], todos: [] };
  const flipped = new Set();
  const hangs = new Map();   // bot 编号 → { el, badge, card, front, back, html }
  const slips = new Map();   // 事编号 → 纸条元素
  const assigning = new Set();
  let drag = null;

  function frontHtml(b) {
    const t = b.today;
    return `
      <div class="tb-head"><span class="tb-org">MASS</span><span class="tb-slot"></span><span class="tb-led" title="${esc(b.off || LABEL[b.state])}"></span></div>
      <div class="tb-photo"><span class="tb-px">${document.body.classList.contains('g-on') ? `<img class="tb-pixface" src="../assets/team/c/face_${b.face}.png" alt="" draggable="false">` : `<img src="../assets/team/a/avatar-${b.face + 1}.svg" alt="" draggable="false">`}</span>${emote[b.state] || ''}</div>
      <div class="tb-info">
      <div class="tb-name">${esc(b.name)}</div>
      <div class="tb-duty" title="${esc(b.duty)}">${esc(b.duty)}</div>
      <div class="tb-prog"><i></i></div>
      <div class="tb-facts">
        <span>${icons.chip}${esc(modelLabel(b.model, bots.find(x => x.id === b.id)?.device))}</span>
        ${b.device ? `<span>${b.state === 'offline' && !b.off ? icons.unplug : icons.pc}${esc(b.device)}</span>` : ''}
      </div>
      <div class="tb-foot">
        ${t && t.cost > 0 ? `<span class="tb-cost" title="今天">${money(t.cost)}</span>` : ''}
        ${barcode(b.id)}
        ${t ? `<span class="tb-done" title="今天做完">${icons.done}${t.done}</span>` : ''}
      </div>
      </div>
      <div class="tb-gloss"></div>`;
  }

  function backHtml(b, i) {
    const t = b.today;
    const act = r => (r.stop ? runAct(r.stop) : r.job ? jobAct(r.job, r.action) : '');
    const rows = b.recent.map(r => `<li class="k-${r.kind}"><i></i><span title="${esc(r.title)}">${esc(r.title)}</span><em>${r.cost ? money(r.cost) : NOTE[r.kind]}</em>${act(r)}</li>`);
    if (b.chat) rows.unshift('<li class="k-run"><i></i><span>聊天</span><em>在做</em><button class="link-quiet" data-act="chat-stop">停</button></li>');
    const foot = t && (t.cost > 0 || t.done) ? `<div class="tb-back-foot">${t.cost > 0 ? `<span>今天<b>${money(t.cost)}</b></span>` : ''}${t.done ? `<span>做完<b>${t.done}</b></span>` : ''}</div>` : '';
    return `
      <div class="tb-stripe"></div>
      <div class="tb-back-head"><span>${esc(b.name)}</span><span class="tb-no">No.${String(i + 1).padStart(3, '0')}</span></div>
      <ul>${rows.join('')}</ul>
      ${foot}
      <div class="tb-gloss"></div>`;
  }

  function makeHang(id) {
    const el = document.createElement('div');
    el.className = 'tb-hang';
    el.innerHTML = `
      <span class="tb-peg"></span>
      <svg class="tb-strap" viewBox="0 0 80 54" aria-hidden="true">
        <path class="band" d="M14 0 36 40h8L66 0H55L40 29 25 0z"/>
        <path class="stitch" d="M19.5 0 40 36 60.5 0"/>
        <rect class="metal" x="32" y="36" width="16" height="10" rx="3"/>
        <rect class="metal" x="36.5" y="44" width="7" height="10" rx="2.5"/>
      </svg>
      <div class="tb-badge" role="button" tabindex="0">
        <div class="tb-card"><div class="tb-face tb-front"></div><div class="tb-face tb-back" inert></div></div>
      </div>`;
    const badge = el.querySelector('.tb-badge');
    badge.dataset.drop = id;
    return { el, badge, card: el.querySelector('.tb-card'), front: el.querySelector('.tb-front'), back: el.querySelector('.tb-back'), html: {} };
  }

  function showSide(h, id) {
    const on = flipped.has(id);
    h.card.classList.toggle('flipped', on);
    h.front.inert = on;
    h.back.inert = !on;
  }

  /** 按 list 的顺序放进 box：已经在对的位置上的元素不动（挪一下动效就会重播） */
  function arrange(box, list) {
    list.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null); });
    while (box.children.length > list.length) box.lastElementChild.remove();
  }

  function render() {
    const els = data.bots.map((b, i) => {
      let h = hangs.get(b.id);
      if (!h) { h = makeHang(b.id); hangs.set(b.id, h); }
      for (const s of Object.keys(LABEL)) h.el.classList.toggle(`s-${s}`, s === b.state);
      h.el.classList.toggle('lead', b.lead);
      h.el.style.setProperty('--h', HUES[b.face]);
      h.badge.setAttribute('aria-label', `${b.name}，${b.off || LABEL[b.state]}`);
      const front = frontHtml(b), back = backHtml(b, i);
      if (h.html.front !== front) h.front.innerHTML = h.html.front = front;
      if (h.html.back !== back) h.back.innerHTML = h.html.back = back;
      showSide(h, b.id);
      return h.el;
    });
    for (const id of [...hangs.keys()]) if (!data.bots.some(b => b.id === id)) { hangs.delete(id); flipped.delete(id); }
    arrange(rack, els);
    fitWall();
    office.render(data.bots);

    const list = data.todos.map(t => {
      let el = slips.get(t.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'tb-slip';
        el.dataset.todo = t.id;
        el.innerHTML = '<span class="tb-slip-title"></span><span class="tb-slip-from"></span>';
        slips.set(t.id, el);
      }
      if (el.firstChild.textContent !== t.title) el.firstChild.textContent = t.title;
      if (el.lastChild.textContent !== t.project) el.lastChild.textContent = t.project;
      return el;
    });
    for (const id of [...slips.keys()]) if (!data.todos.some(t => t.id === id)) slips.delete(id);
    if (drag && !slips.has(drag.id)) finishDrag();   // 拖着的工夫这件事被别处派走了
    arrange(slipBox, list);
    paginate();
  }

  // ------------------------------------------------ 右栏放不下就分页，不滚
  let trayPage = 0;
  function paginate() {
    const slips = [...slipBox.children];
    for (const el of slips) el.hidden = false;
    pager.hidden = true;
    const room = slipBox.clientHeight;
    if (!room || slipBox.scrollHeight <= room + 1) { trayPage = 0; return; }
    pager.hidden = false;
    const avail = slipBox.clientHeight, gap = parseFloat(getComputedStyle(slipBox).rowGap) || 0;
    const pages = [[]];
    let used = 0;
    for (const el of slips) {
      const h = el.offsetHeight;
      if (pages.at(-1).length && used + h > avail) { pages.push([]); used = 0; }
      pages.at(-1).push(el);
      used += h + gap;
    }
    if (drag) {   // 拖着的那张所在的页别翻走
      const i = pages.findIndex(p => p.includes(drag.src));
      if (i >= 0) trayPage = i;
    }
    trayPage = Math.min(trayPage, pages.length - 1);
    pages.forEach((p, i) => { for (const el of p) el.hidden = i !== trayPage; });
    pager.children[1].textContent = `${trayPage + 1} / ${pages.length}`;
    pager.children[0].disabled = trayPage === 0;
    pager.children[2].disabled = trayPage === pages.length - 1;
  }
  pager.addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    trayPage = Math.max(0, trayPage + Number(b.dataset.page));
    paginate();
  });
  new ResizeObserver(() => paginate()).observe(tray);

  let seq = 0, timer = null;
  async function load() {
    const mine = ++seq;
    try {
      const next = await call(window.mass.team());
      if (mine !== seq) return;   // 后发的那次已经在路上
      data = next;
      render();
    } catch (error) { toast(error.message); }
  }
  function soon() {
    if (view !== 'team' || timer) return;
    timer = setTimeout(() => { timer = null; load(); }, 120);
  }
  window.mass.onEvent(e => { if (['changed', 'synced', 'busy', 'idle'].includes(e.type)) soon(); });
  setInterval(() => { if (view === 'team' && !document.hidden) load(); }, 30000);   // 那台掉线、跨了零点这类没有事件

  // 进来先看哪种：大楼（像素主题）里办公室就在楼上，窗口里看工牌（角色卡）；别的主题也先看工牌
  const firstLook = () => 'badges';
  nav.addEventListener('click', () => { current = null; renderProjects(); setLook(firstLook()); showView('team'); renderBots(); load(); });
  setLook(firstLook());

  // ------------------------------------------------ 翻面、停、撤回
  function flip(badge) {
    const id = badge.dataset.drop, h = hangs.get(id);
    if (!h) return;
    if (!flipped.delete(id)) flipped.add(id);
    showSide(h, id);
  }
  page.addEventListener('click', async e => {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      if (btn.dataset.act === 'run-stop') await doRunStop(btn);
      else if (btn.dataset.act === 'job-act') await doJobAct(btn);
      else if (btn.dataset.act === 'chat-stop') {
        btn.disabled = true;
        try { await call(window.mass.abort(btn.closest('.tb-badge').dataset.drop)); }
        catch (error) { toast(error.message); btn.disabled = false; }
      }
      soon();
      return;
    }
    const badge = e.target.closest('.tb-badge');
    if (badge) flip(badge);
  });
  page.addEventListener('keydown', e => {
    if (!e.target.matches('.tb-badge') || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    flip(e.target);
  });

  // ------------------------------------------------ 拖一件事到证上
  async function assign(botId, workId) {
    if (assigning.has(workId)) return;
    assigning.add(workId);
    try {
      const r = await call(window.mass.teamAssign(botId, workId));
      if (r.status === 'queued' && data.bots.find(b => b.id === botId)?.state === 'offline') toast(`排队了，等 ${r.device} 开机`);
    } catch (error) { toast(error.message); }
    finally { assigning.delete(workId); load(); }
  }
  function mark(el) {
    if (drag.over === el) return;
    drag.over?.classList.remove('catch', 'deny');
    drag.over = el;
    const no = !!el && !!data.bots.find(b => b.id === el.dataset.drop)?.deny;
    el?.classList.add(no ? 'deny' : 'catch');
    drag.ghost.classList.toggle('denied', no);
    drag.ghost.classList.toggle('over', !!el && !no);
  }
  function move(e) {
    if (!drag) return;
    drag.ghost.style.setProperty('--x', e.clientX - drag.dx + 'px');
    drag.ghost.style.setProperty('--y', e.clientY - drag.dy + 'px');
    mark(document.elementFromPoint(e.clientX, e.clientY)?.closest('.tb-badge') || null);
  }
  function finishDrag() {
    const d = drag;
    drag = null;
    d.over?.classList.remove('catch', 'deny');
    d.ghost.remove();
    d.src.classList.remove('lifted');
    page.classList.remove('dragging');
  }
  page.addEventListener('pointerdown', e => {
    const src = e.target.closest('[data-todo]');
    if (!src || e.button !== 0 || drag || assigning.has(src.dataset.todo)) return;
    e.preventDefault();
    const r = src.getBoundingClientRect(), ghost = src.cloneNode(true);
    ghost.removeAttribute('data-todo');
    ghost.classList.add('ghost');
    ghost.style.setProperty('--w', r.width + 'px');
    document.body.append(ghost);
    drag = { id: src.dataset.todo, src, ghost, dx: e.clientX - r.left, dy: e.clientY - r.top, over: null };
    src.classList.add('lifted');
    page.classList.add('dragging');
    move(e);
  });
  function end(e) {
    if (!drag) return;
    const { id, over } = drag;
    finishDrag();
    if (e.type !== 'pointerup' || !over || view !== 'team') return;
    const bot = data.bots.find(b => b.id === over.dataset.drop);
    if (!bot) return;
    if (bot.deny) return toast(bot.deny);
    assign(bot.id, id);
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);

  // ------------------------------------------------ 悬停时证件朝指针微微倾斜，高光跟着走
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let tilted = null;
  const untilt = () => {
    if (!tilted) return;
    for (const k of ['--rx', '--ry', '--gx', '--gy']) tilted.style.removeProperty(k);
    tilted = null;
  };
  page.addEventListener('pointermove', e => {
    const el = e.target.closest('.tb-badge');
    if (el !== tilted) untilt();
    if (!el || still.matches || drag) return;
    tilted = el;
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--rx', ((.5 - y) * 9).toFixed(2) + 'deg');
    el.style.setProperty('--ry', ((x - .5) * 12).toFixed(2) + 'deg');
    el.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
    el.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
  });
  page.addEventListener('pointerleave', untilt);
})();
