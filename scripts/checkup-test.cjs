// 体检资料库：出卡片、去重、处理。模型用假的。node scripts/checkup-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const brain = require('../src/brain'), checkup = require('../src/checkup'), gear = require('../src/gear');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkup-'));
let fail = 0;
const ok = (n, c) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) fail++; };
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
  const before = JSON.stringify(brain.list(dir));
  let r = await checkup.run(dir, ask, { bot: '管' });
  let open = checkup.open(dir);
  const card = id => checkup.open(dir).find(x => x.ids.includes(id));
  ok('每个真问题一张，编造编号的丢掉', r.added === 5 && open.length === 5);
  ok('体检不动记忆', JSON.stringify(brain.list(dir)) === before);
  ok('只有一条的合并退成核实', card(g).action === '核实');
  ok('合并和改写的新写法已经写好', drafts === 2 && card(a).title === '新标题');
  ok('相近的排在一批里挨着', (l => Math.abs(l.indexOf(a) - l.indexOf(b)) === 1)(checkup.batches(dir, brain.list(dir)).find(x => x.scope === 'hvz').list.map(x => x.id)));
  r = await checkup.run(dir, ask);
  ok('再跑一遍不重复出', r.added === 0 && r.waiting === 5);

  checkup.decide(dir, card(a).id, 'accept');
  ok('合并：留下的换成新写法，另一条指过来', st(b).title === '新标题' && st(a).status === '已废弃' && st(a).supersededBy === b);
  checkup.decide(dir, card(c).id, 'keep', d);
  ok('冲突只留一条', st(d).status === '现行' && st(c).status === '已废弃' && st(c).supersededBy === d);
  checkup.decide(dir, card(e).id, 'accept');
  ok('改写', st(e).title === '新标题' && st(e).status === '现行');
  const fc = card(f).id;
  checkup.decide(dir, fc, 'decline');
  ok('不处理就不动', st(f).status === '现行');
  ok('处理过的不能再点', await throws(() => checkup.decide(dir, fc, 'accept')));
  r = await checkup.run(dir, ask);
  ok('说过不处理的不再来问', !card(f));
  await new Promise(x => setTimeout(x, 5));
  brain.update(dir, f, { body: '改过了' });
  await checkup.run(dir, ask);
  ok('条目改过之后可以再问', !!card(f));
  const h = add('说不准的', 'h'); items.push({ kind: '过时', ids: [h], why: '可能过时', action: '核实' });
  await checkup.run(dir, ask);
  checkup.decide(dir, card(h).id, 'retire');
  ok('核实的也可以直接废弃', st(h).status === '已废弃');
  brain.setStatus(dir, g, '已废弃');
  ok('别处已经处理掉的自动消失', !card(g));
  checkup.decide(dir, card(f).id, 'accept');
  ok('废弃', st(f).status === '已废弃' && st(f).reason.includes('办完了'));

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
