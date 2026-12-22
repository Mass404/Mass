// 激活码库存（发行部）。数据目录/release/ 下：
//   keys/<批次>.json  一批：哪款游戏、版本、颜色、来源、codes（导入后不改）、marks（哪个码激活了、出了什么内容）
//   gives.json        发出去的记录，一次一条：{ id, game, edition, color, to, codes, at, by, note, returnedAt }
// 「还剩多少」不存，由这两样算出来：两台电脑同时发，同步按 id 合并，两条记录都在；万一发重了能看出来（clashes）。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

const EDITIONS = ['正式版', '试玩版'], COLORS = ['蓝', '黄', '红'], SOURCES = ['自有', '收到'];
const MAX = 10000, ACTIVATE_DAYS = 7, CONTENT_DAYS = 14;
const CODE = /(?<![A-Z0-9-])[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}(?![A-Z0-9-])/g;
const parse = text => [...new Set(String(text || '').toUpperCase().match(CODE) || [])];
const root = dir => path.join(dir, 'release'), keysDir = dir => path.join(root(dir), 'keys'), givesFile = dir => path.join(root(dir), 'gives.json');
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 读坏了不能当成空的：再写回去就全没了 */
function readJson(file, empty) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return empty; throw new Error(`激活码文件读不出来，先别改：${path.basename(file)}（${e.message}）`); }
}
function writeJson(file, v) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(v, null, 1));
  fs.renameSync(file + '.tmp', file);
}
const batchFile = (dir, id) => { if (!/^[a-z0-9]{1,40}$/.test(id)) throw new Error(`没有这一批：${id}`); return path.join(keysDir(dir), id + '.json'); };
function batches(dir) {
  let names;
  try { names = fs.readdirSync(keysDir(dir)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter(n => /^[a-z0-9]+\.json$/.test(n)).map(n => readJson(path.join(keysDir(dir), n), null)).filter(b => b?.id)
    .sort((a, b) => String(a.requestedAt).localeCompare(String(b.requestedAt)) || String(a.createdAt).localeCompare(String(b.createdAt)));
}
const gives = dir => readJson(givesFile(dir), []);
const live = g => !g.returnedAt;

/** 码 → { b 批次, g 发给谁的那条（没发 = 空）, mark, free } */
function table(dir) {
  const map = new Map(), all = batches(dir), log = gives(dir);
  for (const b of all) for (const c of b.codes) map.set(c, { b, g: null, mark: b.marks?.[c] || {}, again: [] });
  for (const g of log) if (live(g)) for (const c of g.codes) { const x = map.get(c); if (!x || g.kept && !g.kept.includes(c)) continue; if (x.g) x.again.push(g); else x.g = g; }
  for (const x of map.values()) x.free = !x.g && !x.mark.activatedAt;
  return { map, all, log };
}
const kindOf = b => [b.game, b.edition, b.color, b.source].join('|');
const nameOf = (all, game) => all.find(b => b.game === game && b.gameName)?.gameName || game;

function date(v, now) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (s === 'today' || s === '今天') return new Date(now).toISOString().slice(0, 10);
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s), t = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!t || t.getUTCMonth() !== +m[2] - 1 || t.getUTCDate() !== +m[3]) throw new Error('日期要写成 2026-12-24 这样');
  return t.toISOString().slice(0, 10);
}
const oneOf = (v, list, what) => { if (!list.includes(v)) throw new Error(`${what}只有：${list.join('、')}`); return v; };

