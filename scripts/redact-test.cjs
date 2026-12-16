// node scripts/redact-test.cjs
// 写进同步数据目录的文字里不能有 key：真的 src/main.js（electron 和引擎是假的，execRun、traceRun、jobs 的写入都是真的）+ 临时目录，
// 造带 key 的进展 / 交回 / 问题，读落盘的文件确认没有原文。末尾顺带测「停」的共用函数。key 全是假的。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const SRC = path.join(__dirname, '..', 'src');
const MAIN = path.join(SRC, 'main.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(cond, what, ms = 10000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(20); }
}
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => fs.readFileSync(file, 'utf8');

// ---------------------------------------------------------------- 函数本身
const R = require(path.join(SRC, 'redact.js'));
const r = R.redact;
const sk = 'sk-' + 'Ab12Cd34Ef56Gh78Ij90';
const hit = [
  ['sk-', `用 ${sk} 调`, '用 *** 调'],
  ['sk- 带连字符', `sk-proj-Ab12_Cd34-Ef56Gh78`, '***'],
  ['ghp_', `token ghp_${'a1B2'.repeat(9)}。`, 'token ***。'],
  ['gho_', `gho_${'a1B2'.repeat(9)}`, '***'],
  ['github_pat_', `github_pat_11AAA_${'x9'.repeat(20)}`, '***'],
  ['Bearer', `Authorization: Bearer eyJhbGciOi.J1c2VyIjox.c2lnMTIz"`, 'Authorization: Bearer ***"'],
  ['_KEY=', 'export OPENAI_API_KEY=abc123def && run', 'export OPENAI_API_KEY=*** && run'],
  ['_KEY="…"', 'MY_KEY="with spaces 9" next', 'MY_KEY="***" next'],
  ["_KEY = '…'", "$env:FOO_KEY = 'zzz'", "$env:FOO_KEY = '***'"],
  ['--api-key 空格', 'cli --api-key abcd1234efgh run', 'cli --api-key *** run'],
  ['--api-key=', 'cli --api-key=whatever run', 'cli --api-key=*** run'],
  ['--api-key "…"', 'cli --api-key "a b c" run', 'cli --api-key "***" run'],
];
for (const [name, from, to] of hit) ok(`格式：${name}`, r(from) === to, r(from));
for (const s of [
  'task-1234567890abcdef1234', 'desk-organizer2000-with-drawers', '"ask-me" 再说', 'risk-assessment-2026-q4-report',
  'sk-some-very-long-kebab-case-name', 'sk-1', 'sort_key=name', '按 monkey=banana 排',
  'export FOO_KEY=$OTHER', 'if (FOO_KEY == x)', 'Bearer authentication-scheme', 'curl -H "Bearer $TOKEN"',
  '--api-key parameter 是新加的', '--api-key 参数改了名字', '--api-key $KEY', 'ghp_short', '普通的一句交回，改了 src/main.js:32',
]) ok(`不误伤：${s}`, r(s) === s, r(s));

R.setSource(() => ['plain-known-value-1', '', 'abc', null]);
ok('已知值原样替换', r('头 plain-known-value-1 尾 plain-known-value-1') === '头 *** 尾 ***');
ok('空值、过短的值不拿来匹配', r('abc 一段正常的话 abc') === 'abc 一段正常的话 abc');
let now = [];
R.setSource(() => now);
ok('值现取：填之前不动', r('later-added-value') === 'later-added-value');
now = ['later-added-value'];
ok('值现取：运行期间新填的生效', r('later-added-value') === '***');
R.setSource(() => ['prefix-value', 'prefix-value-longer']);
ok('一个值是另一个的前缀：不留半截', r('prefix-value-longer') === '***');
R.setSource(() => { throw new Error('解不开'); });
ok('取 key 抛错：不抛，仍按格式认', r(`x ${sk}`) === 'x ***');
const obj = { a: `含 "${sk}" 引号`, n: 3, z: null, list: [{ t: `MY_KEY="${sk}"` }] };
const out = r(obj);
ok('对象：只改字符串字段，结构和非字符串不变', JSON.stringify(out) === JSON.stringify({ a: '含 "***" 引号', n: 3, z: null, list: [{ t: 'MY_KEY="***"' }] }) && obj.a.includes(sk));

