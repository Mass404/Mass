// 条目 → 游戏读的 JSON。_setup.json 的 export.files 写哪几类进哪个文件；组件里标了 game 的字段才出去，a.b 写成嵌套。
// 一个文件是一个数组，一条一个 { id: 代号, name, … }，按 id 排。引用写对方的代号。必填没填的不出去，列出来。
// 有自己导出程序的游戏（HVZ）写 export.command，这里只管叫它跑。
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const entries = require('./entries');

const safe = p => typeof p === 'string' && /\.json$/i.test(p) && !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..');
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// 和以前工作台写的一字不差：全角空格这类看不见的字符、4 字节的字（表情）写成 \uXXXX
const ODD = /(?! )[\p{Zs}\p{Zl}\p{Zp}\p{Co}\p{Cn}\u007f-\u009f]|[\u{10000}-\u{10ffff}]/gu;
const text = rows => `${JSON.stringify(rows, null, 2).replace(ODD, c => [...Array(c.length).keys()].map(i => `\\u${c.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')}`).join(''))}\n`;

function build(repo) {
  const book = entries.open(repo), out = { files: [], blockers: [], missing: [], off: [] }, covered = new Set(), seen = new Set();
  const files = book.setup.export?.files || [];
  if (!files.length) out.blockers.push('_setup.json 里还没写 export.files：哪几类导出到哪个文件');
  const keyOf = (r, who, d) => { const c = entries.cut(r); if (book.at.has(r)) return c.key; out.blockers.push(`「${who}」的「${d.name}」引用的条目不存在：${r}`); return null; };
  const turn = (d, v, who) => {
    if (d.type === 'ref' && typeof v === 'string') return keyOf(v, who, d);
    if (d.type === 'refs' && Array.isArray(v)) return v.filter(x => typeof x === 'string').map(x => keyOf(x, who, d));
    if (d.type === 'pool' && Array.isArray(v)) return v.filter(m => m && typeof m === 'object').map(m => (typeof m.target === 'string' ? { ...m, target: keyOf(m.target, who, d) } : m));
    return v;
  };
  const plain = v => v && typeof v === 'object' && !Array.isArray(v) && !JSON.isRawJSON(v);
  for (const f of files) {
    if (!safe(f.path)) { out.blockers.push(`导出的位置要是仓库里的 .json：${f.path}`); continue; }
    if (seen.has(f.path.toLowerCase())) { out.blockers.push(`导出的位置写了两次：${f.path}`); continue; }
    seen.add(f.path.toLowerCase());
    const rows = new Map();
    for (const cat of f.categories) {
      covered.add(cat); const c = book.cats.get(cat); if (!c) { out.blockers.push(`${f.path} 写的分类不存在：${cat}`); continue; }
      for (const e of c.list) {
        if (e.archived || e.isTemplate) continue;
        const row = { id: e.key, name: e.name }, lack = [];
        for (const p of entries.partsOf(book, e, `${cat}/${e.key}`)) for (const d of book.types.get(p.type)?.fields || []) {
          const v = p.values?.[d.key], none = entries.empty(v);
          if (none && d.requiredFor?.includes(cat)) lack.push(`${book.types.get(p.type).name} · ${d.name}`);
          if (!d.game?.trim() || none) continue;
          if (d.game === 'id' || d.game === 'name') { out.blockers.push(`「${d.name}」的游戏字段不能叫 ${d.game}：导出时已经有了`); continue; }
          const at = d.game.split('.').map(s => s.trim()).filter(Boolean); let o = row;
          for (const k of at.slice(0, -1)) o = plain(o[k]) ? o[k] : (o[k] = {});
          o[at.at(-1)] = turn(d, v, e.name);
        }
        if (lack.length) { out.missing.push({ id: `${cat}/${e.key}`, name: e.name, lack }); continue; }
        if (rows.has(e.key)) { out.blockers.push(`${f.path} 里代号重复：${e.key}（「${e.name}」）`); continue; }
        rows.set(e.key, row);
      }
    }
    const now = [...rows].sort((a, b) => order(a[0], b[0])).map(x => x[1]), to = path.join(repo, f.path);
    let old = []; try { old = JSON.parse(fs.readFileSync(to, 'utf8').replace(/^\uFEFF/, '')); } catch { /* 还没有，或者不是 JSON：都当新的写 */ }
    const flat = r => JSON.stringify(JSON.parse(JSON.stringify(r)), (k, v) => (plain(v) ? Object.fromEntries(Object.entries(v).sort((a, b) => order(a[0], b[0]))) : v));
    const had = new Map((Array.isArray(old) ? old : []).filter(x => x?.id !== undefined).map(x => [String(x.id), flat(x)]));
    out.files.push({ path: f.path, text: text(now), n: now.length, added: now.filter(r => !had.has(r.id)).map(r => r.id), gone: [...had.keys()].filter(k => !rows.has(k)), changed: now.filter(r => had.has(r.id) && had.get(r.id) !== flat(r)).map(r => r.id) });
  }
  for (const [cat, c] of book.cats) if ((c.group || '内容') === '内容' && !covered.has(cat)) { const n = c.list.filter(e => !e.archived && !e.isTemplate).length; if (n) out.off.push(`${c.name} ${n}`); }
  const seen2 = entries.check(book); out.notes = seen2.filter(x => x.soft).map(x => `${x.id}：${x.what}`);
  out.blockers.push(...seen2.filter(x => !x.soft && !/引用的条目不存在/.test(x.what)).map(x => `${x.id}：${x.what}`));
  out.blockers = [...new Set(out.blockers)];
  return out;
}
/** 有拦着的就一个都不写；内容没变的文件不动 */
function run(repo, { dry = false } = {}) {
  const r = build(repo); r.wrote = [];
  if (dry || r.blockers.length) return r;
  for (const f of r.files) {
    const to = path.join(repo, f.path); let was = null; try { was = fs.readFileSync(to, 'utf8'); } catch { /* 新文件 */ }
    if (was === f.text) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(`${to}.tmp`, f.text); fs.renameSync(`${to}.tmp`, to); r.wrote.push(f.path);
  }
  return r;
}
// ---- 游戏自己的导出程序：在仓库里跑，只看加 --dry；往外说一个 JSON：{ files: [{ path, added, changed, gone }], blockers, missing: [{ id, name, lack }], notes, off, wrote } 或 { error }
const command = repo => { const c = entries.open(repo).setup.export?.command; return Array.isArray(c) && c.length && c.every(x => typeof x === 'string' && x) ? c : null; };
const busy = new Map();   // 同一个仓库一次只跑一个：两个一起编译会互相锁住
function own(repo, { dry = false } = {}) {
  const c = command(repo), hard = entries.check(entries.open(repo)).filter(x => !x.soft).map(x => `${x.id}：${x.what}`), list = v => (Array.isArray(v) ? v : []);
  if (hard.length && !dry) return Promise.resolve({ files: [], blockers: hard, missing: [], notes: [], off: [], wrote: [] });
  const go = () => new Promise((done, fail) => {
    execFile(c[0], [...c.slice(1), ...(dry ? ['--dry'] : [])], { cwd: repo, windowsHide: true, timeout: 300000, maxBuffer: 1 << 28, encoding: 'utf8' }, (err, stdout, stderr) => {
      let t = null; try { t = JSON.parse(stdout.slice(Math.max(0, stdout.indexOf('{')))); } catch { /* 没跑到说话那一步 */ }
      if (t?.error) return fail(new Error(t.error));
      if (!t || !Array.isArray(t.files)) return fail(new Error(err?.code === 'ENOENT' ? `这台电脑上没有 ${c[0]}，导出不了` : err?.killed ? '导出程序跑了 5 分钟还没完，停掉了' : `导出程序没跑起来：${`${stdout}\n${stderr}`.trim().slice(-600) || err?.message || '什么都没说'}`));
      done({ files: t.files.map(f => ({ path: f.path, added: list(f.added), changed: list(f.changed), gone: list(f.gone) })), blockers: [...hard, ...list(t.blockers)], missing: list(t.missing).map(m => ({ ...m, lack: list(m.lack) })), notes: list(t.notes), off: list(t.off), wrote: list(t.wrote) });
    });
  });
  const p = (busy.get(repo) || Promise.resolve()).catch(() => {}).then(go); busy.set(repo, p); return p;
}
module.exports = { build, run, command, own };
