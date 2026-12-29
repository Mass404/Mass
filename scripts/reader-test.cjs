// 桌面上读长文的那一块（src/reader/）：字怎么排、图插在哪、窗口放哪、什么不许做
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { EventEmitter } = require('node:events');
const doc = require('../src/reader/doc'), { make, layout, MIN, WANT } = require('../src/reader/window');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-reader-')), png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('过', name); };

// ---------------- 图插在正文里
const dir = path.join(root, 'media'); fs.mkdirSync(path.join(dir, '03'), { recursive: true }); fs.writeFileSync(path.join(dir, '03', 'a.png'), png); fs.writeFileSync(path.join(dir, '03', '封面.png'), png);
const text = '# 标题**一**\n\n开头一段。\n\n[配图：雨夜的街]\n\n## 第一节\n\n- 甲\n- 乙\n\n[配图2：还没找到的]\n\n## 第二节\n\n完。';
ok('没有图单：两处都留着位置，说清要什么图', () => { const d = doc.build(text, { pics: doc.picsIn(dir) }); assert.equal(d.title, '标题一'); assert.deepEqual([d.wants, d.has, d.pics.length], [2, 0, 0]); assert.match(d.html, /figure class="want">.*雨夜的街/); assert.ok(!d.html.includes('[配图')); });
fs.writeFileSync(path.join(dir, '03', '图单.json'), JSON.stringify({ images: [{ mark: 1, file: 'a.png', what: '实机 <b>', source: 'https://a.com/x"y' }, { mark: 2, file: 'x.exe' }, { mark: 3, file: 'a.png', what: '作者卡片', source: 'own' }], top: { heybox: '封面.png' } }));
ok('有图单：第几个标记就换哪张，封面在最前，图下面不写来源', () => {
  const d = doc.build(text, { pics: doc.picsIn(dir) }); assert.deepEqual(d.pics.map(p => path.basename(p.file)), ['封面.png', 'a.png']); assert.deepEqual([d.wants, d.has], [2, 1]);
  assert.ok(d.html.indexOf('data-pic="0"') < d.html.indexOf('开头一段') && d.html.indexOf('开头一段') < d.html.indexOf('data-pic="1"') && d.html.indexOf('data-pic="1"') < d.html.indexOf('第一节')); assert.match(d.html, /实机 &lt;b&gt;/); assert.ok(!/来源|a\.com/.test(d.html)); assert.equal(doc.picsIn(dir).at.get(3).what, ''); assert.ok(!d.html.includes(dir));
});
ok('图换了、名字没换：排出来的不一样，窗口才会重画', () => {
  const f = path.join(dir, '03', '封面.png'), was = doc.build(text, { pics: doc.picsIn(dir) }).html; assert.equal(doc.build(text, { pics: doc.picsIn(dir) }).html, was); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000)); assert.notEqual(doc.build(text, { pics: doc.picsIn(dir) }).html, was);
});
ok('作者卡片没写进图单也放现成的那张', () => { const d = doc.build('一\n\n[配图：作者卡片 x.png]', { pics: { at: new Map(), top: null, card: 'D:\\b\\作者卡片.png' } }); assert.deepEqual([d.wants, d.has, d.pics.length], [1, 1, 1]); });
ok('图单写坏了：当还没配', () => { const b = path.join(root, 'bad'); fs.mkdirSync(b); fs.writeFileSync(path.join(b, '图单.json'), '{坏'); assert.equal(doc.picsIn(b).at.size, 0); assert.equal(doc.picsIn(path.join(root, '没有')).at.size, 0); });
ok('游戏卡片留个位置，不算图、不当字', () => { const d = doc.build('一\n\n[游戏卡片：某游戏]\n\n二'); assert.equal(d.wants, 0); assert.match(d.html, /class="want".*游戏卡片：某游戏/); });
ok('小标题能跳过去', () => { const d = doc.build(text); assert.deepEqual(d.heads, ['第一节', '第二节']); assert.match(d.html, /<h2 id="h1">第二节/); });
ok('别的长文：写了图片路径的，图放在那段后面；同一张只放一次', () => {
  const d = doc.build('看 D:\\图\\a b.png 和 D:\\图\\a b.png\n\n![街](file:///D:/%E5%9B%BE/c.jpg)\n\n[封面](D:/图/d.webp)');
  assert.deepEqual(d.pics.map(p => p.file), ['D:\\图\\a b.png', 'D:\\图\\c.jpg', 'D:\\图\\d.webp']); assert.match(d.html, /<figcaption>街/); assert.match(d.html, /封面/);
});
ok('网上的图不自己取；别的电脑上的路径、代码里的不当图', () => {
  const d = doc.build('![x](https://a.com/b.png?k=1)\n\n![y](\\\\evil\\s\\a.png)\n\n![z](http://a.com/b.png)\n\n```\nD:\\x\\a.png\n\n[配图：x]\n```'); assert.deepEqual(d.pics, [{ url: 'https://a.com/b.png?k=1' }]); assert.match(d.html, /class="far"/); assert.ok(!/<img/.test(d.html)); assert.equal(d.wants, 0);
});
ok('字里的网页代码不会跑起来', () => { const d = doc.build('# <img src=x onerror=1>\n\n<script>1</script>\n\n[配图：<b onclick=1>]'); assert.ok(!/<script|<b onclick|<img/.test(d.html)); });
ok('列表中间空行不会散', () => assert.equal((doc.build('- 甲\n\n- 乙').html.match(/<ul>/g) || []).length, 1));
ok('中文数字，英文数词', () => { assert.equal(doc.build('一二三四').words, 0); assert.equal(doc.build('one two three don\'t').words, 4); });
ok('英文稿另起一栏，最新的算数', () => { const long = 'word '.repeat(60), w = { events: [{ kind: '备注', text: '英文长文全文（X 英文版）：\nold ' + long }, { kind: '备注', text: '英文稿（X）：\nnew ' + long }, { kind: '备注', text: '平台标题：x' }] }, t = doc.pieceTexts(w, '正文'); assert.deepEqual(t.map(x => x.name), ['中文', 'English']); assert.ok(t[1].text.startsWith('new')); assert.equal(doc.pieceTexts({ events: [] }, 'x').length, 1); });
ok('图按内容认，不信名字', () => { const f = path.join(root, 'fake.png'); fs.writeFileSync(f, 'not a picture'); assert.throws(() => doc.readPic(f), /不是图片/); assert.throws(() => doc.readPic(path.join(root, 'no.png')), /不在这台/); assert.match(doc.readPic(path.join(dir, '03', 'a.png')), /^data:image\/png;base64,/); });