// ---------------------------------------------------------------- 端到端
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-redact-test-'));
const dev = { id: 'bbbb2222', name: 'Laptop', userData: path.join(root, 'ud'), data: path.join(root, 'data') };
// 三个来源各一个，都不长成任何一种格式的样子：被遮掉只能是因为按值匹配上了
const ENV_KEY = 'envValueAlphaBravoCharlie', SAVED_KEY = 'savedValueDeltaEchoFoxtrot', GH_TOKEN = 'ghValueGolfHotelIndia', LATE_KEY = 'lateValueJulietKiloLima';
const FMT = 'sk-' + 'Zz98Yy76Xx54Ww32Vv10';
const SECRETS = [ENV_KEY, SAVED_KEY, GH_TOKEN, LATE_KEY, FMT];
const b64 = s => Buffer.from(s).toString('base64');
const leaks = text => SECRETS.filter(s => text.includes(s) || text.includes(s.slice(0, 12))).join();
const clean = (name, text) => ok(name, !leaks(text) && text.includes('***'), leaks(text) ? `漏了 ${leaks(text)}` : '没有 ***');

const script = {};
let transcripts = new Map(), sessionN = 0;
const engine = {
  runnableModels: () => ['ocgo/x'],
  readMessages: file => transcripts.get(file) || [],
  ask: async () => '{}',
  open: async (bot, opts) => {
    let abort;
    const aborted = new Promise(res => { abort = () => res('被掐了'); });
    const file = opts.sessionFile || path.join(dev.userData, `session-${++sessionN}.jsonl`);
    const session = {
      sessionFile: file, messages: [], usage: { input: 1, output: 1, cost: 0 },
      prompt: async text => {
        const call = (name, args) => transcripts.set(file, [...(transcripts.get(file) || []), { role: 'assistant', content: [{ type: 'toolCall', name, arguments: args }] }]);
        const said = await script[bot.name]({ hooks: opts.hooks, prompt: text, aborted, call });
        session.messages.push({ role: 'assistant', content: [{ type: 'text', text: said || '' }] });
      },
      abort() { abort(); }, dispose() {}, subscribe: () => () => {},
    };
    return session;
  },
};

function boot() {
  for (const k of Object.keys(require.cache)) if (k.startsWith(SRC + path.sep)) delete require.cache[k];
  const handlers = {};
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => dev.userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: { isEncryptionAvailable: () => true, decryptString: buf => buf.toString() },
    Notification: class { static isSupported() { return false; } },
    BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN);
  const mod = { exports: {} };
  const src = read(MAIN) + '\n;module.exports = { setEngine: e => { engine = e; }, store, place, projects, brain, mcpApi, active, running, jobQueue, chats, delegation, addDeviceNote };';
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC,
    { env: { MASS_OCGO_KEY: ENV_KEY }, argv: [], platform: process.platform, pid: process.pid }, { log() {}, error() {} });
  const m = mod.exports;
  m.jobs = req('./jobs');
  m.place.setup({ id: dev.id, name: dev.name, sync: () => false });
  m.setEngine(engine);
  m.ipc = async (ch, ...args) => { const res = await handlers[ch](null, ...args); if (!res.ok) throw new Error(res.error); return res.value; };
  return m;
}

