// 岗位：归项目，不归 bot。一个岗位带职业、装备、边界和补充，bot 来上岗就用岗位的这一套；一个 bot 只上一个岗。
// 数据目录/posts.json：[{ id, project, name, job, gearAdd[], gearOff[], limits[], note, bot?, since?, createdAt }]，按 id 三方合并。
// 没人在岗就没有 bot 这个键（不写空串）：两台各自种出同一条时，合并不会把已经安排的人冲掉。
// 房间：专业办公室（程序、美术、策划、测试）、编辑部（厂牌）、发行部有岗位；Mass 和其余项目一个一间项目室，放事和资料，不设固定座位。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const projects = require('./projects');
const interns = require('./interns');

const FIXED = [
  { room: 'mass', name: 'Mass', scope: 'mass', title: 'Mass' },
  { room: 'editorial', name: '厂牌', scope: '宣发', title: '编辑部' },
  { room: 'publishing', name: '发行部', scope: null, title: '发行部' },
  // 老项目维护（12-21 用户）：不再开发新内容的项目（项目上标 maint）交给这间，由这里的全栈开发接
  { room: 'legacy', name: '老项目维护', scope: null, title: '老项目维护' },
  // 专业办公室（12-22 用户）：人按专业坐，哪个项目的活都接，一次只做一个；事、规矩、记忆留在项目那边。scope 是这门手艺自己的经验
  { room: 'code', name: '程序室', scope: '程序', title: '程序室', pro: true },
  { room: 'art', name: '美术室', scope: '美术', title: '美术室', pro: true },
  { room: 'plan', name: '策划室', scope: '策划', title: '策划室', pro: true },
  { room: 'test', name: '测试室', scope: '测试', title: '测试室', pro: true },
  // 实习生办公室（12-22 用户）：各家的免费档坐这间，一家一张桌，只做公开资料的零活，规矩在 interns.js
  { room: 'intern', name: '实习生办公室', scope: null, title: '实习生办公室' },
];
const PRO = new Set(FIXED.filter(f => f.pro).map(f => f.room));
const isPro = room => PRO.has(room);
/** 替所有项目干活的房间：专业办公室、编辑部、发行部 */
const isShared = room => PRO.has(room) || room === 'editorial' || room === 'publishing';
const DEV = { room: 'dev', title: '项目办公室' };

