// 把一个游戏的条目从工作台搬进它自己的仓库（entries/）。工作台那边只读。
//   node scripts/move-entries.cjs <工作台目录> <项目代号> [游戏仓库]           搬，搬完自己核对
//   node scripts/move-entries.cjs <工作台目录> <项目代号> [游戏仓库] --check   只核对
// 游戏仓库不写就用工作台项目设置里的。里面已经有 entries/ 就不搬（退出 2）；核对不上退出 3。
// 核对两件事：每条每个字段能原样对回去；用新的导出一遍，和游戏里现在的文件一字不差。
// 《荒诞日常》的导出是它仓库里自己的程序（Tools/Entries），这里只管叫它看一遍有没有要改的。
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
// 图的写法「根:路径」：根在游戏仓库里的写成仓库里的路径，在外面的照旧，根在哪记进 _setup.json
const slash = p => p.replace(/\\/g, '/'), within = (dir, base) => { const r = slash(path.relative(base, dir)); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : null; };
const roots = new Map((meta.assetRoots || []).map(r => [r.id, path.resolve(lib, r.path)])), rootIn = new Map([...roots].map(([k, dir]) => [k, within(dir, real)]).filter(x => x[1]));
const same = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };
/** notebook:art/… 已经原样导出在游戏里的，直接指向游戏里那份；别的先留着原来的写法 */
function art(a, who) {
  const g = arts.find(g => g.slot === a.slot && a.ref.startsWith(`notebook:${g.from}/`));
  if (g) { const file = `${g.to}/${a.ref.slice(`notebook:${g.from}/`.length)}`; if (same(path.join(lib, 'assets', a.ref.slice(9)), path.join(real, file))) return { slot: a.slot, file }; }
  const at = a.ref.indexOf(':'), here = rootIn.get(a.ref.slice(0, at)); if (here) return { slot: a.slot, file: `${here}/${a.ref.slice(at + 1)}` };
  if (roots.has(a.ref.slice(0, at)) && project.adapter === 'hvz') { say(`还没进游戏的图，留在原来的文件夹：${who} ${a.ref}`); return { slot: a.slot, file: a.ref }; }
  say(`图没有对上游戏里的文件，留着原来的写法：${who} ${a.ref}`); return { slot: a.slot, file: a.ref };
}
const turn = (d, v, who) => (d?.type === 'ref' && typeof v === 'string' && v ? ref(v, who) : d?.type === 'refs' && Array.isArray(v) ? v.map(x => (typeof x === 'string' ? ref(x, who) : x)) : d?.type === 'pool' && Array.isArray(v) ? v.map(m => (typeof m?.target === 'string' ? { ...m, target: ref(m.target, who) } : m)) : v);
function convert(o) {
  const who = id.get(o.id), simple = !o.isTemplate && !o.template && o.components.every(c => c.id === c.type && !c.extra?.length && !c.removed) && new Set(o.components.map(c => c.type)).size === o.components.length;
  const parts = o.components.map(c => ({ id: c.id, type: c.type, values: Object.fromEntries(Object.entries(c.values || {}).map(([k, v]) => [k, turn(typeOf.get(c.type)?.fields.find(f => f.key === k), v, who)])), ...(c.extra?.length ? { extra: c.extra } : {}), ...(c.removed ? { removed: true } : {}) }));
  return entries.tidy({ key: entries.cut(who).key, name: o.name, archived: o.archived, isTemplate: o.isTemplate, template: o.template ? ref(o.template, who) : '', tags: o.tags, parts: simple ? Object.fromEntries(parts.map(p => [p.id, p.values])) : parts,
    art: (o.assets || []).map(a => art(a, who)), links: (o.links || []).map(l => ({ ...l, target: ref(l.target, who) })), notes: o.notes, legacy: o.legacy });
}

