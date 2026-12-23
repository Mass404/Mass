// 项目和「事」：一件事从提出到交付的全过程（谁提出、交给谁、卡在谁手上、产出了什么、花了多少）。
// 数据目录/projects.json：[{ id, name, dirs, scope, createdAt }]，dirs 是 Mass-PC 上的目录；
// 别的电脑上的目录在 数据目录/projects-at/<设备>.json：{ 项目编号: [目录] }（不放 projects.json：旧版保存项目时会抹掉新字段）。匹配只用本机的、且存在的；
// 数据目录/works/<项目编号>.json：[{ id, title, status: open|done, createdAt, updatedAt, by, waiting, events }]。
// 事件：{ id, at, who, kind, text, ref? }；交回事件另带 status 和 usage，运行记录只在本机，换电脑也要看得到。
// 每条都有 id，同步时按 id 三方合并。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const brain = require('./brain');
const place = require('./place');
const { redact } = require('./redact');

const KINDS = ['提出', '要求', '步骤', '派活', '交回', '问', '答', '审查', '返工', '动手', '提交', '发版', '完成', '备注', '纠正'];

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
  { name: '厂牌', dirs: [], scope: '宣发' },
];

// 种子项目的编号按名字算：两台各自种出来的是同一条
const seedId = name => 'p' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 12);

/** 补一个固定项目：编号按名字算，两台各补一次也是同一条 */
function addSeed(dataDir, p) {
  const raw = rawProjects(dataDir);
  if (!raw.some(x => x.id === seedId(p.name))) writeList(projectsFile(dataDir), [...raw, { id: seedId(p.name), ...p, createdAt: new Date().toISOString() }]);
}

