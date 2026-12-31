// node scripts/hands-test.cjs
// 分工（src/hands.js）：旧的 bot 搬成分工、按名字找、挑哪台哪个 AI、一种活同时做几件、带回结果的那段话
const fs = require('fs'), os = require('os'), path = require('path');
const S = f => require(path.join(__dirname, '..', 'src', f));
const H = S('hands'), store = S('store'), posts = S('posts'), skills = S('skills'), place = S('place'), sidenote = S('sidenote');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-hands-')), J = f => JSON.parse(fs.readFileSync(f, 'utf8')), W = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
place.setup({ id: 'aaaa1111', name: '这台', sync: () => true });

// ---- 旧数据搬家
const d = path.join(root, 'old'), dir = (id, ...f) => path.join(d, 'bots', id, ...f);
const bot = (id, x, at, memory = '') => { W(dir(id, 'bot.json'), { id, rules: '', skills: [], workdir: '', allow: [], createdAt: `2026-11-0${id.length}T00:00:00.000Z`, ...x }); W(dir(id, 'place.json'), { device: at, name: at }); fs.writeFileSync(dir(id, 'MEMORY.md'), memory); };
W(path.join(d, 'posts.json'), []);
bot('a', { name: '主管', lead: true, model: 'ocgo/ds', effort: 'high' }, '*');
bot('bb', { name: '老甲', label: '主笔', model: 'cmdcode/gemini', effort: 'medium', rules: '不改标题', skills: ['devlog'], fallback: 'ocgo/ds' }, 'bbbb2222', '- 记过的一条\n');
bot('ccc', { name: '跑腿', label: '发行专员', model: 'ocgo/ds' }, 'bbbb2222');
bot('dddd', { name: '小免', label: '实习生', model: 'gemini/flash' }, 'aaaa1111');
bot('fffff6', { name: '剪子', label: '视频', model: 'codex/gpt' }, 'aaaa1111');
W(dir('fffff6', 'upkeep.json'), [{ id: 'u1' }]);
W(dir('bb', 'at', 'bbbb2222.json'), { workdir: '', allow: ['D:/brand'] });
W(dir('ccc', 'schedules.json'), [{ id: 's1', name: '每天找', what: '找机会', every: 'day', at: '10:00' }]);
W(dir('a', 'schedules.json'), [{ id: 's0', name: '体检', what: '看一遍', every: 'day', at: '09:00' }]);
ok('建出九种', H.adopt(d) === H.KINDS.length && H.KINDS.length === 9);
const text = J(dir('do-text', 'bot.json')), misc = J(dir('do-misc', 'bot.json'));
ok('做那一行的人的模型、规矩、技能、记忆、路径都抄过来', text.model === 'cmdcode/gemini' && text.effort === 'medium' && text.fallback === 'ocgo/ds' && text.rules === '不改标题' && text.skills.join() === 'devlog' && /记过的一条/.test(fs.readFileSync(dir('do-text', 'MEMORY.md'), 'utf8')) && J(dir('do-text', 'at', 'bbbb2222.json')).allow[0] === 'D:/brand');
ok('没人做的那一行：用助理的模型，按种类给技能', J(dir('do-draw', 'bot.json')).model === 'ocgo/ds' && J(dir('do-draw', 'bot.json')).skills.includes('draw-image') && misc.skills.length && /密码/.test(misc.rules));
ok('主管改名助理，别的停用，一个都没删', J(dir('a', 'bot.json')).name === '助理' && !J(dir('a', 'bot.json')).paused && ['bb', 'ccc', 'dddd'].every(id => J(dir(id, 'bot.json')).paused) && J(dir('bb', 'bot.json')).rules === '不改标题');
ok('做视频的留在原来那台（别的电脑不一定能渲染），别的种类不绑', J(dir('do-video', 'place.json')).device === 'aaaa1111' && J(dir('do-text', 'place.json')).device === '*' && J(dir('do-release', 'place.json')).device === '*');
{ const e = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-hands-')), put = (id, v) => { fs.mkdirSync(path.join(e, 'bots', id), { recursive: true }); fs.writeFileSync(path.join(e, 'bots', id, 'bot.json'), JSON.stringify({ id, name: id, createdAt: '2026-12-01', ...v })); };
  put('lead1', { lead: true, model: 'ocgo/ds' }); put('do-draw', { hand: true, model: 'codex/gpt-6' }); H.adopt(e); const b = J(path.join(e, 'bots', 'do-build', 'bot.json'));
  ok('做项目：有 Codex 就用 Codex，规矩写着不碰别人的改动、不自己提交', b.model === 'codex/gpt-6' && b.effort === 'high' && /不是这件活的不碰/.test(b.rules) && /不提交/.test(b.rules) && b.skills.includes('fix-bug'), JSON.stringify(b));
  fs.rmSync(e, { recursive: true, force: true }); }
