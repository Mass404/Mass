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
fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
