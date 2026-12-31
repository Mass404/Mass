// 分工：活按种类自动选 AI（12-27 用户：球上只留助理，别的 bot 停用）。用户只跟助理说话，助理派活时写明是哪一种，这里管每一种用哪个 AI、在哪台做。
// 一种活底下就是一个 bot 文件夹（bots/do-*，带 hand）：规矩、技能、记忆、权限、派到另一台都照旧用。
// 和 bot 不同的只有四处：不在名单里、不能单独说话、能同时做几件、在哪台做临时定（谁跑得了、谁有那个项目）。
// 不训练、不另外花一次 AI 去猜：种类由派活的一方写，固定流程按 line 找。
const fs = require('./fsturn');
const path = require('path');
const posts = require('./posts');
const interns = require('./interns');

// ico：图标字体里的编号。line：对上 posts.js 的哪一行（带那一行的资料和记忆，固定流程也按它找）；what：给助理和用户看的一句
const KINDS = [
  { id: 'do-text', name: '写文字', ico: 0xE70F, label: '主笔', line: 'editorial-writer', what: '给读者、玩家看的字：稿子、短帖、标题、商店文案、更新公告、翻译' },
  { id: 'do-draw', name: '画图', ico: 0xE790, label: '美术', line: 'art-artist', what: '画图、改图、图标、封面、线稿上色' },
  { id: 'do-video', name: '做视频', ico: 0xE714, label: '视频', line: 'editorial-video', keep: true, what: '剪视频、配音；一条现成的视频要发，把各平台的封面和字备齐' },   // keep：旧 bot 绑在哪台就还在哪台做（有的电脑不能渲染）
  { id: 'do-code', name: '难的程序', ico: 0xE943, label: '主程', line: 'code-lead', what: 'Mass 自己和工具的代码、查不出原因的问题、发版' },
  { id: 'do-fix', name: '简单的程序', ico: 0xE90F, label: '程序', line: 'code-coder', what: '改一两处、跑测试、改数值再导出' },
  { id: 'do-dress', name: '配图排版', ico: 0xE8B9, label: '编辑', line: 'editorial-editor', what: '给写好的稿子找图、放图、排成各平台的版本' },
  { id: 'do-release', name: '发行', ico: 0xE789, label: '发行', line: 'publishing-release', what: '游戏节、主播和媒体、商店页、激活码、同类游戏、销量' },
  { id: 'do-misc', name: '零活', ico: 0xE8FD, label: '', line: '', what: '查资料、比较方案、整理文件、装软件，别的都算这一种' },
  // 12-30 用户：「现在mass缺一个codex写代码做项目的bot」。ai：建的时候别的 bot 有用这一家的就用它的模型
  { id: 'do-build', name: '做项目', ico: 0xE7FC, label: '开发', line: 'code-coder', ai: 'codex', effort: 'high', what: '在游戏、网站这些项目里写代码：新功能、玩法、界面，要动好几处的改动',
    rules: ['先读项目里的 AGENTS.md、CLAUDE.md，照它做。', '开工先看有哪些没提交的改动，不是这件活的不碰。', '不提交、不推送、不发版，用户点了名才做。', '做完跑项目自己的测试，写清改了哪些文件、怎么验证的、什么没验证。', '不输入、不保存任何密码；要登录就交给用户。', '回答简短，用中文。'] },
];
const MISC = { rules: ['不输入、不保存任何密码；要登录就交给用户。', '用中文。'], skills: ['research', 'compare-options', 'find-library', 'install-software', 'free-disk'] };
const CAP = 3;   // 同一种活一台电脑上同时最多做几件
const isHand = id => /^do-[a-z]+$/.test(String(id || ''));
const kindOf = id => KINDS.find(k => k.id === id) || null;

const J = (f, none) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return none; } };
const W = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const readAll = root => (fs.existsSync(root) ? fs.readdirSync(root) : []).map(id => J(path.join(root, id, 'bot.json'), null)).filter(b => b?.id).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

/**
 * 有助理、还没有分工的：把分工建出来，返回建了几种。move = 旧数据第一次搬：主管改名助理，做那一行的 bot 的模型、规矩、技能、记忆抄给那一种活，
 * 定时挂到助理名下，原来的 bot 全部停用（不删，团队页还能打开）。两台各搬一次，结果一样。
 */
