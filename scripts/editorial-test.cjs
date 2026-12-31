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

{ // 写在回话里的整篇
  const long = '这一节讲清楚一件事。'.repeat(50), art = `# 怎么选字体：看得清\n\n开头。\n\n### 甲\n\n${long}\n\n[配图：街]\n\n### 乙\n\n${long}\n\n[作者卡片]`, want = art.replace('[作者卡片]', '[配图：作者卡片]');
  ok('从回话里取出整篇，前后的说明和出处不要', ed.draftIn(`写好了，存在 D:\\x\n\n- 说明\n\n${art}\n\n---\n\n### 资料来源\n1. https://a.com`) === want);
  ok('没有作者卡片，到出处为止', ed.draftIn(`${art.replace('\n\n[作者卡片]', '')}\n\n---\n\n### 资料来源\n1. x`) === art.replace('\n\n[作者卡片]', ''));
  ok('不是整篇的不拿', !ed.draftIn('# 标题\n\n短短一句') && !ed.draftIn(long + long) && !ed.draftIn('```\n' + art + '\n```'));
  const dir = path.join(tmp, 'm'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'a.md'), art.replace('街', '河')); fs.writeFileSync(path.join(tmp, 'b.md'), art);
  ok('说存进素材文件夹了：以文件为准', ed.draftOf(`写回 \`${path.join(dir, 'a.md')}\`：好了`, dir) === want.replace('街', '河') && ed.draftOf(`写回 \`${path.join(dir, 'a.md')}\`\n\n${art}`, dir).includes('河'));
  ok('别处的文件不读', !ed.draftOf(`写回 \`${path.join(tmp, 'b.md')}\``, dir) && !ed.draftOf(`写回 \`${dir}\\..\\b.md\``, dir));
  const v = (who, text, why) => ({ who, at: '', kind: '提交', text, ref: { hash: '1', why } }), w2 = { events: [v('主笔', want), v('你', ed.withTitle(want, '我定的'), '换标题')] };
  ok('用户定过的标题，旧标题顶不回来；真起了新的不拦', ed.split(ed.keepTitle(w2, want)).title === '我定的' && ed.split(ed.keepTitle(w2, ed.withTitle(want, '全新的'))).title === '全新的');
  const m = ed.titlesFor({ 小黑盒: '旧的', 小红书: '另起的', 'X 英文': 'Old' }, '栏目#01：新的'), L = '长'.repeat(21);
  ok('一篇一个标题：中文平台全用它，英文的不动', ['小黑盒', '公众号', 'X 中文', '小红书', '公众号贴图'].every(k => m[k] === '栏目#01：新的') && m['X 英文'] === 'Old');
  ok('以前的长标题照当时交的', ed.titlesFor({ 小红书: '短的' }, L).小红书 === '短的' && !ed.longTitle('长'.repeat(20)) && ed.longTitle(L));
  ok('标题超过 20 字交不上，说现在几个字；原来就长的再交不拦', /最多 20 字.*现在 21 字/.test(ed.badSubmit(`# ${L}\n\n文`)) && !ed.badSubmit(`# ${L}\n\n改`, `# ${L}\n\n文`) && !ed.badSubmit(want));
  ok('已经有稿子了，交付清单不能当稿子交', /kind=动手/.test(ed.badSubmit('【小黑盒】\n标题：甲', want)) && !ed.badSubmit('X：第一版') && !ed.badSubmit('X：第二版', 'X：第一版'));
  ok('第一次交就是清单的也不收，说该怎么写', /第一行「# 标题」/.test(ed.badSubmit('【小黑盒】\n标题：甲\n正文：\n乙\n素材路径：D:/x')) && !ed.badSubmit('标题：甲'));
}
{ const q = ed.titlesPrompt('# 旧的\n\n正文', { hint: '第二个再短一点', used: ['甲', '乙'], last: ['甲', '乙'], draft: '我写的' }), z = ed.titlesPrompt('# 旧的\n\n正文');
  ok('换标题：意见、刚给的几个、自己写了一半的都带上', /第二个再短一点/.test(q) && /2\. 乙/.test(q) && /用户自己写的：我写的/.test(q) && !/用户自己写的|刚才给的/.test(z) && /没给意见/.test(z));
  ok('换标题：20 字以内，超了的不要', /最多 20 个字/.test(z) && ed.parseTitles(`${'长'.repeat(21)}\n短的`, [], 20).join() === '短的');
  ok('英文标题按英文来', /用英文写.*90 个字符/.test(ed.titlesPrompt('# A', { en: true })) && ed.parseTitles('x'.repeat(90), [], 120).length === 1 && !ed.parseTitles('x'.repeat(90)).length); }
