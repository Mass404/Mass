// 代码仓库：看改动、挑着提交、大文件和密钥不带、推、拉、两边都改了、自动提交。都在临时仓库里真跑。node scripts/repos-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const R = require('../src/repos');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'repos-')), A = path.join(top, '甲'), B = path.join(top, '乙'), O = path.join(top, 'o.git');
const g = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (dir, f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const get = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const me = dir => { for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(dir, 'config', k, v); };
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const err = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
(async () => {
  g(top, 'init', '-q', '--bare', '-b', 'main', 'o.git'); g(top, 'init', '-q', '-b', 'main', '甲'); me(A);
  put(A, 'src/里 面.txt', '一\n'); put(A, 'docs/说明.md', '说明\n'); put(A, 'a.txt', 'a\n');
  let s = await R.status(A);
  ok('还没有提交的新仓库也读得出来；按文件夹归类', s.count === 3 && s.groups.map(x => x.name).sort().join() === ['docs', 'src', '根目录'].sort().join(), JSON.stringify(s));
  ok('只提交勾上的文件夹', (await R.commit(A, { message: '头一次', only: ['src'] })).count === 1 && g(A, 'log', '-1', '--format=%s') === '头一次' && (await R.status(A)).count === 2);
  ok('不写说明就按文件夹写', /docs/.test((await R.commit(A)).message) && await R.commit(A) === null);
  ok('没有远程：推不了，说清楚', /没有远程/.test(await err(() => R.push(A))));
  g(A, 'remote', 'add', 'origin', O);
  await R.push(A); ok('第一次推会接上远程分支', (await R.status(A)).upstream === 'origin/main' && g(O, 'log', '--format=%s').includes('头一次'));

  put(A, '.env', 'KEY=1'); put(A, 'x/server.pem', 'k'); put(A, '.env.example', 'KEY='); fs.writeFileSync(path.join(A, 'big.bin'), Buffer.alloc(10 * 1048576 + 1));
  g(A, 'add', 'big.bin', '.env');   // 之前手工暂存过的也不能混进去
  s = await R.status(A);
  ok('像密钥的、大文件单列出来，模板不算', s.held.map(f => f.path).sort().join() === '.env,big.bin,x/server.pem' && s.count === 1, JSON.stringify(s.held));
  await R.commit(A); const names = g(A, 'show', '--name-only', '--format=', 'HEAD');
  ok('提交里没有它们，文件还在', names === '.env.example' && fs.existsSync(path.join(A, 'big.bin')) && get(A, '.env') === 'KEY=1', names);
  for (const f of ['.env', 'x/server.pem', 'big.bin']) fs.rmSync(path.join(A, f));
  g(A, 'mv', 'a.txt', 'b.txt'); fs.rmSync(path.join(A, 'docs/说明.md'));
  await R.commit(A, { message: '改名和删' }); ok('改名、删除都提交得进去', !(await R.status(A)).count && g(A, 'ls-files').includes('b.txt') && !g(A, 'ls-files').includes('a.txt'));
  put(A, 'keep.log', 'x'); await R.commit(A); put(A, '.gitignore', '*.log\n'); g(A, 'rm', '-q', '--cached', 'keep.log');
  await R.commit(A); ok('从 git 里拿掉、文件留着的那种不会又加回去', !g(A, 'ls-files').includes('keep.log') && fs.existsSync(path.join(A, 'keep.log')));
  await R.push(A);

  g(top, 'clone', '-q', '-c', 'core.autocrlf=false', O, '乙'); me(B);
  put(B, 'src/乙.txt', '乙\n'); await R.commit(B); await R.push(B);
  put(A, 'src/甲.txt', '甲\n'); await R.commit(A); put(A, 'b.txt', '没提交的\n');
  ok('那边有新的：推会叫你先拉', /先拉取/.test(await err(() => R.push(A))));
  ok('拉下来接上，没提交的改动还在', (await R.pull(A)).behind === 1 && get(A, 'src/乙.txt') === '乙\n' && get(A, 'b.txt') === '没提交的\n' && (await R.status(A)).ahead === 1);
  await R.commit(A); await R.push(A); await R.pull(B);

  put(A, 'b.txt', '甲改\n'); put(A, 'src/一起.txt', '1\n'); await R.commit(A); await R.push(A);
  put(B, 'b.txt', '乙改\n');
  ok('那边改的这边也正改着、没提交：不拉，先叫提交', /先把这边的提交/.test(await err(() => R.pull(B))) && get(B, 'b.txt') === '乙改\n');
  await R.commit(B); const head = g(B, 'rev-parse', 'HEAD'), p = await R.pull(B);
  ok('两边都改了：退回原样，说出是哪个文件', p.clash.join() === 'b.txt' && g(B, 'rev-parse', 'HEAD') === head && !(await R.status(B)).blocked && get(B, 'b.txt') === '乙改\n', JSON.stringify([p, head, g(B, 'rev-parse', 'HEAD'), (await R.status(B)).blocked, get(B, 'b.txt')]));
  ok('用这边的：这个文件整个用这边，别的照样合进来，推得上去', await R.resolve(B, 'ours') === 1 && get(B, 'b.txt') === '乙改\n' && get(B, 'src/一起.txt') === '1\n' && await err(() => R.push(B)) === '');
  await R.pull(A); put(A, 'b.txt', '甲又改\n'); await R.commit(A); await R.push(A); fs.rmSync(path.join(B, 'b.txt')); await R.commit(B); await R.pull(B);
  ok('这边删了那边改了：用那边的就回来', await R.resolve(B, 'theirs') === 1 && get(B, 'b.txt') === '甲又改\n');
  await R.push(B); await R.pull(A); put(A, 'b.txt', '最后\n'); await R.commit(A); await R.push(A); fs.rmSync(path.join(B, 'b.txt')); await R.commit(B); await R.pull(B);
  ok('用这边的：删掉的就还是删掉', await R.resolve(B, 'ours') === 1 && !fs.existsSync(path.join(B, 'b.txt')) && !(await R.status(B)).blocked);
  await R.push(B); await R.pull(A);

  g(A, 'commit', '-q', '--amend', '-m', '改写'); g(A, 'push', '-q', '-f'); const b0 = g(B, 'rev-parse', 'HEAD');
  ok('远程历史被改写过：不动，交给人', /改写/.test(await err(() => R.pull(B))) && g(B, 'rev-parse', 'HEAD') === b0);

  let t = 1e12; const told = [], au = R.auto({ list: () => [A], tell: (n, w) => told.push(w), now: () => t });
  put(A, 'src/自动.txt', '1'); await au.tick(); t += 5 * 60e3; put(A, 'src/自动.txt', '22'); fs.utimesSync(path.join(A, 'src/自动.txt'), 1, 1); await au.tick(); t += 6 * 60e3; await au.tick();
  ok('还在改就不提交', (await R.status(A)).count === 1);
  t += 5 * 60e3; await au.tick(); ok('10 分钟没动就提交并推上去', !(await R.status(A)).count && (await R.status(A)).ahead === 0 && /自动提交：src/.test(g(O, 'log', '-1', '--format=%s')));
  g(A, 'remote', 'set-url', 'origin', path.join(top, '没有.git')); put(A, 'src/再.txt', '1'); for (let i = 0; i < 4; i++) { await au.tick(); t += 11 * 60e3; }
  ok('推不上：提交还在，只提醒一次', told.length === 1 && au.error(A) && (await R.status(A)).ahead === 1, JSON.stringify(told));
  fs.writeFileSync(path.join(A, '.git/index.lock'), ''); ok('别的 git 在跑：不动它', /正在跑/.test(await err(() => R.commit(A))) && (await R.status(A)).blocked); fs.rmSync(path.join(A, '.git/index.lock'));

  ok('选装着几个仓库的文件夹：都找出来；选里面的子文件夹：找到它的仓库', (await R.find(top)).length === 2 && R.same((await R.find(path.join(A, 'src')))[0], fs.realpathSync.native(A)));
  ok('文件夹没了：说一声，不报错', /不在了/.test((await R.status(path.join(top, '没有'))).error));
  ok('网址里的账号口令不显示', !R.say('fatal: https://u:secret@github.com/a/b.git oops').includes('secret'));
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
  console.log(fail ? `${fail} 条没过` : '全过'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
