// node scripts/mcpauth-test.cjs
// 外面的 MCP 网页登录：起一个本机的假服务（MCP + 登录），照授权的规矩一条条查；「浏览器」是假的。再过一遍真的 main.js。凭证全是假的，不上网。
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm'), crypto = require('crypto'), Module = require('module');
const SRC = path.join(__dirname, '..', 'src'), MAIN = path.join(SRC, 'main.js'), A = require(path.join(SRC, 'mcpauth.js')), M = require(path.join(SRC, 'mcpout.js')), link = require(path.join(SRC, 'link.js')), ais = require(path.join(SRC, 'ais.js'));
let bad = 0;
const ok = (name, cond, more) => { if (!cond) bad++; console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : typeof more === 'string' ? more : JSON.stringify(more) ?? ''); };
const why = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const nap = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 200; i++) { if (await f()) return true; await nap(10); } return false; };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-mcpauth-'));

// ---------------------------------------------------------------- 假的服务：/mcp 是 MCP，别的是登录
let ORIGIN = '';
const S = { on: true, prm: {}, as: {}, says: true, clients: {}, codes: {}, live: new Map(), fresh: new Map(), hits: [], done: 0, revoked: [], secs: 3600, need: '', regs: 0, renews: 0, down: false, dead: false, secret: '' };
const TOOLS = [{ name: 'look', description: '看', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', c => { raw += c; }); req.on('end', () => {
    const u = new URL(req.url, ORIGIN), h = req.headers, json = (s, o, head = {}) => { res.writeHead(s, { 'Content-Type': 'application/json', ...head }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/mcp') {
      const m = JSON.parse(raw || '{}'), pass = (h.authorization || '').replace('Bearer ', ''); S.hits.push({ method: m.method, pass, q: u.search });
      if (S.on && !S.live.has(pass)) return json(401, {}, S.says ? { 'WWW-Authenticate': `Bearer realm="OAuth", resource_metadata="${ORIGIN}/about", scope="user:read account:read"` } : {});
      if (m.method === 'tools/call' && S.need && !S.live.get(pass).includes(S.need)) return json(403, {}, { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${S.need}"` });
      if (m.id === undefined) { res.writeHead(202); return res.end(); }
      if (m.method === 'tools/call') S.done++;
      return json(200, { jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18' } : m.method === 'tools/list' ? { tools: TOOLS } : { content: [{ type: 'text', text: `好，${pass}` }] } });
    }
    if (u.pathname === '/about' || u.pathname.startsWith('/.well-known/oauth-protected-resource')) return S.prm ? json(200, { resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN], scopes_supported: ['user:read'], ...S.prm }) : json(404, {});
    if (u.pathname === '/.well-known/oauth-authorization-server') return S.as ? json(200, { issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/authorize`, token_endpoint: `${ORIGIN}/token`, registration_endpoint: `${ORIGIN}/register`, revocation_endpoint: `${ORIGIN}/revoke`, code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true, scopes_supported: ['user:read', 'account:read', 'offline_access', 'page.read', 'dns.read'], ...S.as }) : json(404, {});
    if (u.pathname === '/register') { S.regs++; const b = JSON.parse(raw); if (S.noreg) return json(403, {}); const id = `c${S.regs}`; S.clients[id] = b; return json(201, { client_id: id, ...(S.secret ? { client_secret: S.secret, token_endpoint_auth_method: 'client_secret_basic' } : {}) }); }
    const f = new URLSearchParams(raw);
    if (u.pathname === '/revoke') { S.revoked.push(f.get('token')); return json(200, {}); }
    if (u.pathname === '/token') {
      S.form = Object.fromEntries(f);
      if (S.down) return req.socket.destroy();
      if (S.secret && h.authorization !== `Basic ${Buffer.from(`${Object.keys(S.clients).pop()}:${encodeURIComponent(S.secret)}`).toString('base64')}`) return json(401, { error: 'invalid_client' });
      if (f.get('resource') !== `${ORIGIN}/mcp`) return json(400, { error: 'invalid_target' });
      let scope;
      if (f.get('grant_type') === 'authorization_code') {
        const c = S.codes[f.get('code')]; delete S.codes[f.get('code')];
        if (!c || c.redirect_uri !== f.get('redirect_uri') || (!S.secret && c.client_id !== f.get('client_id')) || crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== c.code_challenge) return json(400, { error: 'invalid_grant' });
        scope = c.scope;
      } else { S.renews++; scope = S.fresh.get(f.get('refresh_token')); S.fresh.delete(f.get('refresh_token')); if (!scope || S.dead) return json(400, { error: 'invalid_grant' }); }
      const token = `tok-${crypto.randomBytes(6).toString('hex')}`, refresh = `ref-${crypto.randomBytes(6).toString('hex')}`;
      S.live.set(token, scope); S.fresh.set(refresh, scope);
      return setTimeout(() => json(200, { access_token: token, token_type: 'bearer', expires_in: S.secs, refresh_token: refresh, scope }), 20);
    }
    json(404, {});
  });
});
/** 假浏览器：登录页照规矩查一遍参数，按 act 点允许、不允许…… */
let seen = null, act = 'yes';
async function browser(link) {
  const u = new URL(link), q = Object.fromEntries(u.searchParams), back = new URL(q.redirect_uri); seen = { link, q };
  if (act === 'never') return;
  const go = async p => { for (const [k, v] of Object.entries(p)) back.searchParams.set(k, v); const r = await fetch(back); return { status: r.status, text: await r.text() }; };
  if (act === 'no') return void (seen.page = await go({ error: 'access_denied', state: q.state, iss: ORIGIN }));
  const code = crypto.randomBytes(8).toString('hex'); S.codes[code] = q;
  if (act === 'fake') { seen.fake = await go({ code: 'x', state: 'wrong', iss: ORIGIN }); act = 'yes'; }
  seen.page = await go({ code, state: q.state, ...(act === 'noiss' ? {} : { iss: act === 'otheriss' ? 'https://evil.example' : ORIGIN }) });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); ORIGIN = `http://127.0.0.1:${server.address().port}`;
  const url = `${ORIGIN}/mcp`, d = { id: 'm-a', name: '甲', url, login: true };

  // ---- 认出去哪登录
  const c = A.challenge('Bearer realm="OAuth", error="insufficient_scope", scope="a:b c.d", resource_metadata=https://x.com/y');
  ok('说明：引号、没引号的都认', c.scope === 'a:b c.d' && c.error === 'insufficient_scope' && c.resource_metadata === 'https://x.com/y', c);
  const find = (says = {}) => A.find({ url, says, fetch });
  const how = await find({ resource_metadata: `${ORIGIN}/about`, scope: 'user:read account:read' });
  ok('找：照它说的地方，要它说的权限', how?.token === `${ORIGIN}/token` && how.scopes.join() === 'user:read,account:read' && how.resource === url, how);
  ok('找：没说就去老地方', (await find())?.scopes.join() === 'user:read');
  S.prm = null; ok('找：没有第一份说明的老服务，登录在它自己那', (await find())?.issuer === ORIGIN); S.prm = {};
  S.prm = { resource: 'https://other.example/mcp' }; ok('找：说明写的是别的服务，不去', await find() === null); S.prm = { resource: `${ORIGIN}/mc` }; ok('找：名字只像一半的也不算', await find() === null); S.prm = {};
  S.prm = { authorization_servers: ['http://login.example'] }; ok('找：登录的地方不是 https，不去', await find() === null); S.prm = {};
  for (const [name, as] of [['发证的名字对不上', { issuer: 'https://evil.example' }], ['不支持 PKCE', { code_challenge_methods_supported: undefined }], ['不让自己登记', { registration_endpoint: undefined }], ['换凭证的地址不是 https', { token_endpoint: 'http://a.example/t' }]]) { S.as = as; ok(`找：${name}，当没有网页登录`, await find() === null); } S.as = {};
  // 不让登记、但认身份说明的（Leonardo）
  S.as = { registration_endpoint: undefined, client_id_metadata_document_supported: true };
  const card = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'mcp-client.json'), 'utf8')), carded = await find();
  ok('身份说明：编号就是它自己的地址，口子对得上', card.client_id === A.CARD && card.redirect_uris.includes(`http://127.0.0.1:${A.PORT}/callback`) && card.token_endpoint_auth_method === 'none', card);
  ok('找：不让登记但认身份说明的，也能登录；两样都行的还是登记', carded?.card === true && !carded.register && (S.as = { client_id_metadata_document_supported: true }, (await find()).card === false));
  S.as = { registration_endpoint: undefined, client_id_metadata_document_supported: true };
  { const free = await new Promise(r => { const t = http.createServer(() => {}); t.once('error', () => r(false)); t.listen(A.PORT, '127.0.0.1', () => t.close(() => r(true))); });   // 这台正好有别的程序占着就不查这一条
    const kept = {}, regs = S.regs, X = A.make({ fetch, openUrl: browser, load: id => kept[id] || null, save: (id, v) => { kept[id] = v; } });
    await (await X.start(d, {})).done; const port = new URL(seen.q.redirect_uri).port;
    ok('身份说明：不登记，报地址，登得上', S.regs === regs && seen.q.client_id === A.CARD && !!(await X.token(d)) && X.view(d).loggedIn, seen.q);
    ok('身份说明：用写明的那个口子', !free || port === String(A.PORT), port);
    kept['m-a'].expiresAt = 1; const first = kept['m-a'].token; ok('身份说明：到期了照样能续', (await X.token(d)) !== first && kept['m-a'].client.id === A.CARD);
    const busy = http.createServer(() => {}); await new Promise(r => { busy.once('error', r); busy.listen(A.PORT, '127.0.0.1', r); });
    await (await X.start(d, {})).done; ok('身份说明：那个口子被占了，换一个也登得上', new URL(seen.q.redirect_uri).port !== String(A.PORT) && X.view(d).loggedIn, seen.q.redirect_uri); busy.close(); }
  S.as = {}; S.regs = 0; S.renews = 0;
  ok('权限：常用的只要它有的，能续期就要续期', A.wants(how, ['page.read', '没有的']).join() === 'user:read,account:read,page.read,offline_access');

  // ---- 登录
  const box = {}; let clock = Date.now(), marks = 0;
  const auth = A.make({ fetch, openUrl: browser, load: id => (box[id] ? JSON.parse(box[id]) : null), save: (id, v) => { if (v) box[id] = JSON.stringify(v); else delete box[id]; }, changed: () => { marks++; }, now: () => clock, wait: 400 });
  const login = async (o = {}) => { const { done } = await auth.start(d, { says: { resource_metadata: `${ORIGIN}/about`, scope: 'user:read account:read' }, scopes: ['page.read'], ...o }); return done; };
  act = 'fake'; await login();
  ok('登录：网页的参数齐，只用 S256', seen.q.response_type === 'code' && seen.q.code_challenge_method === 'S256' && seen.q.resource === url && seen.q.state.length > 40 && seen.q.scope === 'user:read account:read page.read offline_access', seen.q);
  ok('登录：只在本机收，登记的就是这个口子', /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(seen.q.redirect_uri) && S.clients[seen.q.client_id].redirect_uris[0] === seen.q.redirect_uri && S.clients[seen.q.client_id].token_endpoint_auth_method === 'none');
  ok('登录：暗号不对的撞进来，不理也不搅黄', seen.fake.status === 404 && auth.view(d).loggedIn);
  ok('登录：换好了凭证网页才说好了', /登录好了/.test(seen.page.text) && S.live.has(await auth.token(d)));
  ok('登录：收授权码的口子关了', await until(() => fetch(seen.q.redirect_uri).then(() => false, () => true)));
  ok('凭证只给当初登录的那个地址', await auth.token({ ...d, url: 'https://evil.example/mcp' }) === '' && !auth.view({ ...d, url: 'https://evil.example/mcp' }).loggedIn);
  const kept = box['m-a'];
  for (const [a, re, name] of [['no', /没点允许/, '点了不允许'], ['otheriss', /不是登录的那一家/, '回来的是别家'], ['noiss', /不是登录的那一家/, '该报名字的没报']]) { act = a; const e = await why(login); ok(`登录：${name}，说清楚，原来的还在`, re.test(e) && re.test(auth.view(d).login.error) && box['m-a'] === kept && /没登录成/.test(seen.page.text), e); }
  act = 'never'; let p = why(login); await until(() => auth.view(d).login?.active); ok('登录：等的时候能重开网页', auth.page('m-a') === seen.link); auth.stop('m-a'); ok('登录：取消了就不等，也不算出错', await p === '取消了' && auth.view(d).login === null && auth.page('m-a') === '');
  ok('登录：一直没点，到点停', /太久/.test(await why(login)));
  p = why(login); await until(() => auth.view(d).login?.active); act = 'yes'; await login(); ok('登录：连点两下，只认后一次', await p === '取消了' && auth.view(d).loggedIn && auth.view(d).login === null);
  S.noreg = true; ok('登录：不让登记，说出来', /登记/.test(await why(login))); S.noreg = false;
  S.secret = 'shh/+'; await login(); ok('登录：给了密码的照它说的带', S.live.has(await auth.token(d)) && auth.secrets('m-a').includes('shh/+')); 
  S.secret = ''; await login();

  // ---- 续
  let t0 = await auth.token(d); clock += 3500e3; S.renews = 0;
  const got = await Promise.all([auth.token(d), auth.token(d), auth.token(d)]);
  ok('续：到点前没动，快到期几处一起要只续一次', S.renews === 0 || S.renews === 1, S.renews); clock += 90e3;
  const g2 = await Promise.all([auth.token(d), auth.token(d), auth.token(d)]); ok('续：换了新的，三处拿到同一个', S.renews === 1 && new Set(g2).size === 1 && g2[0] !== t0 && got.length === 3, S.renews);
  ok('续：旧的说不行时，别处已经换过就直接给新的', await auth.token(d, t0) === g2[0] && S.renews === 1);
  clock += 3550e3; S.down = true; ok('续：连不上，没到期先用手上的', await auth.token(d) === g2[0]); clock += 100e3; ok('续：连不上，也过期了，说连不上，不当没登录', /连不上/.test(await why(() => auth.token(d))) && auth.view(d).loggedIn); S.down = false;
  ok('续：连上了接着续', (await auth.token(d)) !== g2[0]);
  S.dead = true; clock += 4000e3; ok('续：那头不认了，标过期', await auth.token(d) === '' && auth.view(d).expired && !auth.view(d).loggedIn); S.dead = false;
  await login(); ok('续：再登录就好了', auth.view(d).loggedIn && !auth.view(d).expired);

  // ---- 连 MCP
  const LOCK = { seal: s => `锁${Buffer.from(s).toString('base64')}`, unseal: s => Buffer.from(s.slice(1), 'base64').toString() };
  const book = M.make({ file: () => path.join(root, 'o.json'), conns: () => [d], fetch, ...LOCK, auth: { token: (x, o) => auth.token(x, o), want: (x, s) => auth.want(x, s), view: x => auth.view(x), secrets: x => auth.secrets(x.id) } });
  const call = () => book.run({ action: 'call', tool: 'look', args: {} });
  ok('连：带着凭证；它把凭证说出来也遮掉', await call() === '好，***');
  S.live.clear(); let n = S.done; S.renews = 0; ok('连：凭证突然不行了，续一次接着做，只做一遍', await call() === '好，***' && S.done === n + 1 && S.renews === 1);
  S.need = 'dns.read'; let e = await why(call); ok('权限不够：说差哪个，请用户点，不自己开网页', /dns\.read/.test(e) && /再登录一次/.test(e) && auth.view(d).more.join() === 'dns.read', e);
  await login(); ok('再登录：连那个权限一起要，之后就能用', seen.q.scope.split(' ').includes('dns.read') && !auth.view(d).more.length && await call() === '好，***', seen.q.scope); S.need = '';
  // ---- 只在一台登录，另一台请它代查：真走局域网那条路
  {
    const two = { on: true }, plain = { seal: s => s, unseal: s => s }, none = { token: async () => '', want: () => [], view: () => ({ loggedIn: false, expired: false, more: [], login: null }), secrets: () => [] };
    const owner = M.make({ file: () => path.join(root, 'owner.json'), conns: () => [d], fetch, ...plain, auth: { token: (c, old) => auth.token(c, old), want: (c, s) => auth.want(c, s), view: c => auth.view(c), secrets: c => auth.secrets(c.id) } });
    const door = link.serve({ key: () => 'kk', onEvent() {}, onAsk: q => owner.answer(q, `${q.who}（乙机）`), port: 0, host: '127.0.0.1' }); await until(() => door.port);
    const peer = { id: 'two', name: '甲机', lan: { ips: ['127.0.0.1'], port: door.port, key: 'kk' } };
    const guest = M.make({ file: () => path.join(root, 'guest.json'), conns: () => [d], fetch, ...plain, auth: none, away: () => (two.on ? { id: peer.id, name: peer.name, ask: q => link.ask(peer, q, { timeout: 500 }) } : null) });
    const got = await guest.look(d); ok('代查：工具单是那台的，开关也是那台的', got.length === 1 && got[0].name === 'look' && got[0].on === true && owner.mine().join() === 'm-a' && !guest.mine().length, got);
    let gi = guest.items()[0]; ok('代查：名册里写登录在哪台', gi.auth.via === '甲机' && !gi.auth.loggedIn && gi.tools[0].on && !gi.error, gi);
    const roster = ais.roster({ own: [], mcps: guest.items(), notes: [], plugins: [], login: {}, colab: {}, has: () => false, models: [], hidden: [], sees: () => false, quota: () => null, off: () => 0, bots: [], devices: [], me: 'x' }).find(x => x.id === 'm-a'); ok('代查：算能用', roster.tone === 'ok' && roster.via === '甲机', roster);
    ok('代查：调得动，凭证没过来', await guest.run({ action: 'call', server: '甲', tool: 'look', args: {} }, '老克') === '好，***' && !fs.existsSync(path.join(root, 'guest.json')) && JSON.parse(fs.readFileSync(path.join(root, 'owner.json'), 'utf8'))['m-a'].last.who === '老克（乙机）');
    owner.set('m-a', 'look', false); let e2 = await why(() => guest.run({ action: 'call', tool: 'look' })); ok('代查：那台关了的，这台用不了，也开不了', /甲机 上.*没开/.test(e2) && /甲机/.test(await why(async () => guest.set('m-a', 'look', true))), e2);
    ok('代查：列出来写着没开', JSON.parse(await guest.run({ action: 'list' }))[0].off.join() === 'look'); owner.set('m-a', 'look', true);
    ok('代查：地址不一样、不是登录的那种，不答', /没登录/.test(await why(() => owner.answer({ op: 'tools', id: 'm-a', url: 'https://evil.example/mcp' }))) && /没登录/.test(await why(() => guest.answer({ op: 'tools', id: 'm-a', url: d.url }))));
    door.close(); peer.lan.port = 1; e2 = await why(() => guest.run({ action: 'call', tool: 'look' })); await why(() => guest.look(d)); ok('代查：那台没开，说清楚登录在哪', /登录在 甲机/.test(e2) && /连不上/.test(guest.items()[0].error), e2);
    two.on = false; ok('代查：哪台都没登录，还是叫用户登录', /点登录/.test(await why(() => guest.run({ action: 'call', tool: 'look' }))));
  }

  S.live.clear(); S.dead = true; e = await why(call); ok('续不上：叫用户重新登录', /重新登录/.test(e), e); S.dead = false;
  n = S.hits.length; ok('没登录：不去敲那头的门', /AI/.test(await why(call)) && S.hits.length === n);
  await login(); const last = await auth.token(d), ref = auth.secrets('m-a')[1]; await auth.drop('m-a'); ok('移出：告诉那头作废，这台删干净', S.revoked.includes(ref) && !box['m-a'] && last && marks > 0);

  // ---- 主程序：真的 main.js，electron 和引擎是假的
  const user = path.join(root, 'user'), data = path.join(root, 'data'), handlers = {}, b64 = s => Buffer.from(s).toString('base64'), far = [];
  fs.mkdirSync(user, { recursive: true }); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(user, 'device.json'), '{"id":"aaaa1111","name":"甲机"}'); fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({ dataDir: data, screenshot: false }));
  const wire = (u, o) => {   // 真 GitHub 不去：接到假服务上，记下带了什么
    if (!String(u).startsWith('https://api.githubcopilot.com/')) return String(u).startsWith(ORIGIN) || /127\.0\.0\.1/.test(u) ? fetch(u, o) : Promise.reject(new TypeError('不上网'));
    far.push({ u: String(u), h: o.headers }); return fetch(`${ORIGIN}/mcp`, o);
  };
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => user, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, net: { fetch: wire }, shell: { openExternal: async u => { opened.push(u); await browser(u); } }, clipboard: { writeText() {} },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(b64(s)), decryptString: buf => Buffer.from(buf.toString(), 'base64').toString() },
    Notification: class { static isSupported() { return false; } }, BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  }, opened = [];
  const req = Module.createRequire(MAIN), mod = { exports: {} };
  vm.compileFunction(fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, redact, mcpApi, ownMcps, savedKey, githubPath, askedFrom };', ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, { env: {}, argv: [], platform: process.platform, pid: process.pid }, { log() {}, error() {} });
  const X = mod.exports; X.setEngine({ runnableModels: () => [], knownModels: () => [], setOwn: async () => {}, setKey() {}, refreshModels: async () => true, vendors: () => ({}), canSee: () => false, readMessages: () => [], quotaAsks: () => ({}) });
  const run = async (op, a) => { const v = await handlers.ais(null, op, a); if (!v.ok) throw new Error(v.error); return v.value; }, at = async id => (await run('view')).items.find(x => x.id === id);
  S.says = false; S.prm = null; S.as = null; ok('接：没有网页登录的，改成要 key，不存', (await run('link', { url })).needKey === true && !X.ownMcps().length); S.says = true; S.prm = {}; S.as = {};
  act = 'never'; const l = await run('link', { url, name: '甲' }); let i = await at(l.id);
  ok('接：不用填 key，开了浏览器就返回，名册里写着在等', l.waiting && opened.length === 1 && i.web && i.login.active && !i.loggedIn && i.state === '等浏览器授权' && i.tone === 'off', i);
  await run('page', { id: l.id }); ok('登录页关了能再开', opened[1] === opened[0]);
  await run('cancel', { id: l.id }); i = await at(l.id); ok('取消：还在名册里，能再登录', i?.state === '没登录' && !i.login && !i.loggedIn);
  // 别台登着：走登记里的地址去问那台
  const box2 = [], door2 = link.serve({ key: () => 'kb', onEvent() {}, onAsk: async q => { box2.push(q); return q.op === 'tools' ? { tools: [{ name: 'execute', what: '什么都能干', read: false, on: true }], last: null } : '乙机查到的'; }, port: 0, host: '127.0.0.1' }); await until(() => door2.port);
  fs.mkdirSync(path.join(data, 'devices'), { recursive: true }); const devAt = path.join(data, 'devices', 'bbbb2222.json');
  fs.writeFileSync(devAt, JSON.stringify({ id: 'bbbb2222', name: '乙机', lastSeen: new Date().toISOString(), outside: [l.id], lan: { ips: ['127.0.0.1'], port: door2.port, key: 'kb' } }));
  await at(l.id); ok('别台登着：这台显示能用，写着登录在哪', await until(async () => (i = await at(l.id)).tools.length === 1) && i.tone === 'ok' && i.via === '乙机' && !i.loggedIn && !i.state, i);
  ok('别台登着：别的 AI 在这台照样能调', await X.mcpApi.outside({ who: 'Codex', action: 'call', tool: 'execute', args: { a: 1 } }) === '乙机查到的' && box2.at(-1).args.a === 1 && box2.at(-1).from === 'aaaa1111' && /乙机/.test((await X.mcpApi.ais({ only: '工具' }))[0].how) && /乙机/.test(await why(() => run('tool', { id: l.id, name: 'execute', on: false }))), box2);
  door2.close(); fs.rmSync(devAt); i = await at(l.id); ok('那台登出了：回到没登录', i.state === '没登录' && !i.via && !i.tools.length, i);
  act = 'yes'; await run('login', { id: l.id }); ok('登录：点完允许自己连上，工具出来了', await until(async () => (i = await at(l.id)).tone === 'ok' && i.tools.length === 1 && i.loggedIn && !i.login), i);
  // 这台登着：别台来问就答，记下是谁从哪台问的
  fs.mkdirSync(path.join(data, 'devices'), { recursive: true }); const dev = o => fs.writeFileSync(path.join(data, 'devices', 'bbbb2222.json'), JSON.stringify({ id: 'bbbb2222', name: '乙机', lastSeen: new Date().toISOString(), ...o })); dev({});
  const q = { type: 'outside', from: 'bbbb2222', id: l.id, url: X.ownMcps()[0].url }; ok('别台来问：给工具单、代它调', (await X.askedFrom({ ...q, op: 'tools' })).tools[0].on === true && await X.askedFrom({ ...q, op: 'call', tool: 'look', args: {}, who: '小测' }) === '好，***' && (await at(l.id)).last.who === '小测（乙机）' && /不认得/.test(await why(async () => X.askedFrom({ ...q, type: 'other' }))));
  const tok = [...S.live.keys()].pop(), files = fs.readdirSync(user).filter(f => fs.statSync(path.join(user, f)).isFile()).map(f => fs.readFileSync(path.join(user, f), 'utf8')).join('\n');
  ok('凭证：不在界面数据里、不明文落盘、不进会同步的那条、进记录前遮掉', !JSON.stringify(await run('view')).includes(tok) && !files.includes(tok) && !/tok-|ref-/.test(X.savedKey(l.id)) && JSON.parse(X.savedKey(l.id)).login === true && X.redact(`用 ${tok}`) === '用 ***', X.savedKey(l.id));
  ok('别的 AI 能调；名册里说能用', await X.mcpApi.outside({ who: 'Codex', action: 'call', tool: 'look', args: {} }) === '好，***' && (await X.mcpApi.ais({ only: '工具' }))[0].usable === '能用');
  S.need = 'dns.read'; await why(() => X.mcpApi.outside({ who: 'Codex', action: 'call', tool: 'look' })); i = await at(l.id); n = opened.length; ok('权限不够：名册里标着差什么，没有自己弹网页', i.state === '要多给权限' && i.more.join() === 'dns.read' && opened.length === n, i); S.need = '';
  ok('网页登录的不能塞 key；同一家不接两次', /网页登录/.test(await why(() => run('key', { id: l.id, key: 'abc' }))) && /接过/.test(await why(() => run('link', { url }))));
  // GitHub：用 Mass 登着的那个
  const gh = 'gho-fake-token'; fs.mkdirSync(path.dirname(X.githubPath()), { recursive: true }); fs.writeFileSync(X.githubPath(), JSON.stringify({ login: 'someone', token: b64(b64(gh)) })); S.live.set(gh, 'repo');
  // 不登录也应门、但登录了才有额度的（Exa、Pika）：选它就带去登录
  { S.on = false; act = 'yes'; M.KNOWN.push({ id: 'tt', of: '试', name: '丙', url: `${ORIGIN}/mcp?open=1`, login: true }, { id: 'tu', of: '试', name: '丁', url: `${ORIGIN}/mcp?open=2` });
    const was = opened.length, t = await run('link', { from: 'tt' }), up = await until(async () => (await at(t.id)).loggedIn);
    ok('不登录也应门的：点了名要登录的，直接去登录', t.waiting === true && opened.length === was + 1 && up, t);
    const v = await run('link', { from: 'tu' }); ok('不登录也应门的：没点名的，直接接上，不开网页', v.tools === 1 && opened.length === was + 1 && !(await at(v.id)).web, v);
    await run('drop', { id: t.id }); await run('drop', { id: v.id }); M.KNOWN.splice(-2); S.on = true; }
  // 不让程序自己登记的（Google）：用户填编号，一家填过别的几家接着用
  { S.on = false; S.as = { registration_endpoint: undefined }; act = 'yes'; const K = (id, n) => ({ id, of: '试', name: id, url: `${ORIGIN}/mcp?app=${n}`, app: 'google', scopes: ['mail.read'], only: ['look'] }), was = S.regs, A1 = { appId: '1-a.apps.googleusercontent.com', appSecret: 'GOCSPX-fake1' }, up = id => until(async () => (await at(id)).loggedIn);
    M.KNOWN.push(K('ga', 1), K('gb', 2)); TOOLS.push({ name: 'send_message', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } });
    ok('编号：没填过先要，填错不存', (await run('link', { from: 'ga' })).needApp === true && /googleusercontent/.test(await why(() => run('link', { from: 'ga', appId: 'x', appSecret: 'y' }))) && !X.ownMcps().some(x => x.app));
    const a = await run('link', { from: 'ga', ...A1 }), fine = await up(a.id), q1 = seen.q;
    ok('编号：拿它去登录，不登记；要能自己续的凭证，只要写明的权限', a.waiting && fine && S.regs === was && q1.client_id === A1.appId && q1.access_type === 'offline' && q1.prompt === 'consent' && q1.scope === 'mail.read' && S.form.client_secret === A1.appSecret, q1);
    ok('编号：没列出来的工具看不到也调不动', (await until(async () => (await at(a.id)).tools.length)) && (await at(a.id)).tools.map(t => t.name).join() === 'look' && /没有「send_message」/.test(await why(() => X.mcpApi.outside({ who: 'Codex', action: 'call', server: 'ga', tool: 'send_message', args: {} }))));
    ok('编号：密钥不在界面数据里、不明文落盘、进记录前遮掉', !JSON.stringify(await run('view')).includes(A1.appSecret) && !fs.readFileSync(path.join(user, 'keys.json'), 'utf8').includes(A1.appSecret) && X.redact(`用 ${A1.appSecret}`) === '用 ***');
    const b = await run('link', { from: 'gb' }); ok('编号：第二家不用再填', b.waiting && await up(b.id) && seen.q.client_id === A1.appId);
    await run('app', { id: b.id, appId: '2-b.apps.googleusercontent.com', appSecret: 'GOCSPX-fake2' }); ok('编号：换一个，几家一起换，这家重新登录', await up(b.id) && seen.q.client_id.startsWith('2-b') && X.ownMcps().filter(x => x.app).every(x => x.app.secret === 'GOCSPX-fake2') && !(await at(a.id)).loggedIn);
    await run('drop', { id: a.id }); await run('drop', { id: b.id }); M.KNOWN.splice(-2); TOOLS.pop(); S.on = true; S.as = {}; }
  n = opened.length; const regs = S.regs, g = await run('link', { from: 'github' }); i = await at(g.id);
  ok('GitHub：Mass 登着就直接接上，不开网页也不登记', g.tools === 1 && opened.length === n && S.regs === regs && i.github && i.tone === 'ok', i);
  ok('GitHub：凭证只带去它自己的地址，点名要看 Actions', far.length && far.every(x => x.h.Authorization === `Bearer ${gh}` && /actions/.test(x.h['X-MCP-Toolsets'])) && S.hits.filter(x => x.pass === gh).length === far.length && !/gho-/.test(X.savedKey(g.id)));
  ok('GitHub：长得像的地址不给', !M.isGitHub('https://api.githubcopilot.com.evil.example/mcp/') && !M.isGitHub('https://evil.example/api.githubcopilot.com') && M.isGitHub('https://api.githubcopilot.com/mcp/'));
  ok('GitHub：那头不认了，说重新登录', (S.live.delete(gh), /重新登录/.test(await why(() => run('try', { id: g.id })))));
  await run('drop', { id: g.id }); ok('GitHub：移出不动 Mass 自己的登录', fs.existsSync(X.githubPath()) && !(await at(g.id)));
  n = S.revoked.length; await run('drop', { id: l.id }); ok('移出：名册、权限、凭证都没了', !(await at(l.id)) && S.revoked.length === n + 1 && fs.readFileSync(path.join(user, 'outside-auth.json'), 'utf8').trim() === '{}' && fs.readFileSync(path.join(user, 'outside.json'), 'utf8').trim() === '{}');

  server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(bad ? `${bad} 项没过` : '全部通过'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
