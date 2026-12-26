// 更新日志（发行部「更新日志」，12-26 从工作台搬来）。不碰 electron。
//   做完的待办分好类型（新增 / 调整 / 修复 / 内部）、写一句玩家说明，就是草稿；发版 = 把草稿收成一个版本。
//   数据目录/release/logs/<游戏>/<版本>.json   { id 版本, date, lines: [{ kind, texts: { 语言: 文字 }, tasks }], tasks: [收进这一版的待办], createdAt, updatedAt }
//     一行改过中文，原来的中文和译文先放在 was 里，重翻时给模型看；各语言都翻齐了就去掉。
//   传过哪些构建不在这里记，看 release/builds.json（upload.js）。
// 游戏用上传那份名单（upload.json 的 apps）的编号，待办按同一个编号找项目。
const path = require('path');
const folder = require('./folder');
const todos = require('./todos');
const projects = require('./projects');
const upload = require('./upload');
const translate = require('./translate');

const ZH = 'zh-CN', KINDS = todos.KINDS.filter(k => k !== '内部'), PARALLEL = 4, BATCH = 20;
/** 公告的标题和分组名：{v} 换成版本号 */
const HEADS = {
  'zh-CN': ['{v} 更新内容', '新增', '调整', '修复'], 'zh-Hant': ['{v} 更新內容', '新增', '調整', '修復'], en: ['Update {v}', 'New', 'Changes', 'Fixes'],
  ja: ['アップデート {v}', '新要素', '調整', '修正'], ko: ['{v} 업데이트', '추가', '조정', '수정'], ru: ['Обновление {v}', 'Новое', 'Изменения', 'Исправления'],
  'es-ES': ['Actualización {v}', 'Novedades', 'Cambios', 'Correcciones'], 'es-419': ['Actualización {v}', 'Novedades', 'Cambios', 'Correcciones'],
  'pt-BR': ['Atualização {v}', 'Novidades', 'Ajustes', 'Correções'], 'pt-PT': ['Atualização {v}', 'Novidades', 'Ajustes', 'Correções'],
  de: ['Update {v}', 'Neu', 'Änderungen', 'Fehlerbehebungen'], fr: ['Mise à jour {v}', 'Nouveautés', 'Ajustements', 'Corrections'], it: ['Aggiornamento {v}', 'Novità', 'Modifiche', 'Correzioni'],
};

