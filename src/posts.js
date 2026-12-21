// 岗位：归项目，不归 bot。一个岗位带职业、装备、边界和补充，bot 来上岗就用岗位的这一套；一个 bot 只上一个岗。
// 数据目录/posts.json：[{ id, project, name, job, gearAdd[], gearOff[], limits[], note, bot?, since?, createdAt }]，按 id 三方合并。
// 没人在岗就没有 bot 这个键（不写空串）：两台各自种出同一条时，合并不会把已经安排的人冲掉。
// 房间：Mass 开发室、编辑部（厂牌）、发行部各对着一个固定项目，其余项目一个一间办公室。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const projects = require('./projects');

const FIXED = [
  { room: 'mass', name: 'Mass', scope: 'mass', title: 'Mass 开发室' },
  { room: 'editorial', name: '厂牌', scope: '宣发', title: '编辑部' },
  { room: 'publishing', name: '发行部', scope: null, title: '发行部' },
  // 老项目维护（12-21 用户）：不再开发新内容的项目（项目上标 maint）交给这间，由这里的全栈开发接
  { room: 'legacy', name: '老项目维护', scope: null, title: '老项目维护' },
];
const DEV = { room: 'dev', title: '项目办公室' };

const OUT = ['ask-first', 'no-password'];   // 对外的岗位默认带上：发布先问、不碰密码
const SEED = [
  { room: 'mass', key: 'coder', name: '程序', job: 'coder' },
  { room: 'mass', key: 'artist', name: '界面美术', job: 'artist' },
  { room: 'editorial', key: 'writer', name: '主笔', job: 'writer', limits: ['no-password'], note: '用户的代笔，以用户的名义写文稿。只写、只研究怎么写好；配图和发布不归它。' },
  { room: 'editorial', key: 'editor', name: '编辑', job: 'editor', limits: ['no-publish', 'no-password'], note: '配图、加链接和平台组件、做小红书贴图版，把内容填进发布页（发布由用户点），看数据和评论、找选题。' },
  { room: 'editorial', key: 'video', name: '视频', job: 'video', limits: ['no-publish', 'no-password'], note: '只做视频，专门精进做视频；发布交给编辑。' },
  { room: 'publishing', key: 'store', name: '商店维护', gearAdd: ['edit-store-page', 'store-copy', 'store-shot'], limits: OUT, note: '维护所有在售游戏的商店页。' },
  { room: 'publishing', key: 'data', name: '数据', gearAdd: ['week-stats', 'research'], limits: OUT, note: '看所有在售游戏的销量、评价和流量。' },
  { room: 'legacy', key: 'fullstack', name: '全栈开发', job: 'coder', note: '维护不再开发新内容的老项目：修 bug、兼容、小改动、发补丁，前后端都管。不加新内容。' },
  { room: 'publishing', key: 'release', name: '发行', job: 'publisher', limits: OUT, note: '传包、写更新日志、发激活码。' },
];

