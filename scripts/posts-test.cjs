// node scripts/posts-test.cjs
// 岗位归项目（src/posts.js）：固定房间、一个 bot 一个岗、装备边界跟岗位走、别的项目的活不接、两台合并。
const fs = require('fs'), os = require('os'), path = require('path');
const S = f => require(path.join(__dirname, '..', 'src', f));
const posts = S('posts'), projects = S('projects'), store = S('store'), gear = S('gear'), { mergeJson } = S('sync');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-posts-test-')), other = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-posts-test2-'));
posts.ensure(dir); posts.ensure(other); gear.ensure(dir);
const P = name => projects.getProject(dir, name), at = (proj, name) => posts.list(dir).find(p => p.projectName === proj && p.name === name);
const mk = (name, extra = {}) => store.create(dir, { name, model: 'ocgo/x', ...extra }).id;

ok('固定房各有自己的项目', ['Mass', '厂牌', '发行部', '程序室', '美术室', '策划室', '测试室'].every(n => P(n)) && posts.roomOf(P('厂牌')).room === 'editorial' && posts.roomOf(P('荒诞日常')).room === 'dev');
ok('固定房间一开始就有岗位', ['code', 'art', 'plan', 'test', 'editorial', 'publishing'].every(r => posts.list(dir).some(p => p.room === r)) && posts.list(dir).every(p => !p.bot));
ok('两台各种一次，编号一样', JSON.stringify(posts.list(dir).map(p => p.id)) === JSON.stringify(posts.list(other).map(p => p.id)));
posts.remove(dir, 'test-tester'); posts.ensure(dir);
ok('删掉的岗位再启动不会冒回来', !at('测试室', '测试'));
ok('固定房间不能删', /不能删/.test(errOf(() => projects.removeProject(dir, P('厂牌').id))));
projects.saveProject(dir, { id: P('厂牌').id, name: '沉睡巨人', dirs: [], scope: '宣发' });
ok('改了名还是编辑部', posts.roomOf(P('沉睡巨人')).room === 'editorial');

const real = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-posts-sol-'));
projects.saveProject(dir, { name: 'SOL', dirs: [real], scope: null });
const a = posts.save(dir, { project: 'SOL', name: '程序', job: 'coder', limits: ['no-system'], note: '写 C#' });
const b = posts.save(dir, { project: '荒诞日常', name: '程序', job: 'coder' });
ok('两个项目各有一个程序', a.id !== b.id);
ok('同一个项目不重名', /已经有/.test(errOf(() => posts.save(dir, { project: 'SOL', name: '程序' }))));
const x = mk('甲', { jobs: ['artist'], limits: ['no-password'] }), y = mk('乙');
posts.assign(dir, a.id, x);
let bot = store.get(dir, x);
ok('上了岗：职责写成岗位', bot.duty.startsWith('SOL 程序') && bot.post.id === a.id, bot.duty);
ok('装备用岗位的，不用自己的职业', JSON.stringify(bot.profile.jobNames) === '["程序"]', JSON.stringify(bot.profile.jobNames));
ok('边界两边都算', JSON.stringify(bot.profile).includes('no-system') && JSON.stringify(bot.profile).includes('no-password') || bot.profile.limits.length === 2, JSON.stringify(bot.profile.limits));
const text = gear.promptText(bot.profile);
ok('提示里写清岗位、只做哪个项目、目录', text.includes('岗位：SOL 程序') && text.includes('只做 SOL 的活') && text.includes(real) && text.includes('写 C#'), text.slice(0, 300));
ok('上岗就能进项目的目录', bot.roots.includes(real) && !bot.allow.includes(real));
ok('SOL 的程序不接荒诞日常，指到专业办公室去', /SOL 程序.*不接 荒诞日常.*程序室/.test(posts.refuse(dir, bot, P('荒诞日常').id)));
posts.assign(dir, b.id, y);
ok('有人在岗就说是谁', /是「乙」/.test(posts.refuse(dir, bot, P('荒诞日常').id)));
ok('自己项目的活、没说项目的活照接', !posts.refuse(dir, bot, P('SOL').id) && !posts.refuse(dir, bot, ''));
posts.assign(dir, b.id, x);
ok('一个 bot 只有一个岗：调过去就从旧岗下来', !at('SOL', '程序').bot && at('荒诞日常', '程序').bot === x && !store.get(dir, y).post && !store.get(dir, x).roots.includes(real));
posts.assign(dir, 'editorial-writer', y);
ok('编辑部替所有游戏干活，不拦', !posts.refuse(dir, store.get(dir, y), P('SOL').id) && store.get(dir, y).duty.startsWith('编辑部 主笔'));
store.remove(dir, y);
ok('离职了岗位空出来', !posts.list(dir).find(p => p.id === 'editorial-writer').bot);