/** projects.json 里原样的条目，可能有同名的两条（两台各建过）。写回时用它，读用 projects()。 */
function rawProjects(dataDir) {
  const file = projectsFile(dataDir);
  if (!fs.existsSync(file)) {
    const now = new Date().toISOString();
    writeList(file, SEED.map(p => ({ id: seedId(p.name), ...p, createdAt: now })));
  }
  return readList(file);
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const older = (a, b) => cmp(String(a.createdAt || ''), String(b.createdAt || '')) || cmp(String(a.id), String(b.id));

/**
 * 同名的算一个项目：用建得最早的那条（同时建的比编号，和数组顺序无关，两台算得一样），
 * 其余的编号记在 aliases 里，它们名下的事照样归这个项目。只在读时合，文件里两条都留着。
 */
function dedupe(list) {
  const groups = new Map();
  for (const p of list) {
    if (!groups.has(p.name)) groups.set(p.name, []);
    groups.get(p.name).push(p);
  }
  return [...groups.values()].map(g => {
    if (g.length === 1) return g[0];
    const all = [...g].sort(older), main = all[0];
    const aliases = [...new Set(all.map(p => p.id))].filter(id => id !== main.id);
    return { ...main, dirs: [...new Set(all.flatMap(p => p.dirs || []))], scope: all.map(p => p.scope).find(Boolean) ?? null, ...(aliases.length ? { aliases } : {}) };
  });
}

const isProject = (p, id) => p.id === id || !!p.aliases?.includes(id);

const projects = dataDir => fs.memo(`projects|${dataDir}`, () => dedupe(rawProjects(dataDir))).map(p => ({ ...p }));

/** 一个项目编号（或它的旧编号）对应的所有编号，现用的在最前 */
function idsOf(dataDir, projectId) {
  const p = fs.memo(`projfile|${dataDir}`, () => dedupe(readList(projectsFile(dataDir)))).find(x => isProject(x, projectId));
  return p ? [p.id, ...(p.aliases || [])] : [projectId];
}

function getProject(dataDir, idOrName) {
  const key = String(idOrName || '').trim();
  const p = projects(dataDir).find(x => isProject(x, key) || x.name === key);
  if (!p) throw new Error(`没有这个项目：${idOrName}`);
  return p;
}

// ---- 项目目录按设备分
const dirsFile = (dataDir, device) => path.join(dataDir, 'projects-at', `${String(device).replace(/[^\w-]/g, '')}.json`);
function readMap(file) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
const cleanDirs = list => [...new Set((Array.isArray(list) ? list : []).map(d => String(d).trim()).filter(Boolean))];

/** 项目在某台电脑上的目录。p 是 dedupe 之后的，旧编号名下记的也算 */
function dirsOn(dataDir, p, device) {
  if (!device || place.isLegacyDevice(dataDir, device)) return p.dirs || [];
  const map = readMap(dirsFile(dataDir, device));
  return [...new Set([p.id, ...(p.aliases || [])].flatMap(id => cleanDirs(map[id])))];
}
const localDirs = (dataDir, p) => dirsOn(dataDir, p, place.me());

/** 项目页要填的几行：Mass-PC 一行（就是 dirs），别的登记过的电脑各一行 */
function placesOf(dataDir, p) {
  const me = place.me();
  if (!me) return [];
  const devs = place.latestPerName(dataDir).map(d => ({ id: d.id, name: d.name, lastSeen: d.lastSeen || '' }));
  if (!devs.some(d => d.id === me)) devs.push({ id: me, name: place.myName(), lastSeen: '' });
  const legacy = devs.filter(d => place.isLegacyDevice(dataDir, d.id)).sort((a, b) => (b.id === me) - (a.id === me) || String(b.lastSeen).localeCompare(String(a.lastSeen)));
  const rows = [];
  if (legacy.length) rows.push({ id: legacy[0].id, name: legacy[0].name, here: legacy[0].id === me, dirs: p.dirs || [] });
  else if (p.dirs?.length) rows.push({ id: '', name: place.UNKNOWN, here: false, dirs: p.dirs });
  for (const d of devs) if (!legacy.includes(d)) rows.push({ id: d.id, name: d.name, here: d.id === me, dirs: dirsOn(dataDir, p, d.id) });
  return rows;
}

/** 能选的记忆范围：认得名字的几个，加上大脑里已经用着的（通用、本机哪间都看得到，不用选） */
const scopes = dataDir => [...new Set([...Object.keys(brain.SCOPE_WORDS), ...brain.list(dataDir).map(e => e.scope)])].filter(s => s && !['通用', '本机'].includes(s));

/** input.dirs 直接写 dirs；input.places = { 设备: [目录] } 按设备写，没提到的设备不动 */
function saveProject(dataDir, input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('项目要有名字');
  let scope = input.scope ? String(input.scope).trim() : null;
  if (scope && !scopes(dataDir).includes(scope)) throw new Error(`没有这个记忆范围：${scope}（可用：${scopes(dataDir).join('、')}）`);
  let dirs = input.places && input.dirs === undefined ? null : cleanDirs(input.dirs);   // null = 老 dirs 原样留着
  const elsewhere = [];
  for (const [device, list] of Object.entries(input.places || {})) {
    if (!device || place.isLegacyDevice(dataDir, device)) dirs = cleanDirs(list);
    else { place.checkTarget(dataDir, device); elsewhere.push([device, cleanDirs(list)]); }
  }
  const raw = rawProjects(dataDir), all = dedupe(raw);
  const old = input.id && all.find(p => isProject(p, input.id));
  if (all.some(p => p.name === name && p !== old)) throw new Error(`已经有叫「${name}」的项目`);
  // 没选范围的项目，记忆按项目名归它；改名前已经有记忆的，把旧名字留作范围，不然全认不出来了
  if (old && !scope && name !== old.name && brain.list(dataDir).some(e => e.scope === old.name.slice(0, 20))) scope = old.name.slice(0, 20);
  const look = String(input.look ?? old?.look ?? '').replace(/[^a-z0-9]/g, ''), more = look ? { look } : {};   // 办公室背景，空着就按项目自动配
  if (input.maint ?? old?.maint) more.maint = true;   // 不再开发新内容：交给老项目维护（12-21）
  let saved;
  if (!old) {
    saved = { id: newId(), name, dirs: dirs || [], scope, ...more, createdAt: new Date().toISOString() };
    writeList(projectsFile(dataDir), [...raw, saved]);
  } else {
    // 同名的几条一起改，不然改完名，旧名字那条又作为另一个项目冒出来
    writeList(projectsFile(dataDir), raw.map(p => (p.name === old.name ? { id: p.id, name, dirs: dirs ?? p.dirs ?? [], scope, ...more, createdAt: p.createdAt } : p)));
    saved = { id: old.id, name, dirs: dirs ?? old.dirs ?? [], scope, ...more, createdAt: old.createdAt, ...(old.aliases ? { aliases: old.aliases } : {}) };
  }
  for (const [device, list] of elsewhere) {
    const file = dirsFile(dataDir, device), map = readMap(file);
    for (const id of saved.aliases || []) delete map[id];
    map[saved.id] = list;
    writeList(file, map);
  }
  return saved;
}

/** 只删项目本身（同名的几条一起删），它的事留在 works/ 里（同步时别的电脑可能还在用） */
function removeProject(dataDir, id) {
  const raw = rawProjects(dataDir);
  const gone = dedupe(raw).find(p => isProject(p, id));
  if (!gone) throw new Error(`没有这个项目：${id}`);
  const fixed = require('./posts').roomOf(gone);
  if (fixed.room !== 'dev') throw new Error(`「${gone.name}」是${fixed.title}，固定的，不能删`);
  writeList(projectsFile(dataDir), raw.filter(p => p.name !== gone.name));
}

const PROMO_RE = /稿件|发一条|写一条.*(稿|帖)|写.{0,3}稿|\bx\b|推特|twitter/i;
const norm = p =>String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** 一段话 / 一个工作目录属于哪个项目：目录在项目目录里，或话里提到项目目录、项目名。目录只认存在的。 */
function match(dataDir, { text = '', dir = '' } = {}) {
  const { isPro, roomOf } = require('./posts');
  const t = norm(text), d = norm(dir), all = projects(dataDir).filter(p => !isPro(roomOf(p).room) && roomOf(p).room !== 'intern');   // 专业办公室、实习生办公室不是项目，事不挂在它们名下
  const live = p => localDirs(dataDir, p).filter(x => fs.existsSync(x)).map(norm);
  // 目录比名字准：先看所有项目的目录，再看名字（路径里碰巧带着别的项目名不算）
  const byDir = all.find(p => live(p).some(x => (d && (d === x || d.startsWith(x + '/'))) || (t && t.includes(x))));
  if (byDir) return byDir;
  // 发帖、写稿这类需求归厂牌（scope 宣发），哪怕话里带着游戏名
  if (PROMO_RE.test(String(text)) || brain.SCOPE_WORDS.宣发.some(re => re.test(String(text)))) {
    const promo = all.find(p => p.scope === '宣发');
    if (promo) return promo;
  }
  return all.find(p => {
    const name = p.name.toLowerCase();
    if (!t) return false;
    if (!/^[\w .-]+$/.test(name)) return t.includes(name);
    return new RegExp(`(^|[^a-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_])`).test(t);
  }) || null;
}

// ---------------------------------------------------------------- 事
function works(dataDir, projectId) {
  const out = [], seen = new Set();
  for (const id of idsOf(dataDir, projectId)) {
    for (const w of readList(worksFile(dataDir, id))) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      // 一台标了完成、另一台随后推来带 waiting 的交回，合出来会两样都在：做完的事不等谁
      out.push(w.status === 'done' && w.waiting ? { ...w, waiting: '' } : w);
    }
  }
  return out;
}

