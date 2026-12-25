// 把游戏传到 Steam 和 itch.io（发行部「上传」，12-23 从工作台搬来）。不碰 electron。
// 数据目录/release/ 下，两台同步：
//   upload.json  { account, publishSteamId, apps: [{ id, name, exe, exportScript, dirs: { 设备: 游戏文件夹 }, full, demo, itch }] }
//                full、demo = { appId, depotId, content }；itch = { target, full: 频道, demo: 频道 }
//   builds.json  传过的记录 [{ id, app, edition, store, version, build, commit, at }]
// 发行商 key 在本机插件文件夹 steam/publisher_key.txt（plugins.js），用的时候才读，不同步、不显示、不进报错。
// 只有用户能传、能设为上线：这里不给 bot 工具。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const EDITIONS = { full: '正式版', demo: '试玩版' }, STORES = ['Steam', 'itch.io'], API = 'https://partner.steam-api.com/ISteamApps/';
const file = (dir, n) => path.join(dir, 'release', n), text = (v, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
function readJson(f, empty) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { if (e.code === 'ENOENT') return empty; throw new Error(`上传的文件读不出来，先别改：${path.basename(f)}（${e.message}）`); }
}
function writeJson(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); }
const config = dir => { const c = readJson(file(dir, 'upload.json'), {}); return { account: '', publishSteamId: '', ...c, apps: c.apps || [] }; };
const builds = dir => readJson(file(dir, 'builds.json'), []);

/** 游戏现在的版本号：文件夹里的 project.godot，或下一层的 */
function versionOf(game) {
  if (!game) return '';
  let list = [game]; try { list = [game, ...fs.readdirSync(game, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(game, d.name))]; } catch { return ''; }
  for (const d of list) { try { const m = /^config\/version="([^"]+)"/m.exec(fs.readFileSync(path.join(d, 'project.godot'), 'utf8')); if (m) return m[1]; } catch { /* 这层没有 */ } }
  return '';
}

/** 能传的目标，一行一个 */
function targets(dir, device) {
  const c = config(dir), log = builds(dir), out = [];
  for (const a of c.apps) for (const store of STORES) for (const edition of ['full', 'demo']) {
    const t = store === 'Steam' ? a[edition] : a.itch?.[edition] ? { target: a.itch.target, channel: a.itch[edition] } : null;
    if (!t) continue;
    const last = log.filter(b => b.app === a.id && b.edition === edition && b.store === store).sort((x, y) => String(y.at).localeCompare(String(x.at)))[0] || null, game = a.dirs?.[device] || '';
    out.push({ id: `${a.id}|${edition}|${store}`, app: a.id, name: a.name, edition, editionName: EDITIONS[edition], store, dir: game, here: !!game && fs.existsSync(game), version: versionOf(game), exe: a.exe || '', exportScript: a.exportScript || '', ...t, last });
  }
  return out;
}
const one = (dir, device, id) => { const t = targets(dir, device).find(x => x.id === id); if (!t) throw new Error('没有这个上传目标'); return t; };

