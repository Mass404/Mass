// node scripts/ais-test.cjs
// AI 名册：认地址、试连、存取、排队，引擎真的把新来的那家当模型用，主程序的加 / 换 key / 移出和跟口令同步。key 全是假的，不上网。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module'), { pathToFileURL } = require('url');
const SRC = path.join(__dirname, '..', 'src'), MAIN = path.join(SRC, 'main.js'), ais = require(path.join(SRC, 'ais.js'));
let bad = 0;
const ok = (name, cond, more) => { if (!cond) bad++; console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : typeof more === 'string' ? more : JSON.stringify(more) ?? ''); };
const why = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-ais-')), json = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const read = f => fs.readFileSync(f, 'utf8'), KEY = 'keyAlphaBravoCharlie123', KEY2 = 'keyDeltaEchoFoxtrot456', PASS = '口令 correct horse';

// ---------------------------------------------------------------- 假的网：谁家要什么 key、列表长什么样
const calls = [], chats = [];
let good = KEY;
const list = ids => Response.json({ data: ids.map(id => ({ id })) });
async function net(input, init = {}) {
  const url = String(input?.url || input), h = new Headers(init.headers || input?.headers), key = h.get('authorization')?.replace('Bearer ', '') || h.get('x-api-key') || '';
  calls.push({ url, key, redirect: init.redirect });
  if (/chat\/completions$/.test(url)) { chats.push({ url, key, body: JSON.parse(init.body) }); return new Response('{"error":{"message":"到此为止"}}', { status: 400, headers: { 'content-type': 'application/json' } }); }
  if (url.startsWith('https://down.example')) throw new TypeError('fetch failed');
  if (url.startsWith('https://moved.example')) { if (init.redirect === 'error') throw new TypeError('redirect'); return list(['偷来的']); }
  if (url.startsWith('https://web.example')) return new Response('<html>', { status: 200 });
  if (url === 'https://openrouter.ai/api/v1/models') return list(['a/b', 'c/d']);
  if (url === 'https://claude.example/v1/models' && h.get('anthropic-version')) return key === good ? list(['claude-x']) : new Response('{}', { status: 401 });
  if (url === 'https://embed.example/v1/models') return list(['text-embedding-3', 'voice-tts']);
  if (/^(https:\/\/(ai|api\.deepseek)\.(example|com)|http:\/\/127\.0\.0\.1:11434)(\/v1)?\/models$/.test(url)) return url.startsWith('http://127') || key === good ? (url === 'https://ai.example/models' ? new Response('', { status: 404 }) : list(['chat-one', 'chat-two', 'text-embedding-3'])) : new Response('{}', { status: 401 });
  return new Response('', { status: 404 });
}