async function main() {
  json(path.join(dev.userData, 'device.json'), { id: dev.id, name: dev.name });
  json(path.join(dev.userData, 'settings.json'), { dataDir: dev.data, screenshot: false });
  json(path.join(dev.userData, 'keys.json'), { ocgo: b64(SAVED_KEY) });
  json(path.join(dev.userData, 'github.json'), { token: b64(GH_TOKEN) });
  const addBot = (id, name, on) => {
    json(path.join(dev.data, 'bots', id, 'bot.json'), { id, name, duty: '', workdir: '', model: 'ocgo/x', allow: [], createdAt: '2026-11-01T00:00:00.000Z' });
    json(path.join(dev.data, 'bots', id, 'place.json'), { device: on, name: on });
  };
  addBot('far', '远程', dev.id);
  addBot('lead', '主管', dev.id);
  addBot('near', '近处', dev.id);
  json(path.join(dev.data, 'devices', 'aaaa1111.json'), { id: 'aaaa1111', name: 'Mass-PC', jobs: 2 });
  json(path.join(dev.data, 'devices', 'bbbb2222.json'), { id: dev.id, name: dev.name, jobs: 2 });
  json(path.join(dev.data, 'projects.json'), [{ id: 'p1', name: '游戏', dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' }]);
  const M = boot();
  const W = M.projects.start(dev.data, 'p1', { title: '一件事', by: '你' });
  const create = task => M.jobs.create(dev.data, { from: { device: 'aaaa1111', bot: 'lead', name: '主管', run: 'r1' }, to: { device: dev.id, bot: 'far', name: '远程' }, work: { project: 'p1', id: W.id }, task, depth: 1 }).id;
  const jobFile = (id, name) => path.join(dev.data, 'jobs', id, name);
  const state = id => M.jobs.readState(dev.data, id);
  // syncOn 是关的：poll 不会领新单，所以手动摆成「这次启动刚领下」
  const boot0 = async () => {
    const q = M.jobQueue;
    await q.poll();
    await until(() => q.idle() && !M.active.size, '跑完');
  };

  // ---- job.json 的 task
  let id = create(`用 ${SAVED_KEY} 和 ${FMT} 去查`);
  ok('job.json 的 task 原样不动（任务正文要原样送到那台）', M.jobs.read(dev.data, id)?.task === `用 ${SAVED_KEY} 和 ${FMT} 去查`);

  // ---- 交回：result.md 和 steps.json（含截断处、子活）
  const outOf = jid => path.join(dev.userData, 'jobs-out', jid);
  const finishWith = async (runStatus, extra, messages, children, files = {}) => {
    const jid = create('干活');
    for (const [rel, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(outOf(jid), rel)), { recursive: true });
      fs.writeFileSync(path.join(outOf(jid), rel), data);
    }
    const runId = 'run' + jid;
    const file = path.join(dev.userData, `${runId}.jsonl`);
    transcripts.set(file, messages);
    const bot = M.store.get(dev.data, 'far');
    M.store.saveRun(bot, { id: runId, job: jid, status: runStatus, sessionFile: file, ...(children ? { children } : {}), ...extra });
    M.jobs.writeState(dev.data, jid, { state: 'running', runId });
    await boot0();
    return jid;
  };
  const kidFile = path.join(dev.userData, 'kid.jsonl');
  transcripts.set(kidFile, [{ role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: `echo ${GH_TOKEN}` } }] }]);
  M.store.saveRun(M.store.get(dev.data, 'near'), { id: 'kid1', status: 'done', text: `同事交回 ${ENV_KEY}`, sessionFile: kidFile });
  const pad = 'x'.repeat(55);   // 命令在 70 字处截断：key 跨在截断点上
  id = await finishWith('done', { text: `做完了，key 是 ${SAVED_KEY}\nenv ${ENV_KEY}\ntoken ${GH_TOKEN}\n${FMT}` }, [{
    role: 'assistant', content: [
      { type: 'toolCall', name: 'bash', arguments: { command: `${pad}${SAVED_KEY} tail` } },
      { type: 'toolCall', name: 'bash', arguments: { command: `OPENAI_API_KEY="${FMT}" node x.js` } },
      { type: 'toolCall', name: 'ask_bot', arguments: { bot: '近处', task: `${'y'.repeat(70)}${FMT}` } },
    ],
  }], [{ bot: 'near', run: 'kid1', name: '近处' }]);
  ok('交回：落成 done', state(id).state === 'done', JSON.stringify(state(id)));
  clean('交回：result.md', read(jobFile(id, 'result.md')));
  ok('交回：result.md 别的字还在', read(jobFile(id, 'result.md')).startsWith('做完了，key 是 ***\nenv ***\ntoken ***\n***'));
  const steps = JSON.parse(read(jobFile(id, 'steps.json')));
  ok('交回：steps.json 是好的 JSON，三步都在、子活带着', steps.length === 3 && steps[2].child?.steps.length === 1);
  clean('交回：steps.json 整份（含截断点上的 key）', JSON.stringify(steps));
  ok('交回：steps.json 先遮再截', steps[0].text === `跑了命令 ${pad}*** tail`, steps[0].text);
  ok('交回：steps.json 里带引号的值遮完仍在引号里', steps[1].text === '跑了命令 OPENAI_API_KEY="***" node x.js', steps[1].text);
  clean('交回：steps.json 里同事的步骤和结论', JSON.stringify(steps[2].child));

  // ---- 交回的附件：像含密钥的不带
  {
    const u16 = s => Buffer.from('﻿' + s, 'utf16le');
    const PEM = '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nb3BlbnNzaA\n';
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from(' MY_KEY=randomPixels ')]);
    const bad = [
      ['黑名单 .env', '.env', 'A=1'],
      ['黑名单 大写 .ENV.local', '.ENV.local', 'A=1'],
      ['黑名单 prod.env', 'prod.env', 'A=1'],
      ['黑名单 keys.json', 'keys.json', '{}'],
      ['黑名单 github.json', 'GitHub.json', '{}'],
      ['黑名单 *key*.txt', 'my-Key-notes.txt', 'nothing'],
      ['黑名单 *.pem', 'cert.PEM', 'nothing'],
      ['黑名单 id_rsa*', 'id_rsa.pub', 'nothing'],
      ['黑名单 id_ed25519', 'id_ed25519', 'nothing'],
      ['黑名单 *.p12', 'a.p12', 'nothing'],
      ['黑名单 .npmrc', '.npmrc', 'nothing'],
      ['黑名单 .netrc', '.netrc', 'nothing'],
      ['子目录里的黑名单', 'sub/deep/keys.json', '{}'],
      ['黑名单目录名 .env/', '.env/plain.txt', 'nothing'],
      ['黑名单目录名 .ssh/', '.ssh/config', 'nothing'],
      ['内容含已知 key', 'run.log', `start ${SAVED_KEY} end`],
      ['内容含格式 key', 'out.json', JSON.stringify({ k: FMT })],
      ['UTF-16LE 日志含已知 key', 'ps.log', u16(`token ${ENV_KEY}\r\n`)],
      ['UTF-16LE 日志含格式 key', 'ps2.log', u16(`token ${FMT}\r\n`)],
      ['UTF-16BE 日志含格式 key', 'ps3.log', u16(`token ${FMT}\r\n`).swap16()],
      ['无 BOM 的 UTF-16LE 含格式 key', 'ps4.log', Buffer.from(`token ${FMT}\r\n`, 'utf16le')],
      ['.png 名字的文本含 key', 'shot.png', `OPENAI_API_KEY=${FMT}\n`],
      ['真图片里嵌着已知 key', 'meta.png', Buffer.concat([PNG, Buffer.from(SAVED_KEY)])],
      ['其他二进制含已知 key', 'dump.bin', Buffer.concat([Buffer.from([0, 1, 0xff]), Buffer.from(GH_TOKEN), Buffer.from([0, 0xfe])])],
      ['其他二进制含 ASCII 格式', 'dump2.bin', Buffer.concat([Buffer.from([0, 1, 0xff, 0x20]), Buffer.from(FMT), Buffer.from([0, 0xfe])])],
      ['key 在文件名里', `${FMT}.txt`, 'nothing'],
      ['key 在目录名里', `${SAVED_KEY}/a.txt`, 'nothing'],
      ['私钥头', 'notes.md', PEM],
      ['UTF-16LE 私钥头', 'notes2.md', u16(PEM)],
    ];
    for (const [name, rel, data] of bad) {
      id = await finishWith('done', { text: '交了' }, [], null, { [rel]: data });
      const res = read(jobFile(id, 'result.md'));
      ok(`附件：${name}：不进 files/`, state(id).state === 'done' && !fs.existsSync(jobFile(id, 'files')));
      ok(`附件：${name}：result 说了没带、没有 key 原文`, res.includes(' 没带：像是含密钥，在 Laptop 的 ') && !leaks(res), leaks(res) ? `漏了 ${leaks(res)}` : res);
    }
    id = await finishWith('done', { text: '交了' }, [], null, { 'real.png': PNG, 'sub/plain.txt': '普通的一份说明' });
    ok('附件：真 PNG 照常带，字节不变（图片不按格式认）', PNG.equals(fs.readFileSync(jobFile(id, 'files/real.png'))));
    ok('附件：普通 txt 照常带', read(jobFile(id, 'files/sub/plain.txt')) === '普通的一份说明');
    ok('附件：都没命中就不提', !read(jobFile(id, 'result.md')).includes('没带'));
    const big = c => Buffer.alloc(4.5 * 1024 * 1024, c);
    const first = big('a'); first.write(` ${SAVED_KEY} `);
    id = await finishWith('done', { text: '交了' }, [], null, { 'a.bin': first, 'b.bin': big('b'), 'c.bin': big('c'), 'd.bin': big('d'), 'e.bin': big('e') });
    ok('附件：被拦的不占 20MB 配额', fs.readdirSync(jobFile(id, 'files')).sort().join() === 'b.bin,c.bin,d.bin,e.bin');
    ok('附件：被拦的和带的混在一起，只点名被拦的', read(jobFile(id, 'result.md')).includes(path.join(outOf(id), 'a.bin')) && !read(jobFile(id, 'result.md')).includes('e.bin'));
  }

  // ---- 出错
  id = await finishWith('failed', { text: `出错了：401 for Bearer abc123def456ghi789 (${SAVED_KEY})` }, []);
  ok('出错：落成 failed', state(id).state === 'failed');
  clean('出错：result.md', read(jobFile(id, 'result.md')));

  // ---- 问题
  id = await finishWith('ask', { jobAsk: 1, question: `用哪个？${SAVED_KEY} 还是 ${FMT}`, options: [ENV_KEY, '都不用'], access: 'D:\\some\\folder' }, []);
  let s = state(id);
  ok('问题：落成 ask', s.state === 'ask', JSON.stringify(s));
  clean('问题：state.json', read(jobFile(id, 'state.json')));
  ok('问题：question / options 遮掉、别的选项原样', s.ask.question === '用哪个？*** 还是 ***' && JSON.stringify(s.ask.options) === '["***","都不用"]');
  ok('问题：access 原样（用户批的就是这个路径）', s.ask.access === 'D:\\some\\folder');
  M.jobs.addCtl(dev.data, id, { kind: 'stop' });
  await boot0();

  // ---- 进展（心跳）：开一张真在跑的
  id = create('慢活');
  let release;
  const bot = M.store.get(dev.data, 'far');
  M.store.saveRun(bot, { id: 'slow1', job: id, status: 'ask', jobAsk: 1, question: '继续？', options: [], sessionFile: path.join(dev.userData, 'slow1.jsonl') });
  M.jobs.writeState(dev.data, id, { state: 'ask', runId: 'slow1', ask: { n: 1, question: '继续？', options: [] } });
  script['远程'] = async ({ call }) => {
    call('bash', { command: `${'z'.repeat(60)}${SAVED_KEY}` });
    call('bash', { command: `curl -H "Authorization: Bearer ${FMT}" x` });
    await new Promise(res => { release = res; });
    return '好了';
  };
  M.jobs.addCtl(dev.data, id, { kind: 'answer', ask: 1, text: '继续' });
  await M.jobQueue.poll();
  await until(() => release, '接着跑起来');
  await until(() => state(id).state === 'running', '写了 running');
  json(path.join(dev.userData, 'keys.json'), { ocgo: b64(SAVED_KEY), extra: b64(LATE_KEY) });   // 运行期间新填的 key
  const slowFile = path.join(dev.userData, 'slow1.jsonl');
  transcripts.get(slowFile).push({ role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: `echo ${LATE_KEY}` } }] });
  await M.jobQueue.poll();
  s = state(id);
  ok('进展：state.json 里带上了', s.state === 'running' && s.progress?.length === 3, JSON.stringify(s));
  clean('进展：state.json（含截断点上的、运行期间新填的）', read(jobFile(id, 'state.json')));
  release();
  await until(() => M.jobQueue.idle() && !M.active.size, '慢活做完');

  // ---- 事件、最近做过的事、记忆、大脑、定时、电脑备注
  const ref = { project: 'p1', id: W.id };
  M.projects.log(dev.data, ref.project, ref.id, { who: '远程', kind: '备注', text: `${'w'.repeat(1990)}${SAVED_KEY}`, ref: { files: [`out ${FMT}`] } });
  let ev = M.projects.find(dev.data, W.id).work.events.at(-1);
  clean('事件：text（跨在 2000 字上）和 ref', JSON.stringify(ev));
  M.projects.rename(dev.data, 'p1', W.id, `查 ${ENV_KEY}`);
  ok('事的标题', M.projects.find(dev.data, W.id).work.title === '查 ***');
  const w2 = M.projects.start(dev.data, 'p1', { title: M.projects.autoTitle(`${'长'.repeat(20)}${SAVED_KEY}`), by: '你', text: GH_TOKEN });
  clean('自动标题（30 字截断）和提出', JSON.stringify(w2));
  M.store.addActivity(bot, 'run', `${'a'.repeat(190)}${SAVED_KEY}`);
  clean('activity.json（200 字截断）', read(path.join(bot.dir, 'activity.json')));
  // 范围之外的不动
  M.store.appendMemory(bot, [`接口 key 是 ${FMT}`]);
  ok('MEMORY.md：追加原样不动', read(bot.memoryPath).includes(FMT));
  M.store.writeMemory(bot, [`- ${GH_TOKEN}`]);
  ok('MEMORY.md：重写原样不动', read(bot.memoryPath) === `- ${GH_TOKEN}\n`);
  M.store.saveUpkeep(bot, { id: 'u1', before: `- ${SAVED_KEY}`, after: '- 没了', summary: ENV_KEY });
  ok('upkeep.json 原样不动', read(path.join(bot.dir, 'upkeep.json')).includes(SAVED_KEY));
  M.store.addSchedule(bot, { what: `每天用 ${FMT} 查`, every: 'day' });
  ok('schedules.json 原样不动', read(path.join(bot.dir, 'schedules.json')).includes(FMT));
  const e = M.brain.propose(dev.data, { title: `key ${SAVED_KEY}`, body: `用 ${SAVED_KEY}` }, 'bot:远程');
  ok('brain/<条目>.json 原样不动', read(path.join(dev.data, 'brain', `${e.id}.json`)).includes(SAVED_KEY));
  M.addDeviceNote(`备注 ${SAVED_KEY}`);
  ok('电脑备注原样不动', JSON.parse(read(path.join(dev.userData, 'device.json'))).notes.includes(`备注 ${SAVED_KEY}`));

  // ---- 「停」：MCP 的 task_stop 和界面的 task:stop 是同一个函数
  const lead = M.store.get(dev.data, 'lead');
  const remoteRun = rid => M.store.saveRun(lead, { id: rid, status: 'remote', title: '等', work: ref, seen: true });
  const owe = rid => M.jobs.create(dev.data, { from: { device: dev.id, bot: 'lead', name: '主管', run: rid }, to: { device: 'aaaa1111', bot: 'x', name: '别台的' }, work: ref, task: '去做', depth: 1 }).id;
  const outcome = jid => [M.jobs.statusOf(dev.data, jid), M.jobs.ctlOf(dev.data, jid).map(c => c.kind).join()].join('|');
  remoteRun('stopmcp1');
  const j1 = owe('stopmcp1');
  let nd = M.nowData?.();
  const r1 = await M.mcpApi.stop('stopmcp1');
  remoteRun('stopipc1');
  const j2 = owe('stopipc1');
  nd = await M.ipc('now:get');
  ok('现在页数据：等另一台的运行挂在它那件事上、可停', nd.stops.some(x => x.id === 'stopipc1' && x.work === W.id));
  ok('现在页数据：停掉的不再列', !nd.stops.some(x => x.id === 'stopmcp1'));
  M.store.saveRun(lead, { id: 'loose1', status: 'remote', title: '没挂事', seen: true });
  M.store.saveRun(lead, { id: 'child1', status: 'running', title: '子活', work: ref, parent: { bot: 'x', run: 'y' }, seen: true });
  nd = await M.ipc('now:get');
  ok('现在页数据：没挂事的 remote 自己占一行', nd.loose.some(x => x.id === 'loose1'));
  ok('现在页数据：同事的子活不单列停', !nd.stops.some(x => x.id === 'child1'));
  const r2 = await M.ipc('task:stop', 'stopipc1');
  ok('停 remote：两个入口返回一样', r1.status === 'failed' && r2.status === 'failed');
  ok('停 remote：两个入口都把运行收掉', ['stopmcp1', 'stopipc1'].every(x => M.store.getRun(lead, x).status === 'failed'));
  ok('停 remote：两个入口都把没领的单撤回', outcome(j1) === 'withdrawn|stop' && outcome(j2) === 'withdrawn|stop', `${outcome(j1)} ${outcome(j2)}`);
  const err = async fn => { try { await fn(); return ''; } catch (x) { return x.message; } };
  ok('停已经结束的：IPC 报错（界面 toast 用）', /这件活没在跑（failed）/.test(await err(() => M.ipc('task:stop', 'stopipc1'))));

  // 跑着的
  for (const [label, stop] of [['MCP', x => M.mcpApi.stop(x)], ['IPC', x => M.ipc('task:stop', x)]]) {
    let going = false, jid = null;
    script['主管'] = async ({ aborted }) => { going = true; return aborted; };
    const sent = M.mcpApi.send({ bot: '主管', task: '跑着等停', from: 'test', work: W.id });
    await until(() => going, '主管跑起来');
    jid = owe(sent.id);
    const p = stop(sent.id);
    ok(`停 running（${label}）：不等它收尾，派到别台的先撤回`, outcome(jid) === 'withdrawn|stop');
    ok(`停 running（${label}）：返回 stopping`, (await p).status === 'stopping');
    await until(() => !M.active.size, '主管收尾');
    ok(`停 running（${label}）：运行记成被停下`, M.store.getRun(lead, sent.id).text === '被停下了');
  }

  // 聊天里的停：同一个 stopLive，连找的同事一起
  const owner = M.delegation.owner();
  let kidGoing = false, chatAborted = false;
  script['近处'] = async ({ aborted }) => { kidGoing = true; return aborted; };
  const call = M.delegation.delegate(lead, '近处', '聊天里派的', 0, owner).catch(x => x.message);
  await until(() => kidGoing, '聊天派的同事跑起来');
  M.chats.set('lead', { owner, session: { abort() { chatAborted = true; } } });
  await M.ipc('chat:abort', 'lead');
  ok('聊天里停：会话掐了、同事也停了', chatAborted && /被停下了/.test(await call));
}

main()
  .catch(x => { console.error(x); fail++; })
  .finally(() => {
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (x) { console.error('临时目录没删掉', root, x.message); }
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  });