const cats = meta.categories.filter(c => project.adapter === 'hvz' || objs.some(o => o.category === c.id) || (project.export?.files || []).some(f => f.categories.includes(c.id))).sort((a, b) => a.order - b.order);
const usedTypes = new Set([...objs.flatMap(o => o.components.map(c => c.type)), ...cats.flatMap(c => c.defaultComponents || [])]);
const setup = { categories: cats.map(c => ({ id: c.id, name: c.name, ...(c.group && c.group !== '内容' ? { group: c.group } : {}), ...(c.defaultComponents?.length ? { defaults: c.defaultComponents } : {}), ...(c.listGroupBy?.length ? { groupBy: c.listGroupBy } : {}), ...(c.listFilters?.length ? { filters: c.listFilters } : {}) })), export: { files: project.export?.files || [] } };
if (project.adapter === 'hvz') {
  const out = dir => slash(path.relative(real, dir)), tagged = c => { const l = objs.filter(o => o.category === c.id && !o.archived); return l.length > 20 && l.filter(o => o.tags?.length).length > l.length / 2; };
  for (const c of setup.categories) if (!c.groupBy && tagged(c)) c.groupBy = ['tags'];
  for (const t of types) for (const d of t.fields || []) if (d.requiredFor) { const l = d.requiredFor.filter(c => setup.categories.some(x => x.id === c)); if (l.length < d.requiredFor.length) say(`必填写着早就没有的分类，去掉了：${t.name} ${d.name}`); if (l.length) d.requiredFor = l; else delete d.requiredFor; }
  Object.assign(setup, { slotKinds: (meta.slotKinds || []).map(({ id, name }) => ({ id, name })), roots: Object.fromEntries([...roots].filter(([k]) => !rootIn.has(k)).map(([k, d]) => [k, out(d)])),
    sounds: { file: 'Scripts/Config/UI/resource_mapping_config.json', list: 'Slots', key: 'Key', asset: 'AssetPath' }, runlogs: out(path.join(wb, 'projects', code, 'runlogs')), releases: out(path.join(lib, 'releases')), seedNotes: out(path.join(wb, 'tools/godot_capture/hvz_bot/interesting_seeds.jsonl')),
    export: { command: ['dotnet', 'run', '--project', 'Tools/Entries/Entries.csproj', '-c', 'Release', '-v', 'q', '--', 'export', '--json'] } });
}
const kept = types.filter(t => usedTypes.has(t.id)).map(({ version, ...t }) => (t.description ? t : (({ description, ...x }) => x)(t))).sort((a, b) => (a.id < b.id ? -1 : 1));
const want = new Map(cats.map(c => [c.id, []])); for (const o of objs) want.get(o.category).push(convert(o));

if (!only) {
  if (fs.existsSync(entries.home(repo))) { console.error(`${repo} 里已经有 entries/ 了，没搬`); process.exit(2); }
  for (const [cat, list] of want) entries.putCat(repo, cat, list);
  entries.put(repo, entries.TYPES, kept);
  if (fs.existsSync(path.join(repo, 'project.godot'))) fs.writeFileSync(path.join(entries.home(repo), '.gdignore'), '');   // 仓库根就是 Godot 工程的：别让它去扫
  if (project.adapter === 'hvz' && fs.existsSync(path.join(lib, 'game-export'))) fs.cpSync(path.join(lib, 'game-export'), path.join(entries.home(repo), '_exported'), { recursive: true });   // 上次导出写了什么：认得出谁在游戏里直接改过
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
  for (const [k, a, b] of [['名字', o.name, e.name], ['归档', !!o.archived, !!e.archived], ['备注', o.notes || '', e.notes || ''], ['标签', o.tags || [], e.tags || []], ['模板', o.template || '', back.get(e.template) || ''], ['关联', o.links || [], (e.links || []).map(l => ({ ...l, target: back.get(l.target) || l.target }))], ['旧档', o.legacy || {}, e.legacy || {}], ['图', (o.assets || []).map(a => a.slot), (e.art || []).map(a => a.slot)], ...(project.adapter === 'hvz' ? [['图的位置', o.assets.map(a => a.ref), (e.art || []).map(a => { const r = [...rootIn].find(([, d]) => a.file.startsWith(`${d}/`)); return r ? `${r[0]}:${a.file.slice(r[1].length + 1)}` : a.file; })]] : [])]) if (J(a) !== J(b)) bad(`${me} ${k}`);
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
if (project.adapter === 'hvz') {
  const r = require('child_process').spawnSync('dotnet', ['run', '--project', path.join(real, 'Tools/Entries/Entries.csproj'), '-c', 'Release', '-v', 'q', '--', 'export', '--json', '--dry', '--repo', repo], { encoding: 'utf8', maxBuffer: 1e8, windowsHide: true });
  let t; try { t = JSON.parse(r.stdout); } catch { console.log(`  导出程序没跑起来：${(r.stderr || r.stdout).slice(0, 800)}`); process.exit(3); }
  if (t.error) { console.log(`  导出程序说：${t.error}`); process.exit(3); }
  const diff = t.files.filter(f => f.added.length || f.changed.length || f.gone.length); for (const b of t.blockers) console.log(`  拦着：${b}`);
  for (const f of diff) console.log(`  ${f.path}：加 ${f.added.length} 少 ${f.gone.length} 改 ${f.changed.length}（${[...f.added, ...f.changed, ...f.gone].slice(0, 5).join('；')}）`);
  console.log(`导出：${t.files.length} 个文件，要改动的 ${diff.length} 个，拦着的 ${t.blockers.length} 处，没进游戏的 ${t.missing.length} 条`); if (diff.length || t.blockers.length) wrong++;
}
const g = new Map(); for (const n of notes) { const k = n.split('：')[0]; g.set(k, [...(g.get(k) || []), n]); }
for (const [k, l] of g) console.log(`留意 ${k}：${l.length} 处，例如 ${l.slice(0, 3).map(x => x.slice(k.length + 1)).join('；')}`);
process.exit(wrong ? 3 : 0);
