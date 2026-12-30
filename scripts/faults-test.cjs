// 主进程里没人接住的报错（src/faults.js）：记下来接着跑
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawnSync } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-faults-')), file = path.join(dir, 'faults.log');
const mod = path.join(__dirname, '..', 'src', 'faults.js');
try {
  const r = spawnSync(process.execPath, ['-e', `const f = require(${JSON.stringify(mod)}); f.install(${JSON.stringify(file)}); let n = 0; const t = setInterval(() => { if (++n === 6) { clearInterval(t); console.log('跑完', f.last().n); return; } throw new Error('坏了'); }, 5);`], { encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr); assert(r.stdout.includes('跑完 5'), r.stdout); console.log('ok   定时器里连着报错 5 次，程序接着跑');
  const log = fs.readFileSync(file, 'utf8');
  assert.deepStrictEqual(log.match(/第 \d+ 次/g), ['第 1 次', '第 2 次', '第 4 次']); assert(/坏了\n\s+at /.test(log)); console.log('ok   同一个错不刷屏，带上出错的位置');
  const f = require(mod); console.error = () => {};
  f.note(file, new Error('甲')); assert.strictEqual(f.note(file, new Error('乙')).n, 1); f.note(file, 'x'); f.note(file, undefined); console.log('ok   换了一个错重新数，扔的不是 Error 也行');
  fs.writeFileSync(file, 'x'.repeat(300 * 1024)); f.note(file, new Error('丙')); assert(fs.statSync(file).size < 5000 && fs.existsSync(`${file}.old`)); console.log('ok   日志太大就换一份');
  f.note(path.join(dir, '没有', 'a.log'), new Error('丁')); console.log('ok   写不了日志也不再报错');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log('全部通过');
