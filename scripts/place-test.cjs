// node scripts/place-test.cjs
// bot 绑设备、路径按设备分、项目目录按设备分。全在临时目录里，「换一台电脑」就是换 place.setup 的参数。
const fs = require('fs'), os = require('os'), path = require('path');
const place = require('../src/place.js');
const store = require('../src/store.js');
const projects = require('../src/projects.js');
const workops = require('../src/workops.js');
const { mergeJson } = require('../src/sync.js');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const temps = [];
const tmp = tag => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `place-${tag}-`)); temps.push(d); return d; };
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const A = { id: 'aaaa1111', name: 'Mass-PC' }, B = { id: 'bbbb2222', name: 'Laptop' };
const on = (d, sync = true) => place.setup({ ...d, sync: () => sync });
const register = (dir, d) => json(path.join(dir, 'devices', `${d.id}.json`), { id: d.id, name: d.name, lastSeen: new Date().toISOString() });
const oldBot = (dir, id, extra = {}) => json(path.join(dir, 'bots', id, 'bot.json'), { id, name: id, rules: '', workdir: '', model: 'ocgo/x', allow: [], createdAt: '2026-11-01T00:00:00.000Z', ...extra });
const input = (b, extra = {}) => ({ name: b.name, rules: b.duty, model: b.model, workdir: '', allow: [], ...extra });

const wA = tmp('workA'), wB = tmp('workB'), xA = tmp('allowA'), xB = tmp('allowB');
const ghost = path.join(os.tmpdir(), 'place-test-only-on-other-machine');

// ---- 老数据属于哪台
let d = tmp('data');
oldBot(d, 'old', { workdir: wA, allow: [xA] });
register(d, A);
const botFile = path.join(d, 'bots', 'old', 'bot.json');
const original = fs.readFileSync(botFile, 'utf8');

on(A);
let bot = store.get(d, 'old');
ok('老 bot 在 Mass-PC 能跑', bot.here && errOf(() => place.needHere(d, bot)) === '');
ok('老 bot 在 Mass-PC 路径不变', bot.workdir === wA && bot.allow.join() === xA);
ok('老 bot 读一遍不落 place.json / at', !fs.existsSync(path.join(d, 'bots', 'old', 'place.json')) && !fs.existsSync(path.join(d, 'bots', 'old', 'at')));
store.update(d, 'old', input(bot, { workdir: wA, allow: [xA], rules: '' }));
// 职业、装备这些字段存一次会补上空的；原来有的都不能变
const kept = JSON.parse(fs.readFileSync(botFile, 'utf8'));
ok('Mass-PC 上原样保存老 bot：原来的字段都不变', Object.entries(JSON.parse(original)).every(([k, v]) => JSON.stringify(kept[k]) === JSON.stringify(v)));
ok('老 bot 在 Mass-PC 开了同步仍走抢单', place.scheduleMode(d, 'old', true) === 'claim');
ok('老 bot 在 Mass-PC 没开同步直接跑', place.scheduleMode(d, 'old', false) === 'direct');

// 第二台先升级、先启动：它已登记，Mass-PC 还没写过任何新字段
register(d, B);
on(B);
bot = store.get(d, 'old');
ok('第二台先启动：老 bot 不是它的', !bot.here && bot.device === A.id && bot.deviceName === 'Mass-PC');
ok('第二台先启动：不落任何归属', !fs.existsSync(path.join(d, 'bots', 'old', 'place.json')));
ok('第二台：老 bot 不拿 Mass-PC 的路径', bot.workdir === bot.dir && bot.allow.length === 0 && !bot.roots.includes(xA));
ok('第二台：老 bot 本机入口拒绝', errOf(() => place.needHere(d, bot)) === 'old 在 Mass-PC 上');
ok('第二台：老 bot 定时跳过', place.scheduleMode(d, 'old', true) === 'skip');
on(B, false);
ok('第二台关掉同步，登记表里有 Mass-PC 仍不是它的', !store.get(d, 'old').here);
on(A);
ok('之后 Mass-PC 再启动：照常是它的', store.get(d, 'old').here);

// 全新安装、还没拉到数据就启动
let fresh = tmp('fresh');
register(fresh, B);
on(B);
ok('全新安装没拉到数据：没有 bot 可认', store.list(fresh).length === 0);
ok('全新安装没拉到数据：没写下任何归属文件', fs.readdirSync(fresh).join() === 'devices');
register(fresh, A); oldBot(fresh, 'old');   // 拉下来了
ok('全新安装拉到数据后：老 bot 不是它的', !store.get(fresh, 'old').here);

