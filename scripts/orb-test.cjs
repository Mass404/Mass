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
  {   // 录屏最费：人走开就停，回来再录
    let made = 0, stopped = 0, gone = 0; const w = { }, media = { getUserMedia: async () => { made++; return { getVideoTracks: () => [{ stop() { stopped++; } }], getTracks: () => [] }; } };
    new Function('window', 'navigator', 'performance', 'MediaStreamTrackProcessor', fs.readFileSync(path.join(__dirname, '../src/orb/behind.js'), 'utf8'))(w, { mediaDevices: media }, performance, class { constructor() { this.readable = { getReader: () => ({ read: () => new Promise(() => {}) }) }; } });
    const b = w.Behind({ ask: async () => 'screen:0:0', seen: async () => false, gone: () => gone++, busy() {} }), rest = () => new Promise(r => setTimeout(r, 20));
    b.on(); await rest(); ok('球出来：开始看后面', made === 1 && b.rate > 0); b.here(false); await rest(); ok('人走开：录屏整个停掉', stopped === 1 && gone === 1 && b.rate === 0); b.again(); await rest(); ok('没人的时候换屏：不重开', made === 1); b.here(true); await rest(); ok('人回来：接着看', made === 2 && b.rate > 0); b.off();
  }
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
  ok('冒一句：那块也点得到', w.shape.some(r => r.width === 220 && r.height === 60)); { const was = w.shape; o.act('bubble', { x: 700, y: 200, width: 900, height: 60 }); ok('靠边冒的一句：留的地方不超出窗口', w.shape.every(r => r.x + r.width <= w.b.width), JSON.stringify([w.b, w.shape.at(-1)])); o.act('bubble', { x: 40, y: 200, width: 220, height: 60 }); } ok('有专门去处的：点了去那里，不张开', o.act('tap') === false && clicked === 1 && w.shape.length === small);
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
    inbox: [{ id: 'r3', botId: 'b2', botName: '主管', status: 'ask', question: '用哪个？', options: ['甲', { label: '乙' }], work: { id: 'w3', title: '问你的', projectName: 'Mass' }, updatedAt: iso(1) }, { id: 'r4', botId: 'b1', botName: '小桔', status: 'done', seen: true, updatedAt: iso(1) }, { id: 'r5', botId: 'b1', botName: '小桔', status: 'done', via: 'x', seen: true, updatedAt: iso(1) }],
    calendar: { date: '2026-12-25', items: [{ id: 'c2', date: '2027-01-08', title: '晚的', state: 'open' }, { id: 'c1', date: '2026-12-26', time: '20:00', title: '早的', state: 'open' }, { id: 'c0', date: '2026-12-26', title: '办完的', state: 'done' }], posts: [] },
    projects: [{ id: 'p1', name: 'Mass', open: 3 }, { id: 'p2', name: '零活', room: 'intern' }], team: { bots: [{ id: 'b1', name: '小桔', model: 'ocgo/x', look: 0, here: true }, { id: 'b2', name: '主管', model: 'ocgo/x', look: 3, here: true, lead: true }], quota: {} }, cards: [],
    view: { left: 5, due: [], kinds: [{ id: 'k1', game: '1', gameName: '甲游', edition: '正式版', color: '黄', left: 5, total: 9 }, { id: 'k2', game: '1', gameName: '甲游', edition: '正式版', color: '红', left: 3, total: 3 }], advice: [{ id: 'a1', status: '等你定', title: '报名', why: '有用', by: '主管' }, { id: 'a2', status: '做', title: '旧的' }] }, ...over,
  };
  const reply = { release: (op, a) => (op === 'view' ? data.view : op === 'give' && a.to === '老王' && !a.again ? new Error('老王 在 2026-12-01 已经拿过 1 个《甲游》正式版了。确定要再发，就说明再发一次') : op === 'codes' ? ['AAAAA'] : 'g1'), work: () => ({ v: { now: { id: 's1', who: '小桔', state: 'check', out: '改好了' } }, events: [] }), runTrace: () => ({ steps: [{ text: '看文件 a' }, { text: '改文件 b' }] }) };
  const mass = new Proxy({}, { get: (_t, k) => async (...a) => { calls.push([k, ...a]); const v = reply[k] ? reply[k](...a) : data[k]; return v instanceof Error ? { ok: false, error: v.message } : { ok: true, value: v ?? true }; } }), clip = [];
  const box = { window: { mass }, navigator: { clipboard: { writeText: async x => { clip.push(x); } } }, console, Date, Math, JSON, Map, Set, Promise, Object, String, Number, Error };
  for (const f of ['talk', 'cats']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, `../src/orb/${f}.js`), 'utf8'), box);
  return { o: box.window.OrbCats({ refresh() {}, show() {}, shut() {}, big() {}, toast: x => said.push(x), open: x => opened.push(x), swap: x => opened.push(x) }), calls, said, opened, clip, data };
}
async function cats() {
  const x = page(), { o } = x; await o.team(); await o.full(); const of = k => o.CATS.find(c => c.key === k), items = of('now').items();
  ok('球上的数：同一件不数两遍，放着的、看过的不算', o.count() === 3 && of('now').n() === 3, String(o.count()));
  ok('现在：问你的最前，等你的、在做的、零活依次', items.map(i => i.id).join() === 'r:r3,w:w1,w:w5,w:w2,d:r9', items.map(i => i.id).join());
  ok('绕着转的：这台在忙的和另一台在跑的', o.working().join() === '0,3');
  const [ask, check, over, doing] = items; await over.acts[0].fn(); ok('每一步都过了的：能整件收掉', over.state === '都做完了' && over.acts[0].t === '收掉' && x.calls.some(c => c[0] === 'doneWork' && c[1] === 'p1' && c[2] === 'w5')); await ask.acts[1].fn(); ok('问你的：选项一点就答', x.calls.some(c => c[0] === 'reply' && c[1] === 'b2' && c[2] === 'r3' && c[3] === '乙'));
  { const y = page(); y.data.workLeft = { piece: true, left: ['小红书'] }; await y.o.team(); await y.o.full(); await y.o.CATS[0].items().find(i => i.id === 'w:w5').acts[0].fn(); ok('收掉时还有平台没发：说出是哪个，不多问一次', y.said.at(-1) === '收掉了。还没标已发布：小红书' && y.calls.some(c => c[0] === 'doneWork'), y.said.at(-1)); }
  await check.acts[0].fn(); ok('没问题：点到那一步', x.calls.some(c => c[0] === 'stepPlan' && c[1] === 'w1' && c[2].op === 'ok' && c[2].ids[0] === 's1'));
  ok('在做的：做了多久、平常多久、第几步', doing.top.includes('做了 4 分钟') && doing.top.includes('平常 5～9 分钟') && doing.state === '2 / 3', JSON.stringify(doing.top)); await doing.load(doing); ok('在做的：现读最近一步', doing.more === '改文件 b');
  const live = await doing.go(); await live.send('字再大点'); ok('在做的：插话送到那次运行', x.calls.some(c => c[0] === 'sayTask' && c[1] === 'r2' && c[2] === '字再大点') && live.live()); x.data.now = { ...x.data.now, stops: [] }; await o.full(); ok('跑完了：认得出来', !live.live());
  const y = page(); y.data.now.stops[0].startedAt = new Date(Date.now() - 30 * 60e3).toISOString(); await y.o.team(); await y.o.full(); ok('在做的：比平常久了会说', y.o.CATS[0].items().find(i => i.id === 'w:w2').top.includes('比平常久'));
  const cal = of('cal').items(); ok('日历：早的在前，办完的不列，最后能记一条', cal.map(i => i.id).join() === 'c:rt,c:c1,c:c2,c:+' && cal.find(i => i.start).id === 'c:c1' && of('cal').n() === '明天');
  await cal[1].acts[0].fn(); ok('办完了：记到那一条', x.calls.some(c => c[0] === 'saveCalendar' && c[1].id === 'c1' && c[1].done === true));
  ok('日子的写法', o.when('1-8') === '2027-01-08' && o.when('12月26日') === '2026-12-26' && o.when('明天') === '2026-12-26' && o.when('2027/3/5') === '2027-03-05' && (() => { try { o.when('下周'); } catch (e) { return /日子/.test(e.message); } })());
  ok('项目：零活不列，代码仓库在最后', of('proj').items().map(i => i.id).join() === 'p:p1,repos'); ok('发行：只列等你定的，数对', of('rel').items().map(i => i.id).join() === 'a:a1,keys' && of('rel').n() === 1);
  const keys = of('rel').items()[1].level().source(); ok('激活码：红的不能给', keys[0].acts.length === 1 && keys[1].acts.length === 0); keys[0].acts[0].fn(); const f = x.opened.at(-1); ok('黄码写明不能卖', /不能卖/.test(f.sub));
  await f.submit({ to: '小李', note: '' }); ok('取出来：一次一个，进剪贴板', x.calls.some(c => c[0] === 'release' && c[1] === 'give' && c[2].count === 1 && c[2].to === '小李' && c[2].kind === 'k1') && x.clip.join() === 'AAAAA');
  const r = await f.submit({ to: '老王', note: '' }); ok('拿过的：先说一声，不直接再给', r === 'stay' && /已经拿过/.test(x.said.at(-1)) && x.opened.at(-1).done === '再给一个' && x.clip.length === 1);
  x.data.toolbox = { kinds: ['声音', '其他'], items: [{ id: 'i1', name: '音效库', kind: '声音', summary: '' }], plugins: [
    { id: 'motion', name: '动作制作', group: '画面', what: '做动作', how: '跑 motion.py', here: true, path: 'D:/x', own: { state: '好了' } }, { id: 'live2d', name: '立绘转 Live2D', group: '画面', what: '立绘会动', here: false, own: { state: '没装', setup: true } }] };
  const none = { bots: [], spare: [], elsewhere: [], can: ['文字'], state: '' };
  x.data.ais = new Error('读不出来'); await of('box').load(); ok('AI 读不出来：工具照样打得开', of('box').items().map(i => i.id).join() === 'k:plugins,k:box');
  x.data.ais = { items: [{ ...none, id: 'ocgo', name: 'OpenCode Go', tone: 'ok', url: 'https://a.example/', bots: ['小桔'], quota: { tight: { label: '每周', left: 9 } } }, { ...none, id: 'codex', name: 'Codex', tone: 'off', state: '没登录', installed: true, loggedIn: false }, { ...none, id: 'claude', name: 'Claude Code', tone: 'off', state: '没装', elsewhere: ['那台'] }] };
  o.stale('ais'); await of('box').load(); const box = of('box').items(), ai = box[0].level().source(), shelf = box[1].level().source(); ok('工具：AI 和自己的插件排最前，外面找来的只占一格', box.map(i => i.id).join() === 'k:ais,k:plugins,k:box' && box[0].tail === 1 && box[1].tail === 2, box.map(i => i.id).join());
  ok('AI：剩多少、谁在用；没登录的能登录；别的电脑有的说在哪', ai[0].big.n === 9 && ai[0].ring === 'low' && ai[0].more === '小桔' && ai[1].acts[0].t === '登录' && ai[2].state === '那台 能用' && ai.at(-1).text === '加一家');
  await ai[1].acts[0].fn(); ok('AI：点登录就去登', x.calls.some(c => c[0] === 'loginCodex'));
  const how = await shelf[0].go(); ok('插件：能用的打开文件夹，点进去看怎么用', shelf[0].acts.map(a => a.t).join() === '打开文件夹' && shelf[0].state === '' && /motion\.py/.test(how.text) && how.big.tab === 'plugins');
  await shelf[1].acts[0].fn(); ok('插件：没装的能装', shelf[1].state === '这台没装' && shelf[1].acts.map(a => a.t).join() === '安装' && x.calls.some(c => c[0] === 'toolbox' && c[1] === 'install' && c[2].id === 'live2d'));
  x.data.toolbox = { ...x.data.toolbox, plugins: [{ ...x.data.toolbox.plugins[1], own: { state: '没装', setup: true, job: { busy: true, step: '在下载' } } }] };
  const lv = box[1].level(); o.stale('toolbox'); ok('插件：报进度时列表不变空', lv.source().length === 2); await lv.load(); ok('插件：读到新的再换，显示在装', lv.source().length === 1 && lv.source()[0].state === '在装' && lv.source()[0].acts.length === 0);
  for (const [seen, at] of [[null, 0], [{ version: '1.0.0' }, 2]]) { x.data.plug = { dir: 'D:/x', on: true, seen }; o.stale('toolbox'); await of('box').load(); const l = of('box').items().map(i => i.id); ok(seen ? 'Chrome 插件：装好了就排到后面' : 'Chrome 插件：没装排最前面，一眼看得到', l.indexOf('k:chrome') === at && l.filter(i => i === 'k:chrome').length === 1, l.join()); }
  { const keep = x.data.toolbox, it = (id, more) => ({ id, name: id, kind: '声音', summary: '', status: '在用', url: 'https://a.example', ...more });   // 外面找来的都在「工具箱」一格里
    x.data.toolbox = { ...keep, items: [it('i1'), it('i2', { off: true, status: '看到了' }), it('i3', { kind: '其他' })], plugins: [...keep.plugins, { id: 'py', name: 'Python', group: '环境', what: '', here: true, own: { state: '好了' } }] }; o.stale('toolbox'); await of('box').load();
    const top = of('box').items(), tb = top.find(i => i.id === 'k:box'), lv = tb.level(), rows = lv.source();
    ok('工具箱：一格，只数架子上的；底子装好了不占插件的位置', tb.tail === 2 && !top.some(i => i.id === 'k:声音') && top.find(i => i.id === 'k:plugins').tail === keep.plugins.length, JSON.stringify(top.map(i => [i.id, i.tail])));
    ok('工具箱：按用途分，收起来的在最后', rows.map(i => `${i.text}${i.tail}`).join() === '声音1,其他1,收起来的1', rows.map(i => `${i.text}${i.tail}`).join());
    const a = rows[0].level().source()[0], b = rows[2].level().source()[0]; await a.acts[1].fn(); await b.acts[1].fn(); await a.acts[0].fn(); const said = (op, id) => x.calls.find(c => c[0] === 'toolbox' && c[1] === op && c[2].id === id)?.[2];
    ok('收起来、放回来、打开网页都认得是哪一样', a.acts[1].t === '收起来' && said('save', 'i1').off === true && b.acts[1].t === '放回来' && said('save', 'i2').off === false && said('save', 'i2').status === '想试' && !!said('open', 'i1'));
    x.data.toolbox = keep; o.stale('toolbox'); await of('box').load(); }
  await x.opened.at(-1).submit({ to: '老王', note: '' }); ok('再点才给', x.clip.length === 2); 
  // 记忆：新交的不来烦人，只列非用户定不可的
  const E1 = { id: 'e1', title: '价格定 15 元', body: '', scope: 'hvz' }, E2 = { id: 'e2', title: '价格定 10 元', body: '', scope: 'hvz' };
  ok('记忆：没有要定的就不显示数，只剩最近记下的', of('brain').n() === '' && of('brain').items().map(i => i.id).join() === 'k:made');
  x.data.cards = [{ id: 'k1', kind: '冲突', action: '核实', why: '两个价格', entries: [E1, E2] }, { id: 'k2', kind: '过时', action: '废弃', why: '旧了', entries: [E1] }]; await o.full(); const mem = of('brain').items();
  ok('记忆：冲突的挑一条留，过时的废弃或不动', of('brain').n() === 2 && mem[0].acts.length === 3 && mem[1].acts.map(a => a.t).join() === '废弃,不动', JSON.stringify(mem.map(m => (m.acts || []).map(a => a.t))));
  await mem[0].acts[1].fn(); ok('记忆：留哪条就送哪条', x.calls.some(c => c[0] === 'cardDecide' && c[1] === 'k1' && c[2] === 'keep' && c[3] === 'e2'));
  x.data.brainBrowse = { items: [{ ...E1, kind: '经验', createdAt: '2026-12-01T00:00:00Z' }, { ...E2, kind: '经验', createdAt: '2026-12-20T00:00:00Z' }] }; const made = mem.at(-1).level(); await made.load(); const list = made.source();
  ok('最近记下的：新的在前，不想要能去掉', list.map(i => i.id).join() === 'e:e2,e:e1'); await list[0].acts[0].fn(); ok('去掉的是那一条', x.calls.some(c => c[0] === 'brainReject' && c[1] === 'e2'));
  // 断了的活：能重派也能收掉；在等外面 agent 的也能收掉，在做的、在问的不给
  const st = (state, waiting = '你') => { x.data.now = { ...x.data.now, open: [{ projectId: 'p1', projectName: 'Mass', id: 'wx', title: '断了的活', waiting, lastEventAt: new Date().toISOString(), idle: false, s: { state, who: '小桔', n: 1, of: 1 } }] }; }, acts = async (...a) => { st(...a); await o.full(); return of('now').items().find(i => i.id === 'w:wx')?.acts; };
  ok('只有「现在」会亮起来叫人', o.CATS.filter(c => c.call).map(c => c.key).join() === 'now');
  const broke = await acts('broke'); ok('断了的：重派、收掉', broke.map(a => a.t).join() === '重派,收掉'); const c0 = x.calls.filter(c => c[0] === 'doneWork').length; await broke[1].fn(); ok('收掉的是那一件', x.calls.filter(c => c[0] === 'doneWork').length === c0 + 1 && x.calls.some(c => c[0] === 'doneWork' && c[2] === 'wx'));
  const paper = async piece => { st('you'); x.data.now.open[0].piece = piece; await o.full(); return of('now').items().find(i => i.id === 'w:wx'); };
  const p1 = await paper('待你审'); await p1.acts[0].fn(); ok('稿子等你审：看稿子、收掉，不给「做好了」', p1.state === '待你审' && p1.acts.map(a => a.t).join() === '看稿子,收掉' && x.calls.some(c => c[0] === 'reader' && c[1] === 'open' && c[2].work === 'wx'));
  const p2 = await paper('已通过'); await p2.acts[0].fn(); ok('通过了还没配图：一点就去配图', p2.acts.map(a => a.t).join() === '去配图,看稿子,收掉' && x.calls.some(c => c[0] === 'pieceToEditor' && c[2] === 'wx'));
  { const g = page(); g.data.now.open.find(w => w.id === 'w2').draft = true; await g.o.team(); await g.o.full(); const d = g.o.CATS[0].items().find(i => i.id === 'w:w2'), l = await d.go(); await d.acts[0].fn();
    ok('稿子正在配图：照样能打开看', d.acts.map(a => a.t).join() === '看稿子,停' && l.acts.map(a => a.t).join() === '看稿子,停' && g.calls.some(c => c[0] === 'reader' && c[2].work === 'w2')); }
  st('todo', '助理'); x.data.now.open[0].draft = true; await o.full(); ok('没人在做的稿子：在项目里能打开', of('proj').items()[0].level().source().find(i => i.id === 'w:wx').acts[0].t === '看稿子');
  ok('待检查的也能收掉', (await acts('check')).at(-1).t === '收掉');
  st('you'); x.data.now.open[0].s.text = '选一个剪影'; await o.full(); { const it = of('now').items().find(i => i.id === 'w:wx'); ok('轮到你：写明是哪一步，读完详情也还在', it.more === '选一个剪影' && (await it.load(it), it.more === '选一个剪影'), it.more); }
  ok('不等你、也没人在做的（停着、搁置、等外面 agent）不摆在现在里', !(await acts('broke', 'Claude Code')) && !(await acts('broke', '')) && !(await acts('todo', '')) && o.count() === 1);
  ok('在做的、在问的不给收', !(await acts('doing')).some(a => a.t === '收掉') && !(await acts('ask')).some(a => a.t === '收掉'));
}
/** 例行（定时的、盯着的）和技能 */
async function routines() {
  const R = (id, more) => ({ id, botId: 'b2', name: `活${id}`, what: '做点什么', when: '每天 10:00', watch: '', src: '', off: false, who: '主管', device: '', next: '12-29 10:00', lastAt: '', last: null, doing: false, ...more });
  const x = page({ toolbox: { kinds: [], items: [], plugins: [] }, ais: { items: [] }, routines: [R('1', { off: true, next: '' }), R('2', { last: { status: 'done', text: '找到两个' } }), R('3', { watch: 'page', when: 'a.com 变了', next: '', src: 'https://a.com/', error: '网站回了 500' }), R('4', { device: '那台' }), R('5', { doing: true })], skillList: [{ id: 'devlog', name: '写日志', group: '写字', in: '改动', out: '一篇' }, { id: 'my-abc', name: '压图', group: '自己存的', in: '图', out: '小图', own: true }], readSkill: '1. 看\n2. 压' }), { o } = x;
  await o.team(); await o.full(); const cal = o.CATS.find(c => c.key === 'cal'); await cal.load(); const it = cal.items().find(i => i.id === 'c:rt'), lv = it.level(); await lv.load(); const l = lv.source(), by = id => l.find(i => i.id === `rt:${id}`), t = i => i.acts.map(a => a.t).join();
  ok('日历里有例行，数得对，停着的排最后', it.tail === 5 && l.map(i => i.id).join() === 'rt:2,rt:3,rt:4,rt:5,rt:1,rt:+', l.map(i => i.id).join());
  ok('例行：能试、能停；停着的能接着跑；在做的、在另一台的不给试', t(by(2)) === '试一次,停' && t(by(1)) === '接着跑' && t(by(4)) === '停' && t(by(5)) === '停');
  ok('例行：上次怎样、看不到为什么', by(2).more === '上次：找到两个' && by(3).state === '看不到了' && by(3).more === '网站回了 500' && by(2).state === '12-29 10:00' && !l.some(i => i.call));
  await by(2).acts[0].fn(); ok('试的是那一条', x.calls.some(c => c[0] === 'routineAct' && c[1] === 'try' && c[2] === 'b2' && c[3] === '2'));
  const p = await by(3).go(); ok('点开看全文，能改能删', /做点什么/.test(p.text) && /a\.com/.test(p.text) && p.acts.map(a => a.t).join() === '改,删掉'); await p.acts[0].fn(); ok('改就是跟助理说，话起了头', x.opened.at(-1).lead && x.opened.at(-1).draft === '把「活3」改成'); await p.acts[1].fn(); ok('删的是那一条', x.calls.some(c => c[0] === 'routineAct' && c[1] === 'remove' && c[3] === '3'));
  const box = o.CATS.find(c => c.key === 'box'); await box.load().catch(() => {}); const sk = o.D.skills && box.items().find(i => i.id === 'k:skills').level(); await sk.load(); const s = sk.source();
  ok('技能：自己存的在前，只有它能去掉', s.map(i => i.id).join() === 'sk:my-abc,sk:devlog' && t(s[0]) === '去掉' && !s[1].acts.length); const q = await s[1].go(); ok('点开看怎么做', /看/.test(q.text) && !!q.ask); await q.send('压这三张'); ok('打一句：交给助理照着做', x.opened.at(-1).lead && x.opened.at(-1).first === '照技能「写日志」（devlog）做：压这三张');
}
/** 一个 bot 一整段对话：以前的、活、问题、这次的按时间排；三种状态 */
async function talk() {
  const x = page(), { o } = x, day = 864e5, now = Date.now(); await o.team(); await o.full(); const T = o.T, [b1, b2] = ['b1', 'b2'].map(id => o.D.team.bots.find(b => b.id === id));
  ok('三种状态：等你、在做、没事', T.stateOf(b2).k === 'ask' && ['work', 'new'].includes(T.stateOf(b1).k) && T.stateOf({ id: 'zz', name: '没人' }).k === '', JSON.stringify([T.stateOf(b1), T.stateOf(b2)]));
  x.data.past = { more: true, items: [{ at: now - day, m: { kind: 'user', text: '昨天说的' } }, { at: now - 6e4, run: { id: 'r9', botId: 'b1', status: 'done', title: '来自 Claude Code：查一下', from: 'Claude Code', text: '查完了 <b>', seen: false } }, { at: now - 5e4, run: { id: 'r8', botId: 'b1', status: 'ask', title: '改', question: '用哪个？\n1. 甲\n2. 乙', options: ['甲', { label: '乙' }] } }] };
  x.data.open = { busy: false, messages: [{ kind: 'user', text: '刚说的', at: now - 1e4 }, { kind: 'tool', name: 'bash', text: '' }, { kind: 'assistant', text: '好', at: now }] };
  const L = T.page(b1); await L.load(); ok('按时间排成一条，工具那些不列', L.rows.map(r => r.k).join() === 'day,me,day,run,run,me,it', L.rows.map(r => r.k).join());
  const h = T.html(L); ok('活和问题是一张卡片，问题有按钮，选项不念两遍', /data-run="r9"/.test(h) && (h.match(/data-opt/g) || []).length === 2 && !/1\. 甲/.test(h) && /用哪个？/.test(h) && /data-more/.test(h)); ok('内容里的标签不当真', /&lt;b&gt;/.test(h) && !/查完了 <b>/.test(h));
  ok('摆出来就算看过', x.calls.some(c => c[0] === 'seen' && c[1] === 'b1' && c[2] === 'r9') && x.calls.some(c => c[0] === 'seen' && c[2] === 'talk:b1') && !x.calls.some(c => c[0] === 'seen' && c[2] === 'r8'));
  await L.press('r8', 1); ok('点按钮：答的是那一问', x.calls.some(c => c[0] === 'reply' && c[1] === 'b1' && c[2] === 'r8' && c[3] === '乙')); ok('有一问在等：打字就是回答', L.hint() === '回答'); await L.send('都要'); ok('打字回答也送到那一问', x.calls.at(-1)[0] === 'reply' && x.calls.at(-1)[3] === '都要');
  x.data.past = { more: false, items: [] }; await L.load(); await L.send('接着'); ok('没有问题在等：就是说话', x.calls.some(c => c[0] === 'send' && c[1] === 'b1' && c[2] === '接着') && L.busy && /接着/.test(T.tail(L)));
  const G = T.page(b2); await G.give('整理一下'); ok('主页上说的：直接是跟它说话，不会当成回答它手上那件的问题', x.calls.some(c => c[0] === 'send' && c[1] === 'b2' && c[2] === '整理一下') && G.busy);
  const F = T.page({ ...b1, here: false, device: '那台' }); x.data.far = { busy: true, streaming: '写到一半', messages: [{ kind: 'user', text: '在吗', at: now }], items: [], more: false }; await F.load(); ok('住在另一台的：都问那台', F.sub === '在 那台' && F.live === '写到一半' && x.calls.some(c => c[0] === 'far' && c[1] === 'b1' && c[2] === 'past') && F.rows.some(r => r.t === '在吗'));
  await F.send('发吧'); ok('住在另一台的：话送去那台', x.calls.some(c => c[0] === 'far' && c[2] === 'say' && c[3].text === '发吧')); x.data.far = new Error('现在连不上 那台'); await F.load(); ok('那台断了：说一声，看过的还在', /连不上/.test(F.fail) && F.rows.some(r => r.t === '在吗') && !/还没说过话/.test(T.tail(F)));
}
/** 分工：球上只留助理，活写着哪种、哪个 AI；点开一种能换 AI（12-27 用户） */
async function split() {
  const t = Date.now(), iso = m => new Date(t - m * 60e3).toISOString(), hand = (id, name, ico, model, more = {}) => ({ id, name, ico, model, look: 3, here: true, hand: true, duty: `${name}的活`, ...more });
  const run = (id, botId, kind, status, more = {}) => ({ id, botId, botName: kind, kind, ai: 'gpt-6', status, title: `来自助理：${id}`, startedAt: iso(9), updatedAt: iso(5), seen: true, text: '好了', ...more });
  const x = page({
    team: { bots: [{ id: 'b2', name: '助理', model: 'ocgo/ds', look: 3, here: true, lead: true }, hand('do-draw', '画图', 0xE790, 'codex/gpt-6', { fallback: 'ocgo/ds' }), hand('do-code', '难的程序', 0xE943, 'claude/opus', { effort: 'medium', device: '那台' }), hand('do-text', '写文字', 0xE70F, 'cmdcode/google/gemini-h', { line: 'editorial-writer' }), { id: 'b1', name: '老甲', model: 'ocgo/ds', look: 0, here: true, paused: true }], quota: {}, modelIds: { far: { 'claude/opus': 'claude-opus-5-6' } } },
    now: { open: [{ projectId: 'p1', projectName: 'Mass', id: 'w1', title: '春节封面', waiting: '', lastEventAt: iso(4), s: { state: 'doing', who: '画图', key: 'r1', text: '画', n: 1, of: 1 } }], loose: [{ id: 'r2', botId: 'do-draw', botName: '画图', kind: '画图', ai: 'gpt-6', title: '来一张', startedAt: iso(1), queued: true }], stops: [{ id: 'r1', botId: 'do-draw', botName: '画图', kind: '画图', ai: 'gpt-6', work: 'w1', startedAt: iso(4) }], away: [{ id: 'j1', bot: '难的程序', state: 'running', at: iso(2), title: '修崩溃', device: '那台' }], busy: { 'do-draw': '春节封面' } },
    inbox: [run('r1', 'do-draw', '画图', 'running'), run('q1', 'do-code', '难的程序', 'ask', { question: '能删吗？', options: ['行', '不行'], seen: false })],
    state: { models: ['codex/gpt-6', 'codex/gpt-7', 'ocgo/ds', 'claude/opus', 'gemini/free', 'cmdcode/google/gemini-h'], runnable: ['codex/gpt-6', 'codex/gpt-7', 'ocgo/ds', 'cmdcode/google/gemini-h'], hiddenModels: [], free: ['gemini'], efforts: { 'claude/opus': ['low', 'medium', 'high'] }, engines: {}, devices: [{ id: 'far', name: '那台', models: ['claude/opus'] }] },
    ais: { items: [{ id: 'codex', name: 'Codex', bots: [], spare: [], can: [], elsewhere: [], tone: 'ok' }] }, patchBots: { done: 1, failed: [], notes: [] },
  });
  const { o } = x; await o.team(); await o.full(); const T = o.T, c = o.CATS.find(k => k.key === 'team'), items = c.items(), lead = o.D.team.bots[0], draw = items[1];
  ok('有了分工：这一类叫「分工」，停用的不列，权限在最后', c.name === '分工' && items.map(i => i.text).join() === '助理,画图,难的程序,写文字,权限', items.map(i => i.text).join());
  ok('每种活写着用哪个 AI、在做几件', draw.top[0] === 'gpt-6' && draw.state === '在做 2 件' && draw.ring === 'work' && draw.face === `i${0xE790}` && items[2].top[0] === 'claude-opus-5.6' && items[3].more === '写文字的活', JSON.stringify(draw));
  ok('固定在一台的写着在哪台，自动的不写', items[2].top.includes('在 那台') && !draw.top.some(x => String(x).startsWith('在 ')), JSON.stringify([items[2].top, draw.top]));
  ok('球边上转的：干活的是图标', o.working().join() === `i${0xE790},i${0xE943}`, o.working().join());
  ok('助理手上的活：这台的、那台的、排着的', o.jobs().map(j => [j.kind, j.title, !!j.queued].join()).join(' ') === '画图,春节封面,false 画图,来一张,true 难的程序,修崩溃,false', JSON.stringify(o.jobs()));
  ok('点一件：看得到哪个 AI、做到哪', /^画图 gpt-6 做了 4 分钟$/.test(o.live('r1').sub) && o.live('r2').sub.includes('在排队') && !o.live('没有'), o.live('r1').sub);
  const lv = draw.level(); await lv.load(); let l = lv.source(); ok('点开一种：现在用的、候补、按哪一家分', l.map(i => i.id).join() === 'p:on,p:back,p:codex,p:ocgo,p:claude,p:cmdcode' && l[0].text === 'gpt-6' && l[0].top[0] === 'Codex' && l[1].text === 'ds', l.map(i => i.id).join());
  const gpt = l[2].level().source(); await gpt[1].acts[0].fn(); ok('点「用它」就换', gpt[0].state === '在用' && gpt[1].acts.map(a => a.t).join() === '用它' && x.calls.some(a => a[0] === 'patchBots' && a[1][0] === 'do-draw' && a[2].model === 'codex/gpt-7') && /画图换成 gpt-7/.test(x.said.at(-1)));
  const claude = l[4].level().source()[0]; await claude.acts[1].fn(); ok('别的电脑才有的写着在哪；别家的能当候补', claude.top[1] === '在 那台' && x.calls.some(a => a[0] === 'patchBots' && a[2].fallback === 'claude/opus'));
  const code = items[2].level(); await code.load(); await code.source()[1].level().source()[3].acts[0].fn(); ok('强度也能换', x.calls.some(a => a[0] === 'patchBots' && a[1][0] === 'do-code' && a[2].effort === 'high'));
  const text = items[3].level(); await text.load(); ok('写文字的只列 Gemini', text.source().slice(2).map(i => i.id).join() === 'p:cmdcode', text.source().map(i => i.id).join());
  x.data.patchBots = { done: 0, failed: ['换不了'], notes: [] }; let err = ''; try { await gpt[1].acts[0].fn(); } catch (e) { err = e.message; } ok('换不了：说为什么', err === '换不了');
  ok('助理的状态：手上有活在问你', T.stateOf(lead).k === 'ask' && T.stateOf(lead).text === '能删吗？');
  x.data.open = { busy: false, messages: [{ kind: 'user', text: '画个封面', at: t - 20 * 60e3 }] }; x.data.past = { more: false, items: [{ at: t - 8 * 60e3, run: run('q1', 'do-code', '难的程序', 'ask', { question: '能删吗？', options: ['行', '不行'] }) }, { at: t - 5 * 60e3, run: run('r0', 'do-draw', '画图', 'done') }, { at: t - 4 * 60e3, run: run('r8', 'do-draw', '画图', 'waiting') }] };
  const L = T.page(lead); await L.load(); const h = T.html(L);
  ok('对话里的活：哪种、哪个 AI、用了多久', /画图：r0/.test(h) && /gpt-6，用了 4 分钟/.test(h) && /在排队/.test(h), h);
  await L.send('顺便再画一张'); ok('底下还有别的：打字是说话，不会变成替那件答', L.hint() === '说一句' && x.calls.some(a => a[0] === 'send' && a[1] === 'b2' && a[2] === '顺便再画一张') && !x.calls.some(a => a[0] === 'reply'));
  await L.press('q1', 0); ok('按钮还是答那一件', x.calls.some(a => a[0] === 'reply' && a[1] === 'do-code' && a[2] === 'q1' && a[3] === '行'));
  x.data.open = { busy: false, messages: [] }; x.data.past = { more: false, items: [{ at: t, mail: { draft: 'r-1', server: 'm-g', bot: 'b2', at: 'x', state: 'draft' } }] }; x.data.mail = { state: 'draft', to: '<b>a@x.com', cc: 'c@x.com', subject: '你好', text: '一\n'.repeat(9), files: [{ name: '甲.pdf' }], stamp: 's1' };
  const M = T.page(lead); let drawn = 0; M.paint = () => { drawn++; }; await M.load(); await new Promise(r => setTimeout(r, 5)); const mh = T.html(M);
  ok('信摆在对话里：给谁、抄送、标题、附件都在，长的露开头', drawn === 1 && /给 &lt;b&gt;a@x\.com/.test(mh) && /抄送 c@x\.com/.test(mh) && /你好/.test(mh) && /甲\.pdf/.test(mh) && /yours open long/.test(mh) && /data-post="send"/.test(mh) && /看全文/.test(mh) && M.reading(1).text.startsWith('一'), mh);
  x.data.mail = { state: 'draft', changed: true, to: 'b@x.com', subject: '改了', text: '二', stamp: 's2' }; ok('草稿改过：不当成发了，换成新的', /改过/.test(await M.post(1, 'send')) && /改了/.test(T.html(M)) && x.calls.some(a => a[0] === 'mail' && a[1] === 'send' && a[2].stamp === 's1'));
  x.data.mail = { state: 'sent', msg: 'z' }; ok('发了：按钮收掉', await M.post(1, 'send') === '发出去了' && /发出去了/.test(T.html(M)) && !/data-post/.test(T.html(M)), T.html(M));
  x.data.mail = { state: 'draft', subject: '', text: '三', stamp: 's' }; const M2 = T.page(lead); x.data.past.items[0].mail.state = 'draft'; await M2.load(); await new Promise(r => setTimeout(r, 5)); ok('没写收件人：没有「发送」', /没写收件人/.test(T.html(M2)) && !/data-post="send"/.test(T.html(M2)), T.html(M2));
  const it = o.CATS[0].items().find(i => i.id === 'r:q1'), p = await it.go(); ok('从「现在」点进去：是和助理的对话，停在那一件', p.bot === 'b2' && p.at === 'q1' && it.face === `i${0xE943}`);
}
/** 12-25 出过的两个：鼠标一放上去球就跑偏（scale 会把 transform 里的位移一起放大）；点球刚张开又被「点外面」收掉 */
function pageSide() {
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'orb', f), 'utf8'), rules = [...read('page.css').matchAll(/(?:^|\n|\} )#ball \{([^}]*)\}/g)].map(m => m[1]).join(';');
  ok('球的位置用 translate，放大不会跑偏', /translate: calc/.test(rules) && !/transform:/.test(rules)); ok('点球、点那句话不算点外面', /closest\('#globe, #ball, #said'\)/.test(read('page.js')));
}
(async () => { pageSide(); await windowSide(); await cats(); await routines(); await talk(); await split(); console.log(fail ? `${fail} 个没过` : '全过'); process.exit(fail ? 1 : 0); })();
