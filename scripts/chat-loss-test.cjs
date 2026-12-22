// node scripts/chat-loss-test.cjs
// 对话丢失：跑着的时候排队问的话、正在出的回复，重开对话快照不能丢；「每台电脑」的 thread 每条回复各记一行、不等整轮结束。
// 加载真的 src/main.js（electron、引擎是假的，IPC 和聊天流程是真的）。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const SRC = path.join(__dirname, '..', 'src'), MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
async function until(cond, what, ms = 5000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(10); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-chat-loss-test-'));
const userData = path.join(root, 'ud'), data = path.join(root, 'data');
const ME = { id: 'me1', name: 'ZimaPC' };
json(path.join(userData, 'device.json'), ME);
json(path.join(userData, 'settings.json'), { dataDir: data });
json(path.join(userData, 'keys.json'), {});
json(path.join(data, 'bots', 'boss', 'bot.json'), { id: 'boss', name: '每台电脑', duty: '主管', workdir: '', model: 'ocgo/x', allow: [], createdAt: '2026-11-01T00:00:00.000Z' });
json(path.join(data, 'bots', 'boss', 'place.json'), { device: '*', name: '每台电脑' });

let onPrompt = async () => {};
const opened = [];
const engine = {
  runnableModels: () => ['ocgo/x'],
  readMessages: () => [], ask: async () => '{}',
  open: async () => {
    let listener = () => {};
    const S = {
      messages: [], isStreaming: false, queue: [], disposed: false,
      state: { streamingMessage: undefined },
      sessionFile: path.join(root, 'sessions', `s${opened.length + 1}.jsonl`),
    };
    S.subscribe = fn => { listener = fn; return () => { if (listener === fn) listener = () => {}; }; };
    S.emit = e => listener(e);
    S.steer = async text => { S.queue.push(text); };   // 干活时说的话当场插进去
    S.abort = async () => {};
    S.dispose = () => { S.disposed = true; };
    S.getSteeringMessages = () => [...S.queue];
    S.getFollowUpMessages = () => [];
    S.prompt = text => {
      S.isStreaming = true;
      return (async () => {
        try { await onPrompt(S, text); }
        finally { S.isStreaming = false; S.emit({ type: 'agent_settled' }); }
      })();
    };
    opened.push(S);
    return S;
  },
};

function boot() {
  const handlers = {}, events = [];
  const win = { isDestroyed: () => false, show() {}, focus() {}, setOpacity() {}, webContents: { send: (ch, e) => { if (ch === 'chat:event') events.push(e); } } };
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: class { static isSupported() { return false; } on() {} show() {} },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, setWin: w => { win = w; }, place, chats, running, active };';
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC,
    { env: {}, argv: [], platform: process.platform, pid: 4242 }, { log() {}, error() {} });
  const m = mod.exports;
  m.place.setup({ ...ME, sync: () => true });
  m.setEngine(engine);
  m.setWin(win);
  m.events = events;
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  return m;
}
const M = boot();
const threadFile = path.join(data, 'bots', 'boss', 'thread', `${ME.id}.jsonl`);
const threadLines = () => fs.existsSync(threadFile) ? fs.readFileSync(threadFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const idleCount = () => M.events.filter(e => e.type === 'idle').length;

(async () => {
  try {
    // ---- 一轮里排队问了两句：快照带出排队的话和正在出的字；每条回复各自记入 thread，不等整轮结束
    let gateA, gateB;
    const pA = new Promise(r => { gateA = r; }), pB = new Promise(r => { gateB = r; });
    onPrompt = async (S, text) => {
      S.messages.push({ role: 'user', content: text });
      S.emit({ type: 'message_start', message: S.messages.at(-1) });
      S.state.streamingMessage = { role: 'assistant', content: [{ type: 'text', text: '正在答' }] };
      S.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: '正在答' } });
      await pA;
      S.state.streamingMessage = undefined;
      const m1 = { role: 'assistant', content: [{ type: 'text', text: '回一' }], stopReason: 'stop' };
      S.messages.push(m1);
      S.emit({ type: 'message_end', message: m1 });
      await pB;
      for (const q of S.queue.splice(0)) {
        S.messages.push({ role: 'user', content: q });
        S.emit({ type: 'message_start', message: S.messages.at(-1) });
        await sleep(3);
        const reply = q.includes('第二问') ? '回二' : '回三';
        const m = { role: 'assistant', content: [{ type: 'text', text: reply }], stopReason: 'stop' };
        S.messages.push(m);
        S.emit({ type: 'message_end', message: m });
      }
    };
    ok('第一问：发出去开始跑', await M.ipc('chat:send', 'boss', '第一问') === 'sent');
    ok('第二问：在跑，排队', await M.ipc('chat:send', 'boss', '第二问') === 'queued');
    ok('第三问：在跑，排队', await M.ipc('chat:send', 'boss', '第三问') === 'queued');
    ok('插进去的话后面附了「先回他」', opened[0].queue.length === 2 && opened[0].queue.every(q => q.includes('回他这句')), JSON.stringify(opened[0].queue));
    await until(() => threadLines().length === 3, '三句用户的话记入 thread');
    const snap = await M.ipc('chat:open', 'boss', false);
    const texts = snap.messages.map(m => `${m.kind}:${m.text}`);
    ok('中途快照：带着排队的两句', snap.messages.some(m => m.kind === 'user' && m.text === '第二问') && snap.messages.some(m => m.kind === 'user' && m.text === '第三问'), JSON.stringify(texts));
    ok('中途快照：带着正在出的那条（live）', snap.messages.some(m => m.kind === 'assistant' && m.live && m.text === '正在答'), JSON.stringify(texts));
    ok('中途快照：把已出的字交回界面接着写', snap.streaming === '正在答', JSON.stringify(snap.streaming));
    ok('中途快照：还是忙的', snap.busy === true);
    gateA();
    await sleep(40);
    ok('回一在整轮结束前就已记进 thread', threadLines().filter(e => e.role === 'bot').map(e => e.text).join('|') === '回一', JSON.stringify(threadLines().map(e => `${e.role}:${e.text}`)));
    gateB();
    await until(() => idleCount() === 1, '整轮结束 idle');
    const got = threadLines().map(e => `${e.role}:${e.text}`);
    ok('thread：每句用户、每条回复各占一行', JSON.stringify(got) === JSON.stringify(['user:第一问', 'user:第二问', 'user:第三问', 'bot:回一', 'bot:回二', 'bot:回三']), JSON.stringify(got));
    const bt = threadLines().filter(e => e.role === 'bot').map(e => e.at);
    ok('thread：每条 bot 回复各带各的时间', new Set(bt).size === 3 && bt.every(Number.isFinite), JSON.stringify(bt));
    const idle = M.events.find(e => e.type === 'idle');
    const idleTexts = idle.messages.map(m => `${m.kind}:${m.text}`);
    for (const want of ['user:第一问', 'user:第二问', 'user:第三问', 'assistant:回一', 'assistant:回二', 'assistant:回三']) {
      if (!idleTexts.includes(want)) ok(`idle 对话里有 ${want}`, false, JSON.stringify(idleTexts));
    }
    ok('idle 带的对话完整（三句问 + 三条回复）', ['user:第一问', 'user:第二问', 'user:第三问', 'assistant:回一', 'assistant:回二', 'assistant:回三'].every(x => idleTexts.includes(x)), JSON.stringify(idleTexts));

    // ---- 已经跑过 2 小时的那一段：重开/再发不能把它换掉
    let gateC;
    const pC = new Promise(r => { gateC = r; });
    onPrompt = async S => {
      S.state.streamingMessage = { role: 'assistant', content: [{ type: 'text', text: '还在跑' }] };
      await pC;
      S.state.streamingMessage = undefined;
    };
    const openedBefore = opened.length;
    await M.ipc('chat:send', 'boss', '接着跑');
    const cur = M.chats.get('boss').session;
    await until(() => cur.isStreaming, '第二轮在跑');
    M.chats.get('boss').lastAt = Date.now() - 5 * 3600 * 1000;
    const snap2 = await M.ipc('chat:open', 'boss', false);
    ok('跑着的对话超过 2 小时也不换新段', opened.length === openedBefore && !cur.disposed && M.chats.get('boss').session === cur && snap2.busy === true, `opened=${opened.length} disposed=${cur.disposed} busy=${snap2.busy}`);
    gateC();
    await until(() => idleCount() === 2, '第二轮结束');

    // ---- 它另有一件活在跑：话转给那件活，对话这边照样回
    const run = { id: 'r1', title: '发《点灯》', status: 'running' }, bot = { id: 'boss', name: '每台电脑', runsDir: path.join(root, 'runs') };
    M.running.set('r1', { bot, run, kids: new Set() }); M.active.set('boss', 'r1');
    let asked = '';
    onPrompt = async (S, text) => { asked = text; S.messages.push({ role: 'user', content: text }); };
    ok('活在跑时说话：对话这边照样发出去', await M.ipc('chat:send', 'boss', '小红书也发了') === 'sent');
    await until(() => idleCount() === 3, '第三轮结束');
    ok('那件活收到原话', run.says?.length === 1 && run.says[0].text.includes('小红书也发了') && run.says[0].who === '用户', JSON.stringify(run.says));
    ok('对话这边知道有件活在跑，被要求先回话', asked.includes('发《点灯》') && asked.includes('只用一两句话回他'), asked);
    const snap3 = await M.ipc('chat:open', 'boss', false);
    ok('聊天框里只看得到用户的原话', snap3.messages.some(m => m.kind === 'user' && m.text === '小红书也发了') && !JSON.stringify(snap3.messages).includes('Mass 附注'));
  } catch (e) { fail++; console.log('FAIL 抛错', e.stack); }
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  console.log(fail ? `\n${fail} failed` : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