// 两台电脑：一台安排了人，另一台加了岗位，合并后都在；两台同时给同一个人安排两个岗，只认后安排的
const file = path.join(dir, 'posts.json'), base = JSON.parse(fs.readFileSync(file, 'utf8'));
const l = structuredClone(base), r = structuredClone(base);
for (const p of l) if (p.bot === x) { delete p.bot; delete p.since; }
Object.assign(l.find(p => p.id === a.id), { bot: x, since: '2099-01-02T00:00:00.000Z' });
Object.assign(r.find(p => p.id === 'code-lead'), { bot: x, since: '2099-01-01T00:00:00.000Z' });
r.push({ id: 'new1', project: P('SOL').id, name: '美术', job: 'artist', gearAdd: [], gearOff: [], limits: [], note: '' });
fs.writeFileSync(file, JSON.stringify(mergeJson(base, l, r)));
const held = posts.list(dir).filter(p => p.bot === x);
ok('合并后只算后安排的那个岗', held.length === 1 && held[0].id === a.id, JSON.stringify(held));
ok('另一台加的岗位也在', !!at('SOL', '美术'));
projects.removeProject(dir, P('SOL').id);
ok('项目删了，岗位不再列，人就空出来', !posts.list(dir).some(p => p.id === a.id) && !posts.of(dir, x));

// 编辑部从五个岗改成三个（12-20）：老数据照改一次，在岗的人跟着走；旧的发帖装备换成「填好不点发布」
{
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-posts-old-'));
  posts.ensure(old);
  const ed = projects.projectList(old).find(p => posts.roomOf(p).room === 'editorial').id;
  const list = JSON.parse(fs.readFileSync(path.join(old, 'posts.json'), 'utf8')).filter(p => !p.id.startsWith('editorial-'));
  const mkp = (key, name, extra = {}) => ({ id: `editorial-${key}`, project: ed, name, job: '', gearAdd: [], gearOff: [], limits: ['ask-first', 'no-password'], note: '', createdAt: '2026-12-20T00:00:00.000Z', ...extra });
  fs.writeFileSync(path.join(old, 'posts.json'), JSON.stringify([...list, mkp('writer', '主笔', { job: 'writer', bot: 'w1', since: '2026-12-20T01:00:00.000Z' }), mkp('cards', '图文编辑'), mkp('video', '视频编辑'), mkp('games', '游戏宣发'), mkp('ops', '运营', { bot: 'o1', since: '2026-12-20T02:00:00.000Z' })]));
  posts.ensure(old);
  const names = JSON.parse(fs.readFileSync(path.join(old, 'posts.json'), 'utf8')).filter(p => p.id.startsWith('editorial-'));
  ok('编辑部改成主笔、编辑、视频', names.map(p => p.name).join() === '主笔,编辑,视频', names.map(p => p.name).join());
  ok('在岗的人跟着走', names[0].bot === 'w1' && names[1].bot === 'o1' && !names[2].bot);
  ok('编辑不点发布', names[1].limits.includes('no-publish') && names[1].job === 'editor');
  posts.ensure(old);
  ok('只改一次', JSON.parse(fs.readFileSync(path.join(old, 'posts.json'), 'utf8')).filter(p => p.id.startsWith('editorial-')).length === 3);
  const gf = path.join(old, 'gear', 'publish-xiaoheihe', 'GEAR.md');
  gear.ensure(old);
  fs.writeFileSync(gf, fs.readFileSync(gf, 'utf8').replace(/在用户的 Chrome（[^\n]*/, '发前把定稿给用户看，用户点头再发；只在用户的 Chrome 里发。'));
  const jf = path.join(old, 'gear', 'jobs.json');
  fs.writeFileSync(jf, JSON.stringify(JSON.parse(fs.readFileSync(jf, 'utf8')).filter(j => j.id !== 'editor' && j.id !== 'video')));
  gear.ensure(old);
  ok('旧的发帖装备换成填好就停', /停在发布按钮前/.test(fs.readFileSync(gf, 'utf8')) && !/只在用户的 Chrome 里发/.test(fs.readFileSync(gf, 'utf8')));
  const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
  ok('职业表补上编辑和视频', ['editor', 'video'].every(id => jobs.some(j => j.id === id)) && jobs.find(j => j.id === 'writer').gear[0] === 'column-article');
  fs.rmSync(old, { recursive: true, force: true });
}

