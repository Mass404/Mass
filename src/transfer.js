// 两台 Mass 在局域网里直接传文件（12-23 用户：两个 mass 能直接传文件吗，比如视频这些）。不经过 GitHub，大小只看对方硬盘。不碰 electron。
//
// 走 link.js 开的那个端口、那把钥匙。文件按内容的 SHA-256 认：
//   GET  /file/<sha>?name=&size=        对方收到多少了 { have } 或 { done, path }
//   PUT  /file/<sha>?name=&size=&at=    从 at 接着写，一次最多 CHUNK
//   POST /file/<sha>?name=&size=&by=    收齐了，核对整份再改成正式名字 { path }
// 要传的记在本机 outbox.json：对方没开就等，Mass 重启接着传。收到的只放进「收到的文件」，不打开不运行。
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const link = require('./link');

const CHUNK = 64 * 1024 * 1024;          // Node 的服务端一个请求最多收 5 分钟，所以分段；断了也最多重传一段
const SPARE = 2 * 1024 * 1024 * 1024;    // 收完至少还剩 2 GB
const GIVE_UP = 3 * 86400e3, KEEP = 30;  // 三天都没连上就算了；传完的留最近 30 条
const wait = ms => new Promise(r => setTimeout(r, ms));
const statOf = f => { try { return fs.statSync(f); } catch { return null; } };
const sizeText = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

function sha(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file, { highWaterMark: 1 << 20 }).on('data', c => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

/** 对方说的名字只当名字用：最多两层文件夹，去掉 .. 、盘符和 Windows 不认的字 */
function safeName(raw) {
  const parts = String(raw || '').split(/[\\/]+/).map(s => s.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 120)).filter(Boolean)
    .map(s => (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s)).slice(-3);
  return parts.length ? parts.join('/') : '文件';
}

// ---------------------------------------------------------------- 收
function receiver({ dir, onDone = () => {}, free = d => { const s = fs.statfsSync(d); return s.bavail * s.bsize; } }) {
  const busy = new Set();
  const partOf = id => path.join(dir(), '.part', id);
  async function finish(id, name, size, by) {
    const part = partOf(id);
    if (await sha(part) !== id) { fs.rmSync(part, { force: true }); return { code: 409, error: '收到的和原件不一样，重新传' }; }
    const want = path.join(dir(), ...name.split('/')), ext = path.extname(want), base = want.slice(0, want.length - ext.length);
    fs.mkdirSync(path.dirname(want), { recursive: true });
    let to = want;
    for (let i = 2; fs.existsSync(to); i++) to = `${base} (${i})${ext}`;   // 重名不覆盖
    fs.renameSync(part, to);
    onDone({ path: to, name: path.basename(to), size, by });
    return { code: 200, path: to };
  }
  /** link.serve 验过钥匙才交过来 */
  return async function handle(req, res) {
    const reply = (code, body) => { if (!res.headersSent) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); } };
    const u = new URL(req.url, 'http://x'), id = /^\/file\/([a-f0-9]{64})$/.exec(u.pathname)?.[1], size = Number(u.searchParams.get('size')), name = safeName(u.searchParams.get('name'));
    if (!id || !Number.isSafeInteger(size) || size < 0) return reply(400, { error: '认不出要传什么' });
    if (busy.has(id)) return reply(423, { error: '这份正在收' });
    busy.add(id);
    try {
      const part = partOf(id), have = statOf(part)?.size || 0;
      if (req.method === 'GET') {
        const old = path.join(dir(), ...name.split('/'));   // 同名又一模一样的，不用再传
        if (statOf(old)?.size === size && await sha(old) === id) return reply(200, { done: true, path: old });
        fs.mkdirSync(path.dirname(part), { recursive: true });
        if (free(dir()) < size - have + SPARE) return reply(507, { error: `那台硬盘不够放：要 ${sizeText(size)}，还得留 2 GB` });
        if (!have) fs.writeFileSync(part, '');
        return reply(200, { have });
      }
      if (req.method === 'PUT') {
        const at = Number(u.searchParams.get('at')), len = Number(req.headers['content-length']);
        if (at !== have || !statOf(part)) return reply(409, { error: '接不上', have });
        if (!(len > 0) || len > CHUNK || at + len > size) return reply(400, { error: '这一段的大小不对' });
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(part, { flags: 'a' });
          out.on('error', reject); out.on('close', resolve);
          req.on('error', () => out.end()); req.on('close', () => { if (!req.complete) out.end(); });   // 断了：收到的留着，下次从这里接
          req.pipe(out);
        });
        return reply(200, { have: statOf(part).size });
      }
      if (req.method === 'POST') {
        if (have !== size || !statOf(part)) return reply(409, { error: '还没收齐', have });
        const r = await finish(id, name, size, String(u.searchParams.get('by') || '').slice(0, 40));
        return reply(r.code, r);
      }
      reply(405, { error: '不会这个' });
    } catch (e) { reply(500, { error: `那台存不下来：${e.message}` }); } finally { busy.delete(id); }
  };
}

