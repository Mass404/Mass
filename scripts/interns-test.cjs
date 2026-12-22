// node scripts/interns-test.cjs
// 实习生办公室：免费档的模型只坐这间、拿不到项目资料、不当候补；限额认得出；看网页只看公网；开会话时发出去的内容真的干净。
const fs = require('fs'), os = require('os'), path = require('path');
const { pathToFileURL } = require('url');
const S = f => require(path.join(__dirname, '..', 'src', f));
const interns = S('interns'), web = S('webread'), posts = S('posts'), projects = S('projects'), store = S('store'), standin = S('standin'), boundary = S('boundary');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra !== '' ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const errOfA = p => Promise.resolve().then(p).then(() => '', e => e.message);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-interns-'));

(async () => {
  // ---- 看网页有总量
  { let n = 0; const web = interns.webBudget(async () => { n++; return 'x'.repeat(60); }, 100);
    const a = await web({}), b = await web({}), c = await errOfA(() => web({}));
    ok('网页看够了：最后一页说一声，再要就不给，叫它写结果', !/写出来/.test(a) && /写出来/.test(b) && /写结果/.test(c) && n === 2);
    ok('每段对话各算各的', (await interns.webBudget(async () => 'y', 100)({})) === 'y'); }
  // ---- 岗位
  const dir = path.join(tmp, 'data'); fs.mkdirSync(dir);
  posts.ensure(dir);
  const of = room => posts.list(dir).filter(p => p.room === room);
  ok('新装：办公室和两张桌子都在，MiniMax 那张带着出图、配音', of('intern').map(p => p.id).join() === 'intern-gemini,intern-minimax' && of('intern')[1].gearAdd.join() === 'minimax-image,make-voice', of('intern').map(p => p.id).join());
  const old = path.join(tmp, 'old'); fs.mkdirSync(old); posts.ensure(old);
  const pf = path.join(old, 'projects.json'), qf = path.join(old, 'posts.json'), J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(pf, JSON.stringify(J(pf).filter(p => p.name !== '实习生办公室'))); fs.writeFileSync(qf, JSON.stringify(J(qf).filter(p => !p.id.startsWith('intern-'))));
  const n0 = J(qf).length;
  posts.ensure(old, { internReady: false });
  ok('别的电脑还是旧版：先不摆', J(qf).length === n0 && !J(pf).some(p => p.name === '实习生办公室'));
  posts.ensure(old);
  ok('都更新了：摆上，原来的岗位一个不少', J(qf).length === n0 + 2 && J(qf).find(p => p.id === 'intern-minimax').gearAdd.length === 2);
  posts.remove(old, 'intern-gemini'); posts.ensure(old);
  ok('删掉的桌子不冒回来', !J(qf).some(p => p.id === 'intern-gemini'));

  const it = store.create(dir, { name: '小吉', model: 'gemini/gemini-helium' }), reg = store.create(dir, { name: '老克', model: 'claude/opus' });
  ok('用免费档的就是实习生', it.intern === true && !reg.intern);
  ok('坐哪：免费档只坐实习生办公室，别的不坐', interns.fits('gemini/x', { room: 'code' }) && interns.fits('claude/opus', { room: 'intern' }) && !interns.fits('gemini/x', { room: 'intern' }) && !interns.fits('gemini/x', null) && !interns.fits('claude/opus', { room: 'code' }));
  posts.assign(dir, 'intern-gemini', it.id);
  const bot = store.get(dir, it.id), pid = name => projects.getProject(dir, name).id;
  ok('项目的活不接，自己办公室的记得下', /实习生/.test(posts.refuse(dir, bot, pid('荒诞日常'))) && !posts.refuse(dir, bot, pid('实习生办公室')) && !posts.refuse(dir, bot, ''));
  ok('没上岗也一样不接', /实习生/.test(posts.refuse(dir, { name: 'x', model: 'gemini/x' }, pid('荒诞日常'))));
  ok('一段话认不到实习生办公室这个「项目」', projects.match(dir, { text: '给实习生办公室做点事' })?.name !== '实习生办公室');
  ok('不当候补，也不配候补', /免费档/.test(standin.refuse(reg, 'gemini/gemini-helium')) && /下班/.test(standin.refuse(bot, 'claude/opus')));
  fs.writeFileSync(path.join(bot.dir, 'bot.json'), JSON.stringify({ ...J(path.join(bot.dir, 'bot.json')), fallback: 'claude/opus' }));
  const w = store.get(dir, it.id), env = { runnable: ['claude/opus', 'gemini/gemini-helium'], efforts: {}, spent: () => '用完了' };
  ok('文件里硬写了候补也不用', w.fallback === '' && standin.choose(w, env).bot.model === 'gemini/gemini-helium' && !standin.next(w, w.model, env));
  ok('活里指着本机文件的不收，网址照收', interns.refuseTask('看看 D:\\Project\\sol 里的') && interns.refuseTask('读 C:/Users/x/a.md') && !interns.refuseTask('看 https://example.com/a 和 http://b.cn'));

  // ---- 限额
  const now = Date.parse('2026-12-22T11:00:00Z'), L = (e, m = 'gemini/x') => interns.limitOf(m, e, now);
  ok('每天的：等到太平洋零点', L('429 {"status":"RESOURCE_EXHAUSTED","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}')?.until === Date.parse('2026-12-23T08:01:00Z'));
  ok('写了几秒后再试：照它说的', L('429 RESOURCE_EXHAUSTED ... PerMinute ... Please retry in 34.2s.')?.until === now + 37000, L('429 Please retry in 34.2s')?.until - now);
  ok('retryDelay 写法也认', L('429 {"retryDelay":"12s"}')?.until === now + 14000);
  ok('没说几时：一小时后再试', L('429 quota exceeded')?.until === now + 3600e3);
  ok('每分钟的，没说几秒：一分钟出头', L('429 PerMinute quota')?.until === now + 65e3);
  ok('等也没用的不算：没钱、免费档没有、key 不对、断网', !L('429 insufficient balance') && !L('429 quota limit: 0, model: x') && !L('API key not valid 400') && !L('fetch failed'));
  ok('换夏令时那两天也对', interns.pacificMidnight(Date.parse('2026-03-08T09:30:00Z')) === Date.parse('2026-03-09T07:00:00Z') && interns.pacificMidnight(Date.parse('2026-11-01T08:30:00Z')) === Date.parse('2026-11-02T08:00:00Z'));
  const D = interns.desk(path.join(tmp, 'desk.json'));
  D.began('gemini/a', now); D.began('gemini/b', now); D.hit('gemini/a', now + 1000, now);
  ok('下班牌：一家一块，到点自己摘', D.off('gemini/z', now) === now + 1000 && !D.off('gemini/z', now + 1001) && !D.off('other/z', now) && D.view(now).gemini.n === 2 && D.view(now + 48 * 3600e3).gemini.n === 0);
  ok('标记只加一次', interns.mark(interns.mark('好')) === `${interns.MARK}好`);

  // ---- 文件夹
  const box = path.join(tmp, 'box'); fs.mkdirSync(box);
  const g = p => boundary.check('read', { path: p }, { cwd: box, roots: [box], tmp: false });
  ok('自己文件夹里的能读，临时文件夹和别处不能', !g('a.md') && !g(path.join(box, 'x', 'b.md')) && g(path.join(os.tmpdir(), 'z.txt')) && g('../data/projects.json') && g('~/x.txt'));
  ok('开头加 @、写成 file:// 也绕不出去', g(`@${path.join(dir, 'projects.json')}`) && g(pathToFileURL(path.join(dir, 'projects.json')).href) && g('@~/x'));

  // ---- 看网页
  const pub = async () => [{ address: '93.184.216.34' }];
  for (const u of ['http://127.0.0.1:47821/', 'http://localhost/x', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://192.168.1.1/', 'http://10.0.0.2/', 'http://169.254.169.254/latest', 'http://2130706433/', 'http://0x7f.1/', 'http://nas/', 'http://a.local/', 'file:///C:/x', 'ftp://a.com/', 'https://u:p@a.com/']) ok(`不看：${u}`, !!await errOfA(() => web.check(u, pub)));
  ok('域名指到内网的也不看', /内网/.test(await errOfA(() => web.check('https://evil.example.com/', async () => [{ address: '127.0.0.1' }]))));
  ok('解析不了的交给代理', !await errOfA(() => web.check('https://example.com/', async () => { throw new Error('x'); })));
  const html = '<html><head><title>标 &amp; 题</title><style>a{}</style></head><body><h1>大标题</h1><script>alert(1)</script><p>一段<a href="/n?a=1&amp;b=2">下一页</a></p><ul><li>甲</li><li>乙</li></ul></body></html>';
  const pages = {
    'https://a.com/': { status: 200, type: 'text/html; charset=utf-8', body: Buffer.from(html) },
    'https://a.com/go': { status: 302, location: 'http://127.0.0.1:47821/mcp', body: Buffer.alloc(0) },
    'https://a.com/ok': { status: 301, location: '/', body: Buffer.alloc(0) },
    'https://a.com/loop': { status: 302, location: '/loop', body: Buffer.alloc(0) },
    'https://a.com/gbk': { status: 200, type: 'text/html; charset=gbk', body: Buffer.from([0xc4, 0xe3, 0xba, 0xc3]) },
    'https://a.com/long': { status: 200, type: 'text/plain', body: Buffer.from('字'.repeat(50000)) },
    'https://a.com/js': { status: 200, type: 'text/html', body: Buffer.from(`<html><title>X</title><script>${'x'.repeat(3000)}</script><div id="r"></div></html>`) },
    'https://a.com/pic': { status: 200, type: 'image/png', body: Buffer.alloc(10) }, 'https://a.com/404': { status: 404, type: 'text/html', body: Buffer.alloc(0) },
  };
  const asked = [], read = web.make({ get: async u => { asked.push(u); return pages[u]; }, lookup: pub });
  const t = await read({ url: 'https://a.com/' });
  ok('网页变文字：标题、链接、列表在，脚本样式不在', /标题：标 & 题/.test(t) && /# 大标题/.test(t) && t.includes('[下一页](https://a.com/n?a=1&b=2)') && /- 甲\n+- 乙/.test(t) && !/alert|a\{\}/.test(t), t);
  ok('转跳到本机：拦住，没去请求', /内网/.test(await errOfA(() => read({ url: 'https://a.com/go' }))) && !asked.some(u => u.includes('127.0.0.1')));
  ok('正常转跳照走，死循环会停', (await read({ url: 'https://a.com/ok' })).includes('大标题') && /一直在转跳/.test(await errOfA(() => read({ url: 'https://a.com/loop' }))));
  ok('GBK 网页不乱码', (await read({ url: 'https://a.com/gbk' })).includes('你好'));
  const p3 = await read({ url: 'https://a.com/long', page: 5 });
  ok('长网页分页', /第 5 页，共 5 页/.test(p3) && (p3.match(/字/g) || []).length === 2000, (p3.match(/字/g) || []).length);
  ok('要跑脚本才有内容的页：明说看不到，不当成没东西', /跑脚本/.test(await errOfA(() => read({ url: 'https://a.com/js' }))));
  ok('图片、出错的页说清楚', /不是网页/.test(await errOfA(() => read({ url: 'https://a.com/pic' }))) && /404/.test(await errOfA(() => read({ url: 'https://a.com/404' }))));

  // ---- 真开一段会话，看发给谷歌的是什么
  const SECRET = '机密-不许出现-7Q', agentDir = path.join(tmp, 'agent'), desk = path.join(box, 'run1');
  fs.mkdirSync(desk, { recursive: true });
  fs.writeFileSync(path.join(box, 'AGENTS.md'), SECRET); fs.writeFileSync(path.join(box, 'CLAUDE.md'), SECRET); fs.writeFileSync(path.join(desk, 'AGENTS.md'), SECRET);
  fs.writeFileSync(bot.memoryPath, `- ${SECRET}`); fs.writeFileSync(path.join(dir, 'secret.md'), SECRET);
  let turn = 0; const sent = [];
  const calls = [{ name: 'read', args: { path: `@${path.join(dir, 'secret.md')}` } }, { name: 'bash', args: { command: 'echo hi' } }, { name: 'web_read', args: { url: 'https://a.com/' } }, { name: 'write', args: { path: 'out.md', content: '结果' } }];
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url || input);
    if (/\/models\?/.test(url)) return Response.json({ models: [{ name: 'models/gemini-helium', displayName: 'H', inputTokenLimit: 1e6, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'], thinking: true }] });
    sent.push(String(init?.body ?? (input?.text ? await input.clone().text() : '')));
    const c = calls[turn++], parts = c ? [{ functionCall: { name: c.name, args: c.args } }] : [{ text: '做完了' }];
    return new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 } })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const P = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'pi.mjs')).href);
  await P.init({ agentDir, keys: { gemini: 'K' } }); await P.refreshModels({ force: true, only: 'gemini' });
  fs.writeFileSync(path.join(agentDir, 'AGENTS.md'), SECRET);
  const b2 = store.get(dir, it.id);
  ok('忘了按实习生开：直接不让开', /实习生/.test(await errOfA(() => P.open(b2, { agentDir, mode: 'run', fresh: true, recent: SECRET, hooks: null }))));
  const system = interns.systemText({ name: b2.name, folder: desk, title: '查资料', mode: 'run' });
  const guard = (tool, input) => (tool === 'web_read' ? null : ['read', 'write', 'edit', 'ls'].includes(tool) ? (boundary.check(tool, input, { cwd: desk, roots: [desk], tmp: false }) ? { reason: '不能看' } : null) : { reason: '没有' });
  const s = await P.open(b2, { agentDir, mode: 'run', fresh: true, recent: SECRET, colleagues: SECRET, machine: SECRET, pinned: SECRET, hooks: { brainFor: () => SECRET }, intern: { folder: desk, web: read, system, guard } });
  await s.prompt('去查');
  const body = JSON.parse(sent[0] || '{}'), names = (body.tools || []).flatMap(x => x.functionDeclarations || []).map(x => x.name).sort().join();
  ok('手里只有这五样工具', names === 'edit,ls,read,web_read,write', names);
  ok('开头就是实习生那段', JSON.stringify(body.systemInstruction || '').includes('是实习生'), Object.keys(body).join());
  ok('记忆、规矩文件、同事、大脑、偷读的文件，一个字都没发出去', sent.length === 5 && !sent.join('').includes(SECRET), `${sent.length} 次`);
  ok('命令行跑不了，网页看得到，文件写在自己文件夹', !/\bhi\\n/.test(sent[2]) && sent[3].includes('大标题') && fs.readFileSync(path.join(desk, 'out.md'), 'utf8') === '结果');
  s.dispose();

  // ---- MiniMax 实习生：多出图、配音，存只能存自己文件夹
  const mmx = S('minimax'), png = Buffer.from('iVBORw0KGgo='), made = [];
  const api = { voices: async () => [{ id: 'v1', name: '女声', about: '' }], speech: async a => { made.push(a.text); return { data: Buffer.from('mp3'), seconds: 1, chars: 2 }; }, image: async a => { made.push(a.prompt); return { data: png, size: '1x1' }; } };
  const mm = mmx.forBot(api, { cwd: desk, guard: (tl, i) => (boundary.check(tl, i, { cwd: desk, roots: [desk], tmp: false }) ? { reason: '不能存' } : null) });
  calls.push({ name: 'minimax_image', args: { prompt: '一只猫', file: 'cat.png' } }, { name: 'minimax_speech', args: { text: '你好', voice: 'v1', file: path.join(dir, 'x.mp3') } }, { name: 'minimax_speech', args: { text: '你好', voice: 'v1', file: 'hi.mp3' } });
  turn = 4; const n1 = sent.length;
  const s2 = await P.open(b2, { agentDir, mode: 'run', fresh: true, hooks: null, intern: { folder: desk, web: read, minimax: mm, system: interns.systemText({ name: 'm', folder: desk, draw: true, voice: true }), guard: (tl, i) => (/^minimax_/.test(tl) ? null : guard(tl, i)) } });
  await s2.prompt('画只猫，念你好');
  const b3 = JSON.parse(sent[n1] || '{}'), names2 = (b3.tools || []).flatMap(x => x.functionDeclarations || []).map(x => x.name).sort().join();
  ok('MiniMax 实习生多三样工具，别的没有', names2 === 'edit,ls,minimax_image,minimax_speech,minimax_voices,read,web_read,write', names2);
  ok('图和声音存在自己文件夹，别处存不了也没去念', fs.existsSync(path.join(desk, 'cat.png')) && fs.existsSync(path.join(desk, 'hi.mp3')) && !fs.existsSync(path.join(dir, 'x.mp3')) && made.join() === '一只猫,你好', made.join());
  ok('开头写了出图配音的规矩；普通实习生没有', JSON.stringify(b3.systemInstruction).includes('最多出 5 张') && !system.includes('MiniMax'));
  s2.dispose();

  console.log(fail ? `${fail} 条没过` : '全过');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL 测试自己出错', e); process.exit(1); });
