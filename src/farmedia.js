// 稿子的素材文件夹（editorial-media/<事>）只在配图的那台电脑上；用户在另一台填稿子时，从那台拿一份过来。
// 走 link.js 的 ask，只读、只给这篇的素材。拿来的记在 .from.json：没动过的才跟着那台更新，本机改过的不盖；本机自己配的（没有 .from.json）不去拿。
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const KEEP = /\.(jpe?g|png|gif|webp|mp4|txt|md)$|^小红书_可编辑\.html$/i, PIC = /\.(jpe?g|png|gif|webp)$/i, LIST = '图单.json', FROM = '.from.json';
const MOST = 60 * 1024 * 1024, ALL = 400 * 1024 * 1024, STEP = 5 * 1024 * 1024;   // 一个文件、一篇、一趟（转成字以后要小于 link.js 的 MAX_REPLY）
const sha = b => crypto.createHash('sha1').update(b).digest('hex'), json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const inside = (dir, f) => { const r = path.relative(dir, f); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.replace(/\\/g, '/') : ''; };
const listOf = dir => (fs.existsSync(dir) ? [dir, ...fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name))].map(d => path.join(d, LIST)).find(f => fs.existsSync(f)) : '') || '';

/** 小红书那一套：「小红书_<稿名>」文件夹，里面是编好号的图和「文字.txt」。有几份取最新的，没有就是 '' */
function xhsDir(dir) {
  const at = listOf(dir), when = d => fs.statSync(path.join(d, '文字.txt'), { throwIfNoEntry: false })?.mtimeMs || 0;
  return [...new Set([dir, at && path.dirname(at)])].filter(d => d && fs.existsSync(d)).flatMap(d => fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && /^小红书_/.test(e.name)).map(e => path.join(d, e.name)))
    .filter(d => when(d) && fs.readdirSync(d).some(f => PIC.test(f))).sort((a, b) => when(b) - when(a))[0] || '';
}
/** 那一套里的图，按发的顺序：封面最前，尾页、作者卡片最后，中间按编号（「小红书_封面」照名字排会落到 08 后面） */
function cardsOf(dir) {
  const at = f => (/封面|cover/i.test(f) ? 0 : /尾页|作者卡片|结尾/.test(f) ? 2 : 1);
  return fs.readdirSync(dir).filter(f => PIC.test(f)).sort((a, b) => at(a) - at(b) || a.localeCompare(b, 'zh', { numeric: true }));
}
/** X 的 5:2 封面，在「封面_<稿名>」文件夹里：X_5x2.png、X英文_5x2.png */
const covers = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && /^(封面_|_封面制作$)/.test(e.name)).sort((a, b) => a.name.startsWith('_') - b.name.startsWith('_')).flatMap(e => fs.readdirSync(path.join(dir, e.name)).filter(f => /^X(英文)?_5x2\.(png|jpe?g)$/i.test(f)).map(f => path.join(dir, e.name, f))) : []);
/** 有图单的那台：这篇有哪些文件。图单里的路径换成这个文件夹里的相对路径，指到别处的图（作者卡片这些）放进「别处」 */
function shelf(dir) {
  const at = listOf(dir), list = at && json(at); if (!list) return null;
  const files = new Map(), base = path.dirname(at);
  const add = (rel, file) => { const s = fs.statSync(file, { throwIfNoEntry: false }); if (s?.isFile() && s.size && s.size <= MOST) files.set(rel, file); };
  for (const d of new Set([dir, base])) for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isFile() && KEEP.test(e.name) && !/^[_.]/.test(e.name)) { const f = path.join(d, e.name); add(inside(dir, f), f); }
  const red = xhsDir(dir); if (red) for (const f of fs.readdirSync(red)) if (PIC.test(f) || /\.txt$/i.test(f)) add(inside(dir, path.join(red, f)), path.join(red, f));
  for (const f of covers(dir)) add(inside(dir, f), f);
  // 素材盘里要的各种比例（公众号方图、拼合图…），名字以平台开头的
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && /封面/.test(d.name) && !/候选/.test(d.name)) for (const f of fs.readdirSync(path.join(dir, d.name))) if (PIC.test(f) && /^(小红书|小黑盒|公众号|公众号贴图|X)_/.test(f)) add(inside(dir, path.join(dir, d.name, f)), path.join(dir, d.name, f));
  const move = x => {
    if (typeof x !== 'string' || !PIC.test(x)) return x;
    const f = path.resolve(base, x), rel = inside(dir, f) || `别处/${sha(f.toLowerCase()).slice(0, 6)}_${path.basename(f)}`; add(rel, f); return files.has(rel) ? rel : x;
  };
  const out = { ...list, images: (Array.isArray(list.images) ? list.images : []).map(g => (g && typeof g === 'object' ? { ...g, file: move(g.file) } : g)), ...(list.cover ? { cover: move(list.cover) } : {}), ...(list.top && typeof list.top === 'object' ? { top: Object.fromEntries(Object.entries(list.top).map(([k, v]) => [k, move(v)])) } : {}) };
  return { files, list: Buffer.from(JSON.stringify(out, null, 2)) };
}
/** 那台来问：不带 file = 有哪些；带了 = 这个文件从 at 起的一段。只给列出来的 */
function answer(dir, { file, at = 0 } = {}) {
  const s = shelf(dir); if (!s) return null;
  const read = rel => (rel === LIST ? s.list : s.files.has(rel) ? fs.readFileSync(s.files.get(rel)) : null);
  if (file === undefined) return [LIST, ...s.files.keys()].map(rel => { const b = read(rel); return { rel, size: b.length, sha: sha(b) }; });
  const b = read(String(file)); if (!b) throw new Error('没有这个文件');
  return b.subarray(Number(at) || 0, (Number(at) || 0) + STEP).toString('base64');
}

