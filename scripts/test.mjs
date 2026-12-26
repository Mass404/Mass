// 跑测试：npm test（全部，几个同时跑）；npm test -- jobs team（只跑名字里带这些字的）；
// npm test -- --changed（只跑还没提交的改动碰得到的：顺着 require / import / 读文件往下找）。
// 失败的最后自动单独重跑一次：电脑忙的时候有的测试会等超时，单独跑能过就标出来，不当成失败。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const want = process.argv.slice(2).filter(a => !a.startsWith('--'));
const onlyChanged = process.argv.includes('--changed');
const LIMIT = 30 * 60e3;
// 大半时间花在起 git 进程上，杀毒软件每个都扫：4 个一起就到顶，再多反而互相拖（12-20 量过）
const lanes = Number(process.env.MASS_TEST_LANES) || Math.max(1, Math.min(4, Math.floor(os.cpus().length / 3)));
const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-tests-'));
const PARTS = { 'sync-merge-test.cjs': 4, 'login-test.cjs': 4 };   // 最慢的（上千条 git）拆开同时跑，测试自己认 MASS_TEST_PART
// 起一次 git 就要 0.2 秒（电脑忙的时候 0.7 秒），所以不让它每次提交、拉取后再起一个去整理仓库
const QUIET_GIT = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' };
const slow = f => ['login-test.cjs', 'sync-merge-test.cjs'].indexOf(f);
const size = f => fs.statSync(path.join(here, f)).size;

// 一个测试用得到哪些 src 文件：require / import 的，和引号里写着的文件名（path.join(SRC, 'main.js')、起子进程的 'engine/pi.mjs'），一路找下去。
// 注释里提到的不算，'origin/main' 这种不是文件的也不算（12-25：以前算，改一行球的样式要跑 44 项）。
// 页面（html）只有测试自己打开的才往里找：测试里的 electron 是假的，src 里开窗口不会真的把页面跑起来
const srcFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(f => f.replace(/\\/g, '/')).filter(f => /\.(js|mjs|cjs|html|css)$/.test(f));
const isPage = f => /\.(html|css)$/.test(f), noExt = f => f.replace(/\.\w+$/, ''), known = new Map();
function uses(file, fromTest = false) {   // file 是 src 里的相对路径，fromTest 时是 scripts 里的文件名
  const key = `${fromTest}:${file}`; if (known.has(key)) return known.get(key);
  const at = path.join(root, fromTest ? 'scripts' : 'src', file), text = fs.readFileSync(at, 'utf8'), out = new Set();
  // 自己包了一层的加载：const S = f => require(path.join(SRC, f))，后面写 S('posts')
  const own = [...text.matchAll(/(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\w+|\([^()]*\))\s*=>[^\n;]*?(?:require|import)\(/g)].map(m => m[1]), before = new RegExp(`(?:join|resolve|require|import|load\\w*|read\\w*|src|from${own.map(n => `|\\b${n}`).join('')})\\(?[^()\\n]*$`, 'i');
  for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)) {
    const lit = m[2]; if (!/^[\w./@${}-]+$/.test(lit)) continue;
    if (lit[0] === '.') { const abs = path.relative(path.join(root, 'src'), path.resolve(path.dirname(at), lit)).replace(/\\/g, '/'), hit = srcFiles.find(f => f === abs || (!isPage(f) && (noExt(f) === abs || noExt(f) === `${abs}/index`))); if (hit) { out.add(hit); continue; } }
    const tail = lit.replace(/^[./]+/, '').replace(/^src\//, '');
    if (lit.includes('${')) {   // 拼出来的名字：`${name}.mjs`，对得上的都算
      if (m[1] === '`' && /\$\{[^}]*\}[\w-]*\.(js|mjs|cjs)$/.test(tail)) { const like = new RegExp(`(^|/)${tail.split(/\$\{[^}]*\}/).map(x => x.replace(/[.]/g, '\\.')).join('[\\w.-]+')}$`); for (const f of srcFiles) if (like.test(f)) out.add(f); }
      continue;
    }
    if (/\.(js|mjs|cjs|html|css)$/.test(tail)) {   // 写了后缀的：同一个文件夹里有就是它，没有就把同名的都算上
      const hits = srcFiles.filter(f => f === tail || f.endsWith(`/${tail}`)), near = !fromTest && hits.filter(f => path.posix.dirname(f) === path.posix.join(path.posix.dirname(file), path.posix.dirname(tail)));
      for (const f of near?.length ? near : hits) out.add(f);
    } else if (before.test(text.slice(Math.max(0, m.index - 80), m.index))) for (const f of srcFiles) if (!isPage(f) && (noExt(f) === tail || (tail.includes('/') && noExt(f).endsWith(`/${tail}`)))) out.add(f);   // 没写后缀的：path.join(SRC, 'store')
  }
  known.set(key, [...out]); return known.get(key);
}
function reach(test) {
  const seen = new Set(), todo = uses(test, true).map(f => [f, true]);
  while (todo.length) { const [f, direct] = todo.pop(); if (seen.has(f)) continue; seen.add(f); if (isPage(f) ? direct && f.endsWith('.html') : true) todo.push(...uses(f).map(g => [g, isPage(f)])); }
  return seen;
}
const changed = onlyChanged ? execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).map(l => l.slice(3).split(' -> ').pop()) : [];
const ALL = 'assets-test.cjs';   // 它把 src 下的文件全读一遍，不算「用到」；页面、图、打包清单一动就跑（很快）
const touched = f => {
  if (onlyChanged && f === ALL) return changed.some(c => /^(src|assets)\/|^package\.json$/.test(c));
  if (!onlyChanged || changed.includes(`scripts/${f}`) || changed.includes('package.json') && !changed.some(c => c.startsWith('src/'))) return true;
  const own = fs.readFileSync(path.join(here, f), 'utf8'); if (changed.some(c => /^scripts\/(?!.*-test\.cjs$)/.test(c) && own.includes(path.posix.basename(c)))) return true;   // 测的是 scripts 里的脚本（ship.mjs、release.mjs）
  const r = reach(f);
  return changed.some(c => c.startsWith('src/') && r.has(c.slice(4)));
};
const files = fs.readdirSync(here).filter(f => f.endsWith('-test.cjs') && (!want.length || want.some(w => f.includes(w))) && touched(f))
  .sort((a, b) => slow(b) - slow(a) || size(b) - size(a))   // 慢的先跑，免得最后剩一个长的
  .flatMap(f => PARTS[f] ? Array.from({ length: PARTS[f] }, (_, i) => ({ f, part: i + 1 })) : [{ f }]);
