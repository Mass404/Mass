// 项目和「事」：一件事从提出到交付的全过程（谁提出、交给谁、卡在谁手上、产出了什么、花了多少）。
// 数据目录/projects.json：[{ id, name, dirs, scope, createdAt }]，dirs 可以写两台电脑各自的路径，匹配时只用存在的；
// 数据目录/works/<项目编号>.json：[{ id, title, status: open|done, createdAt, updatedAt, by, waiting, events }]。
// 事件：{ id, at, who, kind, text, ref? }；交回事件另带 status 和 usage，运行记录只在本机，换电脑也要看得到。
// 每条都有 id，同步时按 id 三方合并。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const brain = require('./brain');

const KINDS = ['提出', '派活', '交回', '问', '答', '审查', '返工', '动手', '提交', '发版', '完成', '备注', '纠正'];

// 算作「用户介入」的事件：who 为「你」且是这几种（提出、完成不算）
const INTERVENE = new Set(['答', '返工', '动手', '纠正', '备注']);
const isIntervene = e => e.who === '你' && INTERVENE.has(e.kind);
const interventions = w => (w.events || []).filter(isIntervene).length;

const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const projectsFile = dataDir => path.join(dataDir, 'projects.json');
const worksFile = (dataDir, projectId) => path.join(dataDir, 'works', `${String(projectId).replace(/[^\w-]/g, '')}.json`);

function readList(file) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeList(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(list, null, 2));
  fs.renameSync(file + '.tmp', file);
}

