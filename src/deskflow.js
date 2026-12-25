// 键鼠共享：两台都开着 Mass 时，各起一份 Deskflow 的 deskflow-core（一台 server、一台 client）。
// 不碰 electron，下载、列进程、杀进程、起进程都能换成桩，测试直接 require。
//
// 放哪：
//   userData/deskflow/app/   官方 portable 版（运行时下载）。路径不带版本号，升级后防火墙规则还认得这个 exe
//   userData/deskflow/run/   配置、证书和私钥（tls/deskflow.pem）、受信指纹。只在本机
//   数据目录/devices/deskflow/<设备>.json   这台公开的：证书指纹、地址、选了谁、布局。随同步，只有本机写自己那份
//     不放 devices/<设备>.json：那份每次登记整份重写，旧版 Mass 重写时会把新字段抹掉。
//
// 信任：能写同步仓库的人能改 devices/ 里的一切。所以只认本机设置里选中的那一台，指纹在选中时记在本机（settings.json），
// 之后同步来的指纹跟它不一样就停下，等用户在本机点「重新放行」。谁当 server（谁能控制谁）也只认本机的选择。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const net = require('net');
const os = require('os');

const VERSION = '1.27.0';
const RELEASE = `https://github.com/deskflow/deskflow/releases/download/v${VERSION}`;
// 哈希抄自该版本的 sums.txt。下载时还会现取 sums.txt，三者（这里、sums.txt、下到的文件）一致才装
const ASSETS = {
  x64: { name: `deskflow-${VERSION}-win-x64-portable.zip`, sha256: '8d19004cc3625623489d96580c1b58fd13ee78185689907fd4478595f93fab9a' },
  arm64: { name: `deskflow-${VERSION}-win-arm64-portable.zip`, sha256: '86d9a02f9f2f747023de7f9808065bf4d7f922ffde67c7308061a5865d367ac2' },
};

const DEFAULT_PORT = 24800;
const SIDES = ['left', 'right', 'up', 'down'];
const OPPOSITE = { left: 'right', right: 'left', up: 'down', down: 'up' };
const PROC_NAMES = ['deskflow-core.exe', 'deskflow.exe', 'deskflow-server.exe', 'deskflow-client.exe'];

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const isId = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
const isFp = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isPort = v => Number.isInteger(v) && v >= 1024 && v <= 65535;
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// ---------------------------------------------------------------- 下载校验、解压
/** sums.txt：第一行是 Build: x，其余每行「64 位十六进制 + 两个空格 + 文件名」 */
function parseSums(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](\S.*)$/.exec(line);
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

