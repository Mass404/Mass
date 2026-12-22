// node scripts/fsturn-test.cjs —— 一轮里只读一次，写了就重读，下一轮重读
const real = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const rf = real.readFileSync; real.readFileSync = function (...a) { n++; return rf.apply(this, a); };
const fs = require('../src/fsturn');
let fail = 0; const ok = (name, c) => { console.log((c ? 'ok  ' : 'FAIL') + ' ' + name); if (!c) fail++; };
const next = () => new Promise(r => setTimeout(r, 5));
(async () => {
  const d = real.mkdtempSync(path.join(os.tmpdir(), 'mass-turn-')), f = path.join(d, 'a.json');
  real.writeFileSync(f, '1'); n = 0;
  ok('一轮里读三次只碰一次盘', [1, 2, 3].every(() => fs.readFileSync(f, 'utf8') === '1') && n === 1);
  fs.writeFileSync(f, '2'); ok('自己写了马上读到新的', fs.readFileSync(f, 'utf8') === '2');
  real.writeFileSync(f, '3'); ok('别的模块用原来的 fs 写，也读到新的', fs.readFileSync(f, 'utf8') === '3');
  real.writeFileSync(f + '.tmp', '4'); real.renameSync(f + '.tmp', f); ok('写临时文件再改名，也读到新的', fs.readFileSync(f, 'utf8') === '4');
  ok('先问不在，写了再问就在', !fs.existsSync(path.join(d, 'b')) && (fs.writeFileSync(path.join(d, 'b'), ''), fs.existsSync(path.join(d, 'b'))) && fs.readdirSync(d).includes('b'));
  const l = fs.readdirSync(d); l.length = 0; ok('拿到的列表改了不影响下一个人', fs.readdirSync(d).length === 2);
  let bad = 0; for (const _ of [1, 2]) try { fs.readFileSync(path.join(d, '没有'), 'utf8'); } catch (e) { bad += e.code === 'ENOENT'; }
  ok('没有的文件每次都照样报错', bad === 2);
  fs.readFileSync(f, 'utf8'); execFileSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(f)},'5')`]);
  await next(); ok('别的程序写的，下一轮读到新的', fs.readFileSync(f, 'utf8') === '5');
  fs.readFileSync(f, 'utf8'); execFileSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(f)},'6')`]);
  fs.clear(); ok('clear 以后马上重读', fs.readFileSync(f, 'utf8') === '6');
  await next(); await Promise.resolve(); n = 0; fs.readFileSync(f, 'utf8'); await Promise.resolve(); fs.readFileSync(f, 'utf8'); ok('只隔了 await 的还算同一轮', n === 1);
  const b = fs.readFileSync(f); ok('不带编码的照旧给 Buffer', Buffer.isBuffer(b));
  real.rmSync(d, { recursive: true, force: true });
  console.log(fail ? `${fail} 项没过` : '全部通过'); process.exit(fail ? 1 : 0);
})();