// ---------------- 窗口
const area = { x: 0, y: 0, width: 1600, height: 860 };
ok('放的地方：以圆为中心、整块在屏幕里；记着的位置优先，屏幕小了会收', () => {
  const a = layout(null, { x: 1580, y: 840 }, area); assert.equal(a.x + a.width, 1600); assert.equal(a.height, 860); assert.equal(a.width, WANT.width);
  assert.deepEqual(layout({ x: 10, y: 20, width: 700, height: 500 }, { x: 900, y: 400 }, area), { x: 10, y: 20, width: 700, height: 500 }); const s = layout({ x: 5000, y: 0, width: 100, height: 100 }, null, area); assert.equal(s.x + s.width, 1600); assert.equal(s.width, MIN.width);
});
class Win extends EventEmitter { constructor(o) { super(); Win.all.push(this); this.o = o; this.b = { x: o.x, y: o.y, width: o.width, height: o.height }; this.sent = []; const wc = this.webContents = new EventEmitter(); wc.send = (_c, b) => this.sent.push(b); wc.setWindowOpenHandler = f => { this.deny = f; }; wc.getZoomFactor = () => this.z || 1; wc.setZoomFactor = z => { this.z = z; }; }
  loadFile() {} isDestroyed() { return !!this.dead; } isMinimized() { return false; } getBounds() { return { ...this.b }; } setBounds(b) { this.b = b; } show() { this.up = true; } focus() {} setResizable() {} destroy() { this.dead = true; this.emit('closed'); } } Win.all = [];
