// bot 的存放：数据目录/bots/<编号>/ 下 bot.json（名字、职责、模型、工作目录）、MEMORY.md（记忆）、sessions/（对话）。
// 数据目录以后整个进 GitHub，换设备拉下来就是同一批 bot。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const place = require('./place');
const { redact } = require('./redact');
const skills = require('./skills');
const interns = require('./interns');

const DEFAULT_MODEL = 'ocgo/deepseek-v4.1-flash';

function botsDir(dataDir) { return path.join(dataDir, 'bots'); }

// workdir / allow / roots 是这台电脑上的；device / deviceName / here 是这个 bot 绑在哪台（见 place.js）
function expand(dataDir, raw, doing) {
  const dir = path.join(botsDir(dataDir), raw.id);
  const at = place.of(dataDir, raw.id);
  const local = place.paths(dataDir, raw, place.me());
  const workdir = local.workdir || dir;
  const profile = skills.describe(dataDir, raw, doing);   // 标签、规矩、常用的技能；duty 是给人看的一行（标签加头几条规矩）
  return {
    ...raw,
    label: profile.label,
    duty: raw.hand ? require('./hands').kindOf(raw.id)?.what || profile.line : profile.line,
    profile,
    post: profile.post,   // 标签对上了哪一行（posts.js），对不上是 null
    dutyText: skills.promptText(profile),
    model: raw.model || DEFAULT_MODEL,
    ...(interns.isFree(raw.model) ? { intern: true, fallback: '' } : {}),   // 免费档 = 实习生，没有候补（interns.js）
    dir,
    workdir,
    allow: local.allow,
    never: require('./perm').load(dataDir, place.me()).never,   // 用户划掉的文件夹（这台的）
    roots: [...new Set([dir, workdir, ...local.allow, ...profile.dirs, path.join(dataDir, 'gear'), ...(['editorial', 'publishing'].includes(profile.post?.room) ? [path.join(dataDir, 'brand'), path.join(dataDir, 'kb')] : [])])],   // 装备文件每个 bot 都要能读；上岗的能进岗位那个项目的目录，下岗就没了
    device: at.device,
    deviceName: at.name,
    here: at.here,
    memoryPath: path.join(dir, 'MEMORY.md'),
    sessionsDir: path.join(dir, 'sessions'),
    runsDir: path.join(dir, 'runs'),
  };
}

const list = dataDir => fs.memo(`bots|${dataDir}`, () => readBots(dataDir)).map(b => ({ ...b }));
function readBots(dataDir) {
  const root = botsDir(dataDir);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(root, d.name, 'bot.json')))
    .map(d => expand(dataDir, JSON.parse(fs.readFileSync(path.join(root, d.name, 'bot.json'), 'utf8'))))
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

/** at：做手艺活的人这次做哪个项目（见 skills.describe） */
function get(dataDir, id, at) {
  const file = path.join(botsDir(dataDir), id, 'bot.json');
  if (!/^[a-z0-9-]+$/.test(id) || !fs.existsSync(file)) throw new Error(`没有这个 bot：${id}`);
  return expand(dataDir, JSON.parse(fs.readFileSync(file, 'utf8')), at);
}

// here = 这个 bot 存完是绑在本机的。绑在别台的，路径是那台的，这里既不查也不存
function clean(input, here = true) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('bot 要有名字');
  const workdir = String(input.workdir || '').trim();
  if (here && workdir && !fs.existsSync(workdir)) throw new Error(`工作目录不在：${workdir}`);
  const model = String(input.model || '').trim();
  if (!model) throw new Error('bot 要选一个模型');
  const allow = [...new Set((Array.isArray(input.allow) ? input.allow : []).map(p => String(p).trim()).filter(Boolean))];
  const ids = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(x => /^[a-z0-9-]+$/.test(x)))];
  // label 是一个词，规矩一行一条；常用的技能只记编号
  const effort = String(input.effort || '').trim();
  const out = { name, label: String(input.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 12), rules: String(input.rules ?? '').split('\n').map(s => s.trim()).filter(Boolean).join('\n'), skills: ids(input.skills), workdir, model, allow };
  if (/^[a-z0-9-]+$/.test(effort)) out.effort = effort;   // 思考强度：不设/空着就照旧，运行时按模型真实支持的档位传
  if (input.lead) out.lead = true;
  return out;
}

