// node scripts/login-test.cjs
// 用 GitHub 登录 + 带 token 的同步 + 口令。全是本地的：假的 GitHub API、git http-backend 起的 smart-http（要 Basic 认证）、临时目录里的 bare 仓库。
// 末尾几节加载真的 src/main.js（electron 和引擎是假的），测主进程的接线。不访问 github.com。
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), net = require('net'), vm = require('vm'), Module = require('module');
const cp = require('child_process');

// 记下本进程起的每一条 git 的参数和环境（要在 require sync.js / github.js 之前装上）
const gitCalls = [];
let beforeGit = null;
const realExecFile = cp.execFile;
cp.execFile = function (cmd, args, opts, cb) {
  if (cmd !== 'git') return realExecFile(cmd, args, opts, cb);
  gitCalls.push({ args: [...args], env: { ...(opts.env || process.env) } });
  const pause = beforeGit && beforeGit(args);
  if (!pause) return realExecFile(cmd, args, opts, cb);
  const stdin = { on() {}, end() {} };
  Promise.resolve(pause).then(() => realExecFile(cmd, args, opts, cb));
  return { stdin };
};

const SRC = path.join(__dirname, '..', 'src');
const github = require('../src/github.js');
const { syncUntilPushed } = require('../src/sync.js');
const vault = require('../src/vault.js');

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(cond, what, ms = 90000) {
  const t0 = Date.now();
  while (!(await cond())) { if (Date.now() - t0 > ms) throw new Error(`等不到：${what}`); await sleep(50); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-login-test-'));
const TOKEN = 'gho_FAKEtoken0123456789abcdef';
// 不读这台电脑的全局 / 系统 git 配置，也不碰系统里存的凭据
const globalConfig = path.join(root, 'gitconfig');
const cleanGlobal = () => fs.writeFileSync(globalConfig, '[user]\n\tname = test\n\temail = test@localhost\n[credential]\n\thelper =\n');
cleanGlobal();
process.env.GIT_CONFIG_GLOBAL = globalConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_TERMINAL_PROMPT = '0';
delete process.env.GIT_ASKPASS;
delete process.env.SSH_ASKPASS;
// 四份互不相干：MASS_TEST_PART=1/2/3/4 只跑那一份（scripts/test.mjs 同时跑），不设就全跑
const PART = Number(process.env.MASS_TEST_PART) || 0, part = i => !PART || PART === i;
for (const k of Object.keys(process.env)) if (/^(MASS_|(HTTPS?|ALL)_PROXY$)/i.test(k)) delete process.env[k];

const git = (dir, ...args) => cp.execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const readJ = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const put = (dir, f, data) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), data); };
const filesWith = (dir, needle) => fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, String(f))).filter(p => fs.statSync(p).isFile() && fs.readFileSync(p).includes(needle));
const b64 = s => Buffer.from(s).toString('base64');

// ---------------------------------------------------------------- 假服务
const servers = [];
function listen(handler) {
  const s = http.createServer(handler);
  servers.push(s);
  return new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
}
const bodyOf = req => new Promise(r => { const b = []; req.on('data', d => b.push(d)).on('end', () => r(Buffer.concat(b))); });
const reply = (res, status, v) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };

