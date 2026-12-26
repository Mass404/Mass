// 游戏条目（src/entries.js、entrygame.js、entryops.js）：存取、改、改代号、检查、导出、给 AI 的工具。node scripts/entries-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const entries = require('../src/entries'), game = require('../src/entrygame'), entryops = require('../src/entryops'), projects = require('../src/projects');
let bad = 0;
const ok = (name, v) => { console.log(`${v ? '✓' : '✗'} ${name}`); if (!v) bad++; };
const fails = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message) || (console.log('   说的是：', e.message), false); } };
const failsA = async (fn, re) => { try { await fn(); return false; } catch (e) { return re.test(e.message) || (console.log('   说的是：', e.message), false); } };
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-entry-')), file = f => path.join(repo, f), read = f => fs.readFileSync(file(f), 'utf8');

entries.put(repo, '_types.json', [
  { id: 'thing', name: '物品', fields: [{ key: 'weight', name: '重量', type: 'number', game: 'stats.weight' }, { key: 'kind', name: '类别', type: 'choice', options: ['工具', '吃的'], game: 'kind', requiredFor: ['item'] }, { key: 'desc', name: '说明', type: 'longtext', game: 'desc' }, { key: 'memo', name: '想法', type: 'text' }, { key: 'good', name: '好用', type: 'bool', game: 'good' }] },
  { id: 'box', name: '搜刮', fields: [{ key: 'members', name: '可能有', type: 'pool', refCategory: 'item', game: 'members' }, { key: 'best', name: '最好的', type: 'ref', refCategory: 'item', game: 'best' }, { key: 'also', name: '还有', type: 'refs', game: 'also' }, { key: 'desc', name: '说明', type: 'text', game: 'say' }] },
]);
entries.putCat(repo, 'item', [{ key: 'knife', name: '刀', parts: { thing: { weight: 1, kind: '工具', desc: '一把刀' } } }, { key: 'bread', name: '面包', parts: { thing: { weight: 0.25, kind: '吃的', good: true, memo: '不进游戏' } } }]);
entries.putCat(repo, 'loot', [{ key: 'desk', name: '桌子', parts: { box: { members: [{ target: 'item/knife', weight: 2, count: 1 }], best: 'item/knife', also: ['item/bread'] } }, links: [{ label: '放着', target: 'item/bread' }] }]);
entries.put(repo, '_setup.json', { categories: [{ id: 'item', name: '物品', defaults: ['thing'] }, { id: 'loot', name: '搜刮点', defaults: ['box'] }], export: { files: [{ path: 'data/items.json', categories: ['item', 'loot'] }] } });

