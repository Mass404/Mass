// ocgo 的 key 只在 pi 的内存里：不进 process.env、不落盘；bot 的 shell 和 claude/codex 子进程拿不到 MASS_*_KEY。
// 只用假 key，不联网（fetch 被换掉）。输出里不打印任何环境变量的值。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const KEY_RE = /^MASS_.*_KEY$/i;
const dropKeys = () => { for (const k of Object.keys(process.env)) if (KEY_RE.test(k)) delete process.env[k]; };
dropKeys();   // 跑测试的 shell 里可能有真 key，先拿掉

let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };
const envKeyNames = () => Object.keys(process.env).filter(k => KEY_RE.test(k));
const holds = (dir, needle) => fs.readdirSync(dir, { recursive: true }).some(f => {
  const p = path.join(dir, String(f));
  return fs.statSync(p).isFile() && fs.readFileSync(p, 'utf8').includes(needle);
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-key-test-'));
const agentDir = path.join(tmp, 'agent');
const work = path.join(tmp, 'work');
fs.mkdirSync(work);
const bot = { name: '测试', duty: '', model: 'ocgo/deepseek-v4.1-flash', dir: work, workdir: work, roots: [work], memoryPath: path.join(work, 'MEMORY.md'), sessionsDir: path.join(work, 'sessions'), runsDir: path.join(work, 'runs') };
const A = 'fake-ocgo-key-aaaa1111';
const B = 'fake-ocgo-key-bbbb2222';

let sent = [];
globalThis.fetch = async (input, init) => {
  const headers = new Headers(init?.headers || input?.headers);
  sent.push({ auth: headers.get('authorization'), session: headers.get('x-opencode-session') });
  const chunk = o => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'deepseek-v4.1-flash', ...o })}\n\n`;
  const body = chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '好' }, finish_reason: null }] })
    + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
};

(async () => {
  try {
    // secretenv：名字不分大小写，别的变量（MASS_RUN_ID）不动
    let se = null;
    try { se = require('../src/secretenv'); } catch { /* 改前没有 */ }
    check(!!se, '有 src/secretenv.js');
    if (se) {
      const env = { MASS_OCGO_KEY: 'a', mass_foo_key: 'b', MASS_RUN_ID: 'r', PATH: 'p' };
      check(Object.keys(se.clean(env)).sort().join() === 'MASS_RUN_ID,PATH', 'clean 删掉 MASS_*_KEY（不分大小写），留下 MASS_RUN_ID');
      check(Object.keys(env).length === 4, 'clean 不改传进来的 env');
      const got = se.take(env);
      check(got.MASS_OCGO_KEY === 'a' && got.MASS_FOO_KEY === 'b' && Object.keys(env).sort().join() === 'MASS_RUN_ID,PATH', 'take 读走并从 env 里删掉');
    }

    const pi = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'pi.mjs')).href);
    await pi.init({ agentDir, keys: { ocgo: A } });
    check(envKeyNames().length === 0, 'init 之后 process.env 里没有 key');
    check(!holds(agentDir, A), 'init 之后 models.json / auth.json 等文件里没有 key 值');
    check(!/MASS_OCGO_KEY/.test(fs.readFileSync(path.join(agentDir, 'models.json'), 'utf8')), 'models.json 里不再引用环境变量里的 key');
    check(pi.runnableModels().includes(bot.model), '有 key 时模型可跑');

    let error = null;
    let answer = await pi.ask(bot, { agentDir, system: 's', prompt: 'p' }).catch(e => { error = e; });
    check(!error && answer === '好' && sent.at(-1)?.auth === `Bearer ${A}`, '请求真的带上了内存里的 key' + (error ? `（${error.message}）` : ''));
    check(/^[0-9a-f-]{36}$/.test(sent.at(-1)?.session || ''), 'x-opencode-session 仍从 MASS_RUN_ID 来');

    pi.setKey('ocgo', B);   // 不 await：紧接着的请求也要用新 key
    sent = [];
    answer = await pi.ask(bot, { agentDir, system: 's', prompt: 'p' }).catch(e => { error = e; });
    check(sent.at(-1)?.auth === `Bearer ${B}`, 'setKey 之后立刻用新 key');
    check(envKeyNames().length === 0, 'setKey 之后 process.env 里没有 key');
    check(!holds(tmp, A) && !holds(tmp, B), 'setKey、请求之后落盘的文件里没有 key 值');

    pi.setKey('ocgo', '');
    check(!pi.runnableModels().includes(bot.model), '清掉 key 后变回不可跑');
    sent = [];
    await pi.ask(bot, { agentDir, system: 's', prompt: 'p' }).catch(() => {});
    check(!sent.some(r => r.auth?.includes('fake-ocgo-key')), '清掉 key 后请求不再带旧 key');
    await pi.setKey('ocgo', A);
    check(pi.runnableModels().includes(bot.model), '重新填 key 后又可跑');

    // 第二道：就算 process.env 里有，bot 的 shell 工具起的子进程里也没有
    dropKeys();
    process.env.MASS_OCGO_KEY = 'fake-env-ocgo';
    process.env.MASS_FOO_KEY = 'fake-env-foo';
    process.env.MASS_TEST_CONTROL = 'visible';
    const session = await pi.open(bot, { agentDir, mode: 'run', fresh: true });
    check(session.getActiveToolNames().includes('bash') && !session.getActiveToolNames().includes('powershell'), '默认开着的还是 bash、没多出 powershell');
    const bash = session.agent.state.tools.find(t => t.name === 'bash');
    check(!!bash, '拿得到 bot 会话里真正用的 bash 工具');
    const out = await bash.execute('t1', { command: 'for v in MASS_OCGO_KEY MASS_FOO_KEY MASS_TEST_CONTROL; do if printenv "$v" >/dev/null; then echo "$v=set"; else echo "$v=unset"; fi; done' });
    const text = out.content.map(c => c.text || '').join('');
    check(text.includes('MASS_TEST_CONTROL=set'), '对照：普通变量 bot shell 里看得到');
    check(text.includes('MASS_OCGO_KEY=unset'), 'bot shell 的子进程里没有 MASS_OCGO_KEY');
    check(text.includes('MASS_FOO_KEY=unset'), 'bot shell 的子进程里没有 MASS_FOO_KEY');
    session.dispose();

    // claude / codex 的每个起子进程的地方都显式传过滤后的 env
    for (const f of ['claude.mjs', 'codex.mjs']) {
      const lines = fs.readFileSync(path.join(__dirname, '..', 'src', 'engine', f), 'utf8').split('\n')
        .filter(l => /\b(spawn|execFile)\(/.test(l) && !l.includes("'taskkill'"));
      check(lines.length >= 2 && lines.every(l => l.includes('secretenv.clean(process.env)')), `${f}：${lines.length} 处 spawn/execFile 都过滤了 env`);
    }
    const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
    check(main.includes("require('./secretenv').take(process.env)"), 'main.js 启动时从 process.env 拿走 key');
    check(!/process\.env\.MASS_\w*_KEY/.test(main), 'main.js 不再直接读写 process.env.MASS_*_KEY');
  } finally {
    dropKeys();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
