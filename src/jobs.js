// 跨设备派活的队列：数据目录/jobs/<单号>/，每个文件只有一台设备会写，合并永远是取并集。
//   job.json    发起台写一次：{ v, id, from:{device,bot,name,run}, to:{device,bot}, work:{project,id}, task, depth, via, resumes, createdAt }
//   closed.json 发起台本地判的终态（撤回 / 放弃等待），最多写一次
//   ctl/<随机>.json 发起台写，一条一个文件：{ job, kind:'stop' } 或 { job, kind:'answer', ask:<第几问>, text, allowFolder? }
//   result.md / steps.json / state.json 只有执行台写；state.json 最后写
// 状态：(只有 job.json)=queued → claimed → running ⇄ ask → done | failed | stopped | lost。
// 不碰 electron：同步、开跑、读运行记录由主进程传进来，测试直接 require。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const place = require('./place');
const projects = require('./projects');
const { redact, make: redactor, detector } = require('./redact');
const { sizeText } = require('./transfer');
const { openText } = require('./takeup');

const V = 1;      // job.json 的格式版本：比这个新的不领
const CAP = 5;    // 登记在 devices/<id>.json 里的 jobs：1 = 会接活交回；2 = 还会读 ctl（停、问答）；3 = 还收插话；4 = 还认分工（hands.js）；5 = 还会接着以前那张单的会话做（resumes）
const ABANDON_MS = 2 * 60 * 1000;   // 点了停这么久还没等到那台回话，就可以放弃等待
const TIMES = {
  abandonMs: ABANDON_MS,
  remindMs: 60 * 60 * 1000,     // 派出去这么久还没被领：提醒一次
  silentMs: 30 * 60 * 1000,     // 那台在跑、这么久没见它的 seq 变：可以放弃等待
  beatMs: 5 * 60 * 1000,        // 执行台跑着时至少这么久写一次 state.json（seq+1）
  progressMs: 60 * 1000,        // 进展变了，两次写之间至少隔这么久（写一次就是一个删不掉的提交）
};
const PROGRESS_N = 5, PROGRESS_TEXT = 100;
const ANSWER_MAX = 20000;
const RESUME_WAIT_MS = 5 * 60e3;
const FINAL = new Set(['done', 'failed', 'stopped', 'lost']);
const CLOSED_TEXT = {
  withdrawn: '撤回了。如果撤回的时候那台刚好已经开跑，它可能改过一部分东西，重派前先让对方查现状。',
  abandoned: '不等了：点了停但那台一直没回话。那台可能已经改过东西或还在跑，重派前先让对方查现状。',
};
const SILENT_TEXT = '不等了：那台很久没消息。那台可能已经改过东西或还在跑，重派前先让对方查现状。';
const STOPPED_TEXT = '被停下了。可能已经改过一部分东西或发过东西，重派前先让对方查现状。';
const LOST_TEXT = '领了这张单之后那台的 Mass 重启或崩了，没有交回，也不会自动重跑。可能已经改过文件或发过东西，重派前先让对方查现状。';

// 交回的文件会进 git，删不掉：拷入之前卡大小
const FILE_MAX = 5 * 1024 * 1024, FILES_MAX = 20 * 1024 * 1024;
// 叫不醒（会话开不起来之类）：30 秒起，翻倍，封顶半小时
const wakeDelay = fails => Math.min(30 * 1000 * 2 ** (fails - 1), 30 * 60 * 1000);

// 这些都来自同步，拼路径、找 bot 之前先按白名单认
const okJobId = s => typeof s === 'string' && /^[a-z0-9]{8,40}$/.test(s);
const okDevice = s => typeof s === 'string' && /^[\w-]{1,64}$/.test(s);
const okBot = s => typeof s === 'string' && /^[a-z0-9-]{1,80}$/.test(s);
const okRef = s => typeof s === 'string' && /^[\w-]{1,80}$/.test(s);
const newId = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

const jobsRoot = dataDir => path.join(dataDir, 'jobs');
function jobDir(dataDir, id) {
  if (!okJobId(id)) throw new Error(`单号不对：${String(id).slice(0, 60)}`);
  return path.join(jobsRoot(dataDir), id);
}

