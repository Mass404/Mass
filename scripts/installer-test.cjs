// node scripts/installer-test.cjs —— 不真的下载：把官方脚本换成一小段 PowerShell，看它真的跑了、进度和报错写得对不对
const fs = require('fs'), os = require('os'), path = require('path');
const { make, why } = require('../src/installer.js');
let bad = 0;
const ok = (n, c, x = '') => { console.log((c ? 'ok  ' : 'FAIL') + ' ' + n + (c ? '' : ' ' + x)); if (!c) bad++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-')), mark = path.join(dir, 'done.txt');
const seen = [], at = (run, x = {}) => { const s = make({ url: 'https://example.invalid/x.ps1', run, found: async () => fs.existsSync(mark), changed: () => seen.push({ ...s.job }), ...x }); return s; };
(async () => {
  let s = at(`'装好' | Out-File -LiteralPath '${mark}'`);
  const p = s.install(); s.install();
  ok('点了马上写在装', s.job.busy && s.job.step === '在装' && seen.length === 1);
  await p;
  ok('命令真的跑了', fs.existsSync(mark));
  ok('装好后不忙、没报错', !s.job.busy && !s.job.error && !s.job.step, s.job.error);
  s = at("throw 'Fatal: Installation failed.'"); await s.install();
  ok('更新没成也说，哪怕旧的还在', s.job.error?.startsWith('没装上：') && s.job.error.includes('Installation failed'), s.job.error);
  fs.rmSync(mark);
  s = at("[Console]::OutputEncoding=[Text.Encoding]::UTF8; throw '无法连接到远程服务器'"); await s.install();
  ok('下不下来说看代理', s.job.error?.includes('代理'), s.job.error);
  s = at("'ok'"); await s.install();
  ok('跑完没找到程序', s.job.error?.includes('没找到'), s.job.error);
  s = at('Start-Sleep 60', { limit: 1500 }); const t = Date.now(); await s.install();
  ok('太久就停掉', s.job.error?.includes('停掉') && Date.now() - t < 20000, s.job.error);
  s = at("'x' | Out-File -LiteralPath '" + mark + "'"); s.job.error = '上次的错'; await s.install();
  ok('再点一次，上次的错清掉', s.job.error === null);
  ok('写不进去', why('Write Error: Permission denied or file is locked').includes('写不进去'));
  // 从 Mass 里开窗口跑命令会一启动就退（12-22）：main.js 里不许再这么写
  ok('不再开窗口装', !/NoExit|openConsole/.test(fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8')));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
