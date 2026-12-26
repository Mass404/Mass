// 把工作台的待办、里程碑、页面搬进 Mass 的数据目录（12-25）。只读工作台，不改它。
//   node scripts/move-workbench.cjs <工作台目录> <数据目录>           搬，搬完自己核对一遍
//   node scripts/move-workbench.cjs <工作台目录> <数据目录> --check   只核对
//   node scripts/move-workbench.cjs <工作台目录> <数据目录> --late=<时间>  搬完以后，还有谁往工作台的旧数据里写过（只列出来）
// 目标里已经有 todo/ 或 pages/ 就停下：不会盖掉搬过去以后又改过的东西。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const todos = require('../src/todos'), pages = require('../src/pages'), projects = require('../src/projects');

const [from, to] = process.argv.slice(2).filter(a => !a.startsWith('--')), onlyCheck = process.argv.includes('--check');
if (!from || !to) { console.error('用法：node scripts/move-workbench.cjs <工作台目录> <数据目录> [--check]'); process.exit(1); }
const root = path.join(from, 'projects'), json = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const codes = fs.readdirSync(root).filter(c => fs.existsSync(path.join(root, c, 'library')));
const read = (code, kind) => { const d = path.join(root, code, 'library', kind); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => json(path.join(d, f))) : []; };
const src = codes.map(code => ({ code, name: (() => { try { return json(path.join(root, code, 'project.json')).name || ''; } catch { return ''; } })(), tasks: read(code, 'tasks'), pages: read(code, 'pages'), milestones: read(code, 'milestones') })).filter(p => p.tasks.length || p.pages.length);

// ---- 时间：原来写的是带时区的，统一成 UTC，排先后才对得上。记录行只写了「月-日 时:分」，按那段日子电脑的时区算
const iso = v => { const t = new Date(v); return v && !isNaN(t) ? t.toISOString() : ''; };
const stamps = src.flatMap(p => p.tasks).flatMap(t => [t.createdAt, t.updatedAt, t.doneAt]).filter(Boolean).map(s => ({ at: Date.parse(s), zone: /([+-]\d\d:\d\d)$/.exec(s)?.[1] })).filter(x => x.zone).sort((a, b) => a.at - b.at);
const zoneAt = t => { let z = stamps[0]?.zone || '+08:00'; for (const s of stamps) { if (s.at > t) break; z = s.zone; } return z; };
function recordTime(mo, d, h, mi, created, fallback) {
  const p = n => String(n).padStart(2, '0'), base = new Date(created || fallback), make = y => { const s = `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:00`, z = zoneAt(Date.parse(`${s}Z`)); return new Date(s + z); };
  let t = make(base.getUTCFullYear()); if (isNaN(t)) return fallback;
  if (t < base - 864e5) t = make(base.getUTCFullYear() + 1);
  return isNaN(t) ? fallback : t.toISOString();
}
// 冒号前面是谁写的：只认真的名字，「做完：」「第一轮：」是正文
const WHO = '巡检|用户|主管|你|助理|老克|主笔|编辑|Claude(?: Code)?|Codex|GPT|Gemini';
const LINE = new RegExp(`^-\\s*(\\d{1,2})-(\\d{1,2})\\s+(\\d{1,2}):(\\d{2})\\s+(?:(${WHO})[：:])?\\s*([\\s\\S]*)$`);
/** 说明和「## 执行记录」拆开：记录一行一条，不是这个格式的接在上一条后面 */
function split(body, created, fallback) {
  const i = body.search(/^## 执行记录[ \t]*\r?$/m); if (i < 0) return { text: body.trim(), logs: [] };
  const logs = [], text = body.slice(0, i).trim();
  for (const l of body.slice(i).split('\n').slice(1)) {
    const m = LINE.exec(l.trimEnd());
    if (m) logs.push({ at: recordTime(+m[1], +m[2], +m[3], +m[4], created, fallback), who: m[5] || '工作台', text: m[6] });
    else if (logs.length) logs[logs.length - 1].text += `\n${l.trimEnd()}`;
    else if (l.trim()) logs.push({ at: fallback, who: '工作台', text: l.trimEnd() });
  }
  for (const x of logs) x.text = x.text.trimEnd();
  return { text, logs: logs.filter(x => x.text) };
}

const DROP = new Set(['id', 'title', 'status', 'createdAt', 'updatedAt', 'doneAt', 'body', 'version', 'line']);   // line 是从类型算出来的
const SAME = ['type', 'group', 'priority', 'need', 'milestone', 'after', 'pages', 'release', 'playerNote', 'kind', 'materials', 'workspace', 'order'];
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length);
function turn(t) {
  const updatedAt = iso(t.updatedAt) || iso(t.createdAt), createdAt = iso(t.createdAt) || updatedAt, { text, logs } = split(String(t.body || ''), createdAt, updatedAt);
  const ev = (n, e) => ({ id: `wb${crypto.createHash('sha1').update(`${t.id}|${n}`).digest('hex').slice(0, 14)}`, ...e });   // 编号按内容算：两台各搬一次也是同一条
  const w = { id: t.id, title: String(t.title || '（没有标题）').trim(), status: t.status === '完成' ? 'done' : 'open', createdAt, updatedAt, by: '你', waiting: '', body: text, events: [ev('0', { at: createdAt, who: '你', kind: '提出', text: String(t.title || '') }), ...logs.map((l, i) => ev(i + 1, { at: l.at, who: l.who, kind: '备注', text: l.text }))] };
  if (w.status === 'done') w.doneAt = iso(t.doneAt) || updatedAt; w.stage = todos.STAGES.includes(t.status) ? t.status : t.status === '完成' ? '进行中' : '待办';
  for (const k of SAME) if (!empty(t[k])) w[k] = t[k];
  if (!empty(t.links)) w.objects = t.links;
  w.source = { from: 'workbench', ...(t.source ? { ref: t.source } : {}) };
  const more = Object.fromEntries(Object.entries(t).filter(([k, v]) => !DROP.has(k) && !SAME.includes(k) && !['links', 'source'].includes(k) && !empty(v)));
  if (Object.keys(more).length) w.more = more;   // 不认识的几项原样留着
  return w;
}
const ms = m => { const x = { ...m }; for (const k of ['createdAt', 'updatedAt', 'startedAt', 'doneAt', 'reviewAt']) if (x[k]) x[k] = iso(x[k]); delete x.version; return x; };

