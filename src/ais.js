// AI 名册：能用的 AI 都在这一张表里（12-25 用户：「收录所有可用的ai的地方」）。四种来历：
//   Mass 本来就认识的（BUILTIN）；填 key 加的服务商（编号 x-…）；带 AI 的插件（plugin.json 里写了 ai）；没有接口、只记一笔的（数据目录 ais.json）。
// 自己加的那几家，地址和 key 存成一条（main.js 的 saveKey：系统加密，跟着口令同步）。地址不留在明文文件里：
// 别的程序改不了它，key 就不会被送去别处；换地址等于重新加一家。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

const CAN = ['文字', '看图', '出图', '声音', '视频', '3D', '上网', '算力', '工具'];
// way：login 装了登录就能用；key 填 key。tool：不是 bot 的模型，是 bot 手里的工具
const BUILTIN = [
  { id: 'claude', name: 'Claude Code', way: 'login', can: ['文字', '看图'], url: 'https://claude.ai/' },
  { id: 'codex', name: 'Codex', way: 'login', can: ['文字', '看图', '出图'], url: 'https://chatgpt.com/codex' },
  { id: 'agy', name: 'Antigravity', way: 'login', can: ['文字'], url: 'https://antigravity.google/' },
  { id: 'ocgo', name: 'OpenCode Go', way: 'key', can: ['文字'], url: 'https://opencode.ai/' },
  { id: 'cmdcode', name: 'Command Code', way: 'key', can: ['文字'], url: 'https://commandcode.ai/' },
  { id: 'gemini', name: 'Gemini API', way: 'key', free: true, can: ['文字'], url: 'https://aistudio.google.com/' },
  { id: 'minimax', name: 'MiniMax', way: 'key', tool: true, can: ['声音', '出图'], url: 'https://platform.minimax.cn/' },
  { id: 'monid', name: 'Monid', way: 'key', tool: true, free: true, can: ['上网'], url: 'https://monid.ai/' },
  { id: 'colab', name: 'Colab', way: 'switch', tool: true, can: ['算力'], url: 'https://colab.research.google.com/' },
];

// 加一家时列出来的。地址和接口用 pi 自带的（engine.vendors()），这里只管叫什么、排在哪；pi 没有的自己写上地址
const VENDORS = [
  ['deepseek', 'DeepSeek 官方'], ['moonshotai-cn', 'Kimi（国内）'], ['kimi-coding', 'Kimi 编程套餐'], ['zai-coding-cn', '智谱 GLM 编程套餐'], ['qwen-token-plan-cn', '通义千问套餐'],
  ['siliconflow', '硅基流动', 'https://api.siliconflow.cn/v1'], ['ark', '火山方舟（豆包）', 'https://ark.cn-beijing.volces.com/api/v3'], ['modelscope', '魔搭 ModelScope', 'https://api-inference.modelscope.cn/v1'], ['xiaomi', '小米 MiMo'], ['ant-ling', '蚂蚁百灵'],
  ['openrouter', 'OpenRouter'], ['openai', 'OpenAI API'], ['anthropic', 'Claude API'], ['xai', 'Grok（xAI）'], ['mistral', 'Mistral'], ['groq', 'Groq'], ['cerebras', 'Cerebras'], ['nvidia', 'NVIDIA'], ['together', 'Together'], ['fireworks', 'Fireworks'], ['huggingface', 'Hugging Face'], ['meta', 'Meta'],
  ['ollama', '本机 Ollama', 'http://127.0.0.1:11434/v1'], ['lmstudio', '本机 LM Studio', 'http://127.0.0.1:1234/v1'],
];
/** known：pi 知道的 { 编号: { base, api } } → 能选的 [{ id, name, base, api, local }] */
const vendors = known => VENDORS.map(([id, name, base]) => (base ? { id, name, base, api: 'openai-completions', local: /127\.0\.0\.1/.test(base) } : known[id] && { id, name, ...known[id], local: false })).filter(Boolean);

