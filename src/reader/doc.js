// 读长文的那一块（12-28 用户：「额外做一个弹出在桌面的查看器给我看文章」）：把一篇字排成一段一段，图插在该在的地方。
// 稿子里的「[配图：…]」按编辑写的 图单.json 换成真图（第几个标记 → 哪张图），还没配的留个位置；别的长文里写了图片路径的，图就放在那一段后面。
// 图先只给编号，页面看到哪张再来要哪张（window.js）。网上的图要点了才取：外面来的字里可能藏着拿来报信的图片地址。测试 scripts/reader-test.cjs
const fs = require('node:fs');
const path = require('node:path');
const { doc: md } = require('../mddoc');

const PIC = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i;
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LINK = /!?\[([^\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g, BARE = /(?<![\w/\\:.(])[A-Za-z]:[\\/][^\n|?*"<>`，。；、（）「」]*?\.(?:png|jpe?g|webp|gif|bmp|avif)(?!\w)/gi;
/** 是不是能摆出来的图：本机盘符开头的，或者 https 的。\\别的电脑\ 这种一律不碰 */
function picOf(raw) {
  let t = String(raw).trim().replace(/^<|>$/g, '').replace(/^file:\/{2,3}(?=[A-Za-z]:)/, '');
  if (/^https:\/\//i.test(t)) { try { const u = new URL(t); return PIC.test(u.pathname) ? { url: u.href } : null; } catch { return null; } }
  if (/%[0-9a-f]{2}/i.test(t)) try { t = decodeURIComponent(t); } catch { /* 名字里本来就有 % */ }
  return /^[A-Za-z]:[\\/]/.test(t) && PIC.test(t) ? { file: path.win32.normalize(t) } : null;
}

/** 编辑写的图单：第几个标记 → 图。找不到、写坏了就当还没配 */
function picsIn(dir) {
  const none = { at: new Map(), top: null, tops: {}, face: '' };
  if (!dir || !fs.existsSync(dir)) return none;
  const f = [dir, ...fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name))].map(d => path.join(d, '图单.json')).find(x => fs.existsSync(x));
  if (!f) return none;
  let list; try { list = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return none; }
  const full = x => (typeof x === 'string' && x ? path.resolve(path.dirname(f), x) : ''), ok = x => /^[A-Za-z]:[\\/]/.test(x) && PIC.test(x);
  const at = new Map((Array.isArray(list?.images) ? list.images : []).map(g => [Number(g?.mark), { file: full(g?.file), what: g?.source === 'own' ? '' : String(g?.what || '') }]).filter(([n, g]) => n > 0 && ok(g.file)));
  const top = full(list?.top?.heybox || list?.top?.wechat), tops = Object.fromEntries(Object.entries(list?.top || {}).map(([k, x]) => [k, full(x)]).filter(([, x]) => ok(x)));   // 每个平台的横版封面
  const face = at.get(Number(list?.face))?.file || '';   // 平台上的封面：正文里最吸引人的那一张，写第几张（2027-01-01 用户：「封面用游戏内最吸引人的图」，画的那张只放文章开头）
  return { at, tops, face, top: ok(top) ? { file: top, what: face ? '开头图' : '封面' } : null };
}

/** 一篇字 → { title, html, heads, pics, chars }。pics 是 { file | url } 一张张，html 里只写第几张 */
function build(text, { pics = { at: new Map(), top: null } } = {}) {
  let body = String(text || '').replace(/\r\n?/g, '\n').trim(), title = '';
  const h = /^#\s+(.+)\n?/.exec(body); if (h) { title = h[1].replace(/\*\*|`/g, '').trim(); body = body.slice(h[0].length); }
  const list = [], heads = [], out = []; let mark = 0, own = 0, code = false, buf = [];
  const figure = (p, what) => { list.push(p); const v = p.file && fs.statSync(p.file, { throwIfNoEntry: false })?.mtimeMs;   // 图换了、名字没换：带上时间，窗口才知道要重画
    return `<figure data-pic="${list.length - 1}"${v ? ` data-v="${Math.round(v)}"` : ''}${p.url ? ' class="far"' : ''}><div class="pic"></div>${what ? `<figcaption>${esc(what)}</figcaption>` : ''}</figure>`; };
  const flush = () => {
    const t = buf.join('\n'); buf = []; if (!t.trim()) return;
    const got = [], seen = new Set(), add = (raw, alt) => { const p = picOf(raw), k = p && (p.file || p.url).toLowerCase(); if (!p || seen.has(k)) return !!p; seen.add(k); got.push([p, alt]); return true; };
    const fenced = /^\s*(?:`{3,}|~{3,})/.test(t);
    const rest = fenced ? t : t.replace(LINK, (all, alt, to) => (add(to, alt) && all[0] === '!' ? '' : all));   // ![…](…) 换成图；普通链接照留，图放在后面
    if (!fenced) for (const m of rest.replace(LINK, '').matchAll(BARE)) add(m[0], '');
    const html = rest.trim() ? md(rest) : '';
    out.push(html.replace(/<h([2-6])>(.*?)<\/h\1>/g, (_a, _n, x) => { heads.push(x.replace(/<[^>]+>/g, '')); return `<h2 id="h${heads.length - 1}">${x}</h2>`; }), ...got.map(([p, alt]) => figure(p, alt, '')));
  };
  if (pics.top) out.push(figure({ file: pics.top.file }, '', ''));
  for (const l of body.split('\n')) {
    if (/^\s*(?:`{3,}|~{3,})/.test(l)) { if (!code) flush(); buf.push(l); if (code) flush(); code = !code; continue; }
    const game = !code && /^\s*\[(游戏卡片\s*[：:]?\s*.*?)\]\s*$/.exec(l); if (game) { flush(); out.push(`<figure class="want"><i class="ico">&#xE7FC;</i><span>${esc(game[1])}</span></figure>`); continue; }
    const want = !code && /^\s*\[配图\d*\s*[：:]?\s*(.*?)\]\s*$/.exec(l);
    if (want) { flush(); const g = pics.at.get(++mark) || (pics.card && /作者卡片|author card/i.test(want[1]) ? (own++, { file: pics.card, what: '' }) : null); out.push(g ? figure({ file: g.file }, g.what) : `<figure class="want"><i class="ico">&#xE91B;</i><span>${esc(want[1] || '配图')}</span></figure>`); continue; }
    if (!code && !l.trim()) { flush(); continue; }
    buf.push(l);
  }
  flush();
  const plain = body.replace(/^\s*\[配图.*$/gm, ''), chars = plain.replace(/[\s#*`>-]/g, '').length, zh = (plain.match(/[\u3400-\u9fff]/g) || []).length, words = zh * 5 < chars ? (plain.match(/[A-Za-z0-9][\w'’.-]*/g) || []).length : 0;   // 英文数词
  return { title, html: join(out), heads, pics: list, chars, words, wants: mark, has: [...pics.at.keys()].filter(n => n <= mark).length + own };
}
/** 列表中间空了行，会被拆成好几个只有一条的：接回去 */
const join = out => out.join('').replace(/<\/ul><ul>/g, '').replace(/<\/ol><ol(?: start="\d+")?>/g, '');

/** 英文图注：备注「英文图注：」下面一行一个「标记号 | 一句」，最新的那条算数。返回 标记号 → 一句 */
function capsIn(w) {
  const t = [...(w?.events || [])].reverse().find(e => /^(备注|写文字)$/.test(e.kind) && /^英文图注/.test(e.text || ''))?.text || '';
  return new Map(t.split(/\r?\n/).slice(1).map(l => /^\s*(\d+)\s*[|｜]\s*(.+?)\s*$/.exec(l)).filter(Boolean).map(m => [Number(m[1]), m[2]]));
}
/** 同一批图换成英文图注；没写英文的那张就不带，不把中文放进英文稿 */
const inEnglish = (pics, w) => { const c = capsIn(w); return { ...pics, at: new Map([...pics.at].map(([n, g]) => [n, { ...g, what: g.what && c.get(n) || '' }])) }; };
/** 主笔另记的英文稿：{ head 第一行说明, text }，没有是 null */
function englishIn(w) {
  const en = [...(w.events || [])].reverse().find(e => e.kind === '备注' && /^英文(?:稿|长文)/.test(e.text || '')); if (!en) return null;
  const [head, ...rest] = en.text.replace(/\r/g, '').split('\n'); return { head, text: rest.join('\n').trim() };
}
/** 一件稿子：中文、英文 */
function pieceTexts(w, text) {
  const t = englishIn(w)?.text || '';
  return [{ name: '中文', text }, ...(t.length > 200 ? [{ name: 'English', text: t }] : [])];
}

/** 看开头几个字节认图，不信文件名 */
function kindOf(b) {
  const s = b.toString('latin1', 0, 12);
  return s.startsWith('\x89PNG') ? 'png' : s.startsWith('\xff\xd8\xff') ? 'jpeg' : s.startsWith('GIF8') ? 'gif' : s.startsWith('RIFF') && s.slice(8) === 'WEBP' ? 'webp' : s.startsWith('BM') ? 'bmp' : s.slice(4, 12) === 'ftypavif' ? 'avif' : '';
}
const MOST = 25e6;
function readPic(file) {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new Error('图不在这台电脑上');
  if (st.size > MOST) throw new Error('图太大了');
  return dataUrl(fs.readFileSync(file));
}
function dataUrl(b) { const k = kindOf(b); if (!k) throw new Error('这不是图片'); return `data:image/${k};base64,${b.toString('base64')}`; }

module.exports = { build, picsIn, pieceTexts, englishIn, capsIn, inEnglish, picOf, readPic, dataUrl, kindOf, MOST };