const firstLine = t => String(t || '').split('\n').map(l => l.trim()).find(Boolean) || '';
const clip = (t, n) => { t = String(t || '').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

// ---------------------------------------------------------------- 项目
const SEED = [
  { name: 'Mass', dirs: ['D:\\Mass'], scope: 'mass' },
  { name: '荒诞日常', dirs: [], scope: 'hvz' },
  { name: '桌宠', dirs: [], scope: 'crawler' },
];

function projects(dataDir) {
  const file = projectsFile(dataDir);
  if (!fs.existsSync(file)) {
    const now = new Date().toISOString();
    writeList(file, SEED.map(p => ({ id: newId(), ...p, createdAt: now })));
  }
  return readList(file);
}

function getProject(dataDir, idOrName) {
  const key = String(idOrName || '').trim();
  const p = projects(dataDir).find(x => x.id === key || x.name === key);
  if (!p) throw new Error(`没有这个项目：${idOrName}`);
  return p;
}

function saveProject(dataDir, input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('项目要有名字');
  const scope = input.scope ? String(input.scope).trim() : null;
  if (scope && !(scope in brain.SCOPE_WORDS)) throw new Error(`没有这个规范范围：${scope}（可用：${Object.keys(brain.SCOPE_WORDS).join('、')}）`);
  const dirs = [...new Set((Array.isArray(input.dirs) ? input.dirs : []).map(d => String(d).trim()).filter(Boolean))];
  const all = projects(dataDir);
  if (all.some(p => p.name === name && p.id !== input.id)) throw new Error(`已经有叫「${name}」的项目`);
  const old = input.id && all.find(p => p.id === input.id);
  const entry = { id: old?.id || newId(), name, dirs, scope, createdAt: old?.createdAt || new Date().toISOString() };
  writeList(projectsFile(dataDir), old ? all.map(p => (p.id === entry.id ? entry : p)) : [...all, entry]);
  return entry;
}

/** 只删项目本身，它的事留在 works/ 里（同步时别的电脑可能还在用） */
function removeProject(dataDir, id) {
  const all = projects(dataDir);
  if (!all.some(p => p.id === id)) throw new Error(`没有这个项目：${id}`);
  writeList(projectsFile(dataDir), all.filter(p => p.id !== id));
}

const norm = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** 一段话 / 一个工作目录属于哪个项目：目录在项目目录里，或话里提到项目目录、项目名。目录只认存在的。 */
function match(dataDir, { text = '', dir = '' } = {}) {
  const t = norm(text), d = norm(dir), all = projects(dataDir);
  const live = p => p.dirs.filter(x => fs.existsSync(x)).map(norm);
  // 目录比名字准：先看所有项目的目录，再看名字（路径里碰巧带着别的项目名不算）
  const byDir = all.find(p => live(p).some(x => (d && (d === x || d.startsWith(x + '/'))) || (t && t.includes(x))));
  if (byDir) return byDir;
  return all.find(p => {
    const name = p.name.toLowerCase();
    if (!t) return false;
    if (!/^[\w .-]+$/.test(name)) return t.includes(name);
    return new RegExp(`(^|[^a-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_])`).test(t);
  }) || null;
}

// ---------------------------------------------------------------- 事
function works(dataDir, projectId) { return readList(worksFile(dataDir, projectId)); }

/** 只知道事的编号时，在所有项目里找 */
function find(dataDir, workId) {
  for (const p of projects(dataDir)) {
    const w = works(dataDir, p.id).find(x => x.id === workId);
    if (w) return { project: p, work: w };
  }
  throw new Error(`没有这件事：${workId}`);
}

function update(dataDir, projectId, workId, fn) {
  const all = works(dataDir, projectId);
  const i = all.findIndex(w => w.id === workId);
  if (i < 0) throw new Error(`没有这件事：${workId}`);
  fn(all[i]);
  all[i].updatedAt = new Date().toISOString();
  writeList(worksFile(dataDir, projectId), all);
  return all[i];
}

function makeEvent(who, kind, text, extra = {}) {
  if (!KINDS.includes(kind)) throw new Error(`事件类型不对：${kind}（可用：${KINDS.join('、')}）`);
  const e = { id: newId(), at: new Date().toISOString(), who: String(who || '').trim() || '未署名', kind, text: clip(text, 2000) };
  for (const [k, v] of Object.entries(extra)) if (v != null && v !== '') e[k] = v;
  return e;
}

/** 开一件事，记一条「提出」 */
function start(dataDir, projectId, { title, by, text }) {
  const t = clip(firstLine(title), 120);
  if (!t) throw new Error('事要有标题');
  const now = new Date().toISOString();
  const who = String(by || '').trim() || '你';
  const work = { id: newId(), title: t, status: 'open', createdAt: now, updatedAt: now, by: who, waiting: '', events: [makeEvent(who, '提出', text || t)] };
  writeList(worksFile(dataDir, projectId), [...works(dataDir, projectId), work]);
  return work;
}

/** 记一条事件；opts.waiting 给了就同时改现在等谁（空串 = 没人等） */
function log(dataDir, projectId, workId, { who, kind, text, ref, ...extra }, opts = {}) {
  const e = makeEvent(who, kind, text, { ref, ...extra });
  update(dataDir, projectId, workId, w => {
    w.events.push(e);
    if (opts.waiting !== undefined) w.waiting = opts.waiting;
  });
  return e;
}

function done(dataDir, projectId, workId, { who, text } = {}) {
  const e = makeEvent(who || '你', '完成', text || '完成');
  return update(dataDir, projectId, workId, w => { w.events.push(e); w.status = 'done'; w.waiting = ''; });
}

/** 重开：状态改回进行中，记一条备注 */
function reopen(dataDir, projectId, workId, { who } = {}) {
  const e = makeEvent(who || '你', '备注', '重开');
  return update(dataDir, projectId, workId, w => { w.events.push(e); w.status = 'open'; });
}

/** 自动开的事的标题：取第一行，截到第一个句号/冒号/括号前，最多 30 个字 */
function autoTitle(text) {
  let t = firstLine(text);
  const cut = t.search(/[。：:（(]/);
  if (cut > 0) t = t.slice(0, cut);
  t = t.trim();
  const chars = [...t];
  return chars.length > 30 ? chars.slice(0, 30).join('') : t;
}

/** 改事的标题 */
function rename(dataDir, projectId, workId, title) {
  const t = clip(firstLine(title), 120);
  if (!t) throw new Error('标题不能空');
  return update(dataDir, projectId, workId, w => { w.title = t; });
}

/** 从 since（ISO 时间）起的介入统计：总次数、这段时间有动静的事数、平均每件事几次（没人介入的事也算进分母，才看得出变少） */
function interventionStats(dataDir, since) {
  let count = 0, nWorks = 0;
  for (const p of projects(dataDir)) {
    for (const w of works(dataDir, p.id)) {
      const recent = (w.events || []).filter(e => !since || e.at >= since);
      if (!recent.length) continue;
      count += recent.filter(isIntervene).length;
      nWorks++;
    }
  }
  return { count, works: nWorks, perWork: nWorks ? count / nWorks : 0 };
}

function summary(w) {
  const last = w.events[w.events.length - 1];
  return { id: w.id, title: w.title, status: w.status, by: w.by, waiting: w.waiting || '', createdAt: w.createdAt, updatedAt: w.updatedAt, lastEventAt: last?.at || w.updatedAt, events: w.events.length, interventions: interventions(w) };
}

function projectList(dataDir) {
  return projects(dataDir).map(p => ({ ...p, open: works(dataDir, p.id).filter(w => w.status !== 'done').length }));
}

module.exports = { KINDS, projects, getProject, saveProject, removeProject, match, works, find, start, log, done, reopen, rename, autoTitle, interventions, interventionStats, summary, projectList };
