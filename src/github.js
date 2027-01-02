// 用 GitHub 登录来同步：device flow 拿 token，找 / 建自己名下的私有 MassData，带 token 的 git 走私有中转库。
// 不依赖 electron：fetch、地址、token 从哪来都由调用方传（测试里换成假的）。
//
// token 到 git 的路：数据目录的 .git/config 和 hooks 是 bot 写得到的，所以带 token 的 git 从不在数据目录里跑。
//   GitHub ←(token)→ userData 里的 bare 中转库 ←(本地 fetch，不带 token)→ 数据目录
// 带 token 的那几条 git：config 每次重写、不读全局和系统配置、不继承 GIT_*、不跑 hook、清空 credential helper，
// GIT_ASKPASS 是个小脚本，拿一次性的端口 + 口令向主进程要 token，主进程只对指定主机的那一句答一次。
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

/** OAuth App 的 client id。空着 = 这个版本没开 GitHub 登录。 */
const CLIENT_ID = 'Ov23liMs6eSQA43ipXeJ';
const DEFAULTS = { loginBase: 'https://github.com', apiBase: 'https://api.github.com', gitBase: 'https://github.com/' };
const DEVICE_PAGE = 'https://github.com/login/device';   // 只开这个固定地址，不开服务端回来的 verification_uri
const REPO = 'MassData';
const EXPIRED = '登录过期，重新登录';

class AuthError extends Error {
  constructor() { super(EXPIRED); this.auth = true; }
}

// ---------------------------------------------------------------- device flow
const wait = (ms, signal) => new Promise(resolve => {
  if (signal.aborted) return resolve();
  const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  signal.addEventListener('abort', done);
});

/** GitHub 的回答 → { token, refresh, expiresAt }。会到期的 token（8 小时）才带 refresh；不到期的这两项是空的 */
function grantOf(t, at = Date.now()) {
  const secs = Number(t.expires_in) || 0;
  return { token: String(t.access_token), refresh: String(t.refresh_token || ''), expiresAt: secs ? at + secs * 1000 : 0 };
}

/**
 * 用 refresh 换一个新 token。refresh 只能用一次，换到的要马上存。device flow 拿的不用 client secret。
 * GitHub 不认这个 refresh → AuthError（要重新登录）；连不上、5xx → 普通错误（下次再换）
 */
async function renew({ clientId, loginBase, fetch, refresh }) {
  let r, t;
  try {
    r = await fetch(loginBase + '/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'Mass' },
      body: JSON.stringify({ client_id: clientId, grant_type: 'refresh_token', refresh_token: refresh }),
    });
    t = await r.json().catch(() => ({}));
  } catch (e) { throw new Error('连不上 GitHub：' + e.message); }
  if (t.access_token) return grantOf(t);
  if (/^(bad_refresh_token|invalid_grant|expired_token)$/.test(t.error)) throw new AuthError();
  throw new Error('GitHub 登录没续上：' + String(t.error || `回了 ${r.status}`).slice(0, 80));
}

/**
 * 一次只有一个登录在跑。onCode(code) 拿到验证码时调；onToken(token, alive, grant) 授权成功时调（取消了就不调，alive() 查期间有没有被取消，grant 见 grantOf）；onChange() 状态变了就调。
 */
