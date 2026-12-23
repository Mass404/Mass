// 职业和装备：bot 选职业就带一套默认装备，可以再加或卸单件（设计见工作台页「Mass bot 能力包与标签（草案）」）。
// 装备放在数据目录 gear/<id>/GEAR.md（跟着同步，两台一样），职业表在 gear/jobs.json。
// 第一次用时从 gear-seed.js 写出来，之后以文件为准：已有的文件不覆盖，bot 和用户改过的留着。
const fs = require('./fsturn');
const path = require('path');
const seed = require('./gear-seed');
const posts = require('./posts');
const projects = require('./projects');

const gearDir = dataDir => path.join(dataDir, 'gear');
const fileOf = (dataDir, id) => path.join(gearDir(dataDir), id, 'GEAR.md');

function gearMd(g) {
  const head = ['---', `id: ${g.id}`, `name: ${g.name}`, `group: ${g.group}`, `in: ${g.in}`, `out: ${g.out}`, `done: ${g.done}`, `tools: ${(g.tools || []).join(', ')}`, '---'];
  const body = [`# ${g.name}`, '', `- 拿到：${g.in}`, `- 交出：${g.out}`, `- 怎么算做完：${g.done}`, `- 要用的工具：${(g.tools || []).join('、') || '（只用命令行和文件）'}`, '', '## 步骤', '',
    ...(g.steps?.length ? g.steps.map((s, i) => `${i + 1}. ${s}`) : ['（还没写。第一次做完这件活，在交回里写一句「装备「' + g.name + '」补步骤：……」，把实际做法一步步列出来。）']), ...(g.extra ? ['', g.extra] : [])];
  return [...head, '', ...body, ''].join('\n');
}

/** 缺的装备文件和职业表补上；已有的不动（改过名的先升级一次，见 gear-seed 的 RENAMED / RETITLED） */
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
  // 发版前先过测试（12-22）：说明被改过也只加这一行
  try {
    const f = fileOf(dataDir, 'release'), t = fs.readFileSync(f, 'utf8');
    if (!t.includes('测试室')) fs.writeFileSync(f, t.replace(/^(- 要用的工具：.*)$/m, '$1\n- 开始前：要有测试室这一版的「上线前检查」结果；测试室没人时自己照那份清单过一遍，写明是自查。有不过或没测的，列给用户定'));
  } catch {}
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

// 装备文件头的缓存：列 bot 时每个 bot 都要过一遍全部装备，每次重读几十个文件太慢（12-21 用户嫌打开房间慢）。文件改了（时间或大小变了）才重读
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

/** 全部装备：{ id, name, group, in, out, done, tools[], path } */
const all = dataDir => fs.memo(`gear|${dataDir}`, () => readAll(dataDir)).slice();
function readAll(dataDir) {
  const root = gearDir(dataDir);
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = path.join(root, d.name, 'GEAR.md'), meta = metaOf(f);
    if (!meta) continue;
    out.push({ id: d.name, name: meta.name || d.name, group: meta.group || '', in: meta.in || '', out: meta.out || '', done: meta.done || '', tools: (meta.tools || '').split(',').map(s => s.trim()).filter(Boolean), path: f });
  }
  const order = new Map(seed.GEAR.map((g, i) => [g.id, i]));
  return out.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999) || a.name.localeCompare(b.name));
}

const jobs = dataDir => fs.memo(`gearjobs|${dataDir}`, () => readJobs(dataDir));
function readJobs(dataDir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(gearDir(dataDir), 'jobs.json'), 'utf8')); if (Array.isArray(j)) return j; } catch {}
  return seed.JOBS;
}

/** 这个 bot 身上的装备编号：职业默认的 + 加的 − 卸的 */
function equippedIds(dataDir, raw) {
  const byJob = new Map(jobs(dataDir).map(j => [j.id, j]));
  const ids = new Set();
  for (const j of raw.jobs || []) for (const g of byJob.get(j)?.gear || []) ids.add(g);
  for (const g of raw.gearAdd || []) ids.add(g);
  for (const g of raw.gearOff || []) ids.delete(g);
  return [...ids];
}

