// 同一轮事件里每个文件只读一次的 fs。用法和 fs 一样：const fs = require('./fsturn')。
//
// 为什么：一次全刷新要问 bot、收件箱、团队、项目……每处都自己从盘上读，设备登记表一次被读 150 遍，
// 1268 次读里只有 161 个不同的文件，主进程卡 1.6 秒，窗口点什么都得等（12-22 用真实数据量的）。
//
// 不会读到旧的：
//   只在这一轮里记着，setImmediate 一到就清空，下一轮重新读盘；
//   本进程不管哪里写了文件（下面把 fs 的写函数都包了一层），马上清空；
//   别的程序写的（git 拉下来的）：sync.js 每次 git 跑完调 clear()。
//
// 跨轮再省一层（12-23，几百个小文件每次刷新都重读，一次 100～200 毫秒）：文字内容留着，每轮只看一眼修改时间、
// 大小和文件号，都没变就不重读。两秒内刚改过的不信，照旧重读（怕同一瞬间又改了一次）。
const fs = require('fs');

const seen = new Map();
let armed = false, at = 0;
const MAX_MS = 1000;   // 一轮拖太久也重读
let gen = 0;
function clear() { gen++; if (seen.size) seen.clear(); }
function once(key, read) {
  if (seen.size && Date.now() - at > MAX_MS) seen.clear();
  if (seen.has(key)) return seen.get(key);
  const g = gen, v = read();   // 抛错的不记
  if (g !== gen) return v;   // 算到一半有人写了文件：这份不留
  if (!seen.size) at = Date.now();
  seen.set(key, v);
  if (!armed) { armed = true; setImmediate(() => { armed = false; clear(); }); }   // 不能 unref：那样空闲时会等到下一个事件跑完才清，正好让它读到旧的
  return v;
}

const kept = new Map();   // 路径 → { tag, text }
let size = 0;
const KEEP_MAX = 64e6, FRESH_MS = 2000;
// 在不在、多大、是不是链接，一轮只问盘一次；没有的文件记 null，不抛错（抛一次错比问一次盘还贵）
const linkOf = p => once(`l|${p}`, () => fs.lstatSync(p, { throwIfNoEntry: false }) || null);
const statOf = p => { const l = linkOf(p); return l?.isSymbolicLink() ? once(`x|${p}`, () => fs.statSync(p, { throwIfNoEntry: false }) || null) : l; };
function textOf(p) {
  let st = null;
  try { st = statOf(p); } catch { /* 看不了就直接读，该抛什么抛什么 */ }
  if (!st || !st.isFile()) return fs.readFileSync(p, 'utf8');
  const tag = `${st.mtimeMs}|${st.ctimeMs}|${st.size}|${st.ino}`, had = kept.get(p);
  if (had && had.tag === tag) return had.text;
  const text = fs.readFileSync(p, 'utf8');
  if (had) { size -= had.text.length; kept.delete(p); }
  if (Date.now() - st.mtimeMs > FRESH_MS) {
    if (size + text.length > KEEP_MAX) { kept.clear(); size = 0; }
    kept.set(p, { tag, text }); size += text.length;
  }
  return text;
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
turn.readFileSync = (p, o) => (typeof p === 'string' && (o === 'utf8' || o === 'utf-8') ? once(`r|${p}`, () => textOf(p)) : fs.readFileSync(p, o));
turn.existsSync = p => (typeof p === 'string' ? once(`e|${p}`, () => { try { return !!statOf(p); } catch { return fs.existsSync(p); } }) : fs.existsSync(p));
turn.statSync = (p, o) => (typeof p === 'string' && !o ? statOf(p) || fs.statSync(p) : fs.statSync(p, o));
turn.lstatSync = (p, o) => (typeof p === 'string' && !o ? linkOf(p) || fs.lstatSync(p) : fs.lstatSync(p, o));
turn.readdirSync = (p, o) => {
  if (typeof p !== 'string' || (o && (typeof o !== 'object' || o.recursive || o.encoding))) return fs.readdirSync(p, o);
  return once(`d${o?.withFileTypes ? 't' : ''}|${p}`, () => fs.readdirSync(p, o)).slice();   // 调用的人会原地排序，给副本
};
/** 从文件拼出来的东西也一轮只拼一次；key 带上数据目录。拿到的是同一份，要改就先复制 */
turn.memo = (key, make) => once(`m|${key}`, make);
/** 看一眼这个路径，没有就是 null */
turn.peek = linkOf;
let outer = 0;
/** git 动过数据目录：下面靠修改时间认变化的（folder.js）该再扫一遍了 */
turn.outside = () => outer;
turn.clear = touched => { if (touched) outer++; clear(); };
module.exports = turn;
