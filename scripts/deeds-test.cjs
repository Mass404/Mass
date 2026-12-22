// 主管室：在做、做完、接下来（src/deeds.js）。node scripts/deeds-test.cjs
const { deeds } = require('../src/deeds');
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const runs = [
  { id: 'a', title: '底层排查', status: 'done', startedAt: '2026-12-21T17:00:00Z', updatedAt: '2026-12-21T17:01:00Z', text: '**都正常**\n两台都好' },
  { id: 'b', title: '省钱排查', status: 'ask', startedAt: '2026-12-22T01:00:00Z', updatedAt: '2026-12-22T01:02:00Z', question: '要不要换模型？' },
  { id: 'c', title: '整理记忆', status: 'running', startedAt: '2026-12-22T02:00:00Z' },
  { id: 'd', title: '每周体检', status: 'failed', startedAt: '2026-12-20T02:00:00Z', updatedAt: '2026-12-20T02:03:00Z', text: '连不上' },
];
const activity = [
  { at: '2026-12-15T02:00:00Z', kind: 'run', text: '「花费看不全」两处都改好了' },
  { at: '2026-12-16T02:00:00Z', kind: 'chat', text: '查清离线的原因' },
  { at: '2026-12-21T17:01:01Z', kind: 'run', text: '「底层排查」都正常' },
  { at: '2026-12-22T01:02:01Z', kind: 'run', text: '「省钱排查」问你：要不要换模型？' },
];
const next = d => new Date(d);
const schedules = [{ id: 1, name: '底层排查', when: '每周三 09:00', next: next('2026-12-23T01:00:00Z') }, { id: 2, name: '底层排查', when: '每周五 09:00', next: next('2026-12-25T01:00:00Z') }, { id: 3, name: '每周体检', when: '每周一', next: next('2026-12-22T18:00:00Z') }];
const d = deeds({ runs, activity, schedules });
ok('在做的和等你的在最上面', d.doing.map(x => x.title + x.state).join() === '省钱排查ask,整理记忆doing', JSON.stringify(d.doing));
ok('做完的新的在前，同一次不列两遍，问到一半的不算', d.done.map(x => x.title).join() === '底层排查,每周体检,和你聊的,花费看不全', d.done.map(x => x.title).join());
ok('近的有全文、去掉星号', d.done[0].text === '都正常 两台都好', d.done[0].text);
ok('没做成的标出来', d.done[1].state === 'failed');
ok('同名的定时只列最近一次，按时间排', d.next.map(x => x.title).join() === '每周体检,底层排查' && d.next[1].when === '每周三 09:00', JSON.stringify(d.next));
ok('什么都没有也不报错', JSON.stringify(deeds({})) === '{"doing":[],"done":[],"next":[]}');
process.exit(fail ? 1 : 0);
