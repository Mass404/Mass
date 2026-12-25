// 页面：每个项目的设定、规则、草稿，写的是「现在是什么样」（12-25 从工作台搬来）。一页一个 Markdown：
//   数据目录/pages/<项目编号>/<编号>.md，开头几行是标题、类别、分组、第几版。
// 旧版本在数据目录的 git 记录里。两台同时改了同一页，sync.js 按段落合；合不了的留新的那份，另一份存在旁边。
const path = require('path');
const crypto = require('crypto');
const fs = require('./fsturn');
const folder = require('./folder');
const { redact } = require('./redact');

const KINDS = ['设定', '规则', '草稿'];
const safe = id => String(id).replace(/[^\w-]/g, '');
const root = d => path.join(d, 'pages'), home = (d, pid) => path.join(root(d), safe(pid));
const flat = v => String(v ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();

function parse(text, file = '') {
  const m = /^---\n([\s\S]*?)\n---\n\n?/.exec(text);
  if (!m) throw new Error('不是页面');
  const h = {};
  for (const l of m[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) h[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  return { id: file.replace(/\.md$/, ''), title: h.title || '', kind: h.kind || '草稿', section: h.section || '', version: Number(h.version) || 1, updatedAt: h.updatedAt || '', archived: h.archived === 'true', links: (h.links || '').split(',').map(s => s.trim()).filter(Boolean), body: text.slice(m[0].length) };
}
/** 正文一个字不动，原样接在后面 */
const format = p => `---\ntitle: ${flat(p.title)}\nkind: ${p.kind}\n${p.section ? `section: ${flat(p.section)}\n` : ''}version: ${p.version}\nupdatedAt: ${p.updatedAt}\n${p.archived ? 'archived: true\n' : ''}${p.links?.length ? `links: ${p.links.join(', ')}\n` : ''}---\n\n${p.body}`;
const meta = ({ body, ...m }) => ({ ...m, size: body.length });

const open = (d, pid) => folder.open(home(d, pid), '.md', (t, f) => meta(parse(t, f)));
const pids = d => folder.kids(root(d));
/** 一个项目的页面，只有开头那几样，不带正文 */
const list = (d, pid) => [...open(d, pid).values()].map(x => ({ ...x.value, pid }));
const load = (d, pid, id) => ({ ...parse(fs.readFileSync(path.join(home(d, pid), `${id}.md`), 'utf8'), `${id}.md`), pid });

/** 按编号（能只写开头几位）或标题找。标题先找没归档的；only = 只在这几个项目里找标题 */
function find(d, key, only) {
  const k = String(key || '').trim(), id = safe(k), hit = [];
  if (!k) return null;
  for (const pid of pids(d)) { if (open(d, pid).has(`${id}.md`)) return load(d, pid, id); if (id === k && id.length >= 6) for (const p of list(d, pid)) if (p.id.startsWith(id)) hit.push(p); }
  if (hit.length === 1) return load(d, hit[0].pid, hit[0].id);
  const all = (only || pids(d)).flatMap(pid => list(d, pid)), same = all.filter(p => p.title === k).sort((a, b) => a.archived - b.archived || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (same.length > 1 && !same[1].archived && !same[0].archived) throw new Error(`有 ${same.length} 页都叫「${k}」，用编号：${same.map(p => p.id).join('、')}`);
  return same[0] ? load(d, same[0].pid, same[0].id) : null;
}
const need = (d, key, only) => { const p = find(d, key, only); if (!p) throw new Error(`没有这一页：${key}`); return p; };

function save(d, p) {
  const { pid, ...page } = p;
  folder.put(home(d, pid), `${page.id}.md`, format(page), meta(page));
  return p;
}
/**
 * 写一页。没给 id / 找不到同名的就是新开一页（要有 pid）。
 * 换一段：old + new，old 在正文里只能出现一次。整页换：body + version（读到的那版），中间有人改过就不收。
 */
function write(d, a, pid) {
  const p = a.id ? need(d, a.id) : a.title && find(d, a.title, pid && [pid]);
  if (!p) {
    if (!pid) throw new Error('新开一页要写是哪个项目的');
    if (!flat(a.title)) throw new Error('页面要有标题');
    if (a.old !== undefined) throw new Error(`没有这一页：${a.title}`);
    return save(d, { id: crypto.randomBytes(16).toString('hex'), pid, title: flat(a.title), kind: KINDS.includes(a.kind) ? a.kind : '草稿', section: flat(a.section), version: 1, updatedAt: new Date().toISOString(), archived: false, links: [], body: redact(String(a.body ?? '')) });
  }
  if (a.kind !== undefined && !KINDS.includes(a.kind)) throw new Error(`类别只能是 ${KINDS.join(' / ')}`);
  let body = p.body;
  if (a.old !== undefined) {
    const old = String(a.old), n = old ? body.split(old).length - 1 : 0;
    if (n !== 1) throw new Error(n ? `要换的那段在页面里有 ${n} 处，多带一点上下文` : '页面里没有这段原文，先读一下现在的正文');
    body = body.split(old).join(String(a.new ?? ''));   // 不用 replace：新文字里的 $& 会被当成记号
  } else if (a.body !== undefined) {
    if (Number(a.version) !== p.version) throw new Error(`这页现在是第 ${p.version} 版，你读的是第 ${a.version ?? '?'} 版：重新读一下再改，或者用 old / new 只换一段`);
    body = String(a.body);
  }
  const next = { ...p, body: body === p.body ? body : redact(body) };
  if (a.rename !== undefined || (a.id && a.title !== undefined)) next.title = flat(a.rename ?? a.title) || p.title;
  if (a.kind !== undefined) next.kind = a.kind;
  if (a.section !== undefined) next.section = flat(a.section);
  if (a.archived !== undefined) next.archived = !!a.archived;
  if (format(next) === format(p)) return p;
  next.version = p.version + 1; next.updatedAt = new Date().toISOString();
  return save(d, next);
}

const { words, around } = require('./todos');
/** 每个词都要有；标题里有的在前，归档的在后 */
async function search(d, q, { only, limit = 20 } = {}) {
  const ws = words(q), out = [];
  if (!ws.length) return out;
  for (const pid of only || pids(d)) {
    const all = list(d, pid), texts = await Promise.all(all.map(p => fs.promises.readFile(path.join(home(d, pid), `${p.id}.md`), 'utf8').catch(() => '')));
    all.forEach((p, i) => {
      const title = p.title.toLowerCase(), low = texts[i].toLowerCase();
      if (!ws.every(w => low.includes(w))) return;
      const inTitle = ws.filter(w => title.includes(w)).length, body = texts[i].replace(/^---\n[\s\S]*?\n---\n/, '');
      out.push({ page: p, score: inTitle * 4 + (p.archived ? 0 : 2), near: around(body, ws.find(w => body.toLowerCase().includes(w)) || ws[0]) });
    });
  }
  return out.sort((a, b) => b.score - a.score || String(b.page.updatedAt).localeCompare(String(a.page.updatedAt))).slice(0, limit);
}

/** 两台同时改、合不到一起时另存的那几份（sync.js 写的），给用户看 */
const other = (d, p) => { const dir = home(d, p.pid); return fs.readdirSync(dir).filter(f => f.startsWith(`${p.id}.md.theirs-`)).map(f => path.join(dir, f)); };

module.exports = { other, KINDS, parse, format, pids, list, find, need, save, write, search };