const file = path.join(root, 'reader.json'), screen = { getCursorScreenPoint: () => ({ x: 1, y: 1 }), getDisplayNearestPoint: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }) };
let view = { id: 't:1', title: 'A', tabs: [{ name: '', html: 'x', pics: [{ file: 'D:\\a.png' }, { url: 'https://a.com/b.png' }] }] }; const got = [];
const r = make({ preload: 'p', file, circle: () => ({ x: 800, y: 430, r: 300 }), read: a => { if (!a.text) throw new Error('这里没有字'); return view; }, picture: p => (got.push(p), 'data:'), electron: { BrowserWindow: Win, screen } });
ok('没字就不开窗；开出来没有系统边框，不许弹新窗', () => { assert.throws(() => r.open({}), /没有字/); assert.equal(Win.all.length, 0); assert.throws(() => r.act('get'), /没有这个/); r.open({ text: 'x' }); const w = Win.all[0]; assert.ok(!w.o.frame && w.o.transparent && !w.o.show && w.o.webPreferences.sandbox); assert.equal(w.deny().action, 'deny'); });
ok('页面拿不到路径，只有第几张；网上的要点了才取', () => { const v = r.act('get'); assert.ok(!JSON.stringify(v).includes('a.png')); assert.equal(v.tabs[0].n, 2); assert.equal(v.from.r, 300); r.act('pic', { tab: 0, i: 0 }); assert.throws(() => r.act('pic', { tab: 0, i: 1 }), /点了才取/); r.act('pic', { tab: 0, i: 1, far: true }); assert.throws(() => r.act('pic', { tab: 0, i: 9 }), /没有这张/); assert.equal(got.length, 2); });
ok('只有一块：再看别的换里面的字', () => { r.open({ text: 'y' }); assert.equal(Win.all.length, 1); assert.equal(Win.all[0].sent.at(-1).type, 'doc'); assert.equal(r.asked().text, 'y'); });
ok('拉大小有上下限，记得住；字号也记', () => { const w = Win.all[0]; r.act('grip', { on: 'start' }); r.act('grip', { on: 'go', x: -5000, y: -5000 }); assert.deepEqual([w.b.width, w.b.height], [MIN.width, MIN.height]); r.act('grip', { on: 'end', x: 9000, y: 9000 }); assert.equal(w.b.x + w.b.width, 1600); assert.equal(r.act('zoom', { d: 1 }), 1.1); const s = JSON.parse(fs.readFileSync(file)); assert.equal(s.zoom, 1.1); assert.equal(s.x + s.width, 1600); });
ok('没有的操作不认（constructor 这种也不认）', () => { assert.throws(() => r.act('constructor'), /没有这个/); });
ok('关了再开，还在老地方', () => { const b = Win.all[0].getBounds(); r.act('close'); assert.ok(!r.isOpen()); r.changed(); r.open({ text: 'x' }); assert.deepEqual(Win.all[1].getBounds(), b); });

// ---------------- 接线：通过、说哪里要改都走原来那条路；换了新的一版不认旧的点法
const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8'), at = main.indexOf('function readerDo('), body = main.slice(at, main.indexOf('\n}', at));
ok('点之前先对版本', () => { assert.ok(at > 0 && body.indexOf('v.hash !== hash') > 0 && body.indexOf('v.hash !== hash') < body.indexOf('approvePiece(')); });
ok('换标题也先对版本；正在想标题时照样能点通过', () => { assert.ok(body.indexOf('v.hash !== hash') < body.indexOf('retitle(')); assert.match(main, /busy = \/标题\/\.test\(edBusy/); });
ok('交给编辑的话里不再叫它去填发布页', () => { const i = main.indexOf('const pieceToEditor'), t = main.slice(i, main.indexOf('\n};', i)); assert.ok(!/停在发布按钮前|填好各平台/.test(t)); assert.match(t, /不打开任何平台/); });
fs.rmSync(root, { recursive: true, force: true }); console.log(`${n} 项全过`); process.exit(0);
