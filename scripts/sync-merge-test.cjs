// node scripts/sync-merge-test.cjs  前半是纯函数，后半用真 git：临时目录里两个数据目录 + 一个本地 bare 仓库
const fs = require('fs'), os = require('os'), path = require('path');
const cp = require('child_process');

// 在某条 git 命令执行前插一段动作（本机并发写入等），让竞态必现。要在 require sync.js 之前装上。
let hook = null;
const realExecFile = cp.execFile;
cp.execFile = function (cmd, args, opts, cb) {
  if (cmd === 'git' && hook) {
    const faked = hook(args.slice(2), opts.cwd);
    if (faked) return realExecFile(process.execPath, ['-e', `process.stdout.write(${JSON.stringify(faked.out)})`], opts, cb);
  }
  return realExecFile(cmd, args, opts, cb);
};

const sync = require('../src/sync.js');
const projects = require('../src/projects.js');
const { mergeJson, mergeLines, syncUntilPushed } = sync;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let fail = 0;
const t = (name, got, want) => { const ok = eq(got, want); if (!ok) fail++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got)); };

// 记忆：两边各加一行 → 都留；一边删一行 → 删
t('memory add both', mergeLines('a\nb\n', 'a\nb\nc\n', 'a\nb\nd\n'), 'a\nb\nc\nd\n');
t('memory delete one side', mergeLines('a\nb\nc\n', 'a\nc\n', 'a\nb\nc\nd\n'), 'a\nc\nd\n');
t('memory rewrite (upkeep) + add', mergeLines('a\nb\nc\n', 'x\n', 'a\nb\nc\nd\n'), 'x\nd\n');

// 定时：两边改不同字段；lastRun 取晚的
const base = [{ id: 's1', what: 'a', lastRun: '2026-12-13T10:00:00Z' }];
t('schedule fields', mergeJson(base, [{ id: 's1', what: 'b', lastRun: '2026-12-13T10:00:00Z' }], [{ id: 's1', what: 'a', lastRun: '2026-12-13T11:00:00Z' }]), [{ id: 's1', what: 'b', lastRun: '2026-12-13T11:00:00Z' }]);
// 抢单：远端赢
t('claim theirs wins', mergeJson([{ id: 's1' }], [{ id: 's1', claim: { slot: 'x', device: 'A' } }], [{ id: 's1', claim: { slot: 'x', device: 'B' } }]), [{ id: 's1', claim: { slot: 'x', device: 'B' } }]);
// 一边删了定时、另一边没动 → 删；另一边改了 → 留
t('schedule deleted', mergeJson([{ id: 's1' }, { id: 's2' }], [{ id: 's2' }], [{ id: 's1' }, { id: 's2' }, { id: 's3' }]), [{ id: 's2' }, { id: 's3' }]);
t('deleted but edited', mergeJson([{ id: 's1', a: 1 }], [], [{ id: 's1', a: 2 }]), [{ id: 's1', a: 2 }]);
// 流水：并集按时间排
t('activity union', mergeJson([{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }],
  [{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }, { at: '2026-12-13T03:00:00Z', kind: 'chat', text: 'o' }],
  [{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }, { at: '2026-12-13T02:00:00Z', kind: 'run', text: 't' }]).map(x => x.text), ['x', 't', 'o']);
// bot.json：两边改不同字段
t('bot fields', mergeJson({ name: 'a', duty: 'd', allow: [] }, { name: 'b', duty: 'd', allow: [] }, { name: 'a', duty: 'e', allow: ['X'] }), { name: 'b', duty: 'e', allow: ['X'] });
// 没有共同祖先（两台各自先有数据）
t('no base', mergeJson(undefined, [{ id: 'a' }], [{ id: 'b' }]), [{ id: 'a' }, { id: 'b' }]);