// 专业办公室（12-22）：人按专业坐，哪个项目都接，手上做哪个就只带哪个的东西
{
  const roommem = S('roommem'), brain = S('brain');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-posts-pro-')), one = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-pro-a-')), two = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-pro-b-'));
  posts.ensure(d); gear.ensure(d);
  const A = projects.saveProject(d, { name: '甲游戏', dirs: [one], scope: null }), B = projects.saveProject(d, { name: '乙游戏', dirs: [two], scope: null });
  const id = store.create(d, { name: '小程', model: 'ocgo/x' }).id;
  posts.assign(d, 'code-coder', id);
  const plain = store.get(d, id), atA = store.get(d, id, A.id);
  ok('程序室的人哪个项目都接', !posts.refuse(d, plain, A.id) && !posts.refuse(d, plain, B.id));
  ok('没说项目：一个目录都不给，提示先问', !plain.roots.includes(one) && !plain.roots.includes(two) && /先问，不要猜/.test(gear.promptText(plain.profile)));
  ok('做甲：只给甲的目录', atA.roots.includes(one) && !atA.roots.includes(two) && /现在做的是「甲游戏」/.test(gear.promptText(atA.profile)));
  ok('玩家看的字请主笔写', /请主笔来写/.test(gear.promptText(atA.profile)));
  const codeRoom = projects.projects(d).find(p => posts.roomOf(p).room === 'code').id;
  ok('程序室自己不是项目，活要写明是哪个', /写明这件活是哪个项目/.test(posts.refuse(d, plain, codeRoom)) && !projects.match(d, { text: '程序室接一下' }));
  const mem = roommem.forPost(d, atA.post), e = scope => ({ scope, tags: [], kind: '教训', title: 'x', body: '' });
  ok('记忆：甲的、手艺的、通用的看得到，乙的看不到', mem.sees(['乙游戏'])(e('甲游戏')) && mem.sees([])(e('程序')) && mem.sees([])(e('通用')) && !mem.sees(['乙游戏'])(e('乙游戏')));
  ok('新记忆默认归手上的项目', mem.scope === '甲游戏');
  const dev = posts.save(d, { project: A.id, name: '程序', job: 'coder' }), z = store.create(d, { name: '专职', model: 'ocgo/x' }).id;
  posts.assign(d, dev.id, z);
  ok('项目自己的岗仍然只做自己的', /不接 乙游戏/.test(posts.refuse(d, store.get(d, z), B.id)));
  const jobs = JSON.parse(fs.readFileSync(path.join(d, 'gear', 'jobs.json'), 'utf8')), rc = fs.readFileSync(path.join(d, 'gear', 'release-check', 'GEAR.md'), 'utf8');
  ok('有测试职业，上线清单带着三份通用的', jobs.some(j => j.id === 'tester') && ['发布前环境排查', '多语言检查', 'Steam 上架'].every(t => rc.includes(t)));
  ok('发版前先要测试结果', /测试室/.test(fs.readFileSync(path.join(d, 'gear', 'release', 'GEAR.md'), 'utf8')));

  // 旧数据换岗位：两台各换一次结果一样，人跟着走，有人的发行岗不动
  const pf = path.join(d, 'posts.json'), mass = projects.getProject(d, 'Mass').id, legacy = projects.projects(d).find(p => posts.roomOf(p).room === 'legacy').id, pub = projects.projects(d).find(p => posts.roomOf(p).room === 'publishing').id;
  const o = (pid, project, name, job, bot) => ({ id: pid, project, name, job, gearAdd: [], gearOff: [], limits: [], note: '', createdAt: '2026-12-20T00:00:00.000Z', ...(bot ? { bot, since: '2026-12-20T01:00:00.000Z' } : {}) });
  const olds = [o('mass-coder', mass, '程序', 'coder', id), o('mass-artist', mass, '界面美术', 'artist'), o('devpost', B.id, '开发', 'coder', z), o('legacy-fullstack', legacy, '全栈开发', 'coder'), o('publishing-store', pub, '商店', 'publisher'), o('publishing-data', pub, '数据', ''), o('publishing-release', pub, '发版', 'publisher')];
  const readIt = () => JSON.parse(fs.readFileSync(pf, 'utf8'));
  fs.writeFileSync(pf, JSON.stringify(olds));
  posts.ensure(d, { ready: false });
  ok('还有电脑是旧版：先不换', !readIt().some(p => p.id === 'code-lead'));
  posts.ensure(d);
  const got = readIt(), by = k => got.find(p => p.id === k);
  ok('主程、程序跟着人走，上岗时间不变', by('code-lead').bot === id && by('code-coder').bot === z && by('code-coder').since === '2026-12-20T01:00:00.000Z');
  ok('旧岗去掉，不多不少', !['mass-coder', 'mass-artist', 'devpost', 'legacy-fullstack', 'publishing-store', 'publishing-data'].some(by), got.map(p => p.id).join());
  ok('发行部并成一个「发行」', got.filter(p => p.project === pub).map(p => p.name).join() === '发行');
  fs.writeFileSync(pf, JSON.stringify(olds)); posts.ensure(d);
  ok('另一台换出来一样', JSON.stringify(readIt()) === JSON.stringify(got));
  posts.remove(d, 'plan-designer'); posts.ensure(d);
  ok('只换一次，删掉的不冒回来', !readIt().some(p => p.id === 'plan-designer'));
  const staffed = olds.map(p => (p.id === 'publishing-data' ? { ...p, bot: 'q1' } : p));
  fs.writeFileSync(pf, JSON.stringify(staffed)); posts.ensure(d);
  ok('发行部有人就不并', readIt().filter(p => p.project === pub).length === 3);
  for (const x of [d, one, two]) fs.rmSync(x, { recursive: true, force: true });
}

for (const d of [dir, other, real]) fs.rmSync(d, { recursive: true, force: true });
console.log(fail ? `${fail} 项没过` : '全部通过');
process.exit(fail ? 1 : 0);
