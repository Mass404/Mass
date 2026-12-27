// 和住在另一台的 bot 说话：真的开两个局域网口（127.0.0.1），看、说、点卡片、停都送到住的那台；回话推回说话的那台、没看才提醒。node scripts/farchat-test.cjs
const link = require('../src/link'), farchat = require('../src/farchat'), chatnews = require('../src/chatnews');
let fail = 0; const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms)), no = async (n, p, re) => { try { await p; ok(n, false, '没拦'); } catch (e) { ok(n, re.test(e.message), e.message); } };
const until = async f => { for (let i = 0; i < 100 && !f(); i++) await wait(20); return f(); };
(async () => {
  const P = {}, calls = [], told = { a: [], b: [] }, asks = new Map(), news = {}, chat = {};
  for (const me of ['a', 'b']) {
    const other = me === 'a' ? 'b' : 'a', here = { a: 'x', b: 'e' }[me];
    const botOf = id => (['e', 'x'].includes(id) ? { id, name: id === 'e' ? '编辑' : '小桔', here: id === here, device: id === 'e' ? 'b' : 'a', deviceName: id === 'e' ? 'Mass-PC' : 'ZimaPC' } : null);
    const peers = () => (P[other]?.on === false ? [] : [P[other]]), to = d => peers().find(p => p.id === d);
    news[me] = chatnews.make({ nameOf: id => botOf(id)?.name || '', askOf: id => (me === 'b' ? asks.get(id) : null), changed() {}, look: 60, notify: (t, x, at) => told[me].push([t, x, at]), push: (d, body) => { const p = to(d); if (p) link.push(p, { ...body, from: me }); } });
    chat[me] = farchat.make({ me: () => me, botOf, peers, ask: (p, b, o) => link.ask(p, b, o), act: {
      open: id => ({ messages: [{ kind: 'user', text: '在吗', at: 1, extra: '别传' }, { kind: 'tool', name: 'bash', text: '密', args: 'rm' }, { kind: 'assistant', text: '长'.repeat(9000), at: 2 }], busy: true, streaming: '半句' }),
      past: (id, n) => ({ items: [], more: false, n }), say: (id, t, dev) => { news[me].said(id, dev); calls.push(['say', me, id, t, dev]); }, reply: (id, run, a, dev) => { calls.push(['reply', me, id, run, a, dev]); return true; }, stop: id => { calls.push(['stop', me, id]); return true; }, seen: (id, run) => { calls.push(['seen', me, id, run]); return true; } } });
    const s = link.serve({ port: 0, host: '127.0.0.1', key: () => 'k' + me, onAsk: q => chat[me].answer(q), onEvent: e => { if (e.type === 'bot-news') news[me].came(e); } });
    await until(() => s.port); P[me] = { id: me, lan: { key: 'k' + me, ips: ['127.0.0.1'], port: s.port }, close: s.close };
  }
  const { a, b } = chat, v = await a.far('e', 'open');
  ok('看：那台的对话拿得过来，正在出的字也有', v.messages.length === 3 && v.busy && v.streaming === '半句'); ok('看：太长的截断，命令内容不带', v.messages[2].text.length < 6100 && !v.messages[1].text && !JSON.stringify(v).includes('别传'));
  ok('以前的：条数有上限', (await a.far('e', 'past', { n: 9999 })).n === 400);
  await a.far('e', 'say', { text: '  发一下  ' }); ok('说：送到那台，带着是哪台说的', calls.at(-1).join() === 'say,b,e,发一下,a');
  await a.far('e', 'reply', { run: 'chat:1', answer: '这次允许' }); ok('点卡片：答到那一步', calls.at(-1).join() === 'reply,b,e,chat:1,这次允许,a'); await a.far('e', 'stop'); ok('停', calls.at(-1).join() === 'stop,b,e');
  await no('空的不送', a.far('e', 'say', { text: ' ' }), /没写字/); await no('不认得的动作不送', a.far('e', 'constructor'), /不认得/); await no('没有的 bot', a.far('zz', 'open'), /没有这个 bot/);
  await no('那台只管住在自己那里的', link.ask(P.b, { type: 'bot', op: 'open', id: 'x', from: 'a' }), /不在这台/); await no('钥匙不对进不来', link.ask({ ...P.b, lan: { ...P.b.lan, key: 'wrong' } }, { type: 'bot', op: 'open', id: 'e' }), /连不上/);

  news.b.settled('e', { text: '发好了' }); await until(() => told.a.length); ok('回话推回说话的那台，点了去它的对话', told.a[0]?.join() === '编辑 回你了,发好了,b:e' && !told.b.length, JSON.stringify(told));
  ok('没看的列出来，看过就收', news.a.items()[0]?.id === 'talk:e' && news.a.seen('e') && !news.a.items().length);
  news.b.settled('e', { text: '又一句' }); await until(() => news.a.items().length); news.a.seen('e'); await wait(120); ok('正看着的不提醒', told.a.length === 1, JSON.stringify(told.a));
  asks.set('e', { id: 'chat:abc', question: '要删掉吗', options: ['这次允许', '不允许'], access: '删' }); news.b.settled('e', { text: '要删' }); await until(() => told.a.length > 1);
  const q = news.a.items()[0]; ok('要点头的：叫你，看过也留着', told.a[1]?.[0] === '编辑 需要你' && q.status === 'ask' && q.options.length === 2 && !news.a.seen('e') && news.a.items().length === 1 && news.a.farAsk('e', 'chat:abc'));
  news.a.drop('e'); asks.clear(); news.b.said('e'); news.b.settled('e', { text: '这台说的' }); await until(() => told.b.length); ok('在那台说的：只提醒那台', told.b.length === 1 && !news.a.items().length);
  P.b.on = false; await no('那台没开：说清楚连不上', a.far('e', 'open'), /连不上 Mass-PC/);
  P.a.close(); P.b.close(); console.log(fail ? `${fail} 处不对` : '全过'); process.exit(fail ? 1 : 0);
})();
