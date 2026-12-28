// 点开以后外圈那八个词好不好点：在藏起来的窗口里真的按下去，词的周围、光圈上、冲出圆边一点都要算中；中间的字和按钮还是它们自己的。
// node scripts/orb-ring-test.cjs（自己去开 electron，窗口在屏幕外，不抢焦点、不动真鼠标）
if (process.type === 'renderer') {   // 给页面的假数据
  const { contextBridge, ipcRenderer } = require('electron'), iso = m => new Date(Date.now() - m * 6e4).toISOString();
  const w = (id, title, who) => ({ projectId: 'p1', projectName: 'Mass', id, title, waiting: '你', lastEventAt: iso(5), idle: false, s: { state: 'check', who, n: 1, of: 1 } });
  const V = {
    now: { open: [w('w1', '把聊天页的字号改大一点，再把间距放开', '小桔'), w('w2', '另一件等你看的事', '主管')], busy: {}, loose: [], stops: [], away: [] }, inbox: [], cards: [], bots: [], tasks: [], repos: [], projects: [{ id: 'p1', name: 'Mass', open: 22 }, { id: 'p2', name: '荒诞日常', open: 3 }],
    calendar: { date: '2026-12-25', posts: [], items: [{ id: 'c1', date: '2026-12-29', title: '一件写得很长很长的事：提交报名', note: '只能你自己提交，截止日前两天要把材料补齐，清单在页面里，一样一样对着准备', state: 'open' }, { id: 'c2', date: '2027-01-11', title: '另一件事：报名截止', note: '要填三样东西', state: 'open' }] },
    team: { bots: [{ id: 'b1', name: '小桔', model: 'ocgo/x', look: 2, here: true }, { id: 'b2', name: '主管', model: 'ocgo/x', look: 3, here: true, lead: true }], quota: {} },
    release: { left: 5, due: [], kinds: [], contacts: [], advice: [{ id: 'a1', title: '把试玩版放进二月的试玩节', status: '等你定', game: '荒诞日常', cost: '不花钱', by: '发行专员', why: '报名免费，只要一个能玩的试玩版', how: '填表' }] },
    toolbox: { kinds: ['声音'], items: [{ id: 'i1', name: '音效库', kind: '声音', summary: '一批能商用的音效' }], plugins: [] },
  };
  const mass = { onOrb: f => ipcRenderer.on('orb', (_e, b) => f(b)), onEvent: () => {}, orb: async op => ({ ok: true, value: op === 'ready' ? { at: { x: 387.5, y: 387.5 }, home: { x: 0, y: 0 }, screen: 1, zoom: 1.25 } : op === 'trail' ? [] : null }) };
  for (const k of ['now', 'inbox', 'cards', 'bots', 'tasks', 'state', 'calendar', 'projects', 'team', 'release', 'toolbox', 'repos', 'open', 'work', 'works', 'runTrace', 'seen', 'saveCalendar']) mass[k] = async () => ({ ok: true, value: V[k] ?? {} });
  contextBridge.exposeInMainWorld('mass', mass);
} else if (!process.versions.electron) {
  const { spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orb-ring-')), env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(require('electron'), [__filename, `--user-data-dir=${dir}`], { env, encoding: 'utf8', timeout: 100e3, windowsHide: true });
  console.log((r.stdout || '').split(/\r?\n/).filter(Boolean).join('\n')); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  if (r.status !== 0) { console.log('FAIL 没走完', r.status, r.error?.message || '', (r.stderr || '').slice(-600)); process.exit(1); }
} else run();

function run() {
  const { app, BrowserWindow } = require('electron'), path = require('path'), wait = ms => new Promise(r => setTimeout(r, ms));
  let fail = 0; const ok = (n, c, more) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + JSON.stringify(more)}`); if (!c) fail++; };
  setTimeout(() => { console.log('FAIL 超时'); app.exit(1); }, 90e3);
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ x: -4000, y: 0, width: 776, height: 776, frame: false, transparent: true, show: false, skipTaskbar: true, focusable: false, webPreferences: { preload: __filename, backgroundThrottling: false, contextIsolation: true, sandbox: true } }), errs = [];
    win.webContents.on('console-message', e => { if (e.level === 'error') errs.push(e.message.slice(0, 200)); });
    await win.loadFile(path.join(__dirname, '../src/orb/page.html')); win.showInactive();
    const js = s => win.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms));${s}})()`, true);
    const bug = win.webContents.debugger; bug.attach('1.3'); const mouse = (type, p) => bug.sendCommand('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    const open = () => js(`Orb.sky.off();window.orbPin=1;if(!document.body.classList.contains('open')){await Orb.show();await wait(700)}`); await wait(400); await open();
    const names = await js(`return [...document.querySelectorAll('#rim button')].map(b=>b.textContent)`), box = await js(`const r=document.querySelector('#globe').getBoundingClientRect();return [r.left,r.top,r.width/540]`);
    const at = (x, y) => [box[0] + (270 + x) * box[2], box[1] + (270 + y) * box[2]], dir = i => { const a = (-90 + i * 45) * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; };
    const press = async (p, up = p) => { await mouse('mouseMoved', p); await mouse('mousePressed', p); await mouse('mouseReleased', up); await wait(30); };
    const now = () => js(`return document.body.classList.contains('open')?[document.querySelector('#rim .on').textContent,Orb.top().name,!!Orb.top().page]:['收了']`);
    const from = async i => { await open(); await js(`Orb.pick(${i});if(Orb.top().name!==${JSON.stringify(names[i])})Orb.pick(${i});await wait(30)`); };
    ok('八个词', names.length === 8, names);
    // 八个方向，每个：词的上下左右各偏一截、压在光圈上、冲出圆边
    const miss = {}; let all = 0;
    for (let i = 0; i < 8; i++) for (const [name, pts] of [['词的周围', [-42, 0, 42].flatMap(x => [-26, 0, 26].map(y => [dir(i)[0] * 206 + x, dir(i)[1] * 206 + y]))], ['光圈上', [242, 262].map(d => dir(i).map(v => v * d))], ['冲出圆边', [280, 298].map(d => dir(i).map(v => v * d))]])
      for (const p of pts) { await from(i === 1 ? 5 : 1); await press(at(...p)); const s = await now(); all++; if (s[0] !== names[i] || s[2]) (miss[name] ||= []).push(`${names[i]}(${p.map(Math.round)})→${s[0]}`); }
    ok(`外圈按 ${all} 次，次次都中`, !Object.keys(miss).length, miss);
    // 按着滑开、挪过去就亮、再点当前这类回到第一件
    await from(1); await press(at(206, 0), at(120, 60)); ok('按下去再滑开：也算', (await now())[0] === '项目', await now());
    await from(1); await mouse('mouseMoved', at(0, 20)); await mouse('mouseMoved', at(228, 40)); const lit = await js(`return [document.querySelector('#rim .hot')?.textContent,document.body.style.cursor]`); ok('手到边上：朝着的那个词亮，变成小手', lit[0] === '项目' && lit[1] === 'pointer', lit);
    await mouse('mouseMoved', at(0, 20)); ok('手回中间：不亮了', await js(`return !document.querySelector('#rim .hot')&&!document.body.style.cursor`));
    await js(`Orb.go(2);await wait(700)`); await press(at(...dir(1).map(v => v * 206))); await wait(700); ok('再点当前这一类：回到最近一件', await js(`return Orb.top().items[Orb.top().to].id==='c:c1'`));
    // 点「说」要能接着打字
    await from(1); await press(at(0, 206)); await wait(300); ok('点「说」：光标在框里', await js(`return document.activeElement?.matches('textarea, input')`), await js(`return document.activeElement?.outerHTML.slice(0,80)`));
    // 中间的还是中间的
    await from(1); await wait(500); const mid = async q => js(`const r=[...document.querySelectorAll(${JSON.stringify(q)})].find(e=>e.textContent.startsWith('一件写得')).getBoundingClientRect();return [r.left+4,r.top+r.height/2,r.right-4]`);
    const h = await mid('.card h2'); await press([h[2], h[1]]); await wait(200); ok('点标题最边上那个字：看的是这一件，没换类', (await now())[0] === '日历' && (await now())[2], await now());
    await from(6); await wait(500); const last = await js(`const b=[...document.querySelectorAll('.acts button')].at(-1),r=b.getBoundingClientRect();window.hit=0;b.addEventListener('click',e=>{e.stopImmediatePropagation();window.hit++},true);return [r.left+r.width/2,r.top+r.height/2]`); await press(last); ok('点最靠边的按钮：按到的是按钮', await js(`return window.hit`) === 1 && (await now())[0] === '发行', await now());
    await from(1); await wait(300); await js(`Orb.enter(1);await wait(500)`); await press(at(206, 0)); ok('看全文的时候：边上不换类', (await now())[0] === '日历', await now());
    ok('没有报错', !errs.length, errs); console.log(fail ? `${fail} 项没过` : '全过'); app.exit(fail ? 1 : 0);
  }).catch(e => { console.log('FAIL', e.stack); app.exit(1); });
}