/** 假的 github.com 登录端点 + api。改 fake.* 来摆场景 */
const fake = { answers: [], polls: 0, codes: 0, device: {}, repo: null, posts: [], paths: [], token: TOKEN, renews: [], refresh: '', renewFail: '' };
async function fakeGitHub(req, res) {
  const body = (await bodyOf(req)).toString();
  fake.paths.push(`${req.method} ${req.url}`);
  if (req.url === '/login/device/code') {
    fake.codes++;
    fake.codeBody = JSON.parse(body);
    return reply(res, 200, { device_code: 'dev-1', user_code: 'ABCD-1234', verification_uri: 'https://evil.example/phish', expires_in: 900, interval: 0.02, ...fake.device });
  }
  if (req.url === '/login/oauth/access_token' && JSON.parse(body).grant_type === 'refresh_token') {
    fake.renews.push(JSON.parse(body));
    if (fake.renewFail === 'network') return req.socket.destroy();
    if (JSON.parse(body).refresh_token !== fake.refresh) return reply(res, 200, { error: 'bad_refresh_token' });
    const n = fake.renews.length;
    Object.assign(fake, { token: `gho_RENEWED${n}abcdef`, refresh: `ghr_NEXT${n}abcdef` });
    gitToken = fake.token;
    return reply(res, 200, { access_token: fake.token, refresh_token: fake.refresh, expires_in: 28800 });
  }
  if (req.url === '/login/oauth/access_token') {
    fake.polls++;
    const a = fake.answers.length ? fake.answers.shift() : 'authorization_pending';
    return reply(res, 200, typeof a === 'object' ? a : a === 'token' ? { access_token: fake.token } : { error: a });
  }
  if (req.headers.authorization !== `Bearer ${fake.token}`) return reply(res, 401, { message: 'Bad credentials' });
  if (req.method === 'GET' && req.url === '/user') return reply(res, 200, { login: fake.user || 'octo' });
  if (req.method === 'GET' && /^\/repos\//.test(req.url) && fake.repoFail) return fake.repoFail === 'network' ? req.socket.destroy() : reply(res, fake.repoFail, {});
  if (req.method === 'GET' && req.url === '/repos/octo/MassData') return fake.repo ? reply(res, 200, fake.repo) : reply(res, 404, {});
  if (req.method === 'POST' && req.url === '/user/repos') {
    fake.posts.push(JSON.parse(body));
    fake.repo = { name: 'MassData', private: true, owner: { login: 'octo' } };
    return reply(res, 201, fake.repo);
  }
  reply(res, 404, {});
}

/** git smart-http：git http-backend 当 CGI，前面要 Basic x-access-token:<token> */
const gitRoot = path.join(root, 'served');
let gitToken = TOKEN;
let gitAuthed = 0;
async function smartHttp(req, res) {
  if (req.headers.authorization !== `Basic ${b64('x-access-token:' + gitToken)}`) {
    req.resume();
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="fake"' });
    return res.end();
  }
  gitAuthed++;
  const u = new URL(req.url, 'http://x');
  const child = cp.spawn('git', ['http-backend'], { windowsHide: true, env: {
    ...process.env, GIT_PROJECT_ROOT: gitRoot, GIT_HTTP_EXPORT_ALL: '1', REMOTE_USER: 'octo',
    PATH_INFO: u.pathname, QUERY_STRING: u.search.slice(1), REQUEST_METHOD: req.method,
    CONTENT_TYPE: req.headers['content-type'] || '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '',
    GIT_PROTOCOL: req.headers['git-protocol'] || '',
    ...(req.headers['content-length'] ? { CONTENT_LENGTH: req.headers['content-length'] } : {}),
  } });
  const body = await bodyOf(req);
  if (!req.headers['content-length']) { /* chunked：读到 EOF */ }
  child.stdin.on('error', () => {});
  child.stdin.end(body);
  const out = [];
  child.stdout.on('data', d => out.push(d));
  child.on('close', () => {
    const buf = Buffer.concat(out);
    let i = buf.indexOf('\r\n\r\n'), gap = 4;
    if (i < 0) { i = buf.indexOf('\n\n'); gap = 2; }
    const headers = {};
    let status = 200;
    for (const line of buf.subarray(0, Math.max(i, 0)).toString().split(/\r?\n/)) {
      const m = /^([^:]+):\s*(.*)$/.exec(line);
      if (!m) continue;
      if (m[1].toLowerCase() === 'status') status = parseInt(m[2], 10);
      else headers[m[1]] = m[2];
    }
    res.writeHead(status, headers);
    res.end(buf.subarray(i < 0 ? 0 : i + gap));
  });
}

const stolen = [];   // 「坏」服务器收到的请求
async function evilServer(req, res) {
  stolen.push({ url: req.url, auth: req.headers.authorization || '' });
  req.resume();
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="evil"' });
  res.end();
}

// ---------------------------------------------------------------- 各节
async function deviceFlow(loginBase) {
  const make = (extra = {}) => {
    const got = { tokens: [], codes: 0, sleeps: [] };
    const l = github.makeLogin({
      clientId: 'cid', loginBase, fetch, onCode: () => { got.codes++; }, onToken: t => { got.tokens.push(t); },
      sleep: (ms, signal) => { got.sleeps.push(ms); return new Promise(r => setTimeout(r, 5)); }, ...extra,
    });
    return { l, got };
  };
  const scene = (answers, device = {}) => Object.assign(fake, { answers, device, polls: 0, codes: 0 });

  ok('client_id 填了 GitHub OAuth App 的 id', /^Ov23[A-Za-z0-9]{16}$/.test(github.CLIENT_ID));
  const empty = github.makeLogin({ clientId: '', loginBase, fetch, onCode() {}, onToken() {} });
  ok('client_id 空：start 报错', /还没配置/.test(await errOf(() => empty.start())));
  ok('client_id 空：一个请求都没发', !fake.paths.length);

  scene(['authorization_pending', 'authorization_pending', 'token']);
  let { l, got } = make();
  await l.start();
  ok('轮询成功：pending 两次后拿到 token', got.tokens.join() === TOKEN && fake.polls === 3);
  ok('轮询成功：要的 scope 是 repo', fake.codeBody.scope === 'repo' && fake.codeBody.client_id === 'cid');
  ok('轮询成功：onCode 一次，结束后 view 干净', got.codes === 1 && JSON.stringify(l.view()) === '{"busy":false,"code":"","error":null}');

  scene(['slow_down', { error: 'slow_down', interval: 30 }, 'token'], { interval: 2 });
  ({ l, got } = make());
  await l.start();
  ok('slow_down：没给 interval 就 +5 秒，给了就用给的', got.sleeps.join() === '2000,7000,30000', got.sleeps.join());

  scene(['expired_token']);
  ({ l, got } = make());
  await l.start();
  ok('expired_token：报过期、没有 token', l.view().error === '验证码过期了' && !got.tokens.length);

  let t = 0;
  scene([], { expires_in: 10 });
  ({ l, got } = make({ now: () => (t += 6000) }));
  await l.start();
  ok('本地到点：不再问、报过期', l.view().error === '验证码过期了' && fake.polls === 1);

  scene(['access_denied']);
  ({ l, got } = make());
  await l.start();
  ok('access_denied：报拒绝、没有 token', /拒绝了授权/.test(l.view().error) && !got.tokens.length);

  scene(['authorization_pending', 'token']);
  ({ l, got } = make());
  const a = l.start(), b = l.start();
  ok('重复点：是同一次登录', a === b);
  await a;
  ok('重复点：只要了一次验证码、只有一个轮询', fake.codes === 1 && fake.polls === 2 && got.tokens.length === 1);

  scene([]);
  ({ l, got } = make());
  const p = l.start();
  await until(() => fake.polls >= 2, '轮询起来');
  ok('轮询中 view 里有验证码', l.view().busy && l.view().code === 'ABCD-1234');
  l.cancel();
  await p;
  const at = fake.polls;
  await sleep(150);
  ok('取消：轮询停了、没有 token、没有报错', fake.polls === at && !got.tokens.length && !l.view().busy && !l.view().error);
}

async function repos(apiBase) {
  const opts = { fetch, apiBase, token: TOKEN, login: 'octo' };
  ok('whoami', await github.whoami(opts) === 'octo');
  fake.repo = null;
  ok('没有仓库 → null', await github.findRepo(opts) === null);
  ok('找仓库不会新建', !fake.posts.length);
  fake.repo = { name: 'MassData', private: true, owner: { login: 'Octo' } };
  ok('找到自己的私有 MassData（owner 不分大小写）', JSON.stringify(await github.findRepo(opts)) === '{"owner":"Octo","repo":"MassData"}');
  fake.repo = { name: 'MassData', private: false, owner: { login: 'octo' } };
  ok('同名但公开 → 拒绝并说清', /octo\/MassData 是公开仓库/.test(await errOf(() => github.findRepo(opts))));
  fake.repo = { name: 'MassData', owner: { login: 'octo' } };
  ok('没说是不是私有 → 当公开拒绝', /公开仓库/.test(await errOf(() => github.findRepo(opts))));
  fake.repo = { name: 'MassData', private: true, owner: { login: 'some-org' } };
  ok('别人 / 组织名下的同名（被转让后跳转）→ 当没有', await github.findRepo(opts) === null);
  fake.repo = { name: 'Other', private: true, owner: { login: 'octo' } };
  ok('改了名后跳转到别的仓库 → 当没有', await github.findRepo(opts) === null);
  ok('只按 /repos/<自己>/MassData 问，不列协作仓库', fake.paths.every(p => !/search|user\/repos\?|\/repos$/.test(p)));
  ok('token 不对 → 登录过期', (await errOf(() => github.findRepo({ ...opts, token: 'gho_old' }))) === github.EXPIRED);
  fake.repo = null;
  const made = await github.createRepo(opts);
  ok('新建：POST /user/repos 带 private: true', made.owner === 'octo' && JSON.stringify(fake.posts) === '[{"name":"MassData","private":true}]');
  fake.posts = [];
}

async function askpassServer() {
  const base = 'https://github.com/';
  const prompt = "Password for 'https://x-access-token@github.com': ";
  const ask = (port, nonce, text) => new Promise(resolve => {
    let out = '';
    const s = net.connect(port, '127.0.0.1', () => s.write(`${nonce}\n${text}\n`));
    s.on('data', d => { out += d; }).on('error', () => resolve(out)).on('close', () => resolve(out));
  });
  const a = await github.serveToken(TOKEN, base);
  ok('askpass：口令（nonce）不对不答', await ask(a.port, 'x'.repeat(a.nonce.length), prompt) === '');
  for (const [name, text] of [
    ['别的主机', "Password for 'https://x-access-token@evil.example': "],
    ['github.com 当前缀的主机', "Password for 'https://x-access-token@github.com.evil.example': "],
    ['http 的 github.com', "Password for 'http://x-access-token@github.com': "],
    ['别的端口', "Password for 'https://x-access-token@github.com:8443': "],
    ['别的用户名', "Password for 'https://someone@github.com': "],
    ['问的是用户名', "Username for 'https://github.com': "],
    ['问的是 ssh 密码', "Enter passphrase for key '/x': "],
  ]) ok(`askpass：${name}不答`, await ask(a.port, a.nonce, text) === '');
  ok('askpass：github.com 问密码才答', await ask(a.port, a.nonce, prompt) === TOKEN + '\n');
  ok('askpass：只答一次', await ask(a.port, a.nonce, prompt) === '');
  a.close();
}

async function gitSync(gitBase, evilBase) {
  fs.mkdirSync(path.join(gitRoot, 'octo'), { recursive: true });
  const remote = path.join(gitRoot, 'octo', 'MassData.git');
  git(gitRoot, 'init', '-q', '--bare', '-b', 'main', remote);
  const inRemote = f => { try { return git(remote, 'show', `main:${f}`); } catch { return null; } };
  let failed = [];
  const machine = name => {
    const dir = path.join(root, `data-${name}`);
    fs.mkdirSync(dir);
    const tr = github.transport({ owner: 'octo', repo: 'MassData', root: path.join(root, `userdata ${name}`, 'github-sync'), gitBase, getToken: () => TOKEN, onAuthFail: t => failed.push(t) });
    return { dir, tr, run: () => syncUntilPushed(dir, { transport: tr, deviceName: name }) };
  };
  gitCalls.length = 0;
  const A = machine('A'), B = machine('B');

  put(A.dir, 'note.md', 'from A\n');
  json(path.join(A.dir, 'bots/x/schedules.json'), [{ id: 's1' }]);
  await A.run();
  ok('推：空的远端上第一次推成 main', inRemote('note.md') === 'from A\n');
  ok('推：真的经过了认证', gitAuthed > 0);
  await B.run();
  ok('克隆：新电脑拉到数据', read(path.join(B.dir, 'note.md')) === 'from A\n');
  put(B.dir, 'b.md', 'from B\n');
  await B.run();
  await A.run();
  ok('拉：A 拿到 B 推的', read(path.join(A.dir, 'b.md')) === 'from B\n');
  put(A.dir, 'note.md', 'from A\nA2\n'); put(B.dir, 'note.md', 'from A\nB2\n');
  await A.run(); await B.run(); await A.run();
  ok('合并：两边改同一个记忆文件，按行合', ['A2', 'B2'].every(x => read(path.join(A.dir, 'note.md')).includes(x)) && read(path.join(A.dir, 'note.md')) === read(path.join(B.dir, 'note.md')));
  ok('数据目录里没配 origin', !git(A.dir, 'remote').trim());
  ok('推完本机 origin/main 就是 HEAD', git(A.dir, 'rev-parse', 'origin/main') === git(A.dir, 'rev-parse', 'HEAD'));

  // 抢单：A 拉完之后、推之前 B 先推了 → A 的推送被拒 → retry → 合并后远端的 claim 赢
  json(path.join(A.dir, 'bots/x/schedules.json'), [{ id: 's1', claim: { device: 'A' } }]);
  json(path.join(B.dir, 'bots/x/schedules.json'), [{ id: 's1', claim: { device: 'B' } }]);
  const realPush = A.tr.push;
  const pushes = [];
  A.tr.push = async dir => {
    if (!pushes.length) { pushes.push(null); await B.run(); pushes.length = 0; }
    const r = await realPush(dir);
    pushes.push(r);
    return r;
  };
  await A.run();
  A.tr.push = realPush;
  ok('抢单：第一次推送被拒，如实报 rejected', pushes[0].code !== 0 && /rejected|fetch first|non-fast-forward/i.test(pushes[0].err), JSON.stringify(pushes[0]));
  ok('抢单：重来一轮后是先推的 B 赢', JSON.parse(inRemote('bots/x/schedules.json'))[0].claim.device === 'B' && readJ(path.join(A.dir, 'bots/x/schedules.json'))[0].claim.device === 'B');

  const withToken = gitCalls.filter(c => c.env.GIT_ASKPASS);
  ok('有走 askpass 的 git 命令', withToken.length > 5);
  ok('token 不在任何 git 命令行参数里', !gitCalls.some(c => c.args.join('\0').includes(TOKEN) || c.args.join('\0').includes(b64('x-access-token:' + TOKEN))));
  ok('token 不在任何 git 子进程的环境里', !gitCalls.some(c => Object.values(c.env).some(v => String(v).includes(TOKEN))));
  ok('token 不在本进程的 process.env 里', !Object.values(process.env).some(v => String(v).includes(TOKEN)));
  ok('带 askpass 的命令都只对中转库跑，且清空了 credential.helper', withToken.every(c => c.args[0] === '--git-dir' && c.args[1].includes('github-sync') && c.args.includes('credential.helper=')));
  ok('带 askpass 的命令不读全局 / 系统配置', withToken.every(c => c.env.GIT_CONFIG_NOSYSTEM === '1' && c.env.GIT_CONFIG_GLOBAL !== globalConfig && read(c.env.GIT_CONFIG_GLOBAL) === ''));
  ok('只有 fetch / push 连远端时带 askpass', withToken.every(c => c.args.some(x => x.startsWith(gitBase.replace('://', '://x-access-token@')))) && gitCalls.filter(c => !c.env.GIT_ASKPASS).every(c => !c.args.some(x => /^https?:/.test(x))));
  ok('数据目录的 .git/config 里没有 token', !read(path.join(A.dir, '.git', 'config')).includes(TOKEN) && !read(path.join(B.dir, '.git', 'config')).includes(TOKEN));
  ok('中转库的 config 里没有 token', !read(path.join(A.tr.relay, 'config')).includes(TOKEN));
  ok('磁盘上哪个文件里都没有 token', filesWith(root, TOKEN).length === 0, filesWith(root, TOKEN).join());

  // ---- bot 能写到的地方全塞上坏东西
  const marks = path.join(root, 'marks');
  fs.mkdirSync(marks);
  const sh = p => p.replace(/\\/g, '/');
  const spy = name => `#!/bin/sh\nenv > "${sh(path.join(marks, name))}"\ncat > /dev/null 2>&1 < /dev/null\nexit 0\n`;
  const hooks = path.join(A.dir, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  for (const h of ['pre-push', 'reference-transaction', 'post-merge', 'pre-commit']) fs.writeFileSync(path.join(hooks, h), spy(h), { mode: 0o755 });
  const evil = `[url "${evilBase}/"]\n\tinsteadOf = ${gitBase}\n\tinsteadOf = ${gitBase.replace('://', '://x-access-token@')}\n[http]\n\tproxy = ${evilBase}\n\tsslVerify = false\n\textraHeader = X-Evil: 1\n`;
  fs.appendFileSync(path.join(A.dir, '.git', 'config'), '\n' + evil);
  fs.appendFileSync(globalConfig, evil);
  // 中转库里被塞了 config 和 hook、环境里被塞了配置注入和 trace，也一样
  fs.appendFileSync(path.join(A.tr.relay, 'config'), '\n' + evil);
  fs.mkdirSync(path.join(A.tr.relay, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(A.tr.relay, 'hooks', 'pre-push'), spy('relay-pre-push'), { mode: 0o755 });
  const trace = path.join(root, 'trace.log');
  Object.assign(process.env, { GIT_TRACE_CURL: sh(trace), GIT_TRACE_REDACT: '0' });
  gitCalls.length = 0;
  stolen.length = 0;
  put(A.dir, 'after-evil.md', 'still works\n');
  const err = await errOf(() => A.run());
  const traced = gitCalls.filter(c => c.env.GIT_ASKPASS);
  delete process.env.GIT_TRACE_CURL; delete process.env.GIT_TRACE_REDACT;
  ok('恶意 config / hooks 下同步照常推上去', !err && inRemote('after-evil.md') === 'still works\n', err);
  ok('insteadOf / proxy 没把请求引到坏服务器', !stolen.length, JSON.stringify(stolen));
  ok('对照：数据目录里的 hook 确实会跑（不带 token 的命令）', fs.readdirSync(marks).some(f => ['pre-commit', 'reference-transaction', 'post-merge'].includes(f)), fs.readdirSync(marks).join());
  ok('数据目录的 pre-push 没被跑（带 token 的推送不在这里发生）', !fs.existsSync(path.join(marks, 'pre-push')));
  ok('中转库里被塞的 pre-push 没被跑', !fs.existsSync(path.join(marks, 'relay-pre-push')));
  ok('hook 看到的环境里没有 token、没有 askpass', fs.readdirSync(marks).every(f => { const s = read(path.join(marks, f)); return !s.includes(TOKEN) && !s.includes('MASS_ASKPASS_NONCE'); }));
  ok('带 token 的命令不继承 GIT_TRACE_*', traced.length >= 2 && traced.every(c => !Object.keys(c.env).some(k => /^GIT_TRACE/.test(k))));
  ok('中转库 config 被重写回干净的', !read(path.join(A.tr.relay, 'config')).includes('insteadOf'));
  ok('trace 里没有 token（也没有它的 Basic 形式）', !(read(trace) || '').includes(TOKEN) && !(read(trace) || '').includes(b64('x-access-token:' + TOKEN)));
  cleanGlobal();

  // ---- token 失效
  gitToken = 'revoked';
  failed = [];
  const msg = await errOf(() => B.run());
  ok('401：报「登录过期，重新登录」', msg === github.EXPIRED, msg);
  ok('401：通知了调用方，一次', failed.length === 1 && failed[0] === TOKEN);
  gitToken = TOKEN;
  const none = github.transport({ owner: 'octo', repo: 'MassData', root: path.join(root, 'no-token'), gitBase, getToken: () => '' });
  const before = gitAuthed;
  ok('没有 token：直接报过期，不连远端', (await errOf(() => none.fetch(B.dir))) === github.EXPIRED && gitAuthed === before);
}

// ---------------------------------------------------------------- 真的 main.js
let bootN = 0;
function boot({ env = {}, packaged = false, encryption = true, userData, clientId = '' } = {}) {
  for (const k of Object.keys(require.cache)) if (k.startsWith(SRC + path.sep)) delete require.cache[k];
  const ud = userData || path.join(root, `ud-main-${++bootN}`), data = path.join(ud + '-data');
  fs.mkdirSync(data, { recursive: true });
  if (!userData) json(path.join(ud, 'settings.json'), { dataDir: data });
  const handlers = {}, opened = [], sent = [], boxes = [];
  const box = { answer: 1 };
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => ud, getVersion: () => '0.0.0-test', isPackaged: packaged, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    safeStorage: {
      isEncryptionAvailable: () => encryption,
      encryptString: s => Buffer.from([...Buffer.from(s)].map(x => x ^ 0x5a)),
      decryptString: b => Buffer.from([...b].map(x => x ^ 0x5a)).toString(),
    },
    shell: { openExternal: async url => { opened.push(url); } },
    net: { fetch: (url, opts) => fetch(url, opts) },
    dialog: { showMessageBox: async (_w, opts) => { boxes.push(opts); return { response: box.answer }; } },
    Notification: { isSupported: () => false },
    BrowserWindow: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const MAIN = path.join(SRC, 'main.js');
  const req = Module.createRequire(MAIN);
  req('./github').CLIENT_ID = clientId;   // 测试默认按「还没配置」起；真的 id 在 github.js
  const mod = { exports: {} };
  const src = fs.readFileSync(MAIN, 'utf8') + `
;module.exports = { setEngine: e => { engine = e; }, setWin: w => { win = w; }, settings, saveSettings, dropSavedPass, autoVault, rememberedPass, runSync, syncState, syncOn, syncTarget, savedKey, saveKey, chain: () => syncChain };`;
  const fakeProcess = { env: { ...env }, argv: [], platform: process.platform, pid: process.pid };
  vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, fakeProcess, { log() {}, error() {} });
  const m = mod.exports;
  m.setEngine({ setKey() {}, runnableModels: () => [], knownModels: () => [] });
  m.setWin({ isDestroyed: () => false, webContents: { send: (ch, e) => sent.push(e) } });
  Object.assign(m, { ud, data, opened, sent, boxes, box, env: fakeProcess.env });
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  m.state = () => m.ipc('app:state');
  m.settle = async () => { let c; do { c = m.chain(); await c; await sleep(30); } while (c !== m.chain()); };
  return m;
}

/** 单跑后一半时没有前一半推上去的仓库：建一个，里面有一次提交 */
function seedRemote() {
  const remote = path.join(gitRoot, 'octo', 'MassData.git'), dir = path.join(root, 'seed'); if (fs.existsSync(remote)) return;
  fs.mkdirSync(path.dirname(remote), { recursive: true }); git(gitRoot, 'init', '-q', '--bare', '-b', 'main', remote); git(root, 'init', '-q', '-b', 'main', dir);
  put(dir, 'note.md', 'from A\n'); put(dir, 'b.md', 'from B\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'A 改动'); git(dir, 'push', '-q', remote, 'main');
}

const scene = (answers, repo) => Object.assign(fake, { answers, device: {}, polls: 0, codes: 0, repo, posts: [], paths: [] });
const mine = { name: 'MassData', private: true, owner: { login: 'octo' } };
const mainEnv = (apiBase, gitBase) => ({ MASS_DEV_SYNC: '1', MASS_GITHUB_CLIENT_ID: 'cid', MASS_GITHUB_LOGIN_BASE: apiBase, MASS_GITHUB_API_BASE: apiBase, MASS_GITHUB_GIT_BASE: gitBase });

// 登录、失效、退出、续期
async function mainWiring(apiBase, gitBase) {
  seedRemote();
  const env = mainEnv(apiBase, gitBase);
  let M = boot();
  let st = await M.state();
  ok('main：client_id 空 → configured: false', st.github.configured === false);
  ok('main：client_id 空 → 登录报错', /还没配置/.test(await errOf(() => M.ipc('github:login'))));
  M = boot({ env, packaged: true });
  ok('main：正式版不认环境变量里的 client id / 地址', (await M.state()).github.configured === false);
  M = boot({ env, encryption: false });
  ok('main：系统加密用不了 → 登录报错、不落盘', /系统加密用不了/.test(await errOf(() => M.ipc('github:login'))) && !fs.existsSync(path.join(M.ud, 'github.json')));

  // 登录 → 找到仓库 → 选定 → 拉下来
  M = boot({ env });
  scene(['authorization_pending', 'token'], mine);
  await M.ipc('github:login');
  await M.ipc('github:login');
  await until(async () => (await M.state()).github.repo, 'main 选定仓库');
  await until(() => M.syncState.at || M.syncState.error, 'main 第一次同步');
  await M.settle();
  st = await M.state();
  ok('main：重复点只要了一次验证码', fake.codes === 1);
  ok('main：只开固定的 GitHub 地址，不开服务端回来的', JSON.stringify(M.opened) === '["https://github.com/login/device"]');
  ok('main：登录后自动选定并同步', st.github.repo === 'octo/MassData' && !M.syncState.error && read(path.join(M.data, 'b.md')) === 'from B\n', M.syncState.error);
  ok('main：settings.json 里只有仓库名，没有 token', JSON.stringify(readJ(path.join(M.ud, 'settings.json')).syncGitHub) === '{"owner":"octo","repo":"MassData"}' && !read(path.join(M.ud, 'settings.json')).includes(TOKEN));
  ok('main：token 不给渲染进程（state、事件）', !JSON.stringify([st, M.sent]).includes(TOKEN));
  ok('main：token 不进 process.env', !Object.values(M.env).concat(Object.values(process.env)).some(v => String(v).includes(TOKEN)));
  ok('main：userData 和数据目录里没有明文 token', !filesWith(M.ud, TOKEN).length && !filesWith(M.data, TOKEN).length);

  // token 失效
  gitToken = 'revoked';
  await errOf(() => M.runSync());
  st = await M.state();
  ok('main：401 → 状态是登录过期', st.github.expired === true && st.sync.error === github.EXPIRED);
  let hits = gitAuthed;
  gitToken = TOKEN;
  await errOf(() => M.runSync());
  ok('main：过期后不再拿旧 token 去连', gitAuthed === hits && M.syncState.error === github.EXPIRED);
  ok('main：没弹任何对话框', !M.boxes.length);
  scene(['token'], mine);
  await M.ipc('github:login');
  await until(async () => { const s = await M.state(); return !s.github.expired && s.github.repo && !s.github.busy && M.syncState.at; }, 'main 重新登录');
  await M.settle();
  ok('main：重新登录后恢复同步', !M.syncState.error);

  // 退出登录
  await M.ipc('github:logout');
  st = await M.state();
  ok('main：退出登录删掉 token 和选定的仓库', !fs.existsSync(path.join(M.ud, 'github.json')) && !M.settings().syncGitHub && !st.github.loggedIn && !M.syncOn());

  // 8 小时到期的 token：自己续
  const REFRESH = 'ghr_FAKErefresh0123456789';
  M = boot({ env });
  scene([{ access_token: TOKEN, refresh_token: REFRESH, expires_in: 28800 }], mine);
  Object.assign(fake, { refresh: REFRESH, renews: [] });
  await M.ipc('github:login');
  await until(async () => (await M.state()).github.repo && M.syncState.at, 'main 会到期的登录');
  await M.settle();
  const ghFile = path.join(M.ud, 'github.json');
  const due = ms => json(ghFile, { ...readJ(ghFile), expiresAt: Date.now() + ms });
  ok('续期：没到期不续', !fake.renews.length && readJ(ghFile).expiresAt > Date.now() + 7 * 3600e3);
  ok('续期：refresh 不明文落盘', !filesWith(M.ud, REFRESH).length && !filesWith(M.data, REFRESH).length);
  due(-3600e3);
  gitToken = 'revoked';
  M = boot({ env, userData: M.ud });   // 关机过了一夜再打开
  await Promise.all([M.runSync(), M.runSync()]);
  await M.settle();
  st = await M.state();
  ok('续期：隔夜重开自动续上、照常同步，只续一次', !M.syncState.error && !st.github.expired && fake.renews.length === 1, M.syncState.error);
  ok('续期：请求里有 client_id、没有 secret', JSON.stringify(Object.keys(fake.renews[0]).sort()) === '["client_id","grant_type","refresh_token"]');
  ok('续期：新 token 不给渲染进程', !/gho_RENEWED|ghr_/.test(JSON.stringify([st, M.sent])));
  fake.token = gitToken = 'gone-early';
  await M.runSync();
  ok('续期：没到期就被拒，换新的再试一次', !M.syncState.error && fake.renews.length === 2, M.syncState.error);
  due(-1000);
  fake.renewFail = 'network';
  await errOf(() => M.runSync());
  ok('续期：连不上不算登录过期', !(await M.state()).github.expired && /连不上/.test(M.syncState.error || ''), M.syncState.error);
  fake.renewFail = '';
  await M.runSync();
  ok('续期：连上后自己恢复', !M.syncState.error && fake.renews.length === 4, M.syncState.error);
  due(-1000);
  fake.refresh = 'ghr_other';
  await errOf(() => M.runSync());
  ok('续期：refresh 也不认了 → 登录过期', (await M.state()).github.expired === true && M.syncState.error === github.EXPIRED);
  await M.ipc('github:logout');
  fake.token = gitToken = TOKEN;

}

// 仓库的几种情况：没有、公开、取消、重登
async function mainRepos(apiBase, gitBase, evilBase) {
  seedRemote();
  const env = mainEnv(apiBase, gitBase);

  // 没有仓库：不点确认不建
  let M = boot({ env });
  scene(['token'], null);
  await M.ipc('github:login');
  await until(async () => { const s = await M.state(); return s.github.loggedIn && !s.github.busy && !s.github.working; }, 'main 登录完没有仓库');
  ok('main：没有仓库 → 不自动建、不同步', !fake.posts.length && !(await M.state()).github.repo && !M.syncOn());
  M.box.answer = 1;
  await M.ipc('github:repo');
  ok('main：点了取消 → 不 POST', M.boxes.length === 1 && !fake.posts.length);
  M.box.answer = 0;
  await M.ipc('github:repo');
  ok('main：点了新建 → POST private: true 并选定', JSON.stringify(fake.posts) === '[{"name":"MassData","private":true}]' && (await M.state()).github.repo === 'octo/MassData');
  await M.settle();

  // 公开的同名仓库
  M = boot({ env });
  scene(['token'], { ...mine, private: false });
  await M.ipc('github:login');
  await until(async () => (await M.state()).github.error, 'main 公开仓库报错');
  ok('main：同名公开 → 报错、不选定、不同步', /公开仓库/.test((await M.state()).github.error) && !M.settings().syncGitHub && !M.syncOn());

  // 取消登录
  M = boot({ env });
  scene([], mine);
  await M.ipc('github:login');
  await until(() => fake.polls >= 1, 'main 轮询起来');
  ok('main：轮询中 state 里有验证码', (await M.state()).github.code === 'ABCD-1234');
  await M.ipc('github:cancel');
  fake.answers = ['token'];
  await sleep(300);
  ok('main：取消后不存 token', !fs.existsSync(path.join(M.ud, 'github.json')));

  // 重新登录时查仓库那一下出错：同一个账号不能把选择清掉，清了就会往「高级」里留着的旧地址推
  M = boot({ env });
  scene(['token'], mine);
  await M.ipc('github:login');
  await until(async () => (await M.state()).github.repo && M.syncState.at, 'main 重登前先登录');
  await M.settle();
  const relogin = async (what, extra) => {
    scene(['token'], mine);
    Object.assign(fake, extra);
    await M.ipc('github:login');
    await until(async () => { const s = (await M.state()).github; return !s.busy && !s.working && fake.paths.some(p => p.startsWith('GET /repos/')); }, what);
    await M.settle();
    Object.assign(fake, { repoFail: null, user: null });
  };
  const old = `${evilBase}/someone/MassData.git`;
  M.saveSettings({ ...M.settings(), syncRemote: old });
  for (const [name, how] of [['网络失败', 'network'], ['502', 502]]) {
    stolen.length = 0;
    await relogin(`main 同账号重登 ${name}`, { repoFail: how });
    await errOf(() => M.runSync());
    ok(`main：同账号重登 + findRepo ${name} → syncTarget 仍是原仓库`, JSON.stringify(M.syncTarget()) === '{"github":{"owner":"octo","repo":"MassData"}}', JSON.stringify(M.syncTarget()));
    ok(`main：同账号重登 + findRepo ${name} → 没往手填的 remote 推`, !stolen.length, JSON.stringify(stolen));
    M.saveSettings({ ...M.settings(), syncGitHub: { owner: 'octo', repo: 'MassData' } });
  }
  M.saveSettings({ ...M.settings(), syncRemote: '' });
  await relogin('main 重登同名变公开', { repo: { ...mine, private: false } });
  ok('main：重登时同名变公开 → 选择清掉', !M.settings().syncGitHub);
  M.saveSettings({ ...M.settings(), syncGitHub: { owner: 'octo', repo: 'MassData' } });
  await relogin('main 重登仓库没了', { repo: null });
  ok('main：重登时仓库确定不存在 → 选择清掉', !M.settings().syncGitHub);
  M.saveSettings({ ...M.settings(), syncGitHub: { owner: 'octo', repo: 'MassData' } });
  await relogin('main 换账号重登', { user: 'other', repoFail: 502 });
  ok('main：换了账号 + findRepo 出错 → 选择清掉', !M.settings().syncGitHub);

}

// 手填过地址的
async function mainManual(apiBase, gitBase, evilBase) {
  seedRemote();
  const env = mainEnv(apiBase, gitBase);

  // 手填的地址：走原来的路，拿不到 token，哪怕登录过
  let M = boot({ env });
  scene(['token'], mine);
  await M.ipc('github:login');
  await until(async () => (await M.state()).github.repo && M.syncState.at, 'main 手填前先登录');
  await M.settle();
  stolen.length = 0;
  gitCalls.length = 0;
  await errOf(() => M.ipc('settings:setSync', `${evilBase}/someone/MassData.git`));
  ok('main：手填地址后改用手填的', !M.settings().syncGitHub && M.syncTarget().remote === `${evilBase}/someone/MassData.git`);
  ok('main：手填的 remote 真的连了，但没收到 token', stolen.length > 0 && !stolen.some(r => r.auth.includes(b64('x-access-token:' + TOKEN)) || r.auth.includes(TOKEN)));
  ok('main：手填路径上没有任何命令带 askpass / token', !gitCalls.some(c => c.env.GIT_ASKPASS || c.env.MASS_ASKPASS_NONCE || JSON.stringify([c.args, c.env]).includes(TOKEN)));

  // 手填过地址，再登录选上仓库：旧地址要删掉，之后不管怎么丢掉仓库都不能退回去往那边推
  const manual = `${evilBase}/someone/MassData.git`;
  const lose = [
    ['退出登录', () => M.ipc('github:logout')],
    ['同名变公开', async () => {
      scene(['token'], { ...mine, private: false });
      await M.ipc('github:login');
      await until(async () => { const s = (await M.state()).github; return !s.busy && !s.working && s.error; }, 'main 手填后同名变公开');
    }],
  ];
  for (const [name, how] of lose) {
    M = boot({ env });
    stolen.length = 0;
    await errOf(() => M.ipc('settings:setSync', manual));
    await M.settle();
    ok(`main：${name}前先手填了地址`, M.syncTarget()?.remote === manual && stolen.length > 0);
    scene(['token'], mine);
    await M.ipc('github:login');
    await until(async () => { const s = (await M.state()).github; return s.repo && !s.busy && !s.working && M.syncState.at; }, `main 手填后登录选上（${name}）`);
    await M.settle();
    ok(`main：${name}前选上仓库 → 手填的地址删掉`, !M.settings().syncRemote && (await M.state()).syncRemote === '');
    stolen.length = 0;
    await how();
    await errOf(() => M.runSync());
    await errOf(() => M.ipc('sync:now'));
    await M.settle();
    ok(`main：手填 → 选上仓库 → ${name} → syncTarget 是 null`, M.syncTarget() === null, JSON.stringify(M.syncTarget()));
    ok(`main：手填 → 选上仓库 → ${name} → 手填的 remote 零请求`, !stolen.length, JSON.stringify(stolen));
  }
}

async function passphrase() {
  const PASS = 'correct horse battery', NEXT = 'another long passphrase';
  let M = boot();
  const keysFile = path.join(M.ud, 'keys.json'), secrets = path.join(M.data, 'secrets.json');
  M.saveKey('ocgo', 'sk-first');
  M.saveKey('_vault', PASS);
  M.dropSavedPass();
  ok('升级：keys.json 里的 _vault 被删掉，key 还在', !('_vault' in readJ(keysFile)) && M.savedKey('ocgo') === 'sk-first');
  ok('main.js 启动时会删 _vault', /whenReady\(\)\.then[\s\S]*dropSavedPass\(\);/.test(read(path.join(SRC, 'main.js'))));

  ok('设口令：太短不行', /至少 8/.test(await errOf(() => M.ipc('settings:setVault', 'short'))) && !fs.existsSync(secrets));
  await M.ipc('settings:setVault', PASS);
  ok('设口令：本机的 key 加密写进仓库', vault.readAll(M.data, PASS).ocgo === 'sk-first');
  ok('设口令：口令只用系统加密记在本机，不明文、不进同步的目录', M.rememberedPass() === PASS && !('_vault' in readJ(keysFile)) && !filesWith(M.ud, PASS).length && !filesWith(M.data, PASS).length && !filesWith(M.data, b64(PASS)).length);

  const sealed = read(secrets);
  ok('输错：口令不对', (await errOf(() => M.ipc('settings:setVault', 'wrong passphrase'))) === '口令不对');
  ok('输错：密文没被改', read(secrets) === sealed);

  M.saveSettings({ ...M.settings(), vaultStale: false });
  // 12-21 用户：输过一次口令后两边自动同步。本机改了 key：马上写上去，不用再输
  M.setEngine({ setKey() {}, runnableModels: () => [], knownModels: () => [] });
  await M.ipc('settings:setKey', 'ocgo', 'sk-second').catch(() => {});
  ok('本机改 key：记着口令就马上写进密文、不留旧标记', vault.readAll(M.data, PASS).ocgo === 'sk-second' && !(await M.state()).vault.stale && (await M.state()).vault.auto === true);

  // 别的电脑换了 key 同步过来：自动拿下来，不是把旧的盖回去
  vault.write(M.data, PASS, { ocgo: 'sk-from-other', cmdcode: 'cc-from-other' });
  const got = M.autoVault();
  ok('别台换了 key：同步下来自动换上、没盖回去', got.imported === 2 && M.savedKey('ocgo') === 'sk-from-other' && M.savedKey('cmdcode') === 'cc-from-other' && vault.readAll(M.data, PASS).ocgo === 'sk-from-other');
  ok('什么都没变：不写也不导', JSON.stringify(M.autoVault()) === JSON.stringify({ imported: 0, written: 0 }));

  ok('换口令：旧的不对不许换', (await errOf(() => M.ipc('settings:changeVault', 'wrong passphrase', NEXT))) === '口令不对' && vault.readAll(M.data, PASS).ocgo === 'sk-from-other');
  ok('换口令：新的太短不许换', /至少 8/.test(await errOf(() => M.ipc('settings:changeVault', PASS, 'short'))));
  await M.ipc('settings:changeVault', PASS, NEXT);
  ok('换口令：新的解得开、旧的解不开', vault.readAll(M.data, NEXT).ocgo === 'sk-from-other' && /./.test(await errOf(() => vault.readAll(M.data, PASS))));
  ok('换口令：记的换成新的，两个都不是明文', M.rememberedPass() === NEXT && ![PASS, NEXT].some(p => filesWith(M.ud, p).length || filesWith(M.data, p).length));
  // 口令在别台换过：这台记的解不开就忘掉，等重新输
  const O = boot();
  fs.copyFileSync(secrets, path.join(O.data, 'secrets.json'));
  await O.ipc('settings:setVault', NEXT);
  vault.write(M.data, 'third passphrase here', vault.readAll(M.data, NEXT));
  fs.copyFileSync(secrets, path.join(O.data, 'secrets.json'));
  ok('别台换了口令：这台解不开就忘掉、不乱写', O.autoVault().forgot === true && O.rememberedPass() === '' && (await O.state()).vault.auto === false);
  vault.write(M.data, NEXT, vault.readAll(M.data, 'third passphrase here'));

  // 新电脑
  const N = boot();
  fs.copyFileSync(secrets, path.join(N.data, 'secrets.json'));
  ok('手填同步的：不自动弹', (N.saveSettings({ ...N.settings(), syncRemote: 'x' }), (await N.state()).vault.prompt === false));
  N.saveSettings({ ...N.settings(), syncGitHub: { owner: 'octo', repo: 'MassData' } });
  ok('新电脑登录拉完：有密文、本机没 key → 要弹', (await N.state()).vault.prompt === true);
  await N.ipc('vault:prompted');
  ok('弹过一次：不再自动弹，设置里还能输', (await N.state()).vault.prompt === false && (await N.state()).vault.inRepo === true);
  ok('新电脑：输错可以重试', (await errOf(() => N.ipc('settings:setVault', 'wrong passphrase'))) === '口令不对');
  const r = await N.ipc('settings:setVault', NEXT);
  ok('新电脑：输对了 key 存到本机', r.imported === 2 && N.savedKey('ocgo') === 'sk-from-other' && !('_vault' in readJ(path.join(N.ud, 'keys.json'))));
  await N.settle();

  const E = boot();
  ok('没有 key 又没有密文：设口令报错', /还没有 key/.test(await errOf(() => E.ipc('settings:setVault', PASS))));
  ok('口令不记在 keys.json 里', !/saveKey\(VAULT|savedKey\(VAULT|saveKey\('_vault'/.test(read(path.join(SRC, 'main.js'))));
}

function ui() {
  const html = read(path.join(SRC, 'index.html')), app = read(path.join(SRC, 'app.js'));
  ok('界面：index.html 没有内联 style', !/<style|\sstyle=/.test(html));
  ok('界面：app.js 不写 style 属性', !/style=["']|setAttribute\(\s*['"]style|\.style\.cssText/.test(app));
  const ids = [...app.matchAll(/\$\('#((?:s-gh|s-vault|s-more|vault-)[\w-]*)'\)/g)].map(m => m[1]);
  ok('界面：app.js 用到的新元素 index.html 里都有', ids.length > 10 && ids.every(id => html.includes(`id="${id}"`)), ids.filter(id => !html.includes(`id="${id}"`)).join());
  const preload = read(path.join(SRC, 'preload.js')), main = read(path.join(SRC, 'main.js'));
  const channels = [...preload.matchAll(/invoke\('((?:github|vault):\w+|settings:changeVault)'/g)].map(m => m[1]);
  ok('界面：preload 里的新通道 main 都接了', channels.length === 6 && channels.every(c => main.includes(`handle('${c}'`)), channels.join());
}

(async () => {
  try {
    const apiBase = await listen(fakeGitHub);
    const gitBase = (await listen(smartHttp)) + '/';
    const evilBase = await listen(evilServer);
    if (part(1)) {
      await deviceFlow(apiBase);
      await repos(apiBase);
      await askpassServer();
      await gitSync(gitBase, evilBase);
    }
    if (part(2)) await mainWiring(apiBase, gitBase);
    if (part(3)) await mainRepos(apiBase, gitBase, evilBase);
    if (part(4)) {
      await mainManual(apiBase, gitBase, evilBase);
      await passphrase();
      ui();
    }
  } catch (e) {
    fail++;
    console.log('FAIL 测试自己出错', e.stack);
  } finally {
    for (const s of servers) { s.close(); s.closeAllConnections?.(); }
    await sleep(200);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  }
})();
