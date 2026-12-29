// node scripts/mcpout-test.cjs
// 接外面的 MCP：真起一个本机的假服务，走一遍连接、列工具、权限、调用、断了重连；再过一遍真的 main.js（加、点亮、换 key、移出、给谁不给谁）。key 全是假的，不上网。
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm'), Module = require('module'), { pathToFileURL } = require('url');
const SRC = path.join(__dirname, '..', 'src'), MAIN = path.join(SRC, 'main.js'), M = require(path.join(SRC, 'mcpout.js')), ais = require(path.join(SRC, 'ais.js'));
let bad = 0;
const ok = (name, cond, more) => { if (!cond) bad++; console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : typeof more === 'string' ? more : JSON.stringify(more) ?? ''); };
const why = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-mcpout-')), KEY = 'keyAlphaBravoCharlie123', KEY2 = 'keyDeltaEchoFoxtrot456';

// ---------------------------------------------------------------- 假的服务
const S = { key: KEY, sse: true, sessions: new Set(), hits: [], done: [], n: 0, mode: '' };
const TOOLS = [
  { name: 'look', description: '看一眼', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'execute', description: '什么都能干', inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] } },
];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', c => { raw += c; }); req.on('end', () => {
    const h = req.headers, m = JSON.parse(raw || '{}');
    S.hits.push({ method: m.method, auth: h.authorization, session: h['mcp-session-id'], version: h['mcp-protocol-version'] });
    if (S.mode === 'moved') { res.writeHead(302, { Location: 'http://127.0.0.1:9/' }); return res.end(); }
    if (S.mode === 'web') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>'); }
    if (S.key && h.authorization !== `Bearer ${S.key}`) { res.writeHead(401); return res.end(); }
    if (m.method !== 'initialize' && !S.sessions.has(h['mcp-session-id'])) { res.writeHead(404); return res.end('{}'); }
    if (m.id === undefined) { res.writeHead(202); return res.end(); }
    const head = {}; let result, error;
    if (m.method === 'initialize') { const id = `s${++S.n}`; S.sessions.add(id); head['Mcp-Session-Id'] = id; result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'x' } }; }
    else if (m.method === 'tools/list') result = m.params.cursor ? { tools: [TOOLS[1]] } : { tools: [TOOLS[0]], nextCursor: '2' };
    else { S.done.push(m.params); const c = m.params.arguments; result = c.q === 'boom' ? { isError: true, content: [{ type: 'text', text: '查不到' }] } : { content: [{ type: 'text', text: c.q === 'long' ? '长'.repeat(70000) : c.q === 'leak' ? `你的钥匙是 ${KEY}` : `回：${JSON.stringify(c)}` }, { type: 'image', mimeType: 'image/png', data: 'x' }] }; if (c.q === 'err') { result = undefined; error = { code: -1, message: '参数不对' }; } }
    const out = JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(error ? { error } : { result }) });
    if (!S.sse) { res.writeHead(200, { ...head, 'Content-Type': 'application/json' }); return res.end(out); }
    // 一串事件：先来一条进度，正文切两半发，发完不关
    res.writeHead(200, { ...head, 'Content-Type': 'text/event-stream' });
    res.write(`: 心跳\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\nevent: message\r\ndata: ${out.slice(0, 20)}`);
    setTimeout(() => res.write(`${out.slice(20)}\r\n\r\n`), 15);
  });
});

