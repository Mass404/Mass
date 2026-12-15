// 生成 Mass 的图标：绿色圆角方块 + 白色圆环（和托盘的圆一个意思）。node scripts/make-icon.mjs
// 输出 build/icon.ico（16–256 多尺寸，PNG 压缩）和 build/icon.png（512）。不依赖图形库：逐像素画，4×4 超采样抗锯齿。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const GREEN = [0x3d, 0x6b, 0x5a];
const out = path.resolve(import.meta.dirname, '..', 'build');

function draw(size) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;                                  // 超采样
  const r = size * 0.225;                       // 圆角半径
  const cx = size / 2, cy = size / 2;
  const ringOut = size * 0.285, ringW = Math.max(size * 0.085, 1.6);
  const inRound = (x, y) => {
    const dx = Math.max(r - x, 0, x - (size - r)), dy = Math.max(r - y, 0, y - (size - r));
    return dx * dx + dy * dy <= r * r;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let bg = 0, ring = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const fx = x + (sx + 0.5) / S, fy = y + (sy + 0.5) / S;
      if (!inRound(fx, fy)) continue;
      bg++;
      const d = Math.hypot(fx - cx, fy - cy);
      if (d <= ringOut && d >= ringOut - ringW) ring++;
    }
    const a = bg / (S * S), w = bg ? ring / bg : 0;
    const i = (y * size + x) * 4;
    px[i] = Math.round(GREEN[0] + (255 - GREEN[0]) * w);
    px[i + 1] = Math.round(GREEN[1] + (255 - GREEN[1]) * w);
    px[i + 2] = Math.round(GREEN[2] + (255 - GREEN[2]) * w);
    px[i + 3] = Math.round(255 * a);
  }
  return px;
}

function png(size, rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const pngs = sizes.map(s => png(s, draw(s)));
const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12); offset += pngs[i].length;
  return e;
});
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([head, ...dir, ...pngs]));
fs.writeFileSync(path.join(out, 'icon.png'), png(512, draw(512)));
console.log('build/icon.ico', sizes.join(','), '+ build/icon.png 512');