// 主管同一时间只有一个：谁被设成主管，别的 bot 的主管就关掉
function clearOtherLeads(dataDir, keepId) {
  for (const b of list(dataDir)) {
    if (b.id === keepId || !b.lead) continue;
    const file = path.join(b.dir, 'bot.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete raw.lead;
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  }
}

// input.device：绑到哪台。新建不给就是本机，更新不给就是不改。
function create(dataDir, input) {
  const me = place.me();
  const target = me ? String(input.device || me) : '';
  if (me) place.checkTarget(dataDir, target);
  const here = !me || target === me || target === place.EVERYWHERE;
  const fields = clean(input, here);
  const raw = { id: Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'), ...fields, createdAt: new Date().toISOString() };
  const dir = path.join(botsDir(dataDir), raw.id);
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
  const inBotJson = here && place.inBotJson(dataDir, raw.id);
  if (!inBotJson) Object.assign(raw, { workdir: '', allow: [] });
  if (me) place.set(dataDir, raw.id, target);
  if (here && !inBotJson) place.writePaths(dataDir, raw.id, me, fields);
  fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(raw, null, 2));
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), '');
  if (raw.lead) clearOtherLeads(dataDir, raw.id);
  return expand(dataDir, raw);
}

function update(dataDir, id, input) {
  const old = get(dataDir, id);
  const file = path.join(old.dir, 'bot.json');
  const was = JSON.parse(fs.readFileSync(file, 'utf8'));
  const me = place.me();
  const moved = !!me && !old.hand && !!input.device && String(input.device) !== old.device;   // 分工在哪台只在团队页定
  if (moved) place.checkTarget(dataDir, String(input.device));
  const here = moved ? [me, place.EVERYWHERE].includes(String(input.device)) : old.here;
  const fields = clean({ label: was.label, rules: was.rules, skills: was.skills, allow: old.allow, ...input }, here);   // 没给的照旧
  const raw = { id, ...fields, ...(was.hand ? { hand: true } : {}), ...(was.paused ? { paused: true } : {}), ...(was.fallback ? { fallback: was.fallback } : {}), createdAt: old.createdAt };   // 停用只在团队页改，编辑框存的时候照旧
  if (raw.paused && raw.lead) throw new Error('停用的 bot 不能当助理，先启用');
  const inBotJson = here && place.inBotJson(dataDir, id);
  if (!inBotJson) Object.assign(raw, { workdir: was.workdir || '', allow: was.allow || [] });
  // 换模型等于换了脑子：记进它自己的记忆，它下次就知道
  if (raw.model !== old.model) fs.appendFileSync(old.memoryPath, `\n- ${new Date().toISOString().slice(0, 10)} 模型从 ${old.model} 换成 ${raw.model}`);
  if (here && !inBotJson) place.writePaths(dataDir, id, me, fields);
  if (moved) place.set(dataDir, id, String(input.device));
  fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  if (raw.lead) clearOtherLeads(dataDir, id);
  return get(dataDir, id);
}

// 团队页：只改给了的那几项（换模型和思考强度、换电脑、停用 / 复工），别的一概不碰，所以绑在别台的也能改
function patch(dataDir, id, { model, effort, device, paused, fallback, label } = {}) {
  const old = get(dataDir, id);
  const file = path.join(old.dir, 'bot.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const before = JSON.stringify(raw);
  const target = String(device || '');
  if (target) place.checkTarget(dataDir, target);
  if (paused && old.lead) throw new Error('助理不能停用：先把别的 bot 设成助理');
  if (model !== undefined) {
    const next = String(model || '').trim();
    if (!next) throw new Error('bot 要选一个模型');
    if (next !== old.model) fs.appendFileSync(old.memoryPath, `\n- ${new Date().toISOString().slice(0, 10)} 模型从 ${old.model} 换成 ${next}`);
    raw.model = next;
  }
  if (effort !== undefined) { if (/^[a-z0-9-]+$/.test(effort)) raw.effort = effort; else delete raw.effort; }   // 空着 = 默认
  if (fallback !== undefined) { if (fallback) raw.fallback = String(fallback); else delete raw.fallback; }   // 候补模型（standin.js）
  if (label !== undefined) raw.label = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 12);
  if (paused === true) raw.paused = true;
  if (paused === false && raw.paused) {
    delete raw.paused;
    // 停用期间错过的定时不补跑，从下一次开始
    const now = new Date(), list = schedules(old);
    if (list.length) writeList(schedulesFile(old), list.map(s => (nextRun(s, new Date(s.lastRun || s.createdAt)) <= now ? { ...s, lastRun: now.toISOString() } : s)));
  }
  if (JSON.stringify(raw) !== before) fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  if (target && target !== old.device) place.set(dataDir, id, target);
  return get(dataDir, id);
}

