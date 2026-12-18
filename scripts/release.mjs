// 发布新版：下工具 → 编译截图程序 → 打安装包 → 传到 GitHub Release（Mass404/Mass），装好的 Mass 会自己检查到。
// 用这台电脑上 git 已有的 GitHub 登录（git credential），不另配 token。先改 package.json 的版本号。
// 上传自己做：electron-builder 自带的发布会两路同时传，撞出重复的 Release 和 422。
// node scripts/release.mjs --upload-only：不重新打包，只传 dist 里已有的这一版。
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const { owner, repo } = pkg.build.publish[0];
const version = pkg.version, tag = `v${version}`;
// 远端地址里写了用户名（https://Mass404@github.com/...）就按它取：凭据管理器里有几个 GitHub 账号时，不带用户名会弹窗选账号、卡在那里
const user = (() => {
  try { return new URL(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim()).username; } catch { return ''; }
})();
const token = execFileSync('git', ['credential', 'fill'], { input: `protocol=https\nhost=github.com\n${user ? `username=${user}\n` : ''}\n`, encoding: 'utf8' })
  .match(/^password=(.*)$/m)?.[1];
if (!token) { console.error('这台电脑上 git 没有 GitHub 登录'); process.exit(1); }

if (!process.argv.includes('--upload-only')) {
  const cache = path.join(root, '.cache');
  const env = { ...process.env, ELECTRON_BUILDER_CACHE: path.join(cache, 'eb'), TEMP: path.join(cache, 'tmp'), TMP: path.join(cache, 'tmp') };   // AppData 里的缓存在这台电脑上复制会失败
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', shell: true }); if (r.status !== 0) process.exit(r.status || 1); };
  run('npm', ['run', 'fetch:tools']);
  run('npm', ['run', 'build:shot']);
  run('npx', ['electron-builder', '--win', 'nsis', '--publish', 'never']);
  // 0.1.69 教训：package.json 的 build.files 只放了 assets/team，楼的图、字体、图标都没打进安装包，装好的版本退回成平涂。
  // 打完包查一遍：代码里写到的每个 ../assets/ 目录，安装包里都得有
  const { listPackage } = await import('@electron/asar');
  const packed = new Set(listPackage(path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar')).map(f => f.replace(/\\/g, '/')));
  const used = new Set();
  for (const f of fs.readdirSync(path.join(root, 'src'))) {
    if (!/\.(js|css|html)$/.test(f)) continue;
    for (const m of fs.readFileSync(path.join(root, 'src', f), 'utf8').matchAll(/\.\.\/(assets\/[\w/.-]*?)(?:\$\{|[`'")\s])/g)) used.add(m[1].replace(/\/[^/]*$/, ''));
  }
  const missing = [...used].filter(d => ![...packed].some(f => f.startsWith('/' + d + '/')));
  if (missing.length) { console.error('安装包里缺这些素材目录（改 package.json 的 build.files）：', missing.join('、')); process.exit(1); }
  console.log('素材目录都在安装包里：', [...used].join('、'));
}

const dist = path.join(root, 'dist');
const exeName = `MassSetup-${version}.exe`;
const exe = fs.readFileSync(path.join(dist, exeName));
const sha512 = crypto.createHash('sha512').update(exe).digest('base64');
// electron-updater 读的清单
const latest = `version: ${version}\nfiles:\n  - url: ${exeName}\n    sha512: ${sha512}\n    size: ${exe.length}\npath: ${exeName}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`;
fs.writeFileSync(path.join(dist, 'latest.yml'), latest);

const api = async (method, url, body, type = 'application/json') => {
  const r = await fetch(url.startsWith('http') ? url : `https://api.github.com/repos/${owner}/${repo}${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': type } : {}) },
    body: body && type === 'application/json' ? JSON.stringify(body) : body,
  });
  if (!r.ok && r.status !== 404) throw new Error(`${method} ${url} → ${r.status} ${await r.text()}`);
  return r.status === 404 ? null : r.status === 204 ? {} : r.json();
};

// 同一个 tag 只留一个 Release
const all = (await api('GET', '/releases?per_page=100')).filter(r => r.tag_name === tag);
let rel = all.find(r => r.assets.some(a => a.name === exeName)) || all[0];
for (const r of all) if (r !== rel) { await api('DELETE', `/releases/${r.id}`); console.log('删掉重复的 Release', r.id); }
if (!rel) rel = await api('POST', '/releases', { tag_name: tag, name: version, target_commitish: 'main', draft: false, prerelease: false });

for (const name of [exeName, `${exeName}.blockmap`, 'latest.yml']) {
  const old = rel.assets?.find(a => a.name === name);
  if (old) await api('DELETE', `/releases/assets/${old.id}`);
  const data = fs.readFileSync(path.join(dist, name));
  await api('POST', `https://uploads.github.com/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, data, 'application/octet-stream');
  console.log('传好了', name, data.length);
}
console.log(`发布了 ${tag}`);
