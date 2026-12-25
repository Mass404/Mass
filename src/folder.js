// 一个文件夹 = 一堆条目，一条一个文件。条目留在内存里，盘上变了的才重读。
//   自己写的当场更新；git 拉下来的、别的程序写的，靠扫一遍修改时间认出来：sync.js 每次动完 git 会让 fsturn.outside 加一，
//   没加的时候最多隔 20 秒也扫一次。几百个文件扫一遍 20 毫秒左右，全重读要几百毫秒，每次刷新都那样窗口会卡。
const fs = require('./fsturn');
const path = require('path');

const SWEEP = 20e3, held = new Map();   // 文件夹 → { at, seen, items: Map(文件名 → { tag, value }) }
const tagOf = st => `${st.mtimeMs}|${st.size}`;

/** parse(文字, 文件名) 返回条目；坏文件跳过，不影响别的 */
function open(dir, ext, parse) {
  let h = held.get(dir);
  if (!h) held.set(dir, h = { at: 0, seen: -1, items: new Map() });
  if (h.seen === fs.outside() && Date.now() - h.at < SWEEP) return h.items;
  const left = new Set(h.items.keys());
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith(ext)) continue;
    const st = fs.statSync(path.join(dir, f), { throwIfNoEntry: false });
    if (!st) continue;
    left.delete(f);
    const tag = tagOf(st);
    if (h.items.get(f)?.tag === tag) continue;
    try { h.items.set(f, { tag, value: parse(fs.readFileSync(path.join(dir, f), 'utf8'), f) }); } catch { h.items.delete(f); }
  }
  for (const f of left) h.items.delete(f);
  h.at = Date.now(); h.seen = fs.outside();
  return h.items;
}

/** 写一个文件，内存里那份跟着换 */
function put(dir, file, text, value) {
  const to = path.join(dir, file);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(to + '.tmp', text);
  fs.renameSync(to + '.tmp', to);
  held.get(dir)?.items.set(file, { tag: tagOf(fs.statSync(to)), value });
}
function drop(dir, file) {
  fs.rmSync(path.join(dir, file), { force: true });
  held.get(dir)?.items.delete(file);
}
/** 有哪几个子文件夹 */
const kids = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : []);

module.exports = { open, put, drop, kids };