// 只有一台
let solo = tmp('solo');
oldBot(solo, 'mine', { workdir: wB, allow: [xB] });
on(B, false);
ok('单机没同步、还没登记：能跑', store.get(solo, 'mine').here);
register(solo, B);
ok('单机没同步：能跑，路径不变', store.get(solo, 'mine').here && store.get(solo, 'mine').workdir === wB);
register(solo, { id: 'deadbeef', name: 'Laptop' });
ok('单机没同步、重装留下旧登记：仍能跑', store.get(solo, 'mine').here);
on(B, true);
ok('别人的 Mass 开同步、两条登记都不叫 Mass-PC：不认', !store.get(solo, 'mine').here);
ok('这时显示另一台电脑', store.get(solo, 'mine').deviceName === '另一台电脑');
fs.rmSync(path.join(solo, 'devices', 'deadbeef.json'));
ok('开了同步但只登记这一台：能跑', store.get(solo, 'mine').here);

// Mass-PC 自己，登记表里还有别的设备、还有同名的开发版
register(d, { id: 'devdev00', name: 'Mass-PC' });
on(A);
ok('登记表里还有同名开发版：Mass-PC 照常', store.get(d, 'old').here);
fs.rmSync(path.join(d, 'devices', 'devdev00.json'));

// ---- 两个 deviceId 读出不同 workdir；非本机可保存
on(A);
let nb = store.create(d, input({ name: '新的', rules: '', model: 'ocgo/x' }, { workdir: wA, allow: [xA] }));
ok('新建默认绑创建的那台', read(path.join(nb.dir, 'place.json')).device === A.id && nb.here);
ok('Mass-PC 新建：路径还在 bot.json', read(path.join(nb.dir, 'bot.json')).workdir === wA);
ok('明确绑本机：定时直接跑，不抢单', place.scheduleMode(d, nb.id, true) === 'direct');
on(B);
let bb = store.create(d, input({ name: '笔记本的', rules: '', model: 'ocgo/x' }, { workdir: wB, allow: [xB] }));
ok('第二台新建绑第二台', bb.here && bb.device === B.id && bb.workdir === wB);
ok('第二台新建：路径在 at/<本机>，bot.json 里不放', read(path.join(bb.dir, 'at', `${B.id}.json`)).workdir === wB && read(path.join(bb.dir, 'bot.json')).workdir === '');
ok('第二台读自己的 bot', store.get(d, bb.id).workdir === wB);
on(A);
ok('Mass-PC 读第二台的 bot：不在本机、不拿那台路径', !store.get(d, bb.id).here && store.get(d, bb.id).workdir === bb.dir);
ok('绑别台的定时跳过', place.scheduleMode(d, bb.id, true) === 'skip' && place.scheduleMode(d, bb.id, false) === 'skip');
let err = errOf(() => store.update(d, bb.id, input(bb, { rules: '改了职责', workdir: ghost, allow: [ghost] })));
ok('非本机可保存（工作目录在这台不存在）', err === '' && store.get(d, bb.id).duty === '改了职责');
ok('非本机保存不改那台的路径', read(path.join(bb.dir, 'at', `${B.id}.json`)).workdir === wB && !fs.existsSync(path.join(bb.dir, 'at', `${A.id}.json`)));
ok('非本机保存不往 bot.json 塞路径', read(path.join(bb.dir, 'bot.json')).workdir === '' && read(path.join(bb.dir, 'bot.json')).allow.length === 0);
ok('绑定不会被 update 抹掉', read(path.join(bb.dir, 'place.json')).device === B.id);
ok('本机 bot 的工作目录仍然要在', /工作目录不在/.test(errOf(() => store.update(d, nb.id, input(nb, { workdir: ghost })))));
ok('新建直接绑别台：不查路径、不写路径', (() => {
  const x = store.create(d, input({ name: '远的', rules: '', model: 'ocgo/x' }, { workdir: ghost, device: B.id }));
  return !x.here && x.device === B.id && !fs.existsSync(path.join(x.dir, 'at')) && read(path.join(x.dir, 'bot.json')).workdir === '';
})());