// ---------------------------------------------------------------- 真 git
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-sync-test-'));
// 不读这台电脑的全局 / 系统 git 配置
fs.writeFileSync(path.join(root, 'gitconfig'), '[user]\n\tname = test\n\temail = test@localhost\n');
process.env.GIT_CONFIG_GLOBAL = path.join(root, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
const git = (dir, ...args) => cp.execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let n = 0;
// 几段互不相干：MASS_TEST_PART=1/2/3 只跑那一份（scripts/test.mjs 同时跑三份），不设就全跑
const part = i => !process.env.MASS_TEST_PART || Number(process.env.MASS_TEST_PART) === i;
/** 一组全新的：bare 远端 + 两个还不是仓库的空数据目录 */
function fresh() {
  const at = path.join(root, `case${++n}`);
  const remote = path.join(at, 'remote.git'), a = path.join(at, 'a'), b = path.join(at, 'b');
  for (const d of [remote, a, b]) fs.mkdirSync(d, { recursive: true });
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  const run = dir => syncUntilPushed(dir, { remote, deviceName: dir === a ? 'A' : 'B' }).then(() => 'ok', e => 'error: ' + e.message);
  return { remote, a, b, run };
}
const put = (dir, f, data) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), data); };
const putJson = (dir, f, v) => put(dir, f, JSON.stringify(v, null, 2));
const get = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return null; } };
const getJson = (dir, f) => { try { return JSON.parse(get(dir, f)); } catch { return null; } };
const inRemote = (remote, f) => { try { return git(remote, 'show', `main:${f}`); } catch { return null; } };
const theirsOf = (dir, f) => fs.readdirSync(path.dirname(path.join(dir, f))).filter(x => x.startsWith(path.basename(f) + '.theirs-')).map(x => path.join(path.dirname(path.join(dir, f)), x));
const attempt = fn => { try { fn(); return 'ok'; } catch (e) { return 'error: ' + e.message; } };

