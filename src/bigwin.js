// 大窗口（用户 12-28：「做出和看文章一样的弹出来的」）：没有系统边框，从桌面的球里长出来，关的时候收回去；挪到哪、拉多大都记着。
// 关了先藏着，再点马上就能弹出来（从头装要一秒多，12-28 量的）；有球时藏满 KEEP 没人叫就真的关，把内存还掉。没开球时一直藏着，托盘还能叫出来。
const fs = require('node:fs'), path = require('node:path'), { layout, PAD } = require('./reader/window');
const MIN = { width: 860, height: 560 }, WANT = { width: 1240, height: 860 }, KEEP = 10 * 60e3, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function make({ preload, file, icon, circle = () => null, stays = () => false, leaving = () => false, quiet = () => false, electron = require('electron') }) {
  const { BrowserWindow, screen } = electron; let win = null, grow = null, start = null, later = 0;
  const alone = () => { clearTimeout(later); if (stays()) return; later = setTimeout(() => { if (alive() && !win.isVisible()) win.destroy(); }, KEEP); later.unref?.(); }, tuck = () => { win.hide(); alone(); };
  const alive = () => !!win && !win.isDestroyed(), load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const keep = () => { if (alive() && !win.isMinimized()) try { fs.writeFileSync(file, JSON.stringify(win.getBounds())); } catch { /* 下次再记 */ } };
  const inside = c => { const b = win.getBounds(); return c && { x: c.x - b.x, y: c.y - b.y, r: c.r }; };
  function open() {
    const saved = load(); start = circle();
    const p = Number.isFinite(saved?.x) ? { x: saved.x + 100, y: saved.y + 100 } : start || screen.getCursorScreenPoint(), a = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    win = new BrowserWindow({ ...icon, ...layout({ ...WANT, ...saved }, Number.isFinite(saved?.x) ? start : null, a), show: false, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false, hasShadow: false, title: 'Mass', backgroundColor: '#00000000',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.loadFile(path.join(__dirname, 'index.html'));
    win.on('moved', keep); win.on('closed', () => { clearTimeout(later); win = null; });
    win.on('close', e => { if (leaving()) return; e.preventDefault(); tuck(); win.webContents.send('chat:event', { type: 'folded' }); });   // 任务栏上关的
    return win;
  }
  const ops = {
    /** 页面好了：从哪个圆长出来。开机自启又没有球：先不露面 */
    get: () => ({ from: inside(start), quiet: quiet(), pad: PAD }),
    ready: () => { clearTimeout(later); win.show(); win.focus(); }, home: () => inside(circle()),
    grip: ({ on, x = 0, y = 0 }) => {
      if (on === 'start') { grow = win.getBounds(); return; } if (!grow) return;
      const a = screen.getDisplayMatching(grow).workArea; win.setResizable?.(true);
      win.setBounds({ x: grow.x, y: grow.y, width: Math.round(clamp(grow.width + x, MIN.width, Math.max(MIN.width, a.x + a.width - grow.x))), height: Math.round(clamp(grow.height + y, MIN.height, Math.max(MIN.height, a.y + a.height - grow.y))) }); win.setResizable?.(false);
      if (on === 'end') { grow = null; keep(); }
    },
    close: () => { keep(); tuck(); },
  };
  return {
    open, act: (op, a) => { if (!Object.hasOwn(ops, op) || !alive()) throw new Error('没有这个操作'); return ops[op](a || {}); },
    /** 叫到前面来：藏着的让页面自己长出来，开着的直接到前面 */
    show: () => { if (win.isMinimized()) win.restore(); if (win.isVisible()) return win.focus(); start = circle(); win.webContents.send('chat:event', { type: 'rise', from: inside(start) }); },
  };
}
module.exports = { make, MIN, WANT, KEEP };