// 老 bot 改绑到第二台，再在第二台填路径
store.update(d, 'old', input(store.get(d, 'old'), { device: B.id, workdir: wA, allow: [xA] }));
ok('改绑到别台后本机不能跑', !store.get(d, 'old').here);
ok('改绑不动 Mass-PC 的老路径', read(botFile).workdir === wA && read(botFile).allow.join() === xA);
on(B);
ok('改绑后第二台还没填：自己的目录，没有 Mass-PC 的 allow', store.get(d, 'old').here && store.get(d, 'old').workdir === path.join(d, 'bots', 'old') && store.get(d, 'old').allow.length === 0);
store.update(d, 'old', input(store.get(d, 'old'), { workdir: wB }));
ok('第二台读到第二台的 workdir', store.get(d, 'old').workdir === wB);
on(A);
ok('同一个 bot，Mass-PC 读到 Mass-PC 的 workdir', store.get(d, 'old').workdir === wA);
store.update(d, 'old', input(store.get(d, 'old'), { device: A.id, workdir: wA, allow: [xA] }));
ok('改回 Mass-PC', store.get(d, 'old').here && store.get(d, 'old').workdir === wA);

// 绑的那台不在登记表里了
json(path.join(d, 'bots', 'old', 'place.json'), { device: 'gone0000', name: '旧笔记本' });
bot = store.get(d, 'old');
ok('绑到已不在的设备：不能跑、显示记下的名字', !bot.here && bot.deviceName === '旧笔记本');
ok('这时不带 device 也能改别的字段', errOf(() => store.update(d, 'old', input(bot, { rules: 'x' }))) === '');
ok('不能新绑到没登记的设备', /没有这台电脑/.test(errOf(() => store.update(d, 'old', input(bot, { device: 'nope' })))));
ok('能改回本机', errOf(() => store.update(d, 'old', input(bot, { device: A.id, workdir: wA, allow: [xA] }))) === '' && store.get(d, 'old').here);
fs.writeFileSync(path.join(d, 'bots', 'old', 'place.json'), '{ 坏的');
ok('place.json 读不懂：不跑', !store.get(d, 'old').here);
fs.rmSync(path.join(d, 'bots', 'old', 'place.json'));

// ---- allowFolder 不串
on(A);
store.allowFolder(d, 'old', ghost + '-a');
ok('Mass-PC allowFolder 老 bot：照旧写 bot.json', read(botFile).allow.join() === [xA, ghost + '-a'].join());
on(B);
ok('第二台不能给 Mass-PC 的 bot 放行文件夹', errOf(() => store.allowFolder(d, 'old', xB)) === 'old 在 Mass-PC 上' && !read(botFile).allow.includes(xB));
store.allowFolder(d, bb.id, ghost + '-b');
ok('第二台 allowFolder 写 at/<第二台>，workdir 不丢', read(path.join(bb.dir, 'at', `${B.id}.json`)).allow.join() === [xB, ghost + '-b'].join() && read(path.join(bb.dir, 'at', `${B.id}.json`)).workdir === wB);
ok('第二台 allowFolder 不碰 bot.json', read(path.join(bb.dir, 'bot.json')).allow.length === 0);
store.update(d, bb.id, input(store.get(d, bb.id), { device: A.id }));
on(A);
store.update(d, bb.id, input(store.get(d, bb.id)));
ok('改绑到 Mass-PC 后读不到第二台放行过的文件夹', !store.get(d, bb.id).roots.some(r => r === xB || r === ghost + '-b'));
store.allowFolder(d, bb.id, xA);
ok('两台各自的 allow 互不影响', read(path.join(bb.dir, 'at', `${B.id}.json`)).allow.join() === [xB, ghost + '-b'].join() && store.get(d, bb.id).allow.join() === xA);