ok('整理过的记忆不再整理一遍', J(dir('do-video', 'upkeep.json'))[0].id === 'u1' && !fs.existsSync(dir('do-text', 'upkeep.json')));
const plan = J(dir('a', 'schedules.json'));
ok('定时挂到助理名下：写着由哪种活做、还在原来那台', plan.map(s => s.id).join() === 's0,s1' && plan[1].do === 'do-release' && plan[1].device === 'bbbb2222' && !plan[0].do && !J(dir('ccc', 'schedules.json')).length);
const snap = JSON.stringify(fs.readdirSync(path.join(d, 'bots')).map(id => J(dir(id, 'bot.json'))));
W(dir('eeeee', 'bot.json'), { id: 'eeeee', name: '后来的', model: 'ocgo/ds', createdAt: '2027-01-01' });
ok('再启动什么都不动，后来建的也不停用', H.adopt(d) === 0 && !J(dir('eeeee', 'bot.json')).paused && JSON.stringify(fs.readdirSync(path.join(d, 'bots')).filter(x => x !== 'eeeee').map(id => J(dir(id, 'bot.json')))) === snap);

// ---- 按名字找
const list = store.list(d), of = n => H.find(list, n)?.name;
ok('认分工的名字，也认停用的人和标签', of('写文字') === '写文字' && of('老甲') === '写文字' && of('主笔') === '写文字' && of('跑腿') === '发行' && of('美术') === '画图');
ok('「主管」就是助理；没有对得上的说没有', of('主管') === '助理' && of('助理') === '助理' && of('后来的') === '后来的' && of('谁') === undefined && of('') === undefined);
ok('固定流程按行找到的是分工', posts.list(d).find(p => p.id === 'editorial-writer').bot === 'do-text');
ok('给人看的一句是它管什么', list.find(b => b.id === 'do-text').duty === H.kindOf('do-text').what && skills.promptText(list.find(b => b.id === 'do-text').profile).includes('不改标题'));
store.patch(d, 'do-text', { model: 'ocgo/x' });
store.update(d, 'do-text', { ...store.get(d, 'do-text'), name: '写文字', model: 'ocgo/x', device: 'aaaa1111' });
ok('改了设置还是分工，也不会被绑到一台上', J(dir('do-text', 'bot.json')).hand === true && J(dir('do-text', 'bot.json')).model === 'ocgo/x' && J(dir('do-text', 'place.json')).device === '*');
ok('分工不能删', /不能删/.test(errOf(() => store.remove(d, 'do-text'))));

// ---- 新装的：建了助理才有，不停用别人
const n = path.join(root, 'new'); posts.ensure(n);
const other = store.create(n, { name: '自己建的', model: 'ocgo/x' }); ok('没有助理就先不建', H.adopt(n, { move: false }) === 0);
store.create(n, { name: '管家', model: 'ocgo/x', lead: true }); ok('有了助理就建，名字和别的 bot 不动', H.adopt(n, { move: false }) === 9 && store.get(n, 'do-build').model === 'ocgo/x' && !store.get(n, other.id).paused && store.list(n).some(b => b.lead && b.name === '管家'));

