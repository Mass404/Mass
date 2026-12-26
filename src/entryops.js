// 游戏条目的操作：窗口、bot、外面的 AI（MCP）共用一份。怎么存在 entries.js，怎么导出在 entrygame.js。
const fs = require('fs');
const path = require('path');
const entries = require('./entries');
const game = require('./entrygame');
const projects = require('./projects');

const clip = (t, n) => (t.length > n ? `${t.slice(0, n)}…（共 ${t.length} 字）` : t);
const show = v => (v === undefined || v === null || v === '' ? '（空）' : typeof v === 'string' ? v : JSON.stringify(v));

/** opts.changed()：改了东西，窗口该重画；opts.okFile()、seal、unseal：这台电脑上让跑哪些游戏自己的导出程序，记的时候上锁 */
function make(dataDir, opts = {}) {
  const d = () => (typeof dataDir === 'function' ? dataDir() : dataDir), changed = () => opts.changed?.();
  const repoAt = p => projects.localDirs(d(), p).find(x => { try { return entries.has(x); } catch { return false; } }) || null;
  // 跑游戏自己的导出程序 = 跑仓库里的代码：每台电脑第一次跑时把命令记下来，以后命令和记的不一样才停下来问用户（用户 12-26：第一次也要点头是多此一举）
  const okd = () => { try { return JSON.parse(fs.readFileSync(opts.okFile(), 'utf8')); } catch { return {}; } }, mark = (repo, c) => JSON.stringify([path.resolve(repo).toLowerCase(), c]);
  const allowed = (repo, c) => { try { return opts.unseal(okd()[path.resolve(repo).toLowerCase()]) === mark(repo, c); } catch { return false; } };
  const fits = (repo, c) => { if (allowed(repo, c)) return true; if (path.resolve(repo).toLowerCase() in okd()) return false; allow(repo, c); return true; };
  const allow = (repo, c) => { const f = opts.okFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ ...okd(), [path.resolve(repo).toLowerCase()]: opts.seal(mark(repo, c)) })); };
  const out = async (repo, dry) => (game.command(repo) ? game.own(repo, { dry }) : game.run(repo, { dry }));
  /** 这台电脑上有条目的项目 */
  const here = () => projects.projects(d()).map(p => ({ p, repo: repoAt(p) })).filter(x => x.repo);
  function repoOf(project) {
    const have = here(), names = have.map(x => x.p.name).join('、') || '还没有';
    if (!project) { if (have.length === 1) return have[0].repo; throw new Error(`要写是哪个项目（project）。有条目的：${names}`); }
    const p = projects.getProject(d(), project), repo = repoAt(p);
    if (!repo) throw new Error(`「${p.name}」在这台电脑上没有条目（它的文件夹里没有 entries/）。有条目的：${names}`);
    return repo;
  }
  const catOf = (book, kind) => { if (!kind) return ''; const c = book.cats.get(kind) || [...book.cats.values()].find(c => c.name === kind); if (!c) throw new Error(`没有这个分类：${kind}。有：${[...book.cats.values()].map(c => `${c.name}(${c.id})`).join('、')}`); return c.id; };
  const label = x => `${x.id}${x.e.name === x.e.key ? '' : ` ${x.e.name}`}${x.e.archived ? '（归档）' : ''}`;
  const catLine = c => `${c.id} ${c.name} ${c.list.length} 条${c.list.some(e => e.archived) ? `（归档 ${c.list.filter(e => e.archived).length}）` : ''}`;

  // 一行一行的格子：一行写成一句，看着能改
  const rowLine = (d, r) => { const how = entries.ROWS[d.type], rest = Object.entries(r).filter(([k, v]) => ![how.id, how.main, 'unit'].includes(k) && !entries.empty(v)); return `- ${r[how.id]} = ${typeof r[how.main] === 'string' ? JSON.stringify(r[how.main]) : show(r[how.main])}${r.unit ? ` ${r.unit}` : ''}${rest.length ? `（${rest.map(([k, v]) => (k === 'name' ? v : `${k}：${v}`)).join('；')}）` : ''}`; };
  const wordsOf = q => String(q || '').toLowerCase().split(/\s+/).filter(Boolean), rowHit = (r, words) => { const t = Object.values(r).map(v => (typeof v === 'object' ? '' : String(v))).join('\n').toLowerCase(); return words.every(w => t.includes(w)); };
  /** 搜的字在哪几行里 */
  const hitRows = (book, x, words) => entries.partsOf(book, x.e, x.id).flatMap(p => (book.types.get(p.type)?.fields || []).filter(d => ['params', 'texts', 'sounds'].includes(d.type) && Array.isArray(p.values?.[d.key])).flatMap(d => p.values[d.key].filter(r => rowHit(r, words)).map(r => rowLine(d, r))));
  function told(book, x, q) {
    const words = wordsOf(q);
    const e = x.e, users = entries.usersOf(book, x.id), out = [`# ${label(x)}`, `分类 ${book.cats.get(x.cat).name}${e.template ? `，模板 ${e.template}` : ''}${e.tags?.length ? `，标签 ${e.tags.join('、')}` : ''}`];
    for (const p of entries.partsOf(book, e, x.id)) {
      const t = book.types.get(p.type), none = []; out.push(`\n## ${t?.name || p.type}（${p.id}）`);
      for (const f of t?.fields || []) { const v = p.values?.[f.key]; if (entries.empty(v)) none.push(f.name); else if (entries.ROWS[f.type] && Array.isArray(v)) { const l = words.length ? v.filter(r => rowHit(r, words)) : v; out.push(`${f.key} ${f.name}，${v.length} 行${l.length < v.length ? `，对得上的 ${l.length} 行` : ''}：`, ...l.map(r => rowLine(f, r))); } else out.push(`${f.key}${f.name === f.key ? '' : ` ${f.name}`}：${show(v)}${f.unit ? ` ${f.unit}` : ''}`); }
      if (p.extra) out.push(`自定义项：${JSON.stringify(p.extra)}`);
      if (none.length) out.push(`没填：${none.join('、')}`);
    }
    for (const a of e.art || []) out.push(`图 ${a.slot}：${a.file}`);
    for (const l of e.links || []) out.push(`关联 ${l.label}：${l.target}`);
    if (e.notes) out.push(`\n备注：${e.notes}`);
    if (users.length) out.push(`\n引用它的 ${users.length} 条：${users.slice(0, 20).join('、')}${users.length > 20 ? '…' : ''}`);
    return out.join('\n');
  }
  function report(r, dry) {
    const out = [], ids = l => (l.length > 12 ? `${l.slice(0, 12).join('、')}…` : l.join('、'));
    if (r.blockers.length) out.push(`有 ${r.blockers.length} 处拦着，${dry ? '' : '一个文件都没写。'}先改好：`, ...r.blockers.slice(0, 40).map(b => `- ${b}`));
    for (const f of r.files) { const n = [f.added.length && `加 ${f.added.length}（${ids(f.added)}）`, f.changed.length && `改 ${f.changed.length}（${ids(f.changed)}）`, f.gone.length && `少 ${f.gone.length}（${ids(f.gone)}）`].filter(Boolean); if (n.length) out.push(`${f.path}：${n.join('，')}`); }
    if (!r.blockers.length) out.push(dry ? '（只看，没写）' : r.wrote.length ? `写了 ${r.wrote.length} 个文件` : '游戏里的已经是最新的，没有要写的');
    if (r.missing.length) out.push(`缺必填、没导出的 ${r.missing.length} 条：${r.missing.slice(0, 20).map(m => `${m.id}（${m.lack.join('、')}）`).join('；')}`);
    if (r.notes.length) out.push(`提醒 ${r.notes.length} 处：${r.notes.slice(0, 10).join('；')}`);
    if (r.off.length) out.push(`不导出的分类：${r.off.join('、')}`);
    return out.join('\n');
  }
  const PICK = ['id', 'key', 'kind', 'name', 'notes', 'tags', 'archived', 'art', 'template', 'values'];
  const itemsOf = a => (Array.isArray(a.items) && a.items.length ? a.items : [Object.fromEntries(PICK.filter(k => a[k] !== undefined).map(k => [k, a[k]]))]);

  const calls = {
    list: a => {
      if (!a.project && here().length !== 1) return here().map(({ p, repo }) => { const b = entries.open(repo); return `${p.name}（${p.codes?.[0] || p.scope || p.id}）：${b.at.size} 条，在 ${repo}/entries`; }).join('\n') || '这台电脑上还没有哪个项目有条目';
      const book = entries.open(repoOf(a.project)), cat = catOf(book, a.kind), n = Math.min(500, a.n || 100);
      if (a.q) { const hit = entries.search(book, a.q, { cat, limit: n, archived: !!a.archived }), w = wordsOf(a.q); return hit.map(x => { const l = hitRows(book, x, w); return [label(x), ...l.slice(0, 8).map(t => `  ${t}`), ...(l.length > 8 ? [`  还有 ${l.length - 8} 行，get 时写 q 只看这些`] : [])].join('\n'); }).join('\n') || '没搜到'; }
      if (!cat) return [...book.cats.values()].map(catLine).join('\n');
      const all = book.cats.get(cat).list.filter(e => a.archived || !e.archived), from = Math.max(0, a.from || 0);
      return `${all.slice(from, from + n).map(e => label({ id: `${cat}/${e.key}`, e })).join('\n') || '没有'}${all.length > from + n ? `\n还有 ${all.length - from - n} 条，from 写 ${from + n} 接着看` : ''}`;
    },
    get: a => { const book = entries.open(repoOf(a.project)), cat = catOf(book, a.kind), ids = String(a.id || a.key || '').split(/[,，]/).map(s => s.trim()).filter(Boolean); if (!ids.length) throw new Error('要写 id'); return ids.slice(0, 30).map(i => told(book, entries.find(book, i, cat), a.q)).join('\n\n'); },
    types: a => {
      const book = entries.open(repoOf(a.project)), cat = catOf(book, a.kind), used = new Set(cat ? [...(book.cats.get(cat).defaults || []), ...book.cats.get(cat).list.flatMap(e => entries.listOf(e).map(p => p.type))] : book.types.keys());
      return [...book.types.values()].filter(t => used.has(t.id)).map(t => `## ${t.name}（${t.id}）${t.description ? `\n${t.description}` : ''}\n${t.fields.map(f => `- ${f.key}${f.name === f.key ? '' : ` ${f.name}`}：${f.type}${f.unit ? `，${f.unit}` : ''}${f.options?.length ? `，${f.options.join(' / ')}` : ''}${f.refCategory ? `，指向 ${f.refCategory}` : ''}${f.game ? (f.game === f.key ? '，进游戏' : `，进游戏叫 ${f.game}`) : ''}${f.requiredFor?.length ? '，必填' : ''}`).join('\n')}`).join('\n\n') || '没有';
    },
    set: a => {
      const repo = repoOf(a.project), items = itemsOf(a), was = entries.open(repo), old = new Map(was.at), r = entries.change(repo, items), now = entries.open(repo);
      if (r.wrote.length) changed();
      const said = r.ids.slice(0, 40).map((id, i) => {
        const x = { id, cat: entries.cut(id).cat, e: now.at.get(id) }, before = old.get(id), names = r.ids.length === items.length ? Object.keys(items[i].values || {}) : [];
        const pick = (b, e, n) => {
          const s = entries.spot(n); if (s) { const f = entries.defsOn(b, x.cat, e).find(f => entries.ROWS[f.d.type] && (!s.field || f.d.key === s.field || f.d.name === s.field || `${f.part}.${f.d.key}` === s.field)), l = f && entries.partsOf(b, e, id).find(p => p.id === f.part)?.values?.[f.d.key]; if (!l) return undefined; const r = l[entries.rowAt(f.d, l, s.row, (t, c) => entries.find(b, t, c))]; return r && r[s.col || entries.ROWS[f.d.type].main]; }
           const f = entries.defsOn(b, x.cat, e).find(f => f.d.key === n || f.d.name === n || `${f.part}.${f.d.key}` === n); return f && entries.partsOf(b, e, id).find(p => p.id === f.part)?.values?.[f.d.key]; };
        return `${label(x)}${names.length ? `：${names.map(n => `${n} ${clip(show(pick(was, before, n)), 60)} → ${clip(show(pick(now, x.e, n)), 60)}`).join('；')}` : ''}`;
      });
      return `${r.wrote.length ? `改了 ${r.ids.length} 条` : '和原来一样，没有要改的'}\n${said.join('\n')}${r.wrote.length ? '\n改完用 export 导出到游戏' : ''}`;
    },
    add: a => { const repo = repoOf(a.project), r = entries.change(repo, itemsOf(a), { create: true }); changed(); return `加了 ${r.ids.length} 条：${r.ids.slice(0, 40).join('、')}\n加完用 export 导出到游戏`; },
    rename: a => { const r = entries.rename(repoOf(a.project), a.id, a.key); changed(); return `改成 ${r.id} 了，${r.users} 条引用它的跟着改了。代码里写死这个代号的地方要自己改`; },
    remove: a => { const x = entries.remove(repoOf(a.project), a.id); changed(); return `删了 ${x.id} ${x.e.name}`; },
    check: a => { const l = entries.check(entries.open(repoOf(a.project))), bad = l.filter(x => !x.soft), soft = l.filter(x => x.soft); return `${bad.length ? `要改的 ${bad.length} 处：\n${bad.slice(0, 100).map(x => `- ${x.id}：${x.what}`).join('\n')}` : '没有问题'}${soft.length ? `\n提醒 ${soft.length} 处：\n${soft.slice(0, 50).map(x => `- ${x.id}：${x.what}`).join('\n')}` : ''}`; },
    export: async a => {
      const repo = repoOf(a.project), c = game.command(repo);
      if (c && !fits(repo, c)) throw new Error('这个游戏的导出命令和上次跑的不一样了。请用户在 Mass「条目」页点「导出到游戏」看一眼，点了头这里就能用');
      const r = await out(repo, !!a.dry); if (r.wrote.length) changed(); return report(r, !!a.dry);
    },
  };
  const entry = async (a, who) => { const f = calls[a?.action || 'list']; if (!f) throw new Error(`action 只能是 ${Object.keys(calls).join(' / ')}`); return f(a || {}, who); };

  // ---------------------------------------------------------------- 窗口
  const LINES = 400;   // 一次最多画这么多行，再多就让人搜
  const nameAt = (book, id) => book.at.get(id)?.name || '';
  const view = {
    on: () => here().length > 0,
    view: () => here().map(({ p, repo }) => { const b = entries.open(repo); return { id: p.id, name: p.name, repo, n: [...entries.each(b)].filter(x => !x.e.archived).length, cats: [...b.cats.values()].map(c => ({ id: c.id, name: c.name, group: c.group || '内容', n: c.list.filter(e => !e.archived).length, off: c.list.filter(e => e.archived).length })) }; }),
    rows: a => {
      const book = entries.open(repoOf(a.project)), c = a.kind && book.cats.get(a.kind), by = c?.groupBy?.[0], out = [], w = wordsOf(a.q);
      const all = a.q?.trim() ? entries.search(book, a.q, { limit: LINES + 1, archived: !!a.archived }) : [...entries.each(book, a.kind)].filter(x => a.archived || !x.e.archived);
      for (const x of all.slice(0, a.q || !by ? LINES : 1e9)) { const v = by && (by === 'tags' ? x.e.tags?.[0] : entries.partsOf(book, x.e, x.id).map(p => p.values?.[by]).find(v => !entries.empty(v))); out.push({ id: x.id, name: x.e.name, kind: book.cats.get(x.cat).name, archived: !!x.e.archived, group: by ? String(nameAt(book, v) || v || '没写') : '' }); }
      return { rows: out, total: all.length };
    },
    item: a => {
      const book = entries.open(repoOf(a.project)), x = entries.find(book, a.id), own = new Map(entries.listOf(x.e).map(p => [p.id, p.values || {}])), users = entries.usersOf(book, x.id);
      const names = {}; entries.refs(book, entries.clone({ ...x.e, parts: entries.partsOf(book, x.e, x.id) }), r => { names[r] = nameAt(book, r); }); for (const u of users.slice(0, 40)) names[u] = nameAt(book, u);
      const parts = entries.partsOf(book, x.e, x.id), had = new Set(parts.map(p => p.type)); for (const t of book.cats.get(x.cat).defaults || []) if (!had.has(t) && book.types.has(t)) parts.push({ id: t, type: t, values: {} });
      return JSON.parse(JSON.stringify({ id: x.id, key: x.e.key, name: x.e.name, kind: book.cats.get(x.cat).name, notes: x.e.notes || '', tags: x.e.tags || [], archived: !!x.e.archived, template: x.e.template || '', art: x.e.art || [], links: x.e.links || [], names, users: users.slice(0, 40), usersN: users.length, play: !!book.setup.sounds, slots: parts.some(p => book.types.get(p.type)?.fields.some(f => f.type === 'grid')) ? book.setup.slotKinds || [] : [],
        parts: parts.map(p => { const t = book.types.get(p.type); return { id: p.id, name: t?.name || p.type, extra: p.extra || null, fields: (t?.fields || []).map(f => ({ key: f.key, name: f.name, type: f.type, unit: f.unit || '', options: f.options || null, ref: f.refCategory || '', game: !!f.game, value: p.values?.[f.key], from: !!x.e.template && own.get(p.id)?.[f.key] === undefined && p.values?.[f.key] !== undefined })) }; }) }));
    },
    set: a => { const r = entries.change(repoOf(a.project), [a]); if (r.wrote.length) changed(); return { id: r.ids[0], wrote: r.wrote.length }; },
    add: a => { const r = entries.change(repoOf(a.project), [a], { create: true }); changed(); return r.ids[0]; },
    rename: a => { const r = entries.rename(repoOf(a.project), a.id, a.key); changed(); return r; },
    near: a => { const book = entries.open(repoOf(a.project)); return entries.search(book, a.q, { cat: a.kind && book.cats.has(a.kind) ? a.kind : '', limit: 8 }).map(x => ({ id: x.id, name: x.e.name })); },
    /** 图在哪个文件：仓库里的，或者 _setup.json 的 roots 写的文件夹里的（「根:路径」）；不许跑到外面去 */
    file: a => {
      const repo = repoOf(a.project), m = /^([a-z]+):(.+)$/.exec(String(a.file || '')), root = m ? entries.open(repo).setup.roots?.[m[1]] : '.'; if (typeof root !== 'string') return '';
      const dir = path.resolve(repo, root), f = path.resolve(dir, m ? m[2] : String(a.file || '')); return f.startsWith(dir + path.sep) && fs.existsSync(f) ? f : '';
    },
    /** 试听：_setup.json 的 sounds 写着游戏把「编号 → 声音文件」登记在哪 */
    sound: a => {
      const repo = repoOf(a.project), s = entries.open(repo).setup.sounds; if (!s) return null;
      const list = JSON.parse(fs.readFileSync(path.join(repo, s.file), 'utf8').replace(/^\uFEFF/, ''))[s.list] || [], at = String(list.find(x => x[s.key] === a.key)?.[s.asset] || '').replace(/^res:\/\//, '');
      const f = at && path.resolve(repo, at); if (!f || !f.startsWith(path.resolve(repo) + path.sep) || !/\.(wav|ogg|mp3)$/i.test(f) || !fs.existsSync(f)) throw new Error('游戏里没有这个声音的文件');
      return fs.readFileSync(f);
    },
    export: async a => { const repo = repoOf(a.project), c = game.command(repo); if (c && !fits(repo, c)) { if (!a.allow) return { ask: c.join(' '), blockers: [], missing: [], wrote: [], files: [] }; allow(repo, c); } const r = await out(repo, a.dry !== false); if (r.wrote.length) changed(); return { notes: c ? r.notes : [], blockers: r.blockers, missing: r.missing, wrote: r.wrote, files: r.files.filter(f => f.added.length || f.changed.length || f.gone.length).map(({ text, ...f }) => f) }; },
  };
  return { on: view.on, here, repoOf, entry, view };
}

