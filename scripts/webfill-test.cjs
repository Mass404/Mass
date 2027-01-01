// Chrome 插件填稿子，Mass 这一头：稿子怎么排、图放哪、谁能来问、放到哪个文件夹。node scripts/webfill-test.cjs
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), vm = require('vm');
const W = require('../src/webfill'), body = require('../src/body.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-webfill-')); let fail = 0;
const ok = (t, c, why = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${t}${c ? '' : ` ${why}`}`); if (!c) fail++; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEXT = '# 甲栏#02：什么是乙\n\n**《甲栏》** 每期讲一个词。\n\n[配图：街道]\n\n### 从哪来\n\n一段 **重点** 和 [链接](https://a.com/x)，<b>不是标签</b>。\n[配图：老图]\n[配图：没找到的]\n\n---\n\n**1. 小标题**\n\n- 一条\n\n[配图：作者卡片]';
const sub = (text, hash) => ({ kind: '提交', who: '助理', text, ref: { hash } }), pass = hash => ({ kind: '答', who: '你', ref: { approved: hash } });
const note = { kind: '备注', who: '助理', text: '平台标题（改版后）：\n公众号 | 甲栏#02：公众号的标题\n小红书 | 短的\n\n别的话' };
const w = { id: 'w2', title: '甲栏#02：什么是乙', status: 'open', events: [sub(TEXT, 'h1'), note, pass('h1')] };
const old = { id: 'w1', title: '甲栏#01：甲', status: 'done', events: [sub('# 旧', 'o'), { kind: '动手', ref: { platform: '公众号', url: 'https://mp.weixin.qq.com/s/a' } }] };
const post = (port, b, h = {}) => new Promise((yes, no) => { const q = http.request({ host: '127.0.0.1', port, path: '/plug', method: 'POST', headers: { origin: W.ORIGIN, ...h } }, r => { let t = ''; r.on('data', d => (t += d)); r.on('end', () => yes({ code: r.statusCode, ...JSON.parse(t) })); }); q.on('error', no); q.end(JSON.stringify(b)); });
(async () => {
  const media = path.join(dir, 'media'); fs.mkdirSync(media); for (const f of ['a.png', 'b.png', 'wx.png', 'hb.png', 'card.png']) fs.writeFileSync(path.join(media, f), PNG);
  fs.writeFileSync(path.join(media, '图单.json'), JSON.stringify({ images: [{ mark: 1, file: 'a.png', what: '街' }, { mark: 2, file: 'b.png', what: '老' }], top: { wechat: 'wx.png', heybox: 'hb.png' } }));
  const card = path.join(media, 'card.png'), x = W.layout(w, 'wechat', { dir: media, card }), y = W.layout(w, 'heybox', { dir: media, card });
  ok('一篇一个标题：给平台另起的不算，都用稿子的', x.title === '甲栏#02：什么是乙' && y.title === '甲栏#02：什么是乙' && W.titlesOf(w).小红书 === '甲栏#02：什么是乙', `${x.title} ${y.title}`);
  { const L = '以前的'.repeat(8), o = { ...w, events: [sub(`# ${L}\n\n文`, 'h9'), note, pass('h9')] }; ok('以前的长标题：照当时交的', W.layout(o, 'wechat', { dir: media, card }).title === '甲栏#02：公众号的标题' && W.layout(o, 'heybox', { dir: media, card }).title === L && W.titlesOf(o).小红书 === '短的'); }
  const all = x.blocks.map(b => b.t).join('');
  ok('字一个不少，记号、分割线、配图标记不算字', all === '《甲栏》每期讲一个词。街从哪来一段重点和链接，<b>不是标签</b>。老1.小标题一条', all);
  ok('图注跟在图下面：公众号小灰字，小黑盒前面有 ▲；封面、作者卡片没有', /font-size:13px;color:#8a8794;">街<[^]*从哪来/.test(x.html) && y.html.includes('<p>▲ 老</p><p>') && y.blocks[1].t === '▲街' && !/作者卡片|封面/.test(x.html + y.html), y.html);
  ok('图：封面在最前面，按平台各用各的；位置是前面有几个字', x.images.map(g => [path.basename(g.file), g.at].join()).join(' ') === `wx.png,0 a.png,${'《甲栏》每期讲一个词。'.length} b.png,${all.indexOf('老1.小标题')} card.png,${all.length}` && path.basename(y.images[0].file) === 'hb.png', JSON.stringify(x.images));
  ok('没找到的图说出来，不拦', x.bad.length === 1 && x.bad[0].includes('没找到的'));
  ok('公众号有层次；小黑盒小标题用 h2；稿子里的尖括号当字', /font-size:20px[^>]*>从哪来/.test(x.html) && /font-size:17px[^>]*>1\. 小标题/.test(x.html) && y.html.includes('<h2>从哪来</h2>') && y.html.includes('<strong>重点</strong>') && x.html.includes('&lt;b&gt;') && !/<b>|https:\/\/a\.com/.test(x.html + y.html));
  ok('没另挑封面：开头那张就是封面', x.face === 0 && y.face === 0);
  { const m2 = path.join(dir, 'media2'); fs.mkdirSync(m2); for (const f of ['a.png', 'b.png', 'dog.png']) fs.writeFileSync(path.join(m2, f), PNG);
    fs.writeFileSync(path.join(m2, '图单.json'), JSON.stringify({ face: 2, images: [{ mark: 1, file: 'a.png', what: '街' }, { mark: 2, file: 'b.png', what: '老' }], top: { heybox: 'dog.png' } }));
    const of = (s, o) => W.layout(w, s, { dir: m2, card, ...o }), names = v => v.images.map(g => path.basename(g.file)).join(), a = of('wechat'), b = of('heybox'), c = of('x'), e = of('x', { text: TEXT, en: true });
    ok('另挑了封面：画的那张一版，三家都放开头；封面是正文里那张；英文版不放中文字的', [a, b, c].every(v => names(v) === 'dog.png,a.png,b.png,card.png' && v.images[0].what === '开头图' && v.face === 2) && names(e) === 'a.png,b.png,card.png' && e.face === 1, [a, b, c, e].map(v => names(v) + v.face).join(' ')); }
  { const o = { ...w, events: [sub(TEXT.replace(/^# .*/, '# 一句带钩子的'), 'h7'), pass('h7')] }; ok('标题里没有期号：上一期、这期的词照这件事的名字', W.layout(o, 'heybox', { dir: media, card }).title === '一句带钩子的' && !!W.prevOf(o, 'wechat', [o, old]) && W.wordOf(o.title) === '什么是乙'); }
  const no = f => { try { f(); return ''; } catch (e) { return e.message; } };
  { const g = W.layout({ ...w, events: [sub(TEXT + '\n\n[游戏卡片：某游戏]', 'h1'), pass('h1')] }, 'heybox', { dir: media, card }); ok('游戏卡片不当字贴上去，列出来让用户插', g.cards[0] === '某游戏' && !/游戏卡片/.test(g.html + g.text)); }
  ok('没通过的不给填', /通过/.test(no(() => W.layout({ ...w, events: [sub(TEXT, 'h1')] }, 'wechat'))) && /通过/.test(no(() => W.layout({ ...w, events: [sub(TEXT, 'h1'), pass('h1'), sub(TEXT + '\n\n多一句', 'h3')] }, 'wechat'))));
  ok('通过以后只加了配图标记，还算通过', !!W.passed({ ...w, events: [sub(TEXT, 'h1'), pass('h1'), sub(TEXT + '\n\n[配图：再来一张]', 'h2')] }));
  ok('有表格的停下', /表格/.test(no(() => W.layout({ ...w, events: [sub('# 甲\n\n| a | b |', 'h1'), pass('h1')] }, 'heybox'))));
  ok('上一期：同一栏、前一个号、这个平台上的网址', W.prevOf(w, 'wechat', [w, old]).url === 'https://mp.weixin.qq.com/s/a' && W.prevOf(w, 'heybox', [w, old]) === null && W.prevOf(old, 'wechat', [w, old]) === null);
  const rules = { wechat: { 清单: [{ 项: '来源', 填: '个人' }, { 项: '合集', 填: ['甲'], 只在: '甲栏' }, { 项: '别的', 除了: '甲栏' }] } };
  ok('清单照规则列，只在、除了都认', W.todoOf(rules, 'wechat', x.title, { text: '上一期：甲栏#01', url: 'u' }).map(t => `${t.k}=${t.v}`).join(' ') === '上一期=上一期：甲栏#01,u 来源=个人 合集=甲' && W.todoOf({}, 'heybox', '', null).length === 0);

  ok('话题带上这期的词', W.wordOf('甲栏#03：PBR 是什么') === 'PBR' && W.wordOf('甲栏#02：什么') === '什么' && W.wordOf('随便') === '' && W.todoOf({ heybox: { 清单: [{ 项: '话题', 填: ['子'], 加这期的词: true }] } }, 'heybox', 'x', null, 'PBR')[0].v.join() === '子,PBR');
  ok('顺手填的几样照规则；没写就不填', JSON.stringify(W.setOf({ wechat: { 自动: { 作者: '甲', 封面: true, 原创: '文字原创' } } }, 'wechat')) === '{"author":"甲","cover":true,"original":"文字原创"}' && JSON.stringify(W.setOf(rules, 'wechat')) === '{}');

  const shown = [], seen = [], ops = W.make({ version: '1.2.3', works: () => structuredClone([{ project: 'p', work: w }, { project: 'p', work: old }, { project: 'p', work: { id: 'w3', title: '没过的', status: 'open', events: [sub('# 甲\n\n字', 'z')] } }]), media: () => media, card: () => card, rules: () => rules, show: p => shown.push(p), seen: v => seen.push(v) });
  const srv = http.createServer((q, r) => W.serve(ops, q, r, body.read) || r.writeHead(404).end('{}')); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const l = await post(port, { op: 'list', site: 'wechat' }); ok('列表：只列通过了、还没发、没收掉的', l.ok && l.value.length === 1 && l.value[0].id === 'w2' && l.value[0].pics === 4 && l.value[0].bad === 1, JSON.stringify(l));
  const p = await post(port, { op: 'piece', id: 'w2', site: 'wechat' }); ok('一篇：不带本机路径', p.ok && p.value.todo[0].k === '上一期' && !JSON.stringify(p).includes(path.basename(dir)));
  const g = await post(port, { op: 'pic', id: 'w2', site: 'wechat', n: 1 }); ok('图一张张给', g.value.name === 'a.png' && g.value.url.startsWith('data:image/png;base64,'));
  ok('没有的图、没有的稿子、没有的操作、别的平台：说为什么', !(await post(port, { op: 'pic', id: 'w2', site: 'wechat', n: 99 })).ok && !(await post(port, { op: 'piece', id: 'x', site: 'wechat' })).ok && !(await post(port, { op: 'constructor' })).ok && !(await post(port, { op: 'list', site: 'xhs' })).ok);
  await post(port, { op: 'hello', version: '1.0.0' }); await post(port, { op: 'folder', id: 'w2' }); ok('记下插件的版本；素材文件夹能打开', seen[0] === '1.0.0' && shown[0] === media);
  const codes = await Promise.all([post(port, { op: 'list', site: 'wechat' }, { origin: 'https://mp.weixin.qq.com' }), post(port, { op: 'list', site: 'wechat' }, { origin: `chrome-extension://${'a'.repeat(32)}` }), post(port, { op: 'list', site: 'wechat' }, { origin: '' }), post(port, { op: 'list', site: 'wechat' }, { host: 'evil.com' })]);
  ok('网页、别的插件、没写来历的、换了域名的：都不给', codes.every(c => c.code === 403), codes.map(c => c.code).join()); srv.close();

  const red = path.join(media, '小红书_甲'); const none = await ops.xhs(); fs.mkdirSync(red); fs.writeFileSync(path.join(red, '01.jpg'), PNG); fs.writeFileSync(path.join(red, '02.jpg'), PNG); fs.writeFileSync(path.join(red, '文字.txt'), '标题\n短的\n\n正文\n第一段\n\n第二段\n\n话题\n我在做游戏 / 3D建模 / PBR\n');
  const r = await ops.xhs(); ok('小红书：文件夹、张数、标题、正文、一个个话题；没做好的说没有', none.length === 1 && !none[0].path && r.length === 1 && r[0].path === red && r[0].pics === 2 && r[0].head === '甲栏#02：什么是乙' && r[0].body === '第一段\n\n第二段' && r[0].tags.join() === '我在做游戏,3D建模,PBR', JSON.stringify(r));
  const c = await ops.cards(), k = await ops.card({ id: 'w2' }); ok('贴图：图按编号，字用小红书的，标题是稿子的', c.length === 1 && c[0].pics === 2 && k.title === '甲栏#02：什么是乙' && k.images.map(g => g.what).join() === '01.jpg,02.jpg' && ops.cardPic({ id: 'w2', n: 1 }).name === '02.jpg' && k.text === '第一段\n\n第二段', JSON.stringify(k));
  w.events.push({ kind: '备注', text: '英文长文全文（X 英文版）：\n# Jargon #02\n\nOne **two**.\n[配图：a]\n\n- p\n- q' }, { kind: '备注', text: '平台标题：\n公众号 | 甲栏#02：公众号的标题\n\nX 短推：\n中文（9/280）：\n一\n\n#a #b\n\n英文：\nOne\n\n#a\n\n别的说明' }); fs.mkdirSync(path.join(media, '封面_甲')); fs.writeFileSync(path.join(media, '封面_甲', 'X英文_5x2.png'), PNG);
  const [xx] = await ops.x(), [zh, en] = xx.parts; ok('X：中英文各一份，列表、加粗、链接在，图写着放哪', en.title === 'Jargon #02' && en.html === '<p>One <strong>two</strong>.</p><ul><li>p</li><li>q</li></ul>' && en.images.map(g => `${g.name} ${g.at}`).join() === 'X英文_5x2.png 封面,a.png 「…One two.」后面' && en.bad.includes('还没有英文图注') && zh.html.includes('<p><em>街</em></p>') && zh.images[0].at === '「街…」上面' && zh.html.includes('<a href="https://a.com/x">') && !zh.images.some(g => g.name === 'wx.png') && zh.bad[0].includes('封面'), JSON.stringify(xx).slice(0, 900));
  { const v = { ...w, events: [...w.events, { kind: '写文字', text: '英文图注：\n1 | A street\n2 | Old' }] }, e = (await W.make({ version: '1', works: () => [{ project: 'p', work: v }], media: () => media, card: () => card, rules: () => rules, show() {} }).x())[0].parts[1]; ok('X 英文版用英文图注', e.html === '<p>One <strong>two</strong>.</p><p><em>A street</em></p><ul><li>p</li><li>q</li></ul>' && e.images[1].at === '「A street…」上面' && !e.bad.includes('还没有英文图注'), JSON.stringify(e)); }
  ok('X：短推到标签为止', zh.tweet === '一\n\n#a #b' && en.tweet === 'One\n\n#a' && ops.xPic({ id: 'w2', lang: 'en', n: 0 }).url.startsWith('data:image/png'), JSON.stringify([zh.tweet, en.tweet]));
  w.events.push({ kind: '动手', who: '你', ref: { platform: 'X', sent: true } }); const half = (await ops.x()).length; w.events.push({ kind: '动手', who: '你', ref: { platform: 'X 英文版', url: 'https://x.com/a' } }); ok('X 中英文都发了才不列；没留网址、只说发了的也算', half === 1 && (await ops.x()).length === 0);
  { const f = path.join(red, '文字.txt'), t0 = fs.readFileSync(f, 'utf8'); ok('换标题：文字.txt 里那一行也换，别的不动', W.headTo(media, '新的') && fs.readFileSync(f, 'utf8') === t0.replace('短的', '新的') && !W.headTo(media, '新的')); }
  { // 那台一直不回话：列表照样出来，挑中了也只等一会儿，并且说图没对完
    const slow = W.make({ version: '1', works: () => [{ project: 'p', work: { ...w, events: w.events.filter(e => e.kind !== '动手') } }], media: () => media, card: () => card, rules: () => rules, show() {}, pull: () => new Promise(() => {}), wait: () => 30 }), t0 = Date.now();
    const l = await slow.list({ site: 'wechat' }), p = await slow.piece({ id: w.id, site: 'wechat' }), q = await slow.card({ id: w.id });
    ok('另一台没反应：列表不等它，挑中了说图没对完', l.length === 1 && l[0].id === w.id && !l[0].no && p.late === true && q.late === true && Date.now() - t0 < 3000, JSON.stringify([l, p.late, q.late]));
    ok('本机就有的：不提这个', (await ops.piece({ id: w.id, site: 'wechat' })).late === false);
  }
  await ops.xhsFolder({ id: 'w2' }); ok('小红书：打开的是那个文件夹', shown.at(-1) === red);
  const to = path.join(dir, 'plug'); W.install(to, { version: '1.2.3', port: 5 }); const m = JSON.parse(fs.readFileSync(path.join(to, 'manifest.json'), 'utf8'));
  ok('放到固定的文件夹：版本跟着 Mass，端口写进去', m.version === '1.2.3' && JSON.parse(fs.readFileSync(path.join(to, 'conf.json'), 'utf8')).port === 5 && ['sw.js', 'fill.js', 'side.html', 'side.js', 'side.css', m.icons['64']].every(f => fs.existsSync(path.join(to, f))));
  ok('权限只有这几样：点了才进那一页，只连本机', m.permissions.join() === 'activeTab,scripting,sidePanel' && m.host_permissions.join() === 'http://127.0.0.1/*' && !m.content_scripts && W.ID.length === 32);
  const fill = fs.readFileSync(path.join(to, 'fill.js'), 'utf8'); new vm.Script(fill); new vm.Script(fs.readFileSync(path.join(to, 'sw.js'), 'utf8'));
  ok('插件里没有存草稿、发布的按钮，也没有小红书、X', !/save-draft|publish__|js_send|js_submit|xiaohongshu|twitter|\bx\.com/.test(fill));
  ok('贴图数张数：先数下面那排小图，删除钮一张图有三个，排最后', /const shelf = \(\) => thumbs\(\)\.length \|\| counter\(\) \|\| dels\(\)/.test(fill));
  ok('小黑盒的创作计划不替用户开', !/tap\([^)]*创作计划|creation-plan-join[^;]*(tap|click)/.test(fill));
  ok('原创协议不替用户勾', !/checked\s*=\s*true|checkbox|协议[^'」]*'\s*\]/.test(fill));
  const sw = fs.readFileSync(path.join(to, 'sw.js'), 'utf8'), bar = fs.readFileSync(path.join(to, 'side.js'), 'utf8'); new vm.Script(bar);
  const did = [], box = { URL, fetch: async () => ({ json: async () => ({}) }), chrome: { runtime: { getURL: x => x, getManifest: () => ({ version: '1' }), onMessage: { addListener() {} }, reload() {} }, action: { onClicked: { addListener(f) { box.click = f; } }, setBadgeText() {} }, scripting: { executeScript: async x => did.push(`放 ${x.files}`) }, sidePanel: { setOptions: x => did.push(x.path), open: async () => did.push('开') }, windows: { create: async () => did.push('窗') } } };
  vm.createContext(box); vm.runInContext(sw, box); const hit = async url => { did.length = 0; await box.click({ id: 1, url }); return did.join(); };
  ok('小红书、X 的网页里不放东西，只开边栏；公众号、小黑盒照旧', await hit('https://creator.xiaohongshu.com/publish') === 'side.html?site=xhs,开' && await hit('https://x.com/compose/articles') === 'side.html?site=x,开' && await hit('https://mp.weixin.qq.com/a') === '放 fill.js' && await hit('https://notx.com/') === '放 fill.js' && !/executeScript|scripting|chrome\.tabs/.test(bar));
  {   // 写手拆成几条交的英文稿、写成一行的短推，也认（12-30：#04 只读到第一段）
    const n = text => ({ kind: '备注', text }), v = { events: [n('英文长文全文（X 英文版）：\n旧的'), n('英文长文全文（X 英文版）：\n# A'), n('英文长文全文（X 英文版）（2/3）：\nb'), n('英文长文全文（X 英文版）（3/3）：\nc'), n('X 短推：\n中文 | 一句话。#gamedev #GI\n英文 | One line. #gamedev')] }, t = W.tweetsOf(v);
    ok('英文稿拆成几条也接得上，短推写成一行也认', W.englishOf(v) === '# A\n\nb\n\nc' && t.zh === '一句话。\n#gamedev #GI' && t.en === 'One line.\n#gamedev' && W.englishOf({ events: v.events.slice(0, 1) }) === '旧的');
  }
  {   // 有新版时：手上有事、面板开着都不换，关了才换（12-30：点的那一下叫醒后台，后台立刻重载，面板永远停在「在找稿子」）
    let loads = 0, panel = true, now = 0, turn = null, heard; const c2 = { URL, AbortSignal, Date: { now: () => now }, setTimeout: f => { turn = f; }, fetch: async (u, o) => ({ json: async () => (o?.body ? { ok: true, value: { version: '2' } } : { port: 1, version: '2' }) }),
      chrome: { runtime: { id: 'me', getURL: x => `x/${x}`, getManifest: () => ({ version: '1' }), getContexts: async () => [], onMessage: { addListener: f => { heard = f; } }, reload() { loads++; } }, tabs: { sendMessage: async () => panel }, action: { onClicked: { addListener(f) { c2.click = f; } }, setBadgeText() {} }, scripting: { executeScript: async () => {} } } };
    vm.createContext(c2); vm.runInContext(sw, c2); await c2.click({ id: 7, url: 'https://mp.weixin.qq.com/a' }); const later = async () => { await new Promise(r => setTimeout(r, 20)); now += 5000; const f = turn; turn = null; await f?.(); };
    await later(); const first = loads; await later(); const open = loads; panel = false; heard({ op: 'bye' }, { id: 'me', tab: { id: 7 } }, () => {}); await later(); await later();
    ok('插件换新版：点的当口不换，面板开着不换，关了才换', first === 0 && open === 0 && loads === 1);
  }
  fs.rmSync(dir, { recursive: true, force: true }); console.log(fail ? `${fail} 个没过` : '全过'); process.exit(fail ? 1 : 0);
})();