// 只读普通文件：同步来的符号链接能指到本机任何地方
function readFile(file) {
  try { return fs.peek(file)?.isFile() ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
}
function readObj(file) {
  try { const v = JSON.parse(readFile(file)); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
// *.tmp 在 sync.IGNORE 里：写到一半不会被 add -A 提交走
function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}
const writeJson = (file, v) => writeFile(file, JSON.stringify(v, null, 2));

/** 读一张单；读不懂、字段不合白名单的返回 null。v 比这台新的只保证 id / to 可用，带 unknown */
function read(dataDir, id) {
  if (!okJobId(id)) return null;
  const j = readObj(path.join(jobDir(dataDir, id), 'job.json'));
  if (!j || j.id !== id || !Number.isInteger(j.v) || j.v < 1 || !j.to || !okDevice(j.to.device)) return null;
  if (j.v > V) return { v: j.v, id, to: { device: j.to.device }, unknown: true };
  const f = j.from, w = j.work;
  if (!okBot(j.to.bot) || !f || !okDevice(f.device) || !w || !okRef(w.project) || !okRef(w.id)) return null;
  if (typeof j.task !== 'string' || !j.task.trim() || !Number.isInteger(j.depth) || j.depth < 0 || j.depth > 2) return null;
  const str = v => (typeof v === 'string' ? v : '');
  return {
    v: j.v, id,
    from: { device: f.device, bot: str(f.bot), name: str(f.name) || '另一台', run: str(f.run) },
    to: { device: j.to.device, bot: j.to.bot, name: str(j.to.name) || j.to.bot },
    work: { project: w.project, id: w.id },
    task: j.task, depth: j.depth, via: str(j.via) || null, createdAt: str(j.createdAt),
    ...(okBot(j.back) ? { back: j.back } : {}), ...(str(j.said) ? { said: str(j.said) } : {}), ...(okJobId(j.resumes) ? { resumes: j.resumes } : {}),
  };
}

const list = dataDir => fs.memo(`jobs|${dataDir}`, () => readJobs(dataDir)).slice();
function readJobs(dataDir) {
  let entries;
  try { entries = fs.readdirSync(jobsRoot(dataDir), { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory()).map(e => read(dataDir, e.name)).filter(Boolean);
}

/** state.json；没有 = null（queued）。文件在但读不懂 = { state: 'unreadable' } */
function readState(dataDir, id) {
  const file = path.join(jobDir(dataDir, id), 'state.json');
  if (!fs.existsSync(file)) return null;
  const s = readObj(file);
  return s && typeof s.state === 'string' ? s : { state: 'unreadable' };
}

function writeState(dataDir, id, patch) {
  const seq = (Number(readState(dataDir, id)?.seq) || 0) + 1;
  writeJson(path.join(jobDir(dataDir, id), 'state.json'), { ...patch, seq, at: new Date().toISOString() });
}

const readResult = (dataDir, id) => readFile(path.join(jobDir(dataDir, id), 'result.md')) || '';
const closedOf = (dataDir, id) => readObj(path.join(jobDir(dataDir, id), 'closed.json'));
/** 发起台本地判的终态要说的话；不是这种终态就是空串 */
function closedText(dataDir, id) {
  const c = closedOf(dataDir, id);
  if (!c) return '';
  return c.reason !== 'abandoned' ? CLOSED_TEXT.withdrawn : c.silent === true ? SILENT_TEXT : CLOSED_TEXT.abandoned;
}

/** 过程步骤是同步来的：只认 who / text / child，限条数、长度、层数 */
function cleanSteps(steps, level = 0) {
  if (!Array.isArray(steps)) return [];
  const str = v => (typeof v === 'string' ? v.slice(0, 400) : '');
  const out = [];
  for (const s of steps.slice(0, 120)) {
    if (!s || typeof s !== 'object' || !str(s.text)) continue;
    const c = s.child;
    out.push({ who: str(s.who), text: str(s.text), ...(c && typeof c === 'object' && level < 3 ? { child: { who: str(c.who), task: str(c.task), steps: cleanSteps(c.steps, level + 1), result: str(c.result) } } : {}) });
  }
  return out;
}
/** 跑着时带回去的进展：找的同事的步骤摊平，只留最近几条，每条一行截短。进 git 的就这么多 */
function progressOf(steps) {
  const flat = [], clean = redactor();
  const go = list => {
    for (const s of list || []) {
      flat.push({ who: clean(String(s.who || '')).slice(0, 40), text: clean(String(s.text || '')).split('\n')[0].slice(0, PROGRESS_TEXT) });
      if (s.child) go(s.child.steps);
    }
  };
  go(steps);
  return flat.filter(s => s.text).slice(-PROGRESS_N);
}
function spanText(ms) {
  if (ms >= 3600000) return `${Math.round(ms / 360000) / 10} 小时`;
  if (ms >= 60000) return `${Math.round(ms / 60000)} 分钟`;
  return `${Math.round(ms / 1000)} 秒`;
}

/** 发起台写来的指令。同步来的：目录和文件都不跟链接，文件名、kind、字段按白名单认，只认写着这张单号的 */
function ctlOf(dataDir, id) {
  const dir = path.join(jobDir(dataDir, id), 'ctl');
  let names;
  try {
    if (!fs.lstatSync(dir).isDirectory()) return [];
    names = fs.readdirSync(dir).sort();
  } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!/^[a-z0-9]{8,40}\.json$/.test(name)) continue;
    const c = readObj(path.join(dir, name));
    if (!c || c.job !== id) continue;
    if (c.kind === 'stop') out.push({ kind: 'stop' });
    else if (c.kind === 'answer' && Number.isInteger(c.ask) && c.ask > 0 && typeof c.text === 'string' && c.text.trim() && c.text.length <= ANSWER_MAX) out.push({ kind: 'answer', ask: c.ask, text: c.text, allowFolder: c.allowFolder === true });
    else if (c.kind === 'say' && typeof c.text === 'string' && c.text.trim() && c.text.length <= ANSWER_MAX) out.push({ kind: 'say', id: name.slice(0, -5), text: c.text, who: typeof c.who === 'string' ? c.who.slice(0, 40) : '' });
  }
  return out;
}
function addCtl(dataDir, id, c) {
  writeJson(path.join(jobDir(dataDir, id), 'ctl', newId() + '.json'), { job: id, ...c });
}
const answerFor = (dataDir, id, n) => ctlOf(dataDir, id).find(c => c.kind === 'answer' && c.ask === n) || null;
/** 发起台要它别做了 */
const cancelled = (dataDir, id) => !!closedOf(dataDir, id) || ctlOf(dataDir, id).some(c => c.kind === 'stop');
/** state.json 里那台问的问题；不是在问、或字段不对就是 null */
function askOf(state) {
  const a = state?.state === 'ask' && state.ask;
  if (!a || !Number.isInteger(a.n) || a.n < 1 || typeof a.question !== 'string') return null;
  return {
    n: a.n, question: a.question,
    options: (Array.isArray(a.options) ? a.options : []).filter(o => typeof o === 'string').slice(0, 20),
    access: typeof a.access === 'string' && a.access ? a.access : null,
  };
}

/** 现在算什么状态：closed.json 优先于 state */
function statusOf(dataDir, id) {
  const closed = closedOf(dataDir, id);
  if (closed) return closed.reason === 'abandoned' ? 'abandoned' : 'withdrawn';
  return readState(dataDir, id)?.state || 'queued';
}
function isFinal(dataDir, id) {
  return !!closedOf(dataDir, id) || FINAL.has(readState(dataDir, id)?.state);
}

/** 事的记录里写明接着哪一次做的 */
const afterText = id => (id ? `（接着 ${id}）` : '');

/** back：结果带回给哪个 bot 的对话（助理派到后台的）；said：用户当时的原话；resumes：接着哪张单的会话做 */
function create(dataDir, { from, to, work, task, depth, via, back, said, resumes }) {
  const id = newId();
  const job = { v: V, id, from, to, work, task, depth, via: via || null, createdAt: new Date().toISOString(), ...(back ? { back } : {}), ...(said ? { said } : {}), ...(resumes ? { resumes } : {}) };
  writeJson(path.join(jobDir(dataDir, id), 'job.json'), job);
  return job;
}

/** 用户自己在「团队」页拖出去的单：没有发起的运行，也不是外部 agent 派的 */
const byUser = job => !job.unknown && !job.from.run && !job.via && job.from.name === '你';

const deviceName = (dataDir, id) => place.registry(dataDir).find(d => d.id === id)?.name || id;
const waitLabel = (dataDir, job) => `${job.to.name}@${deviceName(dataDir, job.to.device)}`;

/** 这件事上本机派出去、还没到终态的单里最早的一张在等谁；没有就是空串 */
function waitingFor(dataDir, me, workId) {
  const open = list(dataDir).filter(j => !j.unknown && j.from.device === me && j.work.id === workId && !isFinal(dataDir, j.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return open.length ? waitLabel(dataDir, open[0]) : '';
}

/** 送不出去的问题（发起台的 Mass 还不会答，或者问的是单里再找的同事）：落成 failed，原文带回去 */
function askText({ question, options, access }, botName, kid = false) {
  return [
    kid ? `${botName} 停下来问了一个问题。这张单里再找的同事问不了用户，这一次到此为止，没有做完；确实要用户拍板就由你自己用 ask_user 问。`
      : `${botName} 停下来问了一个问题，跨设备问答还没做，这张单到此为止，没有做完。可能已经改过一部分东西；要接着做就把答案写进任务里重新派，或者去那台上直接跟它说。`,
    '', '问题原文：', String(question || ''),
    ...(options?.length ? ['', '选项：', ...options.map(o => `- ${o}`)] : []),
    ...(access ? ['', `这一步要用户点头：${access}（派活那台版本旧，点不了；要做就在那台的对话里跟它说）`] : []),
  ].join('\n');
}

/** 目录里的东西，按名字排，不跟符号链接 / junction：{ files: [{ rel, file, size }], odd: 不是普通文件或目录的个数 } */
function walk(root) {
  const out = { files: [], odd: 0 };
  const go = (dir, rel, depth) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name), r = rel ? `${rel}/${name}` : name;
      const st = fs.lstatSync(file);
      // .git* 能改这个仓库怎么提交，*.tmp 同步时会被忽略；硬链接可能指着别处的文件
      if (/^\.git|\.tmp$/i.test(name)) out.odd++;
      else if (st.isDirectory() && depth < 8) go(file, r, depth + 1);
      else if (st.isFile() && st.nlink <= 1) out.files.push({ rel: r, file, size: st.size });
      else out.odd++;
    }
  };
  go(root, '', 0);
  return out;
}

// 一看名字就是放密钥的：路径里任一段（含目录名）命中就不带
const SECRET_NAME = /^\.env|\.env$|key.*\.txt$|^(?:keys|github)\.json$|\.(?:pem|pfx|p12|ppk)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^[._]netrc$|^\.(?:npmrc|pypirc|ssh|aws)$/i;
// 按魔数认，不看扩展名：改名成 .png 的 .env 不算图片
const isImage = buf => {
  const head = buf.toString('latin1', 0, 12);
  return /^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|RIFF[\s\S]{4}WEBP)/.test(head);
};

const filesDir = (dataDir, id) => path.join(jobDir(dataDir, id), 'files');
/** 一张单交回来的文件；目录没有、是链接、或里面混着链接的返回 null */
function returnedFiles(dataDir, id) {
  const dir = filesDir(dataDir, id);
  try {
    if (!fs.lstatSync(dir).isDirectory()) return null;
    const { files, odd } = walk(dir);
    return files.length && !odd ? files.map(f => f.file) : null;
  } catch { return null; }
}

const PROMPT_RULES = [
  '这台电脑上动手前先 git status，有别人没提交的改动就别动它们。不要 git commit / push：改完留着，交回里写清改了哪些文件、改了什么。\n',
  '非得用户拍板的事可以用 ask_user：问题会送到派活的那台电脑上，用户答了你再接着做（可能要等很久，能自己定的别问）。\n',
  '现在还不能跨电脑问答：别用 ask_user，问了这张单就直接结束；缺什么写在交回里。\n',
];
function promptFor(job, outDir, canAsk) {
  return (byUser(job) ? `${job.task}\n\n` : `同事「${job.from.name}」从另一台电脑请你帮忙：\n\n${job.task}\n\n`) +
    `要给对方看的截图或文件，做完前复制到 ${outDir} ，会随交回一起带回去（单个 5MB、合计 20MB 以内；更大的会走局域网直接传过去，晚一点到）。没有就不用管。\n` +
    PROMPT_RULES[0] + PROMPT_RULES[canAsk ? 1 : 2] +
    `做完后把要交回的结果完整写在最后一条消息里，它会原样交给「${job.from.name}」。最后一条消息第一行先用一句话写结论，再写细节；只写对方用得上的，别铺开。`;
}
/** 把 promptFor 加在任务外面的话去掉：收尾提炼记忆时不能把 Mass 的模板当成用户说的规矩 */
function withoutTemplate(text) {
  let t = String(text || '');
  for (const rule of PROMPT_RULES) t = t.replace(rule, '');
  return t.replace(/^要给对方看的截图或文件，做完前复制到 .*\n/m, '').replace(/^做完后把要交回的结果完整写在最后一条消息里，它会原样交给「.*$/m, '');
}

