// 素材盘：按平台摆哪些封面、图、视频、字；视频交上来查什么；拖出去的只能是列着的文件；退回来的话该给谁。node scripts/kit-test.cjs
const fs = require('fs'), path = require('path'), os = require('os');
const K = require('../src/kit'), V = require('../src/videokit'), E = require('../src/editorial'), T = require('../src/tray/window');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-kit-')); let fail = 0;
const ok = (t, c, why = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${t}${c ? '' : ` ${why}`}`); if (!c) fail++; }, no = f => { try { f(); return ''; } catch (e) { return e.message; } };
const file = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
(async () => {
  // ---- 视频单
  const mp4 = file('v', '横版.mp4'), a = file('v', 'a.png'), b = file('v', 'b.png'), B = { video: mp4.replace(/\\/g, '/'), covers: { '16:10': a, '4:3': b }, title: '能喂成兔子吗', text: '简介', tags: ['#独立游戏', '小游戏'], tips: ['分区：游戏'] };
  const made = V.check({ platforms: { B站: B } });
  ok('视频单：路径换成系统认的写法，标签去掉 #', made.platforms.B站.video === path.normalize(mp4) && made.platforms.B站.tags[0] === '独立游戏');
  const why = no(() => V.check({ platforms: { B站: { ...B, covers: {}, title: '长'.repeat(81), tags: [] }, 抖音: { ...B, covers: { '3:4': path.join(dir, '没有.png') } }, 快手: B } }));
  ok('缺封面、标题太长、没标签、封面不在、不认得的平台：一次说全', ['没配封面', '标题 81 字', '没写标签', '没有这张封面', '不认得「快手」'].every(t => why.includes(t)), why);
  ok('视频不在的、相对路径的不收', /没有这个视频/.test(no(() => V.check({ platforms: { B站: { ...B, video: 'a.mp4' } } }))) && /没有这个视频/.test(no(() => V.check({ platforms: { B站: { ...B, video: path.join(dir, 'x.mp4') } } }))));
  ok('一家都没写的退回', /platforms/.test(no(() => V.check({}))));
  const media = path.join(dir, 'm'); V.save(media, made); const clip = { id: 'v1', title: '实机视频', status: 'open', events: [{ kind: '动手', who: 'A', ref: { platform: 'B站', ready: true } }] };
  const g = K.groupsOf(clip, { dir: media });
  ok('素材盘：视频、两种封面，标题简介标签都能复制', g.length === 1 && g[0].files.map(f => f.what).join() === '视频,封面 16:10,封面 4:3' && g[0].words.map(w => w.k).join() === '标题,简介,标签,要选的', JSON.stringify(g));
  ok('发过的平台不再列', !K.groupsOf({ ...clip, events: [...clip.events, { kind: '动手', who: '你', ref: { platform: 'B站', sent: true } }] }, { dir: media }).length);
  fs.rmSync(a); ok('文件不在了就不摆出来', K.groupsOf(clip, { dir: media })[0].files.map(f => f.what).join() === '视频,封面 4:3'); fs.writeFileSync(a, 'x');
  { const f = file('media', 'x.mp4'), x = V.check({ platforms: { X: { video: f, text: 'One line', link: 'https://example.com/game', tags: ['#indiegame', 'gamedev'] } } }).platforms.X, h = V.sheet('X', x); ok('X：不用标题和封面，网址、标签跟在正文后面一起复制', !h.head && h.body === 'One line\nhttps://example.com/game\n#indiegame #gamedev' && h.link === 'https://example.com/game' && V.sheet('X', { ...x, tags: [] }).body === 'One line\nhttps://example.com/game' && h.video.path === path.normalize(f)); let no = ''; try { V.check({ platforms: { X: { video: f, tags: ['a', 'b', 'c', 'd'] } } }); } catch (e) { no = e.message; } ok('X：没写正文、没写网址、标签多了退回', /没写正文/.test(no) && /没写 link/.test(no) && /标签 4 个/.test(no), no); }
  // ---- 稿子
  const art = path.join(dir, 'art'), put = (...p) => file('art', ...p); for (const f of ['1.png', '2.png']) put('图', f);
  put('_封面制作', '公众号_2.35x1.png'); put('_封面制作', '公众号_方形.png'); put('_封面制作', '小黑盒_16x9.png'); put('_封面候选', '公众号_别的.png'); put('小红书_甲', '小红书_封面.jpg'); put('小红书_甲', '小红书_01.jpg'); put('小红书_甲', '小红书_10.jpg'); put('小红书_甲', '小红书_2.jpg'); put('小红书_甲', '小红书_尾页_作者卡片.jpg');
  fs.writeFileSync(path.join(art, '小红书_甲', '文字.txt'), '标题：甲\n\n正文：\n一句\n\n标签：\n#独立游戏'); fs.writeFileSync(path.join(art, '图单.json'), JSON.stringify({ images: [{ mark: 1, file: '图/1.png', what: '街' }, { mark: 2, file: '图/2.png', what: '河' }], top: { wechat: '_封面制作/公众号_2.35x1.png', heybox: '_封面制作/小黑盒_16x9.png' } }));
  const text = '# 甲是什么\n\n一段。\n\n[配图：街]\n\n二段。\n\n[配图：河]', w = { id: 'a1', title: '甲是什么', status: 'open', events: [{ kind: '提交', who: '写文字', text, ref: { hash: 'h' } }, { kind: '答', who: '你', ref: { approved: 'h' } }] }, l = K.groupsOf(w, { dir: art }), by = n => l.find(x => x.name === n);
  ok('稿子：每个平台一组', ['小红书', '小黑盒', '公众号', '公众号贴图', 'X'].every(by), l.map(x => x.name).join());
  ok('公众号：两种封面、不重复，后面按稿子的顺序', by('公众号').files.map(f => f.what).join() === '2.35:1,方形,1,2', by('公众号').files.map(f => f.what).join());
  ok('小红书：封面排第一、尾页最后、中间按号，能一起拖', by('小红书').all && !by('公众号').all && by('小红书').files.map(f => path.basename(f.file, '.jpg').slice(4)).join() === '封面,01,2,10,尾页_作者卡片', by('小红书').files.map(f => path.basename(f.file)).join());
  { const g = path.join(dir, 'art2'); for (const f of ['1.png', '2.png', 'dog.png']) file('art2', f); fs.writeFileSync(path.join(g, '图单.json'), JSON.stringify({ face: 2, images: [{ mark: 1, file: '1.png', what: '街' }, { mark: 2, file: '2.png', what: '河' }], top: { heybox: 'dog.png' } }));
    const l2 = K.groupsOf(w, { dir: g }); ok('封面用正文里的图：单独摆第一个，正文那一处照样有', ['小黑盒', '公众号', 'X'].every(n => { const f = l2.find(x => x.name === n).files; return f.map(x => x.what).join() === '封面,开头图,1,2' && path.basename(f[0].file) === '2.png' && path.basename(f[3].file) === '2.png'; }), JSON.stringify(l2.map(x => x.files.map(f => f.what)))); }
  ok('没通过的稿子不摆', !K.groupsOf({ ...w, events: w.events.slice(0, 1) }, { dir: art }).length);
  // ---- 窗口
  const drags = [], sent = []; let view = { id: 'v1', title: '实机视频', groups: K.groupsOf(clip, { dir: media }) };
  class Win { constructor(o) { this.o = o; this.b = { x: o.x, y: o.y, width: o.width, height: o.height }; this.webContents = { on() {}, send: (_c, d) => sent.push(d.type), startDrag: d => drags.push(d) }; } loadFile() {} on(k, f) { if (k === 'closed') this.gone = f; } show() {} getBounds() { return this.b; } isDestroyed() { return !!this.dead; } destroy() { this.dead = true; this.gone?.(); } }
  let one; const pic = { isEmpty: () => false, resize: () => pic, toDataURL: () => 'data:image/png;base64,AA' };
  const electron = { BrowserWindow: class extends Win { constructor(o) { super(o); one = this; } }, screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 900 } }) }, nativeImage: { createThumbnailFromPath: async () => pic, createFromPath: () => pic }, shell: { showItemInFolder() {} } };
  const tray = T.make({ preload: 'p', file: path.join(dir, 'tray.json'), read: a => (a.work === 'none' ? { groups: [], why: '素材在 乙 上' } : view), electron });
  ok('没素材的不开窗口，说在哪台', no(() => tray.open({ work: 'none' })) === '素材在 乙 上' && !tray.isOpen());
  tray.open({ work: 'v1' }); ok('浮在最上面，靠屏幕右边', one.o.alwaysOnTop && one.b.x + one.b.width > 1500 && one.b.height <= 900);
  { const was = one, x = was.b.x, side = T.make({ preload: 'p', file: path.join(dir, 'tray2.json'), read: () => view, electron }); side.open({ work: 'v1', beside: true }); ok('从插件边栏开的：往左让开边栏', one.b.x === x - 380, String(one.b.x)); one.destroy(); one = was; }
  ok('页面拿不到完整路径', !JSON.stringify(tray.act('get')).includes(path.dirname(mp4).replace(/\\/g, '\\\\')));
  await tray.act('drag', { g: 'B站', i: 1 }); ok('拖一张：交给系统的就是那个文件', drags.length === 1 && drags[0].files.join() === a);
  const bad = async x => { try { await tray.act('drag', x); return ''; } catch (e) { return e.message; } };
  ok('没列着的、不许一起拖的，拖不出去', /没有/.test(await bad({ g: 'B站', i: 9 })) && /没有/.test(await bad({ g: '抖音', i: 0 })) && /没有/.test(await bad({ g: 'B站' })) && drags.length === 1);
  fs.rmSync(b); ok('文件刚被删了：说出来', /不在了/.test(await bad({ g: 'B站', i: 2 })));
  tray.changed(); ok('文件没了：重画一次', sent.join() === 'kit'); sent.length = 0; tray.changed(); ok('一样的不重画', !sent.length);
  fs.utimesSync(a, new Date(), new Date(Date.now() + 5000)); tray.changed(); ok('图换了、名字没换：也重画', sent.join() === 'kit'); sent.length = 0; view = { ...view, groups: view.groups.map(x => ({ ...x, files: x.files.slice(0, 1) })) }; tray.changed(); view = { ...view, groups: [] }; tray.changed(); ok('变了重画，都发完了收起来', sent.join() === 'kit,done', sent.join());
  // ---- 发完清素材：成片在里面的留着
  { const root = path.join(dir, 'local'), m1 = path.join(root, 'editorial-media', 'f1'), m2 = path.join(root, 'editorial-media', 'f2'); fs.mkdirSync(m1, { recursive: true }); fs.mkdirSync(m2, { recursive: true });
    const inside = path.join(m1, '成片.mp4'); fs.writeFileSync(inside, 'x'); V.save(m1, { platforms: { B站: { video: inside } } }); V.save(m2, { platforms: { B站: { video: mp4 } } });
    const end = [{ kind: '完成', who: 'Mass', at: '2026-01-01T00:00:00Z', ref: { auto: true } }], out = E.sweep(root, { works: ['f1', 'f2'].map(id => ({ id, status: 'done', events: end })) });
    ok('发完清素材：成片放在里面的不清', out.join() === 'f2' && fs.existsSync(inside) && !fs.existsSync(m2) && fs.existsSync(mp4), out.join()); }
  // ---- B站 发完就收掉了，小红书还没发：三天里还找得到
  { const root = path.join(dir, 'late'), at = id => path.join(root, 'editorial-media', id), t = Date.parse('2026-12-31T13:31:00Z'), ready = require('../src/projects').readyOn, sheet = w => V.read(at(w.id));
    const mk = (id, more = [], o = {}) => { V.save(at(id), { platforms: { B站: { video: mp4 }, 小红书: { video: mp4 } } }); return { id, title: '宣传片', status: 'done', createdAt: '2026-12-31T13:27:00Z', events: [{ kind: '动手', ref: { platform: '小红书', ready: true } }, ...more, { kind: '完成', who: '你', at: new Date(t).toISOString() }], ...o }; };
    const w = mk('d1'), names = (l, now = t + 36e5) => V.dropped(l, '小红书', { ready, sheet, now }).map(x => x.id).join();
    ok('收掉了没发的：还列得出来，过三天不列', names([w]) === 'd1' && names([w], t + 4 * 864e5) === '');
    ok('发过的、说不发了的不列', !names([mk('d2', [{ kind: '动手', ref: { platform: '小红书', sent: true } }]), mk('d3', [{ kind: '动手', ref: { platform: '小红书', notSent: true } }])]));
    ok('同一条视频另开了一件：旧的不列', !names([w, { ...mk('d4'), title: '宣传片（小红书）', status: 'open', createdAt: '2026-12-31T13:34:00Z' }]));
    const bare = { ...w, id: 'd5' }; ok('视频在另一台做的，这台没有视频单：也列；就在这台却没了的不列', V.dropped([bare], '小红书', { ready, sheet, far: () => true, now: t + 36e5 }).length === 1 && !names([bare]));
    const sweep = now => E.sweep(root, { works: [w], now }).join(); ok('没发完的：视频单留三天再清', sweep(t + 36e5) === '' && !!sheet(w) && sweep(t + 4 * 864e5) === 'd1'); }
  // ---- 退回来的话给谁
  ok('只说封面、配图的给画图、配图，不撤正文的通过', E.aboutPics('封面换一下，和字体没什么关系') === 'cover' && E.aboutPics('第三张图换掉') === 'pics');
  ok('带着字的照旧给写稿的', ['标题换一下', '封面和标题都要改', '这一段写得不对', '太长了'].every(t => !E.aboutPics(t)));
  fs.rmSync(dir, { recursive: true, force: true }); console.log(fail ? `${fail} 条没过` : '都过了'); process.exit(fail ? 1 : 0);
})();
