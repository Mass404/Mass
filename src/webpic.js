// 放上网站的图：缩小、换成 webp。图是网上找来的，所以在一个关着沙箱、不联网的看不见的页面里解开，不在主进程里解。
const fs = require('node:fs');
const { kindOf, MOST } = require('./reader/doc');
const WIDE = 1600, TALL = 3200, COVER = [1200, 675], GIF = 6e6;

/** 页面里跑的那一段：图 → webp。cover 裁成 16:9 */
async function inPage(b64, type, cover, [cw, ch], wide, tall) {
  const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), m = await createImageBitmap(new Blob([raw], { type }));
  const s = cover ? Math.max(cw / m.width, ch / m.height) : Math.min(1, wide / m.width, tall / m.height), w = Math.round(m.width * s), h = Math.round(m.height * s);
  const c = new OffscreenCanvas(cover ? cw : w, cover ? ch : h), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(m, (c.width - w) / 2, (c.height - h) / 2, w, h);
  const out = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer()); let t = ''; for (let i = 0; i < out.length; i += 8192) t += String.fromCharCode(...out.subarray(i, i + 8192));
  return { b64: btoa(t), w: c.width, h: c.height };
}

/** 用一次开一次：work(shrink) 做完就关。shrink(文件, { cover }) → { data, w, h, ext } */
async function using(work, electron = require('electron')) {
  const win = new electron.BrowserWindow({ show: false, width: 200, height: 200, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'webpic' } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadURL("data:text/html,<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\">");
    return await work(async (file, { cover = false } = {}) => {
      const st = fs.statSync(file); if (st.size > MOST) throw new Error(`图太大了：${file}`);
      const b = fs.readFileSync(file), kind = kindOf(b); if (!kind) throw new Error(`这不是图片：${file}`);
      const r = await win.webContents.executeJavaScript(`(${inPage})(${JSON.stringify(b.toString('base64'))}, ${JSON.stringify(`image/${kind}`)}, ${cover}, ${JSON.stringify(COVER)}, ${WIDE}, ${TALL})`);
      if (kind === 'gif' && !cover) { if (b.length > GIF) throw new Error(`动图太大，先压到 ${GIF / 1e6} MB 以内：${file}`); return { data: b, w: b.readUInt16LE(6), h: b.readUInt16LE(8), ext: 'gif' }; }   // 动图原样放，转了就不动了
      return { data: Buffer.from(r.b64, 'base64'), w: r.w, h: r.h, ext: 'webp' };
    });
  } finally { win.destroy(); }
}
module.exports = { using };