/** 导入一批：库存里已经有的跳过 */
function add(dir, a, now = Date.now()) {
  const found = parse(a.text);
  if (!found.length) throw new Error('没找到激活码（要像 XXXXX-XXXXX-XXXXX）');
  const { map, all } = table(dir), codes = found.filter(c => !map.has(c));
  if (!codes.length) throw new Error(`这 ${found.length} 个都已经在库存里了`);
  const appid = +(/(?:app\/)?(\d{3,})/.exec(String(a.appid || ''))?.[1] || 0);
  const game = text(a.game, 40) || (appid ? `app-${appid}` : ''), gameName = text(a.gameName, 60) || (game ? nameOf(all, game) : '');
  if (!game || !gameName || gameName === game && !all.some(b => b.game === game)) throw new Error('写清是哪款游戏：选一个，或者填游戏名和 Steam 链接');
  const source = oneOf(a.source || '自有', SOURCES, '来源'), stamp = new Date(now).toISOString();
  const b = {
    id: newId(), game, gameName, appid, source, from: source === '收到' ? text(a.from, 60) : '', due: source === '收到' ? date(a.due, now) : '',
    edition: oneOf(a.edition || '正式版', EDITIONS, '版本'), color: a.color ? oneOf(a.color, COLORS, '颜色') : '', purpose: text(a.purpose, 20), note: text(a.note, 200),
    requestedAt: date(a.requestedAt, now) || stamp.slice(0, 10), codes, marks: {}, createdAt: stamp, updatedAt: stamp,
  };
  writeJson(batchFile(dir, b.id), b);
  return { id: b.id, added: codes.length, skipped: found.length - codes.length };
}

/**
 * 发 n 个给 to。side = 这台电脑排第几：第一台从头取，别的从尾巴取，两台同时发也碰不到同一个。
 * 红的只给开发团队；黄的不能卖，成批取要说明是发行前给媒体、测试的（pre）；同一个人发过了要说清再发一次（again）
 */
function give(dir, a, { who = '你', side = 0, now = Date.now() } = {}) {
  const to = text(a.to, 80), n = a.count === undefined || a.count === '' ? 1 : Math.floor(Number(a.count));
  if (!to) throw new Error('先写给谁');
  if (!(n >= 1 && n <= MAX)) throw new Error(`一次 1 到 ${MAX} 个`);
  const { map, all, log } = table(dir), edition = oneOf(a.edition || '正式版', EDITIONS, '版本');
  const game = a.game && (all.find(b => b.game === a.game || b.gameName === a.game)?.game || '');
  if (!game) throw new Error(`写清哪款游戏，库存里有：${[...new Set(all.map(b => b.gameName))].join('、') || '还没有'}`);
  if (a.color) oneOf(a.color, COLORS, '颜色');
  if (a.color === '红') throw new Error('红的（开发者自动授予）只给开发团队用，不能发出去');
  // kind：界面上点的那一种，颜色、来源都要对上；没给（bot 取）就在能发的里面挑
  const mine = all.filter(b => b.game === game && b.edition === edition && b.color !== '红' && (a.kind ? kindOf(b) === a.kind : (!a.color || b.color === a.color) && !(n > 1 && b.source === '收到')));
  const free = b => b.codes.filter(c => map.get(c).free);
  // 没说颜色：先用能随便给的蓝和没标的，黄的留到最后
  const order = [...mine].sort((x, y) => (x.color === '黄') - (y.color === '黄')), pool = order.flatMap(b => (side ? free(b).reverse() : free(b)).map(c => ({ c, b })));
  if (pool.length < n) throw new Error(`《${nameOf(all, game)}》${edition}${a.color ? `${a.color}码` : ''}只剩 ${pool.length} 个，不够 ${n} 个`);
  const pick = pool.slice(0, n), yellow = pick.some(x => x.b.color === '黄');
  if (n > 1 && yellow && !a.pre) throw new Error('要用到黄码。黄码不能卖，只能给媒体、测试、众筹奖励；确认是这种用途再取，或者少取几个');
  const before = log.find(g => live(g) && g.game === game && g.edition === edition && g.to.toLowerCase() === to.toLowerCase());
  if (before && !a.again) throw new Error(`${to} 在 ${String(before.at).slice(0, 10)} 已经拿过 ${before.codes.length} 个《${nameOf(all, game)}》${edition}了。确定要再发，就说明再发一次`);
  const g = {
    id: newId(), game, edition, color: [...new Set(pick.map(x => x.b.color))].filter(Boolean).join('+'), to, codes: pick.map(x => x.c),
    at: new Date(now).toISOString(), by: who, note: text(a.note, 200),
  };
  writeJson(givesFile(dir), [...log, g]);
  return g;
}

