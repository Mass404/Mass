// bot 的文件夹边界：文件工具的路径、命令里出现的路径，超出允许的文件夹就拦。
// 这是防 bot 乱跑的护栏，不是安全隔离：命令可以绕过（变量拼路径、脚本里再开文件）。真要隔离得靠系统层（单独账户 / 沙箱）。
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE_TOOLS = { read: 'path', write: 'path', edit: 'path', grep: 'path', find: 'path', ls: 'path' };

/** Git Bash 和 Windows 写法都转成本机路径：/d/x → D:\x，~ → 用户目录，/tmp → 临时目录 */
function toNative(p, cwd) {
  let s = String(p).trim().replace(/^["']|["']$/g, '');
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));
  const drive = /^\/([a-zA-Z])(\/|$)(.*)$/.exec(s);
  if (drive && process.platform === 'win32') s = `${drive[1].toUpperCase()}:\\${drive[3]}`;
  if (/^\/tmp(\/|$)/.test(s)) s = path.join(os.tmpdir(), s.slice(4));
  return path.resolve(cwd, s);
}

function inside(p, root) {
  const rel = path.relative(root.toLowerCase(), p.toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const allowed = (p, roots, tmp = true) => [...roots, ...(tmp ? [os.tmpdir()] : [])].some(r => inside(p, path.resolve(r)));

// 命令里像路径的片段：盘符路径、/d/ 这种、~、带 .. 的相对路径
const PATH_TOKENS = [
  /(?<![\w/])(?<!\\(?=[dDsSwW]:\\+[dDsSwW](?!\w)))[a-zA-Z]:[\\/][^\s'"`|;&<>()]*/g,   // \d\d:\d\d 是找时间的正则，不是 D 盘（12-22 编辑卡在这）
  /(?<=^|[\s'"`=])\/[a-zA-Z](?=\/|$|["'`;|&]|\s+(?![\w"'`\\/:.~-]))[^\s'"`|;&<>()]*/g,   // /d/x 这种；只认独立的词，正则里的 /g 不算；后面跟着参数的 /c /d 是 cmd 开关（cmd /c dir、cd /d D:\\x），不算盘（12-18）
  /(?<![\w/\\])~(?=$|[\s\\/'"`;|&)])(?:[\\/][^\s'"`|;&<>()]*)?/g,   // ~ 只在独立词开头算用户目录；a~b、~x 不算
  /(?<![\w/.])(?:\.\.[\\/])+[^\s'"`|;&<>()]*/g,     // ../x（[...s] 这种展开语法不算）
  /(?<![\w/.])\.\.(?=$|[\s;|&)])/g,                      // 单独的 ..
];

// 引号里整段就是一个路径（可以带空格）："C:\\Users\\x\\Astra 6.3"、'/d/My Docs'
const QUOTED_PATH = /(["'])((?:[a-zA-Z]:[\\/]|\/[a-zA-Z]\/|~[\\/]|\.\.[\\/])[^"'\n|;&<>]*)\1/g;

// 像正则而不像路径的片段：[^ 、]+ 、\s \d \w（后面跟量词/括号）、\$、(?、\/ 。
// 取舍：真 Windows 路径里几乎不会出现这些组合，误放行的风险很小；宁可放过正则，也不把它当路径拦。
const REGEXY = /\[\^|\]\+|\]\*|\\[sdwSDW](?=[+*?{\])|]|$)|\\\$(?=\\|\.|\)|\||$)|\(\?|\\\//;

// heredoc：<<'EOF' ... EOF。喂给 cat/tee 的只是写进文件的文本，路径出现在内容里不算访问；
// 但文本里若有读写文件的调用（fs.readFileSync('D:/x')、open('C:/..')），仍要查。
// 喂给 node/python/bash 等解释器的，是真执行，整段都查。
const HEREDOC = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const ACCESS_CALL = /(?:readFile|writeFile|appendFile|readdir|stat|exists|unlink|rm|rmdir|mkdir|copyFile|rename|open|createReadStream|createWriteStream|opendir|cpSync|cp)(?:Sync)?\s*\(|\bfs\.|\bPath\s*\(|\bos\.(?:remove|listdir|rename)|\bshutil\.|\bopen\s*\(/;

function splitHeredocs(command) {
  const s = String(command);
  const extra = [];
  const main = s.replace(HEREDOC, (all, q, tag, tail, body, offset) => {
    const lineStart = s.lastIndexOf('\n', offset - 1) + 1;
    const head = s.slice(lineStart, offset);
    const textOnly = /(?:^|[|;&]\s*)(?:cat|tee)\b[^|;&]*$/.test(head);
    if (textOnly) extra.push(...body.split('\n').filter(l => ACCESS_CALL.test(l)));
    else extra.push(body);
    return tail;
  });
  return main + '\n' + extra.join('\n');
}

function commandPaths(command) {
  const found = new Set();
  // 先把引号包着的整段路径取出来，再把它从命令里抹掉，免得下面按空格把它截成半截
  const rest = splitHeredocs(command).replace(QUOTED_PATH, (_, q, p) => { found.add(p.replace(/[\\/]+$/, '')); return ' '; });
  for (const re of PATH_TOKENS) for (const m of rest.matchAll(re)) found.add(m[0]);
  return [...found].filter(p => !REGEXY.test(p));
}

// 命令里先 cd 到别处，后面的 ../x 是从那里算的（12-22 编辑在素材文件夹里用 ../img，被当成 bots/img）。
// 返回这个相对路径在命令里每次出现时的起点，每个都在允许范围里才放行；子 shell、pushd、||、cd - 这些说不准的，工作文件夹也算一个
const CD = /(?:^|[\n;&|(]|\bthen\b|\bdo\b)\s*(?:cd|Set-Location)[ \t]+(?:\/d[ \t]+|--[ \t]+|-(?:Literal)?Path[ \t]+)?(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|()<>"']+))/gi;
function relBases(command, raw, cwd) {
  const s = splitHeredocs(command), moves = [];
  let at = cwd, sure = !/[()]|\|\||\b(?:pushd|popd|Push-Location|Pop-Location)\b|\bcd\s*(?:$|[;&|\n])/i.test(s);
  for (const m of s.matchAll(CD)) {
    const to = m[1] ?? m[2] ?? m[3];
    if (/[$`%*]/.test(to) || to === '-') { sure = false; continue; }   // 变量拼的路径算不出来
    at = toNative(to, at); moves.push({ end: m.index + m[0].length, at });
  }
  const bases = new Set(sure ? [] : [cwd]);
  for (let i = s.indexOf(raw); i >= 0; i = s.indexOf(raw, i + 1)) {
    if (/[\w/\\.]/.test(s[i - 1] || '') || (raw === '..' && /[/\\]/.test(s[i + 2] || ''))) continue;   // 是别的路径里的一截
    bases.add(moves.filter(m => m.end <= i).pop()?.at || cwd);
  }
  return bases.size ? [...bases] : [cwd];
}

// 盘符不存在（Z:\不存在\x）：不可能真访问到，不拦。只对命令里的路径用，文件工具照旧拦。
function driveMissing(p) {
  if (process.platform !== 'win32') return false;
  const m = /^([a-zA-Z]):/.exec(p);
  if (!m) return false;
  try { return !fs.existsSync(m[1] + ':\\'); } catch { return false; }
}

// Claude Code 把太长的工具返回存成文件，让 bot 自己去读：~/.claude/projects/<工作文件夹>/<会话>/tool-results/。
// 是它自己刚拿到的东西，读不算越界；同一个 .claude 里的聊天记录、设置、别的 bot 的照拦（12-22 编辑卡在这）
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
function ownOutput(p, workdir) {
  const rel = path.relative(path.join(os.homedir(), '.claude', 'projects'), p).split(path.sep);
  return rel.length >= 3 && rel[0] !== '..' && rel[2] === 'tool-results' && slug(rel[0]) === slug(workdir);
}

/** 检查一次工具调用。没问题返回 null；越界返回 { path, folder }（folder = 要放行就放行哪个文件夹） */
// 文件工具自己会先去掉开头的 @、认 file:// 和各种空格，这里照样来一遍，不然 @C:\\x 看着像文件夹里的东西
function fileArg(raw) {
  const s = String(raw).replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ').trim().replace(/^@/, '');
  try { return /^file:\/\//.test(s) ? require('url').fileURLToPath(s) : s; } catch { return s; }
}
function check(toolName, input, { cwd, roots, ownOutputs = false, tmp = true }) {
  const candidates = [];
  if (FILE_TOOLS[toolName]) {
    const p = input?.[FILE_TOOLS[toolName]];
    if (p) candidates.push(fileArg(p));
  } else if (toolName === 'bash' || toolName === 'powershell') {
    candidates.push(...commandPaths(input?.command));
  } else return null;
  for (const raw of candidates) for (const base of !FILE_TOOLS[toolName] && raw.startsWith('..') ? relBases(input.command, raw, cwd) : [cwd]) {
    const p = toNative(raw, base);
    if (allowed(p, roots, tmp)) continue;
    if (ownOutputs && ownOutput(p, cwd)) continue;
    if (!FILE_TOOLS[toolName] && driveMissing(p)) continue;
    let isFile;
    try { isFile = fs.statSync(p).isFile(); } catch { isFile = /\.[A-Za-z0-9]{1,8}$/.test(path.basename(p)) && toolName !== 'ls' && toolName !== 'find'; }
    return { path: p, folder: isFile ? path.dirname(p) : p };
  }
  return null;
}

/**
 * 没人看着的活碰到边界时要不要停下来问用户。越界的一律照拦，这里只定停不停：
 *   missing 文件夹根本不存在（写错了、误认的）→ 不问，告诉 bot 改；
 *   first   有这个文件夹，头一次碰 → 先不问，让它换做法；
 *   ask     换不了、又来碰同一处 → 停下问用户。
 * 一次运行一份。同一口气里并着发的几次算一次（gapMs）：它还没看到第一次的回话
 */
function askGate({ exists = fs.existsSync, now = Date.now, gapMs = 1000 } = {}) {
  const first = new Map();
  return hit => {
    if (!exists(hit.folder)) return 'missing';
    const key = path.resolve(hit.folder).toLowerCase(), at = first.get(key);
    if (at === undefined) { first.set(key, now()); return 'first'; }
    return now() - at < gapMs ? 'first' : 'ask';
  };
}

/** 整个盘，或者把 holds 里哪个大文件夹整个包进去的：给了等于没有边界，不拿去问用户（12-22 编辑一天要了两次 D:\\） */
function tooWide(folder, holds = []) {
  const f = path.resolve(/^[A-Za-z]:$/.test(folder) ? folder + '\\' : folder);
  return path.parse(f).root === f || holds.filter(Boolean).some(h => { const r = path.relative(f, path.resolve(h)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); });
}

module.exports = { check, toNative, commandPaths, askGate, tooWide };
