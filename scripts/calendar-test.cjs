// 日历：排、改期、时区、用户定的 bot 不能动、发出去自动办完、定时展开、到点提醒。node scripts/calendar-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const cal = require('../src/calendar'), projects = require('../src/projects');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calendar-'));
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const err = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const BJ = 28800, LA = -28800, now = Date.parse('2026-12-22T07:00:00Z');   // 北京 12-22 15:00，洛杉矶 12-21 23:00
const me = { who: '你', offset: BJ, now }, bot = { who: '编辑', offset: BJ, bot: true, now };
const all = (offset = BJ, at = now) => cal.entries(dir, { offset, now: at });

const brand = projects.projects(dir).find(p => p.name === '厂牌'), w = projects.start(dir, brand.id, { title: '短片', by: '你' });
const a = cal.save(dir, { title: '短片', kind: '发布', date: '2026-12-24', time: '20:00', platform: '小红书', work: w.id }, bot).entry;
ok('钟点存绝对时间', a.at === '2026-12-24T12:00:00.000Z', a.at);
ok('挂了事就知道是哪个项目', a.project === brand.id && all()[0].projectName === '厂牌' && all()[0].workTitle === '短片');
ok('换个时区看：日子和钟点都跟着变', all(LA)[0].date === '2026-12-24' && all(LA)[0].time === '04:00', JSON.stringify(all(LA)[0]));
const day = cal.save(dir, { title: '众筹交表', kind: '截止', date: '2026-12-29' }, me).entry;
ok('没钟点的不跟时区走', all(LA).find(e => e.id === day.id).date === '2026-12-29' && !day.at);

ok('只改日期：钟点不变', (r => r.moved && r.entry.at === '2026-12-25T12:00:00.000Z' && r.was.date === '2026-12-24')(cal.save(dir, { id: a.id, date: '2026-12-25' }, bot)));
ok('没真改就不写', !cal.save(dir, { id: a.id, date: '2026-12-25' }, bot).moved);
ok('用户排的：bot 改不了、删不了', /用户/.test(err(() => cal.save(dir, { id: day.id, date: '2026-12-30' }, bot))) && /用户/.test(err(() => cal.remove(dir, day.id, { bot: true }))));
cal.save(dir, { id: a.id, date: '2026-12-26' }, me);
ok('用户挪过的：bot 也不能再动', /用户/.test(err(() => cal.save(dir, { id: a.id, date: '2026-12-24' }, bot))) && all().find(e => e.id === a.id).date === '2026-12-26');
ok('写错的日期、时间、类别不收', [{ date: '2026-02-30' }, { date: '明天' }, { date: '2026-12-24', time: '25:00' }, { date: '2026-12-24', kind: '开会' }].every(x => err(() => cal.save(dir, { title: 'x', ...x }, me))));
ok('没标题、没这条、没这件事都报错', err(() => cal.save(dir, { date: '2026-12-24' }, me)) && err(() => cal.save(dir, { id: 'zz', date: '2026-12-24' }, me)) && err(() => cal.save(dir, { title: 'x', date: '2026-12-24', work: 'zz' }, me)));
ok('换到别的项目：原来那件事不跟着', (e => { const other = projects.projects(dir).find(p => p.name === 'Mass'); const r = cal.save(dir, { id: e.id, project: other.id }, me).entry; return r.project === other.id && r.work === ''; })(cal.save(dir, { title: '临时', date: '2026-12-27', work: w.id }, me).entry));

const late = Date.parse('2026-12-26T12:01:00Z');
ok('过点没办：标出来，数进顶栏', all(BJ, late).find(e => e.id === a.id).state === 'late' && cal.dueOf(all(BJ, late), '2026-12-26').late === 1);
const told = new Set();
ok('到点提醒一次', cal.ringing(dir, { offset: BJ, now: late, told }).map(e => e.id).join() === a.id && (told.add(`${a.id}@${all().find(e => e.id === a.id).at}`), !cal.ringing(dir, { offset: BJ, now: late, told }).length));
ok('过了两小时才开机：不补弹', !cal.ringing(dir, { offset: BJ, now: late + 3 * 3600e3, told: new Set() }).length);
projects.log(dir, brand.id, w.id, { who: '编辑', kind: '动手', text: '小红书 已发布', ref: { platform: '小红书', url: 'https://x/1' } });
projects.log(dir, brand.id, w.id, { who: '编辑', kind: '动手', text: 'X 已发布', ref: { platform: 'X', url: 'https://x/2' } });
ok('发出去了：自动办完', all(BJ, late).find(e => e.id === a.id).state === 'done');
const today = cal.local(Date.now(), BJ).date, v = cal.view(dir, { from: cal.addDays(today, -3), to: cal.addDays(today, 3), offset: BJ });
ok('没排过的帖子也摆上，排过的不重复', v.posts.length === 1 && v.posts[0].platform === 'X', JSON.stringify(v.posts));
projects.log(dir, brand.id, w.id, { who: '编辑', kind: '动手', text: 'X 短推 已发布', ref: { platform: 'X', url: 'https://x.com/a/status/3' } });
projects.log(dir, brand.id, w.id, { who: '编辑', kind: '动手', text: 'X 已发布', ref: { platform: 'X', url: 'https://x.com/a/article/4' } });
ok('同一个平台发两条：分得清长文和短推', cal.view(dir, { from: cal.addDays(today, -3), to: cal.addDays(today, 3), offset: BJ }).posts.map(p => p.name).sort().join() === 'X,X 短推,X 长文');

const occ = (s, tz = BJ) => cal.occurrences({ createdAt: '2026-12-01T00:00:00Z', ...s }, '2026-12-21', '2026-12-27', { offset: BJ, tz });
ok('定时：每天七次、工作日五次、每周一次、每小时不展开', occ({ every: 'day', at: '09:00' }).length === 7 && occ({ every: 'weekday', at: '09:00' }).length === 5 && occ({ every: 'week', day: 1, at: '09:00' })[0].date === '2026-12-21' && !occ({ every: 'hour', at: '09:00' }).length);
ok('定时按跑它的那台电脑的时区算', (l => l[0].date === '2026-12-22' && l[0].time === '02:00')(occ({ every: 'week', day: 1, at: '10:00' }, LA)));
ok('还没建的时候没有', !occ({ every: 'day', at: '09:00', createdAt: '2027-01-01T00:00:00Z' }).length);

const say = cal.act(dir, { action: 'list', from: '2026-12-20' }, bot);
ok('工具 list：写明时区、哪些是用户定的', say.includes('北京时间') && /众筹交表.*用户定的/.test(say), say);
ok('工具 add / edit / remove', /排上了/.test(cal.act(dir, { action: 'add', title: '交稿', date: '2026-12-23', project: '厂牌' }, bot)) && (id => /改好了.*12-24/.test(cal.act(dir, { action: 'edit', id, date: '2026-12-24' }, bot)) && /删了/.test(cal.act(dir, { action: 'remove', id }, bot)))(cal.read(dir).find(e => e.title === '交稿').id));
ok('外部 agent 替用户办事：能改用户排的', !err(() => cal.act(dir, { action: 'edit', id: day.id, note: '补一句' }, { who: 'Claude Code', offset: BJ, now })));
fs.writeFileSync(path.join(dir, 'calendar.json'), '{坏');
ok('文件坏了：报错，不当成空的盖掉', err(() => cal.save(dir, { title: 'x', date: '2026-12-24' }, me)) && fs.readFileSync(path.join(dir, 'calendar.json'), 'utf8') === '{坏');
fs.rmSync(dir, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed');
process.exitCode = fail ? 1 : 0;
