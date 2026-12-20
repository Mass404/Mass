// 聊天里附的图/文件：只在当前电脑上（userData/chat-images/<bot 编号>/<图编号>.png 或 <文件编号>/<文件名>），不进数据目录、不跟着同步。
// 发给引擎的就是一段文字，末尾带路径块；会话记录里存的也是它（只有路径，没有 base64）。
// Claude Code 照着路径用 Read 打开看；Codex 把图片路径拆出来用 --image 原生传、文件路径留在文字里；pi 模型看不了图，发图之前就挡下。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID = /^[a-z0-9]{8,40}$/;
const MAX_BYTES = 30 * 1024 * 1024;
const NOTE = '用户附的图，先用 Read 打开看再回答（这几个文件允许你读）';
const FILE_NOTE = '用户附的文件，先用 Read 打开看（这几个文件允许你读）';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const IMG_BLOCK = new RegExp(`(?:^|\\n\\n)<mass-images note="${escRe(NOTE)}">\\n([\\s\\S]*?)\\n</mass-images>$`);
const FILE_BLOCK = new RegExp(`(?:^|\\n\\n)<mass-files note="${escRe(FILE_NOTE)}">\\n([\\s\\S]*?)\\n</mass-files>$`);

function dirFor(root, botId) {
  if (!/^[a-z0-9-]+$/.test(String(botId))) throw new Error(`没有这个 bot：${botId}`);
  return path.join(root, String(botId));
}

function fileFor(root, botId, id) {
  if (!ID.test(String(id))) throw new Error('这张图不在了');
  return path.join(dirFor(root, botId), `${id}.png`);
}

function docDirFor(root, botId, id) {
  if (!ID.test(String(id))) throw new Error('这个文件不在了');
  return path.join(dirFor(root, botId), String(id));
}

function docOf(root, botId, id) {
  const dir = docDirFor(root, botId, id);
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { throw new Error('这个文件不在了'); }
  const ent = ents.find(x => x.isFile());
  if (!ent) throw new Error('这个文件不在了');
  const file = path.join(dir, ent.name);
  const st = fs.statSync(file);
  return { id: String(id), name: ent.name, path: file, size: st.size };
}

const newId = () => Date.now().toString(36) + crypto.randomBytes(6).toString('hex');

/** 存一张 PNG（粘贴来的），返回编号 */
function save(root, botId, png) {
  if (!png?.length) throw new Error('读不出这张图');
  if (png.length > MAX_BYTES) throw new Error('这张图太大了');
  const id = newId();
  fs.mkdirSync(dirFor(root, botId), { recursive: true });
  fs.writeFileSync(fileFor(root, botId, id), png);
  return id;
}

function drop(root, botId, id) {
  fs.rmSync(fileFor(root, botId, id), { force: true });
}

/** 文件不能拿来当路径：去掉目录和 Windows 不允许的字符，太长的截短（留后缀） */
function safeName(input) {
  let n = String(input ?? '').split(/[\\/]/).pop();
  n = n.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '');
  if (!n || n === '.' || n === '..') n = 'file';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n)) n = `_${n}`;
  const chars = [...n];
  if (chars.length > 80) {
    const ext = (n.match(/\.[^.]{1,12}$/) || [''])[0];
    const keep = Math.max(1, 80 - [...ext].length);
    n = chars.slice(0, keep).join('') + ext;
  }
  return n;
}

/** 存一个文件，放在 <root>/<bot>/<编号>/<文件名>；返回 { id, name, size } */
function saveFile(root, botId, name, bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buf.length) throw new Error('这个文件是空的');
  if (buf.length > MAX_BYTES) throw new Error('这个文件太大了（最多 30MB）');
  const clean = safeName(name);
  const id = newId();
  const dir = docDirFor(root, botId, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, clean), buf);
  return { id, name: clean, size: buf.length };
}

function dropFile(root, botId, id) {
  fs.rmSync(docDirFor(root, botId, id), { recursive: true, force: true });
}

