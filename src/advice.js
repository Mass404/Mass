// 发行策略的建议（发行部，12-23 用户：发行部要展示发行策略的建议）。bot 提，用户点做 / 先放着 / 不做，bot 下次先看用户怎么定的。
// 数据目录/release/advice.json：[{ id, game, title, why, how, cost, risk, links, by, status, reply, work, createdAt, updatedAt, decidedAt }]，同步时按 id 合并。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

const STATUSES = ['等你定', '做', '先放着', '不做'], MOST = 6;   // 等着定的最多 6 条，再多用户看不过来
const LEN = { game: 20, title: 30, why: 120, how: 120, cost: 40, risk: 45 }, NAME = { game: '哪款游戏', title: '建议什么', why: '为什么', how: '怎么做', cost: '花多少时间和钱', risk: '做不成会怎样' };
const file = dir => path.join(dir, 'release', 'advice.json');
const text = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const flat = v => text(v).toLowerCase().replace(/[\s，。、：:《》「」,.]/g, '');

function read(dir) {
  try { const v = JSON.parse(fs.readFileSync(file(dir), 'utf8')); if (Array.isArray(v)) return v; throw new Error('不是清单'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error('建议的文件读不出来，先别改：' + e.message); }
}
function write(dir, list) {
  fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
  fs.writeFileSync(file(dir) + '.tmp', JSON.stringify(list, null, 1));
  fs.renameSync(file(dir) + '.tmp', file(dir));
}
/** 等着定的在前（先提的先看），定过的按定的时间倒着排 */
const sorted = list => [...list].sort((a, b) => (a.status !== '等你定') - (b.status !== '等你定') || (a.status === '等你定' ? a.createdAt.localeCompare(b.createdAt) : String(b.decidedAt).localeCompare(String(a.decidedAt))));

function save(dir, a, { who, now = Date.now() }) {
  const list = read(dir), old = a.id ? list.find(x => x.id === a.id) : null, stamp = new Date(now).toISOString();
  if (a.id && !old) throw new Error('没有这条建议');
  if (old && old.status !== '等你定') throw new Error(`用户已经定了「${old.status}」，不能再改；情况变了就另提一条，写清哪里变了`);
  const x = { id: old?.id || now.toString(36) + crypto.randomBytes(3).toString('hex'), by: old?.by || who, status: '等你定', createdAt: old?.createdAt || stamp, updatedAt: stamp };
  for (const k of Object.keys(LEN)) {
    x[k] = text(a[k] !== undefined ? a[k] : old?.[k]);
    if (!x[k]) throw new Error(`还缺「${NAME[k]}」（${k}）`);
    if (x[k].length > LEN[k]) throw new Error(`「${NAME[k]}」（${k}）最多 ${LEN[k]} 个字，现在 ${x[k].length} 个，说短点`);
  }
  x.links = [].concat(a.links !== undefined ? a.links : old?.links || []).map(text).filter(Boolean);
  if (x.links.length > 3 || x.links.some(l => !/^https?:\/\/\S+$/.test(l))) throw new Error('links 是出处的网址，最多 3 个');
  const same = list.find(y => y.id !== x.id && flat(y.title) === flat(x.title) && flat(y.game) === flat(x.game));
  if (same) throw new Error(`这条提过了（${same.status}${same.reply ? `，用户说：${same.reply}` : ''}）`);
  const open = list.filter(y => y.status === '等你定');
  if (!old && open.length >= MOST) throw new Error(`等用户定的已经有 ${open.length} 条，先别加。新的更值得做，就用 edit 换掉其中一条：\n${open.map(line).join('\n')}`);
  write(dir, old ? list.map(y => (y.id === x.id ? x : y)) : [...list, x]);
  return x;
}
/** 用户定：status 做 / 先放着 / 不做，也能改主意 */
function decide(dir, id, { status, reply, work }, now = Date.now()) {
  const list = read(dir), old = list.find(x => x.id === id), stamp = new Date(now).toISOString();
  if (!old) throw new Error('没有这条建议');
  if (!STATUSES.slice(1).includes(status)) throw new Error('只有：做、先放着、不做');
  const x = { ...old, status, reply: text(reply).slice(0, 60), ...(work ? { work } : {}), decidedAt: stamp, updatedAt: stamp };
  write(dir, list.map(y => (y.id === id ? x : y)));
  return x;
}
function drop(dir, id) {
  const list = read(dir), x = list.find(y => y.id === id);
  if (!x) throw new Error('没有这条建议');
  if (x.status !== '等你定') throw new Error('用户定过的要留着');
  write(dir, list.filter(y => y.id !== id));
  return x;
}

const line = x => `${x.id}  [${x.status}] ${x.game}：${x.title}${x.reply ? `（用户说：${x.reply}）` : ''}`;
function act(dir, a, { who }) {
  const action = a.action || 'list';
  if (action === 'list') { const l = sorted(read(dir)); return l.length ? l.slice(0, 60).map(line).join('\n') : '还没有建议'; }
  if (action === 'get') { const x = read(dir).find(y => y.id === a.id); if (!x) throw new Error('没有这条建议'); return x; }
  if (action === 'add') return `提上去了，等用户定：${line(save(dir, { ...a, id: undefined }, { who }))}`;
  if (action === 'edit') { if (!a.id) throw new Error('edit 要带 id'); return `改好了：${line(save(dir, a, { who }))}`; }
  if (action === 'drop') return `撤掉了：${line(drop(dir, a.id))}`;
  throw new Error('action 只有 list / get / add / edit / drop');
}
/** 做：给这条开一件事时写的话 */
const brief = x => `发行策略的建议，用户点了「做」${x.reply ? `，说：${x.reply}` : ''}\n${x.game}：${x.title}\n为什么：${x.why}\n怎么做：${x.how}\n花费：${x.cost}\n做不成：${x.risk}${x.links.length ? `\n出处：${x.links.join(' ')}` : ''}`;

const str = description => ({ type: 'string', description });
const TOOL = {
  name: 'release_advice',
  description: '发行策略的建议，显示在发行部里等用户定。提之前先 list：看用户定过什么、说过什么，提过的、说了不做的别再提。只提真值得做的，一次最多三条；做不做由用户点，你不能替他定。',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['list', 'get', 'add', 'edit', 'drop'], description: 'edit、drop 只能动还没定的' }, id: str('get / edit / drop：哪一条'), game: str('哪款游戏，或者「厂牌」；最多 20 字'), title: str('一句话：建议做什么，最多 30 字'),
    why: str('为什么，带数据或同类例子；推测的写明「推测」，最多 120 字'), how: str('具体怎么做，第一步是什么，最多 120 字'), cost: str('要花多少时间、多少钱，最多 40 字'), risk: str('做不成会怎样，最多 45 字'), links: { type: 'array', items: { type: 'string' }, description: '出处网址，最多 3 个' },
  } },
};

module.exports = { STATUSES, MOST, TOOL, read, sorted, save, decide, drop, act, brief };
