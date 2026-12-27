// node scripts/posts-test.cjs
// 谁做哪一行看标签（src/posts.js）、规矩和技能写进开头（src/skills.js）、旧的岗位和装备搬成标签规矩技能（src/botshape.js）、做手艺活的只带手上那个项目。
const fs = require('fs'), os = require('os'), path = require('path');
const S = f => require(path.join(__dirname, '..', 'src', f));
const posts = S('posts'), projects = S('projects'), store = S('store'), skills = S('skills'), roommem = S('roommem'), { adopt } = S('botshape');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const tmp = n => fs.mkdtempSync(path.join(os.tmpdir(), `mass-posts-${n}-`)), J = f => JSON.parse(fs.readFileSync(f, 'utf8')), W = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));

const d = tmp('a'), one = tmp('one'), two = tmp('two');
posts.ensure(d); skills.ensure(d);
const P = name => projects.getProject(d, name), mk = (name, extra = {}) => store.create(d, { name, model: 'ocgo/x', ...extra }).id, bj = id => path.join(d, 'bots', id, 'bot.json');

// ---- 固定的项目
ok('只有四个固定的项目，没有办公室', ['Mass', '厂牌', '发行部', '零活'].every(n => P(n)) && !projects.projects(d).some(p => posts.roomOf(p).gone));
ok('固定的不能删', /不能删/.test(errOf(() => projects.removeProject(d, P('厂牌').id))));
projects.saveProject(d, { id: P('厂牌').id, name: '沉睡巨人', dirs: [], scope: '宣发' });
ok('改了名还是厂牌', posts.roomOf(P('沉睡巨人')).room === 'editorial');
const n0 = projects.projects(d).length; posts.ensure(d);
ok('再启动不会多出来', projects.projects(d).length === n0);

// ---- 标签
const w = mk('甲', { label: '主笔', rules: '不改标题\n\n  用中文。 ', skills: ['column-article', 'devlog'] }), c = mk('小程', { label: '程序' }), any = mk('杂务', { label: '跑腿' }), none = mk('新来的');
ok('标签对上哪一行', store.get(d, w).post?.id === 'editorial-writer' && store.get(d, c).post?.id === 'code-coder' && posts.lineOf('主程').id === 'code-lead' && posts.lineOf('发行专员').id === 'publishing-release' && posts.lineOf('视频').id === 'editorial-video');
ok('不认识的词照样能写，没写也行', store.get(d, any).label === '跑腿' && !store.get(d, any).post && !store.get(d, none).post);
ok('固定流程按标签找人，停用的不算', posts.list(d).map(p => p.bot).sort().join() === [w, c].sort().join() && (store.patch(d, c, { paused: true }), !posts.list(d).some(p => p.bot === c)));
store.patch(d, c, { paused: false });
ok('主管写了标签也不算哪一行', !posts.of(d, { id: 'x', model: 'ocgo/x', lead: true, label: '主笔' }));
const bot = store.get(d, w), text = skills.promptText(bot.profile);
ok('规矩一行一条，空行去掉', bot.rules === '不改标题\n用中文。' || J(bj(w)).rules === '不改标题\n用中文。', J(bj(w)).rules);
ok('开头写着：是谁、规矩、常用的技能和文件，别的技能只列名字', text.startsWith('你是主笔。') && text.includes('- 不改标题') && /你常用的：[\s\S]*column-article[\\/]GEAR\.md/.test(text) && text.includes('publish-xiaoheihe') && !/publish-xiaoheihe[\\/]GEAR\.md/.test(text));
ok('给人看的一行：标签加头几条规矩', bot.duty === '主笔；不改标题；用中文', bot.duty);
store.update(d, w, { ...bot, name: '甲', model: 'ocgo/x' });
ok('只改名字：规矩和技能都还在', J(bj(w)).skills.length === 2 && J(bj(w)).rules.includes('不改标题'));
store.patch(d, any, { label: '  很长很长很长很长的一个标签  ' });
ok('标签太长截掉', J(bj(any)).label.length <= 12 && J(bj(any)).label.startsWith('很长'));

// ---- 在对话里定规矩
ok('说一句就加上，重复的不加两遍', /记下了/.test(store.rule(d, w, { add: '标题不超过二十字' })) && (store.rule(d, w, { add: '标题不超过二十字' }), skills.rulesOf(J(bj(w))).filter(r => r === '标题不超过二十字').length === 1));
ok('收回：说得出是哪条就行', /去掉了：不改标题/.test(store.rule(d, w, { drop: '不改标题' })) && !skills.rulesOf(J(bj(w))).includes('不改标题'));
store.rule(d, w, { add: '标题不用问号' });
ok('对上好几条就问是哪条，没有就说没有', /说清楚是哪条/.test(errOf(() => store.rule(d, w, { drop: '标题' }))) && /没有这条/.test(errOf(() => store.rule(d, w, { drop: '唱歌' }))) && /写明/.test(errOf(() => store.rule(d, w, {}))));

