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
];
const DEV = { room: 'dev', title: '项目办公室' };

const OUT = ['ask-first', 'no-password'];   // 对外的岗位默认带上：发布先问、不碰密码
const SEED = [
  { room: 'mass', key: 'coder', name: '程序', job: 'coder' },
  { room: 'mass', key: 'artist', name: '界面美术', job: 'artist' },
  { room: 'mass', key: 'tester', name: '测试', gearAdd: ['run-tests'] },
  { room: 'editorial', key: 'writer', name: '主笔', job: 'writer', limits: OUT, note: '写个人 IP 的长文：小黑盒、X、公众号。' },
  { room: 'editorial', key: 'cards', name: '图文编辑', job: 'artist', limits: OUT, note: '把长文改成小红书贴图，配封面。' },
  { room: 'editorial', key: 'video', name: '视频编辑', gearAdd: ['video-script', 'promo-video'], limits: OUT, note: '做游戏推荐视频：抖音、B站、YouTube、TikTok。' },
  { room: 'editorial', key: 'games', name: '游戏宣发', gearAdd: ['store-copy', 'short-post', 'week-schedule', 'promo-video'], limits: OUT, note: '自家游戏的节点、官宣、更新宣传。' },
  { room: 'editorial', key: 'ops', name: '运营', job: 'promo', limits: OUT, note: '排期、发布、起草回复、记数据。' },
  { room: 'publishing', key: 'store', name: '商店维护', gearAdd: ['edit-store-page', 'store-copy', 'store-shot'], limits: OUT, note: '维护所有在售游戏的商店页。' },
  { room: 'publishing', key: 'data', name: '数据', gearAdd: ['week-stats', 'research'], limits: OUT, note: '看所有在售游戏的销量、评价和流量。' },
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
  if (fs.existsSync(file(dataDir))) return;
  const all = projects.projects(dataDir);
  const of = room => projects.seedId(FIXED.find(f => f.room === room).name);
  write(dataDir, SEED.map(({ room, key, ...s }) => ({
    id: `${room}-${key}`, project: all.find(p => roomOf(p).room === room)?.id || of(room), name: s.name, job: s.job || '', gearAdd: s.gearAdd || [], gearOff: [], limits: s.limits || [], note: s.note || '', createdAt: '2026-12-20T00:00:00.000Z',
  })));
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
const label = p => `${p.room === 'editorial' || p.room === 'publishing' ? p.roomTitle : p.projectName} ${p.name}`;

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
  const there = list(dataDir).filter(p => p.project === proj.id && p.name === post.name);
  const who = there.find(p => p.bot);
  const name = who && require('./store').list(dataDir).find(b => b.id === who.bot)?.name;
  return `「${bot.name}」是 ${label(post)}，不接 ${proj.name} 的活。${name ? `${proj.name} 的${post.name}是「${name}」` : `${proj.name} 的${post.name}现在缺人，要用户在人事部安排`}`;
}

module.exports = { FIXED, DEV, ensure, list, of, label, roomOf, save, assign, leave, remove, refuse };