function compose(text, images = [], docs = []) {
  const blocks = [];
  if (images.length) blocks.push(`<mass-images note="${NOTE}">\n${images.join('\n')}\n</mass-images>`);
  if (docs.length) blocks.push(`<mass-files note="${FILE_NOTE}">\n${docs.join('\n')}\n</mass-files>`);
  if (!blocks.length) return text;
  const block = blocks.join('\n\n');
  return text ? `${text}\n\n${block}` : block;
}

/** 剥掉末尾的图/文件路径块，返回 { text: 用户打的字, images: 图片路径, docs: 文件路径 } */
function peel(prompt) {
  let s = String(prompt ?? '');
  let images = [], docs = [];
  let m = FILE_BLOCK.exec(s);
  if (m) { docs = m[1].split('\n').filter(Boolean); s = s.slice(0, m.index); }
  m = IMG_BLOCK.exec(s);
  if (m) { images = m[1].split('\n').filter(Boolean); s = s.slice(0, m.index); }
  return { text: s, images, docs };
}

/** 拆回 { text: 用户打的字, files: 路径 } */
function split(prompt) {
  const p = peel(prompt);
  return { text: p.text, files: [...p.images, ...p.docs] };
}

/** 末尾块里的路径全部核对过才算附图/文件（路径已解析），否则 null。
 *  图片必须是 dir 里直接放着的 <图编号>.png；文件必须是 dir/<编号>/<文件名>。
 *  任务正文、同步来的文字都可能自带这些块，不核对就等于让它指定本机任意文件 */
function own(dir, prompt) {
  const p = peel(prompt);
  if (!dir || (!p.images.length && !p.docs.length)) return null;
  const root = path.resolve(dir);
  const images = [], docs = [];
  for (const f of p.images) {
    if (!path.isAbsolute(f)) return null;
    const abs = path.resolve(f);
    const name = path.basename(abs);
    if (path.dirname(abs) !== root || !name.endsWith('.png') || !ID.test(name.slice(0, -4))) return null;
    images.push({ id: name.slice(0, -4), path: abs });
  }
  for (const f of p.docs) {
    if (!path.isAbsolute(f)) return null;
    const abs = path.resolve(f);
    const rel = path.relative(root, abs);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
    const parts = rel.split(path.sep);
    if (parts.length !== 2) return null;
    const [id, name] = parts;
    if (!ID.test(id) || !name || name === '.' || name === '..' || /[\\/\x00-\x1f]/.test(name)) return null;
    docs.push({ id, name, path: abs });
  }
  const files = [...images, ...docs].map(x => x.path);
  if (!files.length) return null;
  return { text: p.text, files, images, docs };
}

const idOf = file => path.basename(String(file).replace(/\\/g, '/'), '.png');

/** 删掉 keepMs 之前的（和聊天原文留一样久）。图片目录本身留着，文件目录整个删 */
function sweep(root, now, keepMs) {
  if (!fs.existsSync(root)) return;
  for (const bot of fs.readdirSync(root, { withFileTypes: true })) {
    if (!bot.isDirectory()) continue;
    const dir = path.join(root, bot.name);
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, f.name);
      try {
        if (f.isDirectory()) {
          let newest = 0;
          for (const inner of fs.readdirSync(file, { withFileTypes: true })) {
            if (!inner.isFile()) continue;
            newest = Math.max(newest, fs.statSync(path.join(file, inner.name)).mtimeMs);
          }
          if (!newest) newest = fs.statSync(file).mtimeMs;
          if (now - newest > keepMs) fs.rmSync(file, { recursive: true, force: true });
        } else if (f.isFile() && now - fs.statSync(file).mtimeMs > keepMs) {
          fs.rmSync(file, { force: true });
        }
      } catch { /* 正被占着，下次再删 */ }
    }
  }
}

module.exports = { dirFor, fileFor, docOf, newId, save, saveFile, drop, dropFile, safeName, compose, split, own, idOf, sweep, MAX_BYTES };