/** 在对话里定规矩：加一条、去掉一条。去掉时给原话或能认出是哪条的一段 */
function rule(dataDir, id, { add, drop } = {}) {
  const file = path.join(get(dataDir, id).dir, 'bot.json'), raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  let list = skills.rulesOf(raw);
  const said = [], one = t => redact(String(t || '')).replace(/\s+/g, ' ').trim();
  if (one(drop)) {
    const hit = list.filter(r => r === one(drop)).concat(list.filter(r => r !== one(drop) && r.includes(one(drop))));
    if (!hit.length) throw new Error(`没有这条规矩：${one(drop)}`);
    if (hit.length > 1 && hit[0] !== one(drop)) throw new Error(`对上了 ${hit.length} 条，说清楚是哪条：${hit.join(' / ')}`);
    list = list.filter(r => r !== hit[0]); said.push(`去掉了：${hit[0]}`);
  }
  if (one(add)) {
    if (one(add).length > 200) throw new Error('一条规矩写短点，200 字以内，一条一个意思');
    if (!list.includes(one(add))) list.push(one(add));
    said.push(`记下了：${one(add)}`);
  }
  if (!said.length) throw new Error('写明要加哪条（add）或去掉哪条（drop）');
  fs.writeFileSync(file, JSON.stringify({ ...raw, rules: list.join('\n') }, null, 2));
  return said.join('；');
}

