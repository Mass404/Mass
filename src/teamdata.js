// 「团队」页要的数据和「把一件事拖给 bot」的检查。不碰 electron，读写和真正派活由主进程传进来。
//
// 数字从哪来：
//   绑在本机的 bot：这台的 runs.json（不同步）。今天 = 本机零点起、按运行的 updatedAt 算，和「现在」页页底的用量同一个口径。
//   绑在别台的 bot：那台的 runs.json 这里没有，只看得到同步来的单（jobs/）——状态、最近几件和每张单的花费来自单；
//   今天花了多少、做完几件算不全（它在那台上的定时、聊天都不在里面），所以不给。
const fs = require('./fsturn');
const path = require('path');
const jobs = require('./jobs');
const projects = require('./projects');

const FACES = 6;
const OFFLINE_MS = 30 * 60 * 1000;   // 开着的 Mass 每 10 分钟登记一次 lastSeen
const RECENT = 4;

/** 头像编号记在本机：改名、删别的 bot 都不换脸；新来的拿用得最少的那张 */
function facesFor(file, bots) {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* 还没有 */ }
  const ok = n => Number.isInteger(n) && n >= 0 && n < FACES;
  const used = Array(FACES).fill(0);
  for (const b of bots) if (ok(saved[b.id])) used[saved[b.id]]++;
  let dirty = false;
  for (const b of bots) {
    if (ok(saved[b.id])) continue;
    const n = used.indexOf(Math.min(...used));
    saved[b.id] = n;
    used[n]++;
    dirty = true;
  }
  if (dirty) {
    try { fs.writeFileSync(file, JSON.stringify(saved, null, 2)); } catch (e) { console.error('记团队头像失败', e.message); }
  }
  return saved;
}

const LOOKS = 12;   // assets/team/planet/
/** 轻界面和球里的样子：一个 bot 一颗星球。按编号算，不用记：两台电脑看到的一样，改名不换，坐满十二颗才重样 */
function looksFor(bots) {
  const out = {}, used = new Set();
  for (const id of bots.map(b => b.id).sort()) {
    let n = 0; for (const c of id) n = (n * 31 + c.codePointAt(0)) % 9973;
    n %= LOOKS; if (used.size === LOOKS) used.clear();
    while (used.has(n)) n = (n + 1) % LOOKS;
    used.add(n); out[id] = n;
  }
  return out;
}

const taskTitle = t => String(t || '').replace(/^来自[^：:\n]{1,40}[：:]\s*/, '').split('\n').map(s => s.trim()).find(Boolean) || '';
const costOf = u => (Number.isFinite(u?.cost) && u.cost > 0 ? u.cost : null);
const RUN_KIND = { running: 'run', remote: 'run', ask: 'ask', waiting: 'wait', failed: 'bad', done: 'ok' };
const JOB_KIND = { queued: 'wait', claimed: 'run', running: 'run', ask: 'ask', done: 'ok', failed: 'bad', lost: 'bad', stopped: 'bad', withdrawn: 'off', abandoned: 'off' };

