// 后台调模型（记忆整理、对话收尾）失败后的退避。
// 从 main.js 里截出真实的那一段放进 vm 跑（main.js 依赖 electron，require 不了），时间和模型是假的。
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

const mainFile = path.join(__dirname, '..', 'src', 'main.js');
const src = fs.readFileSync(mainFile, 'utf8');
const from = src.indexOf('const IDLE_MS = ');
const to = src.indexOf('async function openChat(');
if (from < 0 || to < from) { console.error('FAIL main.js 里找不到要测的那一段'); process.exit(1); }

let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };

let now = new Date(2026, 5, 10, 10, 0, 0).getTime();
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(now); }
  static now() { return now; }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-backoff-test-'));
const bot = { id: 'b1', name: '测试', here: true, sessionsDir: path.join(tmp, 'sessions'), runsDir: path.join(tmp, 'runs'), dir: tmp };
fs.mkdirSync(bot.sessionsDir, { recursive: true });

let memory = '- 一\n- 二\n';
let saved = [];
let calls = [];
let broken = true;
const t0 = () => now;
const ctx = vm.createContext({
  require: createRequire(mainFile), fs, path, Date: FakeDate, JSON, Set, Map,
  console: { error() {}, log() {} },
  readJson: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } },
  dataDir: () => tmp, agentDir: () => tmp, device: () => ({ id: 'd' }),
  canRun: () => true, standing: b => b, needRun() {}, notifyChanged() {}, send() {}, closeChat() {},
  chats: new Map(), simplify: () => [],
  takeup: require(path.join(path.dirname(mainFile), 'takeup.js')),
  attach: require(path.join(path.dirname(mainFile), 'attach.js')), imagesRoot: () => path.join(tmp, 'chat-images'),
  place: { of: () => ({ here: true }) }, app: { getPath: () => tmp }, interns: require(path.join(path.dirname(mainFile), 'interns.js')),
  brain: { list: () => [], idsIn: () => [], logUse() {}, similar: () => [], propose() {} },
  store: {
    list: () => [bot],
    readMemory: () => memory,
    memoryLines: s => s.split('\n').filter(Boolean),
    writeMemory: (_b, lines) => { memory = lines.join('\n') + '\n'; },
    appendMemory() {}, addActivity() {},
    upkeeps: () => saved, saveUpkeep: (_b, r) => saved.push(r),
    recentText: () => '', schedules: () => [], describe: () => '', runs: () => [],
  },
  engine: {
    readMessages: () => [{ role: 'user' }],
    ask: async () => {
      calls.push(t0());
      if (broken) throw new Error('接口挂了');
      return JSON.stringify({ memory: ['- 整理后一', '- 整理后二'], add: [], drop: [], log: '聊了' });
    },
  },
});
vm.runInContext(src.slice(from, to) + '\nglobalThis.__t = { sweepChats, sweepUpkeep, runUpkeep, wrapUp, isWrapped };', ctx);
const T = ctx.__t;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
async function ticks(n, fn) {
  const start = now, at = [];
  calls = [];
  for (let i = 0; i < n; i++) {
    now = start + i * 30000;
    fn(now);
    await settle();
  }
  for (const t of calls) at.push((t - start) / 1000);
  now = start + n * 30000;
  return at;
}