// ---- 做手艺活的：哪个项目都接，手上做哪个就只带哪个的
const A = projects.saveProject(d, { name: '甲游戏', dirs: [one], scope: null }), B = projects.saveProject(d, { name: '乙游戏', dirs: [two], scope: null });
const plain = store.get(d, c), atA = store.get(d, c, A.id);
ok('程序哪个项目都接，零活不是项目', !posts.refuse(d, plain, A.id) && !posts.refuse(d, plain, B.id) && /不是项目/.test(posts.refuse(d, plain, P('零活').id)));
ok('没说项目：一个目录都不给，提示先问', !plain.roots.includes(one) && !plain.roots.includes(two) && /先问，不要猜/.test(skills.promptText(plain.profile)));
ok('做甲：只给甲的目录', atA.roots.includes(one) && !atA.roots.includes(two) && /现在做的是「甲游戏」/.test(skills.promptText(atA.profile)));
ok('玩家看的字请写稿的写', /请写稿的来写/.test(skills.promptText(atA.profile)));
const mem = roommem.forPost(d, atA.post), e = scope => ({ scope, tags: [], kind: '经验', title: 'x', body: '' });
ok('记忆：甲的、手艺的、通用的看得到，乙的看不到', mem.sees(['乙游戏'])(e('甲游戏')) && mem.sees([])(e('程序')) && mem.sees([])(e('通用')) && !mem.sees(['乙游戏'])(e('乙游戏')));
ok('新记忆默认归手上的项目', mem.scope === '甲游戏');

// ---- 技能
const rc = skills.read(d, 'release-check');
ok('技能读得到全文，编号不对就说没有', ['发布前环境排查', '多语言检查', 'Steam 上架'].every(t => rc.includes(t)) && /没有这个技能/.test(errOf(() => skills.read(d, '../projects'))));
ok('技能里没有旧叫法', !fs.readdirSync(path.join(d, 'gear')).filter(x => !x.endsWith('.json')).some(x => /测试室|人事部|这件装备|装备「/.test(fs.readFileSync(path.join(d, 'gear', x, 'GEAR.md'), 'utf8'))));
const f1 = path.join(d, 'gear', 'fix-bug', 'GEAR.md'); fs.appendFileSync(f1, '\n我自己加的一句；照装备「跑一遍测试」做；测试室没人时自己跑\n');
skills.ensure(d);
ok('老文件里的叫法跟着换，自己加的话留着', /我自己加的一句；照技能「跑一遍测试」做/.test(fs.readFileSync(f1, 'utf8')) && /没有测试时自己跑/.test(fs.readFileSync(f1, 'utf8')));

// ---- 旧数据搬过来
{
  const old = tmp('old'), raw = (id, extra) => { fs.mkdirSync(path.join(old, 'bots', id), { recursive: true }); W(path.join(old, 'bots', id, 'bot.json'), { id, name: id, model: 'ocgo/x', ...extra }); };
  posts.ensure(old); skills.ensure(old);
  raw('w1', { duty: '写周报。', jobs: ['coder'], limits: ['no-password'], talk: ['zh'], keep: 1 });
  raw('boss', { lead: true, duty: '管公司的底层：人事部、机房、工具房、资料库、金库。派活。', jobs: ['archivist'] });
  raw('kid', { model: 'gemini/x' }); raw('idle', {}); raw('new', { label: '策划', rules: '' });
  W(path.join(old, 'posts.json'), [{ id: 'editorial-writer', project: 'x', name: '主笔', job: 'writer', gearAdd: ['translate'], gearOff: ['devlog'], limits: ['no-publish', 'no-password'], note: '写稿和标题。\n只有主笔起标题。', bot: 'w1', since: '2026-12-20T01:00:00.000Z' }]);
  const of = id => J(path.join(old, 'bots', id, 'bot.json'));
  ok('没搬过的都搬，搬过的不动', adopt(old) === 4 && of('new').label === '策划' && adopt(old) === 0);
  const r = of('w1');
  ok('岗位名变成标签，说明、补充、边界、说话变成规矩，一样的只留一条', r.label === '主笔' && r.rules.split('\n').join('|') === ['写稿和标题。', '只有主笔起标题。', '写周报。', '不输入、不保存任何密码；要登录就交给用户。', '发帖、发视频只把内容填好、标签选好就停下，发布按钮由用户亲手点。', '用中文。'].join('|'), r.rules);
  ok('装备变成技能：多带的加上，脱掉的不带', r.skills.includes('column-article') && r.skills.includes('translate') && !r.skills.includes('devlog') && !r.skills.includes('fix-bug'));
  ok('旧字段原样留着，另一台旧版还读得懂', r.keep === 1 && r.duty === '写周报。' && r.jobs[0] === 'coder');
  ok('主管：没有的房间换成现在的说法', !of('boss').label && !/人事部|机房|金库/.test(of('boss').rules) && of('boss').skills.includes('weekly-checkup'), of('boss').rules);
  ok('免费档是实习生，什么都没有的也不出错', of('kid').label === '实习生' && of('idle').label === '' && of('idle').rules === '');
  fs.rmSync(old, { recursive: true, force: true });
}

for (const x of [d, one, two]) fs.rmSync(x, { recursive: true, force: true });
console.log(fail ? `${fail} 项没过` : '全部通过');
process.exit(fail ? 1 : 0);
