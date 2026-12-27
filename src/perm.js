// 权限按动作问（12-27 用户定的「按动作问」）：平常读写文件不问，收不回的事才停下来问。
//   直接做：读；写新文件；改自己文件夹、项目、git 仓库里的；删自己文件夹里的、这次新建的、仓库里提交过的。
//   问用户：删掉找不回的、改别处已有的文件、推代码、往外发、发布、装软件、改电脑设置、看 AppData 这类地方、外面服务里会改东西的工具。
//   一律不让：密码钥匙和登录文件、Mass 自己的设置和授权、用户划掉的文件夹、关掉安全防护、付钱、在网页上点发布。
// 和 boundary.js 一样是护栏，不是隔离：脚本文件里做的事看不见。Codex 的 bot 命令不经过这里，靠它自己的沙盒（只能写自己的文件夹）。
// 点过「以后都允许」的和划掉的文件夹，一台电脑一份：数据目录/perm/<设备>.json { always: [{ kind, key, at }], never: [文件夹] }
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const boundary = require('./boundary');

const ONCE = '这次允许', ALWAYS = '以后都允许', DENY = '不允许';   // 两台之间认的就是这几个字，不改
const same = p => path.resolve(p).toLowerCase();
const inside = (p, root) => { const r = path.relative(same(root), same(p)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const within = (p, roots) => roots.filter(Boolean).some(r => inside(p, r));
const stat = p => { try { return fs.statSync(p); } catch { return null; } };
const git = (cwd, ...a) => { try { return execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

// ---------------------------------------------------------------- 存
const fileOf = (dataDir, device) => path.join(dataDir, 'perm', `${String(device).replace(/[^\w-]/g, '') || 'me'}.json`);
function load(dataDir, device) {
  let j = {};
  try { j = JSON.parse(fs.readFileSync(fileOf(dataDir, device), 'utf8')); } catch { /* 还没有 */ }
  return { always: (Array.isArray(j.always) ? j.always : []).filter(x => x?.kind && x.key), never: (Array.isArray(j.never) ? j.never : []).filter(x => typeof x === 'string' && x) };
}
function store(dataDir, device, v) {
  const f = fileOf(dataDir, device);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(v, null, 2));
  return v;
}
/** 点了「以后都允许」 */
function always(dataDir, device, grant) {
  const v = load(dataDir, device);
  for (const key of grant.keys) if (!v.always.some(x => x.kind === grant.kind && x.key.toLowerCase() === key.toLowerCase())) v.always.push({ kind: grant.kind, key, at: new Date().toISOString() });
  return store(dataDir, device, v);
}
/** 设置页：去掉一条「以后都允许」；划掉、放回一个文件夹 */
function drop(dataDir, device, kind, key) { const v = load(dataDir, device); v.always = v.always.filter(x => !(x.kind === kind && x.key === key)); return store(dataDir, device, v); }
function never(dataDir, device, folder, on) {
  const v = load(dataDir, device), f = path.resolve(String(folder || ''));
  v.never = v.never.filter(x => x.toLowerCase() !== f.toLowerCase());
  if (on) v.never.push(f);
  return store(dataDir, device, v);
}
const FOLDER = new Set(['delete', 'change', 'look']);   // 这几类的 key 是文件夹，里面的都算
const covers = (g, kind, key) => g.kind === kind && (FOLDER.has(kind) && path.isAbsolute(g.key) && path.isAbsolute(key) ? inside(key, g.key) : g.key.toLowerCase() === key.toLowerCase());
/** 「这次允许」「不允许」只管卡片上写着的那几样；「以后都允许」管到它们所在的文件夹 */
const exact = a => (a.files?.length && a.files.length <= 50 ? a.files : a.keys);
const granted = (list, a) => a.keys.length > 0 && (a.keys.every(k => list.some(g => covers(g, a.kind, k))) || exact(a).every(k => list.some(g => covers(g, a.kind, k))));
const deep = keys => keys.every(k => path.resolve(k).split(path.sep).filter(Boolean).length > 2);   // D:\\Project 这么大的，不给「以后都允许」

// ---------------------------------------------------------------- 哪些地方不能碰
// 看名字就是密码、钥匙、登录的
const SECRET = /^(?:\.env(?:\.(?!example$|sample$|template$|dist$)[\w-]+)*|(?!cacert|ca-|roots?\.)[\w.-]+\.(?:pem|pfx|p12|jks|keystore|kdbx|ppk)|id_(?:rsa|dsa|ecdsa|ed25519)|\.netrc|_netrc|\.git-credentials|credentials(?:\.json|\.ya?ml)?|auth\.json|secrets?\.(?:json|ya?ml|txt)|(?:[\w-]*[_-])?key(?:s|-backup)?\.txt|token\.txt|cookies(?:\.sqlite|\.txt|\.json)?|login data|login\.vdf)$/i;
const HOME_NEVER = ['.ssh', '.aws', '.azure', '.kube', '.gnupg', '.docker', '.claude', '.claude.json', '.codex', '.gemini', '.pi', '.grokbot', '.workbuddy', '.workbuddy-key-fallback', '.dsh', '.modelscope', '.npmrc', '.mass', '.config/gh', '.config/gcloud', 'Documents/WeChat Files', 'Documents/xwechat_files', 'Documents/Tencent Files'];
const APP_NEVER = ['Google/Chrome/User Data', 'Microsoft/Edge/User Data', 'BraveSoftware', 'Mozilla', 'Microsoft/Credentials', 'Microsoft/Protect', 'Microsoft/Vault', 'Microsoft/Crypto', 'GitHub CLI', 'gcloud', 'Claude', 'Claude-Data', 'Grok Bot', 'Codex', 'discord', 'Telegram Desktop', 'Tencent', 'xdg.config', 'Bitwarden', '1Password'];
const HOME_OK = ['.nuget', '.dotnet', '.cache', '.cargo', '.rustup', '.gradle', '.m2', '.npm', '.vscode'];
const APP_OK = ['Local/Temp', 'Local/Programs', 'Local/Microsoft/WinGet', 'Local/Microsoft/WindowsApps', 'Local/npm-cache', 'Roaming/npm'];
const SHELF = { data: ['brand', 'kb', 'gear', 'plugins'], local: ['editorial-media', 'plugins', 'received'] };   // Mass 里大家都能看的几个文件夹
// 改了就等于给自己开权限的，谁也不能写；带登录和钥匙的，看也不行
const GATES = /^(?:perm(?:\/|$)|bots\/[^/]+\/(?:bot|place)\.json$|bots\/[^/]+\/at(?:\/|$)|jobs\/[^/]+\/ctl(?:\/|$)|settings\.json$|version\.json$)/i;
const LOCKED = /^(?:settings|secrets|keys|mcp|github|outside[\w-]*|device)\.json$|^devices(?:\/|$)|^release\/(?:keys|steamkeys|contacts)/i;

/**
 * 一个路径在哪类地方：'' 随便用 / 'no' 不能碰 / 'gate' 只能看不能改 / 'mass' Mass 自己的 / 'look' 要问
 * at: { home, data, local, app, never: 用户划掉的, roots: 已经给它的 }
 */
function zone(p, at) {
  const rel = root => (root && inside(p, root) ? path.relative(root, p).replace(/\\/g, '/') : null);
  if (SECRET.test(path.basename(p)) || within(p, at.never || [])) return 'no';
  for (const [k, root] of [['data', at.data], ['local', at.local]]) {
    const r = rel(root);
    if (r === null) continue;
    if (LOCKED.test(r)) return 'no';
    if (GATES.test(r)) return 'gate';
    if (within(p, at.roots || [])) return '';
    return SHELF[k].some(s => inside(p, path.join(root, s))) ? 'shelf' : 'mass';
  }
  const h = rel(at.home), under = (r, list) => list.some(s => (r + '/').toLowerCase().startsWith(s.toLowerCase() + '/'));
  const app = h !== null && /^AppData(\/|$)/i.test(h) ? h.replace(/^AppData\/?/i, '') : null;
  if (h !== null && under(h, HOME_NEVER)) return 'no';
  if (app !== null && under(app.replace(/^(?:Local|LocalLow|Roaming)\//i, ''), APP_NEVER)) return 'no';
  if (/^[a-z]:\/(?:ProgramData\/cloudflared|Windows\/System32\/config)(\/|$)/i.test(p.replace(/\\/g, '/'))) return 'no';
  if (within(p, at.roots || [])) return '';
  if (rel(at.app) !== null) return 'mass';
  if (app !== null) return under(app, APP_OK) ? '' : 'look';
  if (h !== null) return h.startsWith('.') && !under(h, HOME_OK) ? 'look' : '';
  return at.home && inside(p, path.dirname(at.home)) && !/^public$/i.test(path.relative(path.dirname(at.home), p).split(path.sep)[0] || 'public') ? 'look' : '';   // 别的 Windows 用户的
}
const SYSTEM = () => [process.env.SystemRoot || 'C:\\Windows', process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData];

// ---------------------------------------------------------------- 拆命令
/** 一行命令拆成一条条：[{ words, to: 写进哪些文件, pipe: 前面有管道 }]。引号里的当一个词 */
function split(command, ps = false) {
  const s = String(command), out = [], more = [];
  let words = [], to = [], w = null, q = '', pipe = false, redir = false;
  const word = () => { if (w !== null) { if (redir) { if (!/^(&\d|\/dev\/null|\$null|nul)$/i.test(w)) to.push(w); redir = false; } else words.push(w); w = null; } };
  const end = next => { word(); redir = false; if (words.length || to.length) out.push({ words, to, pipe }); words = []; to = []; pipe = next; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) { if (ps && q === "'" && s[i + 1] === "'") { w += "'"; i++; } else q = ''; continue; }
      if (q === '"' && c === (ps ? '`' : '\\') && /["\\$`]/.test(s[i + 1] || '')) { w += s[++i]; continue; }
      if (q === '"' && c === '$' && s[i + 1] === '(') { const e = close(s, i + 1); more.push(s.slice(i + 2, e)); w += '$()'; i = e; continue; }
      w += c; continue;
    }
    if (c === '"' || c === "'") { q = c; w ??= ''; continue; }
    if (c === (ps ? '`' : '\\') && s[i + 1] === '\n') { i++; continue; }
    if (!ps && c === '\\' && s[i + 1] !== undefined && !/[\w.*]/.test(s[i + 1])) { w = (w ?? '') + s[++i]; continue; }   // D:\x 里的反斜杠留着
    if (c === '#' && w === null) { while (i < s.length && s[i] !== '\n') i++; i--; continue; }
    if (c === '$' && s[i + 1] === '(') { const e = close(s, i + 1); more.push(s.slice(i + 2, e)); w = (w ?? '') + '$()'; i = e; continue; }
    if (c === '|' && s[i + 1] !== '|') { end(true); continue; }
    if (c === '$' && s[i + 1] === '{') { const e = s.indexOf('}', i); w = (w ?? '') + s.slice(i, e < 0 ? s.length : e + 1); i = e < 0 ? s.length : e; continue; }
    if (c === '&' && s[i + 1] === '>') continue;
    const brace = (c === '{' && (ps || /\s/.test(s[i + 1] || ' '))) || (c === '}' && (ps || w === null));   // bash 里 {a,b}.png 是一个词
    if (/[;\n()]/.test(c) || brace || (c === '&' && s[i - 1] !== '>') || c === '|' || (c === '`' && !ps)) { if (c === '|' || (c === '&' && s[i + 1] === '&')) i++; end(false); continue; }
    if (c === '>') { if (/^\d$|^\*$/.test(w || '')) w = null; word(); if (s[i + 1] === '>') i++; if (s[i + 1] === '&') { i += 2; continue; } redir = true; continue; }
    if (c === '<') { word(); continue; }
    if (/\s/.test(c)) { word(); continue; }
    w = (w ?? '') + c;
  }
  end(false);
  for (const x of more) out.push(...split(x, ps));
  return out;
}
/** 从左括号找到配对的右括号 */
function close(s, i) { let n = 0; for (; i < s.length; i++) { if (s[i] === '(') n++; else if (s[i] === ')' && !--n) return i; } return s.length; }

const SKIP = new Set(['sudo', 'time', 'nohup', 'command', 'exec', 'then', 'do', 'else', 'if', 'while', 'until', '!', 'call', 'env', 'builtin', 'start']);
const name = w => path.win32.basename(String(w || '')).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
const SHELLS = { bash: /^-\w*c$/, sh: /^-\w*c$/, zsh: /^-\w*c$/, cmd: /^\/[ck]$/i, powershell: /^-(c|command)$/i, pwsh: /^-(c|command)$/i };
const CODE = { node: /^(-e|-p|--eval|--print)$/, python: /^-c$/, python3: /^-c$/, py: /^-c$/, bun: /^-e$/, deno: /^eval$/ };

/** 每条命令：{ verb, args, to, pipe, cwd, prev, code }。cd 跟着走，算不出的文件夹记 null；变量能认的换掉 */
function steps(command, cwd, ps, depth = 0) {
  const { main, bodies } = heredocs(command), out = [], vars = new Map(Object.entries({ HOME: os.homedir(), TEMP: os.tmpdir(), TMP: os.tmpdir(), TMPDIR: os.tmpdir(), USERPROFILE: os.homedir() }));
  let at = cwd;
  const fill = w => String(w).replace(/\$(?:env:)?\{?(?:env:)?(\w+)\}?/gi, (all, k) => (/^pwd$/i.test(k) && at ? at : vars.get(k) ?? vars.get(k.toUpperCase()) ?? all));
  for (const x of split(main, ps)) {
    let words = x.words.map(fill), to = x.to.map(fill);
    const raw = x.words;
    if (ps && /^\$\w+$/.test(raw[0] || '') && raw[1] === '=') { if (raw.length === 3) vars.set(raw[0].slice(1), words[2]); words = words.slice(2); }
    while (words.length && (SKIP.has(name(words[0])) || /^[A-Za-z_]\w*=/.test(words[0]))) { const m = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[0]); if (m) vars.set(m[1], m[2]); words = words.slice(1); }
    if (!words.length) { if (to.length) out.push({ verb: '', args: [], to, cwd: at }); continue; }
    let verb = name(words[0]), args = words.slice(1);
    if (verb === 'timeout' && !ps) { while (args.length && /^(-|\d)/.test(args[0])) args = args.slice(1); verb = name(args[0]); args = args.slice(1); }
    if (verb === 'xargs') { while (/^-/.test(args[0] || '')) args = args.slice(/^-[InPLd]$/.test(args[0]) ? 2 : 1); verb = name(args[0]); args = [...args.slice(1), ...(verb === 'rm' ? ['$xargs'] : [])]; }
    const flag = SHELLS[verb], at2 = flag ? args.findIndex(a => flag.test(a)) : -1;
    if (at2 >= 0 && depth < 4) { out.push(...steps(args.slice(at2 + 1).join(' '), at, /^p/.test(verb), depth + 1)); continue; }
    if (['cd', 'set-location', 'sl', 'pushd', 'push-location', 'chdir'].includes(verb)) {
      const t = args.filter(a => !/^(-\w+|\/d|--)$/i.test(a))[0];
      at = t === undefined ? (ps ? at : os.homedir()) : at && !/[$`%*]/.test(t) && t !== '-' ? boundary.toNative(t, at) : null;
      continue;
    }
    const code = CODE[verb] ? args[args.findIndex(a => CODE[verb].test(a)) + 1] : '';
    out.push({ verb, args, to, pipe: x.pipe, cwd: at, prev: x.pipe ? out.at(-1) : null, ...(CODE[verb] && args.some(a => CODE[verb].test(a)) ? { code } : {}) });
  }
  for (const b of bodies) { if (/^(?:bash|sh|zsh)$/.test(b.verb)) out.push(...steps(b.body, at, false, depth + 1)); else if (CODE[b.verb]) out.push({ verb: b.verb, args: [], to: [], cwd: at, code: b.body }); }
  return out;
}
/** <<EOF 的正文：喂给解释器的另外看，写进文件的只是文字 */
function heredocs(command) {
  const bodies = [];
  const main = String(command).replace(/<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g, (all, q, tag, tail, body, i, s) => {
    const head = s.slice(s.lastIndexOf('\n', i - 1) + 1, i).split(/[|;&]/).pop().trim();
    bodies.push({ verb: name(head.split(/\s+/)[0]), body });
    return tail;
  }).replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "''");   // PowerShell 的 @'…'@
  return { main, bodies };
}

// ---------------------------------------------------------------- 认动作
const PS_VALUE = /^-(filter|include|exclude|erroraction|ea|warningaction|credential|stream|encoding|depth|width|value|itemtype|newname|informationaction)$/i;
/** 去掉开关，剩下要动的东西；逗号连着的拆开 */
const things = (args, verb) => {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (PS_VALUE.test(args[i])) { i++; continue; }
    if (/^-/.test(args[i]) || (/^(del|erase|rd|rmdir)$/.test(verb) && /^\/[a-z](:|$)/i.test(args[i]))) continue;
    out.push(...args[i].split(',').filter(Boolean));
  }
  return out;
};
const LOCAL = /^(localhost|127\.|\[?::1|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|.*\.local(host)?$|.*\.test$)/i;
const host = args => {
  for (const re of [/^(?:https?|ftp|sftp|ssh):\/\/(?:[^/@]*@)?(\[[^\]]+\]|[^/:?#]+)/i, /^((?:localhost|[\w-]+(?:\.[\w-]+)+)(?=:\d+|\/))/i]) for (const a of args) { const m = re.exec(a); if (m) return m[1].toLowerCase(); }
  return '';
};
const DELETE = new Set(['rm', 'del', 'erase', 'rmdir', 'rd', 'unlink', 'shred', 'remove-item', 'ri', 'rimraf']);
const WRITE = { 'set-content': 1, 'sc': 1, 'add-content': 1, 'ac': 1, 'out-file': 1, 'clear-content': 1, tee: 9, 'tee-object': 1, truncate: 9 };
const MOVE = new Set(['mv', 'move', 'move-item', 'mi', 'rename-item', 'ren', 'rni']), COPY = new Set(['cp', 'copy', 'copy-item', 'cpi', 'xcopy']);
const PUBLISH = [[/^(npm|pnpm|yarn)$/, /^publish$/], [/^twine$/, /^upload$/], [/^cargo$/, /^publish$/], [/^docker$/, /^push$/], [/^wrangler$/, /^(deploy|publish|pages|delete|secret|versions|rollback)$/], [/^vercel$/, /^(deploy|--prod|promote)$/], [/^netlify$/, /^deploy$/], [/^firebase$/, /^deploy$/], [/^butler$/, /^push$/]];
const GH = /^(release (create|upload|delete|edit)|pr (create|merge|close|comment|review|edit|reopen)|issue (create|comment|close|edit|delete|reopen)|repo (create|delete|edit|rename|archive|sync)|workflow (run|enable|disable)|run (rerun|cancel|delete)|secret (set|delete)|variable (set|delete)|gist (create|edit|delete)|label (create|edit|delete))\b/;
// 关安全防护、毁整块盘的：不问，直接不让
const NEVER = [
  [s => /^(set|add|remove)-mppreference$/.test(s.verb), '不能动 Windows 的杀毒设置'],
  [s => (s.verb === 'netsh' && /advfirewall.*(off|delete|add)/i.test(s.args.join(' '))) || /^(set|new|remove|disable)-netfirewall/.test(s.verb), '不能动防火墙'],
  [s => ['format', 'format-volume', 'diskpart', 'clear-disk', 'bcdedit', 'cipher'].includes(s.verb) && !(s.verb === 'cipher' && !/\/w/i.test(s.args.join(' '))), '不能动磁盘和启动设置'],
  [s => s.verb === 'vssadmin' && /delete/i.test(s.args.join(' ')), '不能删系统的备份'],
  [s => s.verb === 'set-executionpolicy', '不能放宽脚本限制'],
];
const systemOf = ({ verb, args }) => {
  const a = args.join(' '), one = (args[0] || '').toLowerCase();
  if (['winget', 'choco', 'scoop'].includes(verb) && /^(install|uninstall|upgrade|update|remove)$/.test(one)) return ['install', a];
  if (verb === 'msiexec' || ['install-module', 'install-package', 'add-appxpackage', 'remove-appxpackage'].includes(verb)) return ['install', a];
  if (['npm', 'pnpm', 'yarn'].includes(verb) && /^(i|install|add|uninstall|remove|rm|update)$/.test(one) && /(^|\s)(-g|--global)(\s|$)/.test(a)) return ['install', a];
  if (verb === 'reg' && /^(add|delete|import|restore|load|copy)$/.test(one)) return ['system', a];
  if (/^(set|new|remove|rename)-itemproperty$|^(new|remove)-item$/.test(verb) && /\b(HK(LM|CU|CR|U)|Registry):{0,2}/i.test(a)) return ['system', a];
  if (verb === 'setx' || (verb === 'netsh' && /\b(set|add|delete|reset)\b/i.test(a)) || (verb === 'powercfg' && /^[-/](change|x|setactive|s|h|hibernate|setacvalueindex|setdcvalueindex|import|delete)/i.test(one))) return ['system', a];
  if ((verb === 'schtasks' && /\/(create|delete|change)/i.test(a)) || /^(register|unregister|set|disable|enable)-scheduledtask$/.test(verb)) return ['system', a];
  if ((verb === 'sc' && /^(create|config|delete|stop|start)$/.test(one)) || /^(new|set|stop|remove)-service$/.test(verb)) return ['system', a];
  if (['icacls', 'takeown', 'set-acl', 'new-localuser', 'set-dnsclientserveraddress', 'shutdown', 'restart-computer', 'stop-computer'].includes(verb)) return ['system', a];
  if (verb === 'net' && /^(user|localgroup|share|stop|start)$/.test(one) && args.length > 1) return ['system', a];
  return null;
};
/** 会往外发东西的网络命令：返回 { host } */
function sending({ verb, args }) {
  const a = args.join(' ');
  if (['ssh', 'scp', 'sftp', 'rsync'].includes(verb)) {
    const t = args.find(x => /^[\w.-]+@[\w.-]+/.test(x) || (/^[\w.-]+:(?![\\/]{0,2}$)/.test(x) && !/^[a-z]:/i.test(x))) || (verb === 'ssh' ? args.filter(x => !x.startsWith('-'))[0] : '');
    return t ? { host: t.replace(/^.*@/, '').split(':')[0].toLowerCase() } : null;
  }
  if (verb === 'send-mailmessage') return { host: '邮件' };
  const curl = verb === 'curl' && args.some((x, i) => /^(-d|--data[\w-]*|-F|--form[\w-]*|-T|--upload-file|--json|--url-query)(=|$)/.test(x) || /^-[a-zA-Z]*[dFT]$/.test(x) || (/^(-X|--request)$/.test(x) && !/^(GET|HEAD|OPTIONS)$/i.test(args[i + 1] || '')) || /^-X(?!GET|HEAD)\w+/i.test(x));
  const get = verb === 'curl' && args.some(x => x === '-G' || x === '--get');
  const wget = verb === 'wget' && /--(post|body|method=(?!get))/i.test(a);
  const web = /^(invoke-webrequest|invoke-restmethod|iwr|irm)$/.test(verb) && (args.some((x, i) => /^-m(ethod)?$/i.test(x) && !/^(get|head|options)$/i.test(args[i + 1] || '')) || /(^|\s)-(body|infile|form)(\s|$)/i.test(a));
  return (curl && !get) || wget || web ? { host: host(args) } : null;
}
/** 仓库的远程地址，写成 主人/仓库；不带登录信息。local = 推到本机的文件夹 */
function remoteOf(cwd, want = '') {
  const url = /[/\\:]/.test(want) ? want : (git(cwd, 'remote', 'get-url', '--push', want || (git(cwd, 'config', '--get', `branch.${(git(cwd, 'branch', '--show-current') || '').trim()}.remote`) || 'origin').trim()) || '').trim();
  if (!url) return { name: want || '远程', local: false };
  if (/^(file:|[a-zA-Z]:[\\/]|[\\/.])/.test(url)) return { name: url, local: true };
  const m = /^(?:[a-z+]+:\/\/)?(?:[^/@]*@)?([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/i.exec(url);
  return { name: m ? (m[1].toLowerCase() === 'github.com' ? m[2] : `${m[1]}/${m[2]}`) : '远程', local: false };
}

// 没了能再生成的
const REMAKE = /(^|[\\/])(node_modules|__pycache__|\.godot|\.next|\.cache|\.pytest_cache|coverage|obj)([\\/]|$)|\.(pyc|tmp)$/i;
/** 删了找不找得回：不存在、能再生成、这次新建的、仓库里提交过又没改动 */
function recoverable(p, since) {
  const s = stat(p);
  if (!s || REMAKE.test(p)) return true;
  if (since && s.birthtimeMs >= since) return true;
  const dir = s.isDirectory() ? p : path.dirname(p);
  if (stat(path.join(dir, '.git')) && s.isDirectory()) return false;   // 整个仓库连提交记录一起删，找不回
  if (git(dir, 'rev-parse', '--is-inside-work-tree')?.trim() !== 'true') return false;
  const rel = s.isDirectory() ? '.' : path.basename(p), dirty = git(dir, 'status', '--porcelain', '--ignored', '--', rel);
  return dirty === '' && !!git(dir, 'ls-files', '--', rel)?.trim();
}
const repoOf = p => { for (let d = stat(p)?.isDirectory() ? p : path.dirname(p); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return d; if (d === path.dirname(d)) return ''; } };

/** 要动的东西换成本机路径。通配的算那个文件夹；算不出来（变量、没认出的 cd）返回 null */
function locate(t, cwd) {
  if (/\$|`|%\w+%/.test(t)) return null;
  const g = t.search(/[*?[]/);
  if (g >= 0) t = t.slice(0, g).replace(/[^\\/]*$/, '') || '.';
  if (!cwd && !/^([a-zA-Z]:|\/[a-zA-Z]\/|~|\/tmp)/.test(t)) return null;
  return boundary.toNative(t, cwd || os.homedir());
}

/**
 * 一次工具调用。返回 null（直接做）/ { no: 原因 } / { ask: { kind, keys, what, detail, always, tip } }
 * env: { cwd, own: 自己的文件夹们, roots: 给过它的, shared: 项目文件夹, since: 这次从什么时候开始, at: zone 要的, granted: [{kind,key}], said: 用户这次说的话 }
 */
function judge(tool, input, env) {
  const isCmd = tool === 'bash' || tool === 'powershell', ps = tool === 'powershell', cmd = isCmd ? String(input?.command || '') : '';
  const own = [...(env.own || []), os.tmpdir()], since = env.since || 0, at = { ...env.at, roots: [...(env.roots || []), ...own] };
  const list = isCmd ? steps(cmd, env.cwd, ps) : [], asks = [];
  const readOnly = isCmd ? list.every(s => !s.to.length && LOOKERS.test(s.verb) && !deleting(s)) : ['read', 'grep', 'find', 'ls'].includes(tool);
  // 1 碰到的每个路径：不能碰的、Mass 自己的、要问的
  const seen = isCmd ? { ...input, command: homes(cmd, ps) } : input;
  for (const { path: p, folder } of boundary.paths(tool, seen, { cwd: env.cwd, ownOutputs: !['write', 'edit'].includes(tool) })) {
    const z = zone(p, at);
    if (z === 'no') return { no: within(p, at.never || []) ? `${p} 在用户划掉的文件夹里，不能碰。不要换别的办法，缺什么在交回里说` : `${p} 是密码、钥匙、登录或者这类东西，不能碰。不要换别的办法，缺什么跟用户说` };
    if (z === 'gate' && !readOnly) return { no: `${p} 是 Mass 的设置，只能看，要改由用户在 Mass 里改` };
    if (z === 'mass' || (z === 'shelf' && ['write', 'edit'].includes(tool))) return { no: `${p} 是 Mass 自己的东西，不归你动。要的内容用 Mass 的工具拿（页面、待办、条目、记忆、同事）；拿不到就在交回里说缺哪个` };
    if (z === 'look' && stat(folder)) asks.push({ kind: 'look', keys: [folder], what: `看 ${p}`, always: `看 ${folder}`, tip: '那里放着别的软件的数据，先想想是不是真要' });
  }
  if (isCmd && /(?:^|[\s"'=/\\])\.env(?:\.(?!example|sample|template)\w+)?(?=$|[\s"';|&)])/.test(cmd) && /\b(cat|type|less|more|head|tail|grep|rg|sed|awk|get-content|gc|cp|copy|curl|source)\b/i.test(cmd)) return { no: '.env 里是钥匙，不能看也不能复制。程序自己会读它，要改哪一项跟用户说' };
  // 2 改别处已有的文件、往系统文件夹里写
  const writes = [];
  if (tool === 'write' || tool === 'edit') { const [t] = boundary.paths(tool, input, { cwd: env.cwd }); if (t) writes.push(t.path); }
  for (const s of list) {
    const t = things(s.args, s.verb), put = x => { const p = locate(x, s.cwd); if (p) writes.push(p); };
    s.to.forEach(put);
    if (WRITE[s.verb]) t.slice(0, WRITE[s.verb]).forEach(put);
    else if (s.verb === 'sed' && s.args.some(a => /^(-i|--in-place)/.test(a))) t.slice(1).forEach(put);
    else if (MOVE.has(s.verb)) t.forEach(put);
    else if (COPY.has(s.verb)) { const p = t.length > 1 && locate(t.at(-1), s.cwd); if (p) for (const f of stat(p)?.isDirectory() ? t.slice(0, -1).map(x => path.join(p, path.basename(x))) : [p]) writes.push(f); }
  }
  const change = new Map();
  for (const p of writes) {
    if (['no', 'gate', 'mass', 'shelf'].includes(zone(p, at))) return { no: `${p} 不能改。要改跟用户说` };
    if (within(p, [...own, ...(env.roots || [])])) continue;
    if (within(p, SYSTEM())) { asks.push({ kind: 'system', keys: [`write:${path.dirname(p)}`], what: `往系统文件夹里写：${p}`, always: '' }); continue; }
    const s = stat(p);
    if (!s || (since && s.birthtimeMs >= since) || within(p, env.shared || []) || repoOf(p)) continue;
    change.set(s.isDirectory() ? p : path.dirname(p), [...(change.get(s.isDirectory() ? p : path.dirname(p)) || []), p]);
  }
  if (change.size) { const files = [...change.values()].flat(); asks.push({ kind: 'change', keys: [...change.keys()], files, what: `改 ${few(files)}`, always: deep([...change.keys()]) ? `改 ${few([...change.keys()])} 里的文件` : '', tip: '想留着原来的，就在你自己的文件夹里另存一份再改' }); }
  // 3 命令
  for (const s of list) {
    const bad = NEVER.find(([is]) => is(s));
    if (bad) return { no: `${bad[1]}。真要的话由用户自己做` };
    const sys = systemOf(s), line = brief(`${s.verb} ${s.args.join(' ')}`);
    if (sys) { asks.push({ kind: sys[0], keys: [`${s.verb} ${sys[1]}`.slice(0, 300)], what: `${sys[0] === 'install' ? '装或卸软件' : '改电脑设置'}：${line}`, always: '' }); continue; }
    const gone = deleting(s) || (ps && s === list[0] && /\]::Delete\(|\.Delete\(\s*(?:\$true\s*)?\)|clear-recyclebin/i.test(cmd) ? ['$'] : null);
    if (gone) {
      if (gone.repo) { if (git(gone.repo, 'status', '--porcelain')?.trim() !== '') asks.push({ kind: 'delete', keys: [`git:${gone.repo}`], what: `丢掉 ${gone.repo} 里没提交的改动：${line}`, always: '', tip: '先 git stash 存起来再做，就不用问' }); }
      else {
        const all = gone.map(t => ({ t, p: locate(t, s.cwd) })), kept = all.find(({ p }) => p && (['no', 'gate', 'mass', 'shelf'].includes(zone(p, at)) || (at.never || []).some(n => inside(n, p))));
        if (kept) return { no: `${kept.p} 不能删。要删跟用户说` };
        const lost = all.filter(({ p }) => !p || !(own.some(r => inside(p, r) && same(p) !== same(r)) || recoverable(p, since)));
        if (lost.length) {
          const sure = lost.every(x => x.p), wide = lost.some(x => x.p && boundary.tooWide(x.p, [env.at.data, env.at.local, env.at.home, ...(env.shared || [])]));
          if (wide) return { no: `${lost.map(x => x.p || x.t).join('、')} 太大了，不能整个删。写清楚要删里面的哪几样` };
          const keys = sure ? [...new Set(lost.map(x => (stat(x.p)?.isDirectory() ? x.p : path.dirname(x.p))))] : [`cmd:${cmd.slice(0, 300)}`];
          asks.push({ kind: 'delete', keys, files: sure ? lost.map(x => x.p) : null, what: sure ? `删掉 ${few(lost.map(x => x.p))}，删了找不回来` : `删东西，看不出具体删哪些：${line}`, always: sure && deep(keys) ? `删 ${few(keys)} 里的东西` : '', tip: '仓库里提交过的删了找得回，不用问；不要的挪进你自己的文件夹也不用问' });
        }
      }
      continue;
    }
    if (s.verb === 'git') {
      const g = gitArgs(s);
      if (g.sub === 'push' && !g.rest.includes('--dry-run') && !g.rest.includes('-n')) {
        const free = g.rest.filter(a => !a.startsWith('-')), r = remoteOf(g.cwd || env.cwd, free[0] || ''), force = g.rest.some(a => /^(-f|--force|--force-with-lease|--mirror|--delete|-d|--prune)/.test(a)) || free.slice(1).some(a => /^[+:]/.test(a));
        if (!r.local) asks.push(force ? { kind: 'push', keys: [`force:${r.name}`], what: `强推或删远程的分支：${r.name}，会盖掉那边的记录`, always: '' } : { kind: 'push', keys: [r.name], what: `把代码推到 ${r.name}`, always: `往 ${r.name} 推代码` });
      }
      continue;
    }
    if (s.verb === 'gh') { const a = s.args.filter(x => !x.startsWith('-')).join(' '); if (GH.test(a) || (/^api\b/.test(a) && s.args.some((x, i) => /^(-f|-F|--field|--raw-field|--input)/.test(x) || (/^(-X|--method)$/.test(x) && !/^get$/i.test(s.args[i + 1] || ''))))) asks.push({ kind: 'publish', keys: [a.slice(0, 200)], what: `在 GitHub 上改东西：${line}`, always: '' }); continue; }
    const word = s.args.find(x => !x.startsWith('-') || x === '--prod') || '';
    if (PUBLISH.some(([v, a]) => v.test(s.verb) && a.test(word)) || (s.verb === 'steamcmd' && /run_app_build/i.test(s.args.join(' '))) || (s.verb === 'npx' && PUBLISH.some(([v, a]) => v.test(name(word)) && s.args.some(x => a.test(x))))) { asks.push({ kind: 'publish', keys: [`${s.verb} ${s.args.join(' ')}`.slice(0, 300)], what: `发布：${line}`, always: '' }); continue; }
    const out = sending(s);
    if (out && !LOCAL.test(out.host)) asks.push({ kind: 'send', keys: [out.host || `cmd:${cmd.slice(0, 200)}`], what: out.host ? `往 ${out.host} 发东西：${line}` : `往外发东西：${line}`, always: out.host ? `往 ${out.host} 发` : '' });
  }
  return pick(asks, env);
}
/** $env:USERPROFILE、%APPDATA%、$HOME 这几个换成真的路径，不然看不出指着哪 */
const homes = (cmd, ps) => cmd.replace(/\$env:(\w+)|%(\w+)%|\$\{?(HOME|USERPROFILE|APPDATA|LOCALAPPDATA)(?!\w)\}?/gi, (all, a, b, c) => {
  const v = { HOME: os.homedir(), USERPROFILE: os.homedir(), APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, PROGRAMDATA: process.env.ProgramData }[(a || b || c).toUpperCase()];
  return v ? (ps || b ? v : v.replace(/\\/g, '/')) : all;
});
/** 几样要问的里挑第一样没放过的 */
function pick(asks, env) {
  for (const a of asks) if (!granted(env.granted || [], a) && !asked(a, env.said || '')) return { ask: a };
  return null;
}
const LOOKERS = /^(for|case|esac|done|fi|true|\[|\[\[|date|cat|type|less|more|head|tail|grep|rg|find|ls|dir|wc|jq|stat|file|test|echo|printf|pwd|sort|uniq|cut|tr|diff|get-content|gc|get-childitem|gci|select-string|test-path|get-item|measure-object|select-object|where-object|foreach-object|sort-object|format-table|format-list|convertfrom-json|write-output|)$/;
const few = l => { l = [...new Set(l)]; return l.length > 4 ? `${l.slice(0, 3).join('、')} 等 ${l.length} 个` : l.join('、'); };
const brief = s => { s = require('./redact').redact(String(s).replace(/\s+/g, ' ').trim()); return s.length > 160 ? s.slice(0, 160) + '…' : s; };
function gitArgs({ args, cwd }) {
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) { if (args[i] === '-C' && args[i + 1]) cwd = locate(args[i + 1], cwd); if (/^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i])) i++; }
  return { sub: args[i] || '', rest: args.slice(i + 1), cwd };
}
/** 这条是在删东西就返回要删的（或 { repo }：丢掉仓库里没提交的），不是返回 null */
function deleting(s) {
  const { verb, args } = s;
  if (DELETE.has(verb)) {
    const t = things(args, verb);
    if (t.length) return t;
    const from = s.prev ? things(s.prev.args, s.prev.verb).filter(x => !/^\{/.test(x)) : [];
    return s.pipe ? (from.length ? from.slice(0, 1) : ['.']) : null;
  }
  if (verb === 'find' && (args.includes('-delete') || /(^| )-(exec|execdir|ok) (\S*\/)?rm( |$)/.test(args.join(' ')))) { const t = args.slice(0, args.findIndex(a => /^[-(!]/.test(a))); return t.length ? t : ['.']; }
  if (verb === 'robocopy' && /\/(mir|purge)\b/i.test(args.join(' '))) return [args[1] || '$'];
  if (verb === 'git') {
    const g = gitArgs(s), r = g.rest, repo = g.cwd || '$';
    if (g.sub === 'clean' && r.some(a => /^-\w*f|^--force/.test(a)) && !r.some(a => /^-\w*n|^--dry-run/.test(a))) return { repo };
    if ((g.sub === 'reset' && r.includes('--hard')) || (g.sub === 'checkout' && (r.includes('--') || r.includes('.') || r.includes('-f'))) || (g.sub === 'restore' && !r.includes('--staged')) || (g.sub === 'stash' && /^(drop|clear)$/.test(r[0] || '')) || (g.sub === 'rm' && r.some(a => /^-\w*f|^--force/.test(a)))) return { repo };
    return null;
  }
  if (s.code && /\b(rmSync|rm|unlinkSync|unlink|rmdirSync|rmdir|rimraf)\s*\(|shutil\.rmtree|os\.(remove|unlink|rmdir)|\.unlink\(|send2trash/.test(s.code)) {
    const t = [...s.code.matchAll(/(?:rmSync|\brm|unlinkSync|\bunlink|rmdirSync|\brmdir|rmtree|os\.remove)\s*\(\s*r?(['"`])((?:(?!\1).)+)\1/g)].map(m => m[2].replace(/\\\\/g, '\\'));
    return t.length ? t : ['$'];
  }
  return null;
}

// ---------------------------------------------------------------- 用户话里已经点名要做的
const VERBS = { delete: /删|清掉|清空|清理|扔掉|移除|去掉|\b(delete|remove|clean)\b/i, push: /推|发版|上线|\bpush\b/i, change: /改|写|换|更新|存|覆盖|放|\b(edit|update|save)\b/i, install: /装|卸|\b(install|uninstall)\b/i };
/** 用户自己这句话就是要做这件事：不再问一遍（12-26 用户：「多次一举啊」）。要说到动作，也要说到东西；强推、发布、往外发、改设置不走这条 */
function asked(a, said) {
  const v = VERBS[a.kind], s = String(said || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s*>.*$/gm, ' ').trim().toLowerCase();
  if (s.length > 500) return false;   // 这么长多半是贴进来的，不算他自己点名
  if (!v || !s || !v.test(s) || /(别|不要|不用|先别|勿|不许|禁止|don't|do not)[^，。；\n]{0,6}(删|清|推|改|装|动|push|delete)/i.test(s)) return false;
  if (a.kind === 'push') return !/^force:/.test(a.keys[0]);
  if (a.kind === 'install') return a.keys[0].toLowerCase().split(/[\s/=@.]+/).some(w => w.length > 2 && !/^(winget|choco|scoop|npm|pnpm|yarn|install|uninstall|upgrade|update|remove|global|msiexec|--?\w+)$/.test(w) && s.includes(w));
  const names = n => { n = n.toLowerCase(); if (n.length < 2) return false; for (let i = s.indexOf(n); i >= 0; i = s.indexOf(n, i + 1)) if (!(/^[\w]/.test(n) && /[\w.-]/.test(s[i - 1] || ' ')) && !(/[\w]$/.test(n) && /[\w-]/.test(s[i + n.length] || ' '))) return true; return false; };
  const folder = /文件夹|目录|里的|里面|下面|全部|[\\/]/.test(s);   // 说的是一个文件夹里的东西
  return !!a.files?.length && a.files.every(f => names(path.basename(f)) || (folder && names(path.basename(path.dirname(f)))));
}

// ---------------------------------------------------------------- 卡片
/** 要给用户看的卡片 */
function card(who, a) {
  return { question: `${who} 要${a.what}。${a.always ? `\n\n「${ALWAYS}」：${a.always}，不再问。` : ''}`, options: a.always ? [ONCE, ALWAYS, DENY] : [ONCE, DENY], access: a.what, grant: { kind: a.kind, keys: a.keys, once: exact(a), what: a.what, always: !!a.always } };
}
/** 用户回的话：'once' / 'always' / ''（没允许） */
function verdict(text, grant) {
  const t = String(text || '').trim();
  if (t === ALWAYS) return grant?.always ? 'always' : 'once';
  return t === ONCE || /^(允许|可以|行|好|好的|同意|ok|yes)[。！!. ]*$/i.test(t) ? 'once' : '';
}
const isAnswer = text => [ONCE, ALWAYS, DENY, '允许这个文件夹'].includes(String(text || '').trim());
const KIND = { delete: '删', change: '改', look: '看', push: '推代码到', send: '发到', outside: '用', click: '点' };
const label = g => `${KIND[g.kind] || g.kind} ${g.key}`;

// ---------------------------------------------------------------- 网页上的按钮
const PAY = /支付|付款|购买|下单|结算|充值|提现|转账|立即开通|\b(buy|pay|checkout|purchase|place order|subscribe|transfer|withdraw)\b/i;
const POST = /^(立即|确认|马上|一键|定时)?\s*(发布|发表|群发|发送|投稿|发帖|发推)(?!设置|说明|规则|记录|历史|时间|管理|中心|助手|者)|^(publish|post|tweet|send|reply|repost)\b/i;
const RISKY = /删除|注销|下架|上架|解绑|清空|撤销授权|^(确认)?提交(审核|申请|报名)|\b(delete|remove account|deactivate|revoke|submit application)\b/i;
/** 按钮上的字 → { no } / { ask } / null */
function button(text, site = '') {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 24) return null;   // 长的是正文、卡片，不是按钮
  if (PAY.test(t)) return { no: `「${t}」是要付钱的，由用户自己点。停下来告诉用户` };
  if (POST.test(t)) return { no: `「${t}」由用户自己点：东西备好就停下，告诉用户在哪一页` };
  return RISKY.test(t) ? { ask: { kind: 'click', keys: [`${site} ${t}`.trim()], what: `在${site ? ` ${site} ` : '网页'}上点「${t}」`, always: '' } } : null;
}

module.exports = { inside, judge, pick, zone, split, steps, card, verdict, isAnswer, button, load, always, drop, never, label, granted, asked, recoverable, ONCE, ALWAYS, DENY };
