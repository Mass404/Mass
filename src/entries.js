// 游戏条目（道具、敌人、据点、一句界面文字……）：放在各游戏自己的仓库里，和用它的代码一起提交（12-26 用户定）。
//   <游戏仓库>/entries/_setup.json   { categories: [{ id, name, group, defaults, groupBy, filters }], export: { files: [{ path, categories }], command } }
//   <游戏仓库>/entries/_types.json   [{ id, name, description, fields: [{ key, name, type, unit, options, game, requiredFor, refCategory }] }]
//   <游戏仓库>/entries/<分类>.json   [{ key, name, parts, notes, tags, art, archived, template, isTemplate, links }]，按 key 排
// 一条的编号就是「分类/key」，引用也这么写。parts 一般是 { 组件: { 字段: 值 } }；同一种组件有两份的（HVZ）写成 [{ id, type, values, extra }]。
// 一类一个文件：SOL 一万多条，一条一个文件时光打开就要十几秒。文件也会被脚本、git、编辑器改：每次用之前看一眼修改时间，变了就重读。
const fs = require('fs');
const path = require('path');

const DIR = 'entries', SETUP = '_setup.json', TYPES = '_types.json';
const FIELD_TYPES = ['text', 'longtext', 'number', 'bool', 'ref', 'refs', 'asset', 'grid', 'pool', 'choice', 'size', 'color', 'params', 'texts', 'sounds'];
const home = repo => path.join(repo, DIR);
const has = repo => fs.existsSync(path.join(home(repo), SETUP));
const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const cut = ref => { const i = String(ref).indexOf('/'); return i < 1 ? null : { cat: ref.slice(0, i), key: ref.slice(i + 1) }; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 数字照原来写的样子留着（1.0 不变成 1，18 位小数不丢）：导出的文件要和以前一字不差
const keepNumbers = (k, v, c) => (typeof v === 'number' && c?.source !== undefined && String(v) !== c.source ? JSON.rawJSON(c.source) : v);
const read = text => JSON.parse(text.replace(/^\uFEFF/, ''), keepNumbers);
const num = v => (JSON.isRawJSON(v) ? Number(v.rawJSON) : v);
const write = (v, n = 1) => `${JSON.stringify(v, null, n)}\n`;

// ---------------------------------------------------------------- 读
const held = new Map();   // 仓库 → Map(文件名 → { tag, value })
/** 文件坏了要说出来：当成没有的话，下一次写就把它盖掉了 */
function load(repo) {
  const dir = home(repo); let h = held.get(dir); if (!h) held.set(dir, h = new Map());
  const names = fs.readdirSync(dir).filter(f => f.endsWith('.json')), left = new Set(h.keys());
  for (const f of names) {
    left.delete(f);
    const st = fs.statSync(path.join(dir, f)), tag = `${st.mtimeMs}|${st.size}`;
    if (h.get(f)?.tag === tag) continue;
    let value; try { value = read(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`${DIR}/${f} 读不出来：${e.message}`); }
    if (f === SETUP ? !Array.isArray(value?.categories) : !Array.isArray(value)) throw new Error(`${DIR}/${f} 的样子不对`);
    h.set(f, { tag, value });
  }
  for (const f of left) h.delete(f);
  return h;
}

/** 一个游戏的全部条目。拿到的是内存里那份，别直接改：要改走 change() */
function open(repo) {
  if (!has(repo)) throw new Error('这个游戏的条目还没搬进它的仓库');
  const h = load(repo), setup = h.get(SETUP).value, types = new Map((h.get(TYPES)?.value || []).map(t => [t.id, t]));
  const stamp = [...h.values()].map(x => x.tag).join();
  if (h.book?.stamp === stamp) return h.book;
  const cats = new Map(setup.categories.map(c => [c.id, { ...c, list: h.get(`${c.id}.json`)?.value || [] }])), at = new Map();
  for (const [cat, c] of cats) for (const e of c.list) at.set(`${cat}/${e.key}`, e);
  const stray = [...h.keys()].filter(f => f !== SETUP && f !== TYPES && !cats.has(f.slice(0, -5)));
  h.book = { repo, stamp, setup, types, cats, at, stray };
  return h.book;
}
/** 所有条目，[{ id, cat, e }] */
function* each(book, only) { for (const [cat, c] of book.cats) if (!only || only === cat) for (const e of c.list) yield { id: `${cat}/${e.key}`, cat, e }; }

// ---------------------------------------------------------------- 一条的组件
const listOf = e => (Array.isArray(e.parts) ? e.parts : Object.entries(e.parts || {}).map(([type, values]) => ({ id: type, type, values })));
/** 最后算数的组件：模板（可以套几层）的在前，自己的同编号组件逐个字段盖上去，removed 的拿掉 */
function partsOf(book, e, id = '') {
  const merge = (x, seen) => {
    const out = [], t = x.template && !seen.has(x.template) && book.at.get(x.template);
    if (t) out.push(...merge(t, new Set([...seen, x.template])));
    for (const own of listOf(x)) {
      const i = out.findIndex(c => c.id === own.id);
      if (i < 0) { if (!own.removed) out.push(own); continue; }
      if (own.removed) { out.splice(i, 1); continue; }
      out[i] = { id: own.id, type: own.type, values: { ...out[i].values, ...own.values }, ...(own.extra || out[i].extra ? { extra: own.extra || out[i].extra } : {}) };
    }
    return out;
  };
  return merge(e, new Set(id ? [id] : []));
}
const empty = v => v === null || v === undefined || (typeof v === 'string' ? !v.trim() : Array.isArray(v) ? !v.length : false);

/** 走一遍这条里所有引用；f 返回新的写法就换上（只在自己的那份拷贝上用） */
function refs(book, e, f) {
  const put = (o, k) => { const v = f(o[k]); if (v !== undefined && v !== o[k]) o[k] = v; };
  if (e.template) put(e, 'template');
  for (const l of e.links || []) put(l, 'target');
  for (const p of listOf(e)) for (const d of book.types.get(p.type)?.fields || []) {
    const v = p.values?.[d.key]; if (empty(v)) continue;
    if (d.type === 'ref' && typeof v === 'string') put(p.values, d.key);
    else if (d.type === 'refs' && Array.isArray(v)) v.forEach((x, i) => typeof x === 'string' && put(v, i));
    else if (d.type === 'pool' && Array.isArray(v)) for (const m of v) if (typeof m?.target === 'string') put(m, 'target');
  }
}
const usersOf = (book, id) => { const out = []; for (const x of each(book)) { let hit = false; refs(book, x.e, r => { if (r === id) hit = true; }); if (hit && x.id !== id) out.push(x.id); } return out; };

// ---------------------------------------------------------------- 找
/** 人和 AI 会怎么叫一条：分类/代号、代号、名字。认不准就说有哪几条 */
function find(book, text, cat) {
  const t = String(text ?? '').trim(); if (!t) throw new Error('没写是哪一条');
  const c = cut(t); if (c && book.at.has(t)) return { id: t, cat: c.cat, e: book.at.get(t) };
  const pool = [...each(book, cat)], hit = [pool.filter(x => x.e.key === t), pool.filter(x => x.e.name === t)].find(l => l.length);
  if (hit?.length === 1) return hit[0];
  if (hit) throw new Error(`「${t}」有 ${hit.length} 条：${hit.slice(0, 8).map(x => x.id).join('、')}，写成「分类/代号」`);
  if (cat) return find(book, t);
  throw new Error(`没有这一条：${t}`);
}
const textOf = x => { const out = [x.e.key, x.e.name, x.e.notes || '', (x.e.tags || []).join(' ')]; const walk = v => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object' && !JSON.isRawJSON(v)) Object.values(v).forEach(walk); }; for (const p of listOf(x.e)) { walk(p.values); walk(p.extra); } return out.join('\n').toLowerCase(); };
/** 几个词都要有；名字、代号里有的排前面 */
function search(book, q, { cat, limit = 40, archived = false } = {}) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return [];
  const out = [];
  for (const x of each(book, cat)) {
    if (x.e.archived && !archived) continue;
    const t = textOf(x); if (!words.every(w => t.includes(w))) continue;
    const head = `${x.e.key}\n${x.e.name}`.toLowerCase(); out.push({ ...x, w: words.filter(w => head.includes(w)).length * 2 + (words.some(w => head.split('\n').includes(w)) ? 3 : 0) });
  }
  return out.sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1)).slice(0, limit);
}

