// 代码仓库（程序室）：这台电脑上几个项目仓库的改动、提交、推送、拉取，放着不动自动提交。名单记在本机设置里，两台电脑各管各的。
// 从工作台的 Git 管理搬来重做（12-22）。大文件、像密钥的文件提交时都不带；拉取接不上就退回原样，等用户选用哪边的。
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const BIG = 10 * 1048576, IDLE = 10 * 60e3, RETRY = 10 * 60e3, NET = 30 * 60e3;
// 私钥、凭据、环境变量文件：模板（.env.example）放行
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[\w-]+)?|credentials(\.json)?|\.netrc|\.npmrc|id_(rsa|ed25519|ecdsa|dsa)|keys\.json|[^/]+\.(pem|p12|pfx|keystore|jks))$/i;

function git(dir, args, { input, timeout = 120000, fail = true } = {}) {
  return new Promise((resolve, reject) => {
    // OPTIONAL_LOCKS：只看状态的不上锁，不然会挡住别人的 git，也会把自己当成「别的 git 正在跑」
    // 不弹登录窗：要登录就报错说清楚，别把后台的提交卡住
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' };
    const child = execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, windowsHide: true, timeout, maxBuffer: 64 * 1048576, encoding: 'utf8', env }, (e, out, err) => {
      const r = { code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out), err: String(err) };
      if (r.code && fail) reject(new Error(e.killed ? 'git 太久没跑完，停掉了' : say(r.err || r.out || e.message))); else resolve(r);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
/** git 的原话换成看得懂的；网址里带的账号不留 */
function say(raw) {
  const t = String(raw).replace(/(https?:\/\/)[^/@\s]+@/g, '$1').trim(), lines = t.split('\n').map(l => l.trim()).filter(Boolean);
  if (/could not read Username|interactivity has been disabled|Authentication failed|terminal prompts disabled/i.test(t)) return 'GitHub 没登录，或者登了几个账号不知道用哪个：在终端里对这个仓库跑一次 git fetch，登录一次就好';
  if (/fetch first|non-fast-forward/i.test(t)) return '那边有新提交，先拉取';
  if (/Could not resolve host|Failed to connect|timed out|unable to access/i.test(t)) return '连不上远程仓库，看看网络';
  if (/Please tell me who you are|empty ident/i.test(t)) return '这个仓库没设提交人的名字和邮箱';
  const i = lines.findIndex(l => /^(fatal|error|remote: error):/.test(l));
  return (i < 0 ? lines.slice(-3) : lines.slice(i, i + 3)).join(' ').slice(0, 300) || 'git 没说原因';
}
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** 选的文件夹：自己是仓库就是它；里面装着几个仓库就全要 */
async function find(dir) {
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { fail: false });
  if (!r.code) return [path.resolve(r.out.trim())];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(dir, d.name, '.git'))).map(d => path.join(path.resolve(dir), d.name));
}

/** 现在不该动它的原因 */
async function blocked(dir) {
  const r = await git(dir, ['rev-parse', '--absolute-git-dir'], { fail: false });
  if (r.code) return '不是 git 仓库';
  const at = f => fs.existsSync(path.join(r.out.trim(), f));
  if (at('index.lock')) return '别的 git 正在跑';
  if (at('MERGE_HEAD')) return '合并到一半';
  if (at('rebase-merge') || at('rebase-apply')) return '变基到一半';
  if (at('CHERRY_PICK_HEAD')) return '挑提交到一半';
  return (await git(dir, ['symbolic-ref', '-q', 'HEAD'], { fail: false })).code ? '不在分支上' : '';
}

/** 一条 git status 拿到改动、分支、上游、领先落后 */
function parse(out) {
  const files = [], s = { branch: '', upstream: '', ahead: 0, behind: 0, files }, parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith('# branch.head ')) s.branch = p.slice(14);
    else if (p.startsWith('# branch.upstream ')) s.upstream = p.slice(18);
    else if (p.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(p); s.ahead = +m[1]; s.behind = +m[2]; }
    else if (p.startsWith('? ')) files.push({ path: p.slice(2), staged: false, dirty: true, kind: '新' });
    else if (/^[12u] /.test(p)) {
      const n = { 1: 8, 2: 9, u: 10 }[p[0]], f = p.split(' '), xy = f[1];
      const file = { path: f.slice(n).join(' '), staged: xy[0] !== '.', dirty: xy[1] !== '.', kind: xy.includes('D') ? '删' : xy[0] === 'A' ? '新' : '改', sub: f[2][0] === 'S', gone: xy[0] === 'D' };
      if (p[0] === '2') file.from = parts[++i];
      files.push(file);
    }
  }
  return s;
}
const folder = p => { const a = p.split('/'); return a.length === 1 ? '根目录' : a.length === 2 ? a[0] : `${a[0]}/${a[1]}`; };

