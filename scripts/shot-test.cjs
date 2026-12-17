// node scripts/shot-test.cjs
// 聊天截图和附图：真的 src/attach.js、src/main.js（electron、引擎、截图程序是假的）、claude / codex 引擎拼的命令行（子进程是假的）、app.js 里的几个纯函数。
// 不弹选区、不起截图程序、不调模型。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { EventEmitter } = require('events');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..'), SRC = path.join(ROOT, 'src'), MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const throws = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const rejects = p => p.then(() => '', e => e.message);
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-shot-test-'));

// ---------------------------------------------------------------- attach.js
const A = require(path.join(SRC, 'attach.js'));
{
  const root = path.join(tmp, 'imgs');
  const files = ['C:\\Users\\a b\\chat-images\\x\\abc12345.png', 'C:\\t\\def67890.png'];
  const p = A.compose('这里为什么报错\n\n第二段', files);
  ok('compose → split 拆得回来', JSON.stringify(A.split(p)) === JSON.stringify({ text: '这里为什么报错\n\n第二段', files }));
  ok('没打字只有图', JSON.stringify(A.split(A.compose('', files))) === JSON.stringify({ text: '', files }));
  ok('没有图就原样', A.compose('你好', []) === '你好');
  ok('普通的话不会被当成附图', A.split('聊聊 <mass-images> 这个标签').files.length === 0);
  ok('idOf 认 Windows 路径', A.idOf(files[0]) === 'abc12345');
  const id = A.save(root, 'bot-1', Buffer.from('png'));
  const file = A.fileFor(root, 'bot-1', id);
  ok('save 落在 <root>/<bot>/<编号>.png', file === path.join(root, 'bot-1', `${id}.png`) && fs.readFileSync(file, 'utf8') === 'png');
  for (const bad of ['../keys', '..\\..\\keys', 'a/b', 'C:\\x', '', 'short', null]) ok(`图编号拒绝 ${JSON.stringify(bad)}`, !!throws(() => A.fileFor(root, 'bot-1', bad)));
  for (const bad of ['..', '../x', 'a/b', 'a\\b', '']) ok(`bot 编号拒绝 ${JSON.stringify(bad)}`, !!throws(() => A.dirFor(root, bad)));
  ok('空图不存', !!throws(() => A.save(root, 'bot-1', Buffer.alloc(0))));
  const old = A.fileFor(root, 'bot-1', A.save(root, 'bot-1', Buffer.from('old')));
  const past = new Date(Date.now() - 8 * 86400000);
  fs.utimesSync(old, past, past);
  A.sweep(root, Date.now(), 7 * 86400000);
  ok('sweep 删掉 7 天前的、留下新的', !fs.existsSync(old) && fs.existsSync(file));
  A.drop(root, 'bot-1', id);
  ok('drop 删掉那张', !fs.existsSync(file));
  A.sweep(path.join(tmp, 'nope'), Date.now(), 1);
  ok('还没有目录时 sweep 不报错', true);
}

// ---------------------------------------------------------------- main.js
const userData = path.join(tmp, 'ud'), data = path.join(tmp, 'data');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const image = empty => ({ isEmpty: () => empty, getSize: () => ({ width: 1, height: 1 }), resize() { return this; }, toDataURL: () => 'data:image/png;base64,AAAA', toPNG: () => PNG });
const opened = [], prompts = [];
const engine = {
  runnableModels: () => ['claude/sonnet', 'codex/gpt', 'ocgo/x'],
  readMessages: () => [], ask: async () => '{}',
  open: async (bot, opts) => {
    opened.push({ bot, opts });
    return {
      sessionFile: path.join(tmp, 's.jsonl'), messages: [], isStreaming: false,
      prompt: async text => { prompts.push(text); }, followUp: async text => { prompts.push(text); },
      abort() {}, dispose() {}, subscribe: () => () => {},
    };
  },
};
let spawned = [], onSpawn = () => {};
const fakeCp = {
  ...require('child_process'),
  spawn: (exe, args, opts) => {
    const child = new EventEmitter();
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('exit', null)); };
    spawned.push({ exe, args, opts, child });
    setImmediate(() => onSpawn(args, child));
    return child;
  },
};
const fakeFs = { ...fs, existsSync: p => (String(p).endsWith('MassScreenshot.exe') ? true : fs.existsSync(p)) };