(async () => {
  try {
    // ---- 记忆整理
    let at = await ticks(240, T.sweepUpkeep);
    check(at.length === 3, `整理：同一份记忆一直失败，240 个 tick（2 小时）只调 3 次模型（实际 ${at.length} 次）`);
    check(at.join() === '0,30,90', `整理：间隔从 30 秒起翻倍（0/30/90 秒，实际 ${at.slice(0, 6).join('/')}）`);

    broken = false;
    calls = [];
    const manualMemory = memory;
    await T.runUpkeep(bot);
    check(calls.length === 1, '整理：手动整理不受退避限制');
    memory = manualMemory; saved = [];
    broken = true;

    at = await ticks(20, T.sweepUpkeep);
    check(at.length === 0, '整理：输入没变就一直停着');
    memory = '- 一\n- 二\n- 三\n';
    at = await ticks(20, T.sweepUpkeep);
    check(at.join() === '0,30,90', '整理：记忆变了恢复重试，次数重新算');

    memory = '- 一\n- 二\n- 四\n';
    at = await ticks(1, T.sweepUpkeep);
    check(at.length === 1, '整理：又一份新记忆，先失败一次');
    broken = false;
    at = await ticks(3, T.sweepUpkeep);
    check(at.length === 1 && saved.length === 1, '整理：退避到点后成功');
    saved = []; memory = '- 一\n- 二\n- 四\n';
    broken = true;
    at = await ticks(20, T.sweepUpkeep);
    check(at.join() === '0,30,90', '整理：成功后清零，同样的输入以后再失败从头算');

    // ---- 对话收尾
    const file = path.join(bot.sessionsDir, 'a.jsonl');
    fs.writeFileSync(file, '{}\n');
    const old = new Date(now - 3 * 3600 * 1000);
    fs.utimesSync(file, old, old);
    at = await ticks(240, T.sweepChats);
    check(at.length === 3, `收尾：同一个会话文件一直失败，240 个 tick 只调 3 次模型（实际 ${at.length} 次）`);
    check(at.join() === '0,30,90', `收尾：间隔从 30 秒起翻倍（实际 ${at.slice(0, 6).join('/')}）`);
    check(!T.isWrapped(bot, file), '收尾：失败的没被标成已收尾');

    calls = [];
    await T.wrapUp(bot, file, { run: { title: '活' } });
    check(calls.length === 1, '收尾：活做完那次不走对话的退避');

    fs.appendFileSync(file, '{}\n');
    fs.utimesSync(file, old, old);
    at = await ticks(20, T.sweepChats);
    check(at.join() === '0,30,90', '收尾：会话文件内容变了恢复重试（mtime 一样、大小不同）');

    const newer = new Date(old.getTime() + 60000);
    fs.utimesSync(file, newer, newer);
    at = await ticks(1, T.sweepChats);
    check(at.length === 1, '收尾：会话文件 mtime 变了恢复重试');
    broken = false;
    at = await ticks(5, T.sweepChats);
    check(at.length === 1 && T.isWrapped(bot, file), '收尾：成功后标成已收尾，不再调模型');

    // ---- 清旧的运行记录
    const dirIn = path.join(bot.runsDir, 'cover02'), oldRun = path.join(bot.runsDir, 'old.jsonl'), ages = new Date(now - 30 * 864e5);
    fs.mkdirSync(dirIn, { recursive: true }); fs.writeFileSync(path.join(dirIn, '成品.png'), 'x'); fs.writeFileSync(oldRun, '{}');
    for (const f of [dirIn, oldRun]) fs.utimesSync(f, ages, ages);
    let threw = ''; try { T.sweepChats(now); } catch (e) { threw = e.message; }
    check(!threw, `清理：运行记录里有个放久了的文件夹，不报错${threw && `（${threw}）`}`);
    check(fs.existsSync(path.join(dirIn, '成品.png')) && !fs.existsSync(oldRun), '清理：文件夹里的东西留着，旧记录照删');

    // ---- 退避本身
    let backoff = null;
    try { backoff = require('../src/backoff'); } catch { /* 改前没有这个模块 */ }
    check(!!backoff, '有 src/backoff.js');
    if (backoff) {
      check(backoff.delay(1) === 30000 && backoff.delay(2) === 60000 && backoff.delay(3) === 120000, '退避：30s 起指数');
      check(backoff.delay(8) === 3600000 && backoff.delay(50) === 3600000, '退避：最多 1 小时');
      const b = backoff.make();
      b.fail('k', 'x', 0); b.fail('k', 'x', 0);
      check(!b.ready('k', 'x', 59999) && b.ready('k', 'x', 60000), '退避：没到点不试，到点试');
      b.fail('k', 'x', 0);
      check(!b.ready('k', 'x', 1e12), '退避：同一输入 3 次后不再试');
      check(b.ready('k', 'y', 0), '退避：输入变了就试');
      b.ok('k');
      check(b.ready('k', 'x', 0), '退避：成功后清零');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