/** 加一个目标或改它 */
function save(dir, a, device) {
  const c = config(dir), edition = EDITIONS[a.edition] ? a.edition : '', store = STORES.includes(a.store) ? a.store : '', name = text(a.name, 40), game = String(a.dir || '').trim();
  if (!edition || !store) throw new Error('选一下版本和平台');
  let app = c.apps.find(x => x.id === a.app);
  if (!app) { if (!name) throw new Error('写一下游戏名'); if (c.apps.some(x => x.name === name)) throw new Error(`《${name}》已经有了，在「游戏」里选它`); app = { id: newId(), name, dirs: {} }; c.apps.push(app); }
  if (game && !fs.existsSync(game)) throw new Error('这台电脑上没有这个游戏文件夹');
  if (game) app.dirs = { ...app.dirs, [device]: path.resolve(game) };
  const inside = v => { const s = text(v).replace(/\\/g, '/'); if (s && (path.isAbsolute(s) || s.split('/').includes('..'))) throw new Error('导出脚本、导出的文件夹写游戏文件夹里面的相对路径'); return s; };
  app.exe = text(a.exe) || app.exe || ''; app.exportScript = inside(a.exportScript) || app.exportScript || '';
  if (!app.exe) throw new Error('写一下主程序的文件名');
  if (store === 'Steam') {
    const t = { appId: text(a.appId, 12), depotId: text(a.depotId, 12), content: inside(a.content) };
    if (!/^\d+$/.test(t.appId) || !/^\d+$/.test(t.depotId)) throw new Error('App 和 depot 编号都是数字，在 Steamworks 里看');
    if (!t.content) throw new Error('写一下导出到哪个文件夹');
    app[edition] = t;
    if (a.account !== undefined) { if (!text(a.account, 60)) throw new Error('写一下上传用的 Steam 账号'); c.account = text(a.account, 60); }
    if (a.publishSteamId !== undefined) { const s = text(a.publishSteamId, 20); if (s && !/^\d{17}$/.test(s)) throw new Error('SteamID 是 17 位数字'); c.publishSteamId = s; }
  } else {
    const target = text(a.target, 80), channel = text(a.channel, 40);
    if (!/^[\w-]+\/[\w-]+$/.test(target)) throw new Error('itch 项目写成 用户名/项目名');
    if (!/^[\w-]+$/.test(channel)) throw new Error('频道只能用英文、数字和横线，比如 windows');
    app.itch = { ...app.itch, target, [edition]: channel };
  }
  writeJson(file(dir, 'upload.json'), c);
  return `${app.id}|${edition}|${store}`;
}
function record(dir, r) {
  const list = builds(dir), x = { id: newId(), app: r.app, edition: r.edition, store: r.store, version: text(r.version, 30), build: text(r.build, 20), commit: text(r.commit, 40), at: r.at || new Date().toISOString() };
  const old = list.find(b => b.store === x.store && b.app === x.app && b.edition === x.edition && b.build === x.build);
  if (old) return old;
  list.push(x); writeJson(file(dir, 'builds.json'), list);
  return x;
}

// ---------------------------------------------------------------- Steam 上的构建（发行商 key）
const field = (o, ...names) => { for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) if (names.includes(k.replace(/_/g, '').toLowerCase())) return v; };
const rows = o => (Array.isArray(o) ? o.map(v => ['', v]) : Object.entries(o || {})).filter(([, v]) => v && typeof v === 'object');
function steam({ key, fetch, limit = 60e3 }) {
  const need = () => { const k = key(); if (!k) throw new Error('这台电脑没有 Steam 发行商 key，看不了构建'); return k; };
  const denied = s => (s === 401 || s === 403 ? 'Steam 不认这个发行商 key，或者它没有这个 App 的权限' : `Steam 回了 HTTP ${s}`);
  const send = async (u, o) => { try { return await fetch(u, { ...o, signal: AbortSignal.timeout(limit) }); } catch { throw new Error('连不上 Steam，看看网络和代理'); } };   // 原话里可能带着 key，不往外说
  const get = async (name, q) => { const r = await send(`${API}${name}/v1/?${new URLSearchParams({ key: need(), ...q })}`); if (!r.ok) throw new Error(denied(r.status)); return (await r.json()).response; };
  async function branches(appid) {
    return rows(field(await get('GetAppBetas', { appid }), 'betas')).map(([k, v]) => ({ name: k && !/^\d+$/.test(k) ? k : text(field(v, 'name', 'betakey')), build: String(field(v, 'buildid') ?? ''), about: text(field(v, 'description')) })).filter(b => b.name);
  }
  async function list(appid, count = 20) {
    const [r, br] = await Promise.all([get('GetAppBuilds', { appid, count }), branches(appid)]);
    return { branches: br, builds: rows(field(r, 'builds')).map(([k, v]) => { const id = String(field(v, 'buildid') || k), t = Number(field(v, 'creationtime', 'timecreated', 'timestamp')); return { id, about: text(field(v, 'description')), at: t ? new Date(t * 1000).toISOString() : '', on: br.filter(b => b.build === id).map(b => b.name) }; }).filter(b => /^\d+$/.test(b.id)).sort((a, b) => b.id - a.id) };
  }
  /** 设为上线。confirm 要和三样都对上，防点错行；201 = 还要在手机令牌里确认 */
  async function setLive({ appId, build, branch, confirm, steamId }) {
    if (!/^\d+$/.test(appId) || !/^\d+$/.test(build) || !branch) throw new Error('App、构建、分支要齐');
    if (confirm !== `${appId}/${build}/${branch}`) throw new Error('确认的和要执行的不一致，没有执行');
    if (branch === 'public' && !/^\d{17}$/.test(steamId || '')) throw new Error('设到 public 要先在「改」里填发布账号的 SteamID');
    const r = await send(`${API}SetAppBuildLive/v2/`, { method: 'POST', body: new URLSearchParams({ key: need(), appid: appId, buildid: build, betakey: branch, ...(steamId ? { steamid: steamId } : {}) }) });
    if (r.status === 201) return { confirm: true, text: `还差一步：用发布账号在 Steam 手机令牌里确认，${build} 才会上线` };
    if (!r.ok) throw new Error(denied(r.status));
    return { confirm: false, text: `${build} 已经在 ${branch} 上线` };
  }
  return { ready: () => !!key(), branches, list, setLive };
}

