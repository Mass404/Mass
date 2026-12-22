// 大脑：所有 bot 共用的长期记忆，放在数据目录的 brain/，一条一个 JSON，跟着数据目录一起同步。
// 条目：{ id, kind: 教训|规则|决定|操作要点, scope, status: 现行|待验收|已废弃, title, body, tags[], evidence[],
//         pinned（常驻：每次都带上）, supersededBy, reason, source, createdAt, updatedAt, verifiedAt }
// 只有「现行」的会被搜到、带给 bot；bot 交上来的是「待验收」，用户在收件箱里通过才算数。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

// 三类：约定（用户和 bot 怎么合作，每次都带）/ 规范（某个项目必须照做的，按项目带）/ 经验（坑和做法，按需搜）。
// 旧的四类交上来照样收：规则、决定 → 规范，教训、操作要点 → 经验（原来的写进 was）。
const KINDS = ['约定', '规范', '经验'];
const OLD_KINDS = { 规则: '规范', 决定: '规范', 教训: '经验', 操作要点: '经验' };
const kindOf = k => (KINDS.includes(k) ? k : OLD_KINDS[k] || '经验');
const dirOf = dataDir => path.join(dataDir, 'brain');
const fileOf = (dataDir, id) => path.join(dirOf(dataDir), `${id}.json`);

// 读全部条目；按文件名 + 修改时间缓存，几百条每次重读也就几十毫秒，缓存省掉搜索时的重复读
// 1.5 秒内再要就直接给（一次刷新里会连着要几十次，每次都 stat 几百个文件要 20 多毫秒）；自己写的时候立刻作废，同步拉下来的最多晚 1.5 秒
let cache = { key: '', list: [], dir: '', at: 0 };
const FRESH_MS = 1500;
function list(dataDir) {
  const dir = dirOf(dataDir);
  if (cache.dir === dir && Date.now() - cache.at < FRESH_MS) return cache.list;
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  const stamps = files.map(f => { try { const s = fs.statSync(path.join(dir, f)); return `${f}${s.mtimeMs}:${s.size}`; } catch { return f; } });
  const key = dir + '|' + stamps.join('|');
  if (cache.key === key) { cache.at = Date.now(); cache.dir = dir; return cache.list; }
  const out = [];
  for (const f of files) {
    try { out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* 写到一半或者合并坏了：跳过这一条 */ }
  }
  cache = { key, list: out, dir, at: Date.now() };
  return out;
}

function get(dataDir, id) {
  const e = list(dataDir).find(x => x.id === id);
  if (!e) throw new Error(`没有这条记忆：${id}`);
  return e;
}

function save(dataDir, entry) {
  fs.mkdirSync(dirOf(dataDir), { recursive: true });
  const file = fileOf(dataDir, entry.id);
  fs.writeFileSync(file + '.tmp', JSON.stringify(entry, null, 2));
  fs.renameSync(file + '.tmp', file);
  cache.at = 0; cache.key = '';   // 自己写了：下次一定重读（key 也要清：连着两次写 mtime 可能一模一样）
  return entry;
}

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** bot 交一条经验：进待验收 */
function propose(dataDir, input, source) {
  const title = clip(input.title, 120);
  if (!title) throw new Error('标题不能空');
  const kind = kindOf(input.kind);
  const now = new Date().toISOString();
  // 和现行或待验收里的标题一样就不重复交
  const dup = list(dataDir).find(e => e.status !== '已废弃' && e.title === title);
  if (dup) return { ...dup, duplicate: true };
  return save(dataDir, {
    id: crypto.randomBytes(5).toString('hex'), kind, scope: clip(input.scope, 20) || 'mass', status: '待验收',
    title, body: String(input.body || '').trim().slice(0, 2000), tags: (Array.isArray(input.tags) ? input.tags : []).map(t => clip(t, 20)).filter(Boolean).slice(0, 8),
    evidence: [], pinned: false, supersededBy: '', reason: '', source, createdAt: now, updatedAt: now, verifiedAt: '',
  });
}

function setStatus(dataDir, id, status, reason = '') {
  const e = get(dataDir, id);
  const now = new Date().toISOString();
  return save(dataDir, { ...e, status, reason: reason || e.reason, updatedAt: now, ...(status === '现行' ? { verifiedAt: now } : {}) });
}

