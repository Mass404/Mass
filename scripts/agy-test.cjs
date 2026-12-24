// Antigravity 引擎：agy 是假的（照官方文档的格式吐事件），钩子命令是真的经 cmd.exe + curl 问 Mass
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');
const { pathToFileURL } = require('url');
const cp = require('child_process'), realExec = cp.execFile, realSpawn = cp.spawn;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-agy-'));
let fail = 0;
const ok = (name, pass, extra) => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${pass || !extra ? '' : `：${extra}`}`); if (!pass) fail++; };
const tick = () => new Promise(r => setTimeout(r, 5));
const errOf = async f => { try { await f(); return ''; } catch (e) { return e.message; } };

const MODELS = 'gemini-helium-low   Gemini Helium (Low)\ngemini-helium-medium   Gemini Helium (Medium)\ngemini-helium-high   Gemini Helium (High)\ngemini-pro-orchestrator   Gemini Pro Orchestrator\nclaude-opus-5-5   Claude Opus 5.5\n';
let signedIn = true, play = async () => {};
const runs = [], byPid = new Map();
cp.spawn = (exe, args, o) => {
  const child = Object.assign(new EventEmitter(), { pid: 1000 + runs.length, exitCode: null }), run = { args, cwd: o.cwd, killed: false }, n = runs.push(run);
  byPid.set(String(child.pid), { child, run });
  child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} }); child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.stdin = { end: async t => {
    run.input = JSON.parse(t); await tick();
    await play(n, async e => { if (!run.killed) child.stdout.emit('data', JSON.stringify(e) + '\n'); await tick(); }, run);
    if (!run.killed) { child.exitCode = 0; child.emit('close', 0); }
  } };
  return child;
};
cp.execFile = (exe, args, opts, cb) => {
  if (exe === 'taskkill') { const { child, run } = byPid.get(args[1]); run.killed = true; child.exitCode = 1; setImmediate(() => child.emit('close', 1)); return cb(null); }
  if (args[0] === 'login') return cb(signedIn ? null : new Error('1'), '');
  if (args[0] === 'models') return cb(null, MODELS);
  return realExec(exe, args, opts, cb);
};
require('module').syncBuiltinESMExports();

// 真的跑钩子命令：它怎么写的就怎么经 cmd 跑，标准输入给它 JSON
const hook = (run, event, payload) => {
  const at = run.args.lastIndexOf('--add-dir'), dir = at < 0 ? run.cwd : run.args[at + 1], j = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'hooks.json'), 'utf8')).mass;
  const h = event === 'PreToolUse' ? j.PreToolUse[0].hooks[0] : j[event][0];
  return new Promise(r => {
    const c = realSpawn('cmd.exe', ['/d', '/s', '/c', `"${h.command}"`], { windowsVerbatimArguments: true, windowsHide: true, env: { ...process.env, HTTP_PROXY: 'http://127.0.0.1:9', http_proxy: 'http://127.0.0.1:9' } });
    let out = ''; c.stdout.setEncoding('utf8'); c.stdout.on('data', d => { out += d; }); c.on('close', code => r({ code, out: JSON.parse(out) }));
    c.stdin.end(JSON.stringify({ hookEventName: event, ...payload }));
  });
};
const init = id => ({ event: 'init', conversation_id: id, init: { cwd: tmp, tools: [], permission_mode: 'request-review' } });
const step = (i, step_type, state, more = {}) => ({ event: 'step_update', step_update: { conversation_id: 'c1', step_index: i, state, step_type, ...more } });
const tool = (i, state, name, parameters, more = {}) => step(i, 'tool', state, { tool_name: name, tool_info: { name, parameters, ...more } });
const done = (more = {}) => ({ event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: '好', usage: { input_tokens: 100, output_tokens: 5, thinking_tokens: 3, cache_read_tokens: 40, total_tokens: 108 }, ...more } });
const call = (name, args, i = 1) => ({ toolCall: { id: `t${i}`, name, args }, stepIdx: i });

(async () => {
  const A = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'agy.mjs')).href);
  { const { parseModels: pm } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'agy.mjs')).href); const got = pm('gemini-helium-high\tGemini Helium (High)\ngemini-pro-orchestrator\tGemini Pro Orchestrator\nclaude-opus-5-5\tClaude Opus 5.5\n'); ok('1.6 用制表符隔开的模型列表也认', got.join() === 'gemini-helium-high,claude-opus-5-5', got.join()); }
  const agentDir = path.join(tmp, 'agent'), work = path.join(tmp, 'work'); fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.join(agentDir, 'agy', '上次没收走的'), { recursive: true });
  A.setHome(agentDir);
  ok('启动时清掉上次留下的', !fs.existsSync(path.join(agentDir, 'agy')));
  A.setExe(process.execPath); signedIn = false; await A.refresh();
  ok('没登录：不算能跑', !A.ready() && !A.models().length);
  signedIn = true; await A.refresh();
  ok('模型和档位从编号里拆出来，会派分身的不要', A.models().join() === 'agy/gemini-helium,agy/claude-opus-5-5' && A.modelEfforts()['agy/gemini-helium'].join() === 'low,medium,high' && !A.modelEfforts()['agy/claude-opus-5-5'], A.models().join());
  ok('拼回它认的编号', A.slugOf('agy/gemini-helium', 'medium') === 'gemini-helium-medium' && A.slugOf('agy/gemini-helium', '') === 'gemini-helium-high' && A.slugOf('agy/claude-opus-5-5', 'high') === 'claude-opus-5-5');

  // 边界：Mass 自己的检查函数换成「只有 work 里能用」
  const seen = [], inWork = p => path.resolve(work, p).startsWith(work);
  const hooks = { guard: (t, i) => { seen.push([t, i.path || i.command]); return i.path ? (inWork(i.path) ? null : { reason: '越界' }) : /C:\\Windows/.test(i.command) ? { reason: '越界' } : null; } };
  const J = (name, args, own) => A.judge({ name, args }, hooks.guard, own);
  ok('读写自己文件夹里的放行', !J('read_file', { Path: path.join(work, 'a') }) && !J('write_to_file', { TargetFile: path.join(work, 'a') }) && !J('edit_file', { Path: 'a' }) && !J('list_dir', { DirectoryPath: work }));
  ok('外面的拦', J('read_file', { Path: 'C:\\Windows\\x' })?.reason && J('replace_file_content', { TargetFile: 'C:\\x' })?.reason && J('run_command', { CommandLine: 'type C:\\Windows\\x' })?.reason && J('run_command', { CommandLine: 'dir', Cwd: 'C:\\' })?.reason);
  ok('没说碰哪个文件、不认识的工具一律拦', J('read_file', {})?.reason && J('run_command', {})?.reason && J('新工具', {})?.reason);
  ok('它自己这段对话的文件夹能读，别段的不行', !J('read_file', { Path: 'C:\\g\\brain\\c1\\a.md' }, 'C:\\g\\brain\\c1') && J('read_file', { Path: 'C:\\g\\brain\\c2\\a.md' }, 'C:\\g\\brain\\c1')?.reason);
  ok('只能用 Mass 的工具；分身、它自己的定时、弹窗提问都拦', !J('call_mcp_tool', { ServerName: 'mass', ToolName: 'recall' }) && J('call_mcp_tool', { ServerName: '别的' })?.reason && J('mcp_other_x', {})?.reason && J('invoke_subagent', {})?.reason && J('schedule', {})?.reason && J('ask_question', {})?.reason);

  const bot = { model: 'agy/gemini-helium', effort: 'medium', dir: work, workdir: work, roots: [work], sessionsDir: path.join(tmp, 's'), runsDir: path.join(tmp, 'r') };
  const s = await A.open(bot, { system: '系统提示：中文', hooks });
  const ev = []; s.subscribe(e => ev.push(e.type));
  let first, second, allow, deny;
  play = async (n, emit, run) => {
    await emit(init('c1'));
    first = await hook(run, 'PreInvocation', {}); second = await hook(run, 'PreInvocation', {});
    await emit(step(0, 'user_input', 'DONE'));
    allow = await hook(run, 'PreToolUse', call('run_command', { CommandLine: 'echo 你好' }));
    await emit(tool(1, 'ACTIVE', 'run_command', { CommandLine: 'echo 你好' })); await emit(tool(1, 'DONE', 'run_command', { CommandLine: 'echo 你好' }, { output: '你好' }));
    deny = await hook(run, 'PreToolUse', call('read_file', { Path: 'C:\\Windows\\win.ini' }, 2));
    await emit(tool(2, 'DONE', 'read_file', { Path: 'C:\\Windows\\win.ini' }, { error: { type: 'denied', message: '越界' } }));
    await emit(step(3, 'agent_response', 'ACTIVE', { text_delta: '做' })); await emit(step(3, 'agent_response', 'DONE', { text_delta: '完了' }));
    await emit(done());
  };
  await s.prompt('干活');
  const a = runs[0].args, set = JSON.parse(a[a.indexOf('--settings') + 1]), kept = a[a.lastIndexOf('--add-dir') + 1];
  ok('钩子真跑通：头一次交系统提示，之后不重复', first.out.injectSteps?.[0].systemMessage.systemMessage === '系统提示：中文' && !second.out.injectSteps && first.code === 0, JSON.stringify(first));
  ok('钩子真跑通：放行、拒绝都是正常退出 + 说法', allow.out.decision === 'auto_approve' && allow.code === 0 && deny.out.decision === 'deny' && deny.out.reason === '越界' && deny.code === 0 && seen.some(x => x[1] === 'echo 你好'), JSON.stringify([allow, deny]));
  ok('参数：模型带档位、默认要批准、不花买来的积分、没有跳过权限', a[a.indexOf('--model') + 1] === 'gemini-helium-medium' && set.toolPermission === 'request-review' && set.useG1Credits === false && !a.some(x => /skip-permissions/.test(x)) && runs[0].cwd === work);
  ok('话从标准输入给', runs[0].input.message.content === '干活' && !a.includes('干活'));
  ok('记录：工具、结果、回答都在', s.messages.map(m => m.role).join() === 'user,assistant,toolResult,assistant,toolResult,assistant' && s.getLastAssistantText() === '做完了' && s.messages[4].isError && s.messages[1].content[0].name === 'shell', JSON.stringify(s.messages));
  ok('用量：命中的缓存另算', s.usage.input === 60 && s.usage.cacheRead === 40 && s.usage.output === 8);

  play = async (n, emit, run) => { await hook(run, 'PreInvocation', {}); await emit(init('c1')); await emit(step(0, 'agent_response', 'DONE', { text_delta: '接着' })); await emit(done()); };
  await s.prompt('再来');
  ok('第二句接着同一段', runs[1].args[runs[1].args.indexOf('--conversation') + 1] === 'c1');

  // 三道保险
  play = async (n, emit) => { await emit(init('c1')); await emit(tool(1, 'ACTIVE', 'run_command', { CommandLine: 'del x' })); await emit(done()); };
  await s.prompt('没报到');
  ok('钩子没来报到：掐掉并说明', runs[2].killed && /没有先来 Mass 报到/.test(s.messages.at(-1).errorMessage), JSON.stringify(s.messages.at(-1)));
  play = async (n, emit, run) => { await hook(run, 'PreInvocation', {}); await emit(init('c1')); await emit(tool(1, 'ACTIVE', 'run_command', {})); await emit(tool(1, 'DONE', 'run_command', {}, { output: 'x' })); await emit(done()); };
  await s.prompt('没问就做');
  ok('有一步没来问过就做了：掐掉并说明', runs[3].killed && /没先问 Mass/.test(s.messages.at(-1).errorMessage));
  let gone;
  play = async (n, emit, run) => { s.reg.dispose(); gone = await hook(run, 'PreToolUse', call('run_command', { CommandLine: 'dir' })); };
  await s.prompt('Mass 不在了');
  ok('问不到 Mass：命令行自己回「拒」，还是正常退出', gone.out.decision === 'deny' && gone.code === 0, JSON.stringify(gone));
  s.dispose();
  ok('用完收走小文件夹（里面有地址）', !fs.existsSync(kept));

  // 插话、问用户、出错
  const s2 = await A.open(bot, { system: 's', hooks });
  play = async (n, emit, run) => {
    await hook(run, 'PreInvocation', {}); await emit(init('c2'));
    if (run.input.message.content === '改主意') { await emit(step(0, 'agent_response', 'DONE', { text_delta: '按新的' })); return emit(done()); }
    await hook(run, 'PreToolUse', call('run_command', { CommandLine: 'a' })); await emit(tool(1, 'ACTIVE', 'run_command', { CommandLine: 'a' }));
    await s2.steer('改主意'); await emit(tool(1, 'DONE', 'run_command', { CommandLine: 'a' }, { output: '1' })); await emit(step(2, 'agent_response', 'DONE', { text_delta: '不该看到' }));
  };
  await s2.prompt('写');
  ok('插话：这一步做完就停，带着新话接着', runs.at(-2).killed && s2.getLastAssistantText() === '按新的' && !s2.messages.some(m => m.errorMessage));
  play = async (n, emit, run) => { await hook(run, 'PreInvocation', {}); await emit(done({ status: 'ERROR', response: '', error: 'quota exceeded' })); };
  await s2.prompt('x');
  ok('出错原话留下', s2.messages.at(-1).errorMessage === 'quota exceeded');
  s2.dispose();

  play = async (n, emit, run) => { run.no = await hook(run, 'PreToolUse', call('read_file', { Path: path.join(work, 'a') })); await emit(done({ response: '答案' })); };
  ok('单问单答：回答拿到、什么工具都不许、不留东西', await A.ask(bot, { system: 's', prompt: 'p' }) === '答案' && runs.at(-1).no.out.decision === 'deny' && !fs.readdirSync(path.join(agentDir, 'agy')).length);
  A.setExe('');
})().catch(e => { console.log('FAIL 没跑完', e.stack); fail++; }).finally(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 占着就算了 */ }
  console.log(fail ? `${fail} failed` : 'all passed');
  process.exit(fail ? 1 : 0);
});