// ---- 项目目录按设备
function projectTests() {
  const p0 = tmp('proj');
  register(p0, A); register(p0, B);
  const a = { id: 'p-early', name: '游戏', dirs: [wA], scope: null, createdAt: '2026-11-01T00:00:00.000Z' };
  const dup = { id: 'p-late', name: '游戏', dirs: [xA], scope: null, createdAt: '2026-12-01T00:00:00.000Z' };
  json(path.join(p0, 'projects.json'), [a, dup]);
  const get = () => projects.getProject(p0, '游戏');
  on(B);
  ok('第二台：老 dirs 不算它的', projects.localDirs(p0, get()).length === 0);
  ok('第二台：Mass-PC 的目录就算存在也不参与匹配', projects.match(p0, { dir: wA }) === null);
  projects.saveProject(p0, { id: 'p-early', name: '游戏', places: { [B.id]: [wB] } });
  ok('第二台填自己的目录', projects.localDirs(p0, get()).join() === wB);
  ok('填第二台的不动老 dirs（同名两条都在）', JSON.stringify(read(path.join(p0, 'projects.json')).map(x => x.dirs)) === JSON.stringify([[wA], [xA]]));
  ok('第二台按自己的目录匹配', projects.match(p0, { dir: path.join(wB, 'sub') })?.id === 'p-early');
  const tool = () => workops.make(p0).projects().find(x => x.name === '游戏').dirs.join();
  ok('第二台 projects 工具只给第二台的目录', tool() === wB);
  on(A);
  ok('Mass-PC：目录是老 dirs（两条并起来）', projects.localDirs(p0, get()).join() === [wA, xA].join());
  ok('Mass-PC：第二台的目录不参与匹配', projects.match(p0, { dir: wB }) === null);
  ok('Mass-PC projects 工具只给 Mass-PC 的目录', tool() === [wA, xA].join());
  projects.saveProject(p0, { id: 'p-early', name: '游戏', places: { [A.id]: [wA] } });
  on(B);
  ok('改 Mass-PC 的目录不影响第二台', projects.localDirs(p0, get()).join() === wB);
  on(A);
  projects.saveProject(p0, { id: 'p-early', name: '游戏', places: { [B.id]: [ghost] } });
  ok('在 Mass-PC 上填第二台的目录', projects.localDirs(p0, get()).join() === wA);
  const rows = projects.projectList(p0).find(x => x.name === '游戏').places;
  ok('项目页每台一行', JSON.stringify(rows.map(r => [r.id, r.here, r.dirs])) === JSON.stringify([[A.id, true, [wA]], [B.id, false, [ghost]]]));
  projects.saveProject(p0, { id: 'p-early', name: '游戏', places: {} });
  ok('只改名字/范围（places 空）两台目录都不动', projects.localDirs(p0, get()).join() === wA && read(path.join(p0, 'projects-at', `${B.id}.json`))['p-early'].join() === ghost);

  // 旧版保存项目：整条重写成 { id, name, dirs, scope, createdAt }
  const file = path.join(p0, 'projects.json');
  json(file, read(file).map(x => ({ id: x.id, name: '游戏改名', dirs: x.dirs, scope: x.scope, createdAt: x.createdAt })));
  on(B);
  ok('旧版保存、改名后第二台的目录还在', projects.localDirs(p0, projects.getProject(p0, '游戏改名')).join() === ghost);

  // 同名去重：目录记在后来变成 alias 的编号名下
  const p1 = tmp('proj2');
  register(p1, A); register(p1, B);
  json(path.join(p1, 'projects.json'), [dup]);
  projects.saveProject(p1, { id: 'p-late', name: '游戏', places: { [B.id]: [wB] } });
  json(path.join(p1, 'projects.json'), [dup, a]);
  ok('同名合并后目录从旧编号名下读得到', projects.localDirs(p1, projects.getProject(p1, '游戏')).join() === wB);
  projects.saveProject(p1, { id: 'p-early', name: '游戏', places: { [B.id]: [xB] } });
  ok('再保存归到现用编号，旧编号那条清掉', JSON.stringify(read(path.join(p1, 'projects-at', `${B.id}.json`))) === JSON.stringify({ 'p-early': [xB] }));
  const base = { p: [wB] };
  ok('同步合并：两边各填一个项目的目录都留着', JSON.stringify(mergeJson(base, { ...base, q: [xB] }, { ...base, r: [xA] })) === JSON.stringify({ p: [wB], q: [xB], r: [xA] }));
}
projectTests();

