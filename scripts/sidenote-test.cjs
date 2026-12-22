// node scripts/sidenote-test.cjs  用户在 bot 干活时说话：附注只给 bot 看，显示时拆得干净
const s = require('../src/sidenote'), attach = require('../src/attach'), path = require('path'), fs = require('fs'), os = require('os');
let fail = 0;
const ok = (name, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`); if (!cond) fail++; };
for (const [name, note] of [['正忙着', s.BUSY], ['另有活', s.other('写「点灯」〕的稿子')]]) {
  const full = s.add('小红书也发了', note);
  ok(`${name}：话在最前面，附注在后面`, full.startsWith('小红书也发了\n\n〔Mass 附注：') && full.length > 40);
  ok(`${name}：拆回来一字不差`, s.strip(full) === '小红书也发了');
}
ok('没附注的原样', s.strip('你好\n第二行') === '你好\n第二行' && s.strip(undefined) === '');
ok('用户自己写的〔〕不动', s.strip('〔Mass 附注：我写的〕后面还有字') === '〔Mass 附注：我写的〕后面还有字' && s.strip(s.add('看〔这里〕', s.BUSY)) === '看〔这里〕');
ok('两种都说了：先回话、别再核对', [s.BUSY, s.other('x'), s.relay('x')].every(t => t.includes('不要再去打开网页核对')) && /回他/.test(s.BUSY) && /回他/.test(s.other('x')));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-side-')), img = path.join(dir, 'a.png'); fs.writeFileSync(img, '');
ok('带附图的话也拆得回来', attach.split(s.strip(s.add(attach.compose('看图', [img], []), s.BUSY))).text === '看图');
fs.rmSync(dir, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
