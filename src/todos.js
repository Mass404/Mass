// 待办和里程碑（12-25 从工作台搬来）。待办就是一件「事」，只是多了类型、优先级、等你做什么这几样；
// 派给 bot 之后和别的事一样看、一样记，不另有一份。
//   数据目录/todo/<项目编号>/<编号>.json            没做完的，和两周内做完的，一条一个文件
//   数据目录/todo/<项目编号>/done/<年-月>.json      更早做完的，按月收在一起，平时不读，搜和翻旧账时才读
//   数据目录/todo/<项目编号>/milestones/<编号>.json  里程碑
// 一条 = 一件事该有的（id title status events …）加上 { stage, body, type, group, priority, need, milestone, after, pages, … }。
// stage：待办 / 进行中 / 搁置；status 是 done 就是完成，不看 stage。
const path = require('path');
const crypto = require('crypto');
const fs = require('./fsturn');
const folder = require('./folder');
const { redact } = require('./redact');

const STAGES = ['待办', '进行中', '搁置'], STATES = [...STAGES, '完成'];
const TYPES = ['内容', '数值平衡', '方案', '美术', '音效', '文本', '功能', 'Bug', '性能', '联机', '测试', '工具', '宣发'];
const NEEDS = ['拍板', '动手', '验收'], PRIORITIES = ['P0', 'P1'], KINDS = ['新增', '调整', '修复', '内部'];
const MS_STATES = ['草拟', '进行中', '验收中', '达成', '放弃'];
const KEEP_DAYS = 14, DAY = 864e5;

const newId = () => crypto.randomBytes(16).toString('hex');
const safe = id => String(id).replace(/[^\w-]/g, '');
const root = d => path.join(d, 'todo'), home = (d, pid) => path.join(root(d), safe(pid));
const parse = text => { const v = JSON.parse(text); if (!v || !v.id || !Array.isArray(v.events)) throw new Error('不是待办'); return v; };
const live = (d, pid) => folder.open(home(d, pid), '.json', parse);
const pids = d => folder.kids(root(d));
/** 待办归不归这里管：原来在工作台的，搬进来（有了 todo 文件夹）才算。没搬之前两页和两个工具都不出现，免得两边都能写。全新的数据目录一开始就算 */
const on = d => fs.existsSync(root(d));
const start = d => { if (!on(d)) { fs.mkdirSync(root(d), { recursive: true }); fs.writeFileSync(path.join(root(d), '.keep'), ''); } };

const stateOf = w => (w.status === 'done' ? '完成' : w.stage || '进行中');
/** 派出去过、有人动过手的：和别的事一起出现在「在做的」；没派过的只在待办里 */
const started = w => (w.events || []).some(e => ['派活', '交回', '动手', '提交', '问'].includes(e.kind));
const list = (d, pid) => [...live(d, pid).values()].map(x => x.value);

// ---------------------------------------------------------------- 收档
const doneDir = (d, pid) => path.join(home(d, pid), 'done');
const months = (d, pid) => (fs.existsSync(doneDir(d, pid)) ? fs.readdirSync(doneDir(d, pid)).filter(f => /^\d{4}-\d\d\.json$/.test(f)).sort().reverse() : []);
const readMonth = file => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
/** 收着的，新的在前。同一条被收过两次（重开又做完）只认最近改的那份；正开着的以外面那份为准 */
function archived(d, pid) {
  const out = new Map(), now = live(d, pid);
  for (const m of months(d, pid)) for (const w of readMonth(path.join(doneDir(d, pid), m))) {
    if (now.has(`${w.id}.json`)) continue;
    const had = out.get(w.id);
    if (!had || String(w.updatedAt) > String(had.updatedAt)) out.set(w.id, w);
  }
  return [...out.values()];
}
const monthOf = w => String(w.doneAt || w.updatedAt || '').slice(0, 7);
/** 把一批做完的收进各自的月份 */
function shelve(d, pid, items) {
  const by = new Map();
  for (const w of items) { const m = /^\d{4}-\d\d$/.test(monthOf(w)) ? monthOf(w) : '2000-01'; if (!by.has(m)) by.set(m, []); by.get(m).push(w); }
  for (const [m, add] of by) {
    const dir = doneDir(d, pid), file = path.join(dir, `${m}.json`), ids = new Set(add.map(w => w.id));
    const all = [...readMonth(file).filter(w => !ids.has(w.id)), ...add].sort((a, b) => String(a.doneAt).localeCompare(String(b.doneAt)) || a.id.localeCompare(b.id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 1)); fs.renameSync(file + '.tmp', file);
  }
}
/** 做完两周以上的收起来。两台各收一次结果一样 */
function tidy(d, now = Date.now()) {
  let n = 0;
  for (const pid of pids(d)) {
    const old = list(d, pid).filter(w => w.status === 'done' && now - (Date.parse(w.doneAt || w.updatedAt) || now) > KEEP_DAYS * DAY);
    if (!old.length) continue;
    shelve(d, pid, old);   // 先收好再删外面那份：中途断了只是两边都有，外面的算数
    for (const w of old) folder.drop(home(d, pid), `${w.id}.json`);
    n += old.length;
  }
  return n;
}

