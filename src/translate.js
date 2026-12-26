// 自动翻译游戏文字（发行部「翻译」，12-23 从工作台搬来）。不碰 electron。
// 文字就在游戏文件夹的语言文件里，两种摆法：
//   flat  data/texts/<语言>.json 或 godot/data/texts/<语言>.json，键 → 文字；每条按哪版中文翻的记在 数据目录/translate/<游戏>/sources.json
//   hvz   Scripts/Config/Localization/Texts/text_<语言>.json，按哪版中文翻的记在游戏里的 content_text_sources.json
// 译文先过检查（占位符、标记），不过的带上原因重翻一次；全放进 数据目录/translate/<游戏>/review.json，用户点「写进游戏」才写。
// 规则：data/plugins/translate/rules.md（通用）+ 数据目录/translate/<游戏>/rules.md（这个游戏的）。
const fs = require('fs');
const path = require('path');

const ZH = 'zh-CN', LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/, BATCH = 30, PARALLEL = 4, MAX_GLOSSARY = 80, LOC = 'Scripts/Config/Localization';
const NAMES = { 'zh-Hant': 'Traditional Chinese (Taiwan usage)', en: 'English', ja: 'Japanese', ko: 'Korean', ru: 'Russian', 'es-ES': 'Spanish (Spain)', 'es-419': 'Spanish (Latin America)', 'pt-BR': 'Portuguese (Brazil)', 'pt-PT': 'Portuguese (Portugal)', de: 'German', fr: 'French', it: 'Italian', pl: 'Polish', tr: 'Turkish', uk: 'Ukrainian', th: 'Thai', vi: 'Vietnamese' };
const CN = { 'zh-Hant': '繁体中文', en: '英语', ja: '日语', ko: '韩语', ru: '俄语', 'es-ES': '西班牙语', 'es-419': '拉美西语', 'pt-BR': '巴西葡语', 'pt-PT': '葡萄牙语', de: '德语', fr: '法语', it: '意大利语', pl: '波兰语', tr: '土耳其语', uk: '乌克兰语', th: '泰语', vi: '越南语' };
let zhNames; const cnName = l => { try { return CN[l] || (zhNames ??= new Intl.DisplayNames(['zh-CN'], { type: 'language' })).of(l) || l; } catch { return l; } };
const nameOf = l => (NAMES[l] ? `${NAMES[l]} (${l})` : l);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0), sorted = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => cmp(a, b)));
const flatOut = o => JSON.stringify(o, null, 1).replace(/[\uD800-\uDFFF\u00A0\u00AD\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF\u3000]/g, c => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) + '\n';   // 和原来的写法一字不差，git 里只看得到真改了的行
function read(f, empty = {}) { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code === 'ENOENT') return empty; throw new Error(`读不出来，先别动：${path.basename(f)}`); } }
const texts = f => Object.fromEntries(Object.entries(read(f)).filter(([, v]) => typeof v === 'string'));
function write(f, s) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); }
const all = (s, re) => (String(s).match(re) || []).sort(cmp).join('|');

/** 译文能不能写进游戏：能是 ''，不能给原因 */
function check(zh, t, kind) {
  if (typeof t !== 'string' || !t.trim()) return '是空的';
  if (t.includes('\uFFFD')) return '有乱码';
  if (kind === 'flat') {
    const re = /\{\d+(:[^{}]*)?\}/g, extra = s => (s.replace(re, '').match(/[{}]/g) || []).length;
    if (all(t, re) !== all(zh, re)) return '占位符和中文不一样';
    return extra(t) !== extra(zh) ? '多了或少了花括号' : '';
  }
  if (all(t, /\{[A-Za-z0-9_]+\}/g) !== all(zh, /\{[A-Za-z0-9_]+\}/g)) return '占位符和中文不一样';
  if (all(t, /\{icon:[^{}]+\}/g) !== all(zh, /\{icon:[^{}]+\}/g)) return '按键图标和中文不一样';
  if (all(t, /\[kw=[^\]]+\]/g) !== all(zh, /\[kw=[^\]]+\]/g) || all(t, /\[\/kw\]/g) !== all(zh, /\[\/kw\]/g)) return '关键词标记和中文不一样';
  return all(t, /\[tag\].*?\[\/tag\]/g) !== all(zh, /\[tag\].*?\[\/tag\]/g) ? '标签要照抄中文' : '';
}

