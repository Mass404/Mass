// 知识页：按「什么时候用」分家的记忆（设计见工作台页「Mass 记忆结构：按「什么时候用」分家」，12-21 起编辑部试点）。
//   kb/<家>/<名>.md：平台、工具、项目、口味、岗位、资料；kb/收件箱.md 放分不进去的。
//   做某件活的做法和坑写在装备 gear/<id>/GEAR.md 的「## 坑」节里，不另开页。
//   页头 keys：说到这些词就带这页；rooms：这些房间的 bot 每次都带。
//   页里分节（## 规矩 / ## 做法 / ## 坑 / ## 事实 …），一行一条；规矩节只有用户改。
const fs = require('./fsturn');
const path = require('path');

const KINDS = ['平台', '工具', '项目', '口味', '岗位', '资料'];
const INBOX = '收件箱';
const BOT_SECTIONS = ['做法', '坑', '事实'];   // bot 能写的节
const FULL_MAX = 2400;   // 比这长的页只带目录，要细节读文件

const root = d => path.join(d, 'kb');
const inboxFile = d => path.join(root(d), `${INBOX}.md`);
const today = () => new Date().toLocaleDateString('sv').slice(5);   // 12-21

/** 拆页：页头 + 各节（按出现顺序） */
function parse(text) {
  const m = String(text || '').replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {}, body = m ? m[2] : String(text || '');
  if (m) for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  const list = v => String(v || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  return { meta: { ...meta, keys: list(meta.keys), rooms: list(meta.rooms) }, body };
}

function read(file) {
  const text = fs.readFileSync(file, 'utf8');
  const { meta, body } = parse(text);
  const kind = meta.kind || path.basename(path.dirname(file));
  const name = meta.name || path.basename(file, '.md');
  return { file, kind, name, keys: [...new Set([name, ...meta.keys])], project: meta.project || '', rooms: meta.rooms, body: body.trim(), text };
}

/** 所有知识页（不含收件箱） */
function list(d) {
  const out = [];
  for (const k of KINDS) {
    const dir = path.join(root(d), k);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.md')) { try { out.push(read(path.join(dir, f))); } catch { /* 坏页跳过 */ } }
  }
  return out;
}

const has = (text, key) => key.length >= 2 && String(text).toLowerCase().includes(key.toLowerCase());
/** 这段话说到了哪些页（按命中的词数排） */
function match(d, text, pages = list(d)) {
  return pages.map(p => ({ p, n: p.keys.filter(k => has(text, k)).length })).filter(x => x.n).sort((a, b) => b.n - a.n).map(x => x.p);
}
/** 这个房间每次都带的页 */
const forRoom = (d, room, pages = list(d)) => (room ? pages.filter(p => p.rooms.includes(room)) : []);

/** 项目卡：短的全文；长的带上开工要看的几节，其余给路径 */
const CARD = ['代码', '规矩', '上线前另查', '不做'];
function card(p) {
  if (p.body.length <= FULL_MAX) return view(p);
  const parts = p.body.split(/^(?=##\s)/m).filter(s => CARD.includes((/^##\s*(.+)/.exec(s) || [])[1]?.trim()));
  return `${view(p)}\n${parts.join('\n').trim()}`;
}
/** 给 bot 看的一页：短的全文，长的只给节目录和路径 */
function view(p) {
  if (p.body.length <= FULL_MAX) return `### ${p.kind} · ${p.name}（${p.file}）\n${p.body}`;
  const heads = p.body.split(/\r?\n/).filter(l => /^##\s/.test(l)).map(l => l.replace(/^##\s*/, ''));
  return `### ${p.kind} · ${p.name}（${p.file}）\n这页长，没全带；要用先读文件。节：${heads.join('、') || '（无）'}`;
}

// ---------------------------------------------------------------- 写：学到的东西改进它的家里
const bigrams = s => { const t = String(s).replace(/[\s，。、；：:,.;（）()「」"'`*\-—…]/g, '').toLowerCase(); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
function alike(a, b) {
  const x = bigrams(a), y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let n = 0; for (const g of x) if (y.has(g)) n++;
  return n / Math.min(x.size, y.size);   // 一句是另一句的子集也算像
}

/** 在 text 的某节末尾加一行；没有这节就在最后补一节 */
function addLine(text, section, line) {
  const lines = text.replace(/\s+$/, '').split(/\r?\n/);
  const at = lines.findIndex(l => l.trim() === `## ${section}`);
  if (at < 0) return `${lines.join('\n')}\n\n## ${section}\n${line}\n`;
  let end = at + 1;
  while (end < lines.length && !/^##\s/.test(lines[end])) end++;
  while (end > at + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, line);
  return lines.join('\n') + '\n';
}

/** 节里已有的条目（- 开头的行） */
function sectionLines(text, section) {
  const lines = text.split(/\r?\n/), at = lines.findIndex(l => l.trim() === `## ${section}`);
  if (at < 0) return [];
  const out = [];
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) if (/^\s*-\s/.test(lines[i])) out.push(lines[i]);
  return out;
}
const allLines = text => text.split(/\r?\n/).filter(l => /^\s*-\s/.test(l));

/**
 * 记一条。where：装备 id / 装备名 / 页名（可空，空就按词找家，找不到进收件箱）；section：做法 / 坑 / 事实。
 * gear：装备表 [{ id, name, path }]，用来认 where 和按名字找家。返回一句结果。
 */
function note(d, { text, where = '', section = '坑', by = '', said = '' }, gear = []) {
  text = String(text || '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('text 不能空');
  if (text.length > 400) throw new Error('一条太长（超过 400 字）：拆成几条，或者是整套做法的话写进装备步骤（交回里说「装备要改」）');
  section = String(section || '坑').trim();
  // 规矩只记用户亲口说的：said 放用户原话，行尾标「用户原话」，主管体检时核（12-22 用户在聊天里给编辑定开网页的规矩，原来没地方放）
  said = String(said || '').replace(/\s+/g, ' ').trim();
  if (section === '规矩' && !said) throw new Error('规矩只记用户亲口说的：把用户的原话放进 said；不是用户说的就记成做法或坑');
  if (section !== '规矩' && !BOT_SECTIONS.includes(section)) throw new Error(`section 只能是 ${BOT_SECTIONS.join(' / ')} / 规矩`);
  const pages = list(d);
  const w = String(where || '').trim();
  let target = null;
  if (w) {
    const g = gear.find(x => x.id === w || x.name === w);
    if (g) target = { file: g.path, label: `装备「${g.name}」` };
    else {
      const p = pages.find(x => x.name === w) || pages.find(x => x.keys.includes(w));
      if (p) target = { file: p.file, label: `${p.kind}页「${p.name}」` };
      else throw new Error(`没有叫「${w}」的装备或知识页；不确定就别填 where`);
    }
  } else {
    const g = gear.find(x => has(text, x.name));
    const p = match(d, text, pages)[0];
    if (g) target = { file: g.path, label: `装备「${g.name}」` };
    else if (p) target = { file: p.file, label: `${p.kind}页「${p.name}」` };
  }
  const by_ = by ? ` ${by}` : '';
  const line = section === '规矩' ? `- ${text}（${today()} 用户原话：「${said.slice(0, 120)}」）` : `- ${text}（${today()}${by_}）`;
  if (!target) {
    fs.mkdirSync(root(d), { recursive: true });
    const f = inboxFile(d), old = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : `# ${INBOX}\n\n分不进哪个家的先放这里，主管每周分拣。\n\n## 待分拣\n`;
    if (allLines(old).some(l => alike(l, text) >= 0.6)) return '收件箱里已经有这条了，没再加';
    fs.writeFileSync(f, addLine(old, '待分拣', line));
    return '没找到它该进哪一页，先放进收件箱，主管会分拣';
  }
  const old = fs.readFileSync(target.file, 'utf8');
  const same = allLines(old).find(l => alike(l, text) >= 0.6);
  if (same) return `${target.label}里已经有意思一样的一条，没再加：${same.trim().slice(0, 80)}`;
  fs.writeFileSync(target.file, addLine(old, section, line));
  return `记进${target.label}的「${section}」`;
}

module.exports = { KINDS, root, parse, list, match, forRoom, view, card, note, alike, addLine, sectionLines };