/** 不带进提交的：大文件（Git LFS 管的不算）、像密钥的 */
async function hold(dir, files) {
  const big = [];
  for (const f of files) {
    if (f.kind === '删') continue;
    if (SECRET.test(f.path)) { f.hold = '像密钥'; continue; }
    try { f.size = fs.statSync(path.join(dir, f.path)).size; } catch { continue; }
    if (f.size > BIG) big.push(f);
  }
  if (big.length) {
    const r = await git(dir, ['check-attr', '-z', '--stdin', 'filter'], { input: big.map(f => f.path).join('\0') + '\0', fail: false }), a = r.out.split('\0'), lfs = new Set();
    for (let i = 0; i + 2 < a.length; i += 3) if (a[i + 2] === 'lfs') lfs.add(a[i]);
    for (const f of big) if (!lfs.has(f.path)) f.hold = '大文件';
  }
  return files;
}

async function read(dir) {
  const s = parse((await git(dir, ['status', '--porcelain=v2', '--branch', '-z', '-uall'])).out);
  await hold(dir, s.files);
  return s;
}
async function status(dir) {
  if (!fs.existsSync(dir)) return { path: dir, name: path.basename(dir), error: '文件夹不在了' };
  try {
    const [s, why, last, remote] = await Promise.all([read(dir), blocked(dir), git(dir, ['log', '-1', '--format=%cI%x09%s'], { fail: false }), git(dir, ['remote', 'get-url', 'origin'], { fail: false })]);
    if (!s.upstream) s.ahead = +(await git(dir, ['rev-list', '--count', 'HEAD'], { fail: false })).out || 0;
    const groups = new Map(), held = s.files.filter(f => f.hold);
    for (const f of s.files) if (!f.hold) { const k = folder(f.path), g = groups.get(k) || { name: k, n: 0, sample: [] }; g.n++; if (g.sample.length < 3) g.sample.push(path.posix.basename(f.path)); groups.set(k, g); }
    const [at, ...title] = last.code ? [''] : last.out.trim().split('\t');
    return {
      path: dir, name: path.basename(dir), branch: s.branch, upstream: s.upstream, ahead: s.ahead, behind: s.behind, blocked: why, remote: remote.code ? '' : remote.out.trim().replace(/\/\/[^/@]+@/, '//'),
      count: s.files.length - held.length, groups: [...groups.values()].sort((a, b) => b.n - a.n), held: held.map(f => ({ path: f.path, why: f.hold, mb: Math.round((f.size || 0) / 1048576) })), lastAt: at, lastTitle: title.join('\t'),
    };
  } catch (e) { return { path: dir, name: path.basename(dir), error: e.message }; }
}