/** 一个游戏的文字。g：{ id, dir 游戏文件夹, keys 内容键的正则（hvz 用） }；home：数据目录/translate/<游戏> */
function book(g, home) {
  const flat = ['godot/data/texts', 'data/texts'].map(d => path.join(g.dir || '', d)).find(d => g.dir && fs.existsSync(path.join(d, ZH + '.json')));
  const loc = g.dir && fs.existsSync(path.join(g.dir, LOC, 'Texts', `text_${ZH}.json`)) ? path.join(g.dir, LOC) : '';
  if (!flat && !loc) return null;
  const kind = flat ? 'flat' : 'hvz', file = l => (flat ? path.join(flat, l + '.json') : path.join(loc, 'Texts', `text_${l}.json`)), srcFile = flat ? path.join(home, 'sources.json') : path.join(loc, 'content_text_sources.json');
  const locales = (flat ? fs.readdirSync(flat).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).filter(l => LOCALE.test(l)).sort(cmp) : read(path.join(loc, 'localization_config.json')).supportedLocales || []).filter(l => l !== ZH);
  const zh = texts(file(ZH)), cat = Object.fromEntries(locales.map(l => [l, texts(file(l))]));
  const src = fs.existsSync(srcFile) ? texts(srcFile) : Object.fromEntries(Object.entries(zh).filter(([k]) => locales.some(l => cat[l][k])));   // 第一次接上：现有译文当成按现在的中文翻的
  const re = g.keys ? new RegExp(g.keys) : null, ours = k => kind === 'flat' || k in src || !!re?.test(k);
  const pending = () => Object.entries(zh).filter(([k]) => ours(k)).map(([key, t]) => ({ key, zh: t, from: src[key], locales: locales.filter(l => src[key] !== t || !cat[l][key]) })).filter(p => p.locales.length);
  /** { 键: { 语言: 译文 } }；一条键各语言都齐了才记下它是按现在的中文翻的 */
  function apply(tr) {
    let n = 0; const touched = new Set();
    for (const [k, by] of Object.entries(tr)) {
      if (!(k in zh) || !ours(k)) throw new Error(`中文里没有这条：${k}`);
      for (const [l, t] of Object.entries(by)) { if (!cat[l]) throw new Error(`游戏没有这种语言：${l}`); const no = check(zh[k], t, kind); if (no) throw new Error(`${k} 的${cnName(l)}${no}`); }
    }
    for (const [k, by] of Object.entries(tr)) {
      const stale = src[k] !== zh[k];
      for (const [l, t] of Object.entries(by)) { cat[l][k] = t; touched.add(l); n++; }
      if (locales.every(l => cat[l][k]) && (!stale || locales.every(l => l in by))) src[k] = zh[k];   // 中文改过的，要各语言都重翻了才算新
    }
    for (const l of touched) {
      const raw = read(file(l)), full = { ...raw, ...cat[l] };
      write(file(l), flat ? flatOut(Object.fromEntries([...Object.keys(zh).filter(k => k in full), ...Object.keys(full).filter(k => !(k in zh))].map(k => [k, full[k]]))) : JSON.stringify(full, null, 2) + '\n');
    }
    write(srcFile, flat ? flatOut(sorted(src)) : JSON.stringify(sorted(src), null, 2) + '\n');
    return n;
  }
  return { kind, locales, zh, cat, pending, apply };
}

