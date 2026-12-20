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
const PARTS = { 'sync-merge-test.cjs': 3 };   // 最慢的（上千条 git）拆开同时跑，测试自己认 MASS_TEST_PART
const slow = f => ['login-test.cjs', 'sync-merge-test.cjs'].indexOf(f);
const size = f => fs.statSync(path.join(here, f)).size;

// 一个测试碰得到哪些 src 文件：代码里提到的文件名（'../src/x.js'、'./x'、path.join(…, 'engine', 'pi.mjs')）一路找下去。宁可多算
const srcFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(f => f.replace(/\\/g, '/')).filter(f => /\.(js|mjs|cjs|html|css)$/.test(f));
const mentions = file => {
  const text = fs.readFileSync(file, 'utf8');
  return srcFiles.filter(f => { const b = path.basename(f), stem = b.replace(/\.\w+$/, ''); return text.includes(b) || text.includes(`/${stem}'`); });
};
function reach(test) {
  const seen = new Set(), todo = mentions(path.join(here, test));
  while (todo.length) { const f = todo.pop(); if (seen.has(f)) continue; seen.add(f); if (!/\.(html|css)$/.test(f)) todo.push(...mentions(path.join(root, 'src', f))); }
  return seen;
}
const changed = onlyChanged ? execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean).map(l => l.slice(3).split(' -> ').pop()) : [];
const touched = f => {
  if (!onlyChanged || changed.includes(`scripts/${f}`) || changed.includes('package.json') && !changed.some(c => c.startsWith('src/'))) return true;
  const r = reach(f);
  return changed.some(c => c.startsWith('src/') && r.has(c.slice(4)));
};
const files = fs.readdirSync(here).filter(f => f.endsWith('-test.cjs') && (!want.length || want.some(w => f.includes(w))) && touched(f))
  .sort((a, b) => slow(b) - slow(a) || size(b) - size(a))   // 慢的先跑，免得最后剩一个长的
  .flatMap(f => PARTS[f] ? Array.from({ length: PARTS[f] }, (_, i) => ({ f, part: i + 1 })) : [{ f }]);
if (!files.length) { console.log(onlyChanged ? '这次的改动没碰到任何测试' : '没有对得上的测试'); process.exit(onlyChanged ? 0 : 1); }
if (process.argv.includes('--list')) { console.log(files.map(x => x.f + (x.part ? ` ${x.part}` : '')).join('\n')); process.exit(0); }

const run = job => new Promise(resolve => {
  const { f, part } = job, name = f.replace('-test.cjs', '') + (part ? ` ${part}/${PARTS[f]}` : '');
  const t0 = Date.now(), log = path.join(logs, `${name.replace(/\W+/g, '-')}.log`), out = fs.openSync(log, 'w');
  const child = spawn(process.execPath, [path.join(here, f)], { cwd: root, stdio: ['ignore', out, out], windowsHide: true, env: part ? { ...process.env, MASS_TEST_PART: String(part) } : process.env });
  const timer = setTimeout(() => child.kill(), LIMIT);
  child.on('error', () => {});
  child.on('close', code => {
    clearTimeout(timer); fs.closeSync(out);
    // 有的测试出错也退 0，所以两样都看
    const fails = fs.readFileSync(log, 'utf8').split('\n').filter(l => /^(FAIL|✗)/.test(l));
    resolve({ job, name, log, fails, good: code === 0 && !fails.length, sec: Math.round((Date.now() - t0) / 1000) });
  });
});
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
console.log(`${new Set(files.map(x => x.f)).size} 个测试，${failed ? `${failed} 个没过` : '全过'}，${Math.round((Date.now() - t0) / 1000)} 秒`);
process.exit(failed ? 1 : 0);