const ready = async dir => { const why = await blocked(dir); if (why) throw new Error(why + '，先不动它'); };
const NUL = ['--pathspec-from-file=-', '--pathspec-file-nul'];
/** 提交：only 是文件夹名单，没给就全部。之前暂存着、这次没选的退出暂存（改动还在） */
async function commit(dir, { message = '', only = null } = {}) {
  await ready(dir);
  const { files } = await read(dir), want = files.filter(f => !f.hold && (!only || only.includes(folder(f.path))));
  if (!want.length) return null;
  const rest = files.filter(f => f.staged && !want.includes(f)).flatMap(f => [f.path, f.from]).filter(Boolean);
  if (rest.length) await git(dir, ['--literal-pathspecs', 'reset', '-q', ...NUL], { input: rest.join('\0') });
  const add = want.filter(f => f.dirty && !f.gone).map(f => f.path);   // 已经暂存好的别再 add：碰上被忽略的文件夹 git 会整条报错
  if (add.length) await git(dir, ['--literal-pathspecs', 'add', '-A', ...NUL], { input: add.join('\0'), timeout: NET });
  const text = String(message).trim() || `更新 ${[...new Set(want.map(f => folder(f.path)))].slice(0, 3).join('、')}`;
  await git(dir, ['commit', '-q', '-F', '-'], { input: text, timeout: NET });
  return { count: want.length, message: text };
}
async function push(dir) {
  await ready(dir);
  if (!(await git(dir, ['remote'])).out.trim()) throw new Error('还没有远程仓库');
  const s = parse((await git(dir, ['status', '--porcelain=v2', '--branch', '-z', '-uno'])).out);
  await git(dir, s.upstream ? ['push', '-q'] : ['push', '-q', '-u', 'origin', 'HEAD'], { timeout: NET });
  return s.upstream ? s.ahead : 0;
}
/** 只看远程有没有新的，不动这边的文件 */
const peek = async dir => { if ((await git(dir, ['remote'], { fail: false })).out.trim()) await git(dir, ['fetch', '-q'], { timeout: NET }); };
const list = out => out.split('\0').filter(Boolean);
/** 拉取：自己没推的提交接到后面。两边改了同一个文件：退回原样，返回 { clash: [文件] } */
async function pull(dir) {
  await ready(dir);
  const old = (await git(dir, ['rev-parse', '-q', '--verify', '@{u}'], { fail: false })).out.trim();
  if (!old) throw new Error('这个分支还没推过，没有可拉的');
  await git(dir, ['fetch', '-q'], { timeout: NET });
  if ((await git(dir, ['merge-base', '--is-ancestor', old, '@{u}'], { fail: false })).code) throw new Error('远程的历史被改写过，不自动接，交给程序处理');
  const { files, behind } = await read(dir);
  if (!behind) return { behind: 0 };
  const coming = new Set(list((await git(dir, ['diff', '--name-only', '-z', '--no-renames', 'HEAD...@{u}'])).out)), mine = files.filter(f => coming.has(f.path) || coming.has(f.from));
  if (mine.length) throw new Error(`那边也改了 ${mine.slice(0, 2).map(f => f.path).join('、')}${mine.length > 2 ? ` 等 ${mine.length} 个文件` : ''}，先把这边的提交了再拉`);
  const r = await git(dir, ['rebase', '-q', '--autostash', '@{u}'], { fail: false, timeout: NET });
  if (!r.code) return { behind };
  const clash = list((await git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'])).out);
  await git(dir, ['rebase', '--abort'], { fail: false });
  if (await blocked(dir)) throw new Error('没接上，也没退回去，交给程序处理：' + say(r.err));
  if (!clash.length) throw new Error('没接上，已经退回原样：' + say(r.err));
  return { behind, clash };
}
/** 接不上的：两边都改过的文件整个用一边的，别的照常合并 */
async function resolve(dir, side) {
  if (!['ours', 'theirs'].includes(side)) throw new Error('选用哪边的');
  await ready(dir);
  if ((await read(dir)).files.some(f => f.kind !== '新' || f.staged)) throw new Error('这边还有没提交的改动，先提交');
  const r = await git(dir, ['merge', '--no-ff', '--no-commit', '@{u}'], { fail: false, timeout: NET });
  try {
    const clash = list((await git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'])).out);
    if (r.code && !clash.length) throw new Error(say(r.err || r.out));
    for (const f of clash) {   // 那一边把它删了的，跟着删
      const took = await git(dir, ['--literal-pathspecs', 'checkout', '--' + side, '--', f], { fail: false });
      await git(dir, took.code ? ['--literal-pathspecs', 'rm', '-q', '--cached', '--', f] : ['--literal-pathspecs', 'add', '--', f]);
      if (took.code) fs.rmSync(path.join(dir, f), { force: true });
    }
    await git(dir, ['commit', '-q', '-m', `合并远程的提交${clash.length ? `，${clash.length} 个文件用${side === 'ours' ? '这边' : '那边'}的` : ''}`]);
    return clash.length;
  } catch (e) { await git(dir, ['merge', '--abort'], { fail: false }); throw e; }
}

/** 开着自动的仓库：改动 10 分钟没变就提交，有没推的就推。推不上过 10 分钟再试；同一种失败只说一次 */
function auto({ list: repos, tell = () => {}, changed = () => {}, now = Date.now }) {
  const seen = new Map();
  let busy = false;
  const mark = (dir, files) => files.map(f => { let m = 0; try { m = fs.statSync(path.join(dir, f.path)).mtimeMs; } catch { } return `${f.kind}${f.path}${m}`; }).join('\n');
  async function one(dir) {
    const w = seen.get(dir) || { sig: '', since: now(), next: 0, error: '' };
    seen.set(dir, w);
    try {
      if (!fs.existsSync(dir) || await blocked(dir)) return;
      const s = await read(dir), files = s.files.filter(f => !f.hold), sig = mark(dir, files);
      if (sig !== w.sig) { w.sig = sig; w.since = now(); }
      if (files.length && now() - w.since >= IDLE) { const r = await commit(dir, { message: `自动提交：${[...new Set(files.map(f => folder(f.path)))].slice(0, 3).join('、')}` }); if (r) { s.ahead++; changed(); } w.sig = ''; }
      if (s.ahead && s.upstream && now() >= w.next) { w.next = now() + RETRY; await push(dir); changed(); }
      w.error = '';
    } catch (e) { if (e.message !== w.error) { w.error = e.message; tell(path.basename(dir), e.message); changed(); } }
  }
  return {
    error: dir => seen.get(dir)?.error || '',
    async tick() { if (busy) return; busy = true; try { for (const dir of repos()) await one(dir); } finally { busy = false; } },
  };
}

module.exports = { find, status, peek, commit, push, pull, resolve, auto, same, say, SECRET, IDLE };