const OUT = ['ask-first', 'no-password'];   // 对外的岗位默认带上：发布先问、不碰密码
const INTERN_NOTE = '公开资料的零活：搜集、翻译、摘要、初筛、试新模型。用的是免费模型，不能给它没公开的东西，做的要复核。';
const MEDIA_NOTE = '用 MiniMax 出图、配音。听活的是免费的 Gemini，不能给它没公开的东西，做的要复核。';
const SEED = [
  { room: 'code', key: 'lead', name: '主程', job: 'coder', limits: ['no-password'], note: '大功能、难的 bug、发版。发版前要有测试室的检查结果。' },
  { room: 'code', key: 'coder', name: '程序', job: 'coder', limits: ['no-password'], note: '小改动、修 bug、老项目维护（老项目只修不加新内容）。' },
  { room: 'art', key: 'artist', name: '美术', job: 'artist', limits: ['no-password'], note: '界面、图标、封面、模型、材质。一轮只改用户点名的那一处。' },
  { room: 'plan', key: 'designer', name: '策划', job: 'designer', limits: ['no-password'], note: '出方案、写设定、拆待办。只提建议，用户拍板；卖点和定位不自己定。' },
  { room: 'test', key: 'tester', name: '测试', job: 'tester', limits: ['no-password'], note: '找 bug、写清怎么复现、上线前照清单检查。只找不修；程序修完的由它复查。' },
  { room: 'editorial', key: 'writer', name: '主笔', job: 'writer', limits: ['no-password'], note: '用户的代笔，以用户的名义写文稿。只写、只研究怎么写好；配图和发布不归它。' },
  { room: 'editorial', key: 'editor', name: '编辑', job: 'editor', limits: ['no-publish', 'no-password'], note: '配图、加链接和平台组件、做小红书贴图版，把内容填进发布页（发布由用户点），看数据和评论、找选题。' },
  { room: 'editorial', key: 'video', name: '视频', job: 'video', limits: ['no-publish', 'no-password'], note: '只做视频，专门精进做视频；发布交给编辑。' },
  { room: 'intern', key: 'gemini', name: 'Gemini 实习生', job: '', limits: [], note: INTERN_NOTE },
  { room: 'intern', key: 'minimax', name: 'MiniMax 实习生', job: '', gearAdd: ['minimax-image', 'make-voice'], limits: [], note: MEDIA_NOTE },
  { room: 'publishing', key: 'release', name: '发行', job: 'publisher', gearAdd: ['store-shot', 'week-stats', 'research'], limits: OUT, note: '所有在售游戏的传包、商店页、更新公告、激活码，看销量、评价和流量。' },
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
function ensure(dataDir, { ready = true, internReady = true } = {}) {
  const old = read(dataDir), wait = old.length && !ready && !old.some(p => p.id === 'code-lead');   // 有别的电脑还是旧版：先不换，旧版不认识新房间
  const fresh = !fs.existsSync(file(dataDir));
  let interns = false;   // 实习生办公室是这次才有的：两张桌子只在这时候摆，之后删了不再冒出来
  for (const f of FIXED) {
    if ((f.pro && wait) || (f.room === 'intern' && !fresh && !internReady)) continue;
    if (projects.projects(dataDir).some(p => roomOf(p) === f)) continue;
    projects.addSeed(dataDir, { name: f.name, dirs: [], scope: f.scope });
    if (f.room === 'intern') interns = true;
  }
  if (!fresh) { reshapeEditorial(dataDir); if (!wait) reshapePro(dataDir); if (interns) addInterns(dataDir); return; }
  const all = projects.projects(dataDir);
  const of = room => projects.seedId(FIXED.find(f => f.room === room).name);
  write(dataDir, SEED.map(({ room, key, ...s }) => ({
    id: `${room}-${key}`, project: all.find(p => roomOf(p).room === room)?.id || of(room), name: s.name, job: s.job || '', gearAdd: s.gearAdd || [], gearOff: [], limits: s.limits || [], note: s.note || '', createdAt: '2026-12-20T00:00:00.000Z',
  })));
}

function addInterns(dataDir) {
  const all = read(dataDir), project = projects.projects(dataDir).find(p => roomOf(p).room === 'intern').id;
  const more = SEED.filter(s => s.room === 'intern' && !all.some(p => p.id === `intern-${s.key}`)).map(({ room, key, ...s }) => ({ id: `${room}-${key}`, project, ...s, gearAdd: s.gearAdd || [], gearOff: [], createdAt: '2026-12-22T00:00:00.000Z' }));
  write(dataDir, [...all, ...more]);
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

// 人按专业坐（12-22 用户定）：Mass 的程序去程序室当主程，项目里那个开发岗的人去当程序，美术去美术室；
// 发行部三个岗并成一个。没人的旧岗去掉，有人的跟着走，记忆在 bot 自己身上不动。有了 code-lead 就是换过了，只换一次
function reshapePro(dataDir) {
  const all = read(dataDir);
  if (all.some(p => p.id === 'code-lead')) return;
  const ps = projects.projects(dataDir), roomAt = p => { const x = ps.find(y => idsOf(y).includes(p.project)); return x ? roomOf(x).room : ''; };
  const at = '2026-12-22T00:00:00.000Z', gone = new Set(), taken = new Set();
  const make = s => ({ id: `${s.room}-${s.key}`, project: ps.find(p => roomOf(p).room === s.room).id, name: s.name, job: s.job, gearAdd: s.gearAdd || [], gearOff: [], limits: s.limits || [], note: s.note, createdAt: at });
  const move = (to, from) => { if (!from) return; gone.add(from.id); if (!from.bot || taken.has(from.bot)) return; to.bot = from.bot; to.since = from.since; taken.add(from.bot); };
  const fresh = SEED.filter(s => PRO.has(s.room)).map(make), get = id => fresh.find(p => p.id === id);
  const inRoom = (rooms, job) => all.filter(p => rooms.includes(roomAt(p)) && p.job === job);
  move(get('code-lead'), all.find(p => p.id === 'mass-coder'));
  move(get('code-coder'), [...inRoom(['legacy'], 'coder'), ...inRoom(['dev'], 'coder')].find(p => p.bot && !taken.has(p.bot)));
  move(get('art-artist'), all.find(p => p.id === 'mass-artist') || null);
  move(get('test-tester'), all.find(p => p.id === 'mass-tester') || null);
  for (const p of all) if (p.id === 'legacy-fullstack' && !p.bot) gone.add(p.id);
  // 发行部：三个岗一个都没人才并；有人的先留着，由用户自己挪
  const pub = all.filter(p => ['publishing-store', 'publishing-data', 'publishing-release'].includes(p.id));
  const merge = pub.length && !pub.some(p => p.bot);
  if (merge) for (const p of pub) gone.add(p.id);
  write(dataDir, [...all.filter(p => !gone.has(p.id)), ...fresh, ...(merge ? [make(SEED.find(s => s.room === 'publishing'))] : [])]);
}

/** 全部岗位，带项目名和房间。项目删了的不列；两台同时给一个 bot 安排了两个岗，只认后安排的 */
const list = dataDir => fs.memo(`posts|${dataDir}`, () => readPosts(dataDir)).map(p => ({ ...p }));
function readPosts(dataDir) {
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
const label = p => `${isShared(p.room) || p.room === 'legacy' ? p.roomTitle : p.projectName} ${p.name}`;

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
  const proj = projectId && projects.projects(dataDir).find(p => idsOf(p).includes(projectId));
  if (interns.isIntern(bot)) return proj && roomOf(proj).room !== 'intern' ? `「${bot.name}」是实习生，用的是免费模型，不接项目的活，只做公开资料的零活：不要带 project 和 work，把要查的东西写清楚就行` : '';
  if (proj && (isPro(roomOf(proj).room) || roomOf(proj).room === 'intern')) return `${roomOf(proj).title}不是项目，写明这件活是哪个项目的`;
  if (!post || !projectId || isShared(post.room)) return '';
  if (!proj || proj.id === post.project) return '';
  if (post.room === 'legacy' && proj.maint) return '';   // 老项目维护接标了 maint 的项目
  const there = list(dataDir).filter(p => p.project === proj.id && p.name === post.name);
  const who = there.find(p => p.bot);
  if (!who) return `「${bot.name}」是 ${label(post)}，不接 ${proj.name} 的活。派给程序室、美术室、策划室、测试室的人，哪个项目的都接`;
  const name = who && require('./store').list(dataDir).find(b => b.id === who.bot)?.name;
  return `「${bot.name}」是 ${label(post)}，不接 ${proj.name} 的活。${name ? `${proj.name} 的${post.name}是「${name}」` : `${proj.name} 的${post.name}现在缺人，要用户在人事部安排`}`;
}

module.exports = { FIXED, DEV, isPro, isShared, ensure, list, of, label, roomOf, save, assign, leave, remove, refuse };
