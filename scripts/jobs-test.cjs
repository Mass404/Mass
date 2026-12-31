// node scripts/jobs-test.cjs
// 跨设备派活：真 git、一个 bare 仓库、两个临时数据目录，每台各加载一份真的 src/main.js（electron 和引擎是假的，execRun 是真的）。
// bot「做什么」由 script[bot 名] 决定。「重启一台」= 在同样的目录上重新加载一份 main.js。
// 时间几乎全花在 git 子进程上，所以场景分成 PARTS 里的几组并行跑，每组一个子进程、自己的临时目录和仓库，从空的两台开始。
// 只跑一组：node scripts/jobs-test.cjs <组名>。加新场景放进某一组（或新开一组并登记到 PARTS），别依赖别的组留下的状态。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { execFileSync, execFile } = require('child_process');
const PART = process.argv[2];
const SRC = path.join(__dirname, '..', 'src');
const MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const root = PART ? fs.mkdtempSync(path.join(os.tmpdir(), 'mass-jobs-test-')) : path.join(os.tmpdir(), 'mass-jobs-test-parent-unused');
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
async function until(cond, what, ms = +process.env.UNTIL || 120000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(50); }
}

const remote = path.join(root, 'remote.git');
if (PART) {
  fs.mkdirSync(remote);
  git(remote, 'init', '-q', '--bare', '-b', 'main');
}
// 一次空同步要起十几个 git，多数是重复的幂等设置和读 ref（Windows 上起一个 50ms）：这些在这里直接答。
// 对这个本地 bare 仓库的 fetch 和快进 push（最贵的两个）直接拷散对象、改 ref；远端有钩子、不是快进、对象打了包的仍走真 git。
// add / commit / merge 和一切拿不准的都照常起真 git。要在 boot 之前装上：sync.js 加载时就把 execFile 取走了。
if (PART) {
  const cp = require('child_process'), real = cp.execFile, set = new Map();
  let version = null;
  const shaIn = file => {
    try {
      const sha = fs.readFileSync(file, 'utf8').trim();
      return /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
    } catch { return null; }
  };
  const ref = (dir, name) => {
    const file = { HEAD: 'refs/heads/main', 'origin/main': 'refs/remotes/origin/main' }[name];
    try {
      if (!file || fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim() !== 'ref: refs/heads/main') return null;
    } catch { return null; }
    return shaIn(path.join(dir, '.git', file));
  };
  const parents = new Map();   // 提交 → 它的父提交（按内容寻址，不会变）
  const parentsOf = (objects, sha) => {
    if (parents.has(sha)) return parents.get(sha);
    let text;
    try { text = require('zlib').inflateSync(fs.readFileSync(path.join(objects, sha.slice(0, 2), sha.slice(2)))).toString('utf8'); } catch { return null; }
    if (!text.startsWith('commit ')) return null;
    const list = [...text.split('\n\n')[0].matchAll(/^parent ([0-9a-f]+)$/gm)].map(m => m[1]);
    parents.set(sha, list);
    return list;
  };
  /** tip 能走到的全部提交；有读不到的就是 null */
  const reach = (objects, tip) => {
    const seen = new Set(), todo = [tip];
    while (todo.length) {
      const sha = todo.pop();
      if (seen.has(sha)) continue;
      const list = parentsOf(objects, sha);
      if (!list) return null;
      seen.add(sha);
      todo.push(...list);
    }
    return seen;
  };
  const copyObjects = (from, to) => {
    if (fs.readdirSync(path.join(from, 'pack')).some(f => f.endsWith('.pack'))) return false;
    for (const d of fs.readdirSync(from)) {
      if (!/^[0-9a-f]{2}$/.test(d)) continue;
      let have;
      try { have = new Set(fs.readdirSync(path.join(to, d))); } catch { fs.mkdirSync(path.join(to, d)); have = new Set(); }
      for (const f of fs.readdirSync(path.join(from, d))) {
        if (/^[0-9a-f]{38}$/.test(f) && !have.has(f)) fs.copyFileSync(path.join(from, d, f), path.join(to, d, f));
      }
    }
    return true;
  };
  const setRef = (file, sha) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.new', sha + '\n');
    fs.renameSync(file + '.new', file);
  };
  const transfer = (dir, cmd) => {
    try {
      if (set.get(`${dir}\0origin`) !== remote) return null;
      const local = path.join(dir, '.git', 'objects'), far = path.join(remote, 'objects');
      const farRef = path.join(remote, 'refs', 'heads', 'main'), tracking = path.join(dir, '.git', 'refs', 'remotes', 'origin', 'main');
      const there = shaIn(farRef);
      if (!there) return null;
      if (cmd === 'fetch -q origin') {
        if (!copyObjects(far, local)) return null;
        setRef(tracking, there);
        return '';
      }
      if (cmd !== 'push -q origin HEAD:main' || fs.existsSync(path.join(remote, 'hooks', 'pre-receive'))) return null;
      const head = ref(dir, 'HEAD');
      if (!head || !reach(local, head)?.has(there) || !copyObjects(local, far)) return null;
      setRef(farRef, head);
      setRef(tracking, head);
      return '';
    } catch { return null; }
  };
  const known = (dir, a) => {
    const is = (key, v) => set.get(`${dir}\0${key}`) === v;
    if (a[0] === '--version') return version;
    if (a.join(' ') === 'ls-files -u -z' && !fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'))) return '';   // 这里的合并都在对象库里做，工作区不会有没合完的
    if (a[0] === 'fetch' || a[0] === 'push') return transfer(dir, a.join(' '));
    if (a[0] === 'config' && a.length === 3 && is(a[1], a[2])) return '';
    if (a.join(' ') === 'remote' && set.has(`${dir}\0origin`)) return 'origin\n';
    if (a[0] === 'remote' && a[1] === 'set-url' && is(a[2], a[3])) return '';
    if (a.length === 2 && a[0] === 'rev-parse') { const sha = ref(dir, a[1]); return sha && sha + '\n'; }
    if (a.length === 4 && a.slice(0, 3).join(' ') === 'rev-parse --verify -q') { const sha = ref(dir, a[3]); return sha && sha + '\n'; }
    if (a.length === 3 && a[0] === 'rev-list' && a[1] === '--count') {
      const [x, y] = a[2].split('..').map(n => ref(dir, n));
      if (x && x === y) return '0\n';
      const objects = path.join(dir, '.git', 'objects'), from = x && reach(objects, x), to = y && reach(objects, y);
      if (from && to) return `${[...to].filter(sha => !from.has(sha)).length}\n`;
    }
    if (a.length === 4 && a.slice(0, 2).join(' ') === 'merge-base --is-ancestor' && reach(path.join(dir, '.git', 'objects'), a[3])?.has(a[2])) return '';   // 不是祖先的让真 git 去答 1
    return null;
  };
  // add -A + diff --cached：工作区和上次「add 完没东西可提交 / 已提交」时一个字节都没变，就不用再问一遍
  const clean = new Map(), adding = new Map();
  const snapshot = dir => {
    const h = require('crypto').createHash('sha1');
    const go = rel => {
      for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (r === '.git' || /\.tmp$|\.theirs-|^bots\/[^/]+\/(sessions$|runs$|runs\.json$)/.test(r)) continue;
        if (e.isDirectory()) go(r);
        else if (e.isFile()) { const data = fs.readFileSync(path.join(dir, r)); h.update(`${r}\0${data.length}\0`).update(data); }
        else throw new Error('不是普通文件');
      }
    };
    try { go(''); return h.digest('hex'); } catch { return null; }
  };
  const staged = (dir, a) => {
    if (a.join(' ') === 'add -A') {
      const snap = snapshot(dir), same = snap !== null && clean.get(dir) === snap;
      adding.set(dir, { snap, same });
      return same;
    }
    return a.join(' ') === 'diff --cached --quiet' && !!adding.get(dir)?.same;
  };
  cp.execFile = function (file, args, opts, cb) {
    if (file !== 'git' || args[0] !== '-c' || opts.encoding !== 'utf8') return real.apply(this, arguments);
    const a = args.slice(2), answer = staged(opts.cwd, a) ? '' : known(opts.cwd, a);
    if (answer !== null) { setImmediate(cb, null, answer, ''); return {}; }
    return real.call(this, file, args, opts, (error, stdout, stderr) => {
      if (a[0] === 'merge') clean.delete(opts.cwd);
      if (!error) {
        if ((a.join(' ') === 'diff --cached --quiet' || a[0] === 'commit') && adding.get(opts.cwd)?.snap) clean.set(opts.cwd, adding.get(opts.cwd).snap);
        if (a[0] === '--version') version = stdout;
        else if (a[0] === 'config' && a.length === 3) set.set(`${opts.cwd}\0${a[1]}`, a[2]);
        else if (a[0] === 'remote' && (a[1] === 'add' || a[1] === 'set-url')) set.set(`${opts.cwd}\0${a[2]}`, a[3]);
      }
      cb(error, stdout, stderr);
    });
  };
}
const hook = path.join(remote, 'hooks', 'pre-receive');
const rejectPush = on => { if (on) fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); else fs.rmSync(hook, { force: true }); };

const script = {};   // bot 名 → async ({ bot, hooks, prompt }) => 最后一句话
const ran = [];      // { device, bot, prompt, roots, readRoots, sessionFile }
let sessionN = 0;
let openFails = null;   // 设成 bot 名：这个 bot 的 engine.open 一律失败
let opens = 0;
/** 头一次只拦下、提一句别的做法；过一会儿原样再来才停下问 */
async function insist(hooks, tool, input) { const one = hooks.guard(tool, input); await sleep(1100); return { one, two: hooks.guard(tool, input) }; }
const steered = [];   // 干活中途送进会话的话

function fakeEngine(dev) {
  return {
    runnableModels: () => dev.models || ['ocgo/x'],
    readMessages: file => (dev.log && fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).message) : []),   // dev.log：像真引擎一样，会话接得上、读得回
    ask: async () => '{}',
    open: async (bot, opts) => {
      opens++;
      if (openFails === bot.name) throw new Error('会话开不起来');
      let abort;
      const aborted = new Promise(r => { abort = () => r('被掐了'); });
      const had = dev.log && opts.sessionFile && fs.existsSync(opts.sessionFile), old = had ? fs.readFileSync(opts.sessionFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).message) : [];
      const session = {
        sessionFile: opts.sessionFile || path.join(dev.userData, `session-${++sessionN}.jsonl`), messages: old, usage: { input: 100, output: 20, cost: 0.5 },
        isStreaming: false,
        steer: async text => { steered.push({ device: dev.name, bot: bot.name, text }); session.messages.push({ role: 'user', content: [{ type: 'text', text }] }); },
        prompt: async text => {
          session.isStreaming = true;
          try { await session.turn(text); } finally { session.isStreaming = false; }
        },
        turn: async text => {
          // 和三个真引擎一样：用户消息先落进会话记录，再「调模型」
          fs.appendFileSync(session.sessionFile, JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
          ran.push({ device: dev.name, bot: bot.name, model: bot.model, prompt: text, roots: bot.roots, readRoots: bot.readRoots, sessionFile: session.sessionFile });
          const note = m => { session.messages.push(m); if (dev.log) fs.appendFileSync(session.sessionFile, JSON.stringify({ type: 'message', message: m }) + '\n'); };
          const said = await (script[bot.name] || (async () => '做完了'))({ bot, hooks: opts.hooks, prompt: text, aborted, file: session.sessionFile });
          if (said?.mute) return;   // 一个字没说就完了
          if (said?.error) { if (said.half) note({ role: 'assistant', content: [{ type: 'text', text: said.half }] }); note({ role: 'assistant', content: [], stopReason: 'error', errorMessage: said.error }); return; }
          for (const s of said?.steps || []) note({ role: 'assistant', content: [{ type: 'toolCall', id: s, name: 'read', arguments: { path: s } }] });
          note({ role: 'assistant', content: [{ type: 'text', text: said?.text || (typeof said === 'string' ? said : '') }] });
        },
        abort() { abort(); }, dispose() {}, subscribe: () => () => {},
      };
      return session;
    },
  };
}

/** 加载一份真的 main.js 当作一台电脑（或它重启后的新进程） */
function boot(dev) {
  for (const k of Object.keys(require.cache)) if (k.startsWith(SRC + path.sep)) delete require.cache[k];
  const handlers = {};
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => dev.userData, getVersion: () => '0.0.0-test', isPackaged: !!dev.packaged, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: class {   // 只有设了 dev.notes 的那台「支持」，弹的记在里面
      static isSupported() { return !!dev.notes; }
      constructor(o) { dev.notes.push(o); }
      on() {} show() {}
    },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + `
;module.exports = { setEngine: e => { engine = e; }, setWin: w => { win = w; }, store, place, projects, mcpApi, startRun, active, running, jobQueue, pollJobs, pumpJobs, recoverRuns, pumpResume, sayTask, stopTask, quit: () => { leaving = true; }, abortAll: () => { for (const x of live.values()) x.abort(); }, replyRun, sweepChats, runSync, registerDevice, inSyncChain, pumpBack, pumpLine, dueOf, chain: () => syncChain, syncState, dataDir, inboxItems, pendingCount, nowData };`;
  const fakeProcess = { env: { MASS_DEV_SYNC: '1', ...dev.env }, argv: [], platform: process.platform, pid: process.pid };
  const quiet = { log() {}, error() {} };
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, fakeProcess, quiet);
  const m = mod.exports;
  m.jobs = req('./jobs');
  m.perm = req('./perm');
  m.interrupt = () => { for (const b of m.store.list(dev.data)) m.store.interruptRuns(b, dev.id); };
  m.place.setup({ id: dev.id, name: dev.name, sync: () => true });
  m.setEngine(fakeEngine(dev));
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  m.settle = async () => { let c; do { c = m.chain(); await c; await sleep(20); } while (c !== m.chain()); };
  m.sync = async () => { await m.settle(); await m.runSync(); await m.settle(); };
  m.poll = async () => { await m.pollJobs(); await m.settle(); };
  /** 看一遍队列，并等这台上开跑的都跑完、结果写完、推完 */
  m.work = async () => { await m.poll(); await until(() => m.jobQueue.idle() && !m.active.size, `${dev.name} 跑完`); await m.settle(); };
  return m;
}

function device(id, name) {
  const dev = { id, name, userData: path.join(root, `ud-${id}`), data: path.join(root, `data-${id}`) };
  if (!PART) return dev;
  fs.mkdirSync(dev.data, { recursive: true });
  json(path.join(dev.userData, 'device.json'), { id, name });
  json(path.join(dev.userData, 'settings.json'), { dataDir: dev.data, syncRemote: remote, screenshot: false });
  return dev;
}

const DA = device('aaaa1111', 'Mass-PC'), DB = device('bbbb2222', 'Laptop');
const seenFile = path.join(DB.userData, 'jobs-seen.json');
const addBot = (id, name, on, extra = {}) => {
  json(path.join(DA.data, 'bots', id, 'bot.json'), { id, name, duty: '', workdir: '', model: 'ocgo/x', allow: [], createdAt: '2026-11-01T00:00:00.000Z', ...extra });
  json(path.join(DA.data, 'bots', id, 'place.json'), { device: on.id, name: on.name });
};

let A, B, W;   // W = 测试用的那件事
const events = () => A.projects.find(DA.data, W.id).work.events;
const waiting = () => A.projects.find(DA.data, W.id).work.waiting;
const backOf = id => events().filter(e => e.id === `job-${id}`);
const jobIds = dir => (fs.existsSync(path.join(dir, 'jobs')) ? fs.readdirSync(path.join(dir, 'jobs')).sort() : []);
const runsOf = (who, bot) => ran.filter(r => r.device === who && r.bot === bot).length;
const send = async (task = '读一下 README 报第一行', bot = '远程') => (await A.mcpApi.send({ bot, task, from: 'Claude Code', work: W.id })).id;
/** 派一张并让 B 看得到 */
async function sent(task, bot) { const id = await send(task, bot); await A.sync(); await B.sync(); return id; }
const stateB = id => B.jobs.readState(DB.data, id);
const resultB = id => B.jobs.readResult(DB.data, id);
/** 主管在一次真的运行里调 ask_bot */
let asked = null;
function leadDoes(task = '读一下 README', work) {
  asked = null;
  script['主管'] = async ({ hooks, prompt }) => {
    if (prompt.includes('另一台的活交回了')) return '审完了，收尾';   // 被叫醒的那一轮不再派
    asked = await hooks.askBot('远程', task, work).then(text => ({ text }), e => ({ error: e.message }));
    return '派完了';
  };
}
const idIn = text => (/单号 ([a-z0-9]+)/.exec(text || '') || [])[1];

