// 密钥保险箱：用户口令加密的 key，放在数据目录的 secrets.json，跟着同步走。
// 每条是一整串 "v1.salt.iv.tag.密文"（base64url），自带盐：两台电脑各自写入时，按字段合并也不会拼出坏数据。
// 口令 → scrypt → AES-256-GCM。口令错了 GCM 校验不过，解不开。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCRYPT = { N: 1 << 16, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const b64 = buf => buf.toString('base64url');
const unb64 = s => Buffer.from(s, 'base64url');

function seal(pass, plain) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(pass), salt, 32, SCRYPT);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', b64(salt), b64(iv), b64(c.getAuthTag()), b64(data)].join('.');
}

/** 口令不对或数据坏了抛错 */
function open(pass, sealed) {
  const [v, salt, iv, tag, data] = String(sealed).split('.');
  if (v !== 'v1' || !data) throw new Error('看不懂的加密数据');
  const key = crypto.scryptSync(String(pass), unb64(salt), 32, SCRYPT);
  const d = crypto.createDecipheriv('aes-256-gcm', key, unb64(iv));
  d.setAuthTag(unb64(tag));
  return Buffer.concat([d.update(unb64(data)), d.final()]).toString('utf8');
}

const file = dataDir => path.join(dataDir, 'secrets.json');

function read(dataDir) {
  try { return JSON.parse(fs.readFileSync(file(dataDir), 'utf8')); } catch { return {}; }
}

/** 仓库里有哪些加密的 key */
const providers = dataDir => Object.keys(read(dataDir)).filter(k => typeof read(dataDir)[k] === 'string');

/** 把这些 key 用口令加密写进去（没变的不重写，免得每次都产生改动） */
function write(dataDir, pass, keys) {
  const cur = read(dataDir);
  let changed = false;
  for (const [p, k] of Object.entries(keys)) {
    if (!k) continue;
    let same = false;
    try { same = cur[p] && open(pass, cur[p]) === k; } catch { /* 口令换了或坏了：重写 */ }
    if (!same) { cur[p] = seal(pass, k); changed = true; }
  }
  if (changed) {
    const tmp = file(dataDir) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cur, null, 2) + '\n');
    fs.renameSync(tmp, file(dataDir));
  }
  return changed;
}

/** 用口令解开全部；有一条解不开就当口令不对 */
function readAll(dataDir, pass) {
  const cur = read(dataDir);
  const out = {};
  for (const p of Object.keys(cur)) if (typeof cur[p] === 'string') out[p] = open(pass, cur[p]);
  return out;
}

module.exports = { seal, open, providers, write, readAll };
