// 桌面上的球（用户 12-25：「不要一个打开的窗口，而是以一个球为基础的圆形界面」）。
// 一个透明的方窗口，用 setShape 剪成圆：平时只剩小球和它折弯的那一圈，点开是整个圆。剪掉的地方不画、也不挡鼠标。
// 折弯的那一圈只是看的：手不在球上时整个窗口不接鼠标，点得到后面的东西；手到球上了才接。
// 窗口始终整个在屏幕里；球靠边时，球画在窗口的边上，点开时滑到中间，窗口自己不用动。
const fs = require('node:fs');
const path = require('node:path');

const SIZE = 620, DISC = 270, BALL = 32, HALO = 30, LENS = 90, OUT = 30, BIG = 1.25;   // 窗口边长；圆、球的半径；球外面留给小头像的；桌面被折弯到多远；窗口可以伸出屏幕多少（圆本身不出去）；整个放大几倍。都是放大以前的数
/** 圆剪成一条条横的；size 是窗口边长 */
function circle(cx, cy, r, size = SIZE) {
  const out = [], step = 2;
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(size, cy + r); y += step) {
    const half = Math.sqrt(Math.max(0, r * r - (y + step / 2 - cy) ** 2)), x = Math.max(0, Math.floor(cx - half));
    const w = Math.min(size, Math.ceil(cx + half)) - x;
    if (w > 0) out.push({ x, y, width: w, height: step });
  }
  return out;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** 屏幕小的放不下那么大：最多占满工作区 */
const fit = a => Math.min(BIG, Math.floor(Math.min(a.width, a.height) / (SIZE - 2 * OUT) * 100) / 100);
/** 退到正好落在整数个屏幕像素上（缩放 150% 时隔一个数才是整的）：差半个像素，折弯的那一圈和外面的字就对不齐 */
function snap(v, scale) { for (let k = 0; k < 8; k++) if (Math.abs((v - k) * scale - Math.round((v - k) * scale)) < .001) return v - k; return v; }
/** 球在屏幕上的位置 → 球收回屏幕里后在哪、窗口放哪、球在窗口里的哪。z 放大几倍，scale 是系统的缩放 */
function layout(p, a, z = 1, scale = 1) {
  const m = (BALL + HALO) * z, S = Math.round(SIZE * z), o = OUT * z, ball = { x: clamp(p.x, a.x + m, a.x + a.width - m), y: clamp(p.y, a.y + m, a.y + a.height - m) };   // 离边留一圈，绕着转的头像不被切掉
  const x = snap(Math.round(clamp(ball.x - S / 2, a.x - o, Math.max(a.x - o, a.x + a.width - S + o))), scale), y = snap(Math.round(clamp(ball.y - S / 2, a.y - o, Math.max(a.y - o, a.y + a.height - S + o))), scale);
  return { size: S, ball, win: { x, y }, at: { x: Math.round(ball.x - x), y: Math.round(ball.y - y) } };
}