// ---------------------------------------------------------------- 找、改
/** 按编号找。编号能只写开头几位（够认出是哪条）；并过来的旧编号（was）也认 */
function find(d, id) {
  const key = safe(id);
  if (key.length < 6) return null;
  const hit = [];
  for (const pid of pids(d)) {
    const exact = live(d, pid).get(`${key}.json`);
    if (exact) return { pid, item: exact.value };
    for (const w of list(d, pid)) if (w.was === key || w.id.startsWith(key)) hit.push({ pid, item: w });
  }
  if (hit.length === 1) return hit[0];
  if (hit.length) throw new Error(`「${key}」对得上 ${hit.length} 条，把编号写长一点`);
  for (const pid of pids(d)) for (const w of archived(d, pid)) if (w.id === key || w.was === key || w.id.startsWith(key)) return { pid, item: w, archived: true };
  return null;
}
const need = (d, id) => { const f = find(d, id); if (!f) throw new Error(`没有这条待办：${id}`); return f; };
const save = (d, pid, w) => folder.put(home(d, pid), `${w.id}.json`, JSON.stringify(w, null, 1), w);
/** 改一条。收起来的一改就回到外面 */
function update(d, id, fn) {
  const { pid, item } = need(d, id), w = structuredClone(item);
  fn(w);
  w.updatedAt = new Date().toISOString();
  save(d, pid, w);
  return w;
}
const event = (who, kind, text, more) => ({ id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), at: new Date().toISOString(), who: String(who || '').trim() || '未署名', kind, text: redact(String(text || '')).slice(0, 20000), ...more });

const oneOf = (v, list, what) => { v = String(v ?? '').trim(); if (!v || v === 'none' || v === '无') return ''; if (!list.includes(v)) throw new Error(`${what}只能是 ${list.join(' / ')}`); return v; };
const ids = v => (Array.isArray(v) ? v : String(v ?? '').split(/[,，\s]+/)).map(safe).filter(x => x && x !== 'none');
const line = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 把给了的几项写到一条上；空串 / none = 拿掉。only = 只收这几样，别的不认 */
function apply(d, w, a) {
  if (a.title !== undefined) { const t = line(redact(String(a.title)), 200); if (!t) throw new Error('标题不能空'); w.title = t; }
  if (a.body !== undefined) w.body = redact(String(a.body));
  const set = (k, v) => { if (v === '' || (Array.isArray(v) && !v.length)) delete w[k]; else w[k] = v; };
  if (a.type !== undefined) set('type', oneOf(a.type, TYPES, '类型'));
  if (a.priority !== undefined) set('priority', oneOf(a.priority, PRIORITIES, '优先级'));
  if (a.need !== undefined) set('need', oneOf(a.need, NEEDS, '等你做什么'));
  if (a.kind !== undefined) set('kind', oneOf(a.kind, KINDS, '更新日志类型'));
  if (a.note !== undefined) set('playerNote', line(a.note, 500));
  if (a.group !== undefined) set('group', line(a.group, 40));
  if (a.milestone !== undefined) { const m = safe(a.milestone); if (m && m !== 'none' && !milestone(d, m)) throw new Error(`没有这个里程碑：${a.milestone}`); set('milestone', m === 'none' ? '' : m); }
  if (a.after !== undefined) { const list = ids(a.after).map(x => need(d, x).item.id); if (list.includes(w.id)) throw new Error('前置不能是自己'); set('after', list); }
  if (a.pages !== undefined) set('pages', a.pages);
}
/** 换状态。完成、搁置、重开都记一笔；同一个状态不动 */
function move(w, state, who, text = '') {
  const was = stateOf(w);
  if (!STATES.includes(state)) throw new Error(`状态只能是 ${STATES.join(' / ')}`);
  if (state === was) { if (text) w.events.push(event(who, '备注', text)); return; }
  if (state === '完成') { w.status = 'done'; w.waiting = ''; w.doneAt = new Date().toISOString(); delete w.need; w.events.push(event(who, '完成', text || '完成')); return; }
  if (w.status === 'done') { w.status = 'open'; w.waiting = ''; delete w.doneAt; }
  w.stage = state;
  w.events.push(event(who, '备注', text || (was === '完成' ? '重开' : state === '搁置' ? '搁置' : state === '进行中' ? '开始做' : '改回待办')));
}

