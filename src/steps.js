// 一件事 = 要求 + 步骤 + 记录（12-23 用户：「谁在干什么活看不出来，也不知道做到哪一步，要多久，加需求改需求都很麻烦」）。不碰 electron。
// 只有记录（work.events）是真的存着的；要求和步骤的每次变动也是一条记录，现在的样子由 view() 从头算出来：
//   两台同步照旧按记录合并，不会两边状态对不上；以前的事不用转换；旧版 Mass 也不会把新东西冲掉。
// 要求：kind「要求」，ref { op: add|edit|drop, item, value, redo: [步骤编号] }
// 步骤：kind「步骤」，ref { op: set, steps: [{ id, text, who, kind, platform }] } / { op: add, step, after } / { op: edit, id, text, who } / { op: drop|ok|redo, ids }
// 派活、问、答、交回本来就有记录，步骤跟着它们自己动：派出去在做，问了等人，交回待检查，断了就是断了。派活的 ref.step 指明做哪一步。
const crypto = require('crypto');

const ME = '你';
// 步骤状态：todo 没开始 / doing 在做 / ask 停下来问了 / you 轮到用户 / check 交回了待检查 / done 好了 / redo 要重做 / broke 断了 / skip 没做就收尾了
const STATES = { todo: '没开始', doing: '在做', ask: '等回答', you: '等你', check: '待检查', done: '好了', redo: '要重做', broke: '断了', skip: '没做' };
const ENDED = new Set(['check', 'done', 'skip']);
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// 常做的几种，步骤固定（12-20 用户：「尽量把流程固定住，不用经常靠 ai 去判断」）。who 写岗位编号，开事的时候换成在岗的人；空着 = 派活的时候再定
const TEMPLATES = {
  短帖: [['写文字', 'writer', 'write'], ['定稿', ME, 'review'], ['填发布页', 'editor', 'fill'], ['点发布', ME, 'publish']],
  长文: [['写稿', 'writer', 'write'], ['审稿', ME, 'review'], ['封面、配图、排版', 'editor', 'dress'], ['填发布页', 'editor', 'fill'], ['点发布', ME, 'publish'], ['核对发出去的', 'editor', 'verify']],
  发版: [['检查、打包、上传', 'dev', 'release'], ['核对下载页', '', 'verify'], ['装新版', ME, 'install']],
  修问题: [['复现', '', 'repro'], ['修', 'dev', 'fix'], ['复查', '', 'verify']],
  出图: [['画', 'art', 'draw'], ['定图', ME, 'review']],
};
/** 标题一看就知道是哪种的 */
const guess = title => (/^发\s*(Mass\s*)?v?\d+\.\d+\.\d+/i.test(String(title || '')) ? '发版' : '');
const fromTemplate = (name, nameOf = () => '') => (TEMPLATES[name] || []).map(([text, post, kind]) => step({ text, who: post === ME ? ME : post && nameOf(post), kind }));

function step(s) {
  const text = clean(typeof s === 'string' ? s : s.text, 60);
  if (!text) throw new Error('步骤要写做什么');
  const x = { id: clean(s.id, 24) || newId(), text, who: clean(s.who, 20) };
  if (s.kind) x.kind = clean(s.kind, 20);
  if (s.platform) x.platform = clean(s.platform, 20);
  return x;
}
const wants = value => { const v = String(value ?? '').trim().slice(0, 500); if (!v) throw new Error('要求是空的'); return v; };

