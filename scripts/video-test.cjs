// node scripts/video-test.cjs —— 用 ffmpeg 现做一小段视频，真的看、剪、调一遍；这台没有 ffmpeg 就只测不靠它的部分
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const video = require('../src/video.js');
let bad = 0;
const ok = (n, c, x = '') => { console.log((c ? 'ok  ' : 'FAIL') + ' ' + n + (c ? '' : ' ' + x)); if (!c) bad++; };
const near = (a, b, d) => Math.abs(a - b) <= d;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vid-')), at = f => path.join(dir, f);
const fails = async (n, p, word) => { try { await p(); ok(n, false, '没报错'); } catch (e) { ok(n, e.message.includes(word), e.message); } };
(async () => {
  // 不靠 ffmpeg 的
  ok('留的段：两头各留一点', JSON.stringify(video.keepRanges(10, [[2, 5]], 0.3)) === '[[0,2.3],[4.7,10]]');
  ok('留的段：开头结尾的空白剪干净', JSON.stringify(video.keepRanges(10, [[0, 2], [8, 10]], 0.3)) === '[[1.7,8.3]]');
  ok('留的段：短空隙不剪', JSON.stringify(video.keepRanges(10, [[2, 2.5]], 0.3)) === '[[0,10]]');
  ok('留的段：全空', video.keepRanges(10, [[0, 10]], 0.3).length === 0);
  ok('又没声音又不动', JSON.stringify(video.overlap([[0, 4], [6, 9]], [[3, 7]])) === '[[3,4],[6,7]]');
  const click = (bpm, secs, first = 0.5) => { const y = new Float32Array(22050 * secs); for (let t = first, k = 0; t < secs - 0.1; t += 60 / bpm, k++) for (let i = 0; i < 1500; i++) y[Math.round(t * 22050) + i] = Math.sin(i * (k % 4 ? 0.2 : 0.05)) * Math.exp(-i / 300) * (k % 4 ? 0.4 : 0.9); return y; };
  for (const bpm of [90, 120, 140]) { const r = video.beatsOf(click(bpm, 20)); ok(`鼓点 ${bpm}`, near(r.bpm, bpm, 2) && near(r.beats[0], 0.5, 0.06) && r.beats.every(t => near((t - 0.5) * bpm / 60, Math.round((t - 0.5) * bpm / 60), 0.12)), JSON.stringify([r.bpm, r.beats.slice(0, 5)])); }
  ok('没声音就没拍子', video.beatsOf(new Float32Array(22050 * 5)).beats.length === 0);

  // 安装：本机起个小服务器给一个假压缩包
  const pack = at('pack'), zip = at('p.zip'), root = at('root');
  fs.mkdirSync(path.join(pack, 'ffmpeg-x', 'bin'), { recursive: true });
  for (const f of ['ffmpeg.exe', 'ffprobe.exe']) fs.writeFileSync(path.join(pack, 'ffmpeg-x', 'bin', f), 'x');
  execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', pack, 'ffmpeg-x']);
  const body = fs.readFileSync(zip), sha256 = crypto.createHash('sha256').update(body).digest('hex'), srv = http.createServer((q, s) => (q.url === '/ok' ? s.end(body) : s.writeHead(404).end()));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`, steps = [];
  let s = video.installer({ root, fetch, url: `${base}/ok`, sha256: '0'.repeat(64) }); await s.install();
  ok('校验不过不装', s.job.error?.includes('校验') && !video.find(root, ''), s.job.error);
  s = video.installer({ root, fetch, url: `${base}/no`, sha256 }); await s.install();
  ok('下载失败说清楚', s.job.error === '下载失败 404', s.job.error);
  s = video.installer({ root: () => root, fetch, url: `${base}/ok`, sha256, changed: () => steps.push(s?.job.step) }); await s.install();
  ok('装好能找到', !s.job.error && !s.job.busy && video.find(root, '') === path.join(root, video.VERSION, 'bin'), s.job.error);
  ok('没留下载的东西', fs.readdirSync(root).join() === video.VERSION && steps.includes('解压'), fs.readdirSync(root).join());
  srv.close();
  await fails('没装时说去哪装', () => video.make({ bin: () => '' }).probe(zip), '设置 → 剪视频');

  const bin = video.find(at('none'));
  if (!bin) { console.log('这台没有 ffmpeg，后面的跳过'); fs.rmSync(dir, { recursive: true, force: true }); process.exit(bad ? 1 : 0); }
  const ff = a => execFileSync(path.join(bin, 'ffmpeg.exe'), ['-v', 'error', '-y', ...a]);
  // 9 秒：红 3 秒有声 → 蓝 3 秒没声 → 测试图 3 秒有声。文件名带中文、空格、单引号
  const src = at("录像 a'b.mp4");
  ff(['-f', 'lavfi', '-i', 'color=red:s=320x240:r=30:d=3', '-f', 'lavfi', '-i', 'color=blue:s=320x240:r=30:d=3', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=30:d=3', '-f', 'lavfi', '-i', 'sine=440:d=9', '-filter_complex', "[0][1][2]concat=n=3[v];[3]volume='if(between(t,3,6),0,0.5)':eval=frame[a]", '-map', '[v]', '-map', '[a]', '-pix_fmt', 'yuv420p', src]);
  const asked = [], run = video.forBot(video.make({ bin: () => bin }), { cwd: dir, guard: (t, i) => { asked.push([t, i.path]); return i.path.startsWith(dir) ? null : { reason: '不在你的文件夹里' }; } });
  const p = JSON.parse(await run({ action: 'probe', file: path.basename(src) }));
  ok('看信息', near(p.duration, 9, 0.1) && p.video.width === 320 && p.video.fps === 30 && p.audio, JSON.stringify(p));
  const png = f => { const b = fs.readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)].join('x'); };
  let r = await run({ action: 'sheet', file: src, count: 8 });
  ok('拼图 8 格两行', png(at("录像 a'b_拼图.png")) === '1920x480', r);
  await run({ action: 'sheet', file: src, every: 1 });
  ok('重名往后编号，最后一格没帧也行', fs.existsSync(at("录像 a'b_拼图2.png")));
  r = await run({ action: 'scenes', file: src });
  ok('三个镜头，切点对', r.startsWith('3 个镜头') && /#2 3(\.0\d*)? - 6/.test(r) && fs.existsSync(at("录像 a'b_镜头.png")), r);
  r = await run({ action: 'trim', file: src, render: true });
  const keep = JSON.parse(r.split('\n')[1]), made = JSON.parse(await run({ action: 'probe', file: at("录像 a'b_去空段.mp4") }));
  ok('去空段', keep.length === 2 && near(keep[0][1], 3.3, 0.1) && near(keep[1][0], 5.7, 0.1) && near(made.duration, 6.6, 0.15), r);
  r = await run({ action: 'trim', file: src, motion: true, min: 1 });
  ok('画面不动才算：红蓝之间整段不动，照样剪', JSON.parse(r.split('\n')[1]).length === 2, r);
  await run({ action: 'cut', file: src, ranges: [[6.5, 8], [0, 1]], out: '子目录/成片.mp4' });
  const c = JSON.parse(await run({ action: 'probe', file: '子目录/成片.mp4' }));
  ok('按段剪，顺序照给的', near(c.duration, 2.5, 0.1) && c.audio, JSON.stringify(c));
  r = await run({ action: 'loud', file: src, lufs: -20 });
  ok('调响度', near(Number(/→ (-[\d.]+)/.exec(r)[1]), -20, 1.5), r);
  const mute = at('没声.mp4'); ff(['-i', src, '-an', '-c', 'copy', mute]);
  await fails('没声音的调不了响度', () => run({ action: 'loud', file: mute }), '没有声音');
  ok('没做成的不留半截文件', !fs.readdirSync(dir).some(f => f.startsWith('没声_')));
  ok('没声音的也能剪', near(JSON.parse(await run({ action: 'probe', file: (await run({ action: 'cut', file: mute, ranges: [[1, 2]] })) && at('没声_剪.mp4') })).duration, 1, 0.1));
  await fails('不覆盖已有的', () => run({ action: 'cut', file: src, ranges: [[0, 1]], out: mute }), '已经有');
  await fails('读别处的不行', () => run({ action: 'probe', file: 'C:/Windows/win.ini' }), '不在你的文件夹');
  await fails('写别处的不行', () => run({ action: 'cut', file: src, ranges: [[0, 1]], out: path.join(os.tmpdir(), 'x.mp4') }), '不在你的文件夹');
  ok('写也过了那道', asked.some(([t]) => t === 'write'));
  await fails('段写错', () => run({ action: 'cut', file: src, ranges: [[3, 2]] }), 'ranges');
  await fails('格数太多', () => run({ action: 'sheet', file: src, every: 0.1 }), '太多');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
