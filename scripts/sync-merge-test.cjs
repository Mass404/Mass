const { mergeJson, mergeLines } = require('../src/sync.js');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let fail = 0;
const t = (name, got, want) => { const ok = eq(got, want); if (!ok) fail++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : JSON.stringify(got)); };

// 记忆：两边各加一行 → 都留；一边删一行 → 删
t('memory add both', mergeLines('a\nb\n', 'a\nb\nc\n', 'a\nb\nd\n'), 'a\nb\nc\nd\n');
t('memory delete one side', mergeLines('a\nb\nc\n', 'a\nc\n', 'a\nb\nc\nd\n'), 'a\nc\nd\n');
t('memory rewrite (upkeep) + add', mergeLines('a\nb\nc\n', 'x\n', 'a\nb\nc\nd\n'), 'x\nd\n');

// 定时：两边改不同字段；lastRun 取晚的
const base = [{ id: 's1', what: 'a', lastRun: '2026-12-13T10:00:00Z' }];
t('schedule fields', mergeJson(base, [{ id: 's1', what: 'b', lastRun: '2026-12-13T10:00:00Z' }], [{ id: 's1', what: 'a', lastRun: '2026-12-13T11:00:00Z' }]), [{ id: 's1', what: 'b', lastRun: '2026-12-13T11:00:00Z' }]);
// 抢单：远端赢
t('claim theirs wins', mergeJson([{ id: 's1' }], [{ id: 's1', claim: { slot: 'x', device: 'A' } }], [{ id: 's1', claim: { slot: 'x', device: 'B' } }]), [{ id: 's1', claim: { slot: 'x', device: 'B' } }]);
// 一边删了定时、另一边没动 → 删；另一边改了 → 留
t('schedule deleted', mergeJson([{ id: 's1' }, { id: 's2' }], [{ id: 's2' }], [{ id: 's1' }, { id: 's2' }, { id: 's3' }]), [{ id: 's2' }, { id: 's3' }]);
t('deleted but edited', mergeJson([{ id: 's1', a: 1 }], [], [{ id: 's1', a: 2 }]), [{ id: 's1', a: 2 }]);
// 流水：并集按时间排
t('activity union', mergeJson([{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }],
  [{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }, { at: '2026-12-13T03:00:00Z', kind: 'chat', text: 'o' }],
  [{ at: '2026-12-13T01:00:00Z', kind: 'run', text: 'x' }, { at: '2026-12-13T02:00:00Z', kind: 'run', text: 't' }]).map(x => x.text), ['x', 't', 'o']);
// bot.json：两边改不同字段
t('bot fields', mergeJson({ name: 'a', duty: 'd', allow: [] }, { name: 'b', duty: 'd', allow: [] }, { name: 'a', duty: 'e', allow: ['X'] }), { name: 'b', duty: 'e', allow: ['X'] });
// 没有共同祖先（两台各自先有数据）
t('no base', mergeJson(undefined, [{ id: 'a' }], [{ id: 'b' }]), [{ id: 'a' }, { id: 'b' }]);
console.log(fail ? fail + ' failed' : 'all passed');
