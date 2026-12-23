// 聊天室：谁回、来回上限、两台不重复回、改要求和动手只认用户和外部 agent 的话。node scripts/room-test.cjs
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const R = require('../src/room');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-room-')); let n = 0;
const ok = (c, t) => { assert(c, t); n++; };
const settle = async r => { for (let i = 0, q = 0; i < 400 && q < 12; i++) { await new Promise(f => setTimeout(f, 5)); q = r.every(x => !x.busy()) ? q + 1 : 0; } };
const people = [{ id: 'w', name: '主笔', on: 'A' }, { id: 'e', name: '编辑', on: 'B' }, { id: 'e2', name: '编辑二号', on: 'B' }, { id: 'l', name: '主管', lead: true, on: '*' }];
function side(me, say, extra = {}) {
  const live = path.join(root, `live-${me}-${n}`), peers = [], acts = [], asked = [], data = extra.data || path.join(root, 'data');
  const room = R.make({ dataDir: () => data, liveDir: () => live, me: () => me, crew: () => people.map(b => ({ ...b, here: b.on === '*' || b.on === me, everywhere: b.on === '*' })),
    first: (p, w) => (w === 'W1' ? 'w' : 'l'), about: () => ({ project: '厂牌', text: '（现状）' }), ask: async (b, q) => { asked.push({ b: b.name, ...q }); return say(b, q); },
    act: async a => { acts.push(a); return { did: a.reply.do ? ['开工了'] : ['记了要求'], redo: a.reply.redo.length ? { ids: a.reply.redo } : undefined }; }, push: e => peers.forEach(p => p.receive(JSON.parse(JSON.stringify(e)))) });
  return { room, peers, acts, asked };
}
(async () => {
  try {
    // 一台：没点名的给主管；事里没点名的给正在做的人；长名字不会认成短名字
    let a = side('A', b => JSON.stringify({ say: `${b.name}在` }), { data: path.join(root, 'd1') });
    a.room.post({ project: 'P', who: '你', text: '在吗' }); await settle([a.room]);
    ok(a.room.list('P').map(e => e.text).join() === '在吗,主管在', '没点名：主管回');
    a.room.post({ project: 'P', work: 'W1', who: '你', text: '到哪了' }); await settle([a.room]);
    ok(a.room.list('P', { work: 'W1' }).at(-1).who === '主笔', '事里没点名：正在做的人回'); ok(a.room.list('P', { work: 'W1' }).length === 2, '事里只看这件事的');
    ok(a.room.post({ project: 'P', who: '你', text: '@编辑二号 看下' }).to.join() === 'e2', '长名字先认');
    ok(!a.room.post({ project: 'P', who: '主笔', kind: 'bot', text: '写好了' }).to, 'bot 没点名就没人回');
    ok(!a.room.post({ project: 'P', who: '主笔', kind: 'bot', text: '@所有人 来' }).to, '只有用户能叫所有人');
    ok(a.room.post({ project: 'P', who: '你', text: '@所有人 报到' }).to.length === 4, '叫所有人');
    ok(!a.room.post({ project: 'P', who: '你', text: '记一下', quiet: true }).to, '只记一句不叫人');
    ok(!/sk-ant-api03-abcdefghijklmnop/.test(a.room.post({ project: 'P', who: '你', text: 'key 是 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', quiet: true }).text), '钥匙遮掉');
    await settle([a.room]);

    // 两台：主笔在 A、编辑在 B，互相叫；到上限自己停；没有谁回两遍
    a = side('A', b => JSON.stringify({ say: b.name === '主笔' ? '@编辑 你看呢' : '@主笔 你定' }), { data: path.join(root, 'dA') });
    const b = side('B', x => JSON.stringify({ say: x.name === '主笔' ? '@编辑 你看呢' : '@主笔 你定' }), { data: path.join(root, 'dB') });
    a.peers.push(b.room); b.peers.push(a.room);
    const first = a.room.post({ project: 'P', who: '你', text: '@主笔 和编辑商量一下标题' }); await settle([a.room, b.room]);
    if (process.env.DBG) console.log(a.room.list('P').map(e => [e.id.slice(-8), e.who, e.text, e.re?.slice(-8), e.full, (e.to||[]).join()].join(' | ')).join('\n'));
    const la = a.room.list('P'), lb = b.room.list('P'), bots = la.filter(e => e.kind === 'bot');
    ok(bots.length === R.CAP, `到 ${R.CAP} 句停，实际 ${bots.length}`); ok(bots.at(-1).full && bots.every(e => e.root === first.id), '停的那句有标记，都串在同一句下面');
    ok(la.length === lb.length && la.every((e, i) => e.id === lb[i].id), '两台看到的一样'); ok(new Set(bots.map(e => `${e.re}:${e.bot}`)).size === bots.length, '没有回两遍');
    ok(bots.every((e, i) => e.who === (i % 2 ? '编辑' : '主笔')), '一人一句'); ok(a.asked.every(x => x.b === '主笔') && b.asked.every(x => x.b === '编辑'), '各在自己那台回');
    // 同步把别台的正式文件带过来：不重复显示，也不再回
    fs.cpSync(path.join(root, 'dB', 'rooms', 'P'), path.join(root, 'dA', 'rooms', 'P'), { recursive: true }); const before = a.asked.length; a.room.pump(); await settle([a.room]);
    ok(a.room.list('P').length === la.length && a.asked.length === before, '同步来了不重复'); ok(!a.room.receive(lb[0]) && !a.room.receive({ id: 'x' }), '收过的、残的不收');
    // 重开以后不再回旧话
    const again = side('A', () => '{"say":"又来"}', { data: path.join(root, 'dA') }); again.room.pump(); await settle([again.room]); ok(!again.asked.length, '重开不重回');

    // 要办的事：只认用户、外部 agent 的话；bot 说的不办
    const full = () => JSON.stringify({ say: '行', ops: [{ op: 'add', text: '标题短一点' }], redo: ['s1'], do: '改标题' });
    a = side('A', full, { data: path.join(root, 'd3') });
    a.room.post({ project: 'P', work: 'W1', who: '你', text: '标题短一点' }); await settle([a.room]);
    ok(a.acts.length === 1 && a.acts[0].reply.ops.length === 1 && a.acts[0].reply.do === '改标题', '用户说的照办'); ok(a.room.list('P').at(-1).did.length && a.room.list('P').at(-1).redo.ids[0] === 's1', '办了什么、要不要重做跟在回话上');
    a.room.post({ project: 'P', work: 'W1', who: '编辑', kind: 'bot', text: '@主笔 标题短一点' }); await settle([a.room]); ok(a.acts.length === 1, 'bot 说的只是商量'); ok(!/"ops"/.test(a.asked.at(-1).system), '也不告诉它能办');
    a.room.post({ project: 'P', who: '你', text: '@主笔 去写' }); await settle([a.room]); ok(a.acts.length === 2 && !a.acts[1].reply.ops.length, '不在哪件事里：不改要求，只动手');

    // 用户在 A 说，bot 在 B 回：要办的事回到 A 办（问题、结果都回用户坐着的那台），只办一次
    const c = side('A', full, { data: path.join(root, 'd6') }), d = side('B', full, { data: path.join(root, 'd7') }); c.peers.push(d.room); d.peers.push(c.room);
    c.room.post({ project: 'P', work: 'W1', who: '你', text: '@编辑 标题短一点' }); await settle([c.room, d.room]);
    ok(c.acts.length === 1 && !d.acts.length && c.acts[0].bot.name === '编辑' && c.acts[0].entry.kind === 'user', '在说话的那台办'); const end = d.room.list('P').at(-1);
    ok(end.done && end.did === undefined && /记了要求|开工了/.test(end.text) && end.redo.ids[0] === 's1', '办完补一行，两台都看得到'); c.room.pump(); d.room.pump(); await settle([c.room, d.room]); ok(c.acts.length === 1, '不办第二遍');

    // 模型没照格式、没话说、出错、一口气说了几句
    ok(R.parse('好的').say === '好的' && R.parse('```json\n{"say":"嗯"}\n```').say === '嗯' && R.parse('{"say": 坏').say === '', '格式');
    a = side('A', () => { throw new Error('额度用完了\n细节'); }, { data: path.join(root, 'd4') }); a.room.post({ project: 'P', who: '你', text: '在吗' }); await settle([a.room]);
    ok(a.room.list('P').at(-1).kind === 'sys' && a.room.list('P').at(-1).text === '主管没回上：额度用完了' && a.asked.length === 1, '回不上说清楚，不反复试');
    a = side('A', () => '{"say":""}', { data: path.join(root, 'd5') }); a.room.post({ project: 'P', who: '你', text: '一' }); a.room.post({ project: 'P', who: '你', text: '二' }); a.room.post({ project: 'P', who: '你', text: '三' }); await settle([a.room]);
    ok(a.asked.length < 3 && a.room.list('P').filter(e => e.seen).length === a.asked.length, '连着说几句合起来回；没话说就是看到了');
    console.log(`聊天室：${n} 项全过`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e.message); process.exit(1); });
