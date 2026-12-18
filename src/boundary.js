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

const allowed = (p, roots) => [...roots, os.tmpdir()].some(r => inside(p, path.resolve(r)));

// 命令里像路径的片段：盘符路径、/d/ 这种、~、带 .. 的相对路径
const PATH_TOKENS = [
  /(?<![\w/])[a-zA-Z]:[\\/][^\s'"`|;&<>()]*/g,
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

// 盘符不存在（Z:\不存在\x）：不可能真访问到，不拦。只对命令里的路径用，文件工具照旧拦。
function driveMissing(p) {
  if (process.platform !== 'win32') return false;
  const m = /^([a-zA-Z]):/.exec(p);
  if (!m) return false;
  try { return !fs.existsSync(m[1] + ':\\'); } catch { return false; }
}

/** 检查一次工具调用。没问题返回 null；越界返回 { path, folder }（folder = 要放行就放行哪个文件夹） */
function check(toolName, input, { cwd, roots }) {
  const candidates = [];
  if (FILE_TOOLS[toolName]) {
    const p = input?.[FILE_TOOLS[toolName]];
    if (p) candidates.push(p);
  } else if (toolName === 'bash' || toolName === 'powershell') {
    candidates.push(...commandPaths(input?.command));
  } else return null;
  for (const raw of candidates) {
    const p = toNative(raw, cwd);
    if (allowed(p, roots)) continue;
    if (!FILE_TOOLS[toolName] && driveMissing(p)) continue;
    let isFile;
    try { isFile = fs.statSync(p).isFile(); } catch { isFile = /\.[A-Za-z0-9]{1,8}$/.test(path.basename(p)) && toolName !== 'ls' && toolName !== 'find'; }
    return { path: p, folder: isFile ? path.dirname(p) : p };
  }
  return null;
}

module.exports = { check, toNative, commandPaths };