/** zip 里的名字 → 去掉最外层目录后的相对路径段；不安全就抛错，目录项返回 null */
function safeParts(name) {
  const bad = () => new Error(`压缩包里有不安全的路径：${name}`);
  if (/[\\:\0]/.test(name) || name.startsWith('/')) throw bad();
  const dir = name.endsWith('/');
  const parts = (dir ? name.slice(0, -1) : name).split('/');
  // Windows 会吃掉结尾的点和空格，「.. 」也能爬上去；设备名写不成普通文件
  if (parts.some(p => !p || /[. ]$/.test(p) || /[<>"|?*\x00-\x1f]/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(p))) throw bad();
  return dir ? null : parts;
}

/** 读 zip 中央目录，返回 [{ parts, data }]。全部检查完、全部解出来才返回，写盘是调用方的事 */
function readZip(buf, maxBytes = 512 * 1024 * 1024) {
  let end = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('不是 zip 文件');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 目录读不懂');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const packed = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const attrs = buf.readUInt32LE(p + 38), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    const parts = safeParts(name);
    if (((attrs >>> 16) & 0o170000) === 0o120000) throw new Error(`压缩包里有符号链接：${name}`);
    if (!parts) continue;
    if (flags & 1) throw new Error('压缩包是加密的');
    total += size;
    if (total > maxBytes) throw new Error('压缩包解出来太大');
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error('zip 条目读不懂');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + packed);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
    else throw new Error(`zip 压缩方式不认识：${method}`);
    if (data.length !== size) throw new Error(`zip 条目大小不对：${name}`);
    out.push({ parts, data });
  }
  if (!out.length) throw new Error('压缩包是空的');
  // 官方包最外面套一层 deskflow-<版本>-win-<架构>-portable/，剥掉
  const top = out[0].parts[0];
  if (out.every(e => e.parts.length > 1 && e.parts[0] === top)) for (const e of out) e.parts = e.parts.slice(1);
  return out;
}

/**
 * 下载并装到 appDir。fetchBuf(url) → Buffer。
 * 校验不过什么都不留；先写到 appDir.new，齐了再改名，半截的不会被当成装好了。
 * signal 触发就不等下载了、直接抛错；迟到的内容不落盘（两次下载之后的解压、写盘都是同步的）。
 */
async function install(appDir, { fetchBuf: rawFetch, arch = process.arch, asset = ASSETS[arch], signal }) {
  if (!asset) throw new Error(`Deskflow 没有 ${arch} 的 Windows 版`);
  const fetchBuf = url => new Promise((resolve, reject) => {
    const abort = () => reject(new Error('下载取消了'));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve(rawFetch(url)).then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
  });
  const official = parseSums((await fetchBuf(`${RELEASE}/sums.txt`)).toString('utf8')).get(asset.name);
  if (!official) throw new Error('官方 sums.txt 里没有这个文件');
  if (official !== asset.sha256) throw new Error('官方 sums.txt 跟 Mass 记的哈希不一样，没装');
  const zipFile = `${appDir}.zip.part`;
  const tmp = `${appDir}.new`;
  fs.mkdirSync(path.dirname(appDir), { recursive: true });
  try {
    fs.writeFileSync(zipFile, await fetchBuf(`${RELEASE}/${asset.name}`));
    const buf = fs.readFileSync(zipFile);
    if (sha256(buf) !== official) throw new Error('下载的文件校验不过，已删掉');
    const entries = readZip(buf);
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const e of entries) {
      const to = path.join(tmp, ...e.parts);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, e.data, { flag: 'wx' });
    }
    if (!fs.existsSync(path.join(tmp, 'deskflow-core.exe'))) throw new Error('压缩包里没有 deskflow-core.exe');
    ensureMarker(tmp);
    fs.writeFileSync(path.join(tmp, '.mass-version'), VERSION);
    fs.rmSync(appDir, { recursive: true, force: true });
    fs.renameSync(tmp, appDir);
  } finally {
    fs.rmSync(zipFile, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const installed = appDir => {
  try { return fs.readFileSync(path.join(appDir, '.mass-version'), 'utf8') === VERSION && fs.existsSync(path.join(appDir, 'deskflow-core.exe')); } catch { return false; }
};

/**
 * exe 旁边有 settings/Deskflow.conf，Deskflow 才算 portable：设置目录 = -s 指的那个文件所在目录。
 * 没有的话它会去读写 C:\ProgramData\Deskflow（证书、受信指纹都在那），跟用户自己装的那份混到一起。
 */
function ensureMarker(appDir) {
  const f = path.join(appDir, 'settings', 'Deskflow.conf');
  if (fs.existsSync(f)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, ' ');
}

// ---------------------------------------------------------------- 证书
// Deskflow 要一个 PEM：私钥 + 自签证书写在同一个文件里。它只按证书 DER 的 SHA-256 认对方，不看链、不看有效期。
// node 没有签证书的接口，这里手拼最小的 X.509 v1。
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const len = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
}

function makePem() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sigAlg = der(0x30, der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), der(0x05));   // sha256WithRSAEncryption
  const name = der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('Deskflow')))));
  const serial = crypto.randomBytes(8);
  serial[0] = (serial[0] & 0x3f) | 0x40;
  const tbs = der(0x30,
    der(0x02, serial), sigAlg, name,
    der(0x30, der(0x17, Buffer.from('250101000000Z')), der(0x17, Buffer.from('491231235959Z'))),
    name, publicKey.export({ type: 'spki', format: 'der' }));
  const cert = der(0x30, tbs, sigAlg, der(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  const certPem = `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return privateKey.export({ type: 'pkcs8', format: 'pem' }) + certPem;
}

/** PEM 里那张证书的指纹（64 位小写十六进制，跟 Deskflow 的 X509_digest 一致）。读不出或私钥配不上抛错 */
function fingerprintOf(pem) {
  const cert = new crypto.X509Certificate(pem);
  if (!cert.checkPrivateKey(crypto.createPrivateKey(pem))) throw new Error('私钥和证书配不上');
  return sha256(cert.raw);
}

/** 本机证书：有就用，没有或坏了才生成 */
function ensureCert(runDir) {
  const file = path.join(runDir, 'tls', 'deskflow.pem');
  try { return fingerprintOf(fs.readFileSync(file, 'utf8')); } catch { /* 还没有或坏了 */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pem = makePem();
  fs.writeFileSync(file, pem, { mode: 0o600 });
  return fingerprintOf(pem);
}

const dbLine = fp => `v2:sha256:${fp}\n`;

// ---------------------------------------------------------------- 地址、登记
/**
 * 这台能被局域网里另一台连的 IPv4，全部列出来（多网卡时 client 挨个试）。
 * 家用网段排前面；回环、169.254（没拿到 DHCP）、198.18/15（代理 TUN 的假地址）不要。
 */
function pickAddrs(ifaces) {
  const rank = ip => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  const out = new Set();
  for (const list of Object.values(ifaces || {})) {
    for (const a of list || []) {
      if (a.internal || !(a.family === 'IPv4' || a.family === 4) || net.isIP(a.address) !== 4) continue;
      if (/^(127\.|169\.254\.|198\.1[89]\.|0\.)/.test(a.address)) continue;
      out.add(a.address);
    }
  }
  return [...out].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 8);
}

const regDir = dataDir => path.join(dataDir, 'devices', 'deskflow');
const regFile = (dataDir, id) => path.join(regDir(dataDir), `${id}.json`);

/** 同步来的东西一律当不可信输入：逐字段检查，不合格的整份不用（这些值会写进配置文件） */
function cleanReg(raw, id) {
  if (!raw || typeof raw !== 'object' || raw.id !== id || !isId(id) || !isFp(raw.fingerprint)) return null;
  return {
    id, on: raw.on === true, fingerprint: raw.fingerprint,
    addrs: (Array.isArray(raw.addrs) ? raw.addrs : []).filter(a => typeof a === 'string' && net.isIP(a) === 4).slice(0, 8),
    peer: isId(raw.peer) ? raw.peer : '',
    server: isId(raw.server) ? raw.server : '',
    side: SIDES.includes(raw.side) ? raw.side : 'right',
    port: isPort(raw.port) ? raw.port : DEFAULT_PORT,
    rev: Number.isSafeInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0,
  };
}

function readRegs(dataDir) {
  let files = [];
  try { files = fs.readdirSync(regDir(dataDir)); } catch { return new Map(); }
  const out = new Map();
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const id = f.slice(0, -5);
    const r = cleanReg(readJson(path.join(regDir(dataDir), f), null), id);
    if (r) out.set(id, r);
  }
  return out;
}

/** 内容没变就不写：这个目录是要 git 提交的 */
function publish(dataDir, reg) {
  const file = regFile(dataDir, reg.id);
  const text = JSON.stringify(reg, null, 2);
  try { if (fs.readFileSync(file, 'utf8') === text) return false; } catch { /* 还没有 */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

// ---------------------------------------------------------------- 工作台那份
// 工作台的键鼠共享插件每 15 秒看一次：它的 core 没在跑就重写 bin/run/Deskflow.conf 再起（带 --new-instance，Deskflow 的单实例检查挡不住）。
// 写不了这个文件它就不起，所以「停工作台那份」= 把这个文件设成只读 + 停 core；还原 = 改回可写，它下一轮自己接回去。
const coreOf = root => path.win32.join(root, 'plugins', 'deskflow', 'bin', 'deskflow', 'deskflow-core.exe');
const confOf = root => path.win32.join(root, 'plugins', 'deskflow', 'bin', 'run', 'Deskflow.conf');

/** exe 正好是 <盘符:\…>\plugins\deskflow\bin\deskflow\deskflow-core.exe 时返回工作台根目录，别的一律 '' */
function workbenchRoot(exe) {
  if (typeof exe !== 'string' || !exe) return '';
  const m = /^([a-z]:\\.*[^\\])\\plugins\\deskflow\\bin\\deskflow\\deskflow-core\.exe$/i.exec(path.win32.normalize(exe));
  return m ? m[1] : '';
}

const isWorkbenchConf = f => typeof f === 'string' && path.win32.normalize(f) === f
  && /^[a-z]:\\.*[^\\]\\plugins\\deskflow\\bin\\run\\Deskflow\.conf$/i.test(f);

const writable = st => (st.mode & 0o200) !== 0;   // Windows 上只读属性就体现在这一位

/**
 * 剪贴板回传：随包的 MassScreenshot.exe 的一个独立模式（见 tools/screenshot/ClipboardRearm.cs）。
 * start / stop 都可以反复叫；它起来就退（程序坏了）的话一分钟内不再试。
 */
function clipboardHelper({ exe, spawn = (...a) => require('child_process').spawn(...a), pid = process.pid, now = Date.now, exists = fs.existsSync }) {
  let proc = null, retryAt = 0;
  return {
    start() {
      if (proc || now() < retryAt || !exists(exe())) return;
      const startedAt = now();
      const p = spawn(exe(), ['--clipboard-rearm', '--parent', String(pid)], { stdio: 'ignore', windowsHide: true });
      proc = p;
      const gone = () => {
        if (proc !== p) return;   // 我们自己停的
        proc = null;
        if (now() - startedAt < 10000) retryAt = now() + 60000;
      };
      p.once('exit', gone);
      p.on('error', gone);
    },
    stop() {
      const p = proc;
      proc = null;
      if (p) { try { p.kill(); } catch { /* 已经退了 */ } }
    },
  };
}

// ---------------------------------------------------------------- 该怎么跑
function cleanLocal(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const list = (v, ok) => (Array.isArray(v) ? v : []).filter(ok).slice(0, 8);
  return {
    on: s.on === true, held: s.held === true,
    clip: s.clip !== false,   // 剪贴板回传，默认开
    wbRoots: list(s.wbRoots, r => typeof r === 'string' && workbenchRoot(coreOf(r)) === r),   // 在这台见过的工作台
    wbLock: list(s.wbLock, isWorkbenchConf),   // 我们从可写改成只读的那几个文件，还原时只动这里面的
    wbPending: s.wbPending === true,   // 切换做到一半（或还原没做完）：下一轮要还原
    peer: isId(s.peer) ? s.peer : '',
    pin: isFp(s.pin) ? s.pin : '',
    server: isId(s.server) ? s.server : '',
    side: SIDES.includes(s.side) ? s.side : 'right',   // client 在 server 的哪边，两台存的是同一个值
    port: isPort(s.port) ? s.port : DEFAULT_PORT,
    rev: Number.isSafeInteger(s.rev) && s.rev >= 0 ? s.rev : 0,
  };
}

/** 选中的那台改了边或端口（它的 rev 更大；同 rev 听 server 的），本机跟着改。谁当 server 不跟 */
function adopt(local, me, peer) {
  if (!peer || peer.id !== local.peer || peer.fingerprint !== local.pin || peer.peer !== me || peer.server !== local.server) return local;
  if (peer.rev > local.rev || (peer.rev === local.rev && peer.id === local.server)) {
    if (peer.side !== local.side || peer.port !== local.port || peer.rev !== local.rev) return { ...local, side: peer.side, port: peer.port, rev: peer.rev };
  }
  return local;
}

/** 现在能不能连：{ run: true, role, peer } 或 { run: false, why } */
function plan(local, me, peer) {
  const no = why => ({ run: false, why });
  if (!local.on) return no('off');
  if (!local.peer || !local.pin) return no('choose');
  if (!peer || peer.id !== local.peer) return no('peer-missing');
  if (peer.fingerprint !== local.pin) return no('fingerprint');
  if (!peer.on) return no('peer-off');
  if (peer.peer !== me) return no('peer-unpaired');
  if (local.server !== me && local.server !== peer.id) return no('choose');
  if (peer.server !== local.server) return no('role');
  const role = local.server === me ? 'server' : 'client';
  if (role === 'client' && !peer.addrs.length) return no('peer-address');
  return { run: true, role, peer };
}

// ---------------------------------------------------------------- 配置
const nameOf = id => `mass-${String(id).toLowerCase().replace(/[^a-z0-9]/g, '-')}-pc`;

// QSettings 的 ini：值统一加引号（裸逗号会被读成列表），路径用正斜杠（反斜杠是转义符）
const iniValue = v => `"${String(v).replace(/[\\"]/g, '\\$&')}"`;
const iniPath = p => iniValue(String(p).replace(/\\/g, '/'));