function adopt(dataDir, { move = true } = {}) {
  const root = path.join(dataDir, 'bots'), all = readAll(root), lead = all.find(b => b.lead);
  if (!lead) return 0;
  const dir = id => path.join(root, id), have = new Set(all.map(b => b.id)), first = !all.some(b => b.hand);
  if (!fs.existsSync(path.join(dataDir, 'posts.json'))) move = false;   // 只有 0.4 以前的旧数据有这份岗位表；新装的不替人停用 bot
  const old = first && move ? all.filter(b => !b.lead && !b.hand) : [], src = k => k.line && old.find(b => !b.paused && !interns.isFree(b.model) && posts.lineOf(b.label)?.id === k.line);
  let made = 0;
  for (const [i, k] of KINDS.entries()) {
    if (have.has(k.id)) continue;
    const from = k.ai ? null : src(k), mate = k.ai && all.find(b => !b.paused && String(b.model).startsWith(`${k.ai}/`)), of = from || (mate ? { model: mate.model, effort: k.effort } : lead), words = skillWords(k);
    const raw = { id: k.id, name: k.name, label: k.label, rules: from ? from.rules || '' : (k.rules || MISC.rules).join('\n'), skills: from?.skills || words, workdir: '', allow: from?.allow || [], model: of.model, ...(of.effort ? { effort: of.effort } : {}), ...(from?.fallback ? { fallback: from.fallback } : {}), hand: true, createdAt: `2026-12-27T00:00:0${i}.000Z` };
    if (from && fs.existsSync(path.join(dir(from.id), 'at'))) for (const f of fs.readdirSync(path.join(dir(from.id), 'at'))) W(path.join(dir(k.id), 'at', f), J(path.join(dir(from.id), 'at', f), {}));
    fs.mkdirSync(path.join(dir(k.id), 'sessions'), { recursive: true });
    const at = k.keep && from ? J(path.join(dir(from.id), 'place.json'), null) : null;
    W(path.join(dir(k.id), 'place.json'), at?.device ? at : { device: '*', name: '每台电脑' });
    let memory = ''; try { memory = from ? fs.readFileSync(path.join(dir(from.id), 'MEMORY.md'), 'utf8') : ''; } catch { /* 没记过 */ }
    fs.writeFileSync(path.join(dir(k.id), 'MEMORY.md'), memory);
    if (from) try { fs.copyFileSync(path.join(dir(from.id), 'upkeep.json'), path.join(dir(k.id), 'upkeep.json')); } catch { /* 没整理过 */ }   // 整理过的带过来，免得每种再各整理一遍
    W(path.join(dir(k.id), 'bot.json'), raw);   // 最后写这个：写了才算建好
    made++;
  }
  if (!first || !move) return made;
  if (lead.name === '主管') W(path.join(dir(lead.id), 'bot.json'), { ...lead, name: '助理' });
  const plan = path.join(dir(lead.id), 'schedules.json'), mine = J(plan, []);
  for (const b of old) {
    const f = path.join(dir(b.id), 'schedules.json'), list = J(f, []), kind = KINDS.find(k => k.line && k.line === posts.lineOf(b.label)?.id), at = J(path.join(dir(b.id), 'place.json'), null)?.device;
    if (Array.isArray(list) && list.length && kind && !interns.isFree(b.model)) {
      mine.push(...list.filter(s => !mine.some(m => m.id === s.id)).map(s => ({ ...s, do: kind.id, ...(at && at !== '*' ? { device: at } : {}) })));
      W(f, []);
    }
    if (!b.paused) W(path.join(dir(b.id), 'bot.json'), { ...b, paused: true });
  }
  if (mine.length) W(plan, mine);
  return made;
}
/** 没有旧 bot 可抄的：按职业表给几个常用的技能 */
function skillWords(k) {
  const job = { 'do-text': 'writer', 'do-draw': 'artist', 'do-video': 'video', 'do-code': 'coder', 'do-fix': 'coder', 'do-build': 'coder', 'do-dress': 'editor', 'do-release': 'publisher' }[k.id];
  return job ? require('./skills-seed').JOBS.find(j => j.id === job)?.gear || [] : MISC.skills;
}

/**
 * 按名字找接活的。认分工的名字、bot 的名字；停用的 bot 换成做它那一行的分工（旧的事、外面的 agent 还写着老名字）；「主管」就是助理。
 * list = store.list() 的样子
 */
function find(list, name) {
  const n = String(name || '').trim(), hit = list.find(b => b.name === n && !b.paused);
  if (hit || !n) return hit || null;
  const off = list.find(b => b.name === n), line = off ? off.post?.id : posts.lineOf(n)?.id;
  return (line && list.find(b => b.hand && !b.paused && b.post?.id === line)) || off || (/^(主管|助理)$/.test(n) && list.find(b => b.lead)) || null;
}

/**
 * 这一件在哪台做、用哪个：先要主模型，再要候补；要动项目文件的先挑有那个项目的电脑。同样能做就回这件事上次做的那台，再是本机，再是别台。
 * only：固定在哪台做（团队页里定的），那台没开着也派过去等它开。devices：[{ id, name, on 开着, up 新版, models: [] }]；has(设备编号) 那台有没有这个项目的文件夹，不要文件夹的活不给；spent(模型, 设备编号) 额度用完了
 * 返回 { device, name, here, model } 或 null（哪台都跑不了）
 */