async function main() {
  // ---- 旧语义
  if (part(1)) {
  { // --allow-unrelated-histories
    const { a, b, run } = fresh();
    putJson(a, 'list.json', [{ id: 'from-a' }]); put(a, 'only-a.md', 'a\n');
    putJson(b, 'list.json', [{ id: 'from-b' }]); put(b, 'only-b.md', 'b\n');
    t('unrelated: A 先推', await run(a), 'ok');
    t('unrelated: B 各自有历史也能合', await run(b), 'ok');
    await run(a);
    t('unrelated: 同名 json 两边的条目都在', (getJson(a, 'list.json') || []).map(x => x.id).sort(), ['from-a', 'from-b']);
    t('unrelated: 各自独有的文件两边都有', [get(a, 'only-b.md'), get(b, 'only-a.md')], ['b\n', 'a\n']);
  }
  { // 一边删一边改，两个方向
    const { remote, a, b, run } = fresh();
    put(a, 'x.md', 'one\n'); put(a, 'y.md', 'one\n');
    await run(a); await run(b); await run(a);
    fs.rmSync(path.join(a, 'x.md')); put(a, 'y.md', 'one\ntwo from A\n');
    await run(a);
    put(b, 'x.md', 'one\ntwo from B\n'); fs.rmSync(path.join(b, 'y.md'));
    t('delete/modify: 合得上', await run(b), 'ok');
    t('delete/modify: 远端删、本机改 → 留本机改的', inRemote(remote, 'x.md'), 'one\ntwo from B\n');
    t('delete/modify: 本机删、远端改 → 留远端改的', inRemote(remote, 'y.md'), 'one\ntwo from A\n');
    t('delete/modify: 本机工作区里也在', get(b, 'y.md'), 'one\ntwo from A\n');
  }
  { // 合不了的文本文件（坏 json / 别的扩展名）：留本机，对方另存
    const { remote, a, b, run } = fresh();
    put(a, 'conf.ini', 'base\n'); put(a, 'bad.json', '{ base');
    await run(a); await run(b); await run(a);
    put(a, 'conf.ini', 'from A\n'); put(a, 'bad.json', '{ from A'); await run(a);
    put(b, 'conf.ini', 'from B\n'); put(b, 'bad.json', '{ from B');
    t('unmergeable: 合得上', await run(b), 'ok');
    t('unmergeable: 留本机的', [get(b, 'conf.ini'), get(b, 'bad.json')], ['from B\n', '{ from B']);
    t('unmergeable: 对方的另存 .theirs-*', [theirsOf(b, 'conf.ini').map(f => fs.readFileSync(f, 'utf8')), theirsOf(b, 'bad.json').map(f => fs.readFileSync(f, 'utf8'))], [['from A\n'], ['{ from A']]);
    t('unmergeable: .theirs-* 不进仓库', git(remote, 'ls-tree', '-r', '--name-only', 'main').includes('.theirs-'), false);
  }
  { // claim 远端赢（走真合并）
    const { remote, a, b, run } = fresh();
    putJson(a, 'bots/x/schedules.json', [{ id: 's1' }]);
    await run(a); await run(b); await run(a);
    putJson(a, 'bots/x/schedules.json', [{ id: 's1', claim: { device: 'A' } }]); await run(a);
    putJson(b, 'bots/x/schedules.json', [{ id: 's1', claim: { device: 'B' } }]);
    t('claim: 合得上', await run(b), 'ok');
    t('claim: 先推的赢', [getJson(b, 'bots/x/schedules.json'), JSON.parse(inRemote(remote, 'bots/x/schedules.json'))], [[{ id: 's1', claim: { device: 'A' } }], [{ id: 's1', claim: { device: 'A' } }]]);
  }
  { // 二进制
    const { a, b, run } = fresh();
    const bin = k => Buffer.from([0x89, 0x50, 0x00, 0xff, 0xfe, 0xc3, 0x28, 0x80, k, 0x00]);
    put(a, 'pic.png', bin(1));
    await run(a); await run(b); await run(a);
    put(a, 'pic.png', bin(2)); await run(a);
    put(b, 'pic.png', bin(3));
    t('binary: 合得上', await run(b), 'ok');
    t('binary: 本机的字节没变', fs.readFileSync(path.join(b, 'pic.png')).toString('hex'), bin(3).toString('hex'));
    t('binary: 对方的另存且字节没变', theirsOf(b, 'pic.png').map(f => fs.readFileSync(f).toString('hex')), [bin(2).toString('hex')]);
    await run(a);
    t('binary: 推到远端再拉下来字节没变', fs.readFileSync(path.join(a, 'pic.png')).toString('hex'), bin(3).toString('hex'));
  }
  { // 中文、带空格的路径
    const { remote, a, b, run } = fresh();
    const md = '笔记 目录/今天 的 事.md', js = '笔记 目录/清单 二.json', raw = '笔记 目录/图 一.dat';
    put(a, md, '底\n'); putJson(a, js, [{ id: '底' }]); put(a, raw, '底');
    await run(a); await run(b); await run(a);
    put(a, md, '底\n甲加的\n'); putJson(a, js, [{ id: '底' }, { id: '甲' }]); put(a, raw, '甲'); await run(a);
    put(b, md, '底\n乙加的\n'); putJson(b, js, [{ id: '底' }, { id: '乙' }]); put(b, raw, '乙');
    t('unicode path: 合得上', await run(b), 'ok');
    t('unicode path: md 按行合', inRemote(remote, md), '底\n乙加的\n甲加的\n');
    t('unicode path: json 按 id 合', (JSON.parse(inRemote(remote, js) || '[]')).map(x => x.id), ['底', '乙', '甲']);
    t('unicode path: 合不了的另存', theirsOf(b, raw).map(f => fs.readFileSync(f, 'utf8')), ['甲']);
  }
  { // 只落后、本机没有新提交：快进，不造合并提交
    const { a, b, run } = fresh();
    put(a, 'x.md', '1\n');
    await run(a); await run(b); await run(a);
    put(a, 'x.md', '1\n2\n'); await run(a);
    t('behind only: 拉得到', [await run(b), get(b, 'x.md')], ['ok', '1\n2\n']);
    t('behind only: HEAD 就是远端那个提交', git(b, 'rev-parse', 'HEAD'), git(a, 'rev-parse', 'HEAD'));
  }
  { // 本机还没提交过：直接用远端的
    const { a, b, run } = fresh();
    put(a, 'x.md', 'remote\n'); await run(a);
    git(b, 'init', '-q', '-b', 'main');
    fs.appendFileSync(path.join(b, '.git', 'info', 'exclude'), '\n.gitignore\n');
    t('unborn: 直接用远端', [await run(b), get(b, 'x.md'), git(b, 'rev-parse', 'HEAD') === git(a, 'rev-parse', 'HEAD')], ['ok', 'remote\n', true]);
  }
  { // 本机还没提交过，add -A 之后、落地之前冒出一个和远端同名的文件：不许盖掉
    const { a, b, run } = fresh();
    putJson(a, 'same.json', [{ id: 'from-a' }]); await run(a);
    git(b, 'init', '-q', '-b', 'main');
    fs.appendFileSync(path.join(b, '.git', 'info', 'exclude'), '\n.gitignore\n');
    let fired = false;
    hook = args => { if (!fired && args[0] === 'fetch') { fired = true; putJson(b, 'same.json', [{ id: 'from-b' }]); } };
    const first = await run(b);
    hook = null;
    await run(b);
    t('unborn: 刚冒出来的本机文件没被盖掉', [fired, first, (getJson(b, 'same.json') || []).map(x => x.id).sort()], [true, 'ok', ['from-a', 'from-b']]);
  }
  }

  // ---- 合并期间本机写数据
  if (part(2)) {
  { // 冲突合并途中 projects.log 和 projects.start
    const { a, b, run } = fresh();
    projects.projects(a);
    const pid = projects.getProject(a, 'Mass').id;
    const w = projects.start(a, pid, { title: '共同的事', by: '你' });
    await run(a); await run(b); await run(a);
    projects.log(a, pid, w.id, { who: 'A', kind: '备注', text: 'A 同步前记的' }); await run(a);
    projects.log(b, pid, w.id, { who: 'B', kind: '备注', text: 'B 同步前记的' });
    let logged = 'hook 没触发', started = 'hook 没触发';
    hook = args => {
      // 旧做法读 stage（show :1:），新做法读 blob（cat-file）：都是「已经知道有冲突、还没合完」的时刻
      if (logged === 'hook 没触发' && (args[0] === 'show' || args[0] === 'cat-file')) {
        logged = attempt(() => projects.log(b, pid, w.id, { who: 'B', kind: '备注', text: 'B 合并途中记的' }));
        started = attempt(() => projects.start(b, pid, { title: 'B 合并途中开的事', by: 'B' }));
      }
    };
    const res = await run(b);
    hook = null;
    t('mid-merge: projects.log 成功', logged, 'ok');
    t('mid-merge: projects.start 成功', started, 'ok');
    t('mid-merge: 同步本身成功（落地被拒后重试）', res, 'ok');
    await run(b); await run(a);
    for (const [name, dir] of [['A', a], ['B', b]]) {
      const list = projects.works(dir, pid);
      t(`mid-merge: ${name} 上四条记录都在`, (list.find(x => x.id === w.id)?.events || []).map(e => e.text).filter(x => /记的/.test(x)).sort(), ['A 同步前记的', 'B 同步前记的', 'B 合并途中记的'].sort());
      t(`mid-merge: ${name} 上途中开的事在`, list.some(x => x.title === 'B 合并途中开的事'), true);
    }
  }
  { // 合并算完、落地之前工作区里没有冲突标记
    const { a, b, run } = fresh();
    putJson(a, 'x.json', [{ id: '1' }]);
    await run(a); await run(b); await run(a);
    putJson(a, 'x.json', [{ id: '1' }, { id: 'a' }]); await run(a);
    putJson(b, 'x.json', [{ id: '1' }, { id: 'b' }]);
    const seen = [];
    hook = args => { if (args[0] !== '--version') seen.push(get(b, 'x.json')); };
    await run(b);
    hook = null;
    t('mid-merge: 每条 git 命令前看工作区都是合法 json', seen.length > 5 && seen.every(s => { try { JSON.parse(s); return true; } catch { return false; } }), true);
  }
  { // fetch 时本机写了远端也改了的文件
    const { remote, a, b, run } = fresh();
    putJson(a, 'x.json', [{ id: '1' }]);
    await run(a); await run(b); await run(a);
    putJson(a, 'x.json', [{ id: '1' }, { id: 'a' }]); await run(a);
    let fired = false;
    hook = args => { if (!fired && args[0] === 'fetch') { fired = true; putJson(b, 'x.json', [{ id: '1' }, { id: 'b' }]); } };
    const res = await run(b);
    hook = null;
    t('fetch race: 一次 syncUntilPushed 就合上', [fired, res], [true, 'ok']);
    await run(b); await run(a);
    t('fetch race: 两台都有两条', [a, b].map(d => (getJson(d, 'x.json') || []).map(x => x.id).sort()), [['1', 'a', 'b'], ['1', 'a', 'b']]);
  }
  { // 次次都被拒：抛错，本机写的东西原样在，远端不动
    const { remote, a, b, run } = fresh();
    putJson(a, 'x.json', [{ id: '0' }]);
    await run(a); await run(b); await run(a);
    putJson(a, 'x.json', [{ id: '0' }, { id: 'a' }]); await run(a);
    const before = git(remote, 'rev-parse', 'main');
    let k = 0;   // 每次落地前本机都再写一次，且合出来的结果总和本机不一样，所以次次都要更新这个文件
    hook = args => { if (args[0] === 'merge' && args.includes('--ff-only')) putJson(b, 'x.json', [{ id: '0' }, { id: `b${++k}` }]); };
    const res = await run(b);
    hook = null;
    t('retries: 试满 4 次', k, 4);
    t('retries: 用完抛错说下一轮再来', /下一轮再来/.test(res), true);
    t('retries: 本机最后写的原样在', getJson(b, 'x.json'), [{ id: '0' }, { id: 'b4' }]);
    t('retries: 远端没动', git(remote, 'rev-parse', 'main'), before);
    t('retries: 没留 MERGE_HEAD', fs.existsSync(path.join(b, '.git', 'MERGE_HEAD')), false);
    t('retries: 下一轮就合上', await run(b), 'ok');
  }
  }

  // ---- 遗留 MERGE_HEAD
  if (part(3)) {
  const stuck = async () => {
    const env = fresh(), { a, b, run } = env;
    putJson(a, 'x.json', [{ id: '1' }]); put(a, 'clean.md', 'base\n');
    await run(a); await run(b); await run(a);
    putJson(a, 'x.json', [{ id: '1' }, { id: 'a' }]); put(a, 'clean.md', 'base\nfrom A\n'); await run(a);
    putJson(b, 'x.json', [{ id: '1' }, { id: 'b' }]);
    git(b, 'add', '-A'); git(b, 'commit', '-q', '-m', 'b local');
    git(b, 'fetch', '-q', 'origin');
    try { git(b, 'merge', '-q', '--no-edit', 'origin/main'); } catch { /* 要的就是冲突 */ }
    if (!fs.existsSync(path.join(b, '.git', 'MERGE_HEAD')) || !get(b, 'x.json').includes('<<<<<<<')) throw new Error('没造出合并中间态');
    return env;
  };
  {
    const { remote, a, b, run } = await stuck();
    t('MERGE_HEAD: 同步成功', await run(b), 'ok');
    t('MERGE_HEAD: 远端历史里从没出现冲突标记', git(remote, 'log', '-p', '-m', 'main').includes('<<<<<<<'), false);
    let merged = null;
    try { merged = JSON.parse(inRemote(remote, 'x.json')).map(x => x.id).sort(); } catch { /* 不是合法 json，断言会报 */ }
    t('MERGE_HEAD: 两边的条目都合上了', merged, ['1', 'a', 'b']);
    t('MERGE_HEAD: 已经没有中间态', fs.existsSync(path.join(b, '.git', 'MERGE_HEAD')), false);
  }
  { // 崩了以后又往冲突文件里写过东西：收回前留一份
    const { b, run } = await stuck();
    put(b, 'x.json', '[{"id":"崩后写的"}]');
    await run(b);
    const kept = path.join(b, '.git', 'mass-aborted');
    t('MERGE_HEAD: 崩后写进冲突文件的内容留了一份', fs.existsSync(kept) && fs.readdirSync(kept).map(d => get(path.join(kept, d), 'x.json')), ['[{"id":"崩后写的"}]']);
  }
  { // abort 失败：崩后本机又改了一个已经干净合进来的文件，git 拒绝 --abort
    const { remote, b, run } = await stuck();
    put(b, 'clean.md', 'base\nfrom A\n崩后本机写的\n');
    const before = git(remote, 'rev-parse', 'main'), head = git(b, 'rev-parse', 'HEAD'), marked = get(b, 'x.json');
    const seen = [];
    hook = args => { seen.push(args[0]); };
    const res = await run(b);
    hook = null;
    t('abort fails: 报错说收不回来', /收不回来/.test(res), true);
    t('abort fails: 没跑 add / commit / push', seen.filter(x => ['add', 'commit', 'push'].includes(x)), []);
    t('abort fails: 本机 HEAD 和远端都没动', [git(b, 'rev-parse', 'HEAD'), git(remote, 'rev-parse', 'main')], [head, before]);
    t('abort fails: 文件原样', [get(b, 'x.json'), get(b, 'clean.md')], [marked, 'base\nfrom A\n崩后本机写的\n']);
  }
  { // abort 失败在 index.lock 上：git 的说明有六七行，报错里要留着点名文件的那一行
    const { b, run } = await stuck();
    fs.writeFileSync(path.join(b, '.git', 'index.lock'), '');
    const res = await run(b);
    t('abort fails: 报错里点名挡路的文件', [/收不回来/.test(res), /index\.lock/.test(res)], [true, true]);
  }
  { // 没有 MERGE_HEAD 但 index 里有没合完的文件：同样不许 add -A
    const { remote, b, run } = await stuck();
    fs.rmSync(path.join(b, '.git', 'MERGE_HEAD'));
    const before = git(remote, 'rev-parse', 'main');
    const res = await run(b);
    t('unmerged index: 报错且远端没动', [/没合完/.test(res), git(remote, 'rev-parse', 'main') === before], [true, true]);
  }
  }

  // ---- git 版本
  if (part(3)) {
  {
    const { remote, a, b, run } = fresh();
    put(a, 'x.md', '1\n'); await run(a);
    put(b, 'y.md', '2\n');
    const seen = [];
    hook = args => { seen.push(args[0]); if (args[0] === '--version') return { out: 'git version 2.37.1.windows.1\n' }; };
    const res = await run(b);
    hook = null;
    t('old git: 报错里写明版本和要升级', /git 是 2\.37\.1/.test(res) && /2\.38/.test(res) && /升级/.test(res), true);
    t('old git: 除了查版本一条 git 都没跑', seen, ['--version']);
    t('old git: 数据目录原样', fs.readdirSync(b), ['y.md']);
    t('gitVersion: 读得到本机版本号', typeof sync.gitVersion === 'function' && /^\d+\.\d+\.\d+$/.test(sync.gitVersion()), true);
  }
  }

  // ---- 项目重复
  if (part(3)) {
  { // Mass-PC：随机编号的老 projects.json；新装那台先种了固定编号、还开了事
    const { a, b, run } = fresh();
    const old = ['Mass', '荒诞日常', '桌宠', '厂牌'].map((name, i) => ({ id: `rand${i}`, name, dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' }));
    putJson(a, 'projects.json', old);
    const wa = projects.start(a, 'rand0', { title: 'A 的老事', by: '你' });
    projects.projects(b);
    const seedId = projects.getProject(b, 'Mass').id;
    const wb = projects.start(b, seedId, { title: 'B 同步前开的事', by: '你' });
    t('双种子: A 先推', await run(a), 'ok');
    t('双种子: B 合上', await run(b), 'ok');
    await run(a);
    for (const [name, dir] of [['A', a], ['B', b]]) {
      const ps = projects.projects(dir);
      t(`双种子: ${name} 上 4 个项目不重复`, ps.map(p => p.name).sort(), ['Mass', '荒诞日常', '桌宠', '厂牌'].sort());
      t(`双种子: ${name} 上 Mass 用的是同一条`, projects.getProject(dir, 'Mass').id, 'rand0');
      t(`双种子: ${name} 上两边的事都在`, projects.works(dir, 'rand0').map(x => x.title).sort(), ['A 的老事', 'B 同步前开的事'].sort());
    }
    t('双种子: 旧编号名下的事能 log', attempt(() => projects.log(a, seedId, wb.id, { who: 'A', kind: '备注', text: 'A 给 B 的事记一条' })), 'ok');
    t('双种子: 旧编号名下的事能完成', attempt(() => projects.done(a, 'rand0', wb.id, { who: 'A' })), 'ok');
    t('双种子: A 的老事也能用旧编号 log', attempt(() => projects.log(b, seedId, wa.id, { who: 'B', kind: '备注', text: 'x' })), 'ok');
  }
  { // 两台都是全新安装
    const { a, b, run } = fresh();
    projects.projects(a);
    await new Promise(r => setTimeout(r, 20));
    projects.projects(b);
    await run(a); await run(b);
    t('双种子: 两台全新安装，文件里就只有 4 条', (getJson(b, 'projects.json') || []).length, 4);
  }
  }

  // ---- done + waiting
  if (part(3)) {
  { // A 标完成，B 随后推来带 waiting 的交回
    const { a, b, run } = fresh();
    projects.projects(a);
    const pid = projects.getProject(a, 'Mass').id;
    const w = projects.start(a, pid, { title: '两头写', by: '你' });
    await run(a); await run(b); await run(a);
    projects.done(a, pid, w.id, { who: '你' }); await run(a);
    projects.log(b, pid, w.id, { who: '码农', kind: '交回', text: '做完了' }, { waiting: '你' });
    await run(b);
    const raw = (getJson(b, `works/${pid}.json`) || [])[0] || {};
    t('done+waiting: 合出来文件里两样都在', [raw.status, raw.waiting], ['done', '你']);
    t('done+waiting: works 读出来 waiting 为空', projects.works(b, pid)[0]?.waiting, '');
    t('done+waiting: find 读出来 waiting 为空', projects.find(b, w.id).work.waiting, '');
    t('done+waiting: summary waiting 为空', projects.summary(raw).waiting, '');
    projects.reopen(b, pid, w.id);
    t('done+waiting: 重开后不带着旧的 waiting', projects.find(b, w.id).work.waiting, '');
  }
  }
}

// 页面和待办：两台各改各的都留；改到同一段，后改的留下、另一份另存
async function pagesMain() {
  if (!part(4)) return;
  const pages = require('../src/pages.js'), todos = require('../src/todos.js'), r2 = path.join(root, 'pages'), remote = path.join(r2, 'r.git'), a = path.join(r2, 'a'), b = path.join(r2, 'b');
  fs.mkdirSync(r2, { recursive: true });
  const g = (cwd, ...args) => cp.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  g(r2, 'init', '-q', '--bare', '-b', 'main', remote);
  for (const d of [a, b]) { g(r2, 'clone', '-q', remote, d); g(d, 'config', 'user.name', 't'); g(d, 'config', 'user.email', 't@t'); g(d, 'config', 'core.autocrlf', 'false'); }
  const look = () => require('../src/fsturn.js').clear(true), tick = () => new Promise(r => setTimeout(r, 15));
  const p = pages.write(a, { title: '规则', body: '# 规则\n\n第一段\n\n中间\n\n第二段\n' }, 'pp'), w = todos.add(a, 'pp', { title: '活', body: '说明' }, '甲');
  await syncUntilPushed(a, 'a'); await syncUntilPushed(b, 'b'); look();
  t('页面: 传到另一台一个字不差', pages.find(b, p.id)?.body, p.body);
  pages.write(a, { id: p.id, old: '第一段', new: '第一段 甲改' }); await tick(); pages.write(b, { id: p.id, old: '第二段', new: '第二段 乙改' }); pages.write(b, { id: p.id, title: '新名字' });
  todos.log(a, w.id, { who: '甲', text: '甲记的' }); await tick(); todos.log(b, w.id, { who: '乙', text: '乙记的' });
  await syncUntilPushed(a, 'a'); await syncUntilPushed(b, 'b'); await syncUntilPushed(a, 'a'); look();
  t('页面: 改了不同的段，两边都在', [a, b].map(d => { const x = pages.find(d, p.id); return x.body.includes('第一段 甲改') && x.body.includes('第二段 乙改') && x.title; }), ['新名字', '新名字']);
  t('页面: 没冲突就不另存', pages.other(b, pages.find(b, p.id)).length, 0);
  t('待办: 两边记的都在', todos.find(a, w.id).item.events.map(e => e.text).sort(), ['甲记的', '乙记的', '活'].sort());
  pages.write(a, { id: p.id, old: '中间', new: '中间 甲' }); todos.edit(a, w.id, { body: '说明 甲' }, '甲'); await tick(); await tick();
  pages.write(b, { id: p.id, old: '中间', new: '中间 乙' }); todos.edit(b, w.id, { body: '说明 乙' }, '乙');
  await syncUntilPushed(a, 'a'); await syncUntilPushed(b, 'b'); await syncUntilPushed(a, 'a'); look();
  t('页面: 改到同一段，后改的留下', [a, b].map(d => pages.find(d, p.id).body.includes('中间 乙') && !pages.find(d, p.id).body.includes('<<<<')), [true, true]);
  t('页面: 先改的那份另存在合的那台', pages.other(b, pages.find(b, p.id)).map(f => fs.readFileSync(f, 'utf8').includes('中间 甲')), [true]);
  t('待办: 说明同时改，后改的留下，另一份另存', [todos.find(a, w.id).item.body, todos.find(b, w.id).item.body, fs.readdirSync(path.join(b, 'todo/pp')).filter(f => f.includes('.theirs-')).length], ['说明 乙', '说明 乙', 1]);
  const ref = path.join(b, '.git/refs/remotes/origin/main'); fs.writeFileSync(ref, Buffer.alloc(41)); fs.writeFileSync(path.join(a, '甲.txt'), '甲'); fs.writeFileSync(path.join(b, '乙.txt'), '乙');
  await syncUntilPushed(a, 'a'); let broke = ''; await syncUntilPushed(b, 'b').catch(e => { broke = e.message; }); if (!broke) await syncUntilPushed(a, 'a');
  t('断电把「远端到哪了」写成一串 0：自己重拉，两边的改动都在', [broke, /^[0-9a-f]{40}\n$/.test(fs.readFileSync(ref, 'utf8')), fs.existsSync(path.join(a, '乙.txt')), fs.existsSync(path.join(b, '甲.txt'))], ['', true, true, true]);
  t('另存的那份不当成一页、一条', [pages.list(b, 'pp').length, todos.list(b, 'pp').length], [1, 1]);
}

main().then(pagesMain).catch(e => { fail++; console.log('FAIL 测试自己出错', e.stack); }).finally(() => {
  hook = null;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  console.log(fail ? fail + ' failed' : 'all passed');
  process.exitCode = fail ? 1 : 0;
});
