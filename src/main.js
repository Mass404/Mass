// Mass 主进程：窗口、设置、bot、对话。bot 跑在内嵌的 pi 上（engine/pi.mjs，同一个进程）。
const { app, BrowserWindow, ipcMain, dialog, safeStorage, Notification, Tray, Menu, nativeImage, powerSaveBlocker } = require('electron');
const crypto = require('crypto');
const os = require('os');
const fs = require('./fsturn');
const path = require('path');
const { pathToFileURL } = require('url');
// 程序、数据、本机文件放进同一个根目录（见 home.js）；要在单实例锁之前定好 userData
const HOME = require('./home').setup(app);
const store = require('./store');
const place = require('./place');
const boundary = require('./boundary');
const chrome = require('./chrome');
const offlimits = require('./offlimits');
const perm = require('./perm');   // 权限按动作问
const faults = require('./faults');
const calendar = require('./calendar');
const steamkeys = require('./steamkeys');
const contacts = require('./contacts');
const advice = require('./advice');
const transfer = require('./transfer');
const plugins = require('./plugins');
const upload = require('./upload');
const feedback = require('./feedback');
const translate = require('./translate');
const changelog = require('./changelog');
const steamstats = require('./steamstats');
const toolbox = require('./toolbox');
const todos = require('./todos');
const planops = require('./planops');
const entryops = require('./entryops');
const pages = require('./pages');
const ais = require('./ais');
const repos = require('./repos');
const shiprun = require('./shiprun');
const sync = require('./sync');
const brain = require('./brain');
const checkup = require('./checkup');
const vault = require('./vault');
const projects = require('./projects');
const redactMod = require('./redact');
const { redact } = redactMod;
const attach = require('./attach');
const thread = require('./thread');
const line = require('./line');   // 一个 bot 的一整段
const link = require('./link');
const skills = require('./skills');
const quotaView = require('./quotaview');
const spentMod = require('./spent');
const roomMem = require('./roommem');
const colabMod = require('./colab');
const kb = require('./kb');
const posts = require('./posts');   // 看标签认谁做哪一行
const interns = require('./interns');   // 免费档的模型：实习生
const sidenote = require('./sidenote');
// Node 自带的 fetch 不认 Windows 的系统代理，直连谷歌会超时（12-22 实习生第一件活就断在这）。发给 Gemini 的走 Electron 的 net，它认；别家照旧
const nodeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => (/^https:\/\/generativelanguage\.googleapis\.com\//.test(String(input?.url || input)) ? require('electron').net.fetch(input, { ...init, credentials: 'omit' }) : nodeFetch(input, init));
const workops = require('./workops');
const minimax = require('./minimax');
const monid = require('./monid');
const video = require('./video');
const monidApi = monid.make({ key: () => readKey('monid'), fetch: (u, o) => require('electron').net.fetch(u, o) });
const minimaxApi = minimax.make({ key: () => readKey('minimax'), fetch: (u, o) => require('electron').net.fetch(u, o) });
const steps = require('./steps');
const hands = require('./hands');
const POST_OF = { writer: 'editorial-writer', editor: 'editorial-editor', dev: 'code-lead', art: 'art-artist' };
const workOps = workops.make(() => dataDir(), { changed: (ref, at) => tellWorkers(ref, at), nameOf: key => { const id = posts.list(dataDir()).find(p => p.id === POST_OF[key] || (key === 'dev' && p.id === 'code-coder'))?.bot; return (id && store.list(dataDir()).find(b => b.id === id)?.name) || ''; } });
// 待办和页面（src/planops.js）：窗口、bot、外面的 AI 都走这一份
const plans = planops.make(() => dataDir(), {
  changed: () => { send('', { type: 'plan' }); },
  recall: (text, name) => { const d = dataDir(), scopes = roomMem.scopesIn(d, name); return brain.search(d, brain.withoutScopeWords(text), { n: 6, minHits: 2, maxDf: 0.12, where: e => e.kind !== '约定' && (scopes.includes(e.scope) || e.scope === '通用') }).filter(r => r.score >= 12).map(r => brain.line(r.e)).join('\n'); },
});
// 游戏条目（src/entryops.js）：存在各游戏仓库里，这里只管读写和导出
const mcpOut = require('./mcpout');
/** 外面的 MCP：哪些工具让用只记在这台 */
const outsideBook = mcpOut.make({ file: () => path.join(app.getPath('userData'), 'outside.json'), conns: () => ownMcps(), fetch: (u, o) => netFetch(u, o), changed: () => aisChanged(),
  away: c => {   // 登录在别台：最近在线的那台代查
    const me = device().id, p = devices().filter(d => d.id !== me && d.lan && d.outside?.includes?.(c.id)).sort((a, b) => Date.parse(b.lastSeen || 0) - Date.parse(a.lastSeen || 0))[0];
    return p ? { id: p.id, name: p.name || p.id, ask: q => link.ask(p, { ...q, type: 'outside', from: me }) } : null;
  },
  auth: {   // GitHub 用 Mass 登着的那个，别家的凭证在这台的 outside-auth.json
    token: (d, old) => (mcpOut.isGitHub(d.url) ? ghFresh(old) : outAuth.token(d, old)), want: (d, s) => (mcpOut.isGitHub(d.url) ? [] : outAuth.want(d, s)),
    view: d => { if (!mcpOut.isGitHub(d.url)) return outAuth.view(d); const v = githubView(), l = ghLogin.view(); return { loggedIn: v.loggedIn && !v.expired, expired: v.expired, more: [], login: l.busy ? { active: true, code: l.code } : l.error ? { error: l.error } : null }; },
    secrets: d => (mcpOut.isGitHub(d.url) ? [ghToken(), ghSecret('refresh')] : outAuth.secrets(d.id)),
  },
  seal: s => safeStorage.encryptString(s).toString('base64'), unseal: s => safeStorage.decryptString(Buffer.from(s, 'base64')) });
const gmail = require('./gmail');
/** bot 写的草稿摆在对话里等用户点「发送」：只同步编号，信的内容要看时现问 Gmail */
const mails = gmail.book(() => path.join(dataDir(), 'mails'));
const mailBusy = new Set();
async function mailAct(op, a = {}) {
  const draft = String(a.draft || ''), m = mails.get(draft) || { draft, server: String(a.server || ''), url: '', state: 'draft' };   // 另一台刚写的，编号可能还没同步过来
  if (!gmail.ID.test(draft)) throw new Error('没有这封信');
  const keep = patch => { if (!mails.set(draft, patch)) mails.wrote({ draft }, { server: m.server, bot: String(a.bot || ''), at: String(a.at || new Date().toISOString()) }), mails.set(draft, patch); };
  if (op === 'open') return void await require('electron').shell.openExternal(m.url || 'https://mail.google.com/mail/#drafts');
  if (op === 'off' || op === 'on') { keep({ state: op === 'off' ? 'off' : 'draft' }); return { state: op === 'off' ? 'off' : 'draft' }; }
  if (op === 'read') {
    if (m.state === 'sent' && !m.msg) return { state: 'sent' };
    const v = await outsideBook.mail(m.server, { op: 'read', draft, msg: m.state === 'sent' ? m.msg : '' });
    return { ...v, sentAt: m.sentAt || '' };
  }
  if (op !== 'send') throw new Error('不认得要做什么');
  if (m.state === 'sent') throw new Error('已经发出去了');
  if (mailBusy.has(draft)) throw new Error('正在发');
  mailBusy.add(draft);
  try {
    const r = await outsideBook.mail(m.server, { op: 'send', draft, stamp: String(a.stamp || '') });
    if (r.state === 'sent') keep({ state: 'sent', msg: r.msg || '', sentAt: new Date().toISOString() });
    return r;
  } finally { mailBusy.delete(draft); }
}
const outAuthPath = () => path.join(app.getPath('userData'), 'outside-auth.json');
/** 外面的 MCP 网页登录（src/mcpauth.js）：凭证加了密存这台，不同步 */
const outAuth = require('./mcpauth').make({
  fetch: (u, o) => netFetch(u, o), openUrl: u => require('electron').shell.openExternal(u), changed: () => aisChanged(),
  load: id => { const t = readJson(outAuthPath(), {})[id]; if (typeof t !== 'string') return null; try { const v = JSON.parse(safeStorage.decryptString(Buffer.from(t, 'base64'))); return v.id === id ? v : null; } catch { return null; } },
  save: (id, v) => {
    const all = readJson(outAuthPath(), {}), tmp = `${outAuthPath()}.tmp`;
    if (v) all[id] = safeStorage.encryptString(JSON.stringify({ ...v, id })).toString('base64'); else delete all[id];
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2)); fs.renameSync(tmp, outAuthPath());   // 续期的只能用一次，不能写一半
  },
});
const entryBook = entryops.make(() => dataDir(), { changed: () => { send('', { type: 'entry' }); }, okFile: () => path.join(app.getPath('userData'), 'entry-run.json'),
  seal: s => safeStorage.encryptString(s).toString('base64'), unseal: s => safeStorage.decryptString(Buffer.from(s, 'base64')) });
const workForBot = (name, onStart) => workops.forBot(workOps, name, onStart);
const { blockReason, appendLog, lastLook, follow, landed } = require('./autoinstall');
// 环境变量里的 key（测试用）读一次就从 process.env 删掉、不再放回，bot 的 shell 继承不到
const envKeys = require('./secretenv').take(process.env);

// 只开一个：再双击时把已有的窗口拿到前面。
// 没抢到锁要立刻退：app.quit() 在 ready 之前不会真退，后面的启动照样往下走，
// 可能半路卡住、又一直占着锁，之后怎么点 Mass 都打不开（2026-12-17 这台电脑上出过）
if (!app.requestSingleInstanceLock()) app.exit(0);

let win = null;
let kitTray = null;   // 素材盘（tray/）
let reader = null;   // 桌面上读长文的那一块（reader/）
let orb = null, bigTo = null;   // 桌面上的球；大窗口开出来要直接去哪
let engine = null;
const chats = new Map();   // bot 编号 → { session, unsubscribe }

// ---------------------------------------------------------------- 设置
// 放在这台电脑自己的 userData 里：数据目录在哪、key（用系统加密存）。不进数据目录，不跟着同步。
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const keysPath = () => path.join(app.getPath('userData'), 'keys.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function defaultDataDir() {
  if (HOME) return HOME.data;
  return fs.existsSync('D:\\') ? 'D:\\MassData' : path.join(app.getPath('documents'), 'MassData');
}

function saveSettings(s) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(s, null, 2));
}

function settings() {
  const s = readJson(settingsPath(), {});
  if (!s.dataDir) { s.dataDir = process.env.MASS_DATA_DIR || defaultDataDir(); saveSettings(s); }
  if (!fs.existsSync(s.dataDir)) fs.mkdirSync(s.dataDir, { recursive: true });
  return s;
}

function readKey(provider) {
  const fromEnv = envKeys[`MASS_${provider.toUpperCase()}_KEY`];
  if (fromEnv) return fromEnv;
  const saved = readJson(keysPath(), {})[provider];
  if (!saved || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(saved, 'base64')); } catch { return ''; }
}

function saveKey(provider, key) {
  const keys = readJson(keysPath(), {});
  if (key) keys[provider] = safeStorage.encryptString(key).toString('base64');
  else delete keys[provider];
  fs.mkdirSync(path.dirname(keysPath()), { recursive: true });
  fs.writeFileSync(keysPath(), JSON.stringify(keys, null, 2));
}

const dataDir = () => settings().dataDir;

// 写进同步数据目录前要遮掉的值：这台存着的全部 key、环境变量里拿走的、GitHub token。每次现取，新填的 key 马上算上
redactMod.setSource(() => {
  const saved = Object.values(readJson(keysPath(), {})).map(v => {
    try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(String(v), 'base64')) : ''; } catch { return ''; }
  });
  // 自己加的那几家，地址和 key 存在一条里：要遮的是里面的 key
  return [...Object.values(envKeys), ...saved.flatMap(v => { if (!v.startsWith('{')) return [v]; try { const o = JSON.parse(v); return [o.key || '', o.app?.secret || '']; } catch { return [v]; } }), ...Object.keys(readJson(outAuthPath(), {})).flatMap(id => outAuth.secrets(id)), ghToken(), ghSecret('refresh')];
});

// ---------------------------------------------------------------- 密钥保险箱
// key 用用户的口令加密后放进数据目录（secrets.json，跟着同步）。
// 12-21 用户：每台输一次口令就够了，之后两边自动同步。所以口令用系统加密记在本机（vault-pass.json，和 key 一样只在这台、不同步）：
//   这台改了 key → 马上加密写进 secrets.json；同步拉下来别台改过的 → 自动解出来换上。口令在别台换过、解不开了，就忘掉、等重新输。
// settings.vaultStale：key 是在这台改的、仓库里的密文还是旧的。下次输口令时是「写上去」，没有这个标记时是「拿下来」。
const MODEL_KEYS = ['ocgo', 'cmdcode', 'gemini'];   // 和 engine/providers.mjs 里的对得上
const PROVIDERS = [...MODEL_KEYS, 'minimax', 'monid'];   // 要存 key 的；后两个不是 bot 的模型，是工具：配音出图、看外网
// 名册里用户自己加的（ais.js 的 x-…）：这台存着的，加上别台同步来、还没解出来的
const ownIds = () => [...new Set([...Object.keys(readJson(keysPath(), {})), ...vault.providers(dataDir())])].filter(p => ais.OWN.test(p) || mcpOut.OWN.test(p));   // m-… 是外面的 MCP
const keyIds = () => [...PROVIDERS, ...ownIds()];
/** 这台能用的那几家：带 key，只在主进程和引擎的内存里 */
const ownAis = () => ownIds().map(id => ais.unpack(id, savedKey(id))).filter(d => d && (!d.device || d.device === device().id));
const ownMcps = () => ownIds().map(id => mcpOut.unpack(id, savedKey(id))).filter(d => d && (!d.device || d.device === device().id));

function savedKey(provider) {   // 只看本机存的，不看环境变量（开发时的环境变量 key 不往仓库写）
  const saved = readJson(keysPath(), {})[provider];
  if (!saved || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(saved, 'base64')); } catch { return ''; }
}

/** 老版本把口令记在 keys.json 的 _vault 里：删掉 */
function dropSavedPass() {
  const keys = readJson(keysPath(), {});
  if (!('_vault' in keys)) return;
  delete keys._vault;
  fs.writeFileSync(keysPath(), JSON.stringify(keys, null, 2));
}

const passPath = () => path.join(app.getPath('userData'), 'vault-pass.json');
function rememberedPass() {
  const v = readJson(passPath(), null)?.pass;
  if (!v || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
}
function rememberPass(pass) {
  if (!pass) { fs.rmSync(passPath(), { force: true }); return; }
  fs.writeFileSync(passPath(), JSON.stringify({ pass: safeStorage.encryptString(pass).toString('base64') }));
}
/** 记着口令时：本机改过的写上去，仓库里别台改过的拿下来。同步拉完、开机、改 key 后都调 */
function autoVault() {
  const pass = rememberedPass();
  if (!pass || !vault.providers(dataDir()).length) return { imported: 0 };
  let repo;
  try { repo = vault.readAll(dataDir(), pass); } catch { rememberPass(''); return { imported: 0, forgot: true }; }   // 口令在别台换过
  const local = localKeys(), stale = staleKeys();
  const up = Object.fromEntries(keyIds().filter(p => local[p] && (!repo[p] || stale.includes(p))).map(p => [p, local[p]]));
  if (Object.keys(up).length) vault.write(dataDir(), pass, up);
  if (stale.length) setStale(null);
  const imported = importKeys(Object.fromEntries(keyIds().filter(p => repo[p] && !up[p]).map(p => [p, repo[p]])));
  return { imported, written: Object.keys(up).length };
}

const localKeys = () => Object.fromEntries(keyIds().map(p => [p, savedKey(p)]));

// 记的是哪几家的 key 在这台改过：只有这几家写上去，别家可能是另一台更新的。老版本记的 true 当全部
const staleKeys = () => { const v = settings().vaultStale; return v === true ? keyIds() : Array.isArray(v) ? v : []; };
function setStale(provider) {
  const s = settings();
  if (provider) s.vaultStale = [...new Set([...staleKeys(), provider])]; else delete s.vaultStale;
  saveSettings(s);
}

function openVault(pass) {
  try { return vault.readAll(dataDir(), pass); } catch { throw new Error('口令不对'); }
}

/** 解出来的 key 存到本机；返回存了几个 */
function importKeys(keys) {
  let n = 0;
  let own = false;
  for (const p of keyIds()) if (keys[p] && keys[p] !== savedKey(p)) { saveKey(p, keys[p]); n++; own = own || ais.OWN.test(p) || mcpOut.OWN.test(p); }
  if (n) { for (const p of MODEL_KEYS) engine?.setKey(p, readKey(p)); registerDevice(); }
  if (own) for (const id of Object.keys(readJson(outAuthPath(), {}))) if (savedKey(id) === ais.GONE) outAuth.drop(id).catch(() => {});   // 别台移出了：这台的登录也作废
  if (own) applyOwn(true).catch(e => console.error('名册没换上', e.message));
  return n;
}

/**
 * 输一次口令。仓库里还没有密文：用它把本机的 key 加密写进去。
 * 已经有：先得解得开；key 在这台改过就写上去，没改过就拿下来（别的电脑可能换过 key）。
 */
function setVaultPass(pass) {
  pass = String(pass || '');
  if (!pass) throw new Error('输入口令');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了');
  const local = localKeys();
  if (!vault.providers(dataDir()).length) {
    if (pass.length < 8) throw new Error('口令至少 8 个字');
    if (!Object.values(local).some(Boolean)) throw new Error('这台电脑上还没有 key');
    vault.write(dataDir(), pass, local);
    setStale(null);
    rememberPass(pass);
    return { imported: 0, written: true };
  }
  const repo = openVault(pass);
  const up = Object.fromEntries(keyIds().filter(p => !repo[p] || staleKeys().includes(p)).map(p => [p, local[p]]));
  const written = vault.write(dataDir(), pass, up);
  const imported = importKeys({ ...repo, ...Object.fromEntries(Object.entries(up).filter(([, k]) => k)) });
  setStale(null);
  rememberPass(pass);
  return { imported, written };
}

/** 换口令：旧的解得开才用新的重写全部 */
function changeVaultPass(old, next) {
  next = String(next || '');
  if (next.length < 8) throw new Error('口令至少 8 个字');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了');
  if (!vault.providers(dataDir()).length) throw new Error('仓库里还没有加密的 key');
  const keys = openVault(String(old || ''));
  for (const p of keyIds()) if (savedKey(p) && (!keys[p] || staleKeys().includes(p))) keys[p] = savedKey(p);
  vault.write(dataDir(), next, keys);
  importKeys(keys);
  setStale(null);
  rememberPass(next);
  return true;
}

/** 这台改了 key：仓库里有密文的话记下它旧了 */
function setOwnKey(provider, key) {
  const before = savedKey(provider);
  saveKey(provider, key);
  if (key && key !== before && vault.providers(dataDir()).length) { setStale(provider); autoVault(); }
}

// ---------------------------------------------------------------- 设备
// 每个 Mass 安装是一台设备：编号存在本机 userData，登记表写进数据目录 devices/<编号>.json（以后跟着 GitHub 同步，大家都看得见谁能跑什么）。
function device() {
  const file = path.join(app.getPath('userData'), 'device.json');
  let d = readJson(file, null);
  if (!d) {
    d = { id: crypto.randomBytes(4).toString('hex'), name: os.hostname(), createdAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(d, null, 2));
  }
  return d;
}

function saveDevice(d) {
  fs.writeFileSync(path.join(app.getPath('userData'), 'device.json'), JSON.stringify(d, null, 2));
}

let gitVer = '';   // 查到过就不再查；没装 git 的每次登记再看一眼

// ---------------------------------------------------------------- 额度
// 每 10 分钟问一次，跑完一件活、打开「AI」页或团队页时也问（离上次不到 1 分钟就不问）。随设备登记同步，另一台的 bot 看那台的数。
const quotas = {};   // { codex: { tiers, credits?, at, error?, none? } }：问不到时留着上次的数，只记下为什么；none 是官方本来就不给查，不算出错
let quotaBusy = null, quotaAt = 0;
// Claude Code 更新了就换新的，不用重启 Mass。一天看两次（12-22 用户定）；正用着的那版被更新删掉了就提前看，最多十分钟一次
let claudeSeen = Date.now();   // 启动时引擎自己找过一次
function freshClaude(now = Date.now()) {
  const exe = engine?.claudeState?.().exe, past = now - claudeSeen;
  if (!engine?.rescanClaude || past < 10 * 60e3 || (past < 12 * 3600e3 && (!exe || fs.existsSync(exe)))) return;
  claudeSeen = now;
  engine.rescanClaude().catch(() => {});
}

function refreshQuota(minMs = 60e3) {
  if (quotaBusy) return quotaBusy;
  if (!engine?.quotaAsks || Date.now() - quotaAt < minMs) return Promise.resolve(false);
  quotaAt = Date.now();
  const asks = engine.quotaAsks({ ocgoKey: readKey('ocgo'), cmdcodeKey: readKey('cmdcode'), minimaxKey: readKey('minimax'), fetch: (u, o) => require('electron').net.fetch(u, o) });
  for (const k of Object.keys(quotas)) if (!asks[k]) delete quotas[k];   // 退出登录、清了 key 的不再显示
  const before = JSON.stringify(quotas);
  quotaBusy = Promise.all(Object.entries(asks).map(async ([k, ask]) => {
    try { quotas[k] = { ...await ask(), at: new Date().toISOString() }; }
    catch (e) { quotas[k] = { ...(e.none ? {} : quotas[k]), none: !!e.none, ...(Object.keys(e.ids || {}).length ? { ids: e.ids } : {}), error: redact(e.message || String(e)), shape: e.shape || '' }; }
  })).then(() => { quotaBusy = null; if (JSON.stringify(quotas) !== before) notifyChanged(''); return true; });
  return quotaBusy;
}
/** 一个 bot 用的那家还剩多少：key 两台同一份，看本机的；Codex、Claude 各台自己登录，看它跑的那台 */
/** 查不到额度时一句话说为什么：哪台没报、没填 key、对方回了什么 */
function quotaWhy(bot, service, q) {
  if (q?.error) return q.error;
  if (!bot.here) {
    const d = devices().find(x => x.id === bot.device);
    return d ? `${d.name} 还没报额度${d.app ? `（那台是 ${d.app}）` : ''}` : '那台电脑还没登记';
  }
  if (['ocgo', 'cmdcode'].includes(service) && !readKey(service)) return '这台没填 key';
  if (service === 'agy') return 'Antigravity 的额度还没接';
  if (['codex', 'claude'].includes(service)) return `这台没登录 ${quotaView.SERVICES[service]}`;
  return '还没查到';
}
function quotaOf(bot) {
  const service = quotaView.serviceOf(bot.model);
  if (!service) return null;
  const there = devices().find(d => d.id === bot.device)?.quota?.[service];
  const q = bot.here ? quotas[service] : ['codex', 'claude'].includes(service) ? there : quotas[service] || there;
  const v = quotaView.forModel(quotaView.view(q), bot.model);
  return { service: quotaView.SERVICES[service], ...(v || { tiers: [] }), tight: quotaView.tightest(v), ...(v ? {} : { why: quotaWhy(bot, service, q) }) };
}
/** Claude Code 只认 opus、sonnet 这种简称，实际是几点几由各台装的版本定：{ 设备: { 'claude/opus': 'claude-opus-5-6' } } */
const modelIds = () => ({ ...Object.fromEntries(devices().filter(d => d.quota?.claude?.ids).map(d => [d.id, d.quota.claude.ids])), ...(quotas.claude?.ids ? { [device().id]: quotas.claude.ids } : {}) });
handle('quota:get', async force => {
  await refreshQuota(force ? 5e3 : 60e3);
  return Object.fromEntries(Object.entries(quotas).map(([k, q]) => [k, { ...quotaView.view(q), error: q.error || '' }]));
});

// 这台电脑底层的情况（主管排查用，跟着设备登记同步到每台）：只放状态，不放任何 key、token
function healthOf() {
  const out = { at: new Date().toISOString() };
  try {
    const sv = readJson(githubPath(), {});
    out.github = sv.login ? { login: sv.login, renews: !!sv.refresh, expiresAt: sv.expiresAt ? new Date(sv.expiresAt).toISOString() : null, expired: !!sv.expiresAt && Date.now() > sv.expiresAt, error: gh.error || null } : { login: null };
  } catch { out.github = { login: null }; }
  out.sync = { on: !!syncTarget(), at: syncState.at, error: syncState.error || null };
  try { const v = vaultView(); out.keys = { has: Object.fromEntries(PROVIDERS.map(p => [p, !!readKey(p)])), vault: v.inRepo, auto: v.auto, stale: v.stale }; } catch {}
  out.quotaErrors = Object.fromEntries(Object.entries(quotas).filter(([, q]) => q.error && !q.none).map(([k, q]) => [k, String(q.error).slice(0, 120) + (q.shape ? `；它回的是：${q.shape}` : '')]));
  if (faults.last()) out.fault = faults.last();
  return out;
}
function registerDevice() {
  if (!place.shouldRegister({ packaged: app.isPackaged, devSync: process.env.MASS_DEV_SYNC })) return;
  const d = device();
  const dir = path.join(dataDir(), 'devices');
  fs.mkdirSync(dir, { recursive: true });
  gitVer = gitVer || sync.gitVersion();
  fs.writeFileSync(path.join(dir, `${d.id}.json`), JSON.stringify({ id: d.id, name: d.name, app: app.getVersion(), jobs: jobs.CAP, claude: engine.claudeVersion?.() || '', tz: -new Date().getTimezoneOffset() * 60, git: gitVer, models: engine.runnableModels(), tools: d.tools || {}, notes: d.notes || [], health: healthOf(), quota: Object.fromEntries(Object.entries(quotas).filter(([, q]) => q.tiers || q.ids).map(([k, { error, ...q }]) => [k, q])), lastSeen: new Date().toISOString(), spent: spentBook.all(), outside: outsideBook.mine(), ...(linkServer?.port ? { inbox: inboxDir(), lan: { ips: process.env.MASS_LINK_IPS ? process.env.MASS_LINK_IPS.split(',') : link.lanAddresses(), port: linkServer.port, key: linkKey() } } : {}) }, null, 2));
}

// 这台电脑上装了什么：在 bot 跑命令的那个 shell 里真跑一下 --version，跑得通才算有（Windows 的 python3 占位程序跑不通）
const PROBES = ['node', 'npm', 'git', 'py', 'python', 'python3', 'uv', 'pwsh', 'ffmpeg', 'rg', 'jq', 'curl', 'dotnet', 'godot'];

async function probeTools() {
  const d = device();
  d.tools = await engine.probeTools(PROBES);
  d.toolsAt = new Date().toISOString();
  saveDevice(d);
  registerDevice();
}

function addDeviceNote(text) {
  const note = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!note) throw new Error('空的');
  const d = device();
  d.notes = [...new Set([...(d.notes || []), note])];
  saveDevice(d);
  registerDevice();
  return note;
}

function removeDeviceNote(i) {
  const d = device();
  d.notes = (d.notes || []).filter((_, n) => n !== i);
  saveDevice(d);
  registerDevice();
}

/** 条目全文，后面顺带它们引用的条目标题（要看全文用 recall 搜标题） */
// 「A —补充→ B」：从 A 看是「细化了 B」，从 B 看是「细节见 A」
const LINK_WORDS = { 引用: ['引用了', '被引用于'], 补充: ['细化了', '细节见'], 例外: ['是这条的例外', '例外见'], 前提: ['是这条的前提', '先看'], 同类: ['同类', '同类'] };
const linkWords = l => (LINK_WORDS[l.rel] || LINK_WORDS.引用)[l.dir === 'back' ? 1 : 0];

function withLinks(entries, skip = new Set()) {
  const linked = brain.linkedFrom(dataDir(), entries).filter(l => !skip.has(l.e.id));
  return [
    ...entries.map(brain.line),
    ...linked.map(l => `  ↳ 「${l.from.title.slice(0, 20)}」${linkWords(l)}：${l.e.title}（${l.e.id}）`),
  ].join('\n');
}

// 带知识页的那几行（写稿、编辑、视频）：约定带全文、带知识页、学到的东西用 note 记进它的家（见 kb.js）
const KB_ROOMS = new Set(['editorial']);
const kbOn = bot => KB_ROOMS.has(bot.post?.room);
const keepsOf = bot => roomMem.forPost(dataDir(), bot.post)?.keeps || (() => true);
/** 做手艺活的人开工先看的项目卡：知识页「项目」里和项目同名的那页 */
function cardText(bot) {
  const at = bot.post.at && projects.projects(dataDir()).find(p => p.id === bot.post.at);
  if (!at) return '';
  const card = kb.list(dataDir()).find(p => p.kind === '项目' && (p.project === at.name || p.name === at.name || p.keys.includes(at.name) || (at.scope && p.keys.includes(at.scope))));
  return `## 项目卡\n${card ? kb.card(card) : `「${at.name}」还没有项目卡。代码在哪、怎么跑、怎么测弄清以后，在交回里写一份，由用户点头后存。`}`;
}
/** 这几行的 bot 开头带的：约定全文、这一行每次都带的页、所有页的目录、怎么记 */
function kbText(bot) {
  if (posts.isPro(bot.post?.room)) return cardText(bot);
  if (!kbOn(bot)) return '';
  const d = dataDir(), pages = kb.list(d), room = bot.post.room;
  // 自己这一行的、通用的、本机的带全文；别处的（Mass、工作台怎么做）只带标题，要细节 recall 编号
  const full = e => ['通用', '本机', roomMem.forPost(d, bot.post)?.scope].includes(e.scope);
  const rules = brain.always(d).filter(keepsOf(bot)).sort((a, b) => full(b) - full(a)).map(e => full(e) ? `- **${e.title}**${e.body ? `：${String(e.body).replace(/\s+/g, ' ').slice(0, 300)}` : ''}（${e.id}）` : `- ${e.title}（${e.id}）`);
  const mine = pages.filter(p => p.rooms.includes(room) || (p.kind === '岗位' && p.name.endsWith(bot.post.name)));
  const others = pages.filter(p => !mine.includes(p));
  const byKind = kb.KINDS.map(k => [k, others.filter(p => p.kind === k).map(p => p.name)]).filter(([, l]) => l.length);
  return [
    `## 跟用户的约定（每次都要守）\n${rules.join('\n') || '（没有）'}`,
    `## 知识页\n记忆按「什么时候用」放在知识页里：平台页、工具页、项目档案、口味库、各人的笔记；做某件活的做法和坑在那个技能文件的「## 坑」节。说到哪个平台、项目，相关的页会自动带给你；也可以自己读文件（${kb.root(d)}）。\n${byKind.map(([k, l]) => `- ${k}：${l.join('、')}`).join('\n') || '（还没有别的页）'}`,
    ...mine.map(kb.view),
    `## 学到东西怎么记\n用 note 记：一条一句，写清怎么做 / 坑在哪；where 填技能编号、技能名或页名（拿不准就不填，系统找家，找不到进收件箱）。已有意思一样的不会重复记；和已有的矛盾，在 text 里写明「改：原来说……，实际……」。用户在对话里给你定规矩（「以后要……」「不要……」）时，记成规矩：section 填 规矩、said 放用户原话，where 填它管的那件装备或那一页（管所有网页操作的填「浏览器自动化」），不要只写进自己的记忆。你自己想改规矩或约定，用 ask_user 问用户。不再用 brain_propose。只关于你自己、别人用不上的习惯，才写你自己的记忆文件。`,
  ].join('\n\n');
}

// 跟用户的约定：每个 bot 每次都带（只带标题，要细节可以 recall 编号）；带知识页的在 kbText 里带全文
const pinnedText = bot => kbOn(bot) ? '' : brain.always(dataDir()).filter(roomMem.forPost(dataDir(), bot.post)?.keeps || (() => true)).map(e => `- ${e.title}（${e.id}）`).join('\n');

/** 给 bot 看的「这台电脑」 */
function machineText() {
  const d = device();
  const tools = d.tools || {};
  const has = Object.entries(tools).filter(([, v]) => v).map(([k, v]) => `${k}（${v}）`);
  const missing = Object.entries(tools).filter(([, v]) => !v).map(([k]) => k);
  return [
    `名字：${d.name}，系统：${os.platform() === 'win32' ? 'Windows' : os.platform()}，命令在 bash 里跑`,
    has.length ? `装了：${has.join('、')}` : '',
    missing.length ? `没有（别试）：${missing.join('、')}` : '',
    ...(d.notes || []).map(n => `- ${n}`),
    browserText(),
    devicesText(),
  ].filter(Boolean).join('\n');
}

// 各台电脑在不在：每台开着 Mass 时每 10 分钟在 devices/ 里记一次 lastSeen，15 分钟内记过就算在线（12-18 用户问主管「两台都在线吗」它答不上）
function devicesText() {
  const me = device().id, now = Date.now();
  const ago = ms => ms < 60e3 ? '刚刚' : ms < 3600e3 ? `${Math.round(ms / 60e3)} 分钟前` : ms < 86400e3 ? `${Math.round(ms / 3600e3)} 小时前` : `${Math.round(ms / 86400e3)} 天前`;
  const rows = place.latestPerName(dataDir()).filter(x => x.id && x.lastSeen).map(x => {
    const ms = now - Date.parse(x.lastSeen);
    if (x.id !== me && ms > 30 * 86400e3) return null;   // 一个月没开过的旧记录不列
    const state = x.id === me ? '就是这台，在线' : ms < 15 * 60e3 ? `在线（${ago(ms)}记过）` : `不在线（最后一次 ${ago(ms)}）`;
    return `- ${x.name}：${state}，Mass ${x.app || '?'}，能跑的模型：${shownModels(x.models || []).map(modelName).join('、') || '没有'}`;
  }).filter(Boolean);
  return rows.length > 1 ? `各台电脑（每台开着 Mass 就每 10 分钟报一次到）：\n${rows.join('\n')}` : '';
}

// ---------------------------------------------------------------- 浏览器（agent-browser 命令行 + 用户自己的 Chrome，见 chrome.js）
// bot 在 bash 里用 agent-browser 上网，用 yt-dlp 下视频。
const toolDirs = () => app.isPackaged
  ? [path.join(process.resourcesPath, 'bin')]
  : [path.join(__dirname, '..', 'node_modules', '@agent-browser', 'cli-win32-x64-msvc', 'bin'), path.join(__dirname, '..', 'tools', 'bin')];
const browserCli = () => toolDirs().map(d => path.join(d, 'agent-browser.exe')).find(p => fs.existsSync(p));
const browserReady = () => !!chrome.exe() && !!browserCli();

/** bot 开过的标签页（Chrome 给的编号，后台进程重启也不变）；短名丢了也认得是自己的 */
const ownTabsFile = () => path.join(app.getPath('userData'), 'chrome-tabs.json');
const tabsNow = () => ({ tabs: () => chrome.listTabs(browserCli()), mine: new Set(readJson(ownTabsFile(), [])) });
/** 开了新页之后：记下哪些是 bot 的；接上时顺带开的空白页没人用，关掉（12-22 用户：每次都会打开两个空白标签） */
let tidying = 0;
function tidyTabs() {
  clearTimeout(tidying);
  tidying = setTimeout(async () => {
    const run = args => new Promise(r => require('child_process').execFile(browserCli(), args, { windowsHide: true, timeout: 15000, env: process.env }, (e, out) => r(e ? '' : String(out))));
    let tabs = [];
    try { tabs = JSON.parse(await run(['tab', 'list', '--json'])).data.tabs; } catch { return; }
    const here = new Set(tabs.map(t => t.targetId));
    const mine = [...new Set([...readJson(ownTabsFile(), []).filter(id => here.has(id)), ...tabs.filter(t => t.label).map(t => t.targetId)])];
    fs.writeFileSync(ownTabsFile(), JSON.stringify(mine));
    for (const t of tabs) if (tabs.length > 1 && t.url === 'about:blank' && !t.label && !t.active && !mine.includes(t.targetId)) await run(['tab', 'close', t.tabId]);
  }, 6000);
}

const openChrome = (...args) => require('child_process').spawn(chrome.exe(), args, { detached: true, stdio: 'ignore' }).unref();
/** bot 跑 agent-browser 之前：Chrome 接不接得上、动的是不是它自己的页 */
async function browserGuard(command) {
  if (!chrome.calls(command).length) return '';
  if (!featureOn('browser')) return '用户没开浏览器这个功能，不用它做';
  const s = chrome.state();
  if (s === 'none') return '这台电脑没装 Chrome，用不了浏览器：停下来告诉用户';
  if (s === 'off') return '用户的 Chrome 还没打开连接开关。停下来告诉用户：到 Mass 的「设置」里「连接 Chrome」那一行点「连上」，照着勾上再叫你接着做。不要另开别的浏览器';
  if (s === 'closed') { openChrome(); return '用户的 Chrome 刚才没开，已经打开了，等 5 秒再跑一次这条命令'; }
  const no = await joinChrome();
  if (no === 'no') return '用户没允许连他的 Chrome。停下来告诉用户，不要再试';
  if (no === 'late') return 'Chrome 弹窗等用户点「允许」，等了 4 分钟没人点。停下来告诉用户：点了允许再叫你接着做。不要再试';
  return chrome.refuse(command, tabsNow());
}
/** 几个 bot 同时要用就等同一次；接上过就只问一下还连着没有（几十毫秒） */
let joining = null;
const joinChrome = () => (joining ||= chrome.connect(browserCli(), { onAsk: () => notifyUser('Chrome 在等你点「允许」', 'bot 要用你的 Chrome。去 Chrome 里点一下允许，它就接着做。') }).finally(() => { joining = null; }));
/** 命令跑完：用户自己开的页不给 bot 看 */
async function browserSeen(command, text) {
  if (!chrome.calls(command).length) return text;
  return chrome.hideTabs(command, text, tabsNow());
}

function applyBrowser() {
  const dirs = toolDirs();
  const rest = (process.env.PATH || '').split(';').filter(p => p && !dirs.includes(p));
  const on = featureOn('browser') && browserReady();
  process.env.PATH = (on ? [...dirs, ...rest] : rest).join(';');   // pi 的 bash 继承这个 PATH
  for (const k of Object.keys(process.env)) if (k.startsWith('AGENT_BROWSER_')) delete process.env[k];
  if (on) Object.assign(process.env, chrome.env());
}

function browserText() {
  if (!featureOn('browser') || !browserReady()) return '';
  return [
    '浏览器：用 agent-browser 命令上网。接的是用户自己平常用的 Chrome，用户登录过的网站都是登录状态。第一次用先跑 `agent-browser skills get core` 看用法。',
    '里面有用户自己开着的页，只动你自己开的：`agent-browser tab new --label <短名> <网址>` 开新页（短名必须写），`agent-browser tab <短名>` 切回去，`agent-browser tab list` 看有哪些（单独跑，不存文件不接管道）；查资料、预览这类临时页用完 `tab close <短名>`。开新页前先 tab list，已经开着的就切过去，别重复开。不要在 eval 里 window.open。',
    'Mass 已经接好：命令里不要加 --session、--profile、--cdp，不要 `agent-browser close`（会断开），不导出 cookies。所有 bot 共用这一个 Chrome。',
    '第一次接上时 Chrome 会弹窗问用户允不允许，Mass 会提醒用户、替你等（最多 4 分钟），这条命令慢是正常的，不要中途放弃重跑。',
    '遇到要登录、人机验证的页面：停下来告诉用户，在他的 Chrome 里那一页登录或点一下，不要自己填账号密码、不要反复刷新。',
    '不要改浏览器的可视区域（set viewport）；要整页图用 screenshot --full。',
    '要用户审核或确认的页面（发布、提交、付款这类）：填好就停，不点最后那个按钮，标签页留着给用户。',
    '小红书不许碰：不打开、不搜索、不填写、不看数据（它警告过账号用工具自动操作）。只备材料，由用户自己发。',
    '下载视频用 yt-dlp（-o 指到你能用的文件夹）；要登录才能下的就告诉用户。',
  ].join('\n');
}

/** 「登录」：在用户自己的 Chrome 里打开那个网站 */
function openBrowserLogin(url) { if (!chrome.exe()) throw new Error('这台电脑没装 Chrome'); openChrome(...(/^https:\/\//.test(url || '') ? [url] : [])); return true; }
/** 连接开关只能用户自己勾；Chrome 不让别的程序直接打开那一页，地址复制好，让用户粘贴 */
function openBrowserSwitch() { if (!chrome.exe()) throw new Error('这台电脑没装 Chrome'); require('electron').clipboard.writeText(chrome.SWITCH); openChrome(); return true; }

function devices() {
  // 同名旧编号只留最近报到的那条（重装、开发版留下的旧记录不再出现在设备卡/可选目标里）
  return place.latestPerName(dataDir());
}

const canRun = bot => { const can = engine.runnableModels(); return can.includes(bot.model) || (!!bot.fallback && can.includes(bot.fallback)); };
/** 额度见底了没有（还有备用点数的不算）；见底返回哪一档 */
function emptyOf(bot) {
  const q = quotaOf(bot);
  return q?.tight && q.tight.left <= 0 && !q.credits ? `${q.service} ${q.tight.label}的额度用完了` : '';
}
// 查不到、只在报错里说过的（spent.js）
const spentBook = spentMod.make(path.join(app.getPath('userData'), 'spent.json'));
const spentTill = (model, on = device().id) => spentMod.until(standin.service(model), on, { me: device().id, mine: spentBook.all(), devices: devices() });
const spentOf = bot => { const no = emptyOf(bot), t = no ? 0 : spentTill(bot.model, bot.here === false ? bot.device : undefined); return no || (t ? `${quotaView.SERVICES[standin.service(bot.model)] || standin.service(bot.model)} 的额度用完了，${clock(t)} 才恢复` : ''); };
/** 又能用了（做成了一件）：记着的划掉，另一台也跟着知道 */
const spentGone = service => { if (spentBook.clear(service, spentTill(`${service}/`))) registerDevice(); };
const casting = () => ({ runnable: engine.runnableModels(), efforts: engine.modelEfforts?.() || {}, spent: spentOf });
/** 聊天、整理记忆这类临时用一下的：主模型用不了就拿候补 */
const standing = bot => standin.choose(bot, casting()).bot;
const modelName = m => m.split('/').slice(1).join('/') || m;

function needWorking(bot) {
  if (bot.paused) throw new Error(`${bot.name} 停用了，在团队页打开才接活`);
}
/** 实习生不接项目的活 */
function needPost(bot, projectId) {
  const why = posts.refuse(dataDir(), bot, projectId);
  if (why) throw new Error(why);
}
/** 同一个项目的代码，一台电脑上一次只让一个写代码的动。返回正在动的那个人 */
function repoBusy(bot, projectId) {
  if (bot.post?.room !== 'code' || !projectId) return '';
  for (const e of running.values()) if ((bot.hand || e.bot.id !== bot.id) && e.bot.post?.room === 'code' && e.run.work?.project === projectId) return e.bot.name;
  return '';
}
function needRepo(bot, projectId) {
  const who = repoBusy(bot, projectId);
  if (who) throw new Error(`「${who}」正在改这个项目的代码，等它做完再派给「${bot.name}」`);
}
/** 同事之间派活：做手艺活的必须知道是哪个项目，同一份代码不能两个人一起动 */
function needHand(bot, projectId) {
  needPost(bot, projectId);
  if (posts.isPro(bot.post?.room) && !projectId) throw new Error(`「${bot.name}」要知道是哪个项目的活：先用 work_start 在那个项目里开一件事，再把 work 带上`);
  if (place.of(dataDir(), bot.id).here) needRepo(bot, projectId);
}
/** 这次运行里的 bot：做手艺活的带上手上那个项目 */
const atRun = (bot, run) => (posts.isPro(bot.post?.room) && run?.work ? store.get(dataDir(), bot.id, run.work.project) : bot);
/** going：手上已经开了头的，停用了也让它做完 */
function needRun(bot, going) {
  if (!going) needWorking(bot);
  place.needHere(dataDir(), bot);
  if (!canRun(bot)) throw new Error(`这台电脑跑不了 ${modelName(bot.model)}`);
}
const agentDir = () => path.join(app.getPath('userData'), 'pi');

// ---------------------------------------------------------------- 对话
// 给界面的消息：只留要画的（用户说的、bot 说的、用了什么工具和结果）
function textOf(content) {
  if (typeof content === 'string') return content;
  return (content || []).filter(c => c.type === 'text').map(c => c.text).join('');
}

function briefArgs(args) {
  if (!args) return '';
  const first = args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.url ?? args.query ?? args.title ?? args.question ?? args.text;
  if (first != null) return String(first).slice(0, 300);
  // 别的：只列字符串值，不要 JSON 的括号引号
  return Object.values(args).filter(v => typeof v === 'string' || typeof v === 'number').join(' · ').slice(0, 300);
}

// imageDir：聊天里这个 bot 的附图目录。不传（运行的记录）或路径不在里面，那一块就照原文显示
function simplify(messages, imageDir = '') {
  const out = [];
  const tools = new Map();
  for (const m of messages) {
    const at = m.timestamp ? { at: m.timestamp } : {};
    if (m.role === 'user') {
      const { remote, text: raw } = thread.unwrap(sidenote.strip(textOf(m.content)));   // 「每台电脑」的 bot：前面包着的别台对话拆回来显示
      for (const r of remote) out.push({ kind: 'remote', ...r });
      if (!raw.trim() && sidenote.only(textOf(m.content))) continue;   // 后台的活带回来的结果：只给它看
      const said = attach.own(imageDir, raw);
      out.push(said
        ? { ...at, kind: 'user', text: said.text, ...(said.images.length ? { images: said.images.map(x => x.id) } : {}), ...(said.docs.length ? { docs: said.docs.map(x => ({ id: x.id, name: x.name })) } : {}) }
        : { ...at, kind: 'user', text: raw });
    }
    else if (m.role === 'assistant') {
      const text = textOf(m.content);
      if (text) out.push({ ...at, kind: 'assistant', text });
      for (const c of m.content || []) {
        if (c.type !== 'toolCall') continue;
        const t = { ...at, kind: 'tool', id: c.id, name: c.name, args: briefArgs(c.arguments), result: null, isError: false };
        tools.set(c.id, t);
        out.push(t);
      }
      if (m.stopReason === 'error' && m.errorMessage) out.push({ ...at, kind: 'error', text: m.errorMessage });
    } else if (m.role === 'toolResult') {
      const t = tools.get(m.toolCallId);
      if (t) { t.result = textOf(m.content).slice(0, 4000); t.isError = !!m.isError; }
    }
  }
  return out;
}

// 给界面的整段对话：已落定的 + 还在出的那条（流式回复）+ 排队等这一轮做完的用户消息。
// 正在出字的和排队中的都还不在 session.messages 里，快照时得补上，不然重新打开对话会把它们擦掉。
function chatView(session, imageDir = '') {
  const out = simplify(session.messages, imageDir);
  const live = session.state?.streamingMessage;
  const streaming = live?.role === 'assistant' && live.stopReason !== 'error' ? textOf(live.content) : '';
  if (streaming) out.push({ kind: 'assistant', text: streaming, live: true });
  const queued = [...(session.getSteeringMessages?.() || []), ...(session.getFollowUpMessages?.() || [])]
    .map(text => ({ role: 'user', content: String(text) }));
  if (queued.length) out.push(...simplify(queued, imageDir));
  return { messages: out, streaming };
}

/** 告诉页面：大窗口和桌面上的球各一份 */
function toPages(body) {
  if (win && !win.isDestroyed()) win.webContents.send('chat:event', body);
  orb?.tell(body); if (reader && !['delta', 'tool', 'text', 'thinking'].includes(body?.type)) { reader.changed(); kitTray?.changed(); }
}
function send(botId, event) {
  toPages({ botId, ...event });
}

function closeChat(botId) {
  const chat = chats.get(botId);
  if (!chat) return;
  chat.unsubscribe();
  chat.session.dispose();
  chats.delete(botId);
  chatAsks.delete(botId);
}

// bot 能用的 Mass 工具背后的实现（定时、问用户）
const triggers = require('./triggers');
function scheduleView(s) {
  return { ...s, when: store.describe(s), next: s.off ? '' : clock(store.nextRun(s, new Date(s.lastRun || s.createdAt))) };
}
/** 一条定时或盯着的，给界面和 bot 看的样子 */
function routineView(bot, s) {
  const doer = doerOf(bot, s), seen = s.on ? { when: triggers.describe(s), next: '', ...(s.device === device().id ? watching.of(s.id) : {}) } : scheduleView(s);
  const last = store.runs(doer).filter(r => r.scheduleId === s.id && r.status !== 'waiting').at(-1), ends = last && ['done', 'failed'].includes(last.status);
  return { id: s.id, botId: bot.id, name: s.name || firstLineOf(s.what).slice(0, 30), what: s.what, watch: s.on?.kind || '', src: s.on?.url || (s.on?.repo ? `https://github.com/${s.on.repo}` : s.on?.path || ''), off: !!s.off, who: doer.name, ...seen,
    device: s.device && s.device !== device().id ? deviceText(s.device) : '', lastAt: s.lastRun || '', last: ends ? { run: last.id, status: last.status, text: firstLineOf(last.text) } : null, doing: !!last && !ends };
}
const routinesOf = bot => [...store.schedules(bot), ...triggers.list(bot)];
function routineOf(bot, id) { const s = routinesOf(bot).find(x => x.id === id); if (!s) throw new Error(`没有这一条：${id}`); return s; }

// 助理派活要知道什么活找谁（没有分工、用户自己排人的时候）
function vacancies(botId) {
  if (!store.list(dataDir()).find(b => b.id === botId)?.lead) return '';
  return '\n\n什么活找谁，看名字后面的标签：写代码找程序，图和模型找美术，给读者、玩家看的字都找主笔，配图和准备发帖找编辑，上架和找机会找发行。派活一定写明是哪个项目（挂在那个项目的事上），一步只派给一个人。发版前要有照清单检查过的结果，有不过或没测的列给用户定。没有合适的人就直说，不要硬塞。';
}
const leadBot = () => store.list(dataDir()).find(b => b.lead) || null;
const handBots = () => store.list(dataDir()).filter(b => b.hand);
/** 这种活现在会用哪个 AI；哪台都跑不了是空的 */
const handAi = b => { const go = placeHand(b, null); return go ? `${modelName(go.model)}${go.here ? '' : `，在 ${go.name}`}` : ''; };
function colleaguesText(botId) {
  const all = store.list(dataDir()), team = all.filter(b => !b.paused && b.id !== botId && !b.hand && !b.lead);
  if (all.some(b => b.hand)) return `ask_bot 的 bot 写活的种类，用哪个 AI、在哪台电脑做由 Mass 定：\n${hands.table(all.filter(b => b.id !== botId), handAi)}${team.length ? `\n\n另外还有：\n${team.map(b => `- ${b.name}：${b.duty || '（没写职责）'}`).join('\n')}` : ''}`;
  return store.list(dataDir()).filter(b => b.id !== botId && !b.paused).map(b => `- ${b.name}：${b.duty || '（没写职责）'}`).join('\n') + vacancies(botId);
}

// ask_bot 结果末尾的用量行，让派活的汇报时有数
function usageLine(u) {
  if (!u) return '\n\n用量：未知';
  const n = (u.input || 0) + (u.output || 0);
  return `\n\n用量：${u.engine || '?'}/${String(u.model || '').split('/').slice(1).join('/') || u.model || '?'}，${n} token，${u.cost > 0 ? '$' + u.cost.toFixed(4) : '花费未计（该引擎不报价）'}`;
}

// by：谁在派活，运行（delegation.begin 那条，带 run）或一段聊天（delegation.owner()）
// access：这次运行额外能碰的目录（jobQueue.runAccess）。readRoots 不给写文件的工具
// imageDir：聊天里这个 bot 放附图的目录，只给 read 这一个工具（命令行也不给）
const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'bash', 'powershell']);
const advises = has => ['release-plan', 'daily-scout', 'festival-watch', 'rival-watch', 'sales-check'].some(has);   // 带这几件的能提发行建议
function hooksFor(botId, by, onAsk, depth = 0, access = null, imageDir = '') {
  const tips = new Map();   // 说过一次「换个找得回的做法」的
  const bot = () => store.get(dataDir(), botId, by.run ? by.run.work?.project : by.at);
  const has = id => bot().profile.skills.some(g => g.id === id), voice = has('make-voice'), draw = has('minimax-image');
  const mm = (voice || draw) && minimax.forBot(minimaxApi, { cwd: bot().workdir, guard: (t, i) => hooks.guard(t, i) });
  // 权限按动作问（perm.js）。grants / refused：这件活（或这段对话）里点过「这次允许」「不允许」的
  const mine = () => by.run || by, stop = by.run ? onAsk : (q, options, access, grant) => chatAsk(botId, by, { question: q, options, access, grant });
  const needOk = (b, a) => {
    const no = perm.granted(mine().refused || [], a);
    if (no) return { reason: `用户没允许${a.what}。不要再试，也不要换别的办法做同一件事；别的接着做，缺了它做不完就在交回里说明` };
    if (a.tip) {   // 有找得回的做法：先提一句，它还是要做才去问
      const key = `${a.kind}|${a.keys.join('|')}`.toLowerCase(), at = tips.get(key);
      if (at === undefined) tips.set(key, Date.now());
      if (at === undefined || Date.now() - at < 1000) return { reason: `${a.what}，这要用户点头，先没做。${a.tip}。真的非这样不可，就原样再来一次，那时会停下来问用户` };
    }
    const c = perm.card(b.name, a);
    if (stop && stop(c.question, c.options, c.access, c.grant) !== false) return { reason: '这一步要用户点头，已经问了。这一轮先停下，不要换别的办法做', terminate: true };
    return { reason: `${a.what}，这要用户点头，现在问不了。别的接着做，在交回里写明这一步没做` };
  };
  const permEnv = toolName => {
    const b = bot(), p = perm.load(dataDir(), device().id), given = access ? [...access.roots, ...(READ_TOOLS.has(toolName) ? access.readRoots : [])] : [];
    if (imageDir && toolName === 'read') given.push(imageDir);
    if (READ_TOOLS.has(toolName)) given.push(...inboxFor(b));   // 另一台传来的文件
    return {
      cwd: b.workdir, own: [b.dir, ...(access?.roots || [])], roots: [...b.roots, ...given], shared: projects.projects(dataDir()).flatMap(x => projects.localDirs(dataDir(), x)),
      since: Math.max(Date.now() - 12 * 3600e3, (by.run ? Date.parse(by.run.startedAt) : by.since) || Date.now()), granted: [...p.always, ...(mine().grants || [])], said: by.run ? by.run.said || '' : by.said || '',
      at: { home: os.homedir(), data: dataDir(), local: app.getPath('userData'), app: app.isPackaged ? path.dirname(app.getPath('exe')) : '', never: p.never },
    };
  };
  const actionGuard = (toolName, input) => {
    // 对话和活抢同一个浏览器会互相打断：活在跑，对话这边就不开
    if (!by.run && !bot().lead && active.has(botId) && /\bagent-browser\b/.test(String(input?.command || ''))) return { reason: '你另一件活正在用浏览器，这边先别动。用户说的话已经转给那件活了，直接回他就行' };
    const b = bot(), at = permEnv(toolName);
    if (interns.isFree(b.model)) {   // 免费档会拿内容去训练：还是只能用自己文件夹里的，不问
      const out = boundary.check(toolName, input, { cwd: b.workdir, roots: at.roots });
      if (out) return { reason: `${out.path} 不在你的文件夹里。免费模型只能用自己文件夹里的东西，要别的就跟派活的人说` };
    }
    const r = perm.judge(toolName, input, at);
    return !r ? null : r.no ? { reason: r.no } : needOk(b, r.ask);
  };
  /** 网页上的按钮：付钱、发布由用户自己点，删除这类要问 */
  const pressGuard = async command => {
    for (const x of chrome.presses(command)) {
      const text = x.text || await chrome.textOf(browserCli(), x.ref), r = perm.button(text);
      if (r?.no) return { reason: r.no };
      if (!r) continue;
      const { ask } = perm.button(text, await chrome.siteOf(browserCli()));
      if (!perm.granted(mine().grants || [], ask)) return needOk(bot(), ask);
    }
    return null;
  };
  const hooks = {
    ...(mm ? { minimax: { ...(voice ? { voices: mm.voices, speech: mm.speech } : {}), ...(draw ? { image: mm.image } : {}) } } : {}),
    ...(has('social-read') ? { social: monid.forBot(monidApi) } : {}),
    ...(has('cut-video') ? { video: video.forBot(videoApi, { cwd: bot().workdir, guard: (t, i) => hooks.guard(t, i) }) } : {}),
    ...(!interns.isFree(bot().model) && fileTargets().length ? { sendFile: a => {
      const f = path.resolve(bot().workdir, String(a.file || '')), no = hooks.guard('read', { path: f, file_path: f });
      if (no) throw new Error(no.reason);
      return sendFile({ ...a, file: f }, bot().name);
    } } : {}),
    ...(interns.isFree(bot().model) ? {} : { videoKit: a => addVideoKit(a, bot().name) }),
    // 助理在对话里派活：放到后台就回来，不占着对话；别的照旧等它做完
    askBot: async (name, task, work, more = {}) => {
      const to = !by.run && bot().lead ? hands.find(store.list(dataDir()), name) : null;
      return to?.hand ? handOff(to, by, { ...more, task, work }) : delegation.delegate(bot(), name, task, depth, by, work);
    },
    ...(bot().lead && handBots().length ? { hands: handDesk(bot()) } : {}),
    // 管事的工具：who 固定是这个 bot；开了新事而这次运行还没挂事，就挂上去
    work: workForBot(bot().name, ref => {
      const mine = by.run && running.get(by.run.id);
      if (mine && !mine.run.work) { mine.run.work = ref; store.saveRun(mine.bot, mine.run); }
    }),
    ...(bot().profile.skills.some(g => g.id === 'weekly-checkup') ? { checkup: a => runCheckup(bot(), a) } : {}),
    maint: {   // 底层排查、省钱排查：常用对应技能的才有
      ...(bot().profile.skills.some(g => g.id === 'system-check') ? { system: () => { registerDevice(); return require('./health').report(dataDir()); } } : {}),
      ...(bot().profile.skills.some(g => g.id === 'token-check') ? { tokens: a => require('./health').usageReport(store.list(dataDir()).map(b => ({ name: b.name, model: b.model, runs: store.runs(b), schedules: store.schedules(b) })), { days: Math.min(30, Math.max(1, Number(a.days) || 7)) }) } : {}),
    },
    // 先在自己这一行的记忆里找；没有，或者自己说要（all），才翻整个图书馆
    recall: (query, all = false) => {
      const d = dataDir(), room = all ? null : roomMem.forPost(d, bot().post);
      let found = brain.search(d, query, { n: 8, where: room && room.sees(roomMem.scopesIn(d, String(query))) }), note = '';
      if (room && found.length) note = `\n（只搜了「${room.name}」自己的和通用的；要翻整个图书馆，all 填 true）`;
      else if (room && !room.only) { found = brain.search(d, query, { n: 8 }); if (found.length) note = `\n（「${room.name}」没有相关的，这些是图书馆里别处的）`; }
      brain.logUse(d, device().id, bot().name, 'recall', found.map(r => r.e.id));
      const said = found.length ? withLinks(found.map(r => r.e)) + note : '';
      if (interns.isFree(bot().model)) return said;
      return plans.near(query).then(ps => [said, ps.length && `相关的页面（全文用 page 读）：\n${ps.map(p => `- ${p.id.slice(0, 8)} ${p.title}（${p.scope}）`).join('\n')}`].filter(Boolean).join('\n\n'));
    },
    brainPropose: input => {
      if (!input.scope) input = { ...input, scope: roomMem.forPost(dataDir(), bot().post)?.scope };   // 没写范围就算自己这一行的
      const refs = (Array.isArray(input.refs) ? input.refs : []).map(String).filter(id => brain.resolve(dataDir(), id));
      if (refs.length) input = { ...input, body: `${input.body || ''}${input.body ? '\n\n' : ''}（参 ${refs.join('、')}）` };
      const e = brain.propose(dataDir(), input, `bot:${bot().name}`);
      updateTray();
      notifyChanged(botId);
      if (e.duplicate) return `大脑里已经有这条了（${e.status}）：${e.title}`;
      const near = brain.similar(dataDir(), e, { n: 2, min: 0.25 });
      return `交上去了，审过就能搜到：${e.title}` + (near.length ? `\n大脑里已有相近的：\n${near.map(r => brain.line(r.e)).join('\n')}` : '');
    },
    brainFor: (() => {
      const shown = new Set();   // 这一段对话里带过的不再带
      return prompt => {
        const d = dataDir();
        prompt = attach.split(sidenote.strip(prompt)).text;   // 附图的路径不拿来搜
        if (!prompt.trim()) return '';
        const topic = brain.withoutScopeWords(prompt);   // 项目名只用来定项目，不拿来比内容
        // 这次说到了哪个项目（或 bot 就在那个项目里干活）：规范只带这个项目的；经验也只在这个项目和通用的里面找，免得别的项目碰巧同词的混进来
        const b = bot();
        const scopes = roomMem.scopesIn(d, b.workdir !== b.dir ? `${prompt}\n${b.workdir}` : prompt);   // 自己的 bot 文件夹路径里带 Mass，不算
        const room = roomMem.forPost(d, b.post);   // 自己这一行的、通用的，加上这次说到的项目
        const inScope = room ? room.sees(scopes) : e => !scopes.length || scopes.includes(e.scope) || ['通用', '本机', 'mass'].includes(e.scope);
        const exp = brain.search(d, topic, { n: 4, minHits: 2, exclude: shown, maxDf: 0.12, where: e => e.kind !== '约定' && inScope(e) }).filter(r => r.score >= 12);
        for (const r of exp) shown.add(r.e.id);
        const rules = scopes.length || room ? brain.search(d, topic, { n: 5, minHits: 2, exclude: shown, where: e => e.kind === '规范' && inScope(e) && (scopes.includes(e.scope) || !!room?.own(e)) }) : [];
        for (const r of rules) shown.add(r.e.id);
        const found = [...rules, ...exp];
        brain.logUse(d, device().id, bot().name, 'auto', found.map(r => r.e.id));
        // 带知识页的：说到的平台、项目、工具的页先带上（开头已经带过的、这段对话带过的不再带）
        const pages = kbOn(b) ? kb.match(d, prompt).filter(p => !shown.has(p.file) && !p.rooms.includes(b.post.room)).slice(0, 3) : [];
        for (const p of pages) shown.add(p.file);
        return [...pages.map(kb.view), withLinks(found.map(r => r.e), shown)].filter(Boolean).join('\n\n');
      };
    })(),
    deviceNote: text => { const n = addDeviceNote(text); notifyChanged(botId); return n; },
    ...(!by.run && !interns.isIntern(bot()) ? { rule: a => { const r = store.rule(dataDir(), botId, a); notifyChanged(botId); return r; } } : {}),   // 只在和用户的对话里有：派来的活、定时里没有
    ...(kbOn(bot()) ? { note: a => { const r = kb.note(dataDir(), { ...a, by: bot().name }, skills.all(dataDir())); notifyChanged(botId); return r; } } : {}),
    // 用浏览器的命令要先问 Chrome 哪些页是谁的，回的是 Promise；别的照旧当场回
    guard: (toolName, input) => {
      const off = offlimits.check(toolName, input);
      if (off) return { reason: off };
      const no = actionGuard(toolName, input);
      if (no || !input?.command || !chrome.calls(String(input.command)).length) return no;
      const wait = surfing(by, by.run?.title || bot().name);
      if (wait) return { reason: wait };
      return browserGuard(String(input.command)).then(reason => { if (reason) return { reason }; if (/\btab new\b/.test(input.command)) tidyTabs(); return pressGuard(String(input.command)); });
    },
    seen: (input, text) => (input?.command ? browserSeen(String(input.command), text) : text),
    calendar: a => calAct(a, bot().name, true),
    ...(interns.isFree(bot().model) ? {} : { toolbox: a => boxAct(a, bot().name) }), ...(interns.isFree(bot().model) || !plans.on() ? {} : { plan: { todo: a => plans.todo(a, bot().name), page: a => plans.page(a, bot().name), ...(logs.on() ? { changelog: a => logs.act(a, bot().name) } : {}), ...(steamNums.on() ? { steam: a => steamNums.act(a) } : {}) } }),   // 待办和页面是没公开的东西，也不给免费档
    ...(interns.isFree(bot().model) || !entryBook.on() ? {} : { entry: a => entryBook.entry(a, bot().name) }),
    ...(interns.isFree(bot().model) || !outsideBook.on() ? {} : { outside: async a => {
      const t = a?.action === 'call' ? await outsideBook.which(a) : null;   // 外面服务里会改东西的工具
      if (t && !t.read) {
        const ask = { kind: 'outside', keys: [`${t.server} ${t.tool}`], what: `用 ${t.server} 的 ${t.tool}，它能改那边的东西：${JSON.stringify(a.args || {}).slice(0, 300)}`, always: `用 ${t.server} 的 ${t.tool}` };
        const no = perm.pick([ask], permEnv('outside')) && needOk(bot(), ask);
        if (no) return no.reason;
      }
      const text = await outsideBook.run(a, bot().name), g = outsideBook.drafted(a), d = g && gmail.draftOf(typeof a.args === 'string' ? {} : a.args, text);
      if (!d) return text;
      mails.wrote(d, { server: g, bot: bot().id, at: new Date().toISOString() }); notifyChanged(bot().id);
      return `${text}\n\n（这封信已经摆在你和用户的对话里，用户看过点「发送」就发出去，不用让用户去 Gmail，也不用再把正文贴一遍。要改就用 update_draft 改这一封，别新建）`;
    } }),
    // 激活码、别人的联系方式不给免费档看：免费档的内容会被拿去改进产品
    ...(advises(has) && !interns.isFree(bot().model) ? { advice: a => relAct(advice, a, bot().name) } : {}),
    ...((has('send-keys') || has('outreach')) && !interns.isFree(bot().model) ? { release: { ...(has('send-keys') ? { keys: a => relAct(steamkeys, a, bot().name) } : {}), contacts: a => relAct(contacts, a, bot().name) } } : {}),
    ...(!by.run && !interns.isIntern(bot()) ? { skill: Object.assign(a => saveSkill(bot(), a), { kinds: !!bot().lead && handBots().length > 0 }) } : {}),   // 存技能也只在和用户的对话里
    scheduleAdd: input => addRoutine(bot(), input || {}),
    scheduleList: () => routinesOf(bot()).map(s => { const v = routineView(bot(), s); return { ...v, who: v.who === bot().name ? '' : v.who }; }),
    scheduleChange: (id, a) => routineAct(bot(), a.op, id, a),
    scheduleRemove: id => { routineAct(bot(), 'remove', id); },
    ask: onAsk || (() => { throw new Error('聊天里直接问用户就行'); }),
  };
  return hooks;
}

/** 对话里要用户点头的一步：bot 停在这，卡片排在这段对话最后。只在内存里：Mass 重开或换了一段就没了，bot 再做那一步会再问 */
const chatAsks = new Map();
function chatAsk(botId, owner, ask) {
  if (!chatAsks.has(botId)) chatAsks.set(botId, { ...ask, id: `chat:${Date.now().toString(36)}`, owner, updatedAt: new Date().toISOString() });
  notifyChanged(botId);
}
/** 用户回了卡片：记下来，返回给 bot 看的那句。at：记在这件活还是这段对话上 */
function settleGrant(grant, text, at) {
  const v = perm.verdict(text, grant), keys = (grant.once || grant.keys || []).map(key => ({ kind: grant.kind, key }));
  if (v === 'always') perm.always(dataDir(), device().id, grant);
  if (v) { at.grants = [...(at.grants || []), ...keys]; return `用户允许了：${grant.what}。把刚才那一步原样再做一次，接着做。`; }
  if (String(text).trim() !== perm.DENY) return `用户回复：${text}\n（没有点「允许」：${grant.what}。先照他说的来，那一步先别做。）`;
  at.refused = [...(at.refused || []), ...keys];
  return `用户没允许：${grant.what}。不要再做这一步，也不要换别的办法或找同事去做同一件事。别的接着做；缺了它做不完，就说明做到哪了、缺什么。`;
}

function notifyChanged(botId) { send(botId, { type: 'changed' }); updateTray(); }

// 对话分段：隔 2 小时没说话（或点「新对话」）这一段就结束。结束的段做一次收尾：
// 用 bot 自己的模型把值得长期留的写进记忆、写一行「最近做过的事」，然后这段原文只在本机留 7 天。
const IDLE_MS = 2 * 60 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const wrapping = new Set();   // 正在收尾的会话文件
const retries = require('./backoff').make();   // 收尾、记忆整理失败后别每个 tick 都再花一次 token
const fileStamp = file => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return null; } };

const wrappedFile = bot => path.join(bot.sessionsDir, 'wrapped.json');
const isWrapped = (bot, file) => readJson(wrappedFile(bot), []).includes(path.basename(file));
function markWrapped(bot, file) {
  const list = readJson(wrappedFile(bot), []);
  list.push(path.basename(file));
  fs.mkdirSync(bot.sessionsDir, { recursive: true });
  fs.writeFileSync(wrappedFile(bot), JSON.stringify(list.slice(-500)));
}

function chatFiles(bot) {
  if (!fs.existsSync(bot.sessionsDir)) return [];
  return fs.readdirSync(bot.sessionsDir).filter(f => f.endsWith('.jsonl'))
    .map(f => { const file = path.join(bot.sessionsDir, f); return { file, mtime: fs.statSync(file).mtimeMs }; })
    .sort((a, b) => b.mtime - a.mtime);
}

function transcript(messages, imageDir = '') {
  const lines = [];
  for (const m of simplify(messages, imageDir)) {
    if (m.kind === 'user') {
      const bits = [];
      if (m.images?.length) bits.push(`${m.images.length} 张图`);
      if (m.docs?.length) bits.push(`${m.docs.length} 个文件`);
      lines.push(`用户：${m.text}${bits.length ? `（附了 ${bits.join('、')}）` : ''}`);
    }
    else if (m.kind === 'assistant') lines.push(`你：${m.text}`);
    else if (m.kind === 'tool') lines.push(`（用了 ${m.name}：${m.args}${m.isError ? '，出错' : ''}）`);
  }
  const text = lines.join('\n');
  return text.length > 60000 ? '…（前面省略）\n' + text.slice(-60000) : text;
}

// 一段对话或一次活结束：补进以后还用得上的经验，删掉这段证明是错的、过时的、本不该进记忆的条目。
// 删的时候记成一次整理（前后全文都留着），记忆面板里能撤销。
async function wrapUp(bot, file, { run = null } = {}) {
  if (interns.isIntern(bot)) { if (!run && !isWrapped(bot, file)) markWrapped(bot, file); return; }   // 实习生不攒记忆，也不往大脑交
  if ((!run && bot.paused) || wrapping.has(file) || (!run && isWrapped(bot, file)) || !canRun(bot) || !place.of(dataDir(), bot.id).here) return;
  const input = run ? null : fileStamp(file);
  if (input && !retries.ready(file, input, Date.now())) return;
  wrapping.add(file);
  try {
    let messages = run ? takeup.own(engine.readMessages(file), run) : engine.readMessages(file);
    if (!messages.some(m => m.role === 'user')) { if (!run) markWrapped(bot, file); return; }
    // 另一台派来的活：开头那段里有 Mass 加的模板（不许 commit 之类），不去掉会被当成用户的约定提炼进大脑
    if (run?.job) messages = messages.map(m => (m.role === 'user' ? { ...m, content: jobs.withoutTemplate(textOf(m.content)) } : m));
    const before = store.readMemory(bot);
    const lines = store.memoryLines(before);
    const known = new Map(brain.list(dataDir()).map(e => [e.id, e]));
    const shown = [...new Set(brain.idsIn(fs.readFileSync(file, 'utf8')))].filter(id => known.has(id));
    const answer = await engine.ask(standing(bot), {
      agentDir: agentDir(),
      system: `你是「${bot.name}」，职责：${bot.duty || '（没写）'}。${run ? `一次活「${run.title}」刚做完` : '一段和用户的对话刚结束'}，原文过几天会删掉，只有记忆和一行流水会长期留下。`,
      prompt: `## 现在的记忆（编号）\n${lines.map((l, i) => `${i + 1}. ${l.replace(/^- /, '')}`).join('\n') || '（空）'}\n\n## 刚结束的${run ? '活' : '对话'}\n${transcript(messages, run ? '' : attach.dirFor(imagesRoot(), bot.id))}\n\n` +
        '1. add：从这里找出过几个月还成立、记忆里还没有的、只关于你自己怎么干活的经验（你的做法、你踩过的坑）。不要：这件事做到哪了、还差什么、在等用户回什么；能用哪些文件夹、有什么权限；只对这一次成立的事。\n' +
        (run ? '   这是派来的活：只记做事时碰到的事实（工具、网站、文件怎么用，哪里会出错）。这次怎么要求的、哪里被退回、写法和风格该怎样，都不要变成规矩，下次由你自己判断。\n' : '') +
        '   brain：对谁都有用的（用户明确说的规则和偏好、定下的决定、某件事的正确做法），而且这段里没有用 brain_propose 交过的，最多 2 条，宁缺勿滥：[{"kind":"约定|规范|经验","title":"一句话","body":"补充"}]。\n' +
        '2. drop：现在的记忆里哪些条目要删（给编号）。这几类一律删，不管内容对不对：讲某件活做到哪了、没做完、在等用户的；讲能用哪些文件夹、有没有权限、被批准了什么的。另外删：被这段证明是错的；和别的条目说反了的旧说法（留新的）。用户的偏好和定下的做法拿不准就别删。\n' +
        (run ? '' : '3. log：用一句话写这段做了什么（给以后的你看，带上关键结果）。\n') +
        (shown.length ? `4. used：这段里带给你的大脑记忆如下，哪些真的影响了你的做法或回答（给编号；只是看到、没起作用的不算）：\n${shown.map(id => `- ${id}：${known.get(id).title}`).join('\n')}\n` : '') +
        '只回 JSON，不要别的：{"add": ["一条一句"], "brain": [], "drop": [编号]' + (shown.length ? ', "used": ["编号"]' : '') + (run ? '' : ', "log": "一句话"') + '}。没有就给空数组。',
    });
    const json = JSON.parse((answer.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    const drop = new Set((Array.isArray(json.drop) ? json.drop : []).map(Number).filter(n => n >= 1 && n <= lines.length));
    if (drop.size && store.readMemory(bot) === before) {   // 期间 bot 自己又改过记忆就先不删，免得删错行
      const kept = lines.filter((_, i) => !drop.has(i + 1));
      store.writeMemory(bot, kept);
      store.saveUpkeep(bot, { id: Date.now().toString(36), at: new Date().toISOString(), before, after: store.readMemory(bot), summary: `收尾删掉 ${drop.size} 条过时的`, kind: 'wrap' });
    }
    store.appendMemory(bot, Array.isArray(json.add) ? json.add : []);
    const used = (Array.isArray(json.used) ? json.used : []).map(String).filter(id => shown.includes(id));
    brain.logUse(dataDir(), device().id, bot.name, 'used', used);
    for (const b of (Array.isArray(json.brain) ? json.brain : []).slice(0, 2)) {
      if (kbOn(bot)) {   // 带知识页的：不进大脑，记进它的家（约定类的不归 bot 记，丢掉）
        if (b?.kind !== '约定') try { kb.note(dataDir(), { text: [b?.title, b?.body].filter(Boolean).join('：').slice(0, 400), by: `${bot.name}（收尾）` }, skills.all(dataDir())); } catch { /* 太长、空的：不要 */ }
        continue;
      }
      if (brain.similar(dataDir(), { title: String(b?.title || ''), body: String(b?.body || ''), tags: b?.tags }, { n: 1, min: 0.45 }).length) continue;
      try { brain.propose(dataDir(), { ...b, scope: b?.scope || roomMem.forPost(dataDir(), bot.post)?.scope }, `bot:${bot.name}（收尾）`); } catch { /* 空标题之类：不要 */ }
    }
    if (!run) { store.addActivity(bot, 'chat', json.log || '', fs.statSync(file).mtimeMs); markWrapped(bot, file); retries.ok(file); }
    notifyChanged(bot.id);
  } catch (error) {
    if (input) retries.fail(file, input, Date.now());
    console.error('收尾失败', bot.name, path.basename(file), error.message);   // 对话：按退避再试；活：等下次整理
  } finally {
    wrapping.delete(file);
  }
}

// 每次 tick：结束闲了 2 小时的对话，收尾没收尾的段，删掉 7 天前的原文
function sweepChats(now) {
  try { mails.prune(now - 60 * 864e5); } catch (e) { console.error('清理发信记录失败', e.message); }
  try { attach.sweep(imagesRoot(), now, KEEP_MS); } catch (e) { console.error('清理聊天附图失败', e.message); }
  for (const bot of store.list(dataDir())) try {   // 一个 bot 的文件有问题，不耽误别的
    const chat = chats.get(bot.id);
    if (chat && !chat.session.isStreaming && now - chat.lastAt > IDLE_MS) {
      closeChat(bot.id);
      send(bot.id, { type: 'chatReset' });
    }
    const open = chats.get(bot.id)?.session.sessionFile;
    const files = chatFiles(bot);
    for (const { file, mtime } of files) {
      if (file === open) continue;
      // 最新那段在 2 小时内还可能被接着聊，先不收
      if (!isWrapped(bot, file)) { if (now - mtime > IDLE_MS || file !== files[0].file) wrapUp(bot, file); continue; }
      if (now - mtime > KEEP_MS) fs.rmSync(file, { force: true });
    }
    if (fs.existsSync(bot.runsDir)) {
      // remote：派到别台、等着被叫醒接着跑，那台可能几天后才交回
      const keep = new Set(store.runs(bot).filter(r => ['ask', 'running', 'waiting', 'remote'].includes(r.status) || r.delivery).map(r => r.sessionFile));
      for (const f of fs.readdirSync(bot.runsDir)) {
        const file = path.join(bot.runsDir, f);
        const st = fs.statSync(file, { throwIfNoEntry: false });
        // 只清会话记录这种文件。文件夹是 bot 做活时自己放的，里面可能有成品，不动
        if (st?.isFile() && !keep.has(file) && now - st.mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
      }
    }
  } catch (e) { console.error('清理旧对话失败', bot.name, e.message); }
}

// 记忆整理：每天 3 点后（Mass 开着就跑，没开就等打开后）对记忆变过的 bot 做一次；也可以手动点。
// 合并重复、删过时的，任务进度和权限状态不留。前后全文都留着，可以撤销。
const upkeeping = new Set();

async function runUpkeep(bot) {
  if (interns.isIntern(bot)) throw new Error('实习生不攒记忆，不用整理');
  if (upkeeping.has(bot.id)) throw new Error('正在整理');
  needRun(bot);
  const before = store.readMemory(bot);
  const lines = store.memoryLines(before);
  if (lines.length < 2) throw new Error('记忆太少，不用整理');
  upkeeping.add(bot.id);
  try {
    const answer = await engine.ask(standing(bot), {
      agentDir: agentDir(),
      system: `你是「${bot.name}」，职责：${bot.duty || '（没写）'}。现在整理你自己的长期记忆。记忆每次都整段放进你的开头，所以要短、准、不重复。`,
      prompt: `## 现在的记忆\n${lines.join('\n')}\n\n## 最近做过的事\n${store.recentText(bot, 30) || '（没有）'}\n\n## 你的定时任务\n${store.schedules(bot).map(s => `- ${s.name || ''}（${store.describe(s)}）：${s.what}`).join('\n') || '（没有）'}\n\n` +
        '整理规则：\n' +
        '- 意思重复的合并成一条；同一件事新旧说法冲突的，留新的。\n' +
        '- 删掉过时的、一次性的、随时能现查到的（文件路径、目录结构、编号、某一刻的快照），除非用户明确要求记住。\n' +
        '- 用户的偏好和要求不要删，只能合并措辞。\n' +
        '- 定时任务要从记忆里读的东西不要删。\n' +
        '- 任务进度、还没做完的事、在等用户回什么、能用哪些文件夹和权限，都不该在记忆里，删掉。\n' +
        '- 两条说法相反的，留新的、删旧的。\n' +
        '- 不要加记忆和最近做过的事里都没有的新内容。\n' +
        '- 每条一句，以「- 」开头。\n\n' +
        '只回 JSON，不要别的：{"memory": ["- 一条", ...], "summary": "一句话说改了什么，比如：合并 3 条，删 2 条过时的"}',
    });
    const json = JSON.parse((answer.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    if (!Array.isArray(json.memory)) throw new Error('整理结果不对，没改记忆');
    const after = json.memory.map(l => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean).map(l => (l.startsWith('- ') ? l : `- ${l}`));
    if (!after.length) throw new Error('整理结果是空的，没改记忆');
    if (store.readMemory(bot) !== before) throw new Error('整理时记忆又变了，下次再整理');
    store.writeMemory(bot, after);
    const record = { id: Date.now().toString(36), at: new Date().toISOString(), before, after: store.readMemory(bot), summary: String(json.summary || '').slice(0, 120), undone: null };
    store.saveUpkeep(bot, record);
    notifyChanged(bot.id);
    return record;
  } finally {
    upkeeping.delete(bot.id);
  }
}

function sweepUpkeep(now) {
  const d = new Date(now);
  if (d.getHours() < 3) return;
  const today = d.toDateString();
  for (const bot of store.list(dataDir())) {
    if (bot.paused || interns.isIntern(bot) || upkeeping.has(bot.id) || !bot.here || !canRun(bot)) continue;
    const last = store.upkeeps(bot).at(-1);
    if (last && new Date(last.at).toDateString() === today) continue;
    const memory = store.readMemory(bot);
    if (store.memoryLines(memory).length < 2 || (last && memory === last.after)) continue;
    const key = `upkeep:${bot.id}`;   // 只限自动整理，手动点不走这里
    if (!retries.ready(key, memory, now)) continue;
    runUpkeep(bot).then(() => retries.ok(key), error => {
      retries.fail(key, memory, Date.now());
      console.error('记忆整理失败', bot.name, error.message);
    });
  }
}

// ---------------------------------------------------------------- 「每台电脑」的 bot：跨电脑同一段对话（thread.js）
// 这台已经交给它看过别台的对话到哪个时间：只记在本机
const threadSeenPath = () => path.join(app.getPath('userData'), 'thread-seen.json');
const everywhere = botId => { try { return !!place.of(dataDir(), botId).everywhere; } catch { return false; } };
function threadSeen(botId) { return readJson(threadSeenPath(), {})[botId] || 0; }
function setThreadSeen(botId, at) {
  const all = readJson(threadSeenPath(), {});
  if ((all[botId] || 0) >= at) return;
  all[botId] = at;
  fs.writeFileSync(threadSeenPath(), JSON.stringify(all, null, 2));
}
/** 别台说过、这台的它还没看到的 */
const threadPending = botId => thread.others(dataDir(), botId, device().id, threadSeen(botId), liveDir());
/** 用户在这台说的话：先补上别台的，再记进自己那份 */
// prompt：交给它的原文（附图路径已拼好）；said / images：记进同步那份的只有用户的话和几张图
// ---------------------------------------------------------------- 两台直连（局域网）：「每台电脑」的 bot 说的话、正在出的字，马上推给别台
// 连不上就算了，一分钟一次的同步会带过去（见 link.js）
let linkServer = null;
const liveDir = () => path.join(app.getPath('userData'), 'thread-live');
function linkKey() {
  const s = settings();
  if (!s.linkKey) { s.linkKey = link.newKey(); saveSettings(s); }
  return s.linkKey;
}
function linkPeers() {
  const me = device().id;
  return devices().filter(d => d.id !== me && d.lan && Date.now() - Date.parse(d.lastSeen || 0) < 30 * 60e3);
}
function linkPush(body) {
  const from = device();
  for (const p of linkPeers()) link.push(p, { ...body, from: from.id }).catch(() => {});
}
/** 别台要这台代查外面的 MCP，或者和住在这台的 bot 说话 */
function askedFrom(q) {
  if (q?.type === 'bot') return farChat.answer(q);
  if (q?.type === 'media') return farMedia.answer(edMedia(String(q.id || '-')), q);
  if (q?.type === 'film') { const to = devices().find(d => d.id === String(q.from) && d.lan && d.inbox); if (!to) throw new Error('没登记过那台电脑'); return filmHaul.give(edMedia(String(q.id || '-')), String(q.id || '-'), { to: to.id, have: Array.isArray(q.have) ? q.have.map(String) : [], again: !!q.again, box: outbox() }); }
  if (q?.type !== 'outside') throw new Error('不认得要做什么');
  return outsideBook.answer(q, `${String(q.who || '').slice(0, 14)}（${deviceText(String(q.from || '')).slice(0, 12)}）`);
}
function startLink() {
  if (!app.isPackaged && !process.env.MASS_LINK_PORT) return;   // 开发版、测试不开局域网端口（不弹防火墙）；scripts/dev-two.cjs 会给端口
  // 开发时一台电脑起两份（scripts/dev-two.cjs）：各用各的端口、只听 127.0.0.1，不弹防火墙
  linkServer = link.serve({
    port: +process.env.MASS_LINK_PORT || link.PORT, host: process.env.MASS_LINK_HOST || '0.0.0.0',
    key: () => linkKey(),
    onFile: transfer.receiver({ dir: inboxDir, onDone: gotFile }),
    onAsk: q => askedFrom(q),
    onEvent: e => {
      if (e?.type === 'room') { if (e.entry?.dev === e.from) rooms.receive(e.entry); return; }
      if (e?.type === 'room-typing') return roomTyping(String(e.project || ''), String(e.name || '').slice(0, 40), !!e.on);
      const bot = e && e.botId && store.list(dataDir()).find(b => b.id === e.botId);
      if (e?.type === 'bot-news') { if (bot && !bot.here) chatNews.came(e); return; }   // 从这台说的话，那台回了
      if (!bot || !everywhere(bot.id)) return;
      if (e.type === 'thread' && e.entry && e.entry.dev === e.from) {
        if (thread.appendLive(liveDir(), bot.id, e.entry)) send(bot.id, { type: 'thread' });
      } else if (e.type === 'typing') {
        send(bot.id, { type: 'remote-typing', name: String(e.name || '').slice(0, 40), text: String(e.text || '').slice(-3000) });
      }
    },
  });
  setTimeout(() => outbox().pump(), 8000);   // 上次没传完的接着传
  setTimeout(registerDevice, 1500);   // 端口开好后把地址和钥匙登记上
}
// ---------------------------------------------------------------- 两台直接传文件（transfer.js）
const inboxDir = () => path.join(app.getPath('userData'), 'received');   // 收到的文件
/** 收件夹和插件：除了免费档模型，谁都能读、能用（没公开的片子不能给免费档） */
const inboxFor = bot => (interns.isIntern(bot) ? [] : [...(fs.existsSync(inboxDir()) ? [inboxDir()] : []), ...plug.roots()]);
const gotPath = () => path.join(app.getPath('userData'), 'received.json');
const filesChanged = () => { toPages({ type: 'files' }); };
function gotFile(x) {
  const was = readJson(gotPath(), []);
  fs.writeFileSync(gotPath(), JSON.stringify([{ ...x, at: Date.now() }, ...(Array.isArray(was) ? was : [])].slice(0, 30), null, 1));
  if (x.by === '你') notifyUser('收到一个文件', `${x.name}\n点这里看它在哪`, () => { try { reveal(x.path); } catch { showWindow(); } });
  filesChanged();
}
/** 在资源管理器里指给用户看，不替他打开、运行。直接叫 explorer：Electron 自带的那个打不开时不报错，用户只看到点了没反应 */
function reveal(p) {
  const at = path.normalize(String(p || ''));
  if (!/^[A-Za-z]:\\/.test(at) || /["\n]/.test(at)) throw new Error('这不是这台电脑上的路径');
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  if (!stat) throw new Error(`这台电脑上没有：${at}。可能在另一台上，或者已经挪走了`);
  require('child_process').spawn('explorer.exe', [stat.isDirectory() ? `"${at}"` : `/select,"${at}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).on('error', e => console.error('资源管理器没打开', e.message)).unref();
  return at;
}
let outboxOf = null;
const outbox = () => (outboxOf ||= transfer.outbox({ file: path.join(app.getPath('userData'), 'outbox.json'), peers: () => devices(), changed: filesChanged }));
/** 能收文件的别的电脑：登记过收件夹的（0.2.4 起） */
const fileTargets = () => devices().filter(d => d.id !== device().id && d.lan && d.inbox);
const deviceText = id => devices().find(d => d.id === id)?.name || id;
/** bot 和外部 agent 用：排上队，等一会儿；没传完就先回它会在哪 */
async function sendFile({ file, to }, by) {
  const all = fileTargets(), d = to ? all.find(x => x.name === String(to).trim() || x.id === to) : all.length === 1 && all[0];
  if (!d) throw new Error(all.length ? `传给哪台？to 填：${all.map(x => x.name).join('、')}` : '没有能收文件的电脑：那台的 Mass 要更新到能传文件的版本，并且开过一次');
  if (path.basename(file).match(jobs.SECRET_NAME)) throw new Error('这个文件像是放密钥的，不传');
  const x = await outbox().settle(outbox().add({ file, to: d.id, by }).key, 45000);
  if (!x) return '用户在界面上点了不传';
  if (x.state === '传完') return `传好了，在 ${d.name} 的 ${x.path}`;
  if (x.state === '没传成') throw new Error(`没传成：${x.note}`);
  const at = path.join(d.inbox, ...x.name.split('/'));
  return x.note ? `排上了，${x.note}。传到后会在 ${d.name} 的 ${at}` : `还在传，${Math.floor(x.sent / x.size * 100)}%（共 ${transfer.sizeText(x.size)}）。传完会在 ${d.name} 的 ${at}`;
}
const filesOps = {
  view: () => ({ out: outbox().list().reverse(), got: readJson(gotPath(), []).filter(x => fs.existsSync(x.path)), can: fileTargets().map(d => d.id), on: !!linkServer?.port }),
  send: async ({ to, files }) => {
    if (!fileTargets().some(d => d.id === to)) throw new Error('那台的 Mass 还是旧版，更新了才能收');
    const list = files || (await dialog.showOpenDialog(win, { title: `传到 ${deviceText(to)}`, properties: ['openFile', 'multiSelections'] })).filePaths || [];
    for (const f of list) outbox().add({ file: f, to, by: '你' });
    return list.length;
  },
  again: ({ key }) => outbox().again(key), drop: ({ key }) => outbox().drop(key),
  open: ({ path: p }) => {   // 只在文件夹里指给用户看，不替用户打开
    if (p) return reveal(p);
    fs.mkdirSync(inboxDir(), { recursive: true });
    return reveal(inboxDir());
  },
};
function linkTyping(botId, chat, delta) {
  chat.typed = (chat.typed || '') + delta;
  if (chat.typingTimer) return;
  chat.typingTimer = setTimeout(() => {
    chat.typingTimer = null;
    linkPush({ type: 'typing', botId, name: device().name, text: redact(chat.typed || '').slice(-3000) });
  }, 400);
}

function threadTake(botId, prompt, said, images = 0, docs = 0) {
  if (!everywhere(botId)) return prompt;
  const all = threadPending(botId);
  const wrapped = thread.wrap(thread.feed(all), prompt);
  if (all.length) setThreadSeen(botId, all.at(-1).at);
  const bits = [];
  if (images) bits.push(`${images} 张图`);
  if (docs) bits.push(`${docs} 个文件`);
  const e = thread.append(dataDir(), botId, { dev: device().id, name: device().name, role: 'user', text: redact(String(said || '').trim() + (bits.length ? `（附了 ${bits.join('、')}）` : '')) });
  if (e) linkPush({ type: 'thread', botId, entry: e });
  return wrapped;
}
/** 它说完一条回复：这一条立刻记进自己那份（不等整轮 agent_settled，排队接着问也会各记各的） */
function threadReply(botId, chat, text = '') {
  clearTimeout(chat.typingTimer); chat.typingTimer = null; chat.typed = '';
  if (!everywhere(botId)) return;
  const said = redact(String(text || '').trim());
  const e = said && thread.append(dataDir(), botId, { dev: device().id, name: device().name, role: 'bot', text: said });
  if (e) linkPush({ type: 'thread', botId, entry: e });
  linkPush({ type: 'typing', botId, name: device().name, text: '' });
}

// ---- 实习生（免费档，规矩在 interns.js）
const duty = interns.desk(path.join(app.getPath('userData'), 'interns.json'));
const clock = t => { const at = x => new Date(+new Date(x) + placeOffset() * 1000).toISOString(), d = at(t); return d.slice(0, 10) === at(Date.now()).slice(0, 10) ? d.slice(11, 16) : `${+d.slice(5, 7)}-${+d.slice(8, 10)} ${d.slice(11, 16)}`; };   // 人在的地方的钟点
/** 报错是到限额了：记下几时回来，返回那条；不是就 null */
function dutyHit(model, error) {
  const hit = error && interns.limitOf(model, error);
  if (hit) { duty.hit(model, hit.until); notifyChanged(''); }
  return hit || null;
}
const offDuty = bot => { const t = duty.off(bot.model); return t ? `「${bot.name}」下班了（免费额度用完），大约 ${clock(t)} 回来` : ''; };
let webRead = null;
const webReader = () => (webRead ||= require('./webread').make({ get: require('./webread').electronGet({ net: require('electron').net, session: require('electron').session }) }));
const readWeb = a => webReader()(a);
/** 实习生开会话要的：自己的文件夹、开头的话、只认那几样工具 */
function internSetup(bot, { run = null, imageDir = '' } = {}) {
  const root = path.join(app.getPath('userData'), 'interns', bot.id), folder = path.join(root, run ? run.id : 'chat');
  fs.mkdirSync(folder, { recursive: true });
  interns.sweep(root);
  const has = id => bot.profile.skills.some(g => g.id === id), draw = has('minimax-image'), voice = has('make-voice');
  const files = (tool, input) => {
    const hit = boundary.check(tool, input, { cwd: folder, roots: [folder, ...(imageDir && tool === 'read' ? [imageDir] : [])], tmp: false });
    return hit ? { reason: `你只能用自己的文件夹 ${folder}，别的地方看不了。需要的话在交回里说明缺什么` } : null;
  };
  const mm = (draw || voice) && minimax.forBot(minimaxApi, { cwd: folder, guard: files });   // 存到哪、参考图从哪来，也只能是自己的文件夹
  return {
    folder, web: interns.webBudget(readWeb),
    ...(mm ? { minimax: { ...(voice ? { voices: mm.voices, speech: mm.speech } : {}), ...(draw ? { image: mm.image } : {}) } } : {}),
    system: interns.systemText({ name: bot.name, folder, title: run?.title || '', mode: run ? 'run' : 'chat', draw, voice }),
    guard: (tool, input) => {
      if (tool === 'web_read' || (voice && ['minimax_voices', 'minimax_speech'].includes(tool)) || (draw && tool === 'minimax_image')) return null;
      if (!['read', 'write', 'edit', 'ls'].includes(tool)) return { reason: '你没有这个工具' };
      return files(tool, input);
    },
  };
}
/** 下班了就等到回来；被停下、Mass 要退出就不等了 */
async function waitDuty(entry, bot, run) {
  for (let t = duty.off(bot.model); t && !entry.stopped && !leaving; t = duty.off(bot.model)) {
    if (run.off !== t) { run.off = t; store.saveRun(bot, run); notifyChanged(bot.id); }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (run.off && !leaving) { delete run.off; store.saveRun(bot, run); notifyChanged(bot.id); }
}

/** 助理派出去的活也算它做过的 */
const recentFor = bot => store.recentText(bot, 15, bot.lead ? handBots() : []);
async function openChat(botId, fresh, said = '') {
  let old = chats.get(botId), carry = null;
  // 做手艺活的：聊到哪个项目就带上那个项目的资料和文件夹；换了项目，同一段对话按新项目重新打开
  let at = old?.at || [];
  if (said && posts.isPro(store.get(dataDir(), botId).post?.room)) {
    const p = projects.match(dataDir(), { text: said });
    if (p && at[0] !== p.id && !old?.session.isStreaming) {
      at = [p.id];
      if (old && !fresh && Date.now() - old.lastAt <= IDLE_MS) { carry = old.session.sessionFile; closeChat(botId); old = null; }
    }
  }
  if (old && !fresh && (Date.now() - old.lastAt <= IDLE_MS || old.session.isStreaming)) return old;   // 正在跑的这一段不换，再久也等它说完
  const bot = store.get(dataDir(), botId, at);
  place.needHere(dataDir(), bot);
  if (old) {
    const oldFile = old.session.sessionFile;
    closeChat(botId);
    if (oldFile) wrapUp(bot, oldFile);
    if (!fresh) send(botId, { type: 'chatReset' });   // 闲太久自动换段
  }
  // 接着最近一段，除非它已经收尾了或者闲太久
  let sessionFile = carry && fs.existsSync(carry) ? carry : null;
  if (!fresh && !old && !sessionFile) {
    const latest = chatFiles(bot)[0];
    if (latest && !isWrapped(bot, latest.file) && Date.now() - latest.mtime <= IDLE_MS) sessionFile = latest.file;
  }
  const owner = Object.assign(delegation.owner(), { at, since: Date.now() });
  const imageDir = attach.dirFor(imagesRoot(), botId);
  fs.mkdirSync(imageDir, { recursive: true });   // Claude Code 的 --add-dir 要它已经在
  const session = interns.isIntern(bot) ? await engine.open(bot, { agentDir: agentDir(), fresh: !sessionFile, sessionFile, intern: internSetup(bot, { imageDir }) }) : await engine.open({ ...standing(bot), readRoots: [...inboxFor(bot), imageDir], imageDir, kbText: kbText(bot) }, { agentDir: agentDir(), fresh: !sessionFile, sessionFile, recent: recentFor(bot), colleagues: colleaguesText(botId), machine: machineText(), pinned: pinnedText(bot), hooks: hooksFor(botId, owner, undefined, 0, null, imageDir) });
  const chat = { session, owner, at, unsubscribe: null, lastAt: Date.now() };
  chat.unsubscribe = session.subscribe(e => {
    if (e.type === 'message_update' && e.assistantMessageEvent.type === 'text_delta') { send(botId, { type: 'delta', text: e.assistantMessageEvent.delta }); if (everywhere(botId)) linkTyping(botId, chat, e.assistantMessageEvent.delta); }
    else if (e.type === 'tool_execution_start') send(botId, { type: 'tool', id: e.toolCallId, name: e.toolName, args: briefArgs(e.args) });
    else if (e.type === 'tool_execution_end') send(botId, { type: 'toolDone', id: e.toolCallId, isError: e.isError, result: textOf(e.result?.content).slice(0, 4000) });
    else if (e.type === 'message_end') { if (e.message?.role === 'assistant' && e.message.stopReason !== 'error') threadReply(botId, chat, textOf(e.message.content)); }
    else if (e.type === 'agent_settled') { chat.lastAt = Date.now(); if (interns.isIntern(bot)) dutyHit(bot.model, session.messages.findLast?.(m => m.role === 'assistant')?.errorMessage); threadReply(botId, chat); send(botId, { type: 'idle', messages: chatView(session, imageDir).messages }); if (!owner.stopped) { const m = session.messages.findLast?.(x => x.role === 'assistant'), bad = m?.stopReason === 'error'; chatNews.settled(botId, { text: bad ? m.errorMessage || '' : textOf(m?.content), bad }); } }
  });
  chats.set(botId, chat);
  return chat;
}

// ---------------------------------------------------------------- 定时运行
// 一个 bot 同一时间只跑一个定时运行；跑完（或问了用户）结果进 runs.json，收件箱从那里读。
const active = hands.desk();   // bot 编号 → 正在跑的运行编号；分工能同时几件
// 找同事和停（含派出去的子活）都在 delegation.js；派给别台的 bot 走 jobs.js 的队列
const jobs = require('./jobs');
const jobQueue = jobs.make({
  dataDir, stateDir: () => app.getPath('userData'), me: () => device().id,
  syncOn, sync: runSync, serialize: inSyncChain,
  store, canRun, active, noteFor: (at, name) => noteFor(at, name), repoBusy: (bot, project) => repoBusy(bot, project), running: { values: () => running.values(), has: id => running.has(id) }, execRun, firstLineOf, usageLine,
  steps: (bot, run) => traceRun(bot, run).steps.slice(0, 120),
  progress: (bot, run) => traceRun(bot, run).steps,
  syncedAt: () => Date.parse(syncState.at) || 0,
  notify: (title, body) => notifyUser(title, body),
  times: jobTimes(),
  resumeRun,
  takeUp: (bot, run, id, project) => takeUp(bot, run, id, project),
  say: (id, s) => delegation.say(id, s),
  stopRun: id => { const entry = running.get(id); if (entry) delegation.stop(entry).catch(e => console.error('停另一台派来的活出错', id, e.message)); },
  changed: botId => notifyChanged(botId),
  sendBig: ({ file, to, name }) => {   // 交回里太大的：那台能收就排上队，回它会在那台的哪里
    const d = fileTargets().find(x => x.id === to);
    try { return d ? path.join(d.inbox, ...outbox().add({ file, to, name, by: '交回' }).name.split('/')) : ''; } catch (e) { console.error('大文件没排上', e.message); return ''; }
  },
});
// 跨设备那几个时长在开发版里能用环境变量调短（双开实测用），正式版一律用默认值
function jobTimes() {
  if (app.isPackaged) return {};
  const out = {};
  for (const [key, env] of Object.entries({ abandonMs: 'ABANDON', remindMs: 'REMIND', silentMs: 'SILENT', beatMs: 'BEAT', progressMs: 'PROGRESS' })) {
    const n = Number(process.env[`MASS_DEV_JOB_${env}_MS`]);
    if (n > 0) out[key] = n;
  }
  return out;
}
function notifyUser(title, body, onClick, item) {
  if (orb?.say(title, String(body || '').slice(0, 200), onClick, item)) return;   // 桌面上有球：从球上冒一句，不走系统通知
  if (!Notification.isSupported() || !(app.isPackaged || process.env.MASS_DEV_NOTIFY)) return;
  const note = new Notification({ title, body: String(body || '').slice(0, 200) });
  notes.add(note);   // 留着引用，不然点通知时它可能已经被回收
  note.on('click', () => { notes.delete(note); if (onClick) onClick(); else showWindow(true); });
  note.on('close', () => notes.delete(note));
  note.show();
}
const pumpJobs = () => { try { jobQueue.pump(); } catch (e) { console.error('叫醒等另一台的运行出错', e.message); } };
const delegation = require('./delegation').make({ store, dataDir, active, needWorking, needPost: needHand, needRun, execRun, workRef: id => workOps.ref(id), logWork, firstLineOf, usageLine, dispatchRemote: a => jobQueue.dispatchFromBot(a), offDuty: bot => offDuty(bot), noteFor, whereTo: (bot, at) => placeHand(bot, at) });
const { running, live } = delegation;
/** 派活时带上：现在的要求、有哪几步、他做哪一步（steps.js）。返回 { note, step } */
function noteFor(at, botName, step) {
  try {
    const w = projects.find(dataDir(), at.id).work, v = steps.view(w), id = (step && v.steps.some(s => s.id === step) ? step : steps.pick(v.steps, botName)?.id) || '';
    return { note: steps.note(w, id, botName), step: v.steps.find(s => s.id === id)?.loose ? '' : id };
  } catch { return { note: '', step: '' }; }
}
/** 要求变了：正在做这件事的人马上收到变了的那几条（在别台的写进那张单） */
function tellWorkers(ref, at) {
  let w; try { w = projects.find(dataDir(), ref.id).work; } catch { return; }
  const lines = steps.changedSince(w, at); if (!lines.length) return;
  for (const s of steps.view(w).steps) if (s.state === 'doing' && s.key) sayTask(s.key, `要求变了，只照变了的改，别的接着做：\n${lines.map(l => `- ${l}`).join('\n')}`, '要求').catch(() => { /* 刚好做完了：下次派活会带上新的 */ });
}
const pollJobs = () => jobQueue.poll().then(() => pumpBack(), e => console.error('处理跨设备的单出错', e.message));
const notes = new Set();

function lastAssistantText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant') { const t = textOf(m.content).trim(); if (t) return t; }
  }
  return '';
}

/** 这一轮用哪个模型、怎么开。新活先试主模型；接着跑的沿用这段对话原来的模型，跑不了了才交接 */
function castFor(bot, run, prompt, fresh) {
  const env = casting(), pick = standin.choose(bot, env);
  if (fresh || !run.sessionFile) { delete run.handoff; return { ...pick, fresh, prompt }; }
  const was = run.model || run.usage?.model || bot.model, hand = run.handoff;
  delete run.handoff;
  if (run.resumes && !hand) {   // 接着以前那件的会话：用原来的模型；它额度用完了、又配了候补，就把前面的交代给候补做（12-31 用户：「额度不够……却不能让其它bot接手」）
    if (was !== bot.model || !pick.why || pick.bot.model === was) return { bot: standin.as(bot, was, env.efforts), why: '', fresh, prompt };
    return { ...pick, fresh: true, prompt: standin.handover(engine.readMessages(run.sessionFile), { from: was, why: pick.why, prompt, file: run.sessionFile, again: true }) };
  }
  if (!hand && (was === bot.model || env.runnable.includes(was))) return { bot: standin.as(bot, was, env.efforts), why: was === bot.model ? '' : run.standIn?.why || '', fresh, prompt };
  const to = hand && env.runnable.includes(hand.model) ? standin.as(bot, hand.model, env.efforts) : pick.bot, why = hand?.why || '这台电脑跑不了';
  return { bot: to, why: to.model === bot.model ? '' : why, fresh: true, prompt: standin.handover(engine.readMessages(run.sessionFile), { from: was, why, prompt, file: run.sessionFile }) };
}

/** 主模型的额度用完了，候补这台跑不了、另一台跑得了：还没动手的转过去做。转成了 run.moved 是那张单 */
function moveOn(bot, run, prompt, jobRun) {
  if (!bot.hand || !run.work || run.resumes || run.scheduleId || jobRun || (run.from && !run.back)) return false;
  const said = run.sessionFile ? engine.readMessages(run.sessionFile) : [];
  if (said.some(m => m.role === 'assistant' && !m.errorMessage && (m.content || []).length)) return false;
  try {
    const to = store.get(dataDir(), bot.id), go = placeHand(to, run.work);
    if (!go || go.here || go.tight) return false;
    const more = said.filter(m => m.role === 'user').slice(1).map(m => textOf(m.content)), text = [run.back ? `${run.title}\n\n${prompt}` : prompt, ...more].join('\n\n');
    const step = steps.view(projects.find(dataDir(), run.work.id).work).steps.find(s => s.key === run.id)?.id || '';
    const { job } = jobQueue.dispatch({ target: to, goto: go, from: { bot: '', name: run.back ? run.from : run.via || '你', run: '' }, depth: run.back ? 1 : 0, via: run.via, back: run.back, said: run.said, prep: () => ({ work: run.work, task: text, step, first: run.title }) });
    Object.assign(run, { status: 'done', moved: job.id, text: `${modelName(to.model)} 的额度用完了，转到 ${go.name} 用 ${modelName(go.model)} 做，编号 ${job.id}` });
    return true;
  } catch (e) { console.error('没转到另一台', run.id, e.message); return false; }
}
/** 候补只有另一台跑得了、那台又没开着：说一声 */
function standAway(bot) {
  if (!bot.fallback || engine.runnableModels().includes(bot.fallback)) return '';
  const d = handDevices().find(x => x.id !== device().id && x.models.includes(bot.fallback));
  return !d ? '' : d.on ? `。候补 ${modelName(bot.fallback)} 在 ${d.name} 上，再派一次会到那台做` : `。候补 ${modelName(bot.fallback)} 只有 ${d.name} 跑得了，那台现在没开着 Mass`;
}

async function execRun(bot, run, prompt, { fresh }) {
  bot = atRun(bot, run);
  active.set(bot.id, run.id);
  const entry = delegation.begin(bot, run);
  const usageBefore = { ...(run.usage || {}) };
  const jobRun = !!(run.job || run.jobRoot);   // 另一台派来的活（或它里面找的同事）
  let asked = null;
  // 另一台派来的活问了：接单的 bot 停成 ask、问题送回发起台；那台不会答、或问的是单里再找的同事，就以失败收场带着原文交回
  const jobAsked = () => (run.job && jobQueue.canAsk(run.job)
    ? { status: 'ask', question: asked.question, options: asked.options, access: asked.access || null, grant: asked.grant || null, jobAsk: (run.jobAsk || 0) + 1 }
    : { status: 'failed', text: jobs.askText(asked, bot.name, !!run.jobRoot && jobQueue.canAsk(run.jobRoot)) });
  run.status = 'running';
  if (run.resume) run.resume = { n: run.resume.n, at: Date.now() };   // 接上了
  delete run.interrupted;
  run.device = device().id;   // 重启时只中断本机留下的 running
  run.updatedAt = new Date().toISOString();
  store.saveRun(bot, run);
  notifyChanged(bot.id);
  delete run.off; delete run.tell;
  let session = null, cast = castFor(bot, run, prompt, fresh), rest = null;
  const intern = interns.isIntern(bot), first = cast;
  const own = () => (run.skip ? takeup.own(engine.readMessages(run.sessionFile), run) : session.messages);   // 接着以前那件做的：前面的话不是这次的结果
  if (intern) duty.began(bot.model);
  // 主模型断了就换候补接着做，一次活里最多换一回
  for (let swapped = false; ; swapped = true) {
  if (cast.fresh) delete run.skip;   // 新开的一段，全是自己的
  let broke = '';   // 模型那头出的错（不是活没做好）
  const using = cast.bot;
  session = null;
  run.model = using.model;
  if (cast.why) run.standIn = { model: using.model, why: cast.why }; else delete run.standIn;
  Object.assign(run, { status: 'running' });
  store.saveRun(bot, run);
  notifyChanged(bot.id);
  if (intern) {
    await waitDuty(entry, bot, run);
    if (entry.stopped || leaving) { Object.assign(run, { status: 'failed', text: '被停下了' }); break; }
  }
  try {
    if (run.resumes && !cast.fresh && !fs.existsSync(run.sessionFile)) throw new Error('那次的会话记录没有了，接不上');   // 引擎找不到文件会悄悄新开一段
    // 谷歌论坛上的说法是个人套餐不支持没人看着的自动请求（没有官方条款原文），稳妥起见定时的活不走它，有候补就换候补
    if (run.scheduleId && using.model.startsWith('agy/')) throw new Error('Antigravity 不接定时的活，给这个 bot 配个别家的候补模型');
    const access = intern ? { roots: [], readRoots: [] } : jobQueue.runAccess(run), folder = workFolder(bot, run);
    access.readRoots.push(...inboxFor(using));
    if (folder) access.roots.unshift(folder);
    if (!intern) access.readRoots.push(...projectFolders(run));
    const scoped = { workFolder: folder, ...(access.roots.length || access.readRoots.length ? { ...using, roots: [...bot.roots, ...access.roots], readRoots: access.readRoots } : using), kbText: kbText(bot) };
    session = intern ? await engine.open(using, { agentDir: agentDir(), mode: 'run', fresh: cast.fresh, sessionFile: cast.fresh ? null : run.sessionFile, intern: internSetup(bot, { run }) }) : await engine.open(scoped, {
      agentDir: agentDir(), mode: 'run', fresh: cast.fresh, sessionFile: cast.fresh ? null : run.sessionFile, task: run.title, recent: recentFor(bot),
      colleagues: colleaguesText(bot.id),
      machine: machineText(), pinned: pinnedText(bot),
      hooks: hooksFor(bot.id, entry, (question, options, access, grant) => {
        if (grant && run.jobRoot) return false;   // 另一台派来的活里再找的同事：那台只认接单的那个 bot，问不出去
        if (grant && asked) return true;   // 同一口气里已经问了一样，先等那样
        // 事上有还没放行的提交：把原文附在问题后面，用户审的就是之后放行的那版
        let q = question;
        if (run.work && !access) {
          try {
            const body = projects.pendingSubmitText(projects.find(dataDir(), run.work.id).work);
            if (body && !String(question).includes(body)) q = `${question}\n\n─── 待审原文 ───\n${body}`;
          } catch { /* 附不上就照原样问 */ }
        }
        asked = { question: q, options, access, grant };
        delegation.asking(entry);
      }, run.depth || 0, access),
    });
    run.sessionFile = session.sessionFile;
    store.saveRun(bot, run);
    await delegation.prompt(entry, session, cast.prompt);
    // 看最后一条，不看更早的：查的时候说过「我先搜一下」不算结果
    const last = () => own().findLast?.(m => m.role === 'assistant'), blank = () => intern && !entry.stopped && !last()?.errorMessage && !textOf(last()?.content).trim();
    if (blank()) await delegation.prompt(entry, session, interns.EMPTY);   // 查完了没写：再叫一次
    const error = last()?.errorMessage;
    if (entry.stopped) Object.assign(run, { status: 'failed', text: '被停下了' });
    else if (asked && jobRun) Object.assign(run, jobAsked());
    else if (asked) Object.assign(run, { status: 'ask', question: asked.question, options: asked.options, access: asked.access || null, grant: asked.grant || null });
    // 说到一半模型报错的也算没做完（以前有半截话就记成做完了）
    else if (error) { broke = error; const half = lastAssistantText(own()); Object.assign(run, { status: 'failed', text: half ? `没做完，模型断了：${error}\n\n断之前说到：${half}` : error }); }
    else if (blank()) Object.assign(run, { status: 'failed', text: interns.NOTHING });
    else Object.assign(run, { status: 'done', text: lastAssistantText(own()), question: null, options: [] });
  } catch (error) {
    if (!asked) broke = error.message || String(error);
    Object.assign(run, !entry.stopped && asked && jobRun ? jobAsked() : { status: 'failed', text: entry.stopped ? '被停下了' : error.message || String(error) });
  } finally {
    if (session?.usage) {
      // 接着跑（回复后）累加；会话对象的 usage 只算这一段
      const was = run.usage || {}, u = session.usage;
      const [head] = using.model.split('/');
      run.usage = {
        engine: head === 'codex' || head === 'claude' ? head : 'pi', model: using.model,
        input: (was.input || 0) + (u.input || 0), output: (was.output || 0) + (u.output || 0),
        cacheRead: (was.cacheRead || 0) + (u.cacheRead || 0), cost: (was.cost || 0) + (u.cost || 0),
      };
    }
    session?.dispose();
  }
  // 免费额度到了：下班，回来接着做。同事在等结果的不拖着它，直接说几时回来
  const limit = intern && broke && !entry.stopped && !leaving && dutyHit(using.model, broke);
  if (limit) {
    if (run.from) { run.text = `${offDuty(bot)}。这件没做完，到时候再派，或者找正式员工`; break; }
    const begun = takeup.own(engine.readMessages(run.sessionFile), run).some(m => m.role === 'assistant' && !m.errorMessage && (m.content || []).length);
    cast = begun ? { bot: using, why: '', fresh: false, prompt: interns.AGAIN } : { ...first, fresh: true };
    continue;
  }
  const other = broke && !swapped && !entry.stopped && !leaving && standin.next(bot, using.model, casting());
  // 付费套餐的额度用完、又没有候补：说人话，写清几点恢复；不是别人在等的就到点自己接着做（12-30 用户圈了「429 限流」）
  const till = broke && !intern ? interns.resetAt(broke, Date.now(), Infinity) : 0;
  if (till) { spentBook.hit(standin.service(using.model), till); registerDevice(); }
  if (till && !other && !swapped && fresh && !entry.stopped && !leaving && moveOn(bot, run, prompt, jobRun)) break;
  const back = !other && broke && !entry.stopped && !leaving && !intern && interns.resetAt(broke);
  if (back) { run.text = `「${bot.name}」的额度用完了，大约 ${clock(back)} 恢复，这件还没做完`; rest = { at: back, say: interns.AGAIN }; const up = run.parent && running.get(run.parent.run); if (up) (up.short ||= new Map()).set(bot.name, back); }
  else if (!other && broke && !entry.stopped && !intern && interns.resetAt(broke, Date.now(), Infinity)) run.text = `「${bot.name}」的额度用完了，要到 ${clock(interns.resetAt(broke, Date.now(), Infinity))} 才恢复。这件没做完${standAway(bot)}`;   // 周额度这种要等很久的，不挂着
  else if (run.status === 'done' && !intern) { spentGone(standin.service(using.model)); if (run.parent) running.get(run.parent.run)?.short?.delete(bot.name); }
  if (!other) break;
  const said = run.sessionFile ? engine.readMessages(run.sessionFile) : [], why = broke.split('\n')[0];
  // 正在往外填、往外发的时候断了：不自动接，免得发两遍。问一句，答了再由候补接（castFor 看 run.handoff）
  if (standin.sending(takeup.own(said, run))) {
    asked = { question: standin.askText(using.model, other.model, why), options: ['接着做', '先停着'] };
    const ask = jobRun ? jobAsked() : { status: 'ask', question: asked.question, options: asked.options, access: null };
    Object.assign(run, ask, ask.status === 'ask' ? { handoff: { model: other.model, why } } : {});
    break;
  }
  store.addActivity(bot, 'run', `「${run.title}」${standin.short(using.model)} 断了，换 ${standin.short(other.model)} 接着做：${why}`);
  cast = { bot: other, why: other.model === bot.model ? '' : why, fresh: true, prompt: standin.handover(said, { from: using.model, why, prompt: cast.prompt, file: run.sessionFile, again: !!run.resumes && !cast.fresh }) };
  }
  // 找的同事额度用完了，自己这部分先做完了：也等它恢复，再接着把缺的要齐，不半路交回
  if (!rest && run.status === 'done' && entry.short?.size && !entry.stopped && !leaving) rest = { at: Math.max(...entry.short.values()), say: `「${[...entry.short.keys()].join('」「')}」的额度恢复了，刚才没拿到的现在能要了。把缺的要齐、没做完的接着做完，做好的不要重做，最后把整件活重新交回。` };
  if (rest && (run.from || jobRun || !run.sessionFile || (run.rests || 0) >= 3)) rest = null;
  delegation.end(entry);
  active.delete(bot.id, run.id);
  refreshQuota().catch(() => {});
  if (intern && run.status === 'done') run.text = interns.mark(run.text);
  if (run.status === 'done' && run.standIn) run.text = `${run.text}\n\n${standin.doneNote(bot.model, run.standIn.model, run.standIn.why)}`;
  // Mass 正在退出：会话是跟着掐掉的，不是出错。盘上留着 running，下次打开接着做
  if (leaving && !entry.stopped) return new Promise(() => {});
  if (rest) {   // 到点由 pumpResume 接着跑；这段时间不占着这个 bot，停得掉，重启也不丢
    Object.assign(run, { status: 'running', off: rest.at, tell: rest.say, rests: (run.rests || 0) + 1, resume: { pending: true, n: 1, at: Date.now() }, updatedAt: new Date().toISOString() });
    store.saveRun(bot, run); store.addActivity(bot, 'run', `「${run.title}」等额度，大约 ${clock(rest.at)} 接着做`); notifyChanged(bot.id);
    setImmediate(pumpJobs); setImmediate(pumpLine); setImmediate(pumpBack); setImmediate(pumpTries);
    return run;
  }
  if (run.moved) {   // 转到另一台做了：结果由那张单交回，这条只留个去向
    Object.assign(run, { seen: true, told: true, updatedAt: new Date().toISOString() });
    store.saveRun(bot, run); store.addActivity(bot, 'run', `「${run.title}」${run.text}`); notifyChanged(bot.id);
    setImmediate(pumpJobs); setImmediate(pumpLine); setImmediate(pumpBack); setImmediate(pumpTries);
    return run;
  }
  // 派到别台的活：记下结果送到没有；还欠着结果、又没在问你的，这一轮记成 remote 等着被叫醒
  let unsent = false;
  try { ({ unsent } = jobQueue.settle(bot, run, entry.stopped)); } catch (e) { console.error('记跨设备投递出错', run.id, e.message); }
  const remote = run.status === 'remote';
  run.seen = remote || !!run.via || !!run.back || jobRun || (!!run.from && run.status === 'done');   // 外部 agent、另一台派的活由派的那边收，同事之间做完的活也不算你的未读
  run.updatedAt = new Date().toISOString();
  store.saveRun(bot, run);
  setImmediate(pumpJobs);   // bot 空出来了，或者等的那张在这一轮里就交回了
  setImmediate(pumpLine); setImmediate(pumpBack); setImmediate(pumpTries);
  if (unsent) { notifyChanged(bot.id); return run; }   // 没跑成、过会儿再试：不记事件、不留流水、不打扰
  reportWork(bot, run, usageBefore);
  if (run.status !== 'ask' && !remote && run.sessionFile) wrapUp(bot, run.sessionFile, { run });
  store.addActivity(bot, 'run', `「${run.title}」${run.status === 'ask' ? `问你：${run.question}` : remote ? '等另一台交回' : run.status === 'failed' ? `出错：${run.text}` : (run.text || '').split('\n').find(l => l.trim()) || '完成'}`);
  notifyChanged(bot.id);
  const onlyYou = run.status === 'ask' && !!run.access;   // 权限只有用户能点：谁派来的都提醒
  if (onlyYou || (!run.via && !jobRun && !remote && (!run.from || run.status === 'ask'))) {   // 同事之间的活不打扰你，除非要你拍板
    notifyUser(`${bot.name}${run.status === 'ask' ? ' 需要你' : run.status === 'failed' ? ' 出错了' : ''}`, (run.status === 'ask' ? run.question : run.text) || run.title, null, `r:${run.id}`);
  }
  return run;
}

const doerOf = (bot, s) => { try { return s?.do ? store.get(dataDir(), s.do) : bot; } catch { return bot; } };   // 助理的定时可以指定是哪种活
function startRun(bot, schedule, waiting) {
  bot = doerOf(bot, schedule);
  const run = waiting || { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), scheduleId: schedule?.id || null, title: schedule?.name || schedule?.what || '', startedAt: new Date().toISOString(), sessionFile: null, seen: false };
  delete run.need;
  return execRun(bot, run, schedule.what, { fresh: true });
}

// ---------------------------------------------------------------- 有动静就做、试一次、停和接着跑（12-28，bot 模式第 5 步）
const lookable = p => { const { always: _, ...mine } = perm.load(dataDir(), device().id), z = perm.zone(p, { home: os.homedir(), data: dataDir(), local: app.getPath('userData'), app: app.isPackaged ? path.dirname(app.getPath('exe')) : '', never: mine.never }); if (z && z !== 'shelf') throw new Error(`${p} 不能盯：是划掉的、Mass 自己的，或者别的软件的文件夹`); return p; };
const watching = triggers.make({
  stateFile: () => path.join(app.getPath('userData'), 'triggers.json'), device: () => device().id, bots: () => store.list(dataDir()).filter(b => !b.paused),
  deps: {
    read: url => webReader().whole(url),
    github: async url => {
      const token = await ghFresh().catch(() => ''), ask = t => gh.fetch(gh.apiBase + url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Mass', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, signal: AbortSignal.timeout(30e3) });
      let r = await ask(token);
      if (r.status === 401 && token) r = await ask(await ghFresh(token).catch(() => ''));
      if (!r.ok) throw new Error(r.status === 404 ? '没有这个仓库，或者没登录 GitHub 看不到' : r.status === 403 || r.status === 429 ? 'GitHub 说看得太勤了，过会儿再看' : `GitHub 回了 ${r.status}`);
      return r.json();
    },
    files: async dir => {
      lookable(dir);
      const l = (await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => { throw new Error('这台电脑上没有这个文件夹'); })).filter(e => e.isFile());
      if (l.length > 5000) throw new Error('这个文件夹里文件太多了（超过 5000 个）');
      return (await Promise.all(l.map(async e => ({ name: e.name, mtime: (await fs.promises.stat(path.join(dir, e.name)).catch(() => null))?.mtimeMs })))).filter(f => f.mtime);
    },
  },
  free: (bot, t) => { const b = doerOf(bot, t); return !leaving && b.here && !b.paused && canRun(b) && !active.has(b.id) && !store.runs(b).some(r => r.scheduleId === t.id && ['running', 'remote', 'ask'].includes(r.status)); },
  start: (bot, t, what) => { triggers.mark(bot, t.id, new Date().toISOString()); startRun(bot, { ...t, what }, newRun(t, { event: true })); },
  changed: () => notifyChanged(''),
});
const newRun = (s, more) => ({ id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), scheduleId: s.id, title: s.name || firstLineOf(s.what), startedAt: new Date().toISOString(), sessionFile: null, seen: false, ...more });
async function addRoutine(bot, input) {
  const to = input.kind && hands.find(store.list(dataDir()), input.kind);
  if (input.kind && !to?.hand) throw new Error(`没有「${input.kind}」这种活`);
  let s;
  if (input.watch) {
    const t = triggers.clean({ ...input, do: to?.id });
    if (t.on.url) await require('./webread').check(t.on.url);
    needRun(doerOf(bot, t));
    try { await triggers.look(t, watchDeps()); } catch (e) { throw new Error(`现在就看不到，没加：${e.message}`); }
    s = triggers.add(bot, { ...input, do: to?.id }, device().id);
    watching.tick().catch(() => {});
  } else s = store.addSchedule(bot, { ...input, do: to?.id });
  notifyChanged(bot.id);
  return routineView(bot, s);
}
const watchDeps = () => watching.deps;
// 要试的：接活的那个忙着就等它空出来
const tries = [];
async function routineAct(bot, op, id, a = {}) {
  const s = routineOf(bot, id), name = s.name || firstLineOf(s.what).slice(0, 20);
  if (op === 'try') {
    const doer = doerOf(bot, s);
    if (s.device && s.device !== device().id) throw new Error(`这一条在 ${deviceText(s.device)} 上做，到那台试`);
    needRun(doer);
    if (tries.some(t => t.id === s.id) || store.runs(doer).some(r => r.scheduleId === s.id && r.status === 'running')) throw new Error('正在做这一条');
    tries.push({ bot: bot.id, id: s.id, what: s.on ? await watching.trial(s) : s.what });
    setImmediate(pumpTries);
    return `「${name}」${active.has(doer.id) ? '排上了，前面的做完就开始' : '开始做了'}。结果会直接出现在和用户的对话里，不用等。`;
  }
  if (op === 'remove') { if (!triggers.remove(bot, id)) store.removeSchedule(bot, id); }
  else {
    const x = op === 'off' ? { off: true } : op === 'on' ? { off: false } : op === 'edit' ? { name: a.name, what: a.what } : null;
    if (!x) throw new Error('op 只能是 try / off / on / edit');
    if (s.on) triggers.change(bot, id, x); else store.changeSchedule(bot, id, x);
  }
  notifyChanged(bot.id); calChanged();
  return `「${name}」${{ off: '停了', on: '接着跑了', edit: '改好了', remove: '删了' }[op]}`;
}
function pumpTries() {
  for (const t of [...tries]) {
    let bot, s;
    try { bot = store.get(dataDir(), t.bot); s = routineOf(bot, t.id); } catch { tries.splice(tries.indexOf(t), 1); continue; }
    if (leaving || active.has(doerOf(bot, s).id)) continue;
    tries.splice(tries.indexOf(t), 1);
    startRun(bot, { ...s, what: t.what }, newRun(s, { trial: true })).catch(e => console.error('试一次没开成', e.message));
  }
}
/** 对话里说「存下来」：写成技能，要的话记成某种活常用的 */
function saveSkill(bot, a) {
  const to = a.kind ? hands.find(store.list(dataDir()), a.kind) : null;
  if (a.kind && !to?.hand) throw new Error(`没有「${a.kind}」这种活`);
  const r = skills.save(dataDir(), a, bot.name);
  if (to) { const f = path.join(to.dir, 'bot.json'), raw = readJson(f, {}); if (raw.id && !(raw.skills || []).includes(r.id)) fs.writeFileSync(f, JSON.stringify({ ...raw, skills: [...(raw.skills || []), r.id] }, null, 2)); }
  setTimeout(refreshBots, 1000);
  return `技能「${r.name}」${r.made ? '存好了' : '改好了'}（编号 ${r.id}，${r.path}）${to ? `，「${to.name}」以后常用它` : ''}。派活时写「照技能「${r.name}」做」。`;
}

// 一次运行挂在某件事上（run.work = { project, id }）：派出去、交回来、问你都记进那件事。记不上也不能拖垮运行。
function logWork(work, event, waiting) {
  try { projects.log(dataDir(), work.project, work.id, event, waiting === undefined ? {} : { waiting }); }
  catch (e) { console.error('记事件失败', e.message); }
}

// 这次运行结束：交回（done/failed）或问（ask）。接着跑的运行每次结束各记一条，用量只算这一段。
function reportWork(bot, run, usageBefore) {
  try { takeDraft(bot, run); } catch (e) { console.error('稿子没交上', run.id, e.message); }
  if (!run.work || run.job) return;   // 另一台派来的：「交回」由发起台记，两边各记就成两条了
  const ref = { run: run.id, bot: bot.name };
  const u = run.usage, was = usageBefore || {};
  const usage = u ? { engine: u.engine, input: (u.input || 0) - (was.input || 0), output: (u.output || 0) - (was.output || 0), cost: (u.cost || 0) - (was.cost || 0), model: u.model } : undefined;
  // 问时进程可能被掐掉：token 照记，花费有多少记多少（别因为没 result 就把已有的抹掉）
  if (run.status === 'ask') return logWork(run.work, { who: bot.name, kind: '问', text: firstLineOf(run.question), ref, usage }, run.via || '你');
  // 还有派到别台没交回的：等的是那台；都交回了、就差叫醒它的：等的是它自己
  const remote = run.status === 'remote';
  let waiting = jobQueue.waitingFor(run.work.id) || (remote ? bot.name : run.from || run.via || '你');
  // 事已经标了完成（主管收尾后自己的最后一条交回）：不再有人等
  try { if (projects.find(dataDir(), run.work.id).work.status === 'done') waiting = ''; } catch { /* 找不到就照常 */ }
  // 等另一台的这一段还不算交回，但用量要记下来
  if (remote) return logWork(run.work, { who: bot.name, kind: '备注', text: `等另一台交回${run.text ? `：${firstLineOf(run.text)}` : ''}`, ref, usage }, waiting);
  logWork(run.work, { who: bot.name, kind: '交回', text: conclusionOf(run) || run.status, ref, status: run.status, usage }, waiting);
}

// 每半分钟看一次哪些定时到点了。Mass 关着时错过的，下次打开补跑一次。
// 这台电脑跑不了这个 bot 的模型就不领：收件箱里挂一条「等」，等能跑的设备（或这台补上 key）再跑，绝不换模型凑合。
let lastRegister = 0;

// ---------------------------------------------------------------- 同步
// 用 GitHub 登录选了仓库、或者手填了同步地址，就每分钟同步一次数据目录；一次只跑一个。
const syncState = { at: null, error: null };
let syncChain = Promise.resolve();
let lastSync = 0;

/** 往哪同步：{ github: { owner, repo } } / { remote: 手填的地址 } / null。两样都有时用 GitHub 的。 */
function syncTarget() {
  const s = settings();
  if (s.syncGitHub?.owner && s.syncGitHub?.repo) return { github: s.syncGitHub };
  return s.syncRemote ? { remote: s.syncRemote } : null;
}

// 开发版不同步：测试造的项目、事、运行不能混进真实数据（要同步就设 MASS_DEV_SYNC）
function syncOn() { return !!syncTarget() && (app.isPackaged || !!process.env.MASS_DEV_SYNC); }

/** 排进同步那条链：fn 里写的几个文件不会被 add -A 提交走一半 */
function inSyncChain(fn) {
  const step = syncChain.then(fn);
  syncChain = step.catch(() => {});
  return step;
}

function runSync() {
  const target = syncTarget();
  if (!syncOn()) return Promise.resolve({ pulled: false });
  const job = syncChain.then(async () => {
    try {
      // 手填的地址走原来的路，拿不到 token；只有登录后选的仓库才走 transport
      const remote = target.github ? { transport: ghTransport(target.github) } : { remote: target.remote };
      const step = (i, text) => { syncState.step = { i, n: 4, text }; toPages({ type: 'sync-step', step: syncState.step }); };
      const r = await sync.syncUntilPushed(dataDir(), { ...remote, deviceName: device().name, step });
      Object.assign(syncState, { at: new Date().toISOString(), error: null });
      if (r.pulled) { try { const pass = rememberedPass(); if (pass) await vault.warm(dataDir(), pass); if (autoVault().imported) notifyChanged(''); } catch (e) { console.error('自动同步 key', e.message); } }
      if (r.pulled) plugReady();   // 可能同步来了新插件
      if (r.pulled) toPages({ type: 'synced' });
      return r;
    } catch (error) {
      syncState.error = error.message;
      throw error;
    } finally {
      lastSync = Date.now();
      syncState.step = null;
      toPages({ type: 'sync-step', step: null, state: syncState });
    }
  });
  syncChain = job.catch(() => {});
  return job;
}

// 定时任务开同步时用 git 抢单：先拉最新，还该跑就写上自己的 claim 推上去；推的时候撞车，远端的 claim 赢。
const claiming = new Set();

async function claimAndRun(botId, scheduleId, waiting) {
  const key = botId + '/' + scheduleId;
  if (claiming.has(key)) return;
  claiming.add(key);
  try {
    const now = new Date();
    const find = () => { const b = store.get(dataDir(), botId); return { b, s: store.schedules(b).find(x => x.id === scheduleId) }; };
    let online = true;
    try { await runSync(); } catch { online = false; }       // 断网就本机自己跑
    let { b, s } = find();
    if (!s || s.off || !b.here) return;                      // 拉下来发现改绑到别台了
    const slot = store.nextRun(s, new Date(s.lastRun || s.createdAt));
    if (b.paused || slot > now) return;                                  // 别的设备已经跑过这一档
    const me = device().id;
    store.claimSchedule(b, s.id, { slot: slot.toISOString(), device: me, at: now.toISOString() });
    if (online) {
      try { await runSync(); } catch { /* 推不上去：按本机抢到算 */ }
      ({ b, s } = find());
      if (!s || !b.here || s.claim?.device !== me || s.claim.slot !== slot.toISOString()) return;   // 被别的设备抢了，或改绑走了
    }
    if (!active.has(b.id)) startRun(b, s, waiting);
  } finally {
    claiming.delete(key);
  }
}
/** 到点了、该这台跑的那条定时：写死在哪台的、那种活固定在别台的，都不归这台 */
const dueOf = (bot, now) => store.schedules(bot).find(s => !s.off && (!s.device || s.device === device().id) && (!s.do || doerOf(bot, s).here) && store.nextRun(s, new Date(s.lastRun || s.createdAt)) <= now);
const faultFile = () => path.join(app.getPath('userData'), 'faults.log');
function tick() {
  const now = new Date();
  freshClaude();
  if (now - lastRegister > 10 * 60 * 1000) { lastRegister = +now; refreshQuota().catch(() => {}).then(registerDevice).catch(e => console.error('登记设备失败', e.message)); }
  // 清理和整理出错，不能挡住后面的同步、派活、定时
  for (const f of [sweepChats, sweepUpkeep]) try { f(+now); } catch (e) { faults.note(faultFile(), e); }
  if (Date.now() - lastSync > 60 * 1000) runSync().then(() => { rooms.pump(); return pollJobs(); }, () => {});   // 刚拉下来的可能就有派给这台的
  pollJobs();   // 一张单都没有时什么也不做
  pumpResume(); pumpLine(); pumpBack(); pumpTries();
  watching.tick().catch(e => console.error('盯着的没看成', e.message));
  tidyNew(+now).catch(e => console.error('整理新记忆失败', e.message));
  for (const bot of store.list(dataDir())) {
    if (bot.paused || active.has(bot.id)) continue;
    const mode = place.scheduleMode(dataDir(), bot.id, !!syncTarget());
    if (mode === 'skip') continue;   // 绑在别台的：不 claim、不挂 waiting
    const due = dueOf(bot, now);
    if (!due) continue;
    const who = doerOf(bot, due), waiting = store.runs(who).find(r => r.status === 'waiting' && r.scheduleId === due.id);
    if (!canRun(who)) {
      if (!waiting) {
        store.saveRun(who, { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), scheduleId: due.id, title: due.name || due.what, startedAt: now.toISOString(), updatedAt: now.toISOString(), status: 'waiting', need: who.model, sessionFile: null, seen: true });
        notifyChanged(bot.id);
      }
      continue;
    }
    if (mode === 'claim') { claimAndRun(bot.id, due.id, waiting); continue; }
    store.markScheduleRun(bot, due.id, now.toISOString());
    startRun(bot, due, waiting);
  }
}

function inboxItems() {
  const items = [];
  // 挂在事上的运行带上项目名和事的标题（同一项目的事只读一次）
  const byId = new Map(projects.projects(dataDir()).flatMap(p => [p.id, ...(p.aliases || [])].map(id => [id, p])));   // 旧编号也认，点过去用现用编号
  const titles = new Map(), workAt = w => { if (!titles.has(w.project)) titles.set(w.project, new Map(projects.works(dataDir(), w.project).map(x => [x.id, x]))); return titles.get(w.project).get(w.id); };
  // 交回以后同一件事又派给它一次、已经做完了：前一条过时了，不再等你点（12-30：素材补齐了，「还缺」那条还挂着）
  const over = (r, name) => {
    if (r.seen || !r.work || !['done', 'failed'].includes(r.status)) return false;
    const ev = workAt(r.work)?.events || [], ref = e => e.ref?.run || e.ref?.job, again = new Set(ev.filter(e => e.kind === '派活' && e.ref?.bot === name && e.at > r.updatedAt).map(ref));
    return ev.some(e => e.kind === '交回' && e.who === name && again.has(ref(e)) && !/^出错/.test(e.text || ''));
  };
  const workInfo = w => {
    const title = workAt(w)?.title, p = byId.get(w.project);
    return title && p ? { project: p.id, id: w.id, projectName: p.name, title } : w;
  };
  for (const bot of store.list(dataDir())) {
    for (const r of store.runs(bot)) items.push({ ...r, ...(r.status === 'ask' && r.access ? { via: undefined, seen: false } : { seen: r.seen || !!r.via || over(r, bot.name) }), grant: undefined, grants: undefined, refused: undefined, said: undefined, line: undefined, botId: bot.id, botName: bot.name, ...hands.face(bot.id, bot.name, modelName(r.model || bot.model)), sessionFile: undefined, ...(r.work ? { work: workInfo(r.work) } : {}) });
  }
  items.push(...chatNews.items());
  for (const [id, a] of chatAsks) { const b = store.list(dataDir()).find(x => x.id === id); if (b) items.push({ id: a.id, status: 'ask', botId: id, botName: b.name, title: '停在一步上', question: a.question, options: a.options, access: a.access, updatedAt: a.updatedAt, seen: false }); }
  // 派到别台的活停在问题上：和本机的问题一样列出来、一样答。编号里带着第几问，点的是旧问题就答不进去
  for (const q of jobQueue.questions()) {
    items.push({
      id: `job:${q.job.id}:${q.n}`, status: 'ask', botId: '', forBot: q.job.to.bot, botName: q.who, ...hands.face(q.job.to.bot, q.job.to.name, ''), title: firstLineOf(q.job.task), question: q.question, options: q.options, access: q.access,
      ...(q.job.via && !q.access ? { via: q.job.via } : {}), updatedAt: q.at, seen: false, work: workInfo(q.job.work),
    });
  }
  // 你在「团队」页派到别台的：交回了和本机的活一样是一条结果
  for (const r of jobQueue.userResults()) {
    items.push({
      id: `job:${r.job.id}:end`, status: r.status === 'done' ? 'done' : 'failed', botId: '', forBot: r.job.to.bot, botName: r.who, title: firstLineOf(r.job.task).replace(/^用户把这件事派给你：/, ''),
      text: r.text, ...(r.usage ? { usage: r.usage } : {}), updatedAt: r.at, seen: r.seen || over({ status: r.status === 'done' ? 'done' : 'failed', updatedAt: r.at, work: r.job.work }, r.who.split('@')[0]), work: workInfo(r.job.work),
    });
  }
  return items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

// ---------------------------------------------------------------- 接口
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; }
    catch (error) { return { ok: false, error: error.message || String(error) }; }
  });
}

function publicBot(b) {
  // at：各台电脑上的路径，编辑框里换「在哪台电脑上跑」时照着显示
  const raw = readJson(path.join(b.dir, 'bot.json'), { id: b.id });
  const ids = new Set([b.device, place.me(), ...devices().map(d => d.id)].filter(id => id !== place.EVERYWHERE));
  const at = Object.fromEntries([...ids].map(id => [id, place.paths(dataDir(), raw, id || place.of(dataDir(), b.id).device)]));
  if (!b.device && !b.here) at[''] = { workdir: raw.workdir || '', allow: raw.allow || [] };   // 老 bot、又还不知道 Mass-PC 是哪台
  return { id: b.id, name: b.name, duty: b.duty, label: b.label, rules: raw.rules || '', skills: raw.skills || [], model: b.model, intern: !!b.intern, effort: raw.effort || '', fallback: b.intern ? '' : raw.fallback || '', hand: !!b.hand, workdir: b.workdir, ownDir: b.workdir === b.dir, allow: b.allow, lead: !!b.lead, paused: !!b.paused, line: b.post?.id || '', device: b.device, deviceName: b.deviceName, here: b.here, at };
}

// 模型列表里藏哪些：记在数据目录 models.json 的 hidden（按模型名一个键，同步时逐个合并，两台一份）；只管 bot 设置里的下拉，不管能不能跑
const modelPrefsPath = () => path.join(dataDir(), 'models.json');
// 模型服务一家几十上百个：没点过的只列推荐的几个，点开过的记在 shown
function hiddenModels(all = engine.knownModels()) {
  const { hidden = {}, shown = {} } = readJson(modelPrefsPath(), {});
  const first = engine.firstModels && new Set(engine.firstModels());
  return all.filter(m => hidden[m] || (first && !shown[m] && !first.has(m) && (MODEL_KEYS.includes(m.split('/')[0]) || ais.OWN.test(m.split('/')[0]))));
}
const shownModels = list => { const off = new Set(hiddenModels(list)); return list.filter(m => !off.has(m)); };   // 给 bot 看的：藏着的不说，不然一台就是上百个
const allModels = () => [...new Set([...engine.knownModels(), ...devices().flatMap(d => d.models || [])])];
handle('models:setHidden', (model, hide) => {
  const p = readJson(modelPrefsPath(), {});
  p.hidden = p.hidden && typeof p.hidden === 'object' ? p.hidden : {};
  p.shown = p.shown && typeof p.shown === 'object' ? p.shown : {};
  if (hide) { p.hidden[String(model)] = true; delete p.shown[String(model)]; } else { delete p.hidden[String(model)]; p.shown[String(model)] = true; }
  fs.writeFileSync(modelPrefsPath(), JSON.stringify(p, null, 2));
  runSync().catch(() => {});
  return hiddenModels(allModels());
});

handle('app:state', () => ({
  version: app.getVersion(), dataDir: dataDir(), offset: placeOffset(), hasKey: MODEL_KEYS.some(p => readKey(p)) || ownAis().length > 0, engines: Object.fromEntries(ownAis().map(d => [d.id, d.name])), keys: Object.fromEntries(PROVIDERS.map(p => [p, !!readKey(p)])),
  device: device(), modelIds: modelIds(), models: allModels(), runnable: engine.runnableModels(), hiddenModels: hiddenModels(allModels()), free: Object.keys(interns.FREE), interns: duty.view(), outside: engine.outsideModels?.() || [], efforts: engine.modelEfforts?.() || {}, devices: devices(),
  syncRemote: settings().syncRemote || '', sync: syncState, github: githubView(),
  update: { ...update }, packaged: app.isPackaged,
  vault: vaultView(),
  skills: skills.all(dataDir()).map(g => ({ id: g.id, name: g.name, group: g.group, in: g.in, out: g.out })),
}));
handle('device:addNote', text => addDeviceNote(text));
handle('device:removeNote', i => { removeDeviceNote(Number(i)); return true; });
// 大脑页面
const withUse = list => { const u = brain.usage(dataDir()); return list.map(e => ({ ...e, use: u.get(e.id) || null })); };
handle('brain:browse', ({ status, q, kind } = {}) => {
  const all = brain.browse(dataDir(), { status, q });
  const kinds = {};
  for (const e of all) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
  return { items: withUse((kind ? all.filter(e => e.kind === kind) : all).slice(0, 300)), counts: brain.counts(dataDir()), kinds };
});
handle('brain:health', () => {
  const h = brain.health(dataDir());
  const broken = brain.brokenLinks(dataDir()).map(b => ({ ...b.e, broken: b.bad }));
  return { broken: withUse(broken), stale: withUse(h.stale), idle: withUse(h.idle), top: withUse(h.top), counts: brain.counts(dataDir()) };
});
handle('brain:get', id => { const e = brain.get(dataDir(), id); return { ...e, use: brain.usage(dataDir()).get(id) || null }; });
handle('brain:related', id => brain.related(dataDir(), id));
handle('brain:unlink', (a, b) => { const n = brain.removeLinks(dataDir(), { from: a, to: b }); return n; });
handle('brain:update', (id, patch) => brain.update(dataDir(), id, patch || {}));
handle('brain:verify', id => brain.verify(dataDir(), id));
handle('brain:retire', id => { brain.setStatus(dataDir(), id, '已废弃', '用户废弃'); return true; });
handle('brain:restore', id => { brain.setStatus(dataDir(), id, '现行', ''); autoLink(id); return true; });
handle('brain:supersede', (newId, oldId) => { brain.supersede(dataDir(), newId, oldId); updateTray(); autoLink(newId); return true; });
handle('brain:accept', id => { brain.setStatus(dataDir(), id, '现行'); updateTray(); autoLink(id); return true; });

// ---------------------------------------------------------------- 体检资料库（checkup.js）
let checking = false;
/** 用这个 bot 的模型问一句；一批最多等 5 分钟 */
const askWith = bot => (system, prompt) => {
  let timer;
  return Promise.race([
    engine.ask(standing(bot), { agentDir: agentDir(), system, prompt }),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('模型 5 分钟没回')), 5 * 60 * 1000); }),
  ]).finally(() => clearTimeout(timer));
};
async function runCheckup(bot, { scope } = {}) {
  if (checking) throw new Error('已经在体检了，等它做完');
  checking = true;
  try {
    const r = await checkup.run(dataDir(), askWith(bot), { bot: bot.name, scope: String(scope || '').trim() });
    return `看了 ${r.checked} 条：合并 ${r.merged}、精简 ${r.rewritten}、废弃 ${r.retired}、新交的通过 ${r.promoted}；${r.askUser ? `${r.askUser} 件牵涉约定，等用户定。` : '没有要用户定的。'}`
      + (r.undrafted ? `\n${r.undrafted} 张的新写法没写成，用户点开时可以再写。` : '') + (r.failed.length ? `\n有 ${r.failed.length} 批没看成：\n${r.failed.join('\n')}` : '');
  } finally { checking = false; }
}
handle('cards:list', () => checkup.open(dataDir()));
handle('cards:decide', (id, how, keep) => { const r = checkup.decide(dataDir(), id, how, keep); updateTray(); return r; });
const tidyBot = () => store.list(dataDir()).find(b => b.here && !b.paused && canRun(b) && b.profile.skills.some(g => g.id === 'weekly-checkup'));
let tidyLook = Date.now();   // 刚开机先不动，十分钟后再看
/** 新交的记忆每天自动审一遍：重复的合、啰嗦的精简、没用的废，没毛病的直接能搜到。两台只有一台做 */
async function tidyNew(now) {
  if (checking || now - tidyLook < 10 * 60e3) return;
  tidyLook = now;
  const dir = dataDir(), bot = tidyBot(), me = device().id;
  if (!bot || !checkup.tidyDue(dir, now)) return;
  checking = true;
  try {
    checkup.tidySave(dir, { claim: { device: me, at: new Date(now).toISOString() } });
    if (syncTarget()) { try { await runSync(); } catch { /* 断网：本机自己做 */ } }
    if (checkup.tidyState(dir).claim?.device !== me) return;   // 另一台先抢到
    const r = await checkup.run(dir, askWith(bot), { bot: bot.name, fresh: true });
    if (!r.failed.length) checkup.tidySave(dir, { done: new Date().toISOString() });   // 有没看成的批：三小时后再来
    console.log('整理新记忆', r.checked, '通过', r.promoted, '合并', r.merged, '精简', r.rewritten, '废弃', r.retired, '问用户', r.askUser, '没看成', r.failed.length);
    for (const id of r.passed.slice(0, 60)) autoLink(id);
  } finally { checking = false; }
}
handle('cards:draft', async id => {
  const bot = tidyBot();
  if (!bot) throw new Error('这台电脑上没有能整理记忆的 bot');
  await checkup.draft(dataDir(), askWith(bot), id);
  return true;
});

// ---------------------------------------------------------------- 大脑自动连线
// 一条记忆变成「现行」时，在后台找最相近的几条，交给模型判关系（补充/例外/前提/同类/无），连上真有关系的。
// 和第一次整批跑的筛法一样：模型偏爱说「有关」，所以补充、同类还要相似度够才算。排队一条一条来，出错就算了（不影响通过）。
const LINK_SYSTEM = `你在整理一个团队的长期记忆库（约定、规范、经验）。给你若干对条目，判断每一对之间有没有值得连起来的关系。
关系只有这几种（从 A 的角度说）：
- 补充：A 给 B 补了具体做法、细节或数字（同一件事，A 更细）
- 例外：A 是 B 的例外或限制条件
- 前提：要做 B 之前得先知道/做到 A
- 同类：说的是同一类问题的不同情况，看了一条应该也看另一条
- 无：只是用词像，实际没关系，或关系太弱不值得连
宁缺毋滥：拿不准就选「无」。
只回 JSON：{"results":[{"i":序号,"rel":"补充|例外|前提|同类|无","from":"A 或 B（关系从哪条出发；同类随便填 A）","why":"一句话，≤30字"}]}`;
const linkQueue = [];
let linking = false;

function autoLink(id) {
  if (!linkQueue.includes(id)) linkQueue.push(id);
  if (!linking) runLinkQueue();
}

async function runLinkQueue() {
  linking = true;
  while (linkQueue.length) {
    const id = linkQueue.shift();
    try { const n = await linkOne(id); if (n) console.log('自动连线', id, n); }
    catch (e) { console.error('自动连线失败', id, e.message); }
  }
  linking = false;
}

async function linkOne(id) {
  const key = readKey('ocgo');
  if (!key) return 0;
  const d = dataDir();
  const e = brain.get(d, id);
  if (e.status !== '现行') return 0;
  const cands = brain.similar(d, e, { n: 6, min: 0.1 });
  if (!cands.length) return 0;
  const fmt = x => `【${x.kind}·${x.scope}】${x.title}\n${String(x.body || '').slice(0, 350)}`;
  const user = cands.map((c, i) => `### ${i}\nA: ${fmt(e)}\nB: ${fmt(c.e)}`).join('\n\n');
  const { net } = require('electron');
  const r = await net.fetch('https://opencode.ai/zen/go/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'Mass/0.1', 'x-opencode-session': crypto.randomUUID() },
    body: JSON.stringify({ model: 'deepseek-v4.1-flash', temperature: 0.1, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: LINK_SYSTEM }, { role: 'user', content: user }] }),
  });
  if (!r.ok) throw new Error(`${r.status}`);
  const results = JSON.parse((await r.json()).choices[0].message.content.match(/\{[\s\S]*\}/)[0]).results || [];
  const items = [];
  for (const x of results) {
    const c = cands[x.i];
    if (!c) continue;
    const keep = x.rel === '例外' || x.rel === '前提' || (x.rel === '补充' && c.sim >= 0.12) || (x.rel === '同类' && c.sim >= 0.15);
    if (!keep) continue;
    const fromA = String(x.from || 'A').toUpperCase() !== 'B';
    items.push({ from: fromA ? e.id : c.e.id, to: fromA ? c.e.id : e.id, rel: x.rel, why: x.why });
  }
  return items.length ? brain.addLinks(d, items, '自动') : 0;
}
handle('brain:reject', (id, reason) => { brain.setStatus(dataDir(), id, '已废弃', reason || '用户不要'); updateTray(); return true; });
handle('settings:setSync', async remote => {
  const s = settings();
  s.syncRemote = String(remote || '').trim();
  if (s.syncRemote) delete s.syncGitHub;   // 手填了地址就是要用它
  saveSettings(s);
  if (!s.syncRemote) return syncState;
  await runSync();
  for (const b of store.list(dataDir())) notifyChanged(b.id);
  return syncState;
});
handle('sync:now', async () => { await runSync(); return syncState; });
async function setAiKey(provider, key) {
  if (!PROVIDERS.includes(provider)) throw new Error('没有这个模型服务');
  setOwnKey(provider, String(key || '').trim());
  if (MODEL_KEYS.includes(provider)) engine.setKey(provider, readKey(provider));
  if (interns.isFree(provider)) duty.hit(provider, 0);   // 换了 key，旧 key 的下班牌摘掉
  if (provider === 'minimax') { delete quotas.minimax; quotaAt = 0; }   // 换了 key，旧 key 的额度不留
  registerDevice(); tick();
  // 只查音色列表，不花钱：填错了当场知道
  // Gemini 的模型列表要 key 才给，当场拉一次，也算试连
  if (provider === 'gemini' && readKey(provider)) try {
    await engine.refreshModels({ fetch: (u, o) => require('electron').net.fetch(u, o), force: true, only: 'gemini' });
    registerDevice(); updateFeatures();
  } catch (e) { throw new Error(`key 存了，但试连没过：${e.message}`); }
  if (provider === 'monid' && readKey(provider)) try { await monidApi.whoami(); } catch (e) { throw new Error(`key 存了，但试连没过：${e.message}`); }
  if (provider === 'minimax' && readKey(provider)) try { await minimaxApi.voices(); } catch (e) { throw new Error(`key 存了，但试连没过：${e.message}`); }
  return true;
}
handle('settings:setKey', setAiKey);
handle('settings:setVault', pass => { const r = setVaultPass(pass); runSync().catch(() => {}); return r; });
handle('settings:changeVault', (old, next) => { const r = changeVaultPass(old, next); runSync().catch(() => {}); return r; });
// 新电脑拉完有密文、本机没 key：自动弹一次输口令。弹出来就记下，之后只在设置里输
handle('vault:prompted', () => { saveSettings({ ...settings(), vaultPrompted: true }); return true; });

function vaultView() {
  const inRepo = vault.providers(dataDir()).length > 0;
  const hasLocal = Object.values(localKeys()).some(Boolean);
  const s = settings();
  return { inRepo, hasLocal, auto: inRepo && !!rememberedPass(), stale: inRepo && staleKeys().length > 0, prompt: inRepo && !hasLocal && !!syncTarget()?.github && !s.vaultPrompted };
}

// ---------------------------------------------------------------- 用 GitHub 登录
// token 只在 userData/github.json（系统加密）和主进程内存里：不给渲染进程、不进 settings.json、process.env、bot 的子进程。
const github = require('./github');
const githubPath = () => path.join(app.getPath('userData'), 'github.json');
// 地址和 client id 可以用环境变量换掉（测试、开发版截图），只在开发版认
const ghOpt = (name, fallback) => (!app.isPackaged && process.env[`MASS_GITHUB_${name}`]) || fallback;
const gh = {
  clientId: ghOpt('CLIENT_ID', github.CLIENT_ID),
  loginBase: ghOpt('LOGIN_BASE', github.DEFAULTS.loginBase),
  apiBase: ghOpt('API_BASE', github.DEFAULTS.apiBase),
  gitBase: ghOpt('GIT_BASE', github.DEFAULTS.gitBase),
  fetch: (url, opts) => require('electron').net.fetch(url, opts),
  error: null, working: false,
};

function ghSecret(name) {
  const saved = readJson(githubPath(), {})[name];
  if (!saved || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(saved, 'base64')); } catch { return ''; }
}

const ghToken = () => ghSecret('token');

function saveGh({ token, refresh, expiresAt }, login) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了，登录信息没地方安全地存');
  fs.mkdirSync(path.dirname(githubPath()), { recursive: true });
  const lock = s => safeStorage.encryptString(s).toString('base64');
  // 先写旁边再换上去：refresh 只能用一次，写到一半断电就得重新登录
  const tmp = githubPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ login, token: lock(token), ...(refresh ? { refresh: lock(refresh), expiresAt } : {}) }, null, 2));
  fs.renameSync(tmp, githubPath());
}

function ghExpired(token) {
  if (!token || token !== ghToken()) return;   // 中间重新登录过的不算
  fs.writeFileSync(githubPath(), JSON.stringify({ ...readJson(githubPath(), {}), expired: true }, null, 2));
  githubChanged();
}

// token 8 小时到期：快到期（或 GitHub 已经不认 stale 这个）就用 refresh 换新的。同时只换一次，refresh 用过就作废
let ghRenewing = null;
async function ghFresh(stale = '') {
  const saved = readJson(githubPath(), {}), token = ghToken();
  if (saved.expired) return '';
  if (stale && token !== stale) return token;   // 别处已经换过了
  const refresh = ghSecret('refresh');
  if (!refresh || (!stale && Date.now() < saved.expiresAt - 10 * 60e3)) return stale ? '' : token;
  ghRenewing ||= (async () => {
    try {
      const grant = await github.renew({ clientId: gh.clientId, loginBase: gh.loginBase, fetch: gh.fetch, refresh });
      if (ghSecret('refresh') !== refresh) return ghToken();   // 换的工夫退出了或重新登录过
      saveGh({ ...grant, refresh: grant.refresh || refresh }, saved.login);
      return grant.token;
    } catch (e) {
      if (e.auth) { if (ghSecret('refresh') === refresh) ghExpired(token); return ghSecret('refresh') === refresh ? '' : ghToken(); }
      if (!stale && Date.now() < saved.expiresAt) return token;   // 没连上，手上这个还能用
      throw e;
    }
  })().finally(() => { ghRenewing = null; });
  return ghRenewing;
}

function ghTransport({ owner, repo }) {
  return github.transport({
    owner, repo, gitBase: gh.gitBase, root: path.join(app.getPath('userData'), 'github-sync'),
    // 过期了就不再拿旧 token 去试，等重新登录
    getToken: () => ghFresh(),
    onAuthFail: async token => { const next = await ghFresh(token); if (!next) ghExpired(token); return next; },
  });
}

const githubChanged = () => { toPages({ type: 'github' }); };

function githubView() {
  const saved = readJson(githubPath(), {}), l = ghLogin.view(), repo = settings().syncGitHub;
  return {
    configured: !!gh.clientId, loggedIn: !!saved.token, login: saved.login || '', expired: !!saved.expired,
    repo: repo?.owner ? `${repo.owner}/${repo.repo}` : '',
    busy: l.busy, code: l.code, working: gh.working, error: l.error || gh.error,
  };
}

/** 选定仓库（或没有：null），选上了就同步一次 */
function ghSelect(repo) {
  const s = settings();
  if (repo) { s.syncGitHub = repo; delete s.syncRemote; }   // 选了仓库就是要用它：手填的旧地址不留着当退路
  else delete s.syncGitHub;
  saveSettings(s);
  Object.assign(syncState, { at: null, error: null });
  githubChanged();
  if (!repo) return;
  runSync().then(() => {
    for (const b of store.list(dataDir())) notifyChanged(b.id);
  }, () => {}).finally(() => {
    toPages({ type: 'synced' });
  });
}

/** 查仓库、建仓库这一段：一次一个，出错记在 gh.error 里，token 不认了记成过期 */
async function ghWork(fn) {
  if (gh.working) return;
  let token = '';
  gh.working = true; gh.error = null;
  githubChanged();
  try {
    token = await ghFresh();
    await fn(token);
  } catch (e) {
    if (e.auth) ghExpired(token);
    else gh.error = e.message;
  } finally {
    gh.working = false;
    githubChanged();
  }
}

const ghLogin = github.makeLogin({
  clientId: gh.clientId, loginBase: gh.loginBase, fetch: (url, opts) => gh.fetch(url, opts),
  onChange: githubChanged,
  // 验证码先放进剪贴板，用户在 GitHub 页面上直接粘贴，不用对着抄
  onCode: code => { try { require('electron').clipboard.writeText(code); } catch { /* 剪贴板用不了就照旧手抄 */ } return require('electron').shell.openExternal(github.DEVICE_PAGE); },
  onToken: async (token, alive, grant) => {
    const login = await github.whoami({ fetch: gh.fetch, apiBase: gh.apiBase, token });
    if (!alive()) return;   // 问名字的工夫被取消了
    saveGh(grant, login);
    await ghWork(async t => {
      let repo = null;
      try { repo = await github.findRepo({ fetch: gh.fetch, apiBase: gh.apiBase, token: t, login }); }
      catch (e) {
        // 同一个账号只是这一下没查成（网络、5xx）：原来选的留着，清掉会退回「高级」里手填的旧地址、往那边推
        const same = settings().syncGitHub?.owner?.toLowerCase() === login.toLowerCase();
        if (ghToken() === t && (e.isPublic || !same)) ghSelect(null);
        throw e;
      }
      if (ghToken() === t) ghSelect(repo);   // 查的工夫退出登录了就不选
    });
  },
});

handle('github:login', () => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了，登录信息没地方安全地存');
  gh.error = null;
  ghLogin.start();
  return githubView();
});
handle('github:cancel', () => { ghLogin.cancel(); return githubView(); });
handle('github:logout', () => {
  ghLogin.cancel();
  gh.error = null;
  fs.rmSync(githubPath(), { force: true });
  ghSelect(null);
  return githubView();
});
handle('github:repo', async () => {
  await ghWork(async token => {
    if (!token) throw new Error('先用 GitHub 登录');
    const opts = { fetch: gh.fetch, apiBase: gh.apiBase, token, login: readJson(githubPath(), {}).login };
    let repo = await github.findRepo(opts);
    if (!repo) {
      const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['新建', '取消'], defaultId: 1, cancelId: 1, message: `在 GitHub 新建私有仓库 ${opts.login}/MassData` });
      if (r.response !== 0 || ghToken() !== token) return;
      repo = await github.createRepo(opts);
    }
    if (ghToken() === token) ghSelect(repo);
  });
  return githubView();
});
handle('settings:chooseDataDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: dataDir() });
  if (r.canceled || !r.filePaths[0]) return null;
  for (const id of [...chats.keys()]) closeChat(id);
  saveSettings({ ...settings(), dataDir: r.filePaths[0] });
  registerDevice();
  return r.filePaths[0];
});
handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0] || null;
});
handle('bots:list', () => store.list(dataDir()).map(publicBot));
/** 做着正经活的不能换免费档；助理要看所有项目，也不能 */
function needFit(model, post, lead) {
  const why = interns.isFree(model) && engine.outsideModels?.().includes(model) ? '这个模型免费档没有，用了要花钱，换一个' : lead && interns.isFree(model) ? '助理要看所有项目的资料，不能用免费档的模型' : interns.fits(model, post);
  if (why) throw new Error(why);
}
handle('bots:create', input => { needFit(input?.model, posts.lineOf(input?.label), input?.lead); const b = store.create(dataDir(), input); hands.adopt(dataDir(), { move: false }); return publicBot(b); });
handle('bots:update', (id, input) => {
  const was = store.get(dataDir(), id);
  needFit(input?.model, input?.label === undefined ? was.post : posts.lineOf(input.label), input?.lead);
  const bot = store.update(dataDir(), id, input);
  // 名字、职责、工作目录变了：没在干活就关掉，下次说话按新的来
  if (chats.get(id) && !chats.get(id).session.isStreaming) closeChat(id);
  return publicBot(bot);
});
// 删 bot（挪进回收站，见 store.remove）。正在干活的不删：本机在跑、聊天还在出字、或者手上有没做完的单（可能在别台跑）
function needIdle(bot, then) {
  if (active.any(bot.id) || chats.get(bot.id)?.session.isStreaming) throw new Error(`${bot.name} 正在干活，停下或等它做完再${then}`);
  if (jobs.list(dataDir()).some(j => j.to?.bot === bot.id && !jobs.isFinal(dataDir(), j.id))) throw new Error(`${bot.name} 手上还有没做完的活，等做完或撤回再${then}`);
}
// 团队页：勾了几个人一起改（换模型 / 换电脑 / 停用 / 启用）。一个一个来，有人改不了不耽误别人；返回 { done, failed: [原因] }
handle('bots:patch', (ids, change) => {
  const { model, effort, device, paused, fallback, label } = change || {};
  const levels = m => engine.modelEfforts?.()[m] || [];
  if (model !== undefined && !engine.knownModels().includes(model)) throw new Error(`没有这个模型：${model}`);
  let done = 0;
  const failed = [], notes = [];
  for (const id of [...new Set(Array.isArray(ids) ? ids.map(String) : [])]) {
    try {
      const bot = store.get(dataDir(), id);
      if (paused) {
        if (bot.hand) throw new Error('分工不能停用，不想用就换个 AI');
        needIdle(bot, '停用');
        if (store.runs(bot).some(r => r.status === 'ask' || r.status === 'remote')) throw new Error(`${bot.name} 还有事没收尾（等你回话，或等另一台交回），处理完再停用`);
      }
      if (device && device !== bot.device) needIdle(bot, '换电脑');
      if (fallback) {
        const why = standin.refuse({ ...bot, model: model ?? bot.model }, fallback, { known: engine.knownModels(), canSee: engine.canSee });
        if (why) throw new Error(why);
      }
      if (label !== undefined) needFit(bot.model, posts.lineOf(label), bot.lead);
      if (model !== undefined) needFit(model, bot.intern ? posts.lineOf(bot.label) : bot.post, bot.lead);
      const at = levels(model ?? bot.model);
      if (effort && !at.includes(effort)) throw new Error(`${bot.name} 的模型没有「${effort}」这档思考强度`);
      // 只换了模型、没说强度：新模型没有原来那一档就回到默认
      const level = effort ?? (model !== undefined && bot.effort && !at.includes(bot.effort) ? '' : undefined);
      // 主模型换到了候补那一家：候补就没用了，去掉让他重选
      const drop = fallback === undefined && model !== undefined && bot.fallback && (interns.isFree(model) || standin.service(model) === standin.service(bot.fallback));
      store.patch(dataDir(), id, { model, effort: level, device, paused, label, fallback: drop ? '' : fallback });
      if (drop) notes.push(interns.isFree(model) ? `${bot.name} 换成免费档，是实习生了，候补去掉了` : `${bot.name} 的候补和新模型是同一家，去掉了，重选一个`);
      if (chats.get(id) && !chats.get(id).session.isStreaming) closeChat(id);
      done++;
    } catch (error) { failed.push(error.message); }
  }
  notifyChanged('');
  return { done, failed, notes };
});
/** 固定的项目补上，还没搬过的 bot 搬过来（botshape.js）。另一台还是旧版时新建的，同步过来下一次就搬 */
function settle() {
  skills.ensure(dataDir());
  posts.ensure(dataDir());
  if (require('./botshape').adopt(dataDir()) + hands.adopt(dataDir()) && chats) refreshBots();
}
const refreshBots = () => { for (const [id, c] of chats) if (!c.session.isStreaming) closeChat(id); notifyChanged(''); };   // 标签和规矩写在会话开头：没在干活的关掉，下次说话按新的来
handle('skills:read', id => skills.read(dataDir(), String(id)));
handle('skills:list', () => skills.all(dataDir()).map(({ path: _, ...g }) => ({ ...g, own: skills.own(g.id) })));
handle('skills:remove', id => { skills.remove(dataDir(), String(id)); refreshBots(); return true; });
/** 技能页：谁常用它，点一下加上或去掉 */
handle('skills:use', (id, botId, on) => {
  const bot = store.get(dataDir(), String(botId)), raw = readJson(path.join(bot.dir, 'bot.json'), {}), had = new Set(raw.skills || []);
  if (on) had.add(String(id)); else had.delete(String(id));
  fs.writeFileSync(path.join(bot.dir, 'bot.json'), JSON.stringify({ ...raw, skills: [...had] }, null, 2));
  refreshBots();
  return [...had];
});
handle('bots:copy', id => { const b = publicBot(store.copy(dataDir(), id)); notifyChanged(''); return b; });
handle('bots:remove', id => {
  const bot = store.get(dataDir(), id);
  needIdle(bot, '删');
  closeChat(id);
  const r = store.remove(dataDir(), id);
  updateTray();
  return { id: r.id, name: r.name };
});
handle('bots:memory', id => store.memory(dataDir(), id));
/** 这个 bot 以前的一整段（line.js）：不含正开着的这次对话，那个由 chat:open 给 */
handle('chat:past', (id, n) => chatPast(id, n));
handle('chat:mail', (op, a) => mailAct(String(op), a || {}));   // 只有界面的按钮走这里
function chatPast(id, n) {
  const d = dataDir(), bot = store.get(d, id), open = chats.get(id)?.session.sessionFile, same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const talks = chatFiles(bot).filter(f => !same(f.file, open)).map(f => ({ at: f.mtime, messages: simplify(engine.readMessages(f.file), attach.dirFor(imagesRoot(), id)) }));
  const its = x => x === id || (bot.lead && hands.isHand(x)), mine = inboxItems().filter(r => its(r.botId) || its(r.forBot)), had = new Set(mine.map(r => /^job:([a-z0-9]+):/.exec(r.id)?.[1]).filter(Boolean));
  const title = w => { try { const f = w && projects.find(d, w.id); return f ? { project: f.project.id, id: f.work.id, projectName: f.project.name, title: f.work.title } : w; } catch { return w; } };
  const far = line.jobRuns({ list: jobs.list(d).filter(j => !j.unknown && its(j.to?.bot) && j.to.device !== device().id), statusOf: x => jobs.statusOf(d, x), stateOf: x => jobs.readState(d, x), resultOf: x => jobs.readResult(d, x), had, workOf: title });
  return line.build({ talks, runs: [...mine, ...far], mails: mails.of(its), activity: store.activity(bot), n: Math.min(3000, Number(n) || 150) });
}
handle('bots:recent', id => { const b = store.get(dataDir(), id); return store.recentText(b, 30, b.lead ? handBots() : []); });
handle('bots:upkeep', id => runUpkeep(store.get(dataDir(), id)));
handle('bots:lastUpkeep', id => { const u = store.upkeeps(store.get(dataDir(), id)).at(-1); return u ? { id: u.id, at: u.at, summary: u.summary, undone: u.undone } : null; });
handle('bots:undoUpkeep', (id, upkeepId) => { store.undoUpkeep(store.get(dataDir(), id), upkeepId); notifyChanged(id); return true; });
handle('chat:open', (id, fresh) => { if (chatNews.seen(id)) notifyChanged(id); return chatOpen(id, fresh); });
async function chatOpen(id, fresh) {
  if (!store.get(dataDir(), id).here) {   // 绑在别台：点开只看 bot，不在本机起会话
    if (chats.get(id) && !chats.get(id).session.isStreaming) closeChat(id);
    return { messages: [], busy: false };
  }
  const { session } = await openChat(id, !!fresh);
  const view = chatView(session, attach.dirFor(imagesRoot(), id));
  // 别台上说过、还没交给这台的它的：排在后面显示，下一句时一起交给它
  if (everywhere(id)) for (const e of thread.feed(threadPending(id))) view.messages.push({ kind: 'remote', ...thread.view(e) });
  return { messages: view.messages, busy: session.isStreaming, streaming: view.streaming };
}
handle('chat:send', (id, text, images, docs) => { chatNews.said(id); return chatSay(id, text, images, docs); });
async function chatSay(id, text, images, docs) {
  const bot = store.get(dataDir(), id);
  needRun(bot);
  const said = String(text || ''), shots = images?.length || 0, filesCount = docs?.length || 0;
  let prompt = said;
  const imagePaths = [], docPaths = [];
  if (shots) {   // 界面只给编号，路径在这里拼
    needVision(bot);
    for (const x of images) imagePaths.push(attach.fileFor(imagesRoot(), id, x));
    if (!imagePaths.every(f => fs.existsSync(f))) throw new Error('这张图不在了，重新截一张');
  }
  if (filesCount) for (const x of docs) docPaths.push(attach.docOf(imagesRoot(), id, x).path);
  if (imagePaths.length || docPaths.length) prompt = attach.compose(said, imagePaths, docPaths);
  const waiting = chatAsks.get(id);   // 有一步在等点头：先取下来，openChat 换段时会清掉
  const chat = await openChat(id, false, said);
  const { session } = chat;
  let note = '';
  if (waiting) {
    chatAsks.delete(id);
    if (waiting.owner === chat.owner) note = settleGrant(waiting.grant, said, chat.owner);
    notifyChanged(id);
  }
  if (!waiting || !perm.isAnswer(said)) Object.assign(chat.owner, { said: said.slice(0, 4000), refused: [] });   // 用户自己说要做的不再问；新说一句，上次不允许的也重新算
  chat.lastAt = Date.now();
  prompt = (p => (note ? sidenote.add(p, note) : p))(threadTake(id, prompt, said, shots, filesCount));   // 「每台电脑」的 bot：别台的对话包在前面，这句记进同步那份
  // 它在忙也当场送到：这段对话在跑就插进去（下一步之前看到）；另有活在跑就转给那边，这边只回话
  const job = running.get(active.get(id)), relay = job && !job.stopped && !interns.isIntern(bot) && !bot.lead;   // 助理的定时和用户说的话不相干，不转
  if (relay && said.trim()) delegation.say(job.run.id, { text: sidenote.relay(said.trim()), who: '用户' }).catch(e => console.error('转给正在跑的活出错', e.message));
  if (relay) prompt = sidenote.add(prompt, sidenote.other(job.run.title));
  if (session.isStreaming) { await session.steer(relay ? prompt : sidenote.add(prompt, sidenote.BUSY)); return 'queued'; }
  text = prompt;
  chat.owner.stopped = false;   // 上一轮按过「停」，新的一轮照常能派活
  send(id, { type: 'busy' });
  session.prompt(text).catch(error => send(id, { type: 'idle', error: error.message, messages: chatView(session, attach.dirFor(imagesRoot(), id)).messages }));
  return 'sent';
}
const chatStop = async id => { const chat = chats.get(id); if (chat) await stopLive(chat.owner, chat.session); return true; };
handle('chat:abort', chatStop);
/** 住在另一台的 bot：这台只当窗口（farchat.js） */
const farChat = require('./farchat').make({
  me: () => device().id, peers: () => linkPeers(), ask: (p, body, opt) => link.ask(p, body, opt),
  botOf: id => { const b = store.list(dataDir()).find(x => x.id === id); return b && { id: b.id, name: b.name, here: b.here, device: b.device, deviceName: b.deviceName }; },
  act: { open: id => chatOpen(id), past: chatPast, say: (id, t, dev) => { chatNews.said(id, dev); return chatSay(id, t); }, reply: (id, run, t, dev) => { if (/^chat:/.test(run)) chatNews.said(id, dev); return replyRun(id, run, t, dev); }, stop: chatStop, seen: seenRun },
});
handle('chat:far', (id, op, a) => farChat.far(id, op, a).then(v => { if (['say', 'reply'].includes(op)) { chatNews.drop(id); notifyChanged(id); } return v; }));
const chatNews = require('./chatnews').make({
  nameOf: id => store.list(dataDir()).find(b => b.id === id)?.name || '', askOf: id => chatAsks.get(id) || null, changed: id => notifyChanged(id),
  notify: (title, text, item) => notifyUser(title, text, null, item),
  push: (dev, body) => { const p = linkPeers().find(d => d.id === dev); if (p) link.push(p, { ...body, from: device().id }).catch(() => {}); },
});
handle('schedules:list', id => store.schedules(store.get(dataDir(), id)).map(scheduleView));
handle('schedules:remove', (id, scheduleId) => { store.removeSchedule(store.get(dataDir(), id), scheduleId); return true; });
handle('schedules:runNow', (id, scheduleId) => routineAct(store.get(dataDir(), id), 'try', scheduleId));
/** 球里：全部定时和盯着的 */
handle('routines:list', () => store.list(dataDir()).filter(b => !b.paused).flatMap(b => routinesOf(b).map(s => routineView(b, s))));
handle('routines:act', (op, id, routineId) => routineAct(store.get(dataDir(), String(id)), op, String(routineId)));
handle('projects:list', () => projects.projectList(dataDir()).map(p => ({ ...p, lastSaid: lastSaid(p.id) })));
handle('projects:save', p => projects.saveProject(dataDir(), p));
handle('projects:off', (id, on) => { projects.setOff(dataDir(), id, !!on); send('', { type: 'plan' }); return true; });
handle('projects:remove', id => { projects.removeProject(dataDir(), id); return true; });
handle('works:list', projectId => projects.works(dataDir(), projectId).map(projects.summary));
// 取一件事的详情；事件里的运行在本机找得到的，带上 bot 编号（界面据此展开过程）
// 一件事给界面看的全貌。runOf：运行编号 → bot 编号（一次列好，不每条事件都去翻全部 bot 的运行记录）
let aliveAt = 0, aliveSet = new Set();   // 一屏几十件事一起取，两秒内用同一份
const aliveNow = () => { if (Date.now() - aliveAt > 2000) { aliveAt = Date.now(); aliveSet = aliveRuns(); } return aliveSet; };
function workDetail(w, runOf, on = team.takers()) {
  return { ...w, v: stepsOf(w, aliveNow()), on: on(w), sends: { posted: projects.sentOn(w), ready: projects.readyOn(w), unsure: projects.doubts(w) }, interventions: projects.interventions(w), usage: projects.workUsage(w.events), events: w.events.map(e => {
    if (e.kind === '派活' && jobs.okJobId(e.ref?.job)) {
      const action = jobQueue.actionOf(e.ref.job), trace = jobQueue.trace(e.ref.job).length > 0;
      return action || trace ? { ...e, ...(action ? { action } : {}), ...(trace ? { trace } : {}) } : e;
    }
    const bot = e.ref?.run && runOf(String(e.ref.run));
    return bot ? { ...e, local: bot } : e;
  }) };
}
function runIndex() {
  const m = new Map();
  for (const bot of store.list(dataDir())) for (const r of store.runs(bot)) m.set(r.id, bot.id);
  return id => m.get(id);
}
handle('works:get', (projectId, workId) => {
  return workDetail(projects.find(dataDir(), String(workId)).work, runIndex());
});
// 打开项目：一次取回这个项目的全部事（原来一件一件取，每件又把整个项目重读一遍）
handle('works:all', projectId => { const runOf = runIndex(), on = team.takers(); return projects.works(dataDir(), projectId).map(w => workDetail(w, runOf, on)); });
handle('works:rename', (projectId, workId, title) => projects.rename(dataDir(), projectId, workId, title));
handle('works:start', (projectId, input) => projects.start(dataDir(), projectId, input || {}));
handle('works:log', (projectId, workId, event) => projects.log(dataDir(), projectId, workId, event || {}));
handle('works:reopen', (projectId, workId, input) => projects.reopen(dataDir(), projectId, workId, input || {}));
handle('projects:scopes', () => projects.scopes(dataDir()));
handle('projects:memory', (id, opts) => { const r = roomMem.browse(dataDir(), id, opts || {}); return { ...r, items: withUse(r.items) }; });
handle('works:done', (projectId, workId, input) => { const r = projects.done(dataDir(), projectId, workId, input || {}); if (editorial.isPiece(projects.find(dataDir(), String(workId)).work)) edArchive.soon(); return r; });
// ---------------------------------------------------------------- 编辑部稿件（src/editorial.js）
// 稿件页：用户审稿（通过 / 打回）、交给编辑、发完清理本机素材。文稿另存到 GitHub 私有仓库 MassEditorial
const standin = require('./standin');
const editorial = require('./editorial');
const edProject = () => projects.projects(dataDir()).find(p => posts.roomOf(p).room === 'editorial');
const edMedia = workId => editorial.mediaDir(app.getPath('userData'), workId);
const hasFiles = dir => { try { return fs.readdirSync(dir).length > 0; } catch { return false; } };
/** 编辑部、发行部的人做一件事：这件事在本机有自己的文件夹，图、截图、中间文件都放里面，不用另外要权限 */
const MEDIA_ROOMS = ['editorial', 'publishing'];
/** 编辑部、发行部的事：谁来做都用这件事的素材文件夹（美术画封面也放这里） */
const mediaProject = id => { const p = projects.projects(dataDir()).find(x => x.id === id); return !!p && MEDIA_ROOMS.includes(posts.roomOf(p).room); };
/** 做编辑部、发行部的事都要看的：品牌素材，和同一个项目别的事的素材文件夹。只读，免得换一件事、换一个人就来问用户要权限 */
function projectFolders(run) {
  if (!run?.work?.id || !mediaProject(run.work.project)) return [];
  return [path.join(dataDir(), 'brand'), ...projects.works(dataDir(), run.work.project).filter(w => w.id !== run.work.id).map(w => edMedia(w.id))].filter(d => fs.existsSync(d));
}
function workFolder(bot, run) {
  if (!run?.work?.id || !(MEDIA_ROOMS.includes(bot.post?.room) || mediaProject(run.work.project))) return '';
  const dir = edMedia(run.work.id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function edWork(projectId, workId) {
  const f = projects.find(dataDir(), String(workId));
  if (f.project.id !== projectId || !editorial.isPiece(f.work)) throw new Error('这件事里没有稿件');
  return f.work;
}
// 交给做这一行的人：没有人、在忙就说清楚，不悄悄丢掉
function edSend(line, projectId, workId, task, first) {
  const hit = posts.list(dataDir()).find(p => p.id === line), bot = hit && store.list(dataDir()).find(b => b.id === hit.bot);
  if (!bot) throw new Error(nobody(line));
  dispatchTask(bot, { task, who: '你', first, title: first, workFor: () => ({ project: projectId, id: workId }) });
  return bot.name;
}
const nobody = line => { const w = posts.LINES.find(l => l.id === line)?.words[0] || line; return `没有做「${w}」的 bot：给一个 bot 的标签写上「${w}」`; };
handle('pieces:get', (projectId, workId) => {
  const f = projects.find(dataDir(), String(workId)), w = f.work, editor = posts.list(dataDir()).find(p => p.id === 'editorial-editor');
  if (f.project.id !== projectId) throw new Error('这件事不在这个项目里');
  const outline = editorial.draftOutline(w), piece = editorial.isPiece(w);
  const extra = { piece, busy: edBusy.get(w.id) || '', draft: outline };
  if (!piece) return extra;
  const now = editorial.pieceOf(w);
  return { ...now, ...extra, title: editorial.split(now.text).title, outline: editorial.outlineOf(now.text), versions: editorial.versionsOf(w), media: edMedia(w.id), hasMedia: hasFiles(edMedia(w.id)), editor: editor?.bot ? store.list(dataDir()).find(b => b.id === editor.bot)?.name || '' : '', archive: edArchive.view() };
});
const approvePiece = (projectId, workId) => {
  const w = edWork(projectId, workId);
  projects.log(dataDir(), projectId, w.id, { who: '你', kind: '答', text: '通过（稿件页）', ref: projects.approvalRef(w, '通过') });
  edArchive.soon();
  return true;
};
handle('pieces:approve', approvePiece);
const rejectPiece = (projectId, workId, note) => {
  const w = edWork(projectId, workId), text = String(note || '').trim();
  if (!text) throw new Error('写一句要怎么改');
  const about = editorial.aboutPics(text), pic = about === 'cover' && readerDoc.picsIn(edMedia(w.id)).face && !/狗|开头|logo/i.test(text) ? 'face' : about, all = store.list(dataDir()), subs = (w.events || []).filter(e => e.kind === '提交').map(e => e.who).reverse();
  projects.log(dataDir(), projectId, w.id, { who: '你', kind: pic ? '备注' : '返工', text, ...(pic ? {} : { ref: { approved: '' } }) });
  if (pic) {
    const bot = hands.find(all, pic === 'cover' ? '画图' : '配图排版'); if (!bot) return { sent: '', why: '没有能画图的' };
    const task = pic === 'face' ? `「${w.title}」的封面，用户看了说：${text}\n\n封面是正文里的一张游戏图，图单的 face 写着第几张。另挑一张，改 face；小红书的封面跟着重出。正文和别的图不动。` : pic === 'cover' ? `「${w.title}」的封面，用户看了说：${text}\n\n先看现在的封面和稿子讲什么，想好新的再画，不要在旧图上凑合。每个平台的封面都换，文件名和尺寸不变，放回原来的位置；旧的挪到「_旧封面」里留着。别的文件夹里拷过去的封面也一起换。正文和别的配图不动。`
      : `「${w.title}」的配图，用户看了说：${text}\n\n只改用户说的那几张，图单跟着更新，正文不动。`;
    try { dispatchTask(bot, { task, who: '你', first: `${pic !== 'pics' ? '换封面' : '改配图'}：${text.slice(0, 30)}`, title: `${pic !== 'pics' ? '换封面' : '改配图'}：${w.title}`.slice(0, 40), workFor: () => ({ project: projectId, id: w.id }) }); return { sent: bot.name }; } catch (e) { return { sent: '', why: e.message }; }
  }
  // 最后一版可能是用户自己换的标题、外部 agent 交的：往前找真正写它的 bot，都不是就交给写文字的
  const bot = subs.map(n => n !== '你' && hands.find(all, n)).find(Boolean) || hands.find(all, '写文字');
  if (!bot) return { sent: '', why: '没有写稿的' };
  try {
    dispatchTask(bot, { task: `「${w.title}」用户打回了，按这句改一版：${text}\n\n只改用户说的地方，别的保持原样。改好用 work_log 记 kind=提交，正文是整篇新稿。`, who: '你', first: `按意见改稿：${text.slice(0, 30)}`, title: `改稿：${w.title}`.slice(0, 40), workFor: () => ({ project: projectId, id: w.id }) });
    return { sent: bot.name };
  } catch (e) { return { sent: '', why: e.message }; }
};
handle('pieces:reject', rejectPiece);
// ---- 审稿桌：换标题、改大纲。当场问一次模型，不占用 bot；在写的时候别处点进来也看得到
const edBusy = new Map();   // 事 → 正在做什么
/** 文字都归主笔、都用 Gemini（12-22 用户：它文案水平最好）。这台跑不了主笔那个模型就换别家的 Gemini，不拿别的模型顶 */
function edBot() {
  const post = posts.list(dataDir()).find(p => p.id === 'editorial-writer'), bot = store.list(dataDir()).find(b => b.id === post?.bot);
  if (!bot) throw new Error(nobody('editorial-writer'));
  const run = engine.runnableModels();
  if (run.includes(bot.model)) return bot;
  const other = [bot.fallback, 'cmdcode/google/gemini-helium', 'ocgo/gemini-4-argon'].filter(x => /gemini/i.test(x || '')).find(m => run.includes(m));
  if (!other) throw new Error('这台电脑跑不了 Gemini，去「AI」页填 key');
  return { ...bot, model: other, effort: '' };
}
async function edAsk(workId, doing, bot, prompt, then) {
  if (edBusy.has(workId)) throw new Error(`${edBusy.get(workId)}，等它做完`);
  edBusy.set(workId, doing); notifyChanged('');
  try {
    let guide = '';
    try { guide = fs.readFileSync(path.join(dataDir(), 'brand', 'writing.md'), 'utf8'); } catch { /* 没写规矩就不带 */ }
    return then(await askWith(bot)(`你是编辑部的主笔，替用户写稿改稿。下面是写法和栏目规矩，必须照做。\n\n${guide}`, prompt));
  } finally { edBusy.delete(workId); notifyChanged(''); }
}
/** 交一版。用户亲手改的，原来通过了就还算通过 */
function edSubmit(projectId, workId, who, text, why) {
  const was = projects.pieceStatus(edWork(projectId, workId)).approved;
  if (text.length > 8000) throw new Error(`稿子 ${text.length} 字，超过 8000 存不下`);
  projects.log(dataDir(), projectId, workId, { who, kind: '提交', text, ref: { why } });
  if (who === '你' && was) projects.log(dataDir(), projectId, workId, { who: '你', kind: '答', text: '通过（自己改的）', ref: projects.approvalRef(edWork(projectId, workId), '通过') });
  edArchive.soon(); notifyChanged('');
  return true;
}
const edNow = (projectId, workId, hash) => {
  const w = edWork(projectId, workId), now = editorial.pieceOf(w);
  if (hash && now.hash !== hash) throw new Error('稿子刚有了新的一版，看过新的再改');
  return { w, now };
};
const askTitles = (projectId, workId, hint, given, { last, draft, en } = {}) => {
  const { w, now } = edNow(projectId, workId), used = [...new Set([...editorial.versionsOf(w).map(v => editorial.split(v.text).title), ...(Array.isArray(given) ? given.map(String) : [])])].filter(Boolean).slice(-30);
  const body = en ? readerDoc.englishIn(w)?.text : now.text; if (!body) throw new Error('没有英文稿');
  return edAsk(w.id, '正在想标题', edBot(), editorial.titlesPrompt(body, { hint: String(hint || '').trim().slice(0, 300), used, last: Array.isArray(last) ? last.map(String).slice(0, 3) : [], draft: String(draft || '').trim().slice(0, 120), en: !!en }), a => {
    const out = editorial.parseTitles(a, used, en ? 120 : editorial.TITLE_MAX);
    if (!out.length) throw new Error(en ? '这次没想出新的，再点一次' : `这次没有 ${editorial.TITLE_MAX} 字以内的新标题，再点一次`);
    return out;
  });
};
handle('pieces:titles', (projectId, workId, hint, given) => askTitles(projectId, workId, hint, given));
/** 换标题：所有平台都用它，正在给这篇配图的也告诉一声 */
function retitle(projectId, workId, title, hash) {
  const { w, now } = edNow(projectId, workId, hash), t = String(title || '').replace(/\s+/g, ' ').trim(), was = editorial.split(now.text).title;
  if (!t) throw new Error('标题不能是空的');
  if (t === was) return;
  if (editorial.longTitle(t)) throw new Error(`最多 ${editorial.TITLE_MAX} 字，现在 ${[...t].length} 字`);
  edSubmit(projectId, w.id, '你', editorial.withTitle(now.text, t), '换标题');
  const map = webfill.titlesOf(edWork(projectId, workId)); try { webfill.headTo(edMedia(w.id), t); } catch { /* 正开着，插件里给的还是新的 */ }
  if (Object.keys(map).length) projects.log(dataDir(), projectId, w.id, { who: '你', kind: '备注', text: `平台标题：\n${Object.entries(map).map(([k, v]) => `${k} | ${v}`).join('\n')}` });
  for (const s of steps.view(w).steps) if (s.state === 'doing' && s.key) sayTask(s.key, `用户把标题换成了「${t}」，正文没动。用到标题的地方都用新的，以这件事里最新一版提交为准，别的接着做`, '要求').catch(() => { /* 刚好做完了 */ });
}
handle('pieces:title', (projectId, workId, title, hash) => { retitle(projectId, workId, title, hash); return true; });
/** 英文稿记在备注里：标题换了另记一条，最新的算数 */
function retitleEnglish(projectId, workId, title) {
  const w = edWork(projectId, workId), en = readerDoc.englishIn(w), t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!en) throw new Error('没有英文稿');
  if (!t) throw new Error('标题不能是空的');
  const was = editorial.split(en.text).title; if (t === was) return;
  projects.log(dataDir(), projectId, w.id, { who: '你', kind: '备注', text: `${en.head}\n${/^#\s/.test(en.text) ? en.text.replace(/^#\s+.*/, () => `# ${t}`) : `# ${t}\n\n${en.text}`}` });
  const map = webfill.titlesOf(w), hit = Object.keys(map).filter(k => map[k] === was);
  if (hit.length) projects.log(dataDir(), projectId, w.id, { who: '你', kind: '备注', text: `平台标题：\n${Object.entries(map).map(([k, v]) => `${k} | ${hit.includes(k) ? t : v}`).join('\n')}` });
  notifyChanged('');
}
/** 主笔把整篇写在回话里、没按「提交」交的，替它交上：不然用户那边没有通过，也换不了标题 */
function takeDraft(bot, run) {
  if (!run.work || run.status !== 'done' || posts.roomOf(projects.getProject(dataDir(), run.work.project) || {}).room !== 'editorial') return;
  if (posts.list(dataDir()).find(p => p.id === 'editorial-writer')?.bot !== bot.id) return;
  const w = projects.find(dataDir(), run.work.id).work, draft = editorial.draftOf(run.text, edMedia(w.id)), text = draft && editorial.keepTitle(w, draft); if (!text) return;
  const now = editorial.isPiece(w) ? editorial.pieceOf(w) : null;
  if (w.status === 'done' || now && (!['待你审', '打回了'].includes(now.stage) || now.at >= run.startedAt || now.text === text)) return;   // 自己交过了、用户已经通过的，不动
  projects.log(dataDir(), run.work.project, w.id, { who: bot.name, kind: '提交', text, ref: { why: '写在回话里的，替它交上' } });   // 第一次交还不算稿件，不走 edSubmit
  edArchive.soon(); notifyChanged('');
}
/** 打开时补一遍：这台上主笔最后一次写的那篇还没交上的 */
function sweepDrafts() {
  const id = posts.list(dataDir()).find(p => p.id === 'editorial-writer')?.bot, bot = id && store.list(dataDir()).find(b => b.id === id); if (!bot) return;
  const last = new Map(); for (const r of store.runs(bot)) if (r.work && r.status === 'done' && editorial.draftOf(r.text, edMedia(r.work.id)) && !(last.get(r.work.id)?.startedAt > r.startedAt)) last.set(r.work.id, r);
  for (const r of last.values()) try { takeDraft(bot, r); } catch (e) { console.error('稿子没交上', e.message); }
}
handle('pieces:edit', (projectId, workId, from, to, hash) => {
  const { w, now } = edNow(projectId, workId, hash), a = String(from || '');
  if (!a || now.text.split(a).length !== 2) throw new Error('这段在稿子里对不上，刷新再改');
  if (a === String(to)) return false;
  return edSubmit(projectId, w.id, '你', now.text.replace(a, () => String(to || '').trim()).replace(/\n{3,}/g, '\n\n').trim(), '自己改了一段');
});
handle('pieces:rewrite', (projectId, workId, cards, hash, why) => {
  const { w, now } = edNow(projectId, workId, hash), p = editorial.plan(now.text, cards);
  if (!p.changed) throw new Error('大纲没有改动');
  const say = String(why || '').trim().slice(0, 60) || '按大纲改';
  if (!p.needAI) return edSubmit(projectId, w.id, '你', editorial.applyPlan(p, ''), say);
  const bot = edBot();
  return edAsk(w.id, '正在改稿', bot, editorial.rewritePrompt(p), a => {
    const text = editorial.applyPlan(p, a);
    edNow(projectId, w.id, now.hash);   // 改的这会儿别处又交了一版：不盖掉它
    return edSubmit(projectId, w.id, now.writer || bot.name, text, say);
  });
});
handle('pieces:restore', (projectId, workId, n) => {
  const w = edWork(projectId, workId), v = editorial.versionsOf(w).find(x => x.n === +n);
  if (!v) throw new Error('没有这一版');
  return edSubmit(projectId, w.id, '你', v.text, `用回第 ${v.n} 版`);
});
handle('pieces:outline', (projectId, workId, topic) => {
  const f = projects.find(dataDir(), String(workId)), t = String(topic || '').trim();
  if (f.project.id !== projectId || editorial.isPiece(f.work)) throw new Error('这件事已经有稿子了，在大纲那页改');
  if (!t) throw new Error('写一句想写什么');
  return edAsk(f.work.id, '正在起大纲', edBot(), editorial.outlinePrompt(`${f.work.title}\n${t}`), a => {
    const outline = editorial.parseOutline(a);
    if (!outline.length) throw new Error('大纲没起成，再点一次');
    projects.log(dataDir(), projectId, f.work.id, { who: edBot().name, kind: '备注', text: `大纲：${t}`, ref: { outline } });
    return true;
  });
});
handle('pieces:write', (projectId, workId, cards) => {
  const f = projects.find(dataDir(), String(workId));
  if (f.project.id !== projectId) throw new Error('这件事不在这个项目里');
  const outline = (Array.isArray(cards) ? cards : []).map(c => ({ h: String(c.h || '').trim(), note: String(c.note || '').trim() })).filter(c => c.h || c.note);
  if (!outline.length) throw new Error('大纲不能是空的');
  const who = edSend('editorial-writer', projectId, f.work.id, [
    `照用户定的大纲写「${f.work.title}」的全文。`,
    `大纲（顺序、节数都照它，不加不减）：\n${outline.map((c, i) => `${i + 1}. ${c.h}${c.note ? `：${c.note}` : ''}`).join('\n')}`,
    `先读 brand 的 writing。第一行是「# 标题」，标题连标点、栏目名最多 ${editorial.TITLE_MAX} 字，所有平台都用这一个；每节用「### 小标题」。写完用 work_log 记 kind=提交，正文是整篇。`,
  ].join('\n\n'), `按大纲写稿：${f.work.title}`.slice(0, 40));
  projects.log(dataDir(), projectId, f.work.id, { who: '你', kind: '备注', text: '大纲定了，开始写', ref: { outline } });
  return who;
});
const pieceToEditor = (projectId, workId) => {
  const w = edWork(projectId, workId), piece = editorial.pieceOf(w);
  if (!piece.approved) throw new Error('稿子还没通过');
  fs.mkdirSync(edMedia(w.id), { recursive: true });
  return edSend('editorial-editor', projectId, w.id, [
    `加工「${w.title}」，备好各平台要用的素材。`,
    `正文以这件事里最新一版提交为准，用户已经通过，一个字都不改；要改字就写给主笔。`,
    `先调 brand 看 writing 里「加工和发布」那一节和 rules，再照「加工一篇文章」配图，个人号长文结尾放作者卡片。图单.json 写好，用户在文章窗口里照它看图。`,
    `图片、视频放在这个本机目录：${edMedia(w.id)}（不进仓库，用户点了做完就自动清掉，要留的写进交回）。`,
    `不打开任何平台的发布页和后台，不填写、不存草稿（用户 12-24 定：都由用户自己发）。每个平台的标题、正文、标签、按顺序编号的图、要勾的设置，备齐放进上面那个目录。`,
    `用户说发了，才照他给的链接标已发布（work_log 记 kind=动手，ref 带 platform 和 url）。`,
    piece.unsure.length ? `这几处上次没法确认发没发：${piece.unsure.join('、')}。先别碰，找得到正式页就标已发布，找不到就等用户说。` : '',
  ].filter(Boolean).join('\n'), `配图、备素材：${w.title}`.slice(0, 40));
};
handle('pieces:toEditor', pieceToEditor);
// ---- 桌面上读长文的那一块（reader/）：稿子、长的回话都在那里看，图插在正文里
const readerDoc = require('./reader/doc');
// ---------------------------------------------------------------- 长文先发自己的网站（website.js）。只有用户在看稿子的窗口里点，才会上线
const website = require('./website'), siteConf = () => website.confOf(readJson(path.join(dataDir(), 'brand', 'brand.json'), {}));
const nearAsked = new Map();
/** 图是在另一台配的：看稿子时去问一遍，那台换过图就跟着换（12-29：换了封面，这台一直显示旧的）。一件一分钟最多问一次 */
function nearPics(id) {
  if (Date.now() - (nearAsked.get(id) || 0) < 60e3 || !linkPeers().length) return; nearAsked.set(id, Date.now());
  pullMedia(id).then(() => { reader.changed(); kitTray?.changed(); }, () => {});
}
function siteActs(w, p, pics) {
  const on = website.onSite(w), can = siteConf() && p.approved && (pics.at.size || on) && website.stale(w, edMedia(w.id));
  return [...(can ? [{ op: 'site', t: on ? '更新网站' : '发到网站' }] : []), ...(on && siteConf() && on.url.startsWith(`${siteConf().url}/`) ? [{ op: 'look', t: '看网站' }] : [])];
}
async function ghApi(method, url, body) {
  const ask = t => gh.fetch(gh.apiBase + url, { method, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Mass', Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(90e3) });
  const token = await ghFresh(); if (!token) throw new Error('没登录 GitHub，去「设置」里登录');
  let r = await ask(token); if (r.status === 401) { const next = await ghFresh(token); if (!next) throw new Error('GitHub 登录过期了，去「设置」里重新登录'); r = await ask(next); }
  if (r.status === 404 && method === 'GET') return null;
  if (!r.ok) throw Object.assign(new Error(`GitHub 回了 ${r.status}：${String((await r.json().catch(() => ({}))).message || '').slice(0, 80)}`), { status: r.status });
  return r.json();
}
handle('pieces:site', (projectId, workId) => { toSite(projectId, workId); return true; });
function toSite(projectId, workId) {
  const w = edWork(projectId, workId), p = editorial.pieceOf(w), conf = siteConf();
  if (!conf) throw new Error('还没写是哪个网站');
  if (!p.approved) throw new Error('通过了才能发');
  if (edBusy.has(w.id)) throw new Error(`${edBusy.get(w.id)}，等它做完`);
  const say = t => { edBusy.set(w.id, t); notifyChanged(''); reader.changed(); }, title = editorial.split(p.text).title;
  say('正在发到网站');
  (async () => {
    const cut = await pullMedia(w.id).catch(() => ''); if (/^图从/.test(cut)) throw new Error(cut);   // 发出去之前先对一遍，别把旧图发上去
    const hub = website.hub(ghApi, conf.repo), dir = edMedia(w.id), col = website.issueOf(title, conf.columns) || website.issueOf(w.title, conf.columns); let name = website.nameOf(w, col);
    if (!name) {
      name = col;
      for (let i = 0; !name && i < 2; i++) name = website.slugIn(await askWith(edBot())('你给文章起网址里的英文短名。', website.slugPrompt(p.text))) || null;
      if (!name) throw new Error('网址没起好，再点一次');
      for (let n = 2, base = name.slug; !col && await hub.had(name.slug); n++) name.slug = `${base}-${n}`;   // 别的文章用着的不抢
      projects.log(dataDir(), projectId, w.id, { who: 'Mass', kind: '备注', text: `网站上的地址：/writing/${name.slug}`, ref: { slug: name.slug, group: name.group } });
    }
    const day = new Date(Date.now() + placeOffset() * 1e3).toISOString().slice(0, 10);
    const made = await require('./webpic').using(async shrink => website.build(w, { dir, ...name, shrink, day, had: await hub.had(name.slug) }));
    say('推上去了，等网站换好');
    const sha = await hub.put(made, `文章：${made.meta.zh.title}`), url = await website.live({ look: async u => { const r = await netFetch(u, { signal: AbortSignal.timeout(20e3), cache: 'no-store' }); return { status: r.status, text: await r.text() }; }, failed: hub.failed, holds: hub.holds, url: conf.url, meta: made.meta, sha });
    projects.log(dataDir(), projectId, w.id, { who: '你', kind: '动手', text: `网站已发布：${url}`, ref: { platform: website.PLATFORM, url, ...made.now } });
    reader.say(w.id, '网站上看得到了'); notifyUser('网站上看得到了', made.meta.zh.title, () => reader.open({ work: w.id }));
  })().catch(e => { reader.say(w.id, `没发到网站上：${e.message}`); notifyUser('没发到网站上', e.message, () => reader.open({ work: w.id })); }).finally(() => { edBusy.delete(w.id); notifyChanged(''); send('', { type: 'projects' }); reader.changed(); });
}
/** ask：{ work } 看那件稿子；{ title, sub, text, work } 看一段字，它就是那件稿子的正文时直接看稿子 */
function readerView(ask) {
  const f = ask.work ? (() => { try { return projects.find(dataDir(), String(ask.work)); } catch { return null; } })() : null, w = f?.work, text = String(ask.text || '');
  if (w && editorial.isPiece(w)) {
    const p = editorial.pieceOf(w), title = editorial.split(p.text).title;
    if (!text || editorial.draftIn(text) || (title && text.includes(title) && text.length > 2000)) {   // 标题换过了，从旧的回话点进来也看现在的稿子
      const pics = readerDoc.picsIn(edMedia(w.id)), you = p.stage === '待你审'; if (w.status !== 'done') nearPics(w.id);
      const busy = /标题/.test(edBusy.get(w.id) || '') ? '' : edBusy.get(w.id) || '';
      return { id: `w:${w.id}`, name: !busy && w.status !== 'done', max: editorial.TITLE_MAX, project: f.project.id, work: w.id, hash: p.hash, title: title || w.title, stage: p.stage, sub: [`第 ${p.version} 版`, busy].filter(Boolean).join('　'), you, ask: ['待你审', '已通过'].includes(p.stage) && !busy ? '哪里要改' : '',
        acts: busy ? [] : you ? [{ op: 'ok', t: '通过' }] : [...(p.stage === '已通过' && !pics.at.size && !website.onSite(w) ? [{ op: 'dress', t: '去配图' }] : []), ...siteActs(w, p, pics), ...(p.approved && kitOf(w).length ? [{ op: 'kit', t: '素材' }] : [])], tabs: readerDoc.pieceTexts(w, p.text).map(t => ({ name: t.name, ...readerDoc.build(t.text, { pics: { ...(t.name === 'English' ? readerDoc.inEnglish(pics, w) : pics), card: ['作者卡片.png', ...(t.name === 'English' ? ['作者卡片_英文.png'] : [])].map(n => path.join(dataDir(), 'brand', 'assets', n)).reverse().find(f => fs.existsSync(f)) } }) })) };
    }
  }
  if (!text.trim()) throw new Error('这里没有字');
  return { id: `t:${crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)}`, title: String(ask.title || ''), sub: String(ask.sub || ''), tabs: [{ name: '', ...readerDoc.build(text) }] };
}
async function readerPic(p) {
  if (p.file) return readerDoc.readPic(p.file);
  const web = require('./webread'), get = web.electronGet({ net: require('electron').net, session: require('electron').session });
  for (let u = p.url, hop = 0; hop < 5; hop++) {
    const r = await get((await web.check(u)).href, readerDoc.MOST);
    if (r.location) { u = new URL(r.location, u).href; continue; }
    if (r.status >= 400) throw new Error(`网站回了 ${r.status}`);
    return readerDoc.dataUrl(r.body);
  }
  throw new Error('这个网址一直在转跳');
}
/** 稿子上的几个钮。只认刚才看的那一版：看的时候换了新的一版，先看过再点 */
function readerDo({ op, hash, text, tab, given, last, hint }) {
  const v = readerView(reader.asked());
  if (!v.work) throw new Error('这不是稿子');
  if (v.hash !== hash) { reader.changed(); throw new Error('刚换了新的一版，看过再点'); }
  if (op === 'ok') { approvePiece(v.project, v.work); send('', { type: 'projects' }); return '通过了'; }
  if (op === 'titles') return askTitles(v.project, v.work, hint, given, { last, draft: text, en: !!tab });
  if (op === 'title') {
    if (tab) { retitleEnglish(v.project, v.work, text); send('', { type: 'projects' }); return '英文标题换了'; }
    retitle(v.project, v.work, text, hash); send('', { type: 'projects' }); return '标题换了，所有平台都用它';
  }
  if (op === 'site') { toSite(v.project, v.work); return '在发了，网站上看得到了再告诉你'; }
  if (op === 'look' && v.acts.some(a => a.op === 'look')) { require('electron').shell.openExternal(website.onSite(edWork(v.project, v.work)).url); return ''; }
  if (op === 'kit') return openKit(v.work).then(() => '');
  if (op === 'dress') return `交给${pieceToEditor(v.project, v.work)}了`;
  if (op === 'back') { const r = rejectPiece(v.project, v.work, text); send('', { type: 'projects' }); return r.sent ? `交给${r.sent}改了` : `记下了${r.why ? `，还没派出去：${r.why}` : ''}`; }
  throw new Error('没有这个操作');
}
reader = require('./reader/window').make({ preload: path.join(__dirname, 'preload.js'), file: path.join(app.getPath('userData'), 'reader.json'), circle: () => orb?.circle() || null, read: readerView, picture: readerPic });
// 素材盘：封面、配图、视频按住就能拖进网页，字点一下就复制（12-29 用户：不想自己开文件夹拖）
const kit = require('./kit'), videoKit = require('./videokit');
const kitOf = w => { try { return kit.groupsOf(w, { dir: edMedia(w.id), card: path.join(dataDir(), 'brand', 'assets', '作者卡片.png'), rules: readJson(path.join(dataDir(), 'gear', 'dress-article', '发布规则.json'), {}) }); } catch { return []; } };
const kitHome = w => (w.events || []).findLast(e => e.ref?.kit)?.ref.kit;   // 视频留在做它的那台电脑上
// 在别台做的视频，这台要发：拿一份过来（filmhaul.js）
const filmHaul = require('./filmhaul');
const hauls = filmHaul.make({ dir: edMedia, inbox: inboxDir, name: id => deviceText(id), ask: (home, q) => { const p = linkPeers().find(d => d.id === home); if (!p) throw Object.assign(new Error('连不上'), { off: true }); return link.ask(p, { ...q, type: 'film', from: device().id }, { wait: 60000 }); } });
/** 没有要拿的就是 null；等一小会儿，多半只是问一句有没有新的 */
async function haulFilm(w, ms = 2500) {
  const home = kitHome(w); if (!home || home === device().id) return null;
  const s = hauls.state(w.id, home); await Promise.race([s.done, new Promise(r => { setTimeout(r, ms); })]); return s;
}
const haulText = s => s.why || (s.end ? '' : `视频正从另一台拿过来${s.all ? `，${Math.floor(s.got / s.all * 100)}%` : ''}`);
function trayView({ work }) {
  const w = projects.find(dataDir(), String(work)).work, groups = kitOf(w), at = kitHome(w);
  return { id: w.id, title: editorial.isPiece(w) ? editorial.split(editorial.pieceOf(w).text).title || w.title : w.title, groups, why: at && at !== device().id ? `素材在 ${deviceText(at)} 上` : '' };
}
kitTray = require('./tray/window').make({ preload: path.join(__dirname, 'preload.js'), file: path.join(app.getPath('userData'), 'tray.json'), circle: () => orb?.circle() || null, read: trayView });
const clipsFor = platform => projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id)).filter(w => w.status !== 'done' && kitHome(w) && projects.readyOn(w).includes(platform)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
/** 素材盘开着的那条先算；files 是完整路径，只在 Mass 里用 */
function filmFor(platform, id) {
  const l = clipsFor(platform), w = l.find(x => x.id === (id || kitTray.asked().work)) || (!id && l[0]), p = w && videoKit.read(edMedia(w.id))?.platforms[platform]; if (!p) throw new Error(`没有等着发的 ${platform} 视频`);
  const v = { id: w.id, platform, title: p.title, text: p.text, tags: p.tags, covers: p.covers.map(c => c.what) }; Object.defineProperty(v, 'files', { value: p.covers.map(c => c.file) }); return v;
}
/** 插件边栏：这个平台等着发的视频，一条一份；收掉了但这里没发的排在后面。路径给用户贴进选文件的窗口 */
async function filmsFor(platform) {
  if (!videoKit.SITES[platform]) throw new Error('没有这个平台');
  const all = projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id)), late = videoKit.dropped(all.filter(kitHome), platform, { ready: projects.readyOn, sheet: w => videoKit.read(edMedia(w.id)), far: w => kitHome(w) !== device().id });
  const live = await Promise.all(clipsFor(platform).map(async w => {
    const s = await haulFilm(w), p = videoKit.read(edMedia(w.id))?.platforms[platform], is = f => !!fs.statSync(f, { throwIfNoEntry: false })?.isFile();
    if (!p || !is(p.video)) return { id: w.id, title: w.title, coming: !!s && !s.end, why: (s && haulText(s)) || '视频不在原来的地方了' };
    return { id: w.id, title: w.title, platform, ...videoKit.sheet(platform, p), covers: p.covers.map((c, n) => ({ ...c, n })).filter(c => is(c.file)).map(c => ({ n: c.n, what: c.what, name: path.basename(c.file), path: c.file })) };
  }));
  return [...live, ...late.map(w => ({ id: w.id, title: w.title, platform, dropped: true, why: '收掉了，这里还没发' }))];
}
/** 用户在边栏上点的：收掉了的，还要发就重开，不发了就不再列 */
function filmBack(platform, id, again) {
  const f = projects.find(dataDir(), id), w = f.work; if (w.status !== 'done' || !projects.readyOn(w).includes(platform)) return false;
  if (again) projects.reopen(dataDir(), f.project.id, id, { who: '你' }); else projects.log(dataDir(), f.project.id, id, { who: '你', kind: '动手', text: `${platform} 不发了`, ref: { platform, notSent: true } });
  notifyChanged(''); send('', { type: 'projects' }); return true;
}
/** 插件在发布页上点的：开最近备好、这个平台还没发的那一条 */
async function kitFor(platform, id) {
  const l = id ? [id] : clipsFor(platform).map(w => w.id);
  if (!l.length) { notifyUser(`没有等着发的 ${platform} 视频`, '', () => {}); throw new Error('没有等着发的'); }
  try { await openKit(l[0], platform, true); } catch (e) { if (!id) notifyUser('素材盘没打开', e.message, () => {}); throw e; } return true;
}
async function openKit(work, tab, beside) {
  const w = projects.find(dataDir(), String(work)).work, s = await haulFilm(w).catch(() => null);
  let why = (s && haulText(s)) || ''; if (!why && !trayView({ work }).groups.length) why = await pullMedia(String(work)).catch(e => e.message) || '';
  try { kitTray.open({ work: String(work), tab, beside }); nearPics(String(work)); } catch (e) { throw new Error(why || e.message); }
}
/** 用户在素材盘上点了「发好了」。各处都发完就自动收尾 */
function kitSent(name, work = kitTray.asked().work) {
  const f = projects.find(dataDir(), String(work)), w = f.work; if (!kitOf(w).some(g => g.name === name)) return false;
  projects.log(dataDir(), f.project.id, w.id, { who: '你', kind: '动手', text: `${name} 发出去了，链接还没记`, ref: { platform: name, sent: true } });
  wrapSent([{ project: f.project.id, work: projects.find(dataDir(), w.id).work }]); send('', { type: 'projects' }); return true;
}
handle('tray', (op, a = {}) => (op === 'open' ? openKit(a.work).then(() => true) : op === 'sent' ? kitSent(String(a.g)) : kitTray.act(op, a)));
/** 做视频的把发布要的东西交上来（bot、外部 agent 共用） */
function addVideoKit({ work, title, platforms }, who) {
  const made = videoKit.check({ platforms }), name = String(title || '').trim(); if (!work && !name) throw new Error('写 title（这件事叫什么），或者 work');
  const f = work ? projects.find(dataDir(), String(work)) : null; if (f?.work.status === 'done') throw new Error('这件事已经收掉了，不写 work，用 title 开一件新的');
  const at = f ? { project: f.project.id, id: f.work.id } : (r => ({ project: r.projectId, id: r.id }))(workOps.start({ project: edProject().id, title: name, who, steps: [{ text: '发出去', who: '你' }] }));
  const sent = projects.sentOn(projects.find(dataDir(), at.id).work), names = Object.keys(made.platforms).filter(n => !sent.includes(n));
  videoKit.save(edMedia(at.id), made);
  names.forEach((platform, i) => projects.log(dataDir(), at.project, at.id, { who, kind: '动手', text: `${platform} 的视频和封面备好了`, ref: { platform, ready: true, ...(i ? {} : { kit: device().id }) } }));
  notifyChanged(''); send('', { type: 'projects' });
  return { work: at.id, platforms: names, note: '用户在 Mass 里看得到了，由他自己发' };
}
handle('reader', (op, a) => (op === 'open' ? (reader.open(a || {}), true) : op === 'do' ? readerDo(a || {}) : reader.act(op, a)));
/** 没法确认发没发的那处，用户看过以后说一声 */
handle('pieces:sure', (projectId, workId, platform, sent) => {
  const f = projects.find(dataDir(), String(workId)), w = f.work, p = String(platform || '');
  if (f.project.id !== projectId || ![...projects.doubts(w), ...projects.readyOn(w)].includes(p)) return false;
  projects.log(dataDir(), projectId, w.id, { who: '你', kind: '动手', text: sent ? `${p} 发出去了，链接还没记` : `${p} 没发出去，可以重新填`, ref: { platform: p, [sent ? 'sent' : 'notSent']: true } });
  if (sent) wrapSent([{ project: projectId, work: projects.find(dataDir(), w.id).work }]);
  return true;
});
/** 点「这件事做完了」之前看一眼：还有哪几处没发 */
handle('works:left', workId => {
  const w = projects.find(dataDir(), String(workId)).work;
  if (!editorial.isPiece(w) && !hasFiles(edMedia(w.id))) return { piece: false, left: [] };
  const planned = calendar.entries(dataDir(), { offset: placeOffset() }).filter(e => e.work === w.id && e.kind === '发布' && e.platform && !e.done).map(e => e.platform);
  return { piece: true, left: [...new Set([...editorial.unsent(w, planned), ...projects.readyOn(w)])] };
});
/** 要发的平台都发了、手上也没人在做的，自动收尾，不再挂着等谁。quiet：最后一条记录至少过了这么久，免得抢在编辑交回之前 */
function wrapSent(list, quiet = 0) {
  const d = dataDir(), on = team.takers(), plan = calendar.entries(d, { offset: placeOffset() });
  for (const { project, work: w } of list) {
    if (w.status === 'done' || Date.now() - Date.parse(w.updatedAt) < quiet || on(w).list.length) continue;
    if (!editorial.finished(w, plan.filter(e => e.work === w.id && e.kind === '发布' && e.platform && !e.done).map(e => e.platform))) continue;
    projects.done(d, project, w.id, { who: 'Mass', text: `${projects.sentOn(w).join('、')} 都发出去了，自动收尾`, ref: { auto: true } });
    if (editorial.isPiece(w)) edArchive.soon();
    notifyChanged('');
  }
}
const wrapAll = () => wrapSent(projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id).map(work => ({ project: p.id, work }))), 10 * 60e3);
/** 用户点了做完的稿子，清掉本机这份素材。每台各清各的，关着的开机后补上 */
function sweepMedia() {
  const all = projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id));
  try { filmHaul.tidy(inboxDir(), all); } catch (e) { console.error('发完的视频副本没清掉', e.message); }
  editorial.sweep(app.getPath('userData'), { works: all, busy: id => [...running.values()].some(e => e.run.work?.id === id) });
}
handle('pieces:open', url => { if (/^https:\/\//.test(String(url))) require('electron').shell.openExternal(String(url)); return true; });
// 文稿仓库：用 GitHub 登录了才存；先等 3 秒攒一攒，之后每 10 分钟对一次（编辑记的链接也就跟着进去）
const edArchive = (() => {
  let timer = null, busy = false, state = { at: '', error: '', repo: '' };
  async function run() {
    timer = null;
    if (busy) return soon();
    const saved = readJson(githubPath(), {}), p = edProject();
    if (!saved.token || saved.expired || !p) return;
    const works = projects.works(dataDir(), p.id);
    if (!works.some(editorial.isPiece)) return;
    busy = true;
    try {
      const token = await ghFresh();
      if (!token) return;
      const opts = { fetch: gh.fetch, apiBase: gh.apiBase, token, login: saved.login, name: editorial.REPO };
      const repo = await github.findRepo(opts) || await github.createRepo(opts);
      await editorial.archive({ dir: path.join(app.getPath('userData'), 'editorial'), transport: ghTransport(repo), works, device: device().name });
      state = { at: new Date().toISOString(), error: '', repo: `${repo.owner}/${repo.repo}` };
    } catch (e) { state = { ...state, error: e.message }; console.error('文稿仓库', e.message); }
    finally { busy = false; }
  }
  function soon() { clearTimeout(timer); timer = setTimeout(run, 3000); }
  setInterval(() => { if (!timer) soon(); }, 10 * 60e3).unref?.();
  return { soon, view: () => state };
})();

/** 设置页「权限」：每台电脑一份。单独给过某个 bot 的文件夹只列还管用的（Mass 自己的、别的软件的数据） */
handle('perm', (op, a = {}) => {
  const d = dataDir(), me = device().id, known = devices(), all = known.some(x => x.id === me) ? known : [device(), ...known], dev = all.some(x => x.id === a.device) ? a.device : me;
  if (op === 'never') {
    if (!boundary.toNative(String(a.key), d) || perm.inside(d, String(a.key))) throw new Error('Mass 自己的数据在里面，划掉它 bot 就没法干活了');
    perm.never(d, me, a.key, true);
  } else if (op === 'free') perm.never(d, dev, a.key, false);
  else if (op === 'drop') perm.drop(d, dev, String(a.kind), String(a.key));
  else if (op === 'take') store.dropFolder(d, String(a.bot), String(a.key));
  if (op !== 'view') refreshBots();
  const at = { home: os.homedir(), data: d, local: app.getPath('userData') };
  const given = store.list(d).filter(b => !b.intern).flatMap(b => b.allow.filter(f => perm.inside(d, f) || ['mass', 'shelf', 'look', 'gate'].includes(perm.zone(f, at))).map(folder => ({ bot: b.id, name: b.name, folder })));
  return all.map(x => { const v = perm.load(d, x.id); return { id: x.id, name: x.name, me: x.id === me, never: v.never, always: v.always.map(g => ({ kind: g.kind, key: g.key, label: perm.label(g) })), given: x.id === me ? given : [] }; }).sort((x, y) => y.me - x.me);
});
handle('inbox:list', () => inboxItems());
handle('now:get', () => nowData());

// 「现在」页要的一切，一次取齐：没做完的事（跨项目）、今天做完的事、没挂在事上的运行、忙着的 bot、今天的用量
/** 「现在」页和球用的：这件事现在到哪一步、谁、多久了 */
function nowStep(w, alive) {
  const v = stepsOf(w, alive), s = v.now;
  return s ? { state: s.state, text: s.text, who: s.who, key: s.key || '', n: v.n, of: v.of, from: s.from || 0, askAt: s.askAt || 0, held: s.held || 0, usual: s.usual } : null;
}
function nowData() {
  const d = dataDir();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const isToday = iso => !!iso && new Date(iso) >= start;
  const byTime = key => (a, b) => (b[key] || '').localeCompare(a[key] || '');
  const open = [], done = [], loose = [], stops = [], busy = {}, alive = aliveRuns();
  const today = { input: 0, output: 0, cost: 0 };
  for (const p of projects.projects(d)) {
    for (const w of projects.works(d, p.id)) {
      const events = w.events || [];
      const base = { projectId: p.id, projectName: p.name, id: w.id, title: w.title };
      if (w.status !== 'done') { const s = nowStep(w, alive), on = editorial.waitsFor(w, s?.state); open.push({ ...base, ...on, draft: editorial.isPiece(w), site: editorial.isPiece(w) && !edBusy.has(w.id) && siteActs(w, editorial.pieceOf(w), readerDoc.picsIn(edMedia(w.id))).find(a => a.op === 'site')?.t || '', kit: !!kitHome(w) && projects.readyOn(w).length > 0 || editorial.isPiece(w) && editorial.pieceOf(w).approved && kitOf(w).length > 0, lastEventAt: events[events.length - 1]?.at || w.updatedAt, idle: !on.piece && steps.idle(w), s }); continue; }
      const fin = events.findLast(e => e.kind === '完成');
      if (!isToday(fin?.at)) continue;
      const back = events.filter(e => e.kind === '交回');
      const usage = projects.workUsage(events);
      done.push({ ...base, at: fin.at, conclusion: firstLineOf(back[back.length - 1]?.text), usage });
    }
  }
  for (const bot of store.list(d)) {
    for (const r of store.runs(bot)) {
      if (isToday(r.updatedAt) && r.usage) { today.input += r.usage.input || 0; today.output += r.usage.output || 0; today.cost += r.usage.cost || 0; }
      const queued = r.status === 'waiting' && !!r.line;
      if (r.status !== 'running' && r.status !== 'remote' && !queued) continue;
      const item = { id: r.id, botId: bot.id, botName: bot.name, title: r.title || '', startedAt: r.startedAt, ...hands.face(bot.id, bot.name, modelName(r.model || bot.model)), ...(queued ? { queued } : {}), ...(r.status === 'running' && r.off > Date.now() ? { rest: clock(r.off) } : {}) };
      // 挂在进行中的事上的：「停」放在那件事的行上（同事的子活随派它的那次一起停，不单列）
      const onWork = r.work && open.find(w => w.id === r.work.id);
      if (onWork && !r.parent) stops.push({ ...item, work: onWork.id });
      if (r.status === 'running' && !(r.off > Date.now())) busy[bot.id] = (onWork?.s && onWork.s.key === r.id && onWork.s.text) || r.title || '';
      if (r.status === 'running' || queued ? !r.work : !onWork && !r.parent) loose.push(item);
    }
  }
  const intervene = { today: projects.interventionStats(d, start.toISOString()), week: projects.interventionStats(d, new Date(start.getTime() - 6 * 86400000).toISOString()) };
  const away = jobQueue.openJobs().sort(byTime('at'));
  return { open: open.sort(byTime('lastEventAt')), done: done.sort(byTime('at')), loose, stops, away, busy, today, intervene };
}
// ---------------------------------------------------------------- 要求、步骤（src/steps.js）和项目聊天室（src/room.js）
let usualAt = 0, usualList = [];
/** 以前每一单各花了多久，算「平常多久」用；一分钟重算一次 */
function pastTakes() {
  if (Date.now() - usualAt > 60e3) { usualAt = Date.now(); usualList = steps.takes(projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id))); }
  return usualList;
}
/** 记录上在做、其实那次运行早没了（那台崩了、记录没交回）：算断了 */
function lostRun(s, alive) {
  if (s.state !== 'doing' || !s.key || Date.now() - s.from < 10 * 60e3 || alive.has(s.key)) return false;
  return jobs.okJobId(s.key) && jobs.read(dataDir(), s.key) ? jobs.isFinal(dataDir(), s.key) : true;
}
function stepsOf(w, alive) {
  const v = steps.view(w), late = s => { const u = s.who && s.who !== steps.ME ? steps.usual(pastTakes(), s.who, s.kind) : null; return u ? { usual: { lo: u.lo, hi: u.hi, late: u.late } } : {}; };
  if (alive) for (const s of v.steps) if (lostRun(s, alive)) s.state = 'broke';
  if (v.now) v.state = v.now.state;
  for (const s of v.steps) if (s.state === 'doing' || s.state === 'ask' || s.state === 'todo' || s.state === 'redo') Object.assign(s, late(s));
  return v;
}
const aliveRuns = () => new Set(store.list(dataDir()).flatMap(b => store.runs(b).filter(r => ['running', 'remote', 'ask'].includes(r.status) || r.line || r.resume?.pending).map(r => r.id)));
handle('steps:plan', (work, a) => workOps.plan({ ...a, work, who: '你' }));
handle('steps:brief', (work, a) => workOps.brief({ ...a, work, who: '你', force: true }));
const lastSaid = project => rooms.list(project, { n: 1 })[0]?.at || 0;
handle('steps:flows', () => Object.keys(steps.TEMPLATES));
/** 把一步派给写着的那个人 */
function sendStep(work, id) {
  const f = projects.find(dataDir(), String(work)), s = steps.view(f.work).steps.find(x => x.id === id);
  if (!s) throw new Error('没有这一步');
  const bot = hands.find(store.list(dataDir()), s.who);
  if (!bot) throw new Error(s.who === steps.ME ? '这一步是你自己做的' : '先定这一步谁做');
  needPost(bot, f.project.id);
  const r = dispatchTask(bot, { task: `「${f.work.title}」这件事，做「${s.text}」这一步。先看这件事最近的记录，知道前面做到哪、交了什么。做完把结果交回。`, who: '你', via: null, first: s.text, title: `${s.text}：${f.work.title}`.slice(0, 60), step: id, workFor: () => ({ project: f.project.id, id: f.work.id }) });
  return { id: r.id, name: bot.name };
}
handle('steps:go', sendStep);

const roomEvent = body => { toPages(body); };
const roomTyping = (project, name, on) => roomEvent({ type: 'room-typing', project, name, on });
function roomCrew(project) {
  const d = dataDir();
  return store.list(d).filter(b => !b.paused && !b.hand && !interns.isIntern(b) && !posts.refuse(d, b, project)).map(b => { const at = place.of(d, b.id); return { id: b.id, name: b.name, duty: b.duty || '', post: b.label || (b.lead ? '助理' : ''), lead: !!b.lead, here: at.here, everywhere: !!at.everywhere }; });
}
function roomFirst(project, work) {
  const crew = roomCrew(project), lead = crew.find(b => b.lead)?.id || '';
  if (!work) return lead;
  try {
    const w = projects.find(dataDir(), work).work, v = steps.view(w), names = [v.now?.who, w.events.findLast(e => e.kind === '派活')?.ref?.bot];
    return names.map(n => crew.find(b => b.name === n)?.id).find(Boolean) || lead;
  } catch { return lead; }
}
function roomAbout(b, project, work, text) {
  const d = dataDir(), p = projects.getProject(d, project), out = [`现在是 ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}（北京时间）。`], one = w => { const v = stepsOf(w, alive); return `- ${w.title}：${v.now ? `${steps.STATES[v.state]}${v.now.who ? `，${v.now.who}` : ''}，${v.now.text}` : '还没开始'}`; }, alive = aliveRuns();
  if (work) {
    const w = projects.find(d, work).work, v = stepsOf(w, alive);
    out.push(`说的是这件事：${w.title}${w.status === 'done' ? '（已经完成）' : ''}`);
    out.push(`要求：\n${v.brief.filter(x => x.on).map(x => `- [${x.id}] ${x.text}`).join('\n') || '（还没写）'}`);
    out.push(`步骤：\n${v.steps.map(s => `- [${s.id}] ${s.text}，${s.who || '还没定人'}，${steps.STATES[s.state]}`).join('\n') || '（还没列）'}`);
    out.push(`最近的记录：\n${w.events.slice(-10).map(e => `- ${e.at.slice(5, 16).replace('T', ' ')} ${e.who} ${e.kind}：${String(e.text).replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}`);
  } else {
    const open = projects.works(d, p.id).filter(w => w.status !== 'done' && !steps.idle(w)).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).slice(0, 12);
    out.push(`这个项目手上的事：\n${open.map(one).join('\n') || '（没有）'}`);
  }
  const bot = store.get(d, b.id), r = store.runs(bot).find(x => x.status === 'running');
  if (r) { const s = runView(bot, r); out.push(`你手上正在做：${s.title}，${Math.round((Date.now() - Date.parse(r.startedAt)) / 60e3)} 分钟前开始。刚做的几步：\n${(s.steps || []).map(x => `- ${x}`).join('\n') || '（还没动静）'}`); } else out.push('你手上没有别的活。');
  const mem = roomMem.forPost(d, bot.post), found = brain.search(d, String(text || ''), { n: 4, minHits: 2, where: mem ? mem.sees(roomMem.scopesIn(d, `${p.name} ${text}`)) : undefined });
  if (found.length) out.push(`大脑里相关的：\n${found.map(x => brain.line(x.e)).join('\n')}`);
  return { project: p.name, text: out.join('\n\n') };
}
/** 聊天里定下来要办的：改要求、动手。只有用户和外部 agent 的话会走到这 */
function roomAct({ bot: b, entry, reply }) {
  const did = [], who = entry.kind === 'user' ? '你' : entry.who; let redo;
  if (reply.ops.length || reply.redo.length) try {
    const r = workOps.brief({ work: entry.work, who, ops: reply.ops, redo: reply.redo }); did.push(...r.did);
    if (r.redo) redo = { ids: r.redo, names: r.redo.map(id => r.steps.find(s => s.id === id)?.text).filter(Boolean) };
  } catch (e) { did.push(`要求没改成：${e.message}`); }
  if (reply.do && redo) did.push('等你点了要不要重做再动手');
  else if (reply.do) try {
    const bot = store.get(dataDir(), b.id), now = entry.work && steps.view(projects.find(dataDir(), entry.work).work).steps.find(s => s.state === 'doing' && s.who === bot.name), first = firstLineOf(redact(reply.do)).slice(0, 60);
    if (now) { if (!did.length) { sayTask(now.key, reply.do, who).catch(() => {}); did.push('带给正在做的这次了'); } }
    else if (active.has(bot.id) && entry.work) { workOps.plan({ work: entry.work, who, op: 'add', step: { text: first, who: bot.name } }); did.push(`${bot.name}手上有别的活，先记成一步`); }
    else {
      needPost(bot, entry.project);
      const task = `聊天室里说定、要你现在做的：\n${reply.do}\n\n原话：${entry.text}`;
      dispatchTask(bot, { task, who, via: entry.kind === 'agent' ? who : null, first, title: first, workFor: () => (entry.work ? { project: entry.project, id: entry.work } : attachWork({ project: entry.project, task, bot, who, title: first })) });
      did.push(`${bot.name}开工了：${first}`);
    }
  } catch (e) { did.push(`没开工：${e.message}`); }
  if (did.length) notifyChanged('');
  return { did, redo };
}
const rooms = require('./room').make({
  dataDir, liveDir: () => path.join(app.getPath('userData'), 'room-live'), me: () => device().id, crew: roomCrew, first: roomFirst, about: roomAbout, act: roomAct,
  ask: (b, q) => { const bot = store.get(dataDir(), b.id); needWorking(bot); const off = offDuty(bot); if (off) throw new Error(off); const use = standing(bot); if (!canRun(use)) throw new Error(`这台电脑跑不了 ${modelName(use.model)}`); return withLimit(engine.ask(use, { agentDir: agentDir(), ...q }), 120e3, '两分钟没回'); },
  push: entry => linkPush({ type: 'room', entry }), changed: project => roomEvent({ type: 'room', project }),
  typing: (project, name, on) => { roomTyping(project, name, on); linkPush({ type: 'room-typing', project, name, on }); },
});
const withLimit = (p, ms, why) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(why)), ms); })]).finally(() => clearTimeout(t)); };
handle('room:list', (project, work) => ({ list: rooms.list(project, { work, n: 200 }), crew: roomCrew(project).map(({ id, name, post }) => ({ id, name, post })) }));
handle('room:say', (project, work, text, quiet) => rooms.post({ project, work: work || '', who: '你', kind: 'user', text, quiet }));
/** 改了要求、做完的步骤要不要重做：用户点了才算 */
handle('room:redo', (project, entryId, yes) => {
  const e = rooms.list(project, { n: 1000 }).find(x => x.id === entryId);
  if (!e?.redo || !e.work) throw new Error('这句话没有要重做的');
  if (yes) workOps.plan({ work: e.work, who: '你', op: 'redo', ids: e.redo.ids });
  rooms.post({ project, work: e.work, who: '你', kind: 'sys', re: e.id, root: e.root, text: yes ? `重做：${e.redo.names.join('、')}` : '不用重做', picked: true });
  if (yes) {   // 点了重做就从最早那一步派起，轮到用户自己的不派
    const s = steps.view(projects.find(dataDir(), e.work).work).steps.find(x => x.state === 'redo' && e.redo.ids.includes(x.id));
    if (s && s.who && s.who !== steps.ME) try { const r = sendStep(e.work, s.id); rooms.post({ project, work: e.work, who: r.name, kind: 'sys', root: e.root, text: `${r.name}开工了：${s.text}` }); } catch (error) { rooms.post({ project, work: e.work, who: '你', kind: 'sys', root: e.root, text: `「${s.text}」还没派出去：${error.message}` }); }
  }
  notifyChanged('');
  return true;
});
workOps.room = async ({ action, project, work, text, n, wait, who, kind }) => {
  const p = work ? projects.find(dataDir(), String(work)).project : projects.getProject(dataDir(), String(project || '')), show = l => l.map(e => `${new Date(e.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).slice(0, 5)} ${e.kind === 'user' ? '用户' : e.who}：${e.text}${e.did?.length ? `（${e.did.join('；')}）` : ''}`).join('\n');
  if (action === 'read') return show(rooms.list(p.id, { work: work && String(work), n: Math.max(1, Math.min(100, Number(n) || 20)) })) || '还没有人说过话';
  if (action !== 'say') throw new Error('action 只能是 read、say');
  const e = rooms.post({ project: p.id, work: work ? String(work) : '', who, kind, text });
  for (let i = 0; e.to && i < Math.min(50, Number(wait) || 0) * 2; i++) { await new Promise(r => setTimeout(r, 500)); const back = rooms.list(p.id, { n: 1000 }).filter(x => x.root === e.id && x.id !== e.id); if (back.length && !rooms.busy()) return show(back); }
  return e.to ? '说了，对方在回，过会儿用 read 看' : '说了';
};

// 谁在、在做什么（团队页、球、派活都用它）
const teamData = require('./teamdata');
const team = teamData.make({
  dataDir, store, place, canRun, active, jobQueue, syncOn, firstLineOf,
  chatting: id => !!chats.get(id)?.session.isStreaming,
  syncedAt: () => Date.parse(syncState.at) || 0,
  offDuty: bot => offDuty(bot),
});
// ---------------------------------------------------------------- 日历（src/calendar.js）
// 时间按人在的地方算，不按这台电脑的 Windows 时区。按公网 IP 问一次 ipwho.is，记在本机，之后不再自己问：
// 开着代理再问，问到的是代理那头的（12-25 试过，成了洛杉矶）。搬了地方，在设置里关一下再开就重新问；关着就用电脑的时区，也不联网。
const tzFile = () => path.join(app.getPath('userData'), 'place-offset.json');
const zoneOn = () => { const s = settings(); return (s.zone ?? s.weather) !== false; };   // weather：以前的「真实天气」，关过的照样算关
const savedZone = () => { const n = readJson(tzFile(), null)?.offset; return Number.isFinite(n) ? n : null; };
const placeOffset = () => (zoneOn() ? savedZone() : null) ?? -new Date().getTimezoneOffset() * 60;
async function askZone() {
  const g = await (await fetch('https://ipwho.is/?fields=success,timezone.offset', { signal: AbortSignal.timeout(8000) })).json();
  if (!g.success || !Number.isFinite(g.timezone?.offset)) throw new Error('没查到所在地的时区');
  fs.writeFileSync(tzFile(), JSON.stringify({ offset: g.timezone.offset }));
}
/** 只告诉日历页：发 changed 会让收件箱、项目、团队全重取一遍，要等两秒 */
const calChanged = () => send('', { type: 'calendar' });
/** 从没取到过所在地的时区：先等一下，不然钟点会按电脑的时区存错 */
store.setZone(() => { try { return placeOffset(); } catch { return null; } });   // 定时的几点按用户所在地
const zoneReady = async () => { if (zoneOn() && savedZone() === null) await askZone().catch(() => null); };
const calAct = async (a, who, isBot) => { await zoneReady(); const r = calendar.act(dataDir(), a || {}, { who, offset: placeOffset(), bot: isBot }); if ((a?.action || 'list') !== 'list') calChanged(); return r; };
handle('calendar:get', async (from, to) => {
  await zoneReady();
  const offset = placeOffset(), bots = store.list(dataDir()).filter(b => !b.paused).map(b => ({ name: b.name, tz: offset, schedules: store.schedules(b).filter(s => !s.off) }));
  return { ...calendar.view(dataDir(), { from, to, offset, bots }), zone: calendar.zone(offset), kinds: calendar.KINDS };
});
handle('calendar:save', async input => {
  await zoneReady();
  const r = calendar.save(dataDir(), input || {}, { who: '你', offset: placeOffset() }), e = r.entry;
  // 改了期：那件事里也留一笔，接手的 bot 翻事就能看到
  if (r.moved && e.work) try { projects.log(dataDir(), e.project, e.work, { who: '日历', kind: '备注', text: `用户在日历上把「${e.title}」从 ${[r.was.date, r.was.time].filter(Boolean).join(' ')} 改到 ${[e.date, e.time].filter(Boolean).join(' ')}（${calendar.zone(placeOffset())}）` }); } catch { /* 事删了：日历照改 */ }
  calChanged();
  return e.id;
});
handle('calendar:remove', id => { calendar.remove(dataDir(), id); calChanged(); return true; });
// ---------------------------------------------------------------- 代码仓库（src/repos.js）：名单在本机设置 repos: [{ path, auto }]
const repoList = () => (settings().repos || []).filter(r => r?.path);
const repoOf = p => { const r = repoList().find(x => repos.same(x.path, String(p || ''))); if (!r) throw new Error('名单里没有这个仓库'); return r; };
// 发版（src/shiprun.js）：在后台跑仓库自己的 ship 命令。发着的时候不自动提交，免得测的和推的不是同一份
const ships = shiprun.make({ env: () => require('./secretenv').clean(process.env), changed: () => send('', { type: 'repos' }), done: (dir, fail, text) => notifyUser(fail ? `${path.basename(dir)} 没发成` : `${path.basename(dir)} ${text}`, fail, () => goBig({ page: 'git' })) });
const repoAuto = repos.auto({ list: () => repoList().filter(r => r.auto && !ships.of(r.path).on).map(r => r.path), tell: (name, why) => notifyUser(`${name} 自动提交没成`, why), changed: () => send('', { type: 'repos' }) });
// 一个仓库一次只跑一样；自动那边撞上 index.lock 会自己让开
const gitTurns = new Map();
const repoTurn = async (p, fn) => { const k = path.resolve(p).toLowerCase(), wait = gitTurns.get(k) || Promise.resolve(), run = wait.catch(() => {}).then(fn); gitTurns.set(k, run); try { return await run; } finally { if (gitTurns.get(k) === run) gitTurns.delete(k); } };
const repoOps = {
  list: async () => { const all = repoList(), out = []; for (let i = 0; i < all.length; i += 4) out.push(...await Promise.all(all.slice(i, i + 4).map(async r => ({ ...await repos.status(r.path), auto: !!r.auto, ship: shiprun.canShip(r.path), shipping: ships.of(r.path), fail: r.auto ? repoAuto.error(r.path) : '' })))); return out; },
  add: async () => {
    const r = await dialog.showOpenDialog(win, { title: '选项目文件夹', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    // Mass 自己的数据目录有它自己的同步，不在这里管
    const have = repoList(), found = (await repos.find(r.filePaths[0])).filter(p => !have.some(x => repos.same(x.path, p)) && !repos.same(p, dataDir()));
    if (found.length) saveSettings({ ...settings(), repos: [...have, ...found.map(p => ({ path: p, auto: false }))] });
    return found.length;
  },
  drop: a => { const r = repoOf(a.path); saveSettings({ ...settings(), repos: repoList().filter(x => x !== r && !repos.same(x.path, r.path)) }); },
  auto: a => { const r = repoOf(a.path); saveSettings({ ...settings(), repos: repoList().map(x => (repos.same(x.path, r.path) ? { ...x, auto: !!a.on } : x)) }); },
  fetch: async () => { const bad = []; await Promise.all(repoList().map(r => repoTurn(r.path, () => repos.peek(r.path)).catch(() => bad.push(path.basename(r.path))))); return bad; },
  commit: a => { const r = repoOf(a.path); return repoTurn(r.path, async () => { const v = await repos.commit(r.path, { message: a.message, only: Array.isArray(a.only) ? a.only : null }); if (!v) throw new Error('没有要提交的'); return v.count; }); },
  push: a => { const r = repoOf(a.path); return repoTurn(r.path, () => repos.push(r.path)); },
  ship: a => ships.start(repoOf(a.path).path),
  unship: a => ships.stop(repoOf(a.path).path),
  pull: a => { const r = repoOf(a.path); return repoTurn(r.path, () => repos.pull(r.path)); },
  resolve: a => { const r = repoOf(a.path); return repoTurn(r.path, () => repos.resolve(r.path, a.side)); },
};
handle('repos', (op, a) => { if (!Object.hasOwn(repoOps, op)) throw new Error('没有这个操作'); return repoOps[op](a || {}); });

// ---------------------------------------------------------------- 发行部：激活码（src/steamkeys.js）、联系人（src/contacts.js）
/** 这台电脑排第几：第一台从库存头上取，第二台从尾巴取，没同步到一起时也不会发出同一个 */
const relSide = () => Math.max(0, [...new Set([device().id, ...place.latestPerName(dataDir()).map(d => d.id)])].sort().indexOf(device().id));
const relChanged = () => send('', { type: 'release' });
const relAct = (m, a, who) => { const r = m.act(dataDir(), a || {}, { who, side: relSide() }); if (!['list', 'find', 'check', 'get'].includes(a?.action || 'list')) relChanged(); return r; };
// 上传、反馈、翻译（12-23 从工作台搬来）。都只有用户能点，bot 没有这些工具
const uploads = upload.make({
  dataDir: () => dataDir(), device: () => device().id, local: () => path.join(app.getPath('userData'), 'uploads'), tool: n => plug.tool(n),
  script: (id, f) => path.join(dataDir(), 'plugins', id, f), changed: () => relChanged(),
});
const steamWeb = upload.steam({ key: () => { try { return fs.readFileSync(path.join(app.getPath('userData'), 'plugins', 'steam', 'publisher_key.txt'), 'utf8').trim(); } catch { return ''; } }, fetch: (u, o) => require('electron').net.fetch(u, o) });
const steamNums = steamstats.make({ dataDir: () => dataDir(), device: () => device().id, offset: () => placeOffset(), key: () => { try { return fs.readFileSync(path.join(app.getPath('userData'), 'plugins', 'steam', 'financial_key.txt'), 'utf8').trim(); } catch { return ''; } }, fetch: (u, o) => require('electron').net.fetch(u, o), changed: () => relChanged() });
const feedbacks = feedback.make({ root: () => path.join(app.getPath('userData'), 'feedback'), fetch: (u, o) => require('electron').net.fetch(u, o), changed: () => relChanged() });
const textHome = id => { if (!/^[\w-]{1,40}$/.test(id)) throw new Error('没有这个游戏'); return path.join(dataDir(), 'translate', id); };
const textRules = () => { try { return fs.readFileSync(path.join(dataDir(), 'plugins', 'translate', 'rules.md'), 'utf8'); } catch { return ''; } };
const logs = changelog.make({ dataDir: () => dataDir(), device: () => device().id, ask: askText, home: textHome, rules: id => translate.rulesOf(textRules, textHome(id)), changed: () => { relChanged(); send('', { type: 'plan' }); } });
const translator = translate.make({
  home: textHome,
  game: id => { const g = upload.config(dataDir()).apps.find(x => x.id === id); if (!g) throw new Error('没有这个游戏'); return { id, name: g.name, dir: g.dirs?.[device().id] || '', keys: g.textKeys || '' }; },
  shared: textRules,
  ask: askText, changed: () => relChanged(),
});
/** 翻译问的模型：OpenCode Go 的 DeepSeek，用设置里那把 key；忙的时候等一下再试两次 */
async function askText(system, user) {
  const key = readKey('ocgo'); if (!key) throw new Error('先在「AI」页填 OpenCode Go 的 key');
  for (let n = 0; ; n++) {
    const r = await require('electron').net.fetch('https://opencode.ai/zen/go/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(5 * 60e3), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'Mass/0.1', 'x-opencode-session': crypto.randomUUID() },
      body: JSON.stringify({ model: 'deepseek-v4.1-flash', temperature: 0.3, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
    if ((r.status === 429 || r.status >= 500) && n < 2) { await new Promise(d => setTimeout(d, 5000 * (n + 1))); continue; }
    if (!r.ok) throw new Error(r.status === 401 ? 'OpenCode Go 不认这把 key' : r.status === 429 ? 'OpenCode Go 太忙或额度用完了' : `OpenCode Go 回了 HTTP ${r.status}`);
    return (await r.json()).choices?.[0]?.message?.content || '';
  }
}
/** 反馈开成的事放哪：这个游戏自己的房间，没有就放发行部 */
const feedbackRoom = id => { const ps = projects.projects(dataDir()); return ps.find(p => p.scope === id && posts.roomOf(p).room !== 'publishing') || ps.find(p => posts.roomOf(p).room === 'publishing'); };
let uploadTimer = null;
const uploadWatch = () => { if (!uploadTimer) uploadTimer = setInterval(() => { try { if (uploads.collect().length) relChanged(); if (!uploads.waiting()) { clearInterval(uploadTimer); uploadTimer = null; relChanged(); } } catch (e) { console.error('上传结果没收到', e.message); } }, 5000); };
function shipOps() {
  const app2 = () => upload.config(dataDir()).apps;
  return {
    upload: () => { uploads.collect(); const c = upload.config(dataDir()); return { targets: upload.targets(dataDir(), device().id), apps: c.apps.map(x => ({ id: x.id, name: x.name })), account: c.account, publishSteamId: c.publishSteamId, job: uploads.job, waiting: uploads.waiting(), key: steamWeb.ready() }; },
    builds: a => steamWeb.list(upload.one(dataDir(), device().id, a.id).appId),
    'upload-save': a => upload.save(dataDir(), a, device().id),
    folder: async () => { const r = await dialog.showOpenDialog(win, { title: '选游戏文件夹', properties: ['openDirectory'] }); return r.canceled ? '' : r.filePaths[0] || ''; },
    'upload-go': async a => { const t = upload.one(dataDir(), device().id, a.id); if (t.store === 'Steam') { await uploads.steamWindow(a.id, false); uploadWatch(); } else uploads.itch(a.id, false).catch(e => { Object.assign(uploads.job, { id: a.id, busy: false, error: e.message, done: '' }); relChanged(); }); },
    'upload-login': async a => { const t = upload.one(dataDir(), device().id, a.id); if (t.store === 'Steam') await uploads.steamWindow(a.id, true); else uploads.itch(a.id, true).catch(e => { Object.assign(uploads.job, { id: a.id, busy: false, error: e.message, done: '' }); relChanged(); }); },
    'upload-stop': () => uploads.stop(),
    live: a => { const t = upload.one(dataDir(), device().id, a.id); return steamWeb.setLive({ appId: t.appId, build: String(a.build), branch: String(a.branch), confirm: `${t.appId}/${a.confirm}`, steamId: upload.config(dataDir()).publishSteamId }); },
    feedback: () => { const has = feedbacks.apps(), names = Object.fromEntries(app2().map(x => [x.id, x.name])), l = Object.values(feedbacks.last).sort((x, y) => y.at.localeCompare(x.at)); return { list: feedbacks.all().map(({ ip, ...r }) => r), names, last: l.find(x => !x.ok) || l[0] || null, apps: [...new Set([...has, ...Object.keys(names)])].map(id => { const c = feedbacks.config(id); return { id, name: names[id] || id, url: c.url, keySet: !!c.key }; }) }; },
    'feedback-save': a => feedbacks.setConfig(a.app, a),
    'feedback-pull': async () => { const l = await Promise.all(feedbacks.apps().map(x => feedbacks.pull(x))); return { count: l.reduce((n, x) => n + x.count, 0), text: l.find(x => !x.ok)?.text || (l.length ? '' : '先在「设置」里填中转地址') }; },
    'feedback-status': a => feedbacks.setStatus(a.app, a.id, a.status),
    'feedback-file': async a => { const f = feedbacks.fileOf(a.app, a.id, a.name), { shell } = require('electron'); if (/\.(png|jpe?g)$/i.test(f)) await shell.openPath(f); else shell.showItemInFolder(f); },   // 玩家发来的，除了图片都只在文件夹里指给用户看，不直接打开
    'feedback-task': a => {
      const r = feedbacks.get(a.app, a.id); if (r.taskId) throw new Error('这条已经开成一件事了');
      const room = feedbackRoom(a.app); if (!room) throw new Error('没有放它的项目');
      let files = '';
      if (r.files.length) { const to = path.join(inboxDir(), `玩家反馈 ${r.id}`); fs.mkdirSync(to, { recursive: true }); for (const f of r.files) fs.copyFileSync(feedbacks.fileOf(a.app, a.id, f.name), path.join(to, f.name)); files = `附件在 ${device().name} 的 ${to}：${r.files.map(f => f.name).join('、')}`; }
      const w = projects.start(dataDir(), room.id, { title: feedbacks.titleOf(r), by: '你', text: feedbacks.brief(r, files) });
      feedbacks.setTask(a.app, a.id, `mass:${room.id}/${w.id}`);
      return { room: room.name };
    },
    texts: a => { const games = app2().filter(x => x.dirs?.[device().id] && translate.book({ dir: x.dirs[device().id], keys: '' }, path.join(dataDir(), 'translate', x.id))).map(x => [x.id, x.name]), id = games.some(g => g[0] === a.app) ? a.app : (translator.job.busy && translator.job.app) || games[0]?.[0]; return { games, job: translator.job, ...(id ? translator.view(id) : { app: '', found: false, items: [], locales: [], keys: 0, texts: 0 }) }; },
    steam: () => steamNums.view(), 'steam-run': () => { steamNums.run().catch(() => {}); },
    changelog: a => logs.view(a), 'log-post': a => logs.post(a.app, a.version, a.locale),
    'log-label': a => logs.label(a.ids, a, '你'), 'log-release': a => logs.release(a.app, a.version, '你').id, 'log-undo': a => logs.undo(a.app, a.version), 'log-set': a => { logs.set(a.app, a.version, a); },
    'log-run': a => { const p = logs.run(a.app, a.version); p.catch(() => {}); return Promise.race([p, new Promise(d => setTimeout(d, 300))]).then(() => {}); }, 'log-stop': () => logs.stop(),
    'texts-run': a => { const p = translator.run(a.app); p.catch(() => {}); return Promise.race([p, new Promise(d => setTimeout(d, 300))]).then(() => {}); },
    'texts-stop': () => translator.stop(), 'texts-edit': a => translator.edit(a.app, a.key, a.locale, a.text), 'texts-ok': a => translator.approve(a.app, a.keys), 'texts-drop': a => translator.discard(a.app, a.keys),
  };
}
const relOps = {
  view: () => ({ ...steamkeys.view(dataDir()), editions: steamkeys.EDITIONS, colors: steamkeys.COLORS, sources: steamkeys.SOURCES, contacts: contacts.read(dataDir()).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))), contactKinds: contacts.KINDS, statuses: contacts.STATUSES, advice: advice.sorted(advice.read(dataDir())), ship: { feedback: feedbacks.all().filter(x => x.status === feedback.NEW).length, texts: upload.config(dataDir()).apps.reduce((n, x) => n + translator.count(x.id), 0), log: logs.count() }, today: calendar.local(Date.now(), placeOffset()).date }),
  advice: () => advice.sorted(advice.read(dataDir())),
  decide: a => {   // 点「做」就在发行部开一件事，派给谁由用户在那件事里点；改主意再点「做」不重复开
    const x = advice.read(dataDir()).find(y => y.id === a.id), room = projects.projects(dataDir()).find(p => posts.roomOf(p).room === 'publishing');
    let work = x?.work;
    if (x && a.status === '做' && !work && room) work = { project: room.id, id: projects.start(dataDir(), room.id, { title: x.title, by: '你', text: advice.brief({ ...x, reply: a.reply }) }).id };
    return advice.decide(dataDir(), a.id, { ...a, work });
  },
  give: a => steamkeys.give(dataDir(), a, { who: '你', side: relSide() }).id,
  import: a => steamkeys.add(dataDir(), a), mark: a => steamkeys.mark(dataDir(), a.code, a), back: a => steamkeys.back(dataDir(), a.id), codes: a => steamkeys.codesOf(dataDir(), a.id),
  save: async a => {   // 导出的存成文本文件，一行一个
    const g = steamkeys.view(dataDir()).gives.find(x => x.id === a.id), list = steamkeys.codesOf(dataDir(), a.id);
    const r = await dialog.showSaveDialog(win, { title: '存激活码', defaultPath: path.join(app.getPath('desktop'), `${g.gameName} ${g.edition} ${g.to} ${list.length}个.txt`.replace(/[\\/:*?"<>|]/g, '_')), filters: [{ name: '文本', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return 0;
    fs.writeFileSync(r.filePath, list.join('\r\n') + '\r\n');
    return list.length;
  },
  ...shipOps(),
  contact: a => contacts.save(dataDir(), a).id, log: a => { contacts.log(dataDir(), a.id, a); }, 'del-contact': a => contacts.remove(dataDir(), a.id),
};
handle('release', async (op, a) => {
  if (!Object.hasOwn(relOps, op)) throw new Error('没有这个操作');
  const r = await relOps[op](a || {});
  if (!['view', 'advice', 'codes', 'save', 'upload', 'builds', 'folder', 'feedback', 'feedback-file', 'texts', 'steam', 'steam-run', 'changelog', 'log-post'].includes(op)) relChanged();
  return r;
});

// ---------------------------------------------------------------- 「工具」页：工具箱、插件（src/toolbox.js）
const boxFetch = (u, o) => require('electron').net.fetch(u, o), boxChanged = () => send('', { type: 'toolbox' });
// 我们自己的插件（plugins.js）：代码在数据目录/plugins，环境装在这台的 userData/plugins
const plug = plugins.make({
  code: () => path.join(dataDir(), 'plugins'), home: () => path.join(app.getPath('userData'), 'plugins'), changed: () => boxChanged(),
  extra: () => { const ff = video.find(videoRoot()); return { tools: ff ? { ffmpeg: path.join(ff, 'ffmpeg.exe'), ffprobe: path.join(ff, 'ffprobe.exe') } : {} }; },   // ffmpeg 用设置里「剪视频」装的那份
});
const plugReady = () => { try { plug.prepare(); } catch (e) { console.error('插件没准备好', e.message); } };
const boxAct = async (a, who) => { const r = await toolbox.act(dataDir(), a || {}, { who, device: device().id, fetch: boxFetch, own: plug.one }); if (['add', 'edit'].includes(a?.action)) boxChanged(); return r; };
const boxOps = {
  view: () => ({
    items: toolbox.read(dataDir()).map(i => ({ ...i, off: toolbox.tucked(i), stale: toolbox.staleOf(i.repo), github: !!toolbox.githubOf(i.url) })), statuses: toolbox.STATUSES, kinds: toolbox.KINDS, groups: toolbox.GROUPS, uses: toolbox.USES,
    plugins: toolbox.plugins(dataDir()).map(p => ({ ...toolbox.placed(p, device().id, plug.one(p.id)), others: Object.keys(p.at || {}).filter(id => id !== device().id).map(id => place.latestPerName(dataDir()).find(d => d.id === id)?.name || '另一台') })),
  }),
  save: async a => { if (a.id) return { id: toolbox.edit(dataDir(), a.id, a).id }; const r = await toolbox.addFilled(dataDir(), a, { by: '你', fetch: boxFetch }); return { id: r.item.id, existed: r.existed, note: r.note }; },
  refresh: async a => { const i = toolbox.get(dataDir(), a.id); toolbox.edit(dataDir(), a.id, {}, { repo: await toolbox.fetchRepo(i.url, boxFetch) }); },
  remove: a => toolbox.remove(dataDir(), a.id),
  pick: async () => { const r = await dialog.showOpenDialog(win, { title: '选插件的文件夹', properties: ['openDirectory'] }); return r.canceled || !r.filePaths[0] ? null : toolbox.plugFrom(r.filePaths[0]); },
  plugin: a => ({ id: toolbox.savePlugin(dataDir(), a, device().id).id }), 'drop-plugin': a => toolbox.dropPlugin(dataDir(), a.id),
  install: a => { plug.install(String(a.id)).catch(e => { console.error('插件没装上', e.message); }); }, 'install-stop': a => plug.stop(String(a.id)),
  open: async a => {
    const { shell } = require('electron');
    if (a.plugin) { const p = toolbox.placed(toolbox.plugins(dataDir()).find(x => x.id === a.plugin) || {}, device().id, plug.one(String(a.plugin))); if (!p.here) throw new Error('这台电脑上没有这个文件夹'); const e = await shell.openPath(p.path); if (e) throw new Error(e); return; }
    const u = toolbox.get(dataDir(), a.id).url; if (/^https?:\/\//i.test(u)) await shell.openExternal(u);
  },
};
// ---------------------------------------------------------------- AI 名册（src/ais.js）
const netFetch = (u, o) => require('electron').net.fetch(u, o), aisChanged = () => toPages({ type: 'ais' });
/** 自己加的那几家变了：换给引擎，重拉列表。list：新来的那家，或 true = 都拉 */
async function applyOwn(list) {
  const own = ownAis();
  interns.setOwn(Object.fromEntries(own.filter(d => d.free).map(d => [d.id, d.name])));
  if (!engine?.setOwn) return;
  await engine.setOwn(own);
  if (list) await engine.refreshModels({ fetch: netFetch, ...(list === true ? {} : { force: true, only: list }) });
  registerDevice(); updateFeatures(); aisChanged(); tick();
}
function aiRoster() {
  const f = { codex: codexFeature(), claude: claudeFeature(), agy: agyFeature() }, c = colabView(), all = allModels(), use = duty.view(), here = store.list(dataDir());
  return ais.roster({
    own: ownAis(), mcps: outsideBook.items(), notes: ais.notes(dataDir()), plugins: plug.list().filter(p => p.ai.length).map(p => ({ id: p.id, name: p.name, what: p.what, ai: p.ai, ready: p.state === '好了' })),
    login: f, colab: { on: settings().colab === true, ready: !!colabCli() }, has: id => !!readKey(id), models: all, hidden: hiddenModels(all), sees: m => engine.canSee(m),
    quota: id => { const q = quotas[id], v = quotaView.view(q); return q ? { ...(v || { tiers: [] }), tight: quotaView.tightest(v), error: q.error || '' } : null; },
    off: id => duty.off(`${id}/`), bots: here.map(b => ({ name: b.name, model: b.model, fallback: readJson(path.join(b.dir, 'bot.json'), {}).fallback || '' })), devices: devices(), me: device().id,
  }).map(e => ({ ...e, fact: e.id === 'colab' && c.on ? [`今天花了 ${c.spent} 点`, c.balance === null ? '' : `余额 ${c.balance}`].filter(Boolean).join('，') : e.free && e.way !== 'note' && use[e.id] ? `今天 ${use[e.id].n || 0} 件` : '', ...(e.way === 'mcp' ? {} : { login: f[e.id]?.login || null, busy: !!f[e.id]?.busy, installed: f[e.id]?.installed, loggedIn: f[e.id]?.loggedIn, old: !!f[e.id]?.old }) }));
}
const aiOf = id => { const e = aiRoster().find(x => x.id === id); if (!e) throw new Error('名册里没有这一家了'); return e; };
const mcpOf = id => { const d = ownMcps().find(x => x.id === id); if (!d) throw new Error('名册里没有这一家了'); return d; };
/** 这个地址要不要登录：false 不用（直接连得上），true 能网页登录，null 只能填 key */
async function mcpLogin(url) {
  try { await mcpOut.probe({ url, key: '', fetch: netFetch }); return false; }
  catch (e) { if (e.status !== 401) throw e; return await require('./mcpauth').find({ url, says: e.says, fetch: netFetch }) ? true : null; }
}
const cleanKey = k => { const key = String(k || '').trim(); if (/[^\x21-\x7e]/.test(key)) throw new Error('key 里有空格或中文，重新贴一次'); return key; };
const aiOps = {
  view: () => ({ items: aiRoster(), can: ais.CAN, vendors: ais.vendors(engine.vendors?.() || {}), mcps: mcpOut.KNOWN }),
  /** 接一家外面的 MCP：连上了才存 */
  link: async a => {
    const k = mcpOut.KNOWN.find(x => x.id === a.from), url = mcpOut.address(k ? k.url : a.url), key = cleanKey(a.key);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了');
    if (ownMcps().some(d => d.url === url)) throw new Error('已经接过这一家了');
    // 能网页登录的都网页登录（12-27 用户）；没有网页登录的那几家才要 key
    let app = null;
    if (k?.app) {   // 不让程序自己登记的（Google）：用户建一个编号，接过一家的，别的几家接着用
      app = a.appId ? mcpOut.appOf(k.app, a.appId, a.appSecret) : ownMcps().find(d => d.app && mcpOut.KNOWN.find(x => x.url === d.url)?.app === k.app)?.app;
      if (!app) return { needApp: true };
    }
    const login = !key && (app || mcpOut.isGitHub(url) || k?.login || await mcpLogin(url));
    if (login === null) return { needKey: true };
    const n = login ? 0 : (await mcpOut.probe({ url, key, fetch: netFetch })).length, id = mcpOut.newId(url, ownIds().filter(x => savedKey(x) !== ais.GONE));
    const name = String(a.name || '').trim() || k?.name || new URL(url).host, here = /^http:/.test(url);
    setOwnKey(id, mcpOut.pack({ name: ownMcps().some(d => d.name === name) ? `${name} ${id.split('-').pop()}` : name, url, key, login: !!login, app, device: here ? device().id : '' }));
    if (!login) { await outsideBook.look(mcpOf(id)); return { id, tools: n }; }
    try { return { id, ...await aiOps.login({ id }) }; } catch (e) { await dropOwn(id); throw e; }
  },
  /** 网页登录：开了浏览器就返回，用户点完允许自己连上 */
  login: async a => {
    const d = mcpOf(String(a.id || '')), look = () => outsideBook.look(d);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了，登录信息没地方安全地存');
    if (!d.login) throw new Error('这一家用 key');
    if (mcpOut.isGitHub(d.url)) {
      if (ghToken() && !githubView().expired) return { tools: (await look()).length };
      gh.error = null; ghLogin.start().then(() => ghToken() && (registerDevice(), look())).catch(() => {}); return { waiting: true };
    }
    const says = await mcpOut.probe({ url: d.url, key: '', fetch: netFetch }).then(() => ({}), e => { if (e.status !== 401) throw e; return e.says; });
    const k = mcpOut.KNOWN.find(x => x.url === d.url), { done } = await outAuth.start(d, { says, scopes: k?.scopes, app: d.app && { ...d.app, ask: mcpOut.APPS[k?.app]?.ask } });
    done.then(() => { registerDevice(); return look(); }).catch(() => {});   // 马上登记，别台不用等下一次报到
    return { waiting: true };
  },
  /** 去那家建编号的页面 */
  appPage: async a => { const p = mcpOut.APPS[mcpOut.KNOWN.find(k => k.id === a.from)?.app]?.page; if (p) await require('electron').shell.openExternal(p); },
  /** 换编号：同一家的几个一起换，都要重新登录 */
  app: async a => {
    const d = mcpOf(String(a.id || '')), kind = mcpOut.KNOWN.find(k => k.url === d.url)?.app;
    if (!kind) throw new Error('这一家不用编号');
    const app = mcpOut.appOf(kind, a.appId, a.appSecret);
    for (const x of ownMcps().filter(x => mcpOut.KNOWN.find(k => k.url === x.url)?.app === kind)) { await outAuth.drop(x.id); setOwnKey(x.id, mcpOut.pack({ ...x, app })); }
    registerDevice(); return aiOps.login({ id: d.id });
  },
  cancel: a => { const d = mcpOf(String(a.id || '')); if (mcpOut.isGitHub(d.url)) ghLogin.cancel(); else outAuth.stop(d.id); },
  /** 登录页关掉了：再开一次 */
  page: async a => { const d = mcpOf(String(a.id || '')), u = mcpOut.isGitHub(d.url) ? github.DEVICE_PAGE : outAuth.page(d.id); if (u) await require('electron').shell.openExternal(u); },
  /** 让不让用这个工具 */
  tool: a => { mcpOf(a.id); for (const n of Array.isArray(a.name) ? a.name.slice(0, 500) : [a.name]) outsideBook.set(a.id, String(n || ''), a.on === true); },
  /** 加一家：先试连，通了才存 */
  add: async a => {
    const v = ais.vendors(engine.vendors?.() || {}).find(x => x.id === a.from), key = cleanKey(a.key);
    if (a.from && !v) throw new Error('没有这家');
    const at = v ? { base: v.base, here: v.local } : ais.cleanUrl(a.url);
    if (!key && !at.here) throw new Error('填 key');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('这台电脑上系统加密用不了');
    const got = await ais.probe({ base: at.base, key, api: v?.api, fetch: netFetch });
    const used = ownIds().filter(id => savedKey(id) !== ais.GONE), id = ais.newId(a.from, got.base, used);
    const name = String(a.name || '').trim() || v?.name || new URL(got.base).host;
    setOwnKey(id, ais.pack({ name: ownAis().some(d => d.name === name) ? `${name} ${id.split('-').pop()}` : name, base: got.base, api: got.api, key, from: a.from, free: a.free === true, device: at.here ? device().id : '' }));
    await applyOwn(got.n ? id : null);
    const n = aiOf(id).models.length;
    if (!n) { await dropOwn(id); throw new Error('连上了，但没有能聊天的模型'); }
    return { id, n };
  },
  key: async a => {
    const id = String(a.id || ''), key = cleanKey(a.key);
    if (mcpOut.OWN.test(id)) { const d = mcpOf(id); if (d.login) throw new Error('这一家用网页登录'); await mcpOut.probe({ url: d.url, key, fetch: netFetch }); setOwnKey(id, mcpOut.pack({ ...d, key })); await outsideBook.look(mcpOf(id)); return; }
    if (!ais.OWN.test(id)) return void await setAiKey(id, key);
    const d = ownAis().find(x => x.id === id);
    if (!d) throw new Error('名册里没有这一家了');
    await ais.probe({ base: d.base, key, api: d.api, fetch: netFetch });
    setOwnKey(id, ais.pack({ ...d, key }));
    await applyOwn();
  },
  drop: async a => {
    const e = aiOf(String(a.id || ''));
    if (e.way === 'note') return void ais.dropNote(dataDir(), e.id);
    if (e.way === 'mcp') { await outAuth.drop(e.id); await dropOwn(e.id); outsideBook.drop(e.id); return void registerDevice(); }
    if (e.way !== 'own') throw new Error('这家移不掉');
    const using = [...new Set([...e.bots, ...e.spare])];
    if (using.length) throw new Error(`${using.join('、')} 还在用，先换掉`);
    await dropOwn(e.id);
  },
  note: a => ({ id: ais.saveNote(dataDir(), a) }),
  open: async a => { const u = aiOf(String(a.id || '')).url; if (/^https?:\/\//i.test(u || '')) await require('electron').shell.openExternal(u); },
  /** 重新看一遍：登录的重新认，key 的重拉列表和额度 */
  refresh: async a => {
    const id = String(a.id || '');
    if (mcpOut.OWN.test(id)) return void await outsideBook.look(mcpOf(id));
    if (id === 'codex') registerDevice(); else if (id === 'claude') await engine.refreshClaude(); else if (id === 'agy') await engine.refreshAgy();
    else if (MODEL_KEYS.includes(id) || ais.OWN.test(id)) await engine.refreshModels({ fetch: netFetch, force: true, only: id });
    await refreshQuota(5e3); registerDevice();
  },
  /** 真问一句，看它回不回：最多等一分半 */
  try: async a => {
    const e = aiOf(String(a.id || '')), t = Date.now(), done = text => ({ text: String(text).trim().slice(0, 200), ms: Date.now() - t });
    if (e.way === 'mcp') return done(`连得上，${(await outsideBook.look(mcpOf(e.id))).length} 个工具`);
    if (e.id === 'minimax') return done(`${(await minimaxApi.voices()).length} 个音色能用`);
    if (e.id === 'monid') { await monidApi.whoami(); return done('认得这个 key'); }
    const model = e.models.includes(a.model) ? a.model : e.lit[0] || e.models[0];
    if (!model) throw new Error('没有能试的模型');
    const dir = path.join(app.getPath('userData'), 'try'); fs.mkdirSync(dir, { recursive: true });
    let timer;
    const text = await Promise.race([engine.ask({ id: 'try', name: '试一句', dir, model }, { agentDir: agentDir(), system: '用一句话回答，不超过二十个字。', prompt: '你是哪个模型？' }), new Promise((_, no) => { timer = setTimeout(() => no(new Error('一分半没回')), 90e3); })]).finally(() => clearTimeout(timer));
    if (!String(text || '').trim()) throw new Error('它没回话');
    return { ...done(text), model };
  },
};
/** 仓库里有加密的 key：留个空条同步过去，另一台也跟着没有；没有就直接删 */
async function dropOwn(id) {
  if (vault.providers(dataDir()).length) setOwnKey(id, ais.GONE); else saveKey(id, '');
  await applyOwn();
}
handle('ais', async (op, a) => {
  if (!Object.hasOwn(aiOps, op)) throw new Error('没有这个操作');
  const r = await aiOps[op](a || {});
  if (['login', 'cancel'].includes(op)) aisChanged();
  if (['key', 'drop', 'note', 'refresh', 'link'].includes(op)) { aisChanged(); runSync().catch(() => {}); }
  return r;
});

// 「待办」「页面」两页
const PLAN = {
  on: () => plans.on(),
  needs: () => todos.NEEDS.map(k => [k, plans.rows({ need: k }).length]).filter(x => x[1]),
  view: () => ({ rows: plans.rows({ status: 'all' }), projects: projects.projects(dataDir()).map(p => ({ id: p.id, name: p.name, off: !!p.off, ids: plans.idsOf(p), milestones: plans.idsOf(p).flatMap(pid => todos.milestones(dataDir(), pid)).map(m => ({ id: m.id, title: m.title, status: m.status, due: m.due || '' })) })), types: todos.TYPES }),
  item: a => {
    const { pid, item: w } = todos.need(dataDir(), a.id), look = id => { const f = todos.find(dataDir(), id); return f && plans.row(f.pid, f.item); };
    return { ...plans.row(pid, w), body: w.body || '', log: w.events.filter(e => e.kind !== '提出').slice(-200), total: w.events.length - 1, after: (w.after || []).map(look).filter(Boolean), pages: (w.pages || []).map(id => pages.find(dataDir(), id)).filter(Boolean).map(p => ({ id: p.id, title: p.title })), on: team.takers()(w), started: todos.started(w) };
  },
  search: async a => { const only = a.project && plans.idsOf(projects.getProject(dataDir(), a.project)); return todos.search(dataDir(), a.q, { only, limit: 60 }).map(h => plans.row(h.pid, h.item)); },
  add: a => todos.add(dataDir(), projects.getProject(dataDir(), a.project).id, a, '你').id,
  edit: a => { todos.edit(dataDir(), a.id, a, '你'); }, log: a => { todos.log(dataDir(), a.id, { text: a.text, status: a.status, who: '你' }); },
  pages: () => plans.pageRows({ archived: true }).map(({ links, ...p }) => p),
  page: a => { const p = pages.need(dataDir(), a.id); return { ...p, projectName: plans.nameOf(p.pid), other: pages.other(dataDir(), p) }; },
  find: async a => (await pages.search(dataDir(), a.q, { only: a.project && plans.idsOf(projects.getProject(dataDir(), a.project)), limit: 60 })).map(h => ({ id: h.page.id, near: h.near })),
  write: a => { const p = pages.write(dataDir(), a, a.project && projects.getProject(dataDir(), a.project).id); return { id: p.id, version: p.version }; },
};
handle('plan', async (op, a) => { const f = PLAN[op]; if (!f) throw new Error('没有这个操作'); const r = await f(a || {}); if (['add', 'edit', 'log', 'write'].includes(op)) send('', { type: 'plan' }); return r; });
// 「条目」页
handle('entry', async (op, a) => {
  if (op === 'art') {   // 仓库里的图，缩小了给窗口
    const file = entryBook.view.file(a); if (!file) return '';
    const img = nativeImage.createFromPath(file); return img.isEmpty() ? '' : thumbOf(img);
  }
  if (!Object.hasOwn(entryBook.view, op)) throw new Error('没有这个操作');
  return entryBook.view[op](a || {});
});
handle('toolbox', async (op, a) => {
  if (!Object.hasOwn(boxOps, op)) throw new Error('没有这个操作');
  const r = await boxOps[op](a || {});
  if (!['view', 'pick', 'open'].includes(op)) boxChanged();
  return r;
});

/** 到点弹一条通知；提醒过的记在本机 */
function ringCalendar() {
  const f = path.join(app.getPath('userData'), 'calendar-told.json'), told = new Set(readJson(f, []));
  const list = calendar.ringing(dataDir(), { offset: placeOffset(), told });
  if (!list.length) return;
  for (const e of list) { told.add(`${e.id}@${e.at}`); notifyUser(`${e.time} 到点了`, [e.title, e.platform, e.projectName].filter(Boolean).join(' · ')); }
  fs.writeFileSync(f, JSON.stringify([...told].slice(-300)));
}

handle('team:get', () => ({ ...team.view(nowData().open), modelIds: modelIds(), quota: Object.fromEntries(store.list(dataDir()).map(b => [b.id, quotaOf(b)])) }));
// 把一件没人在做的事拖给一个 bot。检查和开跑之间没有 await：连着拖两次，第二次查到的已经是「有人在做」
handle('team:assign', (botId, workId) => {
  const bot = store.get(dataDir(), String(botId));
  const found = team.check(workId);
  needPost(bot, found.project.id);
  const r = dispatchTask(bot, {
    task: teamData.taskFor(found), who: '你', via: null, first: found.work.title,
    title: firstLineOf(redact(found.work.title)).slice(0, 60),
    workFor: () => ({ project: found.project.id, id: found.work.id }),
  });
  return { id: r.id, status: r.status, device: bot.deviceName };
});
/** 用户在一件事里直接交代一句：那个 bot 没在做这件事，就拿这句话派一单 */
handle('task:tell', (botId, workId, text) => {
  const bot = store.get(dataDir(), String(botId)), found = projects.find(dataDir(), String(workId)), task = redact(String(text || '')).trim();
  if (!task) throw new Error('写一句要做什么');
  if (found.work.status === 'done') throw new Error('这件事已经完成了，先重开');
  needPost(bot, found.project.id);
  const r = dispatchTask(bot, { task: `「${found.work.title}」这件事，用户补了一句，照做。先看这件事最近的记录，知道做到哪了：\n${task}`, who: '你', via: null, first: task.slice(0, 500), title: firstLineOf(task).slice(0, 60), workFor: () => ({ project: found.project.id, id: found.work.id }) });
  return { id: r.id, name: bot.name };
});
handle('jobs:act', (id, action) => {
  if (action === 'abandon') jobQueue.abandon(id);
  else if (jobQueue.stopJob(id) === 'stopping') setTimeout(() => notifyChanged(''), jobQueue.times.abandonMs + 1000).unref?.();   // 到点了让「放弃等待」冒出来
  notifyChanged('');
  setImmediate(pollJobs);   // 撤回、放弃的当场算终态：该叫醒的叫醒
  return true;
});
handle('jobs:trace', id => jobQueue.trace(id));
handle('inbox:log', (id, runId) => simplify(engine.readMessages(store.getRun(store.get(dataDir(), id), runId).sessionFile)));
handle('inbox:seen', (id, runId) => seenRun(id, runId));
function seenRun(id, runId) {
  if (/^talk:/.test(String(runId))) { if (chatNews.seen(String(runId).slice(5))) notifyChanged(''); return true; }   // 对话里的回话看过了
  const ended = /^job:([a-z0-9]+):end$/.exec(String(runId));
  if (ended) { jobQueue.seeResult(ended[1]); notifyChanged(''); return true; }
  const bot = store.get(dataDir(), id);
  store.saveRun(bot, { ...store.getRun(bot, runId), seen: true });
  notifyChanged(id);
  return true;
}
handle('inbox:reply', (id, runId, answer) => replyRun(id, runId, answer));

const RESUME_TEXT = `Mass 重启过，你这件活做到一半被打断了，现在接着做。要求和前面一样。

先看清现状再动手：
- 写到一半的文件、停在半路的网页，先读一遍，看做到哪一步了。已经做好的不要重做。
- 发送、提交、发布、派活、付款、删除这类做过就收不回的，先查上次有没有生效；没生效才做，查不清就问，不要再做一次。
- 打断时正在跑的命令、正在等的同事，结果都没有了，还需要就重新来。`;

/** 重启时打断的这次能不能接着做。同事转来的不接：派活的那一方会重新找；连着断三次的不再接，免得一开机就崩 */
const RESUME_DAYS = 7;
function canResume(bot, run, n) {
  if (!run.sessionFile || run.delivery || n > 3 || jobQueue.owes(bot, run) || (!run.job && !run.back && (run.from || run.jobRoot || run.parent))) return false;
  try {
    if (Date.now() - fs.statSync(run.sessionFile).mtimeMs > RESUME_DAYS * 86400e3) return false;
    return !!run.tell || takeup.own(engine.readMessages(run.sessionFile), run).some(m => m.role === 'assistant');   // 还没开口就断的，没有可接的对话
  } catch { return false; }
}

/** 把重启打断的活接着跑：每个 bot 一次一件，分工能几件就几件。另一台派来的由 jobs.js 接（要回写那张单） */
function pumpResume() {
  for (const bot of store.list(dataDir())) {
    for (const run of store.runs(bot).filter(r => r.status === 'running' && r.resume?.pending && !r.job && r.device === device().id)) {
      if (run.off > Date.now()) continue;   // 在等额度
      if (active.has(bot.id)) break;
      if (running.has(run.id)) continue;
      const why = !bot.here ? `${bot.name} 改绑到别的电脑了` : !canRun(bot) ? `这台电脑跑不了 ${bot.model}` : '';
      if (why && Date.now() - run.resume.at < 5 * 60e3) continue;   // 刚开机，模型可能还没认出来
      if (why) { dropResume(bot, run, `Mass 重启打断了，没能接着做：${why}`); continue; }
      resumeRun(bot, run, { restart: true }).catch(e => console.error('接着做出错', run.id, e.message));
    }
  }
}
function dropResume(bot, run, text) {
  delete run.resume;
  Object.assign(run, { status: 'failed', text, seen: !!run.via, updatedAt: new Date().toISOString() });
  store.saveRun(bot, run);
  reportWork(bot, run, run.usage);
  notifyChanged(bot.id);
}

/** 答了问题之后接着那次运行跑。越界请求要放行的路径只取本机这条运行记录里那次申请的 access */
function resumeRun(bot, run, { text, allowFolder, restart }) {
  if (!run.sessionFile) throw new Error('这次运行没有记录，接不上');
  if (restart) return execRun(store.get(dataDir(), bot.id), run, run.tell || RESUME_TEXT, { fresh: false });
  let prompt = `用户回复：${text}`;
  if (run.grant) { prompt = settleGrant(run.grant, text, run); run.grant = run.access = null; }
  if (run.access) {   // 0.3.9 以前问的
    if (allowFolder) { store.allowFolder(dataDir(), bot.id, run.access); prompt = `用户允许了，${run.access} 已经加进你能用的文件夹，接着做。`; }
    else { run.denied = true; prompt = `用户没有允许用 ${run.access}（回复：${text}）。不要再碰它，也不要碰别的不在你文件夹里的路径，不要找同事去拿。只用你自己文件夹里的东西做；做不了就说明做到哪了、缺什么。`; }
    run.access = null;
  }
  Object.assign(run, { question: null, options: [] });
  return execRun(store.get(dataDir(), bot.id), run, prompt, { fresh: false });
}

// by：替用户回答的外面的 AI。它的话记它自己的名字，不算用户的，更不能放行稿件
function replyRun(id, runId, answer, dev = '', by = '') {
  const remote = /^job:([a-z0-9]+):(\d+)$/.exec(String(runId));   // 另一台上的 bot 问的：答案写进那张单，那台接着做
  if (remote) {
    jobQueue.answer(remote[1], answer, Number(remote[2]));
    notifyChanged('');
    return true;
  }
  if (/^chat:/.test(String(runId))) {   // 对话里那张卡片：等于在对话里回了这句
    if (chatNews.farAsk(id, runId)) return farChat.far(id, 'reply', { run: runId, answer }).then(v => { chatNews.drop(id); notifyChanged(id); return v; }, e => { if (/过去了/.test(e.message)) { chatNews.drop(id); notifyChanged(id); } throw e; });
    if (chatAsks.get(id)?.id !== runId) throw new Error('这一步已经过去了');
    if (!dev) chatNews.said(id);
    chatSay(id, answer).catch(e => send(id, { type: 'idle', error: e.message, messages: [] }));
    return true;
  }
  const bot = store.get(dataDir(), id);
  const run = store.getRun(bot, runId);
  if (run.job && run.status === 'ask') {   // 另一台派来的活，人就坐在这台前答
    jobQueue.answerHere(run, answer);
    return true;
  }
  // bot 正在跑别的、或已经改绑到别台：旧的权限问题点「不允许」就直接收掉（续跑不了）；平常的「不允许」照样让它绕开接着做
  if ((active.has(id) || !bot.here) && run.status === 'ask' && run.access && answer !== '允许这个文件夹' && !perm.verdict(answer, run.grant)) {
    Object.assign(run, { status: 'done', text: '没允许，已收掉', question: null, options: [], access: null, grant: null, denied: true, seen: true, updatedAt: new Date().toISOString() });
    jobQueue.settle(bot, run, false);   // 它派到别台的还没送到它手里：改记 remote，照样等着叫醒
    store.saveRun(bot, run);
    if (run.work) logWork(run.work, { who: '你', kind: '答', text: answer, ref: { run: run.id, bot: bot.name } }, run.status === 'remote' ? jobQueue.waitingFor(run.work.id) || bot.name : '');
    notifyChanged(bot.id);
    setImmediate(pumpJobs);
    return true;
  }
  if (active.has(id)) throw new Error('这个 bot 正在跑别的，等它跑完');
  if (run.sessionFile && takeup.holder(store.runs(bot), run, run.id)) throw new Error('这段会话后来又接了一件活，正在做，等它做完');
  needRun(bot, true);
  if (!run.sessionFile) throw new Error('这次运行没有记录，接不上');
  let prompt = `${by || '用户'}回复：${answer}`;
  const permAsk = !!run.access;
  if (run.grant) { prompt = settleGrant(run.grant, answer, run); run.grant = run.access = null; }
  if (run.access) {   // 0.3.9 以前问的
    if (answer === '允许这个文件夹') { store.allowFolder(dataDir(), id, run.access); prompt = `用户允许了，${run.access} 已经加进你能用的文件夹，接着做。`; }
    else { run.denied = true; prompt = `用户没有允许用 ${run.access}（回复：${answer}）。不要再碰它，也不要碰别的不在你文件夹里的路径，不要找同事去拿。只用你自己文件夹里的东西做；做不了就说明做到哪了、缺什么。`; }
    run.access = null;
  }
  if (run.work) {
    // 回答的是 bot 的提问（不是权限问题）时顺带记放行：Mass 自己算，不靠 bot
    let approval = {};
    if (run.status === 'ask' && !permAsk && !by) { try { approval = projects.approvalRef(projects.find(dataDir(), run.work.id).work, answer, /^do-(?!text)/.test(bot.id) ? bot.name : ''); } catch { /* 找不到事就不记 */ } }
    logWork(run.work, { who: by || '你', kind: '答', text: answer, ref: { run: run.id, bot: bot.name, ...approval } }, bot.name);
  }
  if (run.work) try { const more = steps.changedSince(projects.find(dataDir(), run.work.id).work, run.updatedAt); if (more.length) prompt += `\n\n你停下来的这会儿要求变了，照新的做：\n${more.map(l => `- ${l}`).join('\n')}`; } catch { /* 找不到事就算了 */ }
  prompt = jobQueue.withReply(bot, run, prompt);   // 派到别台、已经交回的结果随回复一起送
  execRun(store.get(dataDir(), id), run, prompt, { fresh: false });
  return true;
}

// ---------------------------------------------------------------- 派活接口（MCP）
// 别的 agent（Claude Code 等）给 bot 派活：就是收件箱里的一次运行，结果和问题照常进收件箱。
// 口令和端口只存这台电脑（userData/mcp.json），不进同步仓库。开发版用下一个端口，免得和装好的撞。
let mcpServer = null;
const mcpState = { error: null };

function mcpConfig() {
  const file = path.join(app.getPath('userData'), 'mcp.json');
  let c = readJson(file, null);
  if (!c?.token) {
    c = { port: 47821 + (app.isPackaged ? 0 : 1), token: crypto.randomBytes(24).toString('base64url') };
    fs.writeFileSync(file, JSON.stringify(c, null, 2));
  }
  return c;
}

function findRun(runId) {
  for (const bot of store.list(dataDir())) {
    const run = store.runs(bot).find(r => r.id === String(runId));
    if (run) return { bot, run };
  }
  throw new Error(`没有这件活：${runId}`);
}

/** 转到另一台做了的：之后问的、停的、补话的都找那张单 */
const movedTo = id => { try { return findRun(id).run.moved || id; } catch { return id; } };
function childRun(c) {
  try { const bot = store.get(dataDir(), c.bot); return { bot, run: store.getRun(bot, c.run) }; } catch { return null; }
}
// 一段话第一行有实质文字的：去掉标题 #、引用 >、列表 - 和 **；只剩一个「：」结尾的短标签（≤10 字）就把下一行接上
function firstLineOf(t) {
  const lines = String(t || '').split('\n')
    .map(l => l.trim().replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+)+/, '').replace(/(?<!\*)\*\*(?!\*)/g, '').trim())   // 三个星号是脱敏留下的，不去
    .filter(l => l && !/^[-*_=~\s]+$/.test(l));
  const first = lines[0] || '';
  return lines.length > 1 && [...first].length <= 10 && /[：:]$/.test(first) ? first + lines[1] : first;
}
function conclusionOf(run) {
  if (run.status === 'ask') return `问你：${firstLineOf(run.question)}`;
  if (run.status === 'failed') return `出错：${firstLineOf(run.text)}`;
  return firstLineOf(run.text);
}

// 过程时间线：从会话文件里的工具调用整理成一步一行；找同事那步带上同事自己的步骤
const baseName = p => String(p || '').trim().replace(/^(add|update|delete) /, '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const clip = (t, n = 80) => { t = firstLineOf(t); return t.length > n ? t.slice(0, n) + '…' : t; };
function stepText(name, a = {}) {
  const n = String(name).toLowerCase();
  const file = a.path ?? a.file_path ?? a.notebook_path;
  if (n === 'recall') return `查大脑：${clip(a.query)}`;
  if (n === 'read') return `读了 ${baseName(file)}`;
  if (n === 'edit' || n === 'notebookedit') return `改了 ${baseName(file)}`;
  if (n === 'write') return `写了 ${baseName(file)}`;
  if (n === 'bash' || n === 'shell' || n === 'powershell') return `跑了命令 ${clip(a.command, 70)}`;
  if (n === 'grep' || n === 'glob' || n === 'find') return `搜了 ${clip(a.pattern ?? a.query ?? a.path, 60)}`;
  if (n === 'ask_user') return `问你：${clip(a.question)}`;
  if (n === 'web_search' || n === 'websearch') return `上网查：${clip(a.query)}`;
  if (n === 'webfetch') return `上网看了 ${clip(a.url, 70)}`;
  if (n === 'brain_propose') return `交给大脑：${clip(a.title)}`;
  if (n === 'device_note') return `记了电脑的事：${clip(a.text)}`;
  if (n === 'schedule_add') return `${a.watch ? '开始盯' : '加了定时'}：${clip(a.name)}`;
  if (n === 'schedule_change') return { try: '试一次定时的活', off: '停了一条定时', on: '接着跑一条定时' }[a.op] || '改了一条定时';
  if (n === 'skill_save') return `存技能：${clip(a.name)}`;
  if (n === 'schedule_remove') return '删了一个定时';
  if (n === 'schedule_list') return '看了定时列表';
  if (n === 'calendar') return a.action === 'add' ? `排进日历：${clip(a.title)}` : a.action === 'edit' ? '改了日历' : a.action === 'remove' ? '删了日历上一条' : '看了日历';
  if (n === 'steam_keys') return a.action === 'give' ? `取了激活码：给 ${clip(a.to)}` : a.action === 'mark' ? '记了激活码的情况' : a.action === 'back' ? '退回了激活码' : '看了激活码库存';
  if (n === 'toolbox') return a.action === 'add' ? `工具箱记了：${clip(a.name || a.url)}` : a.action === 'edit' ? '改了工具箱' : a.action === 'get' ? '看了工具箱里的一样东西' : `翻了工具箱：${clip(a.q)}`;
  if (n === 'todo') return a.action === 'add' ? `记了待办：${clip(a.title)}` : a.action === 'log' ? `待办记了一笔：${clip(a.text)}` : a.action === 'edit' ? '改了一条待办' : a.action === 'get' ? '看了一条待办' : a.action === 'milestones' || a.action === 'milestone' ? '看了里程碑' : a.q ? `搜待办：${clip(a.q)}` : '看了待办';
  if (n === 'page') return a.action === 'write' ? `写了页面${a.title ? `：${clip(a.title)}` : ''}` : a.action === 'read' ? `看了页面${a.title ? `：${clip(a.title)}` : ''}` : a.q ? `搜页面：${clip(a.q)}` : '看了页面目录';
  if (n === 'send_file') return `传文件到另一台：${clip(path.basename(String(a.file || '')))}`;
  if (n === 'changelog') return a.action === 'release' ? `发版${a.version ? ` ${a.version}` : ''}` : a.action === 'set' ? '改了更新日志' : a.action === 'texts' || a.action === 'translate' ? '补更新日志的译文' : '看了更新日志';
  if (n === 'steam_stats') return '看了 Steam 上的数';
  if (n === 'release_advice') return a.action === 'add' ? `提了发行建议：${clip(a.title)}` : a.action === 'edit' ? '改了一条发行建议' : a.action === 'drop' ? '撤了一条发行建议' : '看了发行建议';
  if (n === 'contacts') return a.action === 'add' ? `加了联系人：${clip(a.name)}` : a.action === 'log' ? '记了一次联系' : a.action === 'edit' ? '改了联系人' : '看了联系人';
  if (n === 'work_start') return `开了事：${clip(a.title)}`;
  if (n === 'work_brief') return '改了要求';
  if (n === 'work_plan') return '排了步骤';
  if (n === 'room') return a.action === 'say' ? `在聊天室说：${clip(a.text)}` : '看了聊天室';
  if (n === 'work_log') return `记了${a.kind || '一条'}：${clip(a.text)}`;
  if (n === 'work_done') return `标了完成：${clip(a.text)}`;
  if (n === 'work_rename') return `改了事的标题：${clip(a.title)}`;
  if (n === 'works' || n === 'work' || n === 'projects') return `看了${n === 'projects' ? '项目' : '事'}`;
  return `用了 ${name} ${clip(briefArgs(a), 60)}`.trim();
}

function traceRun(bot, run, level = 0) {
  const steps = [];
  const used = new Set();
  const clean = redactMod.make();
  let task = '';
  for (const m of takeup.own(engine.readMessages(run.sessionFile), run, store.runs(bot))) {
    if (m.role === 'user' && task) for (const [, who, said] of textOf(m.content).matchAll(/（插话 [a-z0-9]+）(.{1,40}?)在你干活的时候补了一句。[^\n]*\n([^\n]*)/g)) steps.push({ who, text: `插话：${clip(said)}` });
    if (m.role === 'user' && !task) { task = firstLineOf(textOf(m.content).replace(/^同事「[^」]*」请你帮忙：\s*/, '')); continue; }
    if (m.role !== 'assistant') continue;
    for (const c of m.content || []) {
      if (c.type !== 'toolCall') continue;
      const a = clean(c.arguments || {});   // 下面每一步都会截短：key 要在截之前遮掉
      const who = bot.name;
      if (String(c.name).toLowerCase() === 'toolsearch') continue;   // 加载工具说明，不是干活
      if (String(c.name) !== 'ask_bot') { steps.push({ who, text: stepText(c.name, a) }); continue; }
      const target = String(a.bot || '').trim();
      const i = (run.children || []).findIndex((k, j) => !used.has(j) && (childRun(k)?.bot.name || k.name) === target);
      const kid = i >= 0 && level < 3 ? childRun(run.children[i]) : null;
      if (i >= 0) used.add(i);
      const said = clip(a.task ?? a.message ?? a.prompt);   // 和 tools.mjs 里认的字段一致
      const step = { who, text: `找了 ${target}：${said}` };
      if (kid) { const sub = traceRun(kid.bot, kid.run, level + 1); step.child = { who: kid.bot.name, task: said,steps: sub.steps, result: conclusionOf(kid.run) || (kid.run.status === 'running' ? '' : kid.run.status) }; }
      steps.push(step);
    }
  }
  return { task, steps };
}
handle('inbox:trace', (id, runId) => {
  const bot = store.get(dataDir(), id), run = store.getRun(bot, runId);
  const t = traceRun(bot, run);
  return { origin: run.via || run.from || (run.scheduleId ? '定时' : ''), task: t.task, steps: t.steps.slice(0, 120), text: run.status === 'done' ? String(run.text || '') : '' };
});

function runView(bot, run) {
  const v = { id: run.id, bot: bot.name, title: run.title, status: run.status, ...(run.resumes ? { resumes: run.resumes } : {}), startedAt: run.startedAt, updatedAt: run.updatedAt };
  if (run.status === 'ask') Object.assign(v, { question: run.question, options: run.options, needsUser: !!run.access });
  else if (run.status === 'done' || run.status === 'failed' || run.status === 'remote') v.text = run.text;
  if (run.status === 'running' && run.off > Date.now()) v.note = `额度用完了，在等恢复，大约 ${clock(run.off)} 接着做`;
  if (run.usage) v.usage = run.usage;
  if (run.children?.length) v.children = run.children.map(c => {
    const kid = childRun(c);
    return { bot: kid?.bot.name || c.name || c.bot, status: kid?.run.status || '未知', conclusion: kid ? conclusionOf(kid.run) : '' };
  });
  const session = live.get(run.id);
  if (session) {
    v.steps = simplify(session.messages).filter(m => m.kind === 'tool').slice(-6).map(t => `${t.name} ${t.args}`.slice(0, 160));
    const said = lastAssistantText(session.messages);
    if (said) v.lastSaid = said.slice(-600);
  }
  return v;
}

// 派活挂到哪件事：给了 work 就挂上；只给 project 就在那个项目里新开一件；都没给就按 bot 的工作目录和任务文字找项目，找到才新开
function attachWork({ project, work, task, bot, who, title }) {
  const d = dataDir();
  if (interns.isIntern(bot)) return bot.post ? { project: bot.post.project, id: projects.start(d, bot.post.project, { title: projects.autoTitle(title) || title, by: who, text: task }).id } : null;   // 实习生的活记在「零活」
  if (work) { const f = projects.find(d, String(work)); return { project: f.project.id, id: f.work.id }; }
  const pro = posts.isPro(bot.post?.room), own = bot.post?.project ? projects.getProject(d, bot.post.project) : null;   // 写稿的、发行的没说哪个项目：算厂牌、发行自己的事
  let p = project ? projects.getProject(d, project) : projects.match(d, { text: task, dir: bot.workdir !== bot.dir ? bot.workdir : '' }) || own;
  if (!project && p && own && bot.post.room === 'publishing' && posts.roomOf(p).room === 'editorial') p = own;   // 发行的活别混进稿件
  if (!p && pro) throw new Error(`「${bot.name}」哪个项目的活都接，但要写明是哪个：带上 project 或 work`);
  if (!p) return null;
  if (!bot.hand) needRepo(bot, p.id);   // 分工会排队，不用拦
  return { project: p.id, id: projects.start(d, p.id, { title: projects.autoTitle(title) || title, by: who, text: task }).id };
}

/** 停正在跑的一方：一次运行（running 里那条）或一段聊天（owner + 它的会话），连它找的同事和派到别台的单 */
async function stopLive(who, session) {
  if (who.run) jobQueue.stopOwed(who.bot, who.run);   // 不等它这一轮收尾：派到别台的先停。聊天派不了别台
  await delegation.stop(who, session);
}

/** 停一件活（运行编号或单号）。MCP 的 task_stop 和界面上的「停」都走这里 */
async function stopTask(id) {
  id = movedTo(id);
  if (jobQueue.view(id)) {   // 派到别台的：没领的当场撤回，领了的发停、等那台回话
    const r = jobQueue.stopJob(String(id));
    notifyChanged('');
    setImmediate(pollJobs);
    return { id: String(id), status: r };
  }
  const { bot, run } = findRun(id);
  const entry = running.get(run.id);   // 会话还在打开、没进 live 的也停得到
  if (!entry && run.line) {   // 排着还没开
    delete run.line;
    store.saveRun(bot, Object.assign(run, { status: 'failed', text: '被停下了', seen: true, updatedAt: new Date().toISOString() }));
    reportWork(bot, run, run.usage); notifyChanged(bot.id);
    return { id: run.id, status: 'stopped' };
  }
  if (!entry && run.resume?.pending && !run.job) {   // 重启打断了、还没接上
    dropResume(bot, run, '被停下了');
    return { id: run.id, status: 'stopped' };
  }
  if (!entry && (run.status === 'ask' || run.resume?.pending) && run.job) {   // 另一台派来的、停在问题上的，或重启后还没接上的
    await jobQueue.stopHere(run);
    return { id: run.id, status: 'stopped' };
  }
  if (!entry && (run.status === 'remote' || run.status === 'ask')) {   // 在等另一台交回，或停在问题上：不再叫醒，派出去没做完的一起停
    jobQueue.stopWaiting(bot, run);
    reportWork(bot, run, run.usage);
    notifyChanged(bot.id);
    setImmediate(pollJobs);
    return { id: run.id, status: 'failed' };
  }
  if (!entry) throw new Error(`这件活没在跑（${run.status}）`);
  await stopLive(entry);
  return { id: run.id, status: 'stopping' };
}
handle('task:stop', id => stopTask(String(id)));

/** 给正在跑的活补一句话（运行编号或单号）。界面上的「插话」和 MCP 的 task_reply 都走这里；who 空着 = 用户自己 */
const outsider = who => (who && who !== '你' ? String(who) : '外面的 AI');   // 从 MCP 进来的回答：名字不能是「你」
async function sayTask(id, text, who) {
  id = movedTo(id);
  if (jobQueue.view(id)) {
    jobQueue.say(String(id), text, who);
    notifyChanged('');
    setImmediate(pollJobs);
    return { id: String(id), status: 'said', note: '写进那张单了，那台在 bot 下一步之前送到；task_status 的 says 里能看到收到没有' };
  }
  const { bot, run } = findRun(id);
  if (run.line) {   // 排着还没开：开的时候一起带上
    run.line += `\n\n${who || '用户'}后来又补了一句：${String(text).trim()}`;
    store.saveRun(bot, run);
    return { id: run.id, status: 'said', note: '还排着，开的时候一起带上' };
  }
  if (run.off && run.tell && run.resume?.pending) {   // 在等额度：到点接着做的时候一起带上
    run.tell += `\n\n${who || '用户'}后来又补了一句：${String(text).trim()}`;
    store.saveRun(bot, run);
    return { id: run.id, status: 'said', note: `在等额度恢复，大约 ${clock(run.off)} 接着做的时候一起带上` };
  }
  if (run.status !== 'running') throw new Error(`这件活没在跑（${run.status}），插不了话`);
  const s = await delegation.say(run.id, { text, who });
  if (run.work && who !== '要求') logWork(run.work, { who: who || '你', kind: '备注', text: `插话：${s.text}`, ref: { run: run.id, bot: bot.name } }, bot.name);
  notifyChanged(bot.id);
  return { id: run.id, status: 'said', note: '在它下一步之前送到' };
}
handle('task:say', (id, text) => sayTask(String(id), String(text || ''), ''));

// ---------------------------------------------------------------- 分工（src/hands.js）：挑哪台、哪个 AI，排队，做完叫助理
/** 这件事上一次派出去是在哪台做的；看不出来是空的 */
function lastPlace(at) {
  try {
    const e = projects.find(dataDir(), at.id).work.events.findLast(x => x.kind === '派活' && (x.ref?.job || x.ref?.run)); if (!e) return '';
    if (e.ref.job) return jobs.read(dataDir(), e.ref.job)?.to?.device || '';
    const others = devices().filter(d => d.id !== device().id);
    return runIndex()(String(e.ref.run)) ? device().id : others.length === 1 ? others[0].id : '';   // 运行记录不同步：这里没有就是另一台的
  } catch { return ''; }
}
/** 能接分工的电脑，本机在最前；没开同步就只有本机 */
function handDevices() {
  const me = device().id, sync = syncOn();
  const list = devices().filter(x => x.id !== me && sync).map(x => ({ id: x.id, name: x.name, on: x.jobs >= 4 && Date.now() - Date.parse(x.lastSeen || 0) < 30 * 60e3, up: x.jobs >= 4, seen: x.lastSeen ? clock(x.lastSeen) : '', models: x.models || [] }));
  return [{ id: me, name: device().name, on: true, up: true, models: engine.runnableModels() }, ...list];
}
const handOn = (bot, d) => { const at = place.of(dataDir(), bot.id); return hands.reach({ bot, me: device().id, d, only: at.everywhere ? '' : at.device, onlyName: at.name, spent: m => !!emptyOf({ ...bot, model: m }) || !!spentTill(m, d.id), nameOf: modelName }); };
/** task_send 的 device：点名在这台做。做不了就说为什么，不换电脑 */
function placeOn(bot, want) {
  const all = handDevices(), d = hands.pickDevice(all, want), me = device().id;
  if (!bot.hand) {
    const at = place.of(dataDir(), bot.id), on = at.everywhere ? me : at.device;
    if (on !== d.id) throw new Error(`「${bot.name}」在 ${at.everywhere ? device().name : at.name} 上做，不能派到 ${d.name}。能挑电脑的只有分工：${handBots().map(b => b.name).join('、')}`);
    return null;
  }
  const { why, model, note } = handOn(bot, d), can = why && placeHand(bot, null); if (why) throw new Error(`${why}。没有派出去${can && !can.tight && can.device !== d.id ? `；不写 device 会到 ${can.name} 用 ${modelName(can.model)} 做` : ''}`);
  return { device: d.id, name: d.name, here: d.id === me, model, note };
}
/** 这一件在哪台做、用哪个：{ device, name, here, model }；哪台都跑不了是 null */
function placeHand(bot, at) {
  const d = dataDir(), me = device().id, list = handDevices(), at0 = place.of(d, bot.id);
  const p = at && projects.projects(d).find(x => x.id === at.project || x.aliases?.includes(at.project)), has = p && posts.isPro(bot.post?.room) && (id => projects.dirsOn(d, p, id).length > 0), need = has && list.some(x => has(x.id));
  const on = { bot, me, devices: list, only: at0.everywhere ? '' : at0.device, has: need ? has : null, last: at && (need || mediaProject(at.project)) ? lastPlace(at) : '' }, empty = m => !!emptyOf({ ...bot, model: m });   // 素材、没提交的改动都留在上次做的那台
  const go = hands.where({ ...on, spent: (m, id) => empty(m) || !!spentTill(m, id) }); if (go) return go;
  const hard = hands.where({ ...on, spent: empty }); return hard && { ...hard, tight: true };   // 都说用完了：还是派给它，由它说几点恢复，或者等到点
}
const takeup = require('./takeup');
/** 接这台上的那次运行（takeup.js）：返回要写进新运行记录的几样，接不上就 throw */
const takeUp = (bot, run, id, project) => takeup.take({ bot: atRun(bot, run), run, id, runs: store.runs(bot), models: engine.runnableModels(), project, readMessages: engine.readMessages, owes: jobQueue.owes(bot, run) });
/** task_send 的 resume：那次在哪台、挂在哪件事上、怎么接。project(work) 给出这次挂在哪个项目 */
function findPrev(bot, id, projectOf) {
  id = movedTo(id);
  const far = jobQueue.prev(id), hit = far && !far.run ? null : far ? { bot: far.bot, run: far.run } : findRun(id), who = far ? far.job.to : { bot: hit.bot.id, name: hit.bot.name };
  if (who.bot !== bot.id) throw new Error(`那次是「${who.name}」做的，接着做也要派给它`);
  const at = place.of(dataDir(), bot.id), on = far ? far.job.to.device : device().id, name = devices().find(d => d.id === on)?.name || on;
  if (!at.everywhere && at.device !== on) throw new Error(`那次在 ${name} 上做，「${bot.name}」现在固定在 ${at.name}，接不上`);
  const work = far ? far.job.work : hit.run.work || null, project = projectOf(work);
  if (hit) { const got = takeUp(bot, hit.run, String(id), project); return { work, got, go: { device: on, name, here: true, model: got.model } }; }
  if (project && project !== work.project) throw new Error('那次是另一个项目的活，换了项目接不上。要做就不带 resume 重新派，把前面的情况写进任务');
  return { work, id: far.job.id, go: { device: on, name, here: false, model: far.model } };
}
/** 分工接的活。做不下、或者同一个项目的代码正有人动，就排着 */
function dispatchHand(bot, { task, raw = '', who, via, first, title, workFor, step, back = '', said = '', prev = null, goto = null }) {
  needWorking(bot);
  const fixed = place.of(dataDir(), bot.id), cant = () => new Error(`${fixed.everywhere ? '哪台电脑都' : `「${bot.name}」固定在 ${fixed.name}，那台`}跑不了 ${modelName(bot.model)}，给「${bot.name}」换一个 AI`);
  if (!prev && !goto && !placeHand(bot, null)) throw cant();
  const at = workFor();
  needPost(bot, at?.project);
  const go = prev?.go || goto || placeHand(bot, at), plan = at ? noteFor(at, bot.name, step) : { note: '', step: '' }, text = plan.note ? `${task}\n\n${plan.note}` : task;
  if (!go) throw cant();
  const out = { bot: bot.name, work: at?.id, model: go.model, device: go.name, here: go.here, ...(go.note ? { note: go.note } : {}) };
  if (!go.here) {
    if (!at) throw new Error(`「${bot.name}」这次要到 ${go.name} 上做，写明是哪个项目（project），结果才有地方交回`);
    const { job } = jobQueue.dispatch({ target: bot, goto: go, from: { bot: '', name: who, run: '' }, depth: back ? 1 : 0, via, back, said, resumes: prev?.id, prep: () => ({ work: at, task: raw ? text.replace(task, () => `${title}\n\n${raw}`) : text, step: plan.step, first }) });
    notifyChanged('');
    return { id: job.id, status: 'queued', ...out };
  }
  const run = { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), ...(via ? { via } : {}), ...(back ? { from: who, back, depth: 1 } : {}), ...(said ? { said } : {}), scheduleId: null, title, startedAt: new Date().toISOString(), sessionFile: null, seen: false, ...(at ? { work: at } : {}), ...prev?.got };
  if (at) logWork(at, { who, kind: '派活', text: first + jobs.afterText(run.resumes), ref: { run: run.id, bot: bot.name, ...(run.resumes ? { resumes: run.resumes } : {}), ...(plan.step ? { step: plan.step } : {}) } }, bot.name);
  if (!active.has(bot.id) && !repoBusy(bot, at?.project)) { execRun(bot, run, text, { fresh: !run.resumes }).catch(e => console.error('派活失败', e.message)); return { id: run.id, status: 'running', ...out }; }
  store.saveRun(bot, Object.assign(run, { status: 'waiting', line: text, seen: true, device: device().id, updatedAt: run.startedAt }));
  notifyChanged(bot.id);
  return { id: run.id, status: 'waiting', ...out };
}
/** 排着的：空出来了就开，先排的先开 */
function pumpLine() {
  if (leaving) return;
  for (const bot of handBots()) for (const run of store.runs(bot).filter(r => r.line && r.status === 'waiting' && r.device === device().id).sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    if (active.has(bot.id)) break;
    if (repoBusy(bot, run.work?.project) || !canRun(bot)) continue;
    const text = run.line; delete run.line;
    execRun(bot, Object.assign(run, { startedAt: new Date().toISOString(), seen: false }), text, { fresh: !run.resumes }).catch(e => console.error('排着的活没开成', e.message));
  }
}
/** 助理在对话里派活：放到后台就回来（12-27 用户：几件活能同时做） */
function handOff(to, by, { task, title, work, project }) {
  if (by.stopped) throw new Error('这次已经被停下了，不再派活');
  if (typeof task !== 'string' || !task.trim()) throw new Error('task 不能空');
  const lead = leadBot(), first = redact(String(title || '')).replace(/\s+/g, ' ').trim().slice(0, 40) || firstLineOf(redact(task)).slice(0, 40);
  const r = dispatchHand(to, { who: lead.name, via: null, first, title: first, back: lead.id, said: by.said || '', raw: task, task: `「${lead.name}」派给你的活：\n\n${task}\n\n做完后把要交回的结果完整写在最后一条消息里：第一行一句话写结论，再写细节。`, workFor: () => attachWork({ project, work, task, bot: to, who: '你', title: first }) });
  return `${r.status === 'waiting' ? '排上了，前面的做完就开' : '开工了'}：${first}（${to.name}，用 ${modelName(r.model)}${r.here ? '' : `，在 ${r.device}`}，编号 ${r.id}${r.work ? `，事 ${r.work}` : ''}）。在后台做，不用等、不用查，做完会带着结果叫你。还有别的要派就接着派，没有就用一句话告诉用户谁在做什么。`;
}
/** 助理手上的后台活：看、补一句、停 */
const handDesk = lead => ({
  list: () => {
    const out = handBots().flatMap(b => store.runs(b).filter(r => ['running', 'waiting', 'ask', 'remote'].includes(r.status) && !r.job).map(r => ({ id: r.id, kind: b.name, title: r.title, state: r.status === 'waiting' ? '排着' : r.status === 'ask' ? `在等用户回答：${firstLineOf(r.question)}` : '在做', ai: modelName(r.model || b.model), since: r.startedAt, work: r.work?.id })));
    for (const j of jobQueue.openJobs()) out.push({ id: j.id, kind: j.bot, title: j.title, state: { queued: '那台还没接', ask: '在等用户回答' }[j.state] || '在做', on: j.device, since: j.at, work: j.work?.id });
    return out.length ? out : '后台没有活';
  },
  steps: id => {
    for (const b of handBots()) { const r = store.runs(b).find(x => x.id === String(id)); if (r) return { title: r.title, state: r.status, steps: traceRun(b, r).steps.slice(0, 120).map(s => s.text), result: String(r.text || '').slice(0, 4000) }; }
    throw new Error('这台没有这件活的步骤：在另一台做的要到那台看');
  },
  say: (id, text) => sayTask(String(id), String(text || ''), lead.name),
  stop: id => stopTask(String(id)),
});
/** 后台的活有结果了，带着结果叫助理一声。告诉过的记下来，重开也不会再说一遍 */
let backing = false;
async function pumpBack() {
  const lead = leadBot(); if (!lead || leaving || backing || !engine) return;
  const d = dataDir(), me = device().id, due = [], mark = [], name = id => { try { return store.get(d, id).name; } catch { return ''; } };
  for (const bot of handBots()) for (const r of store.runs(bot)) {
    if (!r.back || r.told || r.device !== me || !['done', 'failed'].includes(r.status)) continue;
    mark.push(() => { const now = store.getRun(bot, r.id); store.saveRun(bot, { ...now, told: true }); });
    if (r.text !== '被停下了') due.push({ kind: bot.name, title: r.title, model: modelName(r.model || bot.model), ms: Date.parse(r.updatedAt) - Date.parse(r.startedAt), work: r.work?.id, status: r.status, text: r.text, said: r.said });
  }
  for (const x of jobQueue.backs()) {
    mark.push(() => jobQueue.told(x.job.id));
    if (!['stopped', 'withdrawn', 'abandoned'].includes(x.status)) due.push({ kind: name(x.job.to.bot), title: firstLineOf(x.job.task).slice(0, 60), model: modelName(x.usage?.model || ''), ms: Date.parse(x.at) - Date.parse(x.job.createdAt), work: x.job.work.id, status: x.status === 'done' ? 'done' : 'failed', text: x.text, said: x.job.said });
  }
  if (due.length && (!canRun(lead) || chatAsks.has(lead.id))) return;   // 它停在一步上等你点头：答了再说
  backing = true;
  try {
    if (due.length) { chatNews.said(lead.id); await chatPush(lead.id, hands.backText(due), due.map(x => x.said).find(Boolean)); }
    for (const f of mark) f();
  } catch (e) { console.error('后台的结果没带到', e.message); } finally { backing = false; }
}
/** 给一段对话塞一句只有它看得到的话，它接着说。它正说着就插进去 */
async function chatPush(id, note, said = '') {
  const chat = await openChat(id, false), { session, owner } = chat, text = sidenote.add('', note);
  chat.lastAt = Date.now(); owner.said ||= said;
  if (session.isStreaming) { await session.steer(text); return; }
  owner.stopped = false;
  send(id, { type: 'busy' });
  session.prompt(text).catch(error => send(id, { type: 'idle', error: error.message, messages: chatView(session, attach.dirFor(imagesRoot(), id)).messages }));
}
// 浏览器只有一个，几件活一起用会互相换页：谁在用就归谁，三分钟没动算用完了
let surf = null;
function surfing(by, name) {
  const busy = surf && surf.by !== by && Date.now() - surf.at < 3 * 60e3 && (surf.by.run ? running.has(surf.by.run.id) : [...chats.values()].some(c => c.owner === surf.by && c.session.isStreaming));
  if (busy) return `浏览器正给「${surf.name}」用着。先做不用浏览器的；没有别的可做就等一分钟再试，不要另开浏览器`;
  surf = { by, name, at: Date.now() };
  return '';
}

/**
 * 把一件活派给一个 bot：MCP 的 task_send 和「团队」页拖事共用这一段。
 * via 给了 = 外部 agent 派的（问题由它答）；不给 = 用户亲自派的，问题和结果都算用户的待处理。
 * workFor() 给出挂在哪件事上，在检查都过了之后才调：被拒的不留「派活」记录、不新开事。
 */
function dispatchTask(bot, { task, who, via, first, title, workFor, step, prev = null, goto = null }) {
  needWorking(bot);   // 绑在别台的也拦，免得单子排过去才说不干
  if (interns.isIntern(bot)) {
    const no = interns.refuseTask(task) || (bot.here ? '' : `「${bot.name}」是实习生，只在它自己那台电脑上派`);
    if (no) throw new Error(no);
  }
  if (bot.hand) return dispatchHand(bot, { task, who, via, first, title, workFor, step, prev, goto, said: who === '你' && !via ? String(first || '').slice(0, 4000) : '' });
  // 派给助理且事已开好：告诉它一声，免得它再 work_start 开第二件
  const planOf = at => (at && !interns.isIntern(bot) ? noteFor(at, bot.name, step) : { note: '', step: '' }), withNote = (text, plan) => (plan.note ? `${text}\n\n${plan.note}` : text);
  const promptFor = at => (bot.lead && at ? `${task}\n\n${projects.leadOpenedNote(at.id, projects.getProject(dataDir(), at.project)?.name || at.project)}` : task);
  if (prev ? !prev.go.here : !bot.here) {   // 绑在别台：写进队列，那台领了去跑
    const { job } = jobQueue.dispatch({ target: bot, goto: prev?.go, from: { bot: '', name: who, run: '' }, depth: 0, via, resumes: prev?.id, prep: () => {
      const at = workFor();
      const plan = planOf(at);
      return { work: at, task: withNote(promptFor(at), plan), step: plan.step, first };
    } });
    notifyChanged('');   // 那台关着时没有同步带来的刷新，不通知「现在」页就一直没有这张单
    return { id: job.id, bot: bot.name, status: 'queued', work: job.work.id };
  }
  needRun(bot);
  if (active.has(bot.id)) throw new Error(`「${bot.name}」正在跑别的活，等它做完${via ? '（tasks 能看到）' : ''}`);
  const run = { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), ...(via ? { via } : {}), ...(who === '你' && !via ? { said: String(first || '').slice(0, 4000) } : {}), scheduleId: null, title, startedAt: new Date().toISOString(), sessionFile: null, seen: false, ...prev?.got };   // said：用户的原话，点名要做的不再问（perm.js）
  const at = workFor();
  if (at) needRepo(bot, at.project);
  const plan = planOf(at);
  if (at) { run.work = at; logWork(at, { who, kind: '派活', text: first + jobs.afterText(run.resumes), ref: { run: run.id, bot: bot.name, ...(run.resumes ? { resumes: run.resumes } : {}), ...(plan.step ? { step: plan.step } : {}) } }, bot.name); }
  execRun(bot, run, withNote(promptFor(at), plan), { fresh: !run.resumes }).catch(e => console.error('派活失败', e.message));
  return { id: run.id, bot: bot.name, status: 'running', work: run.work?.id };
}

const outside = who => String(who || '').trim().replace(/^你$/, '').slice(0, 30) || '外部 agent';
const mcpApi = {
  bots: (all = handDevices()) => store.list(dataDir()).filter(b => !b.paused).map(b => ({ name: b.name, duty: b.duty || '', ...(b.hand ? { ai: handAi(b) || '现在用不了', devices: Object.fromEntries(all.map(d => { const r = handOn(b, d); return [d.name, r.why || r.note || `能做，用 ${modelName(r.model)}`]; })) } : {}), busy: active.has(b.id), folders: b.intern ? [] : b.roots || [b.dir], ...(b.intern ? { intern: true, off: offDuty(b) } : {}) })),
  send: ({ bot: name, task, from, project, work, step, resume, device: on }) => {
    const bot = hands.find(store.list(dataDir()), name);
    if (!bot) throw new Error(`没有叫「${name}」的 bot`);
    if (!String(task || '').trim()) throw new Error('task 是空的');
    const who = String(from || '').trim().slice(0, 30) || '外部 agent';
    const first = firstLineOf(task);
    const projectOf = () => (work ? projects.find(dataDir(), String(work)).project.id : project ? projects.getProject(dataDir(), project).id : '');
    const prev = resume ? findPrev(bot, String(resume).trim(), w => { if (!work && !project && w) work = w.id; return projectOf(); }) : null, goto = on ? placeOn(bot, on) : null;   // 没说挂哪件事：还挂在那次的事上
    if (prev && goto && prev.go.device !== goto.device) throw new Error(`那次在 ${prev.go.name} 上做，会话也在那台，不能换到 ${goto.name} 接。没有派出去`);
    needPost(bot, projectOf());
    return dispatchTask(bot, {
      prev, goto,
      task: String(task), who, via: who, first, step: step && String(step),
      title: `来自${who}：${redact(String(task)).split('\n')[0].slice(0, 30)}`,
      workFor: () => attachWork({ project, work, task: String(task), bot, who, title: first }),
    });
  },
  status: async (id, wait) => {
    id = movedTo(id);
    let job = jobQueue.view(id);
    if (job) {
      const start = job.status;
      for (let t = 0; t < wait * 2 && job.status === start && ['queued', 'claimed', 'running'].includes(job.status); t++) {
        await new Promise(r => setTimeout(r, 500));
        job = jobQueue.view(id) || job;
      }
      return job;
    }
    let { bot, run } = findRun(id);
    const start = run.status;
    let t = 0;
    for (; t < wait * 2 && run.status === start && (run.status === 'running' || run.status === 'remote' || active.is(bot.id, run.id)); t++) {
      await new Promise(r => setTimeout(r, 500));
      ({ bot, run } = findRun(id));
    }
    if (run.moved) return mcpApi.status(run.moved, Math.max(0, wait - t / 2));
    return runView(bot, run);
  },
  reply: (id, answer) => {
    id = movedTo(id);
    const job = jobQueue.view(id);
    if (job) {
      if (['queued', 'claimed', 'running'].includes(job.status)) return sayTask(job.id, String(answer || ''), job.from || '派活的人');
      if (job.status !== 'ask') throw new Error(`这件活不在等回答（${job.status}）`);
      if (job.needsUser || perm.isAnswer(answer)) throw new Error('这一步要用户点头，只能用户自己在 Mass 里点');
      jobQueue.answer(job.id, String(answer || ''), undefined, outsider(job.from));
      notifyChanged('');
      return { id: job.id, status: 'ask' };
    }
    const { bot, run } = findRun(id);
    if (run.status === 'running' || run.line) return sayTask(run.id, String(answer || ''), run.via || '派活的人');
    if (run.status !== 'ask') throw new Error(`这件活不在等回答（${run.status}）`);
    if (run.access) throw new Error('这一步要用户点头，只能用户自己在 Mass 里点');
    replyRun(bot.id, run.id, String(answer || ''), '', outsider(run.via));
    return { id: run.id, status: 'running' };
  },
  stop: stopTask,
  projects: () => workOps.projects(),
  recall: async ({ query, scope }) => {
    const found = brain.recallList(dataDir(), String(query || ''), scope);
    brain.logUse(dataDir(), device().id, 'mcp', 'recall', found.map(x => x.id));
    return [...found, ...await plans.near(query, scope)];
  },
  brainPropose: a => {
    const r = brain.proposeFrom(dataDir(), a, a.who);
    updateTray();
    return r.duplicate ? { ...r, note: '大脑里已有同标题的一条，没重复交' } : r;
  },
  workStart: ({ project, title, from, text, brief, steps, flow }) => {
    const { id, project: name } = workOps.start({ project, title, text, brief, steps, flow, who: String(from || '').trim() || '外部 agent' });
    return { id, project: name };
  },
  workLog: a => workOps.log(a),
  workDone: a => workOps.done(a),
  workBrief: ({ who, ...a }) => workOps.brief({ ...a, force: false, who: outside(who) }),
  workPlan: ({ who, ...a }) => workOps.plan({ ...a, who: outside(who) }),
  room: ({ who, ...a }) => workOps.room({ ...a, who: outside(who), kind: 'agent' }),
  pieceStatus: a => workOps.pieceStatus(a),
  works: a => workOps.works(a),
  workRename: a => workOps.rename(a),
  work: a => workOps.work(a),
  colab: a => colabAct(a),
  steamKeys: ({ who, ...a }) => relAct(steamkeys, a, String(who || '').trim().replace(/^你$/, '') || '外部 agent'),
  releaseAdvice: ({ who, ...a }) => relAct(advice, a, String(who || '').trim().replace(/^你$/, '') || '外部 agent'),
  contacts: ({ who, ...a }) => relAct(contacts, a, String(who || '').trim().replace(/^你$/, '') || '外部 agent'),
  videoKit: a => addVideoKit(a, String(a.who || '').trim().replace(/^你$/, '') || '外部 agent'),
  sendFile: a => { if (!path.isAbsolute(String(a.file || ''))) throw new Error('file 要写完整路径'); return sendFile(a, '外部 agent'); },
  planOn: () => plans.on(),
  entryOn: () => entryBook.on(),
  entry: ({ who, ...a }) => entryBook.entry(a, outside(who)),
  outsideOn: () => outsideBook.on(),
  outside: ({ who, ...a }) => outsideBook.run(a, outside(who)),
  todo: ({ who, ...a }) => plans.todo(a, outside(who)),
  page: ({ who, ...a }) => plans.page(a, outside(who)),
  changelogOn: () => logs.on(),
  steamOn: () => steamNums.on(),
  steamStats: a => steamNums.act(a),
  changelog: ({ who, ...a }) => logs.act(a, outside(who)),
  toolbox: ({ who, ...a }) => boxAct(a, String(who || '').trim().replace(/^你$/, '') || '外部 agent'),
  ais: async a => { await refreshQuota().catch(() => {}); return ais.brief(aiRoster(), a); },
  calendar: ({ who, ...a }) => calAct(a, String(who || '').trim().replace(/^你$/, '') || '外部 agent', false),
  list: ({ bot: name, n }) => {
    const out = [];
    for (const bot of store.list(dataDir())) {
      if (name && bot.name !== name) continue;
      for (const r of store.runs(bot)) out.push(runView(bot, r));
    }
    return out.sort((a, b) => (b.updatedAt || b.startedAt || '').localeCompare(a.updatedAt || a.startedAt || '')).slice(0, n)
      .map(({ steps, lastSaid, ...v }) => ({ ...v, text: v.text ? v.text.slice(0, 200) : undefined }));
  },
};

// Chrome 插件：稿子和图填进用户正开着的公众号、小黑盒（webfill.js）。放在 local 里，更新 Mass 不换位置
const webfill = require('./webfill'), farMedia = require('./farmedia'), pulling = new Map();
/** 图在另一台配的：拿过来。同一篇一次只拿一趟 */
function pullMedia(id) {
  if (!pulling.has(id)) pulling.set(id, farMedia.pull(edMedia(id), { peers: linkPeers(), ask: (p, q) => link.ask(p, { ...q, type: 'media', id }, { wait: 60000 }) }).finally(() => pulling.delete(id)));
  return pulling.get(id);
}
const plugDir = () => path.join(app.getPath('userData'), 'chrome-plugin'), plugSeen = () => readJson(path.join(app.getPath('userData'), 'plug.json'), null);
const bufferAt = () => ownMcps().find(c => mcpOut.isBuffer(c.url));
const plugOps = webfill.make({
  version: app.getVersion(), media: edMedia, pull: pullMedia, show: p => { fs.mkdirSync(p, { recursive: true }); reveal(p); },
  works: () => projects.projects(dataDir()).flatMap(p => projects.works(dataDir(), p.id).map(work => ({ project: p.id, work }))),
  card: () => path.join(dataDir(), 'brand', 'assets', '作者卡片.png'), rules: () => readJson(path.join(dataDir(), 'gear', 'dress-article', '发布规则.json'), {}),
  kit: (platform, id) => kitFor(platform, id), film: filmFor, films: filmsFor, filmSent: (platform, id) => kitSent(platform, id), filmBack,
  tweet: {
    on: () => !!bufferAt(), call: (tool, args) => outsideBook.run({ action: 'call', server: bufferAt()?.id, tool, args }, '边栏'),
    done(id, platform, url, draft) {
      const f = projects.find(dataDir(), id); projects.log(dataDir(), f.project.id, id, { who: '你', kind: '动手', text: `${platform} 已发布：${url}，短推存进 Buffer 草稿`, ref: { platform, url, draft } });
      wrapSent([{ project: f.project.id, work: projects.find(dataDir(), id).work }]); notifyChanged(''); send('', { type: 'projects' });
    },
  },
  seen: version => { fs.writeFileSync(path.join(app.getPath('userData'), 'plug.json'), JSON.stringify({ version, at: new Date().toISOString() })); send('', { type: 'toolbox' }); },
});
function plugSide(port) {
  try { webfill.install(plugDir(), { version: app.getVersion(), port }); } catch (e) { console.error('Chrome 插件没放好', e.message); }
  return (req, res, read) => webfill.serve(plugOps, req, res, read);
}
handle('plug', op => {
  if (op === 'open') { if (!chrome.exe()) throw new Error('这台电脑没装 Chrome'); require('electron').clipboard.writeText('chrome://extensions'); openChrome(); return true; }   // Chrome 不让别的程序直接打开那一页
  return { dir: plugDir(), on: featureOn('mcp'), seen: plugSeen() };
});

function applyMcp() {
  if (mcpServer) { mcpServer.close(); mcpServer = null; }
  mcpState.error = null;
  if (!featureOn('mcp')) return;
  const { port, token } = mcpConfig();
  mcpServer = require('./mcp').start({ port, token, side: plugSide(port), api: mcpApi, onError: e => { mcpState.error = e.code === 'EADDRINUSE' ? `端口 ${port} 被占了` : e.message; mcpServer = null; updateFeatures(); } });
}

function mcpInfo() {
  const { port, token } = mcpConfig();
  const url = `http://127.0.0.1:${port}/mcp`;
  return { url, command: `claude mcp add --transport http --scope user mass ${url} --header "Authorization: Bearer ${token}"` };
}

// ---------------------------------------------------------------- Codex 引擎
// codex.exe 有几百 MB，不打进安装包：设置里点「装 Codex」时从 npm 官方仓库下载 Windows 版，按仓库给的 sha512 校验，
// 解压到 userData/engines/codex/<版本>。登录用这台电脑上 Codex 已有的登录（~/.codex），没登录就开 codex login。
const codexRoot = () => path.join(app.getPath('userData'), 'engines', 'codex');
const codexBin = dir => path.join(dir, 'package', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
const codexJob = { busy: false, step: '', error: null };

function codexExe() {
  const root = codexRoot();
  const vers = fs.existsSync(root) ? fs.readdirSync(root).filter(v => fs.existsSync(codexBin(path.join(root, v)))) : [];
  vers.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (vers.length) return codexBin(path.join(root, vers.at(-1)));
  const dev = path.join(__dirname, '..', '.cache', 'codex-probe', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');   // 开发用
  return !app.isPackaged && fs.existsSync(dev) ? dev : '';
}

async function installCodex() {
  if (codexJob.busy) return;
  Object.assign(codexJob, { busy: true, step: '查版本', error: null });
  updateFeatures();
  const { net } = require('electron');
  try {
    const reg = 'https://registry.npmjs.org/@openai/codex';
    const latest = await (await net.fetch(`${reg}/latest`)).json();
    const meta = await (await net.fetch(`${reg}/${latest.version}-win32-x64`)).json();
    const { tarball, integrity } = meta.dist || {};
    if (!tarball || !/^sha512-/.test(integrity || '')) throw new Error('npm 上没找到 Windows 版');
    const dir = path.join(codexRoot(), latest.version);
    if (!fs.existsSync(codexBin(dir))) {
      codexJob.step = '下载';
      updateFeatures();
      const res = await net.fetch(tarball);
      if (!res.ok) throw new Error(`下载失败 ${res.status}`);
      const total = Number(res.headers.get('content-length')) || 0;
      const chunks = [];
      let got = 0, shown = -1;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        const pct = total ? Math.floor(got / total * 100) : 0;
        if (pct !== shown) { shown = pct; codexJob.step = total ? `下载 ${pct}%` : `下载 ${Math.round(got / 1048576)} MB`; updateFeatures(); }
      }
      const buf = Buffer.concat(chunks.map(c => Buffer.from(c)));
      if ('sha512-' + crypto.createHash('sha512').update(buf).digest('base64') !== integrity) throw new Error('下载的文件校验不过');
      codexJob.step = '解压';
      updateFeatures();
      fs.mkdirSync(dir, { recursive: true });
      const tgz = path.join(codexRoot(), `${latest.version}.tgz`);
      fs.writeFileSync(tgz, buf);
      try {
        await new Promise((resolve, reject) => require('child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xzf', tgz, '-C', dir], { windowsHide: true }, e => (e ? reject(e) : resolve())));
      } finally { fs.rmSync(tgz, { force: true }); }
      if (!fs.existsSync(codexBin(dir))) throw new Error('解压后没找到 codex.exe');
    }
    for (const v of fs.readdirSync(codexRoot())) if (v !== latest.version) fs.rmSync(path.join(codexRoot(), v), { recursive: true, force: true });   // 旧版本删掉
    engine.setCodexExe(codexExe());
    registerDevice();
  } catch (e) {
    codexJob.error = e.message;
  } finally {
    Object.assign(codexJob, { busy: false, step: '' });
    updateFeatures();
  }
}

// 登录（Claude Code / Codex / Antigravity）：在后台跑它们的登录命令，读输出拿登录网址；要授权码时设置页给输入框。
// 不弹控制台（用户看不到）。登录完自己刷新状态。
const logins = {};   // claude | codex → { child, url, needCode, error }

async function startLogin(kind) {
  await applySystemProxy();
  const exe = kind === 'claude' ? engine.claudeState().exe : kind === 'agy' ? engine.agyState().exe : codexExe();
  if (!exe) throw new Error(kind === 'claude' ? '这台电脑没有 Claude Code' : kind === 'agy' ? '还没装 Antigravity 命令行' : '还没装 Codex');
  logins[kind]?.child?.kill();
  const job = { url: '', needCode: false, error: null };
  const child = require('child_process').spawn(exe, kind === 'claude' ? ['auth', 'login'] : ['login'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: require('./secretenv').clean(process.env) });
  job.child = child;
  logins[kind] = job;
  let out = '';
  const onData = d => {
    out = (out + d).slice(-8000);
    const url = /https:\/\/\S+/.exec(out)?.[0];
    if (url && !job.url) job.url = url;
    if (/paste code|authorization code/i.test(out)) job.needCode = true;
    updateFeatures();
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => { job.error = e.message; updateFeatures(); });
  child.on('close', async code => {
    if (logins[kind] !== job) return;
    delete logins[kind];
    if (kind === 'claude') await engine.refreshClaude();
    if (kind === 'agy') await engine.refreshAgy();
    if (code !== 0 && !job.cancelled) {
      const last = out.split('\n').map(s => s.trim()).filter(Boolean).pop() || '';
      logins[kind] = { error: `登录没成：${last.slice(0, 80)}` };
    }
    registerDevice();
    updateFeatures();
  });
  updateFeatures();
  return true;
}

function sendLoginCode(kind, code) {
  const job = logins[kind];
  if (!job?.child) throw new Error('没在登录');
  job.child.stdin.write(String(code).trim() + '\n');
  job.needCode = false;
  updateFeatures();
  return true;
}

function cancelLogin(kind) {
  const job = logins[kind];
  if (job?.child) { job.cancelled = true; job.child.kill(); }
  delete logins[kind];
  updateFeatures();
  return true;
}

const loginView = kind => { const j = logins[kind]; return j ? { active: !!j.child, url: j.url, needCode: j.needCode, error: j.error } : null; };

handle('login:start', kind => startLogin(kind));
handle('login:code', (kind, code) => sendLoginCode(kind, code));
handle('login:cancel', kind => cancelLogin(kind));
handle('login:open', kind => { const u = logins[kind]?.url; if (u) require('electron').shell.openExternal(u); return !!u; });

function loginCodex() { return startLogin('codex'); }

function codexFeature() {
  const s = engine?.codexState?.() || {};
  return { installed: !!s.exe, loggedIn: !!s.loggedIn, ready: !!s.ready, models: (s.models || []).length, busy: codexJob.busy, step: codexJob.step, error: codexJob.error, login: loginView('codex') };
}

handle('codex:install', () => { installCodex(); return true; });
handle('codex:login', () => loginCodex());
handle('codex:refresh', () => { registerDevice(); return codexFeature(); });

// Claude Code：用这台电脑装好的那份（Claude 桌面版自带的也算），不打进 Mass。没登录就开 claude auth login。
function claudeFeature() {
  const s = engine?.claudeState?.() || {};
  return { installed: !!s.exe, loggedIn: !!s.loggedIn, ready: !!s.ready, busy: claudeSetup.job.busy, step: claudeSetup.job.step, error: claudeSetup.job.error, login: loginView('claude'), old: devices().some(d => (d.claude || '').localeCompare(engine?.claudeVersion?.() || d.claude || '', undefined, { numeric: true }) > 0) };   // old：别台装的更新，这台认不出新型号
}
handle('claude:login', () => startLogin('claude'));
// 没装、旧了：后台跑 Anthropic 官方的安装脚本（装到 ~/.local/bin）
const setupEnv = () => require('./secretenv').clean(process.env);
const claudeSetup = require('./installer').make({ url: 'https://claude.ai/install.ps1', env: setupEnv, changed: () => updateFeatures(), found: async () => { await engine.refreshClaude(); registerDevice(); return !!engine.claudeState().exe; } });
handle('claude:install', async () => { await applySystemProxy(); claudeSetup.install(); return true; });
handle('claude:refresh', async () => { await engine.refreshClaude(); registerDevice(); return claudeFeature(); });

// Antigravity 命令行：和 Claude Code 一样用这台装好的那份，不打进 Mass
function agyFeature() {
  const s = engine?.agyState?.() || {};
  return { installed: !!s.exe, loggedIn: !!s.loggedIn, ready: !!s.ready, models: (s.models || []).length, busy: agySetup.job.busy, step: agySetup.job.step, error: agySetup.job.error, login: loginView('agy') };
}
handle('agy:login', () => startLogin('agy'));
// 没装：后台跑谷歌官方的安装脚本（装到 %LOCALAPPDATA%\agy）
// 剪视频用的 ffmpeg：点了才下载，装在这台电脑的程序目录里；装好后 bot 的命令行也能直接用
const videoRoot = () => path.join(app.getPath('userData'), 'engines', 'ffmpeg');
const videoApi = video.make({ bin: () => video.find(videoRoot()) });
const videoSetup = video.installer({ root: videoRoot, fetch: u => require('electron').net.fetch(u), changed: () => updateFeatures(), done: () => { applyVideo(); plugReady(); probeTools().catch(e => console.error('探测工具失败', e.message)); } });
function applyVideo() {
  const dir = video.find(videoRoot()), all = (process.env.PATH || '').split(';').filter(Boolean);
  if (dir && !all.includes(dir)) process.env.PATH = [...all, dir].join(';');
}
handle('path:show', p => reveal(p));   // 文字里的路径（textlinks.js）
handle('link:open', url => { if (!/^https?:\/\//i.test(String(url))) throw new Error('只能开网页地址'); return require('electron').shell.openExternal(String(url)); });
handle('files', (op, a) => { if (!Object.hasOwn(filesOps, op)) throw new Error('不会这个'); return filesOps[op](a || {}); });
handle('video:install', () => { videoSetup.install(); return true; });
const agySetup = require('./installer').make({ url: 'https://antigravity.google/cli/install.ps1', env: setupEnv, changed: () => updateFeatures(), found: async () => { await engine.refreshAgy(); registerDevice(); return !!engine.agyState().exe; } });
handle('agy:install', async () => { await applySystemProxy(); agySetup.install(); return true; });
handle('agy:refresh', async () => { await engine.refreshAgy(); registerDevice(); return agyFeature(); });

const updateFeatures = () => { toPages({ type: 'features' }); };

// ---------------------------------------------------------------- 窗口、托盘、自启
// 关窗口只是藏到托盘，定时照跑；托盘菜单里「退出」才真的退出。
let tray = null;
let quitting = false;
let leaving = false;   // 真的在退出（点更新、关机、托盘退出）：在跑的活留着，重开后接着做
let winShown = false;   // 这次启动后窗口露过面没有（自动装更新用）
const startHidden = process.argv.includes('--hidden');   // 开机自启时带这个，不弹窗

/** 窗口那几个进程比后台的重活高一档：这台电脑在出图、跑测试时，点 Mass 不用排在它们后面。只提自己的，bot 起的命令还是普通档 */
function liftPriority() {
  if (process.platform !== 'win32') return;
  for (const m of app.getAppMetrics()) if (['Browser', 'Tab', 'GPU'].includes(m.type)) try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* 刚好退了 */ }
}

const orbOn = () => (process.env.MASS_ORB ? process.env.MASS_ORB === '1' : featureOn('orb'));   // 设置里能关；开发时用环境变量定
function startOrb() {
  orb = require('./orb/window').make({
    preload: path.join(__dirname, 'preload.js'), file: path.join(app.getPath('userData'), 'orb.json'),
    onBig: goBig, onOpen: () => { winShown = true; },
    menu: () => [{ label: '打开大窗口', click: () => goBig(null) }, { label: '设置', click: () => goBig({ page: 'settings' }) }, { label: '先藏起来', click: () => orb?.hide() }, { type: 'separator' }, ...trayMenu().slice(app.isPackaged ? 0 : -1)],
  });
  orb.start();
}
/** 从球上开大窗口，直接到那一页 */
function goBig(to) { bigTo = to; showBig(false); if (to) toPages({ type: 'big', to }); }
/** 设置里开关球：开了就摆出来（大窗口留着，关掉才走）；关了回到只有大窗口 */
function applyOrb() {
  if (orbOn() && !orb) startOrb();
  else if (!orbOn() && orb) { const o = orb; orb = null; if (win) showBig(false); else open(); o.stop(); }
}
handle('orb', (op, a) => { if (op === 'to') { const t = bigTo; bigTo = null; return t; } if (!orb) throw new Error('球没开'); if (op === 'ready' && arrived) setTimeout(sayLanded, 1500); return orb.act(op, a); });

let big = null;
handle('big', (op, a) => { if (!big) throw new Error('大窗口没开'); return big.act(op, a); });
function open() {
  Menu.setApplicationMenu(null);   // 不要 File / Edit 那排菜单
  big ||= require('./bigwin').make({
    preload: path.join(__dirname, 'preload.js'), file: path.join(app.getPath('userData'), 'bigwin.json'), icon: app.isPackaged ? {} : { icon: path.join(__dirname, '..', 'build', 'icon.png') },   // 装好的用 exe 自己的图标
    circle: () => orb?.circle() || null, stays: () => !orb, leaving: () => quitting, quiet: () => startHidden && !orb,   // 有球时大窗口都是点出来的，开机自启的也要露面
  });
  win = big.open();
  win.webContents.on('did-finish-load', liftPriority);
  win.on('show', () => { winShown = true; });
  win.on('closed', () => { win = null; });
}

/** 托盘、再点一次 Mass、点通知：有球就张开球，没有就开大窗口 */
function showWindow(inbox) { if (orb) orb.pop(); else showBig(inbox); }
function showBig(inbox) {
  if (!win) { if (orb) open(); return; }
  cancelCapture();   // 选区卡住、窗口还透明着：从托盘或再双击 Mass 能救回来
  big.show();
  if (inbox) send(null, { type: 'showInbox' });
}

// 托盘图标：一个圆。有事等你时实心，平时空心。直接画像素，不带图片文件。
function circleIcon(size, filled) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  const r = size * 0.42;
  const ring = size * 0.14;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const outer = Math.min(1, Math.max(0, r + 0.5 - d));
      const inner = filled ? 0 : Math.min(1, Math.max(0, r - ring + 0.5 - d));
      const a = Math.round(255 * Math.max(0, outer - inner));
      const i = (y * size + x) * 4;
      buf[i] = 0x5a; buf[i + 1] = 0x6b; buf[i + 2] = 0x3d; buf[i + 3] = a;   // BGRA，#3d6b5a
    }
  }
  return buf;
}

function trayImage(filled) {
  const img = nativeImage.createFromBitmap(circleIcon(16, filled), { width: 16, height: 16, scaleFactor: 1 });
  img.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: circleIcon(32, filled) });
  return img;
}

function pendingCount() {
  let n = 0;
  for (const bot of store.list(dataDir())) n += store.runs(bot).filter(r => !r.via && (r.status === 'ask' || (r.status !== 'running' && !r.seen))).length;
  n += jobQueue.questions().filter(q => !q.job.via || q.access).length;
  n += jobQueue.userResults().filter(r => !r.seen).length;
  return n;
}

/** 别台的 bot 停下来等用户：派活这台也提醒一次，点了打开那一问（todo ecc40118） */
const toldAsks = new Set();
function tellAsks() {
  for (const q of jobQueue?.questions() || []) {
    const id = `job:${q.job.id}:${q.n}`;
    if ((q.job.via && !q.access) || toldAsks.has(id)) continue;
    toldAsks.add(id);
    notifyUser(`${q.who} 需要你`, q.question, null, `r:${id}`);
  }
}
function updateTray() {
  tellAsks();
  if (!tray) return;
  const n = pendingCount();
  tray.setImage(trayImage(n > 0));
  tray.setToolTip(n ? `Mass · ${n}` : 'Mass');
  tray.setContextMenu(Menu.buildFromTemplate([...(orb ? [{ label: '大窗口', click: () => showBig(false) }] : []), ...trayMenu(n)]));
}
const trayMenu = (n = 0) => [
    ...(update.ready ? [{ label: `更新到 ${update.ready}`, click: () => installUpdate() }, { type: 'separator' }] : []),
    ...(orb ? [] : [{ label: '打开', click: () => showWindow(false) }, { label: `收件箱${n ? ` (${n})` : ''}`, click: () => showWindow(true) }]),
    { type: 'separator' },
    { label: '开机自启', type: 'checkbox', checked: autoStart(), enabled: app.isPackaged, click: item => setAutoStart(item.checked) },
    { label: '不息屏', type: 'checkbox', checked: featureOn('keepAwake'), click: item => setFeature({ keepAwake: item.checked }) },
    { label: '截图', type: 'checkbox', checked: featureOn('screenshot'), click: item => setFeature({ screenshot: item.checked }) },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
];

// 开机自启：只对装好的版本设（开发时 exe 是 electron.exe，不能注册）。第一次运行默认打开。
function autoStart() {
  return app.isPackaged && app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}

function setAutoStart(on) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  saveSettings({ ...settings(), autoStart: on });
  updateTray();
}

// ---------------------------------------------------------------- 不息屏 / 截图
// 两个都是这台电脑自己的设置，默认开。
const featureOn = name => settings()[name] !== false;

let awakeId = null;
function applyKeepAwake() {
  const on = featureOn('keepAwake');
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-display-sleep');
  if (!on && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
}

// 截图是单独的小程序（tools/screenshot，源自工作台截图插件）：常驻托盘、注册全局快捷键，Mass 退出它也退出
let shotProc = null;
const shotExe = () => app.isPackaged
  ? path.join(process.resourcesPath, 'screenshot', 'MassScreenshot.exe')
  : path.join(__dirname, '..', 'tools', 'screenshot', 'bin', 'publish', 'MassScreenshot.exe');
const shotStatusPath = () => path.join(app.getPath('userData'), 'screenshot-status.json');

function stopScreenshot() {
  if (shotProc) { try { shotProc.kill(); } catch { /* 已经退了 */ } shotProc = null; }
}

function applyScreenshot() {
  stopScreenshot();
  try { fs.unlinkSync(shotStatusPath()); } catch { /* 没有 */ }
  if (!featureOn('screenshot')) return;
  if (!fs.existsSync(shotExe())) { console.error('没有截图程序', shotExe()); return; }
  const s = settings();
  const args = ['--hotkey', s.shotHotkey || 'Alt+A', '--parent', String(process.pid), '--status', shotStatusPath()];
  if (s.shotDir) args.push('--dir', s.shotDir);
  const p = require('child_process').spawn(shotExe(), args, { stdio: 'ignore', windowsHide: true });
  p.on('exit', () => { if (shotProc === p) shotProc = null; });
  p.on('error', e => console.error('截图程序起不来', e.message));
  shotProc = p;
}

// 键鼠共享（见 deskflow.js）：默认关，这台各自开。没开过的电脑上它什么都不做
let deskflow = null;

function startDeskflow() {
  if (process.platform !== 'win32') return;
  const df = require('./deskflow');
  deskflow = df.make({
    userData: app.getPath('userData'), dataDir, me: () => device().id, devices,
    load: () => settings().deskflow,
    save: v => saveSettings({ ...settings(), deskflow: v }),
    fetchBuf: async url => {
      const r = await require('electron').net.fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error(`下载失败 ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    },
    procs: df.systemProcs(),
    onChange: updateFeatures,
    hooks: { clipboard: df.clipboardHelper({ exe: shotExe }) },   // 借截图程序的 exe 跑，跟截图开没开无关
  });
  deskflow.tick();   // 上次崩了留下的那份也是这里认出来
  setInterval(() => deskflow.tick(), 5000);
}

const needDeskflow = () => { if (!deskflow) throw new Error('这台电脑用不了键鼠共享'); return deskflow; };
handle('deskflow:set', async patch => {
  const p = {};
  for (const k of ['on', 'peer', 'server', 'side', 'port', 'clip']) if (patch && k in patch) p[k] = patch[k];
  await needDeskflow().set(p);
  return featureState();
});
handle('deskflow:allow', async fp => { await needDeskflow().allow(fp); return featureState(); });
handle('deskflow:takeover', async () => { await needDeskflow().takeover(); return featureState(); });

// 聊天里的截图和粘贴的图：存在这台电脑的 userData 里（见 attach.js）
const imagesRoot = () => path.join(app.getPath('userData'), 'chat-images');

function needVision(bot) {
  if (!/^(claude|codex)\//.test(bot.model) && !engine.canSee?.(bot.model)) throw new Error(`${modelName(bot.model)} 看不了图，换个能看图的模型`);
}

const thumbOf = img => {
  const { width, height } = img.getSize();
  return (Math.max(width, height) > 320 ? img.resize(width >= height ? { width: 320 } : { height: 320 }) : img).toDataURL();
};

// 一次只截一张。另起一份截图程序（--capture），跟常驻的那份、别的 Mass 的那份都不相干。
let capture = null;   // { child } 正在选区

function cancelCapture() {
  if (capture?.child) { try { capture.child.kill(); } catch { /* 已经退了 */ } }
}

/** 选区截一张给这个 bot 的聊天。返回 { id, thumb }；用户按 Esc 返回 null */
async function captureShot(botId) {
  if (capture) return null;
  const bot = store.get(dataDir(), botId);
  needRun(bot);
  needVision(bot);
  if (!featureOn('screenshot')) throw new Error('截图在设置里关着');
  if (!fs.existsSync(shotExe())) throw new Error('没有截图程序');
  const id = attach.newId();
  const file = attach.fileFor(imagesRoot(), botId, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  capture = {};
  // 让开用透明而不是隐藏：Mass 还是前台，它起的选区窗口才拿得到键盘（Esc、回车）
  const up = !!win?.isVisible(); win?.setOpacity(0);
  try {
    const code = await new Promise((resolve, reject) => {
      // --parent：万一是旧版的截图程序（不认 --capture），它会安静退出，不会去叫别的 Mass 的那份
      const child = require('child_process').spawn(shotExe(), ['--capture', file, '--delay', '250', '--parent', String(process.pid)], { stdio: 'ignore' });
      capture.child = child;
      child.on('error', reject);
      child.on('exit', resolve);
    });
    if (code === 2 || code === null) return null;
    if (code !== 0 || !fs.existsSync(file)) throw new Error('没截成');
    return { id, thumb: thumbOf(nativeImage.createFromPath(file)) };
  } finally {
    capture = null;
    fs.rmSync(`${file}.part`, { force: true });
    if (win && !win.isDestroyed()) { win.setOpacity(1); if (up) { win.show(); win.focus(); } }
  }
}

handle('shot:capture', id => captureShot(id));
handle('shot:paste', (id, bytes) => {
  needVision(store.get(dataDir(), id));
  const img = nativeImage.createFromBuffer(Buffer.from(bytes));
  if (img.isEmpty()) throw new Error('读不出这张图');
  return { id: attach.save(imagesRoot(), id, img.toPNG()), thumb: thumbOf(img) };
});
handle('shot:drop', (id, imageId) => { attach.drop(imagesRoot(), id, imageId); return true; });
handle('file:add', (id, name, bytes) => {
  const bot = store.get(dataDir(), id);
  needRun(bot);
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(String(name || ''))) needVision(bot);
  return attach.saveFile(imagesRoot(), id, name, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []));
});
handle('file:drop', (id, fileId) => { attach.dropFile(imagesRoot(), id, fileId); return true; });
handle('shot:thumb', (id, imageId) => {
  const img = nativeImage.createFromPath(attach.fileFor(imagesRoot(), id, imageId));
  return img.isEmpty() ? '' : thumbOf(img);
});

/** 聊天截图的快捷键（只在 Mass 窗口里生效），和全局的不能是同一组 */
function checkShotKeys(global, chat) {
  const norm = k => String(k).toLowerCase().split('+').map(x => x.trim()).sort().join('+');
  if (norm(global) === norm(chat)) throw new Error('两个快捷键不能一样');
}

// ---------------------------------------------------------------- 云端机器（Colab，12-22）
// 设置都是这台电脑自己的：colab 开没开、colabCap 每天最多花多少点（用户定，没定就不开机）、colabCli 命令行在哪、colabInboxes 项目自己的收件夹、colabProxy
let colab = null, colabRun = null;
const colabDir = () => path.join(app.getPath('userData'), 'colab');
const colabCli = () => { const f = settings().colabCli || ''; return f && fs.existsSync(f) ? f : ''; };
async function colabProxy() {
  if (settings().colabProxy) return settings().colabProxy;
  if (process.env.HTTPS_PROXY) return process.env.HTTPS_PROXY;
  try { const m = /PROXY ([^;\s]+)/.exec(await require('electron').session.defaultSession.resolveProxy('https://oauth2.googleapis.com')); return m ? `http://${m[1]}` : ''; } catch { return ''; }
}
function applyColab() {
  if (!colab) {
    if (!(settings().colab === true && colabCli())) return;
    fs.mkdirSync(colabDir(), { recursive: true });
    const script = path.join(colabDir(), 'xfer.py');
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'colab-xfer.py')));   // 安装包里的文件 python 读不到，写一份出来
    colabRun = require('./colabrun').make({ exe: colabCli, proxy: colabProxy, script });
    colab = colabMod.make({
      dir: colabDir(), cli: colabRun.cli, xfer: colabRun.xfer, offset: placeOffset,
      config: () => { const s = settings(); return { on: s.colab === true && !!colabCli(), cap: Number(s.colabCap) || 0, inboxes: Array.isArray(s.colabInboxes) ? s.colabInboxes : [] }; },
      notify: (kind, text) => { if (kind === 'cap') notifyUser('Colab 到今天的上限了', text); if (win && !win.isDestroyed()) win.webContents.send('colab', colab?.view()); },
    });
    setInterval(() => colab.tick(), 5000).unref?.();
  }
  colab.tick();
}
const colabView = () => (colab ? colab.view() : { on: false, machines: [], queue: 0, history: [] });
handle('colab:get', () => colabView());
handle('colab:stopAll', async all => { if (colab) await colab.stopAll({ all: !!all }); return colabView(); });
handle('colab:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选 Colab 命令行（colab.exe）', properties: ['openFile'], filters: [{ name: 'colab', extensions: ['exe'] }] });
  if (r.canceled) return featureState();
  if (path.basename(r.filePaths[0]).toLowerCase() !== 'colab.exe') throw new Error('要选 colab.exe');
  const s = settings(); s.colabCli = r.filePaths[0]; saveSettings(s);
  applyColab();
  return featureState();
});
function colabAct({ action, id, inbox, ...job }) {
  if (action === 'status') return { ...colabView(), cap: Number(settings().colabCap) || 0 };
  if (!colab) throw new Error('这台电脑的云端机器没开：请用户在设置里打开');
  if (action === 'send') return colab.send(job);
  if (action === 'result') return colab.result(String(id || ''));
  if (action === 'cancel') { colab.cancel(String(id || '')); return '取消了'; }
  throw new Error('action 只有：send、result、cancel、status');
}

function featureState() {
  const s = settings();
  return {
    orb: orbOn(), keepAwake: featureOn('keepAwake'), screenshot: featureOn('screenshot'), awake: awakeId !== null && powerSaveBlocker.isStarted(awakeId),
    shotHotkey: s.shotHotkey || 'Alt+A', shotDir: s.shotDir || '', chatShotKey: s.chatShotKey || 'Ctrl+Shift+A',
    shotStatus: readJson(shotStatusPath(), null), shotReady: fs.existsSync(shotExe()),
    browser: featureOn('browser'), browserReady: browserReady(), browserState: chrome.state(),
    codex: codexFeature(), claude: claudeFeature(), agy: agyFeature(), deskflow: deskflow ? { ...deskflow.view(), me: device().id } : null,
    zone: zoneOn(), zoneName: calendar.zone(placeOffset()), video: { ready: !!video.find(videoRoot()), ...videoSetup.job },
    colab: s.colab === true, colabReady: !!colabCli(), colabCap: Number(s.colabCap) || 0, colabNow: colabView(),
    mcp: featureOn('mcp'), mcpError: mcpState.error, mcpCommand: featureOn('mcp') ? mcpInfo().command : '',
  };
}

function setFeature(patch) {
  const s = settings();
  for (const k of ['orb', 'keepAwake', 'screenshot', 'browser', 'mcp', 'zone', 'colab']) if (k in patch) s[k] = !!patch[k];
  if ('colabCap' in patch) {
    const n = Number(patch.colabCap);
    if (!(n >= 0 && n <= 1000)) throw new Error('每天最多花多少点，填 0 到 1000 的数');
    s.colabCap = n;
  }
  if ('shotHotkey' in patch) s.shotHotkey = String(patch.shotHotkey || '').trim() || 'Alt+A';
  if ('shotDir' in patch) s.shotDir = String(patch.shotDir || '').trim();
  if ('chatShotKey' in patch) s.chatShotKey = String(patch.chatShotKey || '').trim() || 'Ctrl+Shift+A';
  if ('shotHotkey' in patch || 'chatShotKey' in patch) checkShotKeys(s.shotHotkey || 'Alt+A', s.chatShotKey || 'Ctrl+Shift+A');
  saveSettings(s);
  if ('orb' in patch) setImmediate(applyOrb);
  if ('keepAwake' in patch) applyKeepAwake();
  if ('browser' in patch) applyBrowser();
  if ('mcp' in patch) applyMcp();
  if ('colab' in patch || 'colabCap' in patch) applyColab();
  if (['screenshot', 'shotHotkey', 'shotDir'].some(k => k in patch)) applyScreenshot();
  updateTray();
}

// 开发用：在后台截自己的窗口（不抢前台）
if (!app.isPackaged) handle('dev:shot', async file => { const img = await win.webContents.capturePage(); fs.writeFileSync(file, img.toPNG()); return img.getSize(); });

handle('features:get', () => featureState());
handle('browser:login', url => openBrowserLogin(url));
handle('browser:switch', () => openBrowserSwitch());
handle('features:set', async patch => {
  setFeature(patch || {});
  if (patch?.zone) await askZone().catch(() => { throw new Error('没连上，没查到所在地的时区'); });
  if ('screenshot' in (patch || {}) || 'shotHotkey' in (patch || {})) await new Promise(r => setTimeout(r, 1200));   // 等它把快捷键注册结果写出来
  return featureState();
});
handle('features:chooseShotDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// ---------------------------------------------------------------- 自动更新
// 只对装好的版本：启动时、之后每 15 分钟、电脑睡醒后去 GitHub Release（Mass404/Mass，公开）看有没有新版，有就后台下好（下好以后又出了更新的，换成更新的）；
// 托盘和左下角出现「更新到 x」，点了就装（静默装完自动重启）；不点，空闲够久也会自动装，再不然等下次退出时装。装完重开，冒一句「更新到 x 了」。
// 状态给左下角的版本号用：checking 正在问 / downloading 在下（percent）/ ready 下好了 / latest 刚问过、已是最新
const update = { ready: null, downloading: null, percent: 0, checking: false, latest: false, error: null };
let updater = null, look = null;

function updateChanged() {
  updateTray();
  toPages({ type: 'update' });
}

function initUpdater() {
  if (!app.isPackaged) return;
  updater = require('electron-updater').autoUpdater;
  look = follow(updater, update, updateChanged);   // 不弹通知：左下角出现「更新到 x」，空闲时自动装
  const quiet = () => { look(true); };
  setTimeout(quiet, 20000);
  setInterval(quiet, 15 * 60 * 1000);   // 每 15 分钟问一次：只是读一个很小的 latest.yml
  const logFile = path.join(app.getPath('userData'), 'autoinstall.log');
  const triedFile = path.join(app.getPath('userData'), 'autoinstall.json');   // 开机直接装每个版本只试一次，装不上不反复重启
  setInterval(() => {   // 每分钟看一眼：刚开机还没露面，或者人走开了，且没有 bot 在跑，就把下好的新版装上
    const state = {
      ready: update.ready, idleSeconds: require('electron').powerMonitor.getSystemIdleTime(), activeCount: active.size + ships.count(),
      focused: (!!win && !win.isDestroyed() && win.isFocused()) || !!orb?.isOpen(),
      unseen: startHidden && !winShown, triedOnStart: readJson(triedFile, {}).version,
    };
    const reason = blockReason(state);
    if (reason) { appendLog(logFile, `${app.getVersion()} 不装：${reason}${update.error ? `；上次检查出错：${update.error}` : ''}`); return; }
    const first = lastLook(update);
    if (first !== 'install') { appendLog(logFile, `${app.getVersion()} 先看有没有比 ${update.ready} 更新的`); if (first === 'ask') quiet(); return; }
    if (state.unseen) {
      try { fs.writeFileSync(triedFile, JSON.stringify({ version: update.ready })); }
      catch (e) { appendLog(logFile, `${app.getVersion()} 不装：记不下尝试记录 ${e.message}`); return; }
    }
    appendLog(logFile, `${app.getVersion()} 开始装 ${update.ready}（${state.unseen ? '启动后窗口没露过面' : `空闲 ${state.idleSeconds} 秒`}）`);
    installUpdate();
  }, 60 * 1000);
  require('electron').powerMonitor.on('resume', () => setTimeout(quiet, 15000));   // 睡醒了也问
}

function checkUpdate() {
  if (!updater) throw new Error('开发版不更新');
  return look();
}

handle('update:check', () => checkUpdate());

/** 刚换了新版：说一声。人走开时装的，球旁边那句会一直留到他回来看过 */
let arrived = null;
function sayLanded() {
  const a = arrived; arrived = null; if (!a) return;
  const t = a.at ? new Date(a.at) : new Date();
  notifyUser(`更新到 ${a.version} 了`, `${clock(t)} 装的`, orb ? null : () => showWindow(false));   // 有球：点它就张开
}

function installUpdate() {
  if (!updater || !update.ready) return false;
  quitting = true;
  setImmediate(() => updater.quitAndInstall(true, true));   // 静默装，装完再打开
  return true;
}

handle('update:install', () => installUpdate());

app.on('second-instance', () => showWindow(false));

// ---------------------------------------------------------------- 代理
// 命令行程序（Claude Code、Codex、yt-dlp、agent-browser）只认 HTTPS_PROXY，不认 Windows 系统代理。
// 没设的话从系统代理读出来补上，免得在国内连不上（浏览器授权成功、换令牌却卡死）。
let proxyFromSystem = false;
async function applySystemProxy() {
  if (process.env.HTTPS_PROXY && !proxyFromSystem) return;   // 用户自己设了的不动
  let p = '';
  try { p = await require('electron').session.defaultSession.resolveProxy('https://api.anthropic.com'); } catch { /* 读不到就算了 */ }
  const m = /(?:PROXY|HTTPS)\s+([^;\s]+)/i.exec(p || '');
  if (m) {
    const url = `http://${m[1]}`;
    process.env.HTTPS_PROXY = process.env.HTTP_PROXY = url;
    proxyFromSystem = true;
    const no = new Set(String(process.env.NO_PROXY || '').split(',').map(s => s.trim()).filter(Boolean));
    for (const h of ['localhost', '127.0.0.1', '::1']) no.add(h);   // 登录回调走本机，不能绕到代理上
    process.env.NO_PROXY = [...no].join(',');
  } else if (proxyFromSystem) {
    delete process.env.HTTPS_PROXY; delete process.env.HTTP_PROXY; proxyFromSystem = false;
  }
}

// 上次退出时还在跑的运行：进程早没了，标成失败（还等着另一台交回的记 remote），挂在事上的记一条
function recoverRuns() {
  // 先看投递到一半的（要在 interruptRuns 把它们标成中断之前）
  try { jobQueue.recover(); } catch (e) { console.error('查跨设备投递失败', e.message); }
  try {
    for (const bot of store.list(dataDir())) {
      for (const run of store.interruptRuns(bot, device().id, (r, n) => canResume(bot, r, n))) {
        if (run.resume?.pending) { store.addActivity(bot, 'run', `「${run.title}」被重启打断，接着做`); continue; }
        jobQueue.holdInterrupted(bot, run);
        reportWork(bot, run, run.status === 'remote' ? run.usage : undefined);   // remote：之前几段的用量都记过了
        store.addActivity(bot, 'run', `「${run.title}」出错：${run.text}`);
      }
    }
  } catch (e) { console.error('清理中断的运行失败', e.message); }
}

app.whenReady().then(async () => {
  await applySystemProxy();
  setInterval(applySystemProxy, 5 * 60 * 1000);   // 换了代理也跟上
  // Windows 通知要；开发版用另一个身份，点它的通知不会被当成正式版
  app.setAppUserModelId(app.isPackaged ? 'com.mass404.mass' : 'com.mass404.mass.dev');
  place.setup({ id: device().id, name: device().name, sync: () => !!syncTarget() });
  const settled = () => { try { settle(); } catch (e) { console.error('bot 没搬好', e.message); } };
  settled(); setInterval(settled, 10 * 60 * 1000).unref?.();
  dropSavedPass();
  engine = await import(pathToFileURL(path.join(__dirname, 'engine', 'index.mjs')).href);
  interns.setOwn(Object.fromEntries(ownAis().filter(d => d.free).map(d => [d.id, d.name])));
  await engine.init({ agentDir: agentDir(), own: ownAis(), keys: Object.fromEntries(MODEL_KEYS.map(p => [p, readKey(p)])), codexExe: codexExe(), onModels: () => { registerDevice(); updateFeatures(); tick(); } });
  registerDevice();
  startLink();
  const freshModels = () => engine.refreshModels({ fetch: (url, o) => require('electron').net.fetch(url, o) }).then(changed => { if (changed) { registerDevice(); updateFeatures(); tick(); } }).catch(e => console.error('换模型列表失败', e.message));
  freshModels();
  const shelve = () => { try { todos.tidy(dataDir()); } catch (e) { console.error('待办没收成档', e.message); } }; setTimeout(shelve, 60e3); setInterval(shelve, 6 * 3600e3);   // 做完两周的待办收起来
  setInterval(freshModels, 3600e3);   // 里面自己看过没过一天
  recoverRuns();
  try { sweepDrafts(); } catch (e) { console.error('补交稿子出错', e.message); }
  applyVideo();
  plugReady();
  probeTools().catch(e => console.error('探测工具失败', e.message));
  if (app.isPackaged && settings().autoStart === undefined) setAutoStart(true);
  applyKeepAwake();
  applyScreenshot();
  startDeskflow();
  applyBrowser();
  applyMcp();
  applyColab();
  initUpdater();
  if (orbOn()) { startOrb(); if (!store.list(dataDir()).length || vaultView().prompt && !startHidden) goBig(null); } else open();   // 还没建过 bot、要填同步口令：这些在大窗口里做
  if (app.isPackaged || process.env.MASS_DEV_NOTIFY) arrived = landed({ file: path.join(app.getPath('userData'), 'version.json'), logFile: path.join(app.getPath('userData'), 'autoinstall.log'), version: app.getVersion() });
  if (!orb && arrived) setTimeout(sayLanded, 8000);
  if (app.isPackaged || process.env.MASS_DEV_TRAY) {   // 开发版不挂托盘，免得和装好的那份并排两个图标
    tray = new Tray(trayImage(false));
    tray.on('click', () => showWindow(false));
    updateTray();
  }
  faults.install(faultFile());
  setTimeout(tick, 5000);
  setInterval(tick, 30000);
  const sweepSoon = () => { try { wrapAll(); sweepMedia(); } catch (e) { console.error('素材没清掉', e.message); } };
  setTimeout(sweepSoon, 90e3); setInterval(sweepSoon, 5 * 60e3);
  setInterval(() => { try { ringCalendar(); } catch (e) { console.error('日历提醒出错', e.message); } }, 30000);
  setTimeout(() => feedbacks.tick(), 30e3); setInterval(() => feedbacks.tick(), 10 * 60e3);   // 玩家反馈：填了中转地址的才拉
  const nums = () => { try { steamNums.tick()?.catch(() => {}); } catch (e) { console.error('Steam 的数没取', e.message); } }; setTimeout(nums, 45e3); setInterval(nums, 10 * 60e3);   // 到点才真去取
  setInterval(() => repoAuto.tick().catch(e => console.error('自动提交出错', e.message)), 2 * 60e3);
  setInterval(() => { if (jobQueue.hasOpen()) pollJobs(); }, 15000);   // 有没结束的跨设备的单才勤看
});

app.on('before-quit', () => {
  quitting = leaving = true;
  for (const session of live.values()) { try { session.dispose(); } catch { /* 掐不掉就算了 */ } }   // 不掐的话命令行还在后台接着做，重开后就有两份
  stopScreenshot();
  videoApi.stop();
  outboxOf?.stop();
  plug.stop();
  uploads.stop();
  deskflow?.shutdown();
  const left = colab?.leaving() || [];   // 云端机器开着就一直扣点
  if (left.length) colabRun.stopLater(left);
  cancelCapture();
  for (const id of [...chats.keys()]) closeChat(id);
});

// 有球时窗口能真的关：球被 Alt+F4 关掉会自己摆回来，不算退出
app.on('window-all-closed', () => { if (!orb || quitting) app.quit(); });
