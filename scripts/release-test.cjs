// 发行部：激活码（导入、发、退、标、两台电脑同时发、发重了看得出）、联系人（去重、记录、状态）。node scripts/release-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const K = require('../src/steamkeys'), C = require('../src/contacts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const err = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const code = (p, i) => `${p}${String(i).padStart(4, '0')}-AAAAA-BBBBB`, many = (p, n) => Array.from({ length: n }, (_, i) => code(p, i));
const now = Date.parse('2026-12-22T07:00:00Z'), H = { game: 'hvz', gameName: '荒诞日常' };

const r = K.add(dir, { ...H, color: '蓝', text: many('A', 20).join('\r\n') + '\n说明 not-a-key\n' + code('A', 3) }, now);
ok('整个文件贴进来，自己挑出码，重复的只算一个', r.added === 20 && r.skipped === 0, JSON.stringify(r));
ok('再导一次：都有了就说清楚；混着新的只收新的', /都已经在/.test(err(() => K.add(dir, { ...H, text: code('A', 1) }))) && K.add(dir, { ...H, color: '黄', text: `${code('A', 1)} ${many('Y', 3).join(' ')}` }, now + 1).skipped === 1);
ok('没写游戏、没有码都不收', /哪款游戏/.test(err(() => K.add(dir, { text: code('Z', 1) }))) && /没找到/.test(err(() => K.add(dir, { ...H, text: 'abc' }))));

const g = K.give(dir, { game: '荒诞日常', to: '主播甲' }, { who: '你', now });
ok('发一个：不说颜色先用蓝的', g.codes.length === 1 && g.color === '蓝' && K.find(dir, g.codes[0]).to === '主播甲');
ok('同一个人再要：先拦，说明了才给', /已经拿过/.test(err(() => K.give(dir, { ...H, to: '主播甲' }))) && K.give(dir, { ...H, to: '主播甲', again: true }, { now }).codes[0] !== g.codes[0]);
const lot = K.give(dir, { ...H, to: '平台乙', count: 5 }, { now });
ok('成批取：五个都不一样，数目对得上', new Set(lot.codes).size === 5 && K.view(dir, now).stock.find(b => b.color === '蓝').left === 13);
ok('不够就一个都不取', /只剩/.test(err(() => K.give(dir, { ...H, to: '丙', count: 99 }))) && K.view(dir, now).stock.find(b => b.color === '蓝').left === 13);
ok('成批取到黄的要说明用途', /黄码/.test(err(() => K.give(dir, { ...H, to: '丙', count: 2, color: '黄' }))) && K.give(dir, { ...H, to: '丙', count: 2, color: '黄', pre: true }, { now }).color === '黄');
K.add(dir, { ...H, color: '红', text: code('R', 1) }, now + 2);
ok('红的发不出去', /开发团队/.test(err(() => K.give(dir, { ...H, to: '丁', color: '红' }))));
ok('数量写错不收', ['0', '-1', 'x', '10001'].every(n => err(() => K.give(dir, { ...H, to: '戊', count: n }))));

K.mark(dir, lot.codes[0], { activated: '2026-12-10' }, now);
ok('标激活、标内容；写错的日期、网址不收', K.find(dir, lot.codes[0]).activatedAt === '2026-12-10' && err(() => K.mark(dir, lot.codes[0], { activated: '昨天' })) && err(() => K.mark(dir, lot.codes[0], { url: 'abc' })));
ok('有内容就算激活了', K.mark(dir, g.codes[0], { url: 'https://b23.tv/1' }, now).activatedAt === '2026-12-22');
ok('整批退回：激活的那个留下', K.back(dir, lot.id, now) === 4 && K.view(dir, now).gives.find(x => x.id === lot.id).count === 1 && K.find(dir, lot.codes[0]).to === '平台乙' && K.find(dir, lot.codes[1]).free);
ok('都激活了退不回', /激活/.test(err(() => K.back(dir, g.id))));
ok('界面拿到的里面没有没发的码', !many('A', 20).filter(c => K.find(dir, c).free).some(c => JSON.stringify(K.view(dir, now)).includes(c)));

// 两台电脑各自发，再合到一起
const two = fs.mkdtempSync(path.join(os.tmpdir(), 'release2-')); fs.cpSync(dir, two, { recursive: true });
const a = K.give(dir, { ...H, to: '左' }, { side: 0, now }), b = K.give(two, { ...H, to: '右' }, { side: 1, now });
ok('两台同时发：一台从头取、一台从尾巴取，不是同一个', a.codes[0] !== b.codes[0]);
K.writeJson(K.givesFile(dir), [...K.gives(dir), b]);
ok('合到一起两条都在', ['左', '右'].every(t => K.view(dir, now).gives.some(x => x.to === t)) && !K.view(dir, now).clashes.length);
K.writeJson(K.givesFile(dir), [...K.gives(dir), { ...a, id: 'dup', to: '别人' }]);
ok('真发重了看得出来，工具里也会说', K.view(dir, now).clashes[0].to.length === 2 && /发重了/.test(K.act(dir, { action: 'list' }, { who: 'x', side: 0 })));
ok('发出 7 天没激活：提醒跟进', K.due(dir, now + 8 * 864e5).some(d => d.text.includes('左')) && !K.due(dir, now).some(d => d.text.includes('左')));
ok('bot 一次只能发一个，成批的给用户', /用户/.test(err(() => K.act(dir, { action: 'give', ...H, to: '己', count: 3 }, { who: '编辑', side: 0 }))) && /记录/.test(K.act(dir, { action: 'give', ...H, to: '己' }, { who: '编辑', side: 0 })) && K.gives(dir).at(-1).by === '编辑');
{ const v = K.view(dir, now), k = v.kinds.find(x => x.color === '黄'), blue = v.kinds.find(x => x.color === '蓝');
  ok('按种类合计：数目和各批加起来一样', v.kinds.length === 3 && v.kinds.reduce((n, x) => n + x.left, 0) === v.left && v.kinds.reduce((n, x) => n + x.total, 0) === v.stock.reduce((n, x) => n + x.total, 0));
  ok('点的是哪种就只从哪种里取', K.give(dir, { ...H, kind: k.id, to: '黄一' }, { now }).color === '黄' && /只剩/.test(err(() => K.give(dir, { ...H, kind: k.id, to: '黄二', count: k.left, pre: true }))) && K.view(dir, now).kinds.find(x => x.color === '蓝').left === blue.left); }
