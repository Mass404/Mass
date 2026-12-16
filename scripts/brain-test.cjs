// node scripts/brain-test.cjs：外部 agent 用的 recall / brain_propose，和工作台记忆补导的状态处理
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const brain = require('../src/brain.js');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-'));

const r = brain.proposeFrom(dir, { title: 'Orca 能当多设备派活的手脚', text: '命令行编排加配对服务器', kind: '经验', scope: 'workbench' }, 'Claude Code');
ok('proposeFrom 返回 id 且待验收', /^[0-9a-f]{10}$/.test(r.id) && r.status === '待验收' && !r.duplicate);
const e = brain.get(dir, r.id);
ok('source 记 who', e.source === 'agent:Claude Code');
ok('正文、范围、类型记对', e.body === '命令行编排加配对服务器' && e.scope === 'workbench' && e.kind === '经验');
ok('进待验收列表', brain.pending(dir).some(x => x.id === r.id));
ok('待验收的搜不到', brain.recallList(dir, 'Orca 派活').length === 0);
ok('同标题不重复交', brain.proposeFrom(dir, { title: 'Orca 能当多设备派活的手脚', text: 'x' }, 'Claude Code').duplicate === true);
let bad = false; try { brain.proposeFrom(dir, { title: 'a', text: 'b' }, ''); } catch { bad = true; }
ok('who 为空拒', bad);
bad = false; try { brain.proposeFrom(dir, { title: '', text: 'b' }, 'x'); } catch { bad = true; }
ok('标题为空拒', bad);

brain.setStatus(dir, r.id, '现行');
const found = brain.recallList(dir, 'Orca 派活');
ok('验收后 recall 搜得到', found.length === 1 && found[0].id === r.id && found[0].status === '现行' && found[0].title && found[0].body && found[0].kind);
ok('scope 过滤：对的范围', brain.recallList(dir, 'Orca 派活', 'workbench').length === 1);
ok('scope 过滤：别的范围没有', brain.recallList(dir, 'Orca 派活', 'hvz').length === 0);

// 回归：两次写落在同一个时钟 tick 里，mtime 一模一样。把每次落盘的 mtime 钉成同一个值，让它必现
{
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-tick-'));
  const rename = fs.renameSync, T = new Date(1700000000000);
  fs.renameSync = (a, b) => { rename(a, b); fs.utimesSync(b, T, T); };
  try {
    const a = brain.propose(d2, { title: '同一刻验收', body: 'alpha' }, 't');
    brain.list(d2);
    brain.setStatus(d2, a.id, '现行');
    ok('同 mtime：验收后马上搜得到', brain.recallList(d2, 'alpha').length === 1);
    brain.update(d2, a.id, {});   // 先带上 version，下面那次改动前后文件大小才一样
    brain.search(d2, 'alpha');
    brain.update(d2, a.id, { body: 'bravo' });
    ok('同 mtime 同大小：改正文后索引跟着变', brain.recallList(d2, 'bravo').length === 1 && brain.recallList(d2, 'alpha').length === 0);
    const [b, c] = ['目标甲', '目标乙'].map(title => brain.setStatus(d2, brain.propose(d2, { title }, 't').id, '现行'));
    brain.addLinks(d2, [{ from: a.id, to: b.id, rel: '补充' }], 't');
    brain.linkedFrom(d2, [a]);
    brain.addLinks(d2, [{ from: a.id, to: c.id, rel: '补充' }], 't');
    ok('同 mtime：新加的连线马上可见', brain.linkedFrom(d2, [a]).length === 2);
    // 同步落盘：别的进程写的、mtime 没变但大小变了，过了 1.5 秒要读到
    const f = path.join(d2, 'brain', `${a.id}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...brain.get(d2, a.id), body: 'charlie from sync' }));
    fs.utimesSync(f, T, T);
    const now = Date.now;
    Date.now = () => now() + 2000;
    try { ok('同 mtime：同步落盘的改动读得到', brain.get(d2, a.id).body === 'charlie from sync'); } finally { Date.now = now; }
  } finally { fs.renameSync = rename; fs.rmSync(d2, { recursive: true, force: true }); }
}

// 补导：工作台里待验收的导进来还是待验收
const src = fs.mkdtempSync(path.join(os.tmpdir(), 'wbmem-'));
const mk = (id, status, updatedAt) => fs.writeFileSync(path.join(src, `${id}.json`), JSON.stringify({ id, kind: '经验', scope: 'workbench', status, title: `条目${id}`, body: 'b', tags: [], pinned: true, createdAt: updatedAt, updatedAt }));
mk('aaaaaaaaaa', '待验收', '2026-12-10T00:00:00Z');
mk('bbbbbbbbbb', '现行', '2026-12-10T00:00:00Z');
mk('cccccccccc', '不认识的状态', '2026-12-10T00:00:00Z');
// 导入是另一个进程写的，brain 的读缓存最多晚 1.5 秒才看到：等一下
const run = () => { cp.execFileSync(process.execPath, [path.join(__dirname, 'import-workbench-memory.cjs'), src, dir], { encoding: 'utf8' }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1700); };
run();
ok('导入：待验收仍是待验收', brain.get(dir, 'aaaaaaaaaa').status === '待验收');
ok('导入：现行仍是现行', brain.get(dir, 'bbbbbbbbbb').status === '现行');
ok('导入：不认识的状态按待验收', brain.get(dir, 'cccccccccc').status === '待验收');
ok('导入：不带常驻', brain.get(dir, 'aaaaaaaaaa').pinned === false);
// Mass 里验收了，工作台后来又改了正文但仍待验收：不倒退
brain.setStatus(dir, 'aaaaaaaaaa', '现行');
mk('aaaaaaaaaa', '待验收', '2099-01-01T00:00:00Z');
run();
ok('导入：Mass 已验收的不倒退回待验收', brain.get(dir, 'aaaaaaaaaa').status === '现行');

fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