// ---- 归到 Mass 的哪个项目：代号对得上记忆范围的就是它；工作台自己的（notebook）归 Mass
const HOME = { notebook: 'mass' };
function place(p) {
  const all = projects.projects(to), want = HOME[p.code] || p.code, had = all.find(x => x.codes?.includes(p.code)) || all.find(x => x.scope === want && !['发行部', '老项目维护'].includes(x.name)) || all.find(x => p.name && x.name === p.name);
  const name = had?.name || p.name || p.code;
  if (had?.codes?.includes(p.code) || onlyCheck) return had;
  return projects.saveProject(to, { ...(had || {}), name, scope: had ? had.scope : projects.scopes(to).includes(p.code) ? p.code : null, codes: [...new Set([...(had?.codes || []), p.code])] });
}

const late = /--late=(\S+)/.exec(process.argv.join(' '))?.[1];
if (late) {
  const since = Date.parse(late), all = src.flatMap(p => ['tasks', 'pages', 'milestones'].flatMap(k => p[k].filter(x => Date.parse(x.updatedAt) > since).map(x => `${p.code} ${k} ${x.id} ${iso(x.updatedAt)} ${x.title}`)));
  console.log(all.length ? all.join('\n') : '搬完以后没人再写过'); process.exit(all.length ? 4 : 0);
}
if (!onlyCheck) {
  for (const d of ['todo', 'pages']) if (fs.existsSync(path.join(to, d)) && fs.readdirSync(path.join(to, d)).length) { console.error(`${path.join(to, d)} 里已经有东西了，没搬`); process.exit(2); }
  const ids = new Set(src.flatMap(p => p.tasks.map(t => t.id))), old = new Map();
  // 12-19 前后导进来过一批副本：并进这次搬来的，原来那份去掉。之后在 Mass 里又记过的，接到后面
  const works = path.join(to, 'works');
  for (const f of fs.existsSync(works) ? fs.readdirSync(works).filter(f => f.endsWith('.json')) : []) {
    const list = json(path.join(works, f)), keep = list.filter(w => { const id = w.source?.workbench; if (!id || !ids.has(id)) return true; old.set(id, w); return false; });
    if (keep.length !== list.length) fs.writeFileSync(path.join(works, f), JSON.stringify(keep, null, 2));
  }
  // 页面先、待办后：有了 todo 文件夹 Mass 就当搬好了，那时候东西要齐
  for (const p of src) { const home = place(p);
    for (const g of p.pages) pages.save(to, { id: g.id, pid: home.id, title: g.title, kind: pages.KINDS.includes(g.kind) ? g.kind : '草稿', section: g.section || '', version: g.version || 1, updatedAt: iso(g.updatedAt), archived: !!g.archived, links: g.links || [], body: g.body || '' });
  }
  let n = 0, joined = 0;
  for (const p of src) {
    const home = place(p), done = [], cut = new Date(Date.now() - 14 * 864e5).toISOString();
    for (const t of p.tasks) {
      const w = turn(t), had = old.get(t.id);
      if (had) {
        w.was = had.id; const extra = had.events.filter(e => !['提出', '备注'].includes(e.kind) || (e.kind === '备注' && e.ref)); joined++;
        if (extra.length) { w.events.push(...extra); w.events.sort((a, b) => a.at.localeCompare(b.at)); if (had.status === 'done' && w.status !== 'done') { w.status = 'done'; w.doneAt = had.updatedAt; delete w.need; console.log(`在 Mass 里已经做完的，算完成：${w.title}`); } }
      }
      if (w.status === 'done' && w.doneAt < cut) done.push(w); else todos.save(to, home.id, w);
      n++;
    }
    todos.shelve(to, home.id, done);
    for (const m of p.milestones) { const d = path.join(to, 'todo', home.id, 'milestones'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${m.id}.json`), JSON.stringify(ms(m), null, 1)); }
    console.log(`${p.code} → ${home.name}：待办 ${p.tasks.length}，里程碑 ${p.milestones.length}，页面 ${p.pages.length}`);
  }
  console.log(`搬了 ${n} 条待办，并掉以前导进来的 ${joined} 份`);
}

// ---- 核对：每一条都从 Mass 这边读回来，和原件比
const bad = [], bare = l => { const m = LINE.exec(l); return m ? m[6].trim() : l; };
let nT = 0, nP = 0, nM = 0; const all = new Map();
for (const pid of todos.pids(to)) for (const w of [...todos.archived(to, pid), ...todos.list(to, pid)]) { if (all.has(w.id)) bad.push(`有两份：${w.title}`); all.set(w.id, w); }
for (const p of src) {
  for (const t of p.tasks) {
    const w = all.get(t.id); nT++;
    if (!w) { bad.push(`少了待办：${t.title}`); continue; }
    const text = `${w.body}\n${w.events.map(e => e.text).join('\n')}`, have = new Set(text.split('\n').map(l => l.trim())), miss = String(t.body || '').split('\n').map(l => l.trim()).filter(l => l && !/^## 执行记录$/.test(l) && !have.has(l) && !(bare(l) === '' || have.has(bare(l))));
    if (miss.length) bad.push(`「${t.title}」少了 ${miss.length} 行：${miss[0].slice(0, 60)}`);
    if (w.title !== String(t.title).trim()) bad.push(`标题不一样：${t.title}`);
    if (todos.stateOf(w) !== t.status && !(w.was && w.status === 'done')) bad.push(`状态不一样：${t.title}（${t.status} → ${todos.stateOf(w)}）`);
    for (const k of SAME) if (!empty(t[k]) && JSON.stringify(w[k]) !== JSON.stringify(t[k]) && !(k === 'need' && w.status === 'done')) bad.push(`${k} 不一样：${t.title}`);
    if (Math.abs(Date.parse(w.updatedAt) - Date.parse(t.updatedAt)) > 1) bad.push(`改动时间不一样：${t.title}`);
  }
  for (const g of p.pages) {
    const x = pages.find(to, g.id); nP++;
    if (!x) { bad.push(`少了页面：${g.title}`); continue; }
    if (x.body !== (g.body || '')) bad.push(`正文不一样：${g.title}`);
    if (x.title !== g.title.replace(/\s*[\r\n]+\s*/g, ' ').trim() || x.archived !== !!g.archived || x.version !== (g.version || 1) || x.section !== (g.section || '') || JSON.stringify(x.links) !== JSON.stringify(g.links || [])) bad.push(`页头不一样：${g.title}`);
  }
  for (const m of p.milestones) { nM++; const x = todos.milestone(to, m.id); if (!x || x.item.title !== m.title || x.item.body !== m.body || JSON.stringify(x.item.checks) !== JSON.stringify(m.checks)) bad.push(`里程碑不对：${m.title}`); }
}
console.log(`核对：待办 ${nT}，页面 ${nP}，里程碑 ${nM}。${bad.length ? `不对的 ${bad.length} 处` : '都对得上'}`);
for (const b of bad.slice(0, 40)) console.log(`  ${b}`);
process.exit(bad.length ? 3 : 0);
