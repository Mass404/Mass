// 长文先放上自己的网站，再发别的平台（12-29 用户：「让文章先发布在我的网站，然后发布到其它平台」「网站上只要长文」）。
// 用户在看稿子的窗口里点「发到网站」：把正文、图、封面写成网站仓库里的一个文件夹，一次提交到 main，仓库自己构建上线；这里等到线上真能看到了，才算发好。
// 哪个仓库、什么网址写在 brand/brand.json 的 articles = { repo: '谁/仓库', url: 'https://…' }；没写就没有这个钮。不依赖 electron，测试 scripts/website-test.cjs
const fs = require('node:fs');
const path = require('node:path'), crypto = require('node:crypto');
const editorial = require('./editorial');
const readerDoc = require('./reader/doc');

const PLATFORM = '网站', LONG = 1200;   // 比这短的不算长文，不上
const MARK = /^\s*\[配图\d*\s*[：:]?\s*(.*?)\]\s*$/, CARD = /作者卡片|author card/i, SLUG = /^[a-z0-9]+(?:-[a-z0-9]+){0,5}$/;
const goodSlug = s => typeof s === 'string' && s.length >= 3 && s.length <= 48 && SLUG.test(s);

/** 哪个仓库、什么网址。没写全就当没有网站 */
function confOf(brand) {
  const a = brand?.articles; if (!a || !/^[\w.-]+\/[\w.-]+$/.test(a.repo || '') || !/^https:\/\/[^/\s]+$/.test(a.url || '')) return null;
  return { repo: a.repo, url: a.url, columns: a.columns && typeof a.columns === 'object' ? a.columns : {} };
}
/** 这篇在网站上的样子：{ url, of 那时是哪一版 }，没上过是 null */
function onSite(w) {
  const e = [...(w.events || [])].reverse().find(x => x.kind === '动手' && x.ref?.platform === PLATFORM && x.ref.url);
  return e ? { url: String(e.ref.url), of: String(e.ref.of || ''), pics: String(e.ref.pics || '') } : null;
}
/** 起过的网址：推之前就记下，中间断了再点还是同一个；{ slug, group }。col：标题里写着的栏目，上过网站以后才编进栏目的，网址不变、换到那个栏目下面 */
function nameOf(w, col = null) {
  const e = [...(w.events || [])].reverse().find(x => x.who === 'Mass' && goodSlug(x.ref?.slug)); return e ? { slug: e.ref.slug, group: col?.group || String(e.ref.group || 'games') } : null;
}
const sha = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 12);
/** 现在是哪一版：中文、英文、图各改了都算；图不在这台上时 pics 是空的 */
const nowOf = (w, dir) => { const p = readerDoc.picsIn(dir), size = f => fs.statSync(f, { throwIfNoEntry: false })?.size || 0; return { of: sha(`${editorial.pieceOf(w).hash}\n${readerDoc.englishIn(w)?.text || ''}${[...readerDoc.capsIn(w)].join('\n')}`), pics: p.at.size ? sha(JSON.stringify([...p.at, ['封面', p.top || {}], ...(p.face ? [['脸', { file: p.face }]] : [])].map(([n, g]) => [n, path.relative(dir, g.file || ''), g.what, size(g.file || '')]))) : '' }; };
/** 网站上的比现在旧，或者还没上过 */
function stale(w, dir) { const on = onSite(w), now = nowOf(w, dir); return !on || on.of !== now.of || !!(now.pics && on.pics !== now.pics); }
/** 栏目的稿子（「某某#03：…」）网址跟着期号走；别的要现起一个 */
function issueOf(title, columns) {
  const m = /^(.+?)\s*#\s*0*(\d+)\s*[：:]/.exec(title), g = m && Object.hasOwn(columns, m[1]) ? columns[m[1]] : ''; return g ? { slug: `${g}-${m[2].padStart(2, '0')}`, group: g } : null;
}
/** 网址里的那几个英文词 */
const slugPrompt = text => `给这篇文章起网址里用的英文短名：2～4 个小写英文单词，用减号连，说清讲的是什么，例如 cel-shading、game-save-conflict。后面空一格写 own 或 other：文章讲的是作者自己做的游戏、工具就写 own，别的写 other。只回这一行。\n\n${String(text).slice(0, 1500)}`;
const slugIn = answer => { const slug = pick(answer); return slug && { slug, group: /\bown\b/i.test(answer) ? 'making' : 'games' }; };
const pick = answer => String(answer || '').toLowerCase().split(/\s+/).map(s => s.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')).find(s => goodSlug(s) && s.includes('-')) || '';

const plain = t => t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
/** 搜索结果、分享卡片上的那一句：正文头一段，栏目介绍和「上一期」不算 */
function sayOf(body, most) {
  const p = body.split(/\n\s*\n/).map(x => x.trim()).find(x => x && !/^(?:#|\[|!|>|-|\*\*《|上一期|Previously)/.test(x)) || '', t = plain(p); if (t.length <= most) return t;
  const cut = t.slice(0, most), end = Math.max(...['。', '？', '！', '. ', '? '].map(c => cut.lastIndexOf(c))); return end > most / 3 ? cut.slice(0, end + 1).trim() : `${cut.replace(/[，、；,;\s][^，、；,;\s]*$/, '')}…`;
}
/** 一种语言的稿子 → 网站上的 md。图写成 ![图注](01.webp)，编号是第几处标记；作者卡片不放（在自己的网站上） */
function mdOf(text, has) {
  const lines = String(text).replace(/\r/g, '').trim().split('\n'), title = /^#\s/.test(lines[0]) ? lines.shift().replace(/^#\s+/, '').replace(/\*\*|`/g, '').trim() : '', out = [], none = []; let n = 0;
  for (const l of lines) {
    const m = MARK.exec(l); if (!m) { out.push(l); continue; }
    n++; if (CARD.test(m[1])) continue;
    const g = has(n); if (g) out.push('', `![${String(g.what || '').replace(/[[\]\n]/g, ' ').trim()}](${g.name})`, ''); else none.push(n);
  }
  return { title, body: `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`, none };
}

/** shrink(文件, { cover }) → { data: Buffer, w, h, ext }。had 是网站上已有的那份 { meta, zh }：本机的图清掉了就接着用它的 */
async function build(w, { dir, slug, group, shrink, day, had = null }) {
  const p = editorial.pieceOf(w), en = readerDoc.englishIn(w)?.text || '', caps = readerDoc.capsIn(w), pics = readerDoc.picsIn(dir), files = new Map(), images = {}, made = new Map();
  if (!goodSlug(slug)) throw new Error('网址没起好，再点一次');
  if (p.text.replace(/\s/g, '').length < LONG) throw new Error(`网站只放长文，这篇不到 ${LONG} 字`);
  if (/^\|.*\|\s*$/m.test(p.text)) throw new Error('稿子里有表格，先让助理改成一段一段的');
  const at = `public/articles/${slug}/`, name = n => String(n).padStart(2, '0');
  const old = new Map(); if (!pics.at.size && had) for (const m of had.zh.matchAll(/^!\[(.*)\]\(((\d+)\.\w+)\)$/gm)) if (had.meta.images?.[m[2]]) old.set(Number(m[3]), { name: m[2], what: m[1] });
  for (const [n, g] of pics.at) {
    if (CARD.test(path.basename(g.file)) || !fs.existsSync(g.file)) continue;
    const s = await shrink(g.file, {}), f = `${name(n)}.${s.ext}`; files.set(at + f, s.data); images[f] = [s.w, s.h]; made.set(n, { name: f, what: g.what });
  }
  for (const g of old.values()) images[g.name] = had.meta.images[g.name];
  const has = n => made.get(n) || old.get(n), zh = mdOf(p.text, has);
  if (!zh.title) throw new Error('稿子第一行不是标题');
  if (zh.none.length) throw new Error(`还缺 ${zh.none.length} 张图：第 ${zh.none.slice(0, 5).join('、')} 处`);
  // 列表和分享用 cover；另挑了封面的，画的那张是 lead，只放文章开头
  let cover = had?.meta.cover || '', lead = had?.meta.lead || '';
  if (pics.face && fs.existsSync(pics.face)) { const c = await shrink(pics.face, { cover: true }); cover = `face.${c.ext}`; files.set(at + cover, c.data); }
  if (pics.top && fs.existsSync(pics.top.file)) { const c = await shrink(pics.top.file, { cover: true }); const f = `cover.${c.ext}`; files.set(at + f, c.data); if (pics.face) lead = f; else { cover = f; lead = ''; } }
  if (!cover) throw new Error('还没有横版封面');
  const E = en.length > 200 ? mdOf(en, n => { const g = has(n); return g && { ...g, what: caps.get(n) || '' }; }) : null, useEn = E && E.title && !E.none.length;   // 英文版只用英文图注，没写就不带
  const used = new Set([...`${zh.body}${useEn ? E.body : ''}`.matchAll(/\]\((\d+\.\w+)\)/g)].map(m => m[1]));
  for (const f of Object.keys(images)) if (!used.has(f)) { delete images[f]; files.delete(at + f); }
  const meta = { slug, date: had?.meta.date || day, ...(had ? { updated: day } : {}), group, cover, ...(lead ? { lead } : {}), zh: { title: zh.title, say: sayOf(zh.body, 110) }, ...(useEn ? { en: { title: E.title, say: sayOf(E.body, 180) } } : {}), images };
  const text = `content/articles/${slug}/`;
  files.set(`${text}meta.json`, `${JSON.stringify(meta, null, 2)}\n`); files.set(`${text}zh.md`, zh.body); if (useEn) files.set(`${text}en.md`, E.body);
  return { files, meta, keep: new Set([...Object.keys(images), cover, ...(lead ? [lead] : [])].map(f => at + f)), folders: [at, text], now: nowOf(w, dir) };
}

/** api(方法, 路径, 内容) → GitHub 的回答；没有这个东西回 null */
function hub(api, repo) {
  const r = `/repos/${repo}`, get = p => api('GET', r + p);
  const read = async (p, ref) => { const x = await get(`/contents/${p}?ref=${ref}`); return x ? Buffer.from(String(x.content || ''), 'base64').toString('utf8') : ''; };
  return {
    /** 网站上已有的那份 */
    had: async slug => { const meta = await read(`content/articles/${slug}/meta.json`, 'main'); return meta ? { meta: JSON.parse(meta), zh: await read(`content/articles/${slug}/zh.md`, 'main') } : null; },
    /** 一次提交，换掉这篇的两个文件夹，别的不碰。别人刚推过就照新的再来一次。没有变化回 '' */
    put: async ({ files, folders, keep }, message) => {
      const blobs = new Map(); for (const [p, data] of files) blobs.set(p, (await api('POST', `${r}/git/blobs`, { content: Buffer.from(data).toString('base64'), encoding: 'base64' })).sha);
      for (let i = 0; ; i++) {
        const head = (await get('/git/ref/heads/main'))?.object.sha; if (!head) throw new Error('网站仓库打不开，看看 GitHub 登录');
        const base = (await get(`/git/commits/${head}`)).tree.sha, all = await get(`/git/trees/${base}?recursive=1`); if (all.truncated) throw new Error('网站仓库太大，没法一次读完');
        const gone = all.tree.filter(t => t.type === 'blob' && folders.some(f => t.path.startsWith(f)) && !files.has(t.path) && !keep.has(t.path)).map(t => ({ path: t.path, mode: '100644', type: 'blob', sha: null }));
        const tree = await api('POST', `${r}/git/trees`, { base_tree: base, tree: [...[...blobs].map(([p, sha]) => ({ path: p, mode: '100644', type: 'blob', sha })), ...gone] });
        if (tree.sha === base) return '';
        const c = await api('POST', `${r}/git/commits`, { message, tree: tree.sha, parents: [head] });
        try { await api('PATCH', `${r}/git/refs/heads/main`, { sha: c.sha, force: false }); return c.sha; } catch (e) { if (i || ![409, 422].includes(e.status)) throw e; }
      }
    },
    /** 线上那次构建里有没有这次提交：后面又有人推过，线上就是更新的那次 */
    holds: async (sha, on) => /^[0-9a-f]{40}$/.test(on) && ['ahead', 'identical'].includes((await get(`/compare/${sha}...${on}`))?.status),
    /** 这次提交构建得怎么样：'' 还在做，不然是没过的原因 */
    failed: async sha => { const run = (await get(`/actions/runs?head_sha=${sha}&per_page=20`))?.workflow_runs?.find(x => x.status === 'completed' && !['success', 'skipped', 'cancelled'].includes(x.conclusion)); return run ? `网站没构建成，线上还是原来的：${run.html_url}` : ''; },
  };
}

/** 等到线上真的换了：页面开得了、标题是这一篇、封面取得到。look(网址) → { status, text } */
async function live({ look, holds = async () => false, failed = async () => '', url, meta, sha, wait = ms => new Promise(r => setTimeout(r, ms)), every = 15e3, tries = 100 }) {
  const page = `${url}/writing/${meta.slug}`, esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  for (let i = 0; i < tries; i++) {
    if (i) await wait(every);
    try {
      const fresh = `?check=${Date.now()}`, v = sha ? await look(`${url}/version.txt${fresh}`) : null;
      if (!v || (v.status === 200 && (v.text.trim() === sha || await holds(sha, v.text.trim())))) { const p = await look(page + fresh); if (p.status === 200 && p.text.includes(esc(meta.zh.title)) && (await look(`${url}/articles/${meta.slug}/${meta.cover}`)).status === 200) return page; }
    } catch { /* 网断一下，下一轮再看 */ }
    if (i % 4 === 3 && sha) { const why = await failed(sha).catch(() => ''); if (why) throw new Error(why); }
  }
  throw new Error('推上去了，等了很久线上还没换，去 GitHub 看看这次构建');
}

module.exports = { PLATFORM, LONG, confOf, onSite, nameOf, stale, issueOf, goodSlug, slugPrompt, slugIn, sayOf, mdOf, build, hub, live };
