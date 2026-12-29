// node scripts/vault-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const vault = require('../src/vault.js');
const { mergeJson } = require('../src/sync.js');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-'));

const s = vault.seal('口令 correct horse', 'sk-test-123');
ok('解得开', vault.open('口令 correct horse', s) === 'sk-test-123');
let bad = false; try { vault.open('wrong', s); } catch { bad = true; }
ok('口令错解不开', bad);
ok('密文里没有明文', !s.includes('sk-test'));

ok('写入有改动', vault.write(dir, 'p1', { ocgo: 'k1' }) === true);
ok('同样内容不重写', vault.write(dir, 'p1', { ocgo: 'k1' }) === false);
ok('读回', vault.readAll(dir, 'p1').ocgo === 'k1');
ok('换 key 会重写', vault.write(dir, 'p1', { ocgo: 'k2' }) === true && vault.readAll(dir, 'p1').ocgo === 'k2');
ok('换口令会重写', vault.write(dir, 'p2', { ocgo: 'k2' }) === true && vault.readAll(dir, 'p2').ocgo === 'k2');
ok('列出 provider', vault.providers(dir).join() === 'ocgo');

// 两台电脑同时写：按字段合并后每条仍是完整的一串
const a = { ocgo: vault.seal('p', 'from-a') }, b = { ocgo: vault.seal('p', 'from-b') };
const m = mergeJson({}, a, b);
ok('合并后整条取一边', ['from-a', 'from-b'].includes(vault.open('p', m.ocgo)));
(async () => {
// 同步完都要全部解一遍：钥匙在后台线程算，主线程不许停
const now = require('../src/vault.js'), one = require('child_process').execFileSync;
now.write(dir, 'p2', Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`k${i}`, `v${i}`])));
const out = one(process.execPath, ['-e', `const v=require(${JSON.stringify(path.join(__dirname, '../src/vault.js'))}),d=${JSON.stringify(dir)};(async()=>{let last=Date.now(),most=0;const t=setInterval(()=>{const n=Date.now();most=Math.max(most,n-last);last=n},5);await v.warm(d,'p2');const a=Date.now();const r=v.readAll(d,'p2');const b=Date.now()-a;await new Promise(r=>setTimeout(r,20));clearInterval(t);let bad=false;await v.warm(d,'错的');try{v.readAll(d,'错的')}catch{bad=true}console.log(JSON.stringify({most,b,n:Object.keys(r).length,bad}))})()`], { encoding: 'utf8' });
const r = JSON.parse(out); ok(`先算好钥匙再解：主线程最长停 ${r.most} ms，解 ${r.n} 把 ${r.b} ms`, r.n === 9 && r.most < 150 && r.b < 50);
ok('先算过，口令错照样解不开', r.bad);
fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
})();
