// 长文先放上自己的网站（src/website.js）：稿子怎么变成网站上的文件、怎么一次提交、怎么才算真的上线
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const W = require('../src/website'), editorial = require('../src/editorial'), projects = require('../src/projects');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-website-')), png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let n = 0; const ok = async (name, fn) => { await fn(); n++; console.log('过', name); };
const conf = { repo: 'me/site', url: 'https://a.com', columns: { 甲栏: 'jia' } };
const long = '这是正文里很普通的一句话，写得不长也不短。'.repeat(70);
const TEXT = `# 甲栏#03：什么是它\n\n《甲栏》每期讲一个词。\n\n${long}\n\n[配图：街]\n\n## 从哪来\n\n**重点**和[链接](https://b.com)。\n\n[配图：作者卡片]\n`, EN = `# Jia #03: what is it\n\nOne ${'word '.repeat(80)}.\n\n[配图：street]\n\n## From\n\nEnd.\n\n[配图：author card]`;
const sub = (text, hash) => ({ who: '主笔', kind: '提交', text, at: '2026-01-01T00:00:00Z', ref: { hash } }), pass = hash => ({ who: '你', kind: '答', text: '通过', at: '2026-01-01T01:00:00Z', ref: { approved: hash } });
const work = (text = TEXT, en = EN) => ({ id: 'w1', title: '写长文', status: 'open', events: [sub(text, 'h1'), pass('h1'), ...(en ? [{ who: '主笔', kind: '备注', text: `英文稿（X 英文版）：\n${en}` }] : [])] });
const dir = path.join(root, 'media'); fs.mkdirSync(dir); for (const f of ['a.png', '封面.png', '作者卡片.png', '没用到.png']) fs.writeFileSync(path.join(dir, f), png);
fs.writeFileSync(path.join(dir, '图单.json'), JSON.stringify({ images: [{ mark: 1, file: 'a.png', what: '《某游戏》：雨夜的[街]', source: 'https://secret.com/x' }, { mark: 2, file: '作者卡片.png', source: 'own' }, { mark: 9, file: '没用到.png', what: '多的' }], top: { heybox: '封面.png' } }));
const shrink = async (f, { cover } = {}) => ({ data: Buffer.from(path.basename(f)), w: cover ? 1200 : 800, h: 675, ext: 'webp' });
const make = (w, o = {}) => W.build(w, { dir, slug: 'jia-03', group: 'jia', shrink, day: '2026-01-02', ...o });

/** 假的 GitHub：只有这几个接口，文件都在内存里 */
function fakeHub(files) {
  const st = { files: { ...files }, head: 'c0', commits: [], calls: 0, race: 0, trees: {}, blobs: {} }; st.trees.t0 = st.files; st.commits.push('c0'); let k = 0; const treeOf = { c0: 't0' };
  const api = async (m, url, body) => {
    st.calls++; const u = url.replace('/repos/me/site', '');
    if (u.startsWith('/contents/')) { const f = st.trees[treeOf[st.head]][decodeURI(u.slice(10).split('?')[0])]; return f == null ? null : { content: Buffer.from(f).toString('base64') }; }
    if (u === '/git/ref/heads/main') return { object: { sha: st.head } };
    if (u.startsWith('/git/commits/')) return { tree: { sha: treeOf[u.slice(13)] } };
    if (u.startsWith('/git/trees/')) return { truncated: false, tree: Object.keys(st.trees[u.slice(11).split('?')[0]]).map(p => ({ type: 'blob', path: p })) };
    if (u === '/git/blobs') { const s = `b${++k}`; st.blobs[s] = Buffer.from(body.content, 'base64'); return { sha: s }; }
    if (u === '/git/trees') { const t = { ...st.trees[body.base_tree] }; let moved = false; for (const e of body.tree) if (e.sha === null) { delete t[e.path]; moved = true; } else { if (String(t[e.path]) !== String(st.blobs[e.sha])) moved = true; t[e.path] = st.blobs[e.sha]; } if (!moved) return { sha: body.base_tree }; const s = `t${++k}`; st.trees[s] = t; return { sha: s }; }
    if (u === '/git/commits') { const s = `c${++k}`; treeOf[s] = body.tree; st.last = { ...body, sha: s }; return { sha: s }; }
    if (u === '/git/refs/heads/main') { assert.equal(m, 'PATCH'); assert.equal(body.force, false); if (st.race-- > 0) { treeOf.other = 't-other'; st.trees['t-other'] = { ...st.trees[treeOf[st.head]], '别人的.txt': 'x' }; st.head = 'other'; throw Object.assign(new Error('GitHub 回了 422'), { status: 422 }); } st.head = body.sha; return {}; }
    throw new Error(`没想到会调 ${m} ${u}`);
  };
  return { st, api, now: () => st.trees[treeOf[st.head]], hub: W.hub(api, 'me/site') };
}