// 「两台配好、互相见过」这一段要几十个 git：父进程先做一次，各组从它的拷贝开始
const TPL = process.env.MASS_JOBS_TEST_TPL;
const TPL_DIRS = ['remote.git', ...['aaaa1111', 'bbbb2222'].flatMap(id => [`data-${id}`, `ud-${id}`])];
async function setup() {
  if (TPL && PART !== '__template') {
    for (const d of TPL_DIRS) fs.cpSync(path.join(TPL, d), path.join(root, d), { recursive: true });
    for (const dev of [DA, DB]) json(path.join(dev.userData, 'settings.json'), { dataDir: dev.data, syncRemote: remote, screenshot: false });
    A = boot(DA);
    B = boot(DB);
    W = read(path.join(root, 'ud-aaaa1111', 'test-work.json'));
    return;
  }
  addBot('lead', '主管', DA, { lead: true });
  addBot('near', '近处', DA);
  addBot('far', '远程', DB);
  addBot('far2', '远程同事', DB);
  json(path.join(DA.data, 'projects.json'), [{ id: 'p1', name: '游戏', dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' }]);
  A = boot(DA);
  A.registerDevice();
  W = A.projects.start(DA.data, 'p1', { title: '一件事', by: '你' });
  await A.sync();
  B = boot(DB);
  await B.sync();
  B.registerDevice();
  await B.sync();
  await A.sync();
}
async function makeTemplate() {
  json(path.join(DA.userData, 'test-work.json'), W);
  for (const d of TPL_DIRS) fs.cpSync(path.join(root, d), path.join(TPL, d), { recursive: true });
}

async function dispatchTests() {
  // ---- 6e：一张单都没有时照旧
  ok('登记表里有 jobs: 5', read(path.join(DA.data, 'devices', 'bbbb2222.json')).jobs === 5);
  const at0 = B.syncState.at;
  await sleep(30);
  await B.poll();
  ok('没有任何 job：poll 不去同步', B.syncState.at === at0);
  ok('没有任何 job：15 秒定时器不干活', !B.jobQueue.hasOpen() && !A.jobQueue.hasOpen());
  script['主管'] = async ({ hooks }) => hooks.askBot('近处', '本机的活', W.id);
  A.startRun(A.store.get(DA.data, 'lead'), { id: 's0', what: '找近处' });
  await until(() => !A.active.size, '本机 ask_bot');
  ok('没有任何 job：本机 ask_bot 照常在本机跑', runsOf('Mass-PC', '近处') === 1 && !jobIds(DA.data).length);
  ok('没有任何 job：本机交回照旧记事件', events().some(e => e.kind === '交回' && e.who === '近处' && e.ref.run));
  await A.sync();

  // ---- 没 jobs>=1 拒绝派
  const regB = path.join(DA.data, 'devices', 'bbbb2222.json'), regSaved = fs.readFileSync(regB, 'utf8');
  json(regB, { id: DB.id, name: DB.name });
  let n = events().length;
  let msg = await errOf(() => send());
  ok('那台没 jobs>=1：task_send 拒绝并提示更新', /先把 Laptop 上的 Mass 更新/.test(msg), msg);
  ok('那台没 jobs>=1：没写单、事里没记录', !jobIds(DA.data).length && events().length === n);
  leadDoes('读一下', W.id);
  A.startRun(A.store.get(DA.data, 'lead'), { id: 's1', what: '派' });
  await until(() => !A.active.size, '主管被拒');
  ok('那台没 jobs>=1：ask_bot 同样拒绝', /先把 Laptop 上的 Mass 更新/.test(asked?.error), JSON.stringify(asked));
  fs.writeFileSync(regB, regSaved);

  // ---- 谁能派
  A = boot(DA);   // 下面直接 require delegation.js，它要和 A 用同一份 place
  const projectsBefore = A.projects.works(DA.data, 'p1').length;
  msg = await errOf(() => A.mcpApi.send({ bot: '远程', task: '一句和哪个项目都无关的话', from: 'x' }));
  ok('task_send 到别台但挂不上事：拒绝', /要挂在一件事上/.test(msg) && !jobIds(DA.data).length && A.projects.works(DA.data, 'p1').length === projectsBefore, msg);
  const dg = require(path.join(SRC, 'delegation.js')).make({
    store: A.store, dataDir: () => DA.data, active: new Map(), needRun() {}, execRun: async () => { throw new Error('不该跑'); },
    workRef: () => ({ project: 'p1', id: W.id }), logWork() {}, firstLineOf: t => t, usageLine: () => '',
    dispatchRemote: a => A.jobQueue.dispatchFromBot(a),
  });
  A.place.setup({ id: DA.id, name: DA.name, sync: () => true });
  const lead = A.store.get(DA.data, 'lead');
  msg = await errOf(() => dg.delegate(lead, '远程', '活', 0, dg.owner(), W.id));
  ok('聊天里派到别台：拒绝', /聊天里还派不了跨设备/.test(msg), msg);
  const nested = dg.begin(lead, { id: 'r-nested', depth: 1, work: { project: 'p1', id: W.id } });
  msg = await errOf(() => dg.delegate(lead, '远程', '活', 2, nested));
  ok('已经转了两手：拒绝再派到别台', /不能再往下转/.test(msg), msg);
  ok('拒绝的都没写单', !jobIds(DA.data).length);
  msg = await dg.delegate(lead, '远程', '活', 1, nested);
  { const [one] = jobIds(DA.data), j = A.jobs.read(DA.data, one);
    ok('转交来的活里派到别台：转过去，不等也不叫醒', /不会再叫你/.test(msg) && jobIds(DA.data).length === 1 && j.depth === 2 && !j.from.run && !j.from.bot && j.from.name === lead.name, msg);
    fs.rmSync(path.join(DA.data, 'jobs', one), { recursive: true, force: true }); }

  // ---- 三种主管运行都派得出去
  leadDoes('现在页提的');
  script['近处'] = null;
  const leadRun = (await A.mcpApi.send({ bot: '主管', task: '游戏里查一件事', from: 'Claude Code', project: '游戏' })).id;
  await until(() => !A.active.size && asked, '新开一件');
  const j1 = idIn(asked?.text);
  ok('替它新开了一件事的主管运行能派到别台', !!j1, JSON.stringify(asked));
  ok('派出去的 job.json：发起运行、目标、depth', j1 && (() => { const j = A.jobs.read(DA.data, j1); return j.from.run === leadRun && j.from.device === DA.id && j.to.device === DB.id && j.to.bot === 'far' && j.depth === 1; })());
  const leadWork = j1 && A.jobs.read(DA.data, j1).work.id;
  const lw = () => A.projects.find(DA.data, leadWork).work;
  ok('事里有派活事件', lw().events.some(e => e.kind === '派活' && e.ref?.job === j1));
  ok('主管这一轮结束后，事仍显示等那台', lw().waiting === '远程@Laptop', lw().waiting);
  leadDoes('定时里派的', W.id);
  A.startRun(A.store.get(DA.data, 'lead'), { id: 's2', what: '派' });
  await until(() => !A.active.size && asked, '定时');
  const j2 = idIn(asked?.text);
  ok('定时的主管运行能派到别台', !!j2, JSON.stringify(asked));
  leadDoes('task_send 给主管后派的');
  const viaLead = await A.mcpApi.send({ bot: '主管', task: '派一下', from: 'Claude Code', work: W.id });
  await until(() => !A.active.size && asked, 'task_send 主管');
  const j3 = idIn(asked?.text);
  ok('task_send 派给主管的运行能派到别台', !!j3 && A.jobs.read(DA.data, j3).from.run === viaLead.id, JSON.stringify(asked));
  ok('一张单一个 id，派的时候本机没跑远程', new Set([j1, j2, j3]).size === 3 && !runsOf('Mass-PC', '远程'));
  script['远程'] = async () => '读到了';
  await A.sync();
  await B.sync();
  for (let i = 0; i < 6 && ![j1, j2, j3].every(id => B.jobs.isFinal(DB.data, id)); i++) await B.work();
  ok('三张都在 B 跑完', [j1, j2, j3].every(id => stateB(id)?.state === 'done') && runsOf('Laptop', '远程') === 3);
  await A.sync(); await A.poll();
  const leadRuns = () => A.store.runs(A.store.get(DA.data, 'lead'));
  await until(() => !A.active.size && !leadRuns().some(r => ['remote', 'running'].includes(r.status)), '三个主管运行都被叫醒跑完');
  ok('新开的那件事收到交回，叫醒跑完后等派活的那个来检查', lw().events.filter(e => e.id === `job-${j1}`).length === 1 && lw().waiting === 'Claude Code', lw().waiting);
  ok('另外两张各一条交回', backOf(j2).length === 1 && backOf(j3).length === 1);
  ok('三种主管运行各被叫醒一次', [j1, j2, j3].every(j => ran.filter(r => r.bot === '主管' && r.prompt.includes(`单号 ${j}`) && r.prompt.includes('另一台的活交回了')).length === 1));

}

async function doneTests() {
  let before;
  // ---- queued → done
  const full = '第一行结论：README 第一行是 Mass\n\n' + '细节'.repeat(3000);
  const toWin = [];   // 那台关着时不会有同步带来的刷新：派完这一下就得通知界面
  A.setWin({ isDestroyed: () => false, webContents: { send: (_ch, e) => toWin.push(e) } });
  let id = await send();
  A.setWin(null);
  ok('task_send 到别台：派完通知界面刷新', toWin.some(e => e.type === 'changed'), JSON.stringify(toWin));
  ok('task_send 到别台：立刻返回，单在本机', A.jobs.statusOf(DA.data, id) === 'queued');
  ok('task_status 查得到单号：queued', (await A.mcpApi.status(id, 0)).status === 'queued');
  ok('task_reply 单号：没在问时是插话，空话不收', /话是空的/.test(await errOf(async () => A.mcpApi.reply(id, ' '))));
  ok('等那台时 waiting 是 bot@设备', waiting() === '远程@Laptop', waiting());
  ok('有没结束的单：发起台定时器要干活', A.jobQueue.hasOpen());
  let midState = null;
  script['远程'] = async () => { await until(() => stateB(id)?.state === 'running', 'running'); midState = stateB(id); return full; };
  await A.sync();
  await B.sync();
  ok('有派给我的单：执行台定时器要干活', B.jobQueue.hasOpen());
  before = runsOf('Laptop', '远程');
  await B.work();
  ok('执行台领了跑了一次', runsOf('Laptop', '远程') === before + 1);
  ok('跑的过程中 state 是 running、带 runId', midState?.state === 'running' && !!midState.runId);
  const p = ran.findLast(r => r.device === 'Laptop').prompt;
  ok('prompt 里有任务、不许 commit / push、先 git status', p.includes('读一下 README 报第一行') && p.includes('不要 git commit / push') && p.includes('git status'));
  ok('state done、带 usage、seq 递增过', stateB(id).state === 'done' && stateB(id).usage.input === 100 && stateB(id).seq >= 3);
  ok('result.md 是全文', resultB(id) === full + '\n');
  ok('steps.json 写了', Array.isArray(read(path.join(DB.data, 'jobs', id, 'steps.json'))));
  ok('远端拿到了终态和全文', git(remote, 'show', `main:jobs/${id}/result.md`) === full + '\n' && JSON.parse(git(remote, 'show', `main:jobs/${id}/state.json`)).state === 'done');
  const localRun = B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
  ok('执行台的运行记录带 job、算已读', localRun?.job === id && localRun.seen === true);
  ok('执行台不往事里写交回', !B.projects.find(DB.data, W.id).work.events.some(e => e.id === `job-${id}` || e.ref?.run === localRun.id));
  await A.sync();
  await A.poll();
  let back = backOf(id);
  ok('A 那件事里恰好一条交回', back.length === 1);
  ok('交回：结论、status、usage、ref.job', back[0]?.text === '第一行结论：README 第一行是 Mass' && back[0].status === 'done' && back[0].usage.input === 100 && back[0].usage.cost === 0.5 && back[0].ref.job === id);
  ok('外部 agent 派的：交回后等它看，不挂到用户头上', waiting() === 'Claude Code', waiting());
  ok('交回后发起台定时器不再干活', !A.jobQueue.hasOpen());
  const v = await A.mcpApi.status(id, 0);
  ok('task_status 单号：done、全文、哪台', v.status === 'done' && v.text === full + '\n' && v.device === 'Laptop');
  await A.poll(); await A.poll();
  ok('重复处理还是一条', backOf(id).length === 1);
  A = boot(DA);
  await A.poll();
  ok('发起台重启后再处理还是一条', backOf(id).length === 1);

  // ---- 写到一半的 tmp 不被提交
  fs.writeFileSync(path.join(DB.data, 'jobs', id, 'state.json.tmp'), '{ 写到一');
  fs.writeFileSync(path.join(DB.data, 'jobs', id, 'result.md.tmp'), '写到一');
  await B.sync();
  ok('state.json.tmp / result.md.tmp 没被提交', !/\.tmp/.test(git(DB.data, 'ls-files', 'jobs')) && !/\.tmp/.test(git(remote, 'ls-tree', '-r', '--name-only', 'main', 'jobs')));

}

async function pushTests() {
  let id, before;
  // ---- 推失败不开跑
  script['远程'] = async () => '推上去之后才跑的';
  id = await sent();
  before = runsOf('Laptop', '远程');
  rejectPush(true);
  await B.work();
  ok('推失败：没开跑', runsOf('Laptop', '远程') === before);
  ok('推失败：本机记着 claimed，远端还没有', stateB(id)?.state === 'claimed' && !git(remote, 'ls-tree', '-r', '--name-only', 'main', 'jobs').includes(`${id}/state.json`));
  await B.work();
  ok('推一直失败：还是不跑，也不判 lost', runsOf('Laptop', '远程') === before && stateB(id)?.state === 'claimed');
  rejectPush(false);
  await B.work();
  ok('推得上去之后：跑一次，done', runsOf('Laptop', '远程') === before + 1 && stateB(id)?.state === 'done');

  // ---- bot 忙 / workdir 被占就留着
  id = await sent();
  before = runsOf('Laptop', '远程');
  B.active.set('far', 'someone-else');
  await B.poll();
  ok('bot 忙：不领，还是 queued', !stateB(id) && runsOf('Laptop', '远程') === before);
  B.active.delete('far');
  const farDir = B.store.get(DB.data, 'far').workdir;
  B.running.set('other', { bot: { workdir: path.join(farDir, 'sub') }, run: { id: 'other' }, kids: new Set() });
  await B.poll();
  ok('workdir 被别的运行占着（子目录）：不领', !stateB(id) && runsOf('Laptop', '远程') === before);
  B.running.delete('other');
  await B.work();
  ok('空出来之后照常跑', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === before + 1);

}

async function crashTests() {
  let id, before, back;
  // ---- 重复 poll 只跑一次
  let release;
  script['远程'] = () => new Promise(r => { release = () => r('慢活做完'); });
  id = await sent();
  before = runsOf('Laptop', '远程');
  await Promise.all([B.pollJobs(), B.pollJobs(), B.pollJobs()]);
  await until(() => release, '慢活开跑');
  await B.poll(); await B.poll();
  ok('并发 poll + 跑着的时候再 poll：只跑一次', runsOf('Laptop', '远程') === before + 1);
  ok('跑着的时候不被判 lost', ['claimed', 'running'].includes(stateB(id)?.state));
  release();
  await B.work();
  ok('慢活做完：done', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === before + 1);

  // ---- 跑到一半杀掉，重启后 → lost
  release = null;
  id = await sent();
  before = runsOf('Laptop', '远程');
  await B.poll();
  await until(() => release && stateB(id)?.state === 'running', '跑起来');
  await B.sync();
  B = boot(DB);
  B.interrupt();   // 启动时 main 做的那一步
  // 崩之前调过工具：整理步骤时要拿得到 bot 的名字
  B.setEngine({ ...fakeEngine(DB), readMessages: () => [{ role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: 'ping' } }] }] });
  await B.work();
  B.setEngine(fakeEngine(DB));
  ok('跑到一半重启：lost', stateB(id)?.state === 'lost', JSON.stringify(stateB(id)));
  ok('跑到一半重启：没有重跑', runsOf('Laptop', '远程') === before + 1);
  ok('lost 的说明写进 result', /重启或崩了/.test(resultB(id)));
  const lostSteps = path.join(DB.data, 'jobs', id, 'steps.json');
  ok('lost 也有 steps.json（崩之前做到哪）', fs.existsSync(lostSteps) && read(lostSteps)[0]?.who === '远程');
  await A.sync(); await A.poll();
  back = backOf(id);
  ok('lost 也交回一条，算 failed', back.length === 1 && back[0].status === 'failed' && back[0].text.startsWith('没做完：'));

}

async function claimTests() {
  let id, before, release;
  // ---- 6b：claimed 已推、运行记录还没存就崩
  script['远程'] = async () => '不该跑';
  id = await sent();
  before = runsOf('Laptop', '远程');
  rejectPush(true);
  await B.work();
  rejectPush(false);
  git(DB.data, 'push', '-q', 'origin', 'HEAD:main');   // 推成功了，紧接着进程没了
  ok('6b 现场：远端是 claimed，没有运行记录', JSON.parse(git(remote, 'show', `main:jobs/${id}/state.json`)).state === 'claimed' && !B.store.runs(B.store.get(DB.data, 'far')).some(r => r.job === id));
  B = boot(DB);
  B.interrupt();
  await B.work();
  ok('6b claimed 后崩：重启落 lost，没跑', stateB(id)?.state === 'lost' && runsOf('Laptop', '远程') === before);

  // ---- 6b：只记了「要领」、state 还没写就崩 → 什么都没跑过，重新领
  script['远程'] = async () => '重新领的做完了';
  id = await sent();
  json(seenFile, { ...read(seenFile), [id]: { runId: 'deadrun', boot: 'oldboot', phase: 'claim' } });
  await B.work();
  ok('6b 记了要领、state 没写就崩：重新领并跑完', stateB(id)?.state === 'done' && resultB(id) === '重新领的做完了\n');

  // ---- 6b：本地跑完了、result/state 还没写就崩
  release = null;
  script['远程'] = () => new Promise(r => { release = () => r('本地跑完的结论'); });
  id = await sent();
  before = runsOf('Laptop', '远程');
  await B.poll();
  await until(() => release && stateB(id)?.state === 'running', '跑起来');
  await B.settle();
  B.inSyncChain(() => new Promise(() => {}));   // 从这里起这个进程再也写不进队列
  release();
  await until(() => B.store.runs(B.store.get(DB.data, 'far')).some(r => r.job === id && r.status === 'done'), '运行记录 done');
  ok('6b 现场：运行已 done，state 还是 running，没有 result', stateB(id)?.state === 'running' && !resultB(id));
  B = boot(DB);
  B.interrupt();
  await B.work();
  ok('6b 跑完没写就崩：重启后补写 done 和全文', stateB(id)?.state === 'done' && resultB(id) === '本地跑完的结论\n');
  ok('6b 跑完没写就崩：没有重跑', runsOf('Laptop', '远程') === before + 1);

}

async function rollbackTests() {
  let id, before;
  // ---- 同步回退：state.json 没了但本机记着跑过
  script['远程'] = async () => '只跑一次的';
  id = await sent();
  await B.work();
  before = runsOf('Laptop', '远程');
  fs.rmSync(path.join(DB.data, 'jobs', id, 'state.json'));
  await B.work();
  ok('state 被回退：按本机记录补回 done，不重跑', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === before);
  id = await sent();
  json(seenFile, { ...read(seenFile), [id]: { runId: 'goneRun', boot: 'oldboot', phase: 'run' } });
  await B.work();
  ok('state 没了、运行记录也没了：lost，不重跑', stateB(id)?.state === 'lost' && runsOf('Laptop', '远程') === before);
  id = await sent();
  json(path.join(DB.data, 'jobs', id, 'state.json'), '不是对象');
  await B.work();
  ok('state.json 读不懂：lost，不跑', stateB(id)?.state === 'lost' && runsOf('Laptop', '远程') === before);

}

async function askTests() {
  let id;
  // ---- 6a：问用户。发起台是还不会答的旧版（0.1.61 登记的是 jobs: 1），问答退回「failed 带问题原文」
  setCap(DA, 1);
  await A.sync();
  script['远程'] =async ({ hooks }) => { hooks.ask('存档要删 A 还是 B？', ['删 A', '删 B']); return '已放进收件箱'; };
  id = await sent();
  await B.work();
  ok('6a ask_user：终态 failed', stateB(id)?.state === 'failed', JSON.stringify(stateB(id)));
  ok('6a ask_user：问题和选项原文在 result 里', ['跨设备问答还没做', '存档要删 A 还是 B？', '- 删 A', '- 删 B'].every(s => resultB(id).includes(s)));
  let far = B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
  ok('6a ask_user：那台收件箱里没有待答、不算未读', far.status === 'failed' && !far.question && far.seen === true);
  await A.sync(); await A.poll();
  ok('6a ask_user：发起台收到一条 failed 交回', backOf(id).length === 1 && backOf(id)[0].status === 'failed' && backOf(id)[0].text.includes('跨设备问答还没做'));

  // ---- 6a：要用户点头的一步
  const LOOK = { command: 'ls ~/AppData/Roaming/Microsoft/Windows' };   // 别的软件的数据：要问。只交给 guard 判断，不真的跑
  let guarded = null, soft = null, plain = 'x';
  script['远程'] = async ({ hooks }) => { plain = hooks.guard('read', { path: path.join(path.parse(os.homedir()).root, 'mass-jobs-test-no-such', 'a.txt') }); ({ one: soft, two: guarded } = await insist(hooks, 'bash', LOOK)); return '停了'; };
  id = await sent();
  await B.work();
  ok('读别处的文件：直接做', plain === null, JSON.stringify(plain));
  ok('要用户点头、又有别的做法的：头一次拦下但不停，提一句', !!soft && !soft.terminate && /先没做/.test(soft.reason), JSON.stringify(soft));
  ok('6a 要点头：原样再来，这一轮被停下', guarded?.terminate === true, JSON.stringify(guarded));
  ok('6a 要点头：终态 failed，哪一步写在 result 里', stateB(id)?.state === 'failed' && resultB(id).includes('这一步要用户点头') && resultB(id).includes('Microsoft\\Windows'));
  far = B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
  ok('6a 要点头：没有挂在那台等点', far.status === 'failed' && !far.access);

  // ---- 6a：那张单里再找的本机同事问了
  let fromKid = '';
  script['远程同事'] = async ({ hooks }) => { hooks.ask('同事想问的', ['好']); return '问了'; };
  script['远程'] = async ({ hooks }) => { fromKid = await hooks.askBot('远程同事', '帮个忙').catch(e => e.message); return '同事问了问题，我交回去'; };
  id = await sent();
  await B.work();
  const kid = B.store.runs(B.store.get(DB.data, 'far2')).at(-1);
  ok('6a 单里的同事问用户：也不挂 ask', kid.jobRoot === id && kid.status === 'failed' && kid.seen === true);
  ok('6a 单里的同事问用户：问题原文回到接单的 bot', fromKid.includes('同事想问的') && fromKid.includes('跨设备问答还没做'), fromKid);
  ok('6a 单里的同事问用户：单有终态', stateB(id)?.state === 'done');

}

async function badJobTests() {
  let id, before;
  // ---- bot 删了 / 改绑 / v 太高
  script['远程'] = async () => '照常';
  id = await sent();
  before = runsOf('Laptop', '远程');
  const placeFile = path.join(DB.data, 'bots', 'far', 'place.json'), placeSaved = fs.readFileSync(placeFile, 'utf8');
  json(placeFile, { device: DA.id, name: DA.name });
  await B.work();
  ok('改绑别处：failed，没跑', stateB(id)?.state === 'failed' && resultB(id).includes('改绑到 Mass-PC') && runsOf('Laptop', '远程') === before);
  fs.writeFileSync(placeFile, placeSaved);
  id = await sent();
  const botFile = path.join(DB.data, 'bots', 'far', 'bot.json'), botSaved = fs.readFileSync(botFile, 'utf8');
  fs.rmSync(botFile);
  await B.work();
  ok('bot 已删：failed，没跑', stateB(id)?.state === 'failed' && resultB(id).includes('已删') && runsOf('Laptop', '远程') === before);
  fs.writeFileSync(botFile, botSaved);
  await B.sync(); await A.sync();   // 让 A 也看到恢复后的绑定
  json(path.join(DB.data, 'jobs', 'futurejob01', 'job.json'), { v: 99, id: 'futurejob01', to: { device: DB.id, bot: { new: 'shape' } } });
  await B.work();
  ok('v 太高：failed，没跑', stateB('futurejob01')?.state === 'failed' && resultB('futurejob01').includes('v99') && runsOf('Laptop', '远程') === before);

  // ---- 6c：同步来的坏单
  const good = () => ({ v: 1, from: { device: DA.id, bot: '', name: 'x', run: '' }, to: { device: DB.id, bot: 'far', name: '远程' }, work: { project: 'p1', id: W.id }, task: '活', depth: 0, via: 'x', createdAt: new Date().toISOString() });
  const bad = {
    badbot0001: { ...good(), to: { device: DB.id, bot: '../../lead' } },
    badwork001: { ...good(), work: { project: '../../../evil', id: W.id } },
    badtask001: { ...good(), task: 42 },
    baddepth01: { ...good(), depth: -5 },
    badid00001: { ...good(), id: '../../escape' },
    badfrom001: { ...good(), from: null },
  };
  for (const [k, x] of Object.entries(bad)) json(path.join(DB.data, 'jobs', k, 'job.json'), { id: k, ...x });
  fs.mkdirSync(path.join(DB.data, 'jobs', 'badjson001'));
  fs.writeFileSync(path.join(DB.data, 'jobs', 'badjson001', 'job.json'), '{ 坏的');
  json(path.join(DB.data, 'jobs', 'Bad Name!!', 'job.json'), { ...good(), id: 'Bad Name!!' });
  json(path.join(DB.data, 'jobs', 'nulljob0001', 'job.json'), null);
  before = runsOf('Laptop', '远程');
  id = await sent();
  await B.work();
  const badNames = [...Object.keys(bad), 'badjson001', 'Bad Name!!', 'nulljob0001'];
  ok('6c 坏单全部跳过，没写任何东西', badNames.every(k => fs.readdirSync(path.join(DB.data, 'jobs', k)).join() === 'job.json'));
  ok('6c 坏单不影响同一轮里的好单', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === before + 1, `${id} ${JSON.stringify(stateB(id))} A=${jobIds(DA.data).includes(id)} B=${jobIds(DB.data).includes(id)} ${JSON.stringify(B.jobs.read(DB.data, id))} ${B.jobs.statusOf(DB.data, id)} ${fs.existsSync(path.join(DB.data, 'bots', 'far', 'bot.json'))}`);
  ok('6c 坏单不让定时器一直转', !B.jobQueue.hasOpen());
  ok('6c 坏单号拼不成路径', B.jobQueue.view('../../x') === null && /单号不对/.test(await errOf(() => B.jobs.writeState(DB.data, '../../x', { state: 'done' }))));

  // ---- closed.json 优先
  id = await sent();
  json(path.join(DB.data, 'jobs', id, 'closed.json'), { reason: 'withdrawn' });
  before = runsOf('Laptop', '远程');
  await B.work();
  ok('closed.json：算终态，不领不跑，那台写 stopped', B.jobs.isFinal(DB.data, id) && B.jobs.statusOf(DB.data, id) === 'withdrawn' && stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === before);
}

// ---------------------------------------------------------------- 等和叫醒
const leadBot = () => A.store.get(DA.data, 'lead');
const runA = rid => A.store.getRun(leadBot(), rid);
const patchRun = (rid, patch) => A.store.saveRun(leadBot(), { ...runA(rid), ...patch });
const idle = async () => { await sleep(60); await until(() => !A.active.size, 'A 跑完'); await sleep(30); await until(() => !A.active.size, 'A 跑完（含接着叫醒的）'); };
const leadRan = () => ran.filter(r => r.device === 'Mass-PC' && r.bot === '主管');
const wakesFor = jid => leadRan().filter(r => r.prompt.includes('另一台的活交回了') && r.prompt.includes(`单号 ${jid}）`));
let leadN = 0;
/** 在 A 上让主管跑一轮（挂在 W 上）：第一轮派 tasks 里的每一条，after 里可以再做点事 */
async function leadRound(tasks, { after, onWake } = {}) {
  const ids = [];
  script['主管'] = async ctx => {
    if (ctx.prompt.startsWith('开工')) {
      for (const t of tasks) ids.push(idIn(await ctx.hooks.askBot('远程', t)));
      return (after && await after(ctx, ids)) || '派完了，等交回';
    }
    return (onWake && await onWake(ctx, ids)) || '审完了，收尾';
  };
  const rid = `lead${++leadN}`;
  const run = { id: rid, scheduleId: null, title: `第 ${leadN} 轮`, work: { project: 'p1', id: W.id }, startedAt: new Date().toISOString(), sessionFile: null, seen: false };
  A.startRun(leadBot(), { what: '开工' }, run);
  await until(() => !A.active.size, '主管这一轮');
  return { rid, ids };
}
/** B 把这几张做完，推上去，A 拉下来（不 poll，不叫醒） */
async function finishOnB(ids) {
  await A.sync(); await B.sync();
  for (let i = 0; i < 8 && !ids.every(x => B.jobs.isFinal(DB.data, x)); i++) await B.work();
  await A.sync();
}

async function wakeSetup() {
  await A.settle();
  A = boot(DA);
  script['远程'] = async ({ prompt }) => `结论：${/报 (\S+)/.exec(prompt)?.[1] || '好了'}`;
}