function makeLogin({ clientId, loginBase, fetch, onCode, onToken, onChange = () => {}, sleep = wait, now = Date.now }) {
  let cur = null;      // { ctrl, code, done }
  let error = null;

  async function post(path_, body, signal) {
    const r = await fetch(loginBase + path_, {
      method: 'POST', signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'Mass' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`GitHub 回了 ${r.status}`);
    return r.json();
  }

  async function run(job) {
    const signal = job.ctrl.signal;
    let d;
    try { d = await post('/login/device/code', { client_id: clientId, scope: 'repo' }, signal); }
    catch (e) { throw new Error('连不上 GitHub：' + e.message); }
    if (signal.aborted) return;
    if (!d.device_code || !d.user_code) throw new Error('GitHub 没给验证码' + (d.error ? `：${d.error}` : ''));
    job.code = String(d.user_code);
    onChange();
    await onCode(job.code);
    let interval = Number(d.interval) || 5;
    const deadline = now() + (Number(d.expires_in) || 900) * 1000;
    for (;;) {
      await sleep(interval * 1000, signal);
      if (signal.aborted) return;
      if (now() > deadline) throw new Error('验证码过期了');
      let t;
      try { t = await post('/login/oauth/access_token', { client_id: clientId, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, signal); }
      catch { continue; }   // 网络抖一下：等到过期为止接着问
      if (signal.aborted) return;
      if (t.access_token) return onToken(String(t.access_token), () => !signal.aborted, grantOf(t, now()));
      if (t.error === 'authorization_pending') continue;
      if (t.error === 'slow_down') { interval = Number(t.interval) || interval + 5; continue; }
      if (t.error === 'expired_token') throw new Error('验证码过期了');
      if (t.error === 'access_denied') throw new Error('在 GitHub 上拒绝了授权');
      throw new Error('登录没成：' + String(t.error || '看不懂 GitHub 的回答').slice(0, 80));
    }
  }

  return {
    /** 已经在登录就不再起一个。返回这次登录结束的 promise（错误记在 view().error 里，不 reject） */
    start() {
      if (!clientId) throw new Error('GitHub 登录还没配置');
      if (cur) return cur.done;
      const job = cur = { ctrl: new AbortController(), code: '' };
      error = null;
      job.done = run(job)
        .catch(e => { if (!job.ctrl.signal.aborted) error = e.message; })
        .finally(() => { if (cur === job) { cur = null; onChange(); } });
      onChange();
      return job.done;
    },
    cancel() {
      const job = cur;
      cur = null; error = null;
      job?.ctrl.abort();
      onChange();
    },
    view: () => ({ busy: !!cur, code: cur?.code || '', error }),
  };
}

// ---------------------------------------------------------------- 仓库
async function api(fetch, apiBase, token, method, p, body) {
  let r;
  try {
    r = await fetch(apiBase + p, {
      method,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'Mass', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) { throw new Error('连不上 GitHub：' + e.message); }
  if (r.status === 401) throw new AuthError();
  return r;
}

async function whoami({ fetch, apiBase, token }) {
  const r = await api(fetch, apiBase, token, 'GET', '/user');
  if (!r.ok) throw new Error(`GitHub 回了 ${r.status}`);
  const login = String((await r.json()).login || '');
  if (!/^[A-Za-z0-9_.-]+$/.test(login)) throw new Error('GitHub 没说是谁登录的');
  return login;
}

const eqName = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
function checkRepo(j, login, name = REPO) {
  if (!eqName(j.owner?.login, login) || !eqName(j.name, name)) return null;
  if (j.private !== true) throw Object.assign(new Error(`${j.owner.login}/${j.name} 是公开仓库，不往里同步。改成私有或换个名字`), { isPublic: true });
  return { owner: String(j.owner.login), repo: String(j.name) };
}

/** 这个用户自己名下、叫 MassData 的私有仓库；没有返回 null；同名但公开的抛错 */
async function findRepo({ fetch, apiBase, token, login, name = REPO }) {
  const r = await api(fetch, apiBase, token, 'GET', `/repos/${encodeURIComponent(login)}/${name}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub 回了 ${r.status}`);
  return checkRepo(await r.json(), login, name);   // 改过名 / 转让过的会被 GitHub 转到别的仓库上：owner、name 对不上就当没有
}

async function createRepo({ fetch, apiBase, token, login, name = REPO }) {
  const r = await api(fetch, apiBase, token, 'POST', '/user/repos', { name, private: true });
  if (r.status !== 201) throw new Error(`建不了仓库：GitHub 回了 ${r.status}`);
  const repo = checkRepo(await r.json(), login, name);
  if (!repo) throw new Error('建出来的仓库对不上，没拿来同步');
  return repo;
}

// ---------------------------------------------------------------- 带 token 的 git
// 问一句答一次：端口只在一条 git 命令期间开着，口令对、主机对、问的是密码，才给 token。
const ASKPASS = `#!/bin/bash
exec 3<>"/dev/tcp/127.0.0.1/$MASS_ASKPASS_PORT" || exit 1
printf '%s\\n%s\\n' "$MASS_ASKPASS_NONCE" "$1" >&3
IFS= read -r ans <&3 || exit 1
[ -n "$ans" ] || exit 1
printf '%s\\n' "$ans"
`;
const USER = 'x-access-token';

function promptOk(prompt, base) {
  const m = /^Password for '([^']+)': ?$/.exec(prompt);
  if (!m) return false;
  try {
    const u = new URL(m[1]), b = new URL(base);
    return u.protocol === b.protocol && u.host === b.host && u.username === USER && !u.password;
  } catch { return false; }
}

function serveToken(token, base) {
  const nonce = crypto.randomBytes(24).toString('hex');
  let used = false;
  const sockets = new Set();
  const server = net.createServer(s => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => {});
    s.setTimeout(10000, () => s.destroy());
    let buf = '';
    s.on('data', d => {
      buf += d;
      if (buf.length > 4096) return s.destroy();
      const lines = buf.split('\n');
      if (lines.length < 3) return;
      const got = Buffer.from(lines[0]), want = Buffer.from(nonce);
      const ok = !used && got.length === want.length && crypto.timingSafeEqual(got, want) && promptOk(lines[1], base);
      if (!ok) return s.destroy();
      used = true;
      s.end(token + '\n');
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port, nonce,
      close: () => { server.close(); for (const s of sockets) s.destroy(); },
    }));
  });
}

function runGit(args, env, cwd) {
  return new Promise(resolve => {
    execFile('git', args, { cwd, env, windowsHide: true, timeout: 600000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? -1) : 0, out: String(stdout), err: String(stderr) || (error ? error.message : '') });
    });
  });
}