/** 没写步骤的派活（以前的都是）：从派活那句话里取个短名字 */
function short(text) {
  let t = clean(text, 200).replace(/^用户(?:原话|说)?[^「]{0,12}「([^」]+)」.*/, '$1');
  const cut = t.search(/[。；：:（(]/); if (cut > 3) t = t.slice(0, cut);
  const c = [...t]; return c.length > 24 ? c.slice(0, 24).join('') + '…' : t;
}

/** 派给这个人，该算哪一步：要重做的 → 断了的 → 没开始的 → 交回了又返工的 → 还没定人的 */
// 没定人的步骤：他名下没有步骤、没定人的又只有一步，才算他的；拿不准就不认（12-24：重贴一段字被算成了「配语音」）
const free = (steps, mine) => { const open = steps.filter(s => !s.who && s.state === 'todo'); return !mine.length && open.length === 1 ? open[0] : null; };
function pick(steps, bot) {
  const mine = steps.filter(s => s.who === bot);
  if (steps.some(s => !s.loose)) return ['redo', 'broke', 'todo', 'check'].map(st => mine.find(s => s.state === st)).find(Boolean) || free(steps, mine);
  const last = steps[steps.length - 1]; return last && last.who === bot && last.state !== 'doing' ? last : null;   // 没列步骤的：同一个人接着返工算同一步
}

/** 从记录算出现在的样子：{ brief, steps, now, n, of, state } */
function view(w) {
  const brief = [], runs = new Map(); let steps = [];
  const T = e => Date.parse(e.at) || 0, by = id => steps.find(s => s.id === id), fresh = s => ({ ...s, state: 'todo', rounds: 0, ms: 0, wait: 0, takes: [] });
  const setState = (ids, st) => { for (const id of ids || []) { const s = by(id); if (s && (st !== 'redo' || !['todo', 'doing', 'ask'].includes(s.state))) { s.state = st; if (st === 'done') s.confirmed = true; } } };
  const stop = (s, at) => { if (s.askAt) { s.wait += at - s.askAt; s.held = (s.held || 0) + at - s.askAt; s.askAt = 0; } };
  for (const e of w.events || []) {
    const r = e.ref || {}, at = T(e), key = r.run || r.job;
    if (e.kind === '要求') {
      const i = brief.find(b => b.id === r.item);
      if (r.op === 'add' && !i && r.item) brief.push({ id: r.item, text: String(r.value || e.text), on: true, at: e.at, by: e.who, was: [] });
      else if (i && r.op === 'edit') { i.was.push(i.text); i.text = String(r.value || ''); i.at = e.at; i.on = true; i.edited = true; }
      else if (i && r.op === 'drop') { i.on = false; i.at = e.at; }
      setState(r.redo, 'redo');
    } else if (e.kind === '步骤') {
      if (r.op === 'set') {
        const next = (r.steps || []).map(s => Object.assign(by(s.id) || fresh(s), { text: s.text, who: s.who, ...(s.kind ? { kind: s.kind } : {}), ...(s.platform ? { platform: s.platform } : {}), loose: false }));
        steps = [...steps.filter(s => s.state !== 'todo' && !next.includes(s)), ...next];   // 开过工的不会因为重列就没了
      } else if (r.op === 'add' && r.step && !by(r.step.id)) { const i = steps.findIndex(s => s.id === r.after); steps.splice(i < 0 ? steps.length : i + 1, 0, fresh(r.step)); }
      else if (r.op === 'edit' && by(r.id)) { if (r.text) by(r.id).text = r.text; if (r.who !== undefined) by(r.id).who = r.who; }
      else if (r.op === 'drop') steps = steps.filter(s => !(r.ids || []).includes(s.id) || s.state !== 'todo');
      else if (r.op === 'ok') setState(r.ids, 'done');
      else if (r.op === 'redo') setState(r.ids, 'redo');
    } else if (e.kind === '派活' && key) {
      let s = (r.step && by(r.step)) || pick(steps, r.bot);
      if (!s) { s = { ...fresh({ id: 'e' + e.id, text: short(/^(用户把这件事派给你|「.{1,60}」这件事，用户补了一句)/.test(e.text) && w.title ? w.title : e.text), who: r.bot || '' }), loose: true }; steps.push(s); }
      if (!s.who) s.who = r.bot || '';
      else if (r.bot) s.who = r.bot;
      for (const x of steps) if (x !== s && x.state === 'check' && steps.indexOf(x) < steps.indexOf(s)) x.state = 'done';   // 已经往下走了：前面交回的算看过了
      Object.assign(s, { state: 'doing', from: at, end: 0, askAt: 0, held: 0, seen: e.at, key }); s.rounds++;
      runs.set(key, s);
    } else if (key && runs.has(key)) {
      const s = runs.get(key); if (s.key !== key) continue;   // 那一步已经换了一单
      if (e.kind === '问') { s.state = 'ask'; s.askAt = at; }
      else if (e.kind === '答' && s.state === 'ask') { stop(s, at); s.state = 'doing'; }
      else if (e.kind === '交回') {
        stop(s, at); const ms = Math.max(0, at - s.from - (s.held || 0));
        s.ms += ms; s.end = at; s.out = clean(e.text, 200); s.state = e.status === 'failed' ? 'broke' : 'check';
        s.takes.push({ who: s.who, kind: s.kind || '', ms, ok: e.status !== 'failed' });
      }
    }
    if (e.kind === '返工' && !key) { const s = steps.findLast(x => x.state === 'check' || x.state === 'done'); if (s) s.state = 'redo'; }
    if (e.kind === '答' && e.who === ME && r.approved) for (const s of steps) if (s.loose && s.state === 'broke') s.state = 'skip';   // 稿子都通过了，之前断掉的散活不再拦在「现在」（12-29：早上断的封面，图都配好了还挂着）
    if (e.kind === '答' && r.approved) for (const s of steps) if (s.who === ME && !ENDED.has(s.state) && (s.kind === 'review' || (!s.kind && s === steps.find(x => !ENDED.has(x.state))))) s.state = 'done';   // 助理自己列的步骤没写是哪种：轮到用户的那一步就是审稿
    if (e.kind === '动手' && r.platform && (r.url || r.sent)) for (const s of steps) if (s.kind === 'publish' && s.platform === r.platform) s.state = 'done';
    if (e.kind === '完成') for (const s of steps) if (!ENDED.has(s.state)) s.state = s.rounds || s.state === 'you' ? 'done' : 'skip'; else if (s.state === 'check') s.state = 'done';
  }
  if (w.status !== 'done') { const i = steps.findIndex(s => !ENDED.has(s.state)); if (i >= 0 && steps[i].who === ME && ['todo', 'redo'].includes(steps[i].state)) steps[i].state = 'you'; }
  const has = (...st) => steps.findLast(s => st.includes(s.state)), now = w.status === 'done' ? null : has('ask') || has('doing') || steps.find(s => s.state === 'you') || has('broke') || steps.find(s => s.state === 'redo') || steps.find(s => s.state === 'todo') || has('check') || null;
  return { brief, steps, now, n: now ? steps.indexOf(now) + 1 : steps.length, of: steps.length, state: w.status === 'done' ? 'done' : now ? now.state : 'todo' };
}

/** 还没动过的：没派出去，也没列步骤开工 */
const idle = w => w.status !== 'done' && !(w.events || []).some(e => e.kind === '派活' || e.kind === '动手' || e.kind === '问');

// ---------------------------------------------------------------- 平常多久
/** 以前每一单花的时间（去掉等人回答的）；断掉的不算 */
const takes = works => works.flatMap(w => view(w).steps.flatMap(s => s.takes)).filter(t => t.ok && t.ms > 0);
const at = (list, p) => list[Math.min(list.length - 1, Math.floor(list.length * p))];
/** 同一个人做同一种步骤；不到 5 次就看这个人平常一单；还不到 5 次就不说。单位毫秒 */
function usual(list, who, kind) {
  for (const same of [kind && list.filter(t => t.who === who && t.kind === kind), list.filter(t => t.who === who)]) {
    if (!same || same.length < 5) continue;
    const ms = same.map(t => t.ms).sort((a, b) => a - b); return { lo: at(ms, 0.2), hi: at(ms, 0.8), late: at(ms, 0.9), n: ms.length };
  }
  return null;
}

// ---------------------------------------------------------------- 写成记录（调用方拿去 projects.log）
const planEvent = (who, list) => { const steps = list.map(step); if (!steps.length || steps.length > 20) throw new Error('步骤 1～20 个'); return { who, kind: '步骤', text: `列了 ${steps.length} 步：${steps.map(s => `${s.text}${s.who ? `（${s.who}）` : ''}`).join(' → ')}`, ref: { op: 'set', steps } }; };
/** 改要求：ops [{ op: add|edit|drop, id, text }]，redo 要重做的步骤。返回要记的几条；说的编号不存在就报错 */
function changeEvents(w, who, { ops = [], redo = [] }) {
  const v = view(w), out = [], bad = redo.find(id => !v.steps.some(s => s.id === id));
  if (bad) throw new Error(`没有这一步：${bad}`);
  for (const o of ops) {
    const i = v.brief.find(b => b.id === o.id);
    if (o.op !== 'add' && !i) throw new Error(`没有这条要求：${o.id}`);
    if (o.op === 'add') out.push({ who, kind: '要求', text: `加：${wants(o.text)}`, ref: { op: 'add', item: newId(), value: wants(o.text) } });
    else if (o.op === 'edit') out.push({ who, kind: '要求', text: `改：${i.text} → ${wants(o.text)}`, ref: { op: 'edit', item: i.id, value: wants(o.text) } });
    else if (o.op === 'drop') out.push({ who, kind: '要求', text: `划掉：${i.text}`, ref: { op: 'drop', item: i.id } });
    else throw new Error(`改要求只能是 add、edit、drop：${o.op}`);
  }
  if (redo.length) { if (out.length) out[out.length - 1].ref.redo = redo; else out.push({ who, kind: '步骤', text: `要重做：${redo.map(id => v.steps.find(s => s.id === id).text).join('、')}`, ref: { op: 'redo', ids: redo } }); }
  return out;
}

// ---------------------------------------------------------------- 给做的人看的
/** 派活时自动带上：现在的要求、有哪几步、你做哪一步 */
function note(w, stepId, bot) {
  const v = view(w), on = v.brief.filter(b => b.on), planned = v.steps.some(s => !s.loose), me = v.steps.find(s => s.id === stepId) || (planned ? pick(v.steps, bot) : null);
  return [on.length && `现在的要求（以这份为准，和别处冲突的听这份）：\n${on.map(b => `- ${b.text}`).join('\n')}`,
    planned && `这件事分 ${v.steps.length} 步：${v.steps.map((s, i) => `${i + 1}. ${s.text}（${s.who || '还没定人'}，${STATES[s.state]}）`).join('；')}`,
    // 没列过步骤的，步骤名就是上一回派的活，不能拿来说这一回（12-24 老克发版，末尾附了上一件的「只看，不改」）
    me?.loose ? '' : me ? `你做的是「${me.text}」这一步，别的步骤不用管。` : planned && '你只做上面派给你的活。步骤是给你看全局的，哪一步没做、谁在做都不用你管，也不用为这个停下来问。'].filter(Boolean).join('\n\n');
}
/** 某个时间以后变了的要求（正在做的人只收变了的） */
function changedSince(w, since) {
  return view(w).brief.filter(b => b.at >= since).map(b => (!b.on ? `划掉：${b.text}` : b.was.length && b.edited ? `改成：${b.text}（原来是：${b.was[b.was.length - 1]}）` : `新加：${b.text}`));
}

module.exports = { ME, STATES, ENDED, TEMPLATES, guess, fromTemplate, step, view, pick, idle, takes, usual, planEvent, changeEvents, note, changedSince, short };
