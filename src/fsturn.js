// 同一轮事件里每个文件只读一次的 fs。用法和 fs 一样：const fs = require('./fsturn')。
//
// 为什么：一次全刷新要问 bot、收件箱、团队、项目……每处都自己从盘上读，设备登记表一次被读 150 遍，
// 1268 次读里只有 161 个不同的文件，主进程卡 1.6 秒，窗口点什么都得等（12-22 用真实数据量的）。
//
// 不会读到旧的：
//   只在这一轮里记着，setImmediate 一到就清空，下一轮重新读盘；
//   本进程不管哪里写了文件（下面把 fs 的写函数都包了一层），马上清空；
//   别的程序写的（git 拉下来的）：sync.js 每次 git 跑完调 clear()。
const fs = require('fs');

const seen = new Map();
let armed = false, at = 0;
const MAX_MS = 1000;   // 一轮拖太久也重读
function clear() { if (seen.size) seen.clear(); }
function once(key, read) {
  if (seen.size && Date.now() - at > MAX_MS) seen.clear();
  if (seen.has(key)) return seen.get(key);
  const v = read();   // 抛错的不记
  if (!seen.size) at = Date.now();
  seen.set(key, v);
  if (!armed) { armed = true; setImmediate(() => { armed = false; clear(); }); }   // 不能 unref：那样空闲时会等到下一个事件跑完才清，正好让它读到旧的
  return v;
}

const WRITES = ['writeFileSync', 'appendFileSync', 'renameSync', 'rmSync', 'unlinkSync', 'rmdirSync', 'mkdirSync', 'copyFileSync', 'cpSync', 'utimesSync', 'truncateSync', 'writeSync', 'symlinkSync', 'linkSync', 'mkdtempSync'];
for (const k of WRITES) {
  const real = fs[k];
  if (typeof real !== 'function') continue;
  const wrapped = function (...a) { clear(); try { return real.apply(this, a); } finally { clear(); } };
  fs[k] = Object.assign(wrapped, real);
}
require('module').syncBuiltinESMExports();

const turn = Object.create(fs);   // 没改的都落到真的 fs 上（测试里临时换掉的也认）
turn.readFileSync = (p, o) => (typeof p === 'string' && (o === 'utf8' || o === 'utf-8') ? once(`r|${p}`, () => fs.readFileSync(p, 'utf8')) : fs.readFileSync(p, o));
turn.existsSync = p => (typeof p === 'string' ? once(`e|${p}`, () => fs.existsSync(p)) : fs.existsSync(p));
turn.statSync = (p, o) => (typeof p === 'string' && !o ? once(`s|${p}`, () => fs.statSync(p)) : fs.statSync(p, o));
turn.lstatSync = (p, o) => (typeof p === 'string' && !o ? once(`l|${p}`, () => fs.lstatSync(p)) : fs.lstatSync(p, o));
turn.readdirSync = (p, o) => {
  if (typeof p !== 'string' || (o && (typeof o !== 'object' || o.recursive || o.encoding))) return fs.readdirSync(p, o);
  return once(`d${o?.withFileTypes ? 't' : ''}|${p}`, () => fs.readdirSync(p, o)).slice();   // 调用的人会原地排序，给副本
};
turn.clear = clear;
module.exports = turn;
