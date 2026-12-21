// node scripts/editorial-test.cjs
// 编辑部稿件（src/editorial.js）：稿件现状、文稿仓库存档（用本地的空仓库当 GitHub）。
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const S = f => require(path.join(__dirname, '..', 'src', f));
const ed = S('editorial'), projects = S('projects');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-editorial-test-'));
const data = path.join(tmp, 'data');
fs.mkdirSync(data);
const p = projects.projects(data).find(x => x.name === '厂牌') || projects.saveProject(data, { name: '厂牌', dirs: [], scope: '宣发' });
const w = projects.start(data, p.id, { title: '黑话#02', by: '用户' });
const get = () => projects.find(data, w.id).work;

ok('没交稿不算稿件', !ed.isPiece(get()));
projects.log(data, p.id, w.id, { who: '主笔', kind: '提交', text: '第一版正文' });
ok('交了稿：待你审', ed.isPiece(get()) && ed.pieceOf(get()).stage === '待你审' && ed.pieceOf(get()).text === '第一版正文');
projects.log(data, p.id, w.id, { who: '你', kind: '返工', text: '标题再改改', ref: { approved: '' } });
ok('打回了', ed.pieceOf(get()).stage === '打回了');
projects.log(data, p.id, w.id, { who: '主笔', kind: '提交', text: '第二版正文' });
ok('再交一版：又等你审，算第 2 版', ed.pieceOf(get()).stage === '待你审' && ed.pieceOf(get()).version === 2);
projects.log(data, p.id, w.id, { who: '你', kind: '答', text: '通过', ref: projects.approvalRef(get(), '通过') });
ok('通过了', ed.pieceOf(get()).stage === '已通过' && ed.pieceOf(get()).approved);
projects.log(data, p.id, w.id, { who: '编辑', kind: '动手', text: '小黑盒发了', ref: { platform: '小黑盒', url: 'https://www.xiaoheihe.cn/x/1' } });
ok('有链接：已发布', ed.pieceOf(get()).stage === '已发布' && ed.pieceOf(get()).links[0].url.endsWith('/x/1'));
const md = ed.render(get());
ok('存档：标题、状态、链接、正文都在', md.startsWith('# 黑话#02') && md.includes('已发布') && md.includes('小黑盒：https://www.xiaoheihe.cn/x/1') && md.includes('第二版正文') && !md.includes('第一版正文'));
ok('文件名用开事日期和编号', ed.fileOf(get()) === `稿件/${get().createdAt.slice(0, 10)}-${w.id}.md`);

// 文稿仓库：本地空仓库当远端
(async () => {
  try {
    const bare = path.join(tmp, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    const transport = dir => ({
      fetch: async d => { execFileSync('git', ['fetch', '-q', bare, '+refs/heads/*:refs/remotes/origin/*'], { cwd: d }); },
      push: async d => { try { execFileSync('git', ['push', '-q', bare, 'HEAD:refs/heads/main'], { cwd: d, stdio: 'pipe' }); return { code: 0, err: '' }; } catch (e) { return { code: 1, err: String(e.stderr) }; } },
    });
    const a = path.join(tmp, 'a'), b = path.join(tmp, 'b');
    const r1 = await ed.archive({ dir: a, transport: transport(a), works: projects.works(data, p.id), device: 'A' });
    const files = execFileSync('git', ['-c', 'core.quotepath=false', '--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim().split('\n');
    ok('推上去了：README 和这篇', r1.changed && files.includes('README.md') && files.includes(ed.fileOf(get())), files.join());
    ok('没变化不再提交', !(await ed.archive({ dir: a, transport: transport(a), works: projects.works(data, p.id), device: 'A' })).changed);
    // 另一台：先对齐远端，再写自己的，推得上去，第一台那篇也还在
    const w2 = projects.start(data, p.id, { title: '黑话#01', by: '用户' });
    projects.log(data, p.id, w2.id, { who: '主笔', kind: '提交', text: '一期正文' });
    const r2 = await ed.archive({ dir: b, transport: transport(b), works: projects.works(data, p.id), device: 'B' });
    const files2 = execFileSync('git', ['-c', 'core.quotepath=false', '--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    ok('另一台接着推，两篇都在', r2.changed && files2.includes(w.id) && files2.includes(w2.id));
    // 第一台落后了：重来时先对齐再推
    projects.log(data, p.id, w.id, { who: '编辑', kind: '动手', text: 'X 发了', ref: { platform: 'X', url: 'https://x.com/1' } });
    const r3 = await ed.archive({ dir: a, transport: transport(a), works: projects.works(data, p.id), device: 'A' });
    const blob = execFileSync('git', ['--git-dir', bare, 'show', `main:${ed.fileOf(get())}`], { encoding: 'utf8' });
    ok('落后的那台也推得上，不丢别人的', r3.changed && blob.includes('X：https://x.com/1') && execFileSync('git', ['-c', 'core.quotepath=false', '--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).includes(w2.id));
    ok('仓库里没有图片视频', !/\.(png|jpe?g|gif|mp4|webm)$/im.test(execFileSync('git', ['-c', 'core.quotepath=false', '--git-dir', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' })));
    ok('素材目录在本机数据下，按事分开', ed.mediaDir('D:/x/local', w.id).replace(/\\/g, '/') === `D:/x/local/editorial-media/${w.id}`);
  } catch (e) { fail++; console.log('FAIL 抛错', e.stack); }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `${fail} 项没过` : '全部通过');
  process.exit(fail ? 1 : 0);
})();