// ---------------------------------------------------------------- 改
const defsOn = (book, cat, e) => { const seen = new Set(), out = []; const own = partsOf(book, e, `${cat}/${e.key}`); for (const p of [...own, ...(book.cats.get(cat)?.defaults || []).filter(t => !own.some(p => p.type === t)).map(t => ({ id: t, type: t, fresh: true }))]) { if (seen.has(p.id)) continue; seen.add(p.id); const t = book.types.get(p.type); if (t) for (const d of t.fields) out.push({ part: p.id, type: t, d }); } return out; };
/** 字段名、字段键、「组件.字段」都认 */
function fieldOf(book, cat, e, name) {
  const all = defsOn(book, cat, e), n = String(name), dot = n.indexOf('.');
  let hit = all.filter(x => x.d.key === n || x.d.name === n);
  if (!hit.length && dot > 0) { const p = n.slice(0, dot), f = n.slice(dot + 1); hit = all.filter(x => (x.part === p || x.type.id === p || x.type.name === p) && (x.d.key === f || x.d.name === f)); }
  if (hit.length === 1) return hit[0];
  if (hit.length) throw new Error(`「${n}」在几个组件里都有：写成 ${hit.map(x => `${x.part}.${x.d.key}`).join(' 或 ')}`);
  throw new Error(`「${e.name}」没有字段「${n}」。有：${all.map(x => (x.d.name === x.d.key ? x.d.key : `${x.d.name}(${x.d.key})`)).join('、') || '一个都没有'}`);
}
// 一格里好几十行的（游戏参数、界面文字、音量、池子）：id 是认行的那一列，main 是只写一个值时写进的那一列，cols 是新加一行时每列先写什么
const ROWS = {
  params: { id: 'key', main: 'value', also: 'name', cols: { key: '', name: '', value: 0, unit: '', note: '' } }, texts: { id: 'key', main: 'text', cols: { key: '', text: '' } },
  sounds: { id: 'key', main: 'db', also: 'name', cols: { key: '', name: '', where: '', db: 0 }, num: ['db'] }, pool: { id: 'target', main: 'weight', cols: { target: '', weight: 1 }, more: ['count', 'note'], num: ['weight', 'count'] },
};
/** 「字段[行].列」拆开；不是这种写法是 null。行的代号里可以有方括号 */
const spot = name => { const m = /^([^[]*)\[(.+)\](?:\.([^\]]+))?$/s.exec(String(name)); return m && { field: m[1].trim(), row: m[2].trim(), col: m[3]?.trim() || '' }; };
function rowAt(d, list, row, look) {
  const how = ROWS[d.type], at = f => { const l = list.flatMap((r, i) => (f(r) ? [i] : [])); if (l.length > 1) throw new Error(`「${d.name}」里有 ${l.length} 行「${row}」，整格一起写`); return l[0] ?? -1; };
  let i = at(r => r[how.id] === row); if (i < 0 && how.also) i = at(r => r[how.also] === row);
  if (i < 0 && d.type === 'pool' && look) { let id = ''; try { ({ id } = look(row, d.refCategory)); } catch { /* 新的一行，下面再说 */ } if (id) i = at(r => r.target === id); }
  return i;
}
/** 只改一行：整格的新值。值写 null 是删掉这一行，写一个值是改 main 那一列，写对象是改那几列；没有这一行就加上 */
function setRow(d, list, s, v, look) {
  const how = ROWS[d.type]; if (!how) throw new Error(`「${d.name}」不是一行一行的，不能写 [ ]`);
  const i = rowAt(d, list, s.row, look), cols = [...Object.keys(how.cols), ...(how.more || [])];
  if (v === null && !s.col) { if (i < 0) throw new Error(`「${d.name}」里没有这一行：${s.row}`); return list.toSpliced(i, 1); }
  const patch = s.col ? { [s.col]: v } : v && typeof v === 'object' && !JSON.isRawJSON(v) ? v : { [how.main]: v };
  if (s.col && i < 0) throw new Error(`「${d.name}」里没有这一行：${s.row}`);
  const row = { ...(i < 0 ? { ...how.cols, [how.id]: d.type === 'pool' ? look(s.row, d.refCategory).id : s.row } : list[i]) };
  for (const [k, x] of Object.entries(patch)) {
    if (!cols.includes(k)) throw new Error(`「${d.name}」的一行里没有「${k}」。有：${cols.join('、')}`);
    if (x === null && (how.more || []).includes(k)) { delete row[k]; continue; }
    const isNum = how.num?.includes(k) || k === 'value' && typeof num(row[k]) === 'number', n = typeof x === 'string' && x.trim() ? Number(x) : x;
    if (isNum && (typeof num(n) !== 'number' || !Number.isFinite(num(n)))) throw new Error(`「${row[how.also] || s.row}」的${{ value: '值', db: '音量', weight: '权重', count: '数量' }[k]}要数字：${x}`);
    if (k === how.id && !String(x || '').trim()) throw new Error('这一行要有代号');
    row[k] = isNum ? n : k === 'target' ? look(x, d.refCategory).id : k === 'value' ? x : String(x ?? '');
  }
  return i < 0 ? [...list, row] : list.with(i, row);
}
const garbled = s => /\uFFFD|\?{4,}/.test(s);
/** 给的值 → 存的值。引用可以写代号或名字；undefined = 清掉 */
function valueOf(book, d, v, look) {
  const no = why => { throw new Error(`「${d.name}」${why}`); };
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'string' && garbled(v)) no('里有乱码（一串问号或 �），没存');
  const ref = (x, cat) => { if (typeof x !== 'string') no('要写条目的代号或名字'); return look(x, cat).id; };
  switch (d.type) {
    case 'number': { if (JSON.isRawJSON(v)) return v; const n = typeof v === 'string' ? Number(v.trim()) : v; if (typeof n !== 'number' || !Number.isFinite(n)) no(`要数字：${v}`); return n; }
    case 'bool': return typeof v === 'boolean' ? v : /^(true|1|是)$/i.test(v) ? true : /^(false|0|否)$/i.test(v) ? false : no('要 true 或 false');
    case 'choice': if (d.options?.length && !d.options.includes(v)) no(`只能是 ${d.options.join(' / ')}（要加新选项，改 entries/_types.json）`); return v;
    case 'ref': return ref(v, d.refCategory);
    case 'refs': { const l = Array.isArray(v) ? v : String(v).split(/[,，]/).map(s => s.trim()).filter(Boolean); return l.length ? l.map(x => ref(x, d.refCategory)) : undefined; }
    case 'pool': if (!Array.isArray(v)) no('要写成 [{ target, weight, count }]'); return v.length ? v.map(m => ({ ...m, target: ref(m?.target, d.refCategory) })) : undefined;
    case 'color': if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) no('要写成 #RRGGBB'); return v;
    case 'size': if (typeof v !== 'object' || !(num(v.w) > 0) || !(num(v.h) > 0)) no('要写成 { w, h }'); return v;
    case 'text': case 'longtext': case 'asset': return typeof v === 'object' && !JSON.isRawJSON(v) ? no('要文字') : typeof v === 'string' ? v : String(num(v));
    case 'params': case 'texts': case 'sounds': {
      if (!Array.isArray(v) || v.some(r => !r || typeof r !== 'object' || !String(r.key || '').trim())) no('要写成一行一个 { key, … }');
      const seen = new Set(); for (const r of v) { if (seen.has(r.key)) no(`里有两行「${r.key}」`); seen.add(r.key); if (Object.values(r).some(x => typeof x === 'string' && garbled(x))) no(`的「${r.key}」有乱码，没存`); }
      return v.length ? v : undefined;
    }
    case 'grid': if (!Array.isArray(v?.cells) || !Array.isArray(v.slots || [])) no('要写成 { cells: [[x, y]], slots: [{ x, y, kind, group }] }'); return v.cells.length || v.slots?.length ? { ...v, slots: v.slots || [] } : undefined;
    default: return v;
  }
}
const tidy = e => {   // 固定次序，空的不写：两个程序写出来一样，git 里不会乱跳
  const o = { key: e.key, name: e.name };
  for (const k of ['archived', 'isTemplate', 'template']) if (e[k]) o[k] = e[k];
  if (e.tags?.length) o.tags = e.tags;
  if (Array.isArray(e.parts) ? e.parts.length : Object.keys(e.parts || {}).length) o.parts = e.parts;
  for (const k of ['art', 'links']) if (e[k]?.length) o[k] = e[k];
  if (e.notes) o.notes = e.notes;
  if (e.legacy && Object.keys(e.legacy).length) o.legacy = e.legacy;
  return o;
};
function put(repo, file, value) {
  const to = path.join(home(repo), file), text = write(value);
  fs.mkdirSync(home(repo), { recursive: true });
  for (let i = 0; ; i++) try { fs.writeFileSync(`${to}.tmp`, text); fs.renameSync(`${to}.tmp`, to); break; } catch (e) { if (i > 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60); }
}
const putCat = (repo, cat, list) => put(repo, `${cat}.json`, list.map(tidy).sort(byKey));

