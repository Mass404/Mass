// 视频在另一台做的，这台发：拿过来、换路径、重新交过换新的、发完清副本；插件边栏要的字。node scripts/filmhaul-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const link = require('../src/link'), T = require('../src/transfer'), V = require('../src/videokit'), H = require('../src/filmhaul');
let failed = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + x}`); if (!c) failed++; }, wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-haul-')), inbox = path.join(tmp, '收件'), src = path.join(tmp, '原件'), A = path.join(tmp, 'A'), B = path.join(tmp, 'B'); for (const d of [inbox, src, A, B, path.join(src, '竖')]) fs.mkdirSync(d);
  const put = (n, size) => { const f = path.join(src, n); fs.writeFileSync(f, crypto.randomBytes(size)); return f; }, film = put('横版.mp4', 3e6), tall = put('竖/横版.mp4', 1e6), pic = put('封面.png', 5e4);
  const kit = t => V.check({ platforms: { B站: { video: film, covers: { '16:10': pic }, title: t, text: '简介', tags: ['独立游戏'], tips: ['分区：游戏'] }, 抖音: { video: tall, covers: { '3:4': pic }, title: t, text: '一句', tags: ['独立 游戏', '小游戏'] } } });
  V.save(path.join(A, 'work1'), kit('甲'));
  const box = T.outbox({ file: path.join(tmp, 'out.json'), peers: () => [peerB] }); let asked = [], old = false;
  const srvB = link.serve({ key: () => 'b', onEvent() {}, onFile: T.receiver({ dir: () => inbox }), port: 0, host: '127.0.0.1' });
  const srvA = link.serve({ key: () => 'a', onEvent() {}, onAsk: q => { asked.push(q); if (old) throw new Error('不认得要做什么'); return H.give(path.join(A, q.id), q.id, { to: 'B', have: q.have, again: q.again, box }); }, port: 0, host: '127.0.0.1' }); await wait(100);
  const peerB = { id: 'B', lan: { ips: ['127.0.0.1'], port: srvB.port, key: 'b' } }, peerA = { id: 'A', lan: { ips: ['127.0.0.1'], port: srvA.port, key: 'a' } };
  let up = true; const get = H.make({ dir: id => path.join(B, id), inbox: () => inbox, name: () => '甲机', every: 40, tries: 2, ask: (h, q) => (up ? link.ask(peerA, q) : Promise.reject(Object.assign(new Error('连不上'), { off: true }))) });
  const pull = async id => { const s = get.state(id, 'A'); await s.done; return s; }, mine = id => V.read(path.join(B, id));
  let s = await pull('work1'), k = mine('work1');
  ok('两个同名视频、一张共用封面都拿到，内容一样', !s.why && k && fs.readFileSync(k.platforms.B站.video).equals(fs.readFileSync(film)) && fs.readFileSync(k.platforms.抖音.video).equals(fs.readFileSync(tall)) && k.platforms.B站.covers[0].file === k.platforms.抖音.covers[0].file, s.why);
  ok('视频单里是这台的路径，字没变', k.platforms.B站.video.startsWith(inbox) && k.platforms.B站.title === '甲' && k.platforms.B站.tips[0] === '分区：游戏');
  ok('进度走到头', s.got === s.all && s.all === 4050000, `${s.got}/${s.all}`);
  const n = box.list().length; await pull('work1'); ok('再点一次：不重传', box.list().length === n);
  V.save(path.join(A, 'work1'), kit('乙')); await pull('work1'); ok('那台只改了标题：换过来，视频不重传', mine('work1').platforms.B站.title === '乙' && box.list().length === n);
  fs.writeFileSync(film, crypto.randomBytes(2e6)); await pull('work1'); ok('那台换了视频：拿新的', mine('work1').platforms.B站.video !== k.platforms.B站.video && fs.readFileSync(mine('work1').platforms.B站.video).equals(fs.readFileSync(film)));
  up = false; s = await pull('work1'); ok('那台没开：说清楚，已经拿来的还能用', /甲机 没连上/.test(s.why) && fs.existsSync(mine('work1').platforms.B站.video), s.why); up = true;
  old = true; s = await pull('work1'); ok('那台是旧版：叫更新', /甲机 的 Mass 更新/.test(s.why), s.why); old = false;
  s = await pull('work9'); ok('那台没有这条', /没有这条视频/.test(s.why), s.why);
  fs.renameSync(film, `${film}.x`); s = await pull('work1'); ok('原件挪走了：说是哪个', /横版\.mp4 不在/.test(s.why), s.why); fs.renameSync(`${film}.x`, film);
  const evil = H.make({ dir: id => path.join(B, id), inbox: () => inbox, every: 10, ask: async () => ({ files: [{ name: '../../x.mp4', size: 1, sent: 0 }], platforms: {} }) }); s = evil.state('work2', 'A'); await s.done; ok('名字指到外面的不要', /文件名不对/.test(s.why));
  // 发完清副本
  const t0 = Date.now(), done = h => [{ id: 'work1', status: 'done', events: [{ kind: '完成', at: new Date(t0 - h * 36e5).toISOString() }] }];
  ok('发完不到一天：留着', !H.tidy(inbox, done(3), t0).length); ok('没发完、认不出来的不动', !H.tidy(inbox, [{ id: 'work1', status: 'open', events: [] }], t0).length && !H.tidy(inbox, [], t0).length);
  ok('过了一天：副本清掉，原件还在', H.tidy(inbox, done(30), t0).length === 2 && !fs.existsSync(mine('work1').platforms.B站.video) && fs.existsSync(film));
  // 边栏里的字
  const P = kit('甲').platforms, d = V.sheet('抖音', P.抖音), b = V.sheet('B站', P.B站), y = V.sheet('YouTube', { ...P.B站, tags: ['a b', 'c'] });
  ok('抖音：话题跟在正文后面，话题里没有空格', d.body === '一句\n#独立游戏 #小游戏' && d.tags[0] === '#独立游戏', d.body); ok('B站：简介不带标签，标签没有 #', b.body === '简介' && b.bodyName === '简介' && b.tags[0] === '独立游戏'); ok('YouTube：标签一次贴完', y.line === 'a b,c' && y.body === '简介');
  box.stop(); srvA.close?.(); srvB.close?.(); fs.rmSync(tmp, { recursive: true, force: true }); console.log(failed ? `${failed} 项没过` : '全部通过'); process.exit(failed ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