/** 只知道事的编号时，在所有项目里找 */
function find(dataDir, workId) {
  for (const p of projects(dataDir)) {
    const w = works(dataDir, p.id).find(x => x.id === workId);
    if (w) return { project: p, work: w };
  }
  throw new Error(`没有这件事：${workId}`);
}

function update(dataDir, projectId, workId, fn) {
  // 事写回它原来所在的那个文件（可能在旧编号名下）
  for (const id of idsOf(dataDir, projectId)) {
    const file = worksFile(dataDir, id), all = readList(file);
    const i = all.findIndex(w => w.id === workId);
    if (i < 0) continue;
    fn(all[i]);
    all[i].updatedAt = new Date().toISOString();
    writeList(file, all);
    return all[i];
  }
  throw new Error(`没有这件事：${workId}`);
}

// 提交的正文要完整留着（稿件各平台版本、互动原文），其他事件一句话就够
// 英文稿、小红书稿记成备注，也是整篇稿子（12-22：英文稿存到 2000 字就断了，没人发现）
const textLimit = (kind, text) => (/^(英文稿|小红书稿)/.test(text.trim()) ? 20000 : kind === '提交' ? 8000 : 2000);

/** 一条提交的内容指纹：正文加上互动的平台、目标、动作；用户通过时认的是它，改了任何一处就对不上 */
const submitHash = (text, ref) => crypto.createHash('sha1').update(JSON.stringify([text, ref?.platform || '', ref?.target || '', ref?.action || ''])).digest('hex').slice(0, 16);

