// 数据目录同步：数据目录就是一个 git 仓库，每分钟 提交 → 拉取 → 合并 → 推送。
// 聊天和运行的原文、收件箱只留本机（.gitignore）。冲突按文件类型自动合并，不打断人：
//   记忆（.md/.txt）按行三方合并；JSON 按 id 逐条、逐字段三方合并；别的文件留本机的，对方的另存一份。
// 定时任务用 schedule.claim 抢单：冲突时远端的赢（远端的已经推上去了，先推先得）。
// 合并在 git 的对象库里做完，最后一步 ff-only 落到数据目录：bot 随时在读写这里的文件，工作区里不能出现合并中间态。
const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { clear } = require('./fsturn');

const IGNORE = ['bots/*/sessions/', 'bots/*/runs/', 'bots/*/runs.json', '*.tmp', '*.theirs-*', 'plugins/*/bin', 'plugins/*/out', 'plugins/*/install.log', '__pycache__/', ''].join('\n');

function git(dir, args, { allowFail = false, input, env, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    const opts = { cwd: dir, windowsHide: true, timeout: 120000, maxBuffer: (binary ? 512 : 32) * 1024 * 1024, encoding: binary ? 'buffer' : 'utf8', env: env ? { ...process.env, ...env } : process.env };
    const child = execFile('git', ['-c', 'core.quotepath=false', ...args], opts, (error, stdout, stderr) => {
      clear(true);   // git 改了数据目录里的文件
      // 超时被杀时 error.code 是 null，不能当成退出码 1（merge-tree 的 1 是「有冲突」）
      const r = { code: error ? (error.code ?? -1) : 0, out: binary ? stdout : String(stdout), err: String(stderr) };
      if (error && !allowFail) reject(new Error((r.err || (binary ? '' : r.out) || error.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(r);
    });
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}

// 从 fatal/error 那行往下取：文件名写在第一行，只取末尾几行会把它截掉
const why = r => {
  const lines = (String(r.err).trim() || String(r.out).trim() || `git 退出码 ${r.code}`).split('\n').map(l => l.trim()).filter(Boolean);
  const i = lines.findIndex(l => /^(fatal|error):/.test(l));
  return (i < 0 ? lines.slice(-4) : lines.slice(i, i + 4)).join(' ');
};

// ---------------------------------------------------------------- git 版本
// merge-tree --write-tree 从 2.38 才有。版本不够就不同步，不退回会在工作区里留冲突标记的旧做法。
function parseGitVersion(s) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(s || ''));
  return m ? `${m[1]}.${m[2]}.${m[3] || 0}` : '';
}

/** 这台电脑的 git 版本号，没有 git 就是空串（登记设备用） */
function gitVersion() {
  try { return parseGitVersion(execFileSync('git', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 })); }
  catch { return ''; }
}

async function checkGit(dir) {
  const r = await git(dir, ['--version'], { allowFail: true });
  if (r.code !== 0) throw new Error('同步停了：这台电脑上跑不起来 git（' + why(r) + '）。装 git 2.38 或更新：https://git-scm.com/downloads');
  const v = parseGitVersion(r.out);
  const [major, minor] = v.split('.').map(Number);
  if (!v || major < 2 || (major === 2 && minor < 38)) throw new Error(`同步停了：这台电脑的 git 是 ${v || r.out.trim()}，同步要 2.38 或更新。到 https://git-scm.com/downloads 升级后会自己继续。`);
}

async function ensureRepo(dir, remote, deviceName) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, '.gitignore'), IGNORE);
  await git(dir, ['config', 'user.name', `Mass (${deviceName})`]);
  await git(dir, ['config', 'user.email', 'mass@localhost']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  await git(dir, ['config', 'core.fsync', 'committed,loose-object,reference']);   // 提交和引用都落盘再算写完；batch 是攒一批只刷一次
  await git(dir, ['config', 'core.fsyncMethod', 'batch']);
  if (!remote) return;   // 用 GitHub 登录的：连远端的是 transport，这里不配 origin
  const has = (await git(dir, ['remote'], { allowFail: true })).out.split('\n').includes('origin');
  await git(dir, has ? ['remote', 'set-url', 'origin', remote] : ['remote', 'add', 'origin', remote]);
}