/**
 * 这台要写的全部文件：{ 'Deskflow.conf': 内容, 'tls/trusted-clients': 内容, ... }，路径相对 runDir。
 * 受信指纹每次整份重写，里面永远只有选中的那一台。
 */
function configFiles({ runDir, me, fingerprint, local, role, peer }) {
  const mine = nameOf(me), theirs = nameOf(peer.id);
  const lines = [
    '[core]',
    `coreMode=${role === 'server' ? 2 : 1}`,
    `computerName=${mine}`,
    `port=${local.port}`,
    'processMode=1',
    '',
    '[log]',
    'level=DEBUG',   // 「连上了」只在这一级打出来；按键内容要到 VERBOSE 才会打，别调高
    'toFile=false',
    '',
    '[security]',
    'tlsEnabled=true',
    'checkPeerFingerprints=true',
    `certificate=${iniPath(path.join(runDir, 'tls', 'deskflow.pem'))}`,
    '',
  ];
  const out = {};
  if (role === 'server') {
    // 剪贴板上限默认 3 MB：截图在剪贴板里是原始位图（1920×1080 约 8 MB，2K 约 15 MB），超了 Deskflow 不传也不报。放到 64 MB（12-18 用户：文字过得来、截图过不来）
    lines.push('[server]', 'externalConfig=true', `externalConfigFile=${iniPath(path.join(runDir, 'server.conf'))}`, 'enableClipboard=true', 'clipboardSize=64', '');
    // 1.27 里「有哪些电脑」从设置里的 computer_* 组读，server.conf 只管相邻关系
    for (const n of [mine, theirs]) lines.push(`[computer_${n}]`, `name=${n}`, '');
    const side = local.side;
    out['server.conf'] = [
      'section: links',
      `\t${mine}:`,
      `\t\t${side} = ${theirs}`,
      `\t${theirs}:`,
      `\t\t${OPPOSITE[side]} = ${mine}`,
      'end',
      'section: options',   // 这一段得在：剪贴板之类的全局选项是读到它时才套上的
      'end',
      '',
    ].join('\n');
    out['tls/trusted-clients'] = dbLine(local.pin);
  } else {
    lines.push('[client]', `remoteHost=${iniValue(peer.addrs.join(','))}`, '');
    out['tls/trusted-servers'] = dbLine(local.pin);
  }
  out['Deskflow.conf'] = lines.join('\n');
  return out;
}