ok('没交稿不算稿件', !ed.isPiece(get()));
projects.log(data, p.id, w.id, { who: '主笔', kind: '提交', text: '第一版正文' });
ok('交了稿：待你审', ed.isPiece(get()) && ed.pieceOf(get()).stage === '待你审' && ed.pieceOf(get()).text === '第一版正文');
projects.log(data, p.id, w.id, { who: '你', kind: '返工', text: '标题再改改', ref: { approved: '' } });
ok('打回了', ed.pieceOf(get()).stage === '打回了');
projects.log(data, p.id, w.id, { who: '主笔', kind: '提交', text: '第二版正文' });
ok('再交一版：又等你审，算第 2 版', ed.pieceOf(get()).stage === '待你审' && ed.pieceOf(get()).version === 2);
projects.log(data, p.id, w.id, { who: '你', kind: '答', text: '通过', ref: projects.approvalRef(get(), '通过') });
ok('通过了', ed.pieceOf(get()).stage === '已通过' && ed.pieceOf(get()).approved);
{ const w2 = projects.start(data, p.id, { title: '长稿', by: '用户' }), long = '英文稿（X）：\n# T\n' + 'word '.repeat(2400) + 'END';
  projects.log(data, p.id, w2.id, { who: '主笔', kind: '备注', text: long });
  ok('英文稿记成备注：整篇留着，不截断', projects.find(data, w2.id).work.events.some(e => e.text === long)); }
projects.log(data, p.id, w.id, { who: '编辑', kind: '动手', text: '小黑盒发了', ref: { platform: '小黑盒', url: 'https://www.xiaoheihe.cn/x/1' } });
ok('有链接：已发布', ed.pieceOf(get()).stage === '已发布' && ed.pieceOf(get()).links[0].url.endsWith('/x/1'));
{ const e = { kind: '动手', who: '编辑', text: '改链接', ref: { platform: '小黑盒', url: 'https://www.xiaoheihe.cn/x/2' } }, was = get();
  const l = ed.pieceOf({ ...was, events: [...was.events, e] }).links;
  ok('同一平台再记一次：换成新链接，不多一条', l.length === 1 && l[0].url.endsWith('/x/2')); }
{ const w3 = projects.start(data, p.id, { title: '断在半路', by: '用户' }), now = () => projects.find(data, w3.id).work, ops = S('workops').make(data);
  projects.log(data, p.id, w3.id, { who: '主笔', kind: '提交', text: '正文' });
  const un = () => ed.pieceOf(now()).unsure.join();
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: 'X 没法确认', ref: { platform: 'X', unsure: true } });
  ok('没法确认：标出来，不算发了', un() === 'X' && !projects.pieceStatus(now()).posted.length && !ed.pieceOf(now()).links.length);
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: '没发', ref: { platform: 'X', notSent: true } });
  ok('用户说的发没发，别人报的不认', un() === 'X');
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: 'X 已发布', ref: { platform: 'X', url: 'https://x.com/a/status/1' } });
  ok('找到正式页就不用再问', un() === '');
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: '小红书没法确认', ref: { platform: '小红书', unsure: true } });
  projects.log(data, p.id, w3.id, { who: '你', kind: '动手', text: '小红书发了', ref: { platform: '小红书', sent: true } });
  ok('用户说发了：算发了，没链接也不再催', un() === '' && projects.pieceStatus(now()).posted.join() === 'X,小红书' && ed.unsent(now(), ['小红书']).length === 0);
  const rd = () => projects.pieceStatus(now()).ready.join();
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: 'B站填好了', ref: { platform: 'B站', ready: true } });
  ok('填好了：等用户点发布，不算发了', rd() === 'B站' && !projects.pieceStatus(now()).posted.includes('B站'));
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: 'B站 已发布', ref: { platform: 'B站', url: 'https://b.com/1' } });
  ok('发了就不再等', rd() === '');
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: '抖音填好了', ref: { platform: '抖音', ready: true } });
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: '抖音没法确认', ref: { platform: '抖音', unsure: true } });
  ok('填好之后又看不出发没发：改问发没发', rd() === '' && un() === '抖音');
  projects.log(data, p.id, w3.id, { who: '你', kind: '动手', text: '抖音没发', ref: { platform: '抖音', notSent: true } });
  ops.log({ work: w3.id, who: '编辑', kind: '动手', text: '小黑盒没法确认', ref: { platform: '小黑盒', unsure: true } });
  projects.log(data, p.id, w3.id, { who: '你', kind: '动手', text: '小黑盒没发', ref: { platform: '小黑盒', notSent: true } });
  ok('用户说没发：放开，可以重填', un() === '' && ed.unsent(now(), ['小黑盒']).join() === '小黑盒'); }
