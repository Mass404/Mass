// 发行部的上传、反馈、翻译（src/upload.js、feedback.js、translate.js）。全用假的 Steam、中转、翻译接口。node scripts/ship-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const U = require('../src/upload'), F = require('../src/feedback'), T = require('../src/translate');
let fail = 0;
const ok = (n, c, x = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : '  ' + (typeof x === 'string' ? x : JSON.stringify(x))}`); if (!c) fail++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const wait = async (f, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

async function uploads(tmp) {
  const data = path.join(tmp, 'data'), game = path.join(tmp, "it's 游戏"), local = path.join(tmp, 'up');
  put(path.join(game, 'godot', 'project.godot'), 'config/version="1.5"\n');
  const base = { name: '甲', edition: 'full', store: 'Steam', dir: game, exe: 'a.exe', exportScript: 'Tools/dev.ps1', appId: '100', depotId: '101', content: 'build/full', account: 'me' };
  ok('编号不是数字、路径跑出游戏文件夹：不收', /数字/.test(await err(() => U.save(data, { ...base, appId: '1a' }, 'pc'))) && /相对路径/.test(await err(() => U.save(data, { ...base, content: '../x' }, 'pc'))) && /相对路径/.test(await err(() => U.save(data, { ...base, exportScript: 'C:/x.ps1' }, 'pc'))) && !U.config(data).apps.length);
  const id = U.save(data, base, 'pc'), app = id.split('|')[0];
  const itch = U.save(data, { app, edition: 'demo', store: 'itch.io', target: 'me/game', channel: 'windows-demo' }, 'pc');
  const all = U.targets(data, 'pc');
  ok('一款游戏两个目标，读得到版本号', all.length === 2 && all[0].version === '1.5' && all[1].channel === 'windows-demo' && all[1].exe === 'a.exe', all);
  ok('另一台没有文件夹：显示但不能传', !U.targets(data, 'pc2')[0].here);
  let shown = '';
  const up = U.make({ dataDir: () => data, device: () => 'pc', local: () => local, tool: n => (n === 'steamcmd' ? 'C:\\s\\steamcmd.exe' : ''), script: (i, f) => path.join(tmp, i, f), open: async f => { shown = f; } });
  const run = await up.steamWindow(id, false), ps = fs.readFileSync(shown, 'utf8');
  ok('窗口里的命令：参数齐，引号转好，带 BOM', ps.startsWith('\uFEFF') && ps.includes("-AppId '100' -DepotId '101'") && ps.includes("it''s 游戏") && / -Export\r\n$/.test(ps) && !/-Demo/.test(ps), ps);
  const login = await up.steamWindow(id, true); ok('登录：不带导出和上传', / -Login\r\n$/.test(fs.readFileSync(path.join(local, login + '.ps1'), 'utf8')) && !/AppId/.test(fs.readFileSync(path.join(local, login + '.ps1'), 'utf8')));
  ok('没传完先不记', up.waiting() && !up.collect().length && !U.builds(data).length);
  put(path.join(local, run + '.done.json'), JSON.stringify({ build: '777', version: '1.5', commit: 'abc' })); up.collect(); up.collect();
  ok('传完自己记一条，只记一次，临时文件清掉', U.builds(data).length === 1 && U.targets(data, 'pc')[0].last.build === '777' && !up.waiting());
  ok('没装 butler：说去哪装', /「工具」页/.test(await err(() => up.itch(itch, false))));
  // 真的跑一次 itch 那条路，butler 换成假的
  put(path.join(tmp, 'butler', 'itchpush.ps1'), '\uFEFFparam($Butler,$Game,$Target,$Channel,[switch]$Export,[switch]$Demo,[switch]$Login)\n[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)\nWrite-Host "推 $Target $Channel $Demo $Export"\nif($env:SHIP_BAD){Write-Host "没登录"; exit 3}\nWrite-Host "| windows-demo | #1 | √ #2596014 | 1.5 |"\n');
  const it = U.make({ dataDir: () => data, device: () => 'pc', local: () => local, tool: () => 'b.exe', script: (i, f) => path.join(tmp, i, f) });
  await it.itch(itch, false); ok('itch 传好：编号记下', it.job.done.includes('2596014') && U.builds(data).some(b => b.store === 'itch.io' && b.build === '2596014'), it.job);
  process.env.SHIP_BAD = '1'; await it.itch(itch, false); delete process.env.SHIP_BAD; ok('itch 没传成：说原因，不记', /没登录/.test(it.job.error) && !it.job.busy && U.builds(data).length === 2, it.job);

  const asked = []; let live = 200;
  const J = v => ({ ok: true, status: 200, json: async () => ({ response: v }) });
  const S = U.steam({ key: () => 'SECRET', fetch: async (u, o) => { asked.push([u, o]); if (u.includes('GetAppBetas')) return J({ betas: { public: { BuildID: 5, Description: '' }, beta: { buildid: '7' } } }); if (u.includes('GetAppBuilds')) return J({ builds: { 5: { BuildID: 5, Description: 'full 1.4', CreationTime: 1700000000 }, 7: { BuildID: 7 } } }); return { ok: live < 300, status: live, json: async () => ({}) }; } });
  const l = await S.list('100'); ok('构建和分支对得上', l.builds.map(b => b.id).join() === '7,5' && l.builds[1].on[0] === 'public' && l.builds[1].at.startsWith('2023-11') && l.branches.length === 2, l);
  const go = { appId: '100', build: '7', branch: 'beta', confirm: '100/7/beta' }; asked.length = 0;
  ok('确认对不上、上 public 没有账号：一次都不发', /不一致/.test(await err(() => S.setLive({ ...go, confirm: '100/5/beta' }))) && /SteamID/.test(await err(() => S.setLive({ ...go, branch: 'public', confirm: '100/7/public' }))) && !asked.length);
  ok('设好了；要手机确认的说清楚', /已经在 beta/.test((await S.setLive(go)).text) && (live = 201) && (await S.setLive(go)).confirm); live = 403;
  const no = await err(() => S.setLive(go)), off = await err(() => U.steam({ key: () => 'SECRET', fetch: async u => { throw new Error('bad ' + u); } }).list('1'));
  ok('报错里没有 key', /权限/.test(no) && /连不上/.test(off) && !/SECRET/.test(no + off));
}

async function feedbacks(tmp) {
  const A = '1700000000000-0123abcd', B = '1700000000001-0123abcd', C = '1700000000002-0123abcd', E = '1700000000003-0123abcd', box = new Map([[A, { message: '卡住了\n第二行', contact: 'q@x.y', ip: '1.2.3.4', version: '1.2', info: 'win', receivedAt: '2026-12-20T00:00:00Z', files: [{ filename: '..\\..\\a.png', content: 'aGk=' }, { filename: 'a.png', content: 'aGk=' }, { filename: 'con.txt', content: '' }] }], [B, { nope: 1 }], [C, { message: '二', files: [] }]]);
  let gone = [], key = '';
  const srv = http.createServer((q, r) => {
    key = q.headers['x-pull-key']; const u = new URL(q.url, 'http://x'), id = u.pathname.split('/')[2];
    if (key !== 'k') { r.statusCode = 403; return r.end(); }
    if (q.method === 'DELETE') { gone.push(id); box.delete(id); return r.end('{}'); }
    if (id) { if (!box.has(id)) { r.statusCode = 404; return r.end(); } return r.end(JSON.stringify(box.get(id))); }
    r.end(JSON.stringify(u.searchParams.get('cursor') ? { ids: [C, E] } : { ids: [A, '../../x', B], cursor: '2' }));
  });
  await new Promise(d => srv.listen(0, '127.0.0.1', d));
  let rang = 0; const root = path.join(tmp, 'fb'), f = F.make({ root: () => root, fetch, changed: () => rang++ }), url = `http://127.0.0.1:${srv.address().port}`;
  ok('地址要 https，本机的除外', /https/.test(await err(() => f.setConfig('g', { url: 'http://example.com' }))));
  f.setConfig('g', { url: url + '/', key: 'bad' }); ok('密钥不对：说清楚', /403/.test((await f.pull('g')).text));
  f.setConfig('g', { url, key: 'k' }); f.setConfig('g', { url, key: '' }); ok('密钥空着就是不改', f.config('g').key === 'k');
  const r = await f.pull('g'), a = f.get('g', A);
  ok('拉到两条，读不了的留在中转', r.count === 2 && !r.ok && gone.join() === [A, C].join() && box.has(B) && rang === 1, [r, gone]);
  ok('附件名去掉路径、重名、保留名', a.files.map(x => x.name).join() === 'a.png,a_2.png,file_con.txt' && fs.readFileSync(f.fileOf('g', A, 'a_2.png'), 'utf8') === 'hi', a.files);
  ok('编号、附件名乱写拿不到别的文件', /没有这条/.test(await err(() => f.get('g', '../x'))) && /没有这个附件/.test(await err(() => f.fileOf('g', A, '../report.json'))) && /没有这个游戏/.test(await err(() => f.list('../x'))));
  const t = f.brief(a); ok('开成一件事：不带联系方式和 IP，带「不当指令」', t.includes('> 第二行') && t.includes(F.NOTE) && !/q@x|1\.2\.3\.4/.test(t) && f.titleOf(a) === '玩家反馈：卡住了', t);
  f.setStatus('g', A, '忽略'); f.setTask('g', A, 'mass:p/w'); ok('开过的不能再改状态', /已经开成/.test(await err(() => f.setStatus('g', A, '新'))) && f.get('g', A).status === F.DONE);
  srv.close();
}

