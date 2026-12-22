// node scripts/hr-test.cjs
// 「人事部」：一起换模型、换电脑、停用 / 复工、复制、离职。加载真的 src/main.js（electron 和引擎是假的），走真的 IPC 处理函数。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const SRC = path.join(__dirname, '..', 'src'), MAIN = path.join(SRC, 'main.js');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
async function until(cond, what, ms = 20000) { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(30); } }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-hr-test-'));
const ME = { id: 'aaaa1111', name: 'Mass-PC' }, FAR = { id: 'bbbb2222', name: 'ZimaPC' };
const data = path.join(root, 'data'), userData = path.join(root, 'ud');
json(path.join(userData, 'settings.json'), { dataDir: data, screenshot: false });
json(path.join(userData, 'device.json'), ME);
json(path.join(data, 'devices', `${FAR.id}.json`), { id: FAR.id, name: FAR.name, jobs: 2, models: ['ocgo/x', 'ocgo/y'], lastSeen: new Date().toISOString() });
let n = 0;
const file = (id, name) => path.join(data, 'bots', id, name);
const addBot = (id, name, on = ME, extra = {}) => {
  json(file(id, 'bot.json'), { id, name, duty: `${name}的职责`, workdir: '', model: 'ocgo/x', allow: [], createdAt: new Date(Date.UTC(2026, 10, 1, 0, ++n)).toISOString(), ...extra });
  json(file(id, 'place.json'), { device: on.id, name: on.name });
  fs.writeFileSync(file(id, 'MEMORY.md'), '');
};
addBot('lead', '主管', ME, { lead: true });
addBot('ke', '老克', ME, { 将来的字段: 1 });
addBot('write', '写手');
addBot('far', '剪辑', FAR);