const norm = p => path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
function overlaps(a, b) {
  a = norm(a); b = norm(b);
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

/**
 * deps:
 *   dataDir(), stateDir()（本机 userData）, me()（本机设备编号）
 *   syncOn()、sync()（推上去才 resolve）、serialize(fn)（排进同步那条链，不和 add -A 交错）
 *   store、canRun(bot)、active（bot 编号 → 运行编号）、running（运行编号 → { bot }）
 *   execRun(bot, run, prompt, opts)、steps(bot, run)、firstLineOf(text)、usageLine(usage)
 *   say(runId, { id, text, who })（给正在跑的这次运行插一句话）、
 *   resumeRun(bot, run, { text, allowFolder })（答了问题接着跑，返回 execRun 的 promise）、stopRun(runId)（停本机这次运行和它找的同事）、changed(botId)
 *   progress(bot, run)（这次运行到现在的全部步骤）、syncedAt()（上次同步成功的时刻，ms）、notify(title, body)、times（覆盖 TIMES 里的时长）
 */
function make(deps) {
  const { store, firstLineOf } = deps;
  const times = { ...TIMES, ...deps.times };
  const dir = () => deps.dataDir();
  const boot = crypto.randomBytes(6).toString('hex');   // 这次启动：区分「刚才没推上去」和「上次崩了」
  const inflight = new Set();   // 这个进程里正在跑、还没写完结果的单
  const reported = new Set();   // 这次启动后确认过已经记了「交回」的单
  const lated = new Set();      // 同上，「放弃之后又交回了」那条备注
  const askLogged = new Set();  // 同上，「问」那条：单号:第几问
  const complained = new Set();

  const complain = (key, ...msg) => {
    if (complained.has(key)) return;
    complained.add(key);
    console.error(...msg);
  };
  const kick = () => { Promise.resolve().then(() => deps.sync()).catch(() => {}); };
  const canAsk = id => {
    const job = read(dir(), id);
    return !!job && !job.unknown && place.registry(dir()).find(x => x.id === job.from.device)?.jobs >= 2;
  };

  // 这台领过哪些单：只在本机，同步回退了也不重跑
  const seenFile = () => path.join(deps.stateDir(), 'jobs-seen.json');
  const seenAll = () => readObj(seenFile()) || {};
  function setSeen(id, v) {
    const all = seenAll();
    all[id] = { ...(all[id]?.said ? { said: all[id].said } : {}), ...v };   // 送过的插话一直记着
    writeJson(seenFile(), all);
  }

  // ---- 发起台
  /** 派到别台。检查全过了才落盘；返回 { job, device }。prep() 在检查之后、写单之前给出 { work, task }。goto：分工临时定的那台 */
  function dispatch({ target, goto, from, depth, via, back, said, resumes, prep }) {
    const d = dir(), at = goto || place.of(d, target.id);
    if (!deps.syncOn()) throw new Error(`${target.name} 在 ${at.name} 上，派到另一台要先在设置里填同步仓库`);
    if (!okDevice(at.device)) throw new Error(`${target.name} 绑在哪台读不出来，先在 bot 设置里重选「在哪台电脑上跑」`);
    const reg = place.registry(d).find(x => x.id === at.device);
    if (!(reg?.jobs >= 1)) throw new Error(`${target.name} 在 ${at.name} 上，那台的 Mass 还不会接跨设备的活：先把 ${at.name} 上的 Mass 更新到最新版、开一次，再派`);
    if (target.hand && !(reg.jobs >= 4)) throw new Error(`${at.name} 上的 Mass 还不认分工：先把那台更新到最新版、开一次，再派`);
    if (resumes && !(reg.jobs >= 5)) throw new Error(`${at.name} 上的 Mass 还不会接着以前的会话做：先把那台更新到最新版、开一次，再派`);
    const { work, task, step, first } = prep();
    if (!work) throw new Error(`${target.name} 在 ${at.name} 上，派到另一台的活要挂在一件事上，结果才有地方交回：先 work_start 开一件事，派的时候带上 work`);
    const ref = { project: work.project, id: work.id };
    if (!okRef(ref.project) || !okRef(ref.id)) throw new Error(`这件事的编号不对：${ref.id}`);
    const job = create(d, { from: { ...from, device: deps.me() }, to: { device: at.device, bot: target.id, name: target.name }, work: ref, task, depth, via, back, said, resumes });
    try {
      projects.log(d, ref.project, ref.id, { who: from.name, kind: '派活', text: (first || firstLineOf(task)) + afterText(resumes), ref: { job: job.id, bot: target.name, ...(resumes ? { resumes } : {}), ...(step ? { step } : {}) } }, { waiting: waitLabel(d, job) });
    } catch (e) {   // 事里记不上（事没了）：单也不留，免得那台跑了没处交回
      fs.rmSync(jobDir(d, job.id), { recursive: true, force: true });
      throw e;
    }
    try { setWait(job.id, { at: Date.now() }); } catch (e) { console.error('记派出时刻失败', job.id, e.message); }
    kick();
    return { job, device: at.name };
  }

  /** task_send 的 resume 填的是单号：{ job, bot, run }（在这台做的）或 { job, model }（在另一台做的）；不是单号 null；还没完就说该怎么办 */
  function prev(id) {
    const d = dir(), job = read(d, String(id));
    if (!job) return null;
    if (job.unknown) throw new Error('那张单是更新版本的 Mass 派的，这台还不认识，先更新');
    const root = j => { const met = new Set(); while (j.resumes && !met.has(j.id)) { met.add(j.id); const up = read(d, j.resumes); if (!up || up.unknown) return j.resumes; j = up; } return j.id; };
    const open = [job, ...list(d).filter(j => !j.unknown && j.resumes && j.id !== job.id)].find(j => !isFinal(d, j.id) && (j === job || root(j) === root(job)));
    if (open) throw new Error(openText(statusOf(d, open.id), open.id, !!askOf(readState(d, open.id))?.access));
    if (statusOf(d, job.id) === 'withdrawn') throw new Error('那次撤回了，没做过，接不上');
    if (job.to.device !== deps.me()) return { job, model: String(readState(d, job.id)?.usage?.model || '') };
    return { job, ...prevRun(job) };
  }
  /** 那张单在这台是哪次运行 */
  function prevRun(job) {
    const run = runOf(job, seenAll()[job.id]?.runId || readState(dir(), job.id)?.runId);
    if (!run) throw new Error(`那次（${job.id}）在 ${deviceName(dir(), deps.me())} 上没有运行记录了，接不上`);
    return { bot: store.get(dir(), job.to.bot), run };
  }

  /** ask_bot 用：派出去，返回给 bot 看的一句话 */
  function dispatchFromBot({ target, goto, task, from, depth, by, work }) {
    if (!by.run) throw new Error(`${target.name} 在另一台电脑上，聊天里还派不了跨设备的活。跟助理说，让它派`);
    // 手上的活是别人转来的（另一台派来的 depth 是 0，所以单看层数认不出）：转给那台，不等它、它做完也不叫醒这边，结果记在事里等用户检查。
    // 层数照加，delegation 的 MAX_DEPTH 管着，转两手就到头（12-23 用户：编辑找不了美术，找主管也不行）
    const pass = !!(by.run.job || by.run.jobRoot || depth);
    const r = dispatch({ target, goto, from: { bot: pass ? '' : from.id, name: from.name, run: pass ? '' : by.run.id }, depth: depth + 1, prep: () => { const at = work(), plan = (at && deps.noteFor?.(at, target.name)) || {}; return { work: at, task: plan.note ? `${task}\n\n${plan.note}` : task, step: plan.step }; } });
    // 这次运行还没挂事（work 是明说的）：挂上，它等完、被叫醒跑完才改得回这件事的「等谁」
    if (!by.run.work) { by.run.work = { ...r.job.work }; if (by.bot) store.saveRun(by.bot, by.run); }
    if (pass) return `已转给「${r.device}」上的「${target.name}」（单号 ${r.job.id}）。那台做完，结果记在这件事里给用户检查，不会再叫你。不要等、不要重派、不要把这件事标完成；把你手上能做的做完就交回，写清还差什么在等「${target.name}」。`;
    return `已派到「${r.device}」上的「${target.name}」（单号 ${r.job.id}），那台做完后结果会记在这件事里，并带着结果再叫你。现在不要等、不要重派、不要把这件事标完成；没有别的可做就结束这一轮。`;
  }

  function report(job) {
    const d = dir(), eventId = `job-${job.id}`;
    let work;
    try { ({ work } = projects.find(d, job.work.id)); }
    catch (e) { complain('nowork:' + job.id, '交回记不进去', job.id, e.message); return; }
    if (!(work.events || []).some(e => e.id === eventId)) {
      const status = statusOf(d, job.id);
      const first = firstLineOf(closedText(d, job.id) || readResult(d, job.id)) || status;
      const u = readState(d, job.id)?.usage;
      const num = v => (Number.isFinite(v) ? v : 0);
      const usage = u && typeof u === 'object' ? { engine: String(u.engine || ''), model: String(u.model || ''), input: num(u.input), output: num(u.output), cost: num(u.cost) } : undefined;
      const text = status === 'done' || CLOSED_TEXT[status] ? first : status === 'lost' || status === 'stopped' ? `没做完：${first}` : `出错：${first}`;
      const missed = saysOf(job.id).filter(s => !s.heard).map(s => `「${s.text.slice(0, 60)}」`).join('');   // 它收尾之后才到的插话：明说，不能悄悄丢
      const hadAsk = (work.events || []).some(e => String(e.id).startsWith(`${eventId}-ask-`));
      // 事上写的还是等这张单（或等那台上它找的同事交回给它）才改，别盖掉别人写的
      let waiting;
      if (work.status === 'done') waiting = '';
      // 还要叫醒派它的那个 bot 的，接下来等的是那个 bot
      else if ([waitLabel(d, job), job.to.name].includes(work.waiting) || (hadAsk && work.waiting === '你')) waiting = waitingFor(d, deps.me(), job.work.id) || (willWake(job) ? job.from.name : job.via || '你');   // 外部 agent 派的，交回等它看，不挂到用户头上
      projects.log(d, job.work.project, job.work.id, { id: eventId, who: job.to.name, kind: '交回', text: missed ? `${text}（插话没赶上：${missed}）` : text, ref: { job: job.id, bot: job.to.name }, status: status === 'done' ? 'done' : 'failed', usage }, waiting === undefined ? {} : { waiting });
      kick();
      // 你自己派的没有运行等着它：和本机的活跑完一样弹一下，收件箱里多一条
      if (byUser(job) && FINAL.has(status)) {
        deps.notify(`${waitLabel(d, job)}${status === 'done' ? '' : ' 出错了'}`, first);
        deps.changed('');
      }
    }
    reported.add(job.id);
  }

  /** 那台停下来问了：事里记一条「问」，一问一条 */
  function logAsk(job, ask) {
    const key = `${job.id}:${ask.n}`;
    if (askLogged.has(key)) return;
    const d = dir(), eventId = `job-${job.id}-ask-${ask.n}`;
    try {
      const { work } = projects.find(d, job.work.id);
      if (!(work.events || []).some(e => e.id === eventId)) {
        projects.log(d, job.work.project, job.work.id, { id: eventId, who: job.to.name, kind: '问', text: firstLineOf(ask.question), ref: { job: job.id, bot: job.to.name } }, work.status === 'done' ? {} : { waiting: job.via && !ask.access ? job.via : '你' });
        kick();
      }
      askLogged.add(key);
      deps.changed('');
    } catch (e) { complain('noask:' + key, '问题记不进事里', job.id, e.message); }
  }

  /** 本机已经判了撤回 / 不等了，那台后来还是交回了：只补一条备注，不改终态、不叫醒 */
  function noteLate(job) {
    const d = dir(), closed = closedOf(d, job.id), s = readState(d, job.id);
    if (!closed || !FINAL.has(s?.state) || lated.has(job.id)) return;
    const abandoned = closed.reason === 'abandoned';
    if (abandoned || s.state !== 'stopped') {
      const eventId = `job-${job.id}-late`;
      try {
        const { work } = projects.find(d, job.work.id);
        if (!(work.events || []).some(e => e.id === eventId)) {
          const u = s.usage, num = v => (Number.isFinite(v) ? v : 0);
          const usage = u && typeof u === 'object' ? { engine: String(u.engine || ''), model: String(u.model || ''), input: num(u.input), output: num(u.output), cost: num(u.cost) } : undefined;
          projects.log(d, job.work.project, job.work.id, { id: eventId, who: job.to.name, kind: '备注', text: `${abandoned ? '放弃' : '撤回'}之后 ${job.to.name} 交回了：${firstLineOf(readResult(d, job.id)) || s.state}`, ref: { job: job.id, bot: job.to.name }, usage });
          kick();
        }
      } catch (e) { complain('nolate:' + job.id, '迟到的交回记不进去', job.id, e.message); return; }
    }
    lated.add(job.id);
  }

  // ---- 发起台：等了多久、没领的提醒、那台有没有消息。时刻一律是这台自己的钟，不看对方写的时间
  const waitFile = () => path.join(deps.stateDir(), 'jobs-waiting.json');
  const waitOf = id => { const w = (readObj(waitFile()) || {})[id]; return w && Number.isFinite(w.at) ? w : null; };
  function setWait(id, v) { writeJson(waitFile(), { ...(readObj(waitFile()) || {}), [id]: v }); }

  /** 派出去（或这台第一次看到）这么久还没人领：事里记一条、弹一次。要在那之后成功同步过，才知道是真没领 */
  function remind(job) {
    const d = dir(), id = job.id;
    if (readState(d, id) || cancelled(d, id)) return;
    const w = waitOf(id);
    if (!w) return setWait(id, { at: Date.now() });
    if (w.reminded || deps.syncedAt() - w.at < times.remindMs) return;
    setWait(id, { ...w, reminded: true });   // 先记下再提：宁可少提一次，不重复提
    const eventId = `job-${id}-wait`, name = deviceName(d, job.to.device);
    try {
      const { work } = projects.find(d, job.work.id);
      if ((work.events || []).some(e => e.id === eventId)) return;
      projects.log(d, job.work.project, job.work.id, { id: eventId, who: job.to.name, kind: '备注', text: `等 ${name} 超过 ${spanText(times.remindMs)}，还没领：${firstLineOf(job.task)}`, ref: { job: id, bot: job.to.name } });
      kick();
    } catch (e) { complain('nowait:' + id, '没领的提醒记不进事里', id, e.message); }
    deps.notify(`${name} 超过 ${spanText(times.remindMs)}没领`, firstLineOf(job.task));
    deps.changed('');
  }

  // 那台的 seq 是这次启动后什么时候变成现在这个的。只在内存里：Mass 重启后重新数，不会一开机就误报
  const seqSeen = new Map();
  const beating = s => (s?.state === 'running' || s?.state === 'claimed') && s.beat === true;   // 旧版不写 beat；停在问题上等人答的不算
  function observe(job) {
    const s = readState(dir(), job.id);
    if (!beating(s)) { seqSeen.delete(job.id); return; }
    const w = seqSeen.get(job.id);
    if (!w || w.seq !== s.seq) {
      seqSeen.set(job.id, { seq: s.seq, at: Date.now() });
      if (w?.told) deps.changed('');
    } else if (!w.told && silentSince(job)) { w.told = true; deps.changed(''); }
  }
  /** 那台从什么时候起没消息；还不到时长就是 0。算到上次同步成功为止：这台自己断网不算那台没消息 */
  function silentSince(job) {
    const s = readState(dir(), job.id), w = seqSeen.get(job.id);
    if (!beating(s) || !w || w.seq !== s.seq) return 0;
    return deps.syncedAt() - w.at >= times.silentMs ? w.at : 0;
  }

  /** 事详情里派活那一行展开看的：跑着是那台带回来的最近几条，做完是 steps.json */
  function trace(id) {
    const d = dir(), job = read(d, String(id));
    if (!job || job.unknown) return [];
    const s = readState(d, job.id);
    if (FINAL.has(s?.state)) {
      try { return cleanSteps(JSON.parse(readFile(path.join(jobDir(d, job.id), 'steps.json')))); } catch { return []; }
    }
    return cleanSteps(s?.progress);
  }

  // ---- 发起台：撤回、停、放弃等待、答问题。点停的时刻只记在本机，按这台自己的钟算
  const stopFile = () => path.join(deps.stateDir(), 'jobs-stopping.json');
  const stopAt = id => Number((readObj(stopFile()) || {})[id]) || 0;
  const mineJob = id => {
    const job = read(dir(), String(id));
    return job && !job.unknown && job.from.device === deps.me() ? job : null;
  };
  const targetCap = job => Number(place.registry(dir()).find(x => x.id === job.to.device)?.jobs) || 0;

  /** 写 ctl/stop；本机还没见到 state.json 的同时判成撤回。返回 withdrawn / stopping */
  function askStop(job) {
    const d = dir();
    if (!ctlOf(d, job.id).some(c => c.kind === 'stop')) addCtl(d, job.id, { kind: 'stop' });
    if (!readState(d, job.id)) {
      writeJson(path.join(jobDir(d, job.id), 'closed.json'), { reason: 'withdrawn' });
      return 'withdrawn';
    }
    if (!stopAt(job.id)) writeJson(stopFile(), { ...(readObj(stopFile()) || {}), [job.id]: Date.now() });
    return 'stopping';
  }

  function stopJob(id) {
    const job = mineJob(id);
    if (!job) throw new Error(`没有这张这台派出去的单：${id}`);
    if (isFinal(dir(), job.id)) throw new Error(`这件活已经结束了（${statusOf(dir(), job.id)}）`);
    const r = askStop(job);
    if (r === 'withdrawn') report(job);
    kick();
    return r;
  }

  function abandon(id) {
    const job = mineJob(id);
    if (!job) throw new Error(`没有这张这台派出去的单：${id}`);
    if (isFinal(dir(), job.id)) throw new Error(`这件活已经结束了（${statusOf(dir(), job.id)}）`);
    if (actionFor(job) !== 'abandon') throw new Error('先点停，等两分钟那台还没回话再放弃等待');
    writeJson(path.join(jobDir(dir(), job.id), 'closed.json'), { reason: 'abandoned', ...(stopAt(job.id) ? {} : { silent: true }) });
    report(job);
    kick();
    return 'abandoned';
  }

  /** 这张单现在能点什么：withdraw / stop / stopping（点了、在等那台）/ abandon */
  function actionFor(job) {
    const d = dir();
    if (isFinal(d, job.id)) return null;
    const t = stopAt(job.id);
    if (t) return targetCap(job) < 2 || Date.now() - t >= times.abandonMs ? 'abandon' : 'stopping';
    if (silentSince(job)) return 'abandon';
    return readState(d, job.id) ? 'stop' : 'withdraw';
  }
  const actionOf = id => { const job = mineJob(id); return job ? actionFor(job) : null; };
  function openJobs() {
    const me = deps.me(), d = dir();
    return list(d).filter(j => !j.unknown && j.from.device === me && !isFinal(d, j.id))
      .map(j => ({
        id: j.id, who: waitLabel(d, j), bot: j.to.name, device: deviceName(d, j.to.device), state: statusOf(d, j.id),
        since: waitOf(j.id)?.at || Date.parse(j.createdAt) || Date.now(), silentSince: silentSince(j),
        title: firstLineOf(j.task), at: j.createdAt, work: j.work, action: actionFor(j),
      }));
  }

  /** 本机派出去、那台正等着回答的问题（答过的、点了停的不算） */
  function questions() {
    const me = deps.me(), d = dir(), out = [];
    for (const job of list(d)) {
      if (job.unknown || job.from.device !== me || isFinal(d, job.id)) continue;
      const s = readState(d, job.id), ask = askOf(s);
      if (!ask || cancelled(d, job.id) || answerFor(d, job.id, ask.n)) continue;
      out.push({ ...ask, job, at: typeof s.at === 'string' ? s.at : job.createdAt, who: waitLabel(d, job) });
    }
    return out;
  }

  // 你自己派到别台、那台交回了的（撤回、放弃等待是你自己点的，不算）。看没看过只记在这台
  const readFileOf = () => path.join(deps.stateDir(), 'jobs-read.json');
  function userResults() {
    const me = deps.me(), d = dir(), read = readObj(readFileOf()) || {}, out = [];
    for (const job of list(d)) {
      if (!byUser(job) || job.from.device !== me || closedOf(d, job.id)) continue;
      const s = readState(d, job.id);
      if (!FINAL.has(s?.state)) continue;
      const files = returnedFiles(d, job.id);
      const text = [readResult(d, job.id).trimEnd(), ...(files ? ['', '带回来的文件：', ...files.map(f => `- ${f}`)] : [])].join('\n');
      const u = s.usage, num = v => (Number.isFinite(v) ? v : 0);
      out.push({
        job, status: s.state, text, who: waitLabel(d, job), seen: read[job.id] === true,
        at: typeof s.at === 'string' ? s.at : job.createdAt,
        usage: u && typeof u === 'object' ? { input: num(u.input), output: num(u.output), cost: num(u.cost) } : null,
      });
    }
    return out;
  }
  // 助理派到后台、那台有结局了还没告诉它的。告诉过没有只记在这台
  const toldFile = () => path.join(deps.stateDir(), 'jobs-told.json');
  function backs() {
    const me = deps.me(), d = dir(), told = readObj(toldFile()) || {};
    return list(d).filter(j => !j.unknown && j.back && j.from.device === me && !told[j.id] && isFinal(d, j.id)).map(job => {
      const s = readState(d, job.id), status = statusOf(d, job.id), files = returnedFiles(d, job.id);
      return { job, status, text: [readResult(d, job.id).trimEnd(), ...(files ? ['', '带回来的文件：', ...files.map(f => `- ${f}`)] : [])].join('\n'), usage: s?.usage || null, at: s?.at || '' };
    });
  }
  const told = id => writeJson(toldFile(), { ...(readObj(toldFile()) || {}), [id]: true });
  function seeResult(id) {
    if (!mineJob(id)) throw new Error(`没有这张这台派出去的单：${id}`);
    writeJson(readFileOf(), { ...(readObj(readFileOf()) || {}), [id]: true });
  }

  /** 答那台问的第 n 问。n 不传 = 现在这一问 */
  function answer(id, text, n, by = '') {
    const job = mineJob(id), d = dir();
    if (!job) throw new Error(`没有这张这台派出去的单：${id}`);
    if (isFinal(d, job.id)) throw new Error(`这件活不在等回答（${statusOf(d, job.id)}）`);
    if (cancelled(d, job.id)) throw new Error('这件活不在等回答（已经点了停）');
    const ask = askOf(readState(d, job.id));
    if (!ask) throw new Error(`这件活不在等回答（${statusOf(d, job.id)}）`);
    if (n !== undefined && n !== ask.n) throw new Error('这一问已经过去了，等它新的问题');
    if (answerFor(d, job.id, ask.n)) throw new Error('这一问已经答过了，在等那台接着做');
    const t = String(text || '').trim();
    if (!t) throw new Error('回答是空的');
    if (t.length > ANSWER_MAX) throw new Error('回答太长了');
    addCtl(d, job.id, { kind: 'answer', ask: ask.n, text: t, ...(ask.access && t === '允许这个文件夹' ? { allowFolder: true } : {}) });
    logAsk(job, ask);
    try { projects.log(d, job.work.project, job.work.id, { who: by || '你', kind: '答', text: t, ref: { job: job.id, bot: job.to.name } }, { waiting: waitLabel(d, job) }); }
    catch (e) { console.error('记事件失败', e.message); }
    kick();
  }

  const heardOf = id => { try { const v = JSON.parse(readFile(path.join(jobDir(dir(), id), 'heard.json'))); return Array.isArray(v) ? v : []; } catch { return []; } };
  /** 插过的话和那台收到没有 */
  const saysOf = id => { const got = heardOf(id); return ctlOf(dir(), id).filter(c => c.kind === 'say').map(c => ({ text: c.text, who: c.who, heard: got.includes(c.id) })); };
  /** 给派出去的活补一句话：在跑的下一步之前送到，还没开跑的跟着任务一起给 */
  function say(id, text, who) {
    const job = mineJob(id), d = dir(), t = String(text || '').trim();
    if (!job) throw new Error(`没有这张这台派出去的单：${id}`);
    if (isFinal(d, job.id)) throw new Error(`这件活已经结束了（${statusOf(d, job.id)}），插不了话，要改就重新派`);
    if (cancelled(d, job.id)) throw new Error('这件活已经点了停');
    const ask = askOf(readState(d, job.id));
    if (ask && !answerFor(d, job.id, ask.n)) throw new Error('它停下来在等回答，直接回答那一问');
    if (!t) throw new Error('话是空的');
    if (t.length > ANSWER_MAX) throw new Error('话太长了');
    if (targetCap(job) < 3) throw new Error(`${deviceName(d, job.to.device)} 上的 Mass 还收不了插话，先把那台更新到最新版`);
    addCtl(d, job.id, { kind: 'say', text: t, who: String(who || '用户').slice(0, 40) });
    if (who !== '要求') try { projects.log(d, job.work.project, job.work.id, { who: who || '你', kind: '备注', text: `插话：${t}`, ref: { job: job.id, bot: job.to.name } }, { waiting: waitLabel(d, job) }); }
    catch (e) { console.error('记事件失败', e.message); }
    kick();
  }

  // ---- 发起台：等和叫醒。派出的从 job.json 推；送过的记在 run.jobsGot、送到一半记在 run.delivery，都在只属于本机的 runs.json
  const sentFrom = () => { const me = deps.me(); return list(dir()).filter(j => !j.unknown && j.from.device === me && j.from.run); };
  /** 这次运行派出去、结果还没投递给它的单 */
  const owedIn = (all, botId, run) => all.filter(j => j.from.bot === botId && j.from.run === run.id && !(run.jobsGot || []).includes(j.id));
  const owedBy = (bot, run) => owedIn(sentFrom(), bot.id, run);
  const got = (run, ids) => { if (ids.length) run.jobsGot = [...new Set([...(run.jobsGot || []), ...ids])]; };

  function willWake(job) {
    if (!job.from.run) return false;
    try {
      const run = store.getRun(store.get(dir(), job.from.bot), job.from.run);
      return !(run.jobsGot || []).includes(job.id);
    } catch { return false; }
  }

  // 送到了没有只认一件事：记号在不在会话记录里（三个引擎都是先写用户消息再调模型）
  function reached(run, delivery) {
    try { return fs.readFileSync(run.sessionFile, 'utf8').includes(delivery.key); } catch { return false; }
  }

  function deliveryFor(owed, prefix, run, fresh) {
    const d = dir(), key = 'k' + newId();
    const ready = owed.filter(j => isFinal(d, j.id));
    const parts = prefix ? [prefix] : [];
    if (fresh) parts.push(`（你原来那一段的会话记录没了，这是新的一段。那次的活是「${run.title}」${run.work ? `，挂在事 ${run.work.id} 上，可以用 work 看它做到哪了` : ''}。）`);
    if (!ready.length) parts.push(`（派到另一台的活还没交回，交回时会再叫你。记号 ${key}）`);
    else {
      parts.push(`另一台的活交回了（交回 ${key}）：`);
      for (const j of ready) {
        const status = statusOf(d, j.id), closed = closedText(d, j.id), files = closed ? null : returnedFiles(d, j.id);
        const word = { done: '做完了', failed: '出错', lost: '没做完', stopped: '被停下了', withdrawn: '撤回了', abandoned: '不等了' }[status] || status;
        parts.push([
          `## ${waitLabel(d, j)} · ${word}（单号 ${j.id}）`,
          `派的是：${firstLineOf(j.task)}`,
          ...(status === 'done' ? [] : ['这张单没有正常做完，对方可能已经改过文件或发过东西，重派前先让它查现状。']),
          '', closed || readResult(d, j.id).trimEnd() || '（没有留话）',
          ...(files ? ['', '随交回带回来的文件（在你这台电脑上，可以直接读）：', ...files.map(f => `- ${f}`)] : []),
        ].join('\n') + deps.usageLine(readState(d, j.id)?.usage));
      }
    }
    return { delivery: { key, ids: ready.map(j => j.id), ...(prefix ? { prefix } : {}) }, prompt: parts.join('\n\n') };
  }

  function wake(bot, run, owed) {
    const fresh = !run.sessionFile || !fs.existsSync(run.sessionFile);
    const { delivery, prompt } = deliveryFor(owed, run.wake?.prefix || '', run, fresh);
    // delivery 和 running 一次落盘，也就是「只叫一次」的锁
    Object.assign(run, { delivery, status: 'running', device: deps.me(), updatedAt: new Date().toISOString() });
    store.saveRun(bot, run);
    Promise.resolve(deps.execRun(bot, run, prompt, { fresh })).catch(e => console.error('叫醒出错', bot.name, run.id, e.message));
  }

  /** 看一遍有没有该叫醒的运行。幂等：jobsGot 里的不再送，running / ask 的不碰 */
  function pump() {
    const all = sentFrom();
    for (const botId of new Set(all.map(j => j.from.bot))) {
      let bot;
      try { bot = store.get(dir(), botId); } catch { continue; }
      for (const run of store.runs(bot)) {
        // done / failed 却还欠着结果的（权限问题被直接收掉、这次改动之前派的）和 remote 一样处理
        if (!['remote', 'done', 'failed'].includes(run.status) || run.delivery || deps.running.has(run.id)) continue;
        const owed = owedIn(all, botId, run);
        if (!owed.length) continue;
        if (run.status !== 'remote') { Object.assign(run, { status: 'remote', seen: true }); store.saveRun(bot, run); }
        if (!owed.every(j => isFinal(dir(), j.id))) continue;
        if (deps.active.has(botId) || !bot.here || !deps.canRun(bot) || run.wake?.at > Date.now()) continue;
        wake(bot, run, owed);
      }
    }
  }

  /** 这次运行被停：它派出去还没终态的单，没领的撤回、领了的发停 */
  function stopOwed(bot, run) {
    let n = 0;
    for (const j of owedBy(bot, run)) {
      if (isFinal(dir(), j.id)) continue;
      try { askStop(j); n++; } catch (e) { console.error('连带停另一台的活失败', j.id, e.message); }
    }
    if (n) kick();
  }

  /**
   * execRun 收尾、存运行记录之前调：记下送没送到，还欠着结果的改记 remote。直接改 run。
   * 返回 { unsent }：unsent = 这一段根本没送进会话（会话开不起来），不算跑过。
   */
  function settle(bot, run, stopped) {
    const d = run.delivery;
    let unsent = false;
    if (d) {
      delete run.delivery;
      if (reached(run, d)) { got(run, d.ids); delete run.wake; }
      else {
        unsent = true;
        const fails = (run.wake?.fails || 0) + 1;
        run.wake = { fails, at: Date.now() + wakeDelay(fails), ...(d.prefix ? { prefix: d.prefix } : {}) };
      }
    }
    const owed = owedBy(bot, run);
    if (stopped) { stopOwed(bot, run); got(run, owed.map(j => j.id)); delete run.wake; return { unsent: false }; }
    if (!owed.length || run.status === 'ask') return { unsent: false };
    if (unsent) run.text = `要接着叫 ${bot.name}，但会话没开起来：${run.text || '原因不明'}\n\n过一会儿会再试。`;
    Object.assign(run, { status: 'remote', question: null, options: [] });
    return { unsent };
  }

  /** 用户答了问题要续跑：已经交回的结果拼在回复后面一起送。给 run 挂上 delivery（execRun 存盘时一起落），返回要送的话 */
  function withReply(bot, run, prompt) {
    const owed = owedBy(bot, run);
    if (!owed.length) return prompt;
    const r = deliveryFor(owed, [run.wake?.prefix, prompt].filter(Boolean).join('\n\n'), run, false);
    run.delivery = r.delivery;
    return r.prompt;
  }

  /** 启动时、interruptRuns 之前：投递到一半崩了的，进了会话就算送过，没进就回到待投递 */
  function recover() {
    for (const bot of store.list(dir())) {
      for (const run of store.runs(bot)) {
        const d = run.delivery;
        if (!d || (run.device && run.device !== deps.me())) continue;
        delete run.delivery;
        if (reached(run, d)) { got(run, d.ids); delete run.wake; }
        else {
          Object.assign(run, { status: 'remote', seen: true });
          if (d.prefix) run.wake = { fails: 0, at: 0, prefix: d.prefix };
        }
        store.saveRun(bot, run);
      }
    }
  }

  /** 这次运行派到别台的还没交回：重启后等交回再叫醒，不自己接着跑 */
  const owes = (bot, run) => owedBy(bot, run).length > 0;

  /** interruptRuns 刚标成中断的运行：还欠着结果就改记 remote，等交回了照样叫醒 */
  function holdInterrupted(bot, run) {
    if (!owedBy(bot, run).length) return;
    Object.assign(run, { status: 'remote', seen: true });
    store.saveRun(bot, run);
  }

  /** 用户停一次正在等的运行（等另一台，或它自己停在问题上）：欠着的都算送过、不再叫醒，没做完的单一起停 */
  function stopWaiting(bot, run) {
    stopOwed(bot, run);
    got(run, owedBy(bot, run).map(j => j.id));
    delete run.wake;
    Object.assign(run, { status: 'failed', text: '被停下了。派到另一台还没做完的活也一起停。', question: null, options: [], access: null, seen: true, updatedAt: new Date().toISOString() });
    store.saveRun(bot, run);
  }

  // ---- 交回的文件
  const outDir = id => { jobDir(dir(), id); return path.join(deps.stateDir(), 'jobs-out', id); };

  /** 这次运行额外能碰的目录：roots 能读写（接单的那张单自己的 jobs-out），readRoots 只读（已经送到它手里的单带回来的文件） */
  function runAccess(run) {
    const roots = [], readRoots = [];
    if (run.job) { fs.mkdirSync(outDir(run.job), { recursive: true }); roots.push(outDir(run.job)); }
    for (const id of [...(run.jobsGot || []), ...(run.delivery?.ids || [])]) {
      if (okJobId(id) && returnedFiles(dir(), id)) readRoots.push(filesDir(dir(), id));
    }
    return { roots, readRoots };
  }

  /** jobs-out/<id>/ → jobs/<id>/files/，返回要接在 result 末尾的话 */
  function collect(id) {
    const d = dir(), src = outDir(id), dest = filesDir(d, id);
    fs.rmSync(dest, { recursive: true, force: true });
    try {
      let st;
      try { st = fs.lstatSync(src); } catch { return ''; }
      // 目录本身被换成链接就能指到 userData（里面有 keys.json）：真实路径必须就是它
      const real = fs.realpathSync.native;
      if (!st.isDirectory() || real(src) !== path.join(real(deps.stateDir()), 'jobs-out', id)) return '\n（放交回文件的目录被换成了链接，一个文件都没带回）\n';
      const { files, odd } = walk(src);
      const big = [], secret = [];
      const clean = redactor(), suspect = detector();
      let total = 0;
      for (const f of files) {
        if (f.rel.split('/').some(s => SECRET_NAME.test(s)) || clean(f.rel) !== f.rel) { secret.push(f); continue; }
        if (f.size > FILE_MAX || total + f.size > FILES_MAX) { big.push(f); continue; }
        // 只读这一次：查的和写进同步目录的是同一份
        const buf = fs.readFileSync(f.file);
        let bad = true;   // 查不了的也不带
        try { bad = suspect(buf, !isImage(buf)); } catch (e) { console.error('查交回的文件失败', id, e.message); }
        if (bad) { secret.push(f); continue; }
        if (buf.length > FILE_MAX || total + buf.length > FILES_MAX) { big.push(f); continue; }
        const to = path.join(dest, f.rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to + '.tmp', buf);
        fs.renameSync(to + '.tmp', to);
        total += buf.length;
      }
      const lines = secret.map(f => clean(`${f.rel} 没带：像是含密钥，在 ${deviceName(d, deps.me())} 的 ${f.file}`));
      // 太大的不进同步仓库，走局域网直接传过去（main.js sendBig；那台是旧版、没登记过就还是只写在哪）
      const job = read(d, id), sent = [];
      if (big.length && job && !job.unknown && job.from.device !== deps.me()) for (const f of [...big]) {
        const at = deps.sendBig?.({ file: f.file, to: job.from.device, name: `${id}/${f.rel.replace(/\//g, '_')}` });
        if (at) { sent.push(`- ${at}（${sizeText(f.size)}）`); big.splice(big.indexOf(f), 1); }
      }
      if (sent.length) lines.push('这几个文件大，正从局域网直接传到你这台，还没有就等一两分钟再看（两台都要开着）：', ...sent);
      if (big.length) lines.push(`这几个文件太大没带回来（单个 5MB、合计 20MB 以内才带），在 ${deviceName(d, deps.me())} 这台电脑上：`, ...big.map(f => `- ${f.file}（${(f.size / 1048576).toFixed(1)} MB）`));
      if (odd) lines.push(`有 ${odd} 个没带：不是普通文件（链接之类），或者名字是 .git* / *.tmp。`);
      return lines.length ? `\n${lines.join('\n')}\n` : '';
    } catch (e) {
      console.error('拷交回的文件失败', id, e.message);
      return `\n（交回的文件没拷成：${e.message}。原件在 ${deviceName(d, deps.me())} 的 ${src}）\n`;
    }
  }

  /** task_status 用；不是单号或没这张单返回 null */
  function view(id) {
    const d = dir(), job = read(d, String(id));
    if (!job || job.unknown) return null;
    const status = statusOf(d, job.id), s = readState(d, job.id);
    const v = { id: job.id, bot: job.to.name, device: deviceName(d, job.to.device), title: firstLineOf(job.task).slice(0, 30), status, startedAt: job.createdAt, work: job.work.id, from: job.from.name, ...(job.resumes ? { resumes: job.resumes } : {}) };
    if (s?.at) v.updatedAt = s.at;
    const ask = !isFinal(d, job.id) && askOf(s);
    if (ask) Object.assign(v, { question: ask.question, options: ask.options, needsUser: !!ask.access });
    if (!isFinal(d, job.id) && stopAt(job.id)) v.stopping = true;
    const says = saysOf(job.id);
    if (says.length) v.says = says;
    if (isFinal(d, job.id)) { const text = closedText(d, job.id) || readResult(d, job.id); if (text) v.text = text; if (s?.usage) v.usage = s.usage; }
    return v;
  }

  // ---- 执行台
  const runOf = (job, runId) => {
    try { return store.getRun(store.get(dir(), job.to.bot), runId); } catch { return null; }
  };

  /** 写终态：result.md → steps.json → state.json 最后，整个作为一步排进同步的链 */
  async function finish(job, state, text, { runId, run, bot } = {}) {
    await deps.serialize(() => {
      const d = dir();
      if (FINAL.has(readState(d, job.id)?.state)) return;
      writeFile(path.join(jobDir(d, job.id), 'result.md'), redact(String(text || '') + '\n' + (job.unknown ? '' : collect(job.id))));
      if (run?.sessionFile) {
        try { writeJson(path.join(jobDir(d, job.id), 'steps.json'), redact(deps.steps(bot || store.get(d, job.to.bot), run))); }   // 落 lost 时调用方手里没有 bot
        catch (e) { console.error('整理过程步骤失败', job.id, e.message); }
      }
      writeState(d, job.id, { state, runId: runId || null, usage: run?.usage || null });
    });
    kick();
  }

  const finishRun = (job, run) => {
    let bot = null;
    try { bot = store.get(dir(), job.to.bot); } catch { /* bot 删了：没有步骤，结果照交 */ }
    if (run.status !== 'done' && !run.interrupted && cancelled(dir(), job.id)) return finish(job, 'stopped', STOPPED_TEXT, { runId: run.id, run, bot });
    return finish(job, run.status === 'done' ? 'done' : 'failed', run.text || (run.status === 'done' ? '做完了，没有留话' : '出错了'), { runId: run.id, run, bot });
  };

  /** 停在问题上的运行收掉：这台的收件箱里不再挂着 */
  function closeRun(job, run, text) {
    try {
      const bot = store.get(dir(), job.to.bot);
      delete run.resume;
      Object.assign(run, { status: 'failed', text, question: null, options: [], access: null, seen: true, updatedAt: new Date().toISOString() });
      store.saveRun(bot, run);
      deps.changed(bot.id);
    } catch (e) { console.error('收掉问题失败', job.id, e.message); }
  }

  /** 问题抄进 state.json 交给发起台。文件留在 jobs-out，等做完再拷 */
  async function publishAsk(job, run) {
    await deps.serialize(() => {
      const d = dir();
      if (FINAL.has(readState(d, job.id)?.state)) return;
      // access 不脱敏：它是用户要批的那个路径，显示的必须就是真会放行的那个
      writeState(d, job.id, { state: 'ask', runId: run.id, ask: { n: run.jobAsk, question: redact(String(run.question || '')), options: redact(run.options || []), access: run.access || null }, usage: run.usage || null });
    });
    kick();
  }

  /** 这一段跑完（或停下来问了）之后写什么 */
  async function ended(job, run) {
    if (run.status !== 'ask') return finishRun(job, run);
    if (!cancelled(dir(), job.id)) return publishAsk(job, run);
    closeRun(job, run, '被停下了');
    return finish(job, 'stopped', STOPPED_TEXT, { runId: run.id, run });
  }

  const wrote = new Map();   // 单号 → 这个进程上次写它 state.json 的时刻：心跳和进展的间隔从这里算

  function track(job, runId, p) {
    deps.serialize(() => {
      if (FINAL.has(readState(dir(), job.id)?.state)) return;
      writeState(dir(), job.id, { state: 'running', runId, beat: true });
      wrote.set(job.id, Date.now());
    }).then(kick, e => console.error('写 running 失败', job.id, e.message));
    Promise.resolve(p)
      .then(done => ended(job, done), e => finish(job, 'failed', `出错了：${e.message || e}`, { runId }))
      // 结果没写成：运行记录还在，下一轮按「跑完了没写结果」补
      .catch(e => console.error('写交回失败', job.id, e.message))
      .finally(() => { inflight.delete(job.id); wrote.delete(job.id); });
  }

  /**
   * 这台领着或跑着的单：state.json 里带上最近几条进展，并当心跳。
   * 进展变了隔 progressMs 才写（第一次有进展不用等），什么都没变隔 beatMs 写一次；写之前在同步链里重读，已经不是那个状态就不写。
   */
  async function beat(job) {
    const d = dir(), s = readState(d, job.id);
    if (!beating(s) || cancelled(d, job.id)) return;
    const mine = seenAll()[job.id];
    const own = s.state === 'running' ? inflight.has(job.id) : mine?.phase === 'claim' && mine.boot === boot && mine.runId === s.runId;
    if (!own) return;
    if (!wrote.has(job.id)) wrote.set(job.id, Date.now());
    let progress = Array.isArray(s.progress) ? s.progress : [];
    const run = s.state === 'running' && s.runId ? runOf(job, s.runId) : null;
    if (run?.sessionFile) {
      try {
        const now = progressOf(deps.progress(store.get(d, job.to.bot), run));
        if (now.length) progress = now;
      } catch (e) { complain('noprogress:' + job.id, '整理进展失败', job.id, e.message); }
    }
    const changed = JSON.stringify(progress) !== JSON.stringify(s.progress || []);
    const gap = Date.now() - wrote.get(job.id);
    if (!(changed && (!s.progress || gap >= times.progressMs)) && gap < times.beatMs) return;
    let written = false;
    await deps.serialize(() => {
      const cur = readState(d, job.id);
      if (!beating(cur) || cur.state !== s.state || cur.runId !== s.runId || cur.seq !== s.seq || cancelled(d, job.id)) return;
      writeState(d, job.id, { state: s.state, runId: s.runId, beat: true, ...(progress.length ? { progress } : {}) });
      wrote.set(job.id, Date.now());
      written = true;
    });
    if (written) kick();
  }

  /** 发起台插的话里这台还没交给 bot 的 */
  const newSays = job => { const said = seenAll()[job.id]?.said || []; return ctlOf(dir(), job.id).filter(c => c.kind === 'say' && !said.includes(c.id)).map(({ id, text, who }) => ({ id, text, who: who || job.from.name })); };
  /** 交给 bot 了：本机记一笔不重送，也告诉发起台 */
  function tookSays(job, says) {
    if (!says.length) return;
    const was = seenAll()[job.id] || {}, said = [...(was.said || []), ...says.map(s => s.id)];
    setSeen(job.id, { ...was, said });
    writeJson(path.join(jobDir(dir(), job.id), 'heard.json'), said);
  }
  async function passSays(job) {
    const runId = seenAll()[job.id]?.runId, got = [];
    if (runId) for (const s of newSays(job)) { try { await deps.say(runId, s); got.push(s); } catch { break; } }   // 刚好收尾：没送到就不记
    tookSays(job, got);
    if (got.length) kick();
  }

  /** 答案到了（或用户就在这台上答了）：接着那次运行跑 */
  function resume(job, bot, run, ans) {
    const says = newSays(job);
    if (says.length) { run.says = [...(run.says || []), ...says]; tookSays(job, says); }
    setSeen(job.id, { runId: run.id, boot, phase: 'run' });
    inflight.add(job.id);
    let p;
    try { p = deps.resumeRun(bot, run, ans); }   // execRun 一进去就同步把运行记成 running：答案只送这一次
    catch (e) { closeRun(job, run, `答案到了但没能接着做：${e.message}`); p = Promise.reject(e); }
    track(job, run.id, p);
  }

  /** 用户就坐在执行台前，在这台的收件箱里答 */
  function answerHere(run, text) {
    const d = dir(), job = read(d, run.job);
    if (!job || job.unknown || job.to.device !== deps.me() || isFinal(d, job.id) || cancelled(d, job.id)) throw new Error('这张单已经结束或被停下了');
    if (inflight.has(job.id)) throw new Error('这个 bot 正在跑别的，等它跑完');
    const r = ready(job, true);
    if (!r) throw new Error('这个 bot 或它的目录正在忙，等它跑完');
    if (r.fail) throw new Error(r.fail);
    resume(job, r.bot, run, { text, allowFolder: !!run.access && text === '允许这个文件夹' });
  }

  /** 在执行台上直接停一次停在问题上的运行 */
  async function stopHere(run) {
    const job = read(dir(), run.job);
    if (!job || job.unknown) throw new Error(`没有这张单：${run.job}`);
    closeRun(job, run, '被停下了');
    await finish(job, 'stopped', STOPPED_TEXT, { runId: run.id, run });
  }

  /** 这张单现在能不能开跑：{ bot } 能；{ fail } 永远跑不了；null 过会儿再看。going：开过头的，停用了也让它做完 */
  function ready(job, going) {
    let bot;
    try { bot = store.get(dir(), job.to.bot); } catch { return { fail: `${job.to.name} 这个 bot 已删，没跑` }; }
    if (!bot.here) return { fail: `${bot.name} 改绑到 ${bot.deviceName}，没跑` };
    if (bot.paused && !going) return { fail: `${bot.name} 停用了，没跑。换个人，或者让用户在团队页打开它` };
    if (!deps.canRun(bot)) return { fail: `那台电脑跑不了 ${bot.name} 用的模型 ${bot.model}，没跑。在那台上登录或填 key，或者给它换个模型再派` };
    if (deps.active.has(bot.id) || deps.repoBusy?.(bot, job.work?.project)) return null;   // 同一个项目的代码，一台上一次只让一个程序动
    for (const e of deps.running.values()) if (e.bot?.workdir && !(bot.hand && e.bot.id === bot.id) && overlaps(e.bot.workdir, bot.workdir)) return null;
    return { bot };
  }

  function start(job, bot, runId, got) {
    let work = null;
    try { projects.find(dir(), job.work.id); work = { ...job.work }; } catch { /* 事在这台找不到：照跑，结果走 result.md */ }
    const run = {
      id: runId, job: job.id, ...(job.via ? { via: job.via } : { from: job.from.name }), depth: job.depth,
      ...(work ? { work } : {}), ...(job.said ? { said: job.said } : {}), scheduleId: null,
      title: `来自${job.from.name}：${redact(job.task).split('\n')[0].slice(0, 30)}`,
      startedAt: new Date().toISOString(), sessionFile: null, seen: true, ...got,
    };
    setSeen(job.id, { runId, boot, phase: 'run' });
    const says = newSays(job);   // 还没开跑就补的话：跟着任务一起给
    if (says.length) { run.says = says; tookSays(job, says); }
    inflight.add(job.id);
    track(job, runId, deps.execRun(bot, run, promptFor(job, outDir(job.id), canAsk(job.id)), { fresh: !got }));   // execRun 一进去就同步占住 bot、存运行记录
  }

  /**
   * 发起台说别做了（ctl/stop 或 closed.json）。返回 true = 这一轮处理完了；
   * false = 这次运行已经有结局或已经丢了，走补结果 / 落 lost 的老路。
   */
  async function halt(job) {
    const d = dir(), s = readState(d, job.id);
    if (FINAL.has(s?.state)) return true;
    const mine = seenAll()[job.id], runId = mine?.runId || s?.runId;
    if (inflight.has(job.id)) { if (runId) deps.stopRun(runId); return true; }   // 在跑：停掉，收尾时写 stopped
    const run = runId ? runOf(job, runId) : null;
    if (run?.status === 'ask' || run?.resume?.pending) {
      closeRun(job, run, '被停下了');
      await finish(job, 'stopped', STOPPED_TEXT, { runId, run });
      return true;
    }
    if (run || mine?.phase === 'run' || ['running', 'ask', 'unreadable'].includes(s?.state)) return false;
    await finish(job, 'stopped', '被停下了，没开跑。', { runId });
    return true;
  }

  async function work(job, synced) {
    const d = dir();
    // 停和撤回要排在「正在跑」「已是终态」两个早退之前：撤回写的 closed.json 到的时候这台可能刚开跑
    if (!job.unknown && cancelled(d, job.id) && await halt(job)) return;
    if (inflight.has(job.id) && !job.unknown) await passSays(job);
    if (inflight.has(job.id) || FINAL.has(readState(d, job.id)?.state) || (job.unknown && isFinal(d, job.id))) return;
    if (job.unknown) {
      if (synced) await finish(job, 'failed', `这张单是更新版本的 Mass 派的（v${job.v}），这台还不认识，没跑。先把这台的 Mass 更新了再派`);
      return;
    }
    const s = readState(d, job.id), mine = seenAll()[job.id];
    if (!s && mine?.phase !== 'run') {
      // 没领过（或上次只记了要领、state 还没落盘，什么都没跑）
      if (!synced) return;
      const r = ready(job);
      if (!r) return;
      if (r.fail) return finish(job, 'failed', r.fail);
      const runId = newId();
      setSeen(job.id, { runId, boot, phase: 'claim' });
      await deps.serialize(() => { writeState(d, job.id, { state: 'claimed', runId, beat: true }); wrote.set(job.id, Date.now()); });
      try { await deps.sync(); } catch { return; }   // 没推上去就不开跑，下轮再推
      if (readState(d, job.id)?.runId !== runId) return;   // 拉下来的 state 不是这次领的
      return startClaimed(job, runId);
    }
    // 领了、这次启动还没开跑：刚才没推上去或 bot 正忙。这一轮开头的同步成功 = claimed 已经推上去了
    if (s?.state === 'claimed' && mine?.phase === 'claim' && mine.boot === boot && mine.runId === s.runId) {
      if (synced) startClaimed(job, mine.runId);
      return;
    }
    // 剩下的都是「开跑过，或者上次启动时领的」：运行有结局就补写结果，没有就是丢了，不重跑
    const runId = mine?.runId || s?.runId;
    const run = runId ? runOf(job, runId) : null;
    if (run && (run.status === 'done' || run.status === 'failed') && !run.interrupted) return finishRun(job, run);
    if (run?.status === 'running' && (deps.active.is ? deps.active.is(job.to.bot, runId) : deps.active.get(job.to.bot) === runId)) return;
    // 重启打断的、能接着做的：bot 空出来就从断的地方接上。刚开机时模型可能还没认出来，先等几分钟再当跑不了
    if (run?.status === 'running' && run.resume?.pending) {
      const r = ready(job, true);
      if (!r || (r.fail && Date.now() - run.resume.at < RESUME_WAIT_MS)) return;
      if (r.fail) { closeRun(job, run, r.fail); return finish(job, 'failed', `Mass 重启打断了，没能接着做：${r.fail}`, { runId, run }); }
      return resume(job, r.bot, run, { restart: true });
    }
    // 停在问题上，重启过也一样：等答案。答案只认这一问的；bot 或目录忙就留到下一轮
    if (run?.status === 'ask') {
      if (s?.state !== 'ask' || s.ask?.n !== run.jobAsk) return publishAsk(job, run);
      const ans = answerFor(d, job.id, run.jobAsk);
      if (!ans) return;
      const r = ready(job, true);
      if (!r) return;
      if (r.fail) { closeRun(job, run, r.fail); return finish(job, 'failed', `问过用户、答案也到了，但没能接着做：${r.fail}`, { runId, run }); }
      return resume(job, r.bot, run, ans);
    }
    return finish(job, 'lost', LOST_TEXT, { runId, run });
  }

  function startClaimed(job, runId) {
    if (cancelled(dir(), job.id)) return finish(job, 'stopped', '被停下了，没开跑。', { runId });
    const r = ready(job);
    if (!r) return;
    if (r.fail) return finish(job, 'failed', r.fail);
    let got = null;
    if (job.resumes) try {   // 接不上就交回原因，不新开一段
      const was = read(dir(), job.resumes);
      if (!was || was.unknown || was.to.device !== deps.me() || was.to.bot !== job.to.bot) throw new Error(`那次（${job.resumes}）不是「${job.to.name}」在这台做的，接不上`);
      got = deps.takeUp(r.bot, prevRun(was).run, was.id, job.work.project);
    } catch (e) { return finish(job, 'failed', e.message); }
    start(job, r.bot, runId, got);
  }

  async function once() {
    let all = list(dir());
    if (!all.length) return;
    const me = deps.me();
    let synced = false;
    if (deps.syncOn() && all.some(j => quick(j, me))) {
      try { await deps.sync(); synced = true; } catch { /* 断网：只做不用推就能做的 */ }
      all = list(dir());
    }
    for (const job of all) {
      try {
        if (job.to.device === me) { if (!job.unknown) await beat(job); await work(job, synced); }
        if (!job.unknown && job.from.device === me) {
          if (!isFinal(dir(), job.id)) {
            observe(job);
            remind(job);
            const ask = askOf(readState(dir(), job.id)); if (ask) logAsk(job, ask);
          }
          else {
            if (!reported.has(job.id)) report(job);
            noteLate(job);
          }
        }
      } catch (e) { complain(`${job.id}:${e.message}`, '处理跨设备的单出错', job.id, e.message); }
    }
  }

  /**
   * 这张单值不值得现在就去同步、15 秒看一次。停在问题上没人答的（可能问一整晚）、
   * 点了停两分钟那台还没回话的都不值得：跟着每分钟那次同步走就行。
   */
  function quick(job, me) {
    const d = dir();
    if (job.unknown) return job.to.device === me && !isFinal(d, job.id);
    const s = readState(d, job.id);
    if (FINAL.has(s?.state)) return false;
    const ask = askOf(s), idle = ask && !answerFor(d, job.id, ask.n);
    if (job.to.device === me) return !idle || cancelled(d, job.id);
    if (job.from.device !== me || closedOf(d, job.id)) return false;
    const t = stopAt(job.id);
    return t ? Date.now() - t < times.abandonMs : !idle;
  }

  let polling = null, again = false;
  /** 看一遍队列。同时只跑一遍；跑着的时候又来叫，跑完再看一遍 */
  function poll() {
    if (polling) { again = true; return polling; }
    polling = (async () => {
      try { do { again = false; await once(); } while (again); pump(); }
      finally { polling = null; }
    })();
    return polling;
  }

  /** 15 秒定时器用：有跟这台有关、还没结束的单才值得去同步 */
  function hasOpen() {
    const me = deps.me();
    return list(dir()).some(j => quick(j, me));
  }

  return {
    dispatch, dispatchFromBot, prev, view, poll, hasOpen,
    pump, settle, withReply, recover, holdInterrupted, stopWaiting, runAccess,
    owes, stopJob, abandon, actionOf, openJobs, questions, userResults, backs, told, seeResult, answer, say, stopOwed, answerHere, stopHere, canAsk, trace, times,
    waitingFor: workId => waitingFor(dir(), deps.me(), workId),
    idle: () => !inflight.size,
  };
}

module.exports = { SECRET_NAME, make, read, list, readState, writeState, readResult, statusOf, isFinal, create, addCtl, ctlOf, askText, afterText, okJobId, withoutTemplate, V, CAP, ABANDON_MS, TIMES };
