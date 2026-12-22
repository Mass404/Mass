// bot 绑在哪台电脑上、它在那台的路径。不碰 electron，store / projects / main 共用，测试直接 require。
// 数据目录/bots/<bot>/place.json：{ device, name }。不放 bot.json：那里的未知字段一编辑就被抹掉。
// 数据目录/bots/<bot>/at/<设备>.json：{ workdir, allow }。
// 没有 place.json 的是老 bot，属于 Mass-PC；bot.json 里老的 workdir / allow（和项目的老 dirs）是 Mass-PC 上的路径。
const fs = require('./fsturn');
const path = require('path');

const LEGACY_NAME = 'Mass-PC';
const UNKNOWN = '另一台电脑';
// 「每台电脑」：place.json 的 device 写 *。哪台开着 Mass 就在哪台跑（主管用，照 Grok Bot：到哪都是同一个）
const EVERYWHERE = '*', EVERYWHERE_NAME = '每台电脑';

let ctx = null;   // { id, name, sync: () => 开了同步没有 }；没设（脚本、别的测试）就不分设备
function setup(c) { ctx = c || null; fs.clear?.(); }
const me = () => ctx?.id || '';
const myName = () => ctx?.name || '';

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const registry = dataDir => fs.memo(`registry|${dataDir}`, () => readRegistry(dataDir)).map(d => ({ ...d }));
function readRegistry(dataDir) {
  const dir = path.join(dataDir, 'devices');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readJson(path.join(dir, f), null)).filter(d => d && d.id);
}

const isLegacyName = name => String(name || '').toLowerCase() === LEGACY_NAME.toLowerCase();

/** 设备表里同名的几条只留最近报到的那条（重装、开发版会留下旧编号）；不同名字的照留 */
function latestPerName(dataDir) {
  const newest = new Map();
  for (const d of registry(dataDir)) {
    const key = String(d.name || d.id);
    const prev = newest.get(key);
    if (!prev || String(d.lastSeen || '') > String(prev.lastSeen || '')) newest.set(key, d);
  }
  return [...newest.values()];
}

/** 开发版不往数据目录的设备表里写自己（除非是专门测同步的 MASS_DEV_SYNC），免得给真数据留下幽灵设备 */
const shouldRegister = ({ packaged, devSync }) => !!packaged || !!devSync;

/**
 * 这台是不是老数据所属的那台。不记状态，每次现算，所以和两台谁先升级、谁先启动无关：
 * 叫 Mass-PC 就是；登记表里有别的 Mass-PC 就不是；都没有（别人的 Mass）时，没开同步或只登记了这一台才是。
 */
function legacyHere(reg) {
  if (isLegacyName(ctx.name)) return true;
  const others = reg.filter(d => d.id !== ctx.id);
  if (others.some(d => isLegacyName(d.name))) return false;
  return !ctx.sync() || !others.length;
}

function isLegacyDevice(dataDir, id, reg = registry(dataDir)) {
  if (!ctx) return true;
  if (id === ctx.id) return legacyHere(reg);
  return reg.some(d => d.id === id && isLegacyName(d.name));
}

const botDir = (dataDir, botId) => path.join(dataDir, 'bots', botId);
const placeFile = (dataDir, botId) => path.join(botDir(dataDir, botId), 'place.json');
const pathsFile = (dataDir, botId, device) => path.join(botDir(dataDir, botId), 'at', `${String(device).replace(/[^\w-]/g, '')}.json`);

/** 这个 bot 在哪台：{ device, name, here, bound }。bound = 明确绑过（有 place.json） */
function of(dataDir, botId) {
  if (!ctx) return { device: '', name: '', here: true, bound: false };
  const reg = registry(dataDir);
  const file = placeFile(dataDir, botId);
  if (fs.existsSync(file)) {
    const p = readJson(file, null);
    if (!p || typeof p.device !== 'string' || !p.device) return { device: '', name: UNKNOWN, here: false, bound: true };   // 读不懂：宁可不跑
    if (p.device === EVERYWHERE) return { device: EVERYWHERE, name: EVERYWHERE_NAME, here: true, bound: true, everywhere: true };
    return { device: p.device, name: reg.find(d => d.id === p.device)?.name || (p.device === ctx.id ? ctx.name : p.name || p.device), here: p.device === ctx.id, bound: true };
  }
  if (legacyHere(reg)) return { device: ctx.id, name: ctx.name, here: true, bound: false };
  const home = reg.filter(d => isLegacyName(d.name)).sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')))[0];
  return { device: home?.id || '', name: home?.name || UNKNOWN, here: false, bound: false };
}

/** 能绑的目标：本机，或登记表里有的设备 */
function checkTarget(dataDir, device) {
  if (device === EVERYWHERE) return;
  if (device !== me() && !latestPerName(dataDir).some(d => d.id === device)) throw new Error(`没有这台电脑：${device}`);
}

function set(dataDir, botId, device) {
  const name = device === EVERYWHERE ? EVERYWHERE_NAME : device === me() ? myName() : registry(dataDir).find(d => d.id === device)?.name || '';
  fs.writeFileSync(placeFile(dataDir, botId), JSON.stringify({ device, name }, null, 2));
}

const hasPaths = (dataDir, botId, device) => fs.existsSync(pathsFile(dataDir, botId, device));

/** bot 在某台上的 { workdir, allow }。raw 是 bot.json 原样。 */
function paths(dataDir, raw, device) {
  if (ctx) {
    if (device && hasPaths(dataDir, raw.id, device)) {
      const v = readJson(pathsFile(dataDir, raw.id, device), {});
      return { workdir: v.workdir || '', allow: Array.isArray(v.allow) ? v.allow : [] };
    }
    if (!isLegacyDevice(dataDir, device)) return { workdir: '', allow: [] };
  }
  return { workdir: raw.workdir || '', allow: raw.allow || [] };
}

function writePaths(dataDir, botId, device, { workdir, allow }) {
  const file = pathsFile(dataDir, botId, device);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ workdir, allow }, null, 2));
}

/** 这台的路径是不是就存在 bot.json 里（老数据所属的那台，且没有单独的 at 文件） */
const inBotJson = (dataDir, botId) => !ctx || (!hasPaths(dataDir, botId, ctx.id) && isLegacyDevice(dataDir, ctx.id));

/** 不在本机就抛错（聊天、立即运行、回复、整理记忆这些本机入口用） */
function needHere(dataDir, bot) {
  const at = of(dataDir, bot.id);
  if (!at.here) throw new Error(`${bot.name} 在 ${at.name} 上`);
}

/** 派活入口（ask_bot、task_send）用：原文交给调用方 */
function needDispatchable(dataDir, bot) {
  const at = of(dataDir, bot.id);
  if (!at.here) throw new Error(`${bot.name} 在 ${at.name} 上，跨设备派活还没做好`);
}

/** 定时到点了怎么办：skip 不归这台 / claim 老 bot 照旧 git 抢单 / direct 直接跑 */
function scheduleMode(dataDir, botId, syncOn) {
  const at = of(dataDir, botId);
  if (!at.here) return 'skip';
  return syncOn && (!at.bound || at.everywhere) ? 'claim' : 'direct';   // 每台都在的：抢单，同一个点只有一台跑
}

module.exports = { EVERYWHERE, EVERYWHERE_NAME, setup, me, myName, registry, latestPerName, shouldRegister, isLegacyDevice, of, checkTarget, set, hasPaths, paths, writePaths, inBotJson, needHere, needDispatchable, scheduleMode, UNKNOWN };
