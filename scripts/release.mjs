// 打包发布：下工具 → 编译截图程序 → 打安装包 → 传到 GitHub Release（Mass404/Mass），装好的 Mass 会自己检查到。
// 平时不用自己跑：scripts/ship.mjs 推了标签，GitHub 的机器会跑它（.github/workflows/release.yml），用那边给的 GITHUB_TOKEN。
// GitHub 的机器用不了时能在自己电脑上跑：先改 package.json 的版本号，用 git 已有的 GitHub 登录（git credential）。
// 上传自己做：electron-builder 自带的发布会两路同时传，撞出重复的 Release 和 422。
// node scripts/release.mjs --upload-only：不重新打包，只传 dist 里已有的这一版；--pack-only：只打包看看，不传。
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const { owner, repo } = pkg.build.publish[0];
const version = pkg.version, tag = `v${version}`, onGitHub = !!process.env.GITHUB_ACTIONS;
// 在 GitHub 上没成：把原因写成标注。日志要登录才看得到，标注谁都能读，scripts/ship.mjs 靠它说出为什么
const why = t => { if (onGitHub) console.log(`::error title=没发成::${String(t).replace(/\x1b\[[\d;]*m/g, '').trim().slice(-1500).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A')}`); };
process.on('uncaughtException', e => { console.error(e); why(`${e.stack || e}${e.cause ? `\n${e.cause.code || ''} ${e.cause.message || e.cause}` : ''}`); process.exit(1); });
if (onGitHub && process.env.GITHUB_REF_NAME !== tag) { console.error(`标签是 ${process.env.GITHUB_REF_NAME}，package.json 里是 ${version}`); process.exit(1); }
// 远端地址里写了用户名（https://Mass404@github.com/...）就按它取：凭据管理器里有几个 GitHub 账号时，不带用户名会弹窗选账号、卡在那里
const user = (() => {
  try { return new URL(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim()).username; } catch { return ''; }
})();
const token = process.argv.includes('--pack-only') ? '不用' : process.env.GITHUB_TOKEN || execFileSync('git', ['credential', 'fill'], { input: `protocol=https\nhost=github.com\n${user ? `username=${user}\n` : ''}\n`, encoding: 'utf8' })
  .match(/^password=(.*)$/m)?.[1];
if (!token) { console.error('这台电脑上 git 没有 GitHub 登录'); process.exit(1); }

