// 读长文的那一块的窗口。没有系统边框：黑底，边上一圈和球一样的光；从点开的那个圆长成一块，关的时候收回去。
// 只有一块，再看别的就换里面的字。点别处不收，挪到哪、拉多大都记着。
const fs = require('node:fs');
const path = require('node:path');

const PAD = 26, MIN = { width: 560, height: 420 }, WANT = { width: 1120, height: 880 };   // 四周留给影子的；窗口都把它算在内
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** 放哪：记着的位置还在屏幕里就用，不然以那个圆为中心，整块收进屏幕 */
function layout(saved, from, a) {
  const w = Math.round(clamp(saved?.width || WANT.width, MIN.width, a.width)), h = Math.round(clamp(saved?.height || WANT.height, MIN.height, a.height));
  const c = Number.isFinite(saved?.x) ? { x: saved.x + w / 2, y: saved.y + h / 2 } : from || { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  return { x: Math.round(clamp(c.x - w / 2, a.x, a.x + a.width - w)), y: Math.round(clamp(c.y - h / 2, a.y, a.y + a.height - h)), width: w, height: h };
}

function make({ preload, file, circle = () => null, read, picture, electron = require('electron') }) {
  const { BrowserWindow, screen } = electron;
  let win = null, what = null, now = null, start = null, grow = null, ready = false;
  const alive = () => !!win && !win.isDestroyed(), tell = body => { if (alive()) win.webContents.send('reader', body); };
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const keep = () => { if (alive() && !win.isMinimized()) try { fs.writeFileSync(file, JSON.stringify({ ...load(), ...win.getBounds() })); } catch { /* 下次再记 */ } };
  /** 屏幕上的圆 → 窗口里的圆 */
  const inside = c => { const b = win.getBounds(); return c && { x: c.x - b.x, y: c.y - b.y, r: c.r }; };
  function open(ask) {
    const v = read(ask); what = ask; now = v; start = circle();
    if (alive()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return tell({ type: 'doc' }); }
    const saved = load(), p = Number.isFinite(saved?.x) ? { x: saved.x + 100, y: saved.y + 100 } : start || screen.getCursorScreenPoint(), a = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    ready = false;
    win = new BrowserWindow({
      ...layout(saved, start, a), show: false, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false, hasShadow: false, title: v.title || 'Mass', backgroundColor: '#00000000',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, zoomFactor: clamp(saved?.zoom || 1, .7, 2) },
    });
    const wc = win.webContents;
    wc.setWindowOpenHandler?.(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault());
    wc.on('render-process-gone', () => { if (alive()) win.destroy(); });
    win.loadFile(path.join(__dirname, 'page.html'));
    win.on('moved', keep); win.on('focus', () => { if (ready) again(); });
    win.on('closed', () => { win = null; what = now = null; });
  }
  /** 有动静就重读一遍；一样的不动它 */
  function again() {
    if (!alive() || !what) return;
    let v; try { v = read(what); } catch { return; }   // 那件事没了：留着现在的字
    if (JSON.stringify(v) === JSON.stringify(now)) return;
    now = v; tell({ type: 'doc', same: true });
  }
  let later = 0;
  const ops = {
    get: () => { const { tabs, ...v } = now; return { ...v, tabs: tabs.map(({ pics, ...t }) => ({ ...t, n: pics.length })), from: inside(start), pad: PAD }; },
    ready: () => { ready = true; win.show(); win.focus(); },
    pic: ({ tab, i, far }) => { const p = now?.tabs[tab]?.pics[i]; if (!p) throw new Error('没有这张图'); if (p.url && !far) throw new Error('网上的图点了才取'); return picture(p); },
    /** 拉大拉小：从右边、下边、右下角 */
    grip: ({ on, x = 0, y = 0 }) => {
      if (on === 'start') { grow = win.getBounds(); return; }
      if (!grow) return;
      const a = screen.getDisplayMatching(grow).workArea; win.setResizable?.(true);   // 不许拉的窗口，有的系统连程序也改不动它的大小
      win.setBounds({ x: grow.x, y: grow.y, width: Math.round(clamp(grow.width + x, MIN.width, a.x + a.width - grow.x)), height: Math.round(clamp(grow.height + y, MIN.height, a.y + a.height - grow.y)) }); win.setResizable?.(false);
      if (on === 'end') { grow = null; keep(); }
    },
    zoom: ({ d }) => { const z = d ? clamp(Math.round((win.webContents.getZoomFactor() + d * .1) * 10) / 10, .7, 2) : 1; win.webContents.setZoomFactor(z); try { fs.writeFileSync(file, JSON.stringify({ ...load(), ...win.getBounds(), zoom: z })); } catch { /* 下次再记 */ } return z; },
    /** 收回去的时候朝哪收 */
    home: () => inside(circle()),
    close: () => { keep(); win.destroy(); },
  };
  return {
    open, isOpen: alive, asked: () => what || {},
    /** 正看着这一篇时，在窗口里说一声 */
    say: (work, text) => { if (now?.work === work) tell({ type: 'say', text }); },
    changed: () => { if (!alive()) return; clearTimeout(later); later = setTimeout(again, 700); later.unref?.(); },
    act: (op, a) => { if (!Object.hasOwn(ops, op) || !alive()) throw new Error('没有这个操作'); return ops[op](a || {}); },
  };
}
module.exports = { make, layout, PAD, MIN, WANT };