function writeConfig(runDir, files) {
  for (const f of ['server.conf', 'tls/trusted-clients', 'tls/trusted-servers']) if (!files[f]) fs.rmSync(path.join(runDir, f), { force: true });
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(runDir, f)), { recursive: true });
    fs.writeFileSync(path.join(runDir, f), text);
  }
}

// ---------------------------------------------------------------- 进程
/** tasklist /FO CSV /NH 的输出 → [{ pid, name }]，只留 deskflow 那几个。输出不像样就抛错（当成列不出来） */
function parseTasklist(text) {
  const out = [];
  let rows = 0;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^"([^"]+)","(\d+)"/.exec(line);
    if (!m) continue;
    rows++;
    if (PROC_NAMES.includes(m[1].toLowerCase())) out.push({ pid: Number(m[2]), name: m[1] });
  }
  if (!rows) throw new Error('列不出进程');
  return out;
}

const samePath = (a, b) => !!a && !!b && path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();

function systemProcs(env = process.env) {
  const { execFile } = require('child_process');
  const sys = path.join(env.SystemRoot || 'C:\\Windows', 'System32');
  const run = (exe, args) => new Promise((resolve, reject) => execFile(exe, args, { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (e, out) => (e ? reject(e) : resolve(out))));
  let known = new Map();   // 「pid 名字」→ exe：查路径要起 PowerShell，同一个进程只查一次
  return {
    /** [{ pid, name, exe }]，exe 拿不到（比如别的权限起的）就是空串 */
    async list() {
      const found = parseTasklist(await run(path.join(sys, 'tasklist.exe'), ['/FO', 'CSV', '/NH']));
      const key = p => `${p.pid} ${p.name}`;
      const unknown = found.filter(p => !known.has(key(p)));
      let paths = [];
      if (unknown.length) {
        try {
          const filter = unknown.map(p => `ProcessId=${p.pid}`).join(' OR ');
          const out = await run(path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
            `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ExecutablePath)`]);
          paths = [].concat(JSON.parse(out.trim() || '[]'));
        } catch { /* 路径查不到：当成不是我们的，偏向让开 */ }
      }
      const next = new Map();
      const out = found.map(p => {
        const exe = known.get(key(p)) || paths.find(x => x && x.ProcessId === p.pid)?.ExecutablePath || '';
        if (exe) next.set(key(p), exe);
        return { ...p, exe };
      });
      known = next;
      return out;
    },
    kill: pid => run(path.join(sys, 'taskkill.exe'), ['/PID', String(pid), '/F']),
  };
}

// ---------------------------------------------------------------- 控制器
const TEXT = {
  off: '', unseen: '等一下再试', choose: '选一台电脑', 'peer-missing': '对方还没开', fingerprint: '对方证书变了', 'peer-off': '对方没开',
  'peer-unpaired': '等对方选这台', role: '两台选的主机不一样', 'peer-address': '对方没有局域网地址',
};

const QUIET_MS = 20000;     // 停工作台那份以后，要连着这么久没有 core 冒出来才算停住（它的看门狗 15 秒一轮）
const CALM_MS = 60000;      // 我们那份好好跑着、外面没有别的：这么久才再列一次进程。列一次要把整台的程序过一遍，每 5 秒一次一直占着处理器
const SETTLE_MAX = 60000;   // 这么久还停不住就还原、报错

/**
 * deps：
 *   userData、dataDir()、me()、devices() → [{ id, name }]
 *   load() / save(obj)   本机设置里的 deskflow 那一段
 *   fetchBuf(url)、procs { list, kill }、spawn(exe, args, opts)、interfaces()、onChange()
 *   chmod(file, mode)    只用来设 / 去掉工作台那份配置的只读
 *   hooks.clipboard.start() / stop()   剪贴板回传：这台是 client、我们那份在跑、开关开着时 start，否则 stop（都会被反复叫）
 */