function boot() {
  const handlers = {};
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: class { static isSupported() { return false; } },
    nativeImage: { createFromPath: f => image(!fs.existsSync(f)), createFromBuffer: b => image(!b.equals(PNG)) },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, setWin: w => { win = w; }, place, simplify, transcript, hooksFor, delegation, setFeature, settings, shotExe, cancelCapture };';
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : id === 'child_process' ? fakeCp : id === 'fs' ? fakeFs : req(id)), mod, mod.exports, MAIN, SRC,
    { env: {}, argv: [], platform: process.platform, pid: 4242, resourcesPath: tmp }, { log() {}, error() {} });
  const m = mod.exports;
  m.place.setup({ id: 'dev1', name: 'T', sync: () => false });
  m.setEngine(engine);
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  return m;
}

async function mainTests() {
  json(path.join(userData, 'device.json'), { id: 'dev1', name: 'T' });
  json(path.join(userData, 'settings.json'), { dataDir: data });
  json(path.join(userData, 'keys.json'), {});
  const addBot = (id, model, device = 'dev1') => {
    json(path.join(data, 'bots', id, 'bot.json'), { id, name: id, duty: '', workdir: '', model, allow: [], createdAt: '2026-11-01T00:00:00.000Z' });
    json(path.join(data, 'bots', id, 'place.json'), { device, name: device });
  };
  addBot('cc', 'claude/sonnet'); addBot('cx', 'codex/gpt'); addBot('ds', 'ocgo/x'); addBot('far', 'claude/sonnet', 'other');
  const M = boot();
  const root = path.join(userData, 'chat-images');
  const dir = path.join(root, 'cc');

  // ---- 粘图
  const pasted = await M.ipc('shot:paste', 'cc', new Uint8Array(PNG));
  const file = path.join(dir, `${pasted.id}.png`);
  ok('粘图：存进 userData/chat-images/<bot>/', fs.existsSync(file));
  ok('粘图：返回缩略图', pasted.thumb.startsWith('data:image/png'));
  ok('粘图：不落进数据目录', !path.relative(data, file).split(path.sep).every(x => x !== '..'));
  ok('粘图：不是图就拒', /读不出/.test(await rejects(M.ipc('shot:paste', 'cc', new Uint8Array([1, 2, 3])))));
  ok('粘图：pi 的模型看不了图，不收', /看不了图/.test(await rejects(M.ipc('shot:paste', 'ds', new Uint8Array(PNG)))));
  ok('缩略图按编号取', (await M.ipc('shot:thumb', 'cc', pasted.id)).startsWith('data:'));
  ok('缩略图编号不能越出目录', /不在了/.test(await rejects(M.ipc('shot:thumb', 'cc', '../../keys'))));
  ok('删除编号不能越出目录', /不在了/.test(await rejects(M.ipc('shot:drop', 'cc', '../../keys'))) && fs.existsSync(path.join(userData, 'keys.json')));

  // ---- 发送
  await M.ipc('chat:send', 'cc', '这是什么', [pasted.id]);
  ok('发送：交给引擎的是文字 + 这张图的路径', prompts.at(-1) === A.compose('这是什么', [file]), prompts.at(-1));
  ok('发送：里面没有 base64', !/base64|iVBOR/.test(prompts.at(-1)));
  ok('发送：会话拿到的 readRoots 只有这个 bot 的附图目录', JSON.stringify(opened.at(-1).bot.readRoots) === JSON.stringify([dir]));
  ok('发送：bot 自己的 roots 没被加大', !opened.at(-1).bot.roots.some(r => r.startsWith(userData)));
  await M.ipc('chat:send', 'cc', '', [pasted.id]);
  ok('发送：不打字也能发', prompts.at(-1) === A.compose('', [file]));
  await M.ipc('chat:send', 'cc', '普通一句');
  ok('发送：没图的和以前一样', prompts.at(-1) === '普通一句');
  let n = prompts.length;
  ok('发送：图没了就拒', /不在了/.test(await rejects(M.ipc('chat:send', 'cc', 'x', ['zzzzzzzzzzzz']))) && prompts.length === n);
  ok('发送：编号是路径就拒', /不在了/.test(await rejects(M.ipc('chat:send', 'cc', 'x', [path.join(userData, 'keys.json')]))) && prompts.length === n);
  ok('发送：pi 的 bot 带图就拒，不开会话', /看不了图/.test(await rejects(M.ipc('chat:send', 'ds', 'x', [pasted.id]))) && prompts.length === n);
  ok('发送：绑在别台的 bot 照旧被拒', !!(await rejects(M.ipc('chat:send', 'far', 'x', [pasted.id]))) && prompts.length === n);

  // ---- 读权限
  const g = opened.find(o => o.bot.id === 'cc').opts.hooks.guard;
  // 测试目录建在系统临时目录里，而临时目录一律放行：「该拦」的断言期间把 tmpdir 指到别处
  const real = os.tmpdir;
  os.tmpdir = () => path.join(tmp, 'elsewhere');
  try {
    ok('边界：read 这张图放行', g('read', { path: file }) === null);
    ok('边界：write 不放行', !!g('write', { path: file }));
    ok('边界：edit 不放行', !!g('edit', { path: file }));
    ok('边界：bash 不放行', !!g('bash', { command: `cat "${file}"` }));
    ok('边界：userData 里的 keys.json 读不到', !!g('read', { path: path.join(userData, 'keys.json') }));
    ok('边界：.. 走不出去', !!g('read', { path: path.join(dir, '..', '..', 'keys.json') }));
    ok('边界：别的 bot 的附图读不到', !!g('read', { path: path.join(root, 'cx', 'abc12345.png') }));
    ok('边界：定时 / 同事的运行没有这一项', !!M.hooksFor('cc', M.delegation.owner()).guard('read', { path: file }));
  } finally { os.tmpdir = real; }

  // ---- 界面和收尾看到的
  const msgs = [{ role: 'user', content: [{ type: 'text', text: A.compose('这是什么', [file]) }] }, { role: 'user', content: '普通' }];
  ok('历史：路径换成图编号', JSON.stringify(M.simplify(msgs, dir)) === JSON.stringify([{ kind: 'user', text: '这是什么', images: [pasted.id] }, { kind: 'user', text: '普通' }]));
  ok('收尾：只说附了几张，不带路径', M.transcript(msgs, dir) === '用户：这是什么（附了 1 张图）\n用户：普通');
  ok('发送：聊天会话带着自己的 imageDir', opened.at(-1).bot.imageDir === dir);
  const forged = A.compose('看', [path.join(root, 'cx', `${pasted.id}.png`)]);
  const asUser = t => [{ role: 'user', content: t }];
  await M.ipc('chat:send', 'cc', forged);
  ok('发送：不带 images、文字里自带这一块，原样交给引擎', prompts.at(-1) === forged);
  ok('历史：别的 bot 目录的块不显示成附图', JSON.stringify(M.simplify(asUser(forged), dir)) === JSON.stringify([{ kind: 'user', text: forged }]));
  ok('历史：运行记录（不给附图目录）里的块原样显示', JSON.stringify(M.simplify(asUser(msgs[0].content[0].text))) === JSON.stringify([{ kind: 'user', text: msgs[0].content[0].text }]));
  ok('收尾：伪造的块不记成附了图', M.transcript(asUser(forged), dir) === `用户：${forged}`);

  // ---- 截图
  const winCalls = [];
  M.setWin({ setOpacity: v => winCalls.push(v), show() {}, focus() {}, isDestroyed: () => false, webContents: { send() {} } });
  onSpawn = (args, child) => { fs.writeFileSync(args[1], PNG); child.emit('exit', 0); };
  const shot = await M.ipc('shot:capture', 'cc');
  const s = spawned.at(-1);
  ok('截图：起的是 shotExe()', s.exe === M.shotExe());
  ok('截图：开发版路径是 tools/screenshot/bin/publish', s.exe === path.join(ROOT, 'tools', 'screenshot', 'bin', 'publish', 'MassScreenshot.exe'));
  ok('截图：--capture 写到这个 bot 的附图目录', s.args[0] === '--capture' && s.args[1] === path.join(dir, `${shot.id}.png`));
  ok('截图：带 --parent（旧版程序不会去叫别的实例）', s.args[s.args.indexOf('--parent') + 1] === '4242');
  ok('截图：窗口先透明再恢复', JSON.stringify(winCalls) === '[0,1]');
  onSpawn = (args, child) => child.emit('exit', 2);
  winCalls.length = 0;
  ok('截图：Esc 什么都不挂', (await M.ipc('shot:capture', 'cc')) === null && !fs.existsSync(spawned.at(-1).args[1]));
  ok('截图：Esc 后窗口恢复', JSON.stringify(winCalls) === '[0,1]');
  onSpawn = (args, child) => child.emit('exit', 1);
  winCalls.length = 0;
  ok('截图：程序出错报「没截成」', /没截成/.test(await rejects(M.ipc('shot:capture', 'cc'))));
  ok('截图：出错后窗口也恢复', JSON.stringify(winCalls) === '[0,1]');
  onSpawn = (args, child) => child.emit('error', new Error('spawn EPERM'));
  winCalls.length = 0;
  ok('截图：起不来时窗口也恢复', /EPERM/.test(await rejects(M.ipc('shot:capture', 'cc'))) && JSON.stringify(winCalls) === '[0,1]');
  onSpawn = () => {};
  const n0 = spawned.length;
  const hanging = M.ipc('shot:capture', 'cc');
  ok('截图：选区开着时再按一次不另起一份', (await M.ipc('shot:capture', 'cc')) === null && spawned.length === n0 + 1);
  M.cancelCapture();
  ok('截图：被取消（托盘打开 / 退出）返回 null', (await hanging) === null && spawned.at(-1).child.killed);
  ok('截图：pi 的 bot 不起程序', /看不了图/.test(await rejects(M.ipc('shot:capture', 'ds'))) && spawned.length === n0 + 1);
  ok('截图：绑在别台的 bot 不起程序', !!(await rejects(M.ipc('shot:capture', 'far'))) && spawned.length === n0 + 1);

  // ---- 设置
  onSpawn = () => {};
  ok('设置：聊天快捷键默认 Ctrl+Shift+A', (await M.ipc('features:get')).chatShotKey === 'Ctrl+Shift+A');
  ok('设置：改成和全局一样被拒', /不能一样/.test(throws(() => M.setFeature({ chatShotKey: 'Alt+A' }))) && !M.settings().chatShotKey);
  ok('设置：全局改成和聊天一样也被拒（顺序不论）', /不能一样/.test(throws(() => M.setFeature({ shotHotkey: 'Shift+Ctrl+A' }))) && !M.settings().shotHotkey);
  M.setFeature({ chatShotKey: 'Ctrl+Alt+S' });
  ok('设置：改聊天快捷键存下来', M.settings().chatShotKey === 'Ctrl+Alt+S');
  const before = spawned.length;
  M.setFeature({ chatShotKey: 'Ctrl+Alt+D' });
  ok('设置：改聊天快捷键不重启常驻的截图程序', spawned.length === before);
  json(path.join(userData, 'settings.json'), { dataDir: data, screenshot: false });
  ok('设置：截图关着时不起程序', /关着/.test(await rejects(M.ipc('shot:capture', 'cc'))) && spawned.length === before);
}