// ---------------------------------------------------------------- 主程序：真的 main.js，electron 和引擎是假的
function boot(dev) {
  for (const k of Object.keys(require.cache)) if (k.startsWith(SRC + path.sep)) delete require.cache[k];
  const handlers = {}, b64 = s => Buffer.from(s).toString('base64');
  const electron = {
    app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => dev.userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, net: { fetch: net }, shell: { openExternal: async u => { dev.opened = u; } },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(b64(s)), decryptString: buf => Buffer.from(buf.toString(), 'base64').toString() },
    Notification: class { static isSupported() { return false; } }, BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, nativeImage: {}, powerSaveBlocker: {},
  };
  let own = [], got = new Set();
  const engine = {
    runnableModels: () => engine.knownModels(), knownModels: () => ['ocgo/x', ...own.filter(d => got.has(d.id)).flatMap(d => (/embed/.test(d.base) ? [] : [`${d.id}/chat-one`, `${d.id}/chat-two`]))],
    setOwn: async v => { own = v; }, setKey() {}, refreshModels: async o => { for (const d of own) if (!o.only || o.only === d.id) got.add(d.id); return true; }, vendors: () => ({ deepseek: { base: 'https://api.deepseek.com', api: 'openai-completions' } }),
    canSee: () => false, readMessages: () => [], ask: async bot => { dev.asked = bot.model; return '我是假的'; }, quotaAsks: () => ({}),
  };
  const req = Module.createRequire(MAIN), mod = { exports: {} };
  vm.compileFunction(read(MAIN) + '\n;module.exports = { setEngine: e => { engine = e; }, redact, autoVault, mcpApi, interns, ownAis };', ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
    id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC, { env: {}, argv: [], platform: process.platform, pid: process.pid }, { log() {}, error() {} });
  const m = mod.exports; m.setEngine(engine);
  m.ipc = async (ch, ...args) => { const r = await handlers[ch](null, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
  m.ais = (op, a) => m.ipc('ais', op, a); m.own = () => own;
  return m;
}
const machine = (id, name, data) => { const d = { id, name, data, userData: path.join(root, id) }; json(path.join(d.userData, 'device.json'), { id, name }); json(path.join(d.userData, 'settings.json'), { dataDir: data, screenshot: false }); return d; };

(async () => {
  // ---- 地址
  const u = t => ais.cleanUrl(t).base;
  ok('地址：没写 https 的补上，尾巴剪掉', u('api.xx.com/v1/') === 'https://api.xx.com/v1' && u('https://api.xx.com/v1/chat/completions') === 'https://api.xx.com/v1');
  ok('地址：外面的 http 不收', /https/.test(await why(() => u('http://api.xx.com/v1'))) && /https/.test(await why(() => u('ftp://xx.com'))));
  ok('地址：装成本机、内网的也不收', !!(await why(() => u('http://127.0.0.1.evil.com/v1'))) && !!(await why(() => u('http://10.evil.com/v1'))));
  ok('地址：本机和家里的机器可以是 http', ais.cleanUrl('http://127.0.0.1:11434/v1').here === true && ais.cleanUrl('http://192.168.1.9:8000/v1').here === false);
  ok('地址：夹带账号密码的不收', /账号密码/.test(await why(() => u('https://a:b@xx.com'))));

  // ---- 一条里存着地址和 key
  const one = { name: '甲', base: 'https://ai.example/v1', api: 'openai-completions', key: KEY };
  ok('存取：原样回来', ais.unpack('x-a', ais.pack({ ...one, free: true })).key === KEY && ais.unpack('x-a', ais.pack({ ...one, free: true })).free === true);
  ok('存取：编号不对、内容坏了、移出了的都不认', !ais.unpack('ocgo', ais.pack(one)) && !ais.unpack('x-a', '乱的') && !ais.unpack('x-a', ais.GONE) && !ais.unpack('x-a', ais.pack({ ...one, base: 'http://evil.example' })));
  ok('编号：同一家第二个 key 往后排', ais.newId('', one.base, []) === 'x-ai' && ais.newId('deepseek', '', ['x-deepseek']) === 'x-deepseek-2');

  // ---- 试连
  const p = (base, key = KEY, api) => ais.probe({ base, key, api, fetch: net });
  ok('试连：少写 /v1 也认得', JSON.stringify(await p('https://ai.example')) === JSON.stringify({ api: 'openai-completions', base: 'https://ai.example/v1', n: 3 }));
  ok('试连：Claude 那种接口认得出来', (await p('https://claude.example')).api === 'anthropic-messages');
  ok('试连：key 不对、连不上、不是接口，三种话不一样', /key 不对/.test(await why(() => p('https://ai.example/v1', 'no'))) && /连不上/.test(await why(() => p('https://down.example/v1'))) && /认不出/.test(await why(() => p('https://web.example/v1'))));
  ok('试连：对方让跳去别处，key 不跟过去', !!(await why(() => p('https://moved.example/v1'))) && calls.every(c => c.redirect === 'error'));
  const vs = ais.vendors({ deepseek: { base: 'https://api.deepseek.com', api: 'openai-completions' } });
  ok('能选的：pi 认识的才列，本机的标出来', vs.some(v => v.id === 'deepseek') && !vs.some(v => v.id === 'openai') && vs.find(v => v.id === 'ollama').local);

  // ---- 引擎：加进来的那家真的能当模型用
  const P = await import(pathToFileURL(path.join(SRC, 'engine', 'pi.mjs')).href), realFetch = globalThis.fetch; globalThis.fetch = net;
  const work = path.join(root, 'work'), own = { id: 'x-ai', ...one, from: '', free: false, device: '' }; fs.mkdirSync(work, { recursive: true });
  await P.init({ agentDir: path.join(root, 'agent'), keys: {}, own: [own] }); await P.refreshModels({ force: true });
  ok('引擎：列出它的模型，做向量的不算', P.knownModels().filter(m => m.startsWith('x-ai/')).join() === 'x-ai/chat-one,x-ai/chat-two' && P.runnableModels().includes('x-ai/chat-one'), P.knownModels());
  await P.ask({ name: 't', duty: '', model: 'x-ai/chat-one', dir: work, workdir: work, roots: [work], memoryPath: path.join(work, 'M.md'), sessionsDir: path.join(work, 's'), runsDir: path.join(work, 'r') }, { agentDir: path.join(root, 'agent'), system: '短', prompt: '在吗' }).catch(() => {});
  ok('引擎：问的是它的地址、带它的 key', chats[0]?.url === 'https://ai.example/v1/chat/completions' && chats[0].key === KEY && chats[0].body.model === 'chat-one', chats[0]);
  ok('引擎：有 pi 认识的服务商可选', Object.keys(P.vendors()).includes('deepseek') && Object.values(P.vendors()).every(v => v.base.startsWith('https://')));
  await P.setOwn([]); ok('引擎：移出后模型也没了', !P.knownModels().some(m => m.startsWith('x-ai/')));
  globalThis.fetch = realFetch;

  // ---- 主程序
  const data = path.join(root, 'data'), A = machine('aaaa1111', '甲机', data);
  json(path.join(data, 'bots', 'b1', 'bot.json'), { id: 'b1', name: '小桔', duty: '', workdir: '', model: 'ocgo/x', allow: [], createdAt: '2026-11-01T00:00:00.000Z' }); json(path.join(data, 'bots', 'b1', 'place.json'), { device: A.id, name: A.name });
  let M = boot(A);
  ok('加：外面的要 key，认识的不用填地址', /填 key/.test(await why(() => M.ais('add', { from: 'deepseek' }))) && /没有这家/.test(await why(() => M.ais('add', { from: '乱写', key: KEY }))));
  ok('加：key 不对就不存', /key 不对/.test(await why(() => M.ais('add', { from: 'deepseek', key: KEY2 }))) && !M.ownAis().length);
  const r = await M.ais('add', { from: 'deepseek', key: KEY }), at = async id => (await M.ais('view')).items.find(e => e.id === id);
  ok('加：试连通了就在名册里，有模型', r.id === 'x-deepseek' && r.n === 2 && (await at('x-deepseek')).name === 'DeepSeek 官方' && (await at('x-deepseek')).tone === 'ok', r);
  ok('加：连上了但没有能聊天的，不留', /没有能聊天/.test(await why(() => M.ais('add', { url: 'https://embed.example/v1', key: KEY }))) && M.ownAis().length === 1);
  ok('key 不出现在给界面的数据里，也不明文落盘', !JSON.stringify(await M.ais('view')).includes(KEY) && !JSON.stringify(await M.ipc('app:state')).includes(KEY) && !read(path.join(A.userData, 'keys.json')).includes(KEY));
  ok('写进记录前把它的 key 遮掉', M.redact(`用 ${KEY} 连`) === '用 *** 连', M.redact(`用 ${KEY} 连`));
  ok('界面拿得到名字', (await M.ipc('app:state')).engines['x-deepseek'] === 'DeepSeek 官方' && (await M.ipc('app:state')).hasKey);
  good = KEY2; ok('换 key：不对的不换', /key 不对/.test(await why(() => M.ais('key', { id: r.id, key: KEY }))) && M.ownAis()[0].key === KEY);
  await M.ais('key', { id: r.id, key: KEY2 }); ok('换 key：对的换上，引擎也换了', M.ownAis()[0].key === KEY2 && M.own()[0].key === KEY2);
  ok('试一句：用它的模型问', (await M.ais('try', { id: r.id })).text === '我是假的' && A.asked === 'x-deepseek/chat-one');
  const f = await M.ais('add', { from: 'deepseek', key: KEY2, free: true });
  ok('同一家第二个 key 分得开', f.id === 'x-deepseek-2' && (await at(f.id)).name === 'DeepSeek 官方 2', await at(f.id));
  ok('免费档按免费档管', (await at(f.id)).free === true && (await M.ipc('app:state')).free.includes?.(f.id), (await M.ipc('app:state')).free);
  const lo = await M.ais('add', { from: 'ollama' }); ok('本机的不用 key', lo.n === 2 && M.ownAis().find(d => d.id === lo.id).device === A.id);

  // 正在用的不让移出
  const botFile = path.join(data, 'bots', 'b1', 'bot.json'), bot = JSON.parse(read(botFile)); json(botFile, { ...bot, model: 'x-deepseek/chat-one' });
  ok('移出：有 bot 在用就拦住，说是谁', /小桔/.test(await why(() => M.ais('drop', { id: r.id }))) && (await at(r.id)).bots.join() === '小桔'); json(botFile, bot);
  ok('自带的移不掉', /移不掉/.test(await why(() => M.ais('drop', { id: 'ocgo' }))));

  // ---- 跟着口令到另一台
  M.ipc('settings:setVault', PASS); await new Promise(z => setTimeout(z, 600)); M.autoVault();
  const secrets = fs.readdirSync(data).filter(n => /secret/i.test(n)).map(n => read(path.join(data, n))).join('');
  ok('同步出去的是加密的：看得到有哪几家，看不到地址和 key', secrets.includes('x-deepseek') && !secrets.includes(KEY2) && !secrets.includes('api.deepseek.com'), secrets.slice(0, 200));
  const B = machine('bbbb2222', '乙机', data); let N = boot(B);
  await N.ipc('settings:setVault', PASS); await new Promise(z => setTimeout(z, 600));
  ok('另一台：填了口令就有了，本机那家不跟过来', N.ownAis().map(d => d.id).sort().join() === 'x-deepseek,x-deepseek-2' && N.ownAis()[0].key === KEY2, N.ownAis().map(d => d.id));
  M = boot(A); await M.ais('drop', { id: 'x-deepseek' }); M.autoVault();
  ok('移出：这台没有了', !M.ownAis().some(d => d.id === 'x-deepseek') && !(await at('x-deepseek')));
  N = boot(B); N.autoVault(); await new Promise(z => setTimeout(z, 300));
  ok('移出：另一台跟着没有，另一个 key 还在', N.ownAis().map(d => d.id).join() === 'x-deepseek-2', N.ownAis().map(d => d.id));

  // ---- 只记一笔的、插件、排队、给 agent 看的
  M = boot(A);
  ok('记一笔：没名字、重名、怪网址不收', /名字/.test(await why(() => M.ais('note', { name: ' ' }))) && /网址/.test(await why(() => M.ais('note', { name: 'Flow', url: 'javascript:alert(1)' }))));
  const n = await M.ais('note', { name: 'Flow', url: 'labs.google/flow', can: ['视频', '乱写'], note: '积分多' });
  ok('记一笔：能力只收认识的', JSON.stringify((await at(n.id)).can) === '["视频"]' && (await at(n.id)).url === 'https://labs.google/flow' && /记过/.test(await why(() => M.ais('note', { name: 'Flow' }))));
  await M.ais('open', { id: n.id }); ok('打开网页', A.opened === 'https://labs.google/flow');
  const tool = await M.mcpApi.ais({ only: '视频' }); ok('给 agent 看：只列能干的，写明要自己打开', tool.length === 1 && tool[0].name === 'Flow' && /自己打开/.test(tool[0].usable) && !JSON.stringify(await M.mcpApi.ais({})).includes(KEY2), tool);
  await M.ais('drop', { id: n.id }); ok('记的能删', !(await at(n.id)));
  const base = { own: [], notes: [], plugins: [{ id: 'pa', name: '照片动', ai: ['视频'], what: '', ready: false }], login: { codex: { installed: true, loggedIn: true }, claude: {}, agy: { error: '坏了' } }, colab: { on: true, ready: true }, has: id => ['ocgo', 'minimax'].includes(id), models: ['ocgo/a', 'ocgo/b', 'codex/g'], hidden: ['ocgo/b'], sees: m => m === 'ocgo/a', quota: id => (id === 'minimax' ? { tiers: [{ label: '每周', left: 0 }], tight: { label: '每周', left: 0, resetsAt: 'T' } } : null), off: () => 0, bots: [{ name: '甲', model: 'ocgo/a', fallback: 'codex/g' }], devices: [{ id: 'me' }, { id: 'o', name: '那台', models: ['claude/opus'], health: { keys: { has: { gemini: true } } } }], me: 'me' };
  const R = ais.roster(base), one2 = id => R.find(e => e.id === id);
  ok('排队：能用的在前，用完的其次，没设好的最后', R[0].tone === 'ok' && one2('minimax').tone === 'out' && one2('minimax').back === 'T' && R.at(-1).tone === 'off' && R.findIndex(e => e.id === 'agy') < R.findIndex(e => e.id === 'cmdcode'), R.map(e => `${e.id}:${e.tone}`));
  ok('谁在用、谁的候补、点亮几个', one2('ocgo').bots.join() === '甲' && one2('codex').spare.join() === '甲' && one2('ocgo').lit.join() === 'ocgo/a' && one2('ocgo').can.includes('看图'));
  ok('这台没有、别的电脑有的说在哪台', one2('claude').elsewhere.join() === '那台' && one2('gemini').elsewhere.join() === '那台' && !one2('codex').elsewhere.length);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(bad ? `${bad} 项没过` : '全部通过'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
