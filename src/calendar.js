// 日历：排期（发布、截止、要办的事）放在一张月历上，再带上已经发出去的帖子和 bot 的定时。
// 数据目录/calendar.json：[{ id, title, kind, date, time, at, project, work, platform, note, done, by, held, createdAt, updatedAt }]，同步时按 id 合并。
// 有钟点的存 at（绝对时间），看的时候按所在地换算；没钟点的只有 date。offset 都是「所在地比 UTC 快几秒」，和顶栏的钟一致。
// by = 谁排的（你 / bot 名 / 外部 agent 名）；held = 用户动过，bot 不能再改。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');
const projects = require('./projects');
const { redact } = require('./redact');

const KINDS = ['发布', '截止', '事'];
const file = dir => path.join(dir, 'calendar.json');
const pad = n => String(n).padStart(2, '0');

function read(dir) {
  let v;
  try { v = JSON.parse(fs.readFileSync(file(dir), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error('日历文件读不出来，先别改：' + e.message); }   // 读坏了当成空的再写回去，就全没了
  if (!Array.isArray(v)) throw new Error('日历文件不对，先别改');
  return v;
}
function write(dir, list) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(dir) + '.tmp', JSON.stringify(list, null, 2));
  fs.renameSync(file(dir) + '.tmp', file(dir));
}

/** 绝对时间 → 所在地的 { date, time } */
function local(ms, offset) {
  const d = new Date(ms + offset * 1000);
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
function cleanDate(v) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v || '').trim());
  const t = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!t || t.getUTCMonth() !== +m[2] - 1 || t.getUTCDate() !== +m[3]) throw new Error('日期要写成 2026-12-24 这样');
  return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
}
function cleanTime(v) {
  const s = String(v || '').trim().replace('：', ':');
  if (!s) return '';
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s);
  if (!m || +m[1] > 23 || +(m[2] || 0) > 59) throw new Error('时间要写成 20:00 这样，没有就空着');
  return `${pad(m[1])}:${m[2] || '00'}`;
}
const toAt = (date, time, offset) => new Date(Date.parse(`${date}T${time}:00Z`) - offset * 1000).toISOString();
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/** 存一条：带 id 就只改给了的几项。who 是谁在改；bot = true 时不许动用户排的、用户动过的 */
function save(dir, input, { who = '你', offset, bot = false, now = Date.now() }) {
  const list = read(dir), old = input.id ? list.find(x => x.id === input.id) : null;
  if (input.id && !old) throw new Error(`日历上没有这一条：${input.id}`);
  if (old && bot) guard(old);
  const was = old ? (old.at ? local(Date.parse(old.at), offset) : { date: old.date, time: '' }) : {};
  const pick = k => (input[k] !== undefined ? input[k] : old?.[k]);
  const title = redact(String(pick('title') || '')).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!title) throw new Error('要写是什么事');
  const kind = pick('kind') || '事';
  if (!KINDS.includes(kind)) throw new Error(`类别只有：${KINDS.join('、')}`);
  const date = cleanDate(input.date !== undefined ? input.date : was.date), time = cleanTime(input.time !== undefined ? input.time : was.time);
  let project = pick('project') || '', work = pick('work') || '';
  if (input.project) project = projects.getProject(dir, project).id;
  if (input.work) project = projects.find(dir, String(work)).project.id;
  else if (old?.work && input.project !== undefined && !projects.projects(dir).some(p => p.id === project && projects.works(dir, p.id).some(w => w.id === work))) work = '';   // 换到别的项目：原来那件事不跟着
  const at = time ? toAt(date, time, offset) : '';
  const moved = !!old && (old.at || '') !== at || (!!old && !at && old.date !== date);
  const stamp = new Date(now).toISOString();
  const e = {
    id: old?.id || now.toString(36) + crypto.randomBytes(3).toString('hex'), title, kind, date, time, at, project, work,
    platform: String(pick('platform') || '').trim().slice(0, 20), note: redact(String(pick('note') || '')).trim().slice(0, 1000),
    done: input.done !== undefined ? !!input.done : !!old?.done, by: old?.by || who, held: !bot && who === '你' && !!old || !!old?.held,
    createdAt: old?.createdAt || stamp, updatedAt: stamp,
  };
  if (old && ['title', 'kind', 'date', 'time', 'at', 'project', 'work', 'platform', 'note', 'done'].every(k => (old[k] ?? '') === e[k])) return { entry: old, moved: false };
  write(dir, old ? list.map(x => (x.id === e.id ? e : x)) : [...list, e]);
  return { entry: e, moved, was };
}
function guard(e) {
  if (e.by === '你' || e.held) throw new Error(`「${e.title}」是用户自己排的或改过的，你不能动；要改先问用户`);
}
function remove(dir, id, { bot = false } = {}) {
  const list = read(dir), e = list.find(x => x.id === id);
  if (!e) throw new Error(`日历上没有这一条：${id}`);
  if (bot) guard(e);
  write(dir, list.filter(x => x.id !== id));
  return e;
}