function makeEvent(who, kind, text, extra = {}) {
  if (!KINDS.includes(kind)) throw new Error(`事件类型不对：${kind}（可用：${KINDS.join('、')}）`);
  const e = { id: newId(), at: new Date().toISOString(), who: String(who || '').trim() || '未署名', kind, text: clip(redact(String(text || '')), textLimit(kind, String(text || ''))) };
  for (const [k, v] of Object.entries(extra)) if (v != null && v !== '') e[k] = k === 'ref' ? redact(v) : v;
  if (kind === '提交') e.ref = { ...(e.ref || {}), hash: submitHash(e.text, e.ref) };
  return e;
}

// ---------------------------------------------------------------- 放行（对外的东西只认用户的通过）
const submits = w => (w.events || []).filter(e => e.kind === '提交' && e.ref?.hash);

/**
 * 用户回答一个问题时顺带记的放行：只有在这件事上有提交、且回答是「通过 / 全通过」才放行。
 * approved = 当时最新一条提交的指纹；approvedAll = 当时所有提交的指纹（一批互动一次放行）。
 * 其他回答记 approved 为空串，把更早的放行作废。
 */
function approvalRef(work, answer) {
  const subs = submits(work);
  if (!subs.length) return {};
  const ok = /^(全)?通过$/.test(String(answer || '').trim());
  return ok ? { approved: subs[subs.length - 1].ref.hash, approvedAll: [...new Set(subs.map(e => e.ref.hash))] } : { approved: '' };
}

/**
 * 没法确认发没发的平台：填到一半断了、页面卡住，看不出到底发出去没有。标着的时候谁都不许再填第二份，
 * 直到拿出正式页链接，或者用户说了发没发（ref.sent / ref.notSent 只有 Mass 按用户点的按钮记，workops 里别人报的会去掉）。
 */