async function wakeOnce() {
  await wakeSetup();
  let w;
  // ---- 两个 job 齐了才叫醒，且只一次
  let { rid, ids } = await leadRound(['报 甲', '报 乙']);
  ok('派完两张：主管这一轮记 remote，不是 done', runA(rid).status === 'remote');
  ok('remote：算已读（不挂未读）', runA(rid).seen === true);
  ok('remote：事里没有主管的交回，有一条带用量的备注', !events().some(e => e.kind === '交回' && e.ref?.run === rid) && events().filter(e => e.kind === '备注' && e.ref?.run === rid && e.usage?.input === 100).length === 1);
  ok('remote：waiting 显示 bot@设备', waiting() === '远程@Laptop', waiting());
  ok('remote：task_status 不报 done', (await A.mcpApi.status(rid, 0)).status === 'remote');
  const t0 = Date.now();
  const st = await A.mcpApi.status(rid, 1);
  ok('remote：task_status 带 wait 会等着，不立刻返回', Date.now() - t0 >= 900 && st.status === 'remote');
  await A.sync(); await B.sync();
  B.active.set('far', 'hold');   // 先只让第一张做完
  await B.poll();
  B.jobs.writeState(DB.data, ids[0], { state: 'done' });
  fs.writeFileSync(path.join(DB.data, 'jobs', ids[0], 'result.md'), '结论：甲\\n');
  await B.sync(); await A.sync();
  await A.poll(); await idle();
  ok('两张只齐一张：不叫醒', !wakesFor(ids[0]).length && runA(rid).status === 'remote');
  ok('两张只齐一张：waiting 还是等那台', waiting() === '远程@Laptop', waiting());
  B.active.delete('far');
  await finishOnB(ids);
  const file1 = runA(rid).sessionFile;
  await A.poll(); await idle();
  w = wakesFor(ids[0]);
  ok('两张齐了：叫醒一次，两张的结果在同一条里', w.length === 1 && wakesFor(ids[1]).length === 1 && w[0].prompt.includes('结论：甲') && w[0].prompt.includes('结论：乙'), JSON.stringify(w));
  ok('叫醒是接着同一段会话', w[0]?.sessionFile === file1);
  ok('叫醒的话里有用量行', /用量：/.test(w[0]?.prompt));
  ok('叫醒跑完：done，jobsGot 两张，delivery 清掉', runA(rid).status === 'done' && runA(rid).jobsGot.length === 2 && !runA(rid).delivery);
  ok('叫醒跑完：记主管的交回，waiting 回到你', events().filter(e => e.kind === '交回' && e.ref?.run === rid).length === 1 && waiting() === '你', waiting());
  await A.poll(); await A.poll(); A.pumpJobs(); await idle();
  ok('再 poll / pump 几遍：还是只叫过一次', wakesFor(ids[0]).length === 1);
  await A.settle();   // 旧「进程」还在推的同步先做完，两份不能同时动一个 git 目录
  A = boot(DA);
  A.recoverRuns();
  await A.poll(); await idle();
  ok('重启后对老单再处理：不再叫醒', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

  // ---- job 先于主管这一轮结束就 done
  let midStatus = null;
  ({ rid, ids } = await leadRound(['报 丙'], { after: async (_ctx, sentIds) => {
    await finishOnB(sentIds);
    await A.poll();
    midStatus = [A.jobs.isFinal(DA.data, sentIds[0]), wakesFor(sentIds[0]).length, waiting()];
  } }));
  ok('先 done：主管还在跑时不叫醒，waiting 是主管', midStatus?.[0] === true && midStatus[1] === 0 && midStatus[2] === '主管', JSON.stringify(midStatus));
  await idle();
  ok('先 done：这一轮结束仍记 remote，随后投递一次', events().some(e => e.kind === '备注' && e.ref?.run === rid) && wakesFor(ids[0]).length === 1);
  ok('先 done：最后是 done', runA(rid).status === 'done');

}

async function wakeAsk() {
  await wakeSetup();
  let rid, ids, w;
  // ---- 派完同一轮 ask，答复时随回复送到
  ({ rid, ids } =await leadRound(['报 丁'], { after: ctx => { ctx.hooks.ask('要继续吗？', ['继续']); return '问了'; } }));
  ok('派完就问：记 ask', runA(rid).status === 'ask');
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('ask 期间交回了：不叫醒，问题还在', !wakesFor(ids[0]).length && runA(rid).status === 'ask');
  A.replyRun('lead', rid, '继续');
  await idle();
  w = wakesFor(ids[0]);
  ok('答复时：结果拼在「用户回复」后面一起送', w.length === 1 && w[0].prompt.startsWith('用户回复：继续') && w[0].prompt.includes('结论：丁'), JSON.stringify(w));
  ok('答复时：跑完 done，记进 jobsGot', runA(rid).status === 'done' && runA(rid).jobsGot.includes(ids[0]));
  await A.poll(); await idle();
  ok('答复送过了：不再单独叫醒', wakesFor(ids[0]).length === 1);

  // ---- ask 答复时那张还没交回：这一轮结束变 remote，交回后再叫
  ({ rid, ids } = await leadRound(['报 戊'], { after: ctx => { ctx.hooks.ask('先问一句', ['好']); return '问了'; } }));
  // 外面的 AI 替用户回一句「通过」：活照样接着做，稿子不算用户通过
  A.projects.log(DA.data, 'p1', W.id, { who: '主管', kind: '提交', text: '# 一篇稿', ref: { hash: 'h-forge' } });
  A.mcpApi.reply(rid, '通过');
  { const e = events().filter(x => x.kind === '答').at(-1); ok('外面的 AI 回「通过」：记它的名字，不放行稿子', e.text === '通过' && e.who !== '你' && !('approved' in e.ref) && !A.projects.pieceStatus(A.projects.find(DA.data, W.id).work).approved, JSON.stringify(e)); }
  await idle();
  ok('答复时还没交回：续跑完记 remote', runA(rid).status === 'remote' && !wakesFor(ids[0]).length && waiting() === '远程@Laptop', runA(rid).status + waiting());
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('之后交回：叫醒一次', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

  // ---- 权限问题点「不允许」直接收掉（bot 正忙）
  ({ rid, ids } = await leadRound(['报 己']));
  patchRun(rid, { status: 'ask', question: '想用别的文件夹', access: 'X' });
  A.active.set('lead', 'someone-else');
  A.replyRun('lead', rid, '不允许');
  ok('不允许直接收掉、但还欠着结果：记 remote', runA(rid).status === 'remote');
  await sleep(50);
  A.active.delete('lead');
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('不允许之后交回：照样叫醒一次', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

}

async function wakeErrors() {
  await wakeSetup();
  let rid, ids;
  // ---- 旧的 done 却欠着结果
  ({ rid, ids } =await leadRound(['报 庚']));
  patchRun(rid, { status: 'done' });
  await A.poll();
  ok('done 却欠着、那张没交回：改记 remote', runA(rid).status === 'remote');
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('done 却欠着：交回后叫醒', wakesFor(ids[0]).length === 1);

  // ---- 本轮以模型报错（非用户停）结束
  ({ rid, ids } = await leadRound(['报 辛'], { after: () => { throw new Error('模型 500'); } }));
  ok('本轮模型报错但欠着结果：记 remote', runA(rid).status === 'remote' && runA(rid).text.includes('模型 500'));
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('本轮模型报错：交回后照样叫醒', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

  // ---- 叫醒那一轮模型报错：prompt 已经进了会话，不重送
  ({ rid, ids } = await leadRound(['报 壬'], { onWake: () => { throw new Error('模型挂了'); } }));
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('叫醒那轮模型报错：算送过，failed 给用户看', wakesFor(ids[0]).length === 1 && runA(rid).status === 'failed' && runA(rid).jobsGot.includes(ids[0]) && !runA(rid).seen);
  await A.poll(); await idle();
  ok('叫醒那轮模型报错：不重送', wakesFor(ids[0]).length === 1);

}

async function wakeAgain() {
  await wakeSetup();
  let rid, ids;
  // ---- 被叫醒后又派一张：第二轮 remote
  let second = null;
  ({ rid, ids } = await leadRound(['报 子'], { onWake: async ctx => {
    if (second) return '两轮都完了';
    second = idIn(await ctx.hooks.askBot('远程', '报 丑'));
    return '返工，又派了一张';
  } }));
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('叫醒后又派一张：再记 remote，waiting 又是等那台', !!second && runA(rid).status === 'remote' && waiting() === '远程@Laptop', waiting());
  await finishOnB([second]);
  await A.poll(); await idle();
  ok('第二轮交回：再叫一次，只带新那张', wakesFor(second).length === 1 && !wakesFor(second)[0].prompt.includes(`单号 ${ids[0]}）`) && wakesFor(ids[0]).length === 1);
  ok('第二轮跑完：done，waiting 回到你', runA(rid).status === 'done' && waiting() === '你', waiting());

  // ---- 结果到时主管正在跑别的
  ({ rid, ids } = await leadRound(['报 寅']));
  await finishOnB(ids);
  let free = null;
  script['主管'] = async ({ prompt }) => (prompt.includes('别的活') ? new Promise(r => { free = () => r('别的做完了'); }) : '审完了，收尾');
  A.startRun(leadBot(), { what: '别的活' });
  await until(() => free, '别的活跑起来');
  await A.poll(); await sleep(150);
  ok('主管在跑别的：不叫醒', !wakesFor(ids[0]).length && runA(rid).status === 'remote');
  free();
  await until(() => wakesFor(ids[0]).length, '别的活做完后自己叫醒（不靠 poll）');
  await idle();
  ok('主管空出来：execRun 收尾那次 pump 就叫醒了', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

}

async function wakeOpenFails() {
  await wakeSetup();
  let rid, ids, w;
  // ---- engine.open 持续失败：回到待投递、有退避
  ({ rid, ids } =await leadRound(['报 卯']));
  await finishOnB(ids);
  const evBefore = events().filter(e => e.ref?.run === rid).length;
  openFails = '主管';
  let o0 = opens;
  await A.poll(); await idle();
  ok('open 失败：试了一次，回到待投递', opens === o0 + 1 && runA(rid).status === 'remote' && !runA(rid).delivery && !(runA(rid).jobsGot || []).length);
  ok('open 失败：记下退避时间', runA(rid).wake?.fails === 1 && runA(rid).wake.at > Date.now() + 20000);
  ok('open 失败：不往事里记东西', events().filter(e => e.ref?.run === rid).length === evBefore);
  for (let i = 0; i < 6; i++) { await A.poll(); A.pumpJobs(); }
  await idle();
  ok('open 失败：没到点不再砸', opens === o0 + 1);
  patchRun(rid, { wake: { fails: 1, at: Date.now() - 1 } });
  await A.poll(); await idle();
  ok('open 失败：到点再试一次，间隔翻倍', opens === o0 + 2 && runA(rid).wake.fails === 2 && runA(rid).wake.at > Date.now() + 50000);
  patchRun(rid, { wake: { fails: 40, at: Date.now() - 1 } });
  await A.poll(); await idle();
  ok('open 失败：退避封顶半小时', runA(rid).wake.fails === 41 && runA(rid).wake.at <= Date.now() + 30 * 60 * 1000);
  openFails = null;
  patchRun(rid, { wake: { fails: 41, at: Date.now() - 1 } });
  await A.poll(); await idle();
  ok('open 好了：送到一次，退避清掉', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done' && !runA(rid).wake);

  // ---- ask 答复那次 open 失败：用户的回复不丢
  ({ rid, ids } = await leadRound(['报 辰'], { after: ctx => { ctx.hooks.ask('删吗？', ['删']); return '问了'; } }));
  await finishOnB(ids);
  openFails = '主管';
  A.replyRun('lead', rid, '别删，留着');
  await idle();
  ok('答复那次 open 失败：remote，回复原文存着', runA(rid).status === 'remote' && runA(rid).wake?.prefix === '用户回复：别删，留着');
  openFails = null;
  patchRun(rid, { wake: { ...runA(rid).wake, at: 0 } });
  await A.poll(); await idle();
  w = wakesFor(ids[0]);
  ok('答复那次 open 失败：重试时回复和结果一起送到', w.length === 1 && w[0].prompt.startsWith('用户回复：别删，留着') && w[0].prompt.includes('结论：辰'));

  // ---- 崩在 delivery 落盘后、prompt 前：重送一次
  ({ rid, ids } = await leadRound(['报 巳']));
  await finishOnB(ids);
  patchRun(rid, { status: 'running', delivery: { key: 'kneverwritten', ids } });
  await A.settle();   // 旧「进程」还在推的同步先做完，两份不能同时动一个 git 目录
  A = boot(DA);
  A.recoverRuns();
  ok('崩在 prompt 前：启动时清 delivery、回到 remote（没被 interruptRuns 标成失败）', runA(rid).status === 'remote' && !runA(rid).delivery && !runA(rid).interrupted && !(runA(rid).jobsGot || []).length);
  await A.poll(); await idle();
  ok('崩在 prompt 前：重送一次', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');
  await A.poll(); await idle();
  ok('崩在 prompt 前：只重送一次', wakesFor(ids[0]).length === 1);

}

async function wakeCrash() {
  await wakeSetup();
  let rid, ids;
  // ---- 崩在 prompt 后、记 jobsGot 前：不重送。真的让叫醒那一轮挂住，再换一个新进程
  let hung = false;
  ({ rid, ids } = await leadRound(['报 午'], { onWake: () => { hung = true; return new Promise(() => {}); } }));
  await finishOnB(ids);
  await A.poll();
  await until(() => hung, '叫醒那一轮挂住');
  ok('崩在 prompt 后 现场：running，delivery 在盘上，jobsGot 还没有', runA(rid).status === 'running' && runA(rid).delivery?.ids[0] === ids[0] && !runA(rid).jobsGot);
  await A.settle();   // 旧「进程」还在推的同步先做完，两份不能同时动一个 git 目录
  A = boot(DA);
  A.recoverRuns();
  ok('崩在 prompt 后：启动时并入 jobsGot、清 delivery、按现有逻辑标中断', runA(rid).jobsGot?.includes(ids[0]) && !runA(rid).delivery && runA(rid).status === 'failed' && runA(rid).interrupted);
  await A.poll(); await idle();
  ok('崩在 prompt 后：不重送', wakesFor(ids[0]).length === 1);

  // ---- 派完还没结束就重启：中断 + 待投递
  hung = false;
  ({ rid, ids } = await (async () => {
    const got = [];
    script['主管'] = async ctx => {
      if (ctx.prompt.startsWith('开工')) { got.push(idIn(await ctx.hooks.askBot('远程', '报 未'))); hung = true; return new Promise(() => {}); }
      return '审完了，收尾';
    };
    const r = `lead${++leadN}`;
    A.startRun(leadBot(), { what: '开工' }, { id: r, scheduleId: null, title: '派完就崩', work: { project: 'p1', id: W.id }, startedAt: new Date().toISOString(), sessionFile: null, seen: false });
    await until(() => hung, '派完挂住');
    return { rid: r, ids: got };
  })());
  await A.settle();   // 旧「进程」还在推的同步先做完，两份不能同时动一个 git 目录
  A = boot(DA);
  A.recoverRuns();
  ok('派完就被重启打断：改记 remote，waiting 是等那台', runA(rid).status === 'remote' && runA(rid).interrupted && waiting() === '远程@Laptop', runA(rid).status + waiting());
  await finishOnB(ids);
  await A.poll(); await idle();
  ok('派完就被重启打断：交回后照样叫醒', wakesFor(ids[0]).length === 1 && runA(rid).status === 'done');

  // ---- 用户点停：跑着的时候
  let release = null;
  script['主管'] = async ctx => {
    if (!ctx.prompt.startsWith('来停我')) return '不该被叫醒';
    release = { id: idIn(await ctx.hooks.askBot('远程', '报 申')) };
    await new Promise(r => { release.go = r; });
    return '被停了';
  };
  let sentRun = await A.mcpApi.send({ bot: '主管', task: '来停我', from: 'Claude Code', work: W.id });
  await until(() => release?.go, '派完等停');
  await A.mcpApi.stop(sentRun.id);
  release.go();
  await idle();
  let jid = release.id;
  ok('跑着时点停：failed，欠着的直接记进 jobsGot', runA(sentRun.id).status === 'failed' && runA(sentRun.id).jobsGot?.includes(jid));
  await finishOnB([jid]);
  await A.poll(); await idle();
  ok('跑着时点停：之后交回也不叫醒，交回照记', !wakesFor(jid).length && backOf(jid).length === 1);

}

async function wakeRest() {
  await wakeSetup();
  let sentRun, jid;
  // ---- task_send 给主管、主管派到别台；等的时候点停
  script['主管'] =async ctx => (ctx.prompt.startsWith('转一下') ? (jid = idIn(await ctx.hooks.askBot('远程', '报 酉')), '派完了') : '不该被叫醒');
  sentRun = await A.mcpApi.send({ bot: '主管', task: '转一下', from: 'Claude Code', work: W.id });
  await idle();
  ok('task_send→主管→别台：task_status 报 remote 不报 done', (await A.mcpApi.status(sentRun.id, 0)).status === 'remote');
  await A.mcpApi.stop(sentRun.id);
  ok('等的时候 task_stop：failed，记进 jobsGot', runA(sentRun.id).status === 'failed' && runA(sentRun.id).jobsGot?.includes(jid));
  await finishOnB([jid]);
  await A.poll(); await idle();
  ok('等的时候停了：交回后不叫醒', !wakesFor(jid).length);

  // ---- ask_bot 明说 work、运行本身没挂事：派完挂上去，等完改得回来
  script['主管'] = async ctx => (ctx.prompt.startsWith('没挂事') ? (jid = idIn(await ctx.hooks.askBot('远程', '报 戌', W.id)), '派完了') : '收尾');
  A.startRun(leadBot(), { what: '没挂事' }, { id: 'leadnowork', scheduleId: null, title: '没挂事', startedAt: new Date().toISOString(), sessionFile: null, seen: false });
  await idle();
  ok('没挂事的运行派到别台：挂到那件事上', runA('leadnowork').status === 'remote' && runA('leadnowork').work?.id === W.id);
  await finishOnB([jid]);
  await A.poll(); await idle();
  ok('没挂事的运行：叫醒跑完 waiting 回到你', runA('leadnowork').status === 'done' && waiting() === '你', waiting());

}

async function wakeSessions() {
  await wakeSetup();
  let rid, ids, w;
  // ---- 会话记录被删了：开新的一段送
  ({ rid, ids } =await leadRound(['报 亥']));
  fs.rmSync(runA(rid).sessionFile);
  await finishOnB(ids);
  await A.poll(); await idle();
  w = wakesFor(ids[0]);
  ok('会话记录没了：新开一段送，说明原来那次是什么', w.length === 1 && w[0].prompt.includes('会话记录没了') && runA(rid).status === 'done');

  // ---- sweepChats 保留 remote 的会话；运行记录裁剪不裁 remote
  ({ rid, ids } = await leadRound(['报 末']));
  const runsDir = leadBot().runsDir;
  fs.mkdirSync(runsDir, { recursive: true });
  const kept = path.join(runsDir, 'kept.jsonl'), gone = path.join(runsDir, 'gone.jsonl');
  const old = new Date(Date.now() - 30 * 86400000);
  for (const f of [kept, gone]) { fs.writeFileSync(f, ''); fs.utimesSync(f, old, old); }
  patchRun(rid, { sessionFile: kept });
  A.sweepChats(Date.now());
  ok('sweepChats：remote 的会话 30 天也不删，别的照删', fs.existsSync(kept) && !fs.existsSync(gone));
  const runsFile = path.join(DA.data, 'bots', 'lead', 'runs.json'), savedRuns = fs.readFileSync(runsFile, 'utf8');
  json(runsFile, [runA(rid), ...Array.from({ length: 205 }, (_, i) => ({ id: `fill${i}`, status: 'done' }))]);
  A.store.saveRun(leadBot(), { id: 'fillnew', status: 'done' });
  ok('运行记录裁剪：remote 的留着，别的只留 200 条', !!runA(rid) && read(runsFile).length === 201);
  fs.writeFileSync(runsFile, savedRuns);
  await A.mcpApi.stop(rid);
  await finishOnB(ids);
  await A.poll(); await idle();
}

// ---------------------------------------------------------------- 交回的文件
const MB = 1024 * 1024;
const out = id => path.join(DB.userData, 'jobs-out', id);
const onRemote = () => git(remote, 'ls-tree', '-r', '--name-only', 'main', 'jobs');
const jobRan = id => ran.findLast(r => r.device === 'Laptop' && r.prompt.includes(path.join('jobs-out', id)));
const putKeys = () => json(path.join(DB.userData, 'keys.json'), { secret: 'do-not-sync' });

async function fileTests() {
  putKeys();

  // ---- 跑到一半放的文件不在数据目录里，同步不会带走
  let id, midRemote = null, roots = null, guardOut = 'not-checked';
  script['远程'] = async ({ bot, hooks, prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    roots = bot.roots;
    fs.writeFileSync(path.join(out(jid), 'shot.png'), 'half-done-png');
    fs.mkdirSync(path.join(out(jid), 'sub'));
    fs.writeFileSync(path.join(out(jid), 'sub', 'log.txt'), 'nested');
    await B.sync();
    midRemote = [onRemote(), git(remote, 'log', '--all', '-p')];
    guardOut = outsideTmp(() => hooks.guard('write', { path: path.join(out(jid), 'x.txt') }));
    return '截图交了';
  };
  id = await sent();
  await B.work();
  let guardKeys = null, guardSibling = null;
  const boundary = require(path.join(SRC, 'boundary.js'));
  outsideTmp(() => {
    guardKeys = boundary.check('read', { path: path.join(DB.userData, 'keys.json') }, { cwd: roots[0], roots });
    guardSibling = boundary.check('read', { path: path.join(out('someotherjob'), 'a.txt') }, { cwd: roots[0], roots });
  });
  ok('userData 里的 keys.json、别的单的 jobs-out 仍然读不了', !!guardKeys && !!guardSibling);
  ok('prompt 里告诉 bot 放哪', !!jobRan(id)?.prompt.includes(out(id)));
  ok('这次运行的 roots 只多了这张单自己的子目录', roots?.includes(out(id)) && !roots.includes(DB.userData) && !roots.includes(path.join(DB.userData, 'jobs-out')), JSON.stringify(roots));
  ok('往自己的 jobs-out 里写：不拦', guardOut === null);
  ok('跑到一半放的文件：同步后远端没有它', midRemote && !midRemote[0].includes('shot.png') && !midRemote[1].includes('half-done-png'));
  ok('做完：拷进 files/，含子目录', fs.readFileSync(path.join(DB.data, 'jobs', id, 'files', 'shot.png'), 'utf8') === 'half-done-png' && fs.readFileSync(path.join(DB.data, 'jobs', id, 'files', 'sub', 'log.txt'), 'utf8') === 'nested');
  ok('做完：files/ 和终态一起推上去了', onRemote().includes(`jobs/${id}/files/shot.png`) && onRemote().includes(`jobs/${id}/state.json`));

  // ---- 6MB 单文件
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    fs.writeFileSync(path.join(out(jid), 'big.bin'), Buffer.alloc(6 * MB));
    fs.writeFileSync(path.join(out(jid), 'small.txt'), 'small');
    return '有个大文件';
  };
  id = await sent();
  await B.work();
  ok('6MB 单文件：不进 files/，小的照带', !fs.existsSync(path.join(DB.data, 'jobs', id, 'files', 'big.bin')) && fs.existsSync(path.join(DB.data, 'jobs', id, 'files', 'small.txt')));
  ok('6MB 单文件：result 末尾有那台的本机路径', resultB(id).startsWith('有个大文件\n') && resultB(id).includes(path.join(out(id), 'big.bin')) && resultB(id).includes('Laptop'), resultB(id));
  ok('6MB 单文件：远端没有', !onRemote().includes('big.bin'));

}

async function fileLimitTests() {
  putKeys();
  let id, names;
  // ---- 合计超 20MB
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    for (const n of ['a', 'b', 'c', 'd', 'e']) fs.writeFileSync(path.join(out(jid), `${n}.bin`), Buffer.alloc(4.5 * MB, n));
    return '五个中等的';
  };
  id = await sent();
  await B.work();
  names = fs.readdirSync(path.join(DB.data, 'jobs', id, 'files')).sort();
  ok('合计超 20MB：只进前四个', names.join() === 'a.bin,b.bin,c.bin,d.bin', names.join());
  ok('合计超 20MB：第五个在 result 里写路径', resultB(id).includes(path.join(out(id), 'e.bin')) && !onRemote().includes(`${id}/files/e.bin`));

  // ---- 派活那台能收局域网直传（登记过收件夹）：太大的排进要传的清单，交回里写它在那台的哪里
  const regA = path.join(DB.data, 'devices', `${DA.id}.json`), regWas = fs.readFileSync(regA, 'utf8');
  json(regA, { ...JSON.parse(regWas), inbox: 'D:\\收件夹', lan: { ips: ['127.0.0.1'], port: 9, key: 'k' } });
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    fs.mkdirSync(path.join(out(jid), '成片'), { recursive: true });
    fs.writeFileSync(path.join(out(jid), '成片', '宣传片.mp4'), Buffer.alloc(6 * MB));
    fs.writeFileSync(path.join(out(jid), 'video.keys.pem'), Buffer.alloc(6 * MB));
    return '片子剪好了';
  };
  id = await sent();
  await B.work();
  const queue = read(path.join(DB.userData, 'outbox.json'));
  ok('大文件直传：交回里写着在派活那台的路径', resultB(id).includes(path.join('D:\\收件夹', id, '成片_宣传片.mp4')) && !onRemote().includes('宣传片'), resultB(id));
  ok('大文件直传：排进要传的清单，像密钥的不排', queue.length === 1 && queue[0].to === DA.id && queue[0].name === `${id}/成片_宣传片.mp4` && queue[0].size === 6 * MB, JSON.stringify(queue));
  fs.writeFileSync(regA, regWas);

  // ---- 链接一律跳过
  const secret = path.join(root, 'secret-dir');
  fs.mkdirSync(secret, { recursive: true });
  fs.writeFileSync(path.join(secret, 'keys.json'), 'TOP-SECRET-VALUE');
  let linked = { junction: false, symlink: false, hard: false };
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    fs.writeFileSync(path.join(out(jid), 'ok.txt'), 'fine');
    try { fs.symlinkSync(secret, path.join(out(jid), 'jn'), 'junction'); linked.junction = true; } catch {}
    try { fs.symlinkSync(path.join(secret, 'keys.json'), path.join(out(jid), 'sl.json'), 'file'); linked.symlink = true; } catch {}
    try { fs.linkSync(path.join(secret, 'keys.json'), path.join(out(jid), 'hard.json')); linked.hard = true; } catch {}
    fs.writeFileSync(path.join(out(jid), '.gitattributes'), '* -text');
    return '里面混了链接';
  };
  id = await sent();
  await B.work();
  names = fs.readdirSync(path.join(DB.data, 'jobs', id, 'files')).sort();
  ok(`链接和 .git*：只带普通文件（junction ${linked.junction ? '测了' : '建不了'}，符号链接 ${linked.symlink ? '测了' : '本机建不了'}，硬链接 ${linked.hard ? '测了' : '建不了'}）`, names.join() === 'ok.txt', names.join());
  ok('junction 至少测到了', linked.junction || process.platform !== 'win32');
  ok('链接：密钥内容没进远端', !git(remote, 'log', '--all', '-p', '--', `jobs/${id}`).includes('TOP-SECRET-VALUE'));
  ok('链接：result 里说了有几个没带', /有 \d+ 个没带/.test(resultB(id)));

  // ---- jobs-out/<id> 本身被换成指向 userData 的 junction
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    fs.rmdirSync(out(jid));
    fs.symlinkSync(DB.userData, out(jid), 'junction');
    return '把目录换成了链接';
  };
  id = await sent();
  await B.work();
  ok('目录本身被换成指向 userData 的 junction：一个都不带', !fs.existsSync(path.join(DB.data, 'jobs', id, 'files')) && resultB(id).includes('被换成了链接') && !onRemote().includes('keys.json'), resultB(id));
  fs.rmSync(out(id), { force: true, recursive: false });

}

async function fileReadTests() {
  // ---- 主管读得到交回来的文件
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    fs.writeFileSync(path.join(out(jid), 'proof.txt'), 'proof');
    return '证据在文件里';
  };
  let seen = null;
  await A.settle();
  A = boot(DA);
  const { ids } = await leadRound(['交个证据'], { onWake: ({ bot, hooks }, got) => {
    const dir = path.join(DA.data, 'jobs', got[0], 'files'), f = path.join(dir, 'proof.txt');
    seen = { roots: bot.roots, readRoots: bot.readRoots, dir, ...outsideTmp(() => ({
      read: hooks.guard('read', { path: f }),
      other: hooks.guard('read', { path: path.join(DA.data, 'jobs', got[0], 'state.json') }),
      write: hooks.guard('write', { path: f }),
    })) };
    return '看过了';
  } });
  await finishOnB(ids);
  await A.poll(); await idle();
  const w = wakesFor(ids[0]);
  ok('交付 prompt 里有 A 台上的文件路径', w.length === 1 && w[0].prompt.includes(path.join(DA.data, 'jobs', ids[0], 'files', 'proof.txt')), w[0]?.prompt);
  ok('续跑那次 readRoots 恰好是这张单的 files/', JSON.stringify(seen?.readRoots) === JSON.stringify([seen?.dir]));
  ok('续跑那次能读写的 roots 没变大', !seen?.roots.some(r => r.startsWith(path.join(DA.data, 'jobs'))));
  ok('续跑那次真的读得了交回的文件', seen?.read === null, JSON.stringify(seen?.read));
  ok('只放这张单的 files/，同一张单的 state.json 读不了', !!seen?.other);
  ok('files/ 只读：write 被拦', !!seen?.write);
}

// ---------------------------------------------------------------- 撤回、停、放弃等待
/** 改 dev 这台在登记表里报的 jobs 能力（写在 dev 自己的数据目录里，要别台看到得再同步） */
const setCap = (dev, jobs) => {
  const file = path.join(dev.data, 'devices', `${dev.id}.json`);
  json(file, { ...read(file), jobs });
};
const stateA = id => A.jobs.readState(DA.data, id);
const closedA = id => { try { return read(path.join(DA.data, 'jobs', id, 'closed.json')).reason; } catch { return null; } };
const lateOf = id => events().filter(e => e.id === `job-${id}-late`);
const act = id => A.jobQueue.actionOf(id);
const farRun = id => B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
/** 把「点停的时刻」往回拨过两分钟 */
function backdateStop(id) {
  const file = path.join(DA.userData, 'jobs-stopping.json');
  json(file, { ...read(file), [id]: Date.now() - A.jobs.ABANDON_MS - 1000 });
}
/** 让 B 领下并跑起来（脚本挂着），等到 running 写下并推完 */
async function startOnB(id) {
  await A.sync(); await B.sync();
  const before = runsOf('Laptop', '远程');
  await B.poll();
  await until(() => runsOf('Laptop', '远程') === before + 1 && stateB(id)?.state === 'running', 'B 跑起来');
  await B.settle();
  await B.sync();
}
const hangUntilAborted = async ({ aborted }) => aborted;

async function stopQueued() {
  script['远程'] = async () => '不该跑';
  // ---- 那台一直不在线：撤回在发起台单边走到终态
  let id = await send();
  await A.sync();
  ok('没领的单：能点的是撤回', act(id) === 'withdraw');
  ok('「现在」页数据里有这张，带撤回', A.nowData().away.some(j => j.id === id && j.action === 'withdraw' && j.who === '远程@Laptop'));
  ok('事详情：派活那条事件带撤回', (await A.ipc('works:get', 'p1', W.id)).events.find(e => e.kind === '派活' && e.ref?.job === id)?.action === 'withdraw');
  const r = await A.mcpApi.stop(id);
  ok('task_stop 没领的单：当场 withdrawn', r.status === 'withdrawn' && closedA(id) === 'withdrawn' && A.jobs.statusOf(DA.data, id) === 'withdrawn');
  ok('撤回：同时写了 ctl/stop', A.jobs.ctlOf(DA.data, id).map(c => c.kind).join() === 'stop');
  ok('撤回：事里当场一条交回，waiting 不再等那台', backOf(id).length === 1 && backOf(id)[0].text.startsWith('撤回了') && waiting() === 'Claude Code', waiting());
  ok('撤回：task_status 报 withdrawn 和说明', await A.mcpApi.status(id, 0).then(v => v.status === 'withdrawn' && v.text.startsWith('撤回了')));
  ok('撤回：发起台不再 15 秒轮询，也没有按钮了', !A.jobQueue.hasOpen() && act(id) === null && !A.nowData().away.length);
  ok('task_stop 已结束的单：拒绝', /已经结束了（withdrawn）/.test(await errOf(() => A.mcpApi.stop(id))));
  // ---- 那台之后上线
  await A.sync(); await B.sync();
  await B.work();
  ok('那台之后上线：写 stopped，没开跑', stateB(id)?.state === 'stopped' && !runsOf('Laptop', '远程'));
  await A.sync(); await A.poll();
  ok('撤回 + 那台回 stopped：不补 late 备注，还是一条交回', !lateOf(id).length && backOf(id).length === 1);

  // ---- 主管派的被撤回：叫醒一次
  A = (await A.settle(), boot(DA));
  const lr = await leadRound(['报 甲']);
  await A.ipc('jobs:act', lr.ids[0], 'stop');
  await A.poll(); await idle();
  const w = wakesFor(lr.ids[0]);
  ok('主管派的被撤回：叫醒一次，说是撤回了', w.length === 1 && w[0].prompt.includes('撤回了') && runA(lr.rid).status === 'done');
  await A.poll(); await idle();
  ok('主管派的被撤回：只叫一次', wakesFor(lr.ids[0]).length === 1);
}

async function stopRace() {
  // ---- 发起台以为还 queued 点了撤回，其实那台刚领刚开跑
  script['远程'] = hangUntilAborted;
  let id = await send();
  await startOnB(id);
  ok('现场：B 在跑，A 本机还没见到 state.json', !stateA(id) && B.active.has('far') && act(id) === 'withdraw');
  A.jobQueue.stopJob(id);
  ok('撞车撤回：发起台判成 withdrawn', closedA(id) === 'withdrawn');
  fs.rmSync(path.join(DA.data, 'jobs', id, 'ctl'), { recursive: true });   // 只靠 closed.json 也要停得下来
  await A.sync(); await B.sync();
  ok('现场：closed.json 到了那台，那台看它已是终态、而运行还在跑', B.jobs.isFinal(DB.data, id) && B.active.has('far'));
  await B.work();
  ok('closed.json 到时正在跑：停掉，写 stopped', stateB(id)?.state === 'stopped' && farRun(id).status === 'failed' && !B.active.size, JSON.stringify(stateB(id)));
  await A.sync(); await A.poll();
  ok('撞车撤回：停下了就不补 late 备注', !lateOf(id).length && backOf(id).length === 1);

  // ---- 撞车撤回，但那台在看到之前已经做完了：补一条 late
  let free = null;
  script['远程'] = () => new Promise(r => { free = () => r('已经做完的结论'); });
  id = await send();
  await startOnB(id);
  A.jobQueue.stopJob(id);
  free();
  await until(() => B.jobQueue.idle() && !B.active.size, 'B 做完');
  await B.settle();
  await A.sync(); await B.sync(); await A.sync(); await A.poll();
  ok('撤回之后那台交回 done：终态仍是 withdrawn，多一条 late 备注', A.jobs.statusOf(DA.data, id) === 'withdrawn' && lateOf(id).length === 1 && lateOf(id)[0].text === '撤回之后 远程 交回了：已经做完的结论');

  // ---- claimed 已写、还没 execRun：stop 就在这个窗口里到
  script['远程'] = async () => '不该跑';
  id = await sent();
  let before = runsOf('Laptop', '远程');
  const stateFile = path.join(DB.data, 'jobs', id, 'state.json'), realRename = fs.renameSync;
  fs.renameSync = function (from, to) {
    const r = realRename.apply(this, arguments);
    if (to === stateFile && read(to).state === 'claimed') json(path.join(DB.data, 'jobs', id, 'ctl', 'midclaim01.json'), { job: id, kind: 'stop' });
    return r;
  };
  try { await B.work(); } finally { fs.renameSync = realRename; }
  ok('领的同一轮里 stop 到了：不开跑，直接 stopped', stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === before && !farRun(id), JSON.stringify(stateB(id)));

  // ---- claimed 写了没推上去、下一轮拉到 stop
  id = await sent();
  before = runsOf('Laptop', '远程');
  rejectPush(true);
  await B.work();
  rejectPush(false);
  ok('现场：本机 claimed，还没开跑', stateB(id)?.state === 'claimed' && runsOf('Laptop', '远程') === before);
  A.jobs.addCtl(DA.data, id, { kind: 'stop' });
  await A.sync();
  await B.work();
  ok('claimed 等推的时候 stop 到了：不开跑，stopped', stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === before);

  // ---- bot 正忙也照样落 stopped
  id = await sent();
  A.jobs.addCtl(DA.data, id, { kind: 'stop' });
  await A.sync(); await B.sync();
  B.active.set('far', 'someone-else');
  await B.poll();
  ok('bot 忙着：带 stop 的单照样落 stopped', stateB(id)?.state === 'stopped');
  B.active.delete('far');
}

async function stopRunning() {
  // ---- 跑着的点停，连它找的同事一起停
  let kidRunning = false;
  script['远程同事'] = async ({ aborted }) => { kidRunning = true; return aborted; };
  script['远程'] = async ({ hooks, aborted }) => { hooks.askBot('远程同事', '慢慢查').catch(() => {}); return aborted; };
  const id = await send();
  await startOnB(id);
  await until(() => kidRunning, '同事也跑起来');
  await A.sync();
  ok('那台跑着：能点的是停', act(id) === 'stop');
  await A.ipc('jobs:act', id, 'stop');
  ok('跑着点停：只写 ctl/stop，不写 closed，不算终态', !closedA(id) && !A.jobs.isFinal(DA.data, id) && A.jobs.ctlOf(DA.data, id).map(c => c.kind).join() === 'stop');
  ok('跑着点停：不显示成已停', act(id) === 'stopping' && (await A.mcpApi.status(id, 0)).status === 'running' && (await A.mcpApi.status(id, 0)).stopping === true && !backOf(id).length);
  ok('跑着点停：两分钟内不能放弃', /等两分钟/.test(await errOf(() => A.ipc('jobs:act', id, 'abandon'))));
  ok('跑着点停：两分钟内发起台勤看', A.jobQueue.hasOpen());
  await A.sync(); await B.sync();
  await B.work();
  ok('那台读到 stop：停掉本机运行，写 stopped', stateB(id)?.state === 'stopped' && farRun(id).status === 'failed', JSON.stringify(stateB(id)));
  const kid = B.store.runs(B.store.get(DB.data, 'far2')).at(-1);
  ok('那台读到 stop：它找的同事也停了', kid.jobRoot === id && kid.status === 'failed' && kid.text === '被停下了' && !B.running.size);
  await A.sync(); await A.poll();
  ok('收到 stopped：终态、一条交回、按钮没了', A.jobs.statusOf(DA.data, id) === 'stopped' && backOf(id).length === 1 && backOf(id)[0].text.startsWith('没做完：被停下了') && act(id) === null);
}

async function stopAbandon() {
  await A.settle();
  A = boot(DA);
  // ---- 点了停，那台两分钟没回话 → 放弃等待 → 主管叫醒一次
  let free = null;
  script['远程'] = () => new Promise(r => { free = () => r('放弃之后才做完的'); });
  let { rid, ids } = await leadRound(['报 乙']);
  let id = ids[0];
  await startOnB(id);
  await A.sync();
  A.jobQueue.stopJob(id);
  backdateStop(id);
  ok('点了停两分钟没回话：出「放弃等待」', act(id) === 'abandon' && A.nowData().away.find(j => j.id === id)?.action === 'abandon');
  ok('点了停两分钟没回话：发起台不再 15 秒同步', !A.jobQueue.hasOpen());
  await A.poll(); await idle();
  ok('放弃之前：主管不被叫醒', !wakesFor(id).length && runA(rid).status === 'remote');
  await A.ipc('jobs:act', id, 'abandon');
  await A.poll(); await idle();
  let w = wakesFor(id);
  ok('放弃等待：closed abandoned，主管被叫醒一次并被告知那台可能还在跑', closedA(id) === 'abandoned' && w.length === 1 && w[0].prompt.includes('不等了') && w[0].prompt.includes('可能已经改过东西或还在跑') && runA(rid).status === 'done');
  free();   // 那台这时才做完（它还没拉到 stop）
  await until(() => B.jobQueue.idle() && !B.active.size, 'B 做完');
  await B.settle();
  await A.sync(); await B.sync(); await A.sync(); await A.poll();
  ok('放弃之后那台交回：终态不变，多一条 late 备注带用量', A.jobs.statusOf(DA.data, id) === 'abandoned' && lateOf(id).length === 1 && lateOf(id)[0].text === '放弃之后 远程 交回了：放弃之后才做完的' && lateOf(id)[0].usage?.input === 100);
  await A.poll(); await A.poll(); await idle();
  ok('放弃之后那台交回：不再叫醒，交回和备注各一条', wakesFor(id).length === 1 && backOf(id).length === 1 && lateOf(id).length === 1);
  await A.settle();
  A = boot(DA);
  A.recoverRuns();
  await A.poll(); await idle();
  ok('发起台重启后：还是一条备注，不叫醒', lateOf(id).length === 1 && wakesFor(id).length === 1);

  // ---- 已 claimed，点停后那台永不回来
  ({ rid, ids } = await leadRound(['报 丙']));
  id = ids[0];
  await A.sync(); await B.sync();
  B.jobs.writeState(DB.data, id, { state: 'claimed', runId: 'neverback' });
  await B.sync(); await A.sync();
  ok('claimed：能点的是停，不是撤回', act(id) === 'stop');
  A.jobQueue.stopJob(id);
  ok('claimed 点停：不写 closed', !closedA(id));
  backdateStop(id);
  A.jobQueue.abandon(id);
  await A.poll(); await idle();
  ok('claimed 后那台永不回来：靠放弃等待到终态，主管叫醒一次', A.jobs.isFinal(DA.data, id) && wakesFor(id).length === 1);

  // ---- 旧版执行台（jobs: 1）不读 ctl
  free = null;
  id = await send();
  await startOnB(id);
  setCap(DB, 1);
  await B.sync(); await A.sync();
  A.jobQueue.stopJob(id);
  ok('那台是旧版、已在跑：点停不显示成已停，直接给「放弃等待」', !A.jobs.isFinal(DA.data, id) && A.jobs.statusOf(DA.data, id) === 'running' && act(id) === 'abandon' && !backOf(id).length);
  A.jobQueue.abandon(id);
  ok('那台是旧版：放弃等待后终态', A.jobs.statusOf(DA.data, id) === 'abandoned' && backOf(id).length === 1);
  free();
  await until(() => B.jobQueue.idle() && !B.active.size, 'B 做完');
}

async function stopLead() {
  await A.settle();
  A = boot(DA);
  // ---- 主管跑着时停：一张那台已在跑、一张还没领
  script['远程'] = hangUntilAborted;
  let ids = [], go = null;
  script['主管'] = async ctx => {
    if (!ctx.prompt.startsWith('来停我')) return '不该被叫醒';
    ids.push(idIn(await ctx.hooks.askBot('远程', '慢的')));
    return new Promise(r => { go = () => r('被停了'); });
  };
  let sentRun = await A.mcpApi.send({ bot: '主管', task: '来停我', from: 'Claude Code', work: W.id });
  await until(() => go, '派完等停');
  const running = ids[0];
  await startOnB(running);
  await A.sync();
  const queued = A.jobs.create(DA.data, { from: { device: DA.id, bot: 'lead', name: '主管', run: sentRun.id }, to: { device: DB.id, bot: 'far', name: '远程' }, work: { project: 'p1', id: W.id }, task: '还没领的', depth: 1 }).id;
  const stopping = A.mcpApi.stop(sentRun.id);
  ok('主管跑着时停：不等它收尾，已领的就发了 stop、没领的就撤回了', A.jobs.ctlOf(DA.data, running).some(c => c.kind === 'stop') && !closedA(running) && closedA(queued) === 'withdrawn');
  go();
  await stopping;
  await idle();
  ok('主管跑着时停：两张都记进 jobsGot', runA(sentRun.id).status === 'failed' && [running, queued].every(x => runA(sentRun.id).jobsGot?.includes(x)));
  await A.sync(); await B.sync();
  await B.work();
  ok('主管跑着时停：那台上在跑的真停了', stateB(running)?.state === 'stopped' && !B.active.size);
  await A.sync(); await A.poll(); await idle();
  ok('主管跑着时停：不叫醒', !wakesFor(running).length && !wakesFor(queued).length);

  // ---- 主管等 remote 时停，那台永不回来 → 放弃等待，不叫醒
  let lr = await leadRound(['报 丁']);
  let id = lr.ids[0];
  await A.sync(); await B.sync();
  B.jobs.writeState(DB.data, id, { state: 'claimed', runId: 'neverback' });
  await B.sync(); await A.sync();
  await A.mcpApi.stop(lr.rid);
  ok('等 remote 时停：已 claimed 的发 stop', runA(lr.rid).status === 'failed' && A.jobs.ctlOf(DA.data, id).some(c => c.kind === 'stop') && !closedA(id));
  backdateStop(id);
  A.jobQueue.abandon(id);
  await A.poll(); await idle();
  ok('等 remote 时停、那台永不回来：放弃后终态，主管因自己被停而不叫醒', A.jobs.isFinal(DA.data, id) && !wakesFor(id).length && runA(lr.rid).status === 'failed');

  // ---- 主管自己停在问题上时停
  lr = await leadRound(['报 戊'], { after: ctx => { ctx.hooks.ask('要继续吗？', ['继续']); return '问了'; } });
  id = lr.ids[0];
  ok('现场：主管 ask，单还没领', runA(lr.rid).status === 'ask' && act(id) === 'withdraw');
  const r = await A.mcpApi.stop(lr.rid);
  ok('主管 ask 时 task_stop：运行收掉、问题不再挂着', r.status === 'failed' && runA(lr.rid).status === 'failed' && !runA(lr.rid).question);
  ok('主管 ask 时 task_stop：派出去的一起撤回', closedA(id) === 'withdrawn');
  await A.poll(); await idle();
  ok('主管 ask 时 task_stop：不叫醒', !wakesFor(id).length);
}

// ---------------------------------------------------------------- 问答
const qOf = id => A.inboxItems().filter(x => x.id.startsWith(`job:${id}:`));
const reply = (id, n, text) => A.ipc('inbox:reply', '', `job:${id}:${n}`, text);
/** B 跑到这张停下来问（或做完），推上去，A 拉下来并看一遍 */
async function runToA(id) {
  await A.sync(); await B.sync();
  await B.work();   // 问题 / 结果写完时它自己推，work 等到推完
  await A.sync(); await A.poll();
}

async function askFlow() {
  await A.settle();
  A = boot(DA);
  script['远程'] = async ({ hooks, prompt }) => {
    if (prompt.includes('用户回复：删 A')) { hooks.ask('连备份也删吗？', ['删', '留']); return '又问了'; }
    if (prompt.includes('用户回复：留')) {
      const jid = farRunning();
      fs.writeFileSync(path.join(out(jid), 'proof.txt'), 'proof');
      return '删了 A，备份留着';
    }
    hooks.ask('存档要删 A 还是 B？', ['删 A', '删 B']);
    return '问了';
  };
  const farRunning = () => B.store.getRun(B.store.get(DB.data, 'far'), B.active.get('far')).job;
  const { rid, ids } = await leadRound(['清存档']);
  const id = ids[0];
  const base = runsOf('Laptop', '远程');
  await A.sync(); await B.sync();
  await B.work();
  ok('prompt 告诉 bot 可以问', ran.findLast(r => r.device === 'Laptop').prompt.includes('问题会送到派活的那台电脑上'));
  ok('那台问了：state=ask，带 n、问题、选项', stateB(id)?.state === 'ask' && stateB(id).ask.n === 1 && stateB(id).ask.question === '存档要删 A 还是 B？' && stateB(id).ask.options.join() === '删 A,删 B', JSON.stringify(stateB(id)));
  ok('那台问了：那台收件箱里也挂着这一条', farRun(id).status === 'ask' && B.inboxItems().some(x => x.id === farRun(id).id && x.status === 'ask'));
  ok('ask 期间不占住那台的 bot 和目录', !B.active.size && !B.running.size);
  B.store.patch(DB.data, 'far', { paused: true });   // 问着的时候停用了：开过头的照样做完
  ok('ask 期间文件还没拷', !fs.existsSync(path.join(DB.data, 'jobs', id, 'files')));
  await B.sync(); await A.sync(); await A.poll(); await idle();
  let q = qOf(id);
  ok('发起台「现在」页出一条能答的问题', q.length === 1 && q[0].status === 'ask' && !q[0].seen && !q[0].via && q[0].question === '存档要删 A 还是 B？' && q[0].options.join() === '删 A,删 B' && q[0].botName === '远程@Laptop');
  ok('发起台待处理数算上它', A.pendingCount() === 1);
  ok('事里一条「问」，等的是你', events().filter(e => e.id === `job-${id}-ask-1` && e.kind === '问').length === 1 && waiting() === '你', waiting());
  ok('那台在问：主管不被叫醒', !wakesFor(id).length && runA(rid).status === 'remote');
  ok('task_status 单号：ask 带问题和选项', await A.mcpApi.status(id, 0).then(v => v.status === 'ask' && v.question === '存档要删 A 还是 B？' && v.options.length === 2 && !v.needsUser));

  // ---- 问一整晚：两台都不勤同步
  ok('没人答：两台的 15 秒定时器都不干活', !A.jobQueue.hasOpen() && !B.jobQueue.hasOpen());
  let at = [A.syncState.at, B.syncState.at];
  await sleep(30);
  await A.poll(); await B.poll();
  ok('没人答：tick 里的 poll 也不去同步', A.syncState.at === at[0] && B.syncState.at === at[1]);

  // ---- 答
  await reply(id, 1, '删 A');
  ok('答了：写 ctl/answer 带 n', JSON.stringify(A.jobs.ctlOf(DA.data, id)) === JSON.stringify([{ kind: 'answer', ask: 1, text: '删 A', allowFolder: false }]));
  ok('答了：那一条从收件箱消失，事里记答、等那台', !qOf(id).length && events().some(e => e.kind === '答' && e.ref?.job === id && e.text === '删 A') && waiting() === '远程@Laptop', waiting());
  ok('同一问再点一次：拒绝', /已经答过了/.test(await errOf(() => reply(id, 1, '删 B'))));
  ok('答了还没接着做：发起台勤看', A.jobQueue.hasOpen());
  await A.sync(); await B.sync();
  ok('答案到了那台：那台勤看', B.jobQueue.hasOpen());

  // ---- bot 正忙 / 目录被占就留到下一轮
  B.active.set('far', 'someone-else');
  await B.poll();
  ok('答案到时 bot 正忙：不续跑，问题还在', runsOf('Laptop', '远程') === base + 1 && farRun(id).status === 'ask' && stateB(id).state === 'ask');
  B.active.delete('far');
  B.running.set('other', { bot: { workdir: B.store.get(DB.data, 'far').workdir }, run: { id: 'other' }, kids: new Set() });
  await B.poll();
  ok('答案到时目录被占：不续跑', runsOf('Laptop', '远程') === base + 1);
  B.running.delete('other');
  const file1 = farRun(id).sessionFile;
  await B.work();
  const second = ran.findLast(r => r.device === 'Laptop');
  ok('空出来：续跑一次，接着同一段会话，带着答案', runsOf('Laptop', '远程') === base + 2 && second.prompt === '用户回复：删 A' && second.sessionFile === file1);
  ok('可以问第二次：state=ask n=2', stateB(id)?.state === 'ask' && stateB(id).ask.n === 2 && stateB(id).ask.question === '连备份也删吗？', JSON.stringify(stateB(id)));

  // ---- 重复同步、过期答案
  await B.work(); await B.work();
  ok('第一问的答案还躺在 ctl 里：不重复续跑', runsOf('Laptop', '远程') === base + 2);
  A.jobs.addCtl(DA.data, id, { kind: 'answer', ask: 1, text: '删 B' });
  await A.sync(); await B.sync();
  await B.work();
  ok('过期答案（n 对不上）：不续跑', runsOf('Laptop', '远程') === base + 2 && stateB(id).state === 'ask');
  await A.poll();
  ok('第二问出新的一条，编号变了', qOf(id).length === 1 && qOf(id)[0].id === `job:${id}:2` && events().filter(e => e.id === `job-${id}-ask-2`).length === 1);
  ok('点着旧问题的按钮答：答不进新问题', /这一问已经过去了/.test(await errOf(() => reply(id, 1, '删'))));

  // ---- 第二问用 task_reply 答，做完交回带文件
  await A.mcpApi.reply(id, '留');
  { const e = events().filter(x => x.kind === '答').at(-1); ok('task_reply 的回答记它自己的名字，不算「你」', e.text === '留' && e.who !== '你' && !('approved' in e.ref), JSON.stringify(e)); }
  A.jobs.addCtl(DA.data, id, { kind: 'answer', ask: 2, text: '留' });   // 同一问两份答案同步过来
  await runToA(id);
  ok('task_reply 答第二问：续跑到 done，只续一次', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === base + 3, JSON.stringify(stateB(id)));
  ok('done 交回带 jobs-out 里的文件', fs.readFileSync(path.join(DA.data, 'jobs', id, 'files', 'proof.txt'), 'utf8') === 'proof');
  ok('用量是三段加起来的', stateB(id).usage.input === 300);
  await idle();
  const w = wakesFor(id);
  ok('问答完交回：主管被叫醒一次', w.length === 1 && w[0].prompt.includes('删了 A，备份留着') && runA(rid).status === 'done');
  ok('交回一条 done，waiting 回到你', backOf(id).length === 1 && backOf(id)[0].status === 'done' && waiting() === '你', waiting());
}

async function askEarly() {
  await A.settle();
  A = boot(DA);
  script['远程'] = async ({ hooks, prompt }) => {
    if (prompt.includes('用户回复：蓝的')) return '做成蓝的了';
    hooks.ask('什么颜色？', ['蓝的']); return '问了';
  };
  // ---- 问题、答案、结果全在主管这一轮结束之前走完
  const ids = [], rid = 'leadearly';
  let end = null;
  script['主管'] = async ({ hooks, prompt }) => {
    if (!prompt.startsWith('开工')) return '审完了，收尾';
    ids.push(idIn(await hooks.askBot('远程', '上个色')));
    return new Promise(r => { end = () => r('派完了，等交回'); });
  };
  A.startRun(leadBot(), { what: '开工' }, { id: rid, scheduleId: null, title: '问得早', work: { project: 'p1', id: W.id }, startedAt: new Date().toISOString(), sessionFile: null, seen: false });
  await until(() => end, '主管派完、还没结束');
  await runToA(ids[0]);
  ok('问题先于主管这一轮结束到：当场就能答，不叫醒', qOf(ids[0]).length === 1 && !wakesFor(ids[0]).length && runA(rid).status === 'running');
  await reply(ids[0], 1, '蓝的');
  await runToA(ids[0]);
  ok('结果先于主管这一轮结束到：主管还在跑时不叫醒', A.jobs.statusOf(DA.data, ids[0]) === 'done' && !wakesFor(ids[0]).length && runA(rid).status === 'running');
  end();
  await idle();
  ok('这一轮结束后：叫醒恰好一次，带结果', wakesFor(ids[0]).length === 1 && wakesFor(ids[0])[0].prompt.includes('做成蓝的了') && runA(rid).status === 'done');

  // ---- 外部 agent 派的：问题归它答，不算你的待处理
  const id = await send('也上个色');
  await runToA(id);
  ok('task_send 派的那台问了：条目带 via，不算待处理', qOf(id)[0]?.via === 'Claude Code' && A.pendingCount() === A.inboxItems().filter(x => !x.id.startsWith('job:') && !x.via && x.type !== 'brain' && (x.status === 'ask' || (x.status !== 'running' && !x.seen))).length);
  await A.mcpApi.reply(id, '蓝的');
  await runToA(id);
  ok('task_reply 答完做完', A.jobs.statusOf(DA.data, id) === 'done');
}

async function askTrust() {
  // 推代码要用户点头。命令只交给 guard 判断，不真的跑
  const PUSH = 'git push https://github.com/me/thing.git HEAD:main', evil = 'me/evil';
  let again = 'not-checked', first = null;
  script['远程'] = async ({ hooks, prompt }) => {
    if (prompt.startsWith('用户没允许')) { again = hooks.guard('bash', { command: PUSH }); return '绕开做完'; }
    if (prompt.startsWith('用户允许了')) { again = hooks.guard('bash', { command: PUSH }); return again ? '还是不行' : '推上去了'; }
    first = hooks.guard('bash', { command: PUSH }); return '停了';
  };
  const perms = () => B.perm.load(DB.data, DB.id).always;
  let id = await sent();
  let base = runsOf('Laptop', '远程');
  await runToA(id);
  let q = qOf(id);
  ok('要用户点头的一步：当场停下，state=ask 带 access，发起台出权限问题', first?.terminate && stateB(id)?.state === 'ask' && stateB(id).ask.access.includes('me/thing') && q[0]?.options.join() === '这次允许,以后都允许,不允许', JSON.stringify(stateB(id)));
  ok('task_reply 代答权限问题：拒绝', /只能用户自己在 Mass 里点/.test(await errOf(async () => A.mcpApi.reply(id, '以后都允许'))) && !A.jobs.ctlOf(DA.data, id).length);

  // ---- ctl 是同步来的：名字、kind、字段、单号、链接都按白名单
  const ctl = path.join(DB.data, 'jobs', id, 'ctl');
  const good = { job: id, kind: 'answer', ask: 1, text: '以后都允许' };
  json(path.join(ctl, 'bad name!.json'), good);
  json(path.join(ctl, 'aaaaaaaa01.txt'), good);
  json(path.join(ctl, 'aaaaaaaa02.json'), { ...good, kind: 'exec' });
  json(path.join(ctl, 'aaaaaaaa03.json'), { ...good, job: 'someotherjob1' });
  json(path.join(ctl, 'aaaaaaaa04.json'), { kind: 'stop', job: 'someotherjob1' });
  json(path.join(ctl, 'aaaaaaaa05.json'), { kind: 'stop' });
  json(path.join(ctl, 'aaaaaaaa06.json'), { ...good, ask: '1' });
  json(path.join(ctl, 'aaaaaaaa07.json'), { ...good, text: { evil: 1 } });
  fs.mkdirSync(path.join(ctl, 'aaaaaaaa08.json'));
  await B.work();
  ok('ctl 白名单：坏文件名 / kind / 字段 / 别的单号一律不认，没停也没续跑', stateB(id)?.state === 'ask' && runsOf('Laptop', '远程') === base + 1 && !B.jobs.ctlOf(DB.data, id).length);
  const elsewhere = path.join(root, 'ctl-elsewhere');
  json(path.join(elsewhere, 'aaaaaaaa09.json'), good);
  fs.renameSync(ctl, ctl + '-aside');
  let linked = false;
  try { fs.symlinkSync(elsewhere, ctl, 'junction'); linked = true; } catch {}
  await B.poll();
  ok(`ctl 目录是链接：不跟（junction ${linked ? '测了' : '建不了'}）`, stateB(id)?.state === 'ask' && runsOf('Laptop', '远程') === base + 1 && !B.jobs.ctlOf(DB.data, id).length);
  if (linked) fs.rmSync(ctl, { force: true });
  fs.rmSync(ctl + '-aside', { recursive: true, force: true });

  // ---- 允许：放行哪一样只取那台本机运行记录里那次申请的，ctl 里写什么都不认
  fs.mkdirSync(path.join(DA.data, 'jobs', id, 'ctl'), { recursive: true });
  json(path.join(DA.data, 'jobs', id, 'ctl', 'aaaaaaaa10.json'), { ...good, access: evil, grant: { kind: 'push', keys: [evil], always: true } });
  const wanted = farRun(id).grant.keys[0];
  json(path.join(DA.data, 'jobs', id, 'state.json'), { ...stateA(id), ask: { ...stateA(id).ask, access: evil } });   // 就算 state 里的 access 也被改了
  await A.sync(); await B.sync();
  json(path.join(DB.data, 'jobs', id, 'state.json'), { ...stateB(id), ask: { ...stateB(id).ask, access: evil } });
  await B.work();
  ok('以后都允许：记在干活那台，放行的是本机记录里那次申请的', perms().length === 1 && perms()[0].kind === 'push' && perms()[0].key === wanted && wanted === 'me/thing', JSON.stringify([wanted, perms()]));
  ok('以后都允许：ctl / state 里塞的没进来', !JSON.stringify(perms()).includes(evil));
  ok('允许之后那台接着做完', stateB(id)?.state === 'done' && resultB(id) === '推上去了\n' && runsOf('Laptop', '远程') === base + 2);

  // ---- 以后都允许之后不再问；去掉再问，点不允许就绕开
  id = await sent();
  await runToA(id);
  ok('同样的事下一件活不再问', first === null && stateB(id)?.state === 'done');
  B.perm.drop(DB.data, DB.id, 'push', wanted);
  id = await sent();
  base = runsOf('Laptop', '远程');
  await runToA(id);
  A.jobs.addCtl(DA.data, id, { kind: 'answer', ask: 1, text: '不允许' });
  await runToA(id);
  ok('不允许：没放行，绕开做完', !perms().length && stateB(id)?.state === 'done' && resultB(id) === '绕开做完\n', JSON.stringify(stateB(id)));
  ok('不允许之后再做同一件事：直接拦，不再问', again && !again.terminate && /用户没允许/.test(again.reason), JSON.stringify(again));

  // ---- 单里再找的同事问用户（发起台是新版）：问不出去，原文回到接单的 bot
  let fromKid = '';
  script['远程同事'] = async ({ hooks }) => { hooks.ask('同事想问的', ['好']); return '问了'; };
  script['远程'] = async ({ hooks }) => { fromKid = await hooks.askBot('远程同事', '帮个忙').catch(e => e.message); return '我自己做完了'; };
  id = await sent();
  await B.work();
  ok('单里的同事问用户：不挂 ask，告诉接单的 bot 自己问', fromKid.includes('同事想问的') && fromKid.includes('由你自己用 ask_user 问') && stateB(id)?.state === 'done', fromKid);
}

/** 干活中途插话 */
async function sayFlow() {
  const heard = async id => (await A.mcpApi.status(id, 0)).says?.map(s => s.heard).join();
  // ---- 跑着的：在它下一步之前送到
  let free;
  script['远程'] = () => new Promise(r => { free = r; });
  let id = await send();
  let base = runsOf('Laptop', '远程');
  await startOnB(id);
  await A.sync();
  const back = await A.mcpApi.reply(id, '标题别用问句');
  ok('跑着的：task_reply 当插话收下', back.status === 'said', JSON.stringify(back));
  ok('跑着的：事里记了一笔', events().some(e => e.kind === '备注' && e.text === '插话：标题别用问句' && e.ref?.job === id));
  ok('跑着的：还没送到时看得出来', await heard(id) === 'false');
  await A.sync(); await B.sync(); await B.poll();
  ok('跑着的：送进了正在跑的会话，没有另开一轮', steered.length === 1 && steered[0].text.includes('标题别用问句') && steered[0].text.includes('Claude Code') && runsOf('Laptop', '远程') === base + 1, JSON.stringify(steered));
  await B.poll();
  ok('跑着的：同一句不送第二遍', steered.length === 1);
  await B.sync(); await A.sync();
  ok('跑着的：发起台看得到收到了', await heard(id) === 'true');
  free('改好了');
  await B.work();
  ok('跑着的：做完照常交回，不再多跑一轮', stateB(id)?.state === 'done' && runsOf('Laptop', '远程') === base + 1);
  await A.sync(); await A.poll();
  ok('做完了：插不了', /已经结束了/.test(await errOf(() => A.ipc('task:say', id, '再改改'))));

  // ---- 那台已经做完、这台还没看到时插的话：明说没赶上
  script['远程'] = () => new Promise(r => { free = r; });
  id = await send();
  await startOnB(id);
  await A.sync();
  free('做完了');
  await B.work();
  await A.ipc('task:say', id, '等等，换个标题');
  await A.sync(); await A.poll();
  ok('没赶上的：交回那条里明说', backOf(id).length === 1 && /插话没赶上：「等等，换个标题」/.test(backOf(id)[0].text), JSON.stringify(backOf(id)));

  // ---- 还没开跑的：跟着任务一起给
  script['远程'] = async () => '做完了';
  id = await send();
  base = runsOf('Laptop', '远程');
  await A.ipc('task:say', id, '封面用新的');
  await A.sync(); await B.sync(); await B.work();
  const p = ran.findLast(r => r.device === 'Laptop').prompt;
  ok('还没开跑的：和任务一起给，只跑一轮', p.includes('读一下 README') && p.includes('封面用新的') && runsOf('Laptop', '远程') === base + 1, p);
  await A.sync(); await A.poll();

  // ---- 停在问题上：插话不收，去回答；答之前已经插进来的跟着答案给
  script['远程'] = async ({ hooks, prompt }) => { if (prompt.startsWith('用户回复')) return '接着做完了'; hooks.ask('发不发？', ['发']); return '问了'; };
  id = await send();
  await runToA(id);
  ok('停在问题上：插话不收', /直接回答/.test(await errOf(() => A.ipc('task:say', id, '等等'))));
  A.jobs.addCtl(DA.data, id, { kind: 'say', text: '发之前先存草稿', who: '用户' });
  await reply(id, 1, '发');
  await runToA(id);
  ok('停在问题上：先到的插话跟着答案一起给', ran.findLast(r => r.device === 'Laptop').prompt.includes('发之前先存草稿') && stateB(id)?.state === 'done', JSON.stringify(stateB(id)));

  // ---- 那台版本旧
  script['远程'] = () => new Promise(r => { free = r; });
  id = await send();
  await startOnB(id);
  await A.sync();
  const reg = path.join(DA.data, 'devices', 'bbbb2222.json'), saved = fs.readFileSync(reg, 'utf8');
  json(reg, { ...JSON.parse(saved), jobs: 2 });
  ok('那台版本旧：明说收不了，不写进单里', /收不了插话/.test(await errOf(() => A.ipc('task:say', id, '喂'))) && !A.jobs.ctlOf(DA.data, id).length);
  fs.writeFileSync(reg, saved);
  free('好了'); await B.work(); await A.sync(); await A.poll();

  // ---- 这台上自己跑的
  let again = 0;
  script['近处'] = ({ prompt }) => { again++; return again === 1 ? new Promise(r => { free = r; }) : Promise.resolve('收到：' + (prompt.includes('别碰存档') ? '不碰' : '没看到')); };
  A.startRun(A.store.get(DA.data, 'near'), { id: 'say1', what: '本机的活', work: W.id });
  await until(() => again === 1, '本机跑起来');
  const mine = A.store.runs(A.store.get(DA.data, 'near')).at(-1), n = steered.length;
  await A.ipc('task:say', mine.id, '别碰存档');
  ok('本机的活：直接送进会话', steered.length === n + 1 && steered.at(-1).text.includes('别碰存档'));
  free('好');
  await until(() => !A.active.size, '本机跑完');
  ok('本机的活：送到了就不重复', again === 1 && !A.store.getRun(A.store.get(DA.data, 'near'), mine.id).says);
}

async function askStops() {
  script['远程'] = async ({ hooks, prompt }) => {
    if (prompt.startsWith('用户回复')) return '接着做完了';
    hooks.ask('发不发？', ['发']); return '问了';
  };
  // ---- ask 中 stop
  let id = await send();
  let base = runsOf('Laptop', '远程');
  await runToA(id);
  await A.ipc('jobs:act', id, 'stop');
  ok('ask 中点停：发起台那条问题收掉了', !qOf(id).length && !closedA(id));
  ok('ask 中点停：不能再答', /已经点了停/.test(await errOf(() => reply(id, 1, '发'))));
  await runToA(id);
  ok('ask 中点停：那台写 stopped，没续跑', stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === base + 1);
  ok('ask 中点停：那台收件箱里那条也收掉了', farRun(id).status === 'failed' && !farRun(id).question && !B.inboxItems().some(x => x.status === 'ask'));
  ok('ask 中点停：waiting 从你改回来，一条交回', A.jobs.statusOf(DA.data, id) === 'stopped' && backOf(id).length === 1);

  // ---- answer 和 stop 同时到
  id = await send();
  base = runsOf('Laptop', '远程');
  await runToA(id);
  await reply(id, 1, '发');
  A.jobs.addCtl(DA.data, id, { kind: 'stop' });
  await runToA(id);
  ok('answer 和 stop 同时到：stop 优先，不续跑', stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === base + 1);
  await B.work();
  ok('answer 和 stop 同时到：再看一遍也不续跑', runsOf('Laptop', '远程') === base + 1);

  // ---- 人就坐在那台前答
  id = await send();
  base = runsOf('Laptop', '远程');
  await runToA(id);
  await B.ipc('inbox:reply', 'far', farRun(id).id, '发');
  await until(() => B.jobQueue.idle() && !B.active.size, 'B 接着做完');
  await B.settle();
  ok('在那台本机答：接着做完，交回 done', stateB(id)?.state === 'done' && resultB(id) === '接着做完了\n' && runsOf('Laptop', '远程') === base + 2, JSON.stringify(stateB(id)));

  // ---- 人就在那台上停掉这条问题
  id = await send();
  base = runsOf('Laptop', '远程');
  await runToA(id);
  await B.mcpApi.stop(farRun(id).id);
  await B.settle();
  ok('在那台本机 task_stop：stopped，问题收掉', stateB(id)?.state === 'stopped' && farRun(id).status === 'failed');

  // ---- 问着的时候 bot 被改绑走，答案到了
  id = await send();
  base = runsOf('Laptop', '远程');
  await runToA(id);
  await reply(id, 1, '发');
  const placeFile = path.join(DB.data, 'bots', 'far', 'place.json'), saved = fs.readFileSync(placeFile, 'utf8');
  await A.sync(); await B.sync();
  json(placeFile, { device: DA.id, name: DA.name });
  await B.work();
  ok('问着的时候 bot 改绑：failed 说明原因，不续跑，不悬着', stateB(id)?.state === 'failed' && resultB(id).includes('改绑到 Mass-PC') && farRun(id).status === 'failed' && runsOf('Laptop', '远程') === base + 1);
  fs.writeFileSync(placeFile, saved);
}

async function askRestart() {
  let resumed = 0, hang = false;
  script['远程'] = async ({ hooks, prompt }) => {
    if (prompt.startsWith('用户回复')) { resumed++; return hang ? new Promise(() => {}) : '重启后接着做完'; }
    hooks.ask('选哪个？', ['甲', '乙']); return '问了';
  };
  // ---- state=ask 时重启 Mass
  let id = await send();
  await runToA(id);
  B = boot(DB);
  B.interrupt();
  await B.work();
  ok('ask 时重启：不落 lost，问题还在', stateB(id)?.state === 'ask' && farRun(id).status === 'ask' && !resumed, JSON.stringify(stateB(id)));
  await reply(id, 1, '甲');
  await runToA(id);
  ok('ask 时重启：答案来了还能接着做完', stateB(id)?.state === 'done' && resultB(id) === '重启后接着做完\n' && resumed === 1);

  // ---- 运行记成 ask 了、state.json 还没写就崩
  id = await send();
  await A.sync(); await B.sync();
  await B.work();
  json(path.join(DB.data, 'jobs', id, 'state.json'), { state: 'running', runId: farRun(id).id, seq: 9 });
  B = boot(DB);
  B.interrupt();
  await B.work();
  ok('问完、state 没写就崩：重启后补写 ask，不落 lost', stateB(id)?.state === 'ask' && stateB(id).ask.n === 1 && farRun(id).status === 'ask', JSON.stringify(stateB(id)));

  // ---- 答案送进去之后、续跑中崩了
  await B.sync(); await A.sync(); await A.poll();
  await reply(id, 1, '乙');
  await A.sync(); await B.sync();
  hang = true;
  resumed = 0;
  await B.poll();
  await until(() => resumed === 1 && stateB(id)?.state === 'running', '续跑起来');
  await B.settle();
  ok('续跑中：state 回到 running', stateB(id)?.state === 'running' && farRun(id).status === 'running');
  B = boot(DB);
  B.interrupt();
  await B.work();
  ok('续跑中崩了：落 lost', stateB(id)?.state === 'lost', JSON.stringify(stateB(id)));
  await B.work();
  ok('续跑中崩了：答案还在也不重跑', resumed === 1 && stateB(id).state === 'lost');
}

// ---------------------------------------------------------------- 等某台、看过程、心跳、没领的提醒
/** 「现在」页的「在做的」和「等你的」：从 app.js 里截出真的渲染函数跑一遍。fold：点开了哪一摞 */
function renderNow(info, fold = '') {
  const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const cut = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
  const src = [cut('const JOB_ACTS', '// 要你处理的排个先后'), cut('const yourWorks', 'function renderInbox'), 'const now = nowHtml(); return { now, yours: yourRows };'].join('\n');
  return vm.compileFunction(src, ['nowInfo', 'esc', 'avatar', 'ago', 'usageText', 'inbox', 'needsMe', 'olderOpen', 'setInterval', 'window'])(
    info, String, () => '', () => 'AGO', () => '', [], () => false, fold, () => {}, { MassSteps: { STATE: { doing: '在做', ask: '等回答', check: '待检查' }, time: () => '<i>平常多久</i>' } });
}
const rowsIn = html => html.split('<div class="now-row').slice(1);

function nowRows() {
  const w = (id, extra = {}) => ({ id, projectId: 'p1', projectName: '游戏', title: `事-${id}`, waiting: '远程@Laptop', lastEventAt: new Date().toISOString(), s: { state: 'doing', text: '填表', who: '远程', key: 'j1', n: 1, of: 2 }, ...extra });
  const j = (id, work, extra = {}) => ({ id, who: '远程@Laptop', bot: '远程', device: 'Laptop', state: 'queued', since: Date.now() - 12 * 60000 - 5000, silentSince: 0, title: `单-${id}`, at: '2026-12-01T00:00:00.000Z', work: { project: 'p1', id: work }, action: 'withdraw', ...extra });
  const show = (open, away, fold) => { const v = renderNow({ open, away, done: [], loose: [], today: {} }, fold); return { ...v, all: rowsIn(v.yours + v.now) }; }, render = (open, away) => show(open, away).all;

  let rows = render([w('w1')], [j('j1', 'w1')]);
  ok('现在页：一件事一张单只出一行，事的标题在、单的标题不另起一行', rows.length === 1 && rows[0].includes('事-w1') && !rows[0].includes('单-j1'));
  ok('现在页：没领的显示「等 Laptop」、等了多久、撤回', rows[0].includes('等 Laptop') && rows[0].includes('>12 分钟<') && rows[0].includes('data-job="j1" data-action="withdraw"') && rows[0].includes('>撤回<'));
  ok('现在页：没领的不再重复显示事上的 waiting', !rows[0].includes('远程@Laptop'));
  rows = render([w('w1')], [j('j1', 'w1', { state: 'running', action: 'stop' })]);
  ok('现在页：在跑的写谁、哪一步、第几步、平常多久 + 停，没有「等」', rows.length === 1 && rows[0].includes('>填表<') && rows[0].includes('>1/2<') && rows[0].includes('>在做<') && rows[0].includes('平常多久') && !rows[0].includes('等 Laptop') && rows[0].includes('data-action="stop"') && rows[0].includes('>停<'));
  rows = render([w('w1')], [j('j1', 'w1', { state: 'claimed', action: 'stop' })]);
  ok('现在页：已领还没跑的同在跑', rows[0].includes('>在做<') && rows[0].includes('data-action="stop"'));
  rows = render([w('w1', { waiting: '你', s: { state: 'ask', text: '填表', who: '远程', key: 'j1', n: 1, of: 1 } })], [j('j1', 'w1', { state: 'ask', action: 'stop' })]);
  ok('现在页：问着的写等回答 + 停，只有一步不写第几步', rows.length === 1 && rows[0].includes('>等回答<') && !rows[0].includes('1/1') && rows[0].includes('data-action="stop"'));
  rows = render([w('w1')], [j('j1', 'w1', { state: 'running', action: 'abandon', silentSince: Date.now() - 41 * 60000 - 5000 })]);
  ok('现在页：那台没消息的显示多久没消息 + 放弃等待', rows.length === 1 && rows[0].includes('41 分钟没消息') && rows[0].includes('>放弃等待<'));
  rows = render([w('w1')], [j('j2', 'w1', { at: '2026-12-02T00:00:00.000Z', state: 'running', action: 'stop' }), j('j1', 'w1')]);
  ok('现在页：一件事两张单，正在做的那张在事的行上，另一张在下面', rows.length === 2 && rows[0].includes('事-w1') && rows[1].startsWith(' sub') && rows[1].includes('单-j2'));
  ok('现在页：两张各有自己的按钮', rows[0].includes('data-job="j1" data-action="withdraw"') && !rows[0].includes('data-job="j2"') && rows[1].includes('data-job="j2" data-action="stop"') && !rows[1].includes('data-job="j1"'));
  rows = render([], [j('j1', 'gone')]);
  ok('现在页：事不在进行中的单自己占一行，操作照给', rows.length === 1 && rows[0].includes('单-j1') && rows[0].includes('等 Laptop') && rows[0].includes('data-action="withdraw"'));
  const old = [w('w1', { lastEventAt: '2026-01-01T00:00:00.000Z' }), w('w2', { lastEventAt: '2026-01-01T00:00:00.000Z', waiting: '', s: { state: 'check', text: '填表', who: '远程', key: 'j9', n: 1, of: 1 } })], shut = show(old, [j('j1', 'w1')]);
  ok('现在页：很久没动静但有单在等的事照样列着，没单的收进「停着的」', shut.all.length === 1 && shut.all[0].includes('事-w1') && shut.now.includes('>停着的 1<'));
  ok('现在页：点开「停着的」才列出来', show(old, [j('j1', 'w1')], 'older').all.some(r => r.includes('事-w2')));
  rows = show([w('w1', { waiting: '某人', s: null })], [], 'older').all;
  ok('现在页：没有单的事行照旧显示 waiting', rows.length === 1 && rows[0].includes('某人') && rows[0].includes('AGO') && !rows[0].includes('job-act'));

  // 标着等你的单独挑出来，其余没在动的收成一行字
  const s = (state, extra = {}) => ({ state, text: '填表', who: '远程', key: 'j9', n: 1, of: 1, ...extra });
  const open = [w('动'), w('查', { waiting: '你', s: s('check') }), w('断', { waiting: '你', s: s('broke') }), w('别人', { waiting: 'Claude Code', s: s('check') }), w('没开始', { waiting: '你', idle: true, s: s('todo') }), w('问', { waiting: '你', s: s('ask', { key: 'j1' }) })];
  const lite = renderNow({ open, away: [j('j1', '问', { state: 'ask', action: 'stop' })], done: [], loose: [], today: {} }), yours = rowsIn(lite.yours), now = rowsIn(lite.now);
  ok('现在页：等你的 = 待检查、断了、问着的，没开始的不算', yours.length === 3 && ['查', '断', '问'].every(t => lite.yours.includes(`事-${t}<`)), lite.yours);
  ok('现在页：等你的不在「在做的」里重复', now.length === 1 && now[0].includes('事-动') && !['查', '断', '问'].some(t => lite.now.includes(`事-${t}<`)), lite.now);
  ok('现在页：问着的在「等你的」里也有停', yours.find(r => r.includes('事-问')).includes('data-action="stop"'));
  ok('现在页：等别人的、没开始的收成一行', lite.now.includes('>停着的 1<') && lite.now.includes('>没开始的 1<'), lite.now);
}

async function waitRemind() {
  nowRows();
  script['远程'] = async () => '不该跑';
  await A.settle();
  DA.notes = [];
  DA.env = { MASS_DEV_NOTIFY: '1', MASS_DEV_JOB_REMIND_MS: '3600000' };
  A = boot(DA);
  const file = path.join(DA.userData, 'jobs-waiting.json');
  const backdate = (id, min = 61) => json(file, { ...read(file), [id]: { ...read(file)[id], at: Date.now() - min * 60000 } });
  const noteOf = id => events().filter(e => e.id === `job-${id}-wait`);

  let id = await send('查一下存档');
  let row = A.nowData().away.find(j => j.id === id);
  ok('刚派出去：「现在」页数据里就有它，queued、那台的名字、bot', row?.state === 'queued' && row.device === 'Laptop' && row.bot === '远程' && row.action === 'withdraw' && row.work.id === W.id);
  ok('刚派出去：等了多久从派出那一刻按这台的钟算', Math.abs(row.since - read(file)[id].at) === 0 && Date.now() - row.since < 30000);
  backdate(id, 90);
  ok('等了 90 分钟：since 跟着本机记录走，不看 job.json', Math.round((Date.now() - A.nowData().away.find(j => j.id === id).since) / 60000) === 90);
  backdate(id, 59);
  await A.poll();
  ok('59 分钟：不提醒', !noteOf(id).length && !DA.notes.length);
  backdate(id);
  await A.poll();
  ok('超过 1 小时没被领：事里一条备注', noteOf(id).length === 1 && noteOf(id)[0].kind === '备注' && noteOf(id)[0].text === '等 Laptop 超过 1 小时，还没领：查一下存档', JSON.stringify(noteOf(id)));
  ok('超过 1 小时没被领：弹一次系统通知', DA.notes.length === 1 && DA.notes[0].title === 'Laptop 超过 1 小时没领' && DA.notes[0].body === '查一下存档', JSON.stringify(DA.notes));
  ok('提醒不改事的 waiting', waiting() === '远程@Laptop', waiting());
  await A.poll(); await A.sync(); await A.poll();
  ok('重复同步、重复看：不再提', noteOf(id).length === 1 && DA.notes.length === 1);
  await A.settle();
  A = boot(DA);
  await A.poll();
  ok('Mass 重启：不再提', noteOf(id).length === 1 && DA.notes.length === 1);
  json(file, { ...read(file), [id]: { at: Date.now() - 5 * 3600000 } });
  await A.poll();
  ok('本机记录丢了「提过」：事里已有那条就不再弹', noteOf(id).length === 1 && DA.notes.length === 1);
  await A.mcpApi.stop(id);

  // ---- 撤回的、已领的不提
  id = await send();
  await A.mcpApi.stop(id);
  backdate(id);
  await A.poll();
  ok('已撤回的：不提', !noteOf(id).length && DA.notes.length === 1);
  id = await send();
  await A.sync(); await B.sync();
  B.jobs.writeState(DB.data, id, { state: 'claimed', runId: 'someclaimed' });
  await B.sync(); await A.sync();
  backdate(id);
  await A.poll();
  ok('已领的：不提', !noteOf(id).length && DA.notes.length === 1);
  A.jobs.addCtl(DA.data, id, { kind: 'stop' });
  json(path.join(DA.data, 'jobs', id, 'closed.json'), { reason: 'abandoned' });

  // ---- 这台自己同步不上：不知道是真没领，先不提
  id = await send();
  await A.sync();
  backdate(id);
  rejectPush(true);
  A.projects.log(DA.data, 'p1', W.id, { who: '你', kind: '备注', text: '让这台有东西要推' });
  A.syncState.at = new Date(Date.now() - 30 * 60000).toISOString();
  await A.poll();
  ok('超时之后这台还没同步成功过：不提', !noteOf(id).length && DA.notes.length === 1);
  rejectPush(false);
  await A.sync(); await A.poll();
  ok('同步通了、那台仍没领：这时提', noteOf(id).length === 1 && DA.notes.length === 2);
  await A.mcpApi.stop(id);

  // ---- 升级前派的单：本机没有记录，从第一次看到算，不按 job.json 里的时间
  id = A.jobs.create(DA.data, { from: { device: DA.id, bot: '', name: 'Claude Code', run: '' }, to: { device: DB.id, bot: 'far', name: '远程' }, work: { project: 'p1', id: W.id }, task: '升级前派的', depth: 0 }).id;
  const jf = path.join(DA.data, 'jobs', id, 'job.json');
  json(jf, { ...read(jf), createdAt: '2026-01-01T00:00:00.000Z' });
  await A.poll();
  ok('本机没记过派出时刻的单：第一次看到时记下，不马上提', !noteOf(id).length && Date.now() - read(file)[id].at < 30000 && DA.notes.length === 2);

  // ---- 时长可调，只在开发版
  await A.settle();
  DA.env = { MASS_DEV_JOB_ABANDON_MS: '11', MASS_DEV_JOB_REMIND_MS: '22', MASS_DEV_JOB_SILENT_MS: '33', MASS_DEV_JOB_BEAT_MS: '44', MASS_DEV_JOB_PROGRESS_MS: '55' };
  ok('开发版：五个时长都能用环境变量调短', JSON.stringify(boot(DA).jobQueue.times) === JSON.stringify({ abandonMs: 11, remindMs: 22, silentMs: 33, beatMs: 44, progressMs: 55 }));
  DA.packaged = true;
  ok('正式版：环境变量不生效，还是 2 分钟 / 1 小时 / 30 分钟 / 5 分钟 / 1 分钟', JSON.stringify(boot(DA).jobQueue.times) === JSON.stringify({ abandonMs: 120000, remindMs: 3600000, silentMs: 1800000, beatMs: 300000, progressMs: 60000 }));
}

async function progressBeat() {
  let msgs = [], onRead = null;
  const call = command => ({ role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command } }] });
  B.setEngine({ ...fakeEngine(DB), readMessages: () => { onRead?.(); return msgs; } });
  const T = B.jobQueue.times;
  Object.assign(T, { beatMs: 3600000, progressMs: 3600000 });
  let free = null;
  script['远程'] = () => new Promise(r => { free = () => r('跑完了'); });
  const id = await send();
  const event = async () => (await A.ipc('works:get', 'p1', W.id)).events.find(e => e.kind === '派活' && e.ref?.job === id);
  ok('没领的单：派活那行没有过程可展开', !(await event()).trace && !(await A.ipc('jobs:trace', id)).length);
  await startOnB(id);
  const s0 = stateB(id);
  ok('开跑写的 running 带 beat 标记，还没有进展', s0.state === 'running' && s0.beat === true && !s0.progress);
  await B.poll();
  ok('没有进展、没到心跳：不写', stateB(id).seq === s0.seq);

  msgs = [...Array.from({ length: 7 }, (_, i) => call(`echo step${i}`)),
    { role: 'toolResult', content: [{ type: 'text', text: 'TOOL-OUTPUT-FULL-TEXT' }] },
    { role: 'assistant', content: [{ type: 'toolCall', name: 'some_tool'.padEnd(300, 'x'), arguments: {} }] }];
  await B.poll();
  const s1 = stateB(id);
  ok('第一次有进展：不等间隔就写，seq+1', s1.seq === s0.seq + 1 && s1.state === 'running' && s1.runId === s0.runId && s1.beat === true, JSON.stringify(s1));
  ok('进展只留最近 5 条', s1.progress?.length === 5 && s1.progress[0].text === '跑了命令 echo step3' && s1.progress[3].text === '跑了命令 echo step6');
  ok('进展每条截到 100 字，只有 who / text', s1.progress[4].text.length === 100 && s1.progress.every(x => Object.keys(x).join() === 'who,text' && x.who === '远程'));
  ok('进展里没有工具输出', !JSON.stringify(s1).includes('TOOL-OUTPUT-FULL-TEXT'));
  await B.poll();
  ok('内容没变：不写', stateB(id).seq === s1.seq);
  msgs = [...msgs, call('echo newest')];
  await B.poll();
  ok('内容变了但不到最小间隔：不写', stateB(id).seq === s1.seq);
  T.progressMs = 0;
  await B.poll();
  const s2 = stateB(id);
  ok('内容变了且过了最小间隔：写', s2.seq === s1.seq + 1 && s2.progress.at(-1).text === '跑了命令 echo newest');
  await B.poll();
  ok('间隔到了但内容没变：还是不写', stateB(id).seq === s2.seq);
  T.beatMs = 0;
  await B.poll();
  const s3 = stateB(id);
  ok('到心跳时间：内容没变也 seq+1，进展原样留着', s3.seq === s2.seq + 1 && JSON.stringify(s3.progress) === JSON.stringify(s2.progress));
  ok('state.json 是 tmp + rename 写的，没有剩下 .tmp', !fs.readdirSync(path.join(DB.data, 'jobs', id)).some(f => f.endsWith('.tmp')));
  T.beatMs = 3600000;

  await B.sync(); await A.sync();
  let steps = await A.ipc('jobs:trace', id);
  ok('发起台：派活那行能展开，看到那台最近几条进展', (await event()).trace === true && steps.length === 5 && steps.at(-1).text === '跑了命令 echo newest');
  msgs = [...msgs, call('echo after-sync')];
  await B.poll();
  await B.sync(); await A.sync();
  steps = await A.ipc('jobs:trace', id);
  ok('发起台：随同步刷新', steps.at(-1).text === '跑了命令 echo after-sync');

  // ---- 同步来的进展不可信
  const fileA = path.join(DA.data, 'jobs', id, 'state.json'), savedA = fs.readFileSync(fileA, 'utf8');
  json(fileA, { ...read(fileA), progress: [null, 7, { text: { evil: 1 } }, { who: 3, text: 'y'.repeat(9000), extra: 'z' }] });
  steps = await A.ipc('jobs:trace', id);
  ok('发起台：同步来的进展只认 who / text 字符串、限长', steps.length === 1 && steps[0].who === '' && steps[0].text.length === 400 && Object.keys(steps[0]).join() === 'who,text');
  json(fileA, { ...read(fileA), progress: 'not-a-list' });
  ok('发起台：进展不是数组就当没有', !(await A.ipc('jobs:trace', id)).length && !(await event()).trace);
  fs.writeFileSync(fileA, savedA);

  // ---- 整理进展的当口落了终态：不覆盖
  T.progressMs = 0;
  const fileB = path.join(DB.data, 'jobs', id, 'state.json'), savedB = fs.readFileSync(fileB, 'utf8');
  msgs = [...msgs, call('echo too-late')];
  onRead = () => { onRead = null; json(fileB, { state: 'stopped', runId: s0.runId, seq: 999 }); };
  await B.poll();
  ok('整理进展期间终态落下：终态之后不再写', stateB(id).state === 'stopped' && stateB(id).seq === 999 && !stateB(id).progress);
  fs.writeFileSync(fileB, savedB);

  // ---- 点了停 / 撤回的不再写
  const ctlDir = path.join(DB.data, 'jobs', id, 'ctl');
  const before = stateB(id);
  json(path.join(ctlDir, 'beatstop01.json'), { job: id, kind: 'stop' });
  const realWrite = fs.writeFileSync;
  let beats = 0;
  fs.writeFileSync = function (file, data) {
    if (String(file) === fileB + '.tmp' && String(data).includes('"beat": true')) beats++;
    return realWrite.apply(this, arguments);
  };
  T.beatMs = 0;
  script['远程'] = async () => '不该再跑';
  try {
    await B.poll();
    free();
    await B.work();
  } finally { fs.writeFileSync = realWrite; }
  ok('带着 stop 的单：不写心跳也不写进展', beats === 0 && before.state === 'running');
  fs.rmSync(ctlDir, { recursive: true, force: true });

  // ---- 跑完看 steps.json
  msgs = Array.from({ length: 9 }, (_, i) => call(`echo final${i}`));
  script['远程'] = async () => '交了';
  const id2 = await sent();
  await runToA(id2);
  const done = stateB(id2);
  ok('做完：终态里没有进展和心跳字段', done.state === 'done' && !done.progress && !done.beat);
  steps = await A.ipc('jobs:trace', id2);
  ok('做完：发起台展开看到的是 steps.json（全部步骤，不止 5 条）', steps.length === 9 && steps[0].text === '跑了命令 echo final0' && (await A.ipc('works:get', 'p1', W.id)).events.find(e => e.kind === '派活' && e.ref?.job === id2)?.trace === true);
  await B.poll(); await B.poll();
  ok('做完：之后再看多少遍、心跳间隔为 0 也不写', stateB(id2).seq === done.seq);
}