// 复制一个：标签、规矩、技能、模型、路径、在哪台都一样；记忆、对话、定时不带，也不当主管。bot 之间按名字找人，名字不能重
function copy(dataDir, id) {
  const old = get(dataDir, id), names = new Set(list(dataDir).map(b => b.name));
  const { lead, paused, ...raw } = JSON.parse(fs.readFileSync(path.join(old.dir, 'bot.json'), 'utf8'));
  let n = 2;
  while (names.has(`${old.name} ${n}`)) n++;
  Object.assign(raw, { id: Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'), name: `${old.name} ${n}`, createdAt: new Date().toISOString() });
  const dir = path.join(botsDir(dataDir), raw.id);
  fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
  if (fs.existsSync(path.join(old.dir, 'place.json'))) fs.copyFileSync(path.join(old.dir, 'place.json'), path.join(dir, 'place.json'));
  if (fs.existsSync(path.join(old.dir, 'at'))) fs.cpSync(path.join(old.dir, 'at'), path.join(dir, 'at'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), '');
  fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(raw, null, 2));
  return expand(dataDir, raw);
}

function allowFolder(dataDir, id, folder) {
  const old = get(dataDir, id);
  place.needHere(dataDir, old);
  const allow = [...new Set([...old.allow, folder])];
  const file = path.join(old.dir, 'bot.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (place.inBotJson(dataDir, id)) { raw.allow = allow; fs.writeFileSync(file, JSON.stringify(raw, null, 2)); }
  else place.writePaths(dataDir, id, place.me(), { workdir: place.paths(dataDir, raw, place.me()).workdir, allow });
}

/** 设置页：收回以前给过的一个文件夹（本机的） */
function dropFolder(dataDir, id, folder) {
  const old = get(dataDir, id), file = path.join(old.dir, 'bot.json'), raw = JSON.parse(fs.readFileSync(file, 'utf8')), allow = old.allow.filter(f => f !== folder);
  if (place.inBotJson(dataDir, id)) { raw.allow = allow; fs.writeFileSync(file, JSON.stringify(raw, null, 2)); }
  else place.writePaths(dataDir, id, place.me(), { workdir: place.paths(dataDir, raw, place.me()).workdir, allow });
}

function memory(dataDir, id) {
  const bot = get(dataDir, id);
  return fs.existsSync(bot.memoryPath) ? fs.readFileSync(bot.memoryPath, 'utf8') : '';
}

// 删 bot：不真删，整个文件夹（记忆、对话、定时、绑在哪台）挪到 数据目录/回收站/bots/<编号>-<时间>/，
// 随同步从每台电脑上消失，要找回把文件夹挪回 bots/ 就行。主管不能删（「现在」页的需求没人接）。
function remove(dataDir, id) {
  const bot = get(dataDir, id);
  if (bot.lead) throw new Error('助理不能删：先把别的 bot 设成助理');
  if (bot.hand) throw new Error('分工不能删，不想用就换个 AI');
  const bin = path.join(dataDir, '回收站', 'bots');
  fs.mkdirSync(bin, { recursive: true });
  const to = path.join(bin, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  try { fs.renameSync(bot.dir, to); }
  catch {   // 有文件被占着挪不动：拷一份再删原来的
    fs.cpSync(bot.dir, to, { recursive: true });
    fs.rmSync(bot.dir, { recursive: true, force: true });
  }
  return { id, name: bot.name, to };
}

module.exports = { list, get, create, update, patch, rule, copy, remove, allowFolder, dropFolder, memory, DEFAULT_MODEL };

// ---------------------------------------------------------------- 定时
// bots/<编号>/schedules.json：[{ id, what, every: hour|day|weekday|week, at: "HH:MM", day: 0-6（每周几，0=周日）, createdAt, lastRun }]
const EVERY = ['hour', 'day', 'weekday', 'week'];

function readList(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
}

function writeList(file, list) {
  fs.writeFileSync(file, JSON.stringify(list, null, 2));
}

const schedulesFile = bot => path.join(bot.dir, 'schedules.json');

function cleanSchedule(input) {
  const what = String(input.what || '').trim();
  if (!what) throw new Error('要写清楚做什么');
  const every = String(input.every || '');
  if (!EVERY.includes(every)) throw new Error(`every 只能是 ${EVERY.join(' / ')}`);
  const at = String(input.at || '09:00').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('at 要写成 HH:MM');
  const day = every === 'week' ? Number(input.day ?? 1) : undefined;
  if (every === 'week' && !(day >= 0 && day <= 6)) throw new Error('day 是 0-6，0 是周日');
  const name = String(input.name || '').trim().slice(0, 20);
  return { ...(name ? { name } : {}), ...(/^do-[a-z]+$/.test(input.do || '') ? { do: input.do } : {}), what, every, at: `${m[1].padStart(2, '0')}:${m[2]}`, ...(day !== undefined ? { day } : {}) };
}

function schedules(bot) { return readList(schedulesFile(bot)); }

function addSchedule(bot, input) {
  const list = schedules(bot);
  const s = { id: crypto.randomBytes(3).toString('hex'), ...cleanSchedule(input), createdAt: new Date().toISOString(), lastRun: null };
  list.push(s);
  writeList(schedulesFile(bot), list);
  return s;
}

function removeSchedule(bot, id) {
  const list = schedules(bot);
  const left = list.filter(s => s.id !== id);
  if (left.length === list.length) throw new Error(`没有这个定时：${id}`);
  writeList(schedulesFile(bot), left);
}

/** 停、接着跑、改名、改要做的事。停过的从现在算起，不补跑 */
function changeSchedule(bot, id, { off, name, what } = {}) {
  const list = schedules(bot), s = list.find(x => x.id === id);
  if (!s) return null;
  if (off === true) s.off = true;
  if (off === false && s.off) { delete s.off; s.lastRun = new Date().toISOString(); }
  if (name !== undefined && String(name).trim()) s.name = String(name).trim().slice(0, 20);
  if (what !== undefined && String(what).trim()) s.what = String(what).trim();
  writeList(schedulesFile(bot), list);
  return s;
}

function markScheduleRun(bot, id, when) {
  const list = schedules(bot);
  const s = list.find(x => x.id === id);
  if (s) { s.lastRun = when; writeList(schedulesFile(bot), list); }
}

/** 抢一次定时：记下谁抢的、抢的哪一档，lastRun 一起改 */
function claimSchedule(bot, id, claim) {
  const list = schedules(bot);
  const s = list.find(x => x.id === id);
  if (s) { s.claim = claim; s.lastRun = claim.at; writeList(schedulesFile(bot), list); }
}

/** 定时的几点按用户所在地算（比 UTC 快几秒）。以前按各台自己的时区：两台时区不同，「周一 9:00」会各跑一次（12-28） */
let zone = () => null;
const setZone = fn => { zone = fn; };
/** after 之后的下一次时间 */
function nextRun(s, after) {
  const off = zone();
  if (Number.isFinite(off)) {   // 把那边的钟面当 UTC 来算，算完再换回来
    const [h, m] = s.at.split(':').map(Number), t = new Date(+after + off * 1000), was = +t;
    t.setUTCSeconds(0, 0);
    if (s.every === 'hour') { t.setUTCMinutes(m); if (+t <= was) t.setUTCHours(t.getUTCHours() + 1); return new Date(+t - off * 1000); }
    t.setUTCHours(h, m);
    if (+t <= was) t.setUTCDate(t.getUTCDate() + 1);
    for (let i = 0; i < 8 && !(s.every === 'day' || (s.every === 'weekday' && t.getUTCDay() % 6) || (s.every === 'week' && t.getUTCDay() === s.day)); i++) t.setUTCDate(t.getUTCDate() + 1);
    return new Date(+t - off * 1000);
  }
  const [h, m] = s.at.split(':').map(Number);
  const t = new Date(after.getTime());
  t.setSeconds(0, 0);
  if (s.every === 'hour') {
    t.setMinutes(m);
    if (t <= after) t.setHours(t.getHours() + 1);
    return t;
  }
  t.setHours(h, m);
  if (t <= after) t.setDate(t.getDate() + 1);
  for (let i = 0; i < 8; i++) {
    const wd = t.getDay();
    if (s.every === 'day') break;
    if (s.every === 'weekday' && wd >= 1 && wd <= 5) break;
    if (s.every === 'week' && wd === s.day) break;
    t.setDate(t.getDate() + 1);
  }
  return t;
}

function describe(s) {
  const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  if (s.every === 'hour') return `每小时 :${s.at.split(':')[1]}`;
  if (s.every === 'day') return `每天 ${s.at}`;
  if (s.every === 'weekday') return `工作日 ${s.at}`;
  return `每${days[s.day]} ${s.at}`;
}

// ---------------------------------------------------------------- 运行（收件箱）
// bots/<编号>/runs.json：一次定时运行一条。status: running | ask | remote（等派到另一台的活交回）| done | failed；seen = 用户看过了
const runsFile = bot => path.join(bot.dir, 'runs.json');

function runs(bot) { return readList(runsFile(bot)); }

function saveRun(bot, run) {
  const list = runs(bot);
  const i = list.findIndex(r => r.id === run.id);
  if (i >= 0) list[i] = run; else list.push(run);
  // 只留最近 200 条；等另一台交回的、投递到一半的不裁，裁了就再也叫不醒
  writeList(runsFile(bot), list.filter((r, n) => n >= list.length - 200 || r.status === 'remote' || r.delivery || (r.status === 'ask' && r.job)));
  return run;
}

function getRun(bot, id) {
  const r = runs(bot).find(x => x.id === id);
  if (!r) throw new Error(`没有这次运行：${id}`);
  return r;
}

// Mass 启动时调用：这时不可能还有真在跑的运行，status 仍是 running 的都是上次退出（更新、重启、崩溃）留下的，改成 failed。
// 运行记了 device 且不是本机的，可能是别的电脑正在跑（runs.json 会同步），不动。返回被改的运行。
// canResume(run) 说能接着做的：不算失败，仍是 running，挂上 resume.pending 等主进程接着跑（12-22 用户：每次重启或退出打断了要能恢复）。
// 刚接上没几分钟又断的算连着断，n 往上加；跑得久了再断从头数
const RESUME_FRESH_MS = 10 * 60e3;
function interruptRuns(bot, deviceId, canResume = () => false) {
  const list = runs(bot);
  const hit = [];
  for (const r of list) {
    if (r.status !== 'running' || (r.device && r.device !== deviceId)) continue;
    const was = r.resume, now = Date.now();
    const n = was?.pending ? was.n : was && now - was.at < RESUME_FRESH_MS ? was.n + 1 : 1;
    if (canResume(r, n)) { Object.assign(r, { interrupted: true, resume: { pending: true, n, at: now } }); hit.push(r); continue; }
    delete r.resume;
    Object.assign(r, { status: 'failed', interrupted: true, text: 'Mass 重启，这件活被打断了', updatedAt: new Date().toISOString(), seen: !!(r.via || r.from) });   // 别人派的活由派活的去收
    hit.push(r);
  }
  if (hit.length) writeList(runsFile(bot), list);
  return hit;
}

module.exports = Object.assign(module.exports, { schedules, addSchedule, removeSchedule, changeSchedule, markScheduleRun, claimSchedule, setZone, nextRun, describe, runs, saveRun, getRun, interruptRuns });

// ---------------------------------------------------------------- 最近做过的事
// bots/<编号>/activity.json：一次对话或一次定时一行，进每段会话开头。完整记录只在本机留几天，这里是长期留的。
const activityFile = bot => path.join(bot.dir, 'activity.json');

function activity(bot) { return readList(activityFile(bot)); }

function addActivity(bot, kind, text, at = new Date()) {
  const line = redact(String(text || '')).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!line) return;
  const list = activity(bot);
  list.push({ at: new Date(at).toISOString(), kind, text: line });
  list.sort((a, b) => a.at.localeCompare(b.at));
  writeList(activityFile(bot), list.slice(-100));
}

/** hands：助理派出去的活也算它做过的，按时间排在一起，前面写是哪种活 */
function recentText(bot, n = 15, hands = []) {
  const p = x => String(x).padStart(2, '0');
  const all = hands.length ? [...activity(bot), ...hands.flatMap(h => activity(h).map(a => ({ ...a, text: `${h.name} ${a.text}` })))].sort((a, b) => String(a.at).localeCompare(String(b.at))) : activity(bot);
  return all.slice(-n).map(a => {
    const d = new Date(a.at);
    return `- ${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} ${a.kind === 'run' ? '定时' : '对话'}：${a.text}`;
  }).join('\n');
}

function appendMemory(bot, lines) {
  const clean = lines.map(l => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean).map(l => (l.startsWith('- ') ? l : `- ${l}`));
  if (!clean.length) return 0;
  const old = fs.existsSync(bot.memoryPath) ? fs.readFileSync(bot.memoryPath, 'utf8') : '';
  fs.writeFileSync(bot.memoryPath, (old.trimEnd() ? old.trimEnd() + '\n' : '') + clean.join('\n') + '\n');
  return clean.length;
}

module.exports = Object.assign(module.exports, { activity, addActivity, recentText, appendMemory });

// ---------------------------------------------------------------- 记忆整理
// bots/<编号>/upkeep.json：每次整理一条 { id, at, before, after, summary, undone }，前后全文都留着，撤销用。
const upkeepFile = bot => path.join(bot.dir, 'upkeep.json');

function upkeeps(bot) { return readList(upkeepFile(bot)); }

function readMemory(bot) {
  return fs.existsSync(bot.memoryPath) ? fs.readFileSync(bot.memoryPath, 'utf8') : '';
}

const memoryLines = text => String(text).split('\n').map(l => l.trim()).filter(Boolean);

function saveUpkeep(bot, record) {
  const list = upkeeps(bot);
  const i = list.findIndex(u => u.id === record.id);
  if (i >= 0) list[i] = record; else list.push(record);
  writeList(upkeepFile(bot), list.slice(-20));
}

function writeMemory(bot, lines) {
  fs.writeFileSync(bot.memoryPath, lines.length ? lines.join('\n') + '\n' : '');
}

/** 撤销一次整理：回到整理前，整理之后新加进来的条目接着留着 */
function undoUpkeep(bot, id) {
  const u = upkeeps(bot).find(x => x.id === id);
  if (!u || u.undone) throw new Error('没有这次整理，或者已经撤销了');
  const after = new Set(memoryLines(u.after));
  const addedSince = memoryLines(readMemory(bot)).filter(l => !after.has(l));
  const before = memoryLines(u.before);
  const seen = new Set(before);
  writeMemory(bot, [...before, ...addedSince.filter(l => !seen.has(l))]);
  saveUpkeep(bot, { ...u, undone: new Date().toISOString() });
}

module.exports = Object.assign(module.exports, { upkeeps, readMemory, memoryLines, saveUpkeep, writeMemory, undoUpkeep });
