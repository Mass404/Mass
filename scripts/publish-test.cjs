// 把打好的安装包传到 GitHub Release（scripts/release.mjs --upload-only），GitHub 是假的。node scripts/publish-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const { spawn } = require('child_process');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-')), EXE = 'MassSetup-1.2.3.exe', big = crypto.randomBytes(20 * 1048576);
let fail = 0; const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const hub = { rel: null, id: 10, log: [], cut: 0, auth: new Set() };
const server = http.createServer((q, r) => {
  hub.auth.add(q.headers.authorization); const u = new URL(q.url, 'http://x'), p = u.pathname.replace('/repos/o/r', ''), body = [];
  const say = (c, d) => { r.statusCode = c; r.end(c === 204 ? '' : JSON.stringify(d)); };
  if (q.method === 'POST' && p.endsWith('/assets')) {
    const name = u.searchParams.get('name'), a = { id: ++hub.id, name, size: 0 };
    if (hub.rel.assets.some(x => x.name === name)) { q.resume(); return q.on('end', () => say(422, { message: 'already_exists' })); }
    hub.rel.assets.push(a); hub.log.push(`传 ${name}`);
    if (hub.cut-- > 0) { q.once('data', () => q.socket.destroy()); return; }   // 传到一半断线，留下半个
    return q.on('data', d => body.push(d)).on('end', () => { a.data = Buffer.concat(body); a.type = q.headers['content-type']; say(201, { id: a.id }); });
  }
  q.on('data', d => body.push(d)).on('end', () => {
    const d = body.length ? JSON.parse(Buffer.concat(body)) : null;
    if (q.method === 'GET' && p === '/releases') return say(200, hub.rel ? [hub.rel] : []);
    if (q.method === 'POST' && p === '/releases') { hub.rel = { id: 1, assets: [], ...d }; hub.log.push(d.draft ? '建草稿' : '建'); return say(201, hub.rel); }
    if (q.method === 'GET' && p === '/releases/1/assets') return say(200, hub.rel.assets.map(({ id, name }) => ({ id, name })));
    if (q.method === 'DELETE') { hub.rel.assets = hub.rel.assets.filter(a => a.id !== +p.split('/').pop()); return say(204); }
    if (q.method === 'PATCH') { Object.assign(hub.rel, d); hub.log.push(`公开 ${hub.rel.assets.length}`); return say(200, hub.rel); }
    say(404, {});
  });
});
const go = () => new Promise(done => {
  const url = `http://127.0.0.1:${server.address().port}`, c = spawn(process.execPath, [path.join(top, 'scripts/release.mjs'), '--upload-only'], { cwd: top, windowsHide: true, env: { ...process.env, NO_PROXY: '127.0.0.1', GITHUB_ACTIONS: 'true', GITHUB_REF_NAME: 'v1.2.3', GITHUB_TOKEN: 'tok-1', MASS_GH_API: url, MASS_GH_UPLOAD: url, MASS_GH_REST: '20' } });
  let out = ''; for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', d => { out += d; }); c.on('close', code => done({ code, out }));
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  for (const d of ['scripts', 'dist']) fs.mkdirSync(path.join(top, d)); fs.copyFileSync(path.join(__dirname, 'release.mjs'), path.join(top, 'scripts/release.mjs'));
  fs.writeFileSync(path.join(top, 'package.json'), JSON.stringify({ version: '1.2.3', build: { publish: [{ owner: 'o', repo: 'r' }] } })); fs.writeFileSync(path.join(top, 'dist', EXE), big); fs.writeFileSync(path.join(top, 'dist', `${EXE}.blockmap`), 'map');
  hub.cut = 9; let r = await go();
  ok('一直断：四次以后停，原因写成标注，不公开', r.code === 1 && hub.log.filter(l => l === `传 ${EXE}`).length === 4 && /::error title=没发成::MassSetup-1\.2\.3\.exe 没传上去/.test(r.out) && hub.rel.draft, r.out);
  hub.cut = 1; hub.log = []; r = await go(); const get = n => hub.rel.assets.find(a => a.name === n), yml = String(get('latest.yml')?.data);
  ok('断一次：清掉半个再传，传全了才公开，用的还是那份草稿', r.code === 0 && hub.log.join() === `传 ${EXE},传 ${EXE},传 ${EXE}.blockmap,传 latest.yml,公开 3` && hub.rel.draft === false && hub.rel.make_latest === 'true', r.out + hub.log);
  ok('字节一个不差，清单里的校验和大小对得上', get(EXE).data.equals(big) && get(EXE).type === 'application/octet-stream' && yml.includes(crypto.createHash('sha512').update(big).digest('base64')) && yml.includes(`size: ${big.length}`));
  ok('token 每次都带着，也没漏进输出', [...hub.auth].join() === 'Bearer tok-1' && !r.out.includes('tok-1'));
  hub.log = []; r = await go(); ok('已经发好的不重传', r.code === 0 && !hub.log.length && /已经发过了/.test(r.out), r.out);
  server.close(); server.closeAllConnections(); fs.rmSync(top, { recursive: true, force: true });
  console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
