// 谁做哪一行：看 bot 身上的标签（bot.json 的 label，用户随手写的一个词，比如「主笔」）。
// 认得的词对上一行：固定流程（写稿、配图、出图、发版）按它找人，记忆也按这一行带。不认得的词照样能用，只是固定流程不会自动找它。
// 没有岗位表，没有装备栏，也没有办公室（12-27 用户：收掉）。原来的 posts.json 只在搬家时读一次（botshape.js），不再写。
// 免费档的模型不看标签，一律是实习生（interns.js）。
const fs = require('./fsturn');
const path = require('path');
const projects = require('./projects');
const interns = require('./interns');

// 固定的几个项目。gone：以前的办公室，记录留着，不再列出来
const FIXED = [
  { room: 'mass', name: 'Mass', scope: 'mass', title: 'Mass' },
  { room: 'editorial', name: '厂牌', scope: '宣发', title: '厂牌' },
  { room: 'publishing', name: '发行部', scope: null, title: '发行' },
  { room: 'intern', name: '实习生办公室', scope: null, title: '零活' },
  ...['老项目维护', '程序室', '美术室', '策划室', '测试室'].map((name, i) => ({ room: ['legacy', 'code', 'art', 'plan', 'test'][i], name, scope: null, title: name, gone: true })),
];
const DEV = { room: 'dev', title: '项目' };

// 一行：编号、归哪一类、认哪些词（写在前面的先认）、这一行自己的经验在大脑里的范围
const LINES = [
  { id: 'code-lead', room: 'code', words: ['主程'], scope: '程序' },
  { id: 'code-coder', room: 'code', words: ['程序', '开发', '全栈'], scope: '程序' },
  { id: 'editorial-writer', room: 'editorial', words: ['主笔', '写稿', '写手'], scope: '宣发' },
  { id: 'editorial-editor', room: 'editorial', words: ['编辑'], scope: '宣发' },
  { id: 'editorial-video', room: 'editorial', words: ['视频'], scope: '宣发' },
  { id: 'publishing-release', room: 'publishing', words: ['发行'], scope: null },
  { id: 'plan-designer', room: 'plan', words: ['策划'], scope: '策划' },
  { id: 'test-tester', room: 'test', words: ['测试'], scope: '测试' },
  { id: 'art-artist', room: 'art', words: ['美术', '画'], scope: '美术' },
];
const INTERN = { id: 'intern', room: 'intern', scope: null };
const PRO = new Set(['code', 'art', 'plan', 'test']);
/** 手艺活：哪个项目的都接，干活时带上手上那个项目的目录和记忆 */
const isPro = room => PRO.has(room);

/** 标签对上哪一行；对不上是 null */
const lineOf = label => LINES.find(l => l.words.some(w => String(label || '').includes(w))) || null;

const idsOf = p => [p.id, ...(p.aliases || [])];
/** 这个项目是不是固定的那几个：按种子编号或名字认，改了名也还是它 */
function roomOf(p) {
  return FIXED.find(f => idsOf(p).includes(projects.seedId(f.name)) || p.name === f.name) || DEV;
}

/** 启动时：固定的项目缺了就补上（以前的办公室不再建）；实习生那个改叫「零活」 */
function ensure(dataDir) {
  for (const f of FIXED) if (!f.gone && !projects.projects(dataDir).some(p => roomOf(p) === f)) projects.addSeed(dataDir, { name: f.name, dirs: [], scope: f.scope });
  const odd = projects.projects(dataDir).find(p => roomOf(p).room === 'intern' && p.name === '实习生办公室');
  if (odd) projects.retitle(dataDir, odd.id, '零活');
}

/** 这个 bot 做哪一行：{ id, room, name（标签）, scope, project（它的活记在哪个固定项目）, bot }；没标签或认不出是 null。raw 是 bot.json 里的样子 */
function of(dataDir, raw) {
  const line = interns.isFree(raw?.model) ? INTERN : raw?.lead ? null : lineOf(raw?.label);
  if (!line) return null;
  const home = isPro(line.room) ? null : projects.projects(dataDir).find(p => roomOf(p).room === line.room);
  return { id: line.id, room: line.room, scope: line.scope, name: raw.label || '实习生', project: home?.id || '', projectName: home?.name || '', bot: raw.id };
}

/** 认得出做哪一行的：分工（hands.js）在前，再是 bot，先来的在前。停用的不算，流程不会派给它 */
const list = dataDir => fs.memo(`posts|${dataDir}`, () => {
  const root = path.join(dataDir, 'bots');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap(id => { try { return [JSON.parse(fs.readFileSync(path.join(root, id, 'bot.json'), 'utf8'))]; } catch { return []; } })
    .filter(b => !b.paused).sort((a, b) => !!b.hand - !!a.hand || (a.createdAt || '').localeCompare(b.createdAt || '')).map(b => of(dataDir, b)).filter(Boolean);
}).map(p => ({ ...p }));

/** 这个 bot 为什么不接这个项目的活；能接就是空串。只有实习生挑：免费模型会拿内容去训练 */
function refuse(dataDir, bot, projectId) {
  const proj = projectId && projects.projects(dataDir).find(p => idsOf(p).includes(projectId));
  if (interns.isIntern(bot)) return proj && roomOf(proj).room !== 'intern' ? `「${bot.name}」是实习生，用的是免费模型，不接项目的活，只做公开资料的零活：不要带 project 和 work，把要查的东西写清楚就行` : '';
  if (proj && (roomOf(proj).gone || roomOf(proj).room === 'intern')) return `「${proj.name}」不是项目，写明这件活是哪个项目的`;
  return '';
}

module.exports = { FIXED, LINES, DEV, isPro, lineOf, ensure, list, of, roomOf, refuse };