function make({ preload, file, onBig, onOpen = () => {}, menu, electron = require('electron'), log = m => console.error(m) }) {
  const { BrowserWindow, screen, Menu, powerMonitor } = electron;
  let win = null, ball = null, at = { x: SIZE / 2, y: SIZE / 2 }, open = false, drag = null, hidden = false, stopped = false;
  let said = null, bubble = null, timer = 0;   // 球旁边冒的那一句；它占的方块
  let eye = 0, through = null, near = false, here = true, using = false, ticks = 0, seen = '', screens = null, trail = [];   // 看手在哪的钟；现在接不接鼠标
  let z = 1, size = SIZE;   // 现在放大几倍、窗口多大
  const alive = () => !!win && !win.isDestroyed();
  const tell = body => { if (alive()) win.webContents.send('orb', body); };
  const shape = () => { if (alive()) win.setShape(open ? circle(size / 2, size / 2, (DISC + 36) * z, size) : [...circle(at.x, at.y, LENS * z, size), ...(bubble ? [bubble] : [])]); };
  const area = p => screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
  const home = () => { const d = screen.getDisplayNearestPoint({ x: Math.round(ball.x), y: Math.round(ball.y) }); return { home: { x: d.bounds.x, y: d.bounds.y }, screen: d.id, zoom: z }; };
  const pass = on => { if (through === on || !alive()) return; through = on; win.setIgnoreMouseEvents(on); };
  /** 鼠标刚才这一小会儿走过哪些地方：截来的画面里带着鼠标，还比真事慢 0.2 秒左右（12-25 量的），要照着这一路抹掉 */
  function step() { const p = screen.getCursorScreenPoint(), t = Date.now(); trail = trail.filter((x, i) => t - x.t < 500 || i === trail.length - 1).slice(-17); trail.push({ x: p.x, y: p.y, t }); return p; }
  /** 手在哪：在球上、在那句话上才接鼠标；在附近就告诉页面，盘会歪过去一点。不用系统的鼠标钩子：主进程一忙，整台电脑的鼠标都会跟着卡 */
  function feel() {
    clearTimeout(eye); if (!alive() || hidden || stopped) return;
    if (++ticks % 4 === 0) { const u = powerMonitor.getSystemIdleTime() < 2 && !open; if (u !== using) { using = u; tell({ type: 'use', on: u }); } }
    if (ticks % 40 === 0) { const h = powerMonitor.getSystemIdleTime() < 90; if (h !== here) { here = h; tell({ type: 'here', on: h }); } }
    let ms = drag ? 40 : 120; const p = step();
    if (open || drag) pass(false);
    else {
      const b = win.getBounds(), x = p.x - b.x, y = p.y - b.y, d = Math.hypot(x - at.x, y - at.y);
      pass(!(d <= BALL * z + 2 || (bubble && x >= bubble.x && x < bubble.x + bubble.width && y >= bubble.y && y < bubble.y + bubble.height)));
      const n = d < 240 * z, key = n ? `${p.x},${p.y}` : ''; if (key !== seen) { seen = key; if (n || near) tell({ type: 'hand', at: n ? p : null }); } near = n; if (n) ms = 40; else if (d < 700 * z) ms = 60;
    }
    eye = setTimeout(feel, ms); eye.unref?.();
  }
  /** 球在的那块屏，截屏时叫什么。只有一块屏就叫 screen:0:0；几块屏的才问系统：问一次主进程要停两三秒，所以记住，屏幕换了再问 */
  async function look() {
    if (screen.getAllDisplays().length === 1) return 'screen:0:0';
    const all = screen.getAllDisplays(), key = all.map(d => `${d.id}:${d.bounds.x},${d.bounds.y},${d.size.width}`).join('|'), me = home().screen;
    if (screens?.key !== key) screens = { key, list: electron.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []) };
    const list = await screens.list; if (!list.length) screens = null;
    return list.find(s => s.display_id === String(me))?.id || null;
  }
  const locked = () => tell({ type: 'lock', on: true }), unlocked = () => tell({ type: 'lock', on: false });
  function load() {
    const a = screen.getPrimaryDisplay().workArea;
    try { const p = JSON.parse(fs.readFileSync(file, 'utf8')); if (Number.isFinite(p.x) && Number.isFinite(p.y)) return p; } catch { /* 第一次：放右下角 */ }
    return { x: a.x + a.width - 70, y: a.y + a.height - 90 };
  }
  function place() {
    if (!alive()) return;
    const a = area(ball); z = fit(a); const l = layout(ball, a, z, screen.getDisplayNearestPoint({ x: Math.round(ball.x), y: Math.round(ball.y) }).scaleFactor || 1); ball = l.ball; at = l.at; size = l.size;
    win.setBounds({ ...l.win, width: size, height: size });
    shape(); tell({ type: 'place', at, ...home() });
  }
  const moved = () => { if (!open) place(); };
  function start() {
    ball = load(); stopped = false;
    win = new BrowserWindow({
      width: SIZE, height: SIZE, show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      hasShadow: false, skipTaskbar: true, alwaysOnTop: true, title: 'Mass 球', backgroundColor: '#00000000',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    through = null; win.setContentProtection(true);   // 不进截屏：黑洞要看它后面的桌面，不能看到自己
    win.loadFile(path.join(__dirname, 'page.html'));
    win.once('ready-to-show', () => { place(); if (!hidden) win.showInactive(); feel(); });
    win.on('blur', () => tell({ type: 'blur' }));
    win.webContents.on('render-process-gone', (_e, d) => { log(`球的页面没了（${d.reason}），重开`); open = false; bubble = null; if (alive()) win.reload(); });
    win.on('closed', () => { win = null; if (!stopped) setTimeout(() => { if (!stopped && !win) start(); }, 500); });   // Alt+F4 关掉的：球是唯一的入口，再摆回来
    for (const e of ['display-removed', 'display-metrics-changed']) screen.on(e, moved);
    powerMonitor.on('lock-screen', locked); powerMonitor.on('unlock-screen', unlocked);
  }
  function stop() {
    stopped = true; hush();
    for (const e of ['display-removed', 'display-metrics-changed']) screen.removeListener(e, moved);
    powerMonitor.removeListener('lock-screen', locked); powerMonitor.removeListener('unlock-screen', unlocked); clearTimeout(eye);
    if (alive()) win.destroy();
    win = null;
  }

  // ---- 冒一句：人在的时候摆 7 秒；人走开了就一直留着，等他回来看过再收
  function say(title, text, onClick, item) {
    if (!alive() || hidden) return false;
    said = { title, onClick }; let seen = 0;
    tell({ type: 'say', title, text, at: item });
    clearInterval(timer);
    timer = setInterval(() => { if (powerMonitor.getSystemIdleTime() < 30) seen++; if (seen >= 7) hush(); }, 1000);
    timer.unref?.();
    return true;
  }
  function hush() { clearInterval(timer); said = null; if (bubble) { bubble = null; if (!open) shape(); } tell({ type: 'hush' }); }

  const ops = {
    ready: () => ({ at, ...home() }),
    look, trail: () => { step(); return trail; },
    // 拖：窗口跟着走，球在窗口里不动；松手再收回屏幕里
    drag: ({ x, y }) => { if (!drag) { hush(); const b = win.getBounds(); drag = { x: ball.x, y: ball.y, wx: b.x, wy: b.y }; } win.setBounds({ x: Math.round(drag.wx + x), y: Math.round(drag.wy + y), width: size, height: size }); ball = { x: drag.x + x, y: drag.y + y }; },
    drop: () => { drag = null; place(); try { fs.writeFileSync(file, JSON.stringify(ball)); } catch (e) { log(`球的位置没记下 ${e.message}`); } },
    open: () => { hush(); open = true; pass(false); onOpen(); win.setShape([]); win.focus(); },   // 长大的过程里不剪，长完再剪成圆
    opened: () => { if (open) { shape(); win.setContentProtection(false); } },   // 开着的时候可以截图
    close: () => { win.setContentProtection(true); win.setShape([]); open = false; },
    closed: () => { if (!open) { place(); feel(); } },   // 开着的时候换过屏幕的，收回来再对一次位置
    bubble: r => { if (open || !said) return; const n = k => clamp(Math.round(Number(r[k]) || 0), 0, size); const x = n('x'), y = n('y'); bubble = { x, y, width: Math.min(size - x, n('width')), height: Math.min(size - y, n('height')) }; shape(); },
    /** 点了冒出来的那句：有专门去处的去那里，没有的由页面张开。返回还要不要张开 */
    tap: () => { const s = said; hush(); if (!s?.onClick) return true; s.onClick(); return false; },
    menu: () => { Menu.buildFromTemplate(menu()).popup({ window: win }); },
    big: a => onBig(a?.page || a?.project ? a : null),
  };
  return {
    start, stop, say, hush, isOpen: () => open,
    /** 现在在屏幕上的那个圆：开着是大圆，收着是小球 */
    circle: () => { if (!alive() || hidden || !ball) return null; if (!open) return { x: ball.x, y: ball.y, r: BALL * z }; const b = win.getBounds(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, r: DISC * z }; },
    tell: body => { if (alive()) win.webContents.send('chat:event', body); },
    act: (op, a) => { if (!Object.hasOwn(ops, op) || !alive()) throw new Error('没有这个操作'); return ops[op](a || {}); },
    hide: () => { hidden = true; hush(); if (alive()) win.hide(); },
    /** 从外面叫它张开：托盘、再点一次 Mass */
    pop: () => { hidden = false; if (alive()) { win.show(); feel(); tell({ type: 'pop' }); } },
  };
}
module.exports = { make, circle, layout, fit, snap, SIZE, BALL, HALO, LENS, OUT, BIG };
