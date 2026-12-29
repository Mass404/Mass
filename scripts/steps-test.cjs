// 一件事 = 要求 + 步骤 + 记录：状态从记录算、改要求、重做、平常多久、带给做的人的话。node scripts/steps-test.cjs
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const S = require('../src/steps'), projects = require('../src/projects'), workops = require('../src/workops');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-steps-')); let n = 0; const ok = (c, t) => { assert(c, t); n++; };
let clock = Date.parse('2026-12-23T00:00:00Z'); const ev = (kind, who, ref, x = {}) => ({ id: 'x' + clock, at: new Date(clock += 60e3).toISOString(), who, kind, text: x.text || kind, ref, ...x });
const st = w => S.view(w).steps.map(s => `${s.text}:${s.state}`).join(' ');
try {
  // 流程、谁做哪步、状态自己走
  const steps = [{ id: 'a', text: '写文字', who: '主笔', kind: 'write' }, { id: 'b', text: '定稿', who: '你', kind: 'review' }, { id: 'c', text: '填 X', who: '编辑', kind: 'fill' }, { id: 'd', text: '点发布', who: '你', kind: 'publish', platform: 'X' }];
  const w = { status: 'open', events: [ev('提出', '你'), ev('步骤', '主管', { op: 'set', steps })] };
  ok(st(w) === '写文字:todo 定稿:todo 填 X:todo 点发布:todo' && S.idle(w), '列好还没开始');
  w.events.push(ev('派活', '主管', { run: 'r1', bot: '主笔' })); ok(S.view(w).now.id === 'a' && S.view(w).state === 'doing' && S.view(w).n === 1 && !S.idle(w), '派了就是在做，自己对上步骤');
  w.events.push(ev('问', '主笔', { run: 'r1' }), ev('答', '你', { run: 'r1' }), ev('交回', '主笔', { run: 'r1' }, { status: 'done' }));
  let v = S.view(w); ok(v.steps[0].state === 'check' && v.steps[0].ms === 120e3 && v.steps[0].wait === 60e3, '等人回答的时间不算它的'); ok(v.steps[1].state === 'you' && v.now.id === 'b', '轮到你');
  w.events.push(ev('答', '你', { approved: 'h' })); ok(st(w).includes('定稿:done'), '通过了，定稿自己好');
  w.events.push(ev('派活', '主管', { job: 'j1', bot: '编辑', step: 'c' })); ok(st(w).startsWith('写文字:done 定稿:done 填 X:doing'), '往下走了，前面的算看过');
  w.events.push(ev('交回', '编辑', { job: 'j1' }, { status: 'failed' })); ok(S.view(w).state === 'you' || S.view(w).steps[2].state === 'broke', '断了就是断了');
  w.events.push(ev('派活', '主管', { job: 'j2', bot: '编辑' }), ev('交回', '编辑', { job: 'j2' }, { status: 'done' })); ok(S.view(w).steps[2].rounds === 2 && S.view(w).now.id === 'd', '重派还是这一步，第二轮');
  w.events.push(ev('动手', '编辑', { platform: 'X', url: 'u' })); ok(S.view(w).steps[3].state === 'done', '有链接，点发布自己好');
  // 助理自己列的步骤没写是哪种：轮到用户的那一步就是审稿，后面的不动
  const own = { status: 'open', events: [ev('步骤', '助理', { op: 'set', steps: [{ id: 'a', text: '写', who: '主笔' }, { id: 'b', text: '用户审稿', who: '你' }, { id: 'c', text: '配图', who: '编辑' }, { id: 'd', text: '发', who: '你' }] }), ev('步骤', '助理', { op: 'ok', ids: ['a'] })] };
  ok(S.view(own).state === 'you', '轮到你审'); own.events.push(ev('答', '你', { approved: 'h' })); ok(st(own) === '写:done 用户审稿:done 配图:todo 发:todo', '没写是哪种的审稿步骤，通过了也自己好');
  // 旧的事：没列步骤也看得出来
  const old = { status: 'open', events: [ev('提出', '你'), ev('派活', '你', { run: '1', bot: '老克' }, { text: '用户原话：「修登录」。先查' }), ev('交回', '老克', { run: '1' }), ev('派活', '你', { run: '2', bot: '老克' }), ev('交回', '老克', { run: '2' }), ev('派活', '你', { run: '3', bot: '编辑' })] };
  v = S.view(old); ok(v.steps.length === 2 && v.steps[0].rounds === 2 && v.steps[0].text === '修登录' && v.now.who === '编辑', '同一个人返工算一步');
  ok(S.view({ status: 'done', events: [...old.events, ev('完成', '你')] }).steps.every(s => s.state === 'done'), '做完了都收尾'); ok(S.guess('发 Mass 0.2.4') === '发版' && !S.guess('发小红书'), '认得发版');
  // 平常多久
  const T = [1, 2, 3, 4, 50].map(m => ({ who: '主笔', kind: 'write', ms: m * 60e3, ok: true })); ok(S.usual(T, '主笔', 'write').n === 5 && !S.usual(T.slice(1), '主笔', 'write') && !S.usual(T, '编辑', ''), '不到五次不说');

  // 真存进去：开事带要求和流程，改要求，做完的重做要用户点头
  const p = projects.saveProject(dir, { name: '测试项目', dirs: [], scope: null }), told = [], ops = workops.make(dir, { changed: (r, at) => told.push(at), nameOf: k => ({ writer: '主笔', editor: '编辑' }[k] || '') });
  const { id } = ops.start({ project: '测试项目', title: '发一条', who: 'Claude Code', brief: ['中文', '一百字以内'], flow: '短帖' });
  let now = ops.work({ id }).now; ok(now.brief.length === 2 && now.steps.map(s => s.who).join() === '主笔,你,编辑,你', '流程换成在岗的人');
  assert.throws(() => ops.start({ project: '测试项目', title: '坏的', who: 'x', flow: '没有的' })); ok(ops.works({ project: '测试项目' }).length === 1, '流程写错不留半件事');
  const log = (e) => projects.log(dir, p.id, id, e);
  log({ who: '主管', kind: '派活', text: '写', ref: { run: 'k1', bot: '主笔' } }); log({ who: '主笔', kind: '交回', text: '好了', ref: { run: 'k1' }, status: 'done' });
  let r = ops.brief({ work: id, who: '你', ops: [{ op: 'edit', id: now.brief[1].id, text: '五十字以内' }, { op: 'add', text: '带一张图' }], redo: [now.steps[0].id] });
  ok(r.brief.map(b => b.text).join() === '中文,五十字以内,带一张图' && r.redo.join() === now.steps[0].id && told.length === 1, '要求当场改，重做等点头'); ok(S.view(ops.work({ id })).steps[0].state === 'check', '没点头不重做');
  const changed = S.changedSince(ops.work({ id }), told[0]); ok(changed.join('|') === '改成：五十字以内（原来是：一百字以内）|新加：带一张图', '只告诉变了的');
  ops.plan({ work: id, who: '你', op: 'redo', ids: r.redo }); ok(S.view(ops.work({ id })).steps[0].state === 'redo' && S.pick(S.view(ops.work({ id })).steps, '主笔').id === r.redo[0], '点了头就要重做，再派就是这一步');
  ops.brief({ work: id, who: '你', ops: [{ op: 'drop', id: now.brief[0].id }] }); const note = S.note(ops.work({ id }), r.redo[0], '主笔'); ok(!note.includes('- 中文') && note.includes('- 五十字以内') && note.includes('你做的是「写文字」'), '派活带上现在的要求和哪一步');
  assert.throws(() => ops.brief({ work: id, who: '你', ops: [{ op: 'edit', id: '乱写', text: '1' }] }), /没有这条要求/); assert.throws(() => ops.plan({ work: id, who: '你', op: 'ok', ids: ['乱写'] }), /没有这一步/); n += 2;
  ops.plan({ work: id, who: '你', op: 'add', step: { text: '翻英文', who: '主笔' }, after: r.redo[0] }); now = ops.work({ id }).now; ok(now.steps[1].text === '翻英文', '插一步');
  ops.plan({ work: id, who: '你', op: 'edit', id: now.steps[1].id, to: '编辑' }); ops.plan({ work: id, who: '你', op: 'drop', id: now.steps[4].id }); now = ops.work({ id }).now; ok(now.steps[1].who === '编辑' && now.steps.length === 4, '换人、去掉');
  ops.plan({ work: id, who: '你', op: 'set', steps: [{ text: '只剩这步', who: '编辑' }] }); now = ops.work({ id }).now; ok(now.steps.map(s => s.text).join() === '写文字,只剩这步', '重列不丢开过工的');
  const bot = workops.forBot(ops, '主笔'); bot.brief({ work: id, ops: [{ op: 'add', text: '别的' }], who: '你', force: true }); ok(ops.work({ id }).events.at(-1).who === '主笔', 'bot 冒充不了用户');
  // 派活没说是哪一步：拿不准就不认，也告诉他别管步骤单（12-24 主笔重贴一段字被算成「配语音」）
  const step = (id, who, state) => ({ id, text: id, who, state }), three = [step('写', '主笔', 'done'), step('配音', '', 'todo'), step('剪', '', 'todo')];
  ok(S.pick(three, '主笔') === null && S.pick(three, '视频') === null && S.pick(three.slice(0, 2), '视频').id === '配音' && S.pick(three.slice(0, 2), '主笔') === null, '没定人的步骤不乱认');
  const again = { status: 'open', events: [ev('提出', '你'), ev('派活', '你', { run: 'a1', bot: '老克' }), ev('交回', '老克', { run: 'a1' })] }; again.events[1].text = '只看，不改任何东西';
  ok(!S.note(again, S.pick(S.view(again).steps, '老克')?.id, '老克').includes('只看'), '同一件事派第二个活，不附上一个活的话');
  const vague = { status: 'open', events: [ev('提出', '你'), ev('步骤', '主管', { op: 'set', steps: [{ id: 'a', text: '配音' }, { id: 'b', text: '剪' }] }), ev('派活', '主管', { run: 'v1', bot: '视频' })] };
  ok(S.view(vague).steps.filter(s => !s.loose).every(s => s.state === 'todo') && S.note(vague, '', '主笔').includes('只做上面派给你的活'), '派的活单独算，不占别的步骤');
  // 稿子通过之前断掉的散活，通过以后不再拦着
  const mk = (...l) => ({ title: '稿', status: 'open', events: l.map(([who, kind, ref, x], i) => ({ id: `z${i}`, at: new Date(Date.UTC(2026, 0, 1, i)).toISOString(), who, kind, text: '甲', ref, ...x })) }), off = [['助理', '派活', { run: 'r1', bot: '画图' }], ['画图', '交回', { run: 'r1', bot: '画图' }, { status: 'failed' }]], yes = ['你', '答', { approved: 'h' }], go = [['你', '派活', { run: 'r2', bot: '配图' }], ['配图', '交回', { run: 'r2', bot: '配图' }, { status: 'done' }]];
  ok(S.view(mk(...off)).now.state === 'broke' && S.view(mk(...off, yes, ...go)).now.who === '配图' && S.view(mk(yes, ...off)).now.state === 'broke' && S.view(mk(...off, ['助理', '答', { approved: 'h' }])).now.state === 'broke', '稿子通过了，之前断掉的不再挂着；之后断的照旧说');
  // 两台各改一条，合起来都在
  const a = ops.work({ id }), ea = S.changeEvents(a, '你', { ops: [{ op: 'add', text: '甲' }] })[0], eb = S.changeEvents(a, '你', { ops: [{ op: 'add', text: '乙' }] })[0];
  ok(S.view({ ...a, events: [...a.events, { ...ea, id: '1', at: '2027' }, { ...eb, id: '2', at: '2027' }] }).brief.filter(b => ['甲', '乙'].includes(b.text)).length === 2, '两台各加的都在');
  console.log(`要求和步骤：${n} 项全过`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