/** 没图的那台：去 peers 里找。ask(peer, {file, at}) 问一台。返回 ''（本机的就行、拿到了）或者没拿到的原因 */
async function pull(dir, { peers, ask }) {
  const mark = path.join(dir, FROM), had = json(mark);
  if (!had && listOf(dir)) return '';
  let off = '';
  for (const p of peers) {
    let l; try { l = await ask(p, {}); } catch (e) { if (e.off) off ||= p.name; continue; }   // 旧版不认得：当它没有
    if (!Array.isArray(l) || !l.length) continue;
    const got = { ...had?.files }; let sum = 0;
    // 图单最后写：写上了就说明图都在了
    for (const f of [...l.filter(f => f.rel !== LIST), ...l.filter(f => f.rel === LIST)]) {
      const rel = String(f.rel), to = path.resolve(dir, rel);
      if (inside(dir, to) !== rel || !(rel === LIST || KEEP.test(path.basename(rel))) || !(f.size > 0 && f.size <= MOST) || (sum += f.size) > ALL) continue;
      const now = fs.existsSync(to) ? sha(fs.readFileSync(to)) : ''; if (now === f.sha) { got[rel] = f.sha; continue; }
      if (now && now !== got[rel]) continue;   // 这台改过的，留着
      const parts = []; let n = 0;
      try { while (n < f.size) { const b = Buffer.from(String(await ask(p, { file: rel, at: n })), 'base64'); if (!b.length) break; parts.push(b); n += b.length; } } catch { return `图从 ${p.name} 拿到一半断了`; }
      const b = Buffer.concat(parts); if (sha(b) !== f.sha) return `图从 ${p.name} 拿来对不上，再试一次`;
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(`${to}.part`, b); fs.renameSync(`${to}.part`, to); got[rel] = f.sha;
      fs.writeFileSync(mark, JSON.stringify({ from: p.name, files: got }));
    }
    fs.writeFileSync(mark, JSON.stringify({ from: p.name, files: got }));
    return '';
  }
  return off && !had ? `${off} 没连上，图可能在那台` : '';
}
module.exports = { answer, pull, xhsDir, cardsOf, covers };