// ---------------------------------------------------------------- 发
const offline = m => Object.assign(new Error(m), { offline: true });
function ask(peer, ip, method, id, q, { body, length = 0, signal, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: ip, port: peer.lan.port || link.PORT, path: `/file/${id}?${new URLSearchParams(q)}`, method, timeout, signal, headers: { Authorization: `Bearer ${peer.lan.key}`, 'Content-Length': length } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('error', () => reject(offline('断开了')));
      res.on('end', () => { let v = {}; try { v = JSON.parse(t); } catch { /* 旧版回空的 */ } resolve({ code: res.statusCode, ...v }); });
    });
    req.on('timeout', () => req.destroy(offline('没有回应')));
    req.on('error', e => reject(e.name === 'AbortError' ? e : offline(e.message)));
    if (body) { body.on('error', e => req.destroy(e)); body.pipe(req); } else req.end();
  });
}

/** 传一个文件给一台，返回它在那台的路径。连不上抛 offline 的错，别的错重试也没用 */
async function send(peer, { file, name, id, size, by = '' }, { onProgress = () => {}, signal, chunk = CHUNK } = {}) {
  const lan = peer?.lan, q = { name, size, by };
  if (!lan?.key || !lan.ips?.length) throw offline('那台没登记局域网地址');
  let ip = '', st;
  for (const x of [...new Set([peer.lastIp, ...lan.ips])].filter(x => x && link.privateV4(x))) {
    try { st = await ask(peer, x, 'GET', id, q, { signal, timeout: 120000 }); ip = x; break; } catch (e) { if (e.name === 'AbortError') throw e; }
  }
  if (!ip) throw offline('连不上那台');
  peer.lastIp = ip;
  const check = r => {
    if (r.code === 404) throw new Error('那台的 Mass 还是旧版，更新了才能收');
    if (r.code === 401) throw offline('钥匙对不上，等下次同步');
    if (r.code === 423) throw offline('那台还在收这一份');
    if (r.code !== 200 && r.code !== 409) throw new Error(r.error || `那台回了 ${r.code}`);
    return r;
  };
  check(st);
  if (st.done) return st.path;
  let have = st.have || 0, jumps = 0;
  while (have < size) {
    const len = Math.min(chunk, size - have), from = have;
    let sent = 0;
    const body = fs.createReadStream(file, { start: from, end: from + len - 1, highWaterMark: 1 << 20 });
    body.on('data', c => { sent += c.length; onProgress(from + sent); });
    const r = check(await ask(peer, ip, 'PUT', id, { ...q, at: from }, { body, length: len, signal }));
    if (r.code === 409 && ++jumps > 5) throw new Error('接不上，重新传');
    have = r.have || 0;
  }
  const r = check(await ask(peer, ip, 'POST', id, q, { signal, timeout: 600000 }));   // 那台要把整份再读一遍
  if (r.code !== 200) throw new Error(r.error);
  return r.path;
}