const prompts = [], opened = [];
let hold = null;
const fakeEngine = {
  runnableModels: () => ['ocgo/x', 'ocgo/y'], knownModels: () => ['ocgo/x', 'ocgo/y'], modelEfforts: () => ({ 'ocgo/y': ['low', 'high'] }), readMessages: () => [], ask: async () => '{}',
  open: async (bot, opts) => {
    opened.push(bot);
    const s = { isStreaming: false, sessionFile: opts.sessionFile || path.join(userData, `s${++n}.jsonl`), messages: [], usage: { input: 1, output: 1, cost: 0 },
      prompt: async text => { s.isStreaming = true; prompts.push(bot.name); fs.appendFileSync(s.sessionFile, JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n'); if (hold) await hold; s.isStreaming = false; s.messages.push({ role: 'assistant', content: [{ type: 'text', text: '做完了' }] }); },
      abort() {}, dispose() {}, subscribe: () => () => {} };
    return s;
  },
};
const handlers = {};
const electron = {
  app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
  ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, safeStorage: { isEncryptionAvailable: () => false },
  Notification: class { static isSupported() { return true; } on() {} show() {} },
  BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
};
const req = Module.createRequire(MAIN), mod = { exports: {} };
vm.compileFunction(fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, store, place, active, mcpApi, tick, colleaguesText, needHand, openChat, delegation, chain: () => syncChain };',
  ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
  id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, { env: { MASS_DEV_NOTIFY: '1' }, argv: [], platform: process.platform, pid: process.pid }, { log() {}, error() {} });
const A = mod.exports;
A.place.setup({ ...ME, sync: () => false });
A.setEngine(fakeEngine);
const ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
const bot = id => A.store.get(data, id);
const seat = async id => (await ipc('team:get')).bots.find(b => b.id === id);
const jobsNow = () => (fs.existsSync(path.join(data, 'jobs')) ? fs.readdirSync(path.join(data, 'jobs')).length : 0);

async function main() {
  // ---- 换模型、换电脑
  let r = await ipc('bots:patch', ['ke', 'far'], { model: 'ocgo/y' });
  ok('一起换模型，绑在别台的也换', r.done === 2 && !r.failed.length && bot('ke').model === 'ocgo/y' && bot('far').model === 'ocgo/y');
  ok('换模型只动模型，不认识的字段还在', read(file('ke', 'bot.json')).将来的字段 === 1 && bot('ke').duty === '老克的职责');
  ok('换模型在记忆里记一笔', /模型从 ocgo\/x 换成 ocgo\/y/.test(fs.readFileSync(file('ke', 'MEMORY.md'), 'utf8')));
  await ipc('bots:patch', ['ke', 'far'], { model: 'ocgo/y', effort: 'high' });
  ok('一起选思考强度', bot('ke').effort === 'high' && bot('far').effort === 'high');
  ok('模型没有的强度不给选', /思考强度/.test((await ipc('bots:patch', ['write'], { effort: 'high' })).failed[0]) && !bot('write').effort);
  await ipc('bots:patch', ['far'], { model: 'ocgo/x' });
  ok('换到没有这档强度的模型：回到默认', !bot('far').effort);
  await ipc('bots:patch', ['ke'], { effort: '' });
  ok('强度调回默认', !bot('ke').effort && bot('ke').model === 'ocgo/y');
  ok('没有的模型不给换', /没有这个模型/.test(await errOf(() => ipc('bots:patch', ['ke'], { model: 'ocgo/nope' }))));
  r = await ipc('bots:patch', ['write', '没这个人'], { device: FAR.id });
  ok('换电脑：成的照换，找不到的单独说', r.done === 1 && r.failed.length === 1 && bot('write').device === FAR.id);
  await ipc('bots:patch', ['write'], { device: ME.id });
  ok('换回来', bot('write').here);
  r = await ipc('bots:patch', ['write'], { device: 'zzzz9999' });
  ok('没登记过的电脑不给换', r.done === 0 && r.failed.length === 1 && bot('write').here);

  // ---- 停用
  const past = new Date(Date.now() - 3 * 864e5).toISOString();
  json(file('ke', 'schedules.json'), [{ id: 's1', every: 'day', at: '00:00', task: '每天看一眼', createdAt: past, lastRun: past }]);
  r = await ipc('bots:patch', ['lead', 'ke', 'far'], { paused: true });
  ok('主管不能停用，别人照停', r.done === 2 && r.failed.length === 1 && /主管/.test(r.failed[0]) && bot('ke').paused && bot('far').paused && !bot('lead').paused);
  ok('花名册和工位上是「停用」', (await seat('ke')).state === 'paused' && (await seat('far')).state === 'paused');
  ok('跟他说话：拦住，说清楚', /停用/.test(await errOf(() => ipc('chat:send', 'ke', '在吗'))));
  ok('把事拖给他：拦住', /停用/.test(await errOf(() => ipc('team:assign', 'ke', 'x'))) || /停用/.test((await seat('ke')).deny));
  const before = jobsNow();
  let e = await errOf(async () => A.mcpApi.send({ bot: '剪辑', text: '剪一条' }));
  ok('绑在别台的停用了，单子也不排过去', !!e && jobsNow() === before, e);
  ok('同事名单和对外名单里没有他', !A.colleaguesText('lead').includes('老克') && !A.mcpApi.bots().some(b => b.name === '老克') && A.mcpApi.bots().some(b => b.name === '写手'));
  A.tick(); await sleep(300);
  ok('停用期间定时不跑', !prompts.includes('老克') && !A.active.size);
  const b = bot('ke');
  await ipc('bots:update', 'ke', { name: '老克', duty: '改了职责', model: 'ocgo/y', allow: [], workdir: '', device: ME.id });
  ok('停用的人照样能改卡片，存完还是停用', bot('ke').paused && bot('ke').duty === '改了职责');
  ok('停用的不能设成主管', /复工/.test(await errOf(() => ipc('bots:update', 'ke', { name: '老克', duty: b.duty, model: b.model, allow: [], workdir: '', device: ME.id, lead: true }))));

  // ---- 复工
  await ipc('bots:patch', ['ke', 'far'], { paused: false });
  ok('复工：标记拿掉', !bot('ke').paused && !('paused' in read(file('ke', 'bot.json'))) && (await seat('ke')).state !== 'paused');
  A.tick(); await sleep(300);
  ok('错过的定时不补跑', !prompts.includes('老克') && !A.active.size);

  // ---- 正在干活的
  let free; hold = new Promise(res => { free = res; });
  await ipc('chat:send', 'write', '干点活');
  await until(() => prompts.includes('写手'), '写手开工');
  r = await ipc('bots:patch', ['write'], { paused: true });
  ok('正在干活：不能停用', !r.done && /正在干活/.test(r.failed[0]) && !bot('write').paused);
  ok('正在干活：不能换电脑', /正在干活/.test((await ipc('bots:patch', ['write'], { device: FAR.id })).failed[0]));
  ok('正在干活：不能离职', /正在干活/.test(await errOf(() => ipc('bots:remove', 'write'))));
  free(); hold = null;
  await until(() => !A.active.size, '写手做完');
  await sleep(200);

  // ---- 复制、离职
  const c = await ipc('bots:copy', 'ke'), c2 = await ipc('bots:copy', 'ke');
  ok('复制：名字不重，设置一样', c.name === '老克 2' && c2.name === '老克 3' && c.model === 'ocgo/y' && c.duty === bot('ke').duty && c.device === ME.id);
  ok('复制：记忆、定时不带', fs.readFileSync(file(c.id, 'MEMORY.md'), 'utf8') === '' && !fs.existsSync(file(c.id, 'schedules.json')));
  const l = await ipc('bots:copy', 'lead');
  ok('复制主管：不会多出一个主管', !l.lead && A.store.list(data).filter(x => x.lead).length === 1);
  await ipc('bots:remove', c.id);
  ok('离职：进回收站', !fs.existsSync(file(c.id, 'bot.json')) && fs.readdirSync(path.join(data, '回收站', 'bots')).length === 1);

  // ---- 岗位
  require('../src/posts').ensure(data);   // 真的是启动时摆的
  ok('启动就摆好固定房间的岗位', ['code', 'art', 'plan', 'test', 'editorial', 'publishing'].every(r => require('../src/posts').list(data).some(p => p.room === r)));
  await ipc('posts:save', { project: 'Mass', name: '程序', job: 'coder' });   // 项目自己加的岗：只做这个项目
  const list = await ipc('posts:list'), mass = list.find(p => p.label === 'Mass 程序');
  await ipc('posts:assign', mass.id, 'ke');
  ok('安排上岗：花名册和楼里都认', (await ipc('bots:list')).find(b => b.id === 'ke').post.label === 'Mass 程序' && (await seat('ke')).post === mass.id);
  ok('主管不上项目的岗', /主管/.test(await errOf(() => ipc('posts:assign', mass.id, 'lead'))));
  const sol = await ipc('projects:save', { name: 'SOL', dirs: [] });
  ok('别的项目的活派不给他', /Mass 程序.*不接 SOL.*程序室/.test(await errOf(async () => A.mcpApi.send({ bot: '老克', task: '改点东西', project: 'SOL', from: '测试' }))));
  ok('主管看得到缺人的岗位', /缺人的岗位.*编辑部 主笔/.test(A.colleaguesText('lead')) && !/缺人的岗位/.test(A.colleaguesText('ke')));
  await ipc('posts:assign', mass.id, '');
  ok('下岗', !(await ipc('bots:list')).find(b => b.id === 'ke').post);

  // ---- 程序室：哪个项目都接，但要写明是哪个；同一份代码一次一个人
  addBot('p1', '小主', ME); addBot('p2', '小程', ME);
  const one = fs.mkdtempSync(path.join(root, 'sol-')), solo = await ipc('projects:save', { id: sol.id, name: 'SOL', dirs: [one] }), other = await ipc('projects:save', { name: '另一个', dirs: [] });
  await ipc('posts:assign', 'code-lead', 'p1'); await ipc('posts:assign', 'code-coder', 'p2');
  ok('主管派活没说项目：退回去问', /写明是哪个/.test(await errOf(async () => A.mcpApi.send({ bot: '小主', task: '改一下', from: '测试' }))));
  ok('同事派活没挂事：退回去问', /写明是哪个项目/.test(await errOf(async () => A.needHand(bot('p1'), ''))));
  let go; hold = new Promise(res => { go = res; }); opened.length = 0;
  await A.mcpApi.send({ bot: '小主', task: '改一下', project: 'SOL', from: '测试' });
  await new Promise(res => setTimeout(res, 50));
  ok('干活时带上项目的文件夹', opened[0]?.roots.includes(one) && opened[0].post.atName === 'SOL', JSON.stringify(opened[0]?.roots));
  ok('同一个项目：第二个程序要等', /小主.*正在改/.test(await errOf(async () => A.mcpApi.send({ bot: '小程', task: '也改一下', project: 'SOL', from: '测试' }))) && /正在改/.test(await errOf(async () => A.needHand(bot('p2'), solo.id))));
  ok('别的项目照接', !(await errOf(async () => A.needHand(bot('p2'), other.id))));
  go(); hold = null; await new Promise(res => setTimeout(res, 50));
  await A.openChat('p2', false, 'SOL 怎么测'); await A.openChat('p2', false, '另一个怎么测');
  ok('聊天换了项目：换成那个项目的，前一个的文件夹收回', opened.at(-2).roots.includes(one) && opened.at(-1).post.atName === '另一个' && !opened.at(-1).roots.includes(one));
  await ipc('posts:assign', 'code-lead', ''); await ipc('posts:assign', 'code-coder', '');

  // ---- 页面
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8'), js = fs.readFileSync(path.join(SRC, 'hr.js'), 'utf8');
  ok('页面载入了人事部', html.includes('<script src="hr.js">') && html.includes('<section id="hr" hidden>') && html.includes('id="hr-link"'));
  ok('hr.js 不写内联 style 属性', !/style\s*=|setAttribute\(\s*['"]style/.test(js));
  ok('房间底图在', fs.existsSync(path.join(SRC, '..', 'assets', 'building', 'hd', 'hr_half.png')));
}
main().catch(e => { console.error(e); fail++; }).then(async () => {
  await Promise.resolve(A.chain()).catch(() => {});
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error('临时目录没删掉', root, e.message); }
  console.log(fail ? `\n${fail} 条没过` : '\n全部通过');
  process.exit(fail ? 1 : 0);
});