/** 断电、强退能把 refs 里的文件写成一串 0，之后每次拉取都失败（2027-01-02 断了大半天，另一台也显示成没开）。root 下面都是远端的影子，坏的删掉，下一次拉取会重写 */
function mendRefs(root) {
  for (const f of fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }) : []) {
    const p = path.join(root, f); if (!fs.statSync(p).isFile() || p.endsWith('.lock')) continue;
    if (!/^(ref: .+|[0-9a-f]{40}|[0-9a-f]{64})\s*$/.test(fs.readFileSync(p, 'latin1'))) fs.rmSync(p, { force: true });
  }
}

async function commitAll(dir, message) {
  await git(dir, ['add', '-A']);
  const st = await git(dir, ['diff', '--cached', '--quiet'], { allowFail: true });
  if (st.code === 0) return false;
  await git(dir, ['commit', '-q', '-m', message]);
  return true;
}

/**
 * 旧版合并到一半崩了会留下 MERGE_HEAD 和带冲突标记的文件：先收回来再 add -A。
 * 收不回来就抛错，这一轮什么都不提交、不推。
 */
async function clearMerge(dir) {
  const mergeHead = path.join(dir, '.git', 'MERGE_HEAD');
  const unmerged = async () => [...new Set((await git(dir, ['ls-files', '-u', '-z'])).out.split('\0').filter(Boolean).map(l => l.slice(l.indexOf('\t') + 1)))];
  let left = await unmerged();
  if (fs.existsSync(mergeHead)) {
    // --abort 会把冲突文件退回 HEAD，而崩了以后 Mass 可能往里写过东西：和 HEAD 不一样的先原样存一份（目录按 MERGE_HEAD 起名，反复失败也只有一份）
    const keep = path.join(dir, '.git', 'mass-aborted', fs.readFileSync(mergeHead, 'utf8').trim().slice(0, 12));
    const changed = (await git(dir, ['diff', '--name-only', '-z', 'HEAD'])).out.split('\0').filter(Boolean);
    for (const f of new Set([...changed, ...left])) {
      const from = path.join(dir, f);
      if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue;
      fs.mkdirSync(path.dirname(path.join(keep, f)), { recursive: true });
      fs.copyFileSync(from, path.join(keep, f));
    }
    const r = await git(dir, ['merge', '--abort'], { allowFail: true });
    if (r.code !== 0) throw new Error(`同步停了：上次合并做到一半，自动收不回来（${why(r)}）。这一轮没有提交也没有推送。`);
    left = await unmerged();
  }
  if (left.length || fs.existsSync(mergeHead)) throw new Error(`同步停了：数据目录里有没合完的文件（${left.slice(0, 3).join('、')}）。这一轮没有提交也没有推送。`);
}

// ---------------------------------------------------------------- 三方合并
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const isTime = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v);

function itemKey(x) {
  if (!isObj(x)) return null;
  if (x.id != null) return 'id:' + x.id;
  if (x.at != null) return 'at:' + x.at + '|' + (x.kind || '') + '|' + (x.text || '');
  return null;
}