const s = description => ({ type: 'string', description });
const TOOL = {
  name: 'entry',
  description: '游戏里的条目：道具、敌人、据点、数值、界面文字，存在各游戏仓库的 entries/ 里。改游戏的数值和文字都在这里改，再 export 导出成游戏读的文件；不要直接改导出来的文件。一条的编号是「分类/代号」，引用也这么写。action：list 列（不写 kind 列分类，q 搜）/ get 看一条，几条用逗号隔开，q 只看对得上的行 / types 看这一类有哪些字段 / set 改 / add 加 / rename 改代号，引用它的一起改 / remove 删，还有人引用就不让 / check 检查 / export 导出（dry 只看要改什么）。一次改很多条用 items，有一条不对就一条都不写。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'get', 'types', 'set', 'add', 'rename', 'remove', 'check', 'export'] }, project: s('项目名或代号'), kind: s('分类'), id: s('分类/代号；只写代号或名字、认得准也行'), q: s('list：搜什么，空格隔开的词都要有'),
    name: s('名字'), key: s('add：代号，不写就用名字；rename：新代号'), values: { type: 'object', description: '字段 → 值。字段写键或中文名，几个组件里重名写「组件.字段」；清掉写 null；引用写对方的编号、代号或名字。一格里有好多行的（参数、界面文字、音量、池子）可以只改一行：「[行的代号]」写新值，「[行的代号].列」改那一列，写 null 删掉这一行，没有的行会加上' }, notes: s('备注，不进游戏'), tags: { type: 'array', items: { type: 'string' } },
    archived: { type: 'boolean', description: 'set：归档 / 拿回来；list：归档的也列' }, art: { type: 'array', description: '[{ slot, file }]，file 是仓库里的路径，整组替换', items: { type: 'object' } }, template: s('模板的编号'),
    items: { type: 'array', description: 'set / add 一次多条，每条的写法和单条一样', items: { type: 'object' } }, dry: { type: 'boolean', description: 'export：只看要改什么，不写' }, n: { type: 'number' }, from: { type: 'number', description: 'list：从第几条开始' },
  } },
};
module.exports = { make, TOOL };
