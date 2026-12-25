// node scripts/deskflow-test.cjs
// 键鼠共享。下载、列进程、杀进程、起进程全是桩：这个测试不联网、不启动 Deskflow、不碰这台电脑上的任何进程。
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), crypto = require('crypto'), tls = require('tls');
const { EventEmitter } = require('events');
const df = require('../src/deskflow.js');
const place = require('../src/place.js');
const { mergeJson } = require('../src/sync.js');

let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const errOfAsync = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const temps = [];
const tmp = tag => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `deskflow-${tag}-`)); temps.push(d); return d; };
const read = f => fs.readFileSync(f, 'utf8');
const has = f => fs.existsSync(f);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** 造一个 zip。entries: [名字, 内容, { store, mode }] */
function zip(entries) {
  const locals = [], central = [];
  let off = 0;
  for (const [name, content, o = {}] of entries) {
    const n = Buffer.from(name), raw = Buffer.from(content), data = o.store ? raw : zlib.deflateRawSync(raw);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(o.store ? 0 : 8, 8);
    l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(o.store ? 0 : 8, 10);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(((o.mode || 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(off, 42);
    locals.push(l, n, data); central.push(c, n);
    off += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, dir, e]);
}
const TOP = 'deskflow-x-portable/';
const goodZip = zip([[TOP + 'deskflow-core.exe', 'not really an exe'], [TOP + 'settings/', '', { store: true }], [TOP + 'settings/Deskflow.conf', ' ', { store: true }], [TOP + 'plugins/tls/a.dll', 'dll']]);
const assetFor = buf => ({ name: 'test-portable.zip', sha256: sha(buf) });
const fetcher = (buf, sums = `Build: 1\n${sha(buf)}  test-portable.zip\n`) => {
  const urls = [];
  const fn = async url => { urls.push(url); return url.endsWith('/sums.txt') ? Buffer.from(sums) : buf; };
  fn.urls = urls;
  return fn;
};

async function downloadTests() {
  const sums = df.parseSums('Build: 1.27.0.0\r\n' + 'a'.repeat(64) + '  one.zip\r\n' + 'B'.repeat(64) + '  two.msi\n');
  ok('sums.txt：跳过 Build 行，认 CRLF，哈希转小写', sums.size === 2 && sums.get('one.zip') === 'a'.repeat(64) && sums.get('two.msi') === 'b'.repeat(64));
  ok('钉的是官方 1.27.0 的 portable zip', df.ASSETS.x64.name === 'deskflow-1.27.0-win-x64-portable.zip' && df.ASSETS.arm64.name === 'deskflow-1.27.0-win-arm64-portable.zip');

  let root = tmp('dl'), app = path.join(root, 'app');
  let f = fetcher(goodZip);
  await df.install(app, { fetchBuf: f, asset: assetFor(goodZip) });
  ok('校验过的装上，最外层目录剥掉', read(path.join(app, 'deskflow-core.exe')) === 'not really an exe' && read(path.join(app, 'plugins', 'tls', 'a.dll')) === 'dll');
  ok('装完有 portable 标记和版本号', has(path.join(app, 'settings', 'Deskflow.conf')) && df.installed(app));
  ok('只从官方 release 下', f.urls.length === 2 && f.urls.every(u => u.startsWith('https://github.com/deskflow/deskflow/releases/download/v1.27.0/')));
  ok('装完没有留 zip 和临时目录', fs.readdirSync(root).join() === 'app');

  root = tmp('dl'); app = path.join(root, 'app');
  const evil = Buffer.concat([goodZip, Buffer.from('x')]);
  let err = await errOfAsync(() => df.install(app, { fetchBuf: async u => (u.endsWith('/sums.txt') ? Buffer.from(`${sha(goodZip)}  test-portable.zip\n`) : evil), asset: assetFor(goodZip) }));
  ok('下到的文件跟 sums 不一样：报错', /校验不过/.test(err));
  ok('校验失败：文件删干净，什么都没装', fs.readdirSync(root).length === 0);
  err = await errOfAsync(() => df.install(app, { fetchBuf: fetcher(evil), asset: assetFor(goodZip) }));
  ok('sums.txt 和文件一起被换掉：跟代码里钉的哈希对不上，不装', /不一样/.test(err) && fs.readdirSync(root).length === 0);
  err = await errOfAsync(() => df.install(app, { fetchBuf: fetcher(goodZip, 'Build: 1\n'), asset: assetFor(goodZip) }));
  ok('sums.txt 里没有这个文件名：不装', /sums\.txt 里没有/.test(err));
  err = await errOfAsync(() => df.install(app, { fetchBuf: fetcher(goodZip), arch: 'ia32' }));
  ok('没有这个架构的包：报错', /没有 ia32/.test(err));
  const noExe = zip([[TOP + 'readme.txt', 'x'], [TOP + 'other.dll', 'y']]);
  err = await errOfAsync(() => df.install(app, { fetchBuf: fetcher(noExe), asset: assetFor(noExe) }));
  ok('包里没有 deskflow-core.exe：不装，不留半截', /没有 deskflow-core/.test(err) && fs.readdirSync(root).length === 0);

  for (const [label, name, opts] of [
    ['../', TOP + '../../escape.txt'], ['开头就是 ..', '../escape.txt'], ['绝对路径', '/escape.txt'], ['盘符', 'C:/escape.txt'],
    ['反斜杠', TOP + '..\\..\\escape.txt'], ['点后带空格', TOP + '.. /escape.txt'], ['备用数据流', TOP + 'a.txt:stream'],
    ['设备名', TOP + 'NUL'], ['空路径段', TOP + 'a//b.txt'], ['目录项穿越', TOP + '../out/'], ['符号链接', TOP + 'link', { mode: 0o120777 }],
  ]) {
    root = tmp('slip'); app = path.join(root, 'deep', 'app');
    const z = zip([[TOP + 'deskflow-core.exe', 'exe'], [name, 'pwn', opts || {}]]);
    err = await errOfAsync(() => df.install(app, { fetchBuf: fetcher(z), asset: assetFor(z) }));
    ok(`解压穿越（${label}）：整包拒掉，一个文件都没落盘`, /不安全|符号链接/.test(err) && walk(root).length === 0);
  }
  ok('不是 zip：报错', /不是 zip/.test(errOf(() => df.readZip(Buffer.from('hello world, definitely not a zip file')))));
  ok('解出来超过上限：报错', /太大/.test(errOf(() => df.readZip(zip([['a/b.txt', 'x'.repeat(5000)]]), 1000))));
}

async function certTests() {
  const pem = df.makePem();
  const cert = new crypto.X509Certificate(pem);
  ok('PEM 里是私钥 + 证书，node 解得开', /BEGIN PRIVATE KEY/.test(pem) && /BEGIN CERTIFICATE/.test(pem) && /CN=Deskflow/.test(cert.subject));
  ok('自签名验得过', cert.verify(cert.publicKey));
  ok('指纹 = 证书 DER 的 SHA-256，64 位小写', df.fingerprintOf(pem) === cert.fingerprint256.replace(/:/g, '').toLowerCase());
  ok('私钥和证书配不上：抛错', !!errOf(() => df.fingerprintOf(df.makePem().replace(/-----BEGIN CERTIFICATE[\s\S]*/, pem.slice(pem.indexOf('-----BEGIN CERTIFICATE'))))));
  const dir = tmp('cert');
  const fp = df.ensureCert(dir);
  ok('证书生成一次，之后不变', df.ensureCert(dir) === fp);

  // 真的用 OpenSSL 握一次手（node 的 tls），两边都出示证书、都按指纹认人
  const other = df.makePem();
  const seen = await new Promise((resolve, reject) => {
    let clientSaw = '', serverSaw = '';
    const done = () => { if (clientSaw && serverSaw) { server.close(); resolve({ clientSaw, serverSaw }); } };
    const server = tls.createServer({ key: pem, cert: pem, requestCert: true, rejectUnauthorized: false, minVersion: 'TLSv1.2' }, s => {
      serverSaw = sha(s.getPeerCertificate().raw); s.on('error', () => {}); s.end(); done();
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const c = tls.connect({ host: '127.0.0.1', port: server.address().port, key: other, cert: other, rejectUnauthorized: false }, () => {
        clientSaw = sha(c.getPeerCertificate().raw); c.end(); done();
      });
      c.on('error', reject);
    });
    setTimeout(() => reject(new Error('握手超时')), 10000).unref();
  });
  ok('真 TLS 握手：client 看到的就是 server 的指纹', seen.clientSaw === df.fingerprintOf(pem));
  ok('真 TLS 握手：server 看到的就是 client 的指纹', seen.serverSaw === df.fingerprintOf(other));
}

function pureTests() {
  const addrs = df.pickAddrs({
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    tun: [{ family: 'IPv4', address: '198.18.0.1', internal: false }],
    ts: [{ family: 'IPv4', address: '100.101.1.2', internal: false }],
    eth: [{ family: 'IPv4', address: '10.0.0.5', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
    wifi: [{ family: 4, address: '192.168.1.20', internal: false }],
    dead: [{ family: 'IPv4', address: '169.254.3.3', internal: false }],
  });
  ok('多网卡全列出来，家用网段在前，回环 / 169.254 / TUN 假地址 / IPv6 不要', addrs.join() === '192.168.1.20,10.0.0.5,100.101.1.2');

  const fp = 'c'.repeat(64);
  const good = { id: 'bbbb2222', on: true, fingerprint: fp, addrs: ['192.168.1.9'], peer: 'aaaa1111', server: 'aaaa1111', side: 'left', port: 24800, rev: 3 };
  ok('登记：好的原样读出', JSON.stringify(df.cleanReg(good, 'bbbb2222')) === JSON.stringify(good));
  ok('登记：id 跟文件名对不上整份不用', df.cleanReg(good, 'cccc3333') === null);
  ok('登记：指纹格式不对整份不用', df.cleanReg({ ...good, fingerprint: 'zz\nv2:sha256:' + fp }, 'bbbb2222') === null);
  const dirty = df.cleanReg({ ...good, addrs: ['1.2.3.4\n[core]\nenterCommand=calc', 'evil.example', '10.0.0.9'], side: 'right = x\nend', port: '22\n', peer: 'a\nb', extra: 1 }, 'bbbb2222');
  ok('登记：地址只留 IP 字面量，往配置里塞行的值进不来', dirty.addrs.join() === '10.0.0.9' && dirty.side === 'right' && dirty.port === 24800 && dirty.peer === '' && !('extra' in dirty));

  const me = 'aaaa1111', peer = df.cleanReg(good, 'bbbb2222');
  const L = df.cleanLocal({ on: true, peer: 'bbbb2222', pin: fp, server: me, side: 'left', port: 24800, rev: 3 });
  ok('默认关', df.cleanLocal(undefined).on === false && df.plan(df.cleanLocal(undefined), me, peer).why === 'off');
  ok('没选另一台：不跑', df.plan({ ...L, peer: '', pin: '' }, me, peer).why === 'choose');
  ok('选的那台没有登记：不跑', df.plan(L, me, undefined).why === 'peer-missing');
  ok('指纹跟本机记的不一样：不跑', df.plan(L, me, { ...peer, fingerprint: 'd'.repeat(64) }).why === 'fingerprint');
  ok('对方关了：不跑', df.plan(L, me, { ...peer, on: false }).why === 'peer-off');
  ok('对方选的不是这台：不跑', df.plan(L, me, { ...peer, peer: 'cccc3333' }).why === 'peer-unpaired');
  ok('两台选的主机不一样：不跑', df.plan(L, me, { ...peer, server: 'bbbb2222' }).why === 'role');
  ok('互相选了：server', df.plan(L, me, peer).role === 'server');
  ok('做 client 但对方没地址：不跑', df.plan({ ...L, server: 'bbbb2222' }, me, { ...peer, server: 'bbbb2222', addrs: [] }).why === 'peer-address');
  ok('对方改了边（rev 更大）：跟着改', df.adopt(L, me, { ...peer, side: 'up', rev: 4 }).side === 'up');
  ok('对方的 rev 更旧：不跟', df.adopt(L, me, { ...peer, side: 'up', rev: 2 }) === L);
  ok('同 rev 各改各的：server 那份赢', df.adopt({ ...L, server: 'bbbb2222' }, me, { ...peer, server: 'bbbb2222', side: 'down' }).side === 'down' && df.adopt(L, me, { ...peer, side: 'down' }) === L);
  ok('同步来的「谁当主机」不跟（不会被远程改成受控方）', df.adopt(L, me, { ...peer, server: 'bbbb2222', rev: 99 }) === L);
  ok('指纹对不上的登记改不了边和端口', df.adopt(L, me, { ...peer, fingerprint: 'd'.repeat(64), port: 5555, rev: 99 }) === L);

  const runDir = 'C:\\Users\\张 三\\AppData\\Roaming\\Mass\\deskflow\\run';
  const s = df.configFiles({ runDir, me, local: L, role: 'server', peer });
  ok('server 配置：Deskflow.conf 全文', s['Deskflow.conf'] === [
    '[core]', 'coreMode=2', 'computerName=mass-aaaa1111-pc', 'port=24800', 'processMode=1', '',
    '[log]', 'level=DEBUG', 'toFile=false', '',
    '[security]', 'tlsEnabled=true', 'checkPeerFingerprints=true', 'certificate="C:/Users/张 三/AppData/Roaming/Mass/deskflow/run/tls/deskflow.pem"', '',
    '[server]', 'externalConfig=true', 'externalConfigFile="C:/Users/张 三/AppData/Roaming/Mass/deskflow/run/server.conf"', 'enableClipboard=true', 'clipboardSize=64', '',
    '[computer_mass-aaaa1111-pc]', 'name=mass-aaaa1111-pc', '',
    '[computer_mass-bbbb2222-pc]', 'name=mass-bbbb2222-pc', '',
  ].join('\n'));
  ok('server 配置：links 两个方向对称', s['server.conf'] === 'section: links\n\tmass-aaaa1111-pc:\n\t\tleft = mass-bbbb2222-pc\n\tmass-bbbb2222-pc:\n\t\tright = mass-aaaa1111-pc\nend\nsection: options\nend\n');
  ok('server 配置：受信 client 只有选中那台的指纹', s['tls/trusted-clients'] === `v2:sha256:${fp}\n` && !s['tls/trusted-servers']);
  for (const [side, opp] of [['right', 'left'], ['up', 'down'], ['down', 'up']]) {
    const t = df.configFiles({ runDir, me, local: { ...L, side }, role: 'server', peer })['server.conf'];
    ok(`server 配置：client 在${side}，回来走${opp}`, t.includes(`\t\t${side} = mass-bbbb2222-pc\n`) && t.includes(`\t\t${opp} = mass-aaaa1111-pc\n`));
  }
  const c = df.configFiles({ runDir, me, local: { ...L, port: 24900 }, role: 'client', peer: { ...peer, addrs: ['192.168.1.9', '10.0.0.9'] } });
  ok('client 配置：多个地址加引号写成一串，端口跟着走', c['Deskflow.conf'].includes('\n[client]\nremoteHost="192.168.1.9,10.0.0.9"\n') && c['Deskflow.conf'].includes('\nport=24900\n') && c['Deskflow.conf'].includes('\ncoreMode=1\n'));
  ok('client 配置：受信 server 只有选中那台的指纹，没有 server.conf', c['tls/trusted-servers'] === `v2:sha256:${fp}\n` && !c['server.conf'] && !c['tls/trusted-clients']);
  ok('配置里不打 VERBOSE（那一级会记按键）', !/VERBOSE/i.test(s['Deskflow.conf'] + c['Deskflow.conf']));

  const csv = '"System Idle Process","0","Services","0","8 K"\r\n"explorer.exe","4321","Console","1","99,000 K"\r\n"deskflow-core.exe","777","Console","1","12,345 K"\r\n"Deskflow.exe","778","Console","1","1 K"\r\n"deskflow-daemon.exe","5","Services","0","1 K"\r\n';
  ok('tasklist：认出 core 和界面，daemon 和别的不算', JSON.stringify(df.parseTasklist(csv)) === JSON.stringify([{ pid: 777, name: 'deskflow-core.exe' }, { pid: 778, name: 'Deskflow.exe' }]));
  ok('tasklist：server / client 旧名字也算', df.parseTasklist('"deskflow-server.exe","1"\n"deskflow-client.exe","2"\n').length === 2);
  ok('tasklist：输出不像样就抛错（当成列不出来）', !!errOf(() => df.parseTasklist('INFO: access denied')) && !!errOf(() => df.parseTasklist('')));

  const dd = tmp('reg');
  fs.mkdirSync(path.join(dd, 'devices'), { recursive: true });
  fs.writeFileSync(path.join(dd, 'devices', 'bbbb2222.json'), JSON.stringify({ id: 'bbbb2222', name: 'Laptop' }));
  df.publish(dd, good);
  ok('旧版 Mass 的登记表读不到这份（在子目录里），设备列表不变', place.registry(dd).length === 1 && place.registry(dd)[0].name === 'Laptop');
  fs.writeFileSync(path.join(dd, 'devices', 'bbbb2222.json'), JSON.stringify({ id: 'bbbb2222', name: 'Laptop', lastSeen: 'x' }));
  ok('旧版 Mass 整份重写 devices/<id>.json 抹不掉指纹', df.readRegs(dd).get('bbbb2222')?.fingerprint === fp);
  ok('内容没变不重写（不产生同步提交）', df.publish(dd, good) === false);
  ok('同步三方合并：对方改地址，整份跟过来', JSON.stringify(mergeJson(good, good, { ...good, addrs: ['192.168.1.77'] }).addrs) === '["192.168.1.77"]');
  fs.writeFileSync(path.join(dd, 'devices', 'deskflow', 'broken.json'), '{ half');
  ok('登记里有读不懂的文件：跳过，不报错', df.readRegs(dd).size === 1);
}

// ---------------------------------------------------------------- 两台模拟
const A = { id: 'aaaa1111', name: 'Mass-PC', ip: '192.168.1.10' };
const B = { id: 'bbbb2222', name: 'Laptop', ip: '192.168.1.20' };

/** 一台电脑：自己的 userData、自己的数据目录、假的进程表 */
function machine(d, { devices = [A, B] } = {}) {
  const userData = tmp(`ud-${d.id}`), dataDir = tmp(`data-${d.id}`);
  const appDir = path.join(userData, 'deskflow', 'app');
  const exe = path.join(appDir, 'deskflow-core.exe');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(exe, 'stub');
  fs.writeFileSync(path.join(appDir, '.mass-version'), df.VERSION);
  const m = {
    d, userData, dataDir, exe, appDir, runDir: path.join(userData, 'deskflow', 'run'),
    settings: undefined, table: [], killed: [], spawned: [], listFails: false, listCalls: 0, ip: d.ip, clock: 1000000,
    onKill: null,
  };
  let nextPid = 5000;
  m.deps = {
    userData, dataDir: () => m.dataDir, me: () => d.id, devices: () => devices,
    load: () => m.settings, save: v => { m.settings = JSON.parse(JSON.stringify(v)); },
    fetchBuf: async () => { throw new Error('测试里不下载'); },
    interfaces: () => ({ eth: [{ family: 'IPv4', address: m.ip, internal: false }] }),
    sleep: async () => {}, now: () => m.clock,
    procs: {
      list: async () => { m.listCalls++; if (m.listFails) throw new Error('access denied'); return m.table.map(p => ({ ...p })); },
      kill: async pid => { m.killed.push(pid); if (m.onKill) return m.onKill(pid); m.table = m.table.filter(p => p.pid !== pid); },
    },
    spawn: (file, args, opts) => {
      const p = new EventEmitter();
      p.pid = nextPid++;
      p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
      p.kill = () => { m.table = m.table.filter(x => x.pid !== p.pid); p.dead = true; queueMicrotask(() => p.emit('exit', null)); };
      p.crash = code => { m.table = m.table.filter(x => x.pid !== p.pid); p.dead = true; p.emit('exit', code); };
      m.table.push({ pid: p.pid, name: 'deskflow-core.exe', exe: file });
      m.spawned.push({ file, args, opts, proc: p });
      return p;
    },
  };
  m.c = df.make(m.deps);
  m.live = () => m.spawned.filter(s => !s.proc.dead);
  m.tick = async () => { await m.c.tick(); await new Promise(r => setImmediate(r)); await m.c.idle(); };
  m.set = async p => { await m.c.set(p); await m.c.idle(); };
  m.conf = f => read(path.join(m.runDir, f));
  return m;
}

/** 同步一轮：各自写的那份登记拷到另一台的数据目录 */
function sync(a, b) {
  for (const [from, to] of [[a, b], [b, a]]) {
    const f = path.join(from.dataDir, 'devices', 'deskflow', `${from.d.id}.json`);
    if (!has(f)) continue;
    fs.mkdirSync(path.join(to.dataDir, 'devices', 'deskflow'), { recursive: true });
    fs.copyFileSync(f, path.join(to.dataDir, 'devices', 'deskflow', `${from.d.id}.json`));
  }
}

async function paired() {
  const a = machine(A), b = machine(B);
  await a.set({ on: true }); await b.set({ on: true });
  sync(a, b);
  await a.set({ peer: B.id });
  sync(a, b);
  await b.set({ peer: A.id });
  sync(a, b);
  await a.tick(); await b.tick();
  return { a, b };
}

async function twoMachines() {
  const idle = machine(A);
  await idle.tick(); await idle.tick();
  ok('从没开过：不列进程、不生成证书、不往数据目录写东西', idle.listCalls === 0 && !has(idle.runDir) && walk(idle.dataDir).length === 0 && !idle.spawned.length);

  const a = machine(A), b = machine(B);
  await a.set({ on: true });
  ok('只有一台开：不起，显示选一台电脑', !a.spawned.length && a.c.view().state === '选一台电脑');
  await b.set({ on: true });
  ok('对方登记还没同步来：选不了它', (await errOfAsync(() => a.c.set({ peer: B.id }))) === '这台电脑还没开键鼠共享');
  sync(a, b);
  ok('同步来了一台新机器：只出现在下拉里，不信、不起', a.c.view().peers.map(p => p.name).join() === 'Laptop' && !a.settings.pin && !a.spawned.length);
  await a.set({ peer: B.id });
  ok('A 选了 B：指纹记在本机设置里，默认键鼠接在这台', a.settings.pin === df.fingerprintOf(b.conf('tls/deskflow.pem')) && a.c.view().here === true);
  ok('B 还没选 A：A 不起', !a.spawned.length && a.c.view().state === '等对方选这台');
  sync(a, b);
  await b.set({ peer: A.id });
  ok('B 选 A：主机和方向照 A 的，B 看到 A 在左边', b.settings.server === A.id && b.c.view().here === false && b.c.view().side === 'left' && a.c.view().side === 'right');
  sync(a, b);
  await a.tick(); await b.tick();
  ok('两台都选了：各起一份，不用再点', a.live().length === 1 && b.live().length === 1);
  ok('A 起的是 server，B 起的是 client', a.spawned[0].args[0] === 'server' && b.spawned[0].args[0] === 'client');
  ok('起的是 userData 里那份，-s 指到 userData 里的配置', a.spawned[0].file === a.exe && a.spawned[0].args.join('|') === `server|-s|${path.join(a.runDir, 'Deskflow.conf')}`);
  ok('起之前 exe 旁边有 portable 标记（否则它会去用 ProgramData）', has(path.join(a.appDir, 'settings', 'Deskflow.conf')));
  ok('没带 --new-instance（留着 Deskflow 自己的单实例检查）', !a.spawned[0].args.includes('--new-instance'));
  const fpA = df.fingerprintOf(a.conf('tls/deskflow.pem')), fpB = df.fingerprintOf(b.conf('tls/deskflow.pem'));
  ok('两台证书不一样', fpA !== fpB);
  ok('对得上：A 放行的 client 指纹 = B 的证书', a.conf('tls/trusted-clients') === `v2:sha256:${fpB}\n`);
  ok('对得上：B 放行的 server 指纹 = A 的证书', b.conf('tls/trusted-servers') === `v2:sha256:${fpA}\n`);
  ok('对得上：B 连的地址 = A 的地址', b.conf('Deskflow.conf').includes(`remoteHost="${A.ip}"`));
  const nameB = /computerName=(.+)/.exec(b.conf('Deskflow.conf'))[1];
  ok('对得上：B 自报的名字就是 A 配置里右边那台', a.conf('server.conf').includes(`right = ${nameB}`) && a.conf('Deskflow.conf').includes(`[computer_${nameB}]`));
  ok('对得上：端口一致', a.conf('Deskflow.conf').includes('port=24800') && b.conf('Deskflow.conf').includes('port=24800'));

  ok('状态：server 等连接，client 连接中', a.c.view().state === '等对方连过来' && b.c.view().state === '连接中');
  a.spawned[0].proc.stdout.emit('data', Buffer.from('[x] DEBUG: client "mass-bbbb2222-pc" has connected\n'));
  b.spawned[0].proc.stdout.emit('data', Buffer.from('[x] DEBUG: connected to server\n'));
  ok('日志里出现连上了：两台都显示已连接', a.c.view().state === '已连接' && b.c.view().state === '已连接');
  b.spawned[0].proc.stdout.emit('data', Buffer.from('[x] DEBUG: disconnected from server\n'));
  ok('日志里出现断开：回到连接中', b.c.view().state === '连接中');

  await a.tick(); await a.tick();
  ok('什么都没变：不重启', a.spawned.length === 1);

  await b.set({ side: 'up' });
  ok('在 B 上改成「另一台在上边」', b.c.view().side === 'up');
  sync(a, b);
  await a.tick();
  ok('同步后 A 看到 B 在下边，两台一致', a.c.view().side === 'down');
  ok('A 按新方向重起一份，旧的停掉', a.spawned.length === 2 && a.spawned[0].proc.dead && a.live().length === 1 && a.conf('server.conf').includes('down = mass-bbbb2222-pc'));

  await a.set({ port: 24900 });
  sync(a, b);
  await b.tick();
  ok('A 改端口，B 同步后连新端口', b.conf('Deskflow.conf').includes('port=24900') && b.live().length === 1);
  ok('端口不合法：拒', (await errOfAsync(() => a.c.set({ port: 80 }))) === '端口要在 1024–65535 之间');

  a.ip = '192.168.1.99';
  await a.tick();
  sync(a, b);
  await b.tick();
  ok('A 的 DHCP 地址变了：重新登记，B 换地址重连', b.conf('Deskflow.conf').includes('remoteHost="192.168.1.99"') && b.live().length === 1);

  await a.set({ server: B.id });
  sync(a, b);
  await a.tick(); await b.tick();
  ok('只在 A 上把主机换成 B：B 不跟，两边都停下', !a.live().length && !b.live().length && b.settings.server === A.id);
  ok('显示两台选的主机不一样', a.c.view().state === '两台选的主机不一样' && b.c.view().state === '两台选的主机不一样');
  ok('换主机不改「另一台在哪边」', a.c.view().side === 'down');
  await b.set({ server: B.id });
  sync(a, b);
  await a.tick(); await b.tick();
  sync(a, b);
  await a.tick(); await b.tick();
  ok('B 上也换了：角色反过来重新连上', a.live()[0]?.args[0] === 'client' && b.live()[0]?.args[0] === 'server');
  ok('反过来以后旧的受信文件不留', !has(path.join(a.runDir, 'tls', 'trusted-clients')) && !has(path.join(a.runDir, 'server.conf')) && !has(path.join(b.runDir, 'tls', 'trusted-servers')));
  ok('反过来以后两台看到的方向仍然相反', a.c.view().side === { up: 'down', down: 'up', left: 'right', right: 'left' }[b.c.view().side]);
}

/** 设置页：从 app.js 里取真的 showDeskflow / setDeskflow，DOM 用假的 */
async function settingsPageTests() {
  const src = read(path.join(__dirname, '..', 'src', 'app.js')).replace(/\r/g, '');
  const code = src.slice(src.indexOf('function showDeskflow('), src.indexOf("$('#f-df').addEventListener"));
  const els = {};
  const $ = s => (els[s] ||= { dataset: {}, value: '', hidden: false });
  const d = { on: true, state: '', peer: B.id, peers: [{ id: B.id, name: 'B' }], me: A.id, here: true, side: 'right', port: 24811 };
  const doc = { activeElement: null, querySelectorAll: () => [] };
  const win = { mass: { features: async () => ({ ok: true, value: { deskflow: d } }) } };
  const toasts = [];
  const show = new Function('$', 'document', 'esc', `${code}; return showDeskflow;`)($, doc, String);
  const run = new Function('$', 'document', 'window', 'esc', 'toast', 'call', 'showFeatures', `${code}; return setDeskflow;`)(
    $, doc, win, String, t => toasts.push(t), p => p, f => show(f.deskflow));
  show(d);
  const box = $('#f-df-port');
  box.value = '80'; doc.activeElement = box;
  show(d);
  ok('正在端口框里打字时来一次刷新：不冲掉', box.value === '80');
  await run(() => Promise.reject(new Error('端口要在 1024–65535 之间')));
  ok('端口不合法、框里还有焦点：报错并换回原来的端口', toasts.join() === '端口要在 1024–65535 之间' && String(box.value) === '24811');
  show({ ...d, clip: true });
  const clipOn = $('#f-df-clip').checked;
  show({ ...d, clip: false });
  ok('设置页：剪贴板回传开关跟着本机设置走', clipOn === true && $('#f-df-clip').checked === false);
  ok('设置页：开关在键鼠共享展开的那一段里', /id="f-df-more"[\s\S]*剪贴板[\s\S]*id="f-df-clip"[\s\S]*id="f-mcp-state"/.test(read(path.join(__dirname, '..', 'src', 'index.html'))));
}

async function trustTests() {
  const p1 = machine(A), p2 = machine(B);
  await p1.set({ on: true }); await p2.set({ on: true });
  await p1.tick();
  const events = [];
  p1.deps.onChange = () => events.push(p1.c.view().peers.map(p => p.id).join());
  await p1.tick();
  events.length = 0;
  await p1.tick();
  ok('什么都没变：不叫界面刷新', events.length === 0);
  sync(p1, p2);
  await p1.tick();
  ok('对方的登记在两轮之间同步进来：叫界面刷新，下拉里有它', events.includes(B.id));

  const { a, b } = await paired();
  const regFile = path.join(a.dataDir, 'devices', 'deskflow', `${B.id}.json`);
  const orig = JSON.parse(read(regFile));
  const evil = 'e'.repeat(64);
  fs.writeFileSync(regFile, JSON.stringify({ ...orig, fingerprint: evil, addrs: ['203.0.113.7'] }));
  await a.tick();
  ok('同步来的指纹被改：停掉我们那份', !a.live().length);
  ok('同步来的指纹被改：显示证书变了，本机记的指纹不动', a.c.view().state === '对方证书变了' && a.c.view().changed === evil && a.settings.pin === orig.fingerprint);
  ok('受信文件里没有新指纹', !a.conf('tls/trusted-clients').includes(evil));
  await a.tick(); await a.tick();
  ok('多过几轮也不会自己放行', !a.live().length && a.settings.pin === orig.fingerprint);
  fs.writeFileSync(regFile, JSON.stringify({ ...orig, fingerprint: 'f'.repeat(64) }));
  ok('点放行的瞬间指纹又变了：不认', (await errOfAsync(() => a.c.allow(evil))) === '对方的证书又变了，再看一眼' && a.settings.pin === orig.fingerprint);
  fs.writeFileSync(regFile, JSON.stringify(orig));
  await a.tick();
  ok('指纹改回原来的：自己恢复', a.live().length === 1);
  fs.writeFileSync(regFile, JSON.stringify({ ...orig, fingerprint: evil }));
  await a.tick();
  await a.c.allow(evil); await a.c.idle();
  ok('用户点了重新放行：记新指纹，重新起', a.settings.pin === evil && a.live().length === 1 && a.conf('tls/trusted-clients') === `v2:sha256:${evil}\n`);

  const { a: a2, b: b2 } = await paired();
  const dir = path.join(a2.dataDir, 'devices', 'deskflow');
  fs.writeFileSync(path.join(dir, 'cccc3333.json'), JSON.stringify({ ...orig, id: 'cccc3333', fingerprint: evil, peer: A.id, server: 'cccc3333', rev: 999 }));
  await a2.tick();
  ok('同步来一台自称跟这台配对的新机器：不理它', a2.live().length === 1 && a2.settings.peer === B.id && !a2.conf('tls/trusted-clients').includes(evil));
  ok('设备表里没有的 id 不进下拉', !a2.c.view().peers.some(p => p.id === 'cccc3333'));
  const before = a2.settings.server;
  const f2 = path.join(dir, `${B.id}.json`);
  fs.writeFileSync(f2, JSON.stringify({ ...JSON.parse(read(f2)), server: B.id, rev: 999 }));
  await a2.tick();
  ok('同步来「改成我当主机」：这台不会变成受控方', a2.settings.server === before && !a2.live().length);

  await b2.set({ on: false });
  ok('这台关掉：我们那份停掉', !b2.live().length);
  const off = JSON.parse(read(path.join(b2.dataDir, 'devices', 'deskflow', `${B.id}.json`)));
  ok('这台关掉：登记里 on 变 false、地址撤掉', off.on === false && off.addrs.length === 0);
  const { a: a3, b: b3 } = await paired();
  await b3.set({ on: false });
  sync(a3, b3);
  await a3.tick();
  ok('对方关了：这台也停，显示对方没开', !a3.live().length && a3.c.view().state === '对方没开');
  await b3.set({ on: true });
  sync(a3, b3);
  await a3.tick(); await b3.tick();
  ok('对方再开：两边自己连回来，不用重选', a3.live().length === 1 && b3.live().length === 1);
  ok('对方一直不在线（登记不再变）：这台照常等着，不反复重启', await (async () => { const n = a3.spawned.length; for (let i = 0; i < 10; i++) { a3.clock += 600000; await a3.tick(); } return a3.spawned.length === n && a3.live().length === 1; })());
}

async function processTests() {
  const ext = { pid: 111, name: 'deskflow-core.exe', exe: 'D:\\Workbench\\plugins\\deskflow\\deskflow-core.exe' };
  const gui = { pid: 112, name: 'deskflow.exe', exe: 'C:\\Program Files\\Deskflow\\deskflow.exe' };

  let { a, b } = await paired();
  await a.tick(); const looked = a.listCalls;
  for (let i = 0; i < 11; i++) { a.clock += 5000; await a.tick(); }
  ok('自己跑得好好的：一分钟里转多少轮都不再列进程', a.listCalls === looked && a.live().length === 1);
  a.clock += 5000; await a.tick(); ok('满一分钟：再看一次', a.listCalls === looked + 1);
  a.table.push({ ...ext });
  a.clock += 60000; await a.tick();
  ok('开着期间外面冒出一份：停我们的，不碰它', !a.live().length && !a.killed.includes(111) && a.table.some(p => p.pid === 111));
  ok('让开了：显示别的在跑，记进本机设置', a.c.view().state === '别的 Deskflow 在跑' && a.c.view().held && a.settings.held === true);
  a.table = [];
  await a.tick(); await a.tick();
  ok('外面那份刚走：先等着，不马上抢', !a.live().length && a.c.view().state === '别的 Deskflow 在跑');
  a.clock += 15000; a.table.push({ ...ext }); await a.tick();
  a.table = []; a.clock += 15000; await a.tick();
  ok('等的时候它又冒出来：重新等', !a.live().length && a.settings.held);
  a.clock += 21000; await a.tick();
  ok('连着 20 秒没有别的：自己接回去', a.live().length === 1 && a.settings.held === false);

  const c = machine(A);
  c.table.push({ ...ext });
  await c.set({ on: true });
  ok('打开开关时已经有一份在跑：不起、不杀', !c.spawned.length && !c.killed.length && c.c.view().held);

  for (const name of ['deskflow.exe', 'deskflow-server.exe', 'deskflow-client.exe']) {
    ({ a } = await paired());
    a.table.push({ pid: 300, name, exe: 'C:\\x\\' + name });
    await a.tick();
    ok(`外面有 ${name} 也让开`, !a.live().length && a.settings.held && !a.killed.includes(300));
  }

  ({ a } = await paired());
  a.table.push({ pid: 400, name: 'deskflow-core.exe', exe: '' });
  await a.tick();
  ok('路径查不到的 deskflow-core 按别人的算：让开、不杀', !a.live().length && !a.killed.includes(400) && a.settings.held);

  ({ a } = await paired());
  a.listFails = true;
  await a.tick();
  ok('一时列不出进程：在跑的接着跑，不当成有人在抢', a.live().length === 1 && !a.settings.held && a.killed.length === 0);
  const f = machine(A);
  f.listFails = true;
  await f.set({ on: true });
  ok('一开始就列不出进程：不起，也不当成有人在抢', !f.spawned.length && !f.c.view().held && f.c.view().state === '等一下再试');

  // 切换到 Mass
  ({ a } = await paired());
  a.table.push({ ...ext }, { ...gui });
  await a.tick();
  a.killed.length = 0;
  await a.tick();
  ok('没点之前怎么转都不杀外面的', a.killed.length === 0);
  await a.c.takeover(); await a.c.idle();
  ok('点了切换：先停界面再停 core', a.killed.join() === '112,111');
  ok('确认停了才起我们的', a.live().length === 1 && a.settings.held === false);

  ({ a } = await paired());
  a.table.push({ ...ext });
  await a.tick();
  a.onKill = async () => { throw new Error('拒绝访问'); };
  ok('停不掉：报错，不起', (await errOfAsync(() => a.c.takeover())) === '停不掉正在跑的 Deskflow，没有切换' && !a.live().length && a.settings.held);

  ({ a } = await paired());
  a.table.push({ ...ext });
  await a.tick();
  let calls = 0;
  a.deps.sleep = async ms => { if (ms === 2500) a.table.push({ ...ext, pid: 999 }); calls++; };
  a.c = df.make(a.deps);
  ok('停了又被拉起来（看门狗）：报错，不起，不再追着杀', (await errOfAsync(() => a.c.takeover())) === 'Deskflow 停了又被拉起来，没有切换' && !a.live().length && !a.killed.includes(999));

  ({ a } = await paired());
  a.listFails = true;
  await a.tick();
  ok('列不出进程时点切换：不切', (await errOfAsync(() => a.c.takeover())) === '列不出这台的进程，没有切换' && a.killed.length === 0);

  // Deskflow 自己说「已经有一份了」
  ({ a } = await paired());
  a.spawned[0].proc.crash(5);
  ok('我们那份以 5 退出（已有实例）：当成外面在管', a.settings.held === true && a.c.view().state === '别的 Deskflow 在跑');

  ({ a } = await paired());
  a.spawned[0].proc.crash(1);
  ok('我们那份崩了：显示出来', a.c.view().state === 'Deskflow 退出了（1）');
  await a.tick();
  ok('崩了不马上重起', a.spawned.length === 1);
  a.clock += 6000;
  await a.tick();
  ok('过了退避时间再起', a.spawned.length === 2 && a.live().length === 1);
  let n = a.spawned.length;
  for (let i = 0; i < 120; i++) { a.live()[0]?.proc.crash(1); a.clock += 5000; await a.tick(); }
  ok('一直崩：10 分钟里重起次数有限', a.spawned.length - n <= 8);

  // 退出、关开关、孤儿
  ({ a } = await paired());
  a.c.shutdown();
  ok('Mass 退出：我们那份同步地停掉', !a.live().length);
  n = a.spawned.length;
  await a.c.tick(); await a.c.idle();
  ok('退出以后不会再起', a.spawned.length === n);

  ({ a } = await paired());
  a.table.push({ ...ext });
  await a.set({ on: false });
  ok('关开关：只停我们的，外面那份不动', !a.live().length && !a.killed.includes(111) && a.table.some(p => p.pid === 111));

  let o = machine(A);
  fs.writeFileSync(path.join(o.userData, 'deskflow', 'owned'), '');
  o.table.push({ pid: 700, name: 'deskflow-core.exe', exe: o.exe.toUpperCase() }, { ...ext });
  await o.tick();
  ok('崩了留下的孤儿，功能关着：按 exe 路径认出来停掉，别人的不动', o.killed.join() === '700' && o.table.map(p => p.pid).join() === '111');
  ok('停干净后记号删掉', !has(path.join(o.userData, 'deskflow', 'owned')));
  n = o.listCalls;
  await o.tick();
  ok('之后不再列进程', o.listCalls === n);

  ({ a } = await paired());
  const orphanPid = a.spawned[0].proc.pid;   // 模拟 Mass 崩了：新的控制器，旧进程还在
  a.c = df.make(a.deps);
  await a.tick(); await a.tick();
  ok('崩了留下的孤儿，功能开着：先停孤儿再起一份新的，不当成工作台的', a.killed.includes(orphanPid) && !a.settings.held && a.spawned.length === 2 && a.table.length === 1);
}

// ---------------------------------------------------------------- 工作台那份
let nextWbPid = 20000;
const canWrite = f => (fs.statSync(f).mode & 0o200) !== 0;

/** 临时目录里造一个工作台：目录形状照真的，watch() 就是它看门狗的一轮（core 没在跑就重写配置，写得进才起） */
function workbench(m) {
  const root = tmp('wb');
  const plug = path.join(root, 'plugins', 'deskflow');
  const w = { root, exe: path.join(plug, 'bin', 'deskflow', 'deskflow-core.exe'), conf: path.join(plug, 'bin', 'run', 'Deskflow.conf'), starts: 0 };
  for (const [f, text] of [[w.exe, 'stub'], [w.conf, 'workbench conf'], [path.join(root, 'plugins', 'state.json'), '{"autoStart":"是"}'], [path.join(plug, 'plugin.json'), '{}']]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  w.running = () => m.table.some(p => p.exe === w.exe);
  w.spawn = () => { w.starts++; m.table.push({ pid: nextWbPid++, name: 'deskflow-core.exe', exe: w.exe }); };
  w.watch = () => {
    if (w.running()) return;
    try { fs.writeFileSync(w.conf, 'workbench conf'); } catch (e) { if (['EPERM', 'EACCES'].includes(e.code)) return; throw e; }
    w.spawn();
  };
  w.snapshot = () => walk(root).map(f => `${path.relative(root, f)}=${read(f)}`).join('\n');
  return w;
}

/** 让 sleep 走假时钟，每过 15 秒跑一轮看门狗；each() 在每次 sleep 之后叫 */
function runClock(m, wbs, each = () => {}) {
  let next = m.clock + 15000;
  m.deps.sleep = async ms => {
    m.clock += ms;
    while (m.clock >= next) { next += 15000; for (const w of wbs) w.watch(); }
    await each();
  };
  m.c.shutdown();
  m.c = df.make(m.deps);
}

/** 配好对、工作台那份正跑着、Mass 已经让开 */
async function yielded() {
  const { a } = await paired();
  const w = workbench(a);
  w.spawn();
  await a.tick();
  a.killed.length = 0;
  return { a, w };
}
const takeoverErr = async m => { const e = await errOfAsync(() => m.c.takeover()); await m.c.idle().catch(() => {}); return e; };

async function workbenchTests() {
  const R = df.workbenchRoot;
  ok('路径形状：认出工作台根目录', R('D:\\Project\\Notes\\plugins\\deskflow\\bin\\deskflow\\deskflow-core.exe') === 'D:\\Project\\Notes');
  ok('路径形状：大小写、正斜杠不影响', R('d:/a b/PLUGINS/Deskflow/bin/deskflow/DESKFLOW-CORE.EXE') === 'd:\\a b');
  for (const p of [
    'C:\\Program Files\\Deskflow\\deskflow-core.exe', 'D:\\Workbench\\plugins\\deskflow\\deskflow-core.exe',
    'D:\\W\\plugins\\deskflow\\bin\\deskflow\\deskflow.exe', 'D:\\W\\plugins\\deskflow\\bin\\deskflow\\sub\\deskflow-core.exe',
    'D:\\W\\plugins\\deskflow\\bin\\deskflow\\deskflow-core.exe.bak', 'D:\\W\\myplugins\\deskflow\\bin\\deskflow\\deskflow-core.exe',
    'D:\\W\\plugins\\deskflow\\bin\\deskflow\\..\\..\\..\\..\\deskflow-core.exe', 'plugins\\deskflow\\bin\\deskflow\\deskflow-core.exe',
    '\\\\server\\share\\plugins\\deskflow\\bin\\deskflow\\deskflow-core.exe', '',
  ]) ok(`路径形状：不认 ${p || '（空）'}`, R(p) === '');
  const conf = 'D:\\W\\plugins\\deskflow\\bin\\run\\Deskflow.conf';
  const L = df.cleanLocal({ wbRoots: ['D:\\W', 'relative', 7], wbLock: [conf, 'C:\\Windows\\win.ini', 'D:\\W\\plugins\\state.json', 'D:\\W\\plugins\\deskflow\\bin\\run\\..\\..\\..\\state.json', null], wbPending: 'yes' });
  ok('本机记录：只留形状对的（还原时不会去改别的文件的属性）', L.wbLock.join() === conf && L.wbRoots.join() === 'D:\\W' && L.wbPending === false);
  ok('本机记录：剪贴板回传默认开，关了记得住', df.cleanLocal(undefined).clip === true && df.cleanLocal({ clip: false }).clip === false);

  // 对照：光杀 core 会被看门狗拉回来
  let { a, w } = await yielded();
  ok('见到工作台那份：记下根目录，没点按钮不碰它的文件', a.settings.wbRoots.join() === w.root && canWrite(w.conf) && !a.killed.length);
  a.table = [];
  w.watch();
  ok('对照：配置可写时只杀 core，看门狗下一轮就拉回来', w.running());

  // 正常切换
  ({ a, w } = await yielded());
  const before = w.snapshot();
  let states = new Set(), t0 = 0, killedWhileWritable = false;
  runClock(a, [w], () => states.add(a.c.view().state));
  a.onKill = async pid => { if (canWrite(w.conf)) killedWhileWritable = true; a.table = a.table.filter(p => p.pid !== pid); };
  t0 = a.clock;
  let err = await takeoverErr(a);
  ok('切换成功', err === '' && a.settings.held === false);
  ok('先设只读再杀 core', a.killed.length === 1 && !killedWhileWritable && !canWrite(w.conf));
  ok('确认跨过看门狗的周期（≥20 秒，期间它跑过一轮没拉回来）', a.clock - t0 >= 20000 && w.starts === 1);
  ok('等的期间界面显示切换中', [...states].join() === '切换中');
  ok('工作台目录里没有任何文件被改内容、删、改名、新增', w.snapshot() === before);
  ok('记在本机设置里，不再是做到一半', a.settings.wbLock.join() === w.conf && a.settings.wbPending === false);
  ok('我们那份起来了，只有一份', a.live().length === 1 && a.table.length === 1);
  for (let i = 0; i < 40; i++) { a.clock += 15000; w.watch(); await a.tick(); }
  ok('之后 10 分钟：看门狗每轮都起不来，我们那份不受影响', w.starts === 1 && a.live().length === 1);
  w.watch();
  ok('用户在工作台点「重新连接」：一样起不来', !w.running());
  fs.writeFileSync(w.exe, 'stub v2');
  w.watch();
  ok('工作台升级重装 core（bin/run 不动）：一样起不来', !w.running());

  // Mass 重启后仍认得
  a.c.shutdown();
  a.c = df.make(a.deps);
  await a.tick();
  ok('切换成功后 Mass 重启：只读保持，记录还在', !canWrite(w.conf) && a.settings.wbLock.join() === w.conf);
  await a.set({ on: false });
  ok('关掉开关：改回可写，记录清掉，我们那份停了', canWrite(w.conf) && !a.settings.wbLock.length && !a.live().length);
  w.watch();
  ok('还原后工作台下一轮自己接回去', w.running());
  await a.set({ on: true });
  ok('再打开开关：见它在跑就让开，不自己设只读', a.settings.held && !a.live().length && canWrite(w.conf));

  // 整个 bin 被删了重建 → 配置又可写
  ({ a, w } = await yielded());
  runClock(a, [w]);
  await takeoverErr(a);
  fs.chmodSync(w.conf, 0o666); fs.rmSync(w.conf);
  w.watch();
  await a.tick();
  ok('它的 bin/run 被删了重建、又起来了：我们 5 秒一轮里就让开，不会两份长期一起跑', w.running() && !a.live().length && a.settings.held);
  ok('再点一次切换：重新设只读', (await takeoverErr(a)) === '' && !canWrite(w.conf) && !w.running() && a.live().length === 1);

  // 本来就是只读
  ({ a, w } = await yielded());
  fs.chmodSync(w.conf, 0o444);
  runClock(a, [w]);
  err = await takeoverErr(a);
  ok('本来就只读：照样切换，不记进「我们改的」', err === '' && !a.settings.wbLock.length && !canWrite(w.conf));
  await a.set({ on: false });
  ok('本来就只读：关开关还原时不改成可写', !canWrite(w.conf));

  // 点的时候它没在跑（held 是以前记的）
  ({ a, w } = await yielded());
  a.table = [];
  runClock(a, [w]);
  err = await takeoverErr(a);
  ok('点的时候没在跑、以前见过：也设只读，稍后它启动起不来', err === '' && !canWrite(w.conf) && w.starts === 1 && a.live().length === 1);

  // 这台从没见过工作台，它稍后才启动
  ({ a } = await paired());
  w = workbench(a);
  a.table.push({ pid: 111, name: 'deskflow-core.exe', exe: 'C:\\Program Files\\Deskflow\\deskflow-core.exe' });
  await a.tick();
  runClock(a, []);
  ok('从没见过工作台：按原来的办法切，不找文件写', (await takeoverErr(a)) === '' && canWrite(w.conf) && !a.settings.wbLock.length);
  w.watch();
  await a.tick();
  ok('它稍后才启动：我们让开', w.running() && !a.live().length && a.c.view().state === '别的 Deskflow 在跑');
  runClock(a, [w]);
  ok('再点一次：这回认得，设只读并停住', (await takeoverErr(a)) === '' && !canWrite(w.conf) && !w.running() && a.live().length === 1);

  // 设只读那一刻它正好走到「写完、还没起」
  ({ a, w } = await yielded());
  let raced = 0, raceAt = 0;
  runClock(a, [w], () => { if (!raced++) { w.spawn(); raceAt = a.clock; } });
  err = await takeoverErr(a);
  ok('确认期间漏出来一次：再停一次并重新计时，最后切成', err === '' && a.killed.length === 2 && !w.running() && a.clock - raceAt >= 20000 && a.live().length === 1);

  // ---- 失败都要还原
  ({ a, w } = await yielded());
  runClock(a, [w], () => { if (!w.running()) w.spawn(); });
  t0 = a.clock;
  err = await takeoverErr(a);
  ok('一直停不住：报错，有时限', err === '停不住工作台的键鼠共享，没有切换' && a.clock - t0 <= 65000);
  ok('一直停不住：改回可写，记录清掉，仍是让开，我们没起', canWrite(w.conf) && !a.settings.wbLock.length && !a.settings.wbPending && a.settings.held && !a.live().length);

  ({ a, w } = await yielded());
  runClock(a, [], () => fs.chmodSync(w.conf, 0o666));
  err = await takeoverErr(a);
  ok('等的期间配置被改回可写：不当成停住了', err === '工作台的配置又变成可写了，没有切换' && a.settings.held && !a.settings.wbLock.length && !a.live().length);

  ({ a, w } = await yielded());
  runClock(a, [w], () => { if (!a.table.some(p => p.pid === 4242)) a.table.push({ pid: 4242, name: 'deskflow-core.exe', exe: 'C:\\Program Files\\Deskflow\\deskflow-core.exe' }); });
  err = await takeoverErr(a);
  ok('等的期间冒出来的是别的 Deskflow：不杀它，报错并还原', err === 'Deskflow 停了又被拉起来，没有切换' && !a.killed.includes(4242) && canWrite(w.conf));

  ({ a, w } = await yielded());
  runClock(a, [w]);
  a.onKill = async () => { throw new Error('拒绝访问'); };
  err = await takeoverErr(a);
  ok('杀不掉它的 core：报错并还原', err === '停不掉正在跑的 Deskflow，没有切换' && canWrite(w.conf) && !a.settings.wbLock.length);

  ({ a, w } = await yielded());
  a.deps.chmod = () => { throw new Error('EPERM: 不让改属性'); };
  runClock(a, [w]);
  err = await takeoverErr(a);
  ok('设不成只读：报错，一个都没杀', /不让改属性/.test(err) && !a.killed.length && w.running() && canWrite(w.conf) && !a.settings.wbLock.length);

  ({ a, w } = await yielded());
  fs.rmSync(w.conf);
  runClock(a, [w]);
  err = await takeoverErr(a);
  ok('认出是工作台但配置文件不在：报错，不杀、不新建文件', /动不了它的配置/.test(err) && !a.killed.length && !has(w.conf));

  ({ a, w } = await yielded());
  fs.linkSync(w.conf, path.join(w.root, 'other-name'));
  runClock(a, [w]);
  err = await takeoverErr(a);
  ok('配置文件是硬链接：不改属性、不杀', /动不了它的配置/.test(err) && !a.killed.length && canWrite(w.conf));

  ({ a, w } = await yielded());
  let w2 = workbench(a);
  w2.spawn();
  a.deps.chmod = (f, mode) => { if (mode === 0o444 && f === w2.conf) throw new Error('第二个设不上'); fs.chmodSync(f, mode); };
  runClock(a, [w, w2]);
  err = await takeoverErr(a);
  ok('两份工作台，第二份设只读失败：第一份已设的改回来，一个都没杀', /第二个设不上/.test(err) && canWrite(w.conf) && canWrite(w2.conf) && !a.killed.length && !a.settings.wbLock.length);

  // 记录在动文件之前就落盘
  ({ a, w } = await yielded());
  let recorded = null;
  a.deps.chmod = (f, mode) => { if (mode === 0o444) recorded = JSON.parse(JSON.stringify(a.settings)); fs.chmodSync(f, mode); };
  runClock(a, [w]);
  await takeoverErr(a);
  ok('先记账再改属性', recorded?.wbPending === true && recorded.wbLock.join() === w.conf);

  // ---- 崩溃、退出、取消
  ({ a, w } = await yielded());
  let reached;
  const stuck = new Promise(r => (reached = r));
  a.deps.sleep = () => { reached(); return new Promise(() => {}); };   // 卡在确认那一步，再也不回来 = Mass 崩了
  a.c.shutdown();
  a.c = df.make(a.deps);
  a.c.takeover();
  await stuck;
  ok('切换做到一半：配置已只读，记录写着做到一半', !canWrite(w.conf) && a.settings.wbPending === true && a.settings.held === true);
  a.c = df.make(a.deps);
  await a.tick();
  ok('崩了再开：改回可写，记录清掉，仍是让开', canWrite(w.conf) && !a.settings.wbLock.length && !a.settings.wbPending && a.settings.held && !a.live().length);

  ({ a, w } = await yielded());
  let onQuit = null;
  runClock(a, [w], () => { if (onQuit === null) { a.c.shutdown(); onQuit = canWrite(w.conf); } });
  await takeoverErr(a);
  ok('切换做到一半退出 Mass：退出这一下就改回可写', onQuit === true && !a.settings.wbLock.length && a.settings.held && !a.live().length);

  ({ a, w } = await yielded());
  let off = null, n = 0;
  runClock(a, [w], () => { if (++n === 3) off = a.c.set({ on: false }); });
  t0 = a.clock;
  err = await takeoverErr(a);
  await off; await a.c.idle();
  ok('切换做到一半关掉开关：几秒内打断、不报错，改回可写', err === '' && a.clock - t0 < 6000 && canWrite(w.conf) && !a.settings.wbLock.length && a.settings.on === false && !a.live().length);

  // ---- 还原本身
  ({ a, w } = await yielded());
  runClock(a, [w]);
  await takeoverErr(a);
  let block = true;
  a.deps.chmod = (f, mode) => { if (block && mode === 0o666) throw new Error('EBUSY'); fs.chmodSync(f, mode); };
  a.c.shutdown();
  a.c = df.make(a.deps);
  await a.set({ on: false });
  ok('关开关时改不回来：记录留着', !canWrite(w.conf) && a.settings.wbLock.join() === w.conf);
  block = false;
  await a.tick();
  ok('下一轮再试，改回来了', canWrite(w.conf) && !a.settings.wbLock.length);

  ({ a, w } = await yielded());
  runClock(a, [w]);
  await takeoverErr(a);
  a.c.shutdown();
  const ours = { pid: 8800, name: 'deskflow-core.exe', exe: a.exe };
  a.table.push(ours);
  a.onKill = async () => { throw new Error('拒绝访问'); };
  a.c = df.make(a.deps);
  await a.set({ on: false });
  ok('关开关但我们那份停不掉：先不把工作台放回来', !canWrite(w.conf) && a.settings.wbLock.length === 1);
  a.onKill = null;
  await a.tick();
  ok('我们那份停掉之后才还原', canWrite(w.conf) && !a.settings.wbLock.length && !a.table.length);

  // ---- 路径对不上的：一个文件都不写
  ({ a } = await paired());
  const own = tmp('own');
  const ownConf = path.join(own, 'plugins', 'deskflow', 'bin', 'run', 'Deskflow.conf');
  fs.mkdirSync(path.dirname(ownConf), { recursive: true });
  fs.writeFileSync(ownConf, 'mine');
  a.table.push({ pid: 111, name: 'deskflow-core.exe', exe: path.join(own, 'plugins', 'deskflow', 'deskflow-core.exe') }, { pid: 112, name: 'deskflow.exe', exe: path.join(own, 'plugins', 'deskflow', 'bin', 'deskflow', 'deskflow.exe') });
  await a.tick();
  const touched = [];
  a.deps.chmod = (f, mode) => { touched.push(f); fs.chmodSync(f, mode); };
  runClock(a, []);
  err = await takeoverErr(a);
  ok('用户自己装的 Deskflow：原来的办法切换，不改任何文件的属性', err === '' && !touched.length && canWrite(ownConf) && read(ownConf) === 'mine' && !a.settings.wbRoots.length && a.killed.slice(-2).join() === '112,111');
  await a.set({ on: false });
  ok('用户自己装的 Deskflow：关开关也不改任何文件', !touched.length);
}

// 切换前预检：Mass 这份起不来（连不上、没装又下不来）就什么都不碰
async function takeoverPreflightTests() {
  /** 工作台那份跑着、Mass 让开；chmod 和 kill 都记进 events */
  const setup = async ({ client = false, install = true, fetchBuf } = {}) => {
    const { a, b } = await paired();
    const m = client ? b : a;
    const w = workbench(m);
    w.spawn();
    m.clock += 60000;   // 自己跑得好好的时候一分钟才看一次外面
    await m.tick();
    m.killed.length = 0;
    const events = [];
    m.deps.chmod = (f, mode) => { events.push(`chmod ${mode.toString(8)}${df.installed(m.appDir) ? '' : ' 没装'}`); fs.chmodSync(f, mode); };
    m.onKill = async pid => { events.push(`kill${df.installed(m.appDir) ? '' : ' 没装'}`); m.table = m.table.filter(p => p.pid !== pid); };
    if (!install) {
      fs.rmSync(m.appDir, { recursive: true, force: true });
      m.deps.asset = assetFor(goodZip);
      m.deps.fetchBuf = fetchBuf;
    }
    runClock(m, [w]);
    return { m, w, events, peerFile: path.join(m.dataDir, 'devices', 'deskflow', `${(client ? A : B).id}.json`) };
  };
  const untouched = s => !s.events.length && !s.m.killed.length && s.w.running() && canWrite(s.w.conf) && !s.m.settings.wbLock.length && !s.m.settings.wbPending && !s.m.live().length;
  const patchReg = patch => s => fs.writeFileSync(s.peerFile, JSON.stringify({ ...JSON.parse(read(s.peerFile)), ...patch }));

  for (const [label, text, spoil, opts] of [
    ['这台没选另一台', '选一台电脑', s => { s.m.settings.peer = ''; s.m.settings.pin = ''; }],
    ['对方没有登记', '对方还没开', s => fs.rmSync(s.peerFile)],
    ['对方证书变了', '对方证书变了', patchReg({ fingerprint: 'e'.repeat(64) })],
    ['对方没开', '对方没开', patchReg({ on: false })],
    ['对方没选这台', '等对方选这台', patchReg({ peer: '' })],
    ['两台主机选得不一样', '两台选的主机不一样', patchReg({ server: B.id })],
    ['对方没有地址', '对方没有局域网地址', patchReg({ addrs: [] }), { client: true }],
  ]) {
    for (const install of [true, false]) {
      const f = fetcher(goodZip);
      const s = await setup({ ...opts, install, fetchBuf: f });
      spoil(s);
      const err = await takeoverErr(s.m);
      ok(`切换预检（${label}，${install ? '已装' : '没装'}）：报「${text}」，零 chmod、零 kill${install ? '' : '、不下载'}`, err === text && untouched(s) && s.m.settings.held && !f.urls.length);
    }
  }

  let s = await setup({ install: false, fetchBuf: async () => { throw new Error('下载失败 503'); } });
  let err = await takeoverErr(s.m);
  ok('切换时下载失败：报下载的错，零 chmod、零 kill，仍是让开', err === '下载失败 503' && untouched(s) && s.m.settings.held && !s.m.c.view().busy);

  const evil = Buffer.concat([goodZip, Buffer.from('x')]);
  s = await setup({ install: false, fetchBuf: async u => (u.endsWith('/sums.txt') ? Buffer.from(`${sha(goodZip)}  test-portable.zip\n`) : evil) });
  err = await takeoverErr(s.m);
  ok('切换时下载校验不过：报错，零 chmod、零 kill，没装上', /校验不过/.test(err) && untouched(s) && s.m.settings.held && !df.installed(s.m.appDir));

  for (const [label, at, cancel] of [
    ['取 sums 时点关', '/sums.txt', m => m.c.set({ on: false })],
    ['下 zip 时点关', '.zip', m => m.c.set({ on: false })],
    ['下 zip 时退出 Mass', '.zip', m => { m.c.shutdown(); }],
  ]) {
    const good = fetcher(goodZip);
    let reached, release;
    const started = new Promise(r => (reached = r));
    const gate = new Promise(r => (release = r));
    s = await setup({ install: false, fetchBuf: async u => { if (u.endsWith(at)) { reached('fetch'); await gate; } return good(u); } });
    const run = errOfAsync(() => s.m.c.takeover());
    const first = await Promise.race([started, run.then(() => 'finished')]);
    ok(`切换（${label}）：先在下载，显示下载中，这时零 chmod、零 kill`, first === 'fetch' && s.m.c.view().state === '下载中' && untouched(s));
    const off = cancel(s.m);
    let timer;
    const got = await Promise.race([run, new Promise(r => { timer = setTimeout(() => r('没打断'), 3000); })]);
    clearTimeout(timer);
    ok(`切换（${label}）：下载没回来也马上打断、不报错`, got === '');
    release();
    await run; await off; await s.m.c.idle();
    await new Promise(r => setTimeout(r, 30));
    ok(`切换（${label}）：迟到的下载不装，始终零 chmod、零 kill`, untouched(s) && s.m.settings.held && !df.installed(s.m.appDir) && !has(`${s.m.appDir}.zip.part`) && !has(`${s.m.appDir}.new`));
  }

  // 下载要一阵子：下完再查一次
  const good = fetcher(goodZip);
  s = await setup({ install: false, fetchBuf: async u => { if (u.endsWith('.zip')) patchReg({ on: false })(s); return good(u); } });
  err = await takeoverErr(s.m);
  ok('切换：下载期间对方关了，下完报「对方没开」，零 chmod、零 kill', err === '对方没开' && untouched(s) && s.m.settings.held);

  s = await setup({ install: false, fetchBuf: fetcher(goodZip) });
  const states = [];
  s.m.deps.onChange = () => { const t = s.m.c.view().state; if (states.at(-1) !== t) states.push(t); };
  err = await takeoverErr(s.m);
  ok('切换：下载成功，装好在先、chmod 和 kill 在后', err === '' && s.events.join() === 'chmod 444,kill' && df.installed(s.m.appDir));
  ok('切换：界面先「下载中」再「切换中」', states.indexOf('下载中') >= 0 && states.indexOf('下载中') < states.indexOf('切换中'));
  ok('切换：下载完切成，我们那份起来了', s.m.settings.held === false && s.m.live().length === 1 && !s.w.running());
}

// ---------------------------------------------------------------- 剪贴板回传
async function clipboardTests() {
  // 起停助手进程那一层
  const spawned = [];
  let clock = 1000000, there = true;
  const h = df.clipboardHelper({
    exe: () => 'X:\\res\\MassScreenshot.exe', pid: 4321, now: () => clock, exists: () => there,
    spawn: (file, args, opts) => { const p = new EventEmitter(); Object.assign(p, { file, args, opts, killed: false, kill() { p.killed = true; p.emit('exit'); } }); spawned.push(p); return p; },
  });
  h.start(); h.start();
  ok('助手：起的是截图程序的独立模式，带 Mass 的进程号，叫几次都只有一个', spawned.length === 1 && spawned[0].file === 'X:\\res\\MassScreenshot.exe' && spawned[0].args.join(' ') === '--clipboard-rearm --parent 4321');
  h.stop(); h.stop();
  ok('助手：stop 杀掉它', spawned[0].killed);
  h.start();
  ok('助手：停过之后能再起', spawned.length === 2);
  spawned[1].emit('exit', 1);
  h.start();
  ok('助手：一起来就退，不是每 5 秒再试', spawned.length === 2);
  clock += 61000; h.start();
  ok('助手：一分钟后再试', spawned.length === 3);
  clock += 30000; spawned[2].emit('exit', 1); h.start();
  ok('助手：跑了一阵才死的，马上补一个', spawned.length === 4);
  spawned[3].emit('error', new Error('x'));
  clock += 61000; there = false; h.start();
  ok('助手：没有这个 exe 就不起', spawned.length === 4);

  const code = read(path.join(__dirname, '..', 'tools', 'screenshot', 'Program.cs'));
  ok('助手：独立模式在 Mutex、具名事件、托盘之前就分走', code.indexOf('--clipboard-rearm")) return') > 0 && code.indexOf('--clipboard-rearm")) return') < code.indexOf('new Mutex') && code.indexOf('--clipboard-rearm")) return') < code.indexOf('Application.SetHighDpiMode'));
  const main = read(path.join(__dirname, '..', 'src', 'main.js'));
  ok('助手：main.js 接上了，不看截图开关', main.includes('hooks: { clipboard: df.clipboardHelper({ exe: shotExe }) }') && /for \(const k of \['on', 'peer', 'server', 'side', 'port', 'clip'\]/.test(main));

  // 什么时候开
  const { a, b } = await paired();
  const on = { [A.id]: false, [B.id]: false }, ever = { [A.id]: false, [B.id]: false };
  for (const m of [a, b]) {
    m.deps.hooks = { clipboard: { start() { on[m.d.id] = ever[m.d.id] = true; }, stop() { on[m.d.id] = false; } } };
    m.c.shutdown();
    m.c = df.make(m.deps);
    await m.tick();
  }
  ok('client 且我们那份在跑：开', b.live()[0]?.args[0] === 'client' && on[B.id]);
  ok('server 那台：从头到尾不开', a.live()[0]?.args[0] === 'server' && !ever[A.id]);
  let n = b.spawned.length;
  await b.set({ clip: false });
  ok('设置里关掉：停，键鼠共享不重启', !on[B.id] && b.spawned.length === n && b.live().length === 1 && b.c.view().clip === false);
  ok('这个开关不进随同步的登记', !('clip' in JSON.parse(read(path.join(b.dataDir, 'devices', 'deskflow', `${B.id}.json`)))));
  await b.tick();
  ok('关着的时候一轮轮过去也不会自己开', !on[B.id]);
  await b.set({ clip: true });
  ok('设置里再打开：开', on[B.id] && b.c.view().clip === true);
  b.live()[0].proc.crash(1);
  ok('我们那份崩了：停', !on[B.id]);
  b.clock += 6000;
  await b.tick();
  ok('我们那份重新起来：再开', on[B.id]);
  b.table.push({ pid: 111, name: 'deskflow-core.exe', exe: 'C:\\x\\deskflow-core.exe' });
  await b.tick();
  ok('让开：停', !on[B.id] && b.settings.held);
  await b.c.takeover(); await b.c.idle();
  ok('切换回来：开', on[B.id]);
  await b.set({ on: false });
  ok('键鼠共享关掉：停', !on[B.id]);
  await b.set({ on: true });
  ok('键鼠共享再打开：开', on[B.id]);
  b.c.shutdown();
  ok('Mass 退出：停', !on[B.id]);
}

async function privateKeyTests() {
  const { a, b } = await paired();
  const keys = [a, b].map(m => m.conf('tls/deskflow.pem').split('-----END PRIVATE KEY-----')[0].split('\n')[2]);
  const files = [...walk(a.dataDir), ...walk(b.dataDir)];
  ok('数据目录里只有两台的登记', files.length === 4 && files.every(f => /devices[\\/]deskflow[\\/](aaaa1111|bbbb2222)\.json$/.test(f)));
  ok('私钥内容、PEM 头都不在数据目录里', files.every(f => { const t = read(f); return !/PRIVATE KEY|BEGIN CERT/.test(t) && keys.every(k => k.length > 20 && !t.includes(k)); }));
  ok('登记里只有这几个字段', Object.keys(JSON.parse(read(files[0]))).join() === 'id,on,fingerprint,addrs,peer,server,side,port,rev');
  const bad = machine(A);
  bad.dataDir = bad.userData;
  ok('数据目录包着 userData：不给开，不生成私钥', /私钥目录/.test(await errOfAsync(() => bad.c.set({ on: true }))) && !has(bad.runDir));
  const late = machine(A);
  await late.set({ on: true });
  late.dataDir = late.userData;
  await late.tick();
  ok('开着以后把数据目录换到包着 userData 的地方：停下，不登记', !late.live().length && /私钥目录/.test(late.c.view().state) && !has(path.join(late.userData, 'devices')));
}

async function installFlow() {
  const { a, b } = await paired();
  a.c.shutdown();
  fs.rmSync(a.appDir, { recursive: true, force: true });
  a.table = [];
  let calls = 0;
  a.deps.asset = assetFor(goodZip);
  a.deps.fetchBuf = async () => { calls++; throw new Error('下载失败 503'); };
  a.c = df.make(a.deps);
  const n = a.spawned.length;
  await a.tick();
  ok('没装过：连得上的时候才去下，下不来显示原因、不起', calls === 1 && a.c.view().state === '下载失败 503' && a.spawned.length === n);
  await a.tick(); await a.tick();
  ok('下不来不是每 5 秒再试一次', calls === 1);
  a.clock += 6 * 60000;
  a.deps.fetchBuf = fetcher(goodZip);
  a.c.shutdown();
  a.c = df.make(a.deps);
  await a.tick(); await new Promise(r => setTimeout(r, 50)); await a.c.idle();
  ok('下好校验过：装上并起', df.installed(a.appDir) && a.live().length === 1);
}

async function dupDeviceTests() {
  const A2 = { ...A, lastSeen: '2026-12-19T00:00:00.000Z' };
  const B2 = { ...B, lastSeen: '2026-12-19T00:00:00.000Z' };
  const oldB = { id: 'oldbbbbb', name: 'Laptop', lastSeen: '2026-12-18T00:00:00.000Z' };
  const devices = [A2, B2, oldB];
  const a = machine(A2, { devices }), b = machine(B2, { devices });
  await a.set({ on: true }); await b.set({ on: true });
  sync(a, b);
  const regDir = path.join(a.dataDir, 'devices', 'deskflow');
  const regB = JSON.parse(read(path.join(regDir, `${B.id}.json`)));
  fs.writeFileSync(path.join(regDir, 'oldbbbbb.json'), JSON.stringify({ ...regB, id: 'oldbbbbb' }));
  await a.tick();
  ok('键鼠共享：同名旧编号不进对端下拉', a.c.view().peers.map(p => p.id).join() === B.id);
  ok('键鼠共享：同名旧编号不能被新选中', /旧/.test(await errOfAsync(() => a.set({ peer: 'oldbbbbb' }))) && !a.settings.peer);
  ok('键鼠共享：按 id 的登记表仍能查到旧编号（内部查表不改）', df.readRegs(a.dataDir).has('oldbbbbb') && df.readRegs(a.dataDir).has(B.id));
}

(async () => {
  await downloadTests();
  await certTests();
  pureTests();
  await twoMachines();
  await dupDeviceTests();
  await settingsPageTests();
  await trustTests();
  await processTests();
  await workbenchTests();
  await takeoverPreflightTests();
  await clipboardTests();
  await privateKeyTests();
  await installFlow();
})()
  .catch(e => { console.error(e); fail++; })
  .finally(() => {
    for (const t of temps) fs.rmSync(t, { recursive: true, force: true });
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  });
