// 两台 Mass 在同一个局域网里直接连（12-18 用户：主管两台要更实时）。不碰 electron，测试直接 require。
//
// 每台开一个局域网端口（PORT），在自己的设备登记（devices/<id>.json 的 lan）里写上本机的局域网地址和一把钥匙。
// 发的一方用对方登记里的钥匙敲门；登记在私有的数据仓库里，能看到它的人本来就能给 bot 派活，所以不比同步多给权限。
// 只收局域网地址来的请求。连不上就算了：一分钟一次的同步照样会把东西带过去，这里只是让它快。
// ask 是要等对方回话的那种（外面的 MCP 登录在那台，请它代查）：连不上才换地址再试，送到了就只送一次，那头可能已经动手了。
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { MAX, TOO_BIG, read } = require('./body.js');

const PORT = 24810;
const MAX_EVENT = 256 * 1024, MAX_REPLY = 8 * 1048576;   // 敲门的一条都很小；请那头代查可能带着文件，按 body.MAX

const privateV4 = a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(String(a || '').replace(/^::ffff:/, ''));

/** 本机的局域网 IPv4 地址（虚拟网卡也算上，连不上的会被跳过） */
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) {
    if (n.family === 'IPv4' && !n.internal && privateV4(n.address)) out.push(n.address);
  }
  return [...new Set(out)];
}

const newKey = () => crypto.randomBytes(24).toString('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/**
 * 开门。key() 给本机现在的钥匙；onEvent(body, from) 处理收到的一条；onAsk(body) 的返回值回给对方；onFile(req, res) 收文件（transfer.js）。
 * 返回 { close, port }；端口被占（另一个 Mass 开着）时 port 为 0，不抛错。
 */
function serve({ key, onEvent, onAsk, onFile, port = PORT, host = '0.0.0.0' }) {
  const server = http.createServer((req, res) => {
    const done = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(body ? JSON.stringify(body) : ''); };
    if (!privateV4(req.socket.remoteAddress)) return done(403, { error: 'lan only' });
    const file = onFile && req.url.startsWith('/file/');
    const ask = onAsk && req.url === '/ask';
    if (!file && (req.method !== 'POST' || (req.url !== '/event' && !ask))) return done(404, { error: 'not found' });
    const k = key();
    if (!k || !same(req.headers.authorization || '', `Bearer ${k}`)) return done(401, { error: 'unauthorized' });
    if (file) return onFile(req, res);
    read(req, ask ? MAX : MAX_EVENT).then(raw => {
      if (raw === null) return ask ? done(200, { error: TOO_BIG }) : done(413, { error: 'too big' });
      let body;
      try { body = JSON.parse(raw); } catch { return done(400, { error: 'bad json' }); }
      if (ask) return void Promise.resolve().then(() => onAsk(body)).then(value => done(200, { value }), e => done(200, { error: String(e?.message || e) }));
      try { onEvent(body, req.socket.remoteAddress); done(204); } catch (e) { done(500, { error: String(e.message || e) }); }
    });
  });
  const state = { port: 0 };
  server.on('error', () => { state.port = 0; });
  server.listen(port, host, () => { state.port = server.address().port; });
  return { close: () => server.close(), get port() { return state.port; } };
}

const ipsOf = peer => [peer.lastIp, ...peer.lan.ips].filter((x, i, a) => x && a.indexOf(x) === i && privateV4(x));

/** 发一条给一台：挨个试它登记的地址，先通的算。成功返回用的地址，都不通返回 '' */
async function push(peer, body, { timeout = 1500 } = {}) {
  const lan = peer && peer.lan;
  if (!lan || !lan.key || !Array.isArray(lan.ips)) return '';
  const data = JSON.stringify(body);
  for (const ip of ipsOf(peer)) {
    const ok = await new Promise(resolve => {
      const req = http.request({ host: ip, port: lan.port || PORT, path: '/event', method: 'POST', timeout,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Authorization: `Bearer ${lan.key}` } },
      res => { res.resume(); resolve(res.statusCode === 204); });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(false));
      req.end(data);
    });
    if (ok) { peer.lastIp = ip; return ip; }
  }
  return '';
}

/** 问一台、等它回话。没连上（一个地址都不通）的错带 off；那头报的错原样抛出来 */
async function ask(peer, body, { timeout = 1500, wait = 130000 } = {}) {
  const lan = peer && peer.lan, data = JSON.stringify(body);
  for (const ip of lan && lan.key && Array.isArray(lan.ips) ? ipsOf(peer) : []) {
    const got = await new Promise((resolve, reject) => {
      let there = false, late;
      const fail = why => { clearTimeout(late); req.destroy(); if (there) reject(new Error(why)); else resolve(null); };
      const req = http.request({ host: ip, port: lan.port || PORT, path: '/ask', method: 'POST', agent: false,   // 每次新开一条，才知道是没连上还是连上了没回
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Authorization: `Bearer ${lan.key}` } }, res => {
        if (res.statusCode !== 200) { res.resume(); clearTimeout(late); return resolve(null); }   // 钥匙不对、旧版不认：没动过手
        const chunks = []; let size = 0;
        res.on('data', c => { size += c.length; if (size > MAX_REPLY) return fail('回的东西太大了'); chunks.push(c); });
        res.on('error', () => fail('话说到一半断了'));
        res.on('end', () => { clearTimeout(late); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('回的东西看不懂')); } });
      });
      req.on('socket', s => s.once('connect', () => { there = true; clearTimeout(late); late = setTimeout(() => fail(`等了 ${Math.round(wait / 1000)} 秒没回`), wait); }));
      req.on('error', () => fail('话说到一半断了'));
      late = setTimeout(() => fail(''), timeout);
      req.end(data);
    });
    if (!got) continue;
    peer.lastIp = ip;
    if (got.error) throw new Error(got.error);
    return got.value;
  }
  throw Object.assign(new Error('连不上'), { off: true });
}

module.exports = { PORT, serve, push, ask, lanAddresses, newKey, privateV4 };