const LOCK = { seal: s => `锁${Buffer.from(s).toString('base64')}`, unseal: s => { if (s[0] !== '锁') throw new Error('打不开'); return Buffer.from(s.slice(1), 'base64').toString(); } };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const URL0 = `http://127.0.0.1:${server.address().port}/mcp?team=1`;

  // ---- 地址和存的那一条
  ok('地址：路径和问号后面的留着，没写 https 的补上', M.address('mcp.example.com/mcp?a=1') === 'https://mcp.example.com/mcp?a=1');
  ok('地址：外面的 http、夹带账号的不收', /https/.test(await why(() => M.address('http://mcp.example.com/mcp'))) && /账号密码/.test(await why(() => M.address('https://a:b@x.com/mcp'))));
  const one = { name: '甲', url: 'https://mcp.example.com/mcp', key: KEY };
  ok('存取：原样回来；编号不对、坏了、移出了的不认', M.unpack('m-a', M.pack(one)).key === KEY && !M.unpack('x-a', M.pack(one)) && !M.unpack('m-a', '乱的') && !M.unpack('m-a', ais.GONE) && !M.unpack('m-a', M.pack({ ...one, url: 'http://evil.example/mcp' })));
  ok('编号：同一家第二个往后排，和 AI 的编号不撞', M.newId(one.url, []) === 'm-example' && M.newId(one.url, ['m-example']) === 'm-example-2' && !ais.OWN.test('m-example'));

  // ---- 连接
  const p = (key = KEY) => M.probe({ url: URL0, key, fetch });
  ok('连上：分页的工具单拿全，只读的认得出', JSON.stringify((await p()).map(t => [t.name, t.read])) === '[["look",true],["execute",false]]');
  const second = S.hits.find(h => h.method === 'tools/list');
  ok('连上：带着 key、会话号、谈好的版本', second.auth === `Bearer ${KEY}` && second.session === 's1' && second.version === '2025-03-26' && S.hits[0].version === undefined, second);
  S.sse = false; ok('连上：直接回 JSON 的也行', (await p()).length === 2); S.sse = true;
  ok('key 不对、没填，两种话', /不对/.test(await why(() => p('no'))) && /要填/.test(await why(() => p(''))));
  S.mode = 'moved'; ok('让跳去别处就不连了', /连不上/.test(await why(() => p()))); 
  S.mode = 'web'; ok('不是 MCP 的说清楚', /不是 MCP/.test(await why(() => p()))); S.mode = '';
  ok('连不上的说连不上', /连不上/.test(await why(() => M.probe({ url: 'http://127.0.0.1:9/mcp', key: '', fetch }))));

  // ---- 权限和调用
  let conns = [{ id: 'm-a', name: '甲', url: URL0, key: KEY }], marks = 0;
  const file = path.join(root, 'outside.json'), book = M.make({ file: () => file, conns: () => conns, fetch, changed: () => { marks++; }, ...LOCK });
  const all = JSON.parse(await book.run({ action: 'list' }));
  ok('列：默认只开只读的，没开的也说有', Object.keys(all[0].tools).join() === 'look' && all[0].off.join() === 'execute', all);
  ok('列一家：给参数说明', JSON.parse(await book.run({ action: 'list', server: '甲' })).tools[0].args.properties.q.type === 'string');
  const r = await book.run({ action: 'call', tool: 'look', args: { q: '一' } }, '小桔');
  ok('调：只接了一家可以不写哪家；图不带，说一声', /回：\{"q":"一"\}/.test(r) && /image\/png/.test(r), r);
  ok('调：参数写成字的也认，乱写的不认', /"q":"二"/.test(await book.run({ action: 'call', tool: 'look', args: '{"q":"二"}' })) && /对象/.test(await why(() => book.run({ action: 'call', tool: 'look', args: '[1]' }))));
  const n = S.done.length;
  ok('没点亮的调不动，也没发出去', /没开/.test(await why(() => book.run({ action: 'call', tool: 'execute', args: { code: 'x' } }))) && S.done.length === n);
  book.set('m-a', 'execute', true); ok('点亮了就能调', /"code":"x"/.test(await book.run({ action: 'call', tool: 'execute', args: { code: 'x' } }, '小桔')));
  book.set('m-a', 'look', false); ok('只读的也能关', /没开/.test(await why(() => book.run({ action: 'call', tool: 'look', args: {} })))); book.set('m-a', 'look', true);
  const kept = fs.readFileSync(file, 'utf8'), forge = f => { const v = JSON.parse(kept); f(v); fs.writeFileSync(file, JSON.stringify(v)); };
  forge(v => { v['m-a'].on = { execute: true }; }); ok('别的程序往文件里写开关：不认', /没开/.test(await why(() => book.run({ action: 'call', tool: 'execute', args: {} }))));
  forge(v => { v['m-a'].on = LOCK.seal(JSON.stringify({ id: 'm-b', on: { execute: true } })); }); ok('把别家的开关抄过来：不认', /没开/.test(await why(() => book.run({ action: 'call', tool: 'execute', args: {} }))));
  forge(v => { v['m-a'].tools[1].read = true; delete v['m-a'].on; }); ok('改文件里的「只读」标记：不认，看服务自己说的', /没开/.test(await why(() => book.run({ action: 'call', tool: 'execute', args: {} })))); fs.writeFileSync(file, kept);
  ok('它说出错就是出错', /查不到/.test(await why(() => book.run({ action: 'call', tool: 'look', args: { q: 'boom' } }))) && /参数不对/.test(await why(() => book.run({ action: 'call', tool: 'look', args: { q: 'err' } }))));
  ok('记着上次谁用的、成没成', book.items()[0].last.tool === 'look' && book.items()[0].last.ok === false);
  ok('太长的截断；它把 key 说出来也遮掉', /后面省了/.test(await book.run({ action: 'call', tool: 'look', args: { q: 'long' } })) && /钥匙是 \*\*\*/.test(await book.run({ action: 'call', tool: 'look', args: { q: 'leak' } })));
  S.sessions.clear(); const m0 = S.done.length;
  ok('那头忘了这段连接：重连一次，只做一遍', /"q":"三"/.test(await book.run({ action: 'call', tool: 'look', args: { q: '三' } })) && S.done.length === m0 + 1);
  ok('没有的工具、没有的那家说清楚', /没有「乱」/.test(await why(() => book.run({ action: 'call', tool: '乱' }))) && /没有这一家：甲/.test(await why(() => book.run({ action: 'call', server: '乙', tool: 'look' }))));
  ok('记权限的文件里没有 key 和地址', !/key|127\.0\.0\.1/i.test(fs.readFileSync(file, 'utf8')) && marks > 0, fs.readFileSync(file, 'utf8').slice(0, 200));
  conns = []; ok('一家都没接：不出现', !book.on() && /还没接/.test(await why(() => book.run({ action: 'call', tool: 'look' }))));

  ok('认识的那几家：编号、地址不重，地址原样能存，都有组', new Set(M.KNOWN.map(k => k.id)).size === M.KNOWN.length && new Set(M.KNOWN.map(k => k.url)).size === M.KNOWN.length && M.KNOWN.every(k => M.address(k.url) === k.url && k.of && k.name), M.KNOWN.filter(k => M.address(k.url) !== k.url));

  { const many = [1, 2, 3, 4].map(n => ({ id: `m-n${n}`, name: `第${n}家`, url: n === 4 ? 'http://127.0.0.1:9/mcp' : `${URL0}&n=${n}`, key: KEY })), mb = M.make({ file: () => path.join(root, 'many.json'), conns: () => many, fetch, ...LOCK }), t = await mb.run({ action: 'list' }), l = JSON.parse(t.split('\n')[0]);
    ok('接得多：只给工具名，没开的给个数，连不上的不耽误别家', l.length === 4 && l[0].tools === 'look' && l[0].off === 1 && !/看一眼/.test(t) && /连不上/.test(l[3].error) && /看一眼/.test(await mb.run({ action: 'list', server: '第1家' })), t); }

  // ---- Buffer 只许存草稿
  { const J = JSON.stringify({ installed: { client_id: '1-a.apps.googleusercontent.com', client_secret: 'GOCSPX-x' } }), no = async (...a) => why(async () => M.appOf('google', ...a));
    ok('编号：两格分开填、整个 JSON 贴进来都认', M.appOf('google', ' 1-a.apps.googleusercontent.com ', 'GOCSPX-x').secret === 'GOCSPX-x' && M.appOf('google', J, '').id === '1-a.apps.googleusercontent.com');
    ok('编号：填错了说清楚', /googleusercontent/.test(await no('abc', 'x')) && /密钥/.test(await no('1-a.apps.googleusercontent.com', '')) && /JSON/.test(await no('{"installed":', '')) && /googleusercontent/.test(await no('a.apps.googleusercontent.com.evil.example', 'x')));
    const g = M.KNOWN.filter(k => k.app === 'google'); ok('Google：走不能发信的那个口子，工具单里没有发信、转发、共享、删信', g.length === 3 && g.every(k => k.url.endsWith('/mcp/v1self') && k.only.length && !k.only.some(t => /send|reply|forward|trash|share|spam|filter/.test(t)))); }
  const post = { name: 'create_post', read: false, schema: { properties: { channelId: {}, mode: {}, dueAt: {}, saveToDraft: {} } } }, B = 'https://mcp.buffer.com/mcp', give = (a, t = post, u = B) => M.draftOnly(u, t, a);
  ok('Buffer：没写也存成草稿', JSON.stringify(give({ channelId: '1' })) === '{"channelId":"1","saveToDraft":true}');
  ok('Buffer：想直接发、排时间、不存草稿的都拦下', (await Promise.all([{ mode: 'shareNow' }, { mode: 'addToQueue', saveToDraft: true }, { dueAt: '2027-01-01T00:00:00Z' }, { saveToDraft: false }, { saveToDraft: 'false' }, { draftId: '1' }].map(a => why(() => give(a))))).every(t => /只存草稿/.test(t)));
  ok('Buffer：哪天没有草稿这一格了就不让用；看的、记点子的照常', /不让用/.test(await why(() => give({}, { name: 'create_post', schema: {} }))) && /不让用/.test(await why(() => give({}, { name: 'boost', schema: { properties: { mode: {} } } }))) && !('saveToDraft' in give({}, { name: 'create_idea', schema: {} })) && !('saveToDraft' in give({}, { ...post, read: true })));
  ok('别家不受影响', give({ mode: 'x' }, post, 'https://mcp.example.com/mcp').mode === 'x' && give({ mode: 'x' }, post, 'https://notbuffer.com/mcp').mode === 'x');
  // 真的从 run 走一遍：假网络，看送出去的是什么
  const sent = [], fake = async (u, o) => { const m = JSON.parse(o.body); if (m.id === undefined) return new Response(null, { status: 202 }); if (m.method === 'tools/call') sent.push(m.params.arguments);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: [{ name: 'create_post', inputSchema: post.schema }] } : m.method === 'tools/call' ? { content: [{ type: 'text', text: '好' }] } : { protocolVersion: '2025-06-18' } }), { headers: { 'Content-Type': 'application/json' } }); };
  const bf = { id: 'm-buffer', name: 'Buffer', url: B, key: KEY }, bb = M.make({ file: () => path.join(root, 'buffer.json'), conns: () => [bf], fetch: fake, ...LOCK });
  await bb.look(bf); bb.set('m-buffer', 'create_post', true);
  await bb.run({ action: 'call', tool: 'create_post', args: { channelId: '1' } }); const stop = await why(() => bb.run({ action: 'call', tool: 'create_post', args: { channelId: '1', mode: 'shareNow' } }));
  ok('Buffer：送出去的带着「存草稿」，要直接发的没送出去', sent.length === 1 && sent[0].saveToDraft === true && /只存草稿/.test(stop), { sent, stop });

  // ---- 引擎和对外的 MCP
  const T = await import(pathToFileURL(path.join(SRC, 'engine', 'tools.mjs')).href);
  ok('bot 的工具里：接了才有', T.outsideTools(null).length === 0 && T.outsideTools(() => '').map(t => t.def.name).join() === 'outside');

  // ---- 主程序：真的 main.js，electron 和引擎是假的
  const user = path.join(root, 'user'), data = path.join(root, 'data'), handlers = {}, b64 = s => Buffer.from(s).toString('base64');
  fs.mkdirSync(user, { recursive: true }); fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(user, 'device.json'), '{"id":"aaaa1111","name":"甲机"}'); fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({ dataDir: data, screenshot: false }));
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => user, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, net: { fetch }, shell: {},
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(b64(s)), decryptString: buf => Buffer.from(buf.toString(), 'base64').toString() },
    Notification: class { static isSupported() { return false; } }, BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  const req = Module.createRequire(MAIN), mod = { exports: {} };
  vm.compileFunction(fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, redact, mcpApi, ownMcps, ownAis };', ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, { env: {}, argv: [], platform: process.platform, pid: process.pid }, { log() {}, error() {} });
  const X = mod.exports; X.setEngine({ runnableModels: () => [], knownModels: () => [], setOwn: async () => {}, setKey() {}, refreshModels: async () => true, vendors: () => ({}), canSee: () => false, readMessages: () => [], quotaAsks: () => ({}) });
  const run = async (op, a) => { const v = await handlers.ais(null, op, a); if (!v.ok) throw new Error(v.error); return v.value; }, at = async id => (await run('view')).items.find(e => e.id === id);
  ok('没接时对外的工具单里不出现', X.mcpApi.outsideOn() === false && (await run('view')).mcps.some(x => x.name === 'Cloudflare'));
  ok('接：key 不对不存', /不对/.test(await why(() => run('link', { url: URL0, key: KEY2 }))) && !X.ownMcps().length);
  const l = await run('link', { url: URL0, name: '甲', key: KEY }), e = await at(l.id);
  ok('接：连上了就在名册里，只读的亮着', l.tools === 2 && e.tone === 'ok' && e.way === 'mcp' && e.tools.map(t => t.on).join() === 'true,false', e);
  ok('接：同一家不接两次；不混进 AI 里', /接过/.test(await why(() => run('link', { url: URL0, key: KEY }))) && !X.ownAis().length);
  ok('key 不出现在界面数据里，也不明文落盘；进记录前遮掉', !JSON.stringify(await run('view')).includes(KEY) && !fs.readFileSync(path.join(user, 'keys.json'), 'utf8').includes(KEY) && X.redact(`用 ${KEY} 连`) === '用 *** 连');
  ok('给 agent 看的名册里写了怎么用', /outside/.test((await X.mcpApi.ais({ only: '工具' }))[0].how) && !JSON.stringify(await X.mcpApi.ais({})).includes(KEY));
  ok('别的 AI 也能调，没点亮的不行', X.mcpApi.outsideOn() && /"q":"四"/.test(await X.mcpApi.outside({ who: 'Codex', action: 'call', tool: 'look', args: { q: '四' } })) && /没开/.test(await why(() => X.mcpApi.outside({ who: 'Codex', action: 'call', tool: 'execute', args: {} }))));
  ok('名册里看得到上次谁用的', (await at(l.id)).last.who === 'Codex', (await at(l.id)).last);
  await run('tool', { id: l.id, name: 'execute', on: true }); ok('点亮一个工具', (await at(l.id)).tools[1].on === true && /没有这个工具/.test(await why(() => run('tool', { id: l.id, name: '乱', on: true }))));
  ok('试连', /2 个工具/.test((await run('try', { id: l.id })).text));
  S.key = KEY2; ok('key 失效：试连说出来，名册里标着', /不对/.test(await why(() => run('try', { id: l.id }))) && (await at(l.id)).tone === 'bad');
  await run('key', { id: l.id, key: KEY2 }); ok('换 key：换上就好了，点亮的还亮着', X.ownMcps()[0].key === KEY2 && (await at(l.id)).tone === 'ok' && (await at(l.id)).tools[1].on === true);
  await run('drop', { id: l.id }); ok('移出：名册、权限都没了', !(await at(l.id)) && !X.mcpApi.outsideOn() && fs.readFileSync(path.join(user, 'outside.json'), 'utf8').trim() === '{}');
  server.closeAllConnections(); server.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(bad ? `${bad} 项没过` : '全部通过'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