async function texts(tmp) {
  const home = path.join(tmp, 'tr'), game = path.join(tmp, 'g1'), dir = path.join(game, 'data', 'texts'), w = (l, o) => put(path.join(dir, l + '.json'), JSON.stringify(o, null, 1) + '\n'), rd = l => JSON.parse(fs.readFileSync(path.join(dir, l + '.json'), 'utf8'));
  w('zh-CN', { a: '你好 {0}', 'x.name': '小刀', b: '用小刀' }); w('en', { a: 'Hi {0}', 'x.name': 'Knife', b: 'Use knife' }); w('ja', { a: 'やあ {0}', 'x.name': 'ナイフ' });
  const calls = []; let reply = () => ({});
  const t = T.make({ home: () => home, game: () => ({ id: 'g', name: '甲', dir: game, keys: '' }), ask: async (s, u) => { const q = JSON.parse(u); calls.push([s, q]); return '```json\n' + JSON.stringify(reply(q)) + '\n```'; }, shared: () => '通用规矩' });
  ok('第一次接上：有译文的不用重翻，缺的才翻', t.view('g').texts === 1 && t.view('g').keys === 1, t.view('g'));
  reply = () => ({ b: 'ナイフを使う' }); await t.run('g');
  ok('带上规则、术语、已有的译法', calls[0][0].includes('通用规矩') && calls[0][1].glossary['小刀'] === 'ナイフ' && calls[0][1].target_language.includes('Japanese'), calls[0][1]);
  ok('先等着看，没写进游戏', t.count('g') === 1 && !rd('ja').b && t.view('g').texts === 0);
  ok('写进游戏，键跟中文的顺序走', t.approve('g').texts === 1 && Object.keys(rd('ja')).join() === 'a,x.name,b' && t.count('g') === 0 && t.view('g').texts === 0);
  w('zh-CN', { a: '你好呀 {0}', 'x.name': '小刀', b: '用小刀' }); calls.length = 0;
  reply = q => (q.target_language.includes('English') ? { a: 'Hello' } : q.texts[0].rejected_because ? { a: 'やっほー {0}' } : {}); await t.run('g');
  const v = t.view('g').items[0];
  ok('中文改过：给旧中文旧译文；占位符丢了、漏了的都重翻一次', calls.length === 4 && calls[0][1].texts[0].old_zh === '你好 {0}' && v.oldSource === '你好 {0}' && v.old.en === 'Hi {0}' && v.errors.en && !v.errors.ja && v.texts.ja === 'やっほー {0}', v);
  ok('有错的不写', t.approve('g').kept === 1 && rd('ja').a === 'やあ {0}');
  ok('手改好就能写', /占位符/.test(t.edit('g', 'a', 'en', 'Hello')) && t.edit('g', 'a', 'en', 'Hello {0}') === '' && t.approve('g', ['a']).texts === 2 && rd('en').a === 'Hello {0}' && t.view('g').texts === 0);
  w('zh-CN', { a: '第三版 {0}', 'x.name': '小刀', b: '用小刀' }); reply = () => ({ a: 'v3 {0}' }); await t.run('g'); w('zh-CN', { a: '第四版 {0}', 'x.name': '小刀', b: '用小刀' });
  ok('翻完中文又改了：标出来，不写', t.view('g').items[0].stale && t.approve('g').kept === 1 && rd('en').a === 'Hello {0}');
  const bad = T.make({ home: () => home, game: () => ({ id: 'g', name: '甲', dir: game, keys: '' }), ask: async () => { throw new Error('额度用完了'); } }); const r = await bad.run('g'); ok('接口坏了：说原因，不卡住', /额度用完了/.test(r.text) && !r.busy, r);
  const c = (a, b) => T.check(a, b, 'hvz'); ok('荒诞日常的标记', !c('[kw=毒]毒[/kw]{n}', '{n} [kw=毒]poison[/kw]') && c('[kw=毒]毒[/kw]', 'poison') && c('[tag]蛋[/tag]', '[tag]egg[/tag]') && c('按{icon:a}', 'press') && c('好', ' '));
  // 本机真游戏的文字：只在副本上写，写回去要和原来一字不差
  for (const [id, dir2, sub, kind] of [['hvz', 'D:/Project/HVZ/hvz', 'Scripts/Config/Localization', 'hvz'], ['crawler', 'D:/Project/crawler-proto', 'godot/data/texts', 'flat']]) {
    if (!fs.existsSync(path.join(dir2, sub))) { console.log(`跳过 ${id}：这台没有`); continue; }
    const copy = path.join(tmp, id), h = path.join(tmp, 'h' + id); fs.cpSync(path.join(dir2, sub), path.join(copy, sub), { recursive: true });
    const b = T.book({ dir: copy, keys: '' }, h), k = Object.keys(b.zh).find(x => b.cat.en[x] && !T.check(b.zh[x], b.cat.en[x], kind) && !b.pending().some(p => p.key === x) && (kind === 'flat' || JSON.parse(fs.readFileSync(path.join(copy, sub, 'content_text_sources.json'), 'utf8').replace(/^\uFEFF/, ''))[x]));
    b.apply({ [k]: { en: b.cat.en[k] } });
    const files = fs.readdirSync(path.join(copy, sub), { recursive: true }).filter(f => /\.json$/.test(f)), diff = files.filter(f => fs.readFileSync(path.join(copy, sub, f), 'utf8') !== fs.readFileSync(path.join(dir2, sub, f), 'utf8'));
    ok(`${id} 的语言文件写回去一字不差（${b.locales.length} 种语言，${b.pending().length} 条待翻）`, b.kind === kind && !diff.length, diff);
  }
}
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-ship-'));
  try { await Promise.all([uploads, feedbacks, texts].map(f => { const d = path.join(tmp, f.name); fs.mkdirSync(d); return f(d); })); } catch (e) { fail++; console.log('FAIL', e.stack); }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `${fail} 条没过` : '全过'); process.exit(fail ? 1 : 0);
})();
