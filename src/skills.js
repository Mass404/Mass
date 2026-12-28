// 技能：一件闭环的活的固定做法（拿到什么、交出什么、怎么算做完、步骤）。所有 bot 共用一个库，谁都能照着做；bot 身上只记它常用哪几个。
// 文件在数据目录 gear/<编号>/GEAR.md（以前叫装备，位置和文件名不动，别处都指着它），跟着同步，两台一样。
// 第一次用时从 skills-seed.js 写出来，之后以文件为准：已有的文件不覆盖，bot 和用户改过的留着。
const fs = require('./fsturn');
const path = require('path');
const seed = require('./skills-seed');
const posts = require('./posts');
const projects = require('./projects');
const crypto = require('crypto');
const { redact } = require('./redact');

const gearDir = dataDir => path.join(dataDir, 'gear');
const fileOf = (dataDir, id) => path.join(gearDir(dataDir), id, 'GEAR.md');

function gearMd(g) {
  const head = ['---', `id: ${g.id}`, `name: ${g.name}`, `group: ${g.group}`, `in: ${g.in}`, `out: ${g.out}`, `done: ${g.done}`, `tools: ${(g.tools || []).join(', ')}`, '---'];
  const body = [`# ${g.name}`, '', `- 拿到：${g.in}`, `- 交出：${g.out}`, `- 怎么算做完：${g.done}`, `- 要用的工具：${(g.tools || []).join('、') || '（只用命令行和文件）'}`, '', '## 步骤', '',
    ...(g.steps?.length ? g.steps.map((s, i) => `${i + 1}. ${s}`) : ['（还没写。第一次做完这件活，在交回里写一句「技能「' + g.name + '」补步骤：……」，把实际做法一步步列出来。）']), ...(g.extra ? ['', g.extra] : [])];
  return [...head, '', ...body, ''].join('\n');
}

/** 缺的技能文件和职业表补上；已有的不动（改过名的先升级一次，见 skills-seed.js 的 RENAMED / RETITLED） */
function ensure(dataDir) {
  const root = gearDir(dataDir);
  upgrade(dataDir);
  for (const g of seed.GEAR) {
    const f = fileOf(dataDir, g.id);
    // 12-21：体检从「只出卡片」改成自己整理；没被人改过的老说明换新（改过的不碰）
    if (fs.existsSync(f) && !(g.id === 'weekly-checkup' && fs.readFileSync(f, 'utf8').includes('它只出卡片、不动记忆'))) continue;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, gearMd(g));
  }
  const jf = path.join(root, 'jobs.json');
  if (!fs.existsSync(jf)) fs.writeFileSync(jf, JSON.stringify(seed.JOBS, null, 2) + '\n');
}

