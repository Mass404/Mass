// node scripts/line-test.cjs
// 一个 bot 一段对话（src/line.js）：几次聊的、派来的活、定时跑的、问你的按时间排成一条；老的只剩一行；别台做的单也在。
const { build, jobRuns } = require('../src/line');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const T = h => new Date(Date.UTC(2026, 11, 20, h)).toISOString(), show = r => r.items.map(x => (x.run ? `活:${x.run.id}` : x.note ? `旧:${x.note}` : x.m.text || x.m.name)).join(' ');

const talks = [{ at: T(12), messages: [{ kind: 'user', text: '早', at: T(10) }, { kind: 'assistant', text: '在', at: T(10) }, { kind: 'tool', name: '查', at: T(11) }] }, { at: T(20), messages: [{ kind: 'user', text: '晚', at: T(20) }] }];
const runs = [{ id: 'r1', status: 'done', title: '修一下', startedAt: T(13), updatedAt: T(15), text: '修好了' }, { id: 'r2', status: 'running', title: '还在跑', startedAt: T(14), updatedAt: T(23) }, { id: 'r3', status: 'ask', title: '定价', startedAt: T(9), updatedAt: T(21), question: '多少？' }];
const activity = [{ at: T(5), kind: 'run', text: '「很早的一件」做完了' }, { at: T(6), kind: 'run', text: '「定价」问你：多少？' }, { at: T(16), kind: 'chat', text: '聊过，原文还在' }, { at: T(1), kind: 'chat', text: '更早聊的' }];
const all = build({ talks, runs, activity });
ok('按时间排：在做的按开始，做完的、问你的按最后一下', show(all) === '旧:更早聊的 旧:「很早的一件」做完了 早 在 查 活:r2 活:r1 晚 活:r3', show(all));
ok('原文还在的那段，不再列那一行旧的；半路的状态不列', !show(all).includes('聊过，原文还在') && !show(all).includes('问你：'));
ok('有全文的那件，旧的那一行不重复', show(build({ runs: [{ id: 'x', status: 'done', title: '修一下字号', updatedAt: T(3) }], activity: [{ at: new Date(Date.parse(T(3)) + 60e3).toISOString(), text: '「修一下字号」改好了' }] })) === '活:x');
const cut = build({ talks, runs, activity, n: 3 });
ok('只给最近的几条，说一声前面还有', show(cut) === '活:r1 晚 活:r3' && cut.more && !all.more);
ok('没有时间的消息跟着前一条走', show(build({ talks: [{ at: T(4), messages: [{ kind: 'user', text: 'a' }, { kind: 'assistant', text: 'b' }] }], runs: [{ id: 'y', status: 'done', updatedAt: T(5) }] })) === 'a b 活:y');
ok('太长的结果截短，原来的不动', build({ runs: [{ id: 'z', status: 'done', updatedAt: T(1), text: '长'.repeat(9000) }] }).items[0].run.text.length === 6001);
ok('什么都没有也不出错', JSON.stringify(build({})) === '{"items":[],"more":false}');

const S = { a: 'done', b: 'queued', c: 'withdrawn', d: 'running', e: 'done' }, job = (id, from) => ({ id, from, to: { bot: 'w', name: '主笔', device: 'far' }, task: '\n写一篇\n细节', work: { project: 'p', id: 'k' }, createdAt: T(2) });
const far = jobRuns({ list: [job('a', { name: '你' }), { ...job('b', { name: 'x' }), via: 'Claude Code' }, job('c', { name: '主管' }), job('d', { name: '你' }), job('e', { name: '你' })], statusOf: id => S[id], stateOf: id => (id === 'a' ? { at: T(8) } : null), resultOf: id => (id === 'a' ? '写好了' : ''), had: new Set(['e']), workOf: w => ({ ...w, title: '黑话' }) });
ok('别台做的单：做完的带结果，没做完的标着在做，已经列着的不重复', far.map(r => `${r.id}:${r.status}`).join() === 'job:a:end:done,job:b:end:running,job:c:end:failed,job:d:end:running' && far[0].text === '写好了' && far[0].updatedAt === T(8) && far[1].far === true && far[2].text === '撤回了');
ok('谁派的写得清：自己派的不写，外面的写名字', !far[0].from && !far[0].via && far[1].via === 'Claude Code' && far[2].from === '主管' && far[0].title === '写一篇' && far[0].work.title === '黑话');
console.log(fail ? `${fail} 项没过` : '全部通过');
process.exit(fail ? 1 : 0);
