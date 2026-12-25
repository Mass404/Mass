// 整篇 Markdown 的显示（src/mddoc.js）。node scripts/mddoc-test.cjs
const { doc } = require('../src/mddoc');
let bad = 0; const is = (name, got, want) => { const ok = got === want; console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) { bad++; console.log(`  得到 ${got}\n  想要 ${want}`); } };
is('标题降一级', doc('# 甲\n## 乙'), '<h2>甲</h2><h3>乙</h3>');
is('段落里换行', doc('一\n二\n\n三'), '<p>一<br>二</p><p>三</p>');
is('标签不当真', doc('<img src=x onerror=1> & "x"'), '<p>&lt;img src=x onerror=1&gt; &amp; &quot;x&quot;</p>');
is('列表嵌套', doc('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
is('有序列表从几开始', doc('3. a\n4. b'), '<ol start="3"><li>a</li><li>b</li></ol>');
is('勾选', doc('- [x] 做了\n- [ ] 没做'), '<ul><li class="md-box on">做了</li><li class="md-box">没做</li></ul>');
is('列表里折行的接上', doc('- a\n  接着\n- b'), '<ul><li>a 接着</li><li>b</li></ul>');
is('表格', doc('| 甲 | 乙 |\n|---|:-:|\n| 1 | **2** |\n| 3 |\n后面'), '<div class="md-table"><table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td><b>2</b></td></tr><tr><td>3</td><td></td></tr></tbody></table></div><p>后面</p>');
is('代码块里什么都不认', doc('```js\n# a <b>\n- c\n```'), '<pre class="code"># a &lt;b&gt;\n- c</pre>');
is('没收尾的代码块不丢字', doc('```\na'), '<pre class="code">a</pre>');
is('引用、分隔线', doc('> 甲\n> 乙\n\n---'), '<blockquote><p>甲<br>乙</p></blockquote><hr>');
is('条目引用', doc('见 [[眩晕]]'), '<p>见 <i class="md-ref">眩晕</i></p>');
is('只有一根竖线不是表格', doc('a | b'), '<p>a | b</p>');
is('空的', doc(''), '');
{ const t = Date.now(); doc('- a\n'.repeat(20000) + 'x | '.repeat(5000)); const ms = Date.now() - t; is('二十万字也快', ms < 3000, true); }
console.log(bad ? `${bad} 项没过` : '都过了'); process.exit(bad ? 1 : 0);