/** 一个定时在 [from, to] 这些日子里的几次。每小时的不展开。tz = 定时的几点是哪儿的钟，比 UTC 快几秒 */
function occurrences(s, from, to, { offset, tz }) {
  if (s.every === 'hour') return [];
  const out = [];
  for (let d = addDays(from, -1); d <= addDays(to, 1); d = addDays(d, 1)) {
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    if (s.every === 'weekday' && (wd === 0 || wd === 6)) continue;
    if (s.every === 'week' && wd !== s.day) continue;
    const at = Date.parse(toAt(d, s.at, tz));
    if (at < Date.parse(s.createdAt || 0)) continue;
    const l = local(at, offset);
    if (l.date >= from && l.date <= to) out.push(l);
  }
  return out;
}

/** 排好的条目，按时间排；state：done / late（过了还没办）/ open。发布条目看到那个平台的已发布记录就算办完 */
function entries(dir, { offset, now = Date.now() }) {
  const today = local(now, offset).date, all = projects.projects(dir), cache = new Map();
  const worksOf = id => { if (!cache.has(id)) cache.set(id, projects.works(dir, id)); return cache.get(id); };
  return read(dir).map(e => {
    const p = all.find(x => x.id === e.project || x.aliases?.includes(e.project)), w = p && e.work ? worksOf(p.id).find(x => x.id === e.work) : null;
    const post = w && e.kind === '发布' && e.platform ? postsOf(w).find(x => x.platform.toLowerCase() === e.platform.toLowerCase()) : null;
    const l = e.at ? local(Date.parse(e.at), offset) : { date: e.date, time: '' };
    const done = e.done || !!post, late = !done && (e.at ? Date.parse(e.at) <= now : l.date < today);
    return { ...e, ...l, projectName: p?.name || '', workTitle: w?.title || '', url: post?.url || '', done, state: done ? 'done' : late ? 'late' : 'open' };
  }).sort(byTime);
}
const byTime = (a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')) || String(a.id || '').localeCompare(String(b.id || ''));
const postsOf = w => (w.events || []).filter(x => x.kind === '动手' && x.ref?.url && x.ref?.platform).map(x => ({ platform: String(x.ref.platform), name: postName(x), url: String(x.ref.url), at: x.at }));
/** 叫什么：同一个平台一天能发两条（X 长文、X 短推），照记的那句写，别看着像重了 */
function postName(x) {
  const p = String(x.ref.platform), m = /^(.{1,14}?)\s*已发布/.exec(String(x.text || '').trim()), said = m && m[1].startsWith(p) ? m[1] : p;
  return said === 'X' && /x\.com\/[^/]+\/article\//.test(x.ref.url) ? 'X 长文' : said;
}

/** 月历要的全部东西。bots：[{ name, tz, schedules }] */
function view(dir, { from, to, offset, bots = [], now = Date.now() }) {
  from = cleanDate(from); to = cleanDate(to);
  if (Date.parse(to) - Date.parse(from) > 100 * 864e5) throw new Error('一次最多看三个月');
  const mine = entries(dir, { offset, now }), claimed = new Set(mine.filter(e => e.url).map(e => `${e.work}|${e.url}`));
  const posts = [];
  for (const p of projects.projects(dir)) for (const w of projects.works(dir, p.id)) {
    const seen = new Set();
    for (const x of postsOf(w)) {
      const l = local(Date.parse(x.at), offset);
      if (l.date < from || l.date > to || seen.has(x.url) || claimed.has(`${w.id}|${x.url}`)) continue;
      seen.add(x.url);
      posts.push({ ...l, title: w.title, platform: x.platform, name: x.name, url: x.url, project: p.id, projectName: p.name, work: w.id });
    }
  }
  const routine = bots.flatMap(b => b.schedules.flatMap(s => occurrences(s, from, to, { offset, tz: b.tz }).map(l => ({ ...l, bot: b.name, title: s.name || String(s.what).split('\n')[0].slice(0, 30) }))));
  return { ...local(now, offset), items: mine.filter(e => e.date >= from && e.date <= to), posts: posts.sort(byTime), routine: routine.sort(byTime), due: dueOf(mine, local(now, offset).date) };
}
/** 顶栏上的数：今天要办的和过了没办的 */
const dueOf = (list, today) => ({ late: list.filter(e => e.state === 'late').length, today: list.filter(e => e.state === 'open' && e.date === today).length });

/** 刚到点、还没提醒过的（关机错过两小时以上的不再弹，日历上会标出来） */
const ringing = (dir, { offset, now = Date.now(), told }) => entries(dir, { offset, now }).filter(e => e.at && e.state === 'late' && now - Date.parse(e.at) < 2 * 3600e3 && !told.has(`${e.id}@${e.at}`));

const zone = offset => (offset === 28800 ? '北京时间' : `UTC${offset < 0 ? '-' : '+'}${Math.abs(offset) / 3600}`);
const line = e => `${e.id}  ${e.date}${e.time ? ' ' + e.time : ''}  [${e.kind}${e.platform ? ' · ' + e.platform : ''}] ${e.title}${e.projectName ? `（${e.projectName}${e.work ? '，事 ' + e.work : ''}）` : ''}${e.state === 'done' ? '  已办' : e.state === 'late' ? '  过点了还没办' : ''}${e.by === '你' || e.held ? '  用户定的' : ''}${e.note ? '\n  ' + e.note : ''}`;

/** 给 bot 和外部 agent 的一个工具：action = list / add / edit / remove。bot = true 时守着用户定的不许动 */
function act(dir, a, { who, offset, bot, now = Date.now() }) {
  const action = a.action || 'list', z = `时间是${zone(offset)}`;
  if (action === 'list') {
    const today = local(now, offset).date, from = a.from ? cleanDate(a.from) : today, to = a.to ? cleanDate(a.to) : addDays(from, 30);
    const all = entries(dir, { offset, now }), list = all.filter(e => (e.date >= from && e.date <= to) || (!a.from && e.state === 'late')).filter(e => !a.work || e.work === a.work);
    return `今天 ${today}，${z}。\n${list.length ? list.map(line).join('\n') : `${from} 到 ${to} 没有排东西`}`;
  }
  const { id, title, kind, date, time, project, work, platform, note, done } = a, input = { title, kind, date, time, project, work, platform, note, done };
  for (const k of Object.keys(input)) if (input[k] === undefined || input[k] === null) delete input[k];
  if (action === 'remove') return `删了：${remove(dir, id, { bot }).title}`;
  if (action !== 'add' && action !== 'edit') throw new Error('action 只有 list / add / edit / remove');
  if (action === 'edit' && !id) throw new Error('edit 要带 id');
  const r = save(dir, action === 'edit' ? { ...input, id } : input, { who, offset, bot, now });
  return `${action === 'add' ? '排上了' : '改好了'}（${z}）：${line(entries(dir, { offset, now }).find(x => x.id === r.entry.id))}`;
}

const str = description => ({ type: 'string', description });
const TOOL = {
  name: 'calendar',
  description: 'Mass 的日历（用户看的排期表）：发布时间、截止、要办的事。排了发布、答应了哪天交，都记在这里，不要只写在备注里。date、time 用用户所在地的时间（list 的第一行会写是哪个时区）。用户自己排的、改过的，以他的为准。',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['list', 'add', 'edit', 'remove'] },
    id: str('edit / remove：哪一条'), from: str('list：从哪天，默认今天'), to: str('list：到哪天，默认往后 30 天'),
    title: str('是什么，十几个字'), kind: { type: 'string', enum: KINDS, description: '默认「事」' }, date: str('2026-12-24'), time: str('20:00；没有钟点就不填'),
    project: str('项目名'), work: str('挂在哪件事上（事的 id），带了就不用填 project；list 时只看这件事的'),
    platform: str('发布到哪，写法和已发布记录一样：小红书 / X / X 英文版 / 公众号……，发出去后会自动标成已办'), note: str('要交代的'), done: { type: 'boolean', description: 'edit：办完了' },
  } },
};

module.exports = { KINDS, TOOL, read, save, remove, view, entries, ringing, dueOf, act, local, zone, occurrences, addDays };