function mergeJson(base, ours, theirs, key = '') {
  if (same(ours, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if (same(base, theirs)) return ours;
  if (key === 'claim') return theirs;                       // 抢单：远端已推上去的赢
  if (isObj(ours) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
      const inO = k in ours, inT = k in theirs, inB = k in b;
      if (inO && inT) out[k] = mergeJson(b[k], ours[k], theirs[k], k);
      else if (inO) { if (!inB || !same(b[k], ours[k])) out[k] = ours[k]; }     // 对方删了、我没改 → 删
      else if (!inB || !same(b[k], theirs[k])) out[k] = theirs[k];
    }
    return out;
  }
  if (Array.isArray(ours) && Array.isArray(theirs) && [...ours, ...theirs].every(x => itemKey(x))) {
    const b = new Map((Array.isArray(base) ? base : []).filter(itemKey).map(x => [itemKey(x), x]));
    const o = new Map(ours.map(x => [itemKey(x), x]));
    const t = new Map(theirs.map(x => [itemKey(x), x]));
    const out = [];
    for (const k of new Set([...o.keys(), ...t.keys()])) {
      const inO = o.has(k), inT = t.has(k), inB = b.has(k);
      if (inO && inT) out.push(mergeJson(b.get(k), o.get(k), t.get(k)));
      else if (inO) { if (!inB || !same(b.get(k), o.get(k))) out.push(o.get(k)); }
      else if (!inB || !same(b.get(k), t.get(k))) out.push(t.get(k));
    }
    if (out.every(x => isTime(x.at))) out.sort((x, y) => x.at.localeCompare(y.at));
    return out;
  }
  if (isTime(ours) && isTime(theirs)) return ours > theirs ? ours : theirs;
  return ours;
}

function mergeLines(base, ours, theirs) {
  const split = s => (s || '').split('\n').map(l => l.trimEnd()).filter(l => l.trim());
  const B = new Set(split(base)), O = split(ours), T = split(theirs);
  const oSet = new Set(O), tSet = new Set(T);
  const keep = l => (oSet.has(l) && tSet.has(l)) || !B.has(l);   // 两边都有，或者是新加的
  const out = [...O.filter(keep), ...T.filter(l => !oSet.has(l) && keep(l))];
  return out.length ? out.join('\n') + '\n' : '';
}

/**
 * 页面（pages/）两边都改了：开头几行逐项合，正文按段落三方合。两边动了同一段就合不了，返回 null。
 * 不能用 mergeLines：它把每行当成一条，重复的行、行的顺序、空行都会乱。
 */
async function mergePage(dir, base, ours, theirs) {
  const pages = require('./pages'), [b, o, t] = [base ?? ours, ours, theirs].map(x => pages.parse(x)), tmp = fs.mkdtempSync(path.join(dir, '.git', 'mass-page-'));
  try {
    const f = { o, b, t }; for (const k in f) fs.writeFileSync(path.join(tmp, k), k === 'b' && base == null ? '' : f[k].body);
    const r = await git(dir, ['merge-file', '-p', '-q', ...['o', 'b', 't'].map(k => path.join(tmp, k))], { allowFail: true });
    if (r.code !== 0) return null;
    const newer = o.updatedAt >= t.updatedAt ? o : t, pick = k => (same(o[k], t[k]) || same(t[k], b[k]) ? o[k] : same(o[k], b[k]) ? t[k] : newer[k]);
    return pages.format({ title: pick('title'), kind: pick('kind'), section: pick('section'), archived: pick('archived'), links: pick('links'), version: Math.max(o.version, t.version) + 1, updatedAt: newer.updatedAt, body: r.out });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/**
 * 一个冲突文件合成什么。stages：{ 1: 祖先, 2: 本机, 3: 远端 }，各是 { mode, oid } 或没有。
 * 返回 { mode, oid }，null = 两边都没有这个路径了。合不了时用本机的，对方的内容记进 saves 由调用方另存。
 */
async function resolve(dir, file, stages, saves) {
  const base = stages[1], ours = stages[2], theirs = stages[3];
  if (!ours || !theirs) return ours || theirs || null;                      // 一边删了一边改了：留改过的
  const read = async e => (await git(dir, ['cat-file', 'blob', e.oid], { binary: true })).out;
  const str = async e => (e ? (await read(e)).toString('utf8') : null);
  const isFile = e => e.mode.startsWith('100');
  let text = null;
  if (isFile(ours) && isFile(theirs)) {
    if (/^pages\/[^/]+\/[^/]+\.md$/.test(file)) {   // 合不了：留后改的那份，另一份存在旁边
      const [o, t] = [await str(ours), await str(theirs)];
      try {
        text = await mergePage(dir, await str(base), o, t);
        if (text == null) { const at = x => require('./pages').parse(x).updatedAt, mine = at(o) >= at(t); saves.push({ file, data: mine ? t : o }); text = mine ? o : t; }
      } catch { text = null; }
    } else if (/\.json$/i.test(file)) {
      const [b, o, t] = [await str(base), await str(ours), await str(theirs)];
      try {
        const p = s => (s == null ? undefined : JSON.parse(s));
        const [jb, jo, jt] = [p(b), p(o), p(t)], all = mergeJson(jb, jo, jt);
        // 待办的说明是一整段，两边都改了只能留一份：留后改的，另一份存在旁边
        if (file.startsWith('todo/') && typeof all.body === 'string' && jo.body !== jt.body && jo.body !== jb?.body && jt.body !== jb?.body) { const mine = jo.updatedAt >= jt.updatedAt; all.body = (mine ? jo : jt).body; saves.push({ file, data: mine ? t : o }); }
        text = JSON.stringify(all, null, file.startsWith('todo/') ? 1 : 2);
      } catch { text = null; }
    } else if (/\.(md|txt)$/i.test(file)) text = mergeLines(await str(base), await str(ours), await str(theirs));
  }
  if (text == null) {                                                       // 合不了：留本机的（原 blob，不经字符串），对方的另存
    if (theirs.mode !== '160000') saves.push({ file, data: await read(theirs) });
    return ours;
  }
  const oid = (await git(dir, ['hash-object', '-w', '--stdin'], { input: text })).out.trim();
  return { mode: ours.mode, oid };
}

/** 在对象库里把两个提交合成一个合并提交，不碰工作区和 index。返回 { commit, saves } */
async function mergeCommit(dir, ours, theirs) {
  const r = await git(dir, ['merge-tree', '--write-tree', '-z', '--no-messages', '--allow-unrelated-histories', ours, theirs], { allowFail: true });
  if (r.code !== 0 && r.code !== 1) throw new Error('合并失败：' + why(r));
  const [first, ...rest] = r.out.split('\0');
  let tree = first;
  const saves = [];
  if (r.code === 1) {
    const files = new Map();
    for (const rec of rest) {
      if (!rec) break;
      const m = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(rec);
      if (!m) throw new Error('合并失败：看不懂 git merge-tree 的输出：' + rec.slice(0, 200));
      if (!files.has(m[4])) files.set(m[4], {});
      files.get(m[4])[m[3]] = { mode: m[1], oid: m[2] };
    }
    if (!files.size) throw new Error('合并失败：git 说有冲突，但没说是哪些文件');
    const index = path.resolve(dir, '.git', 'mass-merge-index');
    const clean = () => { fs.rmSync(index, { force: true }); fs.rmSync(index + '.lock', { force: true }); };
    const env = { GIT_INDEX_FILE: index };
    clean();
    try {
      await git(dir, ['read-tree', tree], { env });
      let info = '';
      for (const [file, stages] of files) {
        const e = await resolve(dir, file, stages, saves);
        info += e ? `${e.mode} ${e.oid} 0\t${file}\0` : `0 ${'0'.repeat(tree.length)} 0\t${file}\0`;
      }
      await git(dir, ['update-index', '-z', '--index-info'], { env, input: info });
      tree = (await git(dir, ['write-tree'], { env })).out.trim();
    } finally {
      clean();
    }
  }
  const commit = (await git(dir, ['commit-tree', tree, '-p', ours, '-p', theirs, '-m', "Merge remote-tracking branch 'origin/main'"])).out.trim();
  return { commit, saves };
}

/**
 * 把数据目录快进到 target。成功返回 null；git 拒绝（要更新的文件刚被本机写过等）返回原因，调用方重来一轮。
 * --no-autostash：用户全局开了 merge.autoStash 的话，git 会把本机改动收起来再弹回，弹回时能弹出冲突标记。
 */
async function land(dir, target) {
  const r = await git(dir, ['merge', '-q', '--ff-only', '--no-autostash', target], { allowFail: true });
  return r.code === 0 ? null : why(r);
}

// ---------------------------------------------------------------- 一次同步
/**
 * 返回 { pulled: 远端有新东西被合进来, pushed, retry?: 要再来一次, why?: 因为什么落不下来 }
 * 远端二选一：remote（地址，直接当 origin）或 transport（github.js：fetch(dir) / push(dir)）。
 */
// step(i, 文字)：同步走到第几步（1 整理 → 2 拉取 → 3 合并 → 4 推送），给界面画进度
async function sync(dir, { remote, transport, deviceName, step = () => {} }) {
  step(1, '整理本机改动');
  fs.mkdirSync(dir, { recursive: true });
  await checkGit(dir);
  if (fs.existsSync(path.join(dir, '.git'))) await clearMerge(dir);
  await ensureRepo(dir, remote, deviceName);
  await commitAll(dir, `${deviceName} 改动`);
  step(2, '从 GitHub 拉取');
  mendRefs(path.join(dir, '.git/refs/remotes'));
  if (transport) await transport.fetch(dir);
  else {
    const fetched = await git(dir, ['fetch', '-q', 'origin'], { allowFail: true });
    if (fetched.code !== 0) throw new Error('拉不下来：' + (fetched.err.trim().split('\n').pop() || '连不上'));
  }
  const remoteHas = (await git(dir, ['rev-parse', '--verify', '-q', 'origin/main'], { allowFail: true })).code === 0;
  const localHas = (await git(dir, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true })).code === 0;
  let pulled = false;
  step(3, '合并两边的改动');
  if (remoteHas && !localHas) {                                             // 本机还什么都没提交：直接用远端的（刚冒出来的同名文件不盖，下一轮提交了再合）
    const refused = await land(dir, 'origin/main');
    if (refused) return { pulled: false, pushed: false, retry: true, why: refused };
    await git(dir, ['branch', '-q', '--set-upstream-to=origin/main', 'main'], { allowFail: true });
    return { pulled: true, pushed: false };
  }
  if (remoteHas) {
    const behind = (await git(dir, ['rev-list', '--count', 'HEAD..origin/main'])).out.trim() !== '0';
    if (behind) {
      const ours = (await git(dir, ['rev-parse', 'HEAD'])).out.trim();
      const theirs = (await git(dir, ['rev-parse', 'origin/main'])).out.trim();
      let target = theirs, saves = [];
      if ((await git(dir, ['merge-base', '--is-ancestor', ours, theirs], { allowFail: true })).code !== 0) {
        ({ commit: target, saves } = await mergeCommit(dir, ours, theirs));
      }
      const stamp = Date.now().toString(36);
      const saved = saves.map(s => {
        const to = `${path.join(dir, s.file)}.theirs-${stamp}`;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, s.data);
        return to;
      });
      const refused = await land(dir, target);
      if (refused) {
        for (const f of saved) fs.rmSync(f, { force: true });
        return { pulled: false, pushed: false, retry: true, why: refused };
      }
      pulled = true;
    }
  }
  const ahead = !remoteHas || (await git(dir, ['rev-list', '--count', 'origin/main..HEAD'])).out.trim() !== '0';
  if (!ahead) return { pulled, pushed: false };
  step(4, '推送到 GitHub');
  const p = transport ? await transport.push(dir) : await git(dir, ['push', '-q', 'origin', 'HEAD:main'], { allowFail: true });
  if (p.code !== 0) {
    if (/rejected|fetch first|non-fast-forward/i.test(p.err)) return { pulled, pushed: false, retry: true };
    throw new Error('推不上去：' + p.err.trim().split('\n').pop());
  }
  return { pulled, pushed: true };
}

/** 同步到推上去为止（别人刚推过、或本机刚写了要更新的文件就再合一次），最多 4 次 */
async function syncUntilPushed(dir, opts) {
  let pulled = false, last = null;
  for (let i = 0; i < 4; i++) {
    const r = await sync(dir, opts);
    pulled = pulled || r.pulled;
    if (!r.retry) return { pulled };
    last = r.why || null;
  }
  throw new Error(last ? `这次没合上，下一轮再来：${last}` : '别的设备一直在推，过会儿再试');
}

module.exports = { IGNORE, syncUntilPushed, mergeJson, mergeLines, mergePage, gitVersion, mendRefs };
