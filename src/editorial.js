// 编辑部的稿件（12-21 用户定）：主笔交稿 → 用户在稿件页审 → 编辑配图、填好发布页 → 用户亲手点发布。
// 稿件就是厂牌项目里一件「事」：主笔 work_log 提交一版正文，用户通过 / 打回都记在事上，发出去的链接是编辑记的「动手」。
// 文稿另存一份到 GitHub 的私有仓库 MassEditorial：只放文字（正文、状态、各平台链接），不放图片和视频。
// 仓库是从事里生成的存档：每次先对齐远端，再把这些稿件重写一遍，有变化才提交、推送。所以两台谁推都一样，不会冲突。
// 图片、视频在本机的素材目录（本机数据/editorial-media/<事>），用户点「这件事做完了」以后，两台各自清掉自己那份（sweep）。
const fs = require('./fsturn');
const path = require('path');
const { execFile } = require('child_process');
const projects = require('./projects');

const REPO = 'MassEditorial';

/** 自己的网站：放上去只是第一站，别的平台还没发，不算已发布 */
const SITE = '网站';
/** 一件事是不是稿件：有提交过正文 */
const isPiece = w => (w.events || []).some(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action);

/** 稿件的现状：最新一版正文、谁交的、审到哪一步、发到了哪些平台 */
function pieceOf(w) {
  const subs = (w.events || []).filter(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action);
  const last = subs[subs.length - 1];
  const st = projects.pieceStatus(w);
  const links = [];
  for (const e of w.events || []) if (e.kind === '动手' && e.ref?.url && e.ref?.platform) {   // 记错了再记一次就改过来
    const platform = String(e.ref.platform), url = String(e.ref.url), had = links.find(l => l.platform === platform);
    if (had) had.url = url; else links.push({ platform, url });
  }
  const rejected = !st.approved && (w.events || []).slice((w.events || []).indexOf(last) + 1).some(e => e.who === '你' && e.kind === '返工');
  const cleaned = (w.events || []).some(e => e.who === '你' && e.ref?.cleaned);
  const stage = !last ? '' : links.some(l => l.platform !== SITE) ? '已发布' : st.approved ? '已通过' : rejected ? '打回了' : '待你审';
  // 用户自己改过标题、句子的那版记在「你」名下，打回时还是找写稿的人
  const writer = [...subs].reverse().find(e => e.who !== '你')?.who || '';
  return { text: last?.text || '', by: last?.who || '', writer, hash: last?.ref.hash || '', version: subs.length, at: last?.at || '', approved: st.approved, stage, links, unsure: st.unsure, cleaned };
}

/** 这件事现在等谁。记着的 waiting 只在派活、交回时改：助理派的活交回来记的是等助理，可是下一步轮到用户、稿子没审完，都是等用户
 * （12-28：黑话 #03 的结果看过一眼，整件就从「现在」里没了）。step：现在这一步的状态。返回 { waiting, piece }，piece 是要用户动的稿子到哪一步了 */
function waitsFor(w, step) {
  if (w.status === 'done' || w.stage === '搁置') return { waiting: '', piece: '' };
  if (['doing', 'ask'].includes(step)) return { waiting: w.waiting || '', piece: '' };
  const ev = w.events || [], stage = isPiece(w) ? pieceOf(w).stage : '';
  const mine = ev.findLastIndex(e => e.who === '你' && e.ref && 'approved' in e.ref), sent = ev.slice(mine + 1).some(e => e.kind === '派活');
  const piece = stage === '待你审' || (['已通过', '打回了'].includes(stage) && !sent) ? stage : '';
  // 只列了计划、谁都没动过手的，第一步写着「你」也不算轮到你（12-30：「都还没开始做」就弹了出来）
  const begun = ev.some(e => ['派活', '交回', '动手', '提交', '完成'].includes(e.kind) || (e.kind === '步骤' && e.ref?.op === 'ok'));
  return { waiting: piece || (step === 'you' && begun) ? '你' : w.waiting || '', piece };
}

