// home.js：第一次从 <根>\app 启动时把本机文件和数据目录搬进 <根>\local、<根>\data
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const home = require('../src/home');
let failed = 0;
const ok = (name, f) => { try { f(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, e.message); } };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-home-'));
const put = (f, t = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
function fakeApp(userData, docs) {
  return { isPackaged: true, _ud: userData, getPath(k) { return k === 'userData' ? this._ud : docs; }, setPath(k, v) { assert.strictEqual(k, 'userData'); this._ud = v; } };
}

ok('不在 \\app 里不动', () => {
  const app = fakeApp(path.join(T, 'a', 'ud'), path.join(T, 'a', 'docs'));
  assert.strictEqual(home.setup(app, { execPath: path.join(T, 'a', 'Mass', 'Mass.exe') }), null);
  assert.strictEqual(app._ud, path.join(T, 'a', 'ud'));
});

ok('搬本机文件和数据，改 bot 路径，跳过缓存', () => {
  const B = path.join(T, 'b'), ud = path.join(B, 'Roaming', 'Mass'), docs = path.join(B, 'docs'), oldData = path.join(docs, 'MassData');
  put(path.join(ud, 'keys.json'), '{"k":1}'); put(path.join(ud, 'device.json'), JSON.stringify({ id: 'dev1' }));
  put(path.join(ud, 'Cache', 'big.bin'), 'cache'); put(path.join(ud, 'pi', 'agent', 'a.txt'), 'pi');
  put(path.join(ud, 'settings.json'), JSON.stringify({ dataDir: oldData, autoStart: true }));
  put(path.join(oldData, 'bots', 'b1', 'bot.json'), JSON.stringify({ name: 'x', allow: [path.join(oldData, 'bots'), 'D:\\Other'], workdir: '' }));
  put(path.join(oldData, 'bots', 'b1', 'at', 'dev1.json'), JSON.stringify({ allow: [path.join(oldData, 'gear')] }));
  put(path.join(oldData, 'bots', 'b1', 'at', 'dev2.json'), JSON.stringify({ allow: [path.join(oldData, 'gear')] }));
  const root = path.join(B, 'Mass'), app = fakeApp(ud, docs);
  const r = home.setup(app, { execPath: path.join(root, 'app', 'Mass.exe') });
  assert.deepStrictEqual(r, { root, local: path.join(root, 'local'), data: path.join(root, 'data') });
  assert.strictEqual(app._ud, path.join(root, 'local'));
  assert.ok(!fs.existsSync(ud), '旧本机文件夹还在');
  assert.strictEqual(fs.readFileSync(path.join(root, 'local', 'keys.json'), 'utf8'), '{"k":1}');
  assert.ok(fs.existsSync(path.join(root, 'local', 'pi', 'agent', 'a.txt')));
  assert.ok(!fs.existsSync(oldData), '旧数据目录还在');
  const s = JSON.parse(fs.readFileSync(path.join(root, 'local', 'settings.json'), 'utf8'));
  assert.strictEqual(s.dataDir, path.join(root, 'data')); assert.strictEqual(s.autoStart, true);
  const bot = JSON.parse(fs.readFileSync(path.join(root, 'data', 'bots', 'b1', 'bot.json'), 'utf8'));
  assert.deepStrictEqual(bot.allow, [path.join(root, 'data', 'bots'), 'D:\\Other']);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, 'data', 'bots', 'b1', 'at', 'dev1.json'), 'utf8')).allow, [path.join(root, 'data', 'gear')]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, 'data', 'bots', 'b1', 'at', 'dev2.json'), 'utf8')).allow, [path.join(oldData, 'gear')], '别的电脑的不该改');
  assert.ok(/本机文件/.test(fs.readFileSync(path.join(root, 'local', 'move.log'), 'utf8')));
  // 第二次启动：什么都不搬，照样用新位置
  const app2 = fakeApp(ud, docs);
  assert.ok(home.setup(app2, { execPath: path.join(root, 'app', 'Mass.exe') }));
  assert.strictEqual(app2._ud, path.join(root, 'local'));
});

ok('自己挑过别处的数据目录不动', () => {
  const C = path.join(T, 'c'), ud = path.join(C, 'ud'), mine = path.join(C, 'MyData');
  put(path.join(ud, 'settings.json'), JSON.stringify({ dataDir: mine })); put(path.join(mine, 'x.json'), '{}');
  const root = path.join(C, 'Mass');
  home.setup(fakeApp(ud, path.join(C, 'docs')), { execPath: path.join(root, 'app', 'Mass.exe') });
  assert.ok(fs.existsSync(path.join(mine, 'x.json')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'local', 'settings.json'), 'utf8')).dataDir, mine);
});

ok('新装：数据目录默认 <根>\\data', () => {
  const D = path.join(T, 'd'), root = path.join(D, 'Mass');
  home.setup(fakeApp(path.join(D, 'ud-none'), path.join(D, 'docs')), { execPath: path.join(root, 'app', 'Mass.exe') });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'local', 'settings.json'), 'utf8')).dataDir, path.join(root, 'data'));
});

ok('跨盘复制会核对，不全就不删旧的', () => {
  const E = path.join(T, 'e'), from = path.join(E, 'from'), to = path.join(E, 'to');
  put(path.join(from, 'a.txt'), 'aaa'); put(path.join(from, 'Cache', 'c'), 'c');
  // 模拟跨盘：renameSync 报 EXDEV
  const orig = fs.renameSync; fs.renameSync = () => { const e = new Error('x'); e.code = 'EXDEV'; throw e; };
  try { assert.strictEqual(home.moveDir(from, to, { skipTop: new Set(['Cache']) }), 'copied'); } finally { fs.renameSync = orig; }
  assert.ok(fs.existsSync(path.join(to, 'a.txt'))); assert.ok(!fs.existsSync(path.join(to, 'Cache'))); assert.ok(!fs.existsSync(from));
});

ok('旧的删不掉：照样用新位置，下次启动再删', () => {
  const F = path.join(T, 'f'), ud = path.join(F, 'ud'), root = path.join(F, 'Mass');
  put(path.join(ud, 'keys.json'), '{}'); put(path.join(ud, 'deskflow', 'app', 'deskflow.exe'), 'exe');
  const origRename = fs.renameSync, origRm = fs.rmSync;
  fs.renameSync = () => { const e = new Error('x'); e.code = 'EXDEV'; throw e; };
  fs.rmSync = (p, o) => { if (path.resolve(p) === path.resolve(ud)) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return origRm(p, o); };
  const app = fakeApp(ud, path.join(F, 'docs'));
  try { assert.ok(home.setup(app, { execPath: path.join(root, 'app', 'Mass.exe') })); } finally { fs.renameSync = origRename; fs.rmSync = origRm; }
  assert.strictEqual(app._ud, path.join(root, 'local'));
  assert.ok(fs.existsSync(path.join(root, 'local', 'move-left.json')));
  // 下次启动：删得掉了
  home.setup(fakeApp(ud, path.join(F, 'docs')), { execPath: path.join(root, 'app', 'Mass.exe') });
  assert.ok(!fs.existsSync(ud)); assert.ok(!fs.existsSync(path.join(root, 'local', 'move-left.json')));
});

ok('只读文件（git 对象）也删得掉', () => {
  const G = path.join(T, 'g', 'old'), f = path.join(G, '.git', 'objects', 'ab', 'cd');
  put(f, 'obj'); fs.chmodSync(f, 0o444);
  assert.ok(home.removeOld(G)); assert.ok(!fs.existsSync(G));
});

fs.rmSync(T, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
