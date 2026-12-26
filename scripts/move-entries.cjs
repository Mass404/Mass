// 把一个游戏的条目从工作台搬进它自己的仓库（entries/）。工作台那边只读。
//   node scripts/move-entries.cjs <工作台目录> <项目代号> [游戏仓库]           搬，搬完自己核对
//   node scripts/move-entries.cjs <工作台目录> <项目代号> [游戏仓库] --check   只核对
// 游戏仓库不写就用工作台项目设置里的。里面已经有 entries/ 就不搬（退出 2）；核对不上退出 3。
// 核对两件事：每条每个字段能原样对回去；用新的导出一遍，和游戏里现在的文件一字不差。
const fs = require('fs'), path = require('path');
const entries = require('../src/entries'), game = require('../src/entrygame');
const [wb, code, to] = process.argv.slice(2).filter(a => !a.startsWith('--')), only = process.argv.includes('--check');
if (!wb || !code) { console.error('用法：node scripts/move-entries.cjs <工作台目录> <项目代号> [游戏仓库] [--check]'); process.exit(1); }

const lib = path.join(wb, 'projects', code, 'library'), rd = f => entries.read(fs.readFileSync(f, 'utf8'));
const dir = k => (fs.existsSync(path.join(lib, k)) ? fs.readdirSync(path.join(lib, k)).filter(f => f.endsWith('.json')).map(f => rd(path.join(lib, k, f))) : []);
const project = rd(path.join(wb, 'projects', code, 'project.json')), real = project.game, repo = to || real;
if (!repo || !fs.existsSync(repo)) { console.error(`没有这个游戏文件夹：${repo}`); process.exit(1); }
const meta = rd(path.join(lib, 'meta.json')), types = dir('component-types'), objs = dir('objects'), typeOf = new Map(types.map(t => [t.id, t]));
const notes = [], say = t => notes.push(t);

// ---- 编号：分类/代号
const id = new Map(), taken = new Set();
for (const o of [...objs].sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || (a.id < b.id ? -1 : 1))) {
  const base = String(o.code || o.name).trim(); let key = base;
  for (let n = 2; taken.has(`${o.category}/${key}`); n++) key = `${base}#${n}`;
  if (key !== base) say(`重名，加了序号：${o.category}/${key}`);
  taken.add(`${o.category}/${key}`); id.set(o.id, `${o.category}/${key}`);
}
const ref = (x, who) => { if (id.has(x)) return id.get(x); say(`引用的条目本来就不在：${who} → ${x}`); return x; };
const arts = project.export?.art || [];
const same = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };
/** notebook:art/… 已经原样导出在游戏里的，直接指向游戏里那份；别的先留着原来的写法 */
function art(a, who) {
  const g = arts.find(g => g.slot === a.slot && a.ref.startsWith(`notebook:${g.from}/`));
  if (g) { const file = `${g.to}/${a.ref.slice(`notebook:${g.from}/`.length)}`; if (same(path.join(lib, 'assets', a.ref.slice(9)), path.join(real, file))) return { slot: a.slot, file }; }
  say(`图没有对上游戏里的文件，留着原来的写法：${who} ${a.ref}`); return { slot: a.slot, file: a.ref };
}
const turn = (d, v, who) => (d?.type === 'ref' && typeof v === 'string' && v ? ref(v, who) : d?.type === 'refs' && Array.isArray(v) ? v.map(x => (typeof x === 'string' ? ref(x, who) : x)) : d?.type === 'pool' && Array.isArray(v) ? v.map(m => (typeof m?.target === 'string' ? { ...m, target: ref(m.target, who) } : m)) : v);
function convert(o) {
  const who = id.get(o.id), simple = !o.isTemplate && !o.template && o.components.every(c => c.id === c.type && !c.extra?.length && !c.removed) && new Set(o.components.map(c => c.type)).size === o.components.length;
  const parts = o.components.map(c => ({ id: c.id, type: c.type, values: Object.fromEntries(Object.entries(c.values || {}).map(([k, v]) => [k, turn(typeOf.get(c.type)?.fields.find(f => f.key === k), v, who)])), ...(c.extra?.length ? { extra: c.extra } : {}), ...(c.removed ? { removed: true } : {}) }));
  return entries.tidy({ key: entries.cut(who).key, name: o.name, archived: o.archived, isTemplate: o.isTemplate, template: o.template ? ref(o.template, who) : '', tags: o.tags, parts: simple ? Object.fromEntries(parts.map(p => [p.id, p.values])) : parts,
    art: (o.assets || []).map(a => art(a, who)), links: (o.links || []).map(l => ({ ...l, target: ref(l.target, who) })), notes: o.notes, legacy: o.legacy });
}

