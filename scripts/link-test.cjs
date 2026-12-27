// 两台直连（src/link.js）和直连收到的对话（thread.appendLive / others 去重）。node scripts/link-test.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const link = require('../src/link');
const thread = require('../src/thread');

let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ' ' + extra}`); if (!cond) failed++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // ---- 连接
  const got = [];
  const srv = link.serve({ key: () => 'k1', onEvent: (e, from) => got.push({ e, from }), port: 0, host: '127.0.0.1' });
  await wait(100);
  const peer = { lan: { ips: ['127.0.0.1'], port: srv.port, key: 'k1' } };
  ok('开了端口', srv.port > 0);
  ok('推得过去', await link.push(peer, { type: 'thread', n: 1 }) === '127.0.0.1');
  await wait(50);
  ok('对面收到原样的内容', got.length === 1 && got[0].e.n === 1, JSON.stringify(got));
  ok('钥匙不对推不过去', await link.push({ lan: { ...peer.lan, key: 'bad' } }, { n: 2 }) === '');
  ok('没登记地址就不推', await link.push({}, { n: 3 }) === '' && await link.push({ lan: { key: 'k1' } }, { n: 3 }) === '');
  ok('不是局域网地址不去连', await link.push({ lan: { ips: ['8.8.8.8'], port: srv.port, key: 'k1' } }, { n: 4 }, { timeout: 300 }) === '');
  ok('连不上的地址跳过、试下一个', await link.push({ lan: { ips: ['127.0.0.2', '127.0.0.1'], port: srv.port, key: 'k1' } }, { n: 5 }, { timeout: 300 }) === '127.0.0.1');
  await wait(50);
  ok('只收到对的那几条', got.map(x => x.e.n).join() === '1,5', got.map(x => x.e.n).join());
  const busy = link.serve({ key: () => 'k', onEvent: () => {}, port: srv.port, host: '127.0.0.1' });
  await wait(100);
  ok('端口被占不报错，port 为 0', busy.port === 0);
  busy.close(); srv.close();

  // ---- 要等回话的
  const asked = []; let hang = false;
  const far = link.serve({ key: () => 'k2', onEvent: () => {}, onAsk: async q => { asked.push(q.n); if (q.big) return q.big.length; if (hang) return new Promise(() => {}); if (q.n === 2) throw new Error('那头不肯'); return { n: q.n, 字: '好'.repeat(300000) }; }, port: 0, host: '127.0.0.1' });
  const old = link.serve({ key: () => 'k2', onEvent: () => {}, port: 0, host: '127.0.0.1' });
  await wait(100);
  const at = (port, key = 'k2', ips = ['127.0.0.1']) => ({ lan: { ips, port, key } }), no = (p, q, o) => link.ask(p, q, o).then(() => null, e => e);
  const v = await link.ask(at(far.port), { n: 1 }); ok('问：回的东西原样拿到，大的也行', v.n === 1 && v.字.length === 300000);
  let e = await no(at(far.port), { n: 2 }); ok('问：那头报的错原样传回来，不算没连上', e.message === '那头不肯' && !e.off);
  e = await no(at(far.port, 'bad'), { n: 3 }); ok('问：钥匙不对进不去', e.off && !asked.includes(3));
  e = await no(at(old.port), { n: 4 }); ok('问：旧版不认，算没连上', e.off);
  ok('问：没登记、不是局域网、没人听，都是没连上', (await no({}, {})).off && (await no(at(far.port, 'k2', ['8.8.8.8']), {})).off && (await no(at(1), {})).off);
  ok('问：头一个地址不通试下一个', (await link.ask(at(far.port, 'k2', ['127.0.0.2', '127.0.0.1']), { n: 5 }, { timeout: 300 })).n === 5);
  hang = true; e = await no(at(far.port, 'k2', ['127.0.0.1', 'localhost', '127.0.0.3']), { n: 6 }, { wait: 300 }); ok('问：送到了没回，只送一次，不换地址重来', !e.off && /没回/.test(e.message) && asked.filter(n => n === 6).length === 1, e.message);
  hang = false;
  // ---- 传文件那么大的：25 MB 的文件编码后 33 MB，两道门都要放得过；再大的说清楚，不掐线
  const file = 'A'.repeat(34 * 1048576), over = 'A'.repeat(65 * 1048576);
  ok('问：33 MB 的也送得到', await link.ask(at(far.port), { n: 7, big: file }) === file.length);
  e = await no(at(far.port), { n: 8, big: over }); ok('问：超过 64 MB 说清楚，不当没连上，那头没动手', /最多传 64 MB/.test(e.message) && !e.off && !asked.includes(8), e.message);
  { const door = require('../src/mcp.js').start({ port: 0, token: 't', api: { outside: a => String(a.args.f.length) } }); while (!door.listening) await wait(20);
    const call = async f => { const r = await fetch(`http://127.0.0.1:${door.address().port}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'outside', arguments: { action: 'call', args: { f } } } }) }); return { status: r.status, body: await r.json() }; };
    const a = await call(file), b = await call(over);
    ok('本机接口：33 MB 的收得下', a.status === 200 && a.body.result?.content[0].text === String(file.length), a);
    ok('本机接口：超过 64 MB 回话说清楚', b.status === 413 && /最多传 64 MB/.test(b.body.error.message), b); door.close(); door.closeAllConnections(); }
  far.close(); old.close();
  ok('局域网地址判断', link.privateV4('192.168.1.13') && link.privateV4('::ffff:10.0.0.2') && !link.privateV4('8.8.8.8') && !link.privateV4('172.40.0.1'));
  ok('本机地址列得出来（都是局域网的）', link.lanAddresses().every(link.privateV4));

  // ---- 直连收到的对话
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-link-'));
  const data = path.join(tmp, 'data'), live = path.join(tmp, 'live');
  const e1 = thread.append(data, 'b1', { dev: 'A', name: 'A 机', role: 'user', text: '同步来的', at: 1000 });
  ok('append 返回记下的那句', e1 && e1.at === 1000 && e1.dev === 'A');
  ok('直连收到一句', thread.appendLive(live, 'b1', { at: 2000, dev: 'A', name: 'A 机', role: 'bot', text: '直连来的' }));
  ok('同一句收两次只记一次', !thread.appendLive(live, 'b1', { at: 2000, dev: 'A', name: 'A 机', role: 'bot', text: '直连来的' }));
  ok('缺字段的不收', !thread.appendLive(live, 'b1', { dev: 'A', text: 'x' }) && !thread.appendLive(live, 'b1', null));
  let all = thread.others(data, 'b1', 'B', 0, live);
  ok('别台的话：同步的和直连的都在、按时间排', all.map(e => e.text).join() === '同步来的,直连来的', JSON.stringify(all));
  thread.append(data, 'b1', { dev: 'A', name: 'A 机', role: 'bot', text: '直连来的', at: 2000 });   // 同步把正式那份带来了
  all = thread.others(data, 'b1', 'B', 0, live);
  ok('同步带来正式那份后不重复', all.length === 2, JSON.stringify(all));
  ok('自己这台说的不算', thread.others(data, 'b1', 'A', 0, live).length === 0);
  ok('since 之后的才算', thread.others(data, 'b1', 'B', 1500, live).map(e => e.text).join() === '直连来的');
  ok('不给 liveDir 时照旧只看同步的', thread.others(data, 'b1', 'B', 0).length === 2);
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