// ---------------------------------------------------------------- 审稿桌（12-21 用户定）：换标题、按大纲改稿
// 改稿时没动到的小节由这里原样拼回去，不经过 AI；AI 交回来的也只收允许它动的那几节。
const HEAD = /^#{2,4}\s+(.+?)\s*$/;
/** 稿子拆成：标题 / 开头 / 一节一节。id 是在这一版里的位置（s0 是开头） */
function split(text) {
  const lines = String(text || '').replace(/\r/g, '').trim().split('\n');
  const title = /^#\s+/.test(lines[0] || '') ? lines.shift().replace(/^#\s+/, '').trim() : '';
  const secs = [{ id: 's0', h: '', mark: '', body: [] }];
  for (const l of lines) {
    const m = l.match(HEAD);
    if (m) secs.push({ id: `s${secs.length}`, h: m[1], mark: l.match(/^#+/)[0], body: [] });
    else secs[secs.length - 1].body.push(l);
  }
  return { title, secs: secs.map(s => ({ ...s, body: s.body.join('\n').trim() })).filter(s => s.h || s.body) };
}
const join = ({ title, secs }) => [title ? `# ${title}` : '', ...secs.flatMap(s => [s.h ? `${s.mark || '###'} ${s.h}` : '', s.body])].filter(Boolean).join('\n\n');
/** 回话里夹着的整篇稿子：「# 标题」起，到作者卡片或者资料出处为止。不是稿子回空的
 * （12-29：主笔把长文写在回话里、没按「提交」交，窗口里就换不了标题，也没有通过） */
function draftIn(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n'); let code = false, from = -1;
  for (const [i, l] of lines.entries()) { if (/^\s*(?:`{3,}|~{3,})/.test(l)) code = !code; else if (!code && /^#\s+\S/.test(l)) { from = i; break; } }
  if (from < 0) return '';
  let body = lines.slice(from); const card = body.findLastIndex(l => /^\s*\[(?:配图\d*\s*[：:]\s*)?作者卡片/.test(l)), tail = body.findIndex((l, i) => i && /^(?:#{1,6}\s*|\*\*)?(?:参考|资料|来源|出处|事实核对|核实)[^。，]{0,16}$/.test(l.trim()));
  if (card > 0) body = body.slice(0, card + 1); else if (tail > 0) body = body.slice(0, tail);
  body = body.map(l => l.replace(/^\s*\[作者卡片[^\]]*\]\s*$/, '[配图：作者卡片]'));   // 别处只认这一种写法
  const t = body.join('\n').replace(/(?:\n\s*(?:---+)?\s*)+$/, '').trim(), heads = body.filter(l => HEAD.test(l)).length;
  return heads >= 2 && t.replace(/\s/g, '').length >= 800 && t.length <= 8000 ? t : '';
}
/** 这次写的那篇：回话里说存进了素材文件夹哪个 .md，就以文件为准（补几处配图标记时，回话里没有全文），不然是回话里那篇 */
function draftOf(text, dir) {
  for (const [, f] of String(text || '').matchAll(/([A-Za-z]:[\\/][^\n`"<>|?*]+?\.md)(?![\w.])/g)) {
    const at = path.resolve(f), rel = path.relative(path.resolve(dir), at);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) try { const t = draftIn(fs.readFileSync(at, 'utf8')); if (t) return t; } catch { /* 文件没了、在另一台：看回话里的 */ }
  }
  return draftIn(text);
}
/** 用户换过标题，写稿的人拿旧标题又交一版：还用用户定的 */
function keepTitle(w, text) {
  const all = versionsOf(w), i = all.findLastIndex(v => v.who === '你' && v.why === '换标题'); if (i < 0) return text;
  const mine = split(all[i].text).title, t = split(text).title;
  return t !== mine && all.slice(0, i).some(v => split(v.text).title === t) ? withTitle(text, mine) : text;
}
/** 一篇只有一个标题，所有平台都用它，不为小红书另起（12-29 用户：「干嘛要起两种标题」「直接全都控制在20字以内」）。标点、栏目名都算字；英文不管 */
const TITLE_MAX = 20, longTitle = t => [...String(t || '')].length > TITLE_MAX;
/** 各平台的标题：中文的都是稿子那一个。定这条之前的长标题照主笔当时交的 */
function titlesFor(map, title) {
  const out = { ...map }; if (!title || longTitle(title)) return out;
  for (const k of new Set([...Object.keys(out), '小黑盒', '公众号', 'X 中文', '小红书', '公众号贴图'])) if (!/英/.test(k)) out[k] = title;
  return out;
}
/** 要交的这一版行不行，不行回为什么。was：现在那一版，没有就空 */
function badSubmit(text, was = '') {
  const title = split(text).title, old = split(was).title;
  if (old && !title) return '这件事已经有稿子了，提交只交整篇稿子，第一行是「# 标题」。素材备好了、交付说明用 kind=动手 记';
  // 12-31：交上来的是「标题：… 素材路径：…」的清单，用户看不到新闻，插件也认不出标题
  if (!title && /^\s*(?:【[^】]{1,12}】\s*)?标题\s*[：:]/.test(text) && /^\s*正文\s*[：:]/m.test(text)) return '提交只交成稿：第一行「# 标题」，下面直接是正文，图的位置写「[配图：…]」。素材路径、话题这些用 kind=动手 记';
  return title !== old && longTitle(title) ? `标题最多 ${TITLE_MAX} 字（标点、栏目名都算），现在 ${[...title].length} 字。一篇只起这一个，所有平台都用它，改短再交` : '';
}
const plain = s => String(s || '').replace(/\*\*|`/g, '').replace(/^\s*[-*]\s+/gm, '').trim();
/** 大纲：一节一张卡 */
const outlineOf = text => split(text).secs.map(s => {
  const first = s.body.split(/\n\s*\n/).map(plain).find(x => x && !/^\[配图|^---/.test(x)) || '';
  return { id: s.id, h: s.h || '开头', gist: first.split(/(?<=[。？！])/)[0].slice(0, 60), imgs: (s.body.match(/\[配图/g) || []).length, chars: plain(s.body).length };
});
const withTitle = (text, title) => join({ ...split(text), title: String(title || '').replace(/[\r\n]+/g, ' ').replace(/^#\s+/, '').trim() });

/** 对照大纲看要写哪些：must 必须写（新的、有意见的），may 前面换了邻居、只许顺一下衔接，gone 删掉的 */
function plan(text, cards) {
  const { title, secs } = split(text), old = new Map(secs.map((s, i) => [s.id, { ...s, prev: secs[i - 1]?.id || '' }]));
  const seen = new Set(), next = [];
  for (const [i, c] of (Array.isArray(cards) ? cards : []).entries()) {
    const was = old.get(c.id), note = String(c.note || '').trim(), h = String(c.h || '').replace(/[\r\n]+/g, ' ').trim();
    if (was && seen.has(was.id)) throw new Error('大纲里有重复的一节');
    if (was) seen.add(was.id);
    if (!was && !h && !note) throw new Error('新插的一节要写讲什么');
    next.push({ id: was ? was.id : `n${i}`, h: was && !was.h ? '' : h, note, mark: was?.mark || secs.find(s => s.mark)?.mark || '###', body: was?.body || '', isNew: !was, prev: was?.prev });
  }
  if (!next.length) throw new Error('大纲不能是空的');
  next.forEach((s, i) => { s.must = s.isNew || !!s.note; s.may = !s.must && i > 0 && next[i - 1].id !== s.prev; });
  const gone = secs.filter(s => !seen.has(s.id));
  const changed = next.some((s, i) => s.must || s.may || s.h !== old.get(s.id)?.h || s.id !== secs[i]?.id) || !!gone.length;
  return { title, next, gone, changed, needAI: next.some(s => s.must || s.may) };
}
function rewritePrompt(p) {
  return [
    `文章标题：${p.title}`,
    '下面是用户改过的大纲和现在的正文。照它改稿，只写标了「重写」「新写」「顺衔接」的小节，别的小节一个字都不会用你的。',
    ...p.next.map(s => `=== ${s.id} ===\n小标题：${s.h || '（开头，没有小标题）'}\n要做：${s.isNew ? '新写' : s.must ? '重写' : s.may ? '顺衔接' : '不动'}${s.note ? `\n用户的意见：${s.note}` : ''}${s.body ? `\n现在的正文：\n${s.body}` : ''}`),
    ...(p.gone.length ? [`用户删掉的小节：${p.gone.map(s => s.h || '开头').join('、')}。别的地方不要再提到它们讲的东西。`] : []),
    '规矩：',
    '- 重写：只改意见说到的地方，这一节其余的话照抄。',
    '- 新写：照用户的意见写成完整一节，长短和别的小节差不多；需要图的地方单独一行写「[配图：想要什么画面]」，只写找得到的真图（作品原图、实机截图、公开演讲里的图），不写示意图、对比图。',
    '- 顺衔接：前面的小节换过了。只有承接上文的那句话接不上了才改那一句，其余照抄；本来就接得上，就不要交这一节。',
    '- 事实、数字、年份、作品名没有把握的，写成 ___ 留给用户填，不编。',
    '- 只交要写的小节，每节先写一行「=== 编号 ===」（编号照上面的），下面是正文；不写小标题，不写解释。',
  ].join('\n\n');
}
function parseSections(answer) {
  const out = {}, parts = String(answer || '').replace(/\r/g, '').split(/^===\s*([sn]\d+)\s*===\s*$/m);
  for (let i = 1; i < parts.length; i += 2) { const body = parts[i + 1].trim().replace(/^#{2,4}\s+.+\n+/, '').trim(); if (body) out[parts[i]] = body; }
  return out;
}
/** AI 交回来的拼回去：该写的没写就不算成；不许动的不收 */
function applyPlan(p, answer) {
  const got = p.needAI ? parseSections(answer) : {};
  const miss = p.next.filter(s => s.must && !got[s.id]);
  if (miss.length) throw new Error(`AI 没写「${miss.map(s => s.h || '开头').join('、')}」，稿子没动，再点一次`);
  return join({ title: p.title, secs: p.next.map(s => ({ ...s, body: (s.must || s.may) && got[s.id] ? got[s.id] : s.body })) });
}

/** hint 用户的意见；last 刚给过的几个（意见里会说「第二个」）；draft 用户自己写了一半的 */
function titlesPrompt(text, { hint = '', used = [], last = [], draft = '', en = false } = {}) {
  const { title } = split(text), prefix = title.match(/^.*?#\s*\d+\s*[：:]/)?.[0] || '';
  return [
    `现在的标题：${title || '（没有）'}`,
    draft && draft !== title ? `用户自己写的：${draft}\n在它的意思上改，别丢掉用户的说法。` : '',
    last.length ? `刚才给的：\n${last.map((t, i) => `${i + 1}. ${t}`).join('\n')}` : '',
    hint ? `用户的意见，每个都要照做：${hint}` : '用户没给意见，只是想换一个。',
    used.length ? `这些都给过了，不要重复${hint ? '（意见是说其中某一个的，就照意见改那一个）' : '，也不要只换几个字'}：\n${used.map(t => `- ${t}`).join('\n')}` : '',
    `给 5 个新标题${en ? '，用英文写' : ''}。${hint ? '写法要有区别' : '角度要互相不同'}；${en ? '不超过 90 个字符' : `每个连标点${prefix ? '和开头的栏目名' : ''}最多 ${TITLE_MAX} 个字，写完数一遍，超了就改短`}；只说正文里真有的内容，不夸大。`,
    prefix ? `每个都以「${prefix}」开头，照原样。` : '',
    '只回这几行，一行一个标题，不要编号、引号和解释。',
    `正文：\n${text}`,
  ].filter(Boolean).join('\n\n');
}
const parseTitles = (answer, used = [], most = 60) => [...new Set(String(answer || '').split('\n').map(l => l.replace(/^\s*(?:[-*]\s+|\d+[.、)]\s*|#\s+)/, '').replace(/^["“「]|["”」]$/g, '').replace(/\*\*/g, '').trim()).filter(l => l && [...l].length <= most && !used.includes(l)))].slice(0, 3);

function outlinePrompt(topic) {
  return `给下面这篇起大纲，先不写正文，用户改过大纲才写。\n\n${topic}\n\n照这个栏目的结构分节，4～8 节。每节一行，格式：小标题 | 这一节讲什么（一句，说具体） | 配什么图（只写找得到的真图，不写示意图、对比图）\n只回这些行，不要编号和解释。没有把握的事实写 ___。`;
}
const parseOutline = answer => String(answer || '').split('\n').map(l => l.replace(/^\s*(?:[-*]\s+|\d+[.、)]\s*|#+\s*)/, '').replace(/\*\*/g, '').split(/\s*[|｜]\s*/)).filter(a => a.length >= 2 && a[0] && !/^:?-+:?$/.test(a[0])).slice(0, 12).map(([h, gist, img]) => ({ h: h.trim(), note: [gist, img ? `配图：${img}` : ''].filter(Boolean).join('；') }));

/** 每一版：谁、什么时候、为什么改 */
const versionsOf = w => (w.events || []).filter(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action).map((e, i) => ({ n: i + 1, who: e.who, at: e.at, why: e.ref.why || '', hash: e.ref.hash, text: e.text }));
/** 最近的大纲（还没写正文时用）：审稿桌里起的、定的，或者主笔自己用备注交的「大纲：」加一行一节 */
const outlineIn = e => (Array.isArray(e.ref?.outline) ? e.ref.outline : e.kind === '备注' && /^大纲[：:]/.test(e.text || '') ? parseOutline(e.text.split('\n').slice(1).join('\n')) : []);
const draftOutline = w => { for (const e of [...(w.events || [])].reverse()) { const o = outlineIn(e); if (o.length) return o; } return null; };

const safe = s => String(s || '').replace(/[\\/:*?"<>|#\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
/** 仓库里的文件名：按开事的日期 + 事的编号（改标题不会多出一份） */
const fileOf = w => `稿件/${String(w.createdAt || '').slice(0, 10) || '未知日期'}-${w.id}.md`;

function render(w) {
  const p = pieceOf(w);
  const head = [
    `# ${w.title}`,
    '',
    `- 状态：${p.stage}${w.status === 'done' ? '（事已完成）' : ''}`,
    `- 第 ${p.version} 版，${p.by} 交的`,
    ...p.links.map(l => `- ${l.platform}：${l.url}`),
    '',
    '---',
    '',
  ];
  return head.join('\n') + p.text.trim() + '\n';
}

/** 退回来的那句话说的是封面、配图，还是字：只说图的不算退稿，正文的「通过」还在（12-29：说「封面换一下」，通过被撤了，也没人接） */
function aboutPics(note) {
  const t = String(note || ''); if (!/封面|头图|配图|插图|图片|截图|图注|这张图|那张图|第\s*[\d一二三四五六七八九十]+\s*张/.test(t) || /标题|正文|文字|文案|开头|结尾|段落|这一段|那一段|句子|字数|重写|改写/.test(t)) return '';
  return /封面|头图/.test(t) ? 'cover' : 'pics';
}
/** 本机的素材目录（不同步、不进仓库） */
const mediaDir = (localDir, workId) => path.join(localDir, 'editorial-media', String(workId).replace(/[^\w-]/g, ''));

/** 还有哪几处没标已发布。要发哪些看主笔的「平台标题：」、英文稿，和日历上排了没办的 */
function unsent(w, planned = []) {
  const ev = w.events || [], sent = new Set(projects.sentOn(w));
  const titles = [...ev].reverse().find(e => e.kind === '备注' && /^平台标题/.test(e.text || ''));
  const want = (titles ? titles.text.split('\n').slice(1) : []).map(l => /^\s*(.{1,14}?)\s*[|｜]/.exec(l)?.[1]).filter(Boolean);
  if (ev.some(e => /^英文稿/.test(e.text || ''))) want.push('X 英文版');
  if (want.includes('公众号')) want.push('公众号贴图');
  return [...new Set([...want, ...planned])].filter(p => !sent.has(p));
}

// 标题里写着要发的平台：标题说发四处，就等四处都发了
const NAMED = { 小黑盒: /小黑盒/, 公众号: /公众号/, 小红书: /小红书/, X: /(^|[^A-Za-z])X(?![A-Za-z])/, B站: /B ?站/, 抖音: /抖音/, 知乎: /知乎/, TikTok: /TikTok/i, YouTube: /YouTube/i };
/**
 * 都发出去了、可以收尾了（12-23 用户：发完的一直挂在稿件里）。要发的一处不剩，没有填好等点的、也没有说不准的；
 * 最后一次发出去之后又派了活、又重开过的，是还有别的事，不收。
 */
function finished(w, planned = []) {
  const ev = w.events || [], sent = projects.sentOn(w).filter(p => p !== SITE);
  if (w.status === 'done' || !sent.length || projects.readyOn(w).length || projects.doubts(w).length || unsent(w, planned).length) return false;
  if (Object.entries(NAMED).some(([p, re]) => re.test(w.title || '') && !sent.includes(p))) return false;
  const last = [...ev].reverse().find(e => e.kind === '动手' && e.ref?.platform && e.ref.platform !== SITE && (e.ref.url || e.ref.sent) || ['派活', '问'].includes(e.kind) || (e.kind === '备注' && e.text === '重开'));
  return last?.kind === '动手';
}

/** 成片就放在这个文件夹里的（视频单里写着它）：发完了也留着，清掉就没有第二份了 */
function keepsFilm(dir) {
  try { return Object.values(JSON.parse(fs.readFileSync(path.join(dir, '视频单.json'), 'utf8')).platforms).some(p => { const r = path.relative(dir, p.video); return r && !r.startsWith('..') && !path.isAbsolute(r); }); } catch { return false; }
}
/** 视频还有平台没发就收掉了：视频单先留三天，边栏里还能接着发 */
function unsentFilm(dir, w, age) {
  const { read, LATE } = require('./videokit'), k = age < LATE && read(dir); return !!k && projects.readyOn(w).some(p => k.platforms[p]);
}
const GRACE = 10 * 60e3;   // 点错了还来得及重开
/** 清掉本机里已经做完的稿子的素材。只认用户自己点的完成，和各处都发完后 Mass 自动收的尾（ref.auto）：bot、外部 agent 标的不算。查不到是哪件事的、正有人做的不动。返回清了哪几件 */
function sweep(localDir, { works, busy = () => false, now = Date.now() }) {
  const root = path.join(localDir, 'editorial-media'), gone = [];
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return gone; }
  if (!names.length) return gone;
  const by = new Map(works.map(w => [path.basename(mediaDir('', w.id)), w]));
  for (const name of names) {
    const w = by.get(name);
    if (!w || w.status !== 'done' || busy(w.id)) continue;
    const end = [...w.events].reverse().find(e => e.kind === '完成');
    if (!(end?.who === '你' || end?.ref?.auto) || !(now - Date.parse(end.at) >= GRACE)) continue;
    if (keepsFilm(path.join(root, name)) || unsentFilm(path.join(root, name), w, now - Date.parse(end.at))) continue;
    fs.rmSync(path.join(root, name), { recursive: true, force: true });
    gone.push(w.id);
  }
  return gone;
}

function git(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, windowsHide: true, timeout: 120000, encoding: 'utf8' }, (error, out, err) => {
      if (error) reject(new Error(String(err || out || error.message).trim().split('\n').slice(-2).join(' ')));
      else resolve(String(out));
    });
  });
}