/**
 * 改一批：先全部算好、查过，有一条不对就一条都不写。
 * item：{ id 或 key, kind 分类, name, key, notes, tags, archived, art, template, values: { 字段: 值 } }；create 是新加（kind、name 必须有，key 不写就用名字）。
 */
function change(repo, items, { create = false } = {}) {
  if (!Array.isArray(items) || !items.length) throw new Error('没写要改哪几条');
  const book = open(repo), fresh = new Map(), done = [], label = (x, i) => (items.length > 1 ? `第 ${i + 1} 条「${x.name || x.id || x.key || ''}」：` : '');
  const look = (t, cat) => { const c = cut(t); if (fresh.has(t)) return { id: t, cat: c.cat, e: fresh.get(t) }; const n = [...fresh].filter(([id, e]) => (e.key === t || e.name === t) && (!cat || id.startsWith(`${cat}/`))); return n.length === 1 ? { id: n[0][0] } : find(book, t, cat); };
  if (create) items.forEach((x, i) => {   // 先占位：同一批里可以互相引用
    try {
      const cat = book.cats.has(x.kind) ? x.kind : [...book.cats.values()].find(c => c.name === x.kind)?.id;
      if (!cat) throw new Error(`kind 要写分类。有：${[...book.cats.values()].map(c => `${c.name}(${c.id})`).join('、')}`);
      const name = String(x.name || '').trim(), key = String(x.key || name).trim();
      if (!name) throw new Error('要写 name'); if (/[\r\n]/.test(key)) throw new Error('代号不能换行');
      const id = `${cat}/${key}`; if (book.at.has(id) || fresh.has(id)) throw new Error(`已经有 ${id} 了`);
      fresh.set(id, { key, name, parts: {} }); x = items[i] = { ...x, id };
    } catch (e) { throw new Error(label(x, i) + e.message); }
  });
  items.forEach((x, i) => {
    try {
      const hit = create ? { id: x.id, cat: cut(x.id).cat, e: fresh.get(x.id) } : (y => (fresh.has(y.id) ? { ...y, e: fresh.get(y.id) } : { ...y, e: structuredClone1(y.e) }))(find(book, x.id || x.key, x.kind && (book.cats.has(x.kind) ? x.kind : undefined)));
      const { cat, e } = hit; fresh.set(hit.id, e);
      if (!create && x.name !== undefined) { if (!String(x.name).trim()) throw new Error('名字不能空'); e.name = String(x.name).trim(); }
      if (x.notes !== undefined) e.notes = String(x.notes || ''); if (x.tags !== undefined) e.tags = Array.isArray(x.tags) ? x.tags : String(x.tags).split(/[,，]/).map(s => s.trim()).filter(Boolean);
      if (x.archived !== undefined) e.archived = !!x.archived;
      if (x.template !== undefined) { e.template = x.template ? look(x.template).id : ''; if (e.template === hit.id) throw new Error('不能拿自己当模板'); }
      if (x.art !== undefined) e.art = (x.art || []).map(a => { if (!a?.slot || !a.file) throw new Error('art 要写成 [{ slot, file }]，file 是仓库里的路径'); if (!/^[a-z]+:/.test(a.file) && !fs.existsSync(path.join(repo, a.file))) throw new Error(`没有这个文件：${a.file}`); return { slot: a.slot, file: a.file }; });
      if ([e.name, e.notes || ''].some(garbled)) throw new Error('名字或备注里有乱码，没存');
      for (const [k, v] of Object.entries(x.values || {})) {
        const s = spot(k), f = s && !s.field ? (l => (l.length === 1 ? l[0] : no1(e, l)))(defsOn(book, cat, e).filter(x => ROWS[x.d.type])) : fieldOf(book, cat, e, s ? s.field : k);
        const val = valueOf(book, f.d, s ? setRow(f.d, partsOf(book, e, hit.id).find(p => p.id === f.part)?.values?.[f.d.key] || [], s, v, look) : v, look);
        if (Array.isArray(e.parts)) { let p = e.parts.find(p => p.id === f.part); if (!p) e.parts.push(p = { id: f.part, type: f.type.id, values: {} }); if (val === undefined) delete p.values[f.d.key]; else p.values[f.d.key] = val; }
        else if (f.part !== f.type.id) { e.parts = [...listOf(e), { id: f.part, type: f.type.id, values: val === undefined ? {} : { [f.d.key]: val } }]; }
        else { const p = (e.parts ||= {})[f.part] ||= {}; if (val === undefined) delete p[f.d.key]; else p[f.d.key] = val; }
      }
      if (create) for (const t of book.cats.get(cat).defaults || []) if (book.types.has(t) && !listOf(e).some(p => p.type === t)) { if (Array.isArray(e.parts)) e.parts.push({ id: t, type: t, values: {} }); else e.parts[t] = {}; }
      done.push(hit.id);
    } catch (err) { throw new Error(label(x, i) + err.message); }
  });
  const dirty = new Set(); for (const [id, e] of fresh) if (create || !same(tidy(book.at.get(id)), tidy(e))) dirty.add(cut(id).cat);
  for (const cat of dirty) {
    const list = book.cats.get(cat).list.map(e => fresh.get(`${cat}/${e.key}`) || e);
    if (create) for (const [id, e] of fresh) if (cut(id).cat === cat && !book.at.has(id)) list.push(e);
    putCat(repo, cat, list);
  }
  return { ids: [...new Set(done)], wrote: [...dirty] };
}
const no1 = (e, l) => { throw new Error(l.length ? `「${e.name}」有几格都是一行一行的，前面写上是哪一格：${l.map(x => `${x.d.key}[…]`).join('、')}` : `「${e.name}」没有一行一行的格子`); };
const structuredClone1 = e => read(JSON.stringify(e));   // structuredClone 不认 rawJSON

