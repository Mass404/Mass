// 短推存进 Buffer 草稿：假的 Buffer，照它 12-30 的工具说明和真的回话写
const path = require('path');
const S = f => require(path.join(__dirname, '..', 'src', f)), B = S('buffer'), W = S('webfill'), M = S('mcpout');
let bad = 0; const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ` ${more}`}`); if (!c) bad++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const LIMIT = '\n{"rateLimit":[{"remaining":149,"resetSeconds":900}]}';
const fake = (channels, status = 'draft') => { const calls = []; return { calls, call: async (tool, args) => { calls.push([tool, args]); await new Promise(r => setTimeout(r, 5)); return ({ get_account: '{"accountId":"a","organizations":[{"organizationId":"o1","name":"My"}]}', list_channels: JSON.stringify(channels, null, 2), create_post: JSON.stringify({ id: 'p1', status }) })[tool] + LIMIT; } }; };
const ME = { id: 'c1', service: 'twitter', name: 'me', displayName: 'Me' }, YT = { id: 'c2', service: 'youtube', name: 'me' };
(async () => {
  const L = B.linkOf('https://twitter.com/Me/status/2135700000000000001?s=20');
  ok('链接：去掉尾巴，认得帖子编号；长文地址只当链接', L.url === 'https://x.com/Me/status/2135700000000000001' && L.id === '2135700000000000001' && B.linkOf('https://x.com/me/article/2135700000000000001').id === '');
  ok('不是那篇长文的链接不收', await err(() => B.linkOf('https://evil.com/me/status/2135700000000000001')) && await err(() => B.linkOf('https://x.com/me')) && await err(() => B.linkOf('')));
  const a = fake([YT, ME]); const id = await B.quote(a.call, { text: '一\n\n#a', link: L }), sent = a.calls.at(-1)[1];
  ok('存一条引用长文的草稿', id === 'p1' && sent.channelId === 'c1' && sent.saveToDraft === true && sent.metadata.twitter.retweet.id === L.id && sent.text === '一\n\n#a' && !('mode' in sent) && !('dueAt' in sent), JSON.stringify(sent));
  const t = { name: 'create_post', read: false, schema: { properties: { mode: {}, dueAt: {}, saveToDraft: {}, draftId: {}, schedulingType: {} } } };
  ok('过得了「只存草稿」那一道；写了发布方式的过不了', M.draftOnly('https://mcp.buffer.com/mcp', t, sent).saveToDraft === true && /只存草稿/.test(await err(() => M.draftOnly('https://mcp.buffer.com/mcp', t, { ...sent, mode: 'shareNow' }))));
  const c = fake([ME]); await B.quote(c.call, { text: '一', link: B.linkOf('https://x.com/me/article/2135700000000000001') }); ok('长文地址没有帖子编号：链接写在字后面', c.calls.at(-1)[1].text === '一\n\nhttps://x.com/me/article/2135700000000000001' && !c.calls.at(-1)[1].metadata);
  const none = fake([YT]); ok('没连 X：说出来，什么都不存', /还没连 X/.test(await err(() => B.quote(none.call, { text: '一', link: L }))) && !none.calls.some(x => x[0] === 'create_post'));
  ok('连了好几个，没有这个账号：不乱选', /没有 @Me/.test(await err(() => B.quote(fake([{ ...ME, name: 'a', displayName: '' }, { ...ME, name: 'b', displayName: '' }]).call, { text: '一', link: L }))));
  ok('它没存成草稿：告诉用户', /没存成草稿/.test(await err(() => B.quote(fake([ME], 'scheduled').call, { text: '一', link: L }))));

  const w = { id: 'w1', title: '甲栏#02：乙', status: 'open', events: [{ kind: '提交', ref: { hash: 'h' }, text: '# 甲栏#02：乙\n\n字' }, { kind: '备注', text: 'X 短推：\n中文：\n一\n\n#a\n\n英文：\nOne\n\n#a' }] }, was = W.passed(w);
  if (!was) w.events.push({ kind: '审查', who: '你', text: '通过', ref: { ok: true, approve: true, hash: 'h', approved: 'h' } });
  const f = fake([ME]), made = [], ops = W.make({ version: '1', works: () => [{ project: 'p', work: w }], media: () => __dirname, card: () => 'x.png', rules: () => ({}), show() {}, tweet: { on: () => true, call: f.call, done: (i, platform, url, draft) => { made.push([i, platform, url, draft]); w.events.push({ kind: '动手', who: '你', ref: { platform, url, draft } }); } } });
  if (W.passed(w)) {
    const go = () => ops.xTweet({ id: 'w1', lang: 'zh', url: L.url }), [one, two] = await Promise.all([err(go), err(go)]);
    ok('连点两下只存一条，长文链接顺便记下', one === '' && /正在存/.test(two) && made.length === 1 && made[0].join() === `w1,X,${L.url},p1`, JSON.stringify([one, two, made]));
    ok('存过的不再存', /已经存过/.test(await err(go)) && f.calls.filter(x => x[0] === 'create_post').length === 1);
    const bad2 = await err(() => ops.xTweet({ id: 'w1', lang: 'en', url: 'https://x.com/me' })); ok('链接不对：不去 Buffer', /不是 X 上/.test(bad2) && made.length === 1);
  } else ok('这篇算通过了', false);
  console.log(bad ? `${bad} 个没过` : '全过'); process.exit(bad ? 1 : 0);
})();