function upgrade(dataDir) {
  const root = gearDir(dataDir);
  if (!fs.existsSync(root)) return;
  for (const [from, toAny] of Object.entries(seed.RENAMED || {})) {
    const to = [].concat(toAny);
    if (fs.existsSync(path.join(root, from))) fs.rmSync(path.join(root, from), { recursive: true, force: true });
    // 职业表、bot 身上加 / 卸的单件跟着换编号
    const jf = path.join(root, 'jobs.json');
    try {
      const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
      let hit = false;
      for (const j of jobs) j.gear = [...new Set((j.gear || []).flatMap(id => (id === from ? ((hit = true), to) : [id])))];
      if (hit) fs.writeFileSync(jf, JSON.stringify(jobs, null, 2) + '\n');
    } catch {}
    const bots = path.join(dataDir, 'bots');
    for (const id of fs.existsSync(bots) ? fs.readdirSync(bots) : []) {
      const bf = path.join(bots, id, 'bot.json');
      try {
        const b = JSON.parse(fs.readFileSync(bf, 'utf8'));
        let hit = false;
        for (const k of ['gearAdd', 'gearOff']) if (Array.isArray(b[k]) && b[k].includes(from)) { b[k] = [...new Set(b[k].flatMap(x => (x === from ? to : [x])))]; hit = true; }
        if (hit) fs.writeFileSync(bf, JSON.stringify(b, null, 2));
      } catch {}
    }
  }
  // 体检资料库从资料员手里分出来，专设一个职业（12-19）：职业表里没有就补上；装备文件步骤还空着的换成写好的
  const jf = path.join(root, 'jobs.json');
  try {
    const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
    if (!jobs.some(j => j.id === 'archivist')) {
      for (const j of jobs) if (j.id === 'librarian') j.gear = (j.gear || []).filter(g => g !== 'weekly-checkup');
      const at = jobs.findIndex(j => j.id === 'librarian');
      jobs.splice(at < 0 ? jobs.length : at + 1, 0, seed.JOBS.find(j => j.id === 'archivist'));
      fs.writeFileSync(jf, JSON.stringify(jobs, null, 2) + '\n');
    }
  } catch {}
  try {
    const f = fileOf(dataDir, 'weekly-checkup');
    if (fs.readFileSync(f, 'utf8').includes('（还没写。')) fs.writeFileSync(f, gearMd(seed.GEAR.find(g => g.id === 'weekly-checkup')));
  } catch {}
  // MiniMax 的两件、看外网、剪素材（12-22）：装备文件还没有 = 第一次，给对应职业带上；用户以后卸掉的不会再加回来
  for (const [gear, jobIds] of [['make-voice', ['video', 'sfx']], ['minimax-image', ['artist']], ['social-read', ['publisher']], ['cut-video', ['video', 'promo']]]) {
    if (fs.existsSync(fileOf(dataDir, gear))) continue;
    try {
      const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
      for (const j of jobs) if (jobIds.includes(j.id) && !(j.gear || []).includes(gear)) j.gear = [...(j.gear || []), gear];
      fs.writeFileSync(jf, JSON.stringify(jobs, null, 2) + '\n');
    } catch {}
  }
  for (const [id, mark] of Object.entries(seed.REWRITTEN || {})) {
    const f = fileOf(dataDir, id);
    try { if (fs.readFileSync(f, 'utf8').includes(mark)) fs.writeFileSync(f, gearMd(seed.GEAR.find(g => g.id === id))); } catch {}
  }
  // 编辑部改成主笔 / 编辑 / 视频（12-20）：职业表里没有「编辑」就补上编辑、视频，写稿加上「写一篇文章」
  try {
    const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
    if (!jobs.some(j => j.id === 'editor')) {
      const w = jobs.find(j => j.id === 'writer');
      if (w && !(w.gear || []).includes('column-article')) w.gear = ['column-article', ...(w.gear || [])];
      const at = jobs.findIndex(j => j.id === 'promo');
      jobs.splice(at < 0 ? jobs.length : at + 1, 0, ...seed.JOBS.filter(j => j.id === 'editor' || j.id === 'video'));
      fs.writeFileSync(jf, JSON.stringify(jobs, null, 2) + '\n');
    }
  } catch {}
  // 装备改叫技能、测试室没有了（12-27）：文件里的叫法跟着换，别的不动
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = path.join(root, d.name, 'GEAR.md');
    try {
      const t = fs.readFileSync(f, 'utf8'), n = t.replace(/这件装备/g, '这个技能').replace('看他的职业和装备', '看他的标签和常用的技能').replace(/装备(?=「)/g, '技能').replace('要有测试室这一版的', '要有这一版的').replace('测试室没人时自己', '没有测试时自己');
      if (n !== t) fs.writeFileSync(f, n);
    } catch {}
  }
  // 测试（12-22 专业办公室）：职业表里没有就补上
  try {
    const jobs = JSON.parse(fs.readFileSync(jf, 'utf8'));
    if (!jobs.some(j => j.id === 'tester')) {
      const at = jobs.findIndex(j => j.id === 'coder');
      jobs.splice(at + 1, 0, seed.JOBS.find(j => j.id === 'tester'));
      fs.writeFileSync(jf, JSON.stringify(jobs, null, 2) + '\n');
    }
  } catch {}
  for (const [id, [was, now]] of Object.entries(seed.RETITLED || {})) {
    const f = fileOf(dataDir, id);
    try {
      const t = fs.readFileSync(f, 'utf8');
      if (parse(t).name !== was) continue;
      fs.writeFileSync(f, t.replace(`name: ${was}`, `name: ${now}`).replace(`# ${was}`, `# ${now}`));
    } catch {}
  }
}

function parse(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const meta = {};
  if (m) for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return meta;
}

// 技能文件头的缓存：列 bot 时每个 bot 都要过一遍全部技能，每次重读几十个文件太慢（12-21 用户嫌打开房间慢）。文件改了（时间或大小变了）才重读
const metaCache = new Map();
function metaOf(f) {
  let st;
  try { st = fs.statSync(f); } catch { metaCache.delete(f); return null; }
  const hit = metaCache.get(f);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.meta;
  const meta = parse(fs.readFileSync(f, 'utf8'));
  metaCache.set(f, { mtime: st.mtimeMs, size: st.size, meta });
  return meta;
}

