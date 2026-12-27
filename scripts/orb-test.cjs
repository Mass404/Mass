// 桌面上的球：位置收回屏幕里、剪成圆、冒一句几秒收、关掉会回来；八类各列什么、数对不对、按钮按到哪。node scripts/orb-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { make, circle, layout, fit, snap, SIZE, BALL, HALO, OUT, BIG } = require('../src/orb/window');
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---- 位置和形状
const area = { x: 0, y: 0, width: 1707, height: 1019 };
{
  const mid = layout({ x: 800, y: 500 }, area), edge = layout({ x: 9999, y: 9999 }, area), left = layout({ x: -1500, y: 20 }, { x: -1920, y: 0, width: 1920, height: 1040 });
  ok('在中间：球画在窗口正中', mid.at.x === SIZE / 2 && mid.at.y === SIZE / 2);
  ok('拖出屏幕：球收回来，窗口整个在屏幕里', edge.ball.x + BALL <= 1707 && edge.ball.y + BALL <= 1019 && edge.win.x + SIZE === 1707 + OUT && edge.win.y + SIZE === 1019 + OUT);
  ok('球在窗口里的位置和屏幕上的对得上', [mid, edge, left].every(l => Math.abs(l.win.x + l.at.x - l.ball.x) < 1 && Math.abs(l.win.y + l.at.y - l.ball.y) < 1));
  ok('左边那块屏也行', left.win.x >= -1920 - OUT && left.win.x + SIZE <= OUT);
  const S = Math.round(SIZE * BIG), big = layout({ x: 9999, y: 9999 }, area, BIG, 1.5), r = 270 * BIG;
  ok('放大以后：点开的圆还是整个在屏幕里', big.size === S && big.win.x + S / 2 + r <= 1707 && big.win.y + S / 2 + r <= 1019 && fit(area) === BIG);
  ok('小屏幕：缩到放得下', fit({ width: 1366, height: 728 }) * 540 < 728 && fit({ width: 1024, height: 560 }) < 1.01);
  ok('窗口落在整数个屏幕像素上', [1.25, 1.5, 1.75].every(k => [401, 402, 403, 404].every(v => Math.abs(snap(v, k) * k % 1) < .001 && v - snap(v, k) < 4)) && big.win.x * 1.5 % 1 === 0);
  const c = circle(290, 290, 56), has = (x, y) => c.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  ok('剪成圆：里面有、角上没有', has(290, 290) && has(240, 290) && has(290, 340) && !has(245, 245) && !has(290, 350));
  ok('剪在窗口外的不要', circle(10, 10, 56).every(r => r.x >= 0 && r.y >= 0 && r.x + r.width <= SIZE && r.y + r.height <= SIZE));
}

