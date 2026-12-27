// 用户自己的 Chrome：bot 不再另开一个浏览器，接到用户平常用的那个上（12-23 用户：「以后都用我的chrome，不要内置浏览器了」）。
// 用户在 Chrome 里开一次开关（chrome://inspect/#remote-debugging），之后 agent-browser 用 --auto-connect 接上，每次接上 Chrome 会弹一次「允许」，由用户点。
// 里面有用户自己开着的页、所有网站的登录：bot 只动自己开的标签页，不断开、不导出登录。
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');

const SWITCH = 'chrome://inspect/#remote-debugging';
const SESSION = 'chrome';   // 和以前自带浏览器的 mass 分开：那个后台进程还在时不会接错
const userData = () => path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data');
const exe = () => [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].find(p => fs.existsSync(p)) || '';

/** none 没装 / off 开关没开 / closed 开关开了、Chrome 没开 / on 能接 */
function state(dir = userData(), has = exe()) {
  if (!has) return 'none';
  if (fs.existsSync(path.join(dir, 'DevToolsActivePort'))) return 'on';
  let on = false;
  try { on = JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8')).devtools?.remote_debugging?.['user-enabled'] === true; } catch { /* 读不到当没开 */ }
  return on ? 'closed' : 'off';
}

const env = () => ({ AGENT_BROWSER_SESSION: SESSION, AGENT_BROWSER_AUTO_CONNECT: '1', AGENT_BROWSER_PIN_TAB: '1', AGENT_BROWSER_IDLE_TIMEOUT_MS: '0' });   // 闲着也不断开：断一次用户就得再点一次允许

/** 命令行里每一次 agent-browser 调用：[{ flags, args }]。引号里的内容当一个词 */
function calls(command) {
  const out = [];
  const re = /(?:^|[\s;&|(`"'\/\\])agent-browser(?:\.exe)?["']?(?=\s|$|[;&|)])/g;
  for (let m; (m = re.exec(command));) {
    const words = [];
    let i = re.lastIndex, w = null, q = '';
    for (; i < command.length; i++) {
      const c = command[i];
      if (q) { if (c === '\\' && q === '"') { w += command[++i] ?? ''; } else if (c === q) q = ''; else w += c; continue; }
      if (c === '"' || c === "'") { q = c; w ??= ''; continue; }
      if (/[;&|\n)<>]/.test(c)) break;
      if (/\s/.test(c)) { if (w !== null) { words.push(w); w = null; } continue; }
      w = (w ?? '') + c;
    }
    if (w !== null) words.push(w);
    re.lastIndex = Math.max(i, re.lastIndex);
    out.push({ flags: words.filter(x => x.startsWith('-')), args: words.filter(x => !x.startsWith('-')), words });
  }
  return out;
}

const STEER = /^--(session|namespace|profile|cdp|auto-connect|no-auto-connect|no-pin-tab|state|restore|session-name|executable-path|engine|provider|relaunch|headed|extension|args)(=|$)/;
const NEVER = {
  close: '这是用户自己的 Chrome，不能 close：会断开，用户得再点一次允许。用完的临时页用 agent-browser tab close <短名>',
  quit: '这是用户自己的 Chrome，不能关', exit: '这是用户自己的 Chrome，不能关',
  connect: '浏览器 Mass 已经接好了，不要自己 connect', cookies: '用户 Chrome 里的登录信息不能读也不能导出', state: '用户 Chrome 里的登录信息不能读也不能导出',
  auth: '不碰账号密码：要登录就停下来告诉用户', profiles: '只用现在接好的这个 Chrome', install: '不用装，浏览器 Mass 已经接好了', upgrade: '不用升级',
  batch: '一条一条跑，不要用 batch', set: '',
};
const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };

/**
 * 这条命令能不能跑：能就返回 ''，不能返回给 bot 看的原因。
 * tabs()：现在开着的标签页 [{ tabId, targetId, label, url }]，查不到返回 null；mine：bot 开过的 targetId
 */
async function refuse(command, { tabs = () => null, mine = new Set() } = {}) {
  const list = calls(String(command || ''));
  if (!list.length) return '';
  if (/AGENT_BROWSER_[A-Z_]+/.test(command)) return '浏览器的设置 Mass 已经配好了，不要改 AGENT_BROWSER_ 开头的变量';
  for (const { flags, args, words } of list) {
    const steer = flags.find(f => STEER.test(f));
    if (steer && args[0] !== 'eval') return `浏览器 Mass 已经接好了，命令里不要加 ${steer.split('=')[0]}`;
    const [sub, op] = args;
    if (NEVER[sub]) return NEVER[sub];
    if (sub === 'set' && op === 'viewport') return '不要改窗口大小：这是用户自己的 Chrome。要整页图用 screenshot --full';
    if (sub !== 'tab') continue;
    if (!op || op === 'list') {   // 转存、接管道、塞进变量都会绕过 hideTabs（12-23 编辑存成文件再读，看到了用户的页）
      if (/[|>`]|\$\(/.test(command.replace(/\d?>&\d|\d?>\s*\/dev\/null|\|\|/g, ''))) return 'tab list 要直接单独跑，不存文件、不接管道、不和别的命令写在一起：里面有用户自己的页，Mass 要先去掉。--json 也是直接跑';
      continue;
    }
    if (op === 'new') { if (!flags.some(f => /^--label(=|$)/.test(f))) return '开新页要起短名：agent-browser tab new --label <短名> <网址>。没有短名的页都当成用户自己的，之后就切不回去了'; continue; }
    const ref = op === 'close' ? args[2] : op === 'keep' ? args[3] : op;
    if (!ref) { if (op === 'close') return '关页要写明关哪个：agent-browser tab close <短名>'; continue; }
    if (!/^(t\d+|[0-9A-F]{32})$/i.test(ref)) continue;   // 短名只有 bot 开的页才有
    const now = await tabs();
    if (!now) return `现在看不到标签页，没法确认 ${ref} 是谁的。先跑一次 agent-browser tab list，再用短名切`;
    const t = now.find(x => x.tabId === ref || x.targetId === ref);
    if (!t) continue;
    const own = x => !!x.label || mine.has(x.targetId);
    // 自己的页里点出来的新页没有短名：同一个网站的可以切过去看，关只能关自己开的
    if (own(t) || (op !== 'close' && hostOf(t.url) && now.some(x => own(x) && hostOf(x.url) === hostOf(t.url)))) continue;
    return `${ref} 是用户自己开的页，不看、不切、不关。只用你自己开的（有短名的）；没有就 agent-browser tab new --label <短名> <网址>`;
  }
  return '';
}

/** tab list 的输出里去掉用户自己的页（标题、网址不给模型看） */
async function hideTabs(command, text, { tabs = () => null, mine = new Set() } = {}) {
  if (!calls(String(command || '')).some(c => c.args[0] === 'tab')) return text;
  if (/^\s*✗/.test(text)) return text;   // 没连上，里面没有标签页
  const now = await tabs();
  if (!now) return '标签页没列出来，再跑一次';
  const theirs = now.filter(t => !t.label && !mine.has(t.targetId));
  if (!theirs.length) return text;
  let out = String(text);
  if (/"targetId"/.test(out)) {
    out = out.split('\n').map(l => { try { const j = JSON.parse(l); if (Array.isArray(j.data?.tabs)) { j.data.tabs = j.data.tabs.filter(t => !theirs.some(x => x.targetId === t.targetId)); return JSON.stringify(j); } } catch { /* 不是整行 JSON */ } return l; }).join('\n');
  }
  const ids = new Set(theirs.map(t => t.tabId));
  let n = 0;
  out = out.split('\n').filter(l => { const m = l.match(/^\s*(?:→\s*)?\[(t\d+)\]/); if (m && ids.has(m[1])) { n++; return false; } return true; }).join('\n');
  return n ? `${out.trimEnd()}\n（另有 ${n} 个是用户自己开的页，不列）\n` : out;
}

/** 现在开着的标签页。连不上时 agent-browser 自己要等十几秒，不在主进程里同步等；到点就当查不到 */
const listTabs = (ab, timeout = 8000) => new Promise(done => {
  if (!ab) return done(null);
  const late = setTimeout(() => done(null), timeout);
  execFile(ab, ['tab', 'list', '--json'], { windowsHide: true, timeout, env: { ...process.env, ...env() } }, (e, out) => {
    clearTimeout(late);
    try { done(JSON.parse(String(out)).data.tabs); } catch { done(null); }
  });
});

/**
 * 接上用户的 Chrome。agent-browser 每次只等 20 秒，那时弹窗就作废了，用户来不及点：这里先提醒，再一遍遍试，弹窗一直在。
 * 返回 ''（接上了，或者是别的毛病，让命令自己去报）/ 'no'（用户点了不允许）/ 'late'（等到头没人点）
 */
async function connect(ab, { onAsk = () => {}, wait = 240000, run, now = Date.now, soon = 2500 } = {}) {
  const once = run || (() => new Promise(done => execFile(ab, ['tab', 'list', '--json'], { windowsHide: true, timeout: 40000, env: { ...process.env, ...env() } }, (e, out, err) => done(e ? String(err || out || e.message) : ''))));
  const start = now();
  let told = false;
  const tell = () => { if (!told) { told = true; onAsk(); } };
  for (;;) {
    const at = now(), timer = setTimeout(tell, soon);
    const text = await once();
    clearTimeout(timer);
    const asking = /waiting for remote-debugging approval/.test(text);
    if (!asking && !/no response came back/.test(text)) return '';
    if (asking && now() - at < 15000) return 'no';   // 没等满就断了：用户点了不允许，别再弹
    tell();
    if (now() - start >= wait) return 'late';
  }
}

/** 命令里要按的按钮：[{ text: 命令里写着的字, ref: 没写就去页上看 }] */
const PRESS = /^(click|dblclick|tap)$/;
function presses(command) {
  const out = [];
  for (const { args } of calls(String(command || ''))) {
    if (PRESS.test(args[0]) && args[1]) { const m = /^(?:text=|.*:has-text\(["']?|.*:text(?:-is)?\(["']?)([^"')]+)/.exec(args[1]); out.push(m ? { text: m[1] } : { ref: args[1] }); }
    else if (args[0] === 'find' && args.some(a => PRESS.test(a))) out.push({ text: args[1] === 'role' ? args.filter(a => a !== args[2]).slice(2).find(a => !PRESS.test(a)) || '' : args[2] || '' });
  }
  return out.filter(x => x.text || x.ref);
}
// 环境照 bot 的来（main.js 的 applyBrowser 设好了）：用户没开「用我的 Chrome」时，这里也不去碰它
const say = (ab, args, timeout = 6000) => new Promise(done => (ab ? execFile(ab, args, { windowsHide: true, timeout }, (e, out) => done(e ? '' : String(out).trim())) : done('')));
/** 按钮上的字；图标按钮看它的说明。看不到就当没有 */
const textOf = async (ab, ref) => (await say(ab, ['get', 'text', ref])) || say(ab, ['get', 'attr', ref, 'aria-label']);
const siteOf = async ab => hostOf(await say(ab, ['get', 'url']));

module.exports = { presses, textOf, siteOf, connect, SWITCH, SESSION, exe, state, env, calls, refuse, hideTabs, listTabs, userData };