/** 要传的清单，一次传一个。peers() 给认识的电脑，changed() 让界面刷新 */
function outbox({ file, peers, changed = () => {}, now = Date.now, every = 60000 }) {
  let list = [], cur = null, timer = null;
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(v)) list = v.map(x => (x.state === '在传' ? { ...x, state: '排队' } : x)); } catch { /* 第一次 */ }
  const save = () => {
    const over = list.filter(x => x.state === '传完' || x.state === '没传成').slice(0, -KEEP);
    list = list.filter(x => !over.includes(x));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(list, null, 1)); fs.renameSync(file + '.tmp', file);
    changed();
  };
  async function one(x) {
    const st = statOf(x.file);
    if (!st?.isFile()) throw new Error('原文件不在了');
    if (!x.id || st.size !== x.size || st.mtimeMs !== x.mtime) Object.assign(x, { id: await sha(x.file), size: st.size, mtime: st.mtimeMs });
    const peer = peers().find(p => p.id === x.to);
    if (!peer) throw new Error('没有这台电脑了');
    let last = 0;
    return send(peer, x, { signal: cur.stop.signal, onProgress: n => { x.sent = n; if (now() - last > 500) { last = now(); changed(); } } });
  }
  async function pump() {
    if (cur) return;
    clearTimeout(timer);
    const tried = new Set();   // 这一轮连不上的电脑，不挡着给别台的
    for (let x; (x = list.find(y => y.state === '排队' && !tried.has(y.to)));) {
      cur = { x, stop: new AbortController() };
      x.state = '在传'; x.note = ''; save();
      try { x.path = await one(x); x.state = '传完'; x.sent = x.size; x.doneAt = now(); }
      catch (e) {
        if (cur.stop.signal.aborted) { if (cur.gone) list = list.filter(y => y !== x); else x.state = '排队'; }
        else if (e.offline && now() - x.at < GIVE_UP) { x.state = '排队'; x.note = '那台没开，等它上线'; tried.add(x.to); }
        else { x.state = '没传成'; x.note = e.offline ? '三天都没连上那台' : e.message; }
      }
      const closing = cur.closing; cur = null; save();
      if (closing) return;
    }
    if (list.some(y => y.state === '排队')) { timer = setTimeout(pump, every); timer.unref?.(); }
  }
  return {
    list: () => list.map(x => ({ ...x })),
    get: key => { const x = list.find(y => y.key === key); return x && { ...x }; },
    add({ file: f, to, name, by = '' }) {
      const st = statOf(f);
      if (!st?.isFile()) throw new Error(`没有这个文件（文件夹先打包成一个文件）：${f}`);
      const n = safeName(name || path.basename(f)), same = list.find(y => y.file === f && y.to === to && y.name === n && ['排队', '在传'].includes(y.state));
      if (same) return { ...same };
      const x = { key: crypto.randomBytes(6).toString('hex'), file: f, name: n, to, by, size: st.size, sent: 0, state: '排队', note: '', at: now() };
      list.push(x); save(); setImmediate(pump);
      return { ...x };
    },
    again(key) { const x = list.find(y => y.key === key); if (x && x.state !== '在传' && x.state !== '传完') { Object.assign(x, { state: '排队', note: '', at: now() }); save(); } pump(); },
    /** 不传了；传完的只是从清单里拿掉，两边的文件都不动 */
    drop(key) { if (cur?.x.key === key) { cur.gone = true; cur.stop.abort(); return; } list = list.filter(y => y.key !== key); save(); },
    /** 等它传完，最多 ms */
    async settle(key, ms) { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const x = this.get(key); if (!x || !['排队', '在传'].includes(x.state) || x.note) return x; } return this.get(key); },
    pump,
    stop() { clearTimeout(timer); if (cur) { cur.closing = true; cur.stop.abort(); } },
  };
}

module.exports = { receiver, send, outbox, sha, safeName, sizeText, CHUNK };