function doubts(w) {
  const open = new Set();
  for (const e of w.events || []) {
    const p = e.ref?.platform && String(e.ref.platform);
    if (!p) continue;
    if (e.ref.unsure && !e.ref.url) open.add(p);
    else if ((e.kind === '动手' && e.ref.url) || e.ref.sent || e.ref.notSent) open.delete(p);
  }
  return [...open];
}
/** 填好停在发布前、等用户点发布的平台。发了（有链接或用户说发了）、用户说没发、或者变成没法确认，就不算了 */
function readyOn(w) {
  const open = new Set();
  for (const e of w.events || []) {
    const p = e.ref?.platform && String(e.ref.platform);
    if (!p) continue;
    if ((e.kind === '动手' && e.ref.url) || e.ref.sent || e.ref.notSent || e.ref.unsure) open.delete(p);
    else if (e.kind === '动手' && e.ref.ready) open.add(p);
  }
  return [...open];
}
/** 发出去了的平台：有正式页链接，或者用户说发了 */
const sentOn = w => [...new Set((w.events || []).filter(e => e.kind === '动手' && e.ref?.platform && (e.ref.url || e.ref.sent)).map(e => String(e.ref.platform)))];

/** 稿件放行状态：最后一条提交的指纹 == 最近一次用户回答记下的 approved 才算放行；items 是每条提交各自的状态（互动批量用） */
function pieceStatus(w) {
  const subs = submits(w);
  const hash = subs.length ? subs[subs.length - 1].ref.hash : '';
  const mine = (w.events || []).filter(e => e.who === '你' && e.ref && 'approved' in e.ref);
  const last = mine[mine.length - 1]?.ref;
  const all = new Set(last?.approvedAll || []);
  return {
    approved: !!hash && !!last && last.approved === hash,
    hash,
    posted: sentOn(w),
    ready: readyOn(w),
    unsure: doubts(w),
    items: subs.filter(e => e.ref.action).map(e => ({ id: e.id, platform: e.ref.platform || '', action: e.ref.action, approved: !!last?.approved && all.has(e.ref.hash) })),
  };
}

/**
 * ask_user 发起时要附给用户看的提交原文：最新一条提交还没放行才附。
 * 批量互动（有 action 的提交）附所有没放行的，带编号；稿件只附最新一条。没有就返回空串。
 */
function pendingSubmitText(w) {
  const subs = submits(w);
  if (!subs.length) return '';
  const st = pieceStatus(w);
  if (st.approved) return '';
  const batch = subs.filter(e => e.ref.action);
  if (batch.length && subs[subs.length - 1].ref.action) {
    const open = batch.filter(e => !st.items.find(i => i.id === e.id)?.approved);
    if (!open.length) return '';
    return open.map((e, i) => `${i + 1}. ${[e.ref.platform, e.ref.action, e.ref.target].filter(Boolean).join(' · ')}\n${e.text}`).join('\n\n');
  }
  return subs[subs.length - 1].text;
}

/** 开一件事，记一条「提出」 */
function start(dataDir, projectId, { title, by, text }) {
  const t = clip(firstLine(redact(String(title || ''))), 120);
  if (!t) throw new Error('事要有标题');
  const now = new Date().toISOString();
  const who = String(by || '').trim() || '你';
  const work = { id: newId(), title: t, status: 'open', createdAt: now, updatedAt: now, by: who, waiting: '', events: [makeEvent(who, '提出', text || t)] };
  const file = worksFile(dataDir, idsOf(dataDir, projectId)[0]);
  writeList(file, [...readList(file), work]);
  return work;
}

