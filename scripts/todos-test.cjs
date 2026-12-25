// 待办、里程碑、页面（src/todos.js、pages.js、planops.js）和它们跟「事」的接法。node scripts/todos-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const projects = require('../src/projects'), todos = require('../src/todos'), pages = require('../src/pages'), planops = require('../src/planops');
let bad = 0;
const ok = (name, v) => { console.log(`${v ? '✓' : '✗'} ${name}`); if (!v) bad++; };
const fails = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const failsA = async (fn, re) => { try { await fn(); return false; } catch (e) { return re.test(e.message); } };
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-todo-'));

(async () => {
  let pokes = 0; const ops = planops.make(d, { changed: () => { pokes++; }, recall: () => '- 一条经验' });
  const hvz = projects.projects(d).find(p => p.scope === 'hvz');
  projects.saveProject(d, { ...hvz, codes: ['hvz', 'oldname'] });
  ok('项目认代号、名字、范围', ['oldname', 'hvz', '荒诞日常', hvz.id].every(k => projects.getProject(d, k).id === hvz.id));
  projects.saveProject(d, { id: hvz.id, name: '荒诞日常', dirs: [], scope: 'hvz' });
  ok('改项目不丢代号', projects.getProject(d, 'oldname').codes.length === 2);

  // ---- 没搬进来之前不开
  { const e = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-todo-')); fs.writeFileSync(path.join(e, 'projects.json'), JSON.stringify([{ id: 'p1', name: '老的', dirs: [], scope: null }]));
    const p2 = planops.make(e, {}); projects.projects(e);
    ok('老数据目录：没搬之前两个工具都不收，也不自己建文件夹', p2.on() === false && await failsA(() => p2.todo({ action: 'add', project: '老的', title: 'x' }), /还在工作台/) && await failsA(() => p2.page({ action: 'list' }), /还在工作台/) && !fs.existsSync(path.join(e, 'todo')));
    const ask = async on => { const srv = require('../src/mcp').start({ port: 0, token: 't', api: { planOn: () => on } }); await new Promise(r => (srv.listening ? r() : srv.once('listening', r))); const r = await (await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json(); srv.closeAllConnections?.(); srv.close(); return r.result.tools.filter(t => ['todo', 'page'].includes(t.name)).length; };
    ok('外面的 AI：没搬之前看不到，搬了才有', await ask(false) === 0 && await ask(true) === 2);
    fs.rmSync(e, { recursive: true, force: true }); }
  ok('全新的数据目录一开始就开着', ops.on() === true && todos.pids(d).length === 0);

  // ---- 建、改、记
  const a = todos.add(d, hvz.id, { title: '修一个 bug', body: '第一行\n第二行', type: 'Bug', priority: 'P0', need: '拍板', group: '联机' }, '某人');
  ok('建出来是待办，字段都在', todos.stateOf(a) === '待办' && a.type === 'Bug' && a.priority === 'P0' && a.need === '拍板' && a.by === '某人' && a.events[0].kind === '提出');
  ok('一条一个文件', fs.existsSync(path.join(d, 'todo', hvz.id, `${a.id}.json`)));
  ok('类型、优先级、等什么写错会报', fails(() => todos.add(d, hvz.id, { title: 'x', type: '乱写' }), /类型只能是/) && fails(() => todos.edit(d, a.id, { priority: 'P9' }), /优先级只能是/) && fails(() => todos.edit(d, a.id, { need: '看看' }), /只能是/) && fails(() => todos.add(d, hvz.id, { title: ' ' }), /标题/));
  todos.log(d, a.id, { who: 'Claude', text: '查到原因了' });
  ok('记一笔就算开始做了', todos.stateOf(todos.find(d, a.id).item) === '进行中' && todos.find(d, a.id).item.events.at(-1).who === 'Claude');
  todos.edit(d, a.id, { need: 'none', priority: 'none', body: '新说明' }, '某人');
  { const w = todos.find(d, a.id).item; ok('none 是拿掉，说明整段换，记录不动', !w.need && !w.priority && w.body === '新说明' && w.events.length === 2 && w.type === 'Bug'); }
  ok('编号写开头几位也认，太短不认', todos.find(d, a.id.slice(0, 8)).item.id === a.id && todos.find(d, a.id.slice(0, 4)) === null);
  const b = todos.add(d, hvz.id, { title: '等前面的', after: a.id.slice(0, 8) }, '某人');
  ok('前置存成全编号，没做完时算在等', b.after[0] === a.id && todos.waits(d, b).length === 1);
  ok('前置不能是自己、不能是没有的', fails(() => todos.edit(d, b.id, { after: b.id }), /不能是自己/) && fails(() => todos.edit(d, b.id, { after: 'ffffffffff' }), /没有这条待办/));
  const c = todos.add(d, hvz.id, { title: '换一版', replaces: b.id }, '某人');
  ok('代替旧的：旧的搁置并写明', todos.stateOf(todos.find(d, b.id).item) === '搁置' && todos.find(d, b.id).item.events.at(-1).text.includes(c.id));

  // ---- 待办就是事
  ok('没派出去的不算在做的事', !projects.works(d, hvz.id).some(w => w.id === a.id));
  ok('用事的编号也找得到、记得上', projects.find(d, a.id).work.title === '修一个 bug' && projects.find(d, a.id).project.id === hvz.id);
  projects.log(d, hvz.id, c.id, { who: '你', kind: '派活', text: '去做', ref: { run: 'r1', bot: '甲' } });
  ok('派出去以后和别的事一起列出来，自动改成进行中', projects.works(d, hvz.id).some(w => w.id === c.id) && todos.stateOf(todos.find(d, c.id).item) === '进行中');
  projects.log(d, hvz.id, c.id, { who: '甲', kind: '交回', text: '好了', ref: { run: 'r1' }, status: 'done' });
  projects.done(d, hvz.id, c.id, { who: '你' });
  ok('当事收掉，待办也是完成', todos.stateOf(todos.find(d, c.id).item) === '完成' && !!todos.find(d, c.id).item.doneAt);
  projects.reopen(d, hvz.id, c.id, { who: '你' });
  ok('重开两边一致', todos.stateOf(todos.find(d, c.id).item) === '进行中' && !todos.find(d, c.id).item.doneAt);
  ok('项目的没做完数算上待办，搁置的不算', projects.projectList(d).find(p => p.id === hvz.id).open === 2);

  // ---- 收档
  todos.log(d, a.id, { who: '你', status: '完成', text: '修好了' });
  ok('刚做完的先不收', todos.tidy(d) === 0);
  const later = Date.now() + 15 * 864e5;
  ok('两周后收进那个月', todos.tidy(d, later) === 1 && !fs.existsSync(path.join(d, 'todo', hvz.id, `${a.id}.json`)) && fs.readdirSync(path.join(d, 'todo', hvz.id, 'done')).length === 1);
  ok('收起来的还找得到、搜得到', todos.find(d, a.id).archived === true && todos.search(d, '修好了')[0]?.item.id === a.id);
  todos.log(d, a.id, { who: '你', status: '待办', text: '' });
  ok('收起来的一重开就回到外面，不会有两份', todos.stateOf(todos.find(d, a.id).item) === '待办' && todos.archived(d, hvz.id).every(w => w.id !== a.id) && todos.search(d, '修一个 bug').length === 1);
  todos.log(d, a.id, { who: '你', status: '完成', text: '又修好了' }); todos.tidy(d, later); todos.tidy(d, later);
  ok('再收一次只留新的那份', todos.archived(d, hvz.id).filter(w => w.id === a.id).length === 1 && todos.find(d, a.id).item.events.at(-1).text === '又修好了');

  // ---- 别的程序改了盘上的文件
  { const f = path.join(d, 'todo', hvz.id, `${b.id}.json`), w = JSON.parse(fs.readFileSync(f, 'utf8')); w.title = '另一台改的标题'; fs.writeFileSync(f, JSON.stringify(w)); require('../src/fsturn').clear(true); ok('git 拉下来的改动马上看得到', todos.find(d, b.id).item.title === '另一台改的标题'); fs.writeFileSync(path.join(d, 'todo', hvz.id, 'zzbad.json'), '{ 坏'); require('../src/fsturn').clear(true); ok('坏文件不影响别的', todos.list(d, hvz.id).length === 2); fs.rmSync(path.join(d, 'todo', hvz.id, 'zzbad.json')); }

  // ---- 里程碑
  const m = todos.saveMilestone(d, hvz.id, { title: '第一版', checks: ['能玩', { text: '能赢', done: true }], due: '2026-12-31' });
  todos.edit(d, b.id, { milestone: m.id, status: '待办' }, '你');
  ok('里程碑存得下，挂得上', todos.milestone(d, m.id).item.checks[1].done === true && todos.find(d, b.id).item.milestone === m.id);
  ok('日期、状态写错会报', fails(() => todos.saveMilestone(d, '', { id: m.id, due: '明天' }), /日期/) && fails(() => todos.saveMilestone(d, '', { id: m.id, status: '乱' }), /只能是/));

  // ---- 页面
  const body = '# 标题\n\n一段 $& 文字\n\n- a: b\n---\n末尾没有换行';
  const p = pages.write(d, { title: '战斗规则', kind: '规则', section: '战斗', body }, hvz.id);
  require('../src/fsturn').clear(true);
  ok('正文一个字不差（有冒号、分隔线、没有换行结尾）', pages.find(d, p.id).body === body && pages.find(d, '战斗规则').kind === '规则' && pages.find(d, p.id).section === '战斗');
  ok('Windows 换行也原样', pages.find(d, pages.write(d, { title: '换行', body: 'a\r\nb\r\n' }, hvz.id).id).body === 'a\r\nb\r\n');
  pages.write(d, { id: p.id, old: '一段 $& 文字', new: '换成 $1 $& 了' });
  ok('换一段，$ 不当记号', pages.find(d, p.id).body.includes('换成 $1 $& 了') && pages.find(d, p.id).version === 2);
  ok('要换的那段没有、有几处都不改', fails(() => pages.write(d, { id: p.id, old: '没有这段', new: '' }), /没有这段原文/) && fails(() => pages.write(d, { id: p.id, old: 'a', new: 'b', x: pages.write(d, { id: p.id, body: 'a a', version: 2 }) }), /2 处/));
  ok('整页换要对得上版本', fails(() => pages.write(d, { id: p.id, body: '新', version: 1 }), /第 3 版/) && pages.find(d, p.id).body === 'a a');
  ok('没变就不加版本', pages.write(d, { id: p.id, body: 'a a', version: 3 }).version === 3);
  ok('同名写到同一页，不另开', pages.write(d, { title: '战斗规则', body: 'c', version: 3 }, hvz.id).id === p.id && pages.list(d, hvz.id).length === 2);
  ok('新页要写项目', fails(() => pages.write(d, { title: '没有项目', body: '' }), /哪个项目/));
  pages.write(d, { id: p.id, archived: true });
  ok('归档的能搜到、排在后面', (await pages.search(d, '战斗')).length === 1 && pages.find(d, '战斗规则').archived);

  // ---- 给 AI 的两个工具
  ok('列、搜、读都是文字', /另一台改的标题/.test(await ops.todo({ action: 'list', project: 'hvz' })) && /修一个 bug/.test(await ops.todo({ q: '又修好了' })) && /相关经验/.test(await ops.todo({ action: 'get', id: b.id })));
  const said = await ops.todo({ action: 'add', project: 'oldname', title: '工具建的', page: '战斗规则' }, 'Codex'), made = todos.find(d, /[0-9a-f]{8}/.exec(said)[0]).item;
  ok('建的时候挂上页面，署名是它', made.pages[0] === p.id && made.by === 'Codex' && pokes > 0);
  ok('不写项目、写错项目会说有哪些', await failsA(() => ops.todo({ action: 'add', title: 'x' }), /要写是哪个项目/) && await failsA(() => ops.todo({ action: 'add', title: 'x', project: '没有的' }), /没有这个项目/) && await failsA(() => ops.todo({ action: '乱' }), /action 只能是/));
  ok('里程碑能列能读', /第一版/.test(await ops.todo({ action: 'milestones', project: 'hvz' })) && /\[x\] 能赢/.test(await ops.todo({ action: 'milestone', id: m.id })));
  ok('页面能读能写', /第 6 版/.test(await ops.page({ action: 'write', id: p.id, old: 'c', new: '改了' })) && /改了/.test(await ops.page({ action: 'read', title: '战斗规则', project: 'hvz' })));
  ok('搜记忆时带出相关的页面，归档的不带', (await ops.near('改了', 'hvz')).length === 0 && (pages.write(d, { id: p.id, archived: false }), (await ops.near('改了', 'hvz'))[0]?.id === p.id) && (await ops.near('改了', '没有的')).length === 0);
  const mcp = require('../src/mcp').TOOLS.map(t => t.name);
  ok('外面的 AI 拿得到，名字不重', mcp.includes('todo') && mcp.includes('page') && new Set(mcp).size === mcp.length);

  fs.rmSync(d, { recursive: true, force: true });
  console.log(bad ? `${bad} 项没过` : '都过了'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
