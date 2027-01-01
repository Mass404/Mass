// 一件事备好的素材，按平台摆开：封面、配图、视频、要复制的字（12-29 用户：「封面图这种现在要我自己打开文件夹拖拽，能不能 mass 里面就可以让我拖拽到发布平台」）。
// 只列文件和字，不碰任何网页；拖出去是系统自己的拖文件（tray/window.js），和从文件夹里拖一样。
const fs = require('fs'), path = require('path');
const webfill = require('./webfill'), far = require('./farmedia'), projects = require('./projects'), editorial = require('./editorial'), video = require('./videokit'), { onSite } = require('./website');
const PIC = /\.(jpe?g|png|gif|webp)$/i, has = f => !!f && !!fs.statSync(f, { throwIfNoEntry: false })?.isFile();

/** 「_封面制作」这类文件夹里，名字以这个平台开头的几种封面（公众号_2.35x1、公众号_方形…） */
function coversOf(dir, name) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && /封面/.test(e.name) && !/候选/.test(e.name))
    .flatMap(e => fs.readdirSync(path.join(dir, e.name)).filter(f => PIC.test(f) && f.startsWith(`${name}_`)).map(f => path.join(dir, e.name, f)));
}
const face = f => path.basename(f).replace(/\.\w+$/, '').replace(/^[^_]+_/, '').replace(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/, '$1:$2');

/** → [{ name, files: [{ file, what }], all: 能不能一起拖, words: [{ k, v: [] }] }]，发过的平台不列 */
function groupsOf(w, { dir, card = '', rules = {} }) {
  const out = [], sent = projects.sentOn(w), put = (name, files, words, all = false) => {
    const seen = new Set(), l = files.filter(f => has(f.file) && (f.face || !seen.has(f.file.toLowerCase()) && seen.add(f.file.toLowerCase())));
    if (l.length && !sent.includes(name)) out.push({ name, files: l, all, words: words.map(x => ({ k: x.k, v: x.v.map(v => String(v || '').trim()).filter(Boolean) })).filter(x => x.v.length) });
  };
  for (const g of video.groups(w, dir)) put(g.name, g.files, g.words);
  if (!editorial.isPiece(w) || !webfill.passed(w)) return out;
  const titles = webfill.titlesOf(w), lay = site => { try { return webfill.layout(w, site, { dir, card }); } catch { return { title: '', images: [] }; } };
  const nth = l => { let n = 0; return l.map(g => ({ file: g.file, what: /^(封面|开头图)$/.test(g.what) ? g.what : String(++n) })); };
  const red = far.xhsDir(dir), cards = red ? far.cardsOf(red).map((f, i) => ({ file: path.join(red, f), what: i ? String(i + 1) : '封面' })) : [];
  const t = red ? webfill.wordsOf(fs.readFileSync(path.join(red, '文字.txt'), 'utf8')) : null, tags = t ? t.tags.map(x => `#${x}`) : [];
  if (cards.length) put('小红书', cards, [{ k: '标题', v: [titles.小红书 || t.head] }, { k: '正文', v: [t.body] }, { k: '话题', v: tags }], true);
  const own = require('./reader/doc').picsIn(dir).face, faceOf = x => (own && x.face >= 0 ? [{ file: x.images[x.face].file, what: '封面', face: true }] : null);
  for (const site of ['heybox', 'wechat']) {
    const name = webfill.SITES[site], x = lay(site), top = faceOf(x) || coversOf(dir, name).map(f => ({ file: f, what: face(f) }));
    put(name, [...top, ...nth(x.images).filter(g => !(top.length && g.what === '封面'))], [{ k: '标题', v: [x.title] }, ...(site === 'wechat' && onSite(w) ? [{ k: '原文链接', v: [onSite(w).url] }] : []), ...webfill.todoOf(rules, site, w.title, null, webfill.wordOf(w.title)).filter(k => /话题|社区|标签/.test(k.k))]);
  }
  if (cards.length) put('公众号贴图', cards, [{ k: '标题', v: [titles.小红书 || t.head] }, { k: '正文', v: [t.body] }], true);
  const x = lay('x'), wide = far.covers(dir).filter(f => !/^X英文/.test(path.basename(f)));
  put('X', [...(faceOf(x) || wide.map(f => ({ file: f, what: '封面' }))), ...nth(x.images)], [{ k: '标题', v: [x.title] }, ...(onSite(w) ? [{ k: '网站', v: [onSite(w).url] }] : [])]);
  return out;
}
module.exports = { groupsOf, coversOf };