// ---------------------------------------------------------------- 一批怎么问
/** 文字类型：名字要短，介绍照句子翻，界面文字要放得进按钮 */
function kindOf(key) {
  const b = key.split('@')[0], pad = key.includes('@pad') ? '（手柄版，{icon:…} 是手柄按键图标）' : '', name = b.endsWith('.name');
  if (b.startsWith('log.')) return '更新日志的一行（贴在 Steam 公告里，说清楚改了什么；不用写成界面文字那么短）';
  if (b.startsWith('ui.tip.')) return '商店里的小提示' + pad;
  if (b.startsWith('ui.achievement.')) return (name ? '成就名' : '成就说明') + pad;
  if (/^ui\.(keyword|itemtag|ruleterm)\./.test(b)) return (name ? '关键词名' : '关键词说明') + pad;
  if (/^ui\.(item|player|enemy|ruletale|anomaly)\./.test(b)) return (name ? '名字（物品 / 角色 / 怪，要短）' : '介绍 / 卡面效果说明') + pad;
  return '界面文字（按钮、标题、提示，越短越好）' + pad;
}
function glossary(items, zh, target) {
  const body = items.map(i => i.zh).join('\n'), own = new Set(items.map(i => i.key)), out = {};
  for (const [k, t] of Object.entries(zh).sort((a, b) => b[1].length - a[1].length)) {
    if (Object.keys(out).length >= MAX_GLOSSARY) break;
    if (!k.endsWith('.name') || own.has(k) || (t.length < 2 && !k.startsWith('ui.player.')) || t.includes('{') || out[t] || !body.includes(t) || !target[k]) continue;   // 一个字的只收角色名，别的太容易撞
    out[t] = target[k];
  }
  return out;
}
/** 同类文字已有的译文：每类最多 3 条、一共 15 条，照着它们的语气和叫法 */
function examples(items, zh, target) {
  const fam = k => k.split('@')[0].split('.').slice(0, 2).join('.'), own = new Set(items.map(i => i.key)), out = [];
  for (const f of new Set([...items.map(i => fam(i.key)), 'ui.ruleterm'])) for (const [k, t] of Object.entries(zh).filter(([k, t]) => !own.has(k) && fam(k) === f && t.length >= 4 && target[k]).sort(([a], [b]) => cmp(a, b)).slice(0, 3)) { if (out.length < 15) out.push({ zh: t, translation: target[k] }); }
  return out;
}
const system = (locale, rules) => `You are the localizer of a video game. Translate the Simplified Chinese game texts into ${nameOf(locale)}.
Write natural, concise text a native player would expect in a game UI. Keep the tone of the original.

Hard rules (a text that breaks them is rejected):
- Copy every placeholder in curly braces exactly, e.g. {0}, {n}, {value}, {icon:pad_south}. Never translate, rename, add or drop them.
- [kw=ID]word[/kw] marks a keyword: keep [kw=ID] and [/kw] exactly (ID stays in Chinese), translate only the word between them.
- [tag]name[/tag]: copy the whole thing unchanged, including the Chinese name inside.
- Keep line breaks (\\n) where the original has them. Do not add quotes, notes or explanations.
- Use the glossary translations for names that appear in the glossary.
- "examples" are texts of this game already translated into this language: follow their tone, form of address (for example informal "tu" / "du" if they use it) and terms. Never mix in English words.
- When "old_zh" and "old_translation" are given, the Chinese was edited: update the old translation to match the new Chinese and change as little as possible.

${rules ? 'Project rules (written in Chinese):\n' + rules : ''}

Answer with one JSON object only: {"<key>": "<translation>", ...}, one entry for every key you were given.`;
function answer(s) {
  const a = String(s).indexOf('{'), b = String(s).lastIndexOf('}');
  try { return a < 0 ? {} : Object.fromEntries(Object.entries(JSON.parse(String(s).slice(a, b + 1))).filter(([, v]) => typeof v === 'string')); } catch { return {}; }   // 不是 JSON：这批都算漏了，重翻
}
/** 翻一批：问一次，没过检查的和漏掉的带上原因再问一次 */
async function batch({ locale, rules, items, zh, target, kind }, ask) {
  const out = {}, base = { target_language: nameOf(locale), glossary: glossary(items, zh, target), examples: examples(items, zh, target) };
  let todo = items, why = {};
  for (let n = 0; n < 2 && todo.length; n++) {
    const got = answer(await ask(system(locale, rules), JSON.stringify({ ...base, texts: todo.map(p => ({ key: p.key, type: kindOf(p.key), zh: p.zh, ...(p.from && p.from !== p.zh && target[p.key] ? { old_zh: p.from, old_translation: target[p.key] } : {}), ...(why[p.key] ? { rejected_because: why[p.key] } : {}) })) })));
    why = {};
    for (const p of todo) { const t = got[p.key]?.trim(), no = t === undefined ? '模型漏了这条' : check(p.zh, t, kind); out[p.key] = { text: t, error: no }; if (no) why[p.key] = no; }
    todo = todo.filter(p => why[p.key]);
  }
  return out;
}

/** 通用的规矩，加上这个游戏自己的 */
const rulesOf = (shared, home) => [shared(), (() => { try { return '## 这个游戏自己的规则\n' + fs.readFileSync(path.join(home, 'rules.md'), 'utf8'); } catch { return ''; } })()].map(s => s.trim()).filter(Boolean).join('\n\n');

