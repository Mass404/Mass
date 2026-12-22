// 「团队」页的办公室视图：一间像素办公室，每个 bot 一张桌子。只看不操作，点谁由 team.js 决定去哪。
// 素材全部画在原始像素网格上再整体放大同一个倍率（--s，物理像素的整数倍），所以房间、家具、人、气泡的像素一样大。
window.MassOffice = ({ page, label, hue, money, icon, arrange, onPick }) => {
  const Seats = window.MassSeats;
  const room = document.createElement('div');
  room.className = 'tb-office';
  room.hidden = true;
  room.innerHTML = '<div class="tb-room"><canvas class="tb-scene" aria-hidden="true"></canvas><div class="tb-seats"></div></div>';
  const floor = room.firstChild, scene = floor.firstChild, seats = floor.lastChild;
  page.append(room);

  const dark = matchMedia('(prefers-color-scheme: dark)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let bots = [], props = new Map(), geo = null, timer = null;
  const stations = new Map();   // bot 编号 → { el, art, plate, html, b }
  const img = {};

  function loadArt() {
    if (img.DESK_FRONT) return;
    const names = ['CLOCK', 'CUSHIONED_CHAIR_FRONT', 'DESK_FRONT', 'DOUBLE_BOOKSHELF', 'PC_FRONT_OFF', 'PC_FRONT_ON_1', 'PC_FRONT_ON_2', 'PC_FRONT_ON_3', 'PLANT', 'SMALL_PAINTING', 'WHITEBOARD', 'floor_1',
      'char_0', 'char_1', 'char_2', 'char_3', 'char_4', 'char_5', ...Seats.SETS.flatMap(s => s.props.map(p => `props/${p}`))];
    for (const n of names) {
      img[n] = new Image();
      img[n].addEventListener('load', () => { drawRoom(); draw(); });
      img[n].src = `../assets/team/b/${n}.png`;
    }
  }
  const put = (g, n, x, y) => { if (img[n]?.naturalWidth) g.drawImage(img[n], x, y); };
  const deskW = b => (b.lead ? 56 : 48);

  // ------------------------------------------------ 一张工位。画布原点往左 4、往上 14 留给气泡；桌腿到 y=48
  const OX = 4, OY = 14, CH = 64;
  const glyphs = {
    '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
    '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
    z: ['####', '..#.', '.#..', '####'],
    Z: ['#####', '...#.', '..#..', '.#...', '#####'],
  };
  const glyph = (g, ch, x, y, color) => {
    g.fillStyle = color;
    glyphs[ch].forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') g.fillRect(x + i, y + j, 1, 1); }));
  };
  const bubble = (g, x, y, ch, fill) => {
    const edge = '#3b2a2a';
    g.fillStyle = edge;
    g.fillRect(x + 1, y, 11, 13); g.fillRect(x, y + 1, 13, 11);
    g.fillStyle = fill;
    g.fillRect(x + 1, y + 1, 11, 11);
    g.fillStyle = edge;
    g.fillRect(x + 1, y + 1, 1, 1); g.fillRect(x + 11, y + 1, 1, 1); g.fillRect(x + 1, y + 11, 1, 1); g.fillRect(x + 11, y + 11, 1, 1);
    g.fillRect(x + 2, y + 13, 3, 1); g.fillRect(x + 2, y + 14, 2, 1); g.fillRect(x + 2, y + 15, 1, 1);
    glyph(g, ch, x + 4, y + 3, '#fffdf2');
  };

  function drawStation(st, t) {
    const b = st.b, cv = st.art, g = cv.getContext('2d'), W = deskW(b), px = b.lead ? 10 : 6, pcX = W - 20;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.imageSmoothingEnabled = false;
    g.translate(OX, OY);
    const f = n => Math.floor(t / n);
    const who = img[`char_${b.face}`];

    if (b.state === 'offline' || b.state === 'paused') put(g, 'CUSHIONED_CHAIR_FRONT', px, 13);
    else {
      put(g, 'CUSHIONED_CHAIR_FRONT', px, 14);
      const col = b.state === 'working' ? 3 + f(300) % 2 : b.state === 'idle' ? 5 + f(1400) % 2 : 3;
      // 只画到桌沿为止：腿在桌子后面
      if (who?.naturalWidth) g.drawImage(who, col * 16, 0, 16, 28, px, -1, 16, 28);
    }
    // 桌子：主管那张从中间接长 8 像素，像素大小不变
    const d = img.DESK_FRONT;
    if (d?.naturalWidth) {
      if (W === 48) g.drawImage(d, 0, 16);
      else {
        g.drawImage(d, 0, 0, 24, 32, 0, 16, 24, 32);
        g.drawImage(d, 20, 0, 8, 32, 24, 16, 8, 32);
        g.drawImage(d, 24, 0, 24, 32, 32, 16, 24, 32);
      }
    }
    // 读书的人手和书在桌沿上面，再盖一次
    if (b.state === 'idle' && who?.naturalWidth) g.drawImage(who, (5 + f(1400) % 2) * 16, 20, 16, 12, px, 19, 16, 12);
    put(g, b.state === 'working' ? `PC_FRONT_ON_${1 + f(420) % 3}` : 'PC_FRONT_OFF', pcX, 12);
    // 桌上两件小物，底边对齐 y=36
    (props.get(b.id) || []).forEach((name, i) => {
      const p = img[`props/${name}`];
      if (p?.naturalWidth) g.drawImage(p, i ? W - 15 : 2, 36 - p.naturalHeight);
    });
    // 不知道做到几成：一小段来回走
    if (b.state === 'working') {
      g.fillStyle = '#3b2a2a'; g.fillRect(5, 37, 18, 4);
      g.fillStyle = '#5b4436'; g.fillRect(6, 38, 16, 2);
      const step = f(140) % 20, x = step <= 10 ? step : 20 - step;
      g.fillStyle = '#5fbf6f'; g.fillRect(6 + x, 38, 6, 2);
    }

    if (dark.matches) {
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgb(22 20 44 / .34)';
      g.fillRect(-OX, -OY, cv.width, cv.height);
      g.globalCompositeOperation = 'source-over';
      if (b.state === 'working') {   // 亮屏不跟着压暗
        const p = img[`PC_FRONT_ON_${1 + f(420) % 3}`];
        if (p?.naturalWidth) g.drawImage(p, 3, 4, 10, 7, pcX + 3, 16, 10, 7);
      }
    }

    // 屏幕上的状态、气泡，画在压暗之后。后面几排的气泡压低：再高就盖到上一排的工牌
    const sx = pcX + 3, sy = 16, by = st.row ? -2 : -12;
    if (b.state === 'waiting') {
      g.fillStyle = f(900) % 2 ? '#d98f1c' : '#f0ad2c'; g.fillRect(sx, sy, 10, 7);
      g.fillStyle = '#fff6da'; g.fillRect(sx + 3, sy + 2, 1, 3); g.fillRect(sx + 6, sy + 2, 1, 3);
      bubble(g, px + 14, by + f(900) % 2, '?', '#e39a1d');
    } else if (b.state === 'error') {
      g.fillStyle = f(500) % 2 ? '#a3271d' : '#d63f31'; g.fillRect(sx, sy, 10, 7);
      g.fillStyle = '#fff0ea'; g.fillRect(sx + 4, sy + 1, 2, 3); g.fillRect(sx + 4, sy + 5, 2, 1);
      bubble(g, px + 14, by, '!', '#d63f31');
    } else if (b.state === 'offline') {
      const c = dark.matches ? '#8d8a9c' : '#8b7d6c', k = still.matches ? -1 : f(900) % 3;
      glyph(g, 'z', px + 12, 9 - (k === 0), c);
      glyph(g, 'z', px + 17, 4 - (k === 1), c);
      glyph(g, 'Z', px + 22, -1 - (k === 2), c);
    }
  }

  function draw() {
    if (room.hidden || page.hidden) return;
    const t = still.matches ? 0 : performance.now();
    for (const st of stations.values()) drawStation(st, t);
  }

  // ------------------------------------------------ 房间
  function drawRoom() {
    if (!geo || room.hidden) return;
    const { W, H, top, desks } = geo, wall = top + 18, g = scene.getContext('2d');
    scene.width = W; scene.height = H;
    g.imageSmoothingEnabled = false;
    if (img.floor_1?.naturalWidth) for (let y = wall; y < H; y += 16) for (let x = 0; x < W; x += 16) g.drawImage(img.floor_1, x, y);
    g.fillStyle = 'rgb(226 201 160 / .8)'; g.fillRect(0, wall, W, H - wall);
    g.fillStyle = '#ece2cf'; g.fillRect(0, 0, W, wall);
    g.fillStyle = '#e2d5bd'; for (let x = 6; x < W; x += 12) g.fillRect(x, 0, 1, wall - 4);
    g.fillStyle = '#b79a72'; g.fillRect(0, wall - 4, W, 4);
    g.fillStyle = '#8c6f4e'; g.fillRect(0, wall - 1, W, 1);
    g.fillStyle = 'rgb(90 60 25 / .12)'; g.fillRect(0, wall, W, 2);
    // 后墙：窄了就少挂几件
    const base = top + 4, mid = Math.round(W / 2);
    if (W >= 150) {
      put(g, 'DOUBLE_BOOKSHELF', 8, base - 32);
      put(g, 'SMALL_PAINTING', Math.round(W * .31) - 8, base - 35);
      put(g, 'CLOCK', Math.round(W * .69) - 8, base - 36);
      put(g, 'DOUBLE_BOOKSHELF', W - 40, base - 32);
    }
    put(g, 'WHITEBOARD', mid - 16, base - 33);
    // 绿植站在第一排两张桌子中间的墙根
    const first = desks.filter(d => !d.row);
    for (let i = 1; i < first.length; i++) put(g, 'PLANT', Math.round((first[i - 1].x + first[i - 1].w + first[i].x) / 2) - 8, wall - 24);
    g.fillStyle = 'rgb(80 55 25 / .16)';
    for (const d of desks) g.fillRect(d.x + 1, d.y + 45, d.w - 2, 4);
    if (dark.matches) {
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = '#4b4962'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
  }

  function layout() {
    const RW = room.clientWidth, RH = room.clientHeight;
    if (room.hidden || !RW || !RH) return;
    const { cols, s: S } = Seats.fit(RW, RH, devicePixelRatio, bots.length);
    const W = Math.ceil(RW / S), H0 = Math.floor(RH / S);   // 高往下取整：往上取会多出不到一格，冒出滚动条
    const ph = Math.ceil(58 / S);   // 桌前工牌占几个像素格
    const rows = Seats.rowsFor(bots, cols), pitch = 48 + ph + 3;
    const total = Math.max(1, rows.length) * pitch;
    const top = Math.max(14, Math.round((H0 - total) * .84));
    const H = Math.max(H0, top + total + 4);
    const gap = Math.max(0, Math.min(10, Math.floor((W - cols * 52) / (cols + 1))));
    const desks = [], order = [];
    rows.forEach((line, row) => line.forEach((b, col) => {
      const st = stations.get(b.id), w = deskW(b);
      const x = Math.round(W / 2 + (col - (line.length - 1) / 2) * (52 + gap) - w / 2);
      const y = top + row * pitch + (b.lead && row === rows.length - 1 ? 3 : 0);
      desks.push({ x, y, w, row });
      st.row = row;
      for (const [k, v] of [['--x', x], ['--y', y], ['--dw', w], ['--z', row * 2 + (b.lead ? 2 : 1)]]) st.el.style.setProperty(k, v);
      order.push(st.el);
    }));
    arrange(seats, order);   // Tab 的顺序跟看到的一致
    floor.style.setProperty('--s', S);
    floor.style.setProperty('--rows', H);
    geo = { W, H, top, desks };
    drawRoom();
    draw();
  }

  function make(id) {
    const el = document.createElement('div');
    el.className = 'tb-desk';
    el.dataset.bot = id;
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    el.innerHTML = '<canvas class="tb-art" height="64" aria-hidden="true"></canvas><div class="tb-hit"></div><div class="tb-plate"></div>';
    return { el, art: el.firstChild, plate: el.lastChild, html: '', b: null, row: 0 };
  }

  function plateHtml(b) {
    const t = b.today;
    return `
      <div class="l1"><span class="name">${esc(b.name)}</span>${t && t.cost > 0 ? `<span class="cost">${money(t.cost)}</span>` : ''}${t ? `<span class="done">${icon}${t.done}</span>` : ''}</div>
      <div class="duty">${esc(b.duty)}</div>
      <div class="meta"><span>${esc(modelLabel(b.model, bots.find(x => x.id === b.id)?.device))}</span>${b.device ? `<span>${esc(b.device)}</span>` : ''}</div>`;
  }

  function render(next) {
    bots = next;
    props = Seats.propsFor(bots);
    for (const b of bots) {
      let st = stations.get(b.id);
      if (!st) { st = make(b.id); stations.set(b.id, st); seats.append(st.el); }
      st.b = b;
      for (const s of Object.keys(label)) st.el.classList.toggle(`s-${s}`, s === b.state);
      st.el.classList.toggle('lead', b.lead);
      st.el.style.setProperty('--h', hue(b));
      st.el.setAttribute('aria-label', `${b.name}，${(b.off ? '下班了' : label[b.state])}`);
      st.el.title = [b.name, (b.off ? '下班了' : label[b.state]), b.duty].filter(Boolean).join(' · ');
      if (st.art.width !== deskW(b) + 2 * OX) { st.art.width = deskW(b) + 2 * OX; st.art.height = CH; }
      const html = plateHtml(b);
      if (st.html !== html) st.plate.innerHTML = st.html = html;
    }
    for (const [id, st] of stations) if (!bots.some(b => b.id === id)) { st.el.remove(); stations.delete(id); }
    layout();
  }

  // ------------------------------------------------ 动画只在看得见这一页、且没要求少动效时走
  function sync() {
    const on = !room.hidden && !page.hidden && !document.hidden && !still.matches;
    if (on && !timer) timer = setInterval(draw, 100);
    else if (!on && timer) { clearInterval(timer); timer = null; }
  }
  function show(on) {
    room.hidden = !on;
    sync();
    if (on) { loadArt(); layout(); }
  }
  new MutationObserver(sync).observe(page, { attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', sync);
  still.addEventListener('change', () => { sync(); draw(); });
  dark.addEventListener('change', () => { drawRoom(); draw(); });
  new ResizeObserver(layout).observe(room);
  // 换到另一块缩放不同的屏幕时 CSS 尺寸可能不变，倍率要重算
  (function watchDpr() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { layout(); watchDpr(); }, { once: true });
  })();

  room.addEventListener('click', e => {
    const el = e.target.closest('.tb-desk');
    if (el) onPick(el.dataset.bot);
  });
  room.addEventListener('keydown', e => {
    const el = e.target.closest('.tb-desk');
    if (!el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();   // 不然这一下会落到刚聚焦的工牌上，把它翻过去
    if (!e.repeat) onPick(el.dataset.bot);
  });

  return { render, show };
};