/**
 * 把稿件写进文稿仓库并推上去。transport：github.js 的 transport（fetch(dir) / push(dir)）。
 * 推送被拒（另一台刚推过）就重来一次。返回 { changed }。
 */
async function archive({ dir, transport, works, device = '' }) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['config', 'user.name', `Mass (${device || '本机'})`]);
  await git(dir, ['config', 'user.email', 'mass@localhost']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  for (let attempt = 0; attempt < 2; attempt++) {
    await transport.fetch(dir);
    const remote = await git(dir, ['rev-parse', '-q', '--verify', 'refs/remotes/origin/main']).then(s => s.trim(), () => '');
    if (remote) await git(dir, ['reset', '-q', '--hard', remote]);
    for (const w of works.filter(isPiece)) {
      const f = path.join(dir, fileOf(w));
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, render(w));
    }
    if (!fs.existsSync(path.join(dir, 'README.md'))) fs.writeFileSync(path.join(dir, 'README.md'), '# 编辑部文稿\n\nMass 编辑部自动存的文稿：每篇一个文件，写着状态和发出去的链接。只放文字，不放图片和视频。\n');
    await git(dir, ['add', '-A']);
    const dirty = (await git(dir, ['status', '--porcelain'])).trim();
    if (!dirty) return { changed: false };
    await git(dir, ['commit', '-q', '-m', `稿件 ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`]);
    const r = await transport.push(dir);
    if (r.code === 0) return { changed: true };
    if (!/rejected|non-fast-forward|fetch first/i.test(r.err || '')) throw new Error('推不上去：' + String(r.err || '').trim().split('\n').pop());
  }
  throw new Error('推不上去：另一台一直在推，过会儿再试');
}

module.exports = { REPO, isPiece, pieceOf, waitsFor, fileOf, render, mediaDir, aboutPics, unsent, finished, sweep, archive, safe, split, join, outlineOf, withTitle, draftIn, draftOf, keepTitle, TITLE_MAX, longTitle, titlesFor, badSubmit, plan, rewritePrompt, parseSections, applyPlan, titlesPrompt, parseTitles, outlinePrompt, parseOutline, versionsOf, draftOutline };
