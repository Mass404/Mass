// 像素办公室主题 = 一个经营游戏：整个窗口是一栋侧面剖开的大楼，每层一个功能。
// 点一个房间，镜头推进去，右边弹出这个房间的游戏窗口（里面就是原来的页面）；Esc 或「返回大楼」拉回整栋楼。
// 人跟着真状态走：干活的坐在自己桌前敲键盘，有事等你的坐电梯下到大堂排队，主管坐前台。
// 只在像素主题下生效。原来的左栏还在（藏起来），点房间就是替你点那里的按钮，app.js 的逻辑一行不改。
(() => {
  const $ = s => document.querySelector(s);
  const on = () => document.documentElement.dataset.theme === 'pixel';
  if (!on()) return;   // 轻界面（shell.js）：大楼整个不启动
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ================================================================ 素材
  const img = {};
  const NAMES = ['BOOKSHELF', 'CLOCK', 'COFFEE', 'CUSHIONED_CHAIR_BACK', 'CUSHIONED_CHAIR_FRONT', 'DESK_FRONT', 'DOUBLE_BOOKSHELF', 'LARGE_PLANT',
    'PC_FRONT_OFF', 'PC_FRONT_ON_1', 'PC_FRONT_ON_2', 'PC_FRONT_ON_3', 'PLANT', 'SMALL_PAINTING', 'SOFA_FRONT', 'WHITEBOARD', 'floor_1',
    'char_0', 'char_1', 'char_2', 'char_3', 'char_4', 'char_5',
    'props/lamp', 'props/books', 'props/ink', 'props/mug', 'props/folder', 'props/notepad', 'props/camera', 'props/magnifier', 'props/can', 'props/duck', 'props/cactus', 'props/clapper'];
  function loadArt() {
    if (img.DESK_FRONT) return;
    for (const n of NAMES) { img[n] = new Image(); img[n].src = `../assets/team/b/${n}.png`; }
  }
  const ok = n => img[n]?.naturalWidth > 0;
  const put = (g, n, x, y) => { if (ok(n)) g.drawImage(img[n], Math.round(x), Math.round(y)); };
  const rect = (g, c, x, y, w, h) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  const f = (t, n) => Math.floor(t / n);

  // ================================================================ 天色：按真实时间，白天、黄昏、夜里
  // ================================================================ 天：所在地的时间和天气（主进程取，设置里能关）
  let WX = null;   // { city, temp, code, cloud, rain, wind, day, sunrise, sunset, offset }
  async function loadWeather() {
    try { const r = await window.mass.weather?.(); WX = r?.ok ? r.value : null; } catch { WX = null; }
    soon();
  }
  // 天气码（WMO）→ 画什么：云多少、雨、雪、雾、打雷
  function wxKind() {
    const c = WX?.code ?? 0;
    return {
      cloud: WX ? Math.max((WX.cloud ?? 0) / 100, c >= 3 ? .9 : c >= 2 ? .5 : c >= 1 ? .25 : 0) : .25,
      rain: (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95 ? (c === 65 || c === 82 || c >= 95 ? 1 : c >= 61 ? .6 : .3) : 0,
      snow: (c >= 71 && c <= 77) || c === 85 || c === 86 ? (c === 75 || c === 86 ? 1 : .5) : 0,
      fog: c === 45 || c === 48, storm: c >= 95, wind: WX?.wind ?? 8,
    };
  }
  function wxName() {
    const c = WX?.code ?? 0;
    return c === 0 ? '晴' : c <= 2 ? '多云' : c === 3 ? '阴' : c <= 48 ? '雾' : c <= 57 ? '毛毛雨' : c <= 67 ? '雨' : c <= 77 ? '雪' : c <= 82 ? '阵雨' : c <= 86 ? '阵雪' : '雷雨';
  }
  const SKY = {
    day: { top: '#8fd0ee', bot: '#d6f0f6', far: '#a9c6d6', near: '#8fb0c4', win: '#d8ecf4', lit: 0 },
    dusk: { top: '#5d5a9c', bot: '#f2a873', far: '#7a6390', near: '#5e4c74', win: '#ffd98a', lit: .35 },
    night: { top: '#141530', bot: '#2c2b5a', far: '#25264a', near: '#1b1c38', win: '#ffd27a', lit: .55 },
    grey: { top: '#7d8790', bot: '#b9c0c4', far: '#8e989f', near: '#76818a' },
  };
  const hourOf = iso => { const m = /T(\d\d):(\d\d)/.exec(iso || ''); return m ? +m[1] + m[2] / 60 : null; };
  function blend(a, b, k) { const o = { ...a }; for (const key of ['top', 'bot', 'far', 'near', 'win']) if (b[key]) o[key] = mix(a[key], b[key], k).replace(/rgb\((\d+) (\d+) (\d+)\)/, (_, r, g, bl) => '#' + [r, g, bl].map(v => (+v).toString(16).padStart(2, '0')).join('')); o.lit = a.lit + ((b.lit ?? a.lit) - a.lit) * k; return o; }
  function sky() {
    const now = new Date();
    let h = now.getHours() + now.getMinutes() / 60;
    if (WX) h = ((now.getUTCHours() + now.getUTCMinutes() / 60 + WX.offset / 3600) % 24 + 24) % 24;   // 所在地的钟点
    const rise = hourOf(WX?.sunrise) ?? 6, set = hourOf(WX?.sunset) ?? 18;
    // 日出日落前后各一小时是霞光，慢慢过渡
    let o;
    const ramp = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
    if (h < rise - 1 || h > set + 1) o = { ...SKY.night };
    else if (h < rise) o = blend(SKY.night, SKY.dusk, ramp(h, rise - 1, rise));
    else if (h < rise + 1) o = blend(SKY.dusk, SKY.day, ramp(h, rise, rise + 1));
    else if (h < set - 1) o = { ...SKY.day };
    else if (h < set) o = blend(SKY.day, SKY.dusk, ramp(h, set - 1, set));
    else o = blend(SKY.dusk, SKY.night, ramp(h, set, set + 1));
    const w = wxKind(), dark = Math.min(.75, Math.max(0, w.cloud - .5) * .9 + w.rain * .35 + w.snow * .2 + (w.fog ? .3 : 0));
    if (dark > 0) {   // 阴天、下雨：天往灰里去（夜里灰得少）
      const night = h < rise - 1 || h > set + 1;
      o = blend(o, night ? { top: '#1a1b26', bot: '#2a2b36', far: '#24252e', near: '#1c1d25' } : SKY.grey, dark);
    }
    o.night = o.lit > .45; o.w = w; o.h = h;
    return o;
  }

  const C = {
    edge: '#3b2a2a', slab: '#5c4334', slab2: '#46322a', brick: '#b5654b', brick2: '#94503c',
    lobby: '#e9e4dc', lobby2: '#ddd6cb', office: '#f1e6cf', office2: '#e6d8bb', archive: '#d9c09a', archive2: '#cbb089',
    meet: '#d4e1ea', meet2: '#c3d3df', shop: '#c9b79a', shop2: '#bba887', server: '#4b5260', server2: '#414754', vault: '#77736d', vault2: '#6a665f',
    floor: '#b88b5e', floor2: '#9c7249', earth: '#6b4f3a', earth2: '#5b412f', street: '#6f6c6a', glass: '#a9d3ea',
  };

  // ================================================================ 数据
  let team = { bots: [], todos: [] };
  async function loadTeam() {
    try { const r = await window.mass.team(); if (r?.ok) team = r.value || team; } catch { /* 下次再取 */ }
    relayout();
  }
  const projects = () => [...document.querySelectorAll('#projects .proj-item')].map(el => ({
    id: el.dataset.id, room: el.dataset.room || 'dev', scope: el.dataset.scope || '', look: el.dataset.look || '', name: el.querySelector('.bot-name')?.textContent || '', open: Number(el.querySelector('.count')?.textContent) || 0, ask: Number(el.dataset.ask) || 0, maint: el.dataset.maint === '1',
  }));
  const waiting = () => Number($('#inbox-count')?.textContent) || 0;
  const leadBot = () => (team.bots || []).find(b => b.lead);

  // ================================================================ 楼的布局（美术像素）
  // 楼是横排的格子：一层 COLS 格，一格 UNIT 宽（大房间的底图正好一格）；房间按登记顺序一格一格往里填，满了换一层
  const UNIT = 349, COLS = 2, GAP = 0;   // 左右两半之间不留缝：每层是一整层，只是隔成几间
  // ROOF：整条楼顶图（roof_wide）铺满楼宽时差不多 90 高，再留 10 给楼梯间屋顶上的 MASS 招牌
  const WALL = 10, ELEV = 26, FH = 56, ROOF = 100, TOP = 34, BOTTOM = 26, WORLD_W = 1600;
  const W = COLS * UNIT + (COLS - 1) * GAP + 2 * WALL + ELEV + 1;
  const BX = Math.round((WORLD_W - W) / 2);
  const IX0 = BX + WALL, IX1 = BX + W - WALL - ELEV - 1, EX = IX1 + 1;   // 室内左右、电梯井左边
  // 工位：人少就按 SEAT_W 一张居中排开，人多就挤一点，最挤 SEAT_MIN；整间两头留给底图上的绿植，半间不留
  const SEAT_W = 54, SEAT_MIN = 39, padOf = r => (r.w > 250 ? 32 : 7);
  let L = null;   // { floors, rooms, worldH, groundY }

  // 楼从房间登记表（ROOMS，在下面）排出来：按 order 从上往下，一间占 span 格（默认 1），一层填满了换下一层；
  // 天台单独一层占满；大堂（ground）那层就是街面，它后面的（金库）在地下；一层没填满的格子是空房（以后的插件）。
  const PRO = new Set(['code', 'art', 'plan', 'test']);
  function relayout() {
    const bots = (team.bots || []).filter(b => !b.lead), projs = projects();
    const ctx = { bots, projs };
    const list = [];
    let cur = null, rowN = 0;
    const newRow = (key, kind, h) => { cur = { key, kind, h, items: [], used: 0 }; list.push(cur); return cur; };
    for (const d of ROOMS) {
      if (d.order == null || d.b1 || d.beside) continue;
      const n = Math.max(1, d.floors ? d.floors(ctx) : 1);
      for (let i = 0; i < n; i++) {   // 第一间在左上，往右、往下排
        const it = { d, kind: d.kind, i };
        if (d.open_air) { newRow(d.kind, 'roof', d.h || FH).items.push(it); cur.used = COLS; cur.full = true; continue; }
        const span = Math.min(COLS, d.span || 1);
        if (d.ground) newRow(d.kind, d.kind, FH);
        else if (!cur || cur.full || cur.used + span > COLS) newRow(`row${rowN++}`, 'row', FH);
        it.span = span; cur.items.push(it); cur.used += span;
        if (d.ground) {   // 大堂那层不再往里填别的大房间；紧跟着地下一层：机房、工具房、资料库、金库四个小间并排
          for (const x of ROOMS) if (x.beside && cur.used < COLS) { cur.items.push({ d: x, kind: x.kind, i: 0, span: 1 }); cur.used++; }   // 大堂旁边那间（发行部）
          cur.full = true, cur.ground = true;
          const b1 = ROOMS.filter(x => x.b1).sort((a, b) => a.order - b.order);
          if (b1.length) { newRow('b1', 'row', FH).items.push({ d: { split: () => b1.map(x => ({ kind: x.kind })) }, kind: 'b1', span: COLS }); cur.used = COLS; cur.full = true; }
        }
      }
    }
    let y = TOP;
    for (const fl of list) { fl.y = y; y += fl.h; }
    const gfl = list.find(x => x.ground) || list[list.length - 1];
    const groundY = gfl.y + gfl.h;
    const rooms = [];
    for (const fl of list) {
      if (fl.kind === 'roof') { rooms.push({ kind: fl.items[0].kind, fl: fl.key, x: BX, y: fl.y, w: W, h: fl.h, locked: !!fl.items[0].d.locked?.() }); continue; }
      let x0 = IX0, used = 0;
      const place = (it, span) => {
        const w0 = span * UNIT + (span - 1) * GAP;
        const parts = it.d?.split ? it.d.split(it, ctx) : [{ kind: it.kind }];
        const w = Math.floor(w0 / parts.length);
        parts.forEach((p, j) => {
          const def = RK[p.kind];
          rooms.push({ kind: p.kind, fl: fl.key, x: x0 + j * w, y: fl.y + 4, w: j === parts.length - 1 ? w0 - j * w : w, h: fl.h - 4,
            locked: !!def?.locked?.(), ...p.extra });
        });
        x0 += w0 + GAP; used += span;
      };
      for (const it of fl.items) place(it, it.span);
      while (used < COLS) place({ kind: 'spare' }, 1);
    }
    // 桌子：岗位一张，上岗的 bot 坐在自己岗位的桌子后面，缺人的岗位是空桌；主管的桌子就是前台
    const desks = new Map();
    // 专业办公室的人手上有项目的活：坐到那个项目的房间，自己那张桌先空着
    const roomFor = id => { const p = projs.find(x => x.id === id); return p && (p.maint ? rooms.find(r => r.kind === 'legacy') : rooms.find(r => r.proj?.id === id) || rooms.find(r => r.kind === p.room)); };
    const visit = new Map();   // bot 编号 → 去的房间
    for (const b of bots) { const p = b.at && (team.posts || []).find(x => x.bot === b.id && PRO.has(x.room)), r = p && roomFor(b.at); if (r && !r.locked && r.kind !== p.room) visit.set(b.id, r); }
    for (const r of rooms) {
      if (r.locked) continue;
      const own = RK[r.kind].office && (team.posts || []).filter(p => (r.proj ? p.project === r.proj.id : p.room === r.kind));
      const mine = own && [...own, ...(team.posts || []).filter(p => visit.get(p.bot) === r)];
      if (!mine) continue;
      const SEATS = Math.floor((r.w - 2 * padOf(r)) / SEAT_MIN);
      const busy = p => bots.find(b => b.id === p.bot)?.state === 'working';
      let taken = mine.filter(p => bots.some(b => b.id === p.bot));
      if (taken.length > SEATS) taken = [...taken.filter(busy), ...taken.filter(p => !busy(p))].slice(0, SEATS);   // 坐不下：先看得见在干活的
      const free = mine.filter(p => !taken.includes(p) && !bots.some(b => b.id === p.bot)).slice(0, SEATS - taken.length);
      const all = [...taken, ...free], w = Math.min(SEAT_W, (r.w - 2 * padOf(r)) / Math.max(1, all.length)), x0 = r.x + (r.w - w * all.length) / 2;
      all.forEach((p, k) => desks.set(taken.includes(p) ? (visit.has(p.bot) && visit.get(p.bot) !== r ? `away:${p.id}` : p.bot) : `post:${p.id}`, { fl: r.fl, room: r, x: x0 + k * w, w, line: r.y + r.h - 4, post: p, free: !taken.includes(p) }));
    }
    // 没上岗的人在人事部站着等安排
    const hrRoom = rooms.find(r => r.kind === 'hr'), idle = bots.filter(b => !b.post && b.state !== 'paused');
    if (hrRoom) {
      const w = Math.min(46, (hrRoom.w - 2 * 14) / Math.max(1, idle.length)), x0 = hrRoom.x + (hrRoom.w - w * idle.length) / 2;
      idle.forEach((b, k) => desks.set(b.id, { fl: hrRoom.fl, room: hrRoom, x: x0 + k * w, w, line: hrRoom.y + hrRoom.h - 4, stand: true }));
    }
    const lobby = list.find(x => x.kind === 'lobby');
    const lobbyRoom = rooms.find(r => r.kind === 'lobby');
    const lead = leadBot();
    const leadRoom = rooms.find(r => r.kind === 'lead');
    if (lead && leadRoom) desks.set(lead.id, { fl: leadRoom.fl, room: leadRoom, x: leadRoom.x + leadRoom.w / 2 - SEAT_W / 2, w: SEAT_W, line: leadRoom.y + leadRoom.h - 4, post: { name: '主管' } });
    const grew = !L || L.worldH !== y + BOTTOM;
    L = { floors: list, rooms, desks, worldH: y + BOTTOM, groundY, lobby, lobbyX: lobbyRoom?.x ?? IX0 };
    if (grew) actors.clear();   // 楼层变了：人直接到位，不从别的房间走过来
    syncActors();
    if (grew && cv && !roomMode) home(true);   // 楼高了矮了：镜头重新框住整栋
    soon();
  }
  const floorOf = key => L.floors.find(x => x.key === key);
  const lineOf = key => { const fl = floorOf(key); return fl.y + fl.h - 4; };

  // ================================================================ 人：跟着状态走，跨层坐电梯
  const actors = new Map();   // bot 编号 → { b, fl, x, dir, mode, path, ride }
  const elev = { y: 0, to: 0 };
  const SPEED = 38;           // 美术像素 / 秒
  function targetOf(b) {
    const d = L.desks.get(b.id);
    return d ? { fl: d.fl, x: d.x + d.w / 2, mode: d.stand ? 'stand' : 'sit' } : { fl: 'lobby', x: L.lobbyX + 200, mode: 'queue' };
  }
  function syncActors() {
    if (!L) return;
    const seen = new Set();
    for (const b of team.bots || []) {
      if (b.state === 'paused') continue;   // 停用的人不在楼里，桌子空着
      seen.add(b.id);
      const want = targetOf(b);
      let a = actors.get(b.id);
      if (!a || !floorOf(a.fl)) {                       // 第一次见：直接放到位，不从门口走进来
        a = { b, fl: want.fl, x: want.x, dir: -1, mode: want.mode, path: [], want };
        actors.set(b.id, a);
        continue;
      }
      a.b = b;
      if (a.want && a.want.fl === want.fl && Math.abs(a.want.x - want.x) < 1 && a.want.mode === want.mode) continue;
      a.want = want;
      a.path = a.fl === want.fl ? [{ x: want.x }] : [{ x: EX + 13 }, { ride: want.fl }, { x: want.x }];
      a.mode = 'walk';
    }
    for (const id of [...actors.keys()]) if (!seen.has(id)) actors.delete(id);
  }
  function step(dt) {
    for (const a of actors.values()) {
      if (!a.path.length) { a.mode = a.want.mode; continue; }
      const s = a.path[0];
      if (s.ride) {
        const to = floorOf(s.ride).y + floorOf(s.ride).h - 46;
        if (a.mode !== 'ride') { a.mode = 'ride'; elev.y = floorOf(a.fl).y + floorOf(a.fl).h - 46; elev.to = to; }
        elev.y += Math.sign(elev.to - elev.y) * Math.min(Math.abs(elev.to - elev.y), 90 * dt);
        if (Math.abs(elev.y - elev.to) < .5) { a.fl = s.ride; a.path.shift(); a.mode = 'walk'; }
        continue;
      }
      a.mode = 'walk';
      const dx = s.x - a.x;
      a.dir = Math.sign(dx) || a.dir;
      a.x += Math.sign(dx) * Math.min(Math.abs(dx), SPEED * dt);
      if (Math.abs(s.x - a.x) < .5) { a.x = s.x; a.path.shift(); }
    }
  }

  // ================================================================ 画法小件
  const glyphs = { '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'], '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
    z: ['####', '..#.', '.#..', '####'],
    M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
    A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#', '#...#'],
    S: ['.####', '#....', '#....', '.###.', '....#', '....#', '....#', '####.'] };
  function glyph(g, ch, x, y, color) {
    g.fillStyle = color;
    glyphs[ch].forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') g.fillRect(x + i, y + j, 1, 1); }));
  }
  // 头上的提示：白色圆角对话气泡，左下角一个小尾巴指向人，里面是彩色的 ? / !（矢量画，按屏幕大小清楚）
  function bubble(g, x, y, ch, fill) {
    const w = 14, h = 12, r = 4, lw = .8;
    g.save();
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + 6.5, y + h); g.lineTo(x + 2.5, y + h + 3.5); g.lineTo(x + 3.5, y + h);   // 尾巴
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
    g.fillStyle = 'rgba(0,0,0,.18)'; g.translate(.8, .8); g.fill(); g.translate(-.8, -.8);   // 一点影子
    g.fillStyle = '#fffdf5'; g.fill();
    g.lineWidth = lw; g.lineJoin = 'round'; g.strokeStyle = C.edge; g.stroke();
    g.fillStyle = fill; g.font = '900 10px "Segoe UI", "Microsoft YaHei", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(ch, x + w / 2, y + h / 2 + .6);
    g.restore();
  }
  // 干活时头上冒的气泡（12-22 用户：像游戏发展国那样，程度跟着思考强度变）：图案看岗位，多少、大小、快慢看强度。
  // 每一颗的位置只由时间和它是谁算出来，不存状态，切页面回来也接得上
  const ORB = { coder: 'code', fullstack: 'code', artist: 'art', '3d': 'art', writer: 'write', editor: 'write', story: 'write', tester: 'test', store: 'sell', data: 'sell', release: 'sell', publisher: 'sell', promo: 'sell', video: 'sell' };
  const HEAT = { minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 4 };
  const ORBS = [null, { n: 1, life: 2600, size: 7, up: 15, wide: 4 }, { n: 2, life: 2300, size: 8, up: 19, wide: 7 }, { n: 4, life: 2000, size: 9.5, up: 24, wide: 10 }, { n: 7, life: 1700, size: 11, up: 30, wide: 14 }];
  const dice = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  function orbs(g, b, cx, top, t, burst = 0) {
    const heat = HEAT[b.effort] || 2, o = ORBS[heat], art = artOf(`orb_${ORB[b.job] || 'idea'}`), pop = artOf('orb_pop');
    if (!art) return;
    const seed = [...b.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
    const put1 = (x, y, s, a = 1, what = art) => { if (!what || s <= 0) return; g.globalAlpha = a; hd(g, what, x - s / 2, y - s / 2, s, s, 0, 0, what.width, what.height); g.globalAlpha = 1; };
    if (still.matches) return put1(cx, top - 6, o.size);   // 系统设了少动画：放一颗不动的
    for (let k = 0; k < o.n; k++) {
      const at = t + seed * 37 + k * o.life / o.n, p = (at % o.life) / o.life, turn = Math.floor(at / o.life);
      const r1 = dice(seed + k, turn), r2 = dice(turn, seed - k), s = o.size * (.85 + r2 * .3);
      const x = cx + (r1 - .5) * 2 * o.wide * Math.min(1, p * 2.2) + Math.sin(p * 9 + r2 * 6) * 1.2, y = top + 3 - o.up * (1 - (1 - p) ** 2);
      if (p > .9) { put1(x, y, s * (1 + (p - .9) * 6), (1 - p) * 10, pop); continue; }
      const grow = p < .14 ? 1.25 * Math.sin(p / .14 * 1.9) : 1;   // 蹦出来时先鼓一下
      put1(x, y, s * grow);
    }
    // 最高档：每隔一阵齐齐蹦一圈
    if (heat === 4) burst = Math.max(burst, 1 - (t + seed * 91) % 5200 / 700);
    if (burst > 0) for (let i = 0; i < 8; i++) { const q = 1 - burst, a = i / 8 * Math.PI * 2 + seed; put1(cx + Math.cos(a) * 20 * q ** .6, top - 6 + Math.sin(a) * 13 * q ** .6, o.size * .7 * (1 - q * .5), Math.min(1, burst * 2)); }
  }
  // 刚做完一件：从干活变成别的状态的那一下，齐齐蹦一圈
  const wasOn = new Map();
  function cheer(b, now) {
    const w = wasOn.get(b.id) || { on: false, end: -1e9 };
    if (w.on && b.state !== 'working') w.end = b.state === 'idle' ? now : -1e9;
    w.on = b.state === 'working';
    wasOn.set(b.id, w);
    return Math.max(0, 1 - (now - w.end) / 900);
  }
  const fx = [];   // 房间都画完再画，不然升上去就被天花板切掉
  const flushFx = g => { for (const draw of fx.splice(0)) draw(g); };
  const working = (_g, b, cx, top, t) => { fx.push(g => drawWork(g, b, cx, top, t)); };
  function drawWork(g, b, cx, top, t) {
    const done = cheer(b, t);
    if (b.state === 'working') orbs(g, b, cx, top, t);
    else if (done > 0 && !still.matches) for (let i = 0; i < 10; i++) {
      const art = artOf(`orb_${ORB[b.job] || 'idea'}`), q = 1 - done, a = i / 10 * Math.PI * 2, s = 9 * (1 - q * .4);
      if (art) { g.globalAlpha = Math.min(1, done * 2); hd(g, art, cx + Math.cos(a) * 24 * q ** .6 - s / 2, top - 6 + Math.sin(a) * 16 * q ** .6 - s / 2, s, s, 0, 0, art.width, art.height); g.globalAlpha = 1; }
    }
  }
  function walls(g, x, y, w, h, c, c2, stripes = true) {
    rect(g, c, x, y, w, h);
    if (stripes) for (let i = x + 3; i < x + w; i += 8) rect(g, c2, i, y, 2, h - 4);
  }
  function floorboards(g, x, y, w, c = C.floor, c2 = C.floor2) { rect(g, c, x, y - 4, w, 4); rect(g, c2, x, y - 4, w, 1); for (let i = x + 5; i < x + w; i += 16) rect(g, c2, i, y - 3, 1, 3); }
  // 人：站、走（第三行是侧面走路，往左就镜像）、坐
  // 新人物是高清图（256 高 = 游戏里 32 高），按屏幕大小平滑缩小着画；动作先用上下轻晃代替（走路帧以后补）
  const HERO = {};
  function hero(face) {
    let h = HERO[face];
    if (!h) { h = HERO[face] = new Image(); h.onload = () => soon(); h.src = `../assets/team/c/char_${face}.png`; }
    return h.naturalWidth ? h : null;
  }
  const WALK = {};
  function walker(face) {
    let h = WALK[face];
    if (!h) { h = WALK[face] = new Image(); h.onload = () => soon(); h.src = `../assets/team/c/walk_${face}.png`; }
    return h.naturalWidth ? h : null;
  }
  function sprite(g, face, col, row, x, y, flip = false, rows = 32) {
    const wk = row === 2 && walker(face ?? 0);
    if (wk) {   // 侧面走路：帧带里 4 帧（朝右），往左走就镜像
      const k = wk.naturalHeight / 32, cw = wk.naturalWidth / 4, w = cw / k;
      const was = g.imageSmoothingEnabled;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.save(); g.translate(Math.round(x) + 8, Math.round(y)); if (flip) g.scale(-1, 1);
      g.drawImage(wk, (col % 4) * cw, 0, cw, rows * k, -w / 2, 0, w, rows);
      g.restore(); g.imageSmoothingEnabled = was;
      return;
    }
    const h = hero(face ?? 0);
    if (h) {
      const k = h.naturalHeight / 32, w = h.naturalWidth / k;
      const bob = row === 2 ? (col % 2 ? -1 : 0) : col === 4 || col === 6 ? .5 : 0;   // 走路一步一颠，打字、看书轻轻动
      const cx = Math.round(x) + 8, top = Math.round(y) + bob;
      const was = g.imageSmoothingEnabled;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.save(); g.translate(cx, top); if (flip) g.scale(-1, 1);
      g.drawImage(h, 0, 0, h.naturalWidth, rows * k, -w / 2, 0, w, rows);
      g.restore(); g.imageSmoothingEnabled = was;
      return;
    }
    const s = img[`char_${face ?? 0}`];
    if (!s?.naturalWidth) return;
    if (!flip) return g.drawImage(s, col * 16, row * 32, 16, rows, Math.round(x), Math.round(y), 16, rows);
    g.save(); g.translate(Math.round(x) + 16, Math.round(y)); g.scale(-1, 1);
    g.drawImage(s, col * 16, row * 32, 16, rows, 0, 0, 16, rows);
    g.restore();
  }
  function deskAt(g, b, x, line, t, seated) {
    const y = line - 48, st = b?.state || 'offline', px = x + 6;
    put(g, 'CUSHIONED_CHAIR_FRONT', px, y + 14);
    if (seated && b) {
      if (st === 'offline') { sprite(g, b.face, 3, 0, px, y + 4, false, 28); }
      else sprite(g, b.face, st === 'working' ? 3 + f(t, 300) % 2 : st === 'idle' ? 5 + f(t, 1400) % 2 : 3, 0, px, y - 1, false, 28);
    }
    put(g, 'DESK_FRONT', x, y + 16);
    put(g, seated && st === 'working' ? `PC_FRONT_ON_${1 + f(t, 420) % 3}` : 'PC_FRONT_OFF', x + 28, y + 12);
    if (seated && st === 'offline') {
      const k = still.matches ? -1 : f(t, 900) % 3;
      glyph(g, 'z', px + 12, y + 9 - (k === 0), '#8b7d6c'); glyph(g, 'z', px + 17, y + 4 - (k === 1), '#8b7d6c');
    }
    // 12-21 用户：有问题不用跑到前台，就在自己桌上冒问号 / 感叹号（问题本身弹到楼顶夜空）
    if (seated && b) working(g, b, px + 8, y + 1, t);
    if (seated && st === 'waiting') bubble(g, px + 2, y - 12 + f(t, 900) % 2, '?', '#e39a1d');
    if (seated && st === 'error') bubble(g, px + 2, y - 12, '!', '#d63f31');
  }
  function rack(g, x, y, h, t, seed, w = 14) {
    rect(g, '#22242b', x, y, w, h); rect(g, '#3a3d46', x + 1, y + 1, w - 2, h - 2);
    for (let r = 0; r * 4 + 3 < h - 2; r++) {
      rect(g, '#262830', x + 2, y + 2 + r * 4, w - 4, 3);
      const lit = (seed * 7 + r * 3 + f(t, 520)) % 5;
      rect(g, lit ? '#5fbf6f' : '#2f6b3a', x + 3, y + 3 + r * 4, 1, 1);
      rect(g, lit === 2 ? '#f0ad2c' : '#4a4d57', x + 5, y + 3 + r * 4, 1, 1);
    }
  }
  function stickies(g, x, y, n, cols = 4) {
    const cs = ['#fbe07a', '#f7a8a8', '#a8e0b4', '#a9cdf0'];
    for (let i = 0; i < Math.min(n, cols * 2); i++) rect(g, cs[i % 4], x + (i % cols) * 5, y + Math.floor(i / cols) * 5, 4, 4);
  }
  function glassDoor(g, x, line, h = 30) {
    const y = line - h;
    rect(g, C.edge, x, y, 18, h); rect(g, C.glass, x + 1, y + 1, 7, h - 1); rect(g, C.glass, x + 10, y + 1, 7, h - 1);
    rect(g, '#ffffff66', x + 2, y + 2, 1, h - 6); rect(g, '#ffffff66', x + 11, y + 2, 1, h - 6);
  }

  // ================================================================ 房间登记表
  // 一个功能一个房间（用户 12-17 定）：新功能在这里登记一条，楼就多一间，不用改楼的代码。
  //   kind      房间种类（唯一）
  //   name      牌子上的字（字符串或 r => 字符串）
  //   order     占整层时的上下顺序（小的在上）；不写就不单独占层
  //   floors    ctx => 要几层（默认 1）；multi 为真时每层的 key 带序号
  //   split     (fl, ctx) => 这一层分成几间：[{ kind, extra }]
  //   ground    这一层的地板就是街面；open_air 没有楼板（天台）；full 占楼的整个宽度（含外墙）
  //   art       底图文件名（assets/building/<art>.png）；有底图就画底图，没有就用 base 画
  //   base      没有底图时的代码画法；live 跟着数据变的东西（信、便签、指示灯），底图上面再画
  //   open      点进去做什么（替你点原来的按钮）；shows 这个房间对应哪个页面（app.js 自己换页时镜头跟过去）
  //   badge     牌子上的数：r => { n, warn }
  //   locked    () => 真：功能还没开，画成锁着的门，点了不进
  const ROOMS = [], RK = {};
  function defineRoom(d) {
    if (RK[d.kind]) ROOMS.splice(ROOMS.indexOf(RK[d.kind]), 1);
    ROOMS.push(d); RK[d.kind] = d;
    ROOMS.sort((x, y) => (x.order ?? 1e9) - (y.order ?? 1e9));
    if (L) relayout();
  }
  // 底图：assets/building/ 下的 png，和房间一样大（宽可以是一格，横着重复）
  // 底图都是高清版（assets/building/hd，游戏尺寸 × HD），不按像素格子还原：直接按屏幕大小平滑缩小着画，放大看也清楚
  const HD = 4, ART = {};
  function artOf(name) {
    let a = ART[name];
    if (!a) {
      const i = new Image();
      a = ART[name] = { img: i, width: 0, height: 0 };
      i.onload = () => { a.width = i.naturalWidth / HD; a.height = i.naturalHeight / HD; soon(); };
      i.src = `../assets/building/hd/${name}.png`;
    }
    return a.width ? a : null;
  }
  /** 画高清图：位置、大小都按游戏像素算；sx..sh 是图上的一块（也按游戏像素） */
  function hd(g, a, x, y, w = a.width, h = a.height, sx = 0, sy = 0, sw = w, sh = h) {
    const was = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(a.img, sx * HD, sy * HD, sw * HD, sh * HD, x, y, w, h);
    g.imageSmoothingEnabled = was;
  }
  function drawArt(g, a, r) {
    if (!RK[r.kind]?.open_air) rect(g, C.edge, r.x, r.y, r.w, r.h);   // 底图边上透明的地方不要露出楼的砖色（天台露天，不垫）
    if (r.w <= a.width * 1.15) return hd(g, a, r.x, r.y + r.h - a.height, r.w, a.height, 0, 0, a.width, a.height);   // 差一两像素就拉一下，不要切出半截墙
    for (let x = r.x; x < r.x + r.w; x += a.width) hd(g, a, x, r.y + r.h - a.height);
  }
  // 相邻两间房共用一根墙柱：底图每间两边各自带柱子，挨在一起会成两根中间夹缝，这里在交界处盖一根 8 像素的整柱（颜色取自底图的柱子）
  const POST = ['#3a2020', '#c2856f', '#ad7563', '#945e52', '#945e52', '#8f5a4e', '#6d433b', '#37211c'];
  function sharedPost(g, x, y, h) { POST.forEach((c, i) => rect(g, c, x - 4 + i, y, 1, h)); }
  // 整条楼顶（roof_wide，GPT 画的一整张，不重复）：拉到整栋楼宽，底边对齐楼板，比天台那一行高的部分伸进天空
  const roofWide = r => { const a = artOf('roof_wide'); if (!a?.width) return null; const h = Math.round(r.w * a.height / a.width); return { a, h, y: r.y + r.h - h }; };
  function paintRoom(g, r, t, hov) {
    const d = RK[r.kind];
    if (!d) return;
    if (r.locked) return lockedRoom(g, r);
    if (r.kind === 'roof') { const rw = roofWide(r); if (rw) { hd(g, rw.a, r.x, rw.y, r.w, rw.h, 0, 0, rw.a.width, rw.a.height); d.live?.(g, r, t, hov); return; } }
    const a = d.art && artOf(typeof d.art === 'function' ? d.art(r) : d.art);
    if (a) drawArt(g, a, r); else d.base?.(g, r, t, hov);
    d.live?.(g, r, t, hov);
  }
  function lockedRoom(g, r) {
    const a = artOf('locked');
    if (a) return drawArt(g, a, r);
    walls(g, r.x, r.y, r.w, r.h, '#6d6660', '#625b55', false);
    floorboards(g, r.x, r.y + r.h, r.w, '#5d5953', '#4c4944');
    const cx = Math.round(r.x + r.w / 2), line = r.y + r.h - 4;
    rect(g, C.edge, cx - 10, line - 34, 20, 34); rect(g, '#8a6240', cx - 9, line - 33, 18, 33);
    rect(g, '#f0ad2c', cx - 3, line - 20, 6, 5); rect(g, C.edge, cx - 2, line - 23, 4, 3);
  }
  const vis = id => !$(id)?.hidden;

  defineRoom({
    kind: 'roof', art: 'roof', name: '天台 · 设备', order: 0, h: ROOF, open_air: true, full: true,
    open: () => settingsAt('设备'),
    base(g, r) {               // 天台：卫星锅（同步）、天线、水箱
      const base = r.y + r.h;
      rect(g, C.slab, r.x - 4, base - 4, r.w + 8, 4); rect(g, C.brick2, r.x, base - 8, r.w, 4);
      const dx = r.x + 40;
      rect(g, '#7d8a96', dx + 9, base - 20, 3, 12);
      for (let k = 0; k < 10; k++) rect(g, '#d6d9dc', dx + k, base - 30 + Math.abs(k - 5), 2, 12 - Math.abs(k - 5) * 2);
      rect(g, '#3a3d46', dx + 4, base - 26, 1, 1);
      rect(g, C.edge, r.x + r.w - 60, base - 36, 1, 28);
      const wx = r.x + 150;
      rect(g, C.edge, wx, base - 30, 28, 22); rect(g, '#7a5a40', wx + 1, base - 29, 26, 20);
      for (let i = 0; i < 4; i++) rect(g, '#5c4334', wx + 1, base - 26 + i * 5, 26, 1);
      rect(g, C.edge, wx + 3, base - 8, 2, 4); rect(g, C.edge, wx + 23, base - 8, 2, 4);
    },
    live(g, r, t) {            // 天线红灯、MASS 招牌
      const base = r.y + r.h, ax = r.x + r.w - 60;
      const rw = roofWide(r);
      if (rw) {                   // 整条楼顶：MASS 招牌立在楼梯间小屋的屋顶上
        const sx = Math.round(r.x + r.w * .728 - 17), sb = Math.round(rw.y + rw.h * .132);   // roof_mid（12-17 东西缩到六成）里楼梯间小屋的屋顶
        rect(g, C.edge, sx + 6, sb - 6, 2, 6); rect(g, C.edge, sx + 26, sb - 6, 2, 6);
        rect(g, C.edge, sx, sb - 20, 34, 14); rect(g, '#fff6da', sx + 1, sb - 19, 32, 12);
        const lit = f(t, 1600) % 8 !== 0;
        'MASS'.split('').forEach((ch, i) => glyph(g, ch, sx + 3 + i * 7, sb - 17, lit ? '#c2392c' : '#e7b3a8'));
        return;
      }
      if (artOf('roof')) {        // 底图自带天线和小屋：招牌立在右边空地上
        const sx = r.x + 322;
        rect(g, C.edge, sx + 6, base - 12, 2, 6); rect(g, C.edge, sx + 26, base - 12, 2, 6);
        rect(g, C.edge, sx, base - 26, 34, 14); rect(g, '#fff6da', sx + 1, base - 25, 32, 12);
        const lit = f(t, 1600) % 8 !== 0;
        'MASS'.split('').forEach((ch, i) => glyph(g, ch, sx + 3 + i * 7, base - 23, lit ? '#c2392c' : '#e7b3a8'));
        return;
      }
      rect(g, f(t, 700) % 2 ? '#ff5a4a' : '#8a2a22', ax - 1, base - 38, 3, 2);
      const sx = Math.round(r.x + r.w / 2 - 30);
      rect(g, C.edge, sx + 8, base - 12, 2, 4); rect(g, C.edge, sx + 50, base - 12, 2, 4);
      rect(g, C.edge, sx, base - 30, 60, 18); rect(g, '#fff6da', sx + 1, base - 29, 58, 16);
      const lit = f(t, 1600) % 8 !== 0;
      'MASS'.split('').forEach((ch, i) => glyph(g, ch, sx + 10 + i * 11, base - 26, lit ? '#c2392c' : '#e7b3a8'));
    },
  });

  defineRoom({
    kind: 'server', art: 'server', b1: true, name: '机房', order: 10,
    open: () => settingsAt('引擎'),
    base(g, r) {
      walls(g, r.x, r.y, r.w, r.h, C.server, C.server2, false);
      floorboards(g, r.x, r.y + r.h, r.w, '#3a3d46', '#2c2f37');
      for (let y = r.y + 6; y < r.y + r.h - 8; y += 9) rect(g, '#454c59', r.x, y, r.w, 1);
      for (let x = r.x + 10; x < r.x + r.w - 10; x += 22) rect(g, '#2b6cb0', x, r.y + 2, 14, 1);   // 走线槽
    },
    live(g, r, t) {            // 三台引擎服务器、一排小机柜，灯在闪
      if (artOf('server')) return;   // 底图上的机柜灯以后按位置叠，先不画
      const line = r.y + r.h - 4;
      for (let i = 0; i < 3; i++) rack(g, r.x + 14 + i * 34, line - 44, 44, t, i, 24);
      for (let x = r.x + 124, i = 3; x + 14 < r.x + r.w - 10; x += 18, i++) rack(g, x, line - 34, 34, t, i);
    },
  });

  defineRoom({
    kind: 'shop', art: 'shop', b1: true, name: '工具房', order: 20,
    open: () => settingsAt('功能'),
    base(g, r) {               // 工具房：工作台、洞洞板、相机、浏览器终端、拉杆
      walls(g, r.x, r.y, r.w, r.h, C.shop, C.shop2);
      floorboards(g, r.x, r.y + r.h, r.w, '#8f8577', '#7a7064');
      const line = r.y + r.h - 4, pb = r.x + 10;
      rect(g, C.edge, pb, r.y + 4, 50, 24); rect(g, '#d9b98a', pb + 1, r.y + 5, 48, 22);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) rect(g, '#b99566', pb + 4 + i * 8, r.y + 8 + j * 7, 1, 1);
      rect(g, '#7d8a96', pb + 6, r.y + 9, 2, 12); rect(g, '#c2392c', pb + 18, r.y + 10, 8, 3); rect(g, '#7d8a96', pb + 32, r.y + 8, 3, 14); rect(g, '#f0ad2c', pb + 40, r.y + 12, 6, 6);
      put(g, 'DESK_FRONT', pb + 2, line - 32); put(g, 'props/magnifier', pb + 8, line - 28); put(g, 'props/can', pb + 30, line - 29);
      const tx = r.x + 92;
      rect(g, C.edge, tx, line - 40, 30, 40); rect(g, '#5d6470', tx + 1, line - 39, 28, 39);
      rect(g, '#1b2a33', tx + 4, line - 36, 22, 14); rect(g, '#5fbf6f', tx + 6, line - 34, 10, 2); rect(g, '#a9cdf0', tx + 6, line - 30, 16, 1); rect(g, '#a9cdf0', tx + 6, line - 27, 12, 1);
      rect(g, '#3a3d46', tx + 4, line - 18, 22, 6);
      const cx = r.x + 140;
      put(g, 'props/camera', cx, line - 38);
      rect(g, '#4a4d57', cx + 6, line - 28, 1, 24); rect(g, '#4a4d57', cx + 2, line - 6, 1, 6); rect(g, '#4a4d57', cx + 10, line - 6, 1, 6);
      const lx = r.x + 168;
      rect(g, C.edge, lx, r.y + 8, 62, 30); rect(g, '#7d8a96', lx + 1, r.y + 9, 60, 28);
      for (let i = 0; i < 5; i++) {
        const up = (i * 3 + 1) % 4 !== 0;
        rect(g, '#3a3d46', lx + 6 + i * 11, r.y + 14, 4, 18);
        rect(g, up ? '#5fbf6f' : '#d63f31', lx + 5 + i * 11, up ? r.y + 14 : r.y + 26, 6, 5);
      }
      put(g, 'PLANT', r.x + r.w - 22, line - 32);
    },
  });

  defineRoom({
    kind: 'archive', art: 'archive', b1: true, name: '资料库', order: 30, shows: '#brain',
    open: () => click('#brain-link'),
    base(g, r) {
      walls(g, r.x, r.y, r.w, r.h, C.archive, C.archive2);
      floorboards(g, r.x, r.y + r.h);
      const line = r.y + r.h - 4;
      for (let x = r.x + 4, i = 0; x + 32 <= r.x + r.w - 4; x += 34, i++) {
        if (i === 5) { put(g, 'DESK_FRONT', x - 6, line - 32); put(g, 'props/lamp', x + 2, line - 46); put(g, 'props/books', x + 22, line - 44); x += 14; continue; }
        put(g, 'DOUBLE_BOOKSHELF', x, line - 36);
      }
    },
  });

  // 办公室：有岗位的房间一个岗位一张桌（像《游戏开发大亨》）；项目室一个项目一间，叫项目自己的名字，谁在做它谁坐进来。
  const projOf = r => r.proj || projects().find(p => p.room === r.kind);
  function seat(g, d, t, b, seated) {
    const st = b?.state || 'offline', desk = artOf('post_desk'), chair = artOf('post_chair'), cx = Math.round(d.x + d.w / 2);
    if (!desk || !chair) deskAt(g, b, cx - 24, d.line, t, seated);
    else {
      const ty = d.line - 37, px = cx - 2;   // 显示器在左边，人坐偏右，脸露出来
      hd(g, chair, px + 8 - Math.round(chair.width / 2), d.line - 3 - chair.height);
      if (seated && b) sprite(g, b.face, st === 'working' ? 3 + f(t, 300) % 2 : st === 'idle' ? 5 + f(t, 1400) % 2 : 3, 0, px, ty + (st === 'offline' ? 4 : 0), false, 28);
      hd(g, desk, cx - Math.round(desk.width / 2), d.line + 1 - desk.height);
      if (seated && st === 'offline') {
        const k = still.matches ? -1 : f(t, 900) % 3;
        glyph(g, 'z', px + 14, ty + 2 - (k === 0), '#8b7d6c'); glyph(g, 'z', px + 19, ty - 3 - (k === 1), '#8b7d6c');
      }
    }
    if (seated && b && desk && chair) working(g, b, cx + 6, d.line - 36, t);
    if (st === 'waiting' && seated) bubble(g, cx + 2, d.line - 46 + f(t, 900) % 2, '?', '#e39a1d');
    if (st === 'error' && seated) bubble(g, cx + 2, d.line - 46, '!', '#d63f31');
  }
  const office = {
    office: true, desks: true,
    open: r => { const p = projOf(r); if (p) click(`#projects .proj-item[data-id="${CSS.escape(p.id)}"]`); },
    live(g, r, t) {
      for (const [id, d] of L.desks) {
        if (d.room !== r) continue;
        const ac = actors.get(id);
        seat(g, d, t, ac?.b, ac && ac.mode === 'sit' && ac.fl === r.fl);
      }
    },
  };
  // 背景跟着项目走：自己选的 → 这个项目专属的 → 没有专属的在两张普通的里按编号挑（不按先后，添了删了别的项目它也不变）
  const LOOK_OF = { sol: 'dev2', crawler: 'dev3', hvz: 'devhvz', workbench: 'devbench' };
  const lookOf = p => (LOOKS.some(l => l[0] === p.look) ? p.look : LOOK_OF[p.scope]) || ['dev', 'dev4'][[...p.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 2];
  defineRoom({
    ...office, kind: 'dev', order: 40, art: r => lookOf(r.proj), name: r => r.proj.name, badge: r => (r.proj.ask ? { n: r.proj.ask, warn: true } : { n: r.proj.open }),
    floors: ctx => { const n = ctx.projs.filter(p => p.room === 'dev' && !p.maint).length; return n + n % 2; },   // 一层两间；剩一格就是待建的新项目
    split: (it, ctx) => { const p = ctx.projs.filter(x => x.room === 'dev' && !x.maint)[it.i]; return [p ? { kind: 'dev', extra: { proj: p, i: it.i } } : { kind: 'site' }]; },
    base(g, r) { walls(g, r.x, r.y, r.w, r.h, '#d4e1ea', '#c3d3df'); floorboards(g, r.x, r.y + r.h, r.w); },
  });
  defineRoom({ kind: 'site', art: 'site_wide', name: '＋ 新项目', stay: true, open: () => click('#new-project'), base(g, r) { walls(g, r.x, r.y, r.w, r.h, '#bfb4a3', '#b2a693', false); floorboards(g, r.x, r.y + r.h, r.w, '#8d8174', '#776b5f'); } });
  // 2 层（12-21 用户改）：左边 Mass 开发室 + 一个空半间，右边编辑部、发行部各半间；1 楼大堂旁边是主管室、人事部
  // 3 层（12-22 用户）：四间专业办公室，人按专业坐；手上有哪个项目的活，就坐到那个项目的房间里去
  defineRoom({ kind: 'pro1', order: 45, split: () => [{ kind: 'code' }, { kind: 'art' }] });
  defineRoom({ kind: 'pro2', order: 46, split: () => [{ kind: 'plan' }, { kind: 'test' }] });
  // 实习生办公室（12-22 用户）：各家的免费档坐这间；右边空着给以后的
  defineRoom({ kind: 'juniors', order: 52, split: () => [{ kind: 'intern' }, { kind: 'spare' }] });
  defineRoom({ kind: 'second', order: 50, split: () => [{ kind: 'mass' }, { kind: 'legacy' }] });
  defineRoom({ kind: 'press', order: 51, split: () => [{ kind: 'editorial' }, { kind: 'publishing' }] });
  defineRoom({ kind: 'ground2', beside: true, split: () => [{ kind: 'lead' }, { kind: 'hr' }] });
  const fixed = (kind, name, c, more) => defineRoom({ ...office, kind, name, art: kind, badge: r => { const p = projOf(r); return p?.ask ? { n: p.ask, warn: true } : { n: p?.open || 0 }; }, base(g, r) { walls(g, r.x, r.y, r.w, r.h, ...c); floorboards(g, r.x, r.y + r.h, r.w); }, ...more });
  fixed('mass', 'Mass', ['#ddd8d0', '#cfc9bf'], { art: 'mass_half' });
  // 全部电脑都更新前岗位还没换过来，这四间先锁着
  const pro = (kind, name, c) => fixed(kind, name, c, { art: `${kind}_half`, badge: null, locked: () => !projects().some(p => p.room === kind) });
  pro('code', '程序室', ['#cfd9e6', '#bccadb']);
  pro('art', '美术室', ['#ecd5da', '#dfc2c9']);
  pro('plan', '策划室', ['#e4dcc0', '#d6cca9']);
  pro('test', '测试室', ['#cfe0d6', '#bbd1c4']);
  pro('intern', '实习生办公室', ['#bfe0f2', '#aad0e6']);
  fixed('editorial', '编辑部', ['#ecd3bd', '#e0c3a9'], { art: 'editorial_half' });
  fixed('publishing', '发行部', ['#ecdca8', '#dfcd93'], { art: 'publishing_half' });
  // 老项目维护：不再开发新内容的项目（荒诞日常、网友……）不单占房间，都归这间，牌子上的数是它们加起来的
  fixed('legacy', '老项目维护', ['#d6dccb', '#c8cfbb'], { art: 'legacy_half',
    badge: r => { const ps = [projOf(r), ...projects().filter(p => p.maint)].filter(Boolean), ask = ps.reduce((n, p) => n + (p.ask || 0), 0); return ask ? { n: ask, warn: true } : { n: ps.reduce((n, p) => n + (p.open || 0), 0) }; } });

  // 主管室：主管管底层（人事部、机房、工具房、资料库、金库），不坐前台了（12-21 用户）。点进去是主管自己
  defineRoom({
    ...office, kind: 'lead', art: 'lead_half', name: '主管室', badge: null,
    open: () => { const l = leadBot(); if (l) click($(`#bots .bot-item[data-id="${CSS.escape(l.id)}"]`)); },
    base(g, r) { walls(g, r.x, r.y, r.w, r.h, '#d9cbb8', '#cbbba5'); floorboards(g, r.x, r.y + r.h); },
  });

  // 空房：一层没填满的格子，以后的插件搬进来
  defineRoom({ kind: 'spare', inert: true, art: 'locked' });

  // 人事部：花名册（src/hr.js）
  defineRoom({
    kind: 'hr', art: 'hr_half', name: '人事部', shows: '#hr', desks: true,
    open: () => click('#hr-link'),
    base(g, r) { walls(g, r.x, r.y, r.w, r.h, C.lobby, C.lobby2); floorboards(g, r.x, r.y + r.h); },
  });

  // 大堂：信件架（等你的事一封信一格）、前台（主管）、任务看板（没人接的事）
  defineRoom({
    kind: 'lobby', art: 'lobby', name: '1F 大堂 · 现在', order: 60, ground: true, desks: true, shows: '#inbox',
    badge: () => ({ n: waiting(), warn: true }),
    open: () => click('#inbox-link'),
    // 底图上的位置（房间左上角起，美术像素）：信件架 4×3 格、看板、前台
    spots: { rack: [150, 11], board: [204, 11], counter: 104 },
    base(g, r) {
      walls(g, r.x, r.y, r.w, r.h, C.lobby, C.lobby2);
      for (let x = r.x; x < r.x + r.w; x += 8) { rect(g, C.lobby2, x, r.y + r.h - 4, 4, 4); rect(g, '#cfc6b8', x + 4, r.y + r.h - 4, 4, 4); }
      const line = r.y + r.h - 4, s = RK.lobby.spots;
      glassDoor(g, r.x + 2, line); glassDoor(g, r.x + 20, line);
      put(g, 'PLANT', r.x + 40, line - 32);
      const mx = r.x + s.rack[0], my = r.y + s.rack[1];
      rect(g, C.edge, mx, my, 48, 24); rect(g, '#a77d55', mx + 1, my + 1, 46, 22);
      for (let i = 0; i < 12; i++) rect(g, '#7a5638', mx + 2 + (i % 4) * 11.7, my + 2 + Math.floor(i / 4) * 7.3, 9, 6);
      const bx = r.x + s.board[0], by = r.y + s.board[1];
      rect(g, C.edge, bx, by, 38, 24); rect(g, '#c79a62', bx + 1, by + 1, 36, 22);
      put(g, 'DESK_FRONT', r.x + s.counter, line - 32);
      put(g, 'CLOCK', r.x + 280, r.y - 4);
      put(g, 'SOFA_FRONT', r.x + r.w - 76, line - 16); put(g, 'LARGE_PLANT', r.x + r.w - 40, line - 48);
    },
    live(g, r, t) {
      const s = RK.lobby.spots, mx = r.x + s.rack[0], my = r.y + s.rack[1];
      for (let i = 0; i < Math.min(12, waiting()); i++) {   // 等你的事：一封信一格
        const cx = Math.round(mx + 2 + (i % 4) * 11.7), cy = Math.round(my + 2 + Math.floor(i / 4) * 7.3);
        rect(g, '#fffaee', cx + 1, cy + 1, 7, 4); rect(g, '#d63f31', cx + 4, cy + 2, 1, 1);
      }
      // 前台：留给助理（12-21 用户：主管搬去主管室，前台换成新加的助理，做什么待定）
      const px = r.x + s.counter + 13;
      if (waiting()) bubble(g, px + 14, r.y + 1 + f(t, 900) % 2, '!', '#e39a1d');
      stickies(g, r.x + s.board[0] + 3, r.y + s.board[1] + 3, (team.todos || []).length, 7);   // 没人接的事
    },
  });

  defineRoom({
    kind: 'vault', art: 'vault', b1: true, name: '金库', order: 70,
    open: () => settingsAt('数据'),
    base(g, r) {              // 地下：金库门、档案柜
      walls(g, r.x, r.y, r.w, r.h, C.vault, C.vault2, false);
      for (let y = r.y + 2; y < r.y + r.h; y += 8) for (let x = r.x + ((y / 8) % 2 ? 0 : 8); x < r.x + r.w; x += 16) rect(g, C.vault2, x, y, 15, 1);
      floorboards(g, r.x, r.y + r.h, r.w, '#5d5953', '#4c4944');
      const line = r.y + r.h - 4, vx = r.x + 30, vy = line - 40, R = 18;
      for (let yy = -R; yy <= R; yy++) { const w = Math.round(Math.sqrt(R * R - yy * yy)); rect(g, '#3d3a36', vx + R - w, vy + R + yy, w * 2, 1); }
      for (let yy = -R + 3; yy <= R - 3; yy++) { const w = Math.round(Math.sqrt((R - 3) ** 2 - yy * yy)); rect(g, '#9aa1a8', vx + R - w, vy + R + yy, w * 2, 1); }
      rect(g, '#5d6470', vx + R - 1, vy + 6, 2, 24); rect(g, '#5d6470', vx + 6, vy + R - 1, 24, 2); rect(g, '#f0ad2c', vx + R - 2, vy + R - 2, 4, 4);
      for (let i = 0; i < 5; i++) {
        const x = r.x + 100 + i * 22;
        rect(g, C.edge, x, line - 34, 18, 34); rect(g, '#8d949b', x + 1, line - 33, 16, 33);
        for (let k = 0; k < 3; k++) { rect(g, '#6f767e', x + 2, line - 31 + k * 11, 14, 9); rect(g, '#d6d9dc', x + 7, line - 27 + k * 11, 4, 1); }
      }
    },
  });

  // ================================================================ 整栋楼画到一张美术分辨率的图上
  function drawWorld(t, g) {
    const H = L.worldH, sk = sky();
    g.imageSmoothingEnabled = false;
    // 天
    for (let y = 0; y < L.groundY; y += 4) {
      const k = y / L.groundY;
      g.fillStyle = mix(sk.top, sk.bot, k); g.fillRect(0, y, WORLD_W, 4);
    }
    if (sk.night && sk.w.cloud < .8) for (let i = 0; i < 60; i++) { const x = (i * 97) % WORLD_W, y = (i * 53) % Math.round(L.groundY * .6); rect(g, (i + f(t, 1200)) % 7 ? '#c9c4ff' : '#ffffff', x, y, 1, 1); }
    clouds(g, sk, t);
    // 远处的楼
    city(g, sk, t);
    weatherFx(g, sk, t);
    // 地面、地下
    rect(g, C.street, 0, L.groundY, WORLD_W, 4); rect(g, '#5a5856', 0, L.groundY + 4, WORLD_W, 2);
    for (let x = 6; x < WORLD_W; x += 20) rect(g, '#d6d2c4', x, L.groundY + 1, 8, 1);
    // 地下：GPT 画的土层平铺，顶上接一条草皮表土（没有图时退回平涂）
    const soil = artOf('soil'), soilTop = artOf('soil_top');
    if (soil?.width) {
      const y0 = L.groundY + 6;
      const y1 = H + 800;   // 往下多铺一截：镜头拉到楼底也看不到空
      g.save(); g.beginPath(); g.rect(-400, y0, WORLD_W + 800, y1 - y0); g.clip();
      for (let y = y0; y < y1; y += soil.width) for (let x = -400; x < WORLD_W + 400; x += soil.width) hd(g, soil, x, y);
      if (soilTop?.width) for (let x = -400; x < WORLD_W + 400; x += soilTop.width) hd(g, soilTop, x, y0);
      g.fillStyle = 'rgba(40,22,18,.28)'; g.fillRect(-400, y0, WORLD_W + 800, y1 - y0);   // 压暗一点，不抢楼里的戏
      g.restore();
    } else {
      rect(g, C.earth, 0, L.groundY + 6, WORLD_W, H - L.groundY - 6);
      for (let i = 0; i < 120; i++) rect(g, C.earth2, (i * 131) % WORLD_W, L.groundY + 8 + (i * 37) % (H - L.groundY - 10), 2, 1);
    }
    // 人行道、路灯、长椅、树（有底图才画）
    const pv = artOf('pavement');
    if (pv) for (let x = 0; x < WORLD_W; x += pv.width) hd(g, pv, x, L.groundY - 2);
    const prop = (n, x) => { const a = artOf(n); if (a) hd(g, a, Math.round(x), L.groundY - a.height); };
    prop('tree', BX - 130); prop('lamp', BX - 70); prop('bench', BX - 52);
    prop('bench', BX + W + 26); prop('lamp', BX + W + 60); prop('tree', BX + W + 92);
    // 楼体：外墙、每层楼板
    const top = L.floors[1].y, bot = L.worldH - BOTTOM;
    rect(g, C.brick, BX, top, W, bot - top);
    for (let y = top; y < bot; y += 4) for (let x = BX + ((y / 4) % 2 ? 0 : 4); x < BX + W; x += 8) rect(g, C.brick2, x, y, 1, 1);
    // 每层楼板：檐口底图横着接；没有底图就画两道色
    const ledge = artOf('ledge');
    for (const fl of L.floors) if (fl.kind !== 'roof') {
      if (ledge) { g.save(); g.beginPath(); g.rect(BX, fl.y - 1, W, ledge.height); g.clip(); for (let x = BX; x < BX + W; x += ledge.width) hd(g, ledge, x, fl.y - 1); g.restore(); }
      else { rect(g, C.slab, BX, fl.y, W, 4); rect(g, C.slab2, BX, fl.y + 3, W, 1); }
    }
    rect(g, C.slab, BX, bot - 2, W, 2);
    // 房间
    for (const r of L.rooms) {
      g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
      paintRoom(g, r, t, hover === r);
      g.restore();
    }
    // 电梯井、轿厢
    const shaft = artOf('shaft'), sTop = L.floors[1].y, sBot = L.worldH - BOTTOM;
    if (shaft) {   // 电梯井：每层一节（底图第 29–88 行：两道横梁之间两格），横梁正好压在每层楼板上
      g.save(); g.beginPath(); g.rect(EX, sTop, ELEV, sBot - sTop); g.clip();
      for (const fl of L.floors) if (fl.kind !== 'roof') hd(g, shaft, EX, fl.y, ELEV, fl.h, 0, 29, shaft.width, 59);
      g.restore();
    }
    for (const fl of L.floors) {
      if (fl.kind === 'roof') continue;
      if (!shaft) { rect(g, '#3a3436', EX, fl.y + 4, ELEV, fl.h - 4); rect(g, '#2b2628', EX + 8, fl.y + 4, 1, fl.h - 4); rect(g, '#2b2628', EX + 17, fl.y + 4, 1, fl.h - 4); }
      rect(g, '#f0ad2c', EX + 11, fl.y + 7, 3, 2);
    }
    const ey = Math.round(elev.y || L.lobby.y + FH - 46);
    const car = artOf('car');
    if (car) hd(g, car, EX + 3, ey + 42 - car.height);
    else { rect(g, C.edge, EX + 1, ey, ELEV - 2, 42); rect(g, '#c9b28a', EX + 2, ey + 1, ELEV - 4, 40); rect(g, '#f6e7b8', EX + 4, ey + 3, ELEV - 8, 3); }
    // 人：走路、排队、坐电梯（坐着的人画在桌子那里）
    for (const a of actors.values()) {
      if (a.mode === 'sit') continue;
      const line = lineOf(a.fl);
      if (a.mode === 'stand') {   // 在人事部等安排：面朝外站着；手上有活的头上冒个点点
        sprite(g, a.b.face, 0, 0, a.x - 8, line - 31);
        working(g, a.b, a.x, line - 32, t);
        continue;
      }
      if (a.mode === 'ride') { sprite(g, a.b.face, 1, 0, EX + 5, ey + 8, false, 32); continue; }
      if (a.mode === 'walk') sprite(g, a.b.face, f(t, 150) % 4, 2, a.x - 8, line - 31, a.dir < 0);
      else {
        sprite(g, a.b.face, 1, 2, a.x - 8, line - 31, true);   // 排队：脸朝左（前台）
        if (a.b.state === 'waiting') bubble(g, a.x - 4, line - 48 + f(t, 900) % 2, '?', '#e39a1d');
        if (a.b.state === 'error') bubble(g, a.x - 4, line - 48, '!', '#d63f31');
      }
    }
    // 楼的左右外墙（盖在房间上）
    // 砖柱底图竖着接，上有柱头、下有柱脚；房间之间的隔墙是窄一点的砖柱
    const pil = artOf('pillar'), pt = artOf('pillar_top'), pb = artOf('pillar_bot');
    const column = (x, w) => {
      if (!pil) { rect(g, C.brick, x, top, w, bot - top); return; }
      g.save(); g.beginPath(); g.rect(x, top, w, bot - top); g.clip();
      for (let y = top; y < bot; y += pil.height * w / WALL) hd(g, pil, x, y, w, pil.height * w / WALL);
      if (pt) hd(g, pt, x, top, w, pt.height * w / WALL);
      if (pb) hd(g, pb, x, bot - pb.height * w / WALL, w, pb.height * w / WALL);
      g.restore();
    };
    column(BX, WALL); column(BX + W - WALL, WALL);
    // 房间之间的隔墙：每间房相邻处一道一样的细墙（左右两半之间也一样，不再是一根贯通的柱子）
    // 有底图的房间：上面的梁、下面的楼板照旧横穿过去；工作间没有梁，柱子顶天立地
    for (const r of L.rooms) if (r.x > IX0 + 1 && r.kind !== 'roof') { const beam = !!RK[r.kind]?.art || r.locked; sharedPost(g, r.x, beam ? r.y + 4 : r.y, beam ? r.h - 7 : r.h); }
    flushFx(g);
    // 夜里窗户亮灯（剖面看不到窗户，用每层外墙边上的暖光表示有人）
    if (sk.lit) { g.globalAlpha = sk.lit * .5; for (const fl of L.floors) if (fl.kind !== 'roof') rect(g, sk.win, BX - 2, fl.y + 10, 2, fl.h - 20); g.globalAlpha = 1; }
    // 悬停的房间：一圈亮框
    if (hover) { rect(g, '#fffaee', hover.x, hover.y, hover.w, 1); rect(g, '#fffaee', hover.x, hover.y + hover.h - 1, hover.w, 1); rect(g, '#fffaee', hover.x, hover.y, 1, hover.h); rect(g, '#fffaee', hover.x + hover.w - 1, hover.y, 1, hover.h); }
  }
  // 云：多少跟着云量，随风往右飘；阴雨天的云灰一些（矢量软边，按屏幕大小画）
  function clouds(g, sk, t) {
    const w = sk.w, n = Math.round(4 + w.cloud * 16), sp = .002 + w.wind * .0004;
    const col = sk.night ? (w.rain ? '#3a3b48' : '#4a4b66') : w.rain || w.cloud > .85 ? '#c8ccd0' : '#ffffff';
    g.save(); g.fillStyle = col; g.globalAlpha = sk.night ? .55 : .85;
    for (let i = 0; i < n; i++) {
      const size = 14 + (i * 23) % 26, y = 8 + (i * 41) % Math.max(20, Math.round(L.groundY * .45));
      const x = ((i * 271 + t * sp * (1 + (i % 3) * .3)) % (WORLD_W + 200)) - 100;
      g.beginPath();
      g.ellipse(x, y, size, size * .32, 0, 0, Math.PI * 2);
      g.ellipse(x - size * .35, y - size * .12, size * .45, size * .3, 0, 0, Math.PI * 2);
      g.ellipse(x + size * .25, y - size * .22, size * .5, size * .36, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
  // 雨、雪、雾、闪电：画在远景前、楼后面（楼是剖面，雨下不进屋）
  function weatherFx(g, sk, t) {
    const w = sk.w, gy = L.groundY;
    if (w.rain) {
      const n = Math.round(160 * w.rain), slant = Math.min(6, w.wind / 6);
      g.save(); g.strokeStyle = sk.night ? 'rgba(170,180,220,.45)' : 'rgba(90,110,140,.45)'; g.lineWidth = .6; g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = (i * 137.3) % WORLD_W, y = ((i * 71) + t * .35) % (gy + 20) - 20;
        g.moveTo(x - slant * ((y + 20) / gy) * 4, y); g.lineTo(x - slant * ((y + 20) / gy) * 4 - slant, y + 7);
      }
      g.stroke(); g.restore();
    }
    if (w.snow) {
      const n = Math.round(140 * w.snow);
      g.save(); g.fillStyle = 'rgba(255,255,255,.9)';
      for (let i = 0; i < n; i++) {
        const y = ((i * 53) + t * .03) % gy, x = ((i * 191.7) + Math.sin(t / 900 + i) * 6 + t * .006) % WORLD_W;
        g.beginPath(); g.arc(x, y, .9 + (i % 3) * .3, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
    if (w.fog) { const gr = g.createLinearGradient(0, gy * .45, 0, gy); gr.addColorStop(0, 'rgba(230,232,235,0)'); gr.addColorStop(1, 'rgba(230,232,235,.75)'); g.fillStyle = gr; g.fillRect(0, 0, WORLD_W, gy); }
    if (w.storm && t && (t / 97 | 0) % 83 === 0) { g.fillStyle = 'rgba(255,255,240,.5)'; g.fillRect(0, 0, WORLD_W, gy); }   // 偶尔一道闪
  }
  // 背后的城市：GPT 画的天际线（city_a 老城区 / b 市中心 / c 海边山城 / d 南方居民楼），每天换一张；
  // 天黑按天色压暗、蒙一层天空色（远处的楼更像在夜里）。没有图时退回代码画的方块楼
  const CITY = ['city_a', 'city_b', 'city_c', 'city_d'];
  const cityTint = new Map();
  function cityArt(sk) {
    const day = Math.floor((Date.now() + (WX?.offset || 0) * 1000) / 864e5);
    const a = artOf(CITY[day % CITY.length]);
    if (!a?.width) return null;
    const dark = Math.round((sk.lit || 0) * 8) / 8, key = `${a.img.src}|${dark}|${sk.far}`;
    let c = cityTint.get(key);
    if (!c) {
      if (cityTint.size > 24) cityTint.clear();
      c = document.createElement('canvas'); c.width = a.img.naturalWidth; c.height = a.img.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(a.img, 0, 0);
      x.globalCompositeOperation = 'source-atop';
      x.globalAlpha = .18 + dark * .5; x.fillStyle = sk.far; x.fillRect(0, 0, c.width, c.height);   // 远景蒙一层天色
      if (dark) { x.globalAlpha = dark * .45; x.fillStyle = '#0d0c24'; x.fillRect(0, 0, c.width, c.height); }
      cityTint.set(key, c);
    }
    return { a, c };
  }
  function city(g, sk, t) {
    const gy = L.groundY;
    const art = cityArt(sk);
    if (art) {
      const { a, c } = art, was = g.imageSmoothingEnabled;
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      for (let x = -((cam.x * .15) % a.width) - a.width; x < WORLD_W; x += a.width) g.drawImage(c, Math.round(x), gy - a.height + 2, a.width, a.height);
      g.imageSmoothingEnabled = was;
      return;
    }
    const row = (seed, c, hmin, hmax, wmin, wmax, winAlpha) => {
      let x = -10, i = seed;
      while (x < WORLD_W) {
        const w = wmin + (i * 37) % (wmax - wmin), h = hmin + (i * 53) % (hmax - hmin);
        if (x + w < BX - 4 || x > BX + W + 4 || c === sk.far) {
          rect(g, c, x, gy - h, w, h);
          if (winAlpha) for (let wy = gy - h + 4; wy < gy - 6; wy += 7) for (let wx = x + 3; wx < x + w - 3; wx += 6) {
            const lit = ((wx * 7 + wy * 13 + i) % 5) < 2;
            rect(g, lit ? sk.win : mix(c, '#000000', .15), wx, wy, 3, 3);
          }
        }
        x += w + 2 + (i * 11) % 9; i++;
      }
    };
    row(3, sk.far, 60, 170, 30, 60, sk.night ? 1 : 0);
    row(7, sk.near, 30, 110, 26, 48, 1);
  }
  function mix(a, b, k) {
    const p = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(' ')})`;
  }

  // ================================================================ 镜头
  const cam = { x: WORLD_W / 2, y: 300, s: 2, tx: 0, ty: 0, ts: 2, from: null, t0: 0 };
  let cv = null, labels = null, askBar = null, hud = null, hover = null, hoverKey = '', roomMode = null;
  const HUD_H = 52;   // 和 game.css 的 --hud-h 一样高
  function viewArea() {     // 能看楼的那块（CSS 像素）：进了房间就是顶上一条，窗口在下面
    const w = innerWidth, h = innerHeight - HUD_H;
    return roomMode ? { x: 0, y: HUD_H, w, h: roomMode.areaH } : { x: 0, y: HUD_H + skyH, w, h: h - skyH };   // 有确认条时楼往下让
  }
  function fitCam(rect, pad = 1.1, maxK = 8) {
    const a = viewArea(), dpr = devicePixelRatio || 1;
    const k = Math.min(a.w * dpr / (rect.w * pad), a.h * dpr / (rect.h * pad));
    // 尽量取整数倍（按设备像素），像素才齐、不发糊；但往下取整会缩掉一大截时（比如 125% 缩放、1.88 倍取成 1 倍，楼只剩一半、牌子盖满楼），就按实际倍数直接放（12-18 Mass-PC）
    const f = Math.min(maxK, Math.floor(k)), ki = k < 1 ? k : f / Math.min(maxK, k) >= 0.8 ? f : Math.min(maxK, k);
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, s: ki, area: a };
  }
  function aim(target, instant) {
    cam.from = { x: cam.x, y: cam.y, s: cam.s }; cam.t0 = performance.now();
    Object.assign(cam, { tx: target.x, ty: target.y, ts: target.s });
    if (instant || still.matches) { cam.x = target.x; cam.y = target.y; cam.s = target.s; cam.from = null; }
  }
  function buildingRect() { const top = L.floors[0].y - 6; return { x: BX - 16, y: top, w: W + 32, h: L.worldH - top }; }
  // 默认镜头：不框整栋楼，对准两三层高（大堂和上面两层），楼宽占满；滚轮上下移动看别的楼层
  let homeY = null;
  function homeRect() {
    const fl = L.floors.findIndex(f => f.kind === 'lobby'), hi = L.floors[Math.max(1, fl - 2)] || L.floors[0];
    const lo = L.floors[fl] || L.floors[L.floors.length - 1];
    return { x: BX - 4, y: hi.y, w: W + 8, h: lo.y + lo.h - hi.y };
  }
  function clampY(y, s) {
    const a = viewArea(), dpr = devicePixelRatio || 1, half = a.h * dpr / s / 2;
    const top = L.floors[0].y - 30 + half, bot = L.worldH + 10 - half;
    return top > bot ? (top + bot) / 2 : Math.min(bot, Math.max(top, y));
  }
  function home(instant) {
    const c = fitCam(homeRect(), 1.03, 8);
    if (homeY != null) c.y = homeY;
    c.y = clampY(c.y, c.s);
    aim(c, instant);
  }
  function tick(now) {
    if (!cam.from) return;
    // 慢起慢停（ease-in-out），比一下冲出去再刹住顺；缩放按对数插值，放大缩小速度均匀
    const k = Math.min(1, (now - cam.t0) / 520), e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    cam.x = cam.from.x + (cam.tx - cam.from.x) * e; cam.y = cam.from.y + (cam.ty - cam.from.y) * e;
    cam.s = Math.exp(Math.log(cam.from.s) + (Math.log(cam.ts) - Math.log(cam.from.s)) * e);
    if (k >= 1) { cam.x = cam.tx; cam.y = cam.ty; cam.s = cam.ts; cam.from = null; }
  }
  // 世界坐标 ↔ 屏幕（CSS 像素）
  function toScreen(wx, wy) {
    const a = viewArea(), dpr = devicePixelRatio || 1;
    return { x: a.x + a.w / 2 + (wx - cam.x) * cam.s / dpr, y: a.y + a.h / 2 + (wy - cam.y) * cam.s / dpr };
  }
  function toWorld(sx, sy) {
    const a = viewArea(), dpr = devicePixelRatio || 1;
    return { x: (sx - a.x - a.w / 2) * dpr / cam.s + cam.x, y: (sy - a.y - a.h / 2) * dpr / cam.s + cam.y };
  }

  // 像素字只在 12 的整数倍设备像素上清楚、像素边框要整数倍放大：按屏幕缩放挑一个整数倍，换算成 CSS 像素给样式用
  function crisp() {
    const dpr = devicePixelRatio || 1;
    let n = 1, best = 1e9;
    for (let k = 1; k <= 4; k++) { const css = 12 * k / dpr; if (css >= 11 && Math.abs(css - 14) < best) { best = Math.abs(css - 14); n = k; } }
    const st = document.documentElement.style;
    st.setProperty('--fs', `${12 * n / dpr}px`); st.setProperty('--fs1', `${12 * Math.max(1, Math.floor(dpr)) / dpr}px`); st.setProperty('--fs2', `${24 * n / dpr}px`);
    st.setProperty('--ap', `${2 * n / dpr}px`); st.setProperty('--ap1', `${n / dpr}px`);
  }

  function render(now) {
    const dpr = devicePixelRatio || 1, W2 = Math.round(innerWidth * dpr), H2 = Math.round(innerHeight * dpr);
    if (cv.width !== W2) cv.width = W2;
    if (cv.height !== H2) cv.height = H2;
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    const sk = sky();
    // 楼以外的地方：天接着天（同一条渐变），地接着地
    const gyS = toScreen(0, L.groundY).y * dpr, top = toScreen(0, 0).y * dpr;
    const grad = g.createLinearGradient(0, top, 0, gyS);
    grad.addColorStop(0, sk.top); grad.addColorStop(1, sk.bot);
    g.fillStyle = grad; g.fillRect(0, 0, W2, H2);
    g.fillStyle = C.earth; g.fillRect(0, gyS, W2, H2 - gyS);
    const a = viewArea(), o = toScreen(0, 0);
    g.save();
    g.beginPath(); g.rect(a.x * dpr, a.y * dpr, a.w * dpr, a.h * dpr); g.clip();
    g.setTransform(cam.s, 0, 0, cam.s, Math.round(o.x * dpr), Math.round(o.y * dpr));
    drawWorld(now, g);
    g.restore();
  }

  // ================================================================ 房间上的牌子（网页元素，字清楚）
  function nameOf(r) {
    const n = RK[r.kind]?.name;
    return typeof n === 'function' ? n(r) : n || '';
  }
  let labelKey = '';
  function placeLabels() {
    placeSky();
    const key = `${cam.x}|${cam.y}|${cam.s}|${innerWidth}|${innerHeight}|${roomMode?.kind}|${L.rooms.map(r => r.proj ? r.proj.name + r.proj.open + r.proj.ask : '').join()}|${waiting()}|${[...L.desks.keys()].join()}|${(team.bots || []).map(b => b.name + b.state + (team.quota?.[b.id]?.tight?.left ?? '')).join()}`;
    if (key === labelKey) return;
    labelKey = key;
    const dpr = devicePixelRatio || 1, u = cam.s / dpr;
    // 牌子的字跟着楼的倍数走（12 设备像素的整数倍，字才清楚）：楼按 3 倍画时用 24，2 倍时用 12。
    // 原来只按屏幕缩放挑，125% 的 Mass-PC 楼只画 2 倍、字却是 24，牌子盖满楼（12-21）
    labels.style.setProperty('--lfs', `${12 * Math.max(1, Math.min(2, Math.round(cam.s * 2 / 3))) / dpr}px`);
    const out = [];
    for (const r of L.rooms) {
      if (RK[r.kind]?.inert || !nameOf(r)) continue;
      const p = toScreen(r.x + 3, r.y + 3), bd = !r.locked && RK[r.kind].badge?.(r), va = viewArea();
      if (p.y < va.y - 4 || p.y > va.y + va.h - 12) continue;   // 镜头外（比如被房间窗口盖住）的牌子不放
      out.push(`<span class="g-plate${r.locked ? ' locked' : ''}" data-x="${Math.round(p.x)}" data-y="${Math.round(p.y)}">${esc(nameOf(r))}${bd?.n ? `<b${bd.warn ? ' class="warn"' : ''}>${bd.n}</b>` : ''}</span>`);
    }
    // 楼画得小（窗口不大）时名字会挤在一起：只留额度的小牌子（12-21 用户：这台看不到 bot 下面的额度）
    const mini = u < 1.4;
    if (u >= 0.6) for (const [id, d] of L.desks) {
      const b = (team.bots || []).find(x => x.id === id);
      if (!b && !d.free) continue;
      const p = toScreen(d.x + d.w / 2, d.line + 1), va = viewArea();
      if (d.free && mini) continue;
      if (d.free) { if (p.y >= va.y && p.y <= va.y + va.h - 10) out.push(`<span class="g-name free" data-x="${Math.round(p.x)}" data-y="${Math.round(p.y)}" data-c="1">缺${esc(d.post.name)}</span>`); continue; }
      if (p.y < va.y || p.y > va.y + va.h - 10) continue;
      const tag = b.state === 'paused' || d.stand ? '' : window.MassQuota?.least(team.quota?.[id]) || '';
      if (mini) { if (tag) out.push(`<span class="g-name mini ${b.state}" title="${esc(b.name)}" data-x="${Math.round(p.x)}" data-y="${Math.round(p.y)}" data-c="1">${tag}</span>`); continue; }
      out.push(`<span class="g-name ${b.state}" data-x="${Math.round(p.x)}" data-y="${Math.round(p.y)}" data-c="1">${esc(b.name)}${tag}</span>`);
    }
    labels.innerHTML = out.join('');
    for (const el of labels.children) {
      el.style.setProperty('left', `${el.dataset.x}px`); el.style.setProperty('top', `${el.dataset.y}px`);
    }
  }
  // ================================================================ 楼顶夜空：等你点头的事（12-21 用户：利用上面的空间，有要我确认的就直接弹）
  // 楼顶上面那片天就是消息栏：一条一张小卡，点选项就答，也能写一句；房间窗口开着时不弹（那时你在别的事里）
  // 点过的马上收走，旧数据刷回来也不再画；没变的条不重画（重画会把入场动画再放一遍，看着就是闪，还会清掉正在打的字）
  const askKey = r => `${r.id}@${r.updatedAt || ''}`, askSent = new Set(), askShown = new Set();
  let skyKey = '', skyH = 0;   // skyH：确认条占的高度，楼往下让出这么多
  function settle() { if (L) { cam.y = clampY(cam.y, cam.s); if (cam.from) cam.ty = clampY(cam.ty, cam.ts); } labelKey = ''; soon?.(); }
  function placeSky() {
    const asks = (window.MassAsks?.list() || []).filter(r => !askSent.has(askKey(r)));
    const top = HUD_H + 6;
    const key = `${roomMode ? 'room' : ''}|${innerWidth}|${asks.map(askKey).join()}`;
    if (key === skyKey) return;
    skyKey = key;
    if (roomMode || !asks.length) { askBar.innerHTML = ''; askBar.hidden = true; if (skyH) { skyH = 0; settle(); } return; }
    const MAX = 3, shown = asks.slice(0, MAX), more = asks.length - shown.length;
    askBar.hidden = false;
    const typed = new Map([...askBar.querySelectorAll('.g-ask')].map(c => [c.dataset.key, { v: c.querySelector('.g-ask-in').value, on: c.contains(document.activeElement) }]));
    askBar.style.setProperty('top', `${top}px`);
    // 一条一行：谁 · 哪个项目 · 问什么（长的看详情）· 选项 · 写一句
    askBar.innerHTML = shown.map(r => `<article class="g-ask${askShown.has(askKey(r)) ? '' : ' new'}" data-id="${esc(r.id)}" data-key="${esc(askKey(r))}">
        <span class="g-ask-who">${esc(r.botName || '')}${r.work?.projectName ? `<small>${esc(r.work.projectName)}</small>` : ''}</span>
        <span class="g-ask-q" title="${esc(r.question || '')}">${esc(r.question || r.title || '')}</span>
        ${(r.options || []).map(o => `<button class="g-ask-opt" data-a="ans" data-v="${esc(o)}">${esc(o)}</button>`).join('')}
        <input class="g-ask-in" placeholder="${r.options?.length ? '或写一句' : '写一句回答'}" autocomplete="off" aria-label="回答"><button class="g-ask-send" data-a="ans">答</button>
        <button class="g-ask-open" data-a="open" title="看这件事的来龙去脉">详情</button>
      </article>`).join('') + (more ? `<button class="g-ask-more" data-a="lobby">还有 ${more} 条，去大堂看</button>` : '');
    askShown.clear(); for (const r of shown) askShown.add(askKey(r));
    for (const c of askBar.querySelectorAll('.g-ask')) { const t = typed.get(c.dataset.key), i = c.querySelector('.g-ask-in'); if (t) { i.value = t.v; if (t.on) i.focus(); } }
    const h = askBar.offsetHeight + 10;
    if (h !== skyH) { skyH = h; settle(); }
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ================================================================ HUD：数字都是真的
  // 右上角版本号：新版是自己在后台下的（每 15 分钟问一次）。下好了换成绿色「有更新」，点了装；在下就显示进度
  function verBtn(vEl, upd) {
    const t = vEl?.textContent.trim() || '';
    if (!t) return '';
    if (vEl.classList.contains('ready')) return `<button class="g-ver ready" data-act="version" title="新版已经下好，点一下装上（装完自动重开）">有更新 · ${esc(t.replace(/^更新到\s*/, 'v'))}</button>`;
    if (/%$/.test(t)) return `<span class="g-ver busy" title="新版在后台下载">下载新版 ${esc(t.split(' ').pop())}</span>`;
    if (upd) return `<span class="g-ver busy">${esc(upd)}</span>`;
    return `<button class="g-ver" data-act="version" title="点一下检查更新">v${esc(t.replace(/^v/, ''))}</button>`;
  }
  function drawHud() {
    const bots = team.bots || [];
    const cost = bots.reduce((s, b) => s + (b.today?.cost || 0), 0);
    // 顶栏只放楼里看不出来的：时间天气、有新版时的更新按钮。
    // 在干活看工位、等你的信看大堂信件架、没人接的事看看板、招人去人事部、返回点窗口的 ×
    const vEl = $('#version'), upd = vEl && !/^v?\d+(\.\d+)*$/.test(vEl.textContent.trim()) ? vEl.textContent.trim() : '';
    // 钟点按所在地（和天一致）；有天气就跟一句气温和天气
    const d = WX ? new Date(Date.now() + WX.offset * 1000) : new Date(), U = !!WX;
    const [mo, da, dw, hh, mi] = U ? [d.getUTCMonth(), d.getUTCDate(), d.getUTCDay(), d.getUTCHours(), d.getUTCMinutes()] : [d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes()];
    const wk = '日一二三四五六'[dw], due = window.MassCal?.due() || { late: 0, today: 0 };
    const html = `
      <div class="g-brand" data-act="home" title="返回大楼"><i class="g-logo"></i><span>MASS 大楼</span></div>
      <div class="g-time">${mo + 1}/${da} 周${wk} ${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}${WX ? ` ${wxName()}${Math.round(WX.temp)}°` : ''}</div>
      <div class="g-stats">
      </div>
      <div class="g-acts">
        <button class="g-cal" data-act="cal" title="${due.late ? `${due.late} 件过点了还没办` : due.today ? `今天有 ${due.today} 件` : '排期、截止、定时'}"><img src="../assets/ui/i_calendar.png" alt="">日历${due.late + due.today ? `<b class="${due.late ? 'late' : ''}">${due.late + due.today}</b>` : ''}</button>
        ${verBtn(vEl, upd)}
      </div>`;
    if (hud.dataset.html !== html) { hud.innerHTML = html; hud.dataset.html = html; }
    if (roomMode?.kind === 'shop') toolLive();
  }

  // ================================================================ 点房间：替你点原来的按钮，镜头推进去
  const click = sel => { const el = typeof sel === 'string' ? $(sel) : sel; el?.click(); };
  // 设置拆到各个房间：机房只放引擎、金库只放数据、工具房放功能和外观、天台放设备；别的组藏起来
  const SET_ROOM = { 引擎: ['引擎'], 数据: ['数据'], 功能: ['功能'], 设备: ['设备'] };
  function groupSettings() {
    const body = $('#settings .settings-body');
    if (!body || body.querySelector('.set-group')) return;
    let grp = null;
    for (const el of [...body.children]) {
      if (el.tagName === 'H2') { grp = document.createElement('div'); grp.className = 'set-group'; grp.dataset.group = el.textContent.trim(); el.before(grp); }
      if (grp) grp.append(el);
    }
  }
  // 工具房：一块开关板。一件工具一行，四列对齐：图标 | 名字 | 现在的状态和它自己的小设置（横着排） | 开关。
  // 内容少的工具只占一行高，不再给每件工具一张大卡片。
  // 原来的输入框、开关原样搬进卡片（app.js 按 id 认它们，事件都还在），不另做一套。
  const boxCount = k => { const n = window.MassBox?.count(k); return n == null ? '' : `${n} 样`; };
  const TOOLS = [
    { name: '工具箱', icon: 'i_book', live: () => boxCount('items'), act: ['打开', () => window.MassBox.open('items')] },
    { name: '插件', icon: 'i_wrench', live: () => boxCount('plugins'), act: ['打开', () => window.MassBox.open('plugins')] },
    // 内容少的两个并一行（半宽）；浏览器、截图东西多，各占一整行（wide）
    { name: '桌面上的球', icon: 'i_energy', sw: '#f-orb' },
    { name: '像素大楼', icon: 'i_book', sw: '#f-skin' },
    { name: '真实天气', icon: 'i_calendar', sw: '#f-weather', live: () => WX ? `${WX.city} · ${wxName()} ${Math.round(WX.temp)}°` : '跟着本机时钟' },
    { name: '不息屏', icon: 'i_energy', sw: '#f-awake' },
    { name: '剪视频', icon: 'i_wrench', state: '#f-video-state', sw: ['#f-video-act'] },   // ffmpeg，点了才下载
    { name: '派活接口', icon: 'i_key', sw: '#f-mcp', state: '#f-mcp-state', more: ['#f-mcp-copy'] },
    { name: '键鼠共享', icon: 'i_wrench', state: '#f-df-state', more: ['#f-df-more'], sw: ['#f-df-act', '#f-df'], row: '#f-df-row', wide: true },   // 设置多，占一整行排成一排（半宽时挤成两行乱糟糟）
    { name: '浏览器', icon: 'i_search', sw: '#f-browser', more: ['#f-browser-site', '#f-browser-login', '#f-chrome-state', '#f-chrome-act'], wide: true },
    { name: '云端机器', icon: 'i_server', sw: '#f-colab', state: '#f-colab-state', more: ['#f-colab-more'], wide: true },   // Colab：出图、训练
    { name: '截图', icon: 'i_note', sw: '#f-shot', state: '#f-shot-state', more: ['#f-shot-more', '#f-shot-chat'], wide: true },
  ];
  // 机房：三台引擎，一台一行；右边是它的动作按钮（安装 / 登录 / 退出），登录要的授权码出现在中间
  const ENGINES = [
    // key 框放右边窄窄一条（12-21 用户：精简不丢信息），中间只放额度
    { name: 'OpenCode Go', icon: 'i_key', sw: ['#s-key-ocgo'], more: ['#q-ocgo'], key: true },
    { name: 'Command Code', icon: 'i_key', sw: ['#s-key-cmdcode'], more: ['#q-cmdcode'], key: true },
    { name: 'Codex', icon: 'i_server', state: '#f-codex-state', sw: ['#f-codex-act'], more: ['#f-codex-code-row', '#q-codex'] },
    { name: 'Claude Code', icon: 'i_server', state: '#f-claude-state', sw: ['#f-claude-act'], more: ['#f-claude-code-row', '#q-claude'] },
    { name: 'Antigravity', icon: 'i_server', state: '#f-agy-state', sw: ['#f-agy-act'], more: ['#f-agy-code-row'] },
    { name: 'Gemini API · 免费', icon: 'i_key', sw: ['#s-key-gemini'], more: ['#s-gemini-use'], key: true },   // 免费档：只给实习生用
    { name: 'MiniMax', icon: 'i_key', sw: ['#s-key-minimax'], more: ['#s-minimax-use', '#q-minimax'], key: true },   // 配音、出图谁都能用
    { name: 'Monid', icon: 'i_key', sw: ['#s-key-monid'], more: ['#s-monid-use'], key: true },   // Reddit、YouTube、TikTok 的公开内容
    { name: '模型列表', icon: 'i_book', more: ['#s-models'], wide: true },   // 亮着的才出现在 bot 设置的模型下拉里
  ];
  // 金库：数据放哪、跟 GitHub 同步、钥匙口令。「高级」折叠去掉，同步仓库直接摆出来
  const VAULT = [
    { name: '数据目录', icon: 'i_folder', more: ['#s-data'], wide: true },
    // 同步全靠 GitHub 登录选的仓库：手填仓库地址那一行去掉（输入框还在页面里藏着，app.js 照常读它）
    { name: 'GitHub', icon: 'i_book', state: '#s-gh-state', more: ['#s-sync-state'], sw: ['#s-gh-act', '#s-gh-alt'], wide: true },
    { name: '钥匙口令', icon: 'i_key', more: ['#s-vault', '#s-vault-new-row'], sw: ['#s-vault-change'], wide: true },
  ];
  const BOARDS = { 功能: TOOLS, 引擎: ENGINES, 数据: VAULT };
  function toolWall() { for (const [g, list] of Object.entries(BOARDS)) board(g, list); }
  function board(group, list) {
    const grp = $(`#settings .set-group[data-group="${group}"]`);
    if (!grp || grp.querySelector('.tool-wall')) return;
    const wall = document.createElement('div'); wall.className = 'tool-wall';
    for (const t of list) {
      const card = document.createElement('div'); card.className = `tool-card${t.wide ? ' wide' : ''}${t.key ? ' key-card' : ''}`;
      card.innerHTML = `<img class="tool-ico" src="../assets/ui/${t.icon}.png" alt=""><b class="tool-name">${esc(t.name)}</b><div class="tool-mid"><div class="tool-state"></div><div class="tool-more"></div></div><div class="tool-sw"></div>`;
      const state = card.querySelector('.tool-state'), more = card.querySelector('.tool-more');
      for (const sel of [].concat(t.sw || [])) { const sw = $(sel); if (sw) card.querySelector('.tool-sw').append(sw); }
      const key = card.querySelector('.s-key');
      if (key) {   // key 一年填一次：平时只说有没有，点「换 key」才出输入框（12-22 改版）
        const b = document.createElement('button'), no = document.createElement('span'); b.type = 'button'; b.className = 'link-quiet key-btn'; no.className = 'key-no'; no.textContent = '没填 key';
        const sync = () => { b.textContent = key.classList.contains('show') ? '收起' : key.dataset.has ? '换 key' : '填 key'; no.hidden = !!key.dataset.has; };
        b.addEventListener('click', () => { key.classList.toggle('show'); if (key.classList.contains('show')) key.focus(); });
        new MutationObserver(sync).observe(key, { attributes: true, attributeFilter: ['class', 'data-has'] });
        key.after(b); state.append(no); sync();
      }
      if (t.state && $(t.state)) state.append($(t.state));
      if (t.live) { const sp = document.createElement('span'); sp.className = 'tool-live'; state.append(sp); t.liveEl = sp; }
      for (const sel of t.more || []) {
        const el = $(sel);
        if (!el) continue;
        if (el.classList.contains('set-row')) el.classList.add('tool-row');
        else for (const sub of el.querySelectorAll?.('.set-row') || []) sub.classList.add('tool-row');
        more.append(el);
      }
      if (t.act) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link-quiet'; b.textContent = t.act[0]; b.addEventListener('click', t.act[1]); more.append(b); }
      if (t.row) {   // 这台电脑用不了的工具（比如键鼠共享）：原来那行藏着，卡片也藏
        const src = $(t.row), sync = () => { card.hidden = !!src?.hidden; };
        sync(); if (src) new MutationObserver(sync).observe(src, { attributes: true, attributeFilter: ['hidden'] });
      }
      wall.append(card);
    }
    // 原来的行只剩空壳，藏起来
    for (const el of [...grp.children]) if (el.tagName !== 'H2') el.classList.add('tool-old');
    grp.append(wall);
    if (group === '数据') {   // 数据目录：点框本身就换，不另挂「换…」
      const d = $('#s-data'), pk = $('#s-data-pick');
      if (d && pk) { d.title = '点一下换数据目录'; d.addEventListener('click', () => pk.click()); }
    }
    if (group !== '功能') return;
    // 截图那行：两个键帽各配一个短名字，「快捷键」改叫「截图键」，「聊天里截图」缩成「聊天里」
    const n1 = $('#f-shot-more .set-name'), n2 = $('#f-shot-chat .set-name');
    if (n1) n1.textContent = '截图键';
    if (n2) n2.textContent = '聊天里';
    // 文件夹：点文件夹本身就能换，不另挂一个「换…」
    const dir = $('#f-dir'), pick = $('#f-dir-pick');
    if (dir && pick) { dir.title = '点一下换文件夹'; dir.addEventListener('click', () => pick.click()); pick.classList.add('tool-old'); }
  }
  function toolLive() { for (const t of [...TOOLS, ...ENGINES, ...VAULT]) if (t.liveEl) { const v = t.live(); if (t.liveEl.textContent !== v) t.liveEl.textContent = v; } }

  function settingsAt(title) {
    groupSettings(); toolWall(); toolLive();
    if ($('#settings')?.hidden) click('#open-settings');   // 已经开着再点会关上
    const want = SET_ROOM[title] || [title];
    $('#settings')?.classList.add('g-split');
    for (const g of document.querySelectorAll('#settings .set-group')) g.classList.toggle('on', want.includes(g.dataset.group));
    requestAnimationFrame(fitPages);
  }

  // ================================================================ 窗口里的长列表：不滚动，按窗口高度分页，底下一条翻页
  const PAGES = [
    { box: '#inbox .now-wrap', item: ':scope > .now-row, :scope > .now-foot' },
    { box: '#project .pj-main', item: ':scope > :not(h3:first-child):not(.g-pager)', fixed: true },
    { box: '#project .wk-main', item: ':scope > :not(h3:first-child):not(.g-pager)', fixed: true },
    { box: '#project .proj-body:not(:has(> :is(.pj, .wk)))', item: ':scope > :not(.proj-title):not(.g-pager)' },
    { box: '#hr .hr-list', item: ':scope > .hr-row', fixed: true },   // 花名册高度固定，底下还有一条操作栏
    { box: '#deeds .deed-list', item: ':scope > .deed', fixed: true },   // 主管室
    { box: '#brain-list', item: ':scope > :not(.g-pager)' },
    { box: '#settings .set-group.on', item: ':scope > :not(h2):not(.g-pager)' },
  ];
  const pageOf = new WeakMap();
  function fitPages() {
    if (!on() || !roomMode) return;
    for (const p of PAGES) for (const box of document.querySelectorAll(p.box)) {
      if (!box.offsetParent) continue;
      let items = [...box.querySelectorAll(p.item)];
      let pager = box.querySelector(':scope > .g-pager');
      items.forEach(x => x.classList.remove('g-off'));
      items = items.filter(x => x.getClientRects().length);   // 本来就藏着的不算
      if (pager) pager.hidden = true;
      if (!items.length) continue;
      const bt = box.getBoundingClientRect(), padB = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      const first = items[0].getBoundingClientRect().top;
      // 窗口按内容收高：一页能放多高按屏幕底来算，不按窗口现在多高（不然窗口越收越矮、翻页越来越多）
      const limit = (p.fixed ? bt.bottom : Math.max(bt.bottom - padB, innerHeight - 40)) - 44 - first;
      const pages = []; let top = null;
      for (const x of items) {
        const r = x.getBoundingClientRect();
        if (top === null || (pages[pages.length - 1].length && r.bottom - top > limit)) { pages.push([]); top = r.top; }
        pages[pages.length - 1].push(x);
      }
      if (pages.length < 2) continue;   // 一页放得下：不要「1 / 1」
      const n = Math.min(pageOf.get(box) || 0, pages.length - 1);
      pageOf.set(box, n);
      pages.forEach((pg, i) => { if (i !== n) pg.forEach(x => x.classList.add('g-off')); });
      if (!pager) {
        pager = document.createElement('div'); pager.className = 'g-pager';
        pager.innerHTML = '<button type="button" data-d="-1" aria-label="上一页">‹</button><span></span><button type="button" data-d="1" aria-label="下一页">›</button>';
        pager.addEventListener('click', e => {
          const d = +e.target.closest('button')?.dataset.d;
          if (!d) return;
          pageOf.set(box, Math.max(0, (pageOf.get(box) || 0) + d)); fitPages();
          box.classList.remove('g-turn'); void box.offsetWidth; box.classList.add('g-turn', d > 0 ? 'g-next' : 'g-prev'); box.classList.toggle('g-prev', d < 0); box.classList.toggle('g-next', d > 0);
        });
        box.append(pager);
      }
      pager.hidden = false;
      pager.querySelector('span').textContent = `${n + 1} / ${pages.length}`;
      pager.firstChild.disabled = n === 0; pager.lastChild.disabled = n === pages.length - 1;
    }
  }
  // 下拉框：系统自带的那个白框和楼里格格不入。原来的 <select> 留着（app.js 认它），旁边换一个像素的：
  // 选项少（≤3）就是一排按钮直接点；多的是一块像素按钮，点开一张像素小单子。选了就改原来的值并发 change。
  const PXS = new Map();   // select → 像素控件
  function pixSelects() {
    if (!on()) return;
    for (const sel of document.querySelectorAll('select')) {
      let px = PXS.get(sel);
      if (!px) {
        px = document.createElement('div'); px.className = 'px-select';
        px.addEventListener('click', e => {
          const b = e.target.closest('button');
          if (!b) return;
          if (b.dataset.v != null) {
            if (sel.value !== b.dataset.v) { sel.value = b.dataset.v; sel.dispatchEvent(new Event('change', { bubbles: true })); }
            px.classList.remove('open'); syncPx(sel, px); return;
          }
          for (const o of document.querySelectorAll('.px-select.open')) if (o !== px) o.classList.remove('open');
          px.classList.toggle('open');
        });
        sel.classList.add('px-hidden'); sel.after(px); PXS.set(sel, px);
      }
      syncPx(sel, px);
    }
  }
  function syncPx(sel, px) {
    const opts = [...sel.options].map(o => [o.value, o.textContent.trim()]);
    if (px.previousElementSibling !== sel) sel.after(px);   // select 被搬走了（比如搬进工具卡），跟过去
    const key = sel.value + '|' + opts.map(o => o.join('=')).join(',') + '|' + sel.disabled;
    if (px.dataset.key === key) return;
    px.dataset.key = key;
    const seg = opts.length > 0 && opts.length <= 3 && opts.reduce((n, [, t]) => n + t.length, 0) <= 14;
    px.classList.toggle('seg', seg);
    const btn = ([v, t]) => `<button type="button" data-v="${esc(v)}" class="${v === sel.value ? 'on' : ''}">${esc(t || '—')}</button>`;
    if (seg) { px.innerHTML = opts.map(btn).join(''); return; }
    const cur = opts.find(([v]) => v === sel.value)?.[1] || (opts.length ? '选一个' : '没有可选的');
    px.innerHTML = `<button type="button" class="px-cur"${opts.length ? '' : ' disabled'}>${esc(cur)}</button><div class="px-list">${opts.map(btn).join('')}</div>`;
  }
  document.addEventListener('click', e => { if (!e.target.closest('.px-select')) for (const o of document.querySelectorAll('.px-select.open')) o.classList.remove('open'); });
  document.addEventListener('change', e => { const px = PXS.get(e.target); if (px) syncPx(e.target, px); });

  let fitQueued = 0;
  function queueFit() { if (!fitQueued) fitQueued = requestAnimationFrame(() => { fitQueued = 0; note(); pixSelects(); fitPages(); }); }
  function enter(r, deskId) {
    const d = RK[r.kind];
    if (!d || d.inert || r.locked) return;
    if (L.desks.get(deskId)?.free) { deskId = null; }   // 空桌：进这间房，岗位表里安排人
    if (deskId) click($(`#bots .bot-item[data-id="${CSS.escape(deskId)}"]`));
    else d.open?.(r);
    if (!d.stay) focusRoom(r, deskId);
  }
  function focusRoom(r, deskId) {
    // 12-18 用户：点房间不再拉近镜头，直接弹出铺满窗口的管理界面（楼停在原处，关掉就回来）
    roomMode = { kind: r.kind, key: roomKey(r), deskId, areaH: 0, box: r };
    clearTimeout(leaveTimer); document.body.classList.remove('g-leaving');
    document.body.classList.add('g-room');
    document.body.style.setProperty('--g-top', `${HUD_H + 6}px`);
    queueFit();
    setTitle(r.kind === 'cal' ? '日历' : deskId ? `${(team.bots || []).find(b => b.id === deskId)?.name || ''} 的工位` : nameOf(r));
    soon();
  }
  const roomKey = r => `${r.kind}:${r.proj?.id || ''}`;
  // ---- 走过的界面（12-22 用户：关窗口不要直接回大楼，回上一个界面）。界面 = 哪间房 + 谁的工位 + 房里点开的那一层（一件事、一个分页、代码仓库这类子页）
  const SUB = { box: 'shop', rel: 'publishing', git: 'code' };   // 子页归哪间房；别的房里看到它，说明页面还在换
  let trail = [];
  function here() {
    const s = { key: roomMode.key, desk: roomMode.deskId || '', sub: '', work: '', tab: '', editing: false }, own = roomMode.box?.proj?.id || projOf(roomMode.box)?.id;
    if (s.desk) return s;
    if (SUB[view] === roomMode.kind) s.sub = view;
    else if (view === 'project' && proj.id && proj.id === own) Object.assign(s, { project: proj.id, work: proj.work || '', tab: proj.work ? '' : proj.mem ? 'mem' : proj.tab || '', editing: !!proj.editing });
    return s;
  }
  const same = (a, b) => !!a && ['key', 'desk', 'sub', 'work', 'tab', 'editing'].every(k => a[k] === b[k]);
  /** 界面换了就记一笔；换回来的是上一个（点了页面里的「‹ 返回」），就退一格 */
  function note() {
    if (!roomMode) return;
    const s = here();
    if (same(trail.at(-1), s)) return;
    if (same(trail.at(-2), s)) trail.pop(); else trail.push(s);
    if (trail.length > 30) trail.shift();
    const x = $('#g-bar .g-close'), t = trail.length > 1 ? '回上一个界面（Esc）' : '返回大楼（Esc）';
    if (x && x.title !== t) { x.title = t; x.setAttribute('aria-label', t); }
  }
  function show(s) {
    if (s.key === 'cal:') { click('#cal-link'); focusRoom({ kind: 'cal' }); return true; }
    const r = L.rooms.find(x => roomKey(x) === s.key);
    if (!r || s.desk && !L.desks.get(s.desk)) return false;   // 项目删了、人走了：再往前退
    if (s.sub) { focusRoom(r); ({ box: () => window.MassBox.open(), rel: () => window.MassRelease.open(), git: () => window.MassGit.open() })[s.sub](); return true; }
    enter(r, s.desk || undefined);
    if (s.tab === 'mem') s.tab = '';   // 记忆那页是从房里点开的，回来就到房里
    if (s.work) openProject(s.project, s.work);
    else if (s.tab) { proj.tab = s.tab; renderProject(); }
    s.editing = false;   // 改到一半走开的表单不重开
    return true;
  }
  function back() {
    if (!roomMode) return;
    note();
    trail.pop();
    while (trail.length) { if (show(trail.at(-1))) return; trail.pop(); }
    leave();
  }
  // 关窗口：先让窗口往下收、淡出（和镜头拉远同时），收完再真的藏起来
  let leaveTimer = 0;
  function leave() {
    if (!roomMode) return;
    roomMode = null; trail = [];
    const body = document.body;
    if (still.matches) body.classList.remove('g-room');
    else {
      body.classList.add('g-leaving');
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => { body.classList.remove('g-leaving'); if (!roomMode) body.classList.remove('g-room'); }, 200);
    }
    $('#settings')?.classList.remove('g-split');
    home();
    soon();
  }
  // app.js 自己换了页（比如卡片里点了项目名）：镜头跟过去
  function follow() {
    if (!on() || !roomMode || !L) return;
    let r = null, desk = null;
    if (vis('#chat')) { desk = $('#bots .bot-item.active')?.dataset.id; const d = desk && L.desks.get(desk); r = d?.room; }
    else if (vis('#project')) { const p = projects().find(x => x.id === $('#projects .proj-item.active')?.dataset.id); r = p && L.rooms.find(x => (p.room === 'dev' ? x.proj?.id === p.id : x.kind === p.room)); }
    else {
      const d = ROOMS.find(x => x.shows && vis(x.shows));
      if (d) r = L.rooms.find(x => x.kind === d.kind);
    }
    if (!r) return;
    const key = roomKey(r) + (desk || '');
    if (key === roomMode.key + (roomMode.deskId || '')) return;
    focusRoom(r, desk);
  }
  let titleEl = null;
  function setTitle(t) { if (titleEl) titleEl.textContent = t || ''; }

  // 工位能点的只有人和桌子那一块，四周是房间（12-22 用户：框太大，很难点到后面的编辑部）
  const seatBox = d => { const w = Math.min(34, Math.round(d.w) - 8); return { x: Math.round(d.x + (d.w - w) / 2), y: d.line - 36, w, h: 36 }; };
  function hit(e) {
    const p = toWorld(e.clientX, e.clientY), a = viewArea();
    if (e.clientX < a.x || e.clientX > a.x + a.w || e.clientY < a.y || e.clientY > a.y + a.h) return {};
    const r = L.rooms.find(x => p.x >= x.x && p.x < x.x + x.w && p.y >= x.y && p.y < x.y + x.h) || null;
    let desk = null;
    if (RK[r?.kind]?.desks) for (const [id, d] of L.desks) {
      const b = seatBox(d);
      if (d.room === r && !d.free && p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + b.h + 4) desk = id;
    }
    return { r, desk };
  }

  // ================================================================ 循环
  let raf = 0, last = 0, lastDraw = 0;
  function frame(now) {
    raf = 0;
    if (!on() || !L) return;
    const dt = Math.min(.1, (now - (last || now)) / 1000); last = now;
    step(dt); tick(now);
    if (now - lastDraw > 30 || cam.from) {
      lastDraw = now;
      render(still.matches ? 0 : now); placeLabels(); drawHud();
    }
    // 房间窗口盖满了：后面的楼看不见，不逐帧画（12-22 量过：日历开着不动，每秒白贴一万多次图，电脑一忙点什么都得等它）。每秒那一下还在
    if (roomMode && !cam.from && document.body.classList.contains('g-room') && !document.body.classList.contains('g-leaving')) return;
    const moving = cam.from || [...actors.values()].some(a => a.path.length);
    if (!document.hidden && (moving || !still.matches)) raf = requestAnimationFrame(frame);
  }
  function soon() { if (!raf && on()) raf = requestAnimationFrame(frame); }

  // ================================================================ 开、关
  // 工位窗口：「本机跑不了这个模型」不是名字旁边一行小红字，而是输入框上面一条说明 + 去机房的按钮
  // （这时候发消息 bot 不会回，得先在机房接上引擎）
  function deskSkin() {
    const note = $('#bot-note'), form = $('#composer');
    if (!note || !form || $('#g-engine-tip')) return;
    const tip = document.createElement('div'); tip.id = 'g-engine-tip'; tip.hidden = true;
    tip.innerHTML = '<img src="../assets/ui/i_server.png" alt=""><span></span><button type="button">去机房接引擎</button>';
    tip.querySelector('button').addEventListener('click', () => window.MassGame.go('server'));
    form.prepend(tip);
    const sync = () => {
      const t = note.textContent || '', bad = t.includes('跑不了');
      tip.hidden = !bad; note.classList.toggle('g-moved', bad);
      if (bad) tip.querySelector('span').textContent = `这台电脑还没接上能跑 ${t.replace(/^.*跑不了\s*/, '')} 的引擎，${$('#bot-name')?.textContent || 'bot'} 现在不会回话。`;
    };
    new MutationObserver(sync).observe(note, { childList: true, characterData: true, subtree: true });
    sync();
  }

  function mount() {
    if (cv) return;
    loadArt();
    deskSkin();
    document.body.classList.add('g-on');
    cv = document.createElement('canvas'); cv.id = 'g-world'; cv.setAttribute('aria-hidden', 'true');
    labels = document.createElement('div'); labels.id = 'g-labels'; labels.setAttribute('aria-hidden', 'true');
    askBar = document.createElement('div'); askBar.id = 'g-sky'; askBar.hidden = true; askBar.setAttribute('aria-label', '等你确认的事');
    askBar.addEventListener('click', async e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'lobby') return window.MassGame.go('lobby');
      const card = b.closest('.g-ask'), id = card.dataset.id;
      if (b.dataset.a === 'open') return window.MassAsks.open(id);
      const v = b.dataset.v || card.querySelector('.g-ask-in').value;
      if (!v.trim()) { card.querySelector('.g-ask-in').focus(); return; }
      const k = card.dataset.key;
      askSent.add(k); placeSky();
      if (await window.MassAsks.answer(id, v) === false) { askSent.delete(k); placeSky(); }   // 没答进去：放回来
    });
    askBar.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.g-ask-in')) e.target.closest('.g-ask').querySelector('.g-ask-send').click(); });
    window.addEventListener('mass-asks', () => placeSky());
    window.addEventListener('mass-due', () => soon());
    hud = document.createElement('header'); hud.id = 'g-hud';
    const bar = document.createElement('div'); bar.id = 'g-bar';
    bar.innerHTML = '<span class="g-bar-title"></span><span class="g-bar-acts"><button data-p="p-edit">改</button><button data-p="p-new">＋ 新项目</button></span><button class="g-close" title="返回大楼（Esc）" aria-label="返回大楼">×</button>';
    titleEl = bar.firstChild;
    document.body.append(cv, labels, askBar, hud);
    $('#main').prepend(bar);
    bar.lastChild.addEventListener('click', back);
    bar.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) click($(`#project .proj-title [data-act="${b.dataset.p}"]`)); });
    hud.addEventListener('click', e => {
      const b = e.target.closest('[data-act], [data-go]');
      if (!b) return;
      if (b.dataset.go === 'lobby') return enter(L.rooms.find(x => x.kind === 'lobby'));
      ({ home: leave, hire: () => click('#new-bot'), version: () => click('#version'), cal: () => { click('#cal-link'); focusRoom({ kind: 'cal' }); } })[b.dataset.act]?.();
    });
    cv.addEventListener('mousemove', e => {
      const { r, desk } = hit(e);
      let h = r && !RK[r.kind]?.inert && !r.locked ? r : null;
      const d = desk && L.desks.get(desk);   // 鼠标在某张桌上：亮那一格（点了进那个人的工位），不是整间
      if (d && !d.front) h = { kind: h.kind, fl: h.fl, desk, ...seatBox(d) };
      const who = desk && (team.bots || []).find(b => b.id === desk), does = who?.doing?.[0];   // 停在小人身上：写出在干什么
      const tip = who ? `${who.name}：${does ? `${window.MassPosts.doText(does)}「${does.step || does.title}」` : who.chat ? '在和你说话' : '手上没有活'}` : '';
      if (cv.title !== tip) cv.title = tip;
      const key = h ? `${h.fl}|${h.x}|${h.desk || ''}` : '';
      if (key !== hoverKey) { hoverKey = key; hover = h; soon(); }
      cv.style.setProperty('cursor', h || desk ? 'pointer' : 'default');
    });
    cv.addEventListener('mouseleave', () => { hover = null; hoverKey = ''; soon(); });
    // 滚轮：在楼外看时上下移动镜头（不是滚动条，是镜头）；房间特写时不动
    cv.addEventListener('wheel', e => {
      if (roomMode || !L) return;
      e.preventDefault();
      const dpr = devicePixelRatio || 1;
      homeY = clampY((cam.ty ?? cam.y) + e.deltaY * dpr / cam.s * .6, cam.s);
      aim({ x: cam.tx ?? cam.x, y: homeY, s: cam.ts ?? cam.s }, true);
      soon();
    }, { passive: false });
    cv.addEventListener('click', e => { const { r, desk } = hit(e); if (r) enter(r, desk); else if (roomMode) back(); });
    relayout();
    home(true);
    loadWeather(); setInterval(loadWeather, 15 * 60e3);
    groupSettings(); pixSelects(); setInterval(pixSelects, 1000);   // app.js 直接改 value 不发事件：每秒对一下
    // 页面内容变了（新信、新便签）、窗口大小变了：重新分页；翻页条自己的变化不算
    new MutationObserver(ms => { if (ms.some(m => !m.target.closest?.('.g-pager'))) queueFit(); }).observe($('#main'), { childList: true, subtree: true });
    addEventListener('resize', queueFit);
    loadTeam();
  }
  function unmount() {
    if (!cv) return;
    leave();
    cv.remove(); labels.remove(); askBar.remove(); hud.remove(); $('#g-bar')?.remove();
    cv = labels = askBar = hud = titleEl = null; skyKey = '';
    document.body.classList.remove('g-on', 'g-room');
  }

  function start() {
    // 左栏变了（项目、bot、等你的数）→ 重新排楼；页面换了 → 镜头跟着
    const watch = new MutationObserver(() => { if (on() && cv) { relayout(); follow(); } });
    watch.observe($('#side'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    for (const id of ['#inbox', '#team', '#hr', '#cal', '#brain', '#project', '#settings', '#chat']) watch.observe($(id), { attributes: true, attributeFilter: ['hidden'] });
    crisp(); matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener?.('change', crisp);
    addEventListener('resize', () => {
      crisp();
      if (!cv) return;
      if (roomMode) { const r = L.rooms.find(x => roomKey(x) === roomMode.key); if (r) focusRoom(r, roomMode.deskId); }
      else home(true);
      soon();
    });
    addEventListener('keydown', e => { if (e.key === 'Escape' && roomMode && !document.querySelector('dialog[open]') && !e.target.matches?.('.work-title-input, .new-work, #f-hotkey, #f-chatkey')) back(); });   // 那几个框自己认 Esc
    window.mass?.onEvent?.(e => { if (['changed', 'synced', 'busy', 'idle'].includes(e?.type)) loadTeam(); });
    setInterval(() => { if (on() && cv && !document.hidden) loadTeam(); }, 20000);
    setInterval(() => { if (on() && cv) soon(); }, 1000);   // 钟、天色
    document.addEventListener('visibilitychange', soon);
    if (on()) mount();
  }
  // 别处（通知、测试）要直接进某个房间：go('lobby') / go('dev', 项目编号) / go('desk', bot 编号)
  window.MassGame = {
    offset: () => (WX ? WX.offset : null),
    /** 名字 → 人物编号（像素头像用），不认识的给 null */
    faceOf(name) { const b = (team.bots || []).find(x => x.name === name || x.id === name); return b ? b.face ?? 0 : null; },
    go(kind, id) {
      if (!cv || !L) return false;
      if (kind === 'desk') { const r = L.desks.get(id)?.room; if (r) enter(r, id); return !!r; }
      const r = L.rooms.find(x => x.kind === kind && (!id || (x.proj || projOf(x))?.id === id));   // 固定的房间（编辑部、发行部）没有 proj，按房间认项目
      if (r) enter(r);
      return !!r;
    },
    home: () => leave(),
    tools: () => settingsAt('功能'),   // 从工具箱、插件页回工具房
    addRoom: defineRoom,
    weather: loadWeather,   // 新功能登记一间房：见上面「房间登记表」
  };
  window.addEventListener('mass-theme', e => (e.detail === 'pixel' ? mount() : unmount()));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
