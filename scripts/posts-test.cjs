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

ok('三间固定房各有自己的项目', ['Mass', '厂牌', '发行部'].every(n => P(n)) && posts.roomOf(P('厂牌')).room === 'editorial' && posts.roomOf(P('荒诞日常')).room === 'dev');
ok('固定房间一开始就有岗位', ['mass', 'editorial', 'publishing'].every(r => posts.list(dir).some(p => p.room === r)) && posts.list(dir).every(p => !p.bot));
ok('两台各种一次，编号一样', JSON.stringify(posts.list(dir).map(p => p.id)) === JSON.stringify(posts.list(other).map(p => p.id)));
posts.remove(dir, 'mass-tester'); posts.ensure(dir);
ok('删掉的岗位再启动不会冒回来', !at('Mass', '测试'));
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
ok('SOL 的程序不接荒诞日常，说现在缺人', /SOL 程序.*不接 荒诞日常.*缺人/.test(posts.refuse(dir, bot, P('荒诞日常').id)));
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
Object.assign(r.find(p => p.id === 'mass-coder'), { bot: x, since: '2099-01-01T00:00:00.000Z' });
r.push({ id: 'new1', project: P('SOL').id, name: '美术', job: 'artist', gearAdd: [], gearOff: [], limits: [], note: '' });
fs.writeFileSync(file, JSON.stringify(mergeJson(base, l, r)));
const held = posts.list(dir).filter(p => p.bot === x);
ok('合并后只算后安排的那个岗', held.length === 1 && held[0].id === a.id, JSON.stringify(held));
ok('另一台加的岗位也在', !!at('SOL', '美术'));
projects.removeProject(dir, P('SOL').id);
ok('项目删了，岗位不再列，人就空出来', !posts.list(dir).some(p => p.id === a.id) && !posts.of(dir, x));

for (const d of [dir, other, real]) fs.rmSync(d, { recursive: true, force: true });
console.log(fail ? `${fail} 项没过` : '全部通过');
process.exit(fail ? 1 : 0);