/** bot 展开用：职业名、装备、边界和说话的话、一行职责 */
// 上了岗的：职业和装备照岗位的来，边界两边都算（取严的），自己身上选的职业装备先放着，下岗了再用
// at：专业办公室的人这次在做哪个项目（项目编号，可以给几个，头一个是主要的）；目录、规矩、记忆都只给它的
function describe(dataDir, raw0, at) {
  const post = raw0.id ? posts.of(dataDir, raw0.id) : null;
  const raw = post ? { ...raw0, jobs: post.job ? [post.job] : [], gearAdd: post.gearAdd, gearOff: post.gearOff, limits: [...(raw0.limits || []), ...(post.limits || [])] } : raw0;
  const jobNames = (raw.jobs || []).map(id => jobs(dataDir).find(j => j.id === id)?.name).filter(Boolean);
  const byId = new Map(all(dataDir).map(g => [g.id, g]));
  const gear = equippedIds(dataDir, raw).map(id => byId.get(id)).filter(Boolean);
  const limits = seed.LIMITS.filter(l => (raw.limits || []).includes(l.id));
  const talk = seed.TALK.filter(t => (raw.talk || []).includes(t.id));
  const note = String(raw.duty || '').trim();
  const line = [post ? posts.label(post) : jobNames.join('、'), post?.note, note].filter(Boolean).join('；');
  // 老项目维护的岗位：管的是标了 maint 的那几个项目，目录是它们的
  const maint = post?.room === 'legacy' ? projects.projects(dataDir).filter(p => p.maint) : [];
  const pro = !!post && posts.isPro(post.room), doing = pro ? [].concat(at || []).map(id => projects.projects(dataDir).find(p => p.id === id || p.aliases?.includes(id))).filter(Boolean) : [];
  if (doing.length) { post.at = doing[0].id; post.atName = doing[0].name; }
  const dirs = pro ? doing.flatMap(p => projects.localDirs(dataDir, p)) : !post || posts.isShared(post.room) ? [] : post.room === 'legacy' ? maint.flatMap(p => projects.localDirs(dataDir, p)) : projects.localDirs(dataDir, projects.getProject(dataDir, post.project));
  if (post?.room === 'legacy') post.maintNames = maint.map(p => p.name);
  return { post, dirs, jobNames, gear, limits, talk, note, line };
}

/** 写进 bot 开头的几节 */
function promptText(d) {
  const parts = [];
  if (d.post) {
    const all = posts.isShared(d.post.room), pro = posts.isPro(d.post.room);
    const legacy = d.post.room === 'legacy' ? `接这几个老项目的维护：${(d.post.maintNames || []).join('、') || '（还没有）'}；别的项目的不接。` : '';
    if (pro) parts.push([`岗位：${posts.label(d.post)}。各个项目的活都接，一次只做一个。`,
      d.post.at ? `现在做的是「${d.post.atName}」：只看、只改它的东西，别的项目的做法和规矩不要套过来。` : '现在没写是哪个项目：从用户的话里看得出就照那个做，看不出就先问，不要猜。',
      '给玩家、读者看的字（标题、帖子、商店文案、更新日志、游戏里的字）不自己写，把要点写清楚，在交回里请主笔来写。',
      `学到的东西用 brain_propose 交：只对这个项目有用的不用填范围；哪个项目都用得上的手艺，范围填「${posts.FIXED.find(f => f.room === d.post.room).scope}」。`].join('\n'));
    else parts.push(`岗位：${posts.label(d.post)}。${legacy || (all ? '各个游戏的活都接。' : `只做 ${d.post.projectName} 的活，别的项目的不接，说清楚该找那个项目的人。`)}`);
    if (d.post.note) parts.push(`岗位要做的：${d.post.note}`);
    if (d.dirs.length) parts.push(`${d.post.room === 'legacy' ? '这些项目' : pro ? d.post.atName : d.post.projectName} 在这台电脑上的目录：${d.dirs.join('、')}`);
  } else if (d.jobNames.length) parts.push(`职业：${d.jobNames.join('、')}。`);
  if (d.talk.length) parts.push(`说话：${d.talk.map(t => t.text).join('')}`);
  if (d.note) parts.push(`补充：${d.note}`);
  let text = parts.join('\n') || '（还没定职业）';
  if (d.limits.length) text += `\n\n### 边界（一定要守）\n${d.limits.map(l => '- ' + l.text).join('\n')}`;
  if (d.gear.length) text += `\n\n### 你的装备\n每件装备是一件闭环的活的固定做法。接到的活对得上哪件，先读那件的文件（步骤、路径、检查方法都在里面）照着做；对不上就照常自己判断。没装的活也可以做，只是没有现成做法。\n${d.gear.map(g => `- ${g.name}：${g.in} → ${g.out}（${g.path}）`).join('\n')}\n\n装备里写的和实际不一样（路径变了、命令报错、少一步），或者步骤还空着，做完后在交回里写一句「装备「名字」要改：……」。装备文件是大家共用的，不要自己直接改，由用户点头后改。`;
  return text;
}

module.exports = { ensure, all, jobs, equippedIds, describe, promptText, LIMITS: seed.LIMITS, TALK: seed.TALK };
