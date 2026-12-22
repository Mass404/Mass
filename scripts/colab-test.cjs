// Colab 派活（src/colab.js）：全用假的命令行，不连谷歌、不花点数。node scripts/colab-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { make, clean, why } = require('../src/colab');
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-'));
let n = 0;
/** 一套假的：calls 记下叫过什么；live 是「谷歌那边」开着的 */
function rig({ cap = 5, live = [], on = true, inboxes = [], rate = 0.26, dir = path.join(tmp, `d${n++}`) } = {}) {
  const w = { t: 1e12, calls: [], live: new Set(live), cfg: { on, cap, inboxes }, exec: async () => ({ code: 0, out: 'hi\nMASS-RC 0\n', err: '' }), ups: [], downs: [], notes: [], newFails: '', usageFails: '', dir };
  const cli = async (args, o = {}) => {
    w.calls.push(args.join(' '));
    if (args[0] === 'sessions') return { code: 0, out: [...w.live].map(s => `[${s}] ep-${s} | Hardware: CPU | Shape: x | Variant: DEFAULT`).join('\n') || '[colab] No active sessions found on server.', err: '' };
    if (args[0] === 'usage') return w.usageFails ? { code: 1, out: '', err: w.usageFails } : { code: 0, out: `Current balance: 396.80 compute units\nUsage rate: ${(w.live.size * rate).toFixed(2)}/hr\nActive assignments: ${w.live.size}`, err: '' };
    if (args[0] === 'new') { if (w.newFails) return { code: 1, out: '', err: w.newFails }; w.live.add(args[2]); return { code: 0, out: '[colab] Session READY.', err: '' }; }
    if (args[0] === 'stop') { if (args[1] === '--all') w.live.clear(); else w.live.delete(args[2]); return { code: 0, out: '', err: '' }; }
    if (args[0] === 'exec') { const r = await w.exec(o); if (r.out) o.onOut?.(r.out); return r; }
  };
  const xfer = async (way, s, items) => { (way === 'up' ? w.ups : w.downs).push(items); return { ok: true, text: 'OK 1' }; };
  w.c = make({ dir, cli, xfer, config: () => w.cfg, now: () => w.t, notify: (k, t) => k && w.notes.push(t), quiet: 40, pause: 1 });
  w.go = async id => { for (let i = 0; i < 80; i++) { await w.c.tick(); await wait(5); if (!id || w.c.result(id).status === 'done') return id ? w.c.result(id) : null; } return w.c.result(id); };
  return w;
}
const src = path.join(tmp, 'a.txt'); fs.writeFileSync(src, 'one');
const job = (x = {}) => ({ name: '出图', files: [{ from: src, to: '/content/a.txt' }], run: 'echo hi', get: [{ from: '/content/out/*.png', to: path.join(tmp, 'got') }], ...x });
(async () => {
  let w = rig({ cap: 0 }), s = w.c.send(job());
  await w.go(); await w.go();
  ok('没设上限：活排着，不开机', !w.calls.some(c => /^new/.test(c)) && w.c.result(s.id).status === 'queued' && /没设/.test(s.waiting), w.calls.join());
  w = rig({ on: false }); w.c.send(job()); await w.go();
  ok('没开：一条命令都不发', !w.calls.length, w.calls.join());

  w = rig({ live: ['mass-t4', 'y2k-cpu'] }); await w.go();
  ok('重开时关掉上次落下的，不是 Mass 开的不动', !w.live.has('mass-t4') && w.live.has('y2k-cpu') && w.c.view().others === 1);

  w = rig(); s = w.c.send(job({ setup: 'apt install x' })); let r = await w.go(s.id);
  ok('一整趟：开机、传、装、跑、取', r.rc === 0 && w.ups.length === 1 && w.downs.length === 1 && w.calls.includes('new -s mass-highmem --high-mem') && w.calls.filter(c => /^exec/.test(c)).length === 2, JSON.stringify(r) + w.calls.join());
  ok('过程写进日志，记号不露出来', /hi/.test(r.log) && !/MASS-RC/.test(r.log) && /做完/.test(r.log), r.log);
  s = w.c.send(job({ setup: 'apt install x' })); r = await w.go(s.id);
  ok('第二份：机器接着用，没变的不重传，装过的不重装', r.rc === 0 && w.ups.length === 1 && w.calls.filter(c => /^new/.test(c)).length === 1 && w.calls.filter(c => /^exec/.test(c)).length === 3, w.calls.join());
  fs.writeFileSync(src, 'two'); s = w.c.send(job()); await w.go(s.id);
  ok('内容变了就重传', w.ups.length === 2);
  w.t += 9 * 60e3; await w.go(); ok('闲 9 分钟还开着', w.live.has('mass-highmem'));
  w.t += 61e3; await w.go(); ok('闲满 10 分钟自动关', !w.live.has('mass-highmem') && !w.c.view().machines.length);
  ok('花的点按时间算', Math.abs(w.c.view().spent - 0.26 * (10 * 60 + 1) / 3600) < 0.002, String(w.c.view().spent));

  w = rig({ cap: 0.1 }); let hang; w.exec = o => new Promise(res => { hang = 1; o.kill.push(() => res({ code: 1, out: '', err: 'killed' })); });
  s = w.c.send(job()); for (let i = 0; i < 60 && !hang; i++) { await w.c.tick(); await wait(5); }
  w.t += 30 * 60e3; r = await w.go(s.id);
  ok('到上限：在跑的停下、机器关掉、告诉用户', r.rc === 124 && /上限/.test(r.why) && !w.live.size && w.notes.length === 1, JSON.stringify([r, [...w.live], w.notes]));
  s = w.c.send(job()); await w.go(); await w.go(); ok('到上限后新活等着', w.c.result(s.id).status === 'queued' && !w.live.size);
  w.t += 24 * 36e5; w.exec = async () => ({ code: 0, out: 'MASS-RC 0', err: '' }); r = await w.go(s.id); ok('第二天自己接着跑', r.rc === 0, JSON.stringify(r));

  w = rig(); w.exec = async () => ({ code: 0, out: 'boom\nMASS-RC 3\n', err: '' }); s = w.c.send(job()); r = await w.go(s.id);
  ok('命令自己失败：报退出码，不取结果，机器留着', r.rc === 1 || r.rc === 3 && !w.downs.length && w.live.size === 1, JSON.stringify(r));
  w = rig(); w.exec = async () => ({ code: 1, out: '', err: 'ConnectionError https://x.colab.dev/?token=abcdefghijklmnopqrstuvwxyz' }); s = w.c.send(job()); r = await w.go(s.id);
  ok('断线：说类别、不带原文、机器关掉', r.rc === 75 && /连不上谷歌/.test(r.why) && !/colab\.dev|token=/.test(JSON.stringify(r)) && !w.live.size, JSON.stringify(r));
  w = rig(); w.newFails = 'TooManyAssignmentsError'; s = w.c.send(job()); r = await w.go(s.id);
  ok('开不了机：说清楚，账上不留机器', r.rc === 75 && /没开成/.test(r.why) && !w.c.view().machines.length, JSON.stringify(r));
  w = rig(); w.usageFails = 'ProxyError'; await w.go(); s = w.c.send(job()); await w.go(); ok('连不上时等着', w.c.result(s.id).status === 'queued' && /代理/.test(w.c.view().trouble), w.c.view().trouble);
  w.usageFails = ''; w.t += 61e3; r = await w.go(s.id); ok('通了自己接着跑', r.rc === 0, JSON.stringify(r));

  // 官方命令行收不到回信、半路断线
  w = rig(); let turn = 0; const asked = [];
  w.exec = o => { asked.push(Number(/^n=(\d+)/m.exec(o.stdin)[1])); turn++;
    if (turn === 1) { o.onOut('一\n\nMASS-AT 4\n半截没收'); return Promise.resolve({ code: 1, out: '', err: 'ConnectionError' }); }
    if (turn === 2) { o.onOut('二\r\n\r\nMASS-AT 8\r\n\r\nMASS-MORE\r\n'); return new Promise(() => {}); }
    if (turn === 3) return new Promise(res => o.kill.push(() => res({ code: 1, out: '', err: '' })));
    o.onOut('三\n\nMASS-AT 12\n\nMASS-RC 0\n'); return new Promise(() => {}); };
  s = w.c.send(job({ get: [] })); r = await w.go(s.id);
  ok('断线、没回信都接得上，字不丢不重', r.rc === 0 && asked.join() === '0,4,8,8' && /一\n\[Mass\] 断了一下，重新连\n二\n\[Mass\] 断了一下，重新连\n三\n/.test(r.log) && !/半截/.test(r.log), asked.join() + r.log);

  // 退出再开
  w = rig(); hang = 0; w.exec = o => new Promise(res => { hang = 1; o.kill.push(() => res({ code: 1, out: '', err: '' })); }); s = w.c.send(job());
  for (let i = 0; i < 60 && !hang; i++) { await w.c.tick(); await wait(5); }
  const left = w.c.leaving(); await wait(30);
  ok('退出：交出还开着的机器名，活留在收件夹', left.join() === 'mass-highmem' && fs.existsSync(path.join(w.dir, 'req', `${s.id}.json`)) && !fs.existsSync(s.rc));
  const w2 = rig({ dir: w.dir, live: ['mass-highmem'] }); r = await w2.go(s.id);
  ok('重开：先关落下的，再把没跑完的重跑', r.rc === 0 && w2.calls.indexOf('stop -s mass-highmem') < w2.calls.indexOf('new -s mass-highmem --high-mem'), w2.calls.join());

  // 项目自己的收件夹、写坏的活、口令文件、取消
  const box = path.join(tmp, 'y2k-req'); w = rig({ inboxes: [box] }); fs.mkdirSync(box, { recursive: true }); fs.writeFileSync(path.join(box, 'j1.json'), JSON.stringify(job())); fs.writeFileSync(path.join(box, 'bad.json'), '{'); r = await w.go('j1');
  ok('别的收件夹也收，心跳在', r.rc === 0 && JSON.parse(fs.readFileSync(path.join(box, 'alive.json'))).ready === true && fs.existsSync(path.join(box, 'j1.rc')));
  ok('写坏的 json 退回来', JSON.parse(fs.readFileSync(path.join(box, 'bad.rc'))).rc === 64);
  const env = path.join(tmp, 'proj'); fs.mkdirSync(env); fs.writeFileSync(path.join(env, '.env'), 'x'); let e = ''; try { w.c.send(job({ files: [{ from: env, to: '/content/p' }] })); } catch (x) { e = x.message; }
  ok('文件夹里有口令文件：不传', /口令/.test(e), e);
  e = ''; try { w.c.send(job({ files: [{ from: src, to: '/content/../etc/x' }] })); } catch (x) { e = x.message; } ok('不许写到 /content 外面', !!e);
  w.cfg.cap = 0; s = w.c.send(job()); w.c.cancel(s.id); await w.go(); ok('排着的能取消', w.c.result(s.id).rc === 130);
  w.cfg.cap = 5; s = w.c.send(job()); await w.go(s.id); await w.c.stopAll(); ok('在跑的取消掉算 130', await (async () => { hang = 0; w.exec = o => new Promise(res => { hang = 1; o.kill.push(() => res({ code: 1, out: '', err: '' })); }); const x = w.c.send(job()); for (let i = 0; i < 60 && !hang; i++) { await w.c.tick(); await wait(5); } w.c.cancel(x.id); return (await w.go(x.id)).rc === 130; })());
  ok('一键全关', !w.live.size && !w.c.view().machines.length);
  ok('日志去掉地址和口令', !/colab\.dev|ya29|abcdefghij/.test(clean('see https://a.colab.dev/x?token=abcdefghijklmnopqrs ya29.AbC-123 token: abcdefghijklmnopqrs')));
  ok('认不出的报错不带原文', /没记/.test(why('weird https://secret')) && !/secret/.test(why('weird https://secret')));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `${fail} 条没过` : '全部通过'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