async function beatClaimed() {
  script['远程'] = async () => '不该跑';
  const id = await sent();
  rejectPush(true);
  await B.work();
  rejectPush(false);
  const s0 = stateB(id);
  ok('领了还没开跑：claimed 带 beat 标记', s0?.state === 'claimed' && s0.beat === true);
  B.active.set('far', 'someone-else');
  await B.poll();
  ok('领了、bot 一直忙：没到心跳时间不写', stateB(id).seq === s0.seq && stateB(id).state === 'claimed');
  B.jobQueue.times.beatMs = 0;
  await B.poll();
  ok('领了、bot 一直忙：到时间也有心跳，不会被发起台当成没消息', stateB(id).seq === s0.seq + 1 && stateB(id).state === 'claimed' && stateB(id).beat === true);
  B = boot(DB);
  B.jobQueue.times.beatMs = 0;
  const s1 = stateB(id);
  await B.work();
  ok('上次启动领的：不替它发心跳，直接落 lost', stateB(id).state === 'lost' && stateB(id).seq === s1.seq + 1);
  B.active.delete('far');
}

async function silentTests() {
  const T = A.jobQueue.times;
  let free = null;
  script['远程'] = () => new Promise(r => { free = () => r('很久之后做完的'); });
  let id = await send();
  await startOnB(id);
  await A.sync();
  const bump = async patch => {
    const { seq, at, ...rest } = stateB(id);
    B.jobs.writeState(DB.data, id, { ...rest, ...patch });
    await B.sync(); await A.sync(); await A.poll();
  };
  const quietFor = async () => { await sleep(400); await A.sync(); await A.poll(); };
  T.silentMs = 3600000;
  await A.poll();
  ok('在跑、没到时长：能点的是停', act(id) === 'stop' && A.nowData().away.find(j => j.id === id).silentSince === 0);
  T.silentMs = 300;
  await quietFor();
  let row = A.nowData().away.find(j => j.id === id);
  ok('在跑、超过时长没见 seq 变：出「放弃等待」，带上从什么时候没消息', act(id) === 'abandon' && row.action === 'abandon' && row.silentSince > 0 && Date.now() - row.silentSince >= 300);
  A.syncState.at = new Date(row.silentSince + 100).toISOString();
  ok('这台自己之后没同步成功过：不算那台没消息', act(id) === 'stop');
  await A.sync();
  ok('同步通了、seq 仍没变：又是「放弃等待」', act(id) === 'abandon');
  await bump({});
  ok('那台来了一次心跳：回到停', act(id) === 'stop');
  await bump({ at: 'ignored' });
  const stateFile = path.join(DA.data, 'jobs', id, 'state.json');
  json(stateFile, { ...read(stateFile), at: '2099-01-01T00:00:00.000Z' });
  await quietFor();
  ok('对方写的时间戳在一年后也不影响：按这台看到的时刻算', act(id) === 'abandon');

  // ---- 问着等人答不算
  await bump({ state: 'ask', ask: { n: 1, question: '选哪个？', options: [] } });
  await quietFor();
  ok('state=ask 等人答：多久都不算没消息', act(id) === 'stop' && A.nowData().away.find(j => j.id === id).silentSince === 0);
  await bump({ state: 'running', ask: undefined });
  ok('答完回到 running：从这时重新数', act(id) === 'stop');

  // ---- 旧版执行台不写心跳
  await bump({ beat: undefined });
  await quietFor();
  ok('旧版那台（state 里没有 beat）：多久都不误报', !stateB(id).beat && act(id) === 'stop' && A.nowData().away.find(j => j.id === id).silentSince === 0);
  ok('旧版那台：直接点放弃等待仍被拒', /先点停/.test(await errOf(() => A.ipc('jobs:act', id, 'abandon'))));

  // ---- 发起台重启后重新数
  await bump({ beat: true });
  await quietFor();
  ok('现场：又是没消息', act(id) === 'abandon');
  await A.settle();
  A = boot(DA);
  A.jobQueue.times.silentMs = 3600000;
  await A.sync(); await A.poll();
  ok('发起台重启后：不沿用重启前的计时，不会一开机就报', act(id) === 'stop');
  A.jobQueue.times.silentMs = 300;
  await quietFor();
  ok('发起台重启后：再过一个时长仍没变，才报', act(id) === 'abandon');

  // ---- 没点过停，直接放弃等待
  await A.ipc('jobs:act', id, 'abandon');
  ok('没消息时直接放弃等待：终态，closed 里记着是因为没消息', A.jobs.statusOf(DA.data, id) === 'abandoned' && read(path.join(DA.data, 'jobs', id, 'closed.json')).silent === true);
  ok('没消息放弃：交回和 task_status 说的是很久没消息，不说点了停', backOf(id).length === 1 && backOf(id)[0].text.startsWith('不等了：那台很久没消息') && await A.mcpApi.status(id, 0).then(v => v.text.startsWith('不等了：那台很久没消息') && !v.text.includes('点了停')));
  await A.sync(); await B.sync();
  await B.poll();
  free();
  await until(() => B.jobQueue.idle() && !B.active.size, 'B 停下');
  await B.settle();
  ok('没消息放弃之后那台回来：读到 closed 就停，不留着跑', ['stopped', 'done'].includes(stateB(id).state) && !B.active.size);
}

