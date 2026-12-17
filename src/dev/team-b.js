// B「工位」：一间像素办公室，每个 bot 一张桌子。状态画在小人和电脑上，字在桌前的工牌上，点击把工牌翻起来，待办拖到桌上。
// 素材全部画在原始像素网格上再整体放大同一个整数倍（--s），所以房间、家具、人、气泡的像素一样大。
(() => {
  const T = window.MassTeam, page = T.page;
  let open = null;
  const label = { idle: '空闲', working: '干活中', waiting: '等你', offline: '离线', error: '出错' };
  const done = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m6.8 10.2 2.3 2.3 4.2-4.6"/></svg>';
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const img = {};
  for (const n of ['BOOKSHELF', 'CLOCK', 'COFFEE', 'CUSHIONED_CHAIR_FRONT', 'DESK_FRONT', 'DOUBLE_BOOKSHELF', 'LARGE_PLANT', 'PC_FRONT_OFF', 'PC_FRONT_ON_1', 'PC_FRONT_ON_2', 'PC_FRONT_ON_3', 'PLANT', 'SMALL_PAINTING', 'WHITEBOARD', 'floor_1',
    'char_0', 'char_1', 'char_2', 'char_3', 'char_4', 'char_5']) {
    img[n] = new Image();
    img[n].addEventListener('load', () => { drawRoom(); tick(); });
    img[n].src = `../assets/team/b/${n}.png`;
  }
  const put = (g, n, x, y) => { if (img[n].naturalWidth) g.drawImage(img[n], x, y); };
  const who = { lead: 0, ke: 1, write: 2, code: 3, cut: 4, review: 5 };
  const deskW = b => (b.lead ? 56 : 48);

  // ------------------------------------------------ 一张工位。画布原点往左 4、往上 14 留给选框和气泡；桌面前沿 y=27，桌腿到 y=48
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

  function drawStation(cv, b, el, t) {
    const g = cv.getContext('2d'), W = deskW(b), px = b.lead ? 10 : 6, pcX = W - 20;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.imageSmoothingEnabled = false;
    g.translate(OX, OY);
    const f = n => Math.floor(t / n);

    if (b.state === 'offline') put(g, 'CUSHIONED_CHAIR_FRONT', px, 13);
    else {
      put(g, 'CUSHIONED_CHAIR_FRONT', px, 14);
      const col = b.state === 'working' ? 3 + f(300) % 2 : b.state === 'idle' ? 5 + f(1400) % 2 : 3;
      const s = img['char_' + who[b.id]];
      // 只画到桌沿为止：腿在桌子后面
      if (s.naturalWidth) g.drawImage(s, col * 16, 0, 16, 28, px, -1, 16, 28);
    }
    // 桌子：主管那张从中间接长 8 像素，像素大小不变
    const d = img.DESK_FRONT;
    if (d.naturalWidth) {
      if (W === 48) g.drawImage(d, 0, 16);
      else {
        g.drawImage(d, 0, 0, 24, 32, 0, 16, 24, 32);
        g.drawImage(d, 20, 0, 8, 32, 24, 16, 8, 32);
        g.drawImage(d, 24, 0, 24, 32, 32, 16, 24, 32);
      }
    }
    // 读书的人手和书在桌沿上面，再盖一次
    if (b.state === 'idle') { const s = img['char_' + who[b.id]]; if (s.naturalWidth) g.drawImage(s, (5 + f(1400) % 2) * 16, 20, 16, 12, px, 19, 16, 12); }
    put(g, b.state === 'working' ? 'PC_FRONT_ON_' + (1 + f(420) % 3) : 'PC_FRONT_OFF', pcX, 12);
    if (b.state === 'idle') put(g, 'COFFEE', -3, 33);
    if (b.lead) put(g, 'COFFEE', -2, 28);
    if (b.state === 'working') {
      g.fillStyle = '#3b2a2a'; g.fillRect(5, 37, 18, 4);
      g.fillStyle = '#5b4436'; g.fillRect(6, 38, 16, 2);
      const n = Math.round(16 * (b.progress || 0));
      g.fillStyle = '#5fbf6f'; g.fillRect(6, 38, n, 2);
      if (n > 1 && f(500) % 2) { g.fillStyle = '#c4f0a8'; g.fillRect(5 + n, 38, 1, 2); }
    }

    if (dark.matches) {
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgb(22 20 44 / .34)';
      g.fillRect(-OX, -OY, cv.width, cv.height);
      g.globalCompositeOperation = 'source-over';
      if (b.state === 'working') {   // 亮屏不跟着压暗
        const p = img['PC_FRONT_ON_' + (1 + f(420) % 3)];
        if (p.naturalWidth) g.drawImage(p, 3, 4, 10, 7, pcX + 3, 16, 10, 7);
      }
    }

    // 屏幕上的状态、气泡，画在压暗之后
    const sx = pcX + 3, sy = 16;
    if (b.state === 'waiting') {
      g.fillStyle = f(900) % 2 ? '#d98f1c' : '#f0ad2c'; g.fillRect(sx, sy, 10, 7);
      g.fillStyle = '#fff6da'; g.fillRect(sx + 3, sy + 2, 1, 3); g.fillRect(sx + 6, sy + 2, 1, 3);
      bubble(g, px + 14, -12 + f(900) % 2, '?', '#e39a1d');
    } else if (b.state === 'error') {
      g.fillStyle = f(500) % 2 ? '#a3271d' : '#d63f31'; g.fillRect(sx, sy, 10, 7);
      g.fillStyle = '#fff0ea'; g.fillRect(sx + 4, sy + 1, 2, 3); g.fillRect(sx + 4, sy + 5, 2, 1);
      bubble(g, px + 14, -2, '!', '#d63f31');   // 前排：再高就压到后排的工牌
    } else if (b.state === 'offline') {
      const c = dark.matches ? '#8d8a9c' : '#8b7d6c', k = f(900) % 3;
      glyph(g, 'z', px + 12, 9 - (k === 0), c);
      glyph(g, 'z', px + 17, 4 - (k === 1), c);
      glyph(g, 'Z', px + 22, -1 - (k === 2), c);
    }

    // 拖待办经过：地上一圈像素虚线
    const hit = el.classList.contains('catch'), no = el.classList.contains('deny');
    if (hit || no) {
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = hit ? 'rgb(63 160 104 / .24)' : 'rgb(128 122 112 / .18)';
      g.fillRect(-3, 3, W + 6, 46);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = hit ? (dark.matches ? '#55c791' : '#2f8a5a') : '#8d877c';
      const off = hit ? f(120) % 6 : 0, x0 = -4, y0 = 2, w = W + 8, h = 47, L = 2 * (w + h) - 4;
      for (let i = 0; i < L; i++) {
        if ((i + 6 - off) % 6 > 2) continue;
        let x, y;
        if (i < w) { x = i; y = 0; } else if (i < w + h - 1) { x = w - 1; y = i - w + 1; } else if (i < 2 * w + h - 2) { x = 2 * w + h - 3 - i; y = h - 1; } else { x = 0; y = L - i; }
        g.fillRect(x0 + x, y0 + y, 1, 1);
      }
    }
  }

  function tick() {
    if (page.hidden) return;
    const t = still.matches ? 0 : performance.now();
    for (const el of room.querySelectorAll('.station')) drawStation(el.querySelector('.art'), T.bots.find(b => b.id === el.dataset.id), el, t);
  }
  setInterval(tick, 100);

  const station = b => `
    <div class="station ${b.state}${b.lead ? ' lead' : ''}${open === b.id ? ' open' : ''}" data-id="${b.id}" data-drop="${b.id}" role="button" tabindex="0" aria-label="${b.name}，${label[b.state]}">
      <div class="lift">
        <canvas class="art" width="${deskW(b) + 2 * OX}" height="${CH}" aria-hidden="true"></canvas>
        <div class="hit"></div>
        <div class="plate" title="${b.name} · ${b.duty}\n${b.model} · ${b.pc}\n今天 $${b.cost.toFixed(2)} · 做完 ${b.done} 件">
          <div class="l1"><span class="name">${b.name}</span><span class="cost">$${b.cost.toFixed(2)}</span><span class="done">${done}${b.done}</span></div>
          <div class="duty">${b.duty}</div>
          <div class="meta"><span>${b.model}</span><span>${b.pc}</span></div>
        </div>
      </div>
      <div class="flip">
        <div class="flip-head"><span>${b.name}</span><span class="clip"></span></div>
        <ul>${b.recent.map(([t, s, c]) => `<li class="${s}"><i></i><span>${t}</span><em>${c ? '$' + c.toFixed(2) : '—'}</em></li>`).join('')}</ul>
        <div class="flip-foot">
          <span>今天<b>$${b.cost.toFixed(2)}</b></span>
          <span>本月<b>$${(b.cost * 9.3 + b.recent.length * 6.1).toFixed(0)}</b></span>
        </div>
      </div>
    </div>`;

  // ------------------------------------------------ 房间与排位：后排三张，前排三张、主管居中最前
  const order = ['ke', 'write', 'code', 'cut', 'lead', 'review'];
  const room = document.createElement('div');
  room.className = 'room';
  const tray = document.createElement('aside');
  tray.className = 'board';
  page.append(room, tray);

  let geo = null;
  function drawRoom() {
    const cv = room.querySelector('.scene');
    if (!cv || !geo) return;
    const { S, W, H, wall, rowY, desks } = geo, g = cv.getContext('2d'), night = dark.matches;
    cv.width = W; cv.height = H;
    g.imageSmoothingEnabled = false;
    if (img.floor_1.naturalWidth) for (let y = wall; y < H; y += 16) for (let x = 0; x < W; x += 16) g.drawImage(img.floor_1, x, y);
    g.fillStyle = 'rgb(226 201 160 / .8)'; g.fillRect(0, wall, W, H - wall);
    g.fillStyle = '#ece2cf'; g.fillRect(0, 0, W, wall);
    g.fillStyle = '#e2d5bd'; for (let x = 6; x < W; x += 12) g.fillRect(x, 0, 1, wall - 4);
    g.fillStyle = '#b79a72'; g.fillRect(0, wall - 4, W, 4);
    g.fillStyle = '#8c6f4e'; g.fillRect(0, wall - 1, W, 1);
    g.fillStyle = 'rgb(90 60 25 / .12)'; g.fillRect(0, wall, W, 2);
    // 后墙：书架、白板、挂钟、画、绿植
    const base = rowY + 4, mid = Math.round(W / 2);
    // 绿植站在两列桌子中间的墙根，挂的东西都留在它们上方，互不相压
    put(g, 'DOUBLE_BOOKSHELF', 8, base - 32);
    put(g, 'SMALL_PAINTING', Math.round(W * .31) - 8, base - 35);
    put(g, 'WHITEBOARD', mid - 16, base - 33);
    put(g, 'CLOCK', Math.round(W * .69) - 8, base - 36);
    put(g, 'DOUBLE_BOOKSHELF', W - 40, base - 32);
    const aisle = (desks[0][0] + desks[0][2] + desks[1][0]) / 2, aisle2 = (desks[1][0] + desks[1][2] + desks[2][0]) / 2;
    put(g, 'PLANT', Math.round(aisle) - 8, wall - 24);
    put(g, 'PLANT', Math.round(aisle2) - 8, wall - 24);
    g.fillStyle = 'rgb(80 55 25 / .16)';
    for (const [x, y, w] of desks) { g.fillRect(x + 1, y + 45, w - 2, 4); }
    if (night) {
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = '#4b4962'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
  }

  function layout() {
    const RW = room.clientWidth, RH = room.clientHeight;
    if (!RW || !RH) return;
    const dpr = devicePixelRatio;
    const S = Math.max(2, Math.floor(Math.min(RW / 168, RH / 156) * dpr)) / dpr;
    const W = Math.ceil(RW / S), H = Math.ceil(RH / S);
    const ph = Math.ceil(58 / S);                                   // 工牌占几个像素格
    const pitch = 48 + ph + 3, total = pitch + 3 + 48 + ph;
    const top = Math.max(8, Math.round((H - total) * .84));
    const gap = Math.min(10, Math.floor((W - 152) / 4));
    const desks = [];
    room.style.setProperty('--s', S);
    order.forEach((id, i) => {
      const el = room.querySelector(`.station[data-id="${id}"]`), b = T.bots.find(x => x.id === id);
      const col = i % 3, front = i > 2, w = deskW(b);
      const x = Math.round(W / 2 + (col - 1) * (52 + gap) - w / 2);
      const y = top + (front ? pitch + (b.lead ? 3 : 0) : 0);
      desks.push([x, y, w]);
      el.style.setProperty('--x', x);
      el.style.setProperty('--y', y);
      el.style.setProperty('--dw', w);
      el.classList.toggle('front-row', front);
    });
    geo = { S, W, H, wall: top + 18, rowY: top, desks };
    drawRoom();
    tick();
  }

  T.render = () => {
    room.innerHTML = `<canvas class="scene" aria-hidden="true"></canvas>${order.map(id => station(T.bots.find(b => b.id === id))).join('')}`;
    tray.innerHTML = T.todos.map(t => `
      <div class="note" data-todo="${t.id}"><span class="note-title">${t.title}</span><span class="note-from">${t.from}</span></div>`).join('');
    layout();
  };
  new ResizeObserver(layout).observe(room);
  dark.addEventListener('change', () => { drawRoom(); tick(); });

  const toggle = id => {
    open = open === id ? null : id;
    for (const el of room.querySelectorAll('.station')) el.classList.toggle('open', el.dataset.id === open);
  };
  page.addEventListener('click', e => {
    const el = e.target.closest('.station');
    if (el) toggle(el.dataset.id);
    else if (open) toggle(open);
  });
  page.addEventListener('keydown', e => {
    const el = e.target.closest('.station');
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(el.dataset.id); }
    else if (e.key === 'Escape' && open) toggle(open);
  });

  setTimeout(() => $('#team-link').click(), 600);   // 等 app.js 自己的首屏落定再切过来
})();