const md = ed.render(get());
ok('存档：标题、状态、链接、正文都在', md.startsWith('# 黑话#02') && md.includes('已发布') && md.includes('小黑盒：https://www.xiaoheihe.cn/x/1') && md.includes('第二版正文') && !md.includes('第一版正文'));
ok('文件名用开事日期和编号', ed.fileOf(get()) === `稿件/${get().createdAt.slice(0, 10)}-${w.id}.md`);

// ---- 审稿桌：标题、大纲、改稿
const doc = '# 游戏开发黑话#02：旧标题\n\n开头一段。\n\n### 甲\n\n甲的第一句。第二句。\n\n[配图：某游戏截图]\n\n### 乙\n\n乙的正文 $& $1。\n\n### 丙\n\n丙的正文。';
const cards = () => ed.outlineOf(doc).map(({ id, h }) => ({ id, h: id === 's0' ? '' : h }));
ok('拆开再拼回去一字不差', ed.join(ed.split(doc)) === doc);
ok('大纲：开头 + 三节，带一句讲什么和配图数', ed.outlineOf(doc).map(o => o.h).join() === '开头,甲,乙,丙' && ed.outlineOf(doc)[1].gist === '甲的第一句。' && ed.outlineOf(doc)[1].imgs === 1);
ok('换标题：正文不动', ed.withTitle(doc, '新的') === doc.replace(/^# .+/, '# 新的'));
ok('没改大纲就不算改', !ed.plan(doc, cards()).changed);
{
  const c = cards(); c[1].h = '甲改名';
  const q = ed.plan(doc, c);
  ok('只改小标题：不用问 AI', q.changed && !q.needAI && ed.applyPlan(q, '') === doc.replace('### 甲', '### 甲改名'));
  const r = cards(); [r[1], r[2]] = [r[2], r[1]]; r[3].note = '短一点'; r.push({ h: '新的', note: '我的看法' });
  const m = ed.plan(doc, r);
  ok('挪了的只许顺衔接，有意见的和新插的必须写', m.next.map(s => (s.must ? '!' : s.may ? '~' : '.')).join('') === '.~~!!', m.next.map(s => s.id).join());
  const out = ed.applyPlan(m, '=== s0 ===\n偷改开头\n\n=== s3 ===\n### 丙\n短的丙\n\n=== n4 ===\n新的一节');
  ok('AI 多交的不收，没交的照原样', out.includes('开头一段。') && !out.includes('偷改') && out.includes('乙的正文 $& $1。') && out.indexOf('### 乙') < out.indexOf('### 甲') && out.includes('### 丙\n\n短的丙') && out.endsWith('### 新的\n\n新的一节'));
  let e1 = ''; try { ed.applyPlan(m, '=== s3 ===\n短的丙'); } catch (e) { e1 = e.message; }
  ok('该写的没写：不成，说清是哪节', e1.includes('新的') && e1.includes('稿子没动'));
  const d = ed.plan(doc, cards().filter(x => x.id !== 's2'));
  ok('删一节：后面那节顺衔接，正文里没了它', d.gone[0].h === '乙' && d.next[2].may && !ed.applyPlan(d, '').includes('乙的正文') && ed.rewritePrompt(d).includes('用户删掉的小节：乙'));
  const bad = f => { try { f(); return false; } catch { return true; } };
  ok('空大纲、空的新节、重复的节都不收', bad(() => ed.plan(doc, [])) && bad(() => ed.plan(doc, [...cards(), { h: '', note: '' }])) && bad(() => ed.plan(doc, [...cards(), cards()[1]])));
}
ok('标题：去编号引号，用过的不要，最多三个', ed.parseTitles('1. 「甲」\n- **乙**\n旧的\n丙\n丁', ['旧的']).join() === '甲,乙,丙');
ok('标题：专栏期号要求照原样', ed.titlesPrompt(doc, { used: [] }).includes('都以「游戏开发黑话#02：」开头'));
ok('起大纲的回答：带图、不带图、表头线', JSON.stringify(ed.parseOutline('1. 来历 | 讲来历 | 原画\n---|---|---\n坑｜讲坑\n废话')) === JSON.stringify([{ h: '来历', note: '讲来历；配图：原画' }, { h: '坑', note: '讲坑' }]));
{
  const n = projects.start(data, p.id, { title: '黑话#03', by: '用户' }), at = () => projects.find(data, n.id).work;
  ok('没大纲就是没有', ed.draftOutline(at()) === null);
  projects.log(data, p.id, n.id, { who: '主笔', kind: '备注', text: '大纲：PBR\n来历 | 讲来历 | 原画\n坑 | 讲坑' });
  ok('主笔用备注交的大纲认得', ed.draftOutline(at())?.length === 2 && !ed.isPiece(at()));
  projects.log(data, p.id, n.id, { who: '你', kind: '备注', text: '大纲定了，开始写', ref: { outline: [{ h: '只留一节', note: '' }] } });
  ok('用户定的盖过前面的', ed.draftOutline(at())?.[0].h === '只留一节');
  projects.log(data, p.id, n.id, { who: '主笔', kind: '提交', text: doc });
  projects.log(data, p.id, n.id, { who: '你', kind: '提交', text: ed.withTitle(doc, '新的'), ref: { why: '换标题' } });
  const pc = ed.pieceOf(at());
  ok('用户换标题也是一版，写稿的人还是主笔', pc.version === 2 && pc.by === '你' && pc.writer === '主笔' && ed.versionsOf(at())[1].why === '换标题' && pc.hash === ed.versionsOf(at())[1].hash);
}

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
    {   // 从 main.js 截出真的函数：谁来做编辑部的事都有素材文件夹，品牌和别的事的只读；别的项目没有
      const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8'), cut = src.slice(src.indexOf('const MEDIA_ROOMS'), src.indexOf('function edWork'));
      const at = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mass-media-')), media = id => path.join(at, 'm', id); fs.mkdirSync(path.join(at, 'brand')); fs.mkdirSync(media('w2'), { recursive: true });
      const f = new Function('path', 'fs', 'projects', 'posts', 'dataDir', 'edMedia', cut + '; return { workFolder, projectFolders };')(path, fs,
        { projects: () => [{ id: 'E', room: 'editorial' }, { id: 'G', room: 'dev' }], works: () => [{ id: 'w1' }, { id: 'w2' }, { id: 'w3' }] }, { roomOf: p => ({ room: p.room }) }, () => at, media);
      const run = (project, id) => ({ work: { project, id } }), artist = { post: { room: 'art' } };
      ok('美术做编辑部的事：有这件事的素材文件夹', f.workFolder(artist, run('E', 'w1')) === media('w1') && fs.existsSync(media('w1')));
      ok('品牌素材和别的事的文件夹只读能看，不存在的不列', JSON.stringify(f.projectFolders(run('E', 'w1'))) === JSON.stringify([path.join(at, 'brand'), media('w2')]));
      ok('别的项目的事：都没有', f.workFolder(artist, run('G', 'w1')) === '' && !f.projectFolders(run('G', 'w1')).length && !f.projectFolders({}).length);
      fs.rmSync(at, { recursive: true, force: true });
    }
    ok('素材目录在本机数据下，按事分开', ed.mediaDir('D:/x/local', w.id).replace(/\\/g, '/') === `D:/x/local/editorial-media/${w.id}`);
  } catch (e) { fail++; console.log('FAIL 抛错', e.stack); }
  // 做完了自动清素材
  {
    const local = path.join(tmp, 'local'), now = Date.parse('2026-12-23T00:00:00Z'), ago = min => new Date(now - min * 60e3).toISOString();
    const W = (id, status, who, min) => ({ id, status, events: [{ kind: '备注', who: '编辑', at: ago(999), text: 'x' }, ...(who ? [{ kind: '完成', who, at: ago(min), text: '完成' }] : [])] });
    const works = [W('mine', 'done', '你', 11), W('fresh', 'done', '你', 3), W('botdone', 'done', '编辑', 60), W('agent', 'done', 'Claude Code', 60), W('again', 'open', '你', 60), W('busy', 'done', '你', 60)];
    for (const id of [...works.map(w => w.id), 'nobody']) { fs.mkdirSync(ed.mediaDir(local, id), { recursive: true }); fs.writeFileSync(path.join(ed.mediaDir(local, id), 'a.png'), '1'); }
    const gone = ed.sweep(local, { works, busy: id => id === 'busy', now }), left = fs.readdirSync(path.join(local, 'editorial-media')).sort().join();
    ok('只清用户点了做完、过了十分钟、没人在做的', gone.join() === 'mine' && left === 'again,agent,botdone,busy,fresh,nobody', gone + ' | ' + left);
    ok('没有素材目录也不报错', ed.sweep(path.join(tmp, '没有'), { works }).length === 0);
  }
  // 现在等谁（12-28：#03 的结果看过一眼，整件就从「现在」里没了）
  {
    const who = (events, step, more = {}) => { const v = ed.waitsFor({ status: 'open', waiting: '助理', events, ...more }, step); return `${v.waiting},${v.piece}`; };
    const sub = { kind: '提交', who: '助理', text: '# 甲', ref: { hash: 'h1' } }, ok1 = { kind: '答', who: '你', ref: { approved: 'h1' } }, back = { kind: '返工', who: '你', text: '改', ref: { approved: '' } }, go = { kind: '派活', who: '你', ref: { run: 'r' } };
    ok('助理派的活交回了、稿子没审：等你', who([go, sub], 'you') === '你,待你审' && who([go, sub], 'check') === '你,待你审' && who([sub], undefined) === '你,待你审', who([go, sub], 'you'));
    ok('通过了还没去配图：等你；派出去了就不等', who([go, sub, ok1], 'todo') === '你,已通过' && who([sub, ok1, go], 'check') === '助理,', who([sub, ok1, go], 'check'));
    ok('打回了没派出去：等你；派了就不等', who([go, sub, back], 'redo') === '你,打回了' && who([sub, back, go], 'broke') === '助理,');
    ok('有人在做、在问：照原来的', who([go, sub], 'doing') === '助理,' && who([go, sub], 'ask') === '助理,');
    ok('不是稿子：轮到你的等你，别的照原来的', who([go], 'you') === '你,' && who([go], 'check') === '助理,');
    { const plan = { kind: '步骤', who: 'Claude Code', ref: { op: 'set' } }, q = { kind: '问', who: 'Claude Code' }, w0 = { waiting: '' }, okd = { kind: '步骤', who: '你', ref: { op: 'ok', ids: ['a'] } };
      ok('只列了计划、没人动过手：第一步写着你也不叫你；动过手就叫', who([plan, q], 'you', w0) === ',' && who([plan, go], 'you', w0) === '你,' && who([plan, okd], 'you', w0) === '你,'); }
    ok('搁置的、做完的：谁也不等', who([sub], 'you', { stage: '搁置' }) === ',' && who([sub], 'you', { status: 'done' }) === ',');
  }
  // 还有哪几处没发
  {
    const post = p => ({ kind: '动手', who: '编辑', text: p + ' 已发布', ref: { platform: p, url: 'https://x/' + p } });
    const w = { events: [{ kind: '备注', text: '平台标题：\nX | 标题\n公众号 | 标题\n小红书 | 标题' }, { kind: '备注', text: '英文稿（X）：\n# T' }, post('X'), post('公众号')] };
    ok('没发的：小红书、英文版、贴图、日历上排的', ed.unsent(w, ['知乎', 'X']).join() === '小红书,X 英文版,公众号贴图,知乎', ed.unsent(w, ['知乎', 'X']).join());
    const act = (platform, ref) => ({ kind: '动手', who: '编辑', at: '1', ref: { platform, ...ref } }), fin = (title, events, plan) => ed.finished({ title, status: 'open', events }, plan);
    const gone = [act('X', { ready: true }), act('小红书', { ready: true }), act('X', { sent: true })];
    ok('还有一处等你点：不收', !fin('沙海', gone));
    ok('都发了：收', fin('沙海：X 一条，小红书一篇', [...gone, act('小红书', { sent: true })]));
    ok('标题说还要发公众号：不收', !fin('黑话：发 X、小红书、公众号', [...gone, act('小红书', { sent: true })]));
    ok('日历上还排着：不收', !fin('沙海', [act('X', { sent: true })], ['知乎']));
    ok('发完又派了活、又重开：不收', !fin('沙海', [act('X', { sent: true }), { kind: '派活' }]) && !fin('沙海', [act('X', { sent: true }), { kind: '备注', text: '重开' }]));
    ok('没发过的、发没发说不准的：不收', !fin('沙海', []) && !fin('沙海', [act('X', { url: 'u' }), act('小红书', { unsure: true })]));
    ok('交回、备注在发出去之后：照收', fin('XBOX 那篇', [act('小黑盒', { url: 'u' }), { kind: '交回' }]));
    ok('没写平台标题的不瞎猜', ed.unsent({ events: [] }).length === 0);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `${fail} 项没过` : '全部通过');
  process.exit(fail ? 1 : 0);
})();