/** 改代号：别处引用它的一起改 */
function rename(repo, id, key) {
  const book = open(repo), x = find(book, id), next = `${x.cat}/${String(key || '').trim()}`, k = cut(next)?.key;
  if (!k || /[\r\n]/.test(k)) throw new Error('要写新的代号'); if (next === x.id) return { id: next, users: 0 };
  if (book.at.has(next)) throw new Error(`已经有 ${next} 了`);
  const dirty = new Map(); let users = 0;
  for (const y of each(book)) { let hit = y.id === x.id; const e = structuredClone1(y.e); if (hit) e.key = k; refs(book, e, r => { if (r === x.id) { if (y.id !== x.id) hit = true; return next; } }); if (hit) { if (y.id !== x.id) users++; if (!dirty.has(y.cat)) dirty.set(y.cat, new Map()); dirty.get(y.cat).set(y.e, e); } }
  for (const [cat, m] of dirty) putCat(repo, cat, book.cats.get(cat).list.map(e => m.get(e) || e));
  return { id: next, users };
}
function remove(repo, id) {
  const book = open(repo), x = find(book, id), users = usersOf(book, x.id);
  if (users.length) throw new Error(`还有 ${users.length} 条引用着它（${users.slice(0, 5).join('、')}），不能删。不用了可以归档`);
  putCat(repo, x.cat, book.cats.get(x.cat).list.filter(e => e !== x.e)); return x;
}

