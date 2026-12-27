// node scripts/roommem-test.cjs
// 各项目只看自己的记忆：范围、标签、通用分栏；有标签的 bot 看得到什么；没选范围的项目按名字认，改名不丢。
const fs = require('fs'), os = require('os'), path = require('path');
const brain = require('../src/brain'), projects = require('../src/projects'), posts = require('../src/posts'), M = require('../src/roommem');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-roommem-'));
const add = (title, scope, kind = '经验', tags = [], live = true) => { const e = brain.propose(d, { title, scope, kind, tags, body: `${title}的说明` }, 't'); if (live) brain.setStatus(d, e.id, '现行'); return e.id; };
posts.ensure(d);
const sol = projects.saveProject(d, { name: 'SOL', scope: 'sol' }), bean = projects.saveProject(d, { name: '糖豆人生', scope: null });
const all = projects.projectList(d), of = room => all.find(p => p.room === room).id;
add('太阳系轨道画法', 'sol'); add('太阳系轨道必须按真实数据', 'sol', '规范'); add('丧尸刷新节奏', 'hvz'); add('帧率要写清含义', '通用', '规范');
add('传包之前先核对版本', 'hvz', '经验', ['Steam', '发版']); add('小红书标题别超二十字', 'hvz', '经验', ['小红书']); add('商店主图怎么画', 'workbench', '经验', ['商店', '出图']);
add('周一发长文', '宣发'); add('糖豆要圆', '糖豆人生'); add('没验收的太阳系', 'sol', '经验', [], false);
const titles = (p, kind, q) => M.browse(d, p, { kind, q }).items.map(e => e.title).sort().join('|');
ok('项目只有自己的', titles(sol.id, '经验') === '太阳系轨道画法' && titles(sol.id, '规范') === '太阳系轨道必须按真实数据');
ok('没验收的不显示、数对得上', JSON.stringify(M.browse(d, sol.id).counts) === JSON.stringify({ 规范: 1, 经验: 1, 约定: 0, 通用: 1 }), JSON.stringify(M.browse(d, sol.id).counts));
ok('通用的单独一栏，哪间都有', titles(sol.id, '通用') === '帧率要写清含义' && titles(of('publishing'), '通用') === '帧率要写清含义');
ok('发行部按标签收各游戏的，不收出图的', titles(of('publishing'), '经验') === '传包之前先核对版本', titles(of('publishing'), '经验'));
ok('厂牌：宣发范围加上宣发标签', titles(of('editorial'), '经验') === ['周一发长文', '小红书标题别超二十字'].sort().join('|'));
ok('在项目里搜，只搜自己的', titles(sol.id, '经验', '轨道') === '太阳系轨道画法' && titles(sol.id, '经验', '丧尸') === '');
ok('没选范围的项目按名字认', titles(bean.id, '经验') === '糖豆要圆');
ok('说到新项目的名字也认得', M.scopesIn(d, '糖豆人生的图标').includes('糖豆人生') && !M.scopesIn(d, '画个图标').length);
projects.saveProject(d, { id: bean.id, name: '糖豆大战', scope: null });
ok('改名之后记忆还在', titles(bean.id, '经验') === '糖豆要圆');

add('先写测试再改', '程序');
const coder = posts.of(d, { id: 'b1', model: 'ocgo/x', label: '程序' });
const room = M.forPost(d, { ...coder, at: sol.id }), idle = M.forPost(d, coder), seen = (...s) => brain.list(d).filter(e => e.status === '现行').filter(room.sees(s)).map(e => e.title);
ok('手上做着 SOL：这门手艺的、SOL 的、通用的，没有别的项目的', room.name === 'SOL' && seen().length === 4 && !seen('hvz').includes('丧尸刷新节奏'), seen('hvz').join('|'));
ok('手上没项目：说到哪个项目，那个项目的也看得到', idle.sees(['hvz'])({ scope: 'hvz', tags: [] }) && !idle.sees([])({ scope: 'hvz', tags: [] }) && idle.scope === '程序');
ok('没标签的不限', M.forPost(d, null) === null);
const c1 = add('HvZ 的音效先试听', 'hvz', '约定'), c2 = add('删之前先问', 'mass', '约定'), c3 = add('SOL 不写来源', 'sol', '约定');
const kept = brain.always(d).filter(room.keeps).map(e => e.id);
ok('约定：别的项目专有的不带，大家的照带', !kept.includes(c1) && kept.includes(c2) && kept.includes(c3));
ok('新交的没写范围时归手上的项目', room.scope === 'sol');
fs.rmSync(d, { recursive: true, force: true });
console.log(fail ? `${fail} 项没过` : '全部通过');
process.exit(fail ? 1 : 0);