// ---------------------------------------------------------------- 上传
const q = s => `'${String(s).replace(/'/g, "''")}'`;
/**
 * dataDir()、device()；local()：这台放临时文件的文件夹；script(插件, 文件)、tool(名字)：plugins.js 给的
 * notebook()：工作台命令，有就把 BuildID 也记进它的更新日志；changed()：状态变了叫一声；open：测试时换掉开窗口的
 */
function make({ dataDir, device, local, script, tool, notebook = () => '', changed = () => {}, open = null, limit = 60 * 60e3 }) {
  const job = { busy: false, id: '', label: '', step: '', error: '', done: '' };
  let child = null, late = false;
  const ready = t => { if (!t.here) throw new Error('这台电脑上没有这个游戏的文件夹，点「改」选一下'); if (!t.version) throw new Error('游戏文件夹里读不到版本号（project.godot）'); };
  const needTool = (name, plugin) => { const f = tool(name); if (!f) throw new Error(`先在「工具」页的插件里装「${plugin}」`); return f; };

  /** 开一个看得见的窗口：steamcmd 可能要用户输密码和令牌。借 Start-Process 开，直接起的窗口没有输入，一闪就没 */
  const show = open || ((ps1, cwd) => new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `Start-Process powershell.exe -WorkingDirectory ${q(cwd)} -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-NoExit','-File',${q(`"${ps1}"`)}`], { windowsHide: true, timeout: 30e3 }, e => (e ? reject(new Error('窗口没开起来')) : resolve()))));
  async function steamWindow(id, login) {
    const t = one(dataDir(), device(), id), c = config(dataDir());
    if (t.store !== 'Steam') throw new Error('这个不是 Steam 的');
    if (!c.account) throw new Error('还没填上传用的 Steam 账号，点「改」');
    if (!login) ready(t);
    const cmd = needTool('steamcmd', 'Steam 上传'), run = newId(), folder = local(), args = { SteamCmd: cmd, Account: c.account };
    fs.mkdirSync(folder, { recursive: true });
    if (!login) Object.assign(args, { Game: t.dir, AppId: t.appId, DepotId: t.depotId, Content: t.content, Exe: t.exe, Record: path.join(folder, `${run}.done.json`), ...(t.exportScript ? { ExportScript: t.exportScript } : {}), ...(notebook() ? { Notebook: notebook() } : {}) });
    const line = `& ${q(script('steam', 'steampipe.ps1'))} ${Object.entries(args).map(([k, v]) => `-${k} ${q(v)}`).join(' ')}${login ? ' -Login' : `${t.exportScript ? ' -Export' : ''}${t.edition === 'demo' ? ' -Demo' : ''}`}`;
    const ps1 = path.join(folder, `${run}.ps1`), title = login ? 'Steam 登录' : `上传《${t.name}》${t.editionName} ${t.version}`;
    if (!login) writeJson(path.join(folder, `${run}.todo.json`), { app: t.app, edition: t.edition, store: 'Steam', at: Date.now() });
    fs.writeFileSync(ps1, `\uFEFF$Host.UI.RawUI.WindowTitle = ${q(title)}\r\n${line}\r\n`);
    await show(ps1, t.here ? t.dir : folder);
    return run;
  }
  /** 收回窗口里传完的结果，记成一条；一天前的残留清掉 */
  function collect() {
    let names = []; try { names = fs.readdirSync(local()); } catch { return []; }
    const got = [];
    for (const n of names.filter(x => x.endsWith('.todo.json'))) {
      const base = path.join(local(), n.slice(0, -10)), todo = readJson(base + '.todo.json', null);
      let r = null; try { r = readJson(base + '.done.json', null); } catch { continue; }   // 还没写完
      if (r?.build) got.push(record(dataDir(), { ...todo, ...r, at: new Date().toISOString() }));
      if (r || Date.now() - todo.at > 24 * 3600e3) for (const e of ['.todo.json', '.done.json', '.ps1']) fs.rmSync(base + e, { force: true });
    }
    return got;
  }
  const waiting = () => { try { return fs.readdirSync(local()).some(n => n.endsWith('.todo.json')); } catch { return false; } };

  /** itch 不用输东西，后台传，进度写在页面上 */
  async function itch(id, login) {
    if (job.busy) throw new Error(`还在跑：${job.label}`);
    const t = one(dataDir(), device(), id);
    if (t.store !== 'itch.io') throw new Error('这个不是 itch.io 的');
    if (!login) ready(t);
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script('butler', 'itchpush.ps1'), '-Butler', needTool('butler', 'itch.io 上传'), ...(login ? ['-Login'] : ['-Game', t.dir, '-Target', t.target, '-Channel', t.channel, '-Export', ...(t.edition === 'demo' ? ['-Demo'] : [])])];
    Object.assign(job, { busy: true, id, label: login ? 'itch 登录' : `《${t.name}》${t.editionName} ${t.version}`, step: login ? '去浏览器里点授权' : '在导出', error: '', done: '' }); late = false; changed();
    let out = '';
    const code = await new Promise(resolve => {
      child = spawn('powershell.exe', args, { cwd: t.here ? t.dir : undefined, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const add = d => { out = (out + d).slice(-40000); const l = d.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean).at(-1); if (l && !login) { job.step = l.slice(0, 80); changed(); } };
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data', add); child.stderr.on('data', add);
      const timer = setTimeout(() => { late = true; stop(); }, login ? 5 * 60e3 : limit);
      child.on('error', e => { clearTimeout(timer); out += e.message; resolve(-1); });
      child.on('close', c => { clearTimeout(timer); resolve(c); });
    });
    child = null;
    const last = out.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean).at(-1) || '', n = [...out.matchAll(/#(\d+)\s*\|\s*[\d.]+\s*\|/g)].at(-1)?.[1] || [...out.matchAll(/√\s*#(\d+)/g)].at(-1)?.[1] || '';
    if (code !== 0) job.error = late ? '等太久，停掉了' : job.stopped ? '停下了' : `没传成：${last.slice(0, 160) || '没说原因'}`;
    else if (login) job.done = '登录好了';
    else { if (n) record(dataDir(), { app: t.app, edition: t.edition, store: 'itch.io', version: t.version, build: n }); job.done = n ? `传好了，itch 上的编号 ${n}` : '传好了，没读到 itch 的编号'; }
    Object.assign(job, { busy: false, step: '', stopped: false }); changed();
  }
  const stop = () => { if (child?.pid) { job.stopped = true; execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); } };
  return { job, steamWindow, collect, waiting, itch, stop };
}

module.exports = { make, steam, targets, one, save, record, builds, config, versionOf, EDITIONS, STORES };