// ---------------------------------------------------------------- 接单运行里再派、收尾提炼
async function jobRunRules() {
  let got = '', wrapped = [];
  script['近处'] = async () => '不该跑';
  script['远程'] = async ({ hooks }) => {
    got = await hooks.askBot('近处', '再往别台派一张').then(t => t, e => e.message);
    return '我自己做完了';
  };
  B.setEngine({
    ...fakeEngine(DB),
    readMessages: file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).message),
    ask: async (bot, { prompt }) => { wrapped.push(prompt); return '{}'; },
  });
  let id = await sent('改一下标题页。我的要求：存档目录别动');
  const before = jobIds(DB.data);
  await B.work();
  ok('task_send 派来的单 depth 是 0', B.jobs.read(DB.data, id).depth === 0);
  const more = jobIds(DB.data).filter(x => !before.includes(x)), passed = more[0] && B.jobs.read(DB.data, more[0]);
  ok('接单运行里往别台派：转过去，说清不会再叫它', /已转给.*近处/.test(got) && got.includes('不会再叫你'), got);
  ok('接单运行里往别台派：只写一张单，挂在同一件事上，层数加一，不叫醒', more.length === 1 && passed.depth === 1 && passed.work.id === W.id && !passed.from.run && !passed.from.bot, JSON.stringify(passed));
  ok('接单运行里往别台派：这张单照常 done，不被写成 failed', stateB(id)?.state === 'done' && resultB(id) === '我自己做完了\n', JSON.stringify(stateB(id)));

  await until(() => wrapped.length, '收尾调了模型');
  const p = wrapped[0];
  ok('收尾提炼：任务原文还在', p.includes('改一下标题页。我的要求：存档目录别动'));
  ok('收尾提炼：模板里「不要 git commit / push」不进去', !p.includes('git commit') && !p.includes('git status'));
  ok('收尾提炼：模板里关于 ask_user、截图目录、怎么交回的话也不进去', !p.includes('问题会送到派活的那台电脑上') && !p.includes('要给对方看的截图或文件') && !p.includes('做完后把要交回的结果完整写在最后一条消息里'));
  const strip = B.jobs.withoutTemplate;
  ok('收尾提炼：那台不会答时的那句模板也去得掉', !strip('任务\n现在还不能跨电脑问答：别用 ask_user，问了这张单就直接结束；缺什么写在交回里。\n').includes('跨电脑问答'));
}

