// 数据目录同步：数据目录就是一个 git 仓库，每分钟 提交 → 拉取 → 合并 → 推送。
// 聊天和运行的原文、收件箱只留本机（.gitignore）。冲突按文件类型自动合并，不打断人：
//   记忆（.md/.txt）按行三方合并；JSON 按 id 逐条、逐字段三方合并；别的文件留本机的，对方的另存一份。
// 定时任务用 schedule.claim 抢单：冲突时远端的赢（远端的已经推上去了，先推先得）。
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const IGNORE = ['bots/*/sessions/', 'bots/*/runs/', 'bots/*/runs.json', '*.tmp', '*.theirs-*', ''].join('\n');

function git(dir, args, { allowFail = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const r = { code: error ? (error.code ?? 1) : 0, out: String(stdout), err: String(stderr) };
      if (error && !allowFail) reject(new Error((r.err || r.out || error.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(r);
    });
  });
}

async function ensureRepo(dir, remote, deviceName) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, '.gitignore'), IGNORE);
  await git(dir, ['config', 'user.name', `Mass (${deviceName})`]);
  await git(dir, ['config', 'user.email', 'mass@localhost']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  const has = (await git(dir, ['remote'], { allowFail: true })).out.split('\n').includes('origin');
  await git(dir, has ? ['remote', 'set-url', 'origin', remote] : ['remote', 'add', 'origin', remote]);
}

async function commitAll(dir, message) {
  await git(dir, ['add', '-A']);
  const st = await git(dir, ['diff', '--cached', '--quiet'], { allowFail: true });
  if (st.code === 0) return false;
  await git(dir, ['commit', '-q', '-m', message]);
  return true;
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

async function stage(dir, n, file) {
  const r = await git(dir, ['show', `:${n}:${file}`], { allowFail: true });
  return r.code === 0 ? r.out : null;
}

async function resolve(dir, file) {
  const [base, ours, theirs] = [await stage(dir, 1, file), await stage(dir, 2, file), await stage(dir, 3, file)];
  const full = path.join(dir, file);
  let text;
  if (ours == null || theirs == null) text = ours ?? theirs;                // 一边删了一边改了：留改过的
  else if (/\.json$/i.test(file)) {
    try {
      const p = s => (s == null ? undefined : JSON.parse(s));
      text = JSON.stringify(mergeJson(p(base), p(ours), p(theirs)), null, 2);
    } catch { text = null; }
  } else if (/\.(md|txt)$/i.test(file)) text = mergeLines(base, ours, theirs);
  if (text == null) {                                                       // 合不了：留本机的，对方的另存
    text = ours;
    fs.writeFileSync(`${full}.theirs-${Date.now().toString(36)}`, theirs);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  await git(dir, ['add', '--', file]);
}

// ---------------------------------------------------------------- 一次同步
/** 返回 { pulled: 远端有新东西被合进来, pushed } */
async function sync(dir, { remote, deviceName }) {
  await ensureRepo(dir, remote, deviceName);
  await commitAll(dir, `${deviceName} 改动`);
  const fetched = await git(dir, ['fetch', '-q', 'origin'], { allowFail: true });
  if (fetched.code !== 0) throw new Error('拉不下来：' + (fetched.err.trim().split('\n').pop() || '连不上'));
  const remoteHas = (await git(dir, ['rev-parse', '--verify', '-q', 'origin/main'], { allowFail: true })).code === 0;
  const localHas = (await git(dir, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true })).code === 0;
  let pulled = false;
  if (remoteHas && !localHas) {                                             // 本机还什么都没有：直接用远端的
    await git(dir, ['reset', '-q', '--hard', 'origin/main']);
    await git(dir, ['branch', '-q', '--set-upstream-to=origin/main', 'main'], { allowFail: true });
    return { pulled: true, pushed: false };
  }
  if (remoteHas) {
    const behind = (await git(dir, ['rev-list', '--count', 'HEAD..origin/main'])).out.trim() !== '0';
    if (behind) {
      const m = await git(dir, ['merge', '-q', '--no-edit', '--allow-unrelated-histories', 'origin/main'], { allowFail: true });
      if (m.code !== 0) {
        const conflicts = (await git(dir, ['diff', '--name-only', '--diff-filter=U'])).out.split('\n').filter(Boolean);
        if (!conflicts.length) { await git(dir, ['merge', '--abort'], { allowFail: true }); throw new Error('合并失败：' + (m.err || m.out).trim().split('\n').pop()); }
        for (const f of conflicts) await resolve(dir, f);
        await git(dir, ['commit', '-q', '--no-edit']);
      }
      pulled = true;
    }
  }
  const ahead = !remoteHas || (await git(dir, ['rev-list', '--count', 'origin/main..HEAD'])).out.trim() !== '0';
  if (!ahead) return { pulled, pushed: false };
  const p = await git(dir, ['push', '-q', 'origin', 'HEAD:main'], { allowFail: true });
  if (p.code !== 0) {
    if (/rejected|fetch first|non-fast-forward/i.test(p.err)) return { pulled, pushed: false, retry: true };
    throw new Error('推不上去：' + p.err.trim().split('\n').pop());
  }
  return { pulled, pushed: true };
}

/** 同步到推上去为止（别人刚推过就再合一次），最多 4 次 */
async function syncUntilPushed(dir, opts) {
  let pulled = false;
  for (let i = 0; i < 4; i++) {
    const r = await sync(dir, opts);
    pulled = pulled || r.pulled;
    if (!r.retry) return { pulled };
  }
  throw new Error('别的设备一直在推，过会儿再试');
}

module.exports = { syncUntilPushed, mergeJson, mergeLines };
