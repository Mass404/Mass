// 剪视频的几样基本活（12-23 从工作台的剪辑工具搬来重写）：看信息、抽帧拼图、找镜头、去空段、按段剪、找鼓点、调响度。
// 只靠一个 ffmpeg（工具房点「安装」下载官方版，几台电脑各装各的），不用 Python。不碰 electron，测试直接 require。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

// 官方 Windows 版（gyan.dev，ffmpeg.org 指过去的）。换版本：改这三行
const VERSION = '9.0.2';
const URL = `https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-${VERSION}-essentials_build.zip`;
const SHA256 = '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba';

const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
/** 用哪个 ffmpeg：Mass 自己装的；没有就用 PATH 上的（ffprobe 要在一起） */
function find(root, envPath = process.env.PATH) {
  const own = path.join(root, VERSION, 'bin');
  return [own, ...String(envPath || '').split(';').filter(Boolean)].find(d => isFile(path.join(d, 'ffmpeg.exe')) && isFile(path.join(d, 'ffprobe.exe'))) || '';
}

/** 下载官方压缩包、核对校验值、解压到 root/<版本>/bin。job 的样子和别的安装一样：{ busy, step, error } */
function installer({ root: rootOf, fetch, changed = () => {}, done = () => {}, url = URL, sha256 = SHA256 }) {
  const job = { busy: false, step: '', error: null };
  async function install() {
    if (job.busy) return;
    const step = s => { if (job.step !== s) { job.step = s; changed(); } };
    Object.assign(job, { busy: true, step: '在连', error: null }); changed();
    const root = typeof rootOf === 'function' ? rootOf() : rootOf, tmp = path.join(root, `下载中-${process.pid}`);
    try {
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      let res;
      try { res = await fetch(url); } catch { throw new Error('下不下来，看看代理开了没，再点一次'); }
      if (!res.ok) throw new Error(`下载失败 ${res.status}`);
      const total = Number(res.headers.get('content-length')) || 0, hash = crypto.createHash('sha256'), zip = path.join(tmp, 'f.zip'), out = fs.openSync(zip, 'w');
      let got = 0;
      try {
        const reader = res.body.getReader();
        for (;;) {
          let r;
          try { r = await reader.read(); } catch { throw new Error('下到一半断了，再点一次'); }
          if (r.done) break;
          fs.writeSync(out, r.value); hash.update(r.value); got += r.value.length;
          step(total ? `下载 ${Math.floor(got / total * 100)}%` : `下载 ${Math.round(got / 1048576)} MB`);
        }
      } finally { fs.closeSync(out); }
      if (hash.digest('hex') !== sha256) throw new Error('下载的文件校验不过，再点一次');
      step('解压');
      await new Promise((ok, no) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp], { windowsHide: true }, e => (e ? no(new Error('解压失败')) : ok())));
      const inner = fs.readdirSync(tmp).map(n => path.join(tmp, n)).find(d => isFile(path.join(d, 'bin', 'ffmpeg.exe')));
      if (!inner) throw new Error('解压后没找到 ffmpeg');
      const to = path.join(root, VERSION);
      fs.rmSync(to, { recursive: true, force: true });
      fs.renameSync(inner, to);
      done();
    } catch (e) { job.error = e.message; }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); Object.assign(job, { busy: false, step: '' }); changed(); }
  }
  return { job, install };
}

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const stamp = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const num = (v, name, { min = -Infinity, max = Infinity, def } = {}) => {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} 要填 ${min === -Infinity ? '' : `${min} 到 `}${max === Infinity ? '更大' : max} 的数`);
  return n;
};

/** 从 [起, 止] 里去掉 gaps，两头各留 margin 秒，太近的并起来 */
function keepRanges(total, gaps, margin) {
  const cut = gaps.map(([a, b]) => [a <= 0.01 ? 0 : a + margin, b >= total - 0.01 ? total : b - margin]).filter(([a, b]) => b - a > 0.05).sort((x, y) => x[0] - y[0]);
  const out = []; let at = 0;
  for (const [a, b] of cut) { if (a - at > 0.05) out.push([round(at), round(a)]); at = Math.max(at, b); }
  if (total - at > 0.05) out.push([round(at), round(total)]);
  return out;
}
/** 两组区间的交集：又没声音、又不动的才算空段 */
function overlap(x, y) {
  const out = [];
  for (const [a, b] of x) for (const [c, d] of y) { const s = Math.max(a, c), e = Math.min(b, d); if (e > s) out.push([s, e]); }
  return out.sort((p, q) => p[0] - q[0]);
}

// ---------------------------------------------------------------- 鼓点：每一小段频谱比上一段多了多少（起音），再找一组间隔均匀、又都踩在起音上的点
const N = 1024, HOP = 512, RATE = 22050, FPS = RATE / HOP;
const REV = (() => { const r = new Uint16Array(N); for (let i = 0; i < N; i++) { let x = i, y = 0; for (let b = 1; b < N; b <<= 1) { y = (y << 1) | (x & 1); x >>= 1; } r[i] = y; } return r; })();
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = REV[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
      const a = i + j, b = a + half, tr = re[b] * COS[k] - im[b] * SIN[k], ti = re[b] * SIN[k] + im[b] * COS[k];
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}
/** 每帧的起音强度。40 个梅尔频带的分贝值，比上一帧涨了多少 */
function onsets(y) {
  const bands = 40, mel = f => 2595 * Math.log10(1 + f / 700), top = mel(RATE / 2), band = new Int16Array(N / 2);
  for (let i = 0; i < N / 2; i++) band[i] = Math.min(bands - 1, Math.floor(mel(i * RATE / N) / top * bands));
  const count = Math.max(0, Math.floor((y.length - 1) / HOP) + 1), out = new Float64Array(count), re = new Float64Array(N), im = new Float64Array(N);
  let last = null;
  for (let f = 0; f < count; f++) {
    const s = f * HOP - N / 2;   // 窗口的正中间就是这一帧的时刻
    for (let i = 0; i < N; i++) { re[i] = (y[s + i] || 0) * HANN[i]; im[i] = 0; }
    fft(re, im);
    const now = new Float64Array(bands);
    for (let i = 1; i < N / 2; i++) now[band[i]] += re[i] * re[i] + im[i] * im[i];
    for (let b = 0; b < bands; b++) now[b] = 10 * Math.log10(Math.max(1e-7, now[b]));
    if (last) { let up = 0; for (let b = 0; b < bands; b++) up += Math.max(0, now[b] - last[b]); out[f] = up / bands; }
    last = now;
  }
  return out;
}
function beatsOf(y) {
  const on = onsets(y), n = on.length, mean = on.reduce((a, b) => a + b, 0) / (n || 1), sd = Math.sqrt(on.reduce((a, b) => a + (b - mean) ** 2, 0) / (n || 1));
  if (n < FPS * 2 || sd < 1e-6) return { bpm: 0, beats: [], strong: [] };
  // 速度：和自己错开多少最像；太快太慢的打折（人听着自然的在 120 上下）
  const lo = Math.floor(FPS * 60 / 240), hi = Math.min(n - 1, Math.ceil(FPS * 60 / 40)), ac = new Float64Array(hi + 2);
  for (let l = lo - 1; l <= hi + 1; l++) { let s = 0; for (let i = l; i < n; i++) s += (on[i] - mean) * (on[i - l] - mean); ac[l] = s / (n - l); }
  let best = lo, top = -Infinity;
  // 一拍多半不是整数帧，峰会摊到两格上：把旁边的加进来再比，不然总是偏向慢一倍的
  for (let l = lo; l <= hi; l++) { const v = (ac[l] + 0.5 * (ac[l - 1] + ac[l + 1])) * Math.exp(-0.5 * Math.log2(60 * FPS / l / 120) ** 2); if (v > top) { top = v; best = l; } }
  const den = ac[best - 1] - 2 * ac[best] + ac[best + 1], period = best + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (ac[best - 1] - ac[best + 1]) / den)) : 0);
  // 一拍一拍接起来：踩在起音上加分，间隔偏了扣分
  const w = Math.max(1, Math.round(period / 32)), local = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = -3 * w; k <= 3 * w; k++) if (i + k >= 0 && i + k < n) s += on[i + k] / sd * Math.exp(-0.5 * (k / w) ** 2); local[i] = s; }
  const score = new Float64Array(n), from = new Int32Array(n).fill(-1), a = Math.round(period / 2), b = Math.round(period * 2);
  for (let i = 0; i < n; i++) {
    let v = -Infinity, at = -1;
    for (let j = Math.max(0, i - b); j <= i - a; j++) { const s = score[j] - 100 * Math.log(Math.max(1, i - j) / period) ** 2; if (s > v) { v = s; at = j; } }
    score[i] = local[i] + (at >= 0 && v > 0 ? v : 0); from[i] = at >= 0 && v > 0 ? at : -1;
  }
  let end = n - 1;
  for (let i = Math.max(0, n - b); i < n; i++) if (score[i] > score[end]) end = i;
  const hit = [];
  for (let i = end; i >= 0; i = from[i]) hit.push(i);
  hit.reverse();
  const floor = 0.5 * Math.sqrt(hit.reduce((s, i) => s + local[i] ** 2, 0) / hit.length);   // 头尾没声音的拍去掉
  while (hit.length && local[hit[0]] < floor) hit.shift();
  while (hit.length && local[hit.at(-1)] < floor) hit.pop();
  const near = i => Math.max(on[i - 1] || 0, on[i], on[i + 1] || 0), sorted = hit.map(near).sort((p, q) => p - q), line = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
  return { bpm: round(60 * FPS / period, 1), beats: hit.map(i => round(i / FPS)), strong: hit.filter(i => near(i) >= line).map(i => round(i / FPS)) };
}

// ----------------------------------------------------------------
/** bin() 给 ffmpeg 所在文件夹（空 = 没装）。running 里是正在跑的进程，退出 Mass 时掐掉 */
function make({ bin, limit = 30 * 60e3 }) {
  const running = new Set();
  function exec(name, args, { cwd, raw = false, onData = null } = {}) {
    const dir = bin();
    if (!dir) throw new Error('这台电脑没装 ffmpeg：请用户去 Mass 的「工具房 → 剪视频」点「安装」');
    return new Promise((ok, no) => {
      const c = spawn(path.join(dir, `${name}.exe`), args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = []; let err = '', late = false;
      running.add(c);
      const timer = setTimeout(() => { late = true; c.kill(); }, limit);
      c.stdout.on('data', onData || (d => out.push(d))); c.stderr.setEncoding('utf8'); c.stderr.on('data', d => { err = (err + d).slice(-4e6); });
      c.on('error', e => { clearTimeout(timer); running.delete(c); no(e); });
      c.on('close', code => {
        clearTimeout(timer); running.delete(c);
        const buf = Buffer.concat(out);
        if (code === 0) return ok({ out: raw ? buf : buf.toString('utf8'), err });
        no(new Error(late ? '跑了半小时还没完，停掉了' : `ffmpeg 没做成：${err.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 400) || `退出码 ${code}`}`));
      });
    });
  }
  const ff = (args, o) => exec('ffmpeg', ['-hide_banner', '-nostdin', ...args], o);

  async function probe(src) {
    const j = JSON.parse((await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels:stream_disposition=attached_pic:stream_side_data=rotation', '-of', 'json', src])).out);
    const v = (j.streams || []).find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = (j.streams || []).find(s => s.codec_type === 'audio'), [n, d] = String(v?.avg_frame_rate || '0/1').split('/').map(Number);
    const turned = Math.abs(Number(v?.side_data_list?.find(x => x.rotation !== undefined)?.rotation) || 0) % 180 === 90;   // 手机竖着拍的
    return { file: src, duration: round(Number(j.format?.duration) || 0), mb: round((Number(j.format?.size) || 0) / 1e6, 1), video: v ? { codec: v.codec_name, width: turned ? v.height : v.width, height: turned ? v.width : v.height, fps: d ? round(n / d, 2) : 0 } : null, audio: a ? { codec: a.codec_name, rate: Number(a.sample_rate), channels: a.channels } : null };
  }
  const need = (info, what) => { if (!info[what]) throw new Error(what === 'video' ? '这个文件没有画面' : '这个文件没有声音'); return info; };

  /** 按时间抽帧拼成一张图，每格左上角写着时间。items = [[秒, 标签]] */
  async function sheet(src, items, file, cols = 6) {
    src = path.resolve(src); file = path.resolve(file);   // ffmpeg 在临时文件夹里跑
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-sheet-'));
    try {
      const font = ['msyh.ttc', 'simhei.ttf', 'arial.ttf'].map(f => path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', f)).find(isFile) || '';
      const todo = items.map(([t, label], i) => ({ t, label, n: String(i + 1).padStart(3, '0') }));
      const grab = async ({ t, label, n }) => {
        fs.writeFileSync(path.join(dir, `${n}.txt`), label);   // 标签放文件里：冒号、井号不用转义
        const text = font ? `,drawtext=fontfile='${font.replace(/\\/g, '/').replace(':', '\\:')}':textfile=${n}.txt:expansion=none:x=6:y=5:fontsize=18:fontcolor=0xFFE650:box=1:boxcolor=black:boxborderw=4` : '';
        await ff(['-v', 'error', '-ss', t.toFixed(3), '-i', src, '-frames:v', '1', '-vf', `scale=320:-2${text}`, '-update', '1', `${n}.png`], { cwd: dir });
      };
      await Promise.all(Array.from({ length: 3 }, async () => { for (let x; (x = todo.shift());) await grab(x); }));
      const got = fs.readdirSync(dir).filter(f => /^\d+\.png$/.test(f)).sort();   // 最后一两格可能正好没有帧
      if (!got.length) throw new Error('一帧都没抽到');
      got.forEach((f, i) => { const to = `s${String(i + 1).padStart(3, '0')}.png`; fs.renameSync(path.join(dir, f), path.join(dir, to)); });
      const c = Math.min(cols, got.length);
      await ff(['-v', 'error', '-y', '-i', 's%03d.png', '-frames:v', '1', '-vf', `tile=${c}x${Math.ceil(got.length / c)}:color=0x141414`, '-update', '1', file], { cwd: dir });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  /** 每一帧和上一帧差多少：色相、饱和度、明暗各差多少，取平均（0–255）。只看明暗的话，两个都暗的镜头之间会漏掉 */
  async function changes(src, fps) {
    const w = 64, h = 36, size = w * h * 3, out = [0]; let last = null, prev = null, now = new Uint8Array(size), at = 0;
    const eat = () => {
      const f = new Uint8Array(size); let sum = 0, rgb = 0;
      for (let i = 0; i < size; i += 3) {
        const r = now[i], g = now[i + 1], b = now[i + 2], v = Math.max(r, g, b), d = v - Math.min(r, g, b);
        f[i] = d ? 30 * (v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4) : 0; f[i + 1] = v ? 255 * d / v : 0; f[i + 2] = v;
        if (last) { const dh = Math.abs(f[i] - last[i]); sum += Math.min(dh, 180 - dh) + Math.abs(f[i + 1] - last[i + 1]) + Math.abs(v - last[i + 2]); rgb += Math.abs(r - prev[i]) + Math.abs(g - prev[i + 1]) + Math.abs(b - prev[i + 2]); }
      }
      if (last) out.push(Math.max(sum, rgb / 3) / size);   // 只换了颜色、明暗没变的，靠 rgb 这份认出来
      last = f; prev = now; now = new Uint8Array(size);
    };
    await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-i', src, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { onData: d => {
      for (let i = 0; i < d.length;) { const n = Math.min(size - at, d.length - i); now.set(d.subarray(i, i + n), at); at += n; i += n; if (at === size) { eat(); at = 0; } }
    } });
    return out;
  }
  /** 镜头切换点。threshold 越小越敏感；离上一刀不到 min 秒的不算 */
  async function scenes(src, { threshold = 24, min = 0.5 } = {}) {
    const info = need(await probe(src), 'video'), fps = Math.min(60, info.video.fps || 30), diff = await changes(src, fps), at = [0];
    for (let i = 1; i < diff.length; i++) { const t = i / fps; if (diff[i] >= threshold && t - at.at(-1) >= min && info.duration - t > 0.05) at.push(round(t)); }
    return at.map((t, i) => ({ start: t, end: at[i + 1] ?? info.duration, len: round((at[i + 1] ?? info.duration) - t) }));
  }

  const spans = (err, name, total) => {
    const out = []; let from = null;
    for (const m of err.matchAll(new RegExp(`${name}_(start|end):\\s*(-?[\\d.]+)`, 'g'))) { if (m[1] === 'start') from = Math.max(0, Number(m[2])); else if (from !== null) { out.push([from, Number(m[2])]); from = null; } }
    if (from !== null) out.push([from, total]);
    return out;
  };
  /** 要留下的段。noise：低于多少分贝算没声音；motion：画面也不动才算空段 */
  async function keep(src, { noise = -30, min = 0.5, margin = 0.3, motion = false } = {}) {
    const info = need(await probe(src), 'audio');
    let gaps = spans((await ff(['-i', src, '-vn', '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-'])).err, 'silence', info.duration);
    if (motion) { need(info, 'video'); gaps = overlap(gaps, spans((await ff(['-i', src, '-an', '-vf', `scale=320:-2,freezedetect=n=-50dB:d=${min}`, '-f', 'null', '-'])).err, 'freeze', info.duration)); }
    return { info, ranges: keepRanges(info.duration, gaps, margin) };
  }

  /** 把几段接成一个文件（重新编码，切在准确的时间上） */
  async function cut(src, ranges, file) {
    const info = await probe(src), n = ranges.length, fps = Math.min(120, info.video?.fps || 30), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-cut-'));
    if (!info.video && !info.audio) throw new Error('这个文件没有画面也没有声音');
    try {
      // 一段一个输入，从那附近开始读：长录像里剪几小段不用从头解码
      const inputs = ranges.flatMap(([a, b]) => ['-ss', String(a), '-t', String(round(b - a)), '-i', src]);
      const parts = ranges.map((_, i) => `${info.video ? `[${i}:v:0]fps=${fps},setpts=PTS-STARTPTS[v${i}];` : ''}${info.audio ? `[${i}:a:0]aresample=48000:async=1:first_pts=0,asetpts=PTS-STARTPTS[a${i}];` : ''}`).join('\n');
      fs.writeFileSync(path.join(dir, 'f.txt'), `${parts}\n${ranges.map((_, i) => `${info.video ? `[v${i}]` : ''}${info.audio ? `[a${i}]` : ''}`).join('')}concat=n=${n}:v=${info.video ? 1 : 0}:a=${info.audio ? 1 : 0}${info.video ? '[v]' : ''}${info.audio ? '[a]' : ''}`);
      await ff(['-v', 'error', '-n', ...inputs, '-/filter_complex', path.join(dir, 'f.txt'), ...(info.video ? ['-map', '[v]', '-c:v', 'libx264', '-crf', '18', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] : []), ...(info.audio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : []), file]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    return probe(file);
  }

  async function beats(src, { from = 0, to } = {}) {
    need(await probe(src), 'audio');
    const { out } = await ff(['-v', 'error', '-ss', String(from), ...(to ? ['-t', String(to - from)] : ['-t', '1200']), '-i', src, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { raw: true });
    const y = new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + (out.length & ~3))), r = beatsOf(y), up = l => l.map(t => round(t + from));
    return { bpm: r.bpm, from, beats: up(r.beats), strong: up(r.strong) };
  }

  /** 两遍 loudnorm：先量再调，画面不动 */
  async function loud(src, file, { lufs = -14, tp = -1.5 } = {}) {
    const info = need(await probe(src), 'audio'), want = `loudnorm=I=${lufs}:TP=${tp}:LRA=11`;
    const measure = async f => { const { err } = await ff(['-i', f, '-vn', '-af', `${want}:print_format=json`, '-f', 'null', '-']); return JSON.parse(err.slice(err.lastIndexOf('{'), err.lastIndexOf('}') + 1)); };
    const m = await measure(src);
    if (!Number.isFinite(Number(m.input_i))) throw new Error('整段都没有声音，调不了');
    await ff(['-v', 'error', '-n', '-i', src, '-map', '0:v?', '-map', '0:a:0', '-af', `${want}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`, '-c:v', 'copy', '-ar', '48000', ...(/\.(mp4|mov|mkv|m4a)$/i.test(file) ? ['-c:a', 'aac', '-b:a', '192k'] : []), file]);
    return { before: Number(m.input_i), after: Number((await measure(file)).input_i), info };
  }
  return { probe, sheet, changes, scenes, keep, cut, beats, loud, stop: () => { for (const c of running) c.kill(); } };
}

const ACTIONS = { probe: '时长、画面大小、帧率、有没有声音', sheet: '按时间抽帧拼成一张图，用来看内容。every 每几秒一张，或 count 一共几张；from、to 只看一段', scenes: '找镜头切换点，出每个镜头的起止和一张拼图。threshold 默认 24，越小越敏感；闪光也会算成切换，看拼图挑掉', trim: '找出没声音的空段，给出要留下的段。motion 填 true 时画面也不动才算空段；render 填 true 顺便剪出来', cut: '按 ranges 剪出几段接成一个', beats: '找音乐的速度、每一拍、重拍，用来卡点', loud: '统一响度，默认 -14 LUFS，画面不动' };
const LIST = 60;

/** 给 bot 的一个动作：路径要在它能用的文件夹里（guard 就是命令行、写文件用的那道），已有的文件不覆盖 */
function forBot(api, { cwd, guard }) {
  const at = (tool, p) => { const f = path.resolve(cwd, String(p)), no = guard(tool, { path: f, file_path: f }); if (no) throw new Error(no.reason); return f; };
  return async a => {
    if (!ACTIONS[a.action]) throw new Error(`action 只有：${Object.keys(ACTIONS).join('、')}`);
    if (!a.file) throw new Error('没给 file');
    const src = at('read', a.file), name = path.basename(src, path.extname(src));
    if (!isFile(src)) throw new Error(`没有这个文件：${src}`);
    const target = (end, exts) => {   // 没说存哪就放在原文件旁边；重名往后编号
      if (a.out) {
        const f = at('write', a.out), ext = path.extname(f).slice(1).toLowerCase();
        if (!exts.includes(ext)) throw new Error(`out 要以 .${exts.join(' / .')} 结尾`);
        if (fs.existsSync(f)) throw new Error(`已经有这个文件了，换个名字：${f}`);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        return f;
      }
      for (let i = 1; ; i++) { const f = path.join(path.dirname(src), `${name}_${end}${i > 1 ? i : ''}.${exts[0]}`); if (!fs.existsSync(f)) return at('write', f); }
    };
    const clean = async (f, run) => { try { return await run(); } catch (e) { fs.rmSync(f, { force: true }); throw e; } };   // 做到一半的不留
    const info = await api.probe(src), end = info.duration, from = num(a.from, 'from', { min: 0, max: end, def: 0 }), to = num(a.to, 'to', { min: 0, max: end + 1, def: end });
    if (to <= from) throw new Error('to 要比 from 晚');
    const vext = info.video ? ['mp4', 'mov', 'mkv'] : ['m4a', 'mp4'];
    if (a.action === 'probe') return JSON.stringify(info, null, 1);
    if (a.action === 'sheet') {
      if (!info.video) throw new Error('这个文件没有画面');
      const every = num(a.every, 'every', { min: 0.05 }), n = every ? Math.floor((to - from) / every) + 1 : Math.round(num(a.count, 'count', { min: 1, max: 60, def: 24 }));
      if (n > 60) throw new Error(`这样有 ${n} 格，太多了：一张最多 60 格，every 填大点，或用 from、to 分几张`);
      const times = Array.from({ length: n }, (_, i) => Math.min(every ? from + i * every : from + (to - from) * (i + 0.5) / n, Math.max(0, end - 0.1))), f = target('拼图', ['png', 'jpg']);
      await clean(f, () => api.sheet(src, times.map(t => [t, stamp(t)]), f));
      return `存好了：${f}（${n} 格，每格写着时间）。用 read 打开看`;
    }
    if (a.action === 'scenes') {
      const l = await api.scenes(src, { threshold: num(a.threshold, 'threshold', { min: 1, max: 100, def: 24 }), min: num(a.min, 'min', { min: 0, max: 60, def: 0.5 }) }), f = target('镜头', ['png', 'jpg']);
      await clean(f, () => api.sheet(src, l.slice(0, LIST).map((s, i) => [(s.start + s.end) / 2, `#${i + 1} ${stamp(s.start)} (${s.len.toFixed(1)}s)`]), f));
      return `${l.length} 个镜头，每个取中间一帧拼成：${f}${l.length > LIST ? `（只拼了前 ${LIST} 个）` : ''}\n${l.slice(0, 200).map((s, i) => `#${i + 1} ${s.start} - ${s.end}（${s.len} 秒）`).join('\n')}`;
    }
    if (a.action === 'trim') {
      const r = await api.keep(src, { noise: num(a.noise, 'noise', { min: -90, max: 0, def: -30 }), min: num(a.min, 'min', { min: 0.1, max: 60, def: 0.5 }), margin: num(a.margin, 'margin', { min: 0, max: 5, def: 0.3 }), motion: a.motion === true }), kept = r.ranges.reduce((s, [x, y]) => s + y - x, 0);
      if (!r.ranges.length) return '整段都是空的，没有要留的。noise 填低一点（比如 -45）再试';
      const text = `留 ${kept.toFixed(1)} 秒 / 共 ${end.toFixed(1)} 秒，${r.ranges.length} 段：\n${JSON.stringify(r.ranges)}`;
      if (a.render !== true) return `${text}\n要剪出来：render 填 true，或者改好 ranges 用 cut`;
      if (r.ranges.length > 200) throw new Error(`有 ${r.ranges.length} 段，太碎了：min 或 margin 填大点`);
      const f = target('去空段', vext);
      return `${text}\n剪好了：${f}（${(await clean(f, () => api.cut(src, r.ranges, f))).duration} 秒）`;
    }
    if (a.action === 'cut') {
      const l = Array.isArray(a.ranges) ? a.ranges.map(r => [num(r?.[0], '开始', { min: 0, max: end }), num(r?.[1], '结束', { min: 0, max: end + 0.5 })]) : [];
      if (!l.length || l.length > 200 || l.some(([x, y]) => x === undefined || y === undefined || y - x < 0.04)) throw new Error('ranges 写成 [[开始秒, 结束秒], …]，每段结束要比开始晚，最多 200 段');
      const f = target('剪', vext);
      return `剪好了：${f}（${l.length} 段，${(await clean(f, () => api.cut(src, l.map(([x, y]) => [x, Math.min(y, end)]), f))).duration} 秒）`;
    }
    if (a.action === 'beats') {
      const r = await api.beats(src, { from, to: a.to ? to : undefined });
      return r.beats.length ? `约 ${r.bpm} 拍/分，${r.beats.length} 拍\n重拍：${JSON.stringify(r.strong)}\n每一拍：${JSON.stringify(r.beats)}` : '没找到稳定的拍子';
    }
    const f = target('响度', info.video ? [...new Set([path.extname(src).slice(1).toLowerCase(), 'mp4', 'mov', 'mkv'])].filter(x => vext.includes(x)) : ['m4a', 'mp3', 'wav', 'flac']), r = await clean(f, () => api.loud(src, f, { lufs: num(a.lufs, 'lufs', { min: -40, max: -5, def: -14 }), tp: num(a.tp, 'tp', { min: -9, max: 0, def: -1.5 }) }));
    return `存好了：${f}（${r.before} → ${r.after} LUFS）`;
  };
}

module.exports = { make, forBot, find, installer, keepRanges, overlap, beatsOf, ACTIONS, VERSION, URL, SHA256 };