// ---- 看桌面的那一段：画面只进显卡
{
  const src = fs.readFileSync(path.join(__dirname, '../src/orb/behind.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../src/orb/hole.js'), 'utf8');
  ok('后面的桌面：不存、不传、不交给别处', !/fetch\(|XMLHttp|WebSocket|toDataURL|toBlob|localStorage|indexedDB|MediaRecorder|window\.mass|api\./.test(src));
}

// ---- 窗口那一头：假的 electron
function fake() {
  const wins = [], E = { idle: 0, wins, hand: { x: 100, y: 100 }, asked: 0, power: {}, displays: [{ id: 7, bounds: { x: 0, y: 0 }, size: { width: 1707, height: 1067 }, workArea: area }] };
  class W {
    constructor(o) { this.o = o; this.b = { x: 0, y: 0 }; this.on_ = {}; this.sent = []; this.dead = false; wins.push(this); this.webContents = { send: (c, d) => this.sent.push([c, d]), on: () => {} }; }
    loadFile() {} on(e, f) { this.on_[e] = f; } once(e, f) { this.on_[e] = f; } setBounds(b) { this.b = b; } getBounds() { return this.b; } setShape(s) { this.shape = s; } showInactive() { this.shown = true; } show() { this.shown = true; } hide() { this.shown = false; } focus() {} reload() {} setIgnoreMouseEvents(v) { this.through = v; } setContentProtection(v) { this.unseen = v; } isDestroyed() { return this.dead; } destroy() { this.dead = true; this.on_.closed?.(); }
  }
  Object.assign(E, { BrowserWindow: W, screen: { getPrimaryDisplay: () => E.displays[0], getDisplayNearestPoint: p => E.displays.find(d => p.x < d.bounds.x + d.size.width) || E.displays.at(-1), getAllDisplays: () => E.displays, getCursorScreenPoint: () => E.hand, on() {}, removeListener() {} }, desktopCapturer: { getSources: async () => { E.asked++; return E.displays.map((d, i) => ({ id: `screen:${i}:0`, display_id: String(d.id) })); } }, Menu: { buildFromTemplate: t => ({ popup: () => { E.menu = t; } }) }, powerMonitor: { getSystemIdleTime: () => E.idle, on(e, f) { E.power[e] = f; }, removeListener(e) { delete E.power[e]; } } });
  return E;
}
async function windowSide() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'orb-')), 'orb.json'), E = fake(), big = [], log = [];
  const o = make({ preload: 'x', file, onBig: a => big.push(a), menu: () => [{ label: '退出' }], electron: E, log: m => log.push(m) });
  o.start(); let w = E.wins[0]; w.on_['ready-to-show']();
  ok('不抢焦点地摆出来，不占任务栏', w.shown && w.o.skipTaskbar && w.o.alwaysOnTop && w.shape.length > 0);
  // 它是桌面上的黑洞：后面的桌面要看得见，自己不能被看见；弯的那一圈不挡鼠标
  const mid = { x: w.b.x + w.sent.find(m => m[1].type === 'place')[1].at.x, y: w.b.y + w.sent.find(m => m[1].type === 'place')[1].at.y }, told = t => w.sent.filter(m => m[1].type === t).map(m => m[1]);
  ok('小的时候自己不进截屏', w.unseen === true); ok('手不在球上：整个窗口点得穿', w.through === true);
  E.hand = { x: mid.x + 10, y: mid.y }; await wait(200); ok('手到球上：接得住', w.through === false); ok('手在旁边：告诉页面在哪', told('hand').at(-1)?.at?.x === mid.x + 10);
  E.hand = { x: mid.x - 70, y: mid.y }; await wait(200); ok('手在折弯的那一圈上：点到的是后面的东西', w.through === true); E.hand = { x: 100, y: 100 }; await wait(200); ok('手走远了：也说一声', told('hand').at(-1)?.at === null);
  E.hand = { x: 300, y: 300 }; o.act('trail'); E.hand = { x: 340, y: 300 }; const way = o.act('trail'); ok('鼠标走过的地方报得出来，最后一个是现在', way.at(-1).x === 340 && way.some(p => p.x === 300) && way.length <= 18, JSON.stringify(way));
  await wait(620); ok('半秒以前的不再算', o.act('trail').every(p => p.x === 340)); E.hand = { x: 100, y: 100 };
  ok('只有一块屏：不用问系统（问一次要卡两三秒）', await o.act('look') === 'screen:0:0' && E.asked === 0);
  E.displays.push({ id: 9, bounds: { x: 1707, y: 0 }, size: { width: 1920, height: 1080 }, workArea: { x: 1707, y: 0, width: 1920, height: 1040 } }); ok('两块屏：看球在的那块，只问一次', await o.act('look') === 'screen:0:0' && await o.act('look') === 'screen:0:0' && E.asked === 1); E.displays.pop();
  E.power['lock-screen'](); E.power['unlock-screen'](); ok('锁屏就不看了，解锁再看', told('lock').map(x => x.on).join() === 'true,false');
  o.act('drag', { x: -400, y: -300 }); o.act('drop'); const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok('拖完记住位置', p.x === area.width - (BALL + HALO) * BIG - 400 && p.y === area.height - 90 - 300, JSON.stringify(p));
  const small = w.shape.length; o.act('open'); ok('张开：先不剪，长完再剪成圆', w.shape.length === 0 && o.isOpen()); ok('张开的时候整个窗口都接鼠标', w.through === false); o.act('opened'); ok('张开后剪成大圆', w.shape.length > small * 3); ok('张开以后可以截图', w.unseen === false);
  ok('开着的时候有事：不冒，页面自己提一句', o.say('小桔', '做完了') && !w.shape.some(r => r.height > 2)); o.act('close'); o.act('closed'); ok('收回来又只剩小球', w.shape.length === small && !o.isOpen()); ok('收回来又不进截屏、又点得穿', w.unseen === true && w.through === true);
  let clicked = 0; o.say('到点了', '交表', () => clicked++); o.act('bubble', { x: 40, y: 200, width: 220, height: 60 });
  ok('冒一句：那块也点得到', w.shape.some(r => r.width === 220 && r.height === 60)); ok('有专门去处的：点了去那里，不张开', o.act('tap') === false && clicked === 1 && w.shape.length === small);
  o.say('小桔', '做完了'); ok('没有去处的：点了张开', o.act('tap') === true);
  ok('没在冒的时候画不出那块', (o.act('bubble', { x: 0, y: 0, width: 500, height: 500 }), w.shape.length === small));
  o.act('menu'); ok('右键出菜单', E.menu[0].label === '退出'); o.act('big', { page: 'settings' }); o.act('big', {}); ok('去大窗口：带去处的和不带的', big[0].page === 'settings' && big[1] === null);
  ok('乱叫的不理', (() => { try { o.act('constructor'); return false; } catch { return true; } })());
  o.hide(); ok('藏起来以后不冒，交回系统通知', !o.say('小桔', '做完了') && !w.shown); o.pop(); ok('托盘再叫：出来并张开', w.shown && w.sent.at(-1)[1].type === 'pop');
  w.destroy(); await wait(650); ok('被关掉（Alt+F4）：自己摆回来', E.wins.length === 2 && !E.wins[1].dead); w = E.wins[1]; o.stop(); await wait(650); ok('设置里关掉：不再回来', E.wins.length === 2 && w.dead && !Object.keys(E.power).length);
}