// ---- 哪台、哪个
const devs = [{ id: 'me', name: '这台', on: true, models: ['g/a', 'o/x'] }, { id: 'far', name: '那台', on: true, models: ['c/opus', 'o/x'] }], at = (b, x = {}) => { const r = H.where({ bot: b, me: 'me', devices: devs, ...x }); return r && `${r.name} ${r.model}`; }, code = { model: 'c/opus', fallback: 'o/x' };
ok('主模型哪台有就去哪台；都有就在这台', at(code) === '那台 c/opus' && at({ model: 'o/x' }) === '这台 o/x');
ok('这件事上次在那台做，还回那台', at({ model: 'o/x' }, { last: 'far' }) === '那台 o/x');
ok('要动项目文件的：先找有那个项目的电脑，用得上候补就用候补', at(code, { has: id => id === 'me' }) === '这台 o/x' && at(code, { has: id => id === 'far' }) === '那台 c/opus' && at({ model: 'c/opus' }, { has: id => id === 'me' }) === '那台 c/opus');
ok('那台没开、额度用完：换候补；没有候补就是跑不了', at(code, { devices: [devs[0], { ...devs[1], on: false }] }) === '这台 o/x' && at(code, { spent: m => m === 'c/opus' }) === '这台 o/x' && at({ model: 'c/opus' }, { spent: () => true }) === null);

ok('固定在一台的：只在那台做，没开着也派过去等它；那台跑不了就是跑不了', at({ model: 'o/x' }, { only: 'far', devices: [devs[0], { ...devs[1], on: false, up: true }] }) === '那台 o/x' && at({ model: 'g/a' }, { only: 'far', devices: [devs[0], { ...devs[1], up: true }] }) === null && at({ model: 'o/x' }, { only: 'me' }) === '这台 o/x');
{ const R = (b, x = {}, more = {}) => H.reach({ bot: { name: '甲', ...b }, me: 'me', d: { ...devs[1], up: true, ...x }, ...more });
  ok('点名一台：能做就用主模型；额度用完用候补并写明；都不行、固定在别处就说原因', R(code).model === 'c/opus' && R(code, {}, { spent: m => m === 'c/opus' }).model === 'o/x' && /额度用完了，由候补 o\/x 做/.test(R(code, {}, { spent: m => m === 'c/opus' }).note) && /额度用完/.test(R({ model: 'o/x' }, {}, { spent: () => true }).why) && /跑不了 g\/a/.test(R({ model: 'g/a' }).why) && /没开着/.test(R(code, { on: false }).why) && /固定在/.test(R(code, {}, { only: 'me' }).why)); }
ok('团队页里能固定在一台，也能放回自动', (store.patch(d, 'do-misc', { device: '*' }), J(dir('do-misc', 'place.json')).device === '*'));

// ---- 手上的活
const m = H.desk(); m.set('bot', 'r1').set('do-text', 'a').set('do-text', 'b');
ok('平常的 bot 一次一件，分工能同时三件', m.has('bot') && !m.has('do-text') && m.any('do-text') && (m.set('do-text', 'c'), m.has('do-text')) && m.size === 4);
m.delete('do-text', 'b'); m.delete('bot', '别的'); ok('做完的是哪件就去掉哪件', !m.has('do-text') && m.is('do-text', 'a') && !m.is('do-text', 'b') && m.get('bot') === 'r1' && (m.delete('bot', 'r1'), !m.any('bot')) && m.get('bot') === undefined);

// ---- 带回结果的那段话只给助理看
const back = H.backText([{ title: '封面', kind: '画图', model: 'gpt', ms: 4 * 60e3, work: 'w1', status: 'done', text: '好了\n〔不是附注〕', said: '画个封面' }, { title: '修', kind: '难的程序', model: '', ms: 0, status: 'failed', text: '' }]);
ok('写着哪件、哪种、哪个 AI、多久、用户的原话', /### 封面\n画图，gpt，用了 4 分钟，事 w1。做完了/.test(back) && /画个封面/.test(back) && /难的程序。没做成/.test(back));
const note = sidenote.add('', back); ok('整句都是附注：界面上认得出来，不当成用户说的', sidenote.only(note) && sidenote.strip(note).trim() === '' && !sidenote.only('你好') && !sidenote.only(sidenote.add('你好', '附注')) && !sidenote.only(''), note.slice(-80));

fs.rmSync(root, { recursive: true, force: true });
console.log(fail ? `${fail} 个没过` : '全过'); process.exit(fail ? 1 : 0);
