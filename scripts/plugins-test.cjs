// 自己的插件：代码跟着同步，环境各装各的（src/plugins.js）。node scripts/plugins-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const P = require('../src/plugins'), T = require('../src/toolbox'), sync = require('../src/sync');
let fail = 0;
const ok = (n, c, x = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + x}`); if (!c) fail++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-plugins-')), data = path.join(tmp, 'data'), code = path.join(data, 'plugins'), home = path.join(tmp, 'local', 'plugins');
  const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  const man = (id, m) => put(path.join(code, id, 'plugin.json'), '\uFEFF' + JSON.stringify(m));
  const py = execFileSync('python', ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8' }).trim();
  let beats = 0;
  const p = P.make({ code: () => code, home: () => home, changed: () => beats++, extra: () => ({ tools: { ffmpeg: py }, notebook: '' }) });
  p.prepare(); ok('一个插件都没有：什么都不建', !fs.existsSync(home));
  // 假的公共 Python：安装脚本放一个能转给真 Python 的 python.cmd
  man('python', { name: 'Python 环境', toolVersion: 'v1', tools: { python: 'bin/py/python.cmd' } });
  put(path.join(code, 'python', 'install.ps1'), '\uFEFFparam([string]$Bin, [string]$Version)\nWrite-Host "在建"\nNew-Item -ItemType Directory -Force "$Bin\\py" | Out-Null\n' + `[IO.File]::WriteAllText("$Bin\\py\\python.cmd", "@\`"${py}\`" %*")\n[IO.File]::WriteAllText("$Bin\\version.txt", $Version)\n`);
  man('draw', { name: '画图', description: '画', toolVersion: 'x' }); put(path.join(code, 'draw', 'draw.py'), 'import sys\nprint("|".join(sys.argv[1:]))\nsys.exit(7 if "坏" in sys.argv else 0)\n');
  man('broken', { name: '装不上的', toolVersion: '2', tools: { big: 'bin/big.exe' } }); put(path.join(code, 'broken', 'install.ps1'), '\uFEFFparam($Bin, $Version)\nWrite-Host "下载"\nthrow "本机没有 Node.js：先装 Node，再点安装"\n');
  put(path.join(code, 'agents', 'art_run.py'), ''); put(path.join(code, 'bad name', 'plugin.json'), '{}');
  ok('只认有 plugin.json、名字规矩的', p.list().map(x => x.id).join() === 'broken,draw,python');
  ok('没装的说没装；只用 Python 的跟着 Python 走', p.one('python').state === '没装' && p.one('draw').state === '先装 Python 环境' && p.one('没有') === null && p.one('../x') === null);
  p.prepare();
  const bin = path.join(code, 'python', 'bin');
  ok('bin 是指到本机文件夹的链接', fs.lstatSync(bin).isSymbolicLink() && fs.realpathSync(bin) === fs.realpathSync(path.join(home, 'python')));
  ok('不用装的不接 bin', !fs.existsSync(path.join(code, 'draw', 'bin')));
  const call = (id, ...a) => spawnSync('cmd.exe', ['/d', '/c', path.join(home, 'cmd', `${id}.cmd`), ...a], { encoding: 'utf8' });
  ok('Python 没装就跑：说去哪装', call('draw', 'a').status === 1 && /「工具」页/.test(call('draw', 'a').stderr));
  const r = await p.install('python');
  ok('装好：记下版本，靠它的也能用了', r.state === '好了' && !r.job.error && p.one('draw').state === '好了' && beats > 1, JSON.stringify(r));
  const o = call('draw', '一个 空格', '中文'); ok('命令：参数原样传进去，中文不乱', o.stdout.trim() === '一个 空格|中文' && o.status === 0, JSON.stringify([o.stdout, o.stderr]));
  ok('命令：脚本失败的退出码带得回来', call('draw', '坏').status === 7);
  await p.install('broken');
  ok('装不上：把脚本说的原因写出来', /先装 Node/.test(p.one('broken').job.error) && !p.one('broken').job.busy, JSON.stringify(p.one('broken').job));
  ok('不用装的不能装', /不用装/.test(await err(() => p.install('draw'))));
  man('python', { name: 'Python 环境', toolVersion: 'v2', tools: { python: 'bin/py/python.cmd' } }); ok('代码换了版本：要升级', p.one('python').state === '要升级');
  ok('找工具：别处装好的优先，没有就是空', p.tool('ffmpeg') === py && p.tool('python').endsWith('python.cmd') && p.tool('没有') === '');
  ok('脚本读得到这台的情况', JSON.parse(fs.readFileSync(path.join(home, 'here.json'), 'utf8')).tools.ffmpeg === py);
  // bin 换过地方、别人放的真文件夹
  fs.rmdirSync(bin); fs.mkdirSync(path.join(tmp, '旧')); put(path.join(tmp, '旧', '别删.txt'), 'x'); fs.symlinkSync(path.join(tmp, '旧'), bin, 'junction'); p.prepare();
  ok('链接指错了重接，原来指的文件夹不动', fs.realpathSync(bin) === fs.realpathSync(path.join(home, 'python')) && fs.existsSync(path.join(tmp, '旧', '别删.txt')));
  put(path.join(code, 'broken2', 'plugin.json'), '{}'); put(path.join(code, 'broken2', 'install.ps1'), ''); put(path.join(code, 'broken2', 'bin', 'a.txt'), 'x'); p.prepare();
  ok('bin 是真文件夹：不动它', fs.existsSync(path.join(code, 'broken2', 'bin', 'a.txt')) && !fs.lstatSync(path.join(code, 'broken2', 'bin')).isSymbolicLink());
  // 同步：几个 GB 的环境绝不能进数据仓库
  put(path.join(home, 'python', 'huge.bin'), 'x'); put(path.join(code, 'draw', '__pycache__', 'a.pyc'), 'x');
  execFileSync('git', ['init', '-q'], { cwd: data }); fs.writeFileSync(path.join(data, '.gitignore'), sync.IGNORE); execFileSync('git', ['add', '-A'], { cwd: data, stdio: 'ignore' });
  const files = execFileSync('git', ['ls-files'], { cwd: data, encoding: 'utf8' });
  ok('同步只带代码，不带环境和缓存', /plugins\/draw\/draw\.py/.test(files) && !/\/bin\/|\/bin$|huge|pycache/m.test(files), files);
  // 「工具」页
  T.writePlugins ? T.writePlugins(data, [{ id: 'draw', name: '画图', group: '画面', what: '画', how: '{run} 后面跟参数', at: {} }]) : fs.writeFileSync(T.plugFile(data), JSON.stringify([{ id: 'draw', name: '画图', group: '画面', what: '画', how: '{run} 后面跟参数', at: {} }]));
  const said = await T.act(data, { action: 'get', id: 'draw' }, { who: 'x', device: 'pc1', own: p.one });
  ok('bot 看到的是这台能直接跑的命令', said.includes(path.join(home, 'cmd', 'draw.cmd') + ' 后面跟参数'), said);
  ok('还没装好的，bot 知道要请用户点', (fs.rmSync(path.join(home, 'python', 'version.txt')), /请用户在「工具」页/.test(await T.act(data, { action: 'get', id: 'draw' }, { who: 'x', device: 'pc1', own: p.one }))), said);
  p.stop(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `${fail} 条没过` : '全过'); process.exit(fail ? 1 : 0);
})();