(async () => {
  await ok('没写是哪个网站、写得不对：当没有', () => { assert.equal(W.confOf({}), null); assert.equal(W.confOf({ articles: { repo: 'x', url: 'https://a.com' } }), null); assert.equal(W.confOf({ articles: { repo: 'a/b', url: 'http://a.com' } }), null); assert.equal(W.confOf({ articles: { repo: 'a/b', url: 'https://a.com' } }).url, 'https://a.com'); });
  await ok('栏目照期号起网址；别的从回答里认出来，认不出就不要', () => {
    assert.deepEqual(W.issueOf('甲栏#03：什么', conf.columns), { slug: 'jia-03', group: 'jia' }); assert.equal(W.issueOf('乙栏#03：什么', conf.columns), null); assert.equal(W.issueOf('constructor#03：什么', conf.columns), null);
    assert.deepEqual(W.slugIn('`game-fonts` other'), { slug: 'game-fonts', group: 'games' }); assert.deepEqual(W.slugIn('my-game own'), { slug: 'my-game', group: 'making' }); assert.ok(!W.slugIn('好的')); for (const s of ['../x', 'A-b', 'a', 'a/b', 'a--b']) assert.equal(W.goodSlug(s), false, s);
  });
  const made = await make(work()), md = made.files.get('content/articles/jia-03/zh.md'), en = made.files.get('content/articles/jia-03/en.md');
  await ok('图放在标记的位置，来源不带上；作者卡片、没用到的图不放', () => { assert.match(md, /!\[《某游戏》：雨夜的 街\]\(01\.webp\)/); assert.ok(!/配图|作者卡片|secret|^# /m.test(md)); assert.deepEqual(Object.keys(made.meta.images), ['01.webp']); assert.deepEqual([...made.files.keys()].filter(f => f.startsWith('public/')), ['public/articles/jia-03/01.webp', 'public/articles/jia-03/cover.webp']); assert.ok(![...made.files.values()].some(x => String(x).includes('secret'))); });
  await ok('英文版单独一份，图上不写中文', () => { assert.match(en, /!\[\]\(01\.webp\)/); assert.equal(made.meta.en.title, 'Jia #03: what is it'); });
  await ok('写了英文图注：英文版带上，中文版不变', async () => { const v = work(); v.events.push({ who: '写文字', kind: '备注', text: '英文图注：\n1 | A rainy street' }); const m = await make(v); assert.match(String(m.files.get('content/articles/jia-03/en.md')), /!\[A rainy street\]\(01\.webp\)/); assert.match(String(m.files.get('content/articles/jia-03/zh.md')), /雨夜的/); assert.equal(W.stale({ ...v, events: [...v.events] }, dir) !== undefined, true); });
  await ok('没有英文稿就只有中文', async () => { const m = await make(work(TEXT, '')); assert.ok(!m.meta.en && !m.files.has('content/articles/jia-03/en.md')); });
  await ok('摘要是一句完整的话，不长', () => { assert.ok(made.meta.zh.say.length <= 110 && /[。…]$/.test(made.meta.zh.say)); assert.equal(W.sayOf('## 头\n\n**甲**是[乙](https://x.com)。\n\n二', 110), '甲是乙。'); });
  await ok('封面用正文里的图：列表用它，画的那张只放文章开头；换封面要更新', async () => {
    const d3 = path.join(root, 'm3'); fs.mkdirSync(d3); for (const f of ['a.png', '封面.png', '作者卡片.png']) fs.copyFileSync(path.join(dir, f), path.join(d3, f)); const list = o => fs.writeFileSync(path.join(d3, '图单.json'), JSON.stringify({ images: [{ mark: 1, file: 'a.png', what: '街' }, { mark: 2, file: '作者卡片.png', source: 'own' }], top: { heybox: '封面.png' }, ...o }));
    list({}); const was = await make(work(), { dir: d3 }); assert.equal(was.meta.cover, 'cover.webp'); assert.ok(!('lead' in was.meta)); list({ face: 1 }); const m = await make(work(), { dir: d3 }); assert.deepEqual([m.meta.cover, m.meta.lead], ['face.webp', 'cover.webp']); assert.equal(String(m.files.get('public/articles/jia-03/face.webp')), 'a.png'); assert.equal(String(m.files.get('public/articles/jia-03/cover.webp')), '封面.png'); assert.notEqual(m.now.pics, was.now.pics); assert.ok(['face', 'cover'].every(k => m.keep.has(`public/articles/jia-03/${k}.webp`)));
  });
  await ok('短的、有表格的、缺图的、没封面的：说清楚，不发', async () => {
    await assert.rejects(make(work('# 甲\n\n短')), /只放长文/); await assert.rejects(make(work(`${TEXT}\n| a | b |\n`)), /表格/); await assert.rejects(make(work(`${TEXT}\n[配图：还没有]\n`)), /还缺 1 张/); await assert.rejects(make(work(), { slug: '../x' }), /网址/);
    const d2 = path.join(root, 'm2'); fs.mkdirSync(d2); fs.copyFileSync(path.join(dir, 'a.png'), path.join(d2, 'a.png')); fs.writeFileSync(path.join(d2, '图单.json'), JSON.stringify({ images: [{ mark: 1, file: 'a.png' }] })); await assert.rejects(make(work(), { dir: d2 }), /封面/);
  });

  const g = fakeHub({ 'src/x.ts': 'x', 'content/articles/other/meta.json': '{}', 'public/articles/jia-03/99.webp': '旧图', 'content/articles/jia-03/old.md': '旧' });
  await ok('一次提交：旧的那几份换掉，别的一个不碰', async () => { const c = await g.hub.put(made, '文章'), f = g.now(); assert.equal(g.st.head, c); assert.ok(f['src/x.ts'] && f['content/articles/other/meta.json'] && f['public/articles/jia-03/01.webp'] && !f['public/articles/jia-03/99.webp'] && !f['content/articles/jia-03/old.md']); assert.equal(g.st.last.parents[0], 'c0'); });
  await ok('再发一样的：不多一次提交', async () => assert.equal(await g.hub.put(made, '文章'), ''));
  await ok('别人刚推过：照新的再来，别人的还在', async () => { const m = await make(work(TEXT.replace('重点', '改过'))); g.st.race = 1; await g.hub.put(m, '文章'); assert.ok(g.now()['别人的.txt']); assert.match(String(g.now()['content/articles/jia-03/zh.md']), /改过/); });
  await ok('本机的图清掉了再改字：接着用网站上的图和封面，日子不变', async () => {
    const had = await g.hub.had('jia-03'), m = await make(work(TEXT.replace('重点', '又改')), { dir: path.join(root, '没有'), had, day: '2026-02-02' }); assert.equal(m.meta.date, '2026-01-02'); assert.equal(m.meta.updated, '2026-02-02'); assert.match(m.files.get('content/articles/jia-03/zh.md'), /雨夜的 街\]\(01\.webp\)/);
    await g.hub.put(m, '文章'); assert.ok(g.now()['public/articles/jia-03/01.webp'] && g.now()['public/articles/jia-03/cover.webp']); assert.equal(await g.hub.had('nothing-here'), null);
  });

  const page = `<h1>${made.meta.zh.title}</h1>`, site = o => async u => { const p = new URL(u).pathname; return p === '/version.txt' ? { status: 200, text: o.v() } : { status: o.page?.(p) ?? 200, text: page }; }, live = o => W.live({ url: conf.url, meta: made.meta, wait: async () => {}, tries: 8, ...o });
  await ok('线上换好了才算发好；后面又有人推过也认', async () => {
    let i = 0; assert.equal(await live({ sha: 's2', look: site({ v: () => (++i < 3 ? 's1' : 's2') }) }), 'https://a.com/writing/jia-03'); assert.equal(i, 3);
    assert.ok(await live({ sha: 's2', look: site({ v: () => 's3' }), holds: async (a, b) => a === 's2' && b === 's3' }));
    await assert.rejects(live({ sha: 's2', look: site({ v: () => 's1' }) }), /还没换/); await assert.rejects(live({ sha: 's2', look: site({ v: () => 's2', page: p => (p.includes('cover') ? 404 : 200) }) }), /还没换/); await assert.rejects(live({ sha: 's2', look: site({ v: () => 's1' }), failed: async () => '网站没构建成' }), /没构建成/);
  });

  await ok('记下了网址：不算已发布，也不自动收尾；字、英文、图变了才要更新', () => {
    const w = work(); assert.equal(W.stale(w, dir), true); w.events.push({ who: 'Mass', kind: '备注', text: '', ref: { slug: 'jia-03', group: 'jia' } }, { who: '你', kind: '动手', at: '2026-01-03T00:00:00Z', text: '', ref: { platform: '网站', url: 'https://a.com/writing/jia-03', ...made.now } });
    assert.deepEqual(W.nameOf(w), { slug: 'jia-03', group: 'jia' }); assert.equal(W.stale(w, dir), false); assert.equal(W.stale(w, path.join(root, '没有')), false); assert.equal(editorial.pieceOf(w).stage, '已通过'); assert.equal(editorial.finished(w), false); assert.deepEqual(projects.sentOn(w), ['网站']);
    assert.equal(W.stale({ ...w, events: [...w.events, { who: '你', kind: '备注', text: `英文稿：\n${EN} more` }] }, dir), true); assert.equal(W.stale({ ...w, events: [...w.events, sub(`${TEXT}改`, 'h2'), pass('h2')] }, dir), true);
    fs.writeFileSync(path.join(dir, 'a.png'), Buffer.concat([png, Buffer.from('x')])); assert.equal(W.stale(w, dir), true);
    assert.deepEqual(W.nameOf(w, { slug: 'yi-05', group: 'yi' }), { slug: 'jia-03', group: 'yi' });
    assert.equal(W.nameOf({ events: [{ who: '某 bot', kind: '备注', ref: { slug: 'evil-page' } }] }), null);
  });
  fs.rmSync(root, { recursive: true, force: true }); console.log(`${n} 项都过`);
})().catch(e => { console.error('没过', e); process.exit(1); });
