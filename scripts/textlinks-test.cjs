// 文字里的路径、网址能点。node scripts/textlinks-test.cjs
const { links } = require('../src/textlinks.js');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (cond ? '' : `  -- ${extra}`)); if (!cond) fail++; };
const at = s => [...links(s).matchAll(/data-(?:path|url)="([^"]*)"/g)].map(m => m[1]).join('|');
const is = (s, want) => ok(s.slice(0, 60), at(s) === want, links(s));
is('传好了，在 Mass-PC 的 D:\\Program Files (x86)\\Mass\\local\\received\\会动了_回家.mp4', 'D:\\Program Files (x86)\\Mass\\local\\received\\会动了_回家.mp4');
is('[成片](D:/Program Files (x86)/Mass/a b.mp4) 好了', 'D:/Program Files (x86)/Mass/a b.mp4');
is('[成片](&lt;D:/a b/c.mp4&gt;)', 'D:/a b/c.mp4');
is('[代码](D:/Mass/src/app.js:12)', 'D:/Mass/src/app.js');
is('[x](D:/a%20b/c.png)', 'D:/a b/c.png');
is('放在 `D:\\Mass\\data` 里', 'D:\\Mass\\data');
is('两个：D:\\a\\1.png、D:\\a\\2.png。', 'D:\\a\\1.png|D:\\a\\2.png');
is('看 https://example.com/a?b=1&amp;c=2。', 'https://example.com/a?b=1&amp;c=2');
is('（https://example.com/a）', 'https://example.com/a');
is('[试听](./试听.html) 12:30 `npm test` a:b', '');
is('[坏](javascript:alert(1))', '');
ok('粗体、行内代码照旧', links('**粗** `x`') === '<b>粗</b> <code>x</code>', links('**粗** `x`'));
ok('粗体里也能放路径', links('**D:\\a\\1.png**').startsWith('<b><a '), links('**D:\\a\\1.png**'));
ok('转义过的字不会变成标签', !/<img/.test(links('&lt;img src=x&gt; D:\\a\\&lt;b.png')));
ok('属性里没有裸引号', !/data-path="[^"]*"[^ >]/.test(links('D:\\a\\1.png&quot;onclick=1')), links('D:\\a\\1.png&quot;onclick=1'));
// 12-24：main.js 顶上没引 shell，「打开收到的文件」「在哪」一直点了没反应，界面也不说
{
  const fs = require('fs'), src = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'main.js'), 'utf8').split(/\r?\n/);
  const bare = src.map((l, i) => [l, i]).filter(([l, i]) => /(?<![\w.'"])shell\.\w+\(/.test(l) && !src.slice(Math.max(0, i - 3), i + 1).some(x => /\{[^}]*\bshell\b[^}]*\}\s*=\s*require\('electron'\)/.test(x)));
  ok('main.js 用 shell 的地方都引过', !bare.length, bare.map(([, i]) => i + 1).join());
  const app = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'app.js'), 'utf8');
  ok('传文件的按钮出错会说出来', /window\.mass\.files\(op, \{ key, to \}\)\);\s*\} catch \(x\) \{ toast\(x\.message\)/.test(app));
}
console.log(fail ? `${fail} 项没过` : '全部通过'); process.exit(fail ? 1 : 0);
