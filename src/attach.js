// 聊天里附的图：文件只在这台电脑上（userData/chat-images/<bot 编号>/<图编号>.png），不进数据目录、不跟着同步。
// 发给引擎的就是一段文字，末尾带一块路径；会话记录里存的也是它（只有路径，没有 base64）。
// Claude Code 照着路径用 Read 打开看；Codex 把路径拆出来用 --image 原生传；pi 现在的模型看不了图，发之前就挡下。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID = /^[a-z0-9]{8,40}$/;
const MAX_BYTES = 30 * 1024 * 1024;
const NOTE = '用户附的图，先用 Read 打开看再回答（这几个文件允许你读）';
const BLOCK = new RegExp(`(?:^|\\n\\n)<mass-images note="${NOTE}">\\n([\\s\\S]*?)\\n</mass-images>$`);

function dirFor(root, botId) {
  if (!/^[a-z0-9-]+$/.test(String(botId))) throw new Error(`没有这个 bot：${botId}`);
  return path.join(root, String(botId));
}

function fileFor(root, botId, id) {
  if (!ID.test(String(id))) throw new Error('这张图不在了');
  return path.join(dirFor(root, botId), `${id}.png`);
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

function compose(text, files) {
  if (!files.length) return text;
  const block = `<mass-images note="${NOTE}">\n${files.join('\n')}\n</mass-images>`;
  return text ? `${text}\n\n${block}` : block;
}

/** 拆回 { text: 用户打的字, files: 路径 } */
function split(prompt) {
  const s = String(prompt ?? '');
  const m = BLOCK.exec(s);
  if (!m) return { text: s, files: [] };
  return { text: s.slice(0, m.index), files: m[1].split('\n').filter(Boolean) };
}

/** 末尾那块里的路径全都是 dir 里直接放着的 <图编号>.png 才算附图（路径已解析），否则 null。
 *  任务正文、同步来的文字都可能自带这一块，不核对就等于让它指定本机任意图片 */
function own(dir, prompt) {
  const s = split(prompt);
  if (!dir || !s.files.length) return null;
  const files = [];
  for (const f of s.files) {
    if (!path.isAbsolute(f)) return null;
    const p = path.resolve(f);
    const name = path.basename(p);
    if (path.relative(dir, path.dirname(p)) !== '' || !name.endsWith('.png') || !ID.test(name.slice(0, -4))) return null;
    files.push(p);
  }
  return { text: s.text, files };
}

const idOf = file => path.basename(String(file).replace(/\\/g, '/'), '.png');

/** 删掉 keepMs 之前的（和聊天原文留一样久）。目录留着：可能正有一张要截进去 */
function sweep(root, now, keepMs) {
  if (!fs.existsSync(root)) return;
  for (const bot of fs.readdirSync(root, { withFileTypes: true })) {
    if (!bot.isDirectory()) continue;
    const dir = path.join(root, bot.name);
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f);
      try {
        const s = fs.lstatSync(file);
        if (s.isFile() && now - s.mtimeMs > keepMs) fs.rmSync(file, { force: true });
      } catch { /* 正被占着，下次再删 */ }
    }
  }
}

module.exports = { dirFor, fileFor, newId, save, drop, compose, split, own, idOf, sweep };
