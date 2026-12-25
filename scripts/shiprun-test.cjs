// 发版：scripts/ship.mjs 在临时仓库里真跑（测试、GitHub 是假的），和 Mass 里在后台跑它的 src/shiprun.js。node scripts/shiprun-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFileSync, spawn } = require('child_process');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'shiprun-')), A = path.join(top, '甲'), B = path.join(top, '乙'), O = path.join(top, 'o.git'), RUNS = path.join(top, 'runs.txt'), MODE = path.join(top, 'mode.txt');
const g = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (f, t, dir = A) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const ver = () => JSON.parse(fs.readFileSync(path.join(A, 'package.json'), 'utf8')).version, head = () => g(A, 'rev-parse', 'HEAD');
const save = m => { g(A, 'add', 'src', 'scripts'); g(A, 'commit', '-q', '-m', m); }, tested = () => (fs.existsSync(RUNS) ? fs.readFileSync(RUNS, 'utf8').length : 0), tags = dir => g(dir, 'tag').split('\n').filter(Boolean).sort().join();
let fail = 0; const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };

// 假 GitHub：标签到了才有打包任务，问第二次才发好
const PUSHED = path.join(top, 'pushed.txt'), hub = { latest: '0.0.1', bad: false, asked: 0, deaf: false, out: new Set(['0.2.9']) };
// 装聋：头一次推的标签不理，撤掉重推的才认
const heard = () => !hub.deaf || fs.readFileSync(PUSHED, 'utf8').split('\n').filter(l => /^0+ .* refs\/tags\//.test(l)).length > 1;
const server = http.createServer((q, r) => {
  const v = /branch=v([\d.]+)/.exec(q.url)?.[1], one = /releases\/download\/v([\d.]+)\//.exec(q.url)?.[1];
  if (one) { r.statusCode = hub.out.has(one) ? 200 : 404; return r.end(); }
  if (q.url.endsWith('/runs/7/jobs')) return r.end(JSON.stringify({ jobs: [{ id: 8, conclusion: 'failure' }] }));
  if (q.url.endsWith('/check-runs/8/annotations')) return r.end(JSON.stringify([{ title: '', message: 'exit 1' }, { title: '没发成', message: 'electron-builder\n  盘满了' }]));
  if (q.url.includes('/latest.yml')) { if (++hub.asked > 1 && !hub.bad && tags(O) && heard()) hub.out.add(hub.latest = JSON.parse(g(O, 'show', 'main:package.json')).version); return r.end(`version: ${hub.latest}\nfiles:\n`); }
  r.end(JSON.stringify({ workflow_runs: v && tags(O).includes(`v${v}`) && heard() ? [{ id: 7, head_sha: g(O, 'rev-parse', `v${v}`), status: hub.bad ? 'completed' : 'in_progress', conclusion: hub.bad ? 'failure' : null, html_url: 'https://github.com/x/y/actions/runs/7' }] : [] }));
});
const env = () => ({ ...process.env, NO_PROXY: '127.0.0.1', MASS_SHIP_WEB: hub.url, MASS_SHIP_API: hub.url, MASS_SHIP_EVERY: '50', MASS_SHIP_DEAF: '400', FAKE_RUNS: RUNS, FAKE_MODE: MODE });
const ship = (...a) => { hub.asked = 0; return new Promise(done => { const c = spawn(process.execPath, [path.join(A, 'scripts/ship.mjs'), ...a], { cwd: top, env: env(), windowsHide: true }); let out = ''; for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', d => { out += d; }); c.on('close', code => done({ code, out, why: /^✗ (.+)$/m.exec(out)?.[1] || '' })); }); };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); hub.url = `http://127.0.0.1:${server.address().port}`;
  g(top, 'init', '-q', '--bare', '-b', 'main', 'o.git'); g(top, 'init', '-q', '-b', 'main', '甲');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(A, 'config', k, v);
  const pkg = { name: 'x', version: '0.2.9', scripts: { ship: 'node scripts/ship.mjs' }, build: { publish: [{ owner: 'x', repo: 'y' }] } };
  put('package.json', JSON.stringify(pkg, null, 2) + '\n'); put('package-lock.json', JSON.stringify({ name: 'x', version: '0.2.9', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '0.2.9' } } }, null, 2) + '\n'); put('.gitignore', '.cache/\n');
  put('src/a.js', '1'); for (const f of ['scripts/ship.mjs', 'src/repos.js']) put(f, fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
  put('scripts/test.mjs', `import fs from 'node:fs'; import { execSync } from 'node:child_process';
if (process.argv.includes('--list')) { console.log('a-test.cjs\\nb-test.cjs'); process.exit(0); }
fs.appendFileSync(process.env.FAKE_RUNS, '.'); const mode = fs.existsSync(process.env.FAKE_MODE) ? fs.readFileSync(process.env.FAKE_MODE, 'utf8') : '';
console.log('过    a                1s'); if (mode === 'slow') await new Promise(r => setTimeout(r, 60000));
if (mode === 'edit') fs.writeFileSync('src/a.js', 'edit');
if (mode === 'bad') { console.log('没过  b                1s\\n重跑还是没过  b                1s'); process.exit(1); }
console.log('过    b                1s');`);
  g(A, 'add', '-A'); g(A, 'commit', '-q', '-m', '0.2.9'); g(A, 'remote', 'add', 'origin', O); g(A, 'push', '-q', '-u', 'origin', 'main'); g(A, 'tag', 'v0.2.9'); g(A, 'push', '-q', 'origin', 'v0.2.9');

  put('src/a.js', '2'); put('src/new.js', 'n'); let r = await ship();
  ok('没提交的先说出来，什么都不动', r.code === 1 && /还有没提交的/.test(r.why) && r.why.includes('src/a.js') && r.why.includes('src/new.js') && ver() === '0.2.9' && !tested(), r.out);
  save('改了点'); put('草稿/随手.txt', 'x'); r = await ship();
  ok('一条命令发好，逢 9 进位；仓库里别处的新文件不拦', r.code === 0 && ver() === '0.3.0' && /» 0\.3\.0 发好了/.test(r.out) && r.out.includes('» 跑测试 2/2'), r.out);
  ok('标签和 main 一起推上去，锁文件的版本也改了，只带这两个文件', tags(O) === 'v0.2.9,v0.3.0' && g(O, 'rev-parse', 'v0.3.0') === g(O, 'rev-parse', 'main') && g(A, 'log', '-1', '--format=%s') === '0.3.0' && g(A, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort().join() === 'package-lock.json,package.json' && JSON.parse(fs.readFileSync(path.join(A, 'package-lock.json'), 'utf8')).packages[''].version === '0.3.0');
  let n = tested(); r = await ship(); ok('没有新东西再点：不出新版，看一眼 GitHub 发好没', r.code === 0 && ver() === '0.3.0' && tested() === n && r.out.includes('0.3.0 发好了'), r.out);

  put('src/a.js', '3'); save('有毛病'); fs.writeFileSync(MODE, 'bad'); let h = head(); r = await ship();
  ok('测试没过：说出哪个，不改版本不推', r.code === 1 && r.why === '测试没过：b' && head() === h && ver() === '0.3.0' && tags(O) === 'v0.2.9,v0.3.0', r.out);
  fs.writeFileSync(MODE, 'edit'); r = await ship(); ok('测着的时候代码变了：不发', r.code === 1 && /又有改动/.test(r.why) && head() === h, r.out);
  g(A, 'checkout', '-q', '--', 'src/a.js'); fs.rmSync(MODE);
  put('hooks/pre-receive', '#!/bin/sh\necho "error: 不收" >&2\nexit 1\n', O); fs.chmodSync(path.join(O, 'hooks/pre-receive'), 0o755); r = await ship();
  ok('没推上去：退回原样，说原因', r.code === 1 && /没推上去，已经退回原样/.test(r.why) && head() === h && ver() === '0.3.0' && !tags(A).includes('v0.3.1') && !g(A, 'status', '--porcelain', '-uno'), r.out);
  fs.rmSync(path.join(O, 'hooks/pre-receive')); n = tested();
  // 上次正好断在「提交了版本号、还没推」
  g(A, 'tag', 'v0.3.1'); execFileSync('npm version 0.3.1 --no-git-tag-version', { cwd: A, shell: true, stdio: 'ignore', windowsHide: true }); g(A, 'commit', '-q', '-am', '0.3.1');
  r = await ship(); ok('断在半路再点：接着发同一个号，测过的不重测', r.code === 0 && ver() === '0.3.1' && tested() === n && r.out.includes('这份代码测过了') && g(O, 'rev-parse', 'v0.3.1') === head() && g(A, 'rev-parse', 'HEAD~1') === h, r.out);

  put('src/a.js', '4'); save('再来'); hub.bad = true; r = await ship(); ok('GitHub 打包没成：给出那一页', r.code === 1 && r.why.includes('/actions/runs/7') && r.why.includes('（盘满了）') && tags(O).includes('v0.3.2'), r.out); hub.bad = false;
  put('src/a.js', '4 修好'); save('修好'); r = await ship();
  ok('改好再发：号不变，标签挪到新的提交', r.code === 0 && ver() === '0.3.2' && g(O, 'rev-parse', 'v0.3.2') === head() && g(O, 'rev-parse', 'main') === head() && g(A, 'log', '-1', '--format=%s') === '修好' && r.out.includes('0.3.2 发好了'), r.out);
  g(top, 'clone', '-q', O, '乙'); g(B, 'config', 'user.name', 't'); g(B, 'config', 'user.email', 't@t'); put('src/b.js', 'b', B); g(B, 'add', '-A'); g(B, 'commit', '-q', '-m', '那边的'); g(B, 'push', '-q');
  put('src/a.js', '5'); save('这边的'); r = await ship(); ok('那边有新提交：先叫拉取', r.code === 1 && /先拉取/.test(r.why) && ver() === '0.3.2', r.out);
  g(A, 'pull', '-q', '--rebase'); r = await ship('0.9.8'); ok('能指定版本号', r.code === 0 && ver() === '0.9.8', r.out);
  put('hooks/post-receive', `#!/bin/sh\ncat >> "${PUSHED.replace(/\\/g, '/')}"\n`, O); fs.chmodSync(path.join(O, 'hooks/post-receive'), 0o755);
  hub.deaf = true; put('src/a.js', '聋'); save('装聋'); r = await ship(); const p = fs.readFileSync(PUSHED, 'utf8').split('\n').filter(l => l.includes('refs/tags/'));
  ok('GitHub 没接到标签：自己重推一次，还是同一个提交', r.code === 0 && r.out.includes('标签重推一次') && p.length === 3 && g(O, 'rev-parse', 'v0.9.9') === head(), r.out + p.join('|')); hub.deaf = false;
  put('src/a.js', '6'); save('又来');

  const S = require('../src/shiprun'), said = [], end = []; hub.asked = 0;
  const m = S.make({ env, changed: () => said.push(m.of(A).text), done: (d, f, t) => end.push([f, t]) });
  ok('只有写了 ship 的仓库能发', S.canShip(A) === '0.9.9' && S.canShip(top) === ''); let e = ''; try { m.start(top); } catch (x) { e = x.message; } ok('没写的点不动', /没写怎么发版/.test(e));
  m.start(A); e = ''; try { m.start(A); } catch (x) { e = x.message; } ok('在发的不能再点一次', /已经在发/.test(e) && m.count() === 1 && m.of(A).on);
  const until = async f => { for (let i = 0; i < 600 && !f(); i++) await new Promise(x => setTimeout(x, 100)); };
  await until(() => end.length); ok('后台跑完：一步步报，进到 1.0.0', end[0]?.[0] === '' && end[0][1] === '1.0.0 发好了' && said.includes('跑测试 1/2') && ver() === '1.0.0' && !m.of(A).on && !m.count(), JSON.stringify([end, said]));
  put('src/a.js', '7'); save('停一下'); fs.writeFileSync(MODE, 'slow'); h = head(); m.start(A); await until(() => m.of(A).text === '跑测试 1/2'); m.stop(A); await until(() => !m.count());
  ok('能停：没改没推，不报失败', !m.count() && !m.of(A).fail && end.length === 1 && head() === h && ver() === '1.0.0');
  fs.writeFileSync(MODE, 'bad'); m.start(A); await until(() => end.length > 1); ok('没成的原因留在那里', end[1]?.[0] === '测试没过：b' && m.of(A).fail === '测试没过：b', JSON.stringify(end));

  server.close(); server.closeAllConnections(); try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 临时文件夹，留着也没事 */ }
  console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
