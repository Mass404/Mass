// node scripts/jobs-test.cjs
// 跨设备派活：真 git、一个 bare 仓库、两个临时数据目录，每台各加载一份真的 src/main.js（electron 和引擎是假的，execRun 是真的）。
// bot「做什么」由 script[bot 名] 决定。「重启一台」= 在同样的目录上重新加载一份 main.js。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { execFileSync } = require('child_process');
const SRC = path.join(__dirname, '..', 'src');
const MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-jobs-test-'));
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
async function until(cond, what, ms = 30000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(50); }
}

const remote = path.join(root, 'remote.git');
fs.mkdirSync(remote);
git(remote, 'init', '-q', '--bare', '-b', 'main');
const hook = path.join(remote, 'hooks', 'pre-receive');
const rejectPush = on => { if (on) fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); else fs.rmSync(hook, { force: true }); };

const script = {};   // bot 名 → async ({ bot, hooks, prompt }) => 最后一句话
const ran = [];      // { device, bot, prompt, roots, readRoots, sessionFile }
let sessionN = 0;
let openFails = null;   // 设成 bot 名：这个 bot 的 engine.open 一律失败
let opens = 0;

function fakeEngine(dev) {
  return {
    runnableModels: () => ['ocgo/x'],
    readMessages: () => [],
    ask: async () => '{}',
    open: async (bot, opts) => {
      opens++;
      if (openFails === bot.name) throw new Error('会话开不起来');
      const session = {
        sessionFile: opts.sessionFile || path.join(dev.userData, `session-${++sessionN}.jsonl`), messages: [], usage: { input: 100, output: 20, cost: 0.5 },
        prompt: async text => {
          // 和三个真引擎一样：用户消息先落进会话记录，再「调模型」
          fs.appendFileSync(session.sessionFile, JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
          ran.push({ device: dev.name, bot: bot.name, prompt: text, roots: bot.roots, readRoots: bot.readRoots, sessionFile: session.sessionFile });
          const said = await (script[bot.name] || (async () => '做完了'))({ bot, hooks: opts.hooks, prompt: text });
          session.messages.push({ role: 'assistant', content: [{ type: 'text', text: said || '' }] });
        },
        abort() {}, dispose() {}, subscribe: () => () => {},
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
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => dev.userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: { isSupported: () => false },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + `
;module.exports = { setEngine: e => { engine = e; }, store, place, projects, mcpApi, startRun, active, running, jobQueue, pollJobs, pumpJobs, recoverRuns, replyRun, sweepChats, runSync, registerDevice, inSyncChain, chain: () => syncChain, syncState, dataDir };`;
  const fakeProcess = { env: { MASS_DEV_SYNC: '1' }, argv: [], platform: process.platform, pid: process.pid };
  const quiet = { log() {}, error() {} };
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, fakeProcess, quiet);
  const m = mod.exports;
  m.jobs = req('./jobs');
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
  fs.mkdirSync(dev.data, { recursive: true });
  json(path.join(dev.userData, 'device.json'), { id, name });
  json(path.join(dev.userData, 'settings.json'), { dataDir: dev.data, syncRemote: remote, screenshot: false });
  return dev;
}

const DA = device('aaaa1111', 'Mass-PC'), DB = device('bbbb2222', 'Laptop');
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

async function main() {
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

  // ---- 6e：一张单都没有时照旧
  ok('登记表里有 jobs: 1', read(path.join(DA.data, 'devices', 'bbbb2222.json')).jobs === 1);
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
  msg = await errOf(() => dg.delegate(lead, '远程', '活', 1, nested));
  ok('嵌套 ask_bot 里派到别台：拒绝', /转交来的活里不能再派到别台/.test(msg), msg);
  ok('拒绝的都没写单', !jobIds(DA.data).length);

  // ---- 三种主管运行都派得出去
  leadDoes('现在页提的');
  script['近处'] = null;
  const leadRun = await A.ipc('lead:ask', '游戏里查一件事');
  await until(() => !A.active.size && asked, 'lead:ask');
  const j1 = idIn(asked?.text);
  ok('现在页 lead:ask 的主管运行能派到别台', !!j1, JSON.stringify(asked));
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
  ok('lead:ask 那件事收到交回，叫醒跑完后 waiting 变回你', lw().events.filter(e => e.id === `job-${j1}`).length === 1 && lw().waiting === '你', lw().waiting);
  ok('另外两张各一条交回', backOf(j2).length === 1 && backOf(j3).length === 1);
  ok('三种主管运行各被叫醒一次', [j1, j2, j3].every(j => ran.filter(r => r.bot === '主管' && r.prompt.includes(`单号 ${j}`) && r.prompt.includes('另一台的活交回了')).length === 1));

  // ---- queued → done
  const full = '第一行结论：README 第一行是 Mass\n\n' + '细节'.repeat(3000);
  let id = await send();
  ok('task_send 到别台：立刻返回，单在本机', A.jobs.statusOf(DA.data, id) === 'queued');
  ok('task_status 查得到单号：queued', (await A.mcpApi.status(id, 0)).status === 'queued');
  ok('task_stop 单号：明确报还没做', /跨设备停活还没做/.test(await errOf(() => A.mcpApi.stop(id))));
  ok('task_reply 单号：明确报还没做', /跨设备回答还没做/.test(await errOf(async () => A.mcpApi.reply(id, 'x'))));
  ok('等那台时 waiting 是 bot@设备', waiting() === '远程@Laptop', waiting());
  ok('有没结束的单：发起台定时器要干活', A.jobQueue.hasOpen());
  let midState = null;
  script['远程'] = async () => { await until(() => stateB(id)?.state === 'running', 'running'); midState = stateB(id); return full; };
  await A.sync();
  await B.sync();
  ok('有派给我的单：执行台定时器要干活', B.jobQueue.hasOpen());
  let before = runsOf('Laptop', '远程');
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
  ok('交回后不再显示等那台', waiting() === '你', waiting());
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
  const seenFile = path.join(DB.userData, 'jobs-seen.json');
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

  // ---- 6a：问用户
  script['远程'] = async ({ hooks }) => { hooks.ask('存档要删 A 还是 B？', ['删 A', '删 B']); return '已放进收件箱'; };
  id = await sent();
  await B.work();
  ok('6a ask_user：终态 failed', stateB(id)?.state === 'failed', JSON.stringify(stateB(id)));
  ok('6a ask_user：问题和选项原文在 result 里', ['跨设备问答还没做', '存档要删 A 还是 B？', '- 删 A', '- 删 B'].every(s => resultB(id).includes(s)));
  let far = B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
  ok('6a ask_user：那台收件箱里没有待答、不算未读', far.status === 'failed' && !far.question && far.seen === true);
  await A.sync(); await A.poll();
  ok('6a ask_user：发起台收到一条 failed 交回', backOf(id).length === 1 && backOf(id)[0].status === 'failed' && backOf(id)[0].text.includes('跨设备问答还没做'));

  // ---- 6a：申请文件夹
  const outside = path.join(path.parse(os.homedir()).root, 'mass-jobs-test-no-such', 'outside-folder');   // 临时目录本来就放行，要挑它外面的；不用真建
  let guarded = null;
  script['远程'] = async ({ hooks }) => { guarded = hooks.guard('read', { path: path.join(outside, 'a.txt') }); return '停了'; };
  id = await sent();
  await B.work();
  ok('6a 申请文件夹：这一轮被停下', guarded?.terminate === true, JSON.stringify(guarded));
  ok('6a 申请文件夹：终态 failed，路径写在 result 里', stateB(id)?.state === 'failed' && resultB(id).includes('申请文件夹权限') && resultB(id).includes('outside-folder'));
  far = B.store.runs(B.store.get(DB.data, 'far')).find(r => r.job === id);
  ok('6a 申请文件夹：没有挂在那台等点', far.status === 'failed' && !far.access);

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
  ok('closed.json：算终态，不领不跑', B.jobs.isFinal(DB.data, id) && B.jobs.statusOf(DB.data, id) === 'withdrawn' && !stateB(id) && runsOf('Laptop', '远程') === before);

  await wakeTests();
  await fileTests();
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

async function wakeTests() {
  await A.settle();
  A = boot(DA);
  script['远程'] = async ({ prompt }) => `结论：${/报 (\S+)/.exec(prompt)?.[1] || '好了'}`;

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
  let w = wakesFor(ids[0]);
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

  // ---- 派完同一轮 ask，答复时随回复送到
  ({ rid, ids } = await leadRound(['报 丁'], { after: ctx => { ctx.hooks.ask('要继续吗？', ['继续']); return '问了'; } }));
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
  A.replyRun('lead', rid, '好');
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

  // ---- 旧的 done 却欠着结果
  ({ rid, ids } = await leadRound(['报 庚']));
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

  // ---- engine.open 持续失败：回到待投递、有退避
  ({ rid, ids } = await leadRound(['报 卯']));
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

  // ---- task_send 给主管、主管派到别台；等的时候点停
  script['主管'] = async ctx => (ctx.prompt.startsWith('转一下') ? (jid = idIn(await ctx.hooks.askBot('远程', '报 酉')), '派完了') : '不该被叫醒');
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

  // ---- 会话记录被删了：开新的一段送
  ({ rid, ids } = await leadRound(['报 亥']));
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
async function fileTests() {
  const MB = 1024 * 1024;
  const out = id => path.join(DB.userData, 'jobs-out', id);
  const onRemote = () => git(remote, 'ls-tree', '-r', '--name-only', 'main', 'jobs');
  const jobRan = id => ran.findLast(r => r.device === 'Laptop' && r.prompt.includes(path.join('jobs-out', id)));
  json(path.join(DB.userData, 'keys.json'), { secret: 'do-not-sync' });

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

  // ---- 合计超 20MB
  script['远程'] = async ({ prompt }) => {
    const jid = /jobs-out[\\/]([a-z0-9]+)/.exec(prompt)[1];
    for (const n of ['a', 'b', 'c', 'd', 'e']) fs.writeFileSync(path.join(out(jid), `${n}.bin`), Buffer.alloc(4.5 * MB, n));
    return '五个中等的';
  };
  id = await sent();
  await B.work();
  let names = fs.readdirSync(path.join(DB.data, 'jobs', id, 'files')).sort();
  ok('合计超 20MB：只进前四个', names.join() === 'a.bin,b.bin,c.bin,d.bin', names.join());
  ok('合计超 20MB：第五个在 result 里写路径', resultB(id).includes(path.join(out(id), 'e.bin')) && !onRemote().includes(`${id}/files/e.bin`));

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

// 测试目录都在系统临时目录里，而临时目录对 bot 本来就放行：查边界时把它挪开
function outsideTmp(fn) {
  const real = os.tmpdir;
  os.tmpdir = () => path.join(root, 'not-the-tmp');
  try { return fn(); } finally { os.tmpdir = real; }
}

main()
  .catch(e => { console.error(e); fail++; })
  .finally(() => {
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('临时目录没删掉', root, e.message); }
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  });