// ---- 八类里各是什么
function page(over = {}) {
  const calls = [], said = [], opened = [], t = Date.now(), iso = m => new Date(t - m * 60e3).toISOString();
  const w = (id, title, waiting, s, m = 5, more = {}) => ({ projectId: 'p1', projectName: 'Mass', id, title, waiting, lastEventAt: iso(m), idle: false, s, ...more });
  const data = {
    now: { open: [w('w1', '等你看的', '你', { state: 'check', who: '小桔', n: 1, of: 1 }), w('w2', '正在做的', '', { state: 'doing', who: '小桔', key: 'r2', text: '改列表', n: 2, of: 3, usual: { lo: 5 * 60e3, hi: 9 * 60e3, late: 12 * 60e3 } }), w('w3', '问你的', '你', { state: 'ask', who: '主管', n: 1, of: 1 }), w('w4', '放着的', '你', { state: 'todo' }, 9000, { idle: true }), w('w5', '步骤都过了', '你', null)], loose: [{ id: 'r9', botId: 'b1', botName: '小桔', title: '零活', startedAt: iso(3) }], stops: [{ id: 'r2', botId: 'b1', botName: '小桔', work: 'w2', startedAt: iso(4) }], away: [{ id: 'j1', bot: '主管', state: 'running', at: iso(2), title: 'x' }], busy: { b1: '改列表' } },
    inbox: [{ id: 'r3', botId: 'b2', botName: '主管', status: 'ask', question: '用哪个？', options: ['甲', { label: '乙' }], work: { id: 'w3', title: '问你的', projectName: 'Mass' }, updatedAt: iso(1) }, { id: 'r4', botId: 'b1', botName: '小桔', status: 'done', seen: true, updatedAt: iso(1) }, { id: 'r5', botId: 'b1', botName: '小桔', status: 'done', via: 'x', seen: true, updatedAt: iso(1) }, { id: 'm1', type: 'brain', title: '经验', question: '一条经验', text: '**一条经验**\n\n细节', updatedAt: iso(9) }],
    calendar: { date: '2026-12-25', items: [{ id: 'c2', date: '2027-01-08', title: '晚的', state: 'open' }, { id: 'c1', date: '2026-12-26', time: '20:00', title: '早的', state: 'open' }, { id: 'c0', date: '2026-12-26', title: '办完的', state: 'done' }], posts: [] },
    projects: [{ id: 'p1', name: 'Mass', open: 3 }, { id: 'p2', name: '零活', room: 'intern' }], team: { bots: [{ id: 'b1', name: '小桔', model: 'ocgo/x', look: 0, here: true }, { id: 'b2', name: '主管', model: 'ocgo/x', look: 3, here: true, lead: true }], quota: {} },
    view: { left: 5, due: [], kinds: [{ id: 'k1', game: '1', gameName: '甲游', edition: '正式版', color: '黄', left: 5, total: 9 }, { id: 'k2', game: '1', gameName: '甲游', edition: '正式版', color: '红', left: 3, total: 3 }], advice: [{ id: 'a1', status: '等你定', title: '报名', why: '有用', by: '主管' }, { id: 'a2', status: '做', title: '旧的' }] }, ...over,
  };
  const reply = { release: (op, a) => (op === 'view' ? data.view : op === 'give' && a.to === '老王' && !a.again ? new Error('老王 在 2026-12-01 已经拿过 1 个《甲游》正式版了。确定要再发，就说明再发一次') : op === 'codes' ? ['AAAAA'] : 'g1'), work: () => ({ v: { now: { id: 's1', who: '小桔', state: 'check', out: '改好了' } }, events: [] }), runTrace: () => ({ steps: [{ text: '看文件 a' }, { text: '改文件 b' }] }) };
  const mass = new Proxy({}, { get: (_t, k) => async (...a) => { calls.push([k, ...a]); const v = reply[k] ? reply[k](...a) : data[k]; return v instanceof Error ? { ok: false, error: v.message } : { ok: true, value: v ?? true }; } }), clip = [];
  const box = { window: { mass }, navigator: { clipboard: { writeText: async x => { clip.push(x); } } }, console, Date, Math, JSON, Map, Set, Promise, Object, String, Number, Error };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/orb/cats.js'), 'utf8'), box);
  return { o: box.window.OrbCats({ refresh() {}, show() {}, big() {}, toast: x => said.push(x), open: x => opened.push(x), swap: x => opened.push(x) }), calls, said, opened, clip, data };
}
async function cats() {
  const x = page(), { o } = x; await o.team(); await o.full(); const of = k => o.CATS.find(c => c.key === k), items = of('now').items();
  ok('球上的数：同一件不数两遍，放着的、看过的不算', o.count() === 3 && of('now').n() === 3, String(o.count()));
  ok('现在：问你的最前，等你的、在做的、零活依次', items.map(i => i.id).join() === 'r:r3,w:w1,w:w5,w:w2,d:r9', items.map(i => i.id).join());
  ok('绕着转的：这台在忙的和另一台在跑的', o.working().join() === '0,3');
  const [ask, check, over, doing] = items; await over.acts[0].fn(); ok('每一步都过了的：能整件收掉', over.state === '都做完了' && over.acts[0].t === '收掉' && x.calls.some(c => c[0] === 'doneWork' && c[1] === 'p1' && c[2] === 'w5')); await ask.acts[1].fn(); ok('问你的：选项一点就答', x.calls.some(c => c[0] === 'reply' && c[1] === 'b2' && c[2] === 'r3' && c[3] === '乙'));
  await check.acts[0].fn(); ok('没问题：点到那一步', x.calls.some(c => c[0] === 'stepPlan' && c[1] === 'w1' && c[2].op === 'ok' && c[2].ids[0] === 's1'));
  ok('在做的：做了多久、平常多久、第几步', doing.top.includes('做了 4 分钟') && doing.top.includes('平常 5～9 分钟') && doing.state === '2 / 3', JSON.stringify(doing.top)); await doing.load(doing); ok('在做的：现读最近一步', doing.more === '改文件 b');
  const live = await doing.go(); await live.send('字再大点'); ok('在做的：插话送到那次运行', x.calls.some(c => c[0] === 'sayTask' && c[1] === 'r2' && c[2] === '字再大点') && live.live()); x.data.now = { ...x.data.now, stops: [] }; await o.full(); ok('跑完了：认得出来', !live.live());
  const y = page(); y.data.now.stops[0].startedAt = new Date(Date.now() - 30 * 60e3).toISOString(); await y.o.team(); await y.o.full(); ok('在做的：比平常久了会说', y.o.CATS[0].items().find(i => i.id === 'w:w2').top.includes('比平常久'));
  const cal = of('cal').items(); ok('日历：早的在前，办完的不列，最后能记一条', cal.map(i => i.id).join() === 'c:c1,c:c2,c:+' && of('cal').n() === '明天');
  await cal[0].acts[0].fn(); ok('办完了：记到那一条', x.calls.some(c => c[0] === 'saveCalendar' && c[1].id === 'c1' && c[1].done === true));
  ok('日子的写法', o.when('1-8') === '2027-01-08' && o.when('12月26日') === '2026-12-26' && o.when('明天') === '2026-12-26' && o.when('2027/3/5') === '2027-03-05' && (() => { try { o.when('下周'); } catch (e) { return /日子/.test(e.message); } })());
  ok('项目：零活不列，代码仓库在最后', of('proj').items().map(i => i.id).join() === 'p:p1,repos'); ok('发行：只列等你定的，数对', of('rel').items().map(i => i.id).join() === 'a:a1,keys' && of('rel').n() === 1);
  const keys = of('rel').items()[1].level().source(); ok('激活码：红的不能给', keys[0].acts.length === 1 && keys[1].acts.length === 0); keys[0].acts[0].fn(); const f = x.opened.at(-1); ok('黄码写明不能卖', /不能卖/.test(f.sub));
  await f.submit({ to: '小李', note: '' }); ok('取出来：一次一个，进剪贴板', x.calls.some(c => c[0] === 'release' && c[1] === 'give' && c[2].count === 1 && c[2].to === '小李' && c[2].kind === 'k1') && x.clip.join() === 'AAAAA');
  const r = await f.submit({ to: '老王', note: '' }); ok('拿过的：先说一声，不直接再给', r === 'stay' && /已经拿过/.test(x.said.at(-1)) && x.opened.at(-1).done === '再给一个' && x.clip.length === 1);
  x.data.toolbox = { kinds: ['声音', '其他'], items: [{ id: 'i1', name: '音效库', kind: '声音', summary: '' }], plugins: [
    { id: 'motion', name: '动作制作', group: '画面', what: '做动作', how: '跑 motion.py', here: true, path: 'D:/x', own: { state: '好了' } }, { id: 'live2d', name: '立绘转 Live2D', group: '画面', what: '立绘会动', here: false, own: { state: '没装', setup: true } }] };
  const none = { bots: [], spare: [], elsewhere: [], can: ['文字'], state: '' };
  x.data.ais = new Error('读不出来'); await of('box').load(); ok('AI 读不出来：工具照样打得开', of('box').items().map(i => i.id).join() === 'k:plugins,k:声音');
  x.data.ais = { items: [{ ...none, id: 'ocgo', name: 'OpenCode Go', tone: 'ok', url: 'https://a.example/', bots: ['小桔'], quota: { tight: { label: '每周', left: 9 } } }, { ...none, id: 'codex', name: 'Codex', tone: 'off', state: '没登录', installed: true, loggedIn: false }, { ...none, id: 'claude', name: 'Claude Code', tone: 'off', state: '没装', elsewhere: ['那台'] }] };
  o.stale('ais'); await of('box').load(); const box = of('box').items(), ai = box[0].level().source(), shelf = box[1].level().source(); ok('工具：AI 和自己的插件排最前，没东西的类不列', box.map(i => i.id).join() === 'k:ais,k:plugins,k:声音' && box[0].tail === 1 && box[1].tail === 2, box.map(i => i.id).join());
  ok('AI：剩多少、谁在用；没登录的能登录；别的电脑有的说在哪', ai[0].big.n === 9 && ai[0].ring === 'low' && ai[0].more === '小桔' && ai[1].acts[0].t === '登录' && ai[2].state === '那台 能用' && ai.at(-1).text === '加一家');
  await ai[1].acts[0].fn(); ok('AI：点登录就去登', x.calls.some(c => c[0] === 'loginCodex'));
  const how = await shelf[0].go(); ok('插件：能用的打开文件夹，点进去看怎么用', shelf[0].acts.map(a => a.t).join() === '打开文件夹' && shelf[0].state === '' && /motion\.py/.test(how.text) && how.big.tab === 'plugins');
  await shelf[1].acts[0].fn(); ok('插件：没装的能装', shelf[1].state === '这台没装' && shelf[1].acts.map(a => a.t).join() === '安装' && x.calls.some(c => c[0] === 'toolbox' && c[1] === 'install' && c[2].id === 'live2d'));
  x.data.toolbox = { ...x.data.toolbox, plugins: [{ ...x.data.toolbox.plugins[1], own: { state: '没装', setup: true, job: { busy: true, step: '在下载' } } }] };
  const lv = box[1].level(); o.stale('toolbox'); ok('插件：报进度时列表不变空', lv.source().length === 2); await lv.load(); ok('插件：读到新的再换，显示在装', lv.source().length === 1 && lv.source()[0].state === '在装' && lv.source()[0].acts.length === 0);
  await x.opened.at(-1).submit({ to: '老王', note: '' }); ok('再点才给', x.clip.length === 2); ok('记忆：通过、不要', of('brain').n() === 1 && of('brain').items()[0].acts.length === 2);
}
/** 12-25 出过的两个：鼠标一放上去球就跑偏（scale 会把 transform 里的位移一起放大）；点球刚张开又被「点外面」收掉 */
function pageSide() {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'orb', f), 'utf8'), rules = [...read('page.css').matchAll(/(?:^|\n|\} )#ball \{([^}]*)\}/g)].map(m => m[1]).join(';');
  ok('球的位置用 translate，放大不会跑偏', /translate: calc/.test(rules) && !/transform:/.test(rules)); ok('点球、点那句话不算点外面', /closest\('#globe, #ball, #said'\)/.test(read('page.js')));
}
(async () => { pageSide(); await windowSide(); await cats(); console.log(fail ? `${fail} 个没过` : '全过'); process.exit(fail ? 1 : 0); })();
