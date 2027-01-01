// 「填稿子」Chrome 插件（src/plug/）和 Mass 之间这一头（12-28 用户：「还是用插件自动导入的」「你来写」）。
// 用户自己打开公众号、小黑盒的写文章页，自己点插件，选一篇：标题、正文、图按位置填好就停住，存草稿、发布都由用户点。
// 这里只做三件事：哪些稿子能填、一篇稿子在某个平台上长什么样、一张张给图。文字一个不改，排版的样式定死。小红书只给素材文件夹和要复制的字，不碰网页（它警告过账号）。
// 只认我们这个插件（Origin 是它的编号，网页冒充不了）和本机的 Host。测试 scripts/webfill-test.cjs
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const editorial = require('./editorial');
const projects = require('./projects');
const buffer = require('./buffer');
const readerDoc = require('./reader/doc'), { onSite } = require('./website');
const far = require('./farmedia');

const FROM = path.join(__dirname, 'plug');
const SITES = { wechat: '公众号', heybox: '小黑盒' };
const idOf = key => [...crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)].map(x => String.fromCharCode(97 + parseInt(x, 16))).join('');
const manifest = () => JSON.parse(fs.readFileSync(path.join(FROM, 'manifest.json'), 'utf8'));

// ---------------------------------------------------------------- 一篇稿子
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LINK = /\[([^\]]+)\]\(https?:[^)]*\)/g, MARK = /^\[配图\d*\s*[：:]?\s*(.*?)\]$/;
/** 只剩字：去掉 Markdown 记号和空白，和网页上读回来的对得上 */
const norm = s => String(s || '').replace(LINK, '$1').replace(/\*\*|`/g, '').replace(/\*(?=\S)([^*\n]*\S)\*/g, '$1').replace(/[\s\u200b\ufeff]+/g, '');
const level = l => (/^#{2,4}\s/.test(l) ? 2 : /^\*\*[^*]+\*\*$/.test(l) ? 3 : 0);
const bare = l => l.replace(/^#{2,4}\s+/, '').replace(/^(?:[-*]|\d+\.)\s+/, '');
const words = t => String(t).replace(/\r/g, '').split('\n').filter(l => !MARK.test(l.trim())).map(norm).join('');

/** 用户通过的那一版；之后只加了配图标记、字没动的也算 */
function passed(w) {
  const p = editorial.pieceOf(w); if (!p.text) return null;
  if (p.approved) return p;
  const subs = (w.events || []).filter(e => e.kind === '提交' && e.ref?.hash && !e.ref.action), ok = [...(w.events || [])].reverse().find(e => e.who === '你' && e.ref && 'approved' in e.ref)?.ref.approved;
  const was = ok && subs.find(e => e.ref.hash === ok);
  return was && words(was.text) === words(p.text) ? p : null;
}
/** 各平台的标题：稿子的标题就是所有平台的；英文的、以前的长标题看备注「平台标题…」下面一行一个「公众号 | …」 */
function titlesOf(w) {
  const note = [...(w.events || [])].reverse().find(e => e.kind === '备注' && /^平台标题/.test(e.text || '')), out = {};
  for (const l of (note?.text || '').replace(/\r/g, '').split('\n').slice(1)) { const m = /^\s*([^|｜]{1,12}?)\s*[|｜]\s*(.+?)\s*$/.exec(l); if (m && !(m[1] in out)) out[m[1]] = m[2]; }
  return editorial.titlesFor(out, editorial.isPiece(w) ? editorial.split(editorial.pieceOf(w).text).title : '');
}

const INK = '#25237a';
/** 图下面那行图注（12-30 用户：「以后文章的图的图注也要一起发」）。公众号居中的灰色小字；小黑盒留不住字号，前面加个 ▲；X 用斜体 */
const CAP = {
  wechat: t => `<p style="margin:-6px 0 24px;font-size:13px;line-height:1.6;color:#8a8794;text-align:center;"><span style="font-size:13px;color:#8a8794;">${esc(t)}</span></p>`,
  heybox: t => `<p>${esc(t)}</p>`, x: t => `<p><em>${esc(t)}</em></p>`,
};
/** 公众号排版：大标题 20 号带橙线、小标题 17 号、正文 16 号、栏目说明小一号灰字（12-22 用户：「排版一塌糊度主次不分」） */
const LOOK = {
  wechat: (l, lv, early) => {
    const line = t => esc(t).replace(LINK, '$1').replace(/`/g, '').replace(/\*\*(.+?)\*\*/g, `<strong style="color:${INK};font-weight:bold;">$1</strong>`), plain = esc(l.replace(/^#+\s+/, '').replace(/\*\*/g, ''));
    if (lv === 2) return `<p style="margin:44px 0 18px;padding:0 0 8px;border-bottom:3px solid #ffb04d;font-size:20px;line-height:1.5;font-weight:bold;color:${INK};"><span style="font-size:20px;font-weight:bold;color:${INK};">${plain}</span></p>`;
    if (lv === 3) return `<p style="margin:28px 0 8px;font-size:17px;line-height:1.6;font-weight:bold;color:${INK};"><span style="font-size:17px;font-weight:bold;color:${INK};">${plain}</span></p>`;
    if (early && /^\*\*《/.test(l)) return `<p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:#8a8794;"><span style="font-size:14px;color:#8a8794;">${plain}</span></p>`;
    return `<p style="margin:0 0 18px;font-size:16px;line-height:1.8;letter-spacing:0.5px;color:#333333;text-align:left;">${line(bare(l))}</p>`;
  },
  x: (l, lv) => {
    const line = t => esc(t).replace(/\[([^\]]+)\]\((https?:[^)]*)\)/g, '<a href="$2">$1</a>').replace(/`/g, '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'), li = /^(?:[-*]|(\d+)\.)\s+/.exec(l);
    if (lv === 2) return `<h2>${line(l.replace(/^#+\s+/, '').replace(/\*\*/g, ''))}</h2>`;
    return li ? `<${li[1] ? 'ol' : 'ul'}><li>${line(bare(l))}</li></${li[1] ? 'ol' : 'ul'}>` : `<p>${line(l)}</p>`;
  },
  heybox: (l, lv) => { const line = t => esc(t).replace(LINK, '$1').replace(/`/g, '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); return lv === 2 ? `<h2>${line(l.replace(/^#+\s+/, '').replace(/\*\*/g, ''))}</h2>` : `<p>${line(bare(l))}</p>`; },
};

/** 稿子 → 某个平台上的样子：{ title, html, blocks, images, bad }。images[i].at 是图前面有多少个字，插件照它找位置；blocks 是一段段的字，填完拿来对 */
function layout(w, site, { dir, card, text, en = false } = {}) {
  const p = passed(w); if (!p) throw new Error('这篇还没点「通过」');
  const lines = (text || p.text).replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean), pics = en ? readerDoc.inEnglish(readerDoc.picsIn(dir), w) : readerDoc.picsIn(dir);
  const head = /^#\s/.test(lines[0]) ? lines.shift().replace(/^#\s+/, '').replace(/\*\*|`/g, '') : '', title = (text ? '' : titlesOf(w)[site === 'x' ? 'X 中文' : SITES[site]]) || head || w.title;
  if (lines.some(l => /^\|.*\|$/.test(l))) throw new Error('稿子里有表格，平台上会变成一串竖线，先让助理改成一段一段的');
  const blocks = [], html = [], images = [], bad = [], cards = []; let n = 0, mark = 0, early = true;
  const top = (site !== 'x' || (pics.face && !en)) && (pics.tops?.[site] || pics.top?.file); if (top) images.push({ file: top, what: pics.top?.what || '封面', at: 0 });   // X 的封面在文章最上面单独一格；另有封面的，画的那张照样放开头，字是中文，英文版不放
  for (const l of lines) {
    if (/^-{3,}$/.test(l)) continue;
    const game = /^\[游戏卡片\s*[：:]?\s*(.*?)\]$/.exec(l); if (game) { if (game[1]) cards.push(game[1]); continue; }   // 小黑盒自带的卡片，用户自己插，不当字贴上去
    const want = MARK.exec(l);
    if (want) {
      const g = pics.at.get(++mark) || (card && /作者卡片|author card/i.test(want[1]) ? { file: card, what: '作者卡片' } : null);
      const own = g && (g.file === card || /作者卡片/.test(`${g.what}${path.basename(g.file)}`)), cap = g && !own && fs.existsSync(g.file) ? `${site === 'heybox' ? '▲ ' : ''}${g.what}`.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim() : '';
      if (g) images.push({ file: g.file, what: g.what || want[1], at: n, ...(g.what && cap ? { cap: g.what } : {}) }); else bad.push(`还没有图：${want[1].slice(0, 40)}`);
      if (g?.what && cap) { html.push(CAP[site](cap)); const t = norm(cap); blocks.push({ t, lv: 0, s: cap }); n += t.length; }
      continue;
    }
    const lv = level(l), t = norm(bare(l)); if (!t) continue;
    if (lv === 2) early = false;
    html.push(LOOK[site](l, lv, early)); blocks.push({ t, lv, s: bare(l).replace(LINK, '$1').replace(/\*\*|`/g, '') }); n += t.length;
  }
  for (const g of images) if (!fs.existsSync(g.file)) bad.push(`图不在这台电脑上：${path.basename(g.file)}`);
  const have = images.filter(g => fs.existsSync(g.file)), face = pics.face ? have.findIndex(g => g.file === pics.face) : have[0]?.what === '封面' ? 0 : -1;   // 第几张当封面
  return { title, html: html.join('').replace(/<\/(ul|ol)><\1>/g, ''), text: blocks.map(b => b.t).join('\n'), blocks, images: have, face, bad, cards };
}

/** 同一个栏目的上一期在这个平台上的网址：标题里「…#03」→ 找「…#02」 */
/** X 的两篇：英文稿在备注「英文长文全文」里；短推在「X 短推：」下面，中文、英文各一条 */
const lastNote = (w, re) => [...(w.events || [])].reverse().find(e => /^(备注|写文字)$/.test(e.kind) && re.test(e.text || ''))?.text.replace(/\r/g, '') || '';
/** 一条放不下时写手会拆成几条，头一行写着（2/8）：从最近的第一条起，照号接上（第一条常常不写号） */
const englishOf = w => {
  const l = (w.events || []).filter(e => /^(备注|写文字)$/.test(e.kind) && /^英文长文全文/.test(e.text || '')).map(e => { const t = e.text.replace(/\r/g, ''), m = /[（(](\d+)\s*[/／]\s*(\d+)[）)]/.exec(t.split('\n')[0]); return { n: m ? +m[1] : 1, t: t.split('\n').slice(1).join('\n').trim() }; });
  const from = l.findLastIndex(x => x.n === 1); if (from < 0) return ''; const got = [l[from].t]; for (const x of l.slice(from + 1)) if (x.n === got.length + 1) got.push(x.t);
  return got.join('\n\n');
};
function tweetsOf(w) {
  const t = /(?:^|\n)X 短推[：:]\n([^]*)$/.exec(lastNote(w, /(?:^|\n)X 短推[：:]\n/))?.[1] || '', got = k => new RegExp(`(?:^|\\n)${k}(?:（[^）]*）)?[：:]\\n([^]*?)(?=\\n(?:中文|英文)(?:（[^）]*）)?[：:]\\n|$)`).exec(t)?.[1].trim().replace(/(\n#[^\n]*)\n[^]*$/, '$1') || '';   // 标签那行后面是别的说明
  const line = k => (new RegExp(`(?:^|\\n)${k}\\s*[|｜]\\s*([^\\n]+)`).exec(t)?.[1] || '').trim().replace(/\s*((?:#[^\s#]+\s*)+)$/, (_, tags) => `\n${tags.trim()}`);   // 也有写成一行「中文 | …」的
  return { zh: got('中文') || line('中文'), en: got('英文') || line('英文') };
}
/** 这一处的短推存过草稿没有 */
const drafted = (w, platform) => (w.events || []).some(e => e.kind === '动手' && e.ref?.platform === platform && e.ref.draft);
function prevOf(w, site, works) {
  const m = /^(.*?)#(\d+)/.exec(w.title || ''); if (!m || +m[2] < 2) return null;
  const name = m[1].trim(), no = String(+m[2] - 1).padStart(m[2].length, '0');
  for (const x of works) if (x.title?.startsWith(`${name}#${no}`)) { const url = editorial.pieceOf(x).links.find(l => l.platform === (SITES[site] || site))?.url; if (url) return { text: `上一期：${name}#${no}`, url }; }
  return null;
}
/** 这一期讲的词：「…#03：PBR 是什么」→ PBR。规则里写了「加这期的词」的那一项用 */
const wordOf = title => { const m = /#\d+\s*[：:]\s*(.+?)\s*(?:是什么|到底|怎么|[（(，,？?：:]|$)/.exec(title || ''); return m && m[1].length <= 12 ? m[1] : ''; };
/** 要用户自己点的那几项。写在数据目录 gear/dress-article/发布规则.json 的「清单」里：[{ 项, 填, 只在 }]，只在 = 标题里有这几个字才列 */
function todoOf(rules, site, title, prev, word = '') {
  const l = (Array.isArray(rules?.[site]?.清单) ? rules[site].清单 : []).filter(x => x?.项 && (!x.只在 || title.includes(x.只在)) && !(x.除了 && title.includes(x.除了))).map(x => ({ k: String(x.项), v: [...new Set([...[].concat(x.填 || []).map(String), ...(x.加这期的词 && word ? [word] : [])])] }));
  return [...(prev ? [{ k: '上一期', v: [prev.text, prev.url] }] : []), ...l];
}

/** 插件顺手填的几样：规则里的「自动」= { 作者, 封面, 原创 }。原创只打开弹窗、填好，协议和确定由用户点 */
function setOf(rules, site) {
  const r = rules?.[site]?.自动; if (!r || typeof r !== 'object') return {};
  return { ...(r.作者 ? { author: String(r.作者).slice(0, 40) } : {}), ...(r.封面 ? { cover: true } : {}), ...(r.原创 ? { original: String(r.原创).slice(0, 20) } : {}), ...(r.社区 ? { groups: true } : {}), ...(r.话题 ? { tags: true } : {}) };
}

// ---------------------------------------------------------------- 插件来问
/** d = { pull(id) → 图在另一台时拿过来，返回没拿到的原因；works() → [{ project, work }]，media(id) → 素材文件夹，card() → 作者卡片，rules() → 发布规则，version，seen(版本) } */
/** 「文字.txt」：标题、正文、话题各一段 */
function wordsOf(text) {
  const got = { 标题: [], 正文: [], 话题: [] }; let k = '';
  for (const l of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) { const h = /^[#【\s]*(标题|正文|话题)[】\s：:]*$/.exec(l); if (h) k = h[1]; else if (k) got[k].push(l); }
  const t = x => got[x].join('\n').trim();
  return { head: t('标题'), body: t('正文'), tags: t('话题').split(/\s*[/、,，\n]\s*|\s+#/).map(x => x.replace(/^#/, '').trim()).filter(Boolean) };
}
/** 标题换了：已经备好的「文字.txt」里那一行也换掉，用户在手机上是从那里复制的 */
function headTo(dir, title) {
  const at = far.xhsDir(dir), f = at && path.join(at, '文字.txt'); if (!f) return false;
  const was = fs.readFileSync(f, 'utf8'), now = was.replace(/^(\uFEFF?[#【\s]*标题[】 \t：:]*\r?\n)[\s\S]*?(?=\r?\n(?:\s*\r?\n)*[#【\s]*(?:正文|话题)[】 \t：:]*\r?\n)/, (_, h) => h + title);
  if (now === was) return false; fs.writeFileSync(f, now); return true;
}
const LATE = '图还在从另一台拿';
function make(d) {
  const all = () => d.works(), find = id => { const x = all().find(x => x.work.id === id); if (!x) throw new Error('这篇不在了'); return x.work; };
  const siteOf = s => { if (!SITES[s]) throw new Error('只管公众号和小黑盒'); return s; };
  const lay = (w, site) => layout(w, site, { dir: d.media(w.id), card: d.card() });
  /** 图在另一台时去拿。只等一会儿：拿得慢、那台没反应，列表也要先出来（12-29：插件一直停在「在找稿子」）。拿图的那一趟接着跑 */
  const near = async (id, ms = 2500) => {
    if (!d.pull) return ''; let t;
    try { return await Promise.race([Promise.resolve(d.pull(id)).then(v => v || '', e => e.message), new Promise(r => { t = setTimeout(r, d.wait?.(ms) ?? ms, LATE); })]); } finally { clearTimeout(t); }
  };
  const red = id => far.xhsDir(d.media(id));
  const waiting = name => all().map(x => x.work).filter(w => w.status !== 'done' && editorial.isPiece(w) && passed(w) && !projects.sentOn(w).includes(name));
  const words = at => wordsOf(fs.readFileSync(path.join(at, '文字.txt'), 'utf8')), cardsIn = far.cardsOf;
  const X = { zh: ['中文', 'X'], en: ['英文', 'X 英文版'] };
  /** X 的一篇：封面排第一，后面照稿子的顺序，每张写着放在哪句话后面 */
  const xPart = (w, lang) => {
    const text = lang === 'en' ? englishOf(w) : ''; if (lang === 'en' && !text) throw new Error('没有英文稿');
    const p = layout(w, 'x', { dir: d.media(w.id), card: d.card(), text, en: lang === 'en' }), top = p.images[p.face]?.file || far.covers(d.media(w.id)).find(f => /^X英文/.test(path.basename(f)) === (lang === 'en'));
    const at = n => { let k = 0, last = ''; for (const b of p.blocks) { if (k >= n) break; k += b.t.length; last = b.s; } return last; };
    return { ...p, bad: [...(top ? [] : ['还没有封面']), ...(lang === 'en' && p.images.length && !p.images.some(g => g.cap) ? ['还没有英文图注'] : []), ...p.bad], images: [...(top ? [{ file: top, what: '封面', at: '封面' }] : []), ...p.images.map(g => { const s = at(g.at), card = d.card().replace(/(\.\w+)$/, '_英文$1'), mine = lang === 'en' && /作者卡片/.test(`${g.what}${path.basename(g.file)}`) && fs.existsSync(card); return { ...g, ...(mine ? { file: card } : {}), at: g.cap ? `「${g.cap.slice(0, lang === 'en' ? 28 : 14)}…」上面` : s ? `「…${s.slice(/[\u4e00-\u9fff]/.test(s) ? -14 : -28)}」后面` : '放在最前面' }; })] };
  };
  const saving = new Set();
  const ops = {
    // 小红书只给素材：文件夹在哪、要复制的字。这里不给任何往网页里填的东西
    xhs: async () => Promise.all(waiting('小红书').map(async w => {
      const why = await near(w.id), at = red(w.id); if (!at) return { id: w.id, title: w.title, why };
      return { id: w.id, title: w.title, name: path.basename(at), path: at, pics: cardsIn(at).length, ...words(at), head: titlesOf(w).小红书 || words(at).head };
    })),
    xhsFolder: ({ id }) => { const at = red(find(String(id)).id); if (!at) throw new Error('文件夹不在了'); d.show(at); return true; },
    // X 也一样：它不许用脚本操作网页，只把要贴的备齐
    x: async () => Promise.all([...new Map(['X', 'X 英文版'].flatMap(waiting).map(w => [w.id, w])).values()].map(async w => {
      await near(w.id); const tw = tweetsOf(w), works = all().map(y => y.work);
      return { id: w.id, title: w.title, path: d.media(w.id), parts: Object.keys(X).map(lang => { try { const { title, html, text, images, bad } = xPart(w, lang); return { lang, name: X[lang][0], title, html, text, bad, tweet: tw[lang], ...(d.tweet?.on() && tw[lang] ? { buffer: true, kept: drafted(w, X[lang][1]) } : {}), home: onSite(w)?.url && `${onSite(w).url}${lang === 'en' ? '/en' : ''}`, prev: prevOf(w, X[lang][1], works), images: images.map((g, n) => ({ n, what: g.what, at: g.at, name: path.basename(g.file) })) }; } catch (e) { return { lang, name: X[lang][0], no: e.message }; } }) };
    })),
    /** 短推引用长文，存进 Buffer 的草稿。用户贴了长文的链接、点了才来；链接顺便记下，下一期开头要用 */
    xTweet: async ({ id, lang, url }) => {
      if (!X[lang]) throw new Error('没有这一篇'); const w = find(String(id)), name = X[lang][1], link = buffer.linkOf(url), text = tweetsOf(w)[lang], key = `${w.id} ${lang}`;
      if (!passed(w) || !text) throw new Error('没有短推'); if (drafted(w, name)) throw new Error('已经存过了'); if (saving.has(key)) throw new Error('正在存');
      saving.add(key); try { const draft = await buffer.quote(d.tweet.call, { text, link }); d.tweet.done(w.id, name, link.url, draft || true); } finally { saving.delete(key); }
      return true;
    },
    xPic: ({ id, lang, n }) => { if (!X[lang]) throw new Error('没有这一篇'); const g = xPart(find(String(id)), lang).images[Number(n)]; if (!g) throw new Error('没有这张图'); return { url: readerDoc.readPic(g.file) }; },
    // 公众号贴图：图和字用小红书那一套；标题就是稿子的；以前的长标题放不下，用小红书的
    cards: async () => Promise.all(waiting('公众号贴图').map(async w => { const why = await near(w.id), at = red(w.id); return { id: w.id, title: w.title, pics: at ? cardsIn(at).length : 0, bad: 0, ...(at ? {} : { no: why || '小红书的图还没做' }) }; })),
    card: async ({ id }) => { const late = await near(find(String(id)).id, 20e3) === LATE, w = find(String(id)), at = red(w.id); if (!passed(w) || !at) throw new Error('小红书的图还没做'); const t = words(at), long = titlesOf(w).小黑盒 || ''; return { late, title: long && long.length <= 20 ? long : t.head, text: t.body, images: cardsIn(at).map(what => ({ what })), bad: [], todo: todoOf(d.rules(), 'tietu', w.title, null) }; },
    cardPic: ({ id, n }) => { const at = red(find(String(id)).id), f = at && cardsIn(at)[Number(n)]; if (!f) throw new Error('没有这张图'); return { name: f, url: readerDoc.readPic(path.join(at, f)) }; },
    hello: ({ version }) => { d.seen?.(String(version || '').slice(0, 20)); return { version: d.version }; },
    list: async ({ site }) => { siteOf(site); const l = all().map(x => x.work).filter(w => w.status !== 'done' && editorial.isPiece(w) && passed(w) && !projects.sentOn(w).includes(SITES[site]));
      return Promise.all(l.map(async w => { try { lay(w, site); const why = await near(w.id), x = lay(w, site); return { id: w.id, title: x.title, pics: x.images.length, bad: x.bad.length, ...(x.bad.length && why ? { why } : {}) }; } catch (e) { return { id: w.id, title: w.title, no: e.message }; } })); },
    piece: async ({ id, site }) => { siteOf(site); const late = await near(find(String(id)).id, 20e3) === LATE, w = find(String(id)), x = lay(w, site), prev = prevOf(w, site, all().map(y => y.work)); return { ...x, late, images: x.images.map(({ what, at }) => ({ what, at })), todo: [...(site === 'wechat' && onSite(w) ? [{ k: '原文链接', v: [onSite(w).url] }] : []), ...(site === 'heybox' && x.cards.length ? [{ k: '游戏卡片', v: x.cards }] : []), ...todoOf(d.rules(), site, `${w.title} ${x.title}`, prev, wordOf(w.title))], set: setOf(d.rules(), site) }; },
    pic: ({ id, site, n }) => { const g = lay(find(String(id)), siteOf(site)).images[Number(n)]; if (!g) throw new Error('没有这张图'); return { name: path.basename(g.file), url: readerDoc.readPic(g.file) }; },
    /** B站：标题、简介、标签、封面。视频不经过插件 */
    film: a => d.film(String(a.platform || '')),
    filmPic: ({ id, platform, n }) => { const f = d.film(String(platform || ''), String(id)).files[Number(n)]; if (!f) throw new Error('没有这张图'); return { name: path.basename(f), url: readerDoc.readPic(f) }; },
    /** 视频平台的边栏：等着发的每条视频，要复制的字、文件在哪。网页上的事都由用户做 */
    films: ({ platform }) => d.films(String(platform || '')),
    filmFolder: async ({ id, platform }) => { const f = (await d.films(String(platform || ''))).find(x => x.id === String(id)); if (!f?.video) throw new Error('视频不在这台'); d.show(f.video.path); return true; },
    /** 用户在边栏上点了「发好了」 */
    filmSent: ({ id, platform }) => { if (!d.filmSent(String(platform || ''), String(id))) throw new Error('没记上'); return true; },
    /** 收掉了、这里没发的：again 是还要发，不然就是不发了 */
    filmBack: ({ id, platform, again }) => { if (!d.filmBack(String(platform || ''), String(id), !!again)) throw new Error('刚变了，关掉边栏再打开看看'); return true; },
    /** 素材盘弹出来，停在这个平台：视频平台不写 id，就开最近备好的那条 */
    kit: ({ id, platform }) => d.kit(String(platform || ''), id && String(id)),
    folder: async ({ id }) => { await near(find(String(id)).id); d.show(d.media(find(String(id)).id)); return true; },
  };
  return ops;
}

const ID = idOf(manifest().key), ORIGIN = `chrome-extension://${ID}`;
/** 挂在 Mass 的本机服务上（mcp.js）。不归它管的返回 false */
function serve(ops, req, res, read) {
  if (req.url !== '/plug') return false;
  const reply = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host || '') || req.headers.origin !== ORIGIN) { reply(403, { ok: false, error: 'forbidden' }); return true; }
  if (req.method !== 'POST') { reply(405, { ok: false, error: 'POST' }); return true; }
  read(req).then(raw => { const { op, ...a } = JSON.parse(raw || '{}'); if (!Object.hasOwn(ops, op)) throw new Error('没有这个操作'); return ops[op](a); }).then(value => reply(200, { ok: true, value }), e => reply(200, { ok: false, error: e.message }));
  return true;
}

/** 把插件放到一个不会随更新换位置的文件夹，Chrome 从那里加载；版本号跟 Mass 走，插件自己看到新的就重新载入 */
function install(to, { version, port }) {
  const want = JSON.stringify({ port }), file = path.join(to, 'manifest.json');
  const m = { ...manifest(), version };
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(FROM)) if (f !== 'manifest.json') { const b = fs.readFileSync(path.join(FROM, f)), at = path.join(to, f); if (!fs.existsSync(at) || !fs.readFileSync(at).equals(b)) fs.writeFileSync(at, b); }
  fs.writeFileSync(path.join(to, 'conf.json'), want);
  fs.writeFileSync(file, JSON.stringify(m, null, 2));   // 最后写：插件看到新版本号时别的文件已经齐了
  return to;
}

module.exports = { make, serve, install, layout, passed, titlesOf, prevOf, todoOf, wordOf, setOf, wordsOf, headTo, tweetsOf, englishOf, norm, SITES, ID, ORIGIN };
