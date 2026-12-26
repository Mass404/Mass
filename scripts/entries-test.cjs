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

  // ---- 一格里好多行的：只改一行
  { const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-entry-')), at = id => entries.open(r3).at.get(id), put = (id, values) => entries.change(r3, [{ id, values }]);
    entries.put(r3, '_types.json', [{ id: 'nums', name: '参数', fields: [{ key: 'rows', name: '参数表', type: 'params' }] }, { id: 'say', name: '文字', fields: [{ key: 'rows', name: '文字表', type: 'texts' }] }, { id: 'pool', name: '池子', fields: [{ key: 'members', name: '成员', type: 'pool', refCategory: 'shop' }] }, { id: 'shape', name: '形状', fields: [{ key: 'grid', name: '占格', type: 'grid' }] }]);
    entries.putCat(r3, 'shop', [{ key: 'a', name: '商店', tags: ['大的'], parts: { nums: { rows: [{ key: 'x.json#list[0].n', name: '货位数', value: 10, unit: '个', note: '一次摆几件' }, { key: 'x.json#b', name: '刷新价', value: JSON.rawJSON('2.0'), unit: '', note: '' }] } } }, { key: 't', name: '标题', parts: { say: { rows: [{ key: 'ui.a', text: '开始' }, { key: 'ui.b', text: '退出' }] } } }, { key: 'p', name: '货', parts: { pool: { members: [{ target: 'shop/a', weight: 1 }, { target: 'shop/t', weight: 2, count: 3 }] }, shape: { grid: { cells: [[0, 0]], slots: [] } } } }]);
    const setup = { categories: [{ id: 'shop', name: '店', groupBy: ['tags'], defaults: [] }], slotKinds: [{ id: 'basic', name: '基础位' }], roots: { out: '../out-art' }, export: { command: [process.execPath, 'tool.cjs', 'export'] } }; entries.put(r3, '_setup.json', setup);
    put('a', { '[x.json#list[0].n]': 12 }); const rows = at('shop/a').parts.nums.rows;
    ok('只改一行：别的行、别的列不动，2.0 还是 2.0', rows[0].value === 12 && rows[0].unit === '个' && fs.readFileSync(path.join(r3, 'entries/shop.json'), 'utf8').includes('"value": 2.0'));
    put('a', { '参数表[货位数].note': '改了', 'rows[刷新价]': { value: '3', unit: '块' } }); ok('行可以写名字；写一列、写几列', at('shop/a').parts.nums.rows[0].note === '改了' && at('shop/a').parts.nums.rows[1].value === 3 && at('shop/a').parts.nums.rows[1].unit === '块');
    entries.putCat(r3, 'two', [{ key: 'k', name: '编号不叫种类名的', parts: [{ id: 'nums-1', type: 'nums', values: { rows: [{ key: 'q', name: '', value: 1, unit: '', note: '' }] } }] }]); setup.categories.push({ id: 'two', name: '二', defaults: ['nums'] }); entries.put(r3, '_setup.json', setup);
    put('k', { 'rows[q]': 7 }); ok('已经有这种组件了，默认的不再补一份', at('two/k').parts.length === 1 && at('two/k').parts[0].values.rows[0].value === 7);
    put('t', { '[ui.c]': '设置', '[ui.a]': null }); ok('没有的行加在最后，null 删掉那一行', JSON.stringify(at('shop/t').parts.say.rows) === '[{"key":"ui.b","text":"退出"},{"key":"ui.c","text":"设置"}]');
    put('p', { 'members[标题]': 5, 'members[shop/a].count': 2 }); ok('池子按成员改，写名字也行', JSON.stringify(at('shop/p').parts.pool.members) === '[{"target":"shop/a","weight":1,"count":2},{"target":"shop/t","weight":5,"count":3}]');
    ok('写错了说清楚，不存', fails(() => put('a', { '[刷新价]': '很多' }), /刷新价」的值要数字/) && fails(() => put('a', { '[没有].value': 1 }), /没有这一行/) && fails(() => put('a', { '[刷新价].颜色': 1 }), /没有「颜色」/) && fails(() => put('p', { 'grid[1]': 1 }), /不是一行一行/) && fails(() => put('t', { rows: [{ key: 'q', text: '1' }, { key: 'q', text: '2' }] }), /两行「q」/));
    const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-entry-')), lock = t => Buffer.from(t).toString('base64'), o3 = entryops.make(d3, { okFile: () => path.join(d3, 'l', 'ok.json'), seal: lock, unseal: t => Buffer.from(t, 'base64').toString() }), q = projects.projects(d3).find(x => x.scope === 'hvz'); projects.saveProject(d3, { ...q, dirs: [r3] });
    const seen = await o3.entry({ action: 'get', project: 'hvz', id: 'a' }), hit = await o3.entry({ project: 'hvz', q: '刷新价' });
    ok('看：一行一句；搜：带出对得上的那几行', seen.includes('- x.json#list[0].n = 12 个（货位数；note：改了）') && hit.includes('  - x.json#b = 3 块（刷新价）') && !hit.includes('货位数') && !(await o3.entry({ action: 'get', project: 'hvz', id: 'a', q: '刷新价' })).includes('货位数'));
    ok('改完说这一行改之前改之后', /12 → 13/.test(await o3.entry({ action: 'set', project: 'hvz', id: 'a', values: { '[货位数]': 13 } })));
    ok('按标签分组；形状带上触发位的名字', o3.view.rows({ project: q.id, kind: 'shop' }).rows.find(r => r.id === 'shop/a').group === '大的' && o3.view.item({ project: q.id, id: 'p' }).slots[0].name === '基础位');
    const art = path.join(path.dirname(r3), 'out-art'); fs.mkdirSync(art, { recursive: true }); fs.writeFileSync(path.join(art, 'a.png'), 'x'); ok('仓库外面的图：写了 roots 的能看，跑不出去', o3.view.file({ project: q.id, file: 'out:a.png' }) === path.join(art, 'a.png') && o3.view.file({ project: q.id, file: 'out:../x' }) === '' && o3.view.file({ project: q.id, file: 'else:a.png' }) === '' && o3.view.file({ project: q.id, file: '../out-art/a.png' }) === '');
    fs.writeFileSync(path.join(r3, 'map.json'), JSON.stringify({ Slots: [{ Key: 'hit', AssetPath: 'res://hit.wav' }, { Key: 'out', AssetPath: 'res://../out-art/a.wav' }] })); fs.writeFileSync(path.join(r3, 'hit.wav'), 'RIFF'); entries.put(r3, '_setup.json', { ...setup, sounds: { file: 'map.json', list: 'Slots', key: 'Key', asset: 'AssetPath' } });
    ok('试听：按编号找到文件，外面的、没有的不给', String(o3.view.sound({ project: q.id, key: 'hit' })) === 'RIFF' && o3.view.item({ project: q.id, id: 'a' }).play && fails(() => o3.view.sound({ project: q.id, key: 'out' }), /没有这个声音/) && fails(() => o3.view.sound({ project: q.id, key: 'no' }), /没有这个声音/)); entries.put(r3, '_setup.json', setup);
    // ---- 游戏自己的导出程序
    fs.writeFileSync(path.join(r3, 'tool.cjs'), `const fs=require('fs'),dry=process.argv.includes('--dry');if(fs.existsSync('bad'))console.log(JSON.stringify({error:'坏了'}));else if(fs.existsSync('dead')){console.error('没编译过');process.exit(1)}else{if(!dry)fs.writeFileSync('made.json','1');console.log('编译的废话\\n'+JSON.stringify({files:[{path:'made.json',added:['a'],changed:[],gone:[]}],blockers:[],missing:[{id:'shop/t',name:'标题',lack:['价格']}],notes:['手改过'],off:['店 1'],wrote:dry?[]:['made.json']}))}`);
    const first = await o3.view.export({ project: q.id }); ok('第一次不用点头；窗口先看，不写', !first.ask && first.files[0].added.join() === 'a' && first.notes[0] === '手改过' && !fs.existsSync(path.join(r3, 'made.json')));
    ok('以后 AI 也能导，说写了什么、缺什么', /写了 1 个文件/.test(await o3.entry({ action: 'export', project: 'hvz' })) && fs.existsSync(path.join(r3, 'made.json')) && /shop\/t（价格）/.test(await o3.entry({ action: 'export', project: 'hvz', dry: true })));
    fs.writeFileSync(path.join(r3, 'bad'), ''); const e1 = await failsA(() => o3.entry({ action: 'export', project: 'hvz' }), /^坏了$/); fs.rmSync(path.join(r3, 'bad')); fs.writeFileSync(path.join(r3, 'dead'), ''); ok('它出错、没跑起来都说清楚', e1 && await failsA(() => o3.entry({ action: 'export', project: 'hvz' }), /没跑起来.*没编译过/s)); fs.rmSync(path.join(r3, 'dead'));
    entries.put(r3, '_setup.json', { ...setup, export: { command: [process.execPath, 'tool.cjs', 'other'] } }); ok('命令换了：AI 导不了，窗口先问；点了头就行', await failsA(() => o3.entry({ action: 'export', project: 'hvz' }), /不一样了/) && (await o3.view.export({ project: q.id })).ask.includes('other') && !(await o3.view.export({ project: q.id, allow: true })).ask && /made\.json/.test(await o3.entry({ action: 'export', project: 'hvz', dry: true }))); entries.put(r3, '_setup.json', setup);
    { const f = path.join(d3, 'l', 'ok.json'), j = JSON.parse(fs.readFileSync(f, 'utf8')); for (const k of Object.keys(j)) j[k] = lock(JSON.stringify(['别处', setup.export.command])); fs.writeFileSync(f, JSON.stringify(j)); ok('记的东西被改过不算', await failsA(() => o3.entry({ action: 'export', project: 'hvz' }), /不一样了/)); }
    await o3.view.export({ project: q.id, allow: true }); { const l = JSON.parse(fs.readFileSync(path.join(r3, 'entries/shop.json'), 'utf8')); l.find(e => e.key === 'p').parts.pool.members[0].target = 'shop/nobody'; fs.writeFileSync(path.join(r3, 'entries/shop.json'), JSON.stringify(l)); fs.rmSync(path.join(r3, 'made.json')); ok('引用断了：不去跑它', /拦着/.test(await o3.entry({ action: 'export', project: 'hvz' })) && !fs.existsSync(path.join(r3, 'made.json'))); }
    for (const x of [r3, d3, art]) fs.rmSync(x, { recursive: true, force: true }); }
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
  console.log(bad ? `${bad} 处不对` : '都对'); process.exit(bad ? 1 : 0);
})();