// ---- 设备表同名旧编号只留最近报到那条；开发版不登记设备
function deviceListTests() {
  const dd = tmp('devlist');
  json(path.join(dd, 'devices', 'old11111.json'), { id: 'old11111', name: 'ZimaPC', lastSeen: '2026-12-18T10:00:00.000Z' });
  json(path.join(dd, 'devices', 'new22222.json'), { id: 'new22222', name: 'ZimaPC', lastSeen: '2026-12-19T10:00:00.000Z' });
  json(path.join(dd, 'devices', 'other333.json'), { id: 'other333', name: 'Mass-PC', lastSeen: '2026-12-18T10:00:00.000Z' });
  const list = typeof place.latestPerName === 'function' ? place.latestPerName(dd) : [];
  ok('设备表同名旧编号只留最近报到那条', list.length === 2 && list.some(d => d.id === 'new22222') && list.some(d => d.id === 'other333') && !list.some(d => d.id === 'old11111'));
  const reg = place.shouldRegister || (() => null);
  ok('开发版不往数据目录登记设备', reg({ packaged: false, devSync: undefined }) === false);
  ok('测同步的开发版照常登记设备', reg({ packaged: false, devSync: '1' }) === true && reg({ packaged: true }) === true);

  // 旧编号不能再被新绑定、新保存；已按 id 绑的仍能读出归属
  place.setup({ id: 'new22222', name: 'ZimaPC', sync: () => true });
  ok('旧同名编号不能作为新绑定目标', /没有这台电脑/.test(errOf(() => place.checkTarget(dd, 'old11111'))));
  ok('最新同名的编号可以绑定', errOf(() => place.checkTarget(dd, 'new22222')) === '');
  json(path.join(dd, 'bots', 'legacy', 'place.json'), { device: 'old11111', name: 'ZimaPC' });
  ok('已绑旧编号的 bot 仍按 id 读到归属', place.of(dd, 'legacy').device === 'old11111' && place.of(dd, 'legacy').name === 'ZimaPC');
  const proj = projects.saveProject(dd, { name: '回归项目', dirs: [], places: {} });
  const rows = projects.projectList(dd).find(x => x.id === proj.id).places;
  ok('项目页同名旧编号不单独成行', rows.filter(r => r.name === 'ZimaPC').length === 1 && rows.some(r => r.id === 'new22222') && !rows.some(r => r.id === 'old11111'));
  ok('保存项目不能写到同名旧编号', /没有这台电脑/.test(errOf(() => projects.saveProject(dd, { id: proj.id, name: '回归项目', places: { old11111: [ghost] } }))));
}
deviceListTests();

// ---- 派活拒绝：原文、没建运行、事里没留记录
async function dispatchTests() {
  const dd = tmp('dispatch');
  register(dd, A); register(dd, B);
  json(path.join(dd, 'projects.json'), [{ id: 'p1', name: '游戏', dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' }]);
  oldBot(dd, 'lead', { name: '主管' });
  oldBot(dd, 'far', { name: '远程' });
  json(path.join(dd, 'bots', 'far', 'place.json'), { device: B.id, name: B.name });
  oldBot(dd, 'near', { name: '近处' });
  const w = projects.start(dd, 'p1', { title: '一件事', by: '你' });
  const ref = { project: 'p1', id: w.id };
  on(A);
  const ran = [], logged = [], checked = [];
  const ctl = require('../src/delegation.js').make({
    store, dataDir: () => dd, active: new Map(),
    needRun: b => checked.push(b.name),
    execRun: async (b, run) => { ran.push(b.name); return { ...run, status: 'done', text: '好' }; },
    workRef: () => ref,
    logWork: (work, event, waiting) => { logged.push(event); projects.log(dd, work.project, work.id, event, { waiting }); },
    firstLineOf: t => t, usageLine: () => '',
  });
  const lead = store.get(dd, 'lead');
  const parent = { bot: lead, run: { id: 'r-parent', work: ref }, kids: new Set(), stopped: false };
  ctl.running.set('r-parent', parent);
  const msg = await ctl.delegate(lead, '远程', '读一个文件', 0, parent, w.id).then(() => '没报错', e => e.message);
  ok('delegate 拒绝的原文', msg === '远程 在 Laptop 上，跨设备派活还没做好');
  ok('delegate 拒绝：没建运行', ran.length === 0 && checked.length === 0 && store.runs(store.get(dd, 'far')).length === 0 && ctl.running.size === 1);
  ok('delegate 拒绝：事里没有派活记录、waiting 没变', logged.length === 0 && projects.find(dd, w.id).work.events.length === 1 && projects.find(dd, w.id).work.waiting === '');
  ok('delegate 拒绝：父活没记子活', !parent.run.children && parent.kids.size === 0);
  const good = await ctl.delegate(lead, '近处', '读一个文件', 0, parent, w.id);
  ok('对照：本机的同事照常派', /「近处」的回复/.test(good) && ran.join() === '近处');
  ok('task_send 用的同一条检查：原文', errOf(() => place.needDispatchable(dd, store.get(dd, 'far'))) === '远程 在 Laptop 上，跨设备派活还没做好');
  ok('绑本机的不拦', errOf(() => place.needDispatchable(dd, store.get(dd, 'near'))) === '');
}

dispatchTests()
  .catch(e => { console.error(e); fail++; })
  .finally(() => {
    place.setup(null);
    for (const t of temps) fs.rmSync(t, { recursive: true, force: true });
    console.log(fail ? `${fail} failed` : 'all passed');
    process.exit(fail ? 1 : 0);
  });