(async () => {
  // ---- 读、找
  const b = entries.open(repo);
  ok('读得出来，编号是「分类/代号」', b.at.size === 3 && b.at.get('item/knife').name === '刀' && entries.has(repo));
  ok('没变就不重读，还是同一份', entries.open(repo) === b);
  ok('编号、代号、名字都找得到', ['item/knife', 'knife', '刀'].every(t => entries.find(b, t).id === 'item/knife'));
  ok('找不到、没写都说清楚', fails(() => entries.find(b, '枪'), /没有这一条/) && fails(() => entries.find(b, ' '), /没写/));
  ok('搜：几个词都要有，名字里有的在前', entries.search(b, '刀')[0].id === 'item/knife' && entries.search(b, '工具 一把').length === 1 && entries.search(b, '没有的').length === 0);
  ok('谁引用它', entries.usersOf(b, 'item/knife').join() === 'loot/desk' && entries.usersOf(b, 'item/bread').join() === 'loot/desk');

  // ---- 改
  let r = entries.change(repo, [{ id: 'knife', values: { 重量: '1.5', good: '是' } }]);
  ok('字段写中文名或键都行，值按种类存', r.wrote.join() === 'item' && JSON.stringify(entries.open(repo).at.get('item/knife').parts.thing) === '{"weight":1.5,"kind":"工具","desc":"一把刀","good":true}');
  ok('改成一样的不写文件', entries.change(repo, [{ id: 'knife', values: { 重量: 1.5 } }]).wrote.length === 0);
  ok('空和 null 是清掉', (entries.change(repo, [{ id: 'knife', values: { good: null } }]), !('good' in entries.open(repo).at.get('item/knife').parts.thing)));
  const was = read('entries/item.json');
  ok('一批里有一条不对，一条都不写，说是第几条', fails(() => entries.change(repo, [{ id: 'knife', values: { 重量: 9 } }, { id: 'bread', values: { 重量: '很重' } }]), /第 2 条.*要数字/) && read('entries/item.json') === was);
  ok('选项、没有的字段、乱码都拦', fails(() => entries.change(repo, [{ id: 'knife', values: { 类别: '武器' } }]), /只能是/) && fails(() => entries.change(repo, [{ id: 'knife', values: { 颜色: '红' } }]), /没有字段.*重量/) && fails(() => entries.change(repo, [{ id: 'knife', values: { 说明: '????????' } }]), /乱码/));
  entries.change(repo, [{ id: 'desk', values: { 最好的: '面包', members: [{ target: '面包', weight: 3 }, { target: 'knife', weight: 1 }] } }]);
  ok('引用写名字、代号都换成编号', entries.open(repo).at.get('loot/desk').parts.box.best === 'item/bread' && entries.open(repo).at.get('loot/desk').parts.box.members.map(m => m.target).join() === 'item/bread,item/knife');
  ok('引用一条没有的，不存', fails(() => entries.change(repo, [{ id: 'desk', values: { 最好的: '枪' } }]), /没有这一条/));

  // ---- 加、改代号、删
  r = entries.change(repo, [{ kind: '物品', name: '枪', key: 'gun', values: { 类别: '工具' } }, { kind: 'loot', name: '柜子', key: 'case', values: { best: 'gun' } }], { create: true });
  ok('一批新的可以互相引用', r.ids.join() === 'item/gun,loot/case' && entries.open(repo).at.get('loot/case').parts.box.best === 'item/gun');
  ok('重了、没写分类都说', fails(() => entries.change(repo, [{ kind: 'item', name: '枪', key: 'gun' }], { create: true }), /已经有/) && fails(() => entries.change(repo, [{ name: 'x' }], { create: true }), /kind.*物品/));
  ok('文件里按代号排', JSON.parse(read('entries/item.json')).map(e => e.key).join() === 'bread,gun,knife');
  r = entries.rename(repo, 'gun', 'pistol');
  ok('改代号，引用它的一起改', r.users === 1 && entries.open(repo).at.get('loot/case').parts.box.best === 'item/pistol' && !entries.open(repo).at.has('item/gun'));
  ok('还有人引用的不让删；没人引用的能删', fails(() => entries.remove(repo, 'pistol'), /引用着/) && entries.remove(repo, 'case').id === 'loot/case' && entries.remove(repo, 'pistol').id === 'item/pistol');

  // ---- 别的程序直接改文件
  const l = JSON.parse(read('entries/item.json')); l.push({ key: 'rope', name: '绳子', parts: { thing: { weight: 1.0 } } }); fs.writeFileSync(file('entries/item.json'), JSON.stringify(l));
  ok('别处改了文件，下次就读到', entries.open(repo).at.has('item/rope'));
  fs.writeFileSync(file('entries/item.json'), '[{ "key": ');
  ok('文件写坏了要说出来，不当成空的、也不去盖它', fails(() => entries.change(repo, [{ id: 'desk', notes: 'x' }]), /item\.json 读不出来/) && read('entries/item.json') === '[{ "key": ');
  fs.writeFileSync(file('entries/item.json'), was);

  // ---- 模板、同一种组件两份
  entries.putCat(repo, 'item', [...JSON.parse(was), { key: 'tool', name: '工具模板', isTemplate: true, parts: [{ id: 'thing', type: 'thing', values: { kind: '工具', weight: 2 } }, { id: 'more', type: 'thing', values: { desc: '第二份' } }] }, { key: 'saw', name: '锯子', template: 'item/tool', parts: [{ id: 'thing', type: 'thing', values: { weight: 3 } }, { id: 'more', type: 'thing', values: {}, removed: true }] }]);
  const t = entries.open(repo), saw = entries.partsOf(t, t.at.get('item/saw'), 'item/saw');
  ok('套模板：自己的盖上去，去掉的不要', saw.length === 1 && saw[0].values.weight === 3 && saw[0].values.kind === '工具');
  entries.change(repo, [{ id: 'saw', values: { 类别: '吃的' } }]);
  ok('改继承来的，只在自己身上写一格', entries.open(repo).at.get('item/saw').parts[0].values.kind === '吃的' && entries.open(repo).at.get('item/tool').parts[0].values.kind === '工具');

  // ---- 导出
  fs.mkdirSync(file('data')); fs.writeFileSync(file('data/items.json'), '[{"id":"knife","name":"刀","stats":{"weight":1}},{"id":"old","name":"旧的"}]');
  let g = game.build(repo);
  ok('先看：加了、改了、少了哪些', !g.blockers.length && g.files[0].added.join() === 'bread,desk,saw' && g.files[0].changed.join() === 'knife' && g.files[0].gone.join() === 'old');
  game.run(repo, { dry: true }); ok('只看不写', read('data/items.json').startsWith('[{"id":"knife"'));
  entries.change(repo, [{ id: 'knife', values: { 说明: '全角　空格😀 "引号"' } }]);
  g = game.run(repo); const made = read('data/items.json'), rows = JSON.parse(made);
  ok('标了游戏字段的才出去，a.b 写成嵌套，空的不写', JSON.stringify(rows.find(x => x.id === 'bread')) === '{"id":"bread","name":"面包","stats":{"weight":0.25},"kind":"吃的","good":true}');
  ok('引用写对方的代号，模板不出去', rows.find(x => x.id === 'desk').best === 'bread' && rows.find(x => x.id === 'desk').members[0].target === 'bread' && !rows.some(x => x.id === 'tool'));
  ok('写法和以前一字不差：两格缩进、末尾换行、全角空格和表情写成 \\u', made.endsWith(']\n') && made.includes('\n  {\n    "id": ') && made.includes('全角\\u3000空格\\uD83D\\uDE00 \\"引号\\"'));
  ok('没变就不写', game.run(repo).wrote.length === 0);
  entries.change(repo, [{ id: 'bread', values: { 类别: null } }]); g = game.build(repo);
  ok('缺必填的不出去，说缺什么', g.missing[0].id === 'item/bread' && /类别/.test(g.missing[0].lack[0]) && !g.files[0].text.includes('面包'));
  { const f = JSON.parse(read('entries/loot.json')); f[0].parts.box.best = 'item/nobody'; fs.writeFileSync(file('entries/loot.json'), JSON.stringify(f)); g = game.run(repo); ok('引用断了就一个文件都不写', g.blockers.length === 1 && /nobody/.test(g.blockers[0]) && !g.wrote.length && read('data/items.json') === made); f[0].parts.box.best = 'item/bread'; f[0].parts.box.nope = 1; fs.writeFileSync(file('entries/loot.json'), JSON.stringify(f)); ok('多出来的字段也查得到', entries.check(entries.open(repo)).some(x => /没有字段 nope/.test(x.what))); delete f[0].parts.box.nope; fs.writeFileSync(file('entries/loot.json'), JSON.stringify(f)); }
  { const s = JSON.parse(read('entries/_setup.json')), keep = JSON.stringify(s); s.export.files[0].path = '../外面.json'; fs.writeFileSync(file('entries/_setup.json'), JSON.stringify(s)); ok('不往仓库外面写', game.run(repo).blockers.length > 0 && !fs.existsSync(path.join(repo, '..', '外面.json'))); fs.writeFileSync(file('entries/_setup.json'), keep); }
  { const f = '[{"key":"n","name":"数","parts":{"thing":{"kind":"工具","weight":1.0}}}]'; const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-entry-')); fs.mkdirSync(path.join(r2, 'entries')); for (const x of ['_types.json', '_setup.json', 'loot.json']) fs.copyFileSync(file(`entries/${x}`), path.join(r2, 'entries', x)); fs.writeFileSync(path.join(r2, 'entries', 'loot.json'), '[]'); fs.writeFileSync(path.join(r2, 'entries', 'item.json'), f); entries.change(r2, [{ id: 'n', notes: '动一下' }]); ok('数字照原来的写法留着：1.0 还是 1.0', fs.readFileSync(path.join(r2, 'entries', 'item.json'), 'utf8').includes('"weight": 1.0') && game.build(r2).files[0].text.includes('"weight": 1.0')); fs.rmSync(r2, { recursive: true, force: true }); }

  // ---- 工具和窗口
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-entry-')); let pokes = 0;
  const ops = entryops.make(d, { changed: () => { pokes++; } }), list = projects.projects(d);
  ok('没有搬过来的游戏：不开，说清楚', ops.on() === false && /还没有/.test(await ops.entry({})) && await failsA(() => ops.entry({ action: 'list', project: 'hvz' }), /没有条目/));
  const p = list.find(x => x.scope === 'hvz'); projects.saveProject(d, { ...p, dirs: [repo] });
  ok('项目的文件夹里有 entries/ 就开了', ops.on() === true && ops.repoOf('hvz') === repo);
  ok('列分类、列条目、搜', /item 物品 4 条/.test(await ops.entry({ project: 'hvz' })) && /item\/knife 刀/.test(await ops.entry({ project: 'hvz', kind: '物品' })) && /item\/knife 刀/.test(await ops.entry({ project: 'hvz', q: '全角' })));
  const got = await ops.entry({ action: 'get', project: 'hvz', id: 'knife' }); ok('读一条：字段、单位、没填的、谁引用它', /weight 重量：1\.5/.test(got) && /没填：/.test(got) && /引用它的 1 条：loot\/desk/.test(got));
  ok('看字段', /kind 类别：choice，工具 \/ 吃的，进游戏，必填/.test(await ops.entry({ action: 'types', project: 'hvz', kind: 'item' })));
  const said = await ops.entry({ action: 'set', project: 'hvz', items: [{ id: 'knife', values: { 重量: 2 } }, { id: 'bread', values: { 类别: '吃的' } }] });
  ok('改：说改之前改之后，窗口跟着刷新', /重量 1\.5 → 2/.test(said) && /类别 （空） → 吃的/.test(said) && pokes === 1);
  ok('导出：先看再写', /只看，没写/.test(await ops.entry({ action: 'export', project: 'hvz', dry: true })) && /写了 1 个文件/.test(await ops.entry({ action: 'export', project: 'hvz' })) && /已经是最新的/.test(await ops.entry({ action: 'export', project: 'hvz' })));
  const it = ops.view.item({ project: p.id, id: 'loot/desk' }); ok('窗口拿到的一条：引用带名字', it.names['item/bread'] === '面包' && it.parts[0].fields.find(f => f.key === 'members').value.length === 2);
  ok('窗口的列表', ops.view.view()[0].cats.find(c => c.id === 'item').n === 4 && ops.view.rows({ project: p.id, kind: 'item' }).total === 4 && ops.view.near({ project: p.id, q: '面' })[0].id === 'item/bread');
  const ask = async on => { const srv = require('../src/mcp').start({ port: 0, token: 't', api: { entryOn: () => on, entry: ({ who, ...a }) => ops.entry(a, who) } }); await new Promise(r => (srv.listening ? r() : srv.once('listening', r))); const call = async (method, params) => (await (await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result; const out = [(await call('tools/list')).tools.some(t => t.name === 'entry'), (await call('tools/call', { name: 'entry', arguments: { project: 'hvz', who: 'Codex' } })).content[0].text]; srv.close(); return out; };
  ok('外面的 AI：有搬过来的游戏才看得到', (await ask(false))[0] === false && (await ask(true))[0] === true && /物品/.test((await ask(true))[1]));
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
  console.log(bad ? `${bad} 处不对` : '都对'); process.exit(bad ? 1 : 0);
})();