// ---------------------------------------------------------------- 搜索
// 词：英文单词 / 数字（2 个字符以上）+ 中文两字一组。很多条都有的词不算（没区分度）。
// 分数：对上的词按稀有程度加权，标题里对上的算两倍；连着对上的中文自然会多拿分。
// 带虚词的两字组（「一条」「写一」「怎么」）几乎没区分度，不要
const FUNC = /[的了是在和与及或一个这那给把被就都也还要会能吗呢吧啊么什怎让从对到着过为很更最不没有我你他它们]/;

function terms(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  for (const w of s.match(/[a-z0-9][a-z0-9._+#-]*[a-z0-9]|[a-z0-9]{2,}/g) || []) if (w.length >= 2) out.add(w);
  for (const run of s.match(/[一-鿿]+/g) || []) {
    if (run.length === 1) continue;
    for (let i = 0; i < run.length - 1; i++) {
      const g = run.slice(i, i + 2);
      if (!FUNC.test(g)) out.add(g);
    }
  }
  return out;
}

const STOP = new Set(['一个', '一下', '这个', '那个', '什么', '怎么', '可以', '不要', '没有', '时候', '还是', '就是', '用户', '现在', '如果', '因为', '所以', '已经', '需要', '这样', '的话', '我们', '你们', '他们']);

let index = { all: null, key: '', docs: [], df: new Map() };
function buildIndex(dataDir) {
  const all = list(dataDir);
  if (index.all === all) return index;   // 按「是不是同一次读出来的」判断，重读了就重建
  const docs = all.filter(e => e.status === '现行').map(e => {
    const titleText = `${e.title} ${(e.tags || []).join(' ')} ${e.scope || ''}`;
    return { e, title: terms(titleText), all: new Set([...terms(titleText), ...terms(e.body)]) };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.all) df.set(t, (df.get(t) || 0) + 1);
  index = { all, key: cache.key, docs, df };
  return index;
}

/** 按问题找现行记忆。minHits：至少对上几个词才算相关；maxDf：出现在超过这个比例条目里的词不算（自动带时要严，自己搜时放开） */
function search(dataDir, query, { n = 5, minHits = 1, exclude = new Set(), maxDf = 1, where = null } = {}) {
  const { docs, df } = buildIndex(dataDir);
  const N = docs.length || 1;
  const q = [...terms(query)].filter(t => !STOP.has(t) && (df.get(t) || 0) > 0 && (df.get(t) || 0) <= Math.max(3, N * maxDf));
  if (!q.length) return [];
  const scored = [];
  for (const d of docs) {
    if (exclude.has(d.e.id) || d.e.pinned || (where && !where(d.e))) continue;
    let score = 0, hits = 0;
    for (const t of q) {
      if (!d.all.has(t)) continue;
      hits++;
      const w = Math.log(1 + N / df.get(t));
      score += d.title.has(t) ? w * 2 : w;
    }
    if (hits >= minHits) scored.push({ e: d.e, score, hits });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, n);
}

const pinned = dataDir => list(dataDir).filter(e => e.status === '现行' && e.pinned);
// 工作台的 agent 交的（via 工作台）先过工作台那边的自动收录审查，审完还拿不准的（intake 有字）才来问用户
const pending = dataDir => list(dataDir).filter(e => e.status === '待验收' && !(e.via === '工作台' && !e.intake)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

/** 给 bot 看的一条 */
const line = e => `- [${e.kind}·${e.scope}] ${e.title}${e.body ? `：${clip(e.body, 300)}` : ''}（${e.id}）`;

/** 跟用户的约定（现行的全部）加上手动设了常驻的：每个 bot 每次都带 */
function always(dataDir) {
  return list(dataDir).filter(e => e.status === '现行' && (e.kind === '约定' || e.pinned));
}

// 一段话/工作目录说的是哪个项目：按项目带规范用
const SCOPE_WORDS = {
  hvz: [/hvz/i, /荒诞日常/, /NothingUnusual/i, /5198040/, /5522560/],
  crawler: [/crawler/i, /桌宠/, /web ?buddy/i, /网友/, /5662250/],
  宣发: [/宣发/, /小红书/, /小黑盒/, /公众号/, /B站|bilibili/i, /抖音/, /reddit/i, /外联/, /KOL/i, /商店页/, /发帖/, /文案/],
  workbench: [/工作台/, /workbench/i, /GameDesignNotebook/i, /待办/],
  sol: [/\bsol\b/i],
  mass: [/\bmass\b/i],
  y2k: [/y2k/i, /2000年不会来了/],
  fallslash: [/fallslash/i, /跌倒与砍杀/, /paperdoll/i],
  bloom: [/胡闹花店/, /projects\/bloom/i],
};
/** 去掉项目名（荒诞日常、桌宠…）：项目已经靠它定了，再拿它比内容会把这个项目的所有条目都算成相关 */
function withoutScopeWords(text) {
  let t = String(text);
  for (const res of Object.values(SCOPE_WORDS)) for (const re of res) t = t.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), " ");
  return t;
}

function scopesIn(text) {
  return Object.entries(SCOPE_WORDS).filter(([, res]) => res.some(re => re.test(text))).map(([s]) => s);
}

module.exports = { list, get, propose, setStatus, search, pinned, pending, line, KINDS, always, scopesIn, withoutScopeWords, SCOPE_WORDS };

// ---------------------------------------------------------------- 使用记录
// brain-use/<设备>.jsonl：每台设备只往自己的文件追加，同步时不会冲突。
// 一行 { at, id, bot, how }：auto 自动带给了 bot / recall bot 自己搜到 / used 收尾判断真用上了
const useDir = dataDir => path.join(dataDir, 'brain-use');

function logUse(dataDir, deviceId, bot, how, ids) {
  if (!ids.length) return;
  fs.mkdirSync(useDir(dataDir), { recursive: true });
  const at = new Date().toISOString();
  fs.appendFileSync(path.join(useDir(dataDir), `${deviceId}.jsonl`), ids.map(id => JSON.stringify({ at, id, bot, how })).join('\n') + '\n');
}

let useCache = { key: '', map: new Map() };
/** id → { auto, recall, used, last }，所有设备加起来 */
function usage(dataDir) {
  const dir = useDir(dataDir);
  if (!fs.existsSync(dir)) return new Map();
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  const key = files.map(f => f + fs.statSync(path.join(dir, f)).size).join('|');
  if (useCache.key === key) return useCache.map;
  const map = new Map();
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      let u; try { u = JSON.parse(line); } catch { continue; }
      const s = map.get(u.id) || { auto: 0, recall: 0, used: 0, last: '' };
      if (u.how in s) s[u.how]++;
      if (u.at > s.last) s.last = u.at;
      map.set(u.id, s);
    }
  }
  useCache = { key, map };
  return map;
}

/** 一段对话 / 一次活里带给 bot 的大脑条目编号（自动带的 + 搜到的） */
const idsIn = text => [...String(text || '').matchAll(/（([0-9a-f]{10})）/g)].map(m => m[1]);

module.exports = Object.assign(module.exports, { logUse, usage, idsIn });

// ---------------------------------------------------------------- 页面用
const EDITABLE = ['kind', 'scope', 'title', 'body', 'tags', 'pinned'];

function update(dataDir, id, patch) {
  const e = get(dataDir, id);
  const next = { ...e };
  for (const k of EDITABLE) if (k in patch) next[k] = patch[k];
  next.kind = next.kind ? kindOf(next.kind) : e.kind;
  next.title = clip(next.title, 120) || e.title;
  next.scope = clip(next.scope, 20);
  next.body = String(next.body || '').trim().slice(0, 4000);
  next.tags = (Array.isArray(next.tags) ? next.tags : String(next.tags || '').split(/[,，、\s]+/)).map(t => clip(t, 20)).filter(Boolean).slice(0, 12);
  next.pinned = !!next.pinned;
  next.updatedAt = new Date().toISOString();
  next.version = (e.version || 1) + 1;
  return save(dataDir, next);
}

/** 还对：核实过，记下时间 */
function verify(dataDir, id) {
  const e = get(dataDir, id);
  return save(dataDir, { ...e, verifiedAt: new Date().toISOString() });
}

/** 废弃一条；by：被哪条取代（没有就空） */
function retire(dataDir, id, { by = '', reason = '' } = {}) {
  return save(dataDir, { ...get(dataDir, id), status: '已废弃', supersededBy: by, reason, updatedAt: new Date().toISOString() });
}

/** 新的取代旧的：新的变现行，旧的废弃并写明被谁取代 */
function supersede(dataDir, newId, oldId) {
  const now = new Date().toISOString();
  const n = get(dataDir, newId), o = get(dataDir, oldId);
  save(dataDir, { ...n, status: '现行', verifiedAt: now, updatedAt: now });
  save(dataDir, { ...o, status: '已废弃', supersededBy: newId, reason: `被「${n.title}」取代`, updatedAt: now });
}

// 工作台的收录审查拦下来的（已拦下）和废弃的放一起看，误拦的可以恢复
const GONE = new Set(['已废弃', '已拦下']);

/** 页面列表：现行里有搜索词就按相关度排，其余按时间；别的状态按字面过滤 */
function browse(dataDir, { status = '现行', q = '' } = {}) {
  const query = String(q || '').trim();
  // 自己搜：每个词都得字面出现；对上的按相关度排（标题对上的靠前），一条都没有再退到模糊搜
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const textOf = e => `${e.title} ${e.body} ${(e.tags || []).join(' ')} ${e.scope}`.toLowerCase();
  const pool = list(dataDir).filter(e => (GONE.has(e.status) ? '已废弃' : e.status) === status);
  if (!words.length) return pool.sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const literal = pool.filter(e => words.every(w => textOf(e).includes(w)));
  if (status === '现行') {
    const score = new Map(search(dataDir, query, { n: 1000, minHits: 1 }).map(r => [r.e.id, r.score]));
    const inTitle = e => words.filter(w => `${e.title} ${(e.tags || []).join(' ')}`.toLowerCase().includes(w)).length;
    if (literal.length) return literal.sort((a, b) => (inTitle(b) - inTitle(a)) || ((score.get(b.id) || 0) - (score.get(a.id) || 0)));
    return search(dataDir, query, { n: 100, minHits: 2 }).map(r => r.e);
  }
  return literal.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

/** 体检：很久没核实 / 没被用过 / 用得最多 */
function health(dataDir, { staleDays = 90, idleDays = 14 } = {}) {
  const now = Date.now();
  const use = usage(dataDir);
  const live = list(dataDir).filter(e => e.status === '现行');
  const age = iso => (iso ? (now - Date.parse(iso)) / 86400000 : Infinity);
  return {
    stale: live.filter(e => age(e.verifiedAt || e.createdAt) > staleDays).sort((a, b) => (a.verifiedAt || a.createdAt || '').localeCompare(b.verifiedAt || b.createdAt || '')),
    idle: live.filter(e => !use.get(e.id)?.used && age(e.createdAt) > idleDays).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')),
    top: live.filter(e => use.get(e.id)).sort((a, b) => {
      const x = use.get(a.id), y = use.get(b.id);
      return (y.used - x.used) || (y.auto + y.recall - x.auto - x.recall);
    }).slice(0, 30),
  };
}

function counts(dataDir) {
  const c = { 现行: 0, 待验收: 0, 已废弃: 0 };
  for (const e of list(dataDir)) { const s = GONE.has(e.status) ? '已废弃' : e.status; if (s in c) c[s]++; }
  return c;
}

module.exports = Object.assign(module.exports, { update, verify, retire, supersede, browse, health, counts });

/** 和这条意思相近的现行条目：两边词（按稀有度加权）的重合比例，标题算两份。只看自己以外的。
 *  每条现行条目的向量随索引缓存（条目没变就不重算），结果也按「索引版本 + 这条的内容」缓存：收件箱每次刷新都要算，原来要一秒 */
const simCache = new Map();
function docVectors(dataDir) {
  const idx = buildIndex(dataDir);
  if (idx.vecs) return idx;
  const { docs, df } = idx;
  const N = docs.length || 1;
  idx.weight = t => STOP.has(t) ? 0 : Math.log(1 + N / (df.get(t) || 1));
  idx.vecOf = (title, body) => {
    const v = new Map();
    for (const t of terms(body)) v.set(t, idx.weight(t));
    for (const t of terms(title)) v.set(t, 2 * idx.weight(t));
    let n = 0;
    for (const x of v.values()) n += x * x;
    return { v, n: Math.sqrt(n) || 1 };
  };
  idx.vecs = docs.map(d => ({ e: d.e, ...idx.vecOf(`${d.e.title} ${(d.e.tags || []).join(' ')}`, d.e.body) }));
  simCache.clear();
  return idx;
}

function similar(dataDir, entry, { n = 3, min = 0.3 } = {}) {
  const idx = docVectors(dataDir);
  const key = `${idx.key}|${entry.id}|${entry.title}|${entry.body}|${(entry.tags || []).join(',')}|${n}|${min}`;
  if (simCache.has(key)) return simCache.get(key);
  const a = idx.vecOf(`${entry.title} ${(entry.tags || []).join(' ')}`, entry.body);
  const out = [];
  for (const d of idx.vecs) {
    if (d.e.id === entry.id) continue;
    let dot = 0;
    const [small, big] = a.v.size < d.v.size ? [a.v, d.v] : [d.v, a.v];
    for (const [t, x] of small) { const y = big.get(t); if (y) dot += x * y; }
    const sim = dot / (a.n * d.n);
    if (sim >= min) out.push({ e: d.e, sim });
  }
  const res = out.sort((x, y) => y.sim - x.sim).slice(0, n);
  if (simCache.size > 2000) simCache.clear();
  simCache.set(key, res);
  return res;
}

module.exports = Object.assign(module.exports, { similar });

// ---------------------------------------------------------------- 外部 agent（MCP）用
/** 外部 agent 搜大脑：和 bot 的 recall 同一套搜索，给结构化结果；scope 可选，只看这个范围 */
function recallList(dataDir, query, scope = '') {
  const sc = clip(scope, 20);
  return search(dataDir, query, { n: 8, where: sc ? e => e.scope === sc : null })
    .map(r => ({ id: r.e.id, title: r.e.title, body: r.e.body, kind: r.e.kind, scope: r.e.scope, status: r.e.status }));
}

/** 外部 agent 交一条经验：进待验收，source 记 who */
function proposeFrom(dataDir, { title, text, kind, scope }, who) {
  const w = clip(who, 30);
  if (!w) throw new Error('who 不能空：写你是谁，比如 Claude Code');
  const e = propose(dataDir, { title, body: text, kind, scope }, `agent:${w}`);
  return { id: e.id, status: e.status, duplicate: !!e.duplicate };
}

module.exports = Object.assign(module.exports, { recallList, proposeFrom });

// ---------------------------------------------------------------- 链接
// 正文里出现的条目编号就是链接（「参 xxx」「见 xxx」或直接写编号都算）。
// 指向已废弃且被取代的条目时，顺着取代链落到现行的那条。
const ID_RE = /\b[0-9a-f]{10}\b/g;
const REF_RE = /(?:参|见|相关[：:]?)\s*([0-9a-f]{10})\b/g;

// 连线（不写进正文的关系）：数据目录 brain-links.json，{ "从>到": { rel: 补充|例外|前提|同类, why, by: auto|用户, at } }
// 一个文件按键合并，两台电脑各加各的不打架。正文里写编号的「引用」照旧算，rel 记为「引用」。
const RELS = ['补充', '例外', '前提', '同类'];
const linksFile = dataDir => path.join(dataDir, 'brain-links.json');
const NO_LINKS = Object.freeze({});
let linksCache = { file: '', stamp: '', map: NO_LINKS };
function links(dataDir) {
  const f = linksFile(dataDir);
  let stamp = '';
  try { const s = fs.statSync(f); stamp = `${s.mtimeMs}:${s.size}`; } catch { return NO_LINKS; }
  if (linksCache.file === f && linksCache.stamp === stamp) return linksCache.map;
  let map = {};
  try { map = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* 坏了当没有 */ }
  linksCache = { file: f, stamp, map };
  return map;
}
function saveLinks(dataDir, map) {
  const f = linksFile(dataDir);
  fs.writeFileSync(f + '.tmp', JSON.stringify(map, null, 2));
  fs.renameSync(f + '.tmp', f);
  linksCache = { file: '', stamp: '', map: NO_LINKS };
}
/** 加连线：[{ from, to, rel, why }]，by 记是谁连的 */
function addLinks(dataDir, items, by) {
  const map = { ...links(dataDir) };
  let n = 0;
  for (const x of items) {
    if (!x.from || !x.to || x.from === x.to || !RELS.includes(x.rel)) continue;
    if (map[`${x.to}>${x.from}`] && x.rel === '同类') continue;   // 同类不分方向，有一条就够
    map[`${x.from}>${x.to}`] = { rel: x.rel, why: String(x.why || '').slice(0, 60), by, at: new Date().toISOString() };
    n++;
  }
  saveLinks(dataDir, map);
  return n;
}
/** 去掉连线：给 from/to 就去掉这两条之间的；给 by 就去掉这个来源连的全部 */
function removeLinks(dataDir, { from, to, by } = {}) {
  const map = { ...links(dataDir) };
  let n = 0;
  for (const k of Object.keys(map)) {
    const [a, b] = k.split('>');
    if ((from && to && ((a === from && b === to) || (a === to && b === from))) || (by && map[k].by === by)) { delete map[k]; n++; }
  }
  saveLinks(dataDir, map);
  return n;
}

let linkCache = { all: null, lm: null, out: new Map(), back: new Map() };
function linkIndex(dataDir) {
  const all = list(dataDir);
  const lm = links(dataDir);
  if (linkCache.all === all && linkCache.lm === lm) return linkCache;
  const byId = new Map(all.map(e => [e.id, e]));
  const out = new Map(), back = new Map(), rel = new Map();
  const add = (a, b, r) => {
    if (!out.has(a)) out.set(a, []);
    if (out.get(a).includes(b)) return;
    out.get(a).push(b);
    if (!back.has(b)) back.set(b, []);
    back.get(b).push(a);
    rel.set(`${a}>${b}`, r);
  };
  for (const e of all) {
    for (const id of new Set((e.body || '').match(ID_RE) || [])) if (id !== e.id && byId.has(id)) add(e.id, id, { rel: '引用' });
  }
  for (const [k, v] of Object.entries(lm)) {
    const [a, b] = k.split('>');
    if (byId.has(a) && byId.has(b)) add(a, b, v);
  }
  linkCache = { all, lm, out, back, byId, rel };
  return linkCache;
}

/** 顺着取代链找到现在该看的那条 */
function resolve(dataDir, id) {
  const { byId } = linkIndex(dataDir);
  let e = byId.get(id);
  for (let i = 0; e && e.status === '已废弃' && e.supersededBy && byId.get(e.supersededBy) && i < 10; i++) e = byId.get(e.supersededBy);
  return e || null;
}

/** 一条的引用、被引用、相近 */
function related(dataDir, id) {
  const { out, back, byId } = linkIndex(dataDir);
  const e = byId.get(id);
  if (!e) return { out: [], back: [], near: [] };
  const { rel } = linkIndex(dataDir);
  const brief = (x, r) => ({ id: x.id, title: x.title, status: x.status, ref: x.ref || x.id, rel: r?.rel || '引用', why: r?.why || '', by: r?.by || '' });
  const outs = (out.get(id) || []).map(ref => { const x = resolve(dataDir, ref); return x && x.id !== id ? brief({ ...x, ref }, rel.get(`${id}>${ref}`)) : null; }).filter(Boolean);
  const backs = (back.get(id) || []).map(x => byId.get(x)).filter(x => x && x.status !== '已废弃').map(x => brief(x, rel.get(`${x.id}>${id}`)));
  const seen = new Set([...outs, ...backs].map(x => x.id));
  const near = e.status === '已废弃' ? [] : similar(dataDir, e, { n: 5, min: 0.2 }).map(r => r.e).filter(x => !seen.has(x.id));
  return { out: outs, back: backs, near: near.map(x => brief(x)) };
}

/** 这些条目链出去的现行条目（不含已有的），给自动带 / recall 顺带一层 */
function linkedFrom(dataDir, entries, { n = 4 } = {}) {
  const { out, back, rel } = linkIndex(dataDir);
  const have = new Set(entries.map(e => e.id));
  const res = [];
  const take = (e, id, r, dir) => {
    const x = resolve(dataDir, id);
    if (!x || x.status !== '现行' || have.has(x.id)) return;
    have.add(x.id);
    res.push({ from: e, e: x, rel: r?.rel || '引用', dir });
  };
  for (const e of entries) for (const id of out.get(e.id) || []) take(e, id, rel.get(`${e.id}>${id}`), 'out');
  for (const e of entries) for (const id of back.get(e.id) || []) { const r = rel.get(`${id}>${e.id}`); if (r?.rel !== '引用') take(e, id, r, 'back'); }
  return res.slice(0, n);
}

/** 断链：正文里写了「参/见 编号」但没这条，或指向废弃且没人取代的 */
function brokenLinks(dataDir) {
  const { byId } = linkIndex(dataDir);
  const res = [];
  for (const e of list(dataDir)) {
    if (e.status !== '现行') continue;
    const bad = [];
    for (const m of (e.body || '').matchAll(REF_RE)) {
      const x = byId.get(m[1]);
      if (!x) bad.push({ id: m[1], why: '没有这条' });
      else if (resolve(dataDir, m[1]).status === '已废弃') bad.push({ id: m[1], why: '已废弃' });
    }
    for (const id of new Set((e.body || '').match(ID_RE) || [])) {
      const x = byId.get(id);
      if (x && x.status === '已废弃' && !x.supersededBy && !bad.some(b => b.id === id)) bad.push({ id, why: '已废弃' });
    }
    if (bad.length) res.push({ e, bad });
  }
  return res;
}

module.exports = Object.assign(module.exports, { related, linkedFrom, brokenLinks, resolve, links, addLinks, removeLinks, RELS });