const exeName = `MassSetup-${version}.exe`, NAMES = [exeName, `${exeName}.blockmap`, 'latest.yml'];
const API = process.env.MASS_GH_API || 'https://api.github.com', UPLOAD = process.env.MASS_GH_UPLOAD || 'https://uploads.github.com', REST = Number(process.env.MASS_GH_REST) || 5000;   // 测试里换成假的
const rest = n => new Promise(r => setTimeout(r, REST * n));
const api = async (method, url, body) => {
  let r; for (let n = 1; ; n++) try {
    r = await fetch(`${API}/repos/${owner}/${repo}${url}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) }); break;
  } catch (e) { if (n > 3 || method === 'POST') throw e; await rest(n); }   // 断网再试；建 Release 那次不重发，免得建出两个
  if (!r.ok && r.status !== 404) throw new Error(`${method} ${url} → ${r.status} ${await r.text()}`);
  return r.status === 404 ? null : r.status === 204 ? {} : r.json();
};
const mine = async () => (await api('GET', '/releases?per_page=100')).filter(r => r.tag_name === tag);
// 已经发好的不重打：重打的安装包字节不一样，正在下的人会校验不过
if (onGitHub && (await mine()).some(r => !r.draft && NAMES.every(n => r.assets.some(a => a.name === n)))) { console.log(`${tag} 已经发过了`); process.exit(0); }

if (!process.argv.includes('--upload-only')) {
  const cache = path.join(root, '.cache');
  const env = { ...process.env, ELECTRON_BUILDER_CACHE: path.join(cache, 'eb'), TEMP: path.join(cache, 'tmp'), TMP: path.join(cache, 'tmp') };   // AppData 里的缓存在这台电脑上复制会失败
  for (const d of [env.ELECTRON_BUILDER_CACHE, env.TEMP]) fs.mkdirSync(d, { recursive: true });
  const run = (cmd, args) => { 
    const r = spawnSync(cmd, args, { cwd: root, env, stdio: onGitHub ? 'pipe' : 'inherit', shell: true, encoding: 'utf8', maxBuffer: 256 * 1048576 });
    if (onGitHub) console.log(r.stdout, r.stderr);
    if (r.status !== 0) { why(`${args.join(' ')}\n${r.error || ''}${(r.stdout + r.stderr).split('\n').filter(l => l.trim()).slice(-14).join('\n')}`); process.exit(r.status || 1); }
  };
  run('npm', ['run', 'fetch:tools']);
  run('npm', ['run', 'build:shot']);
  run('npx', ['electron-builder', '--win', 'nsis', '--publish', 'never']);
  // 0.1.69 教训：package.json 的 build.files 只放了 assets/team，别的图、图标都没打进安装包，装好的版本缺图。
  // 打完包查一遍：代码里写到的每个 ../assets/ 目录，安装包里都得有
  const { listPackage } = await import('@electron/asar');
  const packed = new Set(listPackage(path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar')).map(f => f.replace(/\\/g, '/')));
  const used = new Set();
  for (const f of fs.readdirSync(path.join(root, 'src'), { recursive: true })) {
    if (!/\.(js|css|html)$/.test(f)) continue;
    for (const m of fs.readFileSync(path.join(root, 'src', f), 'utf8').matchAll(/\.\.\/(assets\/[\w/.-]*?)(?:\$\{|[`'")\s])/g)) used.add(m[1].replace(/\/[^/]*$/, ''));
  }
  const missing = [...used].filter(d => ![...packed].some(f => f.startsWith('/' + d + '/')));
  if (missing.length) { console.error('安装包里缺这些素材目录（改 package.json 的 build.files）：', missing.join('、')); why(`安装包里缺 ${missing.join('、')}`); process.exit(1); }
  console.log('素材目录都在安装包里：', [...used].join('、'));
  if (process.argv.includes('--pack-only')) process.exit(0);   // 只试打包，不传
}

const dist = path.join(root, 'dist');
const exe = fs.readFileSync(path.join(dist, exeName));
const sha512 = crypto.createHash('sha512').update(exe).digest('base64');
// electron-updater 读的清单
const latest = `version: ${version}\nfiles:\n  - url: ${exeName}\n    sha512: ${sha512}\n    size: ${exe.length}\npath: ${exeName}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`;
fs.writeFileSync(path.join(dist, 'latest.yml'), latest);

// 同一个 tag 只留一个 Release。先建成草稿，三个文件都传完才公开：不然中间那几分钟别人会查到一个没有 latest.yml 的新版
const all = await mine();
let rel = all.find(r => r.assets.some(a => a.name === exeName)) || all[0];
for (const r of all) if (r !== rel) { await api('DELETE', `/releases/${r.id}`); console.log('删掉重复的 Release', r.id); }
if (!rel) rel = await api('POST', '/releases', { tag_name: tag, name: version, target_commitish: 'main', draft: true, prerelease: false });

// 用系统自带的 curl 从文件直接传：0.3.1 在 GitHub 的机器上用 fetch 传 220 MB，半路断了。token 从标准输入给它，不出现在命令行里
const send = name => spawnSync('curl', ['-sS', '--fail-with-body', '--speed-limit', '1000', '--speed-time', '60', '-X', 'POST', '-T', path.join(dist, name), '--config', '-', `${UPLOAD}/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`],
  { input: `header = "Authorization: Bearer ${token}"\nheader = "Content-Type: application/octet-stream"\n`, encoding: 'utf8', windowsHide: true });
for (const name of NAMES) {
  for (let n = 1; ; n++) {
    const old = (await api('GET', `/releases/${rel.id}/assets?per_page=100`)).find(a => a.name === name);   // 旧的、上次传到一半的，先拿掉
    if (old) await api('DELETE', `/releases/assets/${old.id}`);
    const r = send(name); if (r.status === 0) break;
    const said = `${name} 没传上去：${(r.stderr || r.stdout || r.error?.message || '').trim().slice(0, 300)}`; console.error(said);
    if (n > 3) { why(said); process.exit(1); }
    await rest(n);
  }
  console.log('传好了', name, fs.statSync(path.join(dist, name)).size);
}
await api('PATCH', `/releases/${rel.id}`, { draft: false, make_latest: 'true' });
console.log(`发布了 ${tag}`);