function make({ dataDir, store, place, canRun, active, chatting, jobQueue, syncOn, syncedAt, firstLineOf, facesFile, offDuty = () => '', now = () => Date.now() }) {
  const jobList = () => jobs.list(dataDir()).filter(j => !j.unknown);
  const open = j => !jobs.isFinal(dataDir(), j.id);

  /**
   * 这件事现在有没有人在做或排着队：本机有没结束的运行（含停在问题上的）、有没结束的跨设备的单、
   * 或者事上写着在等一个绑在别台的 bot（它在那台上跑的运行这里看不到）
   */
  function taker() {
    const d = dataDir(), bots = store.list(d), taken = new Set();
    for (const b of bots) for (const r of store.runs(b)) if (r.work && ['running', 'remote', 'ask'].includes(r.status)) taken.add(r.work.id);
    for (const j of jobList()) if (open(j)) taken.add(j.work.id);
    const away = new Set(bots.filter(b => !b.here).map(b => b.name));
    return w => taken.has(w.id) || away.has(w.waiting);
  }

  /**
   * 谁手上有什么活（12-23 用户：看不清楚这个活有没有人在干）：
   * { bot, name, state: running 在做 | ask 停在问题上 | rest 免费额度用完在等恢复 | queued 派了还没接, off 那台没开, at 从什么时候起, title, work, project }
   */
  function doing() {
    const d = dataDir(), bots = store.list(d), reg = place.registry(d), out = [];
    for (const b of bots) for (const r of store.runs(b)) {
      if (r.status === 'running' || r.status === 'ask') out.push({ bot: b.id, name: b.name, state: r.status === 'ask' ? 'ask' : r.off > now() ? 'rest' : 'running', at: Date.parse(r.startedAt) || 0, title: taskTitle(r.title), work: r.work?.id || '', project: r.work?.project || '' });
    }
    for (const j of jobList()) {
      if (!open(j)) continue;
      const s = jobs.readState(d, j.id), b = bots.find(x => x.id === j.to.bot);
      if (s && b?.here) continue;   // 本机接了的，上面那份运行里已经有
      // 开始的时刻：那台写回来的只有心跳时间，运行编号的前 8 位才是它开跑的时刻
      const began = parseInt(String(s?.runId || '').slice(0, 8), 36), born = Date.parse(j.createdAt) || now();
      const state = !s ? 'queued' : s.state === 'ask' ? 'ask' : 'running';
      out.push({ bot: j.to.bot, name: b?.name || j.to.name, state, at: state !== 'queued' && began >= born - 600e3 && began <= now() + 600e3 ? began : born, title: taskTitle(firstLineOf(j.task)), work: j.work.id, project: j.work.project, ...(b && !b.here && offline(b, reg) ? { off: true } : {}) });
    }
    const rank = { running: 0, ask: 1, rest: 2, queued: 3 };
    return out.sort((a, b) => rank[a.state] - rank[b.state] || a.at - b.at);
  }

  /** 每件事现在谁在做：takers()(事) → { list, idle }；idle = 写着等某个 bot，可是谁手上都没有这件活 */
  function takers() {
    const all = doing(), names = new Set(store.list(dataDir()).map(b => b.name));
    return w => {
      const list = all.filter(x => x.work === w.id).map(({ name, state, at, off }) => ({ name, state, at, ...(off ? { off } : {}) }));
      return { list, idle: !list.length && w.status !== 'done' && names.has(String(w.waiting || '').split('@')[0]) };
    };
  }

  const offline = (bot, reg) => {
    const seen = Date.parse(reg.find(x => x.id === bot.device)?.lastSeen);
    // 算到上次同步成功为止：这台自己断网不算那台不在线
    return !syncOn() || !Number.isFinite(seen) || (syncedAt() || now()) - seen > OFFLINE_MS;
  };

  function local(bot, isToday) {
    const runs = store.runs(bot);
    const today = { cost: 0, done: 0 };
    let last = null;
    for (const r of runs) {
      if (isToday(r.updatedAt)) {
        today.cost += r.usage?.cost || 0;
        if (r.status === 'done') today.done++;
      }
      if ((r.status === 'done' || r.status === 'failed') && !r.via && (!last || (r.updatedAt || '') >= (last.updatedAt || ''))) last = r;
    }
    const going = r => r.status === 'running' || r.status === 'remote';
    const chat = chatting(bot.id);
    let state = 'idle';
    if (active.has(bot.id) || chat || runs.some(r => r.status === 'running')) state = 'working';
    else if (runs.some(r => r.status === 'ask' && !r.via)) state = 'waiting';
    else if (runs.some(r => r.status === 'remote')) state = 'working';
    else if (last?.status === 'failed' && !last.seen) state = 'error';
    const rank = r => (going(r) ? 0 : r.status === 'ask' ? 1 : 2);
    const at = r => r.updatedAt || r.startedAt || '';
    const recent = [...runs].sort((a, b) => rank(a) - rank(b) || at(b).localeCompare(at(a))).slice(0, Math.max(RECENT, runs.filter(going).length)).map(r => ({
      key: r.id, title: taskTitle(r.title), kind: RUN_KIND[r.status] || 'ok', cost: costOf(r.usage),
      ...(going(r) ? { stop: r.id } : {}),
    }));
    let deny = '';
    if (active.has(bot.id)) deny = `「${bot.name}」正在跑别的活，等它做完`;
    else if (!canRun(bot)) deny = `这台电脑跑不了 ${String(bot.model).split('/').slice(1).join('/') || bot.model}`;
    return { state, today, recent, chat, deny, at: runs.find(r => r.status === 'running')?.work?.project || '', standIn: runs.find(r => going(r) && r.standIn)?.standIn?.model || '' };
  }

  function remote(bot, all, reg) {
    const d = dataDir(), me = place.me();
    const mine = all.filter(j => j.to.bot === bot.id).map(j => {
      const s = jobs.readState(d, j.id), status = jobs.statusOf(d, j.id), final = jobs.isFinal(d, j.id);
      return { j, status, final, at: (typeof s?.at === 'string' && s.at) || j.createdAt, cost: costOf(s?.usage) };
    }).sort((a, b) => (a.final - b.final) || b.at.localeCompare(a.at));
    let state = 'idle';
    if (offline(bot, reg)) state = 'offline';
    else if (mine.some(x => !x.final && x.status === 'ask')) state = 'waiting';
    else if (mine.some(x => !x.final && (x.status === 'running' || x.status === 'claimed'))) state = 'working';
    else if (['failed', 'lost'].includes(mine.find(x => x.final)?.status)) state = 'error';
    const openN = mine.filter(x => !x.final).length;
    const recent = mine.slice(0, Math.max(RECENT, openN)).map(x => {
      const action = !x.final && x.j.from.device === me ? jobQueue.actionOf(x.j.id) : null;
      return { key: x.j.id, title: taskTitle(firstLineOf(x.j.task)), kind: JOB_KIND[x.status] || 'ok', cost: x.cost, ...(action ? { job: x.j.id, action } : {}) };
    });
    return { state, today: null, recent, chat: false, deny: '', at: state === 'working' ? mine.find(x => !x.final && x.status !== 'queued')?.j.work?.project || '' : '' };
  }

  /** open：「现在」页那份没做完的事（nowData().open），同一个来源 */
  function view(openWorks) {
    const d = dataDir(), start = new Date(now());
    start.setHours(0, 0, 0, 0);
    const isToday = iso => !!iso && new Date(iso) >= start;
    const bots = store.list(d), faces = facesFor(facesFile(), bots), looks = looksFor(bots);
    const reg = place.registry(d), all = jobList();
    const busy = doing(), nameOf = new Map(openWorks.map(w => [w.id, w]));
    const cards = bots.map(b => ({
      id: b.id, name: b.name, duty: b.duty || '', model: b.model, lead: !!b.lead,
      device: b.deviceName || '', here: b.here, face: faces[b.id], look: looks[b.id], post: b.post?.id || '',
      fallback: b.fallback || '', effort: b.effort || '', job: b.post?.job || b.post?.id?.split('-').pop() || (b.jobs || [])[0] || '',
      ...(b.here ? local(b, isToday) : remote(b, all, reg)),
      doing: busy.filter(x => x.bot === b.id).map(x => ({ state: x.state, at: x.at, work: x.work, project: x.project, title: nameOf.get(x.work)?.title || x.title, ...(nameOf.get(x.work)?.s?.who === b.name ? { step: nameOf.get(x.work).s.text } : {}), projectName: nameOf.get(x.work)?.projectName || '', ...(x.off ? { off: true } : {}) })),
      ...(b.here && b.intern && offDuty(b) ? { state: 'offline', off: offDuty(b) } : {}),   // 免费额度用完：下班，趴在桌上睡
      ...(b.paused ? { state: 'paused', deny: `「${b.name}」停用了，在人事部复工了才接活` } : {}),
    }));
    cards.sort((a, b) => b.lead - a.lead);
    const taken = taker();
    const todos = openWorks.filter(w => !taken(w)).map(w => ({ id: w.id, title: w.title, project: w.projectName }));
    return { bots: cards, todos };
  }

  /** 能不能把这件事派出去；能就返回 { project, work }，不能就抛错。只查不写 */
  function check(workId) {
    if (typeof workId !== 'string' || !/^[\w-]{1,80}$/.test(workId)) throw new Error('没有这件事');
    const f = projects.find(dataDir(), workId);
    if (f.work.status === 'done') throw new Error('这件事已经完成了');
    if (taker()(f.work)) throw new Error('这件事已经有人在做了');
    return f;
  }

  return { view, check, takers };
}

/** 拖给 bot 时发给它的话 */
function taskFor({ project, work }) {
  const said = String((work.events || []).find(e => e.kind === '提出')?.text || '').trim();
  return [
    `用户把这件事派给你：${work.title}`,
    ...(said && said !== work.title ? ['', said] : []),
    '',
    `（这是项目「${project.name}」里的事 ${work.id}，前面做到哪了用 work 看。）`,
  ].join('\n');
}

module.exports = { make, facesFor, looksFor, taskFor, OFFLINE_MS };
