// 素材盘的窗口：一小块黑板浮在最上面，按住里面的图或者视频，直接拖进浏览器的上传框。
// 拖用的是系统自己的拖文件（startDrag），网页收到的和从文件夹里拖过来的一样；这里不读、不动任何网页。
const fs = require('node:fs'), path = require('node:path'), { PAD } = require('../reader/window');
const SIZE = { width: 436, height: 640 }, SHOT = 240;

const PANEL = 380;   // Chrome 边栏的宽
function make({ preload, file, circle = () => null, read, electron = require('electron') }) {
  const { BrowserWindow, screen, nativeImage } = electron;
  let win = null, ask = null, now = null, start = null, seen = ''; const thumbs = new Map();
  const alive = () => !!win && !win.isDestroyed(), load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const keep = () => { if (alive()) try { const { x, y } = win.getBounds(); fs.writeFileSync(file, JSON.stringify({ x, y })); } catch { /* 下次再记 */ } };
  const inside = c => { const b = win.getBounds(); return c && { x: c.x - b.x, y: c.y - b.y, r: c.r }; };
  function open(a) {
    const v = read(a); if (!v.groups.length) throw new Error(v.why || '还没有备好的素材');
    ask = a; now = v; seen = same(v); start = circle();
    if (alive()) { win.show(); return void win.webContents.send('tray', { type: 'kit', asked: true }); }
    const saved = load(), p = Number.isFinite(saved?.x) ? { x: saved.x + 100, y: saved.y + 100 } : start || screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    const w = SIZE.width, h = Math.min(SIZE.height, area.height), at = Number.isFinite(saved?.x) ? saved : { x: area.x + area.width - w - 8 - (a.beside ? PANEL : 0), y: area.y + Math.round((area.height - h) / 2) };   // 第一次靠右边：别挡住网页中间的上传框
    const x = Math.max(area.x, Math.min(area.x + area.width - w, at.x)), y = Math.max(area.y, Math.min(area.y + area.height - h, at.y));
    win = new BrowserWindow({ x, y, width: w, height: h, show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, hasShadow: false, skipTaskbar: true, alwaysOnTop: true, title: '素材', backgroundColor: '#00000000',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const wc = win.webContents; wc.setWindowOpenHandler?.(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault()); wc.on('render-process-gone', () => { if (alive()) win.destroy(); });
    win.loadFile(path.join(__dirname, 'page.html')); win.on('moved', keep); win.on('closed', () => { win = null; now = ask = null; thumbs.clear(); });
  }
  const group = g => now?.groups.find(x => x.name === g);   // 认名字不认第几个：中途发掉一家，后面的会往前挪
  const same = v => JSON.stringify([v, v.groups.flatMap(g => g.files.map(f => fs.statSync(f.file, { throwIfNoEntry: false })?.mtimeMs))]);   // 图换了、名字没换也算变了
  const one = (g, i) => { const f = group(g)?.files[i]; if (!f) throw new Error('没有这个文件'); return f.file; };
  const small = async f => { const k = `${f}|${fs.statSync(f).mtimeMs}`; if (!thumbs.has(k)) thumbs.set(k, nativeImage.createThumbnailFromPath(f, { width: SHOT, height: SHOT })); return thumbs.get(k); };   // 视频也是系统给的那张小图
  let icon = null; const plain = () => (icon ||= nativeImage.createFromPath(path.join(__dirname, '..', 'plug', 'icon.png')));
  const ops = {
    get: () => ({ tab: ask.tab || '', title: now.title, id: now.id, groups: now.groups.map(g => ({ ...g, files: g.files.map(f => ({ what: f.what, name: path.basename(f.file), size: fs.statSync(f.file, { throwIfNoEntry: false })?.size || 0 })) })), from: inside(start), pad: PAD }),
    ready: () => { win.show(); }, home: () => inside(circle()), close: () => { keep(); win.destroy(); },
    thumb: async ({ g, i }) => { const m = await small(one(g, i)).catch(() => null); return m && !m.isEmpty() ? m.toDataURL() : ''; },
    /** 按住拖起来的那一下。i 不写 = 这一组一起 */
    drag: async ({ g, i }) => {
      const files = i === undefined ? (group(g)?.all ? group(g).files.map(f => f.file) : []) : [one(g, i)], gone = files.find(f => !fs.existsSync(f));
      if (!files.length) throw new Error('没有这个文件'); if (gone) throw new Error(`文件不在了：${path.basename(gone)}`);
      const m = await Promise.race([small(files[0]).catch(() => null), new Promise(r => setTimeout(r, 60, null))]), pic = m && !m.isEmpty() ? m.resize({ height: 64 }) : plain();
      win.webContents.startDrag({ file: files[0], files, icon: pic }); return files.length;
    },
    show: ({ g, i }) => { electron.shell.showItemInFolder(one(g, i)); },
  };
  return { open, isOpen: alive, asked: () => ask || {}, act: (op, a) => { if (!Object.hasOwn(ops, op) || !alive()) throw new Error('没有这个操作'); return ops[op](a || {}); },
    changed: () => { if (!alive() || !ask) return; let v; try { v = read(ask); } catch { return; } if (!v.groups.length) { now = v; return win.webContents.send('tray', { type: 'done' }); } const k = same(v); if (k === seen) return; now = v; seen = k; win.webContents.send('tray', { type: 'kit' }); } };
}
module.exports = { make, SIZE };