const lastLine = r => r.err.trim().split('\n').pop() || `git 退出码 ${r.code}`;

/** 带 token 的 git 子进程的环境：不继承 GIT_*（配置注入、trace 会把请求头写出来）和能改 TLS、记密钥的几个变量 */
function networkEnv(env, extra) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(GIT_|MASS_|SSL_|CURL_|SSLKEYLOGFILE$)/i.test(k)) continue;
    out[k] = v;
  }
  return { ...out, ...extra };
}

/**
 * sync.js 用的远端：fetch(dir) 把 GitHub 的分支拉成 dir 里的 origin/*，push(dir) 把 dir 的 HEAD 推成远端 main。
 * getToken() 每次现取（退出登录后立刻拿不到，可以是异步的）；onAuthFail(token) 在 GitHub 不认这个 token 时调，
 * 回一个新的 token 就拿它再试一次，不回就算登录过期。
 */
function transport({ owner, repo, root, gitBase = DEFAULTS.gitBase, getToken, onAuthFail = () => {} }) {
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('仓库名不对');
  const relay = path.join(root, `${owner}__${repo}.git`.toLowerCase());
  const base = new URL(gitBase);
  const url = new URL(`${owner}/${repo}.git`, base);
  url.username = USER;
  const scheme = base.protocol.slice(0, -1);

  async function ensureRelay() {
    fs.mkdirSync(root, { recursive: true });
    if (!fs.existsSync(path.join(relay, 'HEAD'))) {
      const r = await runGit(['init', '-q', '--bare', '-b', 'main', relay], process.env, root);
      if (r.code !== 0) throw new Error('建不了同步用的中转库：' + lastLine(r));
    }
  }

  async function withToken(args) {
    const token = await getToken();
    if (!token) throw new AuthError();
    const r = await once(args, token);
    if (!refused(r)) return r;
    const next = await onAuthFail(token);
    if (!next || next === token) throw new AuthError();
    const again = await once(args, next);
    if (refused(again)) throw new AuthError();
    return again;
  }
  const refused = r => r.code !== 0 && /Authentication failed for/.test(r.err);

  async function once(args, token) {
    fs.writeFileSync(path.join(relay, 'config'), '[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = true\n');
    fs.rmSync(path.join(relay, 'config.worktree'), { force: true });
    const askpass = path.join(root, 'askpass.sh'), empty = path.join(root, 'gitconfig-empty');
    fs.writeFileSync(askpass, ASKPASS, { mode: 0o700 });
    fs.writeFileSync(empty, '');
    const ask = await serveToken(token, gitBase);
    try {
      const env = networkEnv(process.env, {
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: empty, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C',
        GIT_ASKPASS: askpass, MASS_ASKPASS_PORT: String(ask.port), MASS_ASKPASS_NONCE: ask.nonce,
      });
      return await runGit(['--git-dir', relay,
        '-c', 'credential.helper=', '-c', `core.hooksPath=${path.join(root, 'no-hooks')}`, '-c', 'core.fsmonitor=false',
        '-c', 'protocol.allow=never', '-c', `protocol.${scheme}.allow=always`, '-c', 'http.followRedirects=false', '-c', 'http.sslVerify=true',
        ...(process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : []),
        ...args], env, root);
    } finally {
      ask.close();
    }
  }

  return {
    relay,
    async fetch(dir) {
      await ensureRelay(); require('./sync').mendRefs(path.join(relay, 'refs/heads'));
      const down = await withToken(['fetch', '-q', '--prune', '--no-tags', url.href, '+refs/heads/*:refs/heads/*']);
      if (down.code !== 0) throw new Error('拉不下来：' + lastLine(down));
      const r = await runGit(['fetch', '-q', '--prune', '--no-tags', relay, '+refs/heads/*:refs/remotes/origin/*'], process.env, dir);
      if (r.code !== 0) throw new Error('拉不下来：' + lastLine(r));
    },
    /** 返回 { code, err }，和在数据目录里直接 git push 一样：被拒的话 err 里有 rejected，由调用方决定重来 */
    async push(dir) {
      await ensureRelay();
      const got = await runGit(['--git-dir', relay, 'fetch', '-q', '--no-tags', dir, '+HEAD:refs/mass/outgoing'], process.env, root);
      if (got.code !== 0) return got;
      const sha = (await runGit(['--git-dir', relay, 'rev-parse', 'refs/mass/outgoing'], process.env, root)).out.trim();
      const r = await withToken(['push', '-q', url.href, `${sha}:refs/heads/main`]);
      if (r.code === 0) await runGit(['update-ref', 'refs/remotes/origin/main', sha], process.env, dir);
      return r;
    },
  };
}

module.exports = { CLIENT_ID, DEFAULTS, DEVICE_PAGE, EXPIRED, makeLogin, renew, whoami, findRepo, createRepo, transport, serveToken, promptOk };