/** 全部技能：{ id, name, group, in, out, done, tools[], path } */
const all = dataDir => fs.memo(`gear|${dataDir}`, () => readAll(dataDir)).slice();
const GROUP = { 主管: '派活', 资料员: '记忆', 助理: '杂事' };   // 文件里写的还是以前的职业名
function readAll(dataDir) {
  const root = gearDir(dataDir);
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = path.join(root, d.name, 'GEAR.md'), meta = metaOf(f);
    if (!meta) continue;
    out.push({ id: d.name, name: meta.name || d.name, group: GROUP[meta.group] || meta.group || '', in: meta.in || '', out: meta.out || '', done: meta.done || '', tools: (meta.tools || '').split(',').map(s => s.trim()).filter(Boolean), path: f });
  }
  const order = new Map(seed.GEAR.map((g, i) => [g.id, i]));
  return out.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999) || a.name.localeCompare(b.name));
}

const jobs = dataDir => fs.memo(`gearjobs|${dataDir}`, () => readJobs(dataDir));
function readJobs(dataDir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(gearDir(dataDir), 'jobs.json'), 'utf8')); if (Array.isArray(j)) return j; } catch {}
  return seed.JOBS;
}

/** bot 展开用：做哪一行、能用的目录、规矩、常用的技能、给人看的一行话 */
// at：做手艺活的人这次在做哪个项目（项目编号，可以给几个，头一个是主要的）；目录、规矩、记忆都只给它的
function describe(dataDir, raw, at) {
  const post = posts.of(dataDir, raw), pro = !!post && posts.isPro(post.room);
  const doing = pro ? [].concat(at || []).map(id => projects.projects(dataDir).find(p => p.id === id || p.aliases?.includes(id))).filter(Boolean) : [];
  if (doing.length) { post.at = doing[0].id; post.atName = doing[0].name; }
  const byId = new Map(all(dataDir).map(g => [g.id, g]));
  const mine = (raw.skills || []).map(id => byId.get(id)).filter(Boolean);
  const rules = rulesOf(raw), label = String(raw.label || '').trim();
  let line = label;
  for (const r of rules) { if (line.length + r.length > 160) break; line += (line ? '；' : '') + r.replace(/。$/, ''); }
  return { post, dirs: doing.flatMap(p => projects.localDirs(dataDir, p)), label, rules, skills: mine, others: post?.room === 'intern' ? [] : all(dataDir).filter(g => !mine.includes(g)), line };
}
/** 规矩一行一条 */
const rulesOf = raw => String(raw.rules || '').split('\n').map(s => s.trim()).filter(Boolean);

/** 写进 bot 开头的几节 */
function promptText(d) {
  const pro = d.post && posts.isPro(d.post.room), parts = [];
  if (d.label) parts.push(`你是${d.label}。`);
  if (pro) parts.push(d.post.at ? `现在做的是「${d.post.atName}」：只看、只改它的东西，别的项目的做法和规矩不要套过来。` : '各个项目的活都接，一次只做一个。现在没写是哪个项目：从用户的话里看得出就照那个做，看不出就先问，不要猜。',
    '给玩家、读者看的字（标题、帖子、商店文案、更新日志、游戏里的字）不自己写，把要点写清楚，在交回里请写稿的来写。',
    `学到的东西用 brain_propose 交：只对这个项目有用的不用填范围；哪个项目都用得上的手艺，范围填「${d.post.scope}」。`);
  if (d.dirs.length) parts.push(`${d.post.atName} 在这台电脑上的目录：${d.dirs.join('、')}`);
  let text = parts.join('\n');
  if (d.rules.length) text += `${text ? '\n\n' : ''}### 规矩（用户定的，一定要守）\n${d.rules.map(r => '- ' + r).join('\n')}`;
  if (d.skills.length || d.others.length) text += `${text ? '\n\n' : ''}### 技能\n每个技能是一件活的固定做法。接到的活对得上哪个，先读它的文件（步骤、路径、检查方法都在里面）照着做；对不上就照常自己判断。`
    + (d.skills.length ? `\n你常用的：\n${d.skills.map(g => `- ${g.name}：${g.in} → ${g.out}（${g.path}）`).join('\n')}` : '')
    + (d.others.length ? `\n别的也能用，文件在 ${path.dirname(path.dirname(d.others[0].path))}${path.sep}<编号>${path.sep}GEAR.md：${d.others.map(g => `${g.name}（${g.id}）`).join('、')}` : '');
  return text || '（还没说它做什么）';
}

