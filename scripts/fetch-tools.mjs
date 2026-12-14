// 打包前：下好 bot 用的 yt-dlp（官方 GitHub 最新版，按同一 Release 的 SHA2-256SUMS 校验）。已经有就跳过。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = path.resolve(import.meta.dirname, '..', 'tools', 'bin');
const exe = path.join(dir, 'yt-dlp.exe');
if (fs.existsSync(exe) && !process.argv.includes('--force')) { console.log('yt-dlp 已有'); process.exit(0); }
fs.mkdirSync(dir, { recursive: true });
const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const sums = await (await fetch(base + 'SHA2-256SUMS')).text();
const want = sums.split('\n').find(l => l.trim().endsWith(' yt-dlp.exe'))?.split(/\s+/)[0];
const buf = Buffer.from(await (await fetch(base + 'yt-dlp.exe')).arrayBuffer());
const got = crypto.createHash('sha256').update(buf).digest('hex');
if (!want || want !== got) { console.error('yt-dlp 校验不过', want, got); process.exit(1); }
fs.writeFileSync(exe, buf);
console.log('yt-dlp 下好了', buf.length);
