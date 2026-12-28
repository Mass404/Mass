// Mass 的图标 = 桌面上那个球：拿 src/orb/hole.js 里同一段着色器画（侧面看，有人在干活的暖白光），不另画一张。
// 小尺寸单独取角度：盘更厚、洞更大，16 像素也认得出。产出 build/icon.png、build/icon.ico、assets/icon/icon_64.png、src/plug/icon.png。
// 用法：node_modules/electron/dist/electron.exe scripts/icon.cjs [预览.png]   （资料夹放临时目录，不碰 Mass 的数据）
const { app, BrowserWindow, nativeImage } = require('electron'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..'), frag = /const FRAG = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(root, 'src/orb/hole.js'), 'utf8'))[1];
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'mass-icon-')));
// 黑的球身垫在下面，什么底色的桌面都压得住。m 画面有多宽（越小洞越大），inc 从多高看，gain 提亮
const LOOK = s => (s <= 20 ? { m: 1.06, inc: .34, tilt: .12, gain: 3.4 } : s <= 32 ? { m: 1.16, inc: .24, tilt: .06, gain: 2.6 } : s <= 64 ? { m: 1.3, inc: .13, tilt: .02, gain: 1.9 } : { m: 1.42, inc: .06, tilt: 0, gain: 1.5 });
const SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512];
const draw = (frag, size, look) => {
  const n = size * Math.max(2, Math.ceil(1024 / size)), c = Object.assign(document.createElement('canvas'), { width: n, height: n }), gl = c.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, 'attribute vec2 v;void main(){gl_Position=vec4(v,0,1);}'], [gl.FRAGMENT_SHADER, frag]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
  gl.bindAttribLocation(p, 0, 'v'); gl.linkProgram(p); gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = k => gl.getUniformLocation(p, k); gl.viewport(0, 0, n, n); gl.uniform2f(u('R'), n, n); gl.uniform1f(u('M'), look.m); gl.uniform2f(u('BEAM'), 0, .46); gl.uniform2f(u('LEAN'), look.tilt, look.inc); gl.uniform4f(u('SIDE'), 9, 9, 9, 9);
  gl.uniform1f(u('T'), 21.4); gl.uniform1f(u('OPEN'), 0); gl.uniform1f(u('WORK'), look.work ?? .8); gl.uniform1f(u('YOU'), 0); gl.uniform1f(u('SEE'), 0); gl.uniform1f(u('REACH'), 2.6); gl.uniform1fv(u('MARK'), new Float32Array(8));
  gl.drawArrays(gl.TRIANGLES, 0, 3); const px = new Uint8Array(n * n * 4); gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px);
  // 自己平均着缩：按乘过透明度的值算，边上不发黑；提亮只提光，不动黑
  const k = n / size, out = new ImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { let r = 0, g = 0, b = 0, a = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const o = ((n - 1 - (y * k + j)) * n + x * k + i) * 4; r += px[o]; g += px[o + 1]; b += px[o + 2]; a += px[o + 3]; }
    const q = k * k, o = (y * size + x) * 4, hot = v => 255 * (1 - Math.exp(-(v / q / 255) * look.gain * 1.35)) / (1 - Math.exp(-look.gain * 1.35));
    // 球身：黑的圆，贴边一丝冷光，上面亮、下面暗；和点开的球一样
    let body = 0, edge = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const X = (x + (i + .5) / 8) / size * 2 - 1, Y = (y + (j + .5) / 8) / size * 2 - 1, d = Math.hypot(X, Y), wide = Math.max(.012, 1.1 / size); body += d < .985; edge += d < .985 && d > .985 - wide * 2 ? .30 - .20 * Y : 0; }
    body /= 64; edge = edge / 64 * 255; if (!body) continue;
    const fade = Math.max(0, 1 - Math.max(0, Math.hypot((x + .5) / size * 2 - 1, (y + .5) / size * 2 - 1) - .74) / .24), L = v => Math.min(255, hot(v) * fade);
    out.data.set([Math.min(255, L(r) + edge * .86), Math.min(255, L(g) + edge * .93), Math.min(255, L(b) + edge), 255 * body], o); }
  gl.getExtension('WEBGL_lose_context')?.loseContext(); const d = Object.assign(document.createElement('canvas'), { width: size, height: size }); d.getContext('2d').putImageData(out, 0, 0); return d.toDataURL('image/png');
};
const sheet = async (urls, sizes) => { const c = Object.assign(document.createElement('canvas'), { width: 1240, height: 760 }), g = c.getContext('2d'); const im = await Promise.all(urls.map(async u => { const i = new Image(); i.src = u; await i.decode(); return i; }));
  ['#f3f3f3', '#1c1c1e', '#2f6ea8', '#dfe8d8'].forEach((bg, k) => { g.fillStyle = bg; g.fillRect((k % 2) * 620, (k >> 1) * 380, 620, 380); let x = (k % 2) * 620 + 16; im.forEach((i, n) => { if (sizes[n] <= 64) { g.drawImage(i, x, (k >> 1) * 380 + 16); x += sizes[n] + 14; } }); g.drawImage(im[sizes.indexOf(256)], (k % 2) * 620 + 16, (k >> 1) * 380 + 104); g.imageSmoothingEnabled = false; g.drawImage(im[0], (k % 2) * 620 + 300, (k >> 1) * 380 + 110, 128, 128); g.drawImage(im[3], (k % 2) * 620 + 450, (k >> 1) * 380 + 110, 160, 160); g.imageSmoothingEnabled = true; });
  return c.toDataURL('image/png'); };
const png = url => Buffer.from(url.split(',')[1], 'base64');
/** ico = 目录 + 一张张 PNG；256 以下也用 PNG，Windows 7 以后都认 */
function ico(list) { const h = Buffer.alloc(6 + 16 * list.length); h.writeUInt16LE(1, 2); h.writeUInt16LE(list.length, 4); let at = h.length; list.forEach(({ s, b }, i) => { const o = 6 + 16 * i; h[o] = h[o + 1] = s % 256; h.writeUInt16LE(1, o + 4); h.writeUInt16LE(32, o + 6); h.writeUInt32LE(b.length, o + 8); h.writeUInt32LE(at, o + 12); at += b.length; }); return Buffer.concat([h, ...list.map(x => x.b)]); }
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } }); await w.loadURL('about:blank'); const run = (f, ...a) => w.webContents.executeJavaScript(`(${f})(${a.map(x => JSON.stringify(x)).join(',')})`);
  const urls = []; for (const s of SIZES) urls.push(await run(draw, frag, s, LOOK(s))); const of = s => png(urls[SIZES.indexOf(s)]);
  const [see, only] = process.argv.slice(process.argv.findIndex(a => a.endsWith('icon.cjs')) + 1); if (see) fs.writeFileSync(see, png(await run(sheet, urls, SIZES)));
  if (only !== 'look') { fs.writeFileSync(path.join(root, 'build/icon.png'), of(512)); fs.writeFileSync(path.join(root, 'build/icon.ico'), ico(SIZES.filter(s => s <= 256).map(s => ({ s, b: of(s) })))); for (const f of ['assets/icon/icon_64.png', 'src/plug/icon.png']) fs.writeFileSync(path.join(root, f), of(64)); }
  console.log('ok', nativeImage.createFromBuffer(of(256)).getSize()); app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