/** 一件事的总用量：所有带 usage 的事件相加（每个运行段只记一条事件：交回或问，同事、嵌套的 ask_bot 各是自己的运行，所以不重复） */
function workUsage(events) {
  const s = { input: 0, output: 0, cost: 0 };
  for (const e of events || []) if (e.usage) { s.input += e.usage.input || 0; s.output += e.usage.output || 0; s.cost += e.usage.cost || 0; }
  return s;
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

function done(dataDir, projectId, workId, { who, text, ref } = {}) {
  const e = makeEvent(who || '你', '完成', text || '完成', { ref });
  return update(dataDir, projectId, workId, w => { w.events.push(e); w.status = 'done'; w.waiting = ''; });
}

/** 重开：状态改回进行中，记一条备注 */
function reopen(dataDir, projectId, workId, { who } = {}) {
  const e = makeEvent(who || '你', '备注', '重开');
  return update(dataDir, projectId, workId, w => { if (w.status === 'done') w.waiting = ''; w.events.push(e); w.status = 'open'; });
}

/** 自动开的事的标题：取第一行，截到第一个句号/冒号/括号前，最多 30 个字（超了先退到逗号）。开头是「用户说：」的取他说的话 */
function autoTitle(text) {
  let t = firstLine(redact(String(text || '')));
  const said = /^用户(?:原话|说)[：:]\s*(?:「([^」]+)」?)?/.exec(t);
  if (said) t = said[1] || t.slice(said[0].length) || t;
  const cut = t.search(/[。：:（(]/);
  if (cut > 0) t = t.slice(0, cut);
  t = t.trim();
  const chars = [...t];
  if (chars.length <= 30) return t;
  const head = chars.slice(0, 30).join(''), comma = Math.max(head.lastIndexOf('，'), head.lastIndexOf('；'));
  return comma >= 10 ? head.slice(0, comma) : head;
}

/** 改事的标题 */
function rename(dataDir, projectId, workId, title) {
  const t = clip(firstLine(redact(String(title || ''))), 120);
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

// ---------------------------------------------------------------- 从工作台导入
const WB_PROJECTS = { crawler: '桌宠', hvz: '荒诞日常', notebook: '工作台', sol: 'SOL' };
const WB_SCOPES = { crawler: 'crawler', hvz: 'hvz', notebook: 'workbench', sol: 'sol' };

const toIso = v => { const t = new Date(v); return v && !isNaN(t) ? t.toISOString() : null; };

/** 「月-日 时:分」补上年份：取原待办创建时间的年份，早于创建时间一天以上就算下一年 */
function recordTime(mo, d, h, mi, createdAt, fallback) {
  const base = new Date(createdAt);
  if (isNaN(base)) return fallback;
  const t = new Date(base.getFullYear(), mo - 1, d, h, mi);
  if (isNaN(t) || t.getMonth() !== mo - 1) return fallback;
  if (t < base - 86400000) t.setFullYear(t.getFullYear() + 1);
  return t.toISOString();
}

/** 把 body 拆成正文和执行记录；记录行「- 月-日 时:分 谁：内容」，不是这个格式的行接在上一条后面，没有上一条就单独成条 */
function splitBody(body, createdAt, fallback) {
  const parts = String(body || '').split(/^## 执行记录[ \t]*$/m);
  const text = (parts[0] || '').trim();
  const records = [];
  let unparsed = 0;
  for (const raw of (parts[1] || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^-\s*(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})\s+([^\s：:（(「]{1,8})[：:]\s*([\s\S]*)$/.exec(line);
    if (m) { records.push({ at: recordTime(+m[1], +m[2], +m[3], +m[4], createdAt, fallback), who: m[5], text: m[6] }); continue; }
    unparsed++;
    const t = /^-\s*(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})\s+([\s\S]*)$/.exec(line);
    if (t) { records.push({ at: recordTime(+t[1], +t[2], +t[3], +t[4], createdAt, fallback), who: '工作台', text: t[5] }); continue; }
    if (records.length) records[records.length - 1].text += '\n' + line.replace(/^-\s*/, '');
    else records.push({ at: fallback, who: '工作台', text: line.replace(/^-\s*/, '') });
  }
  return { text, records, unparsed };
}

/** 把工作台的待办导成「事」：一条提出 + 每行执行记录一条备注。同一个工作台编号只导一次。 */
function importWorkbench(dataDir, tasks, { projectMap = {}, dry = false } = {}) {
  const map = { ...WB_PROJECTS, ...projectMap };
  const all = projects(dataDir);
  const made = new Map();      // 项目名 → 项目；dry 时先不写
  const result = { created: 0, skipped: 0, projectsCreated: 0, unparsed: 0, byProject: {} };
  const batches = new Map();   // 项目名 → { project, list, seen }
  const now = new Date().toISOString();
  for (const t of tasks) {
    const name = map[t.project] || t.project;
    if (!name) continue;
    let b = batches.get(name);
    if (!b) {
      let p = all.find(x => x.name === name) || made.get(name);
      if (!p) {
        const scope = WB_SCOPES[t.project] && WB_SCOPES[t.project] in brain.SCOPE_WORDS ? WB_SCOPES[t.project] : null;
        p = dry ? { id: '(新)', name, dirs: [], scope } : saveProject(dataDir, { name, dirs: [], scope });
        made.set(name, p);
        result.projectsCreated++;
      }
      const isNew = p.id === '(新)';
      // list 只是现用编号那个文件（要整个写回）；查重要连旧编号名下的一起看
      b = { project: p, list: isNew ? [] : readList(worksFile(dataDir, p.id)), seen: new Set((isNew ? [] : works(dataDir, p.id)).map(w => w.source?.workbench).filter(Boolean)) };
      batches.set(name, b);
    }
    if (b.seen.has(t.id)) { result.skipped++; continue; }
    b.seen.add(t.id);
    const created = toIso(t.createdAt) || now;
    const fallback = toIso(t.updatedAt) || created;
    const { text, records, unparsed } = splitBody(t.body, created, fallback);
    result.unparsed += unparsed;
    const events = [{ ...makeEvent('你', '提出', text || t.title, { at: created }), text: text || t.title }];
    for (const r of records) events.push({ ...makeEvent(r.who, '备注', r.text, { at: r.at }), text: r.text });
    const last = events.reduce((m, e) => (e.at > m ? e.at : m), fallback);
    const work = { id: newId(), title: String(t.title || '').trim() || '（无标题）', status: 'open', createdAt: created, updatedAt: last, by: '你', waiting: '', source: { workbench: t.id }, events };
    if (t.group) work.group = t.group;
    if (t.kind) work.kind = t.kind;
    if (t.order != null) work.order = t.order;
    b.list.push(work);
    result.created++;
    result.byProject[name] = (result.byProject[name] || 0) + 1;
  }
  if (!dry) for (const b of batches.values()) writeList(worksFile(dataDir, b.project.id), b.list);
  return result;
}

function summary(w) {
  const last = w.events[w.events.length - 1];
  return { id: w.id, title: w.title, status: w.status, group: w.group || '', order: w.order ?? null, by: w.by, waiting: w.status === 'done' ? '' : w.waiting || '', createdAt: w.createdAt, updatedAt: w.updatedAt, lastEventAt: last?.at || w.updatedAt, events: w.events.length, interventions: interventions(w) };
}

function projectList(dataDir) {
  const { roomOf } = require('./posts');
  return projects(dataDir).map(p => ({ ...p, room: roomOf(p).room, roomTitle: roomOf(p).title, pro: !!roomOf(p).pro, places: placesOf(dataDir, p), open: works(dataDir, p.id).filter(w => w.status !== 'done').length }));
}

/** 给主管的提示尾巴：这个需求已经替它开成事了，别再 work_start（lead:ask 和 MCP task_send 共用） */
function leadOpenedNote(workId, projectName) {
  return `（这个需求已经开成事 ${workId}，项目「${projectName}」。直接用这件事，不要再 work_start；标题不合适就 work_rename。先用 work_brief 把用户的要求一条条记下；要几个人或分几步做的，用 work_plan 列好步骤再派，发帖、长文、发版、修问题、出图有现成流程。）`;
}

module.exports = { scopes, seedId, addSeed, localDirs, leadOpenedNote, workUsage, approvalRef, pieceStatus, doubts, readyOn, sentOn, pendingSubmitText, importWorkbench, KINDS, projects, getProject, saveProject, removeProject, match, works, find, start, log, done, reopen, rename, autoTitle, interventions, interventionStats, summary, projectList };