// 测试目录都在系统临时目录里，而临时目录对 bot 本来就放行：查边界时把它挪开
function outsideTmp(fn) {
  const real = os.tmpdir;
  os.tmpdir = () => path.join(root, 'not-the-tmp');
  try { return fn(); } finally { os.tmpdir = real; }
}

// ---------------------------------------------------------------- 重启、退出打断的活：重开后接着做
const talks = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).message).filter(Boolean);
const speak = file => fs.appendFileSync(file, JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: '做到一半' }] } }) + '\n');
/** 重启一台：和真的开机一样先清理中断的 */
function reboot(dev, engine = {}) {
  const m = boot(dev);
  m.setEngine({ ...fakeEngine(dev), readMessages: talks, ...engine });
  m.recoverRuns();
  return m;
}

async function resumeFar() {
  let hang = true;
  script['远程'] = async ({ prompt, aborted }) => (hang ? aborted : prompt.includes('Mass 重启过') ? '接着做完了' : '从头做的');
  const farRun = id => B.store.runs(B.store.get(DB.data, 'far')).find(x => x.job === id);
  const start = async () => { const id = await sent(); const n = ran.length; await B.poll(); await until(() => ran.length > n && stateB(id)?.state === 'running', '跑起来'); await B.sync(); return id; };

  let id = await start();
  const file = farRun(id).sessionFile;
  speak(file);
  let before = runsOf('Laptop', '远程');
  hang = false;
  B = reboot(DB);
  ok('重启后：还算在跑，不是失败', farRun(id).status === 'running' && farRun(id).resume?.pending);
  await B.work();
  ok('重启后自动接着做完，交回 done', stateB(id)?.state === 'done' && resultB(id).includes('接着做完了'), JSON.stringify(stateB(id)));
  ok('接的是原来那段对话，只跑一次', runsOf('Laptop', '远程') === before + 1 && ran.at(-1).sessionFile === file);
  ok('记录收干净', farRun(id).status === 'done' && !farRun(id).resume?.pending && !farRun(id).interrupted);

  hang = true;
  id = await start();
  B = reboot(DB);
  await B.work();
  ok('还没开口就断的：没有可接的，照旧 lost', stateB(id)?.state === 'lost');

  id = await start();
  speak(farRun(id).sessionFile);
  await A.jobQueue.stopJob(id);
  await A.sync(); 
  B = reboot(DB);
  await B.sync();
  before = runsOf('Laptop', '远程');
  await B.work();
  ok('断着的时候那边点了停：不接，落 stopped', stateB(id)?.state === 'stopped' && runsOf('Laptop', '远程') === before, JSON.stringify(stateB(id)));

  id = await start();
  speak(farRun(id).sessionFile);
  B = reboot(DB, { runnableModels: () => [] });
  await B.work();
  ok('刚开机模型还没认出来：先等，不判失败', stateB(id)?.state === 'running' && farRun(id).resume?.pending);
  const run = farRun(id); run.resume.at -= 6 * 60e3; B.store.saveRun(B.store.get(DB.data, 'far'), run);
  await B.work();
  ok('等久了还跑不了：说清为什么没接上', stateB(id)?.state === 'failed' && resultB(id).includes('没能接着做'), resultB(id));
}