// ---------------------------------------------------------------- 引擎拼的命令行
async function engineTests() {
  const cp = require('child_process');
  const runs = [];
  const keep = { spawn: cp.spawn, execFile: cp.execFile };
  cp.spawn = (exe, args) => {
    const child = new EventEmitter();
    const run = { args, input: '' };
    runs.push(run);
    child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.stdin = { end: t => { run.input = t; setImmediate(() => {
      child.stdout.emit('data', JSON.stringify({ type: 'thread.started', thread_id: 'th1' }) + '\n');
      child.emit('close', 0);
    }); } };
    return child;
  };
  cp.execFile = (exe, args, opts, cb) => cb(null, JSON.stringify({ loggedIn: true }));
  Module.syncBuiltinESMExports();
  const home = path.join(tmp, 'codex-home');
  json(path.join(home, 'auth.json'), {});
  const oldHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  const sessions = [];
  try {
    const load = f => import(pathToFileURL(path.join(SRC, 'engine', f)).href);
    const codex = await load('codex.mjs'), claude = await load('claude.mjs');
    const bot = { dir: tmp, workdir: tmp, roots: [tmp], sessionsDir: path.join(tmp, 'eng'), runsDir: path.join(tmp, 'eng') };
    const imageDir = path.join(tmp, 'ci', 'cx');
    const files = ['aaa11111.png', 'bbb22222.png'].map(f => path.join(imageDir, f));
    const asked = [];
    const hooks = { brainFor: t => { asked.push(t); return ''; } };
    codex.setExe(process.execPath);
    const cx = await codex.open({ ...bot, model: 'codex/gpt', readRoots: [imageDir], imageDir }, { system: 's', hooks: null });
    sessions.push(cx);
    cx.hooks = hooks;
    await cx.prompt(A.compose('看这里', files));
    let r = runs.at(-1);
    ok('codex：新会话每张图一个 --image=', JSON.stringify(r.args.filter(a => a.startsWith('--image'))) === JSON.stringify(files.map(f => `--image=${f}`)) && !r.args.includes('resume'));
    ok('codex：文字里不再带路径', r.input === '看这里', r.input);
    ok('codex：会话记录里存的是路径', cx.messages[0].content[0].text === A.compose('看这里', files));
    await cx.prompt(A.compose('', [files[0]]));
    r = runs.at(-1);
    ok('codex：接着的一轮（resume）也带 --image=', r.args.includes('resume') && r.args.includes(`--image=${files[0]}`) && r.args.indexOf(`--image=${files[0]}`) < r.args.indexOf('th1'));
    ok('codex：没打字时补一句', r.input === '看看这张图。');
    await cx.prompt('没有图');
    r = runs.at(-1);
    ok('codex：没图的一轮和以前一样', !r.args.some(a => a.startsWith('--image')) && r.input === '没有图');
    const plain = async (name, session, paths) => {
      const t = A.compose('干活', paths);
      await session.prompt(t);
      const got = runs.at(-1);
      ok(`codex：${name}，不产生 --image`, !got.args.some(a => a.startsWith('--image')), got.args.filter(a => a.startsWith('--image')).join(' '));
      ok(`codex：${name}，块原样留在文字里`, got.input === t, got.input);
    };
    const sep = path.sep, out = path.join(tmp, 'secret', 'abc12345.png');
    await plain('边界外路径', cx, [out]);
    await plain('.. 走出去', cx, [`${imageDir}${sep}..${sep}..${sep}secret${sep}abc12345.png`]);
    await plain('别的 bot 的目录', cx, [path.join(tmp, 'ci', 'other', 'abc12345.png')]);
    await plain('子目录', cx, [path.join(imageDir, 'sub', 'abc12345.png')]);
    await plain('相对路径', cx, ['abc12345.png']);
    await plain('逗号里夹第二个路径', cx, [`${path.join(imageDir, 'abc12345.png')},${out}`]);
    await plain('好的里面混一个坏的', cx, [files[0], out]);
    for (const [name, mode, extra] of [['派活 / 定时的运行', 'run', {}], ['带着 imageDir 的运行', 'run', { imageDir }], ['接单的运行（有别的 readRoots）', 'run', { readRoots: [imageDir] }], ['没有附图目录的聊天', 'chat', {}]]) {
      const s = await codex.open({ ...bot, model: 'codex/gpt', ...extra }, { mode, system: 's', hooks: null });
      sessions.push(s);
      await plain(name, s, [files[0]]);
    }

    const imgDir = path.join(os.tmpdir(), '..', 'mass-shot-test-imgs');
    claude.setExe(process.execPath);
    const cc = await claude.open({ ...bot, model: 'claude/sonnet', readRoots: [imgDir] }, { system: 's', hooks: null });
    sessions.push(cc);
    await cc.prompt(A.compose('看这里', files));
    r = runs.at(-1);
    ok('claude：附图目录在 --add-dir 里', r.args.some((a, i) => a === '--add-dir' && r.args[i + 1] === imgDir));
    ok('claude：路径随 prompt 给到它', r.input === A.compose('看这里', files), r.input);
  } finally {
    for (const s of sessions) s.dispose();
    Object.assign(cp, keep);
    Module.syncBuiltinESMExports();
    if (oldHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldHome;
  }
}

// ---------------------------------------------------------------- 界面里的纯函数、页面、打包配置
function staticTests() {
  const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const fn = name => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf('\n}', i) + 2); };
  const ctx = vm.createContext({ esc: s => String(s ?? '').replace(/</g, '&lt;'), md: s => s });
  vm.runInContext(fn('keyCombo') + fn('itemHtml'), ctx);
  const key = e => ctx.keyCombo({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...e });
  ok('快捷键：Ctrl+Shift+A', key({ key: 'A', code: 'KeyA', ctrlKey: true, shiftKey: true }) === 'Ctrl+Shift+A');
  ok('快捷键：Alt+1', key({ key: '1', code: 'Digit1', altKey: true }) === 'Alt+1');
  ok('快捷键：F8 可以单按', key({ key: 'F8', code: 'F8' }) === 'F8');
  ok('快捷键：光一个字母不算', key({ key: 'a', code: 'KeyA' }) === '');
  ok('快捷键：回车不算', key({ key: 'Enter', code: 'Enter' }) === '');
  ok('快捷键：光修饰键不算', key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }) === '');
  ok('消息：带图带字', ctx.itemHtml({ kind: 'user', text: '<b>', images: ['abc12345'] }) === '<div class="msg user"><div class="msg-images"><img alt="" data-shot="abc12345"></div><div class="msg-text">&lt;b></div></div>');
  ok('消息：只有图', ctx.itemHtml({ kind: 'user', text: '', images: ['abc12345'] }) === '<div class="msg user"><div class="msg-images"><img alt="" data-shot="abc12345"></div></div>');
  ok('消息：没图的和以前一样', ctx.itemHtml({ kind: 'user', text: 'hi', images: [] }) === '<div class="msg user">hi</div>');
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  ok('页面：输入框旁有截图按钮', /id="shot"[^>]*type="button"/.test(html));
  ok('页面：CSP 放行 data: 图片', html.includes("img-src 'self' data:"));
  ok('页面：设置里有聊天快捷键', html.includes('id="f-chatkey"'));
  const csproj = fs.readFileSync(path.join(ROOT, 'tools', 'screenshot', 'MassScreenshot.csproj'), 'utf8');
  for (const [k, v] of [['RuntimeIdentifier', 'win-x64'], ['SelfContained', 'true'], ['PublishSingleFile', 'true'], ['IncludeNativeLibrariesForSelfExtract', 'true']]) ok(`打包：${k}=${v}`, csproj.includes(`<${k}>${v}</${k}>`));
  ok('打包：发布时拷运行时许可，缺了失败', csproj.includes('CopyRuntimeLicenses') && csproj.includes('<Error'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const res = pkg.build.extraResources.find(x => x.to === 'screenshot');
  ok('打包：extraResources 只带单文件 exe 和许可', JSON.stringify(res.filter) === JSON.stringify(['MassScreenshot.exe', 'licenses/**/*']));
  ok('打包：dist 先跑 build:shot', /build:shot.*electron-builder/.test(pkg.scripts.dist));
  ok('打包：release 先跑 build:shot', /build:shot[\s\S]*electron-builder', '--win'/.test(fs.readFileSync(path.join(ROOT, 'scripts', 'release.mjs'), 'utf8')));
}

(async () => {
  try {
    await mainTests();
    await engineTests();
    staticTests();
  } catch (e) { fail++; console.log('FAIL 抛错', e.stack); }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `\n${fail} failed` : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