/** 整条退回库存：已经激活的留着 */
function back(dir, id, now = Date.now()) {
  const { map, log } = table(dir), g = log.find(x => x.id === id);
  if (!g || !live(g)) throw new Error('没有这条发放记录，或者已经退过了');
  const kept = g.codes.filter(c => map.get(c)?.mark.activatedAt), n = g.codes.length - kept.length;
  if (!n) throw new Error('这些都激活了，退不回来');
  writeJson(givesFile(dir), log.map(x => (x.id !== id ? x : kept.length ? { ...x, kept } : { ...x, returnedAt: new Date(now).toISOString() })));
  return n;
}

/** 标激活 / 内容：没给的不动，给空的清掉 */
function mark(dir, code, { activated, url } = {}, now = Date.now()) {
  const c = parse(code)[0], x = c && table(dir).map.get(c);
  if (!x) throw new Error('库存里没有这个码');
  const m = { ...x.mark };
  if (activated !== undefined) m.activatedAt = date(activated, now);
  if (url !== undefined) {
    m.contentUrl = String(url).trim().slice(0, 500);
    if (m.contentUrl && !/^https?:\/\//.test(m.contentUrl)) throw new Error('内容要给网址');
    m.contentAt = m.contentUrl ? m.contentAt || date('today', now) : '';
    if (m.contentUrl && !m.activatedAt) m.activatedAt = date('today', now);
  }
  for (const k of Object.keys(m)) if (!m[k]) delete m[k];
  writeJson(batchFile(dir, x.b.id), { ...x.b, marks: { ...x.b.marks, [c]: m }, updatedAt: new Date(now).toISOString() });
  return find(dir, c);
}
function find(dir, code) {
  const c = parse(code)[0], { map, all } = table(dir), x = c && map.get(c);
  if (!x) throw new Error('库存里没有这个码');
  return { code: c, game: x.b.game, gameName: nameOf(all, x.b.game), edition: x.b.edition, color: x.b.color, free: x.free, to: x.g?.to || '', at: x.g?.at || '', give: x.g?.id || '', ...x.mark };
}

/** 要跟进的：一个一个发的，7 天没激活、激活 14 天没内容；收到的快截止 */
function due(dir, now = Date.now()) {
  const { map, all, log } = table(dir), days = d => Math.floor((now - Date.parse(d)) / 864e5), out = [];
  for (const g of log) {
    if (!live(g) || g.codes.length !== 1 || g.to === '自己') continue;
    const m = map.get(g.codes[0])?.mark || {}, name = nameOf(all, g.game);
    if (!m.activatedAt && days(g.at) >= ACTIVATE_DAYS) out.push({ give: g.id, days: days(g.at), text: `${g.to} · 《${name}》发出 ${days(g.at)} 天没激活` });
    else if (m.activatedAt && !m.contentUrl && days(m.activatedAt) >= CONTENT_DAYS) out.push({ give: g.id, days: days(m.activatedAt), text: `${g.to} · 《${name}》激活 ${days(m.activatedAt)} 天没内容` });
  }
  for (const b of all) if (b.source === '收到' && b.due && !Object.values(b.marks || {}).some(m => m.contentUrl) && days(b.due) >= -3) out.push({ batch: b.id, days: days(b.due), text: `《${b.gameName}》评测 ${b.due} 截止（${b.from || '开发者'}发的）` });
  return out.sort((a, b) => b.days - a.days);
}

/** 界面和工具看的：没发的码一个都不带 */
function view(dir, now = Date.now()) {
  const { map, all, log } = table(dir);
  const stock = all.map(({ codes, marks, ...b }) => ({ ...b, gameName: nameOf(all, b.game), total: codes.length, left: codes.filter(c => map.get(c).free).length, activated: codes.filter(c => map.get(c).mark.activatedAt).length }));
  // 按种类合计（12-22 用户：不用分批，只看每种各有多少）
  const kinds = new Map();
  for (const b of stock) { const id = kindOf(b), k = kinds.get(id) || { id, game: b.game, gameName: b.gameName, edition: b.edition, color: b.color, source: b.source, total: 0, left: 0 }; k.total += b.total; k.left += b.left; kinds.set(id, k); }
  const out = log.map(g => {
    const ms = g.codes.map(c => map.get(c)?.mark || {});
    return { id: g.id, game: g.game, gameName: nameOf(all, g.game), edition: g.edition, color: g.color, to: g.to, at: g.at, by: g.by, note: g.note, returnedAt: g.returnedAt || '', count: (g.kept || g.codes).length, activated: ms.filter(m => m.activatedAt).length, ...(g.codes.length === 1 ? { code: g.codes[0], ...ms[0] } : {}) };
  }).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const clashes = [...map].filter(([, x]) => x.again.length).map(([code, x]) => ({ code, to: [x.g.to, ...x.again.map(g => g.to)] }));
  return { stock, kinds: [...kinds.values()].sort((a, b) => b.left - a.left), gives: out, due: due(dir, now), clashes, left: stock.reduce((n, b) => n + b.left, 0) };
}
const codesOf = (dir, id) => { const g = gives(dir).find(x => x.id === id); if (!g) throw new Error('没有这条发放记录'); return g.kept || g.codes; };

/** 给 bot 和外部 agent 的工具。一次只能发一个；成批取、导入由用户在发行部里点 */
function act(dir, a, { who, side }) {
  const action = a.action || 'list', one = g => `${g.id}  ${String(g.at).slice(0, 10)}  ${g.to}  《${g.gameName}》${g.edition} ${g.count} 个${g.activated ? `，激活 ${g.activated}` : ''}${g.returnedAt ? '，已退回' : ''}`;
  if (action === 'list') {
    const v = view(dir), q = text(a.to, 80).toLowerCase(), list = v.gives.filter(g => !q || g.to.toLowerCase().includes(q));
    return ['库存：', ...v.kinds.map(b => `《${b.gameName}》${b.edition}${b.color ? ' ' + b.color : ''}：剩 ${b.left} / ${b.total}`), '', q ? `发给「${a.to}」的：` : '最近发出：', ...(list.length ? list.slice(0, 20).map(one) : ['没有']),
      ...(v.due.length ? ['', '要跟进：', ...v.due.slice(0, 20).map(d => d.text)] : []), ...v.clashes.map(c => `发重了：${c.code} 给了 ${c.to.join('、')}，告诉用户`)].join('\n');
  }
  if (action === 'give') {
    if (a.count > 1) throw new Error('你一次只能发一个；成批取请用户在发行部的激活码里点');
    const g = give(dir, { ...a, count: 1 }, { who, side });
    return `${g.codes[0]}\n已记成给了 ${g.to}（记录 ${g.id}）。没发出去就用 back 退回`;
  }
  if (action === 'find') return find(dir, a.code);
  if (action === 'mark') return mark(dir, a.code, { ...(a.activated !== undefined ? { activated: a.activated } : {}), ...(a.url !== undefined ? { url: a.url } : {}) });
  if (action === 'back') return `退回 ${back(dir, a.id)} 个`;
  throw new Error('action 只有 list / give / find / mark / back');
}
const str = description => ({ type: 'string', description });
const TOOL = {
  name: 'steam_keys',
  description: '激活码库存（发行部的，用户也在看）。发码前先 list 看这个人是不是拿过；give 取一个并记成给了谁，取了没发出去要 back 退回；对方激活了、出了内容用 mark 记。发给对方的那条消息由用户点发送。',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['list', 'give', 'find', 'mark', 'back'] }, game: str('give：哪款游戏，写库存里的名字'), edition: { type: 'string', enum: EDITIONS, description: 'give：默认正式版' },
    to: str('give：给谁（对方的名字）；list：只看这个人的'), again: { type: 'boolean', description: 'give：这个人拿过了，用户说要再发一个' }, note: str('give：备注'),
    code: str('find / mark：哪个码'), activated: str('mark：激活日期 2026-12-24，或 today'), url: str('mark：对方做的内容网址'), id: str('back：发放记录编号'),
  } },
};

module.exports = { EDITIONS, COLORS, SOURCES, TOOL, parse, batches, gives, add, give, back, mark, find, due, view, codesOf, act, batchFile, givesFile, writeJson };
