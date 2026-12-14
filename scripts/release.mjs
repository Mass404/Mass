// 发布新版：编译截图程序 → 打安装包 → 传到 GitHub Release（Mass404/Mass），装好的 Mass 会自己检查到。
// 用这台电脑上 git 已有的 GitHub 登录（git credential），不需要另外配 token。先改 package.json 的版本号。
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const token = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' })
  .match(/^password=(.*)$/m)?.[1];
if (!token) { console.error('这台电脑上 git 没有 GitHub 登录'); process.exit(1); }

const cache = path.join(root, '.cache');
const env = {
  ...process.env, GH_TOKEN: token,
  ELECTRON_BUILDER_CACHE: path.join(cache, 'eb'),   // AppData 里的缓存在这台电脑上复制会失败
  TEMP: path.join(cache, 'tmp'), TMP: path.join(cache, 'tmp'),
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status || 1);
};
run('npm', ['run', 'fetch:tools']);
run('npm', ['run', 'build:shot']);
run('npx', ['electron-builder', '--win', 'nsis', '--publish', 'always']);