const cats = meta.categories.filter(c => objs.some(o => o.category === c.id) || (project.export?.files || []).some(f => f.categories.includes(c.id))).sort((a, b) => a.order - b.order);
const usedTypes = new Set([...objs.flatMap(o => o.components.map(c => c.type)), ...cats.flatMap(c => c.defaultComponents || [])]);
const setup = { categories: cats.map(c => ({ id: c.id, name: c.name, ...(c.group && c.group !== '内容' ? { group: c.group } : {}), ...(c.defaultComponents?.length ? { defaults: c.defaultComponents } : {}), ...(c.listGroupBy?.length ? { groupBy: c.listGroupBy } : {}), ...(c.listFilters?.length ? { filters: c.listFilters } : {}) })), export: { files: project.export?.files || [] } };
const kept = types.filter(t => usedTypes.has(t.id)).map(({ version, ...t }) => (t.description ? t : (({ description, ...x }) => x)(t))).sort((a, b) => (a.id < b.id ? -1 : 1));
const want = new Map(cats.map(c => [c.id, []])); for (const o of objs) want.get(o.category).push(convert(o));

if (!only) {
  if (fs.existsSync(entries.home(repo))) { console.error(`${repo} 里已经有 entries/ 了，没搬`); process.exit(2); }
  for (const [cat, list] of want) entries.putCat(repo, cat, list);
  entries.put(repo, entries.TYPES, kept);
  if (fs.existsSync(path.join(repo, 'project.godot'))) fs.writeFileSync(path.join(entries.home(repo), '.gdignore'), '');   // 仓库根就是 Godot 工程的：别让它去扫
  entries.put(repo, entries.SETUP, setup);   // 最后写它：有了它才算搬完
  console.log(`搬了 ${objs.length} 条，${cats.length} 类，${kept.length} 种组件（没人用的 ${types.length - kept.length} 种没搬）`);
}

// ---- 核对一：每条都能原样对回去
const book = entries.open(repo), back = new Map([...id].map(([a, b]) => [b, a])); let wrong = 0;
const bad = t => { if (wrong++ < 20) console.log(`  不对：${t}`); };
if (book.at.size !== objs.length) bad(`条数 ${book.at.size}，应该 ${objs.length}`);
const J = JSON.stringify, un = (d, v) => { const b = x => back.get(x) || x; return d?.type === 'ref' && typeof v === 'string' ? b(v) : d?.type === 'refs' && Array.isArray(v) ? v.map(b) : d?.type === 'pool' && Array.isArray(v) ? v.map(m => (typeof m?.target === 'string' ? { ...m, target: b(m.target) } : m)) : v; };
for (const o of objs) {
  const me = id.get(o.id), e = book.at.get(me); if (!e) { bad(`少了 ${me}`); continue; }
  for (const [k, a, b] of [['名字', o.name, e.name], ['归档', !!o.archived, !!e.archived], ['备注', o.notes || '', e.notes || ''], ['标签', o.tags || [], e.tags || []], ['模板', o.template || '', back.get(e.template) || ''], ['关联', o.links || [], (e.links || []).map(l => ({ ...l, target: back.get(l.target) || l.target }))], ['旧档', o.legacy || {}, e.legacy || {}], ['图', o.assets?.length || 0, e.art?.length || 0]]) if (J(a) !== J(b)) bad(`${me} ${k}`);
  const ps = entries.listOf(e); if (ps.length !== o.components.length) { bad(`${me} 组件数`); continue; }
  o.components.forEach((c, i) => { const p = ps[i], fs1 = typeOf.get(c.type)?.fields || []; if (p.id !== c.id || p.type !== c.type || J(p.extra || []) !== J(c.extra || [])) bad(`${me} 组件 ${c.id}`); const now = Object.fromEntries(Object.entries(p.values || {}).map(([k, v]) => [k, un(fs1.find(f => f.key === k), v)])); if (J(now) !== J(c.values || {})) bad(`${me} ${c.id} 的值`); });
}
console.log(`核对：${objs.length} 条，不对的 ${wrong} 处`);

// ---- 核对二：导出和游戏里现在的一字不差
if (project.export?.files?.length) {
  const r = game.build(repo); let differ = 0;
  for (const b of r.blockers.slice(0, 20)) console.log(`  拦着：${b}`);
  for (const f of r.files) { let now = ''; try { now = fs.readFileSync(path.join(real, f.path), 'utf8'); } catch { /* 没有 */ } if (now !== f.text) { differ++; let i = 0; while (i < now.length && now[i] === f.text[i]) i++; console.log(`  ${f.path}：加 ${f.added.length} 少 ${f.gone.length} 改 ${f.changed.length}；第一处不一样 …${J(now.slice(Math.max(0, i - 40), i + 40))} → ${J(f.text.slice(Math.max(0, i - 40), i + 40))}`); } }
  console.log(`导出：${r.files.length} 个文件，和游戏里现在的不一样的 ${differ} 个，拦着的 ${r.blockers.length} 处，缺必填的 ${r.missing.length} 条`);
  if (differ || r.blockers.length) wrong++;
}
const g = new Map(); for (const n of notes) { const k = n.split('：')[0]; g.set(k, [...(g.get(k) || []), n]); }
for (const [k, l] of g) console.log(`留意 ${k}：${l.length} 处，例如 ${l.slice(0, 3).map(x => x.slice(k.length + 1)).join('；')}`);
process.exit(wrong ? 3 : 0);