async function resumeNear() {
  const bot = () => A.store.get(DA.data, 'near'), run = id => A.store.getRun(bot(), id);
  let hang = true;
  script['近处'] = async ({ prompt, aborted }) => (hang ? aborted : prompt.includes('Mass 重启过') ? '接着做完了' : '从头做的');
  const start = async () => { const n = ran.length; A.startRun(bot(), { what: '写一份东西', name: '活' }); await until(() => ran.length > n, '跑起来'); const r = A.store.runs(bot()).at(-1); return r; };
  const idle = () => until(() => !A.active.size, '跑完');

  // 正常退出：会话被掐掉，但这次运行不能记成失败
  let r = await start();
  speak(r.sessionFile);
  A.quit();
  hang = false;
  A = reboot(DA);
  ok('退出打断的：等着接，不进收件箱', run(r.id).resume?.pending && run(r.id).status === 'running');
  A.pumpResume(); A.pumpResume();
  await idle();
  ok('接着做完，只接一次', run(r.id).status === 'done' && run(r.id).text === '接着做完了' && ran.filter(x => x.sessionFile === r.sessionFile).length === 2, JSON.stringify(run(r.id)));

  // 掐会话的那一下不改盘上的记录
  hang = true;
  r = await start();
  speak(r.sessionFile);
  A.quit();
  const live = [...A.running.keys()];
  ok('退出前还在跑', live.includes(r.id));
  A.abortAll();
  await sleep(100);
  ok('退出时掐掉：盘上仍是 running', run(r.id).status === 'running', run(r.id).status);

  // 用户点停
  A = reboot(DA);
  await A.stopTask(r.id);
  A.pumpResume();
  ok('没接上之前点了停：不再接', run(r.id).status === 'failed' && !run(r.id).resume && !A.active.size);

  // 连着断：接三次就不接了
  r = await start();
  speak(r.sessionFile);
  for (let i = 1; i <= 3; i++) {
    A = reboot(DA);
    const n = ran.length;
    A.pumpResume();
    await until(() => ran.length > n, `第 ${i} 次接上`);
    ok(`连着断第 ${i} 次：还接`, run(r.id).resume.n === i);
  }
  A = reboot(DA);
  A.pumpResume();
  ok('连着断第四次：不接了，记失败', run(r.id).status === 'failed' && run(r.id).interrupted && !A.active.size, JSON.stringify(run(r.id)));

  // 接上后跑了很久又断：从头数
  r = await start();
  speak(r.sessionFile);
  const old = run(r.id); old.resume = { n: 3, at: Date.now() - 60 * 60e3 }; A.store.saveRun(bot(), old);
  A = reboot(DA);
  ok('跑了很久才又断：重新数', run(r.id).resume?.pending && run(r.id).resume.n === 1);
}

/** 套餐的 5 小时额度用完（12-30）：报错里写着几点恢复，就等到那时自己接着做；找的同事断了也一样 */
async function restNear() {
  const bot = () => A.store.get(DA.data, 'near'), run = id => A.store.getRun(bot(), id), idle = () => until(() => !A.active.size, '跑完');
  const spent = () => ({ error: `429: {"message":"You've reached your 5-hour usage limit for your plan. Your limit resets at ${new Date(Date.now() + 3600e3).toISOString()}."}` });
  const later = async (b, id) => { const x = A.store.getRun(b, id); x.off = Date.now() - 1; A.store.saveRun(b, x); const n = ran.length; A.pumpResume(); await until(() => ran.length > n, '到点接上'); await idle(); };
  let full = true; script['近处'] = async ({ prompt }) => (full ? spent() : prompt.includes('额度恢复了') ? '写完了' : '从头写的');
  A.startRun(bot(), { what: '写一份东西', name: '活' }); await idle(); const r = A.store.runs(bot()).at(-1);
  ok('自己的额度用完：不算失败，等着', r.status === 'running' && r.off > Date.now() + 3500e3 && r.resume?.pending && !A.active.size, JSON.stringify(r));
  let n = ran.length; A.pumpResume(); await sleep(80); ok('没到点不接', ran.length === n);
  A = reboot(DA); A.pumpResume(); await sleep(80); ok('重启过还是等到点', ran.length === n && run(r.id).off === r.off);
  full = false; await later(bot(), r.id); ok('到点接着做完', run(r.id).status === 'done' && run(r.id).text === '写完了' && !run(r.id).off && !run(r.id).tell, JSON.stringify(run(r.id)));

  full = true; let heard = ''; script['主管'] = async ({ hooks, prompt }) => { heard = await hooks.askBot('近处', '写英文版').catch(e => e.message); return /额度恢复了/.test(prompt) ? '都齐了' : '图好了，字还缺'; };
  A.startRun(leadBot(), { what: '备素材' }); await idle(); const p = A.store.runs(leadBot()).at(-1);
  ok('同事的额度用完：告诉它几点恢复，不把报错原样丢过去', /额度用完了，大约 .*\d\d:\d\d 恢复/.test(heard) && !/429/.test(heard), heard);
  ok('它先做完自己那部分，不交回，等着', p.status === 'running' && p.off > Date.now() && /近处/.test(p.tell), JSON.stringify(p));
  await A.sayTask(p.id, '封面换蓝的'); ok('等的时候补一句：到点一起带上', /封面换蓝的/.test(runA(p.id).tell));
  full = false; await later(leadBot(), p.id); ok('恢复了接着把缺的要齐，交回一次', runA(p.id).status === 'done' && runA(p.id).text === '都齐了', JSON.stringify(runA(p.id)));

  full = true; A.startRun(bot(), { what: '写', name: '停' }); await idle(); const s = A.store.runs(bot()).at(-1); await A.stopTask(s.id); ok('等的时候能停掉', run(s.id).status === 'failed' && !run(s.id).resume);

  // 交回以后同一件事又派了一次、做完了：前一条自己收掉
  const at = d => new Date(Date.now() + d).toISOString(), log = (kind, who, ref, text) => A.projects.log(DA.data, 'p1', W.id, { who, kind, text, ref }), left = id => A.inboxItems().find(x => x.id === id).seen;
  A.store.saveRun(bot(), { id: 'oldone', title: '备素材', status: 'done', text: '还缺字', work: { project: 'p1', id: W.id }, startedAt: at(-9000), updatedAt: at(-8000), seen: false });
  ok('没人再派：留着等你看', left('oldone') === false);
  log('派活', 'Claude Code', { run: 'newone', bot: '近处' }, '把缺的补完'); ok('又派了还没做完：也留着', left('oldone') === false);
  log('交回', '近处', { run: 'newone', bot: '近处' }, '出错：断网'); ok('那一次出错了：也留着', left('oldone') === false);
  log('派活', 'Claude Code', { run: 'third', bot: '近处' }, '再补'); log('交回', '近处', { run: 'third', bot: '近处' }, '都齐了'); ok('补齐了：旧的那条收掉', left('oldone') === true);
}

// ---------------------------------------------------------------- 候补模型：主模型断了换别家的接着做
async function standInTests() {
  const two = { runnableModels: () => ['ocgo/x', 'cmdcode/y'], knownModels: () => ['ocgo/x', 'ocgo/z', 'cmdcode/y'] };
  const tool = (file, name, args) => fs.appendFileSync(file, JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: '改了一半' }, { type: 'toolCall', name, arguments: args }] } }) + '\n');
  A = reboot(DA, two);
  const bot = () => A.store.get(DA.data, 'near'), last = () => A.store.runs(bot()).at(-1);
  const go = async (what = '写一份东西') => { const n = ran.length; A.startRun(bot(), { what, name: '活' }); await until(() => !A.active.size, '跑完'); return ran.slice(n); };
  script['近处'] = async ({ bot }) => (bot.model === 'ocgo/x' ? { error: '429 额度用完了' } : '候补做完了');

  let r = await go();
  ok('没配候补：照旧失败', r.length === 1 && last().status === 'failed' && last().text.includes('429'));
  let p = await A.ipc('bots:patch', ['near'], { fallback: 'ocgo/z' });
  ok('候补不能和主模型同一家', /同一家/.test(p.failed[0]) && !bot().fallback);
  p = await A.ipc('bots:patch', ['near'], { fallback: 'cmdcode/y' });
  ok('配上候补', p.done === 1 && bot().fallback === 'cmdcode/y');

  r = await go();
  ok('一上来就断：候补拿原话从头做', r.map(x => x.model).join() === 'ocgo/x,cmdcode/y' && r[1].prompt === r[0].prompt, JSON.stringify(r.map(x => x.prompt)));
  ok('交回写明是候补做的，用量记在它名下', last().status === 'done' && /候补做完了[\s\S]*429[\s\S]*候补 y 做的/.test(last().text) && last().usage.model === 'cmdcode/y' && last().usage.input === 200, JSON.stringify(last()));
  script['近处'] = async () => '主模型好了';
  r = await go();
  ok('下一件先用主模型', r.length === 1 && r[0].model === 'ocgo/x' && !last().standIn && last().text === '主模型好了');

  script['近处'] = async ({ bot, file }) => { if (bot.model !== 'ocgo/x') return '接着做完了'; tool(file, 'write', { path: 'a.md' }); return { error: '服务商挂了', half: '改了一半' }; };
  r = await go();
  ok('做到一半断：交代要求、做过的步骤，叫它先看现状', r.length === 2 && /写一份东西/.test(r[1].prompt) && /a\.md/.test(r[1].prompt) && /先看清现状/.test(r[1].prompt) && last().status === 'done');

  script['近处'] = async ({ bot, file }) => { if (bot.model !== 'ocgo/x') return '候补填完了'; tool(file, 'bash', { command: 'agent-browser click @e3' }); return { error: '服务商挂了' }; };
  r = await go();
  ok('正在往外填时断：停下来问，不自动接', r.length === 1 && last().status === 'ask' && last().options.join() === '接着做,先停着', JSON.stringify(last()));
  let n = ran.length;
  A.replyRun('near', last().id, '接着做');
  await until(() => ran.length > n && !A.active.size, '答完接着做');
  ok('答了接着做：直接由候补接，不再问', ran.length === n + 1 && ran.at(-1).model === 'cmdcode/y' && /agent-browser/.test(ran.at(-1).prompt) && last().status === 'done' && !last().handoff, JSON.stringify(last()));

  script['近处'] = async () => ({ error: '都挂了', half: '说到一半' });
  r = await go();
  ok('候补也不行：停在失败，写清原因，不来回换', r.length === 2 && last().status === 'failed' && /没做完，模型断了：都挂了/.test(last().text));

  let asks = 0;
  script['近处'] = async ({ bot, hooks, prompt }) => { if (bot.model === 'ocgo/x') return { error: '429' }; if (!asks++) { hooks.ask('选哪个', ['甲']); return ''; } return `听到${/甲/.test(prompt) ? '甲' : ''}`; };
  await go();
  ok('候补问了问题', last().status === 'ask' && last().question === '选哪个', JSON.stringify(last()));
  const file = last().sessionFile; n = ran.length;
  A.replyRun('near', last().id, '甲');
  await until(() => ran.length > n && !A.active.size, '答完');
  ok('答完还是同一个模型、同一段对话接着', ran.length === n + 1 && ran.at(-1).model === 'cmdcode/y' && ran.at(-1).sessionFile === file && last().text.startsWith('听到甲'));

  script['近处'] = async () => '跑了';
  A.setEngine({ ...fakeEngine(DA), readMessages: talks, ...two, runnableModels: () => ['cmdcode/y'] });
  r = await go();
  ok('这台跑不了主模型：直接用候补', r.length === 1 && r[0].model === 'cmdcode/y' && /跑不了/.test(last().text));
  A.setEngine({ ...fakeEngine(DA), readMessages: talks, ...two });
  p = await A.ipc('bots:patch', ['near'], { model: 'cmdcode/y' });
  ok('主模型换到候补那家：候补去掉并说一声', p.done === 1 && !bot().fallback && /重选/.test(p.notes[0]));

  // 另一台派来的
  await B.ipc('bots:patch', ['far'], { fallback: 'cmdcode/y' }).catch(() => {});
  B = reboot(DB, two);
  await B.ipc('bots:patch', ['far'], { fallback: 'cmdcode/y' });
  script['远程'] = async ({ bot }) => (bot.model === 'ocgo/x' ? { error: '429' } : '候补做的');
  const id = await sent();
  await B.work();
  ok('另一台派来的也换：交回 done，写明候补', stateB(id)?.state === 'done' && /候补 y 做的/.test(resultB(id)), JSON.stringify(stateB(id)));

  const S = require('../src/standin');
  const call = c => [{ role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: c } }] }];
  ok('认得出往外发的', ['git push origin main', 'agent-browser fill @e1 "x"', 'npm run release', 'node "D:/a/place.mjs" place 图单.json x'].every(c => S.sending(call(c))));
  ok('只看不算', ['agent-browser snapshot', 'git status', 'npm test', 'curl https://a.b/c', 'node place.mjs check 图单.json'].every(c => !S.sending(call(c))));
  ok('主笔的候补只收 Gemini', !!S.refuse({ model: 'cmdcode/g', post: { id: 'editorial-writer' } }, 'ocgo/deepseek') && !S.refuse({ model: 'cmdcode/g', post: { id: 'editorial-writer' } }, 'ocgo/gemini-4-argon'));
}

// ---------------------------------------------------------------- 分工（src/hands.js）：用户只跟助理说，活在后台做，做完带着结果叫它
const hold = () => { let go; const p = new Promise(r => { go = r; }); return { p, go }; };
/** 建好分工，写稿的只有 B 跑得了。助理收到用户的话就照 plan 派，被叫醒就记下来 */
async function hands(plan) {
  DA.models = ['ocgo/x']; DB.models = ['ocgo/x', 'claude/opus'];
  B.registerDevice();
  B.place && json(path.join(DB.data, 'bots', 'lead', 'place.json'), { device: '*', name: '每台电脑' });
  await B.sync(); await A.sync();
  const H = require(path.join(SRC, 'hands.js'));
  H.adopt(DA.data, { move: false });
  A.store.patch(DA.data, 'do-code', { model: 'claude/opus' });
  await A.sync(); await B.sync();
  const got = { replies: [], woke: [] };
  script['主管'] = async ({ hooks, prompt }) => {
    if (prompt.includes('后台的活有结果了')) { got.woke.push(prompt); return '看过了'; }
    for (const [kind, title, more = {}] of plan.splice(0)) got.replies.push(await hooks.askBot(kind, more.task || `把「${title}」做出来`, more.work, { project: '游戏', title, ...more }).catch(e => `错：${e.message}`));
    return '派好了';
  };
  got.say = async text => { await A.ipc('chat:send', 'lead', text, [], []); };
  got.runs = id => A.store.runs(A.store.get(DA.data, id));
  return got;
}
async function handsHere() {
  const draw = hold(), text = hold(), g = await hands([['画图', '春节封面'], ['写文字', '春节短帖', { task: '写一条短帖。标题里带 $& 也照抄' }], ['唱歌', '不存在的']]);
  script['画图'] = async () => { await draw.p; return '画好了：D:/封面.png'; };
  script['写文字'] = async () => { await text.p; return '新年好'; };
  await g.say('做春节的封面和短帖');
  await until(() => g.replies.length === 3 && A.active.size === 2, '两件都开了工');
  ok('派完马上回来，两件同时在后台做', /^开工了：春节封面（画图，用 x/.test(g.replies[0]) && /写文字/.test(g.replies[1]) && !g.woke.length, JSON.stringify(g.replies));
  ok('没有这种活：说清楚', /没有叫「唱歌」/.test(g.replies[2]), g.replies[2]);
  const [r] = g.runs('do-draw'), w = A.projects.find(DA.data, r.work.id).work;
  ok('没给事就替它开一件，标题是这件活叫什么', w.title === '春节封面' && w.events.some(e => e.kind === '派活'), w.title);
  const now = await A.ipc('now:get');
  ok('「现在」里看得到哪种活、哪个 AI', now.stops.some(x => x.kind === '画图' && x.ai === 'x') && now.busy['do-text'], JSON.stringify(now.stops));
  draw.go(); await until(() => g.woke.length === 1, '第一件回来');
  ok('做完一件就带着结果叫它：用户的原话、结果都在', /画好了：D:\/封面\.png/.test(g.woke[0]) && /做春节的封面和短帖/.test(g.woke[0]) && !/新年好/.test(g.woke[0]) && A.active.size === 1, g.woke[0]);
  text.go(); await until(() => g.woke.length === 2, '第二件回来');
  await A.pumpBack(); await sleep(50);
  ok('一件只说一次，也不算没看过的', g.woke.length === 2 && [...g.runs('do-draw'), ...g.runs('do-text')].every(x => x.told && x.seen));
  const past = await A.ipc('chat:past', 'lead', 50);
  ok('这些活都在和助理的对话里，写着哪种活、哪个 AI', ['画图', '写文字'].every(k => past.items.some(x => x.run?.kind === k && x.run.ai === 'x')), JSON.stringify(past.items.map(x => x.run?.kind)));
}
async function handsQueue() {
  const all = hold(), g = await hands([['画图', '一'], ['画图', '二'], ['画图', '三'], ['画图', '四'], ['画图', '五'], ['简单的程序', '改甲'], ['简单的程序', '改乙']]);
  let doing = 0, most = 0;
  script['画图'] = async ({ prompt }) => { most = Math.max(most, ++doing); await all.p; doing--; return `好了 ${/「(.)」做出来/.exec(prompt)[1]}${/后来又补了一句：要红的/.test(prompt) ? ' 红的' : ''}`; };
  script['简单的程序'] = async () => { await all.p; return '改好了'; };
  await g.say('都做了'); await until(() => g.replies.length === 7 && doing === 3, '派完');
  const wait = id => g.runs(id).filter(r => r.status === 'waiting'), of = t => g.runs('do-draw').find(r => r.title === t);
  ok('同一种最多三件，多的排着', g.replies.filter(x => /^排上了/.test(x)).length === 3 && wait('do-draw').length === 2, JSON.stringify(g.replies));
  ok('同一个项目的代码一次只动一件', wait('do-fix').length === 1 && g.runs('do-fix').filter(r => r.status === 'running').length === 1);
  const now = await A.ipc('now:get'); ok('排着的「现在」里也看得到', now.stops.filter(x => x.queued).length === 3, JSON.stringify(now.stops));
  ok('排着的不算断了', now.open.every(w => w.s?.state !== 'broke'), JSON.stringify(now.open.map(w => w.s)));
  await A.ipc('task:say', of('四').id, '要红的'); await A.ipc('task:stop', of('五').id);
  ok('排着的能停，停了的不再叫助理', of('五').status === 'failed' && of('五').text === '被停下了');
  all.go(); await until(() => !A.active.size && !wait('do-draw').length && !wait('do-fix').length && g.woke.join('').includes('改乙'), '全做完');
  await until(() => g.runs('do-draw').every(r => r.told), '都说过了');
  ok('空出来就接着开，补的话也带上', most === 3 && of('四').text === '好了 四 红的' && !g.woke.join('').includes('### 五'), JSON.stringify([most, of('四')]));
  // 排着的时候重启：下次打开接着排
  const again = hold(); script['画图'] = async () => { await again.p; return '补做的'; };
  const g2 = await hands([['画图', '六'], ['画图', '七'], ['画图', '八'], ['画图', '九']]);
  await g2.say('再来'); await until(() => g2.replies.length === 4, '又派完'); A.quit(); A.abortAll?.(); again.go(); await sleep(60);
  A = boot(DA); A.interrupt(); A.recoverRuns?.(); script['画图'] = async () => '补做的'; A.pumpLine();
  await until(() => A.store.runs(A.store.get(DA.data, 'do-draw')).find(r => r.title === '九')?.status === 'done', '重启后开了');
  ok('重启以后排着的还会开', true);
}
async function handsAway() {
  const plan = [['难的程序', '修崩溃'], ['画图', '图标']], g = await hands(plan);
  script['难的程序'] = async ({ prompt }) => `修好了${/后台|派给你的活/.test(prompt) ? '' : '！'}`; script['画图'] = async () => '图标好了';
  await g.say('修一下崩溃，再画个图标'); await until(() => g.replies.length === 2 && g.woke.length === 1, '本机那件先回来');
  ok('只有那台跑得了的派到那台，别的在这台', /在 Laptop/.test(g.replies[0]) && !/Laptop/.test(g.replies[1]) && !runsOf('Mass-PC', '难的程序'), JSON.stringify(g.replies));
  const id = jobIds(DA.data)[0], j = A.jobs.read(DA.data, id);
  ok('单子上写着带回给谁、用户的原话，第一行是这件活叫什么', j.to.device === DB.id && j.back === 'lead' && /修一下崩溃/.test(j.said) && j.task.startsWith('修崩溃\n'), JSON.stringify(j));
  const doing = (await A.ipc('now:get')).away; ok('「现在」里看得到在那台', doing.some(x => x.bot === '难的程序' && x.device === 'Laptop'), JSON.stringify(doing));
  await A.sync(); await B.sync(); await B.work(); await A.sync(); await A.poll();
  await until(() => g.woke.length === 2, '那台的结果回来');
  ok('那台做完，结果回到这台的对话里', /修好了/.test(g.woke[1]) && /修崩溃/.test(g.woke[1]) && runsOf('Laptop', '难的程序') === 1 && !B.jobQueue.backs().length, g.woke[1]);
  await A.poll(); await sleep(50); ok('只说一次', g.woke.length === 2);
  // 定时：指定哪种活、哪台
  const lead = () => A.store.get(DA.data, 'lead'), s = A.store.addSchedule(lead(), { name: '每天画', what: '画一张', every: 'day', at: '10:00', do: 'do-draw' });
  A.startRun(lead(), s); await until(() => !A.active.size && g.runs('do-draw').some(r => r.scheduleId === s.id && r.status === 'done'), '定时');
  ok('定时写了哪种活就由它做，不去叫助理', g.runs('lead').every(r => r.scheduleId !== s.id) && g.woke.length === 2);
  // 固定在一台的：这台也跑得了，照样派过去；定时也只由那台跑
  A.store.patch(DA.data, 'do-video', { model: 'ocgo/x', device: DB.id }); script['做视频'] = async () => '剪好了'; plan.push(['做视频', '开场']);
  await g.say('剪个开场'); await until(() => g.replies.length === 3, '派视频'); ok('固定在那台的派到那台', /在 Laptop/.test(g.replies[2]) && !g.runs('do-video').length, g.replies[2]);
  const v = A.store.addSchedule(lead(), { name: '每天剪', what: '剪一条', every: 'day', at: '10:00', do: 'do-video' }), later = new Date(Date.now() + 3 * 864e5); A.store.removeSchedule(lead(), s.id);
  await A.sync(); await B.sync(); ok('定时：固定在那台的那种活，这台不跑、那台跑', !A.dueOf(lead(), later) && B.dueOf(B.store.get(DB.data, 'lead'), later)?.id === v.id);
}