function where({ bot, me, devices, only = '', has = null, last = '', spent = () => false }) {
  const models = [bot.model, bot.fallback].filter(Boolean), on = devices.filter(d => (only ? d.id === only && (d.up || d.id === me) : d.on || d.id === me));
  for (const need of has ? [true, false] : [false]) for (const model of models) {
    const can = on.filter(d => d.models.includes(model) && !spent(model, d.id) && (!need || has(d.id)));
    const hit = can.find(d => d.id === last) || can.find(d => d.id === me) || can[0];
    if (hit) return { device: hit.id, name: hit.name, here: hit.id === me, model };
  }
  return null;
}

/**
 * 点名在哪台做（12-31 用户：「不能用masspc的deepseek？」）：{ model, note } 或 { why }。先要主模型，跑不了、额度用完才用配好的候补（note 写明）；不换电脑
 * d 是 devices 里的一台，seen 最后报到的时间；only、spent 同 where；nameOf(模型) 给人看的名字
 */
function reach({ bot, me, d, only = '', onlyName = '', spent = () => false, nameOf = m => m }) {
  if (only && only !== d.id) return { why: `「${bot.name}」固定在 ${onlyName || only} 做，不能派到 ${d.name}` };
  if (d.id !== me && !d.up) return { why: `${d.name} 的 Mass 太旧，先更新` };
  if (d.id !== me && !d.on) return { why: `${d.name} 现在没开着 Mass${d.seen ? `（上次报到 ${d.seen}）` : ''}` };
  const cant = m => (!d.models.includes(m) ? `${d.name} 跑不了 ${nameOf(m)}（那台没登录、没填 key，或者没有这个模型）` : spent(m) ? `${nameOf(m)} 的额度用完了` : ''), why = cant(bot.model);
  if (!why) return { model: bot.model, note: '' };
  return bot.fallback && !cant(bot.fallback) ? { model: bot.fallback, note: `${why}，由候补 ${nameOf(bot.fallback)} 做` } : { why };
}
/** 按名字或编号找电脑；大小写不管 */
function pickDevice(devices, want) {
  const w = String(want).trim().toLowerCase(), d = devices.find(x => x.id.toLowerCase() === w) || devices.find(x => String(x.name).toLowerCase() === w);
  if (!d) throw new Error(`没有叫「${String(want).trim()}」的电脑，现在有：${devices.map(x => x.name).join('、')}`);
  return d;
}

/** 谁手上有活：平常的 bot 一次一件，分工能同时几件。has = 接不了新的了。样子和 Map 差不多，用的地方不用改 */
function desk() {
  const m = new Map(), of = id => m.get(id) || [];
  return {
    has: id => of(id).length >= (isHand(id) ? CAP : 1), any: id => of(id).length > 0, get: id => of(id).at(-1), is: (id, run) => of(id).includes(run),
    set(id, run) { if (!of(id).includes(run)) m.set(id, [...of(id), run]); return this; },
    delete(id, run) { const l = run === undefined ? [] : of(id).filter(x => x !== run); if (l.length) m.set(id, l); else m.delete(id); return true; },
    get size() { let n = 0; for (const l of m.values()) n += l.length; return n; },
  };
}

/** 给助理看的分工表。aiOf(bot) 现在用哪个 AI 的短名字，没有就是用不了 */
const table = (list, aiOf) => list.filter(b => b.hand && !b.paused).map(b => `- ${b.name}：${kindOf(b.id)?.what || b.label}（${aiOf(b) || '现在哪台电脑都跑不了'}）`).join('\n');

const span = ms => { const m = Math.round(ms / 60e3); return m < 1 ? '不到一分钟' : m < 90 ? `${m} 分钟` : `${Math.round(m / 60)} 小时`; };
/** 后台的活有结果了，带给助理的那段话（只给它看，界面上不显示） */
function backText(items) {
  return ['你派到后台的活有结果了，用户在对话里已经看得到每件的结果全文。',
    ...items.map(x => [`### ${x.title}`, `${[x.kind, x.model, x.ms > 0 && `用了 ${span(x.ms)}`, x.work && `事 ${x.work}`].filter(Boolean).join('，')}。${x.status === 'done' ? '做完了' : '没做成'}`, ...(x.said ? [`用户当时说的：${x.said}`] : []), '', String(x.text || '（没写结果）').slice(0, 8000)].join('\n')),
    '对着用户要的看一遍：对就把事收掉（work_done），用一两句话告诉用户做成了什么、还要他做什么，结果原文不用再抄；不对就再派一次，写清哪里不对；没做成的说清为什么、打算怎么办。'].join('\n\n');
}

/** 界面上这一件写成什么：哪种活、哪个 AI */
const face = (id, name, model) => (isHand(id) ? { kind: name, ai: model || '' } : {});

module.exports = { face, KINDS, CAP, isHand, kindOf, adopt, find, where, reach, pickDevice, desk, table, backText };