if (!files.length) { console.log(onlyChanged ? '这次的改动没碰到任何测试' : '没有对得上的测试'); process.exit(onlyChanged ? 0 : 1); }
if (process.argv.includes('--reach')) { console.log(JSON.stringify(Object.fromEntries(files.map(x => [x.f, [...reach(x.f)]])))); process.exit(0); }   // 给检查用：每个测试算出来用得到什么
if (process.argv.includes('--list')) { console.log(files.map(x => x.f + (x.part ? ` ${x.part}` : '')).join('\n')); process.exit(0); }

const run = job => new Promise(resolve => {
  const { f, part } = job, name = f.replace('-test.cjs', '') + (part ? ` ${part}/${PARTS[f]}` : '');
  const t0 = Date.now(), log = path.join(logs, `${name.replace(/\W+/g, '-')}.log`), out = fs.openSync(log, 'w');
  const trace = `${log}.used`; fs.rmSync(trace, { recursive: true, force: true }); fs.mkdirSync(trace);
  const child = spawn(process.execPath, [path.join(here, f)], { cwd: root, stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env, ...QUIET_GIT, ...(part ? { MASS_TEST_PART: String(part) } : {}), MASS_TEST_TRACE: trace, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${path.join(here, 'test-trace.cjs').replace(/\\/g, '/')}"`.trim() } });
  const timer = setTimeout(() => child.kill(), LIMIT);
  child.on('error', () => {});
  child.on('close', code => {
    clearTimeout(timer); fs.closeSync(out);
    // 有的测试出错也退 0，所以两样都看
    const fails = fs.readFileSync(log, 'utf8').split('\n').filter(l => /^(FAIL|✗)/.test(l));
    const used = new Set(fs.readdirSync(trace).flatMap(x => fs.readFileSync(path.join(trace, x), 'utf8').split('\n')).filter(x => srcFiles.includes(x))), sure = reach(f);
    if (f !== ALL) for (const x of used) if (!sure.has(x)) (unseen[f] ||= new Set()).add(x);
    resolve({ job, name, log, fails, good: code === 0 && !fails.length, sec: Math.round((Date.now() - t0) / 1000) });
  });
});
const unseen = {};   // 真的用到了、挑测试时却算不到的
const show = (r, tag) => console.log(`${tag}  ${r.name.padEnd(16)} ${r.sec}s`);

const t0 = Date.now(), queue = [...files], bad = [];
await Promise.all(Array.from({ length: Math.min(lanes, files.length) }, async () => {
  while (queue.length) { const r = await run(queue.shift()); show(r, r.good ? '过  ' : '没过'); if (!r.good) bad.push(r); }
}));
let failed = 0;
for (const b of bad) {
  const r = await run(b.job);
  if (r.good) { show(r, '重跑过'); console.log(`      一起跑时没过：${b.fails[0] || '退出码不对或超时'}`); continue; }
  failed++; show(r, '重跑还是没过');
  for (const l of r.fails.slice(0, 10)) console.log(`      ${l}`);
  console.log(`      记录：${r.log}`);
}
for (const f in unseen) console.log(`挑测试时会漏：${f} 用到了 ${[...unseen[f]].join('、')}，test.mjs 的 uses() 没认出来`);
console.log(`${new Set(files.map(x => x.f)).size} 个测试，${failed ? `${failed} 个没过` : '全过'}，${Math.round((Date.now() - t0) / 1000)} 秒`);
process.exit(failed ? 1 : 0);
