// 干活中途插话：真的 claude / codex 引擎，子进程是假的（按剧本吐事件，taskkill 就当它被掐了）
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const { pathToFileURL } = require('url');

const SRC = path.join(__dirname, '..', 'src');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-steer-'));
let fail = 0;
const ok = (name, pass, extra) => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass || !extra ? '' : `：${extra}`}`); if (!pass) fail++; };
const tick = () => new Promise(r => setTimeout(r, 5));

const cp = require('child_process');
const runs = [], byPid = new Map();
let play = async () => {};   // (第几个进程, 吐一条, 这个进程) => 剧本
cp.spawn = (exe, args) => {
  const child = Object.assign(new EventEmitter(), { pid: 1000 + runs.length, exitCode: null });
  const run = { args, input: '', killed: false }, n = runs.push(run);
  byPid.set(String(child.pid), { child, run });
  child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.stdin = { end: async t => {
    run.input = t;
    await tick();
    await play(n, async e => { if (!run.killed) child.stdout.emit('data', JSON.stringify(e) + '\n'); await tick(); }, run);
    if (!run.killed) { child.exitCode = 0; child.emit('close', 0); }
  } };
  return child;
};
cp.execFile = (exe, args, opts, cb) => {
  if (exe !== 'taskkill') return cb(null, JSON.stringify({ loggedIn: true }));
  const { child, run } = byPid.get(args[1]);
  run.killed = true; child.exitCode = 1;
  setImmediate(() => child.emit('close', 1));
  cb(null);
};
Module.syncBuiltinESMExports();
process.env.CODEX_HOME = path.join(tmp, 'codex-home');
fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), '{}');

const lines = {
  claude: {
    start: id => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } }),
    end: id => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '好' }] } }),
    say: text => ({ type: 'assistant', message: { id: `t-${text}`, content: [{ type: 'text', text }] } }),
  },
  codex: {
    start: id => ({ type: 'item.started', item: { id, type: 'command_execution', command: 'dir' } }),
    end: id => ({ type: 'item.completed', item: { id, type: 'command_execution', command: 'dir', aggregated_output: '好', exit_code: 0 } }),
    say: text => ({ type: 'item.completed', item: { id: `t-${text}`, type: 'agent_message', text } }),
  },
};

async function one(name, L) {
  const engine = await import(pathToFileURL(path.join(SRC, 'engine', `${name}.mjs`)).href);
  engine.setExe(process.execPath);
  const bot = { model: `${name}/${name === 'claude' ? 'sonnet' : 'gpt'}`, dir: tmp, workdir: tmp, roots: [tmp], sessionsDir: path.join(tmp, name), runsDir: path.join(tmp, name) };
  const s = await engine.open(bot, { system: 's', hooks: null });
  const texts = () => s.messages.filter(m => m.role === 'user').map(m => m.content[0].text);
  const last = () => s.messages.at(-1).content[0]?.text;

  // 两个工具同时在做：第一个做完不能掐，都做完才掐，然后接着同一段会话
  runs.length = 0;
  let after = null;
  play = async (n, emit, run) => {
    if (name === 'codex') await emit({ type: 'thread.started', thread_id: 'th1' });
    if (n > 1) return emit(L.say('按新的做完了'));
    await emit(L.start('a')); await emit(L.start('b'));
    await s.steer('标题别用问句');
    await emit(L.end('a')); after = run.killed;
    await emit(L.end('b'));
    await emit(L.say('不该看到这句'));
  };
  await s.prompt('写标题');
  ok(`${name}：还有工具做到一半时不掐`, after === false);
  ok(`${name}：手上的都做完就停下这一轮`, runs[0].killed && runs.length === 2, `起了 ${runs.length} 个`);
  ok(`${name}：带着插的话接着同一段会话`, runs[1]?.input === '标题别用问句' && runs[1].args.some(a => a === '--resume' || a === 'resume'), runs[1]?.input);
  ok(`${name}：停下的那一轮不算出错`, !s.messages.some(m => m.errorMessage) && last() === '按新的做完了', JSON.stringify(s.messages.at(-1)));
  ok(`${name}：两句都在会话记录里`, texts().join('|') === '写标题|标题别用问句', texts().join('|'));

  // 没有工具可等：这一句说完再给；几句一起给
  runs.length = 0;
  play = async (n, emit) => { if (n === 1) { await s.steer('一'); await s.steer('二'); } await emit(L.say(`第 ${n} 句`)); };
  await s.prompt('聊聊');
  ok(`${name}：没在用工具时等它说完再给，几句合成一次`, runs.length === 2 && !runs[0].killed && runs[1].input === '一\n\n二', runs.map(r => r.input).join('|'));

  // 停：插的话一起作废
  runs.length = 0;
  play = async (n, emit) => { await emit(L.start('c')); await s.steer('来不及了'); await s.abort(); };
  await s.prompt('再来');
  ok(`${name}：点了停就不再接`, runs.length === 1);
  s.dispose();
}

(async () => {
  await one('claude', lines.claude);
  await one('codex', lines.codex);
})().catch(e => { console.log('FAIL 没跑完', e.stack); fail++; }).finally(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 占着就算了 */ }
  console.log(fail ? `${fail} failed` : 'all passed');
  process.exit(fail ? 1 : 0);
});