function add(d, pid, a, who) {
  const now = new Date().toISOString(), title = line(redact(String(a.title || '')), 200);
  if (!title) throw new Error('待办要有标题');
  const w = { id: newId(), title, status: 'open', stage: oneOf(a.status, ['待办', '进行中'], '新待办的状态') || '待办', createdAt: now, updatedAt: now, by: String(who || '').trim() || '你', waiting: '', body: '', events: [event(who || '你', '提出', title)] };
  apply(d, w, { ...a, title });
  if (a.source) w.source = a.source;
  let old = null;
  if (a.replaces) old = need(d, a.replaces).item;
  save(d, pid, w);
  if (old) update(d, old.id, x => move(x, '搁置', who, `换成新的一条：${title}（${w.id}）`));
  return w;
}
const edit = (d, id, a, who) => update(d, id, w => { apply(d, w, a); if (a.status) move(w, a.status, who, a.text); });
const log = (d, id, { text, status, who }) => {
  if (!String(text || '').trim() && !status) throw new Error('要写一句做到哪');
  return update(d, id, w => { if (status) move(w, status, who, text); else { w.events.push(event(who, '备注', text)); if (w.stage === '待办' && w.status !== 'done') w.stage = '进行中'; } });
};

// ---------------------------------------------------------------- 排
const RANK = { P0: 0, P1: 1 };
/** 没做完的前置 */
const waits = (d, w) => (w.after || []).filter(x => { const f = find(d, x); return f && f.item.status !== 'done'; });
const byWeight = (a, b) => (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2) || String(b.updatedAt).localeCompare(String(a.updatedAt));

// ---------------------------------------------------------------- 里程碑
const msDir = (d, pid) => path.join(home(d, pid), 'milestones');
const parseMs = text => { const v = JSON.parse(text); if (!v?.id) throw new Error('不是里程碑'); return v; };
const milestones = (d, pid) => [...folder.open(msDir(d, pid), '.json', parseMs).values()].map(x => x.value).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
function milestone(d, id) {
  for (const pid of pids(d)) { const m = folder.open(msDir(d, pid), '.json', parseMs).get(`${safe(id)}.json`); if (m) return { pid, item: m.value }; }
  return null;
}
function saveMilestone(d, pid, a) {
  const now = new Date().toISOString(), had = a.id && milestone(d, a.id);
  if (a.id && !had) throw new Error(`没有这个里程碑：${a.id}`);
  const m = had ? structuredClone(had.item) : { id: newId(), title: '', body: '', status: '草拟', checks: [], order: Math.max(0, ...milestones(d, pid).map(x => x.order || 0)) + 1, createdAt: now };
  if (a.title !== undefined) m.title = line(a.title, 200);
  if (!m.title) throw new Error('里程碑要有标题');
  if (a.body !== undefined) m.body = redact(String(a.body));
  if (a.due !== undefined) { if (a.due && !/^\d{4}-\d\d-\d\d$/.test(a.due)) throw new Error('日期写成 2026-12-31 这样'); if (a.due) m.due = a.due; else delete m.due; }
  if (a.status !== undefined && a.status !== m.status) { m.status = oneOf(a.status, MS_STATES, '里程碑状态') || m.status; if (m.status === '进行中' && !m.startedAt) m.startedAt = now; if (m.status === '达成') m.doneAt = now; }
  if (a.checks !== undefined) { if (!Array.isArray(a.checks)) throw new Error('checks 是一个列表'); m.checks = a.checks.map(c => (typeof c === 'string' ? { text: line(c, 300), done: false } : { ...c, text: line(c.text, 300), done: !!c.done })).filter(c => c.text); }
  m.updatedAt = now;
  folder.put(msDir(d, had?.pid || pid), `${m.id}.json`, JSON.stringify(m, null, 1), m);
  return m;
}

// ---------------------------------------------------------------- 搜
const words = q => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
/** 命中的地方附近一小段 */
function around(text, w, n = 60) {
  const i = text.toLowerCase().indexOf(w); if (i < 0) return '';
  const from = Math.max(0, i - n / 2);
  return `${from ? '…' : ''}${text.slice(from, i + w.length + n).replace(/\s+/g, ' ').trim()}…`;
}
/** 每个词都要有；标题里有的在前，其次没做完的，再按新旧。做完很久的也搜 */
function search(d, q, { only, limit = 20 } = {}) {
  const ws = words(q), out = [];
  if (!ws.length) return out;
  for (const pid of only || pids(d)) for (const w of [...list(d, pid), ...archived(d, pid)]) {
    const title = w.title.toLowerCase(), rest = `${w.body || ''}\n${w.events.map(e => e.text).join('\n')}`, low = rest.toLowerCase();
    if (!ws.every(x => title.includes(x) || low.includes(x))) continue;
    const inTitle = ws.filter(x => title.includes(x)).length;
    out.push({ pid, item: w, score: inTitle * 4 + (w.status === 'done' ? 0 : 1), near: around(rest, ws.find(x => low.includes(x)) || ws[0]) });
  }
  return out.sort((a, b) => b.score - a.score || String(b.item.updatedAt).localeCompare(String(a.item.updatedAt))).slice(0, limit);
}

module.exports = { on, start, STAGES, STATES, TYPES, NEEDS, PRIORITIES, KINDS, MS_STATES, newId, pids, list, archived, find, need, update, save, add, edit, log, move, started, stateOf, waits, byWeight, shelve, tidy, milestones, milestone, saveMilestone, words, around, search };
