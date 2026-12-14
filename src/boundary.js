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
  /(?<=^|[\s'"`=])\/[a-zA-Z](?=\/|\s|$|["'`;|&])[^\s'"`|;&<>()]*/g,   // /d/x 这种；只认独立的词，正则里的 /g 不算
  /(?<![\w/])~(?:[\\/][^\s'"`|;&<>()]*)?/g,
  /(?<![\w/.])(?:\.\.[\\/])+[^\s'"`|;&<>()]*/g,     // ../x（[...s] 这种展开语法不算）
  /(?<![\w/.])\.\.(?=$|[\s;|&)])/g,                      // 单独的 ..
];

// 引号里整段就是一个路径（可以带空格）："C:\\Users\\x\\Astra 6.3"、'/d/My Docs'
const QUOTED_PATH = /(["'])((?:[a-zA-Z]:[\\/]|\/[a-zA-Z]\/|~[\\/]|\.\.[\\/])[^"'\n|;&<>]*)\1/g;

function commandPaths(command) {
  const found = new Set();
  // 先把引号包着的整段路径取出来，再把它从命令里抹掉，免得下面按空格把它截成半截
  const rest = String(command).replace(QUOTED_PATH, (_, q, p) => { found.add(p.replace(/[\\/]+$/, '')); return ' '; });
  for (const re of PATH_TOKENS) for (const m of rest.matchAll(re)) found.add(m[0]);
  return [...found];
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
    let isFile;
    try { isFile = fs.statSync(p).isFile(); } catch { isFile = /\.[A-Za-z0-9]{1,8}$/.test(path.basename(p)) && toolName !== 'ls' && toolName !== 'find'; }
    return { path: p, folder: isFile ? path.dirname(p) : p };
  }
  return null;
}

module.exports = { check, toNative, commandPaths };