const file = dataDir => path.join(dataDir, 'posts.json');
const read = dataDir => { try { const v = JSON.parse(fs.readFileSync(file(dataDir), 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
function write(dataDir, list) {
  fs.writeFileSync(file(dataDir) + '.tmp', JSON.stringify(list, null, 2));
  fs.renameSync(file(dataDir) + '.tmp', file(dataDir));
}

const idsOf = p => [p.id, ...(p.aliases || [])];
/** 这个项目在哪间房：固定的三个按种子编号或名字认，改了名也还是它 */
function roomOf(p) {
  return FIXED.find(f => idsOf(p).includes(projects.seedId(f.name)) || p.name === f.name) || DEV;
}

/** 启动时：缺的固定项目补上；第一次把固定房间的岗位摆好，之后以文件为准（删掉的不再冒出来） */
function ensure(dataDir) {
  for (const f of FIXED) if (!projects.projects(dataDir).some(p => roomOf(p) === f)) projects.addSeed(dataDir, { name: f.name, dirs: [], scope: f.scope });
  if (fs.existsSync(file(dataDir))) { reshapeEditorial(dataDir); reshape1221(dataDir); return; }
  const all = projects.projects(dataDir);
  const of = room => projects.seedId(FIXED.find(f => f.room === room).name);
  write(dataDir, SEED.map(({ room, key, ...s }) => ({
    id: `${room}-${key}`, project: all.find(p => roomOf(p).room === room)?.id || of(room), name: s.name, job: s.job || '', gearAdd: s.gearAdd || [], gearOff: [], limits: s.limits || [], note: s.note || '', createdAt: '2026-12-20T00:00:00.000Z',
  })));
}

// 编辑部从五个岗改成主笔 / 编辑 / 视频（12-20 用户定）。老布局（还有「运营」岗）才动，一次就好；在岗的人跟着走
function reshapeEditorial(dataDir) {
  const all = read(dataDir);
  const ops = all.find(p => p.id === 'editorial-ops');
  if (!ops) return;
  const seed = key => SEED.find(s => s.room === 'editorial' && s.key === key);
  const fields = s => ({ name: s.name, job: s.job, gearAdd: [], gearOff: [], limits: s.limits, note: s.note });
  const gone = ['editorial-ops', 'editorial-games', 'editorial-cards'];
  const out = all.filter(p => !gone.includes(p.id)).map(p => (p.id === 'editorial-writer' || p.id === 'editorial-video' ? { ...p, ...fields(seed(p.id.slice(10))) } : p));
  const keep = gone.map(id => all.find(p => p.id === id)).find(p => p?.bot);
  const at = out.findIndex(p => p.id === 'editorial-writer');
  out.splice(at < 0 ? out.length : at + 1, 0, { id: 'editorial-editor', project: ops.project, ...fields(seed('editor')), ...(keep ? { bot: keep.bot, since: keep.since } : {}), createdAt: new Date().toISOString() });
  write(dataDir, out);
}

// 12-21 用户：Mass 开发室只留程序、界面美术两个岗（测试岗没人时去掉）；新加老项目维护的全栈开发岗。各一次
function reshape1221(dataDir) {
  const all = read(dataDir);
  let out = all.filter(p => !(p.id === 'mass-tester' && !p.bot));
  if (!out.some(p => p.id === 'legacy-fullstack')) {
    const proj = projects.projects(dataDir).find(p => roomOf(p).room === 'legacy'), s = SEED.find(x => x.key === 'fullstack');
    if (proj) out = [...out, { id: 'legacy-fullstack', project: proj.id, name: s.name, job: s.job, gearAdd: [], gearOff: [], limits: [], note: s.note, createdAt: '2026-12-21T00:00:00.000Z' }];
  }
  if (out.length !== all.length || out.some((p, i) => p !== all[i])) write(dataDir, out);
}

/** 全部岗位，带项目名和房间。项目删了的不列；两台同时给一个 bot 安排了两个岗，只认后安排的 */
function list(dataDir) {
  const all = read(dataDir);
  if (!all.length) return [];
  const ps = projects.projects(dataDir), last = new Map();
  for (const p of all) if (p.bot && (!last.has(p.bot) || String(p.since || '') > String(last.get(p.bot).since || ''))) last.set(p.bot, p);
  return all.flatMap(p => {
    const proj = ps.find(x => idsOf(x).includes(p.project));
    if (!proj) return [];
    const r = roomOf(proj);
    return [{ ...p, project: proj.id, projectName: proj.name, room: r.room, roomTitle: r.title, bot: p.bot && last.get(p.bot) === p ? p.bot : '' }];
  });
}

const of = (dataDir, botId) => list(dataDir).find(p => p.bot === botId) || null;
/** 给人看的叫法：「SOL 程序」；固定房间用房间名：「编辑部 主笔」 */
const label = p => `${p.room === 'editorial' || p.room === 'publishing' || p.room === 'legacy' ? p.roomTitle : p.projectName} ${p.name}`;

const ids = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(x => /^[a-z0-9-]+$/.test(x)))];
function save(dataDir, input) {
  const all = read(dataDir), old = input.id ? all.find(p => p.id === input.id) : null;
  if (input.id && !old) throw new Error('这个岗位已经不在了');
  const proj = projects.getProject(dataDir, old ? old.project : input.project);
  const name = String(input.name || '').trim().slice(0, 20);
  if (!name) throw new Error('岗位要有名字');
  if (list(dataDir).some(p => p.project === proj.id && p.name === name && p.id !== old?.id)) throw new Error(`${proj.name} 已经有「${name}」这个岗位，换个名字，比如「${name} 2」`);
  const next = { ...(old || { id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), project: proj.id, createdAt: new Date().toISOString() }),
    name, job: ids([input.job])[0] || '', gearAdd: ids(input.gearAdd), gearOff: ids(input.gearOff), limits: ids(input.limits), note: String(input.note || '').trim() };
  write(dataDir, old ? all.map(p => (p === old ? next : p)) : [...all, next]);
  return next;
}

/** 安排人：botId 空着 = 下岗。一个 bot 只有一个岗，安排到新的就从旧的下来 */
function assign(dataDir, postId, botId) {
  const all = read(dataDir), post = all.find(p => p.id === postId);
  if (!post) throw new Error('这个岗位已经不在了');
  if (botId) for (const p of all) if (p !== post && p.bot === botId) { delete p.bot; delete p.since; }
  if (botId) Object.assign(post, { bot: botId, since: new Date().toISOString() });
  else { delete post.bot; delete post.since; }
  write(dataDir, all);
}
/** bot 从它的岗位上下来（离职用） */
function leave(dataDir, botId) {
  const all = read(dataDir);
  if (!all.some(p => p.bot === botId)) return;
  for (const p of all) if (p.bot === botId) { delete p.bot; delete p.since; }
  write(dataDir, all);
}
function remove(dataDir, postId) { write(dataDir, read(dataDir).filter(p => p.id !== postId)); }

/** 这个 bot 为什么不接这个项目的活；能接就是空串。编辑部、发行部替所有游戏干活，不拦；没上岗的也不拦 */
function refuse(dataDir, bot, projectId) {
  const post = bot.post;
  if (!post || !projectId || post.room === 'editorial' || post.room === 'publishing') return '';
  const proj = projects.projects(dataDir).find(p => idsOf(p).includes(projectId));
  if (!proj || proj.id === post.project) return '';
  if (post.room === 'legacy' && proj.maint) return '';   // 老项目维护接标了 maint 的项目
  const there = list(dataDir).filter(p => p.project === proj.id && p.name === post.name);
  const who = there.find(p => p.bot);
  const name = who && require('./store').list(dataDir).find(b => b.id === who.bot)?.name;
  return `「${bot.name}」是 ${label(post)}，不接 ${proj.name} 的活。${name ? `${proj.name} 的${post.name}是「${name}」` : `${proj.name} 的${post.name}现在缺人，要用户在人事部安排`}`;
}

module.exports = { FIXED, DEV, ensure, list, of, label, roomOf, save, assign, leave, remove, refuse };
