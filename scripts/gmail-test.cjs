// node scripts/gmail-test.cjs
// 对话里直接发 Gmail 草稿（src/gmail.js）：看到的就是发出去的；改过了不发；断在半路说得清；bot 够不着发送。用假的 Gmail，不上网。
const fs = require('fs'), os = require('os'), path = require('path'), G = require('../src/gmail'), M = require('../src/mcpout');
let n = 0, bad = 0; const ok = (c, name, more = '') => { n++; if (!c) { bad++; console.log('FAIL', name, typeof more === 'string' ? more : JSON.stringify(more)); } };
const why = async f => { try { await f(); return ''; } catch (e) { return e.message; } }, b64 = s => Buffer.from(s).toString('base64url');
const msg = (o = {}) => ({ id: 'msg1', payload: { headers: Object.entries({ To: 'a@x.com', Subject: '你好', ...o.head }).map(([name, value]) => ({ name, value })), mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64(o.text ?? '第一行\r\n第二行') } }, ...(o.html ? [{ mimeType: 'text/html', body: { data: b64(o.html) } }] : [])] }, ...(o.file ? [{ mimeType: 'application/pdf', filename: o.file, body: { size: 9 } }] : [])] } });

(async () => {
  // ---- 样子
  const v = G.viewOf(msg({ head: { Cc: 'c@x.com', Bcc: 'd@x.com' }, file: '报价.pdf' }));
  ok(v.to === 'a@x.com' && v.cc === 'c@x.com' && v.bcc === 'd@x.com' && v.subject === '你好' && v.text === '第一行\n第二行' && v.files[0].name === '报价.pdf', '收件人、抄送、密送、附件都看得到', v);
  const h = G.viewOf(msg({ text: '好话', html: '<style>p{}</style><p>对方看到&amp;这个</p><ul><li>一</li><li>二</li></ul><p><a href="https://bad.example/x">点我</a> <a href="https://ok.com/">ok.com</a><br>完</p>' })).text;
  ok(h === '对方看到&这个\n\n• 一\n• 二\n\n点我（https://bad.example/x） ok.com\n完' || (h.includes('对方看到&这个') && h.includes('• 一\n• 二') && h.includes('点我（https://bad.example/x） ok.com\n完') && !/好话|p\{\}/.test(h)), '两份不一样：给用户看对方会看到的那份，链接写出去哪', h);
  ok(new Set([msg(), msg({ text: '改' }), msg({ head: { To: 'b@x.com' } }), msg({ head: { Bcc: 'z@x.com' } }), msg({ file: '一.pdf' }), msg({ html: '<p>第一行</p>' })].map(m => G.viewOf(m).stamp)).size === 6 && G.viewOf(msg()).stamp === G.viewOf({ ...msg(), id: '另一个' }).stamp, '哪里改了都认得出，没改就一样');

  // ---- 发
  const S = { draft: msg(), hits: [], sent: 0, pass: 'new', mode: '' }, R = (status, o) => new Response(JSON.stringify(o), { status });
  const fetch = async (u, o) => {
    S.hits.push([o.method, u.replace(/.*\/me\//, ''), o.body || '']);
    if (o.headers.Authorization !== `Bearer ${S.pass}`) return R(401, {});
    if (S.mode === 'off') return R(403, { error: { message: 'Gmail API has not been used', details: [{ reason: 'SERVICE_DISABLED' }] } });
    if (o.method === 'POST') { if (S.mode === 'cut') { S.draft = null; S.sent++; throw new TypeError('断'); } if (S.mode === 'fail') throw new TypeError('断'); S.draft = null; S.sent++; return R(200, { id: 'sent1' }); }
    if (/^.*\/messages\//.test(u)) return R(200, msg());
    return S.draft ? R(200, { id: 'd-123', message: S.draft }) : R(404, { error: { message: 'Requested entity was not found.' } });
  };
  const io = { fetch, token: async old => (old ? 'new' : 'old') }, go = (op, a = {}) => G.run(io, { op, draft: 'd-123', ...a });
  const seen = await go('read'); ok(seen.state === 'draft' && seen.to === 'a@x.com' && S.hits.length === 2, '凭证旧了换新的再读一次');
  S.draft = msg({ text: '被改了' }); const c = await go('send', { stamp: seen.stamp }); ok(c.changed && c.text === '被改了' && !S.sent, '草稿改过了：不发，把新的给用户看', c);
  ok((await go('send', {})).changed && !S.sent, '没说看过哪一版的不发');
  S.draft = msg({ head: { To: '' } }); ok(/收件人/.test(await why(async () => go('send', { stamp: (await go('read')).stamp }))) && !S.sent, '没收件人不发');
  S.draft = msg(); S.mode = 'fail'; ok(/没发出去/.test(await why(() => go('send', { stamp: seen.stamp }))) && S.sent === 0, '断了、草稿还在：说没发出去，不自己重发');
  S.mode = ''; const d = await go('send', { stamp: seen.stamp }); ok(d.state === 'sent' && d.msg === 'sent1' && S.sent === 1 && S.hits.filter(x => x[0] === 'POST').every(x => x[1] === 'drafts/send' && x[2] === '{"id":"d-123"}'), '发的是 Gmail 里原封那一份', S.hits.at(-1));
  ok((await go('send', { stamp: seen.stamp })).state === 'gone' && S.sent === 1, '发过的再点不会发第二遍');
  S.draft = msg(); S.mode = 'cut'; ok((await go('send', { stamp: seen.stamp })).state === 'sent' && S.sent === 2, '断在半路、草稿没了：就是发出去了');
  S.draft = msg(); S.mode = 'off'; ok(/打开 Gmail API/.test(await why(() => go('read'))), '后台没开接口：说去哪开'); S.mode = '';
  ok(/没有这封信/.test(await why(() => G.run(io, { op: 'send', draft: '../x' }))) && /不认得/.test(await why(() => go('trash'))), '编号乱写、别的动作都不认');

  // ---- 谁写了哪封
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-mails-')), B = G.book(() => path.join(dir, 'mails'));
  try {
    const one = G.draftOf({}, '{"id":"r-55","viewUrl":"https://mail.google.com/mail/#drafts/1","plaintextBody":"密"}');
    ok(one.draft === 'r-55' && !G.draftOf({}, '好') && G.draftOf({ draftId: 'r-55' }, '好').draft === 'r-55' && !G.draftOf({}, '{"id":"r-55","viewUrl":"https://evil.com"}').url, '认得出是哪封，别处的网址不要');
    B.wrote(one, { server: 'm-g', bot: 'b1', at: '2026-01-01T00:00:00Z' }); B.set('r-55', { state: 'off' }); B.wrote({ draft: 'r-55', url: '' }, { server: 'm-g', bot: 'b1', at: '2026-01-02T00:00:00Z' });
    const l = B.of(b => b === 'b1'); ok(l.length === 1 && l[0].state === 'draft' && l[0].url && l[0].at.startsWith('2026-01-02') && !B.of(() => false).length && !JSON.stringify(l).includes('密'), '改同一封还是一张；内容不存', l);
    B.prune(Date.parse('2026-02-01')); ok(!B.of(() => true).length, '老的清掉');

    // ---- 从 Mass 这边：只有登着 Gmail 的那条能走，bot 的 outside 里没有发
    const url = M.KNOWN.find(k => k.id === 'gmail').url, conns = [{ id: 'm-g', name: 'Gmail', url, login: true }, { id: 'm-x', name: '乙', url: 'https://x.com/mcp', login: true }], asked = [];
    S.draft = msg(); S.sent = 0; const mk = away => M.make({ file: () => path.join(dir, 'o.json'), conns: () => conns, fetch, seal: s => s, unseal: s => s, away: () => away, auth: { token: io.token, want: () => [], view: () => ({ loggedIn: !away }), secrets: () => [] } });
    const here = mk(null), far = mk({ id: 'p', name: '那台', ask: async q => { asked.push(q); return here.answer(q, '我'); } });
    const st = (await far.mail('m-g', { op: 'read', draft: 'd-123', extra: 1 })).stamp; ok(asked[0].op === 'mail' && asked[0].q.extra === undefined && !S.sent, '登录在另一台：去问那台');
    ok((await far.mail('m-g', { op: 'send', draft: 'd-123', stamp: st })).state === 'sent' && S.sent === 1, '从这台点，那台发');
    ok(/不在/.test(await why(() => here.mail('m-x', { op: 'read', draft: 'd-123' }))) && /action/.test(await why(() => here.run({ action: 'mail', op: 'send', draft: 'd-123' }))) && !M.KNOWN.find(k => k.id === 'gmail').only.some(t => /send|reply|forward/.test(t)), 'bot 调不到发送');
    ok(here.drafted({ action: 'call', server: 'Gmail', tool: 'create_draft' }) === 'm-g' && !here.drafted({ action: 'call', server: '乙', tool: 'create_draft' }) && !here.drafted({ action: 'call', server: 'Gmail', tool: 'get_draft' }), '只有写草稿才摆出来');
    const old = mk({ id: 'p', name: '那台', ask: async () => { throw new Error('不认得要做什么'); } }); ok(/那台 上的 Mass 要先更新/.test(await why(() => old.mail('m-g', { op: 'read', draft: 'd-123' }))), '那台版本旧：说清楚');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `${bad} 项没过` : `对话里发信：${n} 项全过`); process.exit(bad ? 1 : 0);
})();