/** 一个技能的全文，技能页点开看 */
function read(dataDir, id) {
  if (!/^[a-z0-9-]+$/.test(String(id))) throw new Error('没有这个技能');
  try { return fs.readFileSync(fileOf(dataDir, id), 'utf8').replace(/^---[\s\S]*?---\s*/, '').replace(/^# .*\n+/, ''); } catch { throw new Error('没有这个技能'); }
}

// ---------------------------------------------------------------- 在对话里存（12-28：做成一次，用户说「存下来」）
const own = id => /^my-[a-z0-9]+$/.test(String(id));   // 用户让存的；自带的不能去掉（下次启动又会补上）
/**
 * 新存一个，或者改已有的（给 id，或者名字一样）。改的时候没给的项照旧；步骤给了就整段换，后面的「坑」「通用清单」这些节不动
 * a：{ id, name, in, out, done, steps: [], tools: [], group }；返回 { id, name, made: 是不是新的 }
 */
function save(dataDir, a = {}, by = '') {
  const flat = (v, n) => redact(String(v ?? '')).replace(/\s+/g, ' ').trim().slice(0, n), list = all(dataDir), name = flat(a.name, 24);
  const was = a.id ? list.find(g => g.id === a.id || g.name === a.id) : list.find(g => g.name === name);
  if (a.id && !was) throw new Error(`没有「${a.id}」这个技能`);
  const steps = (Array.isArray(a.steps) ? a.steps : String(a.steps || '').split('\n')).map(s => flat(String(s).replace(/^\s*\d+[.、)）]\s*/, ''), 600)).filter(Boolean).slice(0, 30);
  const pick = (k, n) => flat(a[k], n) || was?.[k] || '', g = { id: was?.id || '', name: name || was?.name || '', group: flat(a.group, 8) || was?.group || '自己存的', in: pick('in', 200), out: pick('out', 200), done: pick('done', 200), tools: Array.isArray(a.tools) ? a.tools.map(t => flat(t, 40)).filter(Boolean) : was?.tools || [], steps };
  for (const [k, say] of [['name', 'name 给它起个名字'], ['in', 'in 写拿到什么才能开始'], ['out', 'out 写交出什么'], ['done', 'done 写怎么算做完']]) if (!g[k]) throw new Error(say);
  if (!was && steps.length < 2) throw new Error('steps 要把实际做法一步步写出来，至少两步');
  g.id ||= `my-${crypto.randomBytes(3).toString('hex')}`;
  const f = fileOf(dataDir, g.id), old = was ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : '';
  let text = gearMd(g);
  if (was) {
    const at = old.indexOf('\n## 步骤'), next = at < 0 ? -1 : old.indexOf('\n## ', at + 4), rest = next < 0 ? '' : old.slice(next).trim();
    if (!steps.length && at >= 0) text = text.slice(0, text.indexOf('\n## 步骤')) + old.slice(at, next < 0 ? undefined : next).trimEnd() + '\n';
    if (rest) text = `${text.trimEnd()}\n\n${rest}\n`;
    if (/^group: /m.test(old) && !a.group) text = text.replace(/^group: .*$/m, () => /^group: .*$/m.exec(old)[0]);   // 文件里写的是以前的职业名，照旧
  }
  if (by && !was) text = text.replace(/^---\n/, () => `---\nby: ${flat(by, 20)} ${new Date().toISOString().slice(0, 10)}\n`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return { id: g.id, name: g.name, made: !was, path: f };
}
/** 去掉自己存的：挪进回收站，常用它的也不再列 */
function remove(dataDir, id) {
  if (!own(id) || !fs.existsSync(fileOf(dataDir, id))) throw new Error('自带的技能不能去掉');
  const bin = path.join(dataDir, '回收站', 'gear'), to = path.join(bin, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`), bots = path.join(dataDir, 'bots');
  fs.mkdirSync(bin, { recursive: true });
  fs.renameSync(path.join(gearDir(dataDir), id), to);
  for (const b of fs.existsSync(bots) ? fs.readdirSync(bots) : []) {
    const f = path.join(bots, b, 'bot.json');
    try { const raw = JSON.parse(fs.readFileSync(f, 'utf8')); if (raw.skills?.includes(id)) fs.writeFileSync(f, JSON.stringify({ ...raw, skills: raw.skills.filter(x => x !== id) }, null, 2)); } catch { /* 读不了的不动 */ }
  }
  return true;
}

module.exports = { ensure, all, jobs, describe, promptText, rulesOf, read, own, save, remove };
