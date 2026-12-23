// 两台直接传文件（src/transfer.js）。node scripts/transfer-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http'), crypto = require('crypto');
const link = require('../src/link'), T = require('../src/transfer');
let failed = 0;
const ok = (n, c, x = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + x}`); if (!c) failed++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (f()) return true; return false; };
const err = async p => { try { await p; return ''; } catch (e) { return e.message; } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-transfer-')), inbox = path.join(tmp, '收到的文件'), src = path.join(tmp, '原件');
  fs.mkdirSync(inbox); fs.mkdirSync(src);
  const make = (name, n) => { const f = path.join(src, name); fs.writeFileSync(f, crypto.randomBytes(n)); return f; };
  const item = async (f, name = path.basename(f)) => ({ file: f, name, id: await T.sha(f), size: fs.statSync(f).size, by: '你' });
  const got = []; let room = 1e13;
  const srv = link.serve({ key: () => 'k1', onEvent() {}, onFile: T.receiver({ dir: () => inbox, onDone: x => got.push(x), free: () => room }), port: 0, host: '127.0.0.1' });
  await wait(80);
  const peer = { id: 'B', lan: { ips: ['127.0.0.1'], port: srv.port, key: 'k1' } }, M = 1 << 20;

  const a = make('片子 v2 #1&终版.mp4', 9 * M + 123), ia = await item(a), seen = [];
  const to = await T.send(peer, ia, { chunk: 2 * M, onProgress: n => seen.push(n) });
  ok('分几段传过去，一个字节不差，中文名和符号都在', to === path.join(inbox, '片子 v2 #1&终版.mp4') && await T.sha(to) === ia.id, to);
  ok('进度一直往前，到头是整个大小', seen.at(-1) === ia.size && seen.every((n, i) => !i || n > seen[i - 1]));
  ok('收到的那边知道是谁传的', got.length === 1 && got[0].by === '你' && got[0].size === ia.size);
  await T.send(peer, ia); ok('一模一样的不重传', got.length === 1);
  const b = path.join(tmp, '另一处', path.basename(a)); fs.mkdirSync(path.dirname(b)); fs.writeFileSync(b, '别的内容');
  ok('同名不同内容：两份都留', (await T.send(peer, await item(b))).endsWith('(2).mp4') && await T.sha(to) === ia.id);
  const zero = make('空.txt', 0); ok('空文件也能传', fs.statSync(await T.send(peer, await item(zero))).size === 0);

  // 传到一半断网：中间放一个会掐线的转发
  const c = make('大的.mp4', 12 * M), ic = await item(c); let cut = 5 * M, through = 0; const ends = [];
  const relay = net.createServer(s => { const o = net.connect(srv.port, '127.0.0.1'); let n = 0; ends.push(s, o); s.on('data', d => { n += d.length; through += d.length; if (cut && n > cut) { s.destroy(); o.end(); } else o.write(d); }); o.on('data', d => s.write(d)); s.on('error', () => {}); o.on('error', () => {}); s.on('close', () => o.end()); o.on('close', () => s.destroy()); }).listen(0, '127.0.0.1');
  await wait(50);
  const bad = { id: 'B', lan: { ...peer.lan, port: relay.address().port } };
  let e; try { await T.send(bad, ic); } catch (x) { e = x; }
  const part = path.join(inbox, '.part', ic.id); await wait(200);
  const half = fs.statSync(part).size;
  ok('断线：说是连不上，收到的一半留着', e?.offline && half > 0 && half < ic.size, `${e?.message} ${half}`);
  cut = 0; through = 0;
  const p2 = await T.send(bad, ic);
  ok('再连上：从断的地方接，不从头来', await T.sha(p2) === ic.id && through < ic.size - half + M, `${through} / ${ic.size - half}`);
  ok('收完不留半截文件', fs.readdirSync(path.join(inbox, '.part')).length === 0);

  // 收到的坏了
  const d = make('坏.bin', 3 * M), id = await item(d); fs.writeFileSync(path.join(inbox, '.part', id.id), crypto.randomBytes(M));
  ok('内容对不上：不收，坏的那份丢掉', /不一样/.test(await err(T.send(peer, id))) && !fs.existsSync(path.join(inbox, '坏.bin')) && !fs.existsSync(path.join(inbox, '.part', id.id)));
  ok('再传一次就好', await T.sha(await T.send(peer, id)) === id.id);

  // 不该收的
  room = 3e9; const big = make('放不下.bin', M); const ib = await item(big); room = 1e9;
  ok('那台硬盘不够：说清楚，不写', /硬盘不够/.test(await err(T.send(peer, ib)))); room = 1e13;
  ok('钥匙不对传不进去', /钥匙/.test(await err(T.send({ ...peer, lan: { ...peer.lan, key: 'x' } }, ib))) && !fs.existsSync(path.join(inbox, '放不下.bin')));
  ok('不是局域网地址不去连', /连不上/.test(await err(T.send({ lan: { ...peer.lan, ips: ['8.8.8.8'] } }, ib))));
  const old = link.serve({ key: () => 'k1', onEvent() {}, port: 0, host: '127.0.0.1' }); await wait(50);
  ok('那台是旧版：说要更新', /旧版/.test(await err(T.send({ lan: { ...peer.lan, port: old.port } }, ib)))); old.close();
  ok('名字里的 .. 、盘符、保留名都逃不出去', T.safeName('../../a/b.mp4') === 'a/b.mp4' && T.safeName('C:\\Windows\\x.dll') === 'C_/Windows/x.dll' && T.safeName('..') === '文件' && T.safeName('nul.txt') === '_nul.txt' && T.safeName('a/b/c/d/e.txt') === 'c/d/e.txt');
  const raw = (method, url, body = '') => new Promise(r => { const q = http.request({ host: '127.0.0.1', port: srv.port, path: url, method, headers: { Authorization: 'Bearer k1', 'Content-Length': Buffer.byteLength(body) } }, s => { s.resume(); r(s.statusCode); }); q.on('error', () => r(0)); q.end(body); });
  ok('乱写的编号、位置、大小都不收', await raw('PUT', '/file/..%2f..%2fx?size=1', 'a') === 400 && await raw('PUT', `/file/${'a'.repeat(64)}?size=9&at=5&name=x`, 'a') === 409 && await raw('GET', `/file/${'b'.repeat(64)}?size=1&name=x`) === 200 && await raw('PUT', `/file/${'b'.repeat(64)}?size=1&at=0&name=x`, 'abc') === 400 && await raw('POST', `/file/${'b'.repeat(64)}?size=1&name=x`) === 409);

  // 清单
  let peers = [{ ...peer, lan: { ...peer.lan, port: 1 } }, { id: 'C', lan: peer.lan }], beats = 0;
  const box = path.join(tmp, 'outbox.json'), mk = () => T.outbox({ file: box, peers: () => peers, changed: () => beats++, every: 100 });
  let o = mk(); const f1 = make('一.mp4', M), f2 = make('二.mp4', M);
  const x1 = o.add({ file: f1, to: 'B', by: '你' }); o.add({ file: f2, to: 'C' }); o.add({ file: f1, to: 'B' });
  ok('那台没开：等着，不挡别台的；同一份不排两遍', await until(() => o.list().find(x => x.to === 'C').state === '传完' && /等它上线/.test(o.get(x1.key).note)) && o.list().length === 2, JSON.stringify(o.list()));
  o.stop(); o = mk(); ok('重启后还在清单里', o.get(x1.key).state === '排队');
  peers = [peer]; o.pump();
  ok('那台开了：自己接着传完，记着在那台的哪里', await until(() => o.get(x1.key).state === '传完') && o.get(x1.key).path === path.join(inbox, '一.mp4') && beats > 3);
  ok('原文件不在了、是文件夹，都说清楚', /没有这个文件/.test(await err((async () => o.add({ file: src, to: 'B' }))())));
  const x3 = o.add({ file: make('三.mp4', M), to: '没这台' }); ok('没有那台就说没有', (await o.settle(x3.key, 3000)).note === '没有这台电脑了');
  o.drop(x3.key); ok('从清单拿掉，文件不动', !o.get(x3.key) && fs.existsSync(path.join(src, '三.mp4')));
  // 传着的时候不传了：转发放慢，保证停得到
  const slow = net.createServer(s => { const q = net.connect(srv.port, '127.0.0.1'); ends.push(s, q); s.on('data', z => { s.pause(); setTimeout(() => { q.write(z); s.resume(); }, 15); }); q.on('data', z => s.write(z)); s.on('error', () => {}); q.on('error', () => {}); s.on('close', () => q.end()); q.on('close', () => s.destroy()); }).listen(0, '127.0.0.1');
  await wait(50); peers = [{ ...peer, lan: { ...peer.lan, port: slow.address().port } }];
  const x4 = o.add({ file: make('四.mp4', 30 * M), to: 'B' }); await until(() => o.get(x4.key).sent > M); o.drop(x4.key);
  ok('传到一半点不传：停下、从清单拿掉、那台没有半成品露出来', await until(() => !o.get(x4.key)) && !fs.existsSync(path.join(inbox, '四.mp4')));
  o.stop(); for (const s of ends) s.destroy(); relay.close(); slow.close(); srv.close(); await wait(300);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `${failed} 条没过` : '全过'); process.exit(failed ? 1 : 0);
})();