const OWN = /^x-[a-z0-9-]{1,40}$/;
const clip = (s, n) => String(s || '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, n);

// ---------------------------------------------------------------- 地址
const home = h => /^(localhost|127(\.\d+){3}|\[::1\])$/.test(h);
const lan = h => /^(10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/.test(h);
/** 用户贴的地址 → 接口的根。贴了整条的（…/chat/completions）剪掉尾巴；外面的地址只收 https */
function cleanUrl(text) {
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(String(text).trim()) ? String(text).trim() : `https://${String(text).trim()}`); } catch { throw new Error('地址看不懂，要像 https://api.xxx.com/v1 这样'); }
  if (u.username || u.password) throw new Error('地址里别带账号密码，key 填在下面');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (home(u.hostname) || lan(u.hostname)))) throw new Error('要 https 开头的地址，不然 key 会被路上的人看到');
  const p = u.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|completions|responses|messages|models)$/, '');
  return { base: u.origin + p, here: home(u.hostname) };
}

// ---------------------------------------------------------------- 自己加的那几家：一条 = { name, base, api, key, from?, free?, device? }
const pack = d => JSON.stringify({ v: 1, name: d.name, base: d.base, api: d.api, key: d.key || '', ...(d.from ? { from: d.from } : {}), ...(d.free ? { free: true } : {}), ...(d.device ? { device: d.device } : {}) });
const GONE = JSON.stringify({ v: 1, gone: true });   // 移出：留个空条，另一台同步到也跟着没有
function unpack(id, text) {
  if (!OWN.test(id) || !text) return null;
  let d; try { d = JSON.parse(text); } catch { return null; }
  if (!d || d.gone || !d.name || !d.base) return null;
  try { if (cleanUrl(d.base).base !== d.base) return null; } catch { return null; }
  return { id, name: clip(d.name, 30), base: d.base, api: String(d.api || 'openai-completions'), key: String(d.key || ''), from: d.from || '', free: !!d.free, device: d.device || '' };
}
/** 新的一家用什么编号：同一个地方加第二个 key 时后面加数字 */
function newId(from, base, used) {
  const word = (from || new URL(base).hostname.replace(/^(api|www)\./, '').replace(/\.[a-z]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || crypto.randomBytes(3).toString('hex');
  for (let i = 1; ; i++) { const id = `x-${word}${i > 1 ? `-${i}` : ''}`; if (!used.includes(id)) return id; }
}

const headers = (api, key) => (!key ? {} : api === 'anthropic-messages' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${key}` });
const listUrl = (api, base) => (['anthropic-messages', 'mistral-conversations'].includes(api) ? `${base.replace(/\/v1$/, '')}/v1/models` : `${base}/models`);
/** 要一次模型列表：{ status, rows }。不跟着跳转走，免得 key 被带去别的地址 */
async function ask(fetch, api, base, key) {
  let r;
  try { r = await fetch(listUrl(api, base), { headers: { 'User-Agent': 'Mass/0.1', ...headers(api, key) }, redirect: 'error', signal: AbortSignal.timeout(20000) }); }
  catch (e) { return { status: 0, why: e.name === 'TimeoutError' ? '等了 20 秒没回' : '连不上' }; }
  let rows = null;
  if (r.ok) try { const j = await r.json(), l = Array.isArray(j) ? j : j?.data; if (Array.isArray(l) && l.some(m => m?.id)) rows = l; } catch { /* 不是列表 */ }
  return { status: r.status, rows };
}
/**
 * 试连：认出是哪种接口。known：选了认识的服务商时它的 { base, api }，列表要不到也能用（pi 里有它的模型）。
 * 返回 { api, base, n }；key 不对、连不上就说清楚。
 */
async function probe({ base, key, api, fetch }) {
  const tries = api ? [[api, base]] : [['openai-completions', base], ...(/\/v\d+$/.test(base) ? [] : [['openai-completions', `${base}/v1`]]), ['anthropic-messages', base.replace(/\/v1$/, '')]];
  let refused = false, down = '';
  for (const [kind, at] of tries) {
    const r = await ask(fetch, kind, at, key);
    if (r.rows) {
      // OpenRouter 的列表谁都能看，key 对不对要另问一句
      if (/^https:\/\/openrouter\.ai\//.test(at)) { const c = await fetch(`${at}/key`, { headers: headers(kind, key), redirect: 'error', signal: AbortSignal.timeout(20000) }).catch(() => null); if (c && [401, 403].includes(c.status)) throw new Error('key 不对'); }
      return { api: kind, base: at, n: r.rows.length };
    }
    if ([401, 403].includes(r.status)) refused = true;
    if (!r.status) { down = r.why; break; }
  }
  if (refused) throw new Error('key 不对，或者这个地区用不了');
  if (down) throw new Error(home(new URL(base).hostname) ? '本机没有在跑的模型服务，先把它打开' : `${new URL(base).host} ${down}`);
  if (api) return { api, base, n: 0 };
  throw new Error('这个地址不给模型列表，认不出是哪种接口');
}

// ---------------------------------------------------------------- 只记一笔的
const notesFile = dir => path.join(dir, 'ais.json');
const readNotes = dir => { try { const v = JSON.parse(fs.readFileSync(notesFile(dir), 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const web = u => { const s = String(u || '').trim(); if (!s) return ''; try { const x = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); if (/^https?:$/.test(x.protocol) && !x.username) return x.href; } catch { /* 下面报 */ } throw new Error('网址看不懂'); };
const notes = dir => Object.entries(readNotes(dir)).filter(([, n]) => n?.name).map(([id, n]) => ({ id, name: clip(n.name, 30), url: /^https?:\/\//.test(n.url) ? n.url : '', can: CAN.filter(c => (n.can || []).includes(c)), note: clip(n.note, 300) }));
function saveNote(dir, { id, name, url, can, note }) {
  const all = readNotes(dir);
  name = clip(name, 30);
  if (!name) throw new Error('写个名字');
  if (id && !all[id]) throw new Error('这条不在了');
  if (!id && Object.values(all).some(n => n?.name === name)) throw new Error('已经记过这个名字了');
  id = id || `n-${crypto.randomBytes(4).toString('hex')}`;
  all[id] = { name, url: web(url), can: CAN.filter(c => (can || []).includes(c)), note: clip(note, 300) };
  write(dir, all);
  return id;
}
function dropNote(dir, id) { const all = readNotes(dir); delete all[id]; write(dir, all); }
function write(dir, all) { const f = notesFile(dir); fs.writeFileSync(`${f}.tmp`, JSON.stringify(all, null, 2) + '\n'); fs.renameSync(`${f}.tmp`, f); }

// ---------------------------------------------------------------- 名册
const service = m => String(m || '').split('/')[0];
const LOGIN = s => (s.busy ? [s.step || '在装', ''] : s.error ? [s.error, 'bad'] : !s.installed ? ['没装', 'off'] : !s.loggedIn ? ['没登录', 'off'] : s.old ? ['旧了，没有最新型号', 'ok'] : ['', 'ok']);
/**
 * 拼成给界面和 agent 看的一张表，能用的在前。
 * parts：{ own, notes, plugins, login: { codex… }, colab: { on, ready }, has(id) 填过 key 没, models, runnable, hidden, sees(模型), quota(id) → { tiers, tight, error }, off(id) → 几点恢复, bots, devices, me }
 */
function roster(p) {
  const hidden = new Set(p.hidden || []);
  const elsewhere = id => p.devices.filter(d => d.id !== p.me && ((d.models || []).some(m => service(m) === id) || d.health?.keys?.has?.[id])).map(d => d.name);
  const text = e => {
    const models = p.models.filter(m => service(m) === e.id), lit = models.filter(m => !hidden.has(m));
    const mine = k => p.bots.filter(b => service(b[k]) === e.id).map(b => b.name);
    return { ...e, can: CAN.filter(c => e.can.includes(c) || (c === '看图' && lit.some(m => p.sees(m)))), models, lit, bots: mine('model'), spare: mine('fallback') };
  };
  const out = [];
  for (const b of [...BUILTIN, ...p.own.map(o => ({ id: o.id, name: o.name, way: 'own', free: o.free, can: ['文字'], url: o.base, from: o.from }))]) {
    const e = b.tool ? { ...b, models: [], lit: [], bots: [], spare: [] } : text(b), q = p.quota(b.id) || {}, off = p.off(b.id);
    let [state, tone] = b.way === 'login' ? LOGIN(p.login[b.id] || {}) : b.way === 'switch' ? (!p.colab.ready ? ['没设好', 'off'] : p.colab.on ? ['', 'ok'] : ['没开', 'off'])
      : b.way === 'own' ? (e.models.length ? ['', 'ok'] : ['拿不到模型', 'bad']) : p.has(b.id) ? ['', 'ok'] : ['没填 key', 'off'];
    if (tone === 'ok' && /key 不对|不认这个 key/.test(q.error || '')) { state = 'key 不对'; tone = 'bad'; }
    if (tone === 'ok' && (off || q.tight?.left === 0)) { state = '用完了'; tone = 'out'; }
    if (state === 'key 不对') q.error = '';
    out.push({ ...e, state, tone, back: tone === 'out' ? (off ? new Date(off).toISOString() : q.tight?.resetsAt || '') : '', quota: q.tiers?.length || q.error ? q : null, elsewhere: tone === 'ok' ? [] : elsewhere(b.id) });
  }
  for (const g of p.plugins) out.push({ id: `plug:${g.id}`, plugin: g.id, name: g.name, way: 'plugin', can: CAN.filter(c => g.ai.includes(c)), note: g.what, state: g.ready ? '' : '没装', tone: g.ready ? 'ok' : 'off', models: [], lit: [], bots: [], spare: [], elsewhere: [] });
  // 外面的 MCP（mcpout.js）：亮着的是让用的工具
  for (const m of p.mcps || []) {
    const a = m.auth, [state, tone] = a?.via ? (m.error ? [m.error, 'bad'] : ['', 'ok']) : a?.login?.active ? ['等浏览器授权', 'off'] : a && !a.loggedIn ? (a.expired ? ['登录过期', 'bad'] : ['没登录', 'off']) : a?.more?.length ? ['要多给权限', 'ok'] : m.error ? [m.error, 'bad'] : m.tools.length ? ['', 'ok'] : ['还没连过', 'off'];
    out.push({ id: m.id, from: m.from, name: m.name, way: 'mcp', what: m.what || '', app: !!m.app, url: m.url, can: ['工具'], state, tone, ...(a ? { web: true, github: !!a.github, loggedIn: a.loggedIn, via: a.via || '', more: a.via ? [] : a.more || [], login: a.via && a.login?.error ? null : a.login } : {}), tools: m.tools, last: m.last, models: [], lit: [], bots: [], spare: [], elsewhere: [] });
  }
  for (const n of p.notes) out.push({ ...n, way: 'note', state: '自己打开用', tone: 'self', models: [], lit: [], bots: [], spare: [], elsewhere: [] });
  const rank = { ok: 0, '': 0, out: 1, self: 2, bad: 3, off: 4 };
  return out.map((e, i) => [e, i]).sort((a, b) => rank[a[0].tone] - rank[b[0].tone] || a[1] - b[1]).map(x => x[0]);
}

const TOOL = {
  name: 'ais',
  description: '用户手上能用的 AI：每家能干什么（文字、看图、出图、声音、视频、3D、上网、算力）、现在能不能用、额度还剩多少、哪些 bot 在用。要出图、配音、换模型或挑人干活之前先看这里。only 填一样能力就只列能干它的。free 是免费档：没公开的内容不能给它。',
  inputSchema: { type: 'object', properties: { only: { type: 'string', enum: CAN, description: '只看能干这个的' } } },
};
/** 给 agent 看的：短，不带没用的字段 */
const brief = (list, { only } = {}) => list.filter(e => !only || e.can.includes(only)).map(e => ({
  name: e.name, can: e.can, usable: e.tone === 'ok' ? '能用' : [e.state, e.back && `${e.back} 恢复`].filter(Boolean).join('，'),
  ...(e.free ? { free: true } : {}), ...(e.quota?.tiers?.length ? { left: Object.fromEntries(e.quota.tiers.map(t => [t.label, `${t.left}%`])) } : {}),
  ...(e.lit.length ? { models: e.lit } : {}), ...(e.bots.length ? { bots: e.bots } : {}), ...(e.elsewhere.length ? { elsewhere: e.elsewhere } : {}), ...(e.way === 'mcp' ? { how: `用 outside 工具，server 写「${e.name}」${e.via ? `（登录在 ${e.via}，那台代查）` : ''}`, tools: e.tools.filter(t => t.on).map(t => t.name) } : e.way === 'note' ? { url: e.url, note: e.note } : e.way === 'plugin' ? { plugin: e.plugin } : {}),
}));

module.exports = { CAN, BUILTIN, OWN, GONE, TOOL, vendors, cleanUrl, pack, unpack, newId, headers, listUrl, probe, notes, saveNote, dropNote, roster, brief };