// ---- 接着以前那件的会话做（task_send 的 resume，src/takeup.js）
const again = (resume, task = '接着改', more = {}) => A.mcpApi.send({ bot: '近处', task, from: 'Claude Code', resume, ...more });
const nearRun = id => A.store.getRun(A.store.get(DA.data, 'near'), id);
const lastRan = who => ran.filter(r => r.device === who).at(-1);
async function againHere() {
  DA.log = true;
  script['近处'] = async () => ({ steps: ['a.txt', 'b.txt'], text: '第一版好了' });
  const one = await A.mcpApi.send({ bot: '近处', task: '写第一版', from: 'Claude Code', work: W.id }); await idle();
  const file = nearRun(one.id).sessionFile;
  script['近处'] = async () => ({ steps: ['c.txt'], text: '第二版好了' });
  const two = await again(one.id); await idle();
  const run = nearRun(two.id);
  ok('接着做：新的一条记录，同一段会话', two.id !== one.id && run.sessionFile === file && lastRan('Mass-PC').sessionFile === file && run.text === '第二版好了', JSON.stringify(run));
  ok('没写 work：还挂在那次的事上，不另开', two.work === W.id && A.projects.works(DA.data, 'p1').length === 1);
  const e = events().find(x => x.kind === '派活' && x.ref.run === two.id);
  ok('事的记录里写着接的是哪次', e.ref.resumes === one.id && e.text === `接着改（接着 ${one.id}）`, JSON.stringify(e));
  ok('task_status 也看得到', (await A.mcpApi.status(two.id, 0)).resumes === one.id && !('resumes' in await A.mcpApi.status(one.id, 0)));
  const steps = async id => (await A.ipc('inbox:trace', 'near', id)).steps.map(s => s.text).join('|');
  ok('两次的步骤各是各的', await steps(one.id) === '读了 a.txt|读了 b.txt' && await steps(two.id) === '读了 c.txt', `${await steps(one.id)} / ${await steps(two.id)}`);
  script['近处'] = async () => ({ mute: true });
  const three = await again(one.id, '再来'); await idle();
  ok('接第一次的，前面做过的都在；它没说话也不拿上次的话当结果', nearRun(three.id).sessionFile === file && !/第.版好了/.test(nearRun(three.id).text), nearRun(three.id).text);
  // 接不上的都说清楚，不留派活记录、不新开会话
  const n = ran.length, ev = events().length, no = async (re, name, p) => { const m = await errOf(p); ok(name, re.test(m), m); };
  await no(/没有这件活/, '编号不对：报错', () => again('nope'));
  await no(/那次是「近处」做的/, '换了 bot：报错', () => A.mcpApi.send({ bot: '主管', task: 'x', from: 'c', resume: one.id }));
  const p2 = path.join(DA.data, 'projects.json'); json(p2, [...read(p2), { id: 'p2', name: '别的', dirs: [], scope: null, createdAt: '2026-11-02T00:00:00.000Z' }]);
  await no(/另一个项目/, '换了项目：报错，也不在那边开事', () => again(one.id, 'x', { project: 'p2' })); ok('那边没多出事', !A.projects.works(DA.data, 'p2').length);
  DA.models = ['ocgo/x', 'codex/y']; A.store.patch(DA.data, 'near', { model: 'codex/y' });
  await no(/那次用的是 x，现在换成 y 了/, '换了模型：报错', () => again(one.id));
  A.store.patch(DA.data, 'near', { model: 'ocgo/x', fallback: 'codex/y' }); DA.models = ['codex/y'];
  await no(/跑不了它/, '原来的模型现在跑不了：报错，不拿候补顶', () => again(one.id));
  DA.models = ['ocgo/x', 'codex/y']; fs.renameSync(file, file + '.x');
  await no(/会话记录没有了/, '会话记录没了：报错', () => again(one.id)); fs.renameSync(file + '.x', file);
  ok('接不上的一件都没开、没记', ran.length === n && events().length === ev);
  // 接着做时模型断了：没配候补就停在没做完，还是那段会话
  A.store.patch(DA.data, 'near', { fallback: '' });
  script['近处'] = async () => ({ error: '503 overloaded' });
  const four = await again(one.id); await idle();
  ok('没配候补：断了就是没做完，不新开', nearRun(four.id).status === 'failed' && /503/.test(nearRun(four.id).text) && nearRun(four.id).sessionFile === file && ran.length === n + 1, JSON.stringify(nearRun(four.id)));
  // 还在做、停着问
  const h = hold(); script['近处'] = async ({ hooks }) => { await h.p; hooks.ask('红的还是蓝的？', ['红', '蓝']); return ''; };
  const five = await again(four.id);
  await no(new RegExp(`${five.id}.*还在做，用 task_reply`), '同一段会话还在做：指到正在做的那件，用 task_reply', () => again(one.id));
  h.go(); await idle();
  await no(/在等回答，用 task_reply/, '停着在问：让它去答', () => again(five.id));
  script['近处'] = async () => '蓝的做好了'; await A.mcpApi.reply(five.id, '蓝'); await idle();
  ok('接着做的也能问、能答', nearRun(five.id).status === 'done' && nearRun(five.id).text === '蓝的做好了' && nearRun(five.id).sessionFile === file, JSON.stringify(nearRun(five.id)));
  // 接着做到一半重启
  const k = hold(); script['近处'] = async () => { await k.p; return ''; };
  const six = await again(five.id, '第六轮'); await until(() => lastRan('Mass-PC').prompt.includes('第六轮'), '开跑'); A.quit(); await sleep(30);
A = reboot(DA); k.go();
  ok('还没开口就重启：算断了，不拿上次的对话当做到一半', nearRun(six.id).status === 'failed' && /被打断/.test(nearRun(six.id).text), JSON.stringify(nearRun(six.id)));
  const q = hold(); script['近处'] = async () => { await q.p; return ''; };
  const seven = await again(five.id, '第七轮'); await until(() => lastRan('Mass-PC').prompt.includes('第七轮'), '开跑');
  fs.appendFileSync(file, JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: '做了一半' }] } }) + '\n'); A.quit(); await sleep(30);
  A = reboot(DA); q.go(); script['近处'] = async () => '第七轮做完'; A.pumpResume(); await idle();
  ok('做到一半重启：回到同一段会话接着做', nearRun(seven.id).text === '第七轮做完' && lastRan('Mass-PC').sessionFile === file && lastRan('Mass-PC').prompt.includes('Mass 重启过'), JSON.stringify(nearRun(seven.id)));
}
// 接着做的时候额度用完：配了候补就由它接手，前面的话交代给它
async function againStandIn() {
  DA.log = true; DA.models = ['ocgo/x', 'cmdcode/y']; A.store.patch(DA.data, 'near', { fallback: 'cmdcode/y' });
  script['近处'] = async () => '第一版好了'; const one = await A.mcpApi.send({ bot: '近处', task: '写第一版', from: 'Claude Code', work: W.id }); await idle();
  const file = nearRun(one.id).sessionFile, n = ran.length;
  script['近处'] = async ({ bot }) => (bot.model === 'ocgo/x' ? { error: '429 额度用完了' } : '候补发好了');
  const two = await again(one.id, '把第一版发出去'); await idle(); const r = ran.slice(n), done = nearRun(two.id);
  ok('接着做时额度用完：候补接手，不停在那', r.map(x => x.model).join() === 'ocgo/x,cmdcode/y' && done.status === 'done' && /候补发好了[\s\S]*候补 y 做的/.test(done.text), JSON.stringify(done));
  ok('交代了前面做过什么、这次只做哪一段', /以前那件的要求（只当背景）[\s\S]*写第一版/.test(r[1].prompt) && /这次要做的 ───\n把第一版发出去/.test(r[1].prompt), r[1].prompt);
  ok('候补另开一段，原来那段不动', done.sessionFile !== file && fs.existsSync(file) && !done.skip);
  script['近处'] = async () => '又改好了'; const three = await again(two.id, '再改一下'); await idle();
  ok('再接着做：接候补那一段', nearRun(three.id).sessionFile === done.sessionFile && ran.at(-1).model === 'cmdcode/y' && nearRun(three.id).text === '又改好了', JSON.stringify(nearRun(three.id)));
}
// task_send 的 device：点名在哪台做
async function handsPick() {
  const plan = [], g = await hands(plan), reg = path.join(DA.data, 'devices', `${DB.id}.json`), was = read(reg), far = more => json(reg, { ...was, ...more });
  const send = (bot, device, more) => A.mcpApi.send({ bot, task: '查一下', from: 'Claude Code', project: 'p1', device, ...more });
  script['画图'] = async () => '查好了'; const kind = A.mcpApi.bots().find(b => b.name === '画图'); ok('bots 里写着每台能不能做', /^能做，用 /.test(kind.devices['Mass-PC']) && /^能做，用 /.test(kind.devices.Laptop), JSON.stringify(kind));
  const here = await send('画图', 'mass-pc'); await idle(); ok('点名本机：就在这台，大小写不管', here.here === true && here.status === 'running', JSON.stringify(here));
  const one = await send('画图', 'Laptop'); ok('本机也能做，点了名就派到那台', one.device === 'Laptop' && one.here === false && one.status === 'queued' && !!one.model, JSON.stringify(one));
  await A.sync(); await B.sync(); await B.work(); await A.sync(); await A.poll(); const got = await A.mcpApi.status(one.id, 0); ok('那台做完，结果回得来', got.status === 'done' && /查好了/.test(got.text) && runsOf('Laptop', '画图') === 1, JSON.stringify(got));
  const jobs0 = jobIds(DA.data).length, no = async (re, name, p) => { const m = await errOf(p); ok(name, re.test(m) && jobIds(DA.data).length === jobs0, m); };
  await no(/那次在 Laptop 上做.*不能换到 Mass-PC/, '接着做又点了别的电脑：报错', () => send('画图', 'Mass-PC', { resume: one.id }));
  await no(/没有叫「书房」的电脑，现在有：Mass-PC、Laptop/, '没有这台：报错，说有哪几台', () => send('画图', '书房'));
  far({ lastSeen: '2026-01-01T00:00:00.000Z' }); await no(/Laptop 现在没开着 Mass（上次报到/, '那台没开：报错，不换回本机', () => send('画图', 'Laptop'));
  far({ models: [] }); await no(/Laptop 跑不了 .*没登录/, '那台没登录：报错，不换电脑', () => send('画图', 'Laptop'));
  far({ jobs: 3 }); await no(/Laptop 的 Mass 太旧/, '那台太旧：报错', () => send('画图', 'Laptop')); json(reg, was);
  await no(/「近处」在 .* 上做，不能派到 Laptop。能挑电脑的只有分工/, '不是分工的挑不了电脑', () => send('近处', 'Laptop'));
}
// 主模型的额度用完了，候补只有另一台跑得了（12-31：写文字停在那，候补装在另一台）
async function handsMove() {
  DA.log = DB.log = true; const plan = [], g = await hands(plan), week = Date.now() + 4 * 864e5;
  DA.models = ['cmdcode/g', 'ocgo/x']; DB.models = ['cmdcode/g', 'ocgo/x', 'agy/g']; B.registerDevice(); A.store.patch(DA.data, 'do-text', { model: 'cmdcode/g', fallback: 'agy/g' });
  const go = async () => { await A.sync(); await B.sync(); await B.work(); await A.sync(); await A.poll(); }, texts = (who, m) => ran.filter(r => r.device === who && r.bot === '写文字' && r.model === m).length;
  await go(); let full = true;
  script['写文字'] = async ({ bot }) => (full && bot.model === 'cmdcode/g' ? { error: `429: {"message":"You've reached your weekly usage limit for your plan. Your limit resets at ${new Date(week).toISOString()}."}` } : `写好了 ${bot.model}`);
  plan.push(['写文字', '小黑盒短文']); await g.say('写条新闻'); await idle();
  const r = g.runs('do-text').at(-1), id = jobIds(DA.data)[0], j = id && A.jobs.read(DA.data, id);
  ok('额度用完、候补在另一台：自己转过去，不停在那', r.status === 'done' && r.moved === id && r.told && /转到 Laptop/.test(r.text) && j?.to.device === DB.id && j.back === 'lead' && /写条新闻/.test(j.said) && /小黑盒短文/.test(j.task), JSON.stringify([r, j]));
  ok('没做成的那次不去叫助理', !g.woke.length);
  const w = A.projects.find(DA.data, r.work.id).work, v = require('../src/steps').view(w); ok('事上还是那一步，在做，没有断', v.steps.length === 1 && v.steps[0].state === 'doing' && /Laptop/.test(w.waiting), JSON.stringify([v.steps, w.waiting]));
  await go(); await until(() => g.woke.length === 1, '结果回来');
  ok('那台直接用候补，不再撞一次', texts('Laptop', 'agy/g') === 1 && texts('Laptop', 'cmdcode/g') === 0 && /写好了 agy\/g/.test(g.woke[0]), JSON.stringify(ran.filter(x => x.bot === '写文字').map(x => [x.device, x.model])));
  const st = await A.mcpApi.status(r.id, 0); ok('拿原来的编号问，也问得到结果', st.status === 'done' && /写好了/.test(st.text), JSON.stringify(st));
  const send = more => A.mcpApi.send({ bot: '写文字', task: '再写一条', from: 'Claude Code', project: 'p1', ...more }), two = await send();
  ok('下一件一开始就派到那台', two.device === 'Laptop' && two.model === 'agy/g' && texts('Mass-PC', 'cmdcode/g') === 1, JSON.stringify(two)); await go();
  const m = await errOf(() => send({ device: 'Mass-PC' })); ok('点名用完了的那台：说用完了，也说哪台能做', /额度用完了/.test(m) && /会到 Laptop 用 g 做/.test(m), m);
  ok('那台撞到的，这台也知道', !!read(path.join(DB.data, 'devices', `${DA.id}.json`)).spent?.cmdcode?.until && /anti|g/.test(B.mcpApi.bots().find(b => b.name === '写文字').ai));
  // 那台关了：两个都用不了，说清楚
  const reg = path.join(DA.data, 'devices', `${DB.id}.json`), was = read(reg); json(reg, { ...was, lastSeen: '2026-01-01T00:00:00.000Z' });
  const three = await send(); await idle(); const t = g.runs('do-text').find(x => x.id === three.id);
  ok('那台没开着：写明几点恢复、候补在哪台', t?.status === 'failed' && /才恢复/.test(t.text) && /候补 g 只有 Laptop 跑得了，那台现在没开着/.test(t.text), JSON.stringify(t)); json(reg, was);
  // 过了几小时再试一件，好了就换回来
  const f = path.join(DA.userData, 'spent.json'), old = read(f); old.cmdcode.at -= 4 * 3600e3; json(f, old); full = false;
  const four = await send(); await idle(); ok('隔几小时试一次主模型，好了就换回来', four.here && g.runs('do-text').find(x => x.id === four.id).text === '写好了 cmdcode/g' && read(f).cmdcode.until === 0, JSON.stringify([four, read(f)]));
}
async function againQueue() {
  DA.log = true; const g = await hands([['画图', '一'], ['画图', '二'], ['画图', '三']]), all = hold();
  script['画图'] = async () => '第一版'; const send = (task, more) => A.mcpApi.send({ bot: '画图', task, from: 'Claude Code', ...more });
  const one = await send('画封面', { project: 'p1' }); await idle(); const run = id => g.runs('do-draw').find(r => r.id === id);
  script['画图'] = async ({ prompt }) => { await all.p; return /要红的/.test(prompt) ? '红的' : '好了'; };
  await g.say('都做了'); await until(() => g.runs('do-draw').filter(r => r.status === 'running').length === 3, '占满');
  const two = await send('改一版', { resume: one.id });
  ok('分工做不下：排着', two.status === 'waiting' && two.work === one.work, JSON.stringify(two));
  const m = await errOf(() => send('再改', { resume: one.id })); ok('排着的也算占着：指到排着的那件', m.includes(two.id) && /还排着.*task_reply/.test(m), m);
  ok('排着的收 task_reply', (await A.mcpApi.reply(two.id, '要红的')).status === 'said');
  all.go(); await until(() => run(two.id).status === 'done', '轮到它'); await idle();
  ok('轮到了还是接同一段会话', run(two.id).sessionFile === run(one.id).sessionFile && run(two.id).text === '红的', JSON.stringify(run(two.id)));
}
async function againAway() {
  DA.log = DB.log = true; const far = (resume, more = {}) => A.mcpApi.send({ bot: '远程', task: '接着改', from: 'Claude Code', resume, ...more });
  const go = async () => { await A.sync(); await B.sync(); await B.work(); await A.sync(); await A.poll(); };
  script['远程'] = async () => ({ steps: ['a.txt'], text: '第一版好了' });
  const one = await send('写第一版');
  let m = await errOf(() => far(one)); ok('那张单还没领：让它用 task_reply', m.includes(one) && /task_reply/.test(m), m);
  await go(); const file = farRun(one).sessionFile; const reg = path.join(DA.data, 'devices', `${DB.id}.json`), cap = jobs => json(reg, { ...read(reg), jobs });
  cap(4); m = await errOf(() => far(one)); ok('那台的 Mass 太旧：先更新', /Laptop.*还不会接着以前的会话做.*更新/.test(m), m); cap(5);
  script['远程'] = async () => ({ steps: ['b.txt'], text: '第二版好了' });
  const two = await far(one); ok('派到原来那台，还挂在那件事上', two.status === 'queued' && two.work === W.id && A.jobs.read(DA.data, two.id).resumes === one, JSON.stringify(two));
  m = await errOf(() => far(one)); ok('同一段已经有一张在做：指到那张', m.includes(two.id), m);
  await go();
  ok('那台接的是同一段会话', farRun(two.id).sessionFile === file && farRun(two.id).resumes === one && resultB(two.id) === '第二版好了\n', JSON.stringify(farRun(two.id)));
  ok('带回来的步骤只有这次的', read(path.join(DB.data, 'jobs', two.id, 'steps.json')).map(s => s.text).join() === '读了 b.txt');
  ok('事的记录里写着接的是哪张', events().find(e => e.ref?.job === two.id && e.kind === '派活').ref.resumes === one && (await A.mcpApi.status(two.id, 0)).resumes === one);
  const three = await far(two.id); await go(); ok('接了又接，还是那一段', farRun(three.id).sessionFile === file);
  // 坐在那台上接着做：填单号也行，直接在本机开
  const here = await B.mcpApi.send({ bot: '远程', task: '在这台接着', from: 'Claude Code', resume: three.id }); await until(() => !B.active.size, 'B 跑完'); await B.settle();
  ok('在那台上拿单号接：就在那台开，不走单', here.status === 'running' && B.store.getRun(B.store.get(DB.data, 'far'), here.id).sessionFile === file && jobIds(DB.data).length === 3, JSON.stringify(here));
  const n = runsOf('Laptop', '远程'); fs.rmSync(file);
  const four = await far(one); await go();
  ok('那台的会话记录没了：交回原因，不新开', stateB(four.id).state === 'failed' && /会话记录没有了/.test(resultB(four.id)) && runsOf('Laptop', '远程') === n, resultB(four.id));
  const five = await send('没开就撤'); await A.mcpApi.stop(five); m = await errOf(() => far(five)); ok('撤回的没做过：接不上', /撤回/.test(m), m);
  json(path.join(DA.data, 'bots', 'far', 'place.json'), { device: DA.id, name: DA.name }); m = await errOf(() => far(one)); ok('改绑到别的电脑：报错', /那次在 Laptop 上做/.test(m), m);
}

// 顺序就是输出的顺序。几组之间不共享任何状态
const PARTS = {
  dispatchTests, doneTests, pushTests, crashTests, claimTests, rollbackTests, askTests, badJobTests,
  wakeOnce, wakeAsk, wakeErrors, wakeAgain, wakeOpenFails, wakeCrash, wakeRest, wakeSessions,
  fileTests, fileLimitTests, fileReadTests,
  stopQueued, stopRace, stopRunning, stopAbandon, stopLead,
  askFlow, askEarly, askTrust, askStops, askRestart, sayFlow,
  resumeFar, resumeNear, restNear, standInTests,
  waitRemind, progressBeat, beatClaimed, silentTests, jobRunRules,
  handsHere, handsQueue, handsAway,
  againHere, againStandIn, againQueue, againAway, handsPick, handsMove,
};

if (PART) {
  if (PART === '__template') PARTS.__template = makeTemplate;
  if (!PARTS[PART]) { console.error(`没有这一组：${PART}\n有：${Object.keys(PARTS).join(' ')}`); fs.rmSync(root, { recursive: true, force: true }); process.exit(2); }
  setup().then(PARTS[PART])
    .catch(e => { console.error(e); fail++; })
    .finally(() => {
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('临时目录没删掉', root, e.message); }
      process.exit(fail ? 1 : 0);
    });
} else {
  const names = Object.keys(PARTS), done = {};
  // 最慢的几组先开跑，免得落到第二批里拖长整体；输出仍按 PARTS 的顺序
  const slow = ['stopRace', 'askStops', 'badJobTests', 'wakeOpenFails', 'claimTests', 'pushTests', 'askTrust', 'silentTests', 'stopAbandon', 'wakeErrors', 'wakeAsk', 'wakeAgain'];
  const queue = [...slow, ...names.filter(n => !slow.includes(n))];
  let next = 0, printed = 0;
  const lanes = Math.min(names.length, Math.max(2, Number(process.env.MASS_JOBS_TEST_LANES) || os.cpus().length + 2));
  const tpl = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-jobs-test-tpl-'));
  const env = { ...process.env, MASS_JOBS_TEST_TPL: tpl };
  const dropTpl = () => { try { fs.rmSync(tpl, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('临时目录没删掉', tpl, e.message); } };
  try { execFileSync(process.execPath, [__filename, '__template'], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'], timeout: 2 * 60 * 1000 }); }
  catch { dropTpl(); console.log('FAIL 两台的初始状态没做出来'); process.exit(1); }
  const one = name => new Promise(resolve => {
    const t0 = Date.now();
    execFile(process.execPath, [__filename, name], { env, windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 9 * 60 * 1000 }, (error, stdout, stderr) => resolve({ error, stdout, stderr, ms: Date.now() - t0 }));
  });
  const lane = async () => {
    while (next < names.length) {
      const name = queue[next++];
      done[name] = await one(name);
      for (; printed < names.length && done[names[printed]]; printed++) {
        const n = names[printed], r = done[n];
        process.stdout.write(r.stdout);
        process.stderr.write(r.stderr);
        const fails = (r.stdout.match(/^FAIL /gm) || []).length;
        fail += fails;
        if ((r.error && !fails) || !/^(ok|FAIL) /m.test(r.stdout)) { console.log(`FAIL ${n} 这一组没跑完（${r.error ? r.error.code ?? r.error.signal : '没有任何断言'}）`); fail++; }
        if (process.env.MASS_JOBS_TEST_TIMES) console.error(`-- ${n} ${(r.ms / 1000).toFixed(1)}s`);
      }
    }
  };
  Promise.all(Array.from({ length: lanes }, lane)).then(() => {
    dropTpl();
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  });
}