// ---------------------------------------------------------------- 检查
/** 文件可以直接改，所以导出前整个查一遍。返回 [{ id, what, soft }]，soft 是提醒，不拦导出 */
function check(book) {
  const out = [], say = (id, what, soft) => out.push({ id, what, ...(soft ? { soft } : {}) });
  for (const f of book.stray) say(f, '这个文件没有对应的分类（_setup.json 的 categories 里没有）');
  for (const t of book.types.values()) {
    const seen = new Set();
    for (const d of t.fields || []) { if (!d.key || seen.has(d.key)) say(`组件 ${t.id}`, `字段键空着或者重复：${d.key || ''}`); seen.add(d.key); if (!FIELD_TYPES.includes(d.type)) say(`组件 ${t.id}`, `不认得的字段种类：${d.type}`); for (const c of d.requiredFor || []) if (!book.cats.has(c)) say(`组件 ${t.id}`, `「${d.name}」必填的分类不存在：${c}`); }
  }
  for (const [cat, c] of book.cats) { const seen = new Set(); for (const e of c.list) { if (!e?.key || !e.name) say(`${cat}/${e?.key || '?'}`, '没有代号或名字'); if (seen.has(e.key)) say(`${cat}/${e.key}`, '代号重复'); seen.add(e.key); } }
  for (const { id, e } of each(book)) {
    refs(book, e, r => { if (!book.at.has(r)) say(id, `引用的条目不存在：${r}`); });
    const ids = new Set();
    for (const p of listOf(e)) {
      const t = book.types.get(p.type); if (ids.has(p.id)) say(id, `组件编号重复：${p.id}`); ids.add(p.id);
      if (!t) { say(id, `不认得的组件：${p.type}`); continue; }
      for (const [k, v] of Object.entries(p.values || {})) {
        const d = t.fields.find(f => f.key === k); if (!d) { say(id, `「${t.name}」没有字段 ${k}`, !!e.archived); continue; }
        if (empty(v)) continue;
        if (d.type === 'number' && typeof num(v) !== 'number') say(id, `「${d.name}」要数字：${JSON.stringify(v)}`);
        if (d.type === 'bool' && typeof v !== 'boolean') say(id, `「${d.name}」要 true 或 false`);
        if (d.type === 'choice' && d.options?.length && !d.options.includes(v)) say(id, `「${d.name}」的选项里没有：${v}`, true);
        if (typeof v === 'string' && garbled(v)) say(id, `「${d.name}」里有乱码`);
        if (['params', 'texts', 'sounds'].includes(d.type) && Array.isArray(v)) { const seen = new Set(); for (const r of v) { if (!r?.key) say(id, `「${d.name}」有一行没写 key`); else if (seen.has(r.key)) say(id, `「${d.name}」有两行 ${r.key}`); seen.add(r?.key); } }
      }
    }
  }
  return out;
}

module.exports = { DIR, SETUP, TYPES, FIELD_TYPES, has, home, open, each, find, search, partsOf, listOf, refs, usersOf, defsOn, ROWS, spot, rowAt, change, rename, remove, check, cut, empty, num, read, write, put, putCat, tidy, clone: structuredClone1 };