const okApp = id => { if (!/^[\w-]{1,40}$/.test(String(id || ''))) throw new Error('没有这个游戏'); return id; };
const okVersion = v => { v = String(v ?? '').trim(); if (!/^\d[\w.-]{0,29}$/.test(v) || v.endsWith('.')) throw new Error('版本号写成 1.274 这样'); return v; };
const dirOf = (d, app) => path.join(d, 'release', 'logs', okApp(app));
const parse = (text, f) => { const r = JSON.parse(text.replace(/^\uFEFF/, '')); if (!r?.id || `${r.id}.json` !== f || !Array.isArray(r.lines)) throw new Error('不是版本'); return r; };
/** 发过的版本，新的在前 */
const releases = (d, app) => [...folder.open(dirOf(d, app), '.json', parse).values()].map(x => x.value).sort((a, b) => Date.parse(b.createdAt || b.date) - Date.parse(a.createdAt || a.date) || String(b.id).localeCompare(String(a.id), 'en', { numeric: true }));
const put = (d, app, r) => { folder.put(dirOf(d, app), `${r.id}.json`, JSON.stringify(r, null, 1), r); return r; };
const line = (v, n = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 一种语言的 Steam 公告（BBCode）。missing：这门语言还缺几行（缺的先用英文，再没有用中文） */
function announce(r, locale) {
  const words = HEADS[locale] || HEADS.en, out = []; let missing = 0;
  KINDS.forEach((k, i) => {
    const lines = r.lines.filter(l => l.kind === k); if (!lines.length) return;
    out.push(`[h3]${words[i + 1]}[/h3]`, '[list]', ...lines.map(l => { if (!l.texts[locale]) missing++; return `[*]${l.texts[locale] || l.texts.en || l.texts[ZH]}`; }), '[/list]');
  });
  return { title: words[0].replace('{v}', r.id), body: out.join('\n'), missing };
}

/** 从这个版本号往后数，第一个没发过的：最后一段加一，位数不变（1.273 → 1.274） */
function after(version, taken) {
  while (version && taken.has(version)) {
    const m = /^(.*?)(\d+)$/.exec(version); if (!m) return '';
    version = m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0');
  }
  return version || '';
}

/** dataDir()、device()；ask(system, user)：问翻译用的模型；rules(游戏)：翻译的规矩；home(游戏)：数据目录/translate/<游戏>；changed() */
function make({ dataDir, device, ask, rules = () => '', home, changed = () => {} }) {
  const job = { busy: false, app: '', version: '', done: 0, total: 0, text: '' }; let halt = false;
  const d = () => dataDir();
  const projectOf = id => { try { return projects.getProject(d(), id); } catch { return null; } };
  function games() {
    return upload.config(d()).apps.map(a => { const p = projectOf(a.id), dir = a.dirs?.[device()] || ''; return { id: a.id, name: a.name, dir, keys: a.textKeys || '', project: p, pids: p ? [p.id, ...(p.aliases || [])] : [] }; }).filter(g => g.project || releases(d(), g.id).length);
  }
  const game = id => { const g = games().find(x => x.id === id || x.name === id || x.project?.name === id || x.project?.id === id); if (!g) throw new Error(`没有这个游戏。有：${games().map(x => `${x.id}（${x.name}）`).join('、') || '还没有，先在发行部「上传」里加上'}`); return g; };
  const book = g => { try { return g.dir ? translate.book({ id: g.id, dir: g.dir, keys: g.keys }, home(g.id)) : null; } catch { return null; } };
  /** 要写哪几种语言：游戏支持的；这台没有游戏文件夹就照以前的版本 */
  const locales = (g, b = book(g)) => b?.locales || [...new Set(releases(d(), g.id).flatMap(r => r.lines.flatMap(l => Object.keys(l.texts))))].filter(l => l !== ZH);
  const need = (g, v) => { const r = releases(d(), g.id).find(x => x.id === String(v)); if (!r) throw new Error(`没有 ${v} 这一版`); return r; };
  const lacks = (l, langs) => langs.filter(x => !l.texts[x]);

  // ---- 草稿
  /** 做完了、还没进哪一版的待办。收没收进去看版本文件，待办上的 release 只是给人看的 */
  function waiting(g) {
    const had = new Set(releases(d(), g.id).flatMap(r => r.tasks || []));
    return g.pids.flatMap(pid => [...todos.list(d(), pid).filter(w => w.status === 'done'), ...todos.archived(d(), pid)]).filter(w => !w.release && !had.has(w.id) && !(w.was && had.has(w.was))).sort((a, b) => String(a.doneAt).localeCompare(String(b.doneAt)));
  }
  const ready = w => w.kind === '内部' || (w.kind && w.playerNote);
  function draft(g) {
    const all = waiting(g), lines = [];
    for (const k of KINDS) for (const w of all) if (w.kind === k && w.playerNote) {   // 玩家说明一样的几条合成一行
      const same = lines.find(l => l.kind === k && l.texts[ZH] === w.playerNote);
      if (same) same.tasks.push(w.id); else lines.push({ kind: k, texts: { [ZH]: w.playerNote }, tasks: [w.id] });
    }
    return { lines, missing: all.filter(w => !ready(w)).map(w => ({ id: w.id, title: w.title, kind: w.kind || '', group: w.group || '', doneAt: w.doneAt || '' })), internal: all.filter(w => w.kind === '内部').length, all };
  }
  const next = g => after(upload.versionOf(g.dir), new Set(releases(d(), g.id).map(r => r.id)));

  // ---- 发版
  function release(id, version, who = '') {
    const g = game(id), now = new Date(), dr = draft(g), v = okVersion(version || next(g)), current = upload.versionOf(g.dir);
    if (releases(d(), g.id).some(r => r.id === v)) throw new Error(`${v} 已经发过了`);
    if (dr.missing.length) throw new Error(`还有 ${dr.missing.length} 条做完的待办没分类型或没写玩家说明：${dr.missing.slice(0, 5).map(m => m.title).join('、')}${dr.missing.length > 5 ? '……' : ''}`);
    if (!dr.all.length && v !== current) throw new Error(`没有做完还没发的待办${current ? `。游戏现在是 ${current}，没有待办时只能发这个号` : ''}`);
    const pad = n => String(n).padStart(2, '0');
    const r = put(d(), g.id, { id: v, date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, lines: dr.lines, tasks: dr.all.map(w => w.id), ...(who ? { by: who } : {}), createdAt: now.toISOString(), updatedAt: now.toISOString() });
    for (const w of dr.all) todos.update(d(), w.id, x => { x.release = v; });
    changed(); return r;
  }
  /** 发错了：最近一版、还没传过构建的能撤回，待办回到草稿 */
  function undo(id, version) {
    const g = game(id), r = need(g, version);
    if (releases(d(), g.id)[0].id !== r.id) throw new Error('只能撤回最近的一版');
    if (builds(g, r.id).length) throw new Error(`${r.id} 已经传上去过，不能撤回`);
    folder.drop(dirOf(d(), g.id), `${r.id}.json`);
    for (const t of r.tasks || []) if (todos.find(d(), t)?.item.release === r.id) todos.update(d(), t, x => { delete x.release; });
    changed();
  }
  const builds = (g, version) => upload.builds(d()).filter(b => b.app === g.id && b.version === version).sort((a, b) => String(a.at).localeCompare(String(b.at)));

  // ---- 改一行
  const edit = (g, version, fn) => { const r = structuredClone(need(g, version)); fn(r); r.updatedAt = new Date().toISOString(); put(d(), g.id, r); changed(); return r; };
  const at = (r, n) => { const l = r.lines[n]; if (!l) throw new Error(`${r.id} 没有第 ${Number(n) + 1} 行`); return l; };
  const settle = (l, langs) => { if (l.was && !lacks(l, langs).length) delete l.was; };
  /** n 从 0 数，-1 = 加一行。from：打开时这一行的中文，对不上说明别处刚改过。中文换了，译文就要重翻 */
  function set(id, version, { n, kind, text, locale = ZH, from, drop }) {
    const g = game(id), langs = locales(g); n = Number(n);
    if (kind !== undefined && !KINDS.includes(kind)) throw new Error(`类型只能是 ${KINDS.join(' / ')}`);
    return edit(g, version, r => {
      if (n === -1) { if (!line(text)) throw new Error('这一行写点什么'); r.lines.push({ kind: kind || '修复', texts: { [ZH]: line(text) }, tasks: [] }); return; }
      const l = at(r, n); if (from !== undefined && from !== l.texts[ZH]) throw new Error('这一行刚在别处改过，重新打开再改');
      if (drop) { r.lines.splice(n, 1); return; }
      if (kind) l.kind = kind;
      if (text === undefined) return;
      const t = line(text); if (!t) throw new Error('不能空着');
      if (locale !== ZH) { if (!langs.includes(locale)) throw new Error(`游戏没有这种语言：${locale}`); const no = translate.check(l.texts[ZH], t, 'hvz'); if (no) throw new Error(`译文${no}`); l.texts[locale] = t; settle(l, langs); return; }
      if (t === l.texts[ZH]) return;
      if (l.was?.[ZH] === t) { l.texts = l.was; delete l.was; return; }   // 改回去了，译文也回来
      const had = { ...l.was, ...l.texts }; if (l.was) had[ZH] = l.was[ZH];
      l.texts = { [ZH]: t }; if (Object.keys(had).length > 1) l.was = had;
    });
  }
  /** 一次写好几行译文：{ 行（从 0 数）: { 语言: 译文 } }。有一条不对就一条都不写 */
  function fill(id, version, table) {
    const g = game(id), langs = locales(g); let k = 0;
    edit(g, version, r => {
      for (const [n, by] of Object.entries(table || {})) { const l = at(r, Number(n));
        for (const [loc, t] of Object.entries(by)) { if (!langs.includes(loc)) throw new Error(loc === ZH ? '中文用 set 改' : `游戏没有这种语言：${loc}`); const no = translate.check(l.texts[ZH], line(t), 'hvz'); if (no) throw new Error(`第 ${Number(n) + 1} 行的${translate.cnName(loc)}${no}`); l.texts[loc] = line(t); k++; }
        settle(l, langs); }
    });
    return k;
  }

  // ---- 翻译：和游戏文字用同一套问法和检查，翻好直接写进这一版（公告由用户自己贴出去，贴之前都能改）
  async function run(id, version) {
    if (job.busy) throw new Error('已经在翻了');
    const g = game(id), b = book(g), langs = locales(g, b), r = need(g, version);
    const todo = langs.flatMap(l => { const miss = r.lines.filter(x => !x.texts[l]); return Array.from({ length: Math.ceil(miss.length / BATCH) }, (_, k) => [l, miss.slice(k * BATCH, (k + 1) * BATCH)]); });
    if (!todo.length) throw new Error('都翻好了');
    // 以前翻过的几行当例子，语气和叫法跟着走
    const olds = releases(d(), g.id).filter(x => x.id !== r.id).flatMap(x => x.lines).filter(l => langs.every(x => l.texts[x])).slice(0, 3), exKey = i => `log.line.${String(i).padStart(3, '0')}`, zh = { ...b?.zh, ...Object.fromEntries(olds.map((l, i) => [exKey(i), l.texts[ZH]])) };
    halt = false; Object.assign(job, { busy: true, app: g.id, version: r.id, done: 0, total: todo.reduce((n, x) => n + x[1].length, 0), text: '' }); changed();
    let i = 0, bad = 0, why = '';
    const work = async () => {
      while (i < todo.length && !halt) {
        const [loc, lines] = todo[i++], items = lines.map((l, k) => ({ key: `log.line.n${k}`, zh: l.texts[ZH], ...(l.was ? { from: l.was[ZH] } : {}) }));
        const target = { ...b?.cat[loc], ...Object.fromEntries(olds.map((l, k) => [exKey(k), l.texts[loc]])), ...Object.fromEntries(lines.flatMap((l, k) => (l.was?.[loc] ? [[`log.line.n${k}`, l.was[loc]]] : []))) };
        try {
          const got = await translate.batch({ locale: loc, rules: rules(g.id), items, zh, target, kind: 'hvz' }, ask);
          edit(g, r.id, x => items.forEach(p => {   // 每批写一次；这期间中文又改了的那行不写
            const t = got[p.key], l = x.lines.find(y => y.texts[ZH] === p.zh && !y.texts[loc]);
            if (t?.error || !t?.text) { bad++; why ||= t?.error || ''; } else if (l) { l.texts[loc] = line(t.text); settle(l, langs); }
          }));
        } catch (e) { bad += items.length; why = e.message; }
        job.done += items.length; changed();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    Object.assign(job, { busy: false, text: `${halt ? '停下了，' : ''}翻好 ${job.done - bad} 条${bad ? `，${bad} 条没成${why ? `：${why}` : ''}` : ''}` }); changed();
    return { ...job, bad };
  }

  // ---- 窗口
  function view({ app, version } = {}) {
    const all = games(), g = all.find(x => x.id === app) || all.find(x => job.busy && x.id === job.app) || all[0];
    if (!g) return { games: [], app: '', releases: [], locales: [], draft: { lines: [], missing: [], internal: 0 }, job };
    const langs = locales(g), list = releases(d(), g.id), { all: _, ...dr } = draft(g), r = list.find(x => x.id === version);
    return {
      games: all.map(x => [x.id, x.name, draft(x).missing.length]), app: g.id, version: upload.versionOf(g.dir), next: next(g), locales: langs.map(l => [l, translate.cnName(l)]), kinds: KINDS, draft: dr, job: { ...job },
      releases: list.map(x => ({ id: x.id, date: x.date, lines: x.lines.length, tasks: (x.tasks || []).length, lack: x.lines.reduce((n, l) => n + lacks(l, langs).length, 0), sent: builds(g, x.id).length })),
      open: r ? { ...r, builds: builds(g, r.id).map(b => ({ store: b.store, edition: upload.EDITIONS[b.edition] || b.edition, build: b.build, at: b.at })), last: list[0].id === r.id } : null,
    };
  }
  /** 待办上补类型和玩家说明 */
  const label = (ids, a, who) => { for (const id of [].concat(ids)) todos.edit(d(), id, { kind: a.kind, ...(a.kind === '内部' ? {} : { note: a.note }) }, who); changed(); };
  const post = (id, version, locale = ZH) => announce(need(game(id), version), locale);

  // ---- 给 AI 用的
  const said = (r, langs) => `${r.id}（${r.date}，${r.lines.length} 行，${(r.tasks || []).length} 条待办${r.lines.some(l => lacks(l, langs).length) ? `，缺 ${r.lines.reduce((n, l) => n + lacks(l, langs).length, 0)} 条译文` : ''}）`;
  const calls = {
    list(a) {
      const g = game(a.project), langs = locales(g), dr = draft(g), v = upload.versionOf(g.dir), l = releases(d(), g.id), n = Math.min(100, a.n || 8);
      return [`《${g.name}》${v ? `游戏现在是 ${v}，下一版 ${next(g)}` : '这台电脑没有游戏文件夹'}`, `## 还没发的 ${dr.lines.length} 行${dr.internal ? `，另有 ${dr.internal} 条内部不进日志` : ''}`, ...dr.lines.map(x => `- ${x.kind}：${x.texts[ZH]}${x.tasks.length > 1 ? `（${x.tasks.length} 条合并）` : ''}`),
        ...(dr.missing.length ? [`## 缺类型或玩家说明的 ${dr.missing.length} 条（用 todo 的 edit 写 kind 和 note）`, ...dr.missing.map(m => `- ${m.id.slice(0, 8)} ${m.kind ? `[${m.kind}] ` : ''}${m.title}`)] : []), `## 发过的 ${l.length} 版`, ...l.slice(0, n).map(r => `- ${said(r, langs)}`), ...(l.length > n ? [`还有 ${l.length - n} 版，n 写大`] : [])].join('\n');
    },
    get(a) {
      const g = game(a.project), langs = locales(g), r = need(g, a.version || releases(d(), g.id)[0]?.id), b = builds(g, r.id);
      return [said(r, langs), ...(b.length ? [`传过：${b.map(x => `${x.store} ${upload.EDITIONS[x.edition]} ${x.build}`).join('、')}`] : []), ...r.lines.map((l, i) => { const k = lacks(l, langs); return `${i + 1}. ${l.kind}：${l.texts[ZH]}${a.locale && a.locale !== ZH ? `\n   ${l.texts[a.locale] || '（没翻）'}` : ''}${k.length ? `\n   缺：${k.join('、')}` : ''}`; })].join('\n');
    },
    post(a) { const g = game(a.project), r = need(g, a.version || releases(d(), g.id)[0]?.id), langs = a.locale === 'all' ? [ZH, ...locales(g)] : [a.locale || ZH]; return langs.map(l => { const p = announce(r, l); return `${langs.length > 1 ? `## ${l}\n` : ''}${p.title}\n\n${p.body}${p.missing ? `\n（缺 ${p.missing} 行译文，先用英文或中文顶着）` : ''}`; }).join('\n\n'); },
    set(a) { const r = set(a.project, a.version, { n: a.line === undefined ? -1 : Number(a.line) - 1, kind: a.kind, text: a.text, locale: a.locale || ZH, drop: a.drop }); return `存了：${said(r, locales(game(a.project)))}`; },
    texts(a) { if (!a.texts || typeof a.texts !== 'object') throw new Error('texts 写成 { "1": { "en": "…" } }'); const n = fill(a.project, a.version, Object.fromEntries(Object.entries(a.texts).map(([k, v]) => [Number(k) - 1, v]))); return `写了 ${n} 条译文`; },
    async translate(a) { const g = game(a.project), r = await run(g.id, a.version || releases(d(), g.id)[0]?.id); return r.text; },
    release(a, who) { const g = game(a.project), r = release(g.id, a.version, who); return `发好了：${said(r, locales(g))}。接着用 translate 补译文；公告由用户自己贴`; },
  };
  async function act(a = {}, who = '') { const f = Object.hasOwn(calls, a.action || 'list') && calls[a.action || 'list']; if (!f) throw new Error(`action 只能是 ${Object.keys(calls).join(' / ')}`); if (!a.project) throw new Error(`要写是哪个游戏（project）。有：${games().map(g => g.id).join('、')}`); return f(a, who); }
  return { job, view, draft: id => draft(game(id)), release, undo, set, fill, run, stop: () => { halt = true; }, label, post, act, on: () => games().length > 0, count: () => games().reduce((n, g) => n + draft(g).missing.length, 0) };
}

const s = description => ({ type: 'string', description });
const TOOL = {
  name: 'changelog',
  description: '游戏的更新日志：做完的待办写好类型（todo 的 kind）和玩家说明（todo 的 note）就进草稿，发版收成一个版本，再出各语言的 Steam 公告。action：list 草稿、缺什么、发过哪些版 / get 看一版，每行带行号 / post 公告（标题和 BBCode 正文）/ set 改一行、加一行、删一行 / texts 写译文 / translate 用便宜模型把缺的译文补齐 / release 发版（用户说要发版才用；只是记下这一版，不会上传，也不会发公告）。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'get', 'post', 'set', 'texts', 'translate', 'release'] }, project: s('哪个游戏：hvz 这样的代号'), version: s('版本号；get / post / translate 不写 = 最近一版，release 不写 = 游戏现在的版本号'),
    line: { type: 'number', description: 'set：第几行，get 里看；不写 = 加一行' }, kind: s(`set：${KINDS.join(' / ')}`), text: s('set：这一行写什么'), locale: s('语言，zh-CN、en 这样；set 不写 = 改中文（译文会重翻）；post 写 all = 每种一份'), drop: { type: 'boolean', description: 'set：删掉这一行' },
    texts: { type: 'object', description: 'texts：{ "行号": { "en": "译文" } }' }, n: { type: 'number', description: 'list：最多列几版' },
  }, required: ['project'] },
};

module.exports = { make, releases, announce, after, dirOf, put, HEADS, KINDS, TOOL };
