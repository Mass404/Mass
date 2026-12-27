// 整理资料库：自己合并、精简、废弃，待验收审完转现行，只有牵涉约定的留卡片。模型用假的。node scripts/checkup-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const brain = require('../src/brain'), checkup = require('../src/checkup'), gear = require('../src/skills');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkup-'));
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const add = (title, body, scope = 'hvz') => brain.setStatus(dir, brain.propose(dir, { title, body, scope }, 't').id, '现行').id;
const st = id => brain.get(dir, id);
const throws = async fn => { try { await fn(); return false; } catch { return true; } };
(async () => {
  const a = add('上传 Steam 用脚本', '跑 upload 脚本'), b = add('上传 Steam 的做法：跑脚本', '跑 upload 脚本，先编译');
  const c = add('价格定 10 元', 'x'), d = add('价格定 20 元', 'y'), e = add('含糊的一条', 'z'), f = add('已经办完的进度', 'w'), g = add('可能过时', 'v', 'sol');
  let items = [
    { kind: '重复', ids: [a, b], why: '同一件事', action: '合并', into: b },
    { kind: '冲突', ids: [c, d], why: '价格矛盾', action: '核实' },
    { kind: '有问题', ids: [e], why: '含糊', action: '改写' },
    { kind: '没用', ids: [f], why: '办完了', action: '废弃' },
    { kind: '没用', ids: ['ffffffffff'], why: '编造的编号', action: '废弃' },
    { kind: '重复', ids: [g], why: '合并只有一条', action: '合并' },
  ];
  let drafts = 0;
  const ask = async (sys, text) => {
    if (sys.includes('在改写')) { drafts++; return '```json\n{"title":"新标题","body":"新正文"}\n```'; }
    return JSON.stringify({ items: items.filter(i => i.ids.some(id => text.includes(id)) || i.ids[0] === 'ffffffffff') });
  };
  const conv = brain.setStatus(dir, brain.propose(dir, { title: '用户定的价格规矩', body: '价格定 15 元', scope: 'hvz', kind: '约定' }, 't').id, '现行').id;
  const fresh = brain.propose(dir, { title: '新写的经验', body: 'n', scope: 'hvz' }, 't').id;   // 待验收，没毛病
  const bad = brain.propose(dir, { title: '新写的啰嗦经验', body: 'm', scope: 'hvz' }, 't').id;   // 待验收，要精简
  items.push({ kind: '冲突', ids: [c, conv], why: '和约定矛盾', action: '核实' }, { kind: '有问题', ids: [bad], why: '太长', action: '改写' });
  let r = await checkup.run(dir, ask, { bot: '管' });
  ok('编造编号的丢掉、只有一条的合并不动', r.skipped === 2 && st(g).status === '现行', JSON.stringify(r));
  ok('合并：留下的换成新写法，另一条指过来', st(b).title === '新标题' && st(a).status === '已废弃' && st(a).supersededBy === b);
  ok('改写精简', st(e).title === '新标题' && st(e).status === '现行');
  ok('没用的废弃（能找回：只是标已废弃）', st(f).status === '已废弃' && st(f).reason.includes('办完了'));
  ok('不牵涉约定的冲突拿不准就不动', st(c).status === '现行' && st(d).status === '现行');
  ok('牵涉约定的冲突留卡片', r.askUser === 1 && checkup.open(dir)[0].ids.includes(conv) && st(conv).status === '现行');
  ok('没毛病的待验收转现行', st(fresh).status === '现行');
  ok('有毛病的待验收改好后也转现行', st(bad).title === '新标题' && st(bad).status === '现行');
  ok('汇报数字', r.merged === 1 && r.rewritten === 2 && r.retired === 1 && r.promoted >= 1, JSON.stringify(r));
  r = await checkup.run(dir, ask);
  ok('再跑一遍：约定的卡片还是一张，不重复出', r.askUser === 1, JSON.stringify(r));
  const card = id => checkup.open(dir).find(x => x.ids.includes(id));
  checkup.decide(dir, card(conv).id, 'keep', conv);
  ok('用户点了只留约定', st(conv).status === '现行' && st(c).status === '已废弃');
  const k2 = brain.setStatus(dir, brain.propose(dir, { title: '过时的约定', body: 'x', scope: 'sol', kind: '约定' }, 't').id, '现行').id;
  items = [{ kind: '过时', ids: [k2], why: '过时', action: '废弃' }];
  r = await checkup.run(dir, ask);
  ok('要废弃约定也先问', st(k2).status === '现行' && !!card(k2));
  checkup.decide(dir, card(k2).id, 'decline');
  r = await checkup.run(dir, ask);
  ok('说过不处理的不再来问', !card(k2));

  const n = checkup.cards(dir).length;
  ok('模型全挂：报错，卡片不动', await throws(() => checkup.run(dir, async () => { throw new Error('挂了'); })) && checkup.cards(dir).length === n);
  add('sol 的一条', 'q', 'sol'); items = [];
  r = await checkup.run(dir, async (s, t) => { if (t.includes('「sol」')) throw new Error('挂了'); return '{"items":[]}'; });
  ok('部分没看成：照实说', r.failed.length === 1 && r.failed[0].includes('sol'));
  fs.writeFileSync(path.join(dir, 'brain-cards.json'), '{坏');
  ok('卡片文件坏了不覆盖', await throws(() => checkup.run(dir, ask)) && fs.readFileSync(path.join(dir, 'brain-cards.json'), 'utf8') === '{坏');

  // 老的职业表：补上资料库管理员，体检从资料员那里挪走；别的改动留着
  fs.mkdirSync(path.join(dir, 'gear', 'weekly-checkup'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'gear', 'jobs.json'), JSON.stringify([{ id: 'librarian', name: '资料员', gear: ['weekly-checkup', 'my-own'] }]));
  fs.writeFileSync(path.join(dir, 'gear', 'weekly-checkup', 'GEAR.md'), '---\nname: 每周体检资料库\n---\n（还没写。第一次…）');
  gear.ensure(dir);
  const jobs = gear.jobs(dir);
  ok('职业表升级', jobs.find(j => j.id === 'archivist').gear.join() === 'weekly-checkup' && jobs.find(j => j.id === 'librarian').gear.join() === 'my-own');
  ok('装备步骤补上', fs.readFileSync(path.join(dir, 'gear', 'weekly-checkup', 'GEAR.md'), 'utf8').includes('brain_checkup'));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fail ? `${fail} failed` : 'all passed');
  process.exit(fail ? 1 : 0);
})();
