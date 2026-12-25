// node scripts/team-test.cjs
// 「团队」页：数据聚合和「把一件事拖给 bot」。加载真的 src/main.js（electron 和引擎是假的，execRun、派活、队列都是真的），走真的 IPC 处理函数。
// 另一台电脑不真的开：它登记的 devices/<id>.json、它写回来的 state.json / result.md 直接写进数据目录。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { execFileSync } = require('child_process');
const SRC = path.join(__dirname, '..', 'src');
const MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
async function until(cond, what, ms = 20000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(30); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-team-test-'));
const remote = path.join(root, 'remote.git');
fs.mkdirSync(remote);
execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: remote, windowsHide: true });

const ME = { id: 'aaaa1111', name: 'Mass-PC' }, FAR = { id: 'bbbb2222', name: 'ZimaPC' };
const data = path.join(root, 'data'), userData = path.join(root, 'ud');
const settingsFile = path.join(userData, 'settings.json');
const setSync = on => json(settingsFile, { dataDir: data, screenshot: false, ...(on ? { syncRemote: remote } : {}) });
json(path.join(userData, 'device.json'), ME);
setSync(true);
const regFar = patch => json(path.join(data, 'devices', `${FAR.id}.json`), { id: FAR.id, name: FAR.name, jobs: 2, models: ['ocgo/x'], lastSeen: new Date().toISOString(), ...patch });
regFar();
let botN = 0;
const addBot = (id, name, on = ME, extra = {}) => {
  json(path.join(data, 'bots', id, 'bot.json'), { id, name, duty: `${name}的职责`, workdir: '', model: 'ocgo/x', allow: [], createdAt: new Date(Date.UTC(2026, 10, 1, 0, ++botN)).toISOString(), ...extra });
  json(path.join(data, 'bots', id, 'place.json'), { device: on.id, name: on.name });
};
addBot('ke', '老克');
addBot('lead', '主管', ME, { lead: true });
addBot('write', '写手');
addBot('nomodel', '码农', ME, { model: 'ocgo/nope' });
addBot('far', '剪辑', FAR);
json(path.join(data, 'projects.json'), [{ id: 'p1', name: '游戏', dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' }]);

const script = {}, prompts = [], notes = [];
let sessionN = 0;
const fakeEngine = {
  runnableModels: () => ['ocgo/x'],
  readMessages: () => [],
  ask: async () => '{}',
  open: async (bot, opts) => {
    let abort;
    const aborted = new Promise(r => { abort = () => r('被掐了'); });
    const session = {
      sessionFile: opts.sessionFile || path.join(userData, `session-${++sessionN}.jsonl`), messages: [], usage: { input: 100, output: 20, cost: 0.5 },
      prompt: async text => {
        fs.appendFileSync(session.sessionFile, JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
        prompts.push({ bot: bot.name, text });
        const said = await (script[bot.name] || (async () => '做完了'))({ hooks: opts.hooks, prompt: text, aborted });
        session.messages.push({ role: 'assistant', content: [{ type: 'text', text: said || '' }] });
      },
      abort() { abort(); }, dispose() {}, subscribe: () => () => {},
    };
    return session;
  },
};

function boot() {
  const handlers = {};
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: class {
      static isSupported() { return true; }
      constructor(o) { notes.push(o); }
      on() {} show() {}
    },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + `
;module.exports = { setEngine: e => { engine = e; }, store, place, projects, mcpApi, active, chats, jobQueue, pollJobs, chain: () => syncChain, syncState, inboxItems, pendingCount, nowData };`;
  const fakeProcess = { env: { MASS_DEV_SYNC: '1', MASS_DEV_NOTIFY: '1' }, argv: [], platform: process.platform, pid: process.pid };
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, fakeProcess, { log() {}, error() {} });
  const m = mod.exports;
  m.jobs = req('./jobs');
  m.place.setup({ ...ME, sync: () => true });
  m.setEngine(fakeEngine);
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  m.settle = async () => { let c; do { c = m.chain(); await c; await sleep(20); } while (c !== m.chain()); };
  return m;
}
const A = boot();
const P = A.projects;
const newWork = title => P.start(data, 'p1', { title, by: '你' }).id;
const workOf = id => P.find(data, id).work;
const events = id => workOf(id).events;
const get = () => A.ipc('team:get');
const card = async name => (await get()).bots.find(b => b.name === name);
const todoIds = async () => (await get()).todos.map(t => t.id);
const assign = (bot, work) => A.ipc('team:assign', bot, work);
const botOf = id => A.store.get(data, id);
const runsOf = id => A.store.runs(botOf(id));
const setRuns = (id, list) => json(path.join(data, 'bots', id, 'runs.json'), list);
const idle = () => until(() => !A.active.size, '跑完');
const jobIds = () => (fs.existsSync(path.join(data, 'jobs')) ? fs.readdirSync(path.join(data, 'jobs')).sort() : []);
const farState = (id, patch, result) => {
  if (result !== undefined) fs.writeFileSync(path.join(data, 'jobs', id, 'result.md'), result);
  json(path.join(data, 'jobs', id, 'state.json'), { seq: Date.now(), at: new Date().toISOString(), ...patch });
};
/** app.js 里真的 needsMe：判断这一条算不算用户的待处理 */
const needsMe = (() => {
  const line = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8').split('\n').find(l => l.startsWith('const needsMe = '));
  return new Function(`${line}\nreturn needsMe;`)();
})();

async function dataTests() {
  let v = await get();
  ok('每个 bot 一张证，主管在最前', v.bots.length === 5 && v.bots[0].name === '主管' && v.bots[0].lead);
  const ke = v.bots.find(b => b.id === 'ke');
  ok('职责、模型、在哪台', ke.duty === '老克的职责' && ke.model === 'ocgo/x' && ke.device === 'Mass-PC' && ke.here);
  ok('什么都没有：空闲、今天 0、没有最近', ke.state === 'idle' && ke.today.cost === 0 && ke.today.done === 0 && !ke.recent.length);
  ok('不给进度、本月这类没有数据源的字段', !('progress' in ke) && !('month' in ke));
  ok('五张证的脸都不一样', new Set(v.bots.map(b => b.face)).size === 5);
  const { looksFor } = require('../src/teamdata'), ids = Array.from({ length: 13 }, (_, i) => ({ id: `mx${(i * 7919 + 101).toString(36)}` })), look = looksFor(ids), back = looksFor([...ids].reverse());
  ok('星球：十二个以内不重样，和名单先后无关，张张都有图', new Set(v.bots.map(b => b.look)).size === 5 && new Set(Object.values(looksFor(ids.slice(0, 12)))).size === 12 && ids.every(b => look[b.id] === back[b.id] && fs.existsSync(path.join(__dirname, `../assets/team/planet/${look[b.id]}.png`))));

  const now = new Date(), y = new Date(now);
  y.setHours(0, 0, 0, 0);
  const before = new Date(y.getTime() - 1000).toISOString(), today = now.toISOString();
  setRuns('ke', [
    { id: 'r1', status: 'done', title: '昨天的', updatedAt: before, seen: true, usage: { cost: 9 } },
    { id: 'r2', status: 'done', title: '来自主管：今天做完的', updatedAt: today, seen: true, usage: { cost: 1.25 } },
    { id: 'r3', status: 'failed', title: '今天没做成', updatedAt: today, seen: true, usage: { cost: 0.5 } },
    { id: 'r4', status: 'done', title: '不报价的', updatedAt: today, seen: true, usage: { cost: 0 } },
  ]);
  setRuns('write', [{ id: 'r5', status: 'done', title: '写手的', updatedAt: today, seen: true, usage: { cost: 0.25 } }]);
  let c = await card('老克');
  ok('今天花费只算今天更新的运行', c.today.cost === 1.75, JSON.stringify(c.today));
  ok('今天做完只数今天 done 的', c.today.done === 2);
  v = await get();
  ok('各张证今天的花费加起来 = 「现在」页页底那个数', v.bots.reduce((s, b) => s + (b.today?.cost || 0), 0) === A.nowData().today.cost);
  ok('最近几件带各自花费，没报价的不给数', c.recent.find(r => r.key === 'r2').cost === 1.25 && c.recent.find(r => r.key === 'r4').cost === null);
  ok('最近几件的标题去掉「来自谁：」', c.recent.find(r => r.key === 'r2').title === '今天做完的');
  ok('最近失败但看过了：不算出错', c.state === 'idle');

  setRuns('ke', [{ id: 'a', status: 'done', title: '早', updatedAt: before, seen: true }, { id: 'b', status: 'failed', title: '晚', updatedAt: today, seen: false }]);
  ok('最近一次失败且没看过：出错', (await card('老克')).state === 'error');
  setRuns('ke', [{ id: 'a', status: 'failed', title: '早', updatedAt: before, seen: false }, { id: 'b', status: 'done', title: '晚', updatedAt: today, seen: false }]);
  ok('失败之后又做成了：不算出错', (await card('老克')).state === 'idle');
  setRuns('ke', [{ id: 'q', status: 'ask', title: '问', updatedAt: today }]);
  ok('停在问你的问题上：等你', (await card('老克')).state === 'waiting');
  setRuns('ke', [{ id: 'q', status: 'ask', title: '问', via: 'Claude Code', updatedAt: today }]);
  ok('外部 agent 派的在问：不是等你', (await card('老克')).state === 'idle');
  setRuns('ke', [{ id: 'g', status: 'running', title: '在跑', updatedAt: before }, ...Array.from({ length: 6 }, (_, i) => ({ id: `d${i}`, status: 'done', title: `做完 ${i}`, updatedAt: today, seen: true }))]);
  c = await card('老克');
  ok('有运行在跑：干活中，在跑的排最前并带「停」', c.state === 'working' && c.recent[0].key === 'g' && c.recent[0].stop === 'g');
  ok('最近只列 4 件，做完的不带「停」', c.recent.length === 4 && c.recent.slice(1).every(r => !r.stop));
  setRuns('ke', [{ id: 'w', status: 'remote', title: '等另一台', updatedAt: today }]);
  c = await card('老克');
  ok('在等另一台交回：干活中、能停', c.state === 'working' && c.recent[0].stop === 'w');
  setRuns('ke', []);
  A.chats.set('ke', { session: { isStreaming: true } });
  c = await card('老克');
  ok('聊天里正在回话：干活中，带聊天的停', c.state === 'working' && c.chat);
  A.chats.delete('ke');
  A.active.set('ke', 'x');
  c = await card('老克');
  ok('bot 正忙：干活中，并给出拒绝的话', c.state === 'working' && /正在跑别的活/.test(c.deny));
  A.active.delete('ke');
  ok('本机跑不了它的模型：给出拒绝的话', (await card('码农')).deny === '这台电脑跑不了 nope');
  setRuns('write', []);
}

async function faceTests() {
  const faces = async () => Object.fromEntries((await get()).bots.map(b => [b.id, b.face]));
  const f0 = await faces();
  A.store.update(data, 'ke', { name: '老克改名', duty: '', model: 'ocgo/x' });
  ok('改名不换脸', (await faces()).ke === f0.ke);
  A.store.update(data, 'ke', { name: '老克', duty: '老克的职责', model: 'ocgo/x' });
  fs.renameSync(path.join(data, 'bots', 'lead'), path.join(root, 'lead-away'));
  const f1 = await faces();
  ok('少了一个 bot，别的不换脸', ['ke', 'write', 'nomodel', 'far'].every(id => f1[id] === f0[id]));
  fs.renameSync(path.join(root, 'lead-away'), path.join(data, 'bots', 'lead'));
  for (let i = 0; i < 2; i++) addBot(`extra${i}`, `多的${i}`);
  const f2 = await faces();
  ok('七个 bot：六张都用上再循环', new Set(Object.values(f2)).size === 6 && Object.values(f2).every(n => n >= 0 && n < 6));
  ok('新来的不挤掉老的脸', Object.keys(f0).every(id => f2[id] === f0[id]));
  for (let i = 0; i < 2; i++) fs.rmSync(path.join(data, 'bots', `extra${i}`), { recursive: true });
  fs.writeFileSync(path.join(userData, 'team-faces.json'), 'null');
  ok('记脸的文件坏了也照常', Object.keys(await faces()).length === 5);
}

async function todoTests() {
  const free = newWork('没人做的'), yours = newWork('等你的'), done = newWork('做完的'), mine = newWork('本机在跑的'), ask = newWork('本机在问的'), far = newWork('别台在做的'), name = newWork('等一个本机 bot 的旧字');
  P.done(data, 'p1', done, {});
  P.log(data, 'p1', yours, { who: '老克', kind: '交回', text: 'x' }, { waiting: '你' });
  P.log(data, 'p1', far, { who: '剪辑', kind: '备注', text: 'x' }, { waiting: '剪辑' });
  { const x = (await A.ipc('works:all', 'p1')).find(y => y.id === far).on; ok('写着等剪辑、可是剪辑手上没这件活：标出来没人在做', x.idle && !x.list.length, JSON.stringify(x)); }
  P.log(data, 'p1', name, { who: '老克', kind: '备注', text: 'x' }, { waiting: '老克' });
  setRuns('write', [{ id: 'm1', status: 'running', title: 'x', work: { project: 'p1', id: mine } }, { id: 'm2', status: 'ask', title: 'x', work: { project: 'p1', id: ask } }]);
  { const all = await A.ipc('works:all', 'p1'), st = id => all.find(y => y.id === id).on.list[0]?.state; ok('本机：在做、停下来问，分得开', st(mine) === 'running' && st(ask) === 'ask', JSON.stringify([st(mine), st(ask)])); }
  setRuns('write', [{ id: 'm1', status: 'running', title: 'x', off: Date.now() + 3600e3, work: { project: 'p1', id: mine } }, { id: 'm2', status: 'ask', title: 'x', work: { project: 'p1', id: ask } }]);
  ok('免费额度用完在等恢复：不写成在做', (await A.ipc('works:all', 'p1')).find(y => y.id === mine).on.list[0].state === 'rest');
  const ids = await todoIds();
  ok('右栏有没人做的', ids.includes(free));
  ok('等你的也在', ids.includes(yours));
  ok('做完的不在', !ids.includes(done));
  ok('本机有运行在跑的不在', !ids.includes(mine));
  ok('本机有运行停在问题上的不在', !ids.includes(ask));
  ok('写着在等别台 bot 的不在', !ids.includes(far));
  ok('等的是本机 bot 但本机没有它的运行：在', ids.includes(name));
  const open = A.nowData().open.map(w => w.id);
  ok('右栏是「现在」页那份的子集、顺序一致', JSON.stringify(ids) === JSON.stringify(open.filter(id => ids.includes(id))));
  ok('纸条上有项目名', (await get()).todos.find(t => t.id === free).project === '游戏');
  setRuns('write', [{ id: 'm1', status: 'failed', title: 'x', work: { project: 'p1', id: mine }, seen: true }]);
  ok('那次运行结束了，事就回到右栏', (await todoIds()).includes(mine));
  setRuns('write', []);
}

async function localTests() {
  let release;
  script['老克'] = () => new Promise(r => { release = () => r('修好了'); });
  const w = newWork('查手柄震动不停');
  const nWorks = P.works(data, 'p1').length;
  const r = await assign('ke', w);
  await until(() => release, '老克开跑');
  let run = runsOf('ke').find(x => x.id === r.id);
  ok('成功：在那个 bot 名下开了一次运行、挂在这件事上', r.status === 'running' && run.work.id === w && run.status === 'running');
  ok('成功：运行不带 via、不带 from', !('via' in run) && !('from' in run));
  ok('成功：事里一条「派活」，派的人是你，等的是它', events(w).filter(e => e.kind === '派活').length === 1 && events(w).at(-1).who === '你' && events(w).at(-1).ref.run === r.id && workOf(w).waiting === '老克');
  ok('成功：没有另开一件事', P.works(data, 'p1').length === nWorks);
  ok('成功：发给它的话里有事的标题和编号', prompts.at(-1).text.includes('查手柄震动不停') && prompts.at(-1).text.includes(w));
  ok('成功：这件事从右栏消失', !(await todoIds()).includes(w));
  let n = events(w).length, runs = runsOf('write').length;
  let msg = await errOf(() => assign('write', w));
  ok('已派出：再拖给别人被拒', msg === '这件事已经有人在做了', msg);
  ok('已派出：被拒的不留派活记录、不留运行', events(w).length === n && runsOf('write').length === runs);
  const other = newWork('另一件');
  n = events(other).length;
  msg = await errOf(() => assign('ke', other));
  ok('忙：拖给正在跑的 bot 被拒', /「老克」正在跑别的活/.test(msg) && !msg.includes('tasks'), msg);
  ok('忙：没有派活记录，事还在右栏', events(other).length === n && !workOf(other).waiting && (await todoIds()).includes(other));
  msg = await errOf(() => assign('nomodel', other));
  ok('模型跑不了：被拒', msg === '这台电脑跑不了 nope', msg);
  ok('模型跑不了：没有派活记录、没有运行', events(other).length === n && !runsOf('nomodel').length);
  release();
  await idle();
  delete script['老克'];
  run = runsOf('ke').find(x => x.id === r.id);
  const item = A.inboxItems().find(x => x.id === r.id);
  ok('做完：收件箱里一条未读结果，算你的待处理', run.status === 'done' && item && !item.seen && !item.via && needsMe(item) && item.text === '修好了');
  ok('做完：交回记在事里，接下来等你', events(w).some(e => e.kind === '交回' && e.who === '老克') && workOf(w).waiting === '你');
  ok('做完：弹了通知', notes.some(x => x.title === '老克'));
  ok('做完：事回到右栏，可以再派', (await todoIds()).includes(w));

  script['写手'] = async ({ hooks }) => { hooks.ask('公告发中文还是英文？', ['中文', '英文']); return '先问一下'; };
  const q = newWork('写更新公告');
  const qr = await assign('write', q);
  await idle();
  const ask = A.inboxItems().find(x => x.id === qr.id);
  ok('问回来：收件箱里有这一问，没有 via，算你的待处理', ask?.status === 'ask' && ask.question === '公告发中文还是英文？' && !ask.via && needsMe(ask));
  ok('问回来：证上是等你，事等你', (await card('写手')).state === 'waiting' && workOf(q).waiting === '你');
  ok('问着的事不在右栏，也拖不动', !(await todoIds()).includes(q) && (await errOf(() => assign('ke', q))) === '这件事已经有人在做了');
  delete script['写手'];
  setRuns('write', []);

  msg = await errOf(() => assign('ke', 'not-a-work'));
  ok('编号不存在的事：被拒', /没有这件事/.test(msg), msg);
  msg = await errOf(() => assign('ke', { id: w }));
  ok('事的编号不是字符串：被拒', /没有这件事/.test(msg), msg);
  msg = await errOf(() => assign('../../x', other));
  ok('bot 编号不合法：被拒', /没有这个 bot/.test(msg), msg);
  const fin = newWork('已经完了');
  P.done(data, 'p1', fin, {});
  n = events(fin).length;
  msg = await errOf(() => assign('ke', fin));
  ok('已完成：被拒，不留记录', msg === '这件事已经完成了' && events(fin).length === n, msg);
}

async function twiceTests() {
  let w = newWork('连拖两次');
  let res = await Promise.allSettled([assign('ke', w), assign('ke', w)]);
  ok('重复拖（同一个 bot）：只成一次', res.filter(x => x.status === 'fulfilled').length === 1);
  ok('重复拖（同一个 bot）：只有一条派活', events(w).filter(e => e.kind === '派活').length === 1);
  await idle();
  w = newWork('拖给两个人');
  res = await Promise.allSettled([assign('ke', w), assign('write', w)]);
  ok('重复拖（两个 bot）：只成一次、只有一条派活', res.filter(x => x.status === 'fulfilled').length === 1 && events(w).filter(e => e.kind === '派活').length === 1);
  await idle();
}

async function leadTests() {
  const w = newWork('接一个大需求'), nWorks = P.works(data, 'p1').length;
  await assign('lead', w);
  await idle();
  const p = prompts.filter(x => x.bot === '主管').at(-1).text;
  ok('派给主管：带 leadOpenedNote', p.endsWith(P.leadOpenedNote(w, '游戏')), p);
  ok('派给主管：没有开第二件事', P.works(data, 'p1').length === nWorks);
  ok('派给别的 bot：不带 leadOpenedNote', !prompts.filter(x => x.bot === '老克').some(x => x.text.includes('不要再 work_start')));
}

async function stopTests() {
  script['老克'] = async ({ aborted }) => aborted;
  const w = newWork('跑很久');
  const r = await assign('ke', w);
  await until(() => prompts.at(-1).text.includes('跑很久'), '开跑');
  const c = await card('老克');
  ok('停：翻面第一行带这次运行的「停」', c.recent[0].stop === r.id);
  await A.ipc('task:stop', c.recent[0].stop);
  await idle();
  ok('停：走现有 task:stop，运行收成 failed', runsOf('ke').find(x => x.id === r.id).text === '被停下了');
  delete script['老克'];
  setRuns('ke', []);
}

async function mcpTests() {
  const w = newWork('外部派的');
  const r = await A.mcpApi.send({ bot: '老克', task: '看一眼', from: 'Claude Code', work: w });
  await idle();
  const run = runsOf('ke').find(x => x.id === r.id);
  ok('task_send 仍然带 via、标题仍是「来自谁：」', run.via === 'Claude Code' && run.title === '来自Claude Code：看一眼' && events(w).some(e => e.kind === '派活' && e.who === 'Claude Code'));
  A.active.set('ke', 'x');
  ok('task_send 忙时的话不变', (await errOf(() => A.mcpApi.send({ bot: '老克', task: 'x', from: 'c', work: w }))) === '「老克」正在跑别的活，等它做完（tasks 能看到）');
  A.active.delete('ke');
}

async function remoteTests() {
  A.syncState.at = new Date().toISOString();
  ok('那台刚登记过：空闲', (await card('剪辑')).state === 'idle');
  regFar({ lastSeen: new Date(Date.now() - 2 * 3600000).toISOString() });
  ok('那台两小时没登记：不在线', (await card('剪辑')).state === 'offline');
  A.syncState.at = new Date(Date.now() - 2 * 3600000 + 60000).toISOString();
  ok('是这台两小时没同步成：不算那台不在线', (await card('剪辑')).state === 'idle');
  regFar({ lastSeen: new Date(Date.now() + 86400000).toISOString() });
  ok('那台的钟快一天：不算不在线', (await card('剪辑')).state === 'idle');
  regFar({ lastSeen: undefined });
  ok('登记里没有 lastSeen：不在线', (await card('剪辑')).state === 'offline');
  A.syncState.at = new Date().toISOString();
  regFar({ lastSeen: new Date(Date.now() - 2 * 3600000).toISOString() });
  ok('别台的 bot：今天花费和做完几件不给数', (await card('剪辑')).today === null);

  // 那台一直不在线：照样排得进队，翻面上有撤回
  const w = newWork('剪一条预告');
  let r = await assign('far', w);
  await A.settle();
  let job = A.jobs.read(data, r.id);
  ok('别台：写成一张单，挂在这件事上', r.status === 'queued' && r.device === 'ZimaPC' && job.work.id === w && job.to.bot === 'far');
  ok('别台：单上 via 为空、from.run 为空、派的人是你', job.via === null && job.from.run === '' && job.from.name === '你');
  ok('别台：事里一条「派活」，等的是 剪辑@ZimaPC', events(w).filter(e => e.kind === '派活' && e.who === '你' && e.ref.job === r.id).length === 1 && workOf(w).waiting === '剪辑@ZimaPC');
  let c = await card('剪辑');
  ok('别台离线且排着：证上不在线，翻面第一行是排队 + 撤回', c.state === 'offline' && c.recent[0].kind === 'wait' && c.recent[0].job === r.id && c.recent[0].action === 'withdraw', JSON.stringify(c));
  const on = async id => (await A.ipc('works:all', 'p1')).find(x => x.id === id).on;
  let o = await on(w);
  ok('别台离线且排着：人那一行和事那一行都写「还没接，那台没开」', c.doing.length === 1 && c.doing[0].state === 'queued' && c.doing[0].off && c.doing[0].title === '剪一条预告' && o.list[0].name === '剪辑' && o.list[0].state === 'queued' && o.list[0].off && !o.idle, JSON.stringify([c.doing, o]));
  ok('别台离线且排着：「现在」页也有这张、也能撤回', A.nowData().away.some(j => j.id === r.id && j.action === 'withdraw'));
  ok('别台离线且排着：事不在右栏', !(await todoIds()).includes(w));
  let n = events(w).length;
  let msg = await errOf(() => assign('far', w));
  ok('别台：连着拖第二次被拒，只有一张单', msg === '这件事已经有人在做了' && jobIds().length === 1 && events(w).length === n, msg);
  msg = await errOf(() => assign('ke', w));
  ok('别台：排着的时候拖给本机 bot 也被拒', msg === '这件事已经有人在做了', msg);
  await A.ipc('jobs:act', r.id, 'withdraw');
  await A.settle();
  ok('撤回：走现有 jobs:act，单收成 withdrawn', A.jobs.statusOf(data, r.id) === 'withdrawn');
  ok('撤回：事回到右栏，收件箱里不多一条结果', (await todoIds()).includes(w) && !A.inboxItems().some(x => x.id === `job:${r.id}:end`));

  // 那台做完
  regFar();
  r = await assign('far', w);
  await A.settle();
  job = A.jobs.read(data, r.id);
  const promptText = (() => {
    const src = fs.readFileSync(path.join(SRC, 'jobs.js'), 'utf8') + '\n;module.exports.__promptFor = promptFor;';
    const mod = { exports: {} };
    vm.compileFunction(src, ['require', 'module', 'exports'])(Module.createRequire(path.join(SRC, 'jobs.js')), mod, mod.exports);
    return mod.exports.__promptFor;
  })();
  ok('别台：那台发给 bot 的话不说「同事你」', promptText(job, 'out', true).startsWith('用户把这件事派给你：剪一条预告'));
  ok('别台：外部 agent 派的那句话不变', promptText({ ...job, via: 'x', from: { ...job.from, name: 'x' } }, 'out', true).startsWith('同事「x」从另一台电脑请你帮忙：'));
  const began = Date.now() - 180e3;
  farState(r.id, { state: 'running', runId: began.toString(36) + 'abcd', beat: true });
  c = await card('剪辑'); o = await on(w);
  ok('那台在做：写在做哪件、从那台开跑的时刻算', c.doing[0].state === 'running' && !c.doing[0].off && c.doing[0].at === began && c.doing[0].work === w && o.list[0].state === 'running', JSON.stringify([c.doing, o]));
  farState(r.id, { state: 'running', runId: 'x1', beat: true });
  ok('运行编号看不出时刻：从派活的时候算', (await on(w)).list[0].at === Date.parse(job.createdAt));
  c = await card('剪辑');
  ok('那台在跑：干活中，翻面上是「停」', c.state === 'working' && c.recent[0].kind === 'run' && c.recent[0].action === 'stop', JSON.stringify(c));

  // 那台问
  farState(r.id, { state: 'ask', runId: 'x1', ask: { n: 1, question: '用哪首配乐？', options: ['A', 'B'] } });
  let q = A.inboxItems().find(x => x.id === `job:${r.id}:1`);
  ok('那台问：收件箱里能答，没有 via，算你的待处理', q?.status === 'ask' && q.question === '用哪首配乐？' && !q.via && needsMe(q));
  ok('那台问：证上是等你', (await card('剪辑')).state === 'waiting');
  const before = A.pendingCount();
  farState(r.id, { state: 'done', runId: 'x1', usage: { input: 10, output: 5, cost: 0.75 } }, '剪好了，30 秒版\n\n第二行的细节\n');
  notes.length = 0;
  await A.pollJobs();
  await A.settle();
  let end = A.inboxItems().find(x => x.id === `job:${r.id}:end`);
  ok('那台做完：收件箱里一条未读结果，带全文', end?.status === 'done' && !end.seen && needsMe(end) && end.text.includes('第二行的细节') && end.botName === '剪辑@ZimaPC', JSON.stringify(end));
  ok('那台做完：结果指着这件事', end.work?.id === w && end.work.projectName === '游戏');
  ok('那台做完：算进待处理数（问题那条换成结果这条）', A.pendingCount() === before, `${before} → ${A.pendingCount()}`);
  ok('那台做完：事里有交回，等你，「现在」页看得到', events(w).some(e => e.id === `job-${r.id}` && e.status === 'done') && A.nowData().open.find(x => x.id === w)?.waiting === '你');
  ok('那台做完：弹了一次通知', notes.filter(x => x.title === '剪辑@ZimaPC').length === 1, JSON.stringify(notes));
  await A.pollJobs();
  await A.settle();
  ok('那台做完：再看一遍队列不重复弹', notes.filter(x => x.title === '剪辑@ZimaPC').length === 1);
  c = await card('剪辑');
  ok('别台的最近几件带那张单的花费', c.recent.find(x => x.key === r.id).cost === 0.75);
  await A.ipc('inbox:seen', '', `job:${r.id}:end`);
  end = A.inboxItems().find(x => x.id === `job:${r.id}:end`);
  ok('点了知道了：不再是待处理', end.seen && !needsMe(end) && A.pendingCount() === before - 1);

  // 那台出错
  r = await assign('far', w);
  await A.settle();
  farState(r.id, { state: 'failed', runId: 'x2' }, '那台跑不了这个模型\n');
  await A.pollJobs();
  await A.settle();
  end = A.inboxItems().find(x => x.id === `job:${r.id}:end`);
  ok('那台出错：收件箱里一条未读的出错', end?.status === 'failed' && !end.seen && end.text.includes('跑不了这个模型'));
  ok('那台出错：证上是出错', (await card('剪辑')).state === 'error');

  // 外部 agent 派到别台的不进这一类
  const ext = await A.mcpApi.send({ bot: '剪辑', task: '外部的', from: 'Claude Code', work: w });
  await A.settle();
  farState(ext.id, { state: 'done', runId: 'x3' }, '外部的做完了\n');
  await A.pollJobs();
  await A.settle();
  ok('外部 agent 派到别台做完：不进你的收件箱', !A.inboxItems().some(x => x.id === `job:${ext.id}:end`));

  // 派不出去的：不留半条
  const w2 = newWork('派不出去'), n2 = events(w2).length, jobs0 = jobIds().length;
  regFar({ jobs: undefined });
  msg = await errOf(() => assign('far', w2));
  ok('那台的 Mass 不会接单：被拒，没有单、没有派活记录', /更新到最新版/.test(msg) && jobIds().length === jobs0 && events(w2).length === n2, msg);
  regFar();
  setSync(false);
  msg = await errOf(() => assign('far', w2));
  ok('这台没开同步：被拒，没有单、没有派活记录', /先在设置里填同步仓库/.test(msg) && jobIds().length === jobs0 && events(w2).length === n2, msg);
  ok('这台没开同步：别台的 bot 显示不在线', (await card('剪辑')).state === 'offline');
  setSync(true);
}

function staticTests() {
  const pkg = read(path.join(SRC, '..', 'package.json')), files = pkg.build.files;
  ok('打包带 assets/team 和署名', files.includes('assets/team/**/*') && files.includes('assets/CREDITS.md'));
  ok('开发用的原型删干净了', !fs.existsSync(path.join(SRC, 'dev')) && !files.some(f => f.includes('src/dev')));
  // 办公室一屏放下：几种窗口、几种人数，都不超出；放大倍率按物理像素取整
  const Seats = require(path.join(SRC, 'teamseats.js'));
  const fits = [[760, 644, 1.5, 6], [1060, 864, 1.5, 6], [1400, 1000, 1, 3], [760, 644, 1.5, 8], [1200, 800, 2, 1], [1060, 864, 1, 16]].every(([w, h, dpr, n]) => {
    const f = Seats.fit(w, h, dpr, n), rows = Math.ceil(n / f.cols);
    return Number.isInteger(f.k) && f.s === f.k / dpr && f.cols * 52 * f.s <= w && Seats.tall(rows, f.s) <= h;
  });
  ok('办公室：常见窗口和人数下宽高都放得下', fits);
  const one = Seats.fit(1600, 1000, 1, 1);
  ok('办公室：只有一个人也不放得过大', one.s <= 8);
  ok('办公室：小窗口人又多，宁可超出也不缩到字看不清', Seats.fit(700, 520, 1, 12).s >= 2.75);
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  ok('CSP 没放宽', html.includes(`content="default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:"`));
  ok('团队入口在「现在」下面', /id="inbox-link"[^\n]*\n\s*<button id="team-link"/.test(html));
  ok('页面是正式载入的', html.includes('<script src="team.js">') && html.includes('href="team.css"'));
  const js = fs.readFileSync(path.join(SRC, 'team.js'), 'utf8');
  ok('team.js 不写内联 style 属性', !/style\s*=|setAttribute\(\s*['"]style/.test(js));
  for (let i = 1; i <= 6; i++) ok(`头像 ${i} 在`, fs.existsSync(path.join(SRC, '..', 'assets', 'team', 'a', `avatar-${i}.svg`)));
  const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const runBody = app.slice(app.indexOf('function runBody(r)'), app.indexOf('// 派到别台的活能点的操作'));
  const body = new Function('traceCache', 'traceKey', 'traceHtml', 'esc', 'md', 'ico', `${runBody}\nreturn runBody;`)(new Map(), () => '', () => '', String, String, () => '');
  ok('别台交回的结果卡片上没有回复框', !body({ id: 'job:abc12345:end', status: 'done', text: 'x' }).includes('class="reply"'));
  ok('别台问的问题卡片上还有回复框', body({ id: 'job:abc12345:1', status: 'ask', question: 'x' }).includes('class="reply"'));
}

(async () => {
  try {
    staticTests();
    await dataTests();
    await faceTests();
    await todoTests();
    await localTests();
    await twiceTests();
    await leadTests();
    await stopTests();
    await mcpTests();
    await remoteTests();
  } catch (e) {
    console.error(e);
    fail++;
  }
  await A.settle().catch(() => {});
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('临时目录没删掉', root, e.message); }
  console.log(fail ? `\n${fail} 条没过` : '\n全部通过');
  process.exit(fail ? 1 : 0);
})();