fs.writeFileSync(K.givesFile(two), '{坏的');
ok('记录文件坏了：报错，不当成没发过', /读不出来/.test(err(() => K.give(two, { ...H, to: '庚' }))) && fs.readFileSync(K.givesFile(two), 'utf8') === '{坏的');

const c = C.save(dir, { name: '甲媒体', kind: '媒体', ways: '邮箱 to@media.example\nb@example.com\nhttps://media.example' }, now);
ok('联系方式一行一个，自己认是什么', c.ways.map(w => w.kind).join() === '邮箱,邮箱,网址' && c.status === '没联系', JSON.stringify(c.ways));
ok('同一个地址只有一条（大小写、mailto 都算）', /已经有了/.test(err(() => C.save(dir, { name: '另一个', ways: 'To@Media.Example' }))) && C.check(dir, ['mailto:TO@media.example', 'x@y.com']).map(x => !!x.contact).join() === 'true,false');
C.log(dir, c.id, { text: '发了试玩版介绍', date: '2026-12-01' }, now);
ok('我发了 → 已发；对方回了 → 已回复', C.read(dir)[0].status === '已发' && C.log(dir, c.id, { text: '感兴趣', dir: '对方' }, now).status === '已回复');
ok('改联系人：记录不丢，状态、类型写错不收', C.save(dir, { id: c.id, status: '合作中' }, now).log.length === 2 && err(() => C.save(dir, { id: c.id, status: '好了' })) && err(() => C.save(dir, { name: '' })));
ok('合作中的再记也不会退回已发', C.log(dir, c.id, { text: '寄了素材' }, now).status === '合作中');
ok('工具：搜、加、记', /甲媒体/.test(C.act(dir, { action: 'list', q: 'media.ex' }, { who: '编辑' })) && /加上了/.test(C.act(dir, { action: 'add', name: '乙媒体', kind: '媒体', ways: 'tou@example.org' }, { who: '编辑' })) && /已发/.test(C.act(dir, { action: 'log', id: C.read(dir)[1].id, text: '发了' }, { who: '编辑' })) && C.read(dir)[1].log[0].by === '编辑');
// 发行策略的建议：bot 提、用户定、下次看得到
const A = require('../src/advice'), one = { game: '荒诞日常', title: '先用 Keymailer 免费版试一个月', why: '自有联系人能直接发', how: '先注册，再导入名单', cost: '2 小时，0 元', risk: '没人回，损失 2 小时', links: ['https://partnier.com/pricing/'] };
const bot = (x, who = '发行专员') => A.act(dir, x, { who });
ok('提一条：等你定，记着是谁提的', /等用户定/.test(bot({ action: 'add', ...one })) && A.read(dir)[0].status === '等你定' && A.read(dir)[0].by === '发行专员');
ok('缺一项、写太长、网址不对都不收', /花多少/.test(err(() => bot({ action: 'add', ...one, title: '另一条', cost: '' }))) && /最多 30/.test(err(() => bot({ action: 'add', ...one, title: '长'.repeat(41) }))) && /网址/.test(err(() => bot({ action: 'add', ...one, title: '另一条', links: ['看官网'] }))));
ok('同一条不能提两遍（标点、空格不同也算）', /提过了/.test(err(() => bot({ action: 'add', ...one, title: '先用Keymailer免费版，试一个月' }))));
const aid = A.read(dir)[0].id;
ok('bot 自己定不了', /action 只有/.test(err(() => bot({ action: 'decide', id: aid, status: '做' }))) && (bot({ action: 'edit', id: aid, status: '做', cost: '3 小时，0 元' }), A.read(dir)[0].status === '等你定' && A.read(dir)[0].cost === '3 小时，0 元'));
A.decide(dir, aid, { status: '不做', reply: '先不碰这类平台' }, now);
ok('你定了：bot 看得到、改不了、撤不了、不能再提', /不做.*先不碰/.test(bot({ action: 'list' })) && /已经定了/.test(err(() => bot({ action: 'edit', id: aid, why: 'x' }))) && /留着/.test(err(() => bot({ action: 'drop', id: aid }))) && /先不碰/.test(err(() => bot({ action: 'add', ...one }))));
ok('能改主意，开的那件事还在', A.decide(dir, aid, { status: '做', work: { project: 'p', id: 'w' } }, now).work.id === 'w' && A.decide(dir, aid, { status: '先放着' }, now).work.id === 'w' && err(() => A.decide(dir, aid, { status: '好' })));
for (let i = 0; i < A.MOST; i++) bot({ action: 'add', ...one, title: `第 ${i} 条` });
ok('等着定的满了就不收，让它换掉一条', /先别加/.test(err(() => bot({ action: 'add', ...one, title: '再来一条' }))));
ok('等你定的排前面', A.sorted(A.read(dir)).at(-1).id === aid && A.sorted(A.read(dir))[0].title === '第 0 条');
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(two, { recursive: true, force: true });
console.log(fail ? `${fail} 条没过` : '全过'); process.exit(fail ? 1 : 0);
