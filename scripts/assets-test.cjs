// 页面、样式、脚本里写到的每张图、每个文件都在，也都打进安装包（12-25 拆像素大楼时加的：图删多、删漏、漏打包，装好了才看得出来）。node scripts/assets-test.cjs
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), SRC = path.join(root, 'src');
let fail = 0; const ok = (name, good, more) => { if (!good) fail++; console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${good || !more ? '' : `：${more}`}`); };
const packed = require('../package.json').build.files.filter(f => f.startsWith('assets/')).map(f => f.replace('/**/*', ''));
const gone = [], left = [], used = new Set();
for (const f of fs.readdirSync(SRC, { recursive: true }).filter(f => /\.(js|mjs|css|html)$/.test(f))) {
  const text = fs.readFileSync(path.join(SRC, f), 'utf8'), dir = path.dirname(path.join(SRC, f));
  for (const [, ref] of text.matchAll(/((?:\.\.\/)+assets\/[\w/.-]*?)(?:\$\{|[`'")\s])/g)) {
    const at = path.join(dir, ref), rel = path.relative(root, at).replace(/\\/g, '/');
    used.add(rel);
    if (!fs.existsSync(at)) gone.push(`${f} 用的 ${rel}`);
    else if (!packed.some(p => rel === p || rel.startsWith(`${p}/`))) left.push(rel);
  }
  if (f.endsWith('.html')) for (const [, ref] of text.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css))"/g)) if (!fs.existsSync(path.join(dir, ref))) gone.push(`${f} 载入的 ${ref}`);
}
ok('查到了页面用的图', used.size > 0);
ok('用到的图和文件都在', !gone.length, gone.join('；'));
ok('用到的图都打进安装包', !left.length, left.join('；'));
ok('安装包要带的都在', packed.every(p => fs.existsSync(path.join(root, p))), packed.filter(p => !fs.existsSync(path.join(root, p))).join('；'));
console.log(fail ? `${fail} 个没过` : '全过'); process.exit(fail ? 1 : 0);
