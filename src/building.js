// 像素办公室主题：整个 Mass 是一栋楼。左边是楼的剖面，每层一个房间，点哪层进哪页；右边每页顶上画着这个房间。
// 从上往下：楼顶招牌 → 工具房（设置、新建 bot）→ 会议室（一个项目一间）→ 资料库（大脑）→ 工作间（团队，一个 bot 一张桌）→ 大堂（现在）。
// 房间跟着真状态：谁在干活谁的屏幕亮、手在打字；有事等你，大堂前台冒气泡；项目还有几件事，白板上就贴几张便签。
// 只在像素主题下生效；按钮还是原来那些按钮（点击、键盘、读屏不变），画布垫在下面、不接鼠标。
(() => {
  const $ = s => document.querySelector(s);
  const on = () => document.documentElement.dataset.theme === 'pixel';
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ------------------------------------------------ 素材
  const img = {};
  const NAMES = ['BOOKSHELF', 'CLOCK', 'COFFEE', 'CUSHIONED_CHAIR_BACK', 'CUSHIONED_CHAIR_FRONT', 'DESK_FRONT', 'DOUBLE_BOOKSHELF', 'LARGE_PLANT',
    'PC_FRONT_OFF', 'PC_FRONT_ON_1', 'PC_FRONT_ON_2', 'PC_FRONT_ON_3', 'PLANT', 'SMALL_PAINTING', 'SOFA_FRONT', 'WHITEBOARD', 'floor_1',
    'char_0', 'char_1', 'char_2', 'char_3', 'char_4', 'char_5', 'props/lamp', 'props/books', 'props/ink', 'props/mug', 'props/folder', 'props/notepad'];
  function loadArt() {
    if (img.DESK_FRONT) return;
    for (const n of NAMES) {
      img[n] = new Image();
      img[n].addEventListener('load', () => soon());
      img[n].src = `../assets/team/b/${n}.png`;
    }
  }
  const put = (g, n, x, y) => { if (img[n]?.naturalWidth) g.drawImage(img[n], Math.round(x), Math.round(y)); };
  const rect = (g, c, x, y, w, h) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };

  // 颜色：浅色一套、深色一套（深色是夜里的楼，灯光偏暖）
  const P = () => (dark.matches ? {
    sky: '#1d1c33', sky2: '#26244a', star: '#c9c4ff', brick: '#4a3a3a', brick2: '#3a2c2e', slab: '#171419', edge: '#120f14',
    lobby: '#3a3a44', lobby2: '#33333c', office: '#3b3640', office2: '#35303a', archive: '#3f3229', archive2: '#382c24',
    meet: '#2f3a48', meet2: '#2a3340', tool: '#1f2128', tool2: '#1a1c22', floor: '#4a3d33', floor2: '#3c3129', glass: '#5d7a9c', street: '#2a2830',
  } : {
    sky: '#bfe3f2', sky2: '#d8eff6', star: '#ffffff', brick: '#b5654b', brick2: '#94503c', slab: '#5c4334', edge: '#3b2a2a',
    lobby: '#e9e4dc', lobby2: '#ddd6cb', office: '#f1e6cf', office2: '#e6d8bb', archive: '#d9c09a', archive2: '#cbb089',
    meet: '#d4e1ea', meet2: '#c3d3df', tool: '#5d6470', tool2: '#525864', floor: '#b88b5e', floor2: '#9c7249', glass: '#a9d3ea', street: '#8d8a86',
  });

  // ------------------------------------------------ 数据：脸、状态（team:get），项目件数、等你的事（直接读左栏）
  let team = { bots: [] };
  async function loadTeam() {
    try { const r = await window.mass.team(); if (r?.ok) team = r.value || team; } catch { /* 下次再取 */ }
    soon();
  }
  const botOf = id => (team.bots || []).find(b => b.id === id);
  const leadOf = () => (team.bots || []).find(b => b.lead) || (team.bots || [])[0];
  const waiting = () => Number($('#inbox-count')?.textContent) || 0;

  // ------------------------------------------------ 画法
  const f = (t, n) => Math.floor(t / n);
  const glyphs = { '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'], '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'] };
  function bubble(g, x, y, ch, fill) {
    const e = '#3b2a2a';
    rect(g, e, x + 1, y, 11, 13); rect(g, e, x, y + 1, 13, 11); rect(g, fill, x + 1, y + 1, 11, 11);
    rect(g, e, x + 2, y + 13, 3, 1); rect(g, e, x + 2, y + 14, 2, 1);
    g.fillStyle = '#fffdf2';
    glyphs[ch].forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') g.fillRect(x + 4 + i, y + 3 + j, 1, 1); }));
  }
  // 一面墙：墙纸竖条、顶上楼板、底下木地板
  function room(g, W, H, c, c2, opt = {}) {
    rect(g, c, 0, 0, W, H);
    if (opt.stripes !== false) for (let x = 3; x < W; x += 8) rect(g, c2, x, 2, 2, H - 6);
    rect(g, P().slab, 0, 0, W, 2);
    rect(g, opt.floor || P().floor, 0, H - 4, W, 4);
    rect(g, opt.floor2 || P().floor2, 0, H - 4, W, 1);
  }
  // 楼的外墙：左右两条砖
  function walls(g, W, H, left = true, right = true) {
    const p = P();
    for (const [x, ok] of [[0, left], [W - 3, right]]) {
      if (!ok) continue;
      rect(g, p.brick, x, 0, 3, H);
      for (let y = 1; y < H; y += 4) rect(g, p.brick2, x + ((y >> 2) % 2 ? 0 : 1), y, 2, 1);
    }
  }
  const partition = (g, x, H) => { rect(g, P().slab, x, 0, 1, H); };
  function person(g, face, col, x, y, rows = 28) {
    const who = img[`char_${face ?? 0}`];
    if (who?.naturalWidth) g.drawImage(who, col * 16, 0, 16, rows, Math.round(x), Math.round(y), 16, rows);
  }
  // 一张工位：椅子、人、桌子、电脑（干活时屏幕亮、手在敲）
  function desk(g, b, x, y, t) {
    const st = b?.state || 'offline', px = x + 6;
    put(g, 'CUSHIONED_CHAIR_FRONT', px, y + 14);
    if (b && st !== 'offline') person(g, b.face, st === 'working' ? 3 + f(t, 300) % 2 : st === 'idle' ? 5 + f(t, 1400) % 2 : 3, px, y - 1);
    put(g, 'DESK_FRONT', x, y + 16);
    put(g, st === 'working' ? `PC_FRONT_ON_${1 + f(t, 420) % 3}` : 'PC_FRONT_OFF', x + 28, y + 12);
    if (st === 'waiting') bubble(g, px + 12, y - 12 + f(t, 900) % 2, '?', '#e39a1d');
    if (st === 'error') bubble(g, px + 12, y - 12, '!', '#d63f31');
  }
  // 一个机柜：灯一闪一闪
  function rack(g, x, y, h, t, seed) {
    rect(g, '#2a2c33', x, y, 14, h); rect(g, '#3a3d46', x + 1, y + 1, 12, h - 2);
    for (let r = 0; r * 4 + 3 < h - 2; r++) {
      rect(g, '#22242a', x + 2, y + 2 + r * 4, 10, 3);
      const lit = (seed * 7 + r * 3 + f(t, 520)) % 5;
      rect(g, lit ? '#5fbf6f' : '#2f6b3a', x + 3, y + 3 + r * 4, 1, 1);
      rect(g, lit === 2 ? '#f0ad2c' : '#4a4d57', x + 5, y + 3 + r * 4, 1, 1);
    }
  }
  function door(g, x, y, h) {
    const p = P();
    rect(g, p.slab, x, y, 16, h); rect(g, p.glass, x + 1, y + 1, 6, h - 1); rect(g, p.glass, x + 9, y + 1, 6, h - 1);
    rect(g, '#ffffff55', x + 2, y + 2, 1, h - 6); rect(g, '#ffffff55', x + 10, y + 2, 1, h - 6);
    rect(g, p.slab, x + 7, y + h / 2, 2, 2);
  }
  function stickies(g, x, y, n) {
    const cs = ['#fbe07a', '#f7a8a8', '#a8e0b4', '#a9cdf0'];
    for (let i = 0; i < Math.min(n, 8); i++) rect(g, cs[i % 4], x + (i % 4) * 5, y + Math.floor(i / 4) * 5, 4, 4);
  }

  // ------------------------------------------------ 每层怎么画。W、H 是美术像素
  const FLOORS = {
    roof(g, W, H, t) {
      const p = P();
      rect(g, p.slab, 2, H - 4, W - 4, 4);                         // 楼顶边
      rect(g, p.brick2, 4, H - 7, W - 8, 3);
      const sw = Math.min(W - 24, 58), sx = Math.round((W - sw) / 2);
      rect(g, p.edge, sx + 6, H - 10, 2, 4); rect(g, p.edge, sx + sw - 8, H - 10, 2, 4);
      rect(g, p.edge, sx, 2, sw, H - 12); rect(g, dark.matches ? '#2b2531' : '#fff6da', sx + 1, 3, sw - 2, H - 14);   // 招牌底
      rect(g, p.edge, W - 14, 0, 1, H - 7); rect(g, f(t, 700) % 2 ? '#ff5a4a' : '#8a2a22', W - 15, 0, 3, 2);      // 天线
    },
    tools(g, W, H, t) {                                            // 工具房：机柜、工作台
      const p = P(); room(g, W, H, p.tool, p.tool2, { stripes: false });
      for (let x = 6, i = 0; x + 14 < W - 6; x += 17, i++) rack(g, x, 6, H - 10, t, i);
      walls(g, W, H);
    },
    meetHead(g, W, H) { const p = P(); rect(g, p.meet2, 0, 0, W, H); rect(g, p.slab, 0, 0, W, 2); walls(g, W, H); },
    meeting(g, W, H, t, el) {                                      // 会议室：白板 + 便签（这个项目还开着的事），两把椅子
      const p = P(), n = Number(el.querySelector('.count')?.textContent) || 0, active = el.classList.contains('active');
      room(g, W, H, active ? p.meet : p.meet2, active ? p.meet2 : p.meet, { floor: p.floor2 });
      const wx = Math.round(W / 2 - 16);
      put(g, 'WHITEBOARD', wx, -2);
      stickies(g, wx + 6, 6, n);
      put(g, 'CUSHIONED_CHAIR_BACK', wx - 6, H - 18); put(g, 'CUSHIONED_CHAIR_BACK', wx + 22, H - 18);
      const col = el.parentElement ? [...el.parentElement.children].indexOf(el) % 2 : 0;
      walls(g, W, H, col === 0, col === 1);
      if (col === 0) partition(g, W - 1, H);
    },
    archive(g, W, H) {                                             // 资料库：一排书架，一张桌子一盏灯
      const p = P(); room(g, W, H, p.archive, p.archive2);
      for (let x = 5; x + 32 <= W - 30; x += 32) put(g, 'DOUBLE_BOOKSHELF', x, H - 36);
      put(g, 'props/lamp', W - 22, H - 26); put(g, 'BOOKSHELF', W - 36, H - 20);
      walls(g, W, H);
    },
    officeHead(g, W, H) {                                          // 工作间门口：咖啡、挂画
      const p = P(); room(g, W, H, p.office2, p.office, { stripes: false });
      put(g, 'COFFEE', W - 22, H - 19); put(g, 'SMALL_PAINTING', W - 40, -8);
      walls(g, W, H);
    },
    desk(g, W, H, t, el) {                                         // 一个 bot 一张桌
      const p = P(), b = botOf(el.dataset.id), active = el.classList.contains('active');
      room(g, W, H, active ? p.office : p.office2, active ? p.office2 : p.office);
      desk(g, b || { state: el.classList.contains('working') ? 'working' : 'idle', face: 0 }, Math.round(W / 2 - 24), H - 52, t);
      const col = el.parentElement ? [...el.parentElement.children].indexOf(el) % 2 : 0;
      walls(g, W, H, col === 0, col === 1);
      if (col === 0) partition(g, W - 1, H);
    },
    meetFill(g, W, H) {                                            // 会议室那层的杂物间：柜子、纸箱
      const p = P(); room(g, W, H, p.meet2, p.meet, { floor: p.floor2 });
      put(g, 'BOOKSHELF', 6, H - 20); put(g, 'props/folder', 10, H - 30); put(g, 'PLANT', W - 20, H - 34);
      walls(g, W, H, false, true);
    },
    deskFill(g, W, H) {                                            // 工作间那层的茶水角：沙发、咖啡
      const p = P(); room(g, W, H, p.office2, p.office);
      put(g, 'SOFA_FRONT', 6, H - 20); put(g, 'COFFEE', W - 24, H - 20); put(g, 'LARGE_PLANT', W - 36, H - 52);
      walls(g, W, H, false, true);
    },
    lobby(g, W, H, t) {                                            // 大堂：前台（主管坐着）、沙发、门；有事等你，前台冒气泡
      const p = P(); room(g, W, H, p.lobby, p.lobby2, { floor: p.lobby2, floor2: p.slab });
      for (let x = 4; x < W; x += 8) rect(g, p.lobby, x, H - 4, 4, 4);     // 方格地砖
      door(g, W - 22, H - 30, 26);
      put(g, 'PLANT', 4, H - 34);
      const lead = leadOf(), dx = 18;
      if (lead) person(g, lead.face, 3, dx + 10, H - 46);
      put(g, 'DESK_FRONT', dx, H - 34);
      put(g, 'props/notepad', dx + 30, H - 30);
      if (waiting()) bubble(g, dx + 28, H - 50 + f(t, 900) % 2, '!', '#e39a1d');
      walls(g, W, H);
    },
    street(g, W, H) { const p = P(); rect(g, p.street, 0, 0, W, H); for (let x = 2; x < W; x += 12) rect(g, p.slab, x, 3, 6, 1); },
  };

  // ------------------------------------------------ 每页顶上的房间（宽的那种）
  const SCENES = {
    inbox(g, W, H, t) {
      const p = P(); room(g, W, H, p.lobby, p.lobby2, { floor: p.lobby2, floor2: p.slab });
      for (let x = 4; x < W; x += 8) rect(g, p.lobby, x, H - 4, 4, 4);
      const cx = Math.round(W / 2);
      put(g, 'CLOCK', cx - 8, 2);
      const lead = leadOf();
      if (lead) person(g, lead.face, 3, cx - 14, H - 46);
      put(g, 'DESK_FRONT', cx - 24, H - 34); put(g, 'props/notepad', cx + 6, H - 30); put(g, 'props/mug', cx - 20, H - 30);
      if (waiting()) bubble(g, cx - 2, H - 62 + f(t, 900) % 2, '!', '#e39a1d');
      put(g, 'SOFA_FRONT', 24, H - 20); put(g, 'PLANT', 8, H - 34); put(g, 'LARGE_PLANT', 58, H - 50);
      put(g, 'SOFA_FRONT', W - 140, H - 20); put(g, 'COFFEE', W - 104, H - 20);
      door(g, W - 60, H - 34, 30); door(g, W - 42, H - 34, 30);
      put(g, 'PLANT', W - 20, H - 34);
      // 等你回话的 bot 站在前台前面排队
      const ask = (team.bots || []).filter(b => b.state === 'waiting' || b.state === 'error').slice(0, 6);
      ask.forEach((b, i) => person(g, b.face, 1, cx + 34 + i * 18, H - 31));
    },
    brain(g, W, H) {
      const p = P(); room(g, W, H, p.archive, p.archive2);
      for (let x = 6; x + 32 <= W - 6; x += 36) {
        if ((x / 36 | 0) % 5 === 2) { put(g, 'DESK_FRONT', x - 8, H - 34); put(g, 'props/lamp', x, H - 46); put(g, 'props/books', x + 18, H - 44); continue; }
        put(g, 'DOUBLE_BOOKSHELF', x, H - 36);
      }
    },
    project(g, W, H) {
      const p = P(); room(g, W, H, p.meet, p.meet2);
      const el = $('#projects .active'), n = Number(el?.querySelector('.count')?.textContent) || 0, cx = Math.round(W / 2);
      put(g, 'WHITEBOARD', cx - 16, 0); stickies(g, cx - 10, 8, n);
      for (let i = -2; i < 2; i++) { put(g, 'DESK_FRONT', cx + i * 48, H - 32); }
      for (let i = -4; i < 4; i++) put(g, 'CUSHIONED_CHAIR_BACK', cx + i * 24 + 4, H - 16);
      put(g, 'LARGE_PLANT', 6, H - 50); put(g, 'LARGE_PLANT', W - 38, H - 50);
      put(g, 'SMALL_PAINTING', 50, -6); put(g, 'SMALL_PAINTING', W - 66, -6);
    },
    chat(g, W, H, t) {
      const p = P(); room(g, W, H, p.office, p.office2);
      const id = $('#bots .active')?.dataset.id, b = botOf(id), cx = Math.round(W / 2);
      put(g, 'DOUBLE_BOOKSHELF', cx - 96, H - 36); put(g, 'PLANT', cx + 44, H - 34); put(g, 'SMALL_PAINTING', cx - 40, -6);
      put(g, 'CLOCK', cx + 70, 2);
      desk(g, b, cx - 24, H - 50, t);
      if (b) put(g, 'props/mug', cx - 18, H - 40);
      put(g, 'LARGE_PLANT', 8, H - 50); put(g, 'LARGE_PLANT', W - 40, H - 50);
    },
    settings(g, W, H, t) {
      const p = P(); room(g, W, H, p.tool, p.tool2, { stripes: false });
      for (let x = 8, i = 0; x + 14 < W - 8; x += 20, i++) {
        if (i % 6 === 3) { put(g, 'DESK_FRONT', x - 8, H - 34); put(g, 'PC_FRONT_ON_1', x + 10, H - 38); put(g, 'props/folder', x - 4, H - 30); x += 28; continue; }
        rack(g, x, 6, H - 10, t, i);
      }
    },
  };

  // ------------------------------------------------ 把画布垫到元素底下
  let U = 2, K = 2;
  function canvasFor(host, cls = 'bl-art') {
    let cv = host.querySelector(`:scope > canvas.${cls}`);
    if (!cv) {
      cv = document.createElement('canvas');
      cv.className = cls; cv.setAttribute('aria-hidden', 'true');
      host.prepend(cv);
    }
    return cv;
  }
  function paint(host, kind, cls) {
    const r = host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cv = canvasFor(host, cls), W = Math.max(1, Math.floor(r.width / U)), H = Math.max(1, Math.round(r.height / U));
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    cv.style.setProperty('width', `${W * U}px`); cv.style.setProperty('height', `${H * U}px`);
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, W, H);
    (cls === 'bl-scene-art' ? SCENES : FLOORS)[kind](g, W, H, still.matches ? 0 : performance.now(), host);
  }

  // 楼顶、街道是自己加的两块
  function extra(id, before) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div'); el.id = id; el.setAttribute('aria-hidden', 'true');
      if (id === 'bl-roof') el.innerHTML = '<span>MASS</span>';
      $('#side').insertBefore(el, before ? $('#side').firstChild : null);
    }
    return el;
  }

  // 一层多高（美术像素）：和 theme-pixel.css 里的 calc(var(--bu) * N) 对上
  const HT = { roof: 24, tools: 38, meetHead: 16, meeting: 30, archive: 40, officeHead: 26, desk: 56, lobby: 60, street: 8 };
  function fit() {
    const side = $('#side'), dpr = devicePixelRatio || 1;
    const np = $('#projects').children.length, nb = $('#bots').children.length;
    const art = HT.roof + HT.tools + HT.meetHead + HT.meeting * Math.ceil(np / 2) + HT.archive + HT.officeHead + HT.desk * Math.ceil(nb / 2) + HT.lobby + HT.street;
    const kMax = Math.max(2, Math.round(2 * dpr));
    K = Math.max(1, Math.min(kMax, Math.floor(side.clientHeight * dpr / art)));
    U = K / dpr;
    document.documentElement.style.setProperty('--bu', `${U}px`);
    side.classList.toggle('bl-tight', K === 1 && side.clientHeight * dpr < art);
  }

  function drawSide() {
    const roof = extra('bl-roof', true), street = extra('bl-street', false);
    paint(roof, 'roof');
    paint($('#side footer'), 'tools');
    paint($('#side .side-group'), 'meetHead');
    for (const el of $('#projects').children) if (!el.classList.contains('bl-fill')) paint(el, 'meeting');
    fill($('#projects'), 'meetFill');
    paint($('#brain-link'), 'archive');
    paint($('#team-link'), 'officeHead');
    for (const el of $('#bots').children) if (!el.classList.contains('bl-fill')) paint(el, 'desk');
    fill($('#bots'), 'deskFill');
    paint($('#inbox-link'), 'lobby');
    paint(street, 'street');
  }
  // 一层两间，单数时右边补一间杂物间
  function fill(nav, kind) {
    let el = nav.querySelector(':scope > .bl-fill');
    const real = [...nav.children].filter(c => c !== el).length;
    if (real % 2 === 0) { el?.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'bl-fill'; el.setAttribute('aria-hidden', 'true'); }
    nav.append(el);
    paint(el, kind);
  }
  function drawScenes() {
    for (const id of Object.keys(SCENES)) {
      const sec = document.getElementById(id);
      if (!sec || sec.hidden) continue;
      let box = sec.querySelector(':scope > .bl-scene');
      if (!box) {
        box = document.createElement('div'); box.className = 'bl-scene'; box.setAttribute('aria-hidden', 'true');
        sec.prepend(box);
      }
      paint(box, id, 'bl-scene-art');
    }
  }

  let raf = 0, busyDraw = false;
  function draw() {
    raf = 0;
    if (!on()) return;
    loadArt();
    busyDraw = true;
    fit(); drawSide(); drawScenes();
    watch.takeRecords();   // 自己加画布引起的变化不算
    busyDraw = false;
  }
  function soon() { if (!raf) raf = requestAnimationFrame(draw); }

  function off() {
    document.querySelectorAll('canvas.bl-art, canvas.bl-scene-art, .bl-scene, #bl-roof, #bl-street').forEach(el => el.remove());
    document.documentElement.style.removeProperty('--bu');
  }

  // 左栏、页面内容被 app.js 整块重画时，画布会跟着没了：看着点，补上
  const watch = new MutationObserver(() => { if (!busyDraw && on()) soon(); });
  function start() {
    watch.observe(document.getElementById('side'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    watch.observe(document.getElementById('main'), { childList: true, attributes: true, subtree: false, attributeFilter: ['hidden'] });
    for (const id of Object.keys(SCENES)) {
      const sec = document.getElementById(id);
      if (sec) watch.observe(sec, { childList: true, attributes: true, attributeFilter: ['hidden'] });
    }
    new ResizeObserver(() => soon()).observe(document.getElementById('side'));
    new ResizeObserver(() => soon()).observe(document.getElementById('main'));
    window.mass?.onEvent?.(e => { if (['changed', 'synced', 'busy', 'idle'].includes(e?.type)) loadTeam(); });
    dark.addEventListener('change', soon);
    // 动的东西（屏幕、灯、气泡）：看得见才画，系统关了动画就不动
    setInterval(() => { if (on() && !document.hidden && !still.matches) soon(); }, 300);
    setInterval(() => { if (on() && !document.hidden) loadTeam(); }, 30000);
    if (on()) { loadTeam(); soon(); }
  }
  window.addEventListener('mass-theme', e => { if (e.detail === 'pixel') { loadTeam(); soon(); } else off(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