function make(deps) {
  const root = path.join(deps.userData, 'deskflow');
  const appDir = path.join(root, 'app');
  const runDir = path.join(root, 'run');
  const exe = path.join(appDir, 'deskflow-core.exe');
  const ownedFile = path.join(root, 'owned');   // 起过我们那份、还没确认停掉：下次启动要去找孤儿
  const spawn = deps.spawn || ((...a) => require('child_process').spawn(...a));
  const interfaces = deps.interfaces || (() => os.networkInterfaces());
  const sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const hooks = deps.hooks || {};
  const chmod = deps.chmod || ((f, mode) => fs.chmodSync(f, mode));

  let child = null;       // { proc, key, pid, connected, exited: Promise }
  let offSeq = 0;         // 用户点了几次关：切换要等二十多秒，期间点关要能打断它
  let closed = false;     // Mass 在退出：这之后什么都不许再起
  let downloading = null; // 切换前那次下载的 AbortController：点关、退出时打断它
  let step = '';          // 下载中 / 切换中
  let error = '';
  let why = 'off';
  let fails = 0, retryAt = 0, installRetryAt = 0;
  let queue = Promise.resolve();
  const serial = fn => (queue = queue.then(fn, fn));
  const changed = () => { try { deps.onChange?.(); } catch { /* 界面没了 */ } };
  const local = () => cleanLocal(deps.load());
  const save = l => deps.save(cleanLocal(l));

  const isOurs = p => samePath(p.exe, exe);

  function syncClipboard() {
    try {
      const l = local();
      if (!closed && child && child.role === 'client' && l.on && l.clip) hooks.clipboard?.start?.();
      else hooks.clipboard?.stop?.();
    } catch { /* 补丁起不来不影响键鼠共享本身 */ }
  }

  function rememberWorkbench(others) {
    const l = local();
    const roots = [...l.wbRoots];
    for (const p of others) {
      const root = workbenchRoot(p.exe);
      if (root && !roots.some(r => samePath(r, root))) roots.unshift(root);
    }
    if (roots.length !== l.wbRoots.length) save({ ...l, wbRoots: roots });
  }

  const statConf = conf => {
    try { const st = fs.lstatSync(conf); return st.isFile() && st.nlink === 1 ? st : null; } catch { return null; }
  };

  /** 把这几个工作台配置设成只读。改之前先记进本机设置：记完就崩了也认得、还原得了 */
  function lockWorkbench(confs) {
    for (const conf of confs) {
      const st = statConf(conf);
      if (!st) throw new Error(`认出了工作台的键鼠共享，但动不了它的配置（${conf}），没有切换`);
      if (!writable(st)) continue;   // 本来就只读（不记，还原时不碰）或上次我们设的（已经记着）
      const l = local();
      save({ ...l, wbPending: true, wbLock: [...l.wbLock.filter(f => !samePath(f, conf)), conf] });
      chmod(conf, 0o444);
      if (writable(fs.lstatSync(conf))) throw new Error(`工作台的配置设不成只读（${conf}），没有切换`);
    }
  }

  /** 我们设的只读全部改回来。改不回来的留在记录里、下一轮再试，返回它们 */
  function unlockWorkbench() {
    const l = local();
    if (!l.wbLock.length && !l.wbPending) return [];
    const left = [];
    for (const conf of l.wbLock) {
      try {
        const st = fs.lstatSync(conf);
        if (st.isFile() && !writable(st)) chmod(conf, 0o666);
      } catch (e) { if (e.code !== 'ENOENT') left.push(conf); }   // 文件没了就没什么可还原的
    }
    save({ ...local(), wbLock: left, wbPending: left.length > 0 });
    return left;
  }

  /** 私钥所在的目录落在数据目录里就什么都不做（数据目录会被 git 推走） */
  function checkPrivate() {
    const real = p => { let cur = path.resolve(p); const tail = []; for (;;) { try { return path.join(fs.realpathSync.native(cur), ...tail); } catch { const up = path.dirname(cur); if (up === cur) return path.resolve(p); tail.unshift(path.basename(cur)); cur = up; } } };
    const rel = path.relative(real(deps.dataDir()), real(runDir));
    if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw new Error('数据目录包着这台的私钥目录，键鼠共享不能开');
  }

  function stopChild() {
    const c = child;
    if (!c) return Promise.resolve();
    child = null;
    try { c.proc.kill(); } catch { /* 已经退了 */ }
    syncClipboard();
    // 等它真的退出；一直不退也不卡死队列，下一轮列进程时会当孤儿再杀一次
    let timer;
    return Promise.race([c.exited, new Promise(r => { timer = setTimeout(r, 3000); })]).finally(() => clearTimeout(timer));
  }

  // 排查用：Deskflow 输出里跟连接、剪贴板有关的行记在本机 run/deskflow.log（不同步，超过 256KB 砍掉前一半）。
  // 按键内容在 DEBUG 级不打，这些行里没有输入的东西（12-18 查「客机剪贴板过不来」加的）
  function logLines(text) {
    try {
      const keep = text.split(/\r?\n/).filter(x => /clipboard|grab|connect|leav|enter|error|warn/i.test(x));
      if (!keep.length) return;
      const file = path.join(runDir, 'deskflow.log');
      fs.appendFileSync(file, keep.map(x => `${new Date().toISOString()} ${x}`).join('\n') + '\n');
      if (fs.statSync(file).size > 256 * 1024) { const all = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, all.slice(all.length / 2)); }
    } catch { /* 记不下来不影响键鼠共享 */ }
  }

  function startChild(p, l, fingerprint) {
    const files = configFiles({ runDir, me: deps.me(), fingerprint, local: l, role: p.role, peer: p.peer });
    writeConfig(runDir, files);
    ensureMarker(appDir);
    fs.writeFileSync(ownedFile, '');
    const proc = spawn(exe, [p.role, '-s', path.join(runDir, 'Deskflow.conf')], { cwd: appDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let done;
    const c = { proc, key: JSON.stringify(files), role: p.role, connected: false, startedAt: now(), exited: new Promise(r => (done = r)) };
    child = c;
    const onData = buf => {
      const before = c.connected;
      logLines(String(buf));
      for (const line of String(buf).split(/\r?\n/)) {
        if (/client ".*" has connected|connected to server/.test(line) && !/disconnected/.test(line)) c.connected = true;
        else if (/client ".*" has disconnected|disconnected from server/.test(line)) c.connected = false;
      }
      if (c.connected !== before) {
        // 剪贴板回传：Deskflow 每次新连上都当「剪贴板不是我的」，用户下一次复制它不报。重起补丁，补丁一起来就先打一次标记
        if (c.connected && c.role === 'client') { try { hooks.clipboard?.stop?.(); } catch { /* 没在跑 */ } syncClipboard(); }
        changed();
      }
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    const gone = (code, message) => {
      done();
      if (child !== c) return;   // 我们自己停的
      child = null;
      syncClipboard();
      if (code === 5) { quietAt = 0; save({ ...local(), held: true }); why = 'held'; }   // 5 = 已经有一份 deskflow-core 在跑
      else {
        fails = now() - c.startedAt > 60000 ? 1 : fails + 1;
        retryAt = now() + [5000, 15000, 60000, 300000][Math.min(fails, 4) - 1];
        error = message || `Deskflow 退出了（${code}）`;
      }
      changed();
    };
    proc.once('exit', code => gone(code));
    proc.once('error', e => gone(null, `Deskflow 起不来：${e.message}`));
    syncClipboard();
  }

  /** 列出来分成 我们的 / 别人的。列不出来返回 null（调用方按「有别人的」处理） */
  async function survey() {
    let all;
    try { all = await deps.procs.list(); } catch { return null; }
    const mine = [], others = [];
    for (const p of all) (isOurs(p) || (child && child.proc.pid === p.pid) ? mine : others).push(p);
    return { mine, others };
  }

  async function killOrphans(mine) {
    let left = 0;
    for (const p of mine) {
      if (child && child.proc.pid === p.pid) continue;
      if (!isOurs(p)) continue;
      try { await deps.procs.kill(p.pid); } catch { left++; }
    }
    if (!left && !child) fs.rmSync(ownedFile, { force: true });
    return !left;
  }

  function announce(l, fingerprint) {
    publish(deps.dataDir(), {
      id: deps.me(), on: l.on, fingerprint, addrs: l.on ? pickAddrs(interfaces()) : [],
      peer: l.peer, server: l.server, side: l.side, port: l.port, rev: l.rev,
    });
  }

  async function reconcile() {
    if (closed) return;
    let l = local();
    if (!l.on) {
      why = 'off'; error = '';
      await stopChild();
      // 从没开过的电脑到这里什么都不做：不列进程、不生成证书、不写登记
      let clear = true;
      if (fs.existsSync(ownedFile)) { const s = await survey(); clear = !!s && await killOrphans(s.mine); }
      if (clear) unlockWorkbench();   // 我们那份确实停了才把工作台放回去，不然两份一起跑
      const file = regFile(deps.dataDir(), deps.me());
      const old = cleanReg(readJson(file, null), deps.me());
      if (old?.on) publish(deps.dataDir(), { ...old, on: false, addrs: [] });
      return;
    }
    if (l.wbPending) { unlockWorkbench(); l = local(); }   // 上次切换做到一半 Mass 就没了
    checkPrivate();
    const fingerprint = ensureCert(runDir);
    const peer = readRegs(deps.dataDir()).get(l.peer);
    const adopted = adopt(l, deps.me(), peer);
    if (adopted !== l) { l = adopted; save(l); }
    announce(l, fingerprint);

    const calm = child && !l.held && Math.abs(now() - (child.calmAt ?? -Infinity)) < CALM_MS;
    const s = calm ? { mine: [], others: [] } : await survey();
    if (closed) return;
    if (s) rememberWorkbench(s.others);
    if (!s) {
      // 这一下没列出来（电脑忙的时候 tasklist 会超时）：不等于外面有一份。在跑的接着跑，没在跑的先不起，下一轮再看
      if (!child) { why = l.held ? 'held' : 'unseen'; error = ''; }
      return;
    }
    if (s.others.length) {
      // 外面有一份：让开，并记住。它走了、连着 QUIET_MS 没再冒出来，再自己接回去
      quietAt = 0;
      await stopChild();
      await killOrphans(s.mine);
      if (!l.held) save({ ...local(), held: true });
      why = 'held'; error = '';
      return;
    }
    if (s.mine.length) await killOrphans(s.mine);
    if (child && !calm) child.calmAt = now();
    if (l.held) {
      quietAt ||= now();
      if (now() - quietAt < QUIET_MS) { await stopChild(); why = 'held'; return; }
      quietAt = 0;
      save({ ...local(), held: false });
      l = local();
    }

    const p = plan(l, deps.me(), peer);
    if (!p.run) { await stopChild(); why = p.why; error = ''; return; }
    why = '';
    if (!installed(appDir)) {
      if (now() < installRetryAt) return;
      step = '下载中'; error = ''; changed();
      try { await install(appDir, { fetchBuf: deps.fetchBuf, arch: deps.arch, asset: deps.asset }); }
      catch (e) { error = e.message; installRetryAt = now() + 5 * 60000; return; }
      finally { step = ''; }
      // 下载要一阵子：这期间可能关了开关、外面起了一份，下一轮从头查
      again();
      return;
    }
    const key = JSON.stringify(configFiles({ runDir, me: deps.me(), fingerprint, local: l, role: p.role, peer: p.peer }));
    if (child && child.key === key) return;
    await stopChild();
    if (now() < retryAt) return;
    const last = await survey();   // 起之前最后看一眼
    if (closed || !local().on) return;
    if (!last || last.others.length || last.mine.length) { again(); return; }
    error = '';
    startChild(p, l, fingerprint);
  }

  let quietAt = 0;   // 让开以后，从什么时候起外面没有别的 Deskflow
  let pending = false;
  function again() {
    if (pending || closed) return;
    pending = true;
    setImmediate(() => { pending = false; if (!closed) tick(); });
  }

  let waiting = null;   // 已经排着、还没开始的那一轮：定时器叫得再勤也只排一轮
  function tick() {
    if (waiting) return waiting;
    return (waiting = serial(async () => {
      waiting = null;
      await once();
    }));
  }

  // 跟上一轮结束时比，不跟这一轮开始时比：对方的登记是两轮之间同步进来的
  let seen = '';
  function once() {
    return (async () => {
      try { await reconcile(); }
      catch (e) { error = e.message; await stopChild(); }
      syncClipboard();   // 补丁自己死了的话这里再拉起来
      const v = JSON.stringify(view());
      if (v !== seen) { seen = v; changed(); }
    })();
  }

  /** 设备表里同名只留最近报到的那条：旧编号不再进对端下拉，也不能被新选中 */
  const latestDevices = () => {
    const newest = new Map();
    for (const d of deps.devices() || []) {
      const key = String(d.name || d.id);
      const prev = newest.get(key);
      if (!prev || String(d.lastSeen || '') > String(prev.lastSeen || '')) newest.set(key, d);
    }
    return [...newest.values()];
  };

  function set(patch) {
    if (patch.on === false) { offSeq++; downloading?.abort(); }
    return serial(async () => {
      let l = local();
      const me = deps.me();
      const regs = l.on || patch.on ? readRegs(deps.dataDir()) : new Map();
      if ('on' in patch) {
        if (patch.on) checkPrivate();
        l.on = patch.on === true;
        fails = 0; retryAt = 0; installRetryAt = 0; error = '';
      }
      if ('peer' in patch) {
        const peer = regs.get(patch.peer);
        if (!peer || peer.id === me) throw new Error('这台电脑还没开键鼠共享');
        if (!latestDevices().some(d => d.id === peer.id)) throw new Error('这台电脑的登记已经旧了，请选同名的新设备');
        // 选中这一下就是放行：指纹记在本机。对方已经选了这台的话，谁当主机、哪边、端口先照它的
        l = peer.peer === me && [me, peer.id].includes(peer.server)
          ? { ...l, peer: peer.id, pin: peer.fingerprint, server: peer.server, side: peer.side, port: peer.port, rev: peer.rev }
          : { ...l, peer: peer.id, pin: peer.fingerprint, server: me, rev: Math.max(l.rev, peer.rev) + 1 };
      }
      if ('server' in patch) {
        if (!l.peer || ![me, l.peer].includes(patch.server)) throw new Error('先选一台电脑');
        if (patch.server !== l.server) { l.side = OPPOSITE[l.side]; l.server = patch.server; }   // 界面上「另一台在哪边」不变
      }
      if ('side' in patch) {   // 界面传来的是「另一台在这台的哪边」
        if (!SIDES.includes(patch.side)) throw new Error('方向不对');
        l.side = l.server === me ? patch.side : OPPOSITE[patch.side];
      }
      if ('port' in patch) {
        const port = Number(patch.port);
        if (!isPort(port)) throw new Error('端口要在 1024–65535 之间');
        l.port = port;
      }
      if ('clip' in patch) l.clip = patch.clip === true;   // 只是这台的事，不进登记、不动 rev
      if (['server', 'side', 'port'].some(k => k in patch)) l.rev = Math.max(l.rev, regs.get(l.peer)?.rev || 0) + 1;
      save(l);
      syncClipboard();
    }).then(() => { tick(); return view(); });
  }

  /** 「重新放行」：fp 是用户在界面上看到的那个，点的时候又变了就不认 */
  function allow(fp) {
    return serial(async () => {
      const l = local();
      const peer = readRegs(deps.dataDir()).get(l.peer);
      if (!peer || !isFp(fp) || peer.fingerprint !== fp) throw new Error('对方的证书又变了，再看一眼');
      save({ ...l, pin: fp });
    }).then(() => { tick(); return view(); });
  }

  /**
   * 工作台那份停住了没有：要连着 QUIET_MS 没有 core。设只读那一刻它可能正走到「写完配置、还没起」，
   * 冒出来的这种再停一次、重新计时；冒出来的是别的、或者一直停不住，就抛错。返回 false = 中途被取消了。
   */
  async function waitQuiet(confs, cancelled) {
    const begin = now();
    let since = now();
    for (;;) {
      await sleep(1000);
      if (cancelled()) return false;
      for (const conf of confs) {
        const st = statConf(conf);
        if (!st || writable(st)) throw new Error('工作台的配置又变成可写了，没有切换');
      }
      const s = await survey();
      if (cancelled()) return false;
      if (!s) since = now();
      else if (s.others.length) {
        if (!s.others.every(p => { const r = workbenchRoot(p.exe); return r && confs.some(c => samePath(c, confOf(r))); })) throw new Error('Deskflow 停了又被拉起来，没有切换');
        for (const p of s.others) { try { await deps.procs.kill(p.pid); } catch { /* 下一圈重新列为准 */ } }
        since = now();
      } else if (now() - since >= QUIET_MS) return true;
      if (now() - begin >= SETTLE_MAX) throw new Error('停不住工作台的键鼠共享，没有切换');
    }
  }

  /** 停别人那份之前先确认我们这份起得来：登记对得上，Deskflow 装着（没装就现在装）。返回 false = 中途被取消了 */
  async function ready(cancelled) {
    const check = () => {
      checkPrivate();
      ensureCert(runDir);
      const l = local();
      const p = plan(l, deps.me(), readRegs(deps.dataDir()).get(l.peer));
      if (!p.run) throw new Error(TEXT[p.why]);
    };
    if (cancelled()) return false;
    check();
    if (installed(appDir)) return true;
    step = '下载中'; error = ''; changed();
    downloading = new AbortController();
    try {
      await install(appDir, { fetchBuf: deps.fetchBuf, arch: deps.arch, asset: deps.asset, signal: downloading.signal });
    } catch (e) {
      if (cancelled()) return false;
      throw e;
    } finally {
      downloading = null;
      step = ''; changed();
    }
    if (cancelled()) return false;
    check();   // 下载要一阵子，这期间对方可能关了、改了
    return true;
  }

  /**
   * 「切换到 Mass」：停掉外面那份，确认停了、没被拉回来，才解除让开。
   * 先过 ready()，没过的话外面那份和它的文件一样都不碰。
   * 外面那份是工作台的（或这台以前见过工作台）：先把它的配置设成只读再停，不然它 15 秒内会拉回来。
   * 没切成（报错、被取消、Mass 退出、崩溃）都把只读改回去。
   */
  function takeover() {
    const seq = offSeq;
    const cancelled = () => closed || seq !== offSeq;
    return serial(async () => {
      if (!local().on) throw new Error('键鼠共享没开');
      if (!await ready(cancelled)) return;
      step = '切换中'; error = ''; changed();
      let done = false;
      try {
        let s = await survey();
        if (!s) throw new Error('列不出这台的进程，没有切换');
        if (cancelled()) return;
        rememberWorkbench(s.others);
        const confs = [];
        const add = f => { if (!confs.some(c => samePath(c, f))) confs.push(f); };
        for (const p of s.others) { const root = workbenchRoot(p.exe); if (root) add(confOf(root)); }
        // 以前见过、这会儿没在跑的也一样设：不然它稍后起来就又是两份。配置已经不在的（卸了、挪走了）跳过
        for (const root of local().wbRoots) if (statConf(confOf(root))) add(confOf(root));
        lockWorkbench(confs);
        // 先停界面再停 core：界面活着会把 core 拉回来
        const order = [...s.others].sort((a, b) => /^deskflow\.exe$/i.test(b.name) - /^deskflow\.exe$/i.test(a.name));
        for (const p of order) { try { await deps.procs.kill(p.pid); } catch { /* 下面重新列一遍为准 */ } }
        for (let i = 0; i < 10; i++) {
          s = await survey();
          if (s && !s.others.length) break;
          await sleep(500);
        }
        if (!s || s.others.length) throw new Error('停不掉正在跑的 Deskflow，没有切换');
        if (confs.length) {
          if (!await waitQuiet(confs, cancelled)) return;
        } else {
          await sleep(2500);
          s = await survey();
          if (!s || s.others.length) throw new Error('Deskflow 停了又被拉起来，没有切换');
        }
        if (cancelled()) return;
        fails = 0; retryAt = 0;
        save({ ...local(), held: false, wbPending: false });
        done = true;
      } catch (e) {
        const left = unlockWorkbench();
        throw left.length ? new Error(`${e.message}；工作台的配置还是只读，没能改回来：${left.join('、')}`) : e;
      } finally {
        if (!done) unlockWorkbench();
        step = ''; changed();
      }
    }).then(() => { tick(); return view(); });
  }

  /** Mass 退出：同步地停掉我们起的那份（before-quit 里等不了异步）。切换做到一半就顺手还原，来不及的下次启动还原 */
  function shutdown() {
    closed = true;
    downloading?.abort();
    stopChild();
    syncClipboard();
    if (step === '切换中') { try { unlockWorkbench(); } catch { /* 记录还在，下次启动再试 */ } }
  }

  function view() {
    const l = local();
    const me = deps.me();
    const names = new Map(latestDevices().map(d => [d.id, String(d.name || d.id)]));
    const regs = l.on ? readRegs(deps.dataDir()) : new Map();
    const peers = [...regs.values()].filter(r => r.id !== me && names.has(r.id)).map(r => ({ id: r.id, name: names.get(r.id) }));
    for (const p of peers) if (peers.some(q => q.id !== p.id && q.name === p.name)) p.dup = true;
    const state = !l.on ? '' : step || error || (l.held || why === 'held' ? '别的 Deskflow 在跑'
      : child ? (child.connected ? '已连接' : child.role === 'server' ? '等对方连过来' : '连接中') : TEXT[why] || '');
    return {
      on: l.on, held: l.on && (l.held || why === 'held'), busy: !!step, state, clip: l.clip,
      peer: l.peer, peers: peers.map(p => ({ id: p.id, name: p.dup ? `${p.name} (${p.id})` : p.name })),
      changed: l.on && why === 'fingerprint' ? regs.get(l.peer)?.fingerprint || '' : '',
      here: l.server === me, side: l.server === me ? l.side : OPPOSITE[l.side], port: l.port,
    };
  }

  return { tick, set, allow, takeover, shutdown, view, idle: () => queue };
}

module.exports = {
  VERSION, RELEASE, ASSETS, DEFAULT_PORT,
  parseSums, readZip, install, installed, makePem, fingerprintOf, ensureCert,
  pickAddrs, cleanReg, readRegs, publish, cleanLocal, adopt, plan, nameOf, configFiles,
  parseTasklist, systemProcs, workbenchRoot, clipboardHelper, make,
};
