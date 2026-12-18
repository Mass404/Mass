// 一台电脑上起两份开发版 Mass，当作两台电脑测同步：各有 userData、数据目录、设备编号、MCP 端口、调试端口，
// 共用一个本地 bare 仓库当远端。全部放系统临时目录，不碰装好的 Mass 和它的数据。
//   node scripts/dev-two.cjs          起两份，Ctrl+C（或两个窗口都退出）后关掉并删掉临时目录
//   node scripts/dev-two.cjs --keep   退出时不删临时目录
// 起来后 <临时目录>/info.json 里有两份的 pid、端口、MCP 口令、路径，给别的脚本用。
// 从别的程序里强杀这个脚本时它来不及收尾：按 info.json 里的 pid 关两份，再删那个目录。
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');

const repo = path.join(__dirname, '..');
const exe = path.join(repo, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
if (!fs.existsSync(exe)) { console.error('找不到 ' + exe + '，先 npm install'); process.exit(1); }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-dev-two-'));
const remote = path.join(root, 'remote.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote], { windowsHide: true });

const json = (file, v) => fs.writeFileSync(file, JSON.stringify(v, null, 2));
const info = { root, remote, devices: {} };
const kids = [];

for (const [i, key] of ['a', 'b'].entries()) {
  const userData = path.join(root, key, 'userData'), dataDir = path.join(root, key, 'data');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const mcp = { port: 47931 + i, token: 'dev-two-' + key };
  const debugPort = 9381 + i;
  json(path.join(userData, 'settings.json'), { dataDir, syncRemote: remote, screenshot: false, keepAwake: false, browser: false, mcp: true });
  json(path.join(userData, 'mcp.json'), mcp);
  json(path.join(userData, 'device.json'), { id: 'dev2000' + key, name: 'dev-' + key.toUpperCase(), createdAt: new Date().toISOString() });
  const env = { ...process.env, MASS_DEV_SYNC: '1', MASS_LINK_PORT: String(24811 + i), MASS_LINK_HOST: '127.0.0.1', MASS_LINK_IPS: '127.0.0.1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const log = fs.openSync(path.join(root, key, 'electron.log'), 'a');
  const kid = spawn(exe, [repo, `--user-data-dir=${userData}`, `--remote-debugging-port=${debugPort}`], { cwd: repo, env, stdio: ['ignore', log, log] });
  kids.push(kid);
  info.devices[key] = { pid: kid.pid, userData, dataDir, debugPort, mcp, log: path.join(root, key, 'electron.log') };
  console.log(`${key.toUpperCase()}  pid ${kid.pid}  调试 ${debugPort}  MCP ${mcp.port}  数据 ${dataDir}`);
}
json(path.join(root, 'info.json'), info);
console.log('info: ' + path.join(root, 'info.json'));

function kill(kid) {
  if (kid.exitCode !== null || !kid.pid) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(kid.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else kid.kill();
  } catch { /* 已经没了 */ }
}
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  kids.forEach(kill);
  if (process.argv.includes('--keep')) { console.log('留着 ' + root); return; }
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  catch (e) { console.error(`临时目录没删掉（${e.message}），手动删：${root}`); }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);
let alive = kids.length;
kids.forEach(k => k.on('exit', () => { if (--alive === 0) process.exit(0); }));
