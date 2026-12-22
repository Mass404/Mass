// 联系人和外联记录（发行部）。数据目录/release/contacts.json：[{ id, name, kind, platform, ways, links, status, games, log, note, createdAt, updatedAt }]，同步时按 id 合并。
// 只收公开找得到的联系方式。同一个地址只有一条，发之前先查（check），免得同一家一天收几封。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

const KINDS = ['主播', '视频作者', '媒体', '发行商', '开发者', '其他'], STATUSES = ['没联系', '已发', '已回复', '合作中', '拒绝', '退信'];
const file = dir => path.join(dir, 'release', 'contacts.json');
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const key = v => String(v || '').trim().toLowerCase().replace(/^mailto:/, '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');

function read(dir) {
  try { const v = JSON.parse(fs.readFileSync(file(dir), 'utf8')); if (Array.isArray(v)) return v; throw new Error('不是名单'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error('联系人文件读不出来，先别改：' + e.message); }
}
function write(dir, list) {
  fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
  fs.writeFileSync(file(dir) + '.tmp', JSON.stringify(list, null, 1));
  fs.renameSync(file(dir) + '.tmp', file(dir));
}
const today = now => new Date(now).toISOString().slice(0, 10);
const keysOf = c => [...(c.ways || []).map(w => w.value), ...(c.links || [])].map(key).filter(Boolean);
/** 一格里写多个联系方式：一行一个，「邮箱 a@b.com」「B站 123」；光写地址就自己认 */
function ways(v) {
  if (Array.isArray(v)) return v.map(w => ({ kind: text(w.kind, 20), value: text(w.value, 200) })).filter(w => w.value);
  return String(v || '').split(/[\n，,；;]+/).map(l => l.trim()).filter(Boolean).map(l => {
    const m = /^(\S+?)[\s：:]+(\S.*)$/.exec(l), bare = !m || /^https?$/.test(m[1]);
    return bare ? { kind: /@[\w-]+\./.test(l) ? '邮箱' : /^https?:/.test(l) ? '网址' : '其他', value: text(l, 200) } : { kind: text(m[1], 20), value: text(m[2], 200) };
  });
}

function save(dir, a, now = Date.now()) {
  const list = read(dir), old = a.id ? list.find(c => c.id === a.id) : null, stamp = new Date(now).toISOString();
  if (a.id && !old) throw new Error('没有这个联系人');
  const pick = (k, d) => (a[k] !== undefined ? a[k] : old?.[k] ?? d);
  const c = {
    id: old?.id || newId(), name: text(pick('name', ''), 80), kind: pick('kind', '') || '其他', platform: text(pick('platform', ''), 30), ways: ways(pick('ways', [])),
    links: [].concat(pick('links', [])).map(l => text(l, 300)).filter(Boolean), status: pick('status', '') || '没联系', games: [].concat(pick('games', [])).map(g => text(g, 40)).filter(Boolean),
    log: old?.log || [], note: text(pick('note', ''), 500), createdAt: old?.createdAt || stamp, updatedAt: stamp,
  };
  if (!c.name) throw new Error('要写名字');
  if (!KINDS.includes(c.kind)) throw new Error(`类型只有：${KINDS.join('、')}`);
  if (!STATUSES.includes(c.status)) throw new Error(`状态只有：${STATUSES.join('、')}`);
  const mine = new Set(keysOf(c)), same = list.find(x => x.id !== c.id && keysOf(x).some(k => mine.has(k)));
  if (same) throw new Error(`这个联系方式已经有了：${same.name}（${same.status}）`);
  write(dir, old ? list.map(x => (x.id === c.id ? c : x)) : [...list, c]);
  return c;
}
/** 记一次联系。我发了 → 已发；对方回了 → 已回复；合作中、拒绝不动 */
function log(dir, id, a, now = Date.now()) {
  const list = read(dir), c = list.find(x => x.id === id), t = text(a.text, 500), dir2 = a.dir === '对方' ? '对方' : '我';
  if (!c) throw new Error('没有这个联系人');
  if (!t) throw new Error('写一句联系了什么');
  const day = String(a.date || '').trim() || today(now);
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('日期要写成 2026-12-24 这样');
  const status = dir2 === '我' && c.status === '没联系' ? '已发' : dir2 === '对方' && ['没联系', '已发'].includes(c.status) ? '已回复' : c.status;
  const next = { ...c, status, log: [...c.log, { id: newId(), date: day, dir: dir2, text: t, ...(a.by ? { by: a.by } : {}) }].sort((x, y) => x.date.localeCompare(y.date)), updatedAt: new Date(now).toISOString() };
  write(dir, list.map(x => (x.id === id ? next : x)));
  return next;
}
function remove(dir, id) { const list = read(dir); if (!list.some(c => c.id === id)) throw new Error('没有这个联系人'); write(dir, list.filter(c => c.id !== id)); }
const hit = (c, q) => !q || [c.name, c.platform, c.kind, c.note, ...c.games, ...c.ways.map(w => w.value), ...c.links].join('\n').toLowerCase().includes(q.toLowerCase());
const lastOf = c => c.log.at(-1)?.date || '';
/** 一批地址里哪些已经有了 */
function check(dir, list) {
  const all = read(dir);
  return [...new Set([].concat(list).flatMap(x => String(x).split(/[\s,，;；]+/)).filter(Boolean))].map(v => { const c = all.find(x => keysOf(x).includes(key(v))); return { value: v, contact: c || null }; });
}

const line = c => `${c.id}  ${c.name}  [${c.kind}${c.platform ? ' · ' + c.platform : ''}]  ${c.status}${lastOf(c) ? `，最近 ${lastOf(c)}` : ''}  ${c.ways.map(w => `${w.kind} ${w.value}`).join('；')}`;
function act(dir, a, { who }) {
  const action = a.action || 'list';
  if (action === 'list') {
    const all = read(dir).filter(c => hit(c, text(a.q, 80)) && (!a.status || c.status === a.status)), n = 40, at = Math.max(1, Math.floor(a.page) || 1);
    return `${all.length} 个${all.length > n ? `，第 ${at} 页，共 ${Math.ceil(all.length / n)} 页` : ''}\n${all.slice((at - 1) * n, at * n).map(line).join('\n')}`;
  }
  if (action === 'check') return check(dir, a.addresses || []).map(x => `${x.value}：${x.contact ? `有了，${x.contact.name}，${x.contact.status}${lastOf(x.contact) ? `，最近 ${lastOf(x.contact)}` : ''}` : '没有'}`).join('\n') || '没给地址';
  if (action === 'get') { const c = read(dir).find(x => x.id === a.id); if (!c) throw new Error('没有这个联系人'); return c; }
  const { id, name, kind, platform, status, note } = a, input = { id, name, kind, platform, status, note, ways: a.ways, links: a.links, games: a.games };
  for (const k of Object.keys(input)) if (input[k] === undefined || input[k] === null) delete input[k];
  if (action === 'add') { delete input.id; return `加上了：${line(save(dir, input))}`; }
  if (action === 'edit') { if (!id) throw new Error('edit 要带 id'); return `改好了：${line(save(dir, input))}`; }
  if (action === 'log') return `记上了：${line(log(dir, id, { text: a.text, dir: a.dir, date: a.date, by: who }))}`;
  throw new Error('action 只有 list / check / get / add / edit / log');
}
const str = description => ({ type: 'string', description }), many = description => ({ type: 'array', items: { type: 'string' }, description });
const TOOL = {
  name: 'contacts',
  description: '外联联系人和联系记录（发行部的，用户也在看）。找到人先 check 地址，发过的别再发；用户点了发送之后，每个人用 log 记一条；对方回了也记。只收公开的联系方式。',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['list', 'check', 'get', 'add', 'edit', 'log'] }, q: str('list：搜名字、地址、平台'), page: { type: 'integer', description: 'list：第几页' }, addresses: many('check：要查的邮箱、主页网址'),
    id: str('get / edit / log：哪一个'), name: str('名字'), kind: { type: 'string', enum: KINDS }, platform: str('主要在哪：YouTube、B站……'), ways: str('联系方式，一行一个，如「邮箱 a@b.com」'), links: many('主页网址'),
    status: { type: 'string', enum: STATUSES }, games: many('为哪款游戏联系的'), note: str('备注'), text: str('log：说了什么，一句话'), dir: { type: 'string', enum: ['我', '对方'], description: 'log：谁发的，默认我' }, date: str('log：哪天，默认今天'),
  } },
};

module.exports = { KINDS, STATUSES, TOOL, read, write, save, log, remove, check, ways, key, act, newId };