/** home(游戏)：数据目录/translate/<游戏>；game(编号)：{ id, name, dir, keys }；ask(system, user)：问模型；shared()：通用规则 */
function make({ home, game, ask, shared = () => '', changed = () => {} }) {
  const job = { busy: false, app: '', total: 0, done: 0, bad: 0, text: '' }; let halt = false;
  const reviewFile = id => path.join(home(id), 'review.json');
  const review = id => read(reviewFile(id), { items: [] }).items || [];
  const save = (id, items) => write(reviewFile(id), JSON.stringify({ items: [...items].sort((a, b) => cmp(a.key, b.key)) }, null, 1));
  const open = id => { const b = book(game(id), home(id)); if (!b) throw new Error('这台电脑上没找到这个游戏的语言文件'); return b; };
  /** 还要翻的：审核里按同一版中文翻好的不再翻 */
  const todo = (b, items) => { const had = new Map(items.map(i => [i.key, i])); return b.pending().map(p => { const i = had.get(p.key); return i?.source === p.zh ? { ...p, locales: p.locales.filter(l => !(l in i.texts)) } : p; }).filter(p => p.locales.length); };
  function view(id) {
    const b = book(game(id), home(id)), items = review(id);
    if (!b) return { app: id, found: false, items: [], keys: 0, texts: 0, locales: [] };
    const t = todo(b, items);
    return { app: id, found: true, locales: b.locales.map(l => [l, cnName(l)]), keys: t.length, texts: t.reduce((n, p) => n + p.locales.length, 0), items: items.map(i => ({ ...i, errors: i.errors || {}, old: i.old || {}, stale: b.zh[i.key] !== i.source })) };
  }
  async function run(id, most = 0) {
    if (job.busy) throw new Error('已经在翻了');
    const b = open(id), g = game(id), list = todo(b, review(id)).slice(0, most || undefined);
    if (!list.length) throw new Error('没有要翻的');
    const rules = rulesOf(shared, home(id));
    halt = false; Object.assign(job, { busy: true, app: id, total: list.reduce((n, p) => n + p.locales.length, 0), done: 0, bad: 0, text: '' }); changed();
    const packs = b.locales.flatMap(l => { const its = list.filter(p => p.locales.includes(l)); return Array.from({ length: Math.ceil(its.length / BATCH) }, (_, i) => ({ l, its: its.slice(i * BATCH, i * BATCH + BATCH) })); });
    let next = 0, why = '';
    const work = async () => {
      while (next < packs.length && !halt) {
        const { l, its } = packs[next++];
        try {
          const got = await batch({ locale: l, rules, items: its, zh: b.zh, target: b.cat[l], kind: b.kind }, ask);
          const items = review(id);   // 每批存一次：中途停下，翻好的都在
          for (const p of its) {
            const r = got[p.key]; let i = items.find(x => x.key === p.key);
            if (!i || i.source !== p.zh) { if (i) items.splice(items.indexOf(i), 1); items.push(i = { key: p.key, source: p.zh, texts: {}, errors: {}, old: {}, ...(p.from && p.from !== p.zh ? { oldSource: p.from } : {}) }); }
            i.errors ||= {}; i.old ||= {};
            if (r.text !== undefined) i.texts[l] = r.text;
            if (r.error) { i.errors[l] = r.error; job.bad++; } else delete i.errors[l];
            if (i.oldSource && b.cat[l][p.key]) i.old[l] = b.cat[l][p.key];
            i.at = new Date().toISOString();
          }
          save(id, items);
        } catch (e) { job.bad += its.length; why = `${cnName(l)}有一批没翻成：${e.message}`; }
        job.done += its.length; changed();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    Object.assign(job, { busy: false, text: [halt ? `停下了，翻好的 ${job.done} 条在这里` : `${g.name}翻完 ${job.done} 条`, job.bad && `${job.bad} 条要改`, why].filter(Boolean).join('，') }); changed();
    return { ...job };
  }
  function edit(id, key, locale, t) {
    const b = open(id), items = review(id), i = items.find(x => x.key === key); if (!i) throw new Error('没有这条译文');
    if (!b.locales.includes(locale)) throw new Error('游戏没有这种语言');
    i.texts[locale] = String(t); i.errors ||= {}; const no = check(i.source, i.texts[locale], b.kind); if (no) i.errors[locale] = no; else delete i.errors[locale];
    save(id, items); return no;
  }
  /** 写进游戏。keys 不给就是全部；有错的、中文又改了的留下 */
  function approve(id, keys) {
    if (job.busy) throw new Error('还在翻，等翻完或先停下');
    const b = open(id), items = review(id), pick = items.filter(i => !keys || keys.includes(i.key)), ok = pick.filter(i => !Object.keys(i.errors || {}).length && Object.keys(i.texts).length && b.zh[i.key] === i.source);
    const n = ok.length ? b.apply(Object.fromEntries(ok.map(i => [i.key, i.texts]))) : 0;
    save(id, items.filter(i => !ok.includes(i)));
    return { keys: ok.length, texts: n, kept: pick.length - ok.length };
  }
  const discard = (id, keys) => { const items = review(id); save(id, items.filter(i => !keys.includes(i.key))); };
  return { job, view, run, edit, approve, discard, count: id => review(id).length, stop: () => { halt = true; } };
}

module.exports = { make, book, check, batch, kindOf, glossary, cnName, rulesOf };
