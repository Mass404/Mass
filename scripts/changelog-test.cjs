// 更新日志（src/changelog.js）：草稿、发版、改一行、译文、公告、给 AI 的工具、搬家脚本。问模型的用假的。node scripts/changelog-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const C = require('../src/changelog'), U = require('../src/upload'), todos = require('../src/todos'), projects = require('../src/projects');
let bad = 0;
const ok = (n, v, x = '') => { console.log(`${v ? '✓' : '✗'} ${n}${v ? '' : `  ${typeof x === 'string' ? x : JSON.stringify(x)}`}`); if (!v) bad++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-log-')), d = path.join(tmp, 'data'), game = path.join(tmp, 'g'), up = path.join(d, 'release');

(async () => {
  const setVersion = v => put(path.join(game, 'project.godot'), `config/version="${v}"\n`); setVersion('1.009');
  put(path.join(up, 'upload.json'), JSON.stringify({ account: '', apps: [{ id: 'hvz', name: '甲', dirs: { pc: game }, textKeys: '' }, { id: 'nobody', name: '没项目的', dirs: {} }] }));
  const text = (l, o) => put(path.join(game, 'data', 'texts', `${l}.json`), JSON.stringify(o)); text('zh-CN', { 'x.name': '小刀' }); text('en', { 'x.name': 'Knife' }); text('ja', { 'x.name': 'ナイフ' });
  const pid = projects.projects(d).find(p => p.scope === 'hvz').id;
  const asked = []; let reply = q => Object.fromEntries(q.texts.map(t => [t.key, `[${q.target_language.slice(0, 2)}] ${t.zh}`])), beat = 0;
  const L = C.make({ dataDir: () => d, device: () => 'pc', home: id => path.join(d, 'translate', id), rules: () => '规矩', changed: () => beat++, ask: async (s, u) => { const q = JSON.parse(u); asked.push([s, q]); return JSON.stringify(reply(q)); } });
  const done = (title, a = {}) => { const w = todos.add(d, pid, { title, project: 'hvz', ...a }, '某人'); todos.log(d, w.id, { text: '好了', status: '完成', who: '某人' }); return w.id; };

  ok('没有项目也没发过版的游戏不列', L.view({}).games.map(g => g[0]).join() === 'hvz' && L.on());
  ok('还没做完的不进草稿；没有待办只能发游戏现在的号', (todos.add(d, pid, { title: '还没做' }, '某人'), L.draft('hvz').all.length === 0) && /只能发这个号/.test(await err(() => L.release('hvz', '2.0'))));
  const a = done('修一个', { kind: '修复', note: '修了小刀' }), b = done('再修一个', { kind: '修复', note: '修了小刀' }), n1 = done('加东西', { kind: '新增', note: '加了  <b>两把</b> 刀' }), i1 = done('里面的', { kind: '内部' }), m = done('没写说明');
  let dr = L.draft('hvz');
  ok('草稿：新增在前，说明一样的合一行，内部不进', dr.lines.map(l => l.kind).join() === '新增,修复' && dr.lines[1].tasks.join() === [a, b].join() && dr.internal === 1, dr.lines);
  ok('缺类型的列出来，拦住发版', dr.missing.length === 1 && dr.missing[0].id === m && L.count() === 1 && /没写说明/.test(await err(() => L.release('hvz'))));
  L.label([m], { kind: '调整' }, '你'); ok('只有类型没有说明还算缺', L.count() === 1);
  L.label([m], { kind: '调整', note: '调了一下' }, '你'); ok('补上就不缺了', L.count() === 0 && todos.find(d, m).item.playerNote === '调了一下');
  ok('版本号乱写不收', /1\.274/.test(await err(() => L.release('hvz', '../x'))) && /1\.274/.test(await err(() => L.release('hvz', '1.'))));

  const r = L.release('hvz', '', '你');
  ok('发版：用游戏现在的号，内部的也一起盖章', r.id === '1.009' && r.lines.length === 3 && r.tasks.length === 5 && [a, b, n1, i1, m].every(x => todos.find(d, x).item.release === '1.009') && fs.existsSync(path.join(up, 'logs', 'hvz', '1.009.json')));
  ok('下一版加一，位数不变；同一个号不能再发', L.view({}).next === '1.010' && L.draft('hvz').all.length === 0 && /已经发过/.test(await err(() => L.release('hvz', '1.009'))) && C.after('0.9', new Set(['0.9'])) === '0.10');
  L.undo('hvz', '1.009'); ok('撤回：待办回到草稿', L.draft('hvz').all.length === 5 && !L.view({}).releases.length && !todos.find(d, a).item.release);
  L.release('hvz'); { const w = todos.find(d, a).item; todos.update(d, a, x => { delete x.release; }); ok('待办上的章丢了也不会再进草稿（另一台盖掉时）', w && L.draft('hvz').all.length === 0); }

  ok('缺几条译文数得对', L.view({}).releases[0].lack === 6 && L.view({ version: '1.009' }).open.lines.length === 3);
  const res = await L.run('hvz', '1.009'), open = () => L.view({ version: '1.009' }).open;
  ok('翻译：每种语言问一次，带规矩和类型，直接写进去', asked.length === 2 && asked[0][0].includes('规矩') && asked[0][1].texts[0].type.includes('更新日志') && asked[0][1].glossary && open().lines[0].texts.en && open().lines[2].texts.ja && !res.bad && L.view({}).releases[0].lack === 0, res);
  ok('都有了就不再问', /都翻好了/.test(await err(() => L.run('hvz', '1.009'))));
  const zh0 = open().lines[2].texts['zh-CN'], en0 = open().lines[2].texts.en; L.set('hvz', '1.009', { n: 2, text: '修了  大刀\n', from: zh0 });
  ok('改了中文：空白收拾好，译文要重翻，旧的留着给模型看', open().lines[2].texts['zh-CN'] === '修了 大刀' && !open().lines[2].texts.en && open().lines[2].was.en === en0 && L.view({}).releases[0].lack === 2);
  ok('打开以后别处改过：不盖掉', /别处改过/.test(await err(() => L.set('hvz', '1.009', { n: 2, text: '别的', from: zh0 }))));
  L.set('hvz', '1.009', { n: 2, text: zh0 }); ok('改回去：译文也回来', open().lines[2].texts.en === en0 && !open().lines[2].was);
  L.set('hvz', '1.009', { n: 2, text: '修了大刀 {n}' }); asked.length = 0; reply = q => Object.fromEntries(q.texts.map(t => [t.key, q.target_language.startsWith('Ja') ? '{n} よし' : 'lost'])); const res2 = await L.run('hvz', '1.009');
  ok('重翻带着旧中文旧译文；丢了占位符的不写进去', asked[0][1].texts[0].old_zh === zh0 && asked[0][1].texts[0].old_translation && res2.bad === 1 && /占位符/.test(res2.text) && open().lines[2].texts.ja === '{n} よし' && !open().lines[2].texts.en && open().lines[2].was, res2);
  ok('手填译文：检查占位符和语言', /占位符/.test(await err(() => L.fill('hvz', '1.009', { 2: { en: 'x' } }))) && /没有这种语言/.test(await err(() => L.fill('hvz', '1.009', { 2: { xx: '{n}' } }))) && L.fill('hvz', '1.009', { 2: { en: 'Fixed {n}' } }) === 1 && !open().lines[2].was);
  ok('有一条不对就一条都不写', /占位符/.test(await err(() => L.fill('hvz', '1.009', { 0: { en: '新的' }, 2: { en: 'x' } }))) && open().lines[0].texts.en !== '新的');

  L.set('hvz', '1.009', { n: -1, kind: '新增', text: '最后加的' }); L.set('hvz', '1.009', { n: 1, drop: true, from: open().lines[1].texts['zh-CN'] });
  const p = L.post('hvz', '1.009', 'en');
  ok('公告：分组名跟着语言，缺的先用中文顶，说缺几行', p.title === 'Update 1.009' && p.body === `[h3]New[/h3]\n[list]\n[*]${open().lines[0].texts.en}\n[*]最后加的\n[/list]\n[h3]Fixes[/h3]\n[list]\n[*]Fixed {n}\n[/list]` && p.missing === 1, p);
  ok('没有的语言用英文组名；中文没有缺', C.announce(r, 'xx').title === 'Update 1.009' && L.post('hvz', '1.009').missing === 0);

  { const many = { id: '0.5', date: '2020-01-01', lines: Array.from({ length: 45 }, (_, i) => ({ kind: '修复', texts: { 'zh-CN': `第 ${i} 行` }, tasks: [] })), tasks: [], createdAt: '2020-01-01T00:00:00Z' }; C.put(d, 'hvz', many); asked.length = 0; reply = q => Object.fromEntries(q.texts.map(t => [t.key, `t ${t.zh}`]));
    const x = await L.run('hvz', '0.5'), o = L.view({ version: '0.5' }).open; ok('行多的分批问，每行都对得上自己的译文', asked.length === 6 && asked.every(q => q[1].texts.length <= 20) && !x.bad && x.done === 90 && o.lines.every(l => l.texts.en === `t ${l.texts['zh-CN']}` && l.texts.ja), [asked.length, x]); require('../src/folder').drop(C.dirOf(d, 'hvz'), '0.5.json'); }
  U.record(d, { app: 'hvz', edition: 'full', store: 'Steam', version: '1.009', build: '55' });
  ok('传过的构建从上传记录里看；传过就不能撤回', open().builds[0].build === '55' && L.view({}).releases[0].sent === 1 && /传上去过/.test(await err(() => L.undo('hvz', '1.009'))));
  setVersion('1.010'); ok('没有待办、游戏换了号：能发一个空的', L.release('hvz').lines.length === 0 && L.view({}).releases[0].id === '1.010' && /最近的一版/.test(await err(() => L.undo('hvz', '1.009'))));

  // ---- 给 AI 的
  const t = (action, a) => L.act({ action, project: 'hvz', ...a }, 'Codex'); done('又一个', { kind: '修复' });
  const l = await t('list'); ok('list：草稿、缺什么、发过哪些', /下一版 1\.011/.test(l) && /缺类型或玩家说明的 1 条/.test(l) && /1\.009（/.test(l), l);
  ok('get：带行号和缺哪几种', /^1\. 新增：/m.test(await t('get', { version: '1.009' })) && /缺：en、ja/.test(await t('get', { version: '1.009' })));
  ok('行号从 1 数：set、texts 都对得上', (await t('set', { version: '1.009', line: 2, text: '改好的' }), open().lines[1].texts['zh-CN'] === '改好的') && (await t('texts', { version: '1.009', texts: { 2: { en: 'done' } } }), open().lines[1].texts.en === 'done') && /没有第 9 行/.test(await err(() => t('set', { version: '1.009', line: 9, text: 'x' }))));
  ok('post all：每种一份', (await t('post', { version: '1.009', locale: 'all' })).split('## ').length === 4);
  ok('发版一样拦', /没分类型/.test(await err(() => t('release'))) && /没有这个游戏/.test(await err(() => L.act({ action: 'list', project: 'zzz' }, 'x'))) && /action 只能是/.test(await err(() => t('nope'))) && /要写是哪个游戏/.test(await err(() => L.act({ action: 'list' }))));
  const ask = async on => { const srv = require('../src/mcp').start({ port: 0, token: 't', api: { planOn: () => true, changelogOn: () => on } }); await new Promise(z => (srv.listening ? z() : srv.once('listening', z))); const x = await (await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json(); srv.close(); return x.result.tools.some(y => y.name === 'changelog'); };
  ok('外面的 AI：有游戏才看得到这个工具', await ask(true) && !await ask(false));

  // ---- 搬家：小小的假工作台
  const wb = path.join(tmp, 'wb'), d2 = path.join(tmp, 'data2'), old = { id: '0.9', date: '2026-01-01', lines: [{ kind: '新增', texts: { 'zh-CN': '好', en: 'ok' }, tasks: ['t1'] }], tasks: ['t1'], uploads: [{ edition: 'itch-demo', buildId: '9', commit: '', at: '' }], createdAt: '2026-01-01T08:00:00+08:00', updatedAt: '2026-01-01T08:00:00+08:00', version: 3 };
  put(path.join(wb, 'projects', 'hvz', 'library', 'releases', '0.9.json'), JSON.stringify(old)); put(path.join(d2, 'release', 'upload.json'), JSON.stringify({ apps: [{ id: 'hvz', name: '甲', dirs: {} }] }));
  const move = (...x) => { try { return [0, execFileSync(process.execPath, [path.join(__dirname, 'move-changelog.cjs'), wb, d2, ...x], { encoding: 'utf8' })]; } catch (e) { return [e.status, e.stdout]; } };
  ok('少了上传记录：说出来', move()[0] === 1 && /itch\.io demo 9/.test(move('--check')[1]));
  U.record(d2, { app: 'hvz', edition: 'demo', store: 'itch.io', version: '0.9', build: '9' }); const again = move();
  ok('再跑一遍不重写，核对全对', again[0] === 0 && /写了 0 版/.test(again[1]) && /都对/.test(move('--check')[1]), again);
  const f = path.join(d2, 'release', 'logs', 'hvz', '0.9.json'), x = JSON.parse(fs.readFileSync(f, 'utf8')); x.lines[0].texts.en = 'no'; fs.writeFileSync(f, JSON.stringify(x));
  ok('改过一个字：核对看得出', move('--check')[0] === 1);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? `${bad} 条没过` : '都对'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
