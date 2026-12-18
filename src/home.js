// 一个根目录（12-18 用户：插件、数据都放到 Mass 目录下面，不要散在外面）：
//   <根>\app    程序。每次更新整个删掉重装（安装包的 customInit 把装的位置定在 \app）
//   <根>\data   数据目录（原来的 D:\MassData，跟着 GitHub 同步）
//   <根>\local  这台电脑自己的东西（原来的 %APPDATA%\Mass：引擎、键鼠、浏览器登录、密钥、本机设置）
// 只在装好的版本、而且程序就在 \app 里时生效；开发版、还没换到 \app 的旧装法照旧。
// 第一次从 \app 启动时把旧位置的东西搬过来：同一个盘直接改名，跨盘先复制、核对、再删旧的；搬不动（比如资源管理器开着那个文件夹）就这次照旧用旧位置，下次再搬。
const fs = require('fs');
const path = require('path');

// 浏览器缓存：可以重建，跨盘搬的时候不复制
const CACHE = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'GPUPersistentCache', 'Crashpad']);

/** 程序在 <根>\app\Mass.exe 时返回 <根>，不然 null */
function rootOf(execPath) {
  const dir = path.dirname(execPath);
  return path.basename(dir).toLowerCase() === 'app' ? path.dirname(dir) : null;
}

function tally(dir, skip = () => false) {
  let files = 0, bytes = 0;
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (skip(p)) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { files++; bytes += fs.statSync(p).size; }
    }
  };
  walk(dir);
  return { files, bytes };
}

/** 搬一个文件夹：先试改名；跨盘就复制 + 核对文件数和大小 + 删旧的。返回 'renamed' / 'copied'，搬不动抛错（旧的原样留着） */
function moveDir(from, to, { skipTop = new Set() } = {}) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); return 'renamed'; } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  const skip = p => path.dirname(p) === from && skipTop.has(path.basename(p));
  const want = tally(from, skip);
  try {
    fs.cpSync(from, to, { recursive: true, preserveTimestamps: true, filter: src => !skip(src) });
    const got = tally(to);
    if (got.files !== want.files || got.bytes !== want.bytes) throw new Error(`复制不全：${got.files}/${want.files} 个文件`);
  } catch (e) {
    try { fs.rmSync(to, { recursive: true, force: true }); } catch {}
    throw e;
  }
  // 复制核对过就算搬好了；旧的删不干净（12-18：键鼠共享的程序从旧位置跑着、关了 Mass 它还在）不算失败，剩下的以后再删
  return removeOld(from) ? 'copied' : 'copied-left';
}

function removeOld(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); return true; } catch {}
  // git 的对象文件是只读的，Windows 上 Node 删只读文件报 EPERM（12-18 github-sync 卡在这）：去掉只读再删
  const writable = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      try { if (e.isDirectory()) writable(p); else fs.chmodSync(p, 0o666); } catch {}
    }
  };
  try { writable(dir); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); return true; } catch { return false; }
}

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const under = (p, dir) => { const r = path.relative(dir, p); return !r.startsWith('..') && !path.isAbsolute(r); };

/** bot 的工作目录和允许的文件夹里写着旧数据目录的，换成新的（共用的 bot.json + 这台电脑自己的 at/<编号>.json） */
function rewritePaths(dataDir, oldData, me) {
  const swap = p => typeof p === 'string' && p && under(p, oldData) ? path.join(dataDir, path.relative(oldData, p)) : p;
  const botsDir = path.join(dataDir, 'bots');
  let n = 0;
  if (!fs.existsSync(botsDir)) return 0;
  for (const id of fs.readdirSync(botsDir)) {
    for (const file of [path.join(botsDir, id, 'bot.json'), me && path.join(botsDir, id, 'at', `${me}.json`)].filter(Boolean)) {
      let j;
      try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const before = JSON.stringify(j);
      if (j.workdir) j.workdir = swap(j.workdir);
      if (Array.isArray(j.allow)) j.allow = j.allow.map(swap);
      if (JSON.stringify(j) !== before) { fs.writeFileSync(file, JSON.stringify(j, null, 2)); n++; }
    }
  }
  return n;
}

/**
 * 启动最早调（单实例锁、浏览器缓存都在 userData 里，得先定好位置）。
 * 返回 { root, local, data } 或 null（开发版 / 程序不在 \app 里）。
 */
function setup(app, { execPath = process.execPath } = {}) {
  if (!app.isPackaged || process.env.MASS_NO_HOME) return null;
  const root = rootOf(execPath);
  if (!root) return null;
  const local = path.join(root, 'local'), data = path.join(root, 'data');
  const log = [];
  const note = t => log.push(`${new Date().toISOString()} ${t}`);
  // 1. 本机的东西
  const oldLocal = app.getPath('userData');
  if (!same(oldLocal, local)) {
    if (!fs.existsSync(local) && fs.existsSync(oldLocal)) {
      try {
        const how = moveDir(oldLocal, local, { skipTop: CACHE });
        note(`本机文件 ${oldLocal} → ${local}：${how}`);
        if (how === 'copied-left') fs.writeFileSync(path.join(local, 'move-left.json'), JSON.stringify([oldLocal]));
      }
      catch (e) { note(`本机文件没搬成，这次照旧用 ${oldLocal}：${e.message}`); return finish(null, oldLocal); }
    }
    app.setPath('userData', local);
  }
  // 上次搬完删不掉的旧文件夹：再删一次（复制早核对过了）
  const leftFile = path.join(local, 'move-left.json');
  if (fs.existsSync(leftFile)) {
    let left = [];
    try { left = JSON.parse(fs.readFileSync(leftFile, 'utf8')); } catch {}
    left = left.filter(d => fs.existsSync(d) && !removeOld(d));
    if (left.length) fs.writeFileSync(leftFile, JSON.stringify(left)); else { fs.rmSync(leftFile, { force: true }); note('旧文件夹删干净了'); }
  }
  // 2. 数据目录：只搬默认位置的（用户自己挑过别处的不动）
  const settingsFile = path.join(local, 'settings.json');
  let s = {};
  try { s = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch {}
  const legacy = ['D:\\MassData', path.join(app.getPath('documents'), 'MassData')];
  const cur = s.dataDir;
  if (cur && !same(cur, data) && legacy.some(l => same(l, cur)) && fs.existsSync(cur) && !fs.existsSync(data)) {
    try {
      note(`数据 ${cur} → ${data}：${moveDir(cur, data)}`);
      let me = null;
      try { me = JSON.parse(fs.readFileSync(path.join(local, 'device.json'), 'utf8')).id; } catch {}
      note(`改了 ${rewritePaths(data, cur, me)} 个 bot 的文件夹路径`);
      s.dataDir = data;
    } catch (e) { note(`数据没搬成，这次照旧用 ${cur}：${e.message}`); }
  } else if (!cur) s.dataDir = data;
  if (s.dataDir !== cur) { fs.mkdirSync(local, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2)); }
  return finish({ root, local, data });

  function finish(r, dir = local) {
    if (log.length) try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, 'move.log'), log.join('\n') + '\n'); } catch {}
    return r;
  }
}

module.exports = { setup, rootOf, moveDir, rewritePaths, removeOld };
