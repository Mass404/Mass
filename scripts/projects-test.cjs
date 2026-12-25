// node scripts/projects-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const projects = require('../src/projects.js');
const { mergeJson } = require('../src/sync.js');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'));
const real = fs.mkdtempSync(path.join(os.tmpdir(), 'projdir-'));   // 一个真实存在的项目目录
const missing = path.join(os.tmpdir(), 'projects-test-no-such-dir');   // 另一台电脑上才有的目录

const seeded = projects.projects(dir);
ok('首次种 4 个项目', seeded.map(p => p.name).join() === 'Mass,荒诞日常,桌宠,厂牌');
ok('再读不重种', projects.projects(dir).length === 4 && projects.projects(dir)[0].id === seeded[0].id);

const p = projects.saveProject(dir, { name: '测试项目', dirs: [real, missing], scope: 'hvz' });
ok('建项目', projects.getProject(dir, '测试项目').id === p.id);
let bad = false; try { projects.saveProject(dir, { name: 'x', scope: '乱写' }); } catch { bad = true; }
ok('scope 不认识就拒', bad);
bad = false; try { projects.saveProject(dir, { name: '测试项目' }); } catch { bad = true; }
ok('重名拒', bad);

const lookNow = () => projects.getProject(dir, '测试项目').look;
projects.saveProject(dir, { id: p.id, name: '测试项目', scope: 'hvz', places: {}, look: 'dev2' });
ok('办公室背景存得住', lookNow() === 'dev2');
projects.saveProject(dir, { id: p.id, name: '测试项目', scope: 'hvz', places: {} });
ok('改别的不动背景，目录也还在', lookNow() === 'dev2' && projects.getProject(dir, '测试项目').dirs.includes(real));
projects.saveProject(dir, { id: p.id, name: '测试项目', scope: 'hvz', places: {}, look: '' });
ok('选回自动', lookNow() === undefined);

ok('按工作目录匹配（子目录也算）', projects.match(dir, { dir: path.join(real, 'sub', 'deep') })?.id === p.id);
ok('话里写了目录', projects.match(dir, { text: `去 ${real} 里改` })?.id === p.id);
ok('不存在的目录不参与匹配', projects.match(dir, { dir: path.join(missing, 'a') }) === null);
ok('话里写了项目名', projects.match(dir, { text: '给桌宠加个功能' })?.name === '桌宠');
ok('发帖稿件挂厂牌，不挂游戏名项目', projects.match(dir, { text: '给荒诞日常写一条 x 和小红书的稿' })?.name === '厂牌');
ok('游戏内问题仍挂荒诞日常', projects.match(dir, { text: '荒诞日常的 boss 太难' })?.name === '荒诞日常');
ok('目录命中仍最优先', projects.match(dir, { text: '写一条 x 的稿', dir: path.join(real, 'a') })?.id === p.id);
ok('Mass 要整词，massive 不算', projects.match(dir, { text: 'a massive change' }) === null);
ok('不相干不挂', projects.match(dir, { text: '今天天气不错', dir: os.tmpdir() }) === null);

const w = projects.start(dir, p.id, { title: '加个功能\n细节', by: 'Claude Code' });
ok('开事记提出', w.events.length === 1 && w.events[0].kind === '提出' && w.title === '加个功能');
projects.log(dir, p.id, w.id, { who: 'Claude Code', kind: '派活', text: '写代码', ref: { run: 'r1', bot: '码农' } }, { waiting: '码农' });
projects.log(dir, p.id, w.id, { who: '码农', kind: '交回', text: '做好了', ref: { run: 'r1' }, status: 'done', usage: { input: 10, output: 5, cost: 0.01 } }, { waiting: 'Claude Code' });
let got = projects.find(dir, w.id);
ok('按编号跨项目找', got.project.id === p.id && got.work.events.length === 3);
ok('waiting 更新', got.work.waiting === 'Claude Code');
ok('交回带 status 和 usage', got.work.events[2].status === 'done' && got.work.events[2].usage.cost === 0.01);
let bk = false; try { projects.log(dir, p.id, w.id, { who: 'a', kind: '乱写', text: '' }); } catch { bk = true; }
ok('事件类型不对就拒', bk);
ok('open 计数', projects.projectList(dir).find(x => x.id === p.id).open === 1);
projects.done(dir, p.id, w.id, { who: '你', text: '收了' });
got = projects.find(dir, w.id).work;
ok('done 后状态和 waiting', got.status === 'done' && got.waiting === '' && got.events.at(-1).kind === '完成');
ok('open 计数归零', projects.projectList(dir).find(x => x.id === p.id).open === 0);

// 两台电脑各记各的事件：合并后都在
const base = projects.works(dir, p.id);
const w2 = JSON.parse(JSON.stringify(base)), w3 = JSON.parse(JSON.stringify(base));
const ev = (id, at, who) => ({ id, at, who, kind: '备注', text: who });
w2[0].events.push(ev('e-a', '2099-01-01T10:00:00.000Z', 'A机'));
w3[0].events.push(ev('e-b', '2099-01-01T10:00:01.000Z', 'B机'));
const w4 = [...w3, { id: 'w-new', title: 'B 机新开', status: 'open', createdAt: '2026-12-15T09:00:00.000Z', updatedAt: '2026-12-15T09:00:00.000Z', by: '你', waiting: '', events: [] }];
const merged = mergeJson(base, w2, w4);
const me = merged.find(x => x.id === w.id).events.map(e => e.id);
ok('合并后两边事件都在', me.includes('e-a') && me.includes('e-b') && me.length === base[0].events.length + 2);
ok('合并后新事也在', merged.some(x => x.id === 'w-new'));

// 介入计数：你的 答/返工/动手/纠正/备注 算；提出、完成、别人的不算
const w5 = projects.start(dir, p.id, { title: '数介入', by: '你' });
ok('提出不算介入', projects.interventions(projects.find(dir, w5.id).work) === 0);
for (const kind of ['答', '返工', '动手', '纠正', '备注']) projects.log(dir, p.id, w5.id, { who: '你', kind, text: kind });
ok('五种都算', projects.interventions(projects.find(dir, w5.id).work) === 5);
projects.log(dir, p.id, w5.id, { who: 'Claude Code', kind: '纠正', text: '别人的不算' });
projects.log(dir, p.id, w5.id, { who: '你', kind: '审查', text: '审查不算' });
projects.done(dir, p.id, w5.id, { who: '你' });
const w5got = projects.find(dir, w5.id).work;
ok('别人、审查、完成不算', projects.interventions(w5got) === 5 && projects.summary(w5got).interventions === 5);
const st = projects.interventionStats(dir, '2000-01-01T00:00:00.000Z');
ok('统计：次数和事数', st.count >= 5 && st.works >= 1 && Math.abs(st.perWork - st.count / st.works) < 1e-9);
const stFuture = projects.interventionStats(dir, '2999-01-01T00:00:00.000Z');
ok('统计：时间之后没有就是 0', stFuture.count === 0 && stFuture.works === 0 && stFuture.perWork === 0);

// 改标题
projects.rename(dir, p.id, w5.id, '  新标题\n第二行');
ok('改标题取第一行', projects.find(dir, w5.id).work.title === '新标题');
let rb = false; try { projects.rename(dir, p.id, w5.id, '  '); } catch { rb = true; }
ok('空标题拒绝', rb);

// 自动标题
ok('截到句号前', projects.autoTitle('修好登录页的按钮。然后再看看别的') === '修好登录页的按钮');
ok('截到冒号前', projects.autoTitle('来自X：做点事') === '来自X');
ok('截到括号前', projects.autoTitle('加个功能（细节很多）') === '加个功能');
ok('用户说：取他说的话', projects.autoTitle('用户说：「还有好多官方的节日呢」。上次只记了几个') === '还有好多官方的节日呢' && projects.autoTitle('用户说：') === '用户说');
ok('超长先退到逗号', projects.autoTitle('试跑一次新装备「每天找发行机会」，今天不看星期几，做周五的主题') === '试跑一次新装备「每天找发行机会」，今天不看星期几');
ok('超长按 30 个字截', [...projects.autoTitle('甲'.repeat(50))].length === 30);
ok('取第一行', projects.autoTitle('\n  第一行\n第二行') === '第一行');
ok('开头就是标点不截空', projects.autoTitle('：只有冒号开头') !== '');

// 空闲自动装更新
const { shouldAutoInstall } = require('../src/autoinstall');
const base0 = { ready: '1.2.3', idleSeconds: 700, activeCount: 0, focused: false };
ok('都满足就装', shouldAutoInstall(base0));
ok('没下好不装', !shouldAutoInstall({ ...base0, ready: null }));
ok('空闲不够不装', !shouldAutoInstall({ ...base0, idleSeconds: 599 }));
ok('刚好 10 分钟装', shouldAutoInstall({ ...base0, idleSeconds: 600 }));
ok('有 bot 在跑不装', !shouldAutoInstall({ ...base0, activeCount: 1 }));
ok('窗口有焦点不装', !shouldAutoInstall({ ...base0, focused: true }));
{
  const { blockReason, appendLog } = require('../src/autoinstall');
  const boot = { ...base0, idleSeconds: 30, unseen: true };
  ok('开机后窗口没露面，不等空闲就装', shouldAutoInstall(boot));
  ok('露过面了还是要等空闲', !shouldAutoInstall({ ...boot, unseen: false }));
  ok('开机但有 bot 在跑不装', !shouldAutoInstall({ ...boot, activeCount: 1 }));
  ok('开机但没下好不装', !shouldAutoInstall({ ...boot, ready: null }));
  ok('这版开机时试过就不再直接装', !shouldAutoInstall({ ...boot, triedOnStart: '1.2.3' }));
  ok('试过的是旧版，新版照装', shouldAutoInstall({ ...boot, triedOnStart: '1.2.2' }));
  ok('试过之后空闲够了仍会装', shouldAutoInstall({ ...base0, unseen: true, triedOnStart: '1.2.3' }));
  ok('原因：没下好', blockReason({ ...base0, ready: null }) === '没有下好的新版');
  ok('原因：bot 在跑', blockReason({ ...base0, activeCount: 2 }) === '有 2 个 bot 在跑');
  ok('原因：前台', blockReason({ ...base0, focused: true }).startsWith('主窗口在前台'));
  ok('原因：空闲不够', blockReason({ ...base0, idleSeconds: 30 }) === '空闲 30 秒，不到 600');
  const fs = require('fs');
  const logDir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'mass-autoinstall-'));
  const logFile = require('path').join(logDir, 'autoinstall.log');
  for (let i = 0; i < 230; i++) appendLog(logFile, `第 ${i} 行`);
  const logLines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
  ok('日志只留最近 200 行', logLines.length === 200 && logLines[0].endsWith('第 30 行') && logLines[199].endsWith('第 229 行'));

  // 下好一版以后又出了更新的：只装最新的，少关一次
  const { lastLook, follow, landed } = require('../src/autoinstall'), T = 1e9;
  ok('刚问过：装', lastLook({ askedAt: T - 60e3, checking: false, now: T }) === 'install');
  ok('没问过、问过很久了：先问', lastLook({ checking: false, now: T }) === 'ask' && lastLook({ askedAt: T - 10 * 60e3, checking: false, now: T }) === 'ask');
  ok('正在问：等；卡了五分钟就不等了', lastLook({ askedAt: T - 60e3, checking: true, now: T }) === 'wait' && lastLook({ askedAt: T - 301e3, checking: true, now: T }) === 'install');
  const fake = Object.assign(new (require('events'))(), { asked: 0, got: [], checkForUpdates() { this.asked++; this.emit('checking-for-update'); return Promise.resolve(); }, downloadUpdate() { this.got.push(this.next); return Promise.resolve(); } });
  const up = { ready: null, downloading: null, percent: 0, checking: false, latest: false, error: null }, look = follow(fake, up, () => {});
  const find = v => { fake.next = v; fake.emit('update-available', { version: v }); };
  look(true); find('0.2.9'); ok('有新版：去下，还没好', up.downloading === '0.2.9' && !up.ready && fake.got.join() === '0.2.9');
  look(true); ok('在下的时候不再问', fake.asked === 1);
  fake.emit('update-downloaded', { version: '0.2.9' }); ok('下好了', up.ready === '0.2.9' && !up.downloading);
  look(); ok('下好以后点版本号：不问', fake.asked === 1);
  look(true); find('0.2.9'); ok('定时再问，还是这版：不重下，照样能装', fake.asked === 2 && fake.got.length === 1 && up.ready === '0.2.9' && !up.checking);
  look(true); find('0.3.0'); ok('又出了更新的：旧的不装了，下新的', up.ready === null && up.downloading === '0.3.0' && fake.got.join() === '0.2.9,0.3.0');
  fake.emit('update-downloaded', { version: '0.3.0' }); ok('新的下好：装的是它', up.ready === '0.3.0');
  const say = console.error; console.error = () => {}; look(true); fake.emit('error', new Error('没网')); console.error = say; ok('没网：下好的那版还在', up.ready === '0.3.0' && !up.checking && up.error === '没网');

  // 装完重开说一声：同一版只说一次
  const file = require('path').join(logDir, 'version.json'), log2 = require('path').join(logDir, 'b.log'), see = v => landed({ file, logFile: log2, version: v });
  ok('头一次打开、看不出刚更新过：不说', see('0.3.0') === null); ok('再打开还是这版：不说', see('0.3.0') === null);
  appendLog(log2, '0.3.0 开始装 0.3.1（空闲 613 秒）'); const got = see('0.3.1'); ok('自己装上新版：说是哪版、几点装的', got?.version === '0.3.1' && Date.now() - new Date(got.at) < 60e3, JSON.stringify(got));
  ok('只说一次', see('0.3.1') === null); ok('点了更新装的：也说，几点看不出来', JSON.stringify(see('0.4.0')) === '{"version":"0.4.0","at":""}'); ok('退回旧版：不说', see('0.3.9') === null);
  fs.rmSync(file); appendLog(log2, '0.3.0 开始装 0.4.1（空闲 700 秒）'); ok('这个功能头一次装上：日志里看得出来就说', see('0.4.1')?.version === '0.4.1');
  fs.rmSync(logDir, { recursive: true, force: true });
}

// bot 管事的工具：who 固定是 bot 名字；开事挂运行；ask_bot 带 work 能挂对
{
  const workops = require('../src/workops.js');
  const ops = workops.make(dir);
  let started = null;
  const lead = workops.forBot(ops, '主管', r => { started = r; });
  const r1 = lead.start({ project: '测试项目', title: '主管开的事', who: '冒充者' });
  ok('work_start 的 who 是 bot 名', projects.find(dir, r1.id).work.by === '主管' && projects.find(dir, r1.id).work.events[0].who === '主管');
  ok('work_start 通知挂运行', started && started.id === r1.id && started.project === p.id);
  lead.log({ work: r1.id, kind: '审查', text: '看过了', who: '冒充者' });
  ok('work_log 的 who 是 bot 名', projects.find(dir, r1.id).work.events.at(-1).who === '主管');
  let badKind = false; try { lead.log({ work: r1.id, kind: '乱写', text: 'x' }); } catch { badKind = true; }
  ok('work_log 类型不对拒', badKind);
  ok('ref 能解出 ask_bot 要挂的事', JSON.stringify(lead.ref(r1.id)) === JSON.stringify({ project: p.id, id: r1.id }));
  let noWork = false; try { lead.ref('没有这件事'); } catch { noWork = true; }
  ok('ask_bot 给了不存在的 work 就拒', noWork);
  lead.rename({ work: r1.id, title: '改了名' });
  ok('work_rename', projects.find(dir, r1.id).work.title === '改了名');
  ok('works 不给 project 列全部项目', lead.works({}).some(x => x.id === r1.id && x.project === '测试项目'));
  ok('works 按状态筛', lead.works({ project: '测试项目', status: 'done' }).every(x => x.status === 'done'));
  ok('work 看全貌', lead.work({ id: r1.id }).events.length === 2 && lead.projects().some(x => x.name === '测试项目'));
  lead.done({ work: r1.id, text: '收了', who: '冒充者' });
  const fin = projects.find(dir, r1.id).work;
  ok('work_done 的 who 是 bot 名', fin.status === 'done' && fin.events.at(-1).who === '主管');
  ok('主管的事不算用户介入', projects.interventions(fin) === 0);
}

// 主管同一时间只能有一个
{
  const store = require('../src/store.js');
  const sd = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-'));
  const mk = (name, lead) => store.create(sd, { name, model: 'claude/sonnet', lead });
  const a = mk('甲', true), b = mk('乙', false);
  ok('建主管', store.get(sd, a.id).lead === true && !store.get(sd, b.id).lead);
  store.update(sd, b.id, { name: '乙', model: 'claude/sonnet', lead: true });
  ok('设乙为主管后甲的关了', !store.get(sd, a.id).lead && store.get(sd, b.id).lead === true);
  const c = mk('丙', true);
  ok('新建丙为主管后只剩丙', store.list(sd).filter(x => x.lead).map(x => x.name).join() === '丙' && c.lead === true);
  store.update(sd, c.id, { name: '丙', model: 'claude/sonnet' });
  ok('关掉开关后没有主管', store.list(sd).every(x => !x.lead));
  fs.rmSync(sd, { recursive: true, force: true });
}

// 从工作台导入
{
  const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'wbimp-'));
  const tasks = [
    { id: 'a1', title: '带记录的待办', body: '正文第一段\n\n## 执行记录\n- 11-20 15:50 巡检：查了一遍\n- 11-21 08:05 码农：改好了\n接在后面的一行\n- 11-22 09:00 没有署名的一行', status: '待办', group: '上线', order: 3, kind: '修复', createdAt: '2026-11-19T22:55:18+08:00', updatedAt: '2026-12-06T09:05:15-08:00', project: 'sol' },
    { id: 'a2', title: '没记录', body: '只有正文', status: '进行中', createdAt: '2026-11-25T10:00:00+08:00', updatedAt: '2026-11-25T10:00:00+08:00', project: 'hvz' },
    { id: 'a3', title: '新项目里的', body: '', createdAt: '2026-11-25T10:00:00+08:00', project: 'other' },
  ];
  const dry = projects.importWorkbench(wd, tasks, { dry: true });
  ok('dry 不写', dry.created === 3 && !fs.existsSync(path.join(wd, 'works')));
  const r = projects.importWorkbench(wd, tasks);
  ok('建事数对', r.created === 3 && r.skipped === 0);
  ok('项目自动建', r.projectsCreated === 2 && projects.projects(wd).some(x => x.name === 'SOL' && x.scope === 'sol') && projects.projects(wd).some(x => x.name === 'other'));
  const sol = projects.projects(wd).find(x => x.name === 'SOL');
  const w1 = projects.works(wd, sol.id)[0];
  ok('事字段', w1.title === '带记录的待办' && w1.status === 'open' && w1.by === '你' && w1.source.workbench === 'a1' && w1.group === '上线' && w1.kind === '修复' && w1.createdAt === new Date('2026-11-19T22:55:18+08:00').toISOString());
  ok('提出事件是正文', w1.events[0].kind === '提出' && w1.events[0].text === '正文第一段' && w1.events[0].who === '你');
  const notes = w1.events.slice(1);
  ok('执行记录成备注', notes.length === 3 && notes.every(e => e.kind === '备注') && notes[0].who === '巡检' && notes[0].text === '查了一遍' && notes[1].who === '码农');
  ok('备注时间推出来', new Date(notes[0].at).getMonth() === 10 && new Date(notes[0].at).getDate() === 20 && new Date(notes[0].at).getFullYear() === 2026);
  ok('不规范的行接上一条', notes[1].text === '改好了\n接在后面的一行' && notes[2].who === '工作台');
  const hv = projects.works(wd, projects.projects(wd).find(x => x.name === '荒诞日常').id);
  ok('没记录的只有提出', hv.length === 1 && hv[0].events.length === 1 && !('group' in hv[0]));
  const again = projects.importWorkbench(wd, tasks);
  ok('重复导入跳过', again.created === 0 && again.skipped === 3 && projects.works(wd, sol.id).length === 1);
  fs.rmSync(wd, { recursive: true, force: true });
}

// ---- 稿件 / 互动放行
{
  const workops = require('../src/workops.js');
  const ops = workops.make(dir), bot = workops.forBot(ops, '写手');
  const brand = projects.projects(dir).find(x => x.name === '厂牌');
  fs.mkdirSync(path.join(dir, 'brand'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'brand', 'brand.json'), '{"name":"测试厂牌"}');
  const b = ops.brand();
  ok('brand 读到文件、缺的给空', b.brand.name === '测试厂牌' && JSON.stringify(b.rules) === '{}' && JSON.stringify(b.games) === '{}' && b.guide === '');
  const w = projects.start(dir, brand.id, { title: '稿件', by: '主管' });
  const st0 = ops.pieceStatus({ work: w.id });
  ok('没提交时不放行', st0.approved === false && st0.hash === '' && st0.posted.length === 0);
  const sub1 = bot.log({ work: w.id, kind: '提交', text: 'X：第一版\n小红书：第一版' });
  const hash1 = projects.find(dir, w.id).work.events.find(e => e.id === sub1.id).ref.hash;
  ok('提交记正文哈希', /^[0-9a-f]{16}$/.test(hash1) && ops.pieceStatus({ work: w.id }).hash === hash1);
  ok('备注里的整篇稿子也不截', (bot.log({ work: w.id, kind: '备注', text: '视频旁白（英文）' + '长'.repeat(9000) }), projects.find(dir, w.id).work.events.at(-1).text.length === 9008));
  ok('长正文不截到 2000', (bot.log({ work: w.id, kind: '提交', text: '长'.repeat(5000) }), projects.find(dir, w.id).work.events.at(-1).text.length === 5000));
  bot.log({ work: w.id, kind: '提交', text: 'X：第一版\n小红书：第一版' });
  const approve = answer => projects.log(dir, brand.id, w.id, { who: '你', kind: '答', text: answer, ref: projects.approvalRef(projects.find(dir, w.id).work, answer) });
  approve('要改');
  ok('用户说要改不放行', ops.pieceStatus({ work: w.id }).approved === false);
  approve('通过');
  let st = ops.pieceStatus({ work: w.id });
  ok('用户通过后放行', st.approved === true && st.hash === hash1);
  bot.log({ work: w.id, kind: '提交', text: 'X：第二版' });
  ok('审后再提交变回未放行', ops.pieceStatus({ work: w.id }).approved === false);
  approve('通过');
  ok('通过新版又放行', ops.pieceStatus({ work: w.id }).approved === true);
  approve('搁置');
  ok('通过后又说搁置，放行作废', ops.pieceStatus({ work: w.id }).approved === false);
  // bot 和外部 agent 都不能伪造放行
  const w2 = projects.start(dir, brand.id, { title: '伪造', by: '主管' });
  bot.log({ work: w2.id, kind: '提交', text: '稿' });
  const h2 = ops.pieceStatus({ work: w2.id }).hash;
  bot.log({ work: w2.id, kind: '答', text: '通过', ref: { approved: h2 } });
  ok('bot 记的答不算', ops.pieceStatus({ work: w2.id }).approved === false);
  ops.log({ work: w2.id, who: '你', kind: '答', text: '通过', ref: { approved: h2, approvedAll: [h2] } });
  ok('冒充「你」写 approved 也不算', ops.pieceStatus({ work: w2.id }).approved === false);
  ok('提交的 hash 不能自带', (ops.log({ work: w2.id, who: '写手', kind: '提交', text: '另一稿', ref: { hash: h2 } }), ops.pieceStatus({ work: w2.id }).hash !== h2));
  // 登记手动发出
  bot.log({ work: w.id, kind: '动手', text: 'X 发了', ref: { platform: 'x', url: 'https://x.com/a/1' } });
  ok('posted 记已发平台', ops.pieceStatus({ work: w.id }).posted.join() === 'x');
  // 一批互动：一次全通过，每条放行；改了一条再提交就不放行
  const w3 = projects.start(dir, brand.id, { title: '互动 12-16', by: '主管' });
  for (const [i, t] of ['好看', '同感', '哈哈'].entries()) bot.log({ work: w3.id, kind: '提交', text: t, ref: { platform: 'x', target: 'https://x.com/p/' + i, action: '回复' } });
  let it = ops.pieceStatus({ work: w3.id }).items;
  ok('互动每条各自一项、未放行', it.length === 3 && it.every(x => !x.approved));
  projects.log(dir, brand.id, w3.id, { who: '你', kind: '答', text: '全通过', ref: projects.approvalRef(projects.find(dir, w3.id).work, '全通过') });
  st = ops.pieceStatus({ work: w3.id });
  ok('全通过后每条都放行', st.approved && st.items.every(x => x.approved));
  bot.log({ work: w3.id, kind: '提交', text: '新的一条', ref: { platform: 'x', target: 'https://x.com/p/9', action: '评论' } });
  it = ops.pieceStatus({ work: w3.id }).items;
  ok('后加的互动不放行', it.length === 4 && it.slice(0, 3).every(x => x.approved) && !it[3].approved);
  // 待审原文：ask 时附给用户
  ok('批量：附没放行的一条，带编号', projects.pendingSubmitText(projects.find(dir, w3.id).work).startsWith('1. x · 评论') && projects.pendingSubmitText(projects.find(dir, w3.id).work).includes('新的一条') && !projects.pendingSubmitText(projects.find(dir, w3.id).work).includes('好看'));
  ok('稿件：附最新提交原文', projects.pendingSubmitText(projects.find(dir, w2.id).work) === '另一稿');
  ok('已放行不附', (approve('通过'), projects.pendingSubmitText(projects.find(dir, w.id).work) === ''));
  ok('没提交不附', projects.pendingSubmitText(projects.find(dir, projects.start(dir, brand.id, { title: '空', by: '主管' }).id).work) === '');
  projects.log(dir, brand.id, w3.id, { who: '你', kind: '答', text: '都不要', ref: projects.approvalRef(projects.find(dir, w3.id).work, '都不要') });
  ok('都不要全部不放行', ops.pieceStatus({ work: w3.id }).items.every(x => !x.approved));
}

// 事的总花费 = 所有 run 的用量之和：主管自己、同事、同事再找的同事（嵌套 ask_bot）、被问中断的段，各记一条，不重复
{
  const wu = projects.start(dir, p.id, { title: '算花费', by: '你', text: 'x' });
  const L = (who, kind, usage, ref) => projects.log(dir, p.id, wu.id, { who, kind, text: 't', ref, usage });
  L('主管', '问', { engine: 'claude', input: 100, output: 10, cost: 0 }, { run: 'a' });                 // 主管被打断：token 有，cost 拿不到
  L('主管', '交回', { engine: 'claude', input: 50, output: 5, cost: 0.05 }, { run: 'a' });                // 接着跑，result 里有 cost（只算这一段）
  L('老克', '交回', { engine: 'claude', input: 1000, output: 200, cost: 0.2 }, { run: 'b' });            // 同事
  L('码农', '交回', { engine: 'pi', input: 30, output: 20, cost: 0 }, { run: 'c' });                     // 同事的同事（嵌套）
  projects.log(dir, p.id, wu.id, { who: '主管', kind: '备注', text: '无用量事件不影响' });
  const t = projects.workUsage(projects.find(dir, wu.id).work.events);
  ok('事总用量 = 所有 run 之和（含嵌套、含问）', t.input === 1180 && t.output === 235 && Math.abs(t.cost - 0.25) < 1e-9);
  ok('问事件的 token 保住且不抹掉 cost', projects.find(dir, wu.id).work.events[1].usage.input === 100 && t.cost === 0.25);
  ok('没事件 / 没用量得 0', projects.workUsage([]).input === 0 && projects.workUsage(undefined).cost === 0);
}

// ---- 同名项目（两台各建过一条）只算一个
{
  const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'projdup-'));
  const d1 = fresh(), d2 = fresh();
  projects.projects(d1); projects.projects(d2);
  ok('种子编号按名字固定', projects.projects(d1).map(x => x.id).join() === projects.projects(d2).map(x => x.id).join());
  ok('种子编号各不相同', new Set(projects.projects(d1).map(x => x.id)).size === 4);

  const A = { id: 'zzrandom', name: '桌宠', dirs: ['X:\\a'], scope: 'crawler', createdAt: '2026-11-01T00:00:00.000Z' };
  const B = { id: 'paaaa', name: '桌宠', dirs: ['Y:\\b'], scope: null, createdAt: '2026-12-16T00:00:00.000Z' };
  const C = { id: 'aasame', name: '桌宠', dirs: [], scope: null, createdAt: '2026-11-01T00:00:00.000Z' };
  const O = { id: 'other', name: '别的', dirs: [], scope: null, createdAt: '2026-10-01T00:00:00.000Z' };
  const read = (dd, list) => { fs.writeFileSync(path.join(dd, 'projects.json'), JSON.stringify(list)); return projects.projects(dd).find(x => x.name === '桌宠'); };
  ok('同名只出一条', (read(d1, [A, O, B]), projects.projects(d1).length === 2));
  ok('选建得早的那条，和数组顺序无关', read(d1, [A, B]).id === 'zzrandom' && read(d1, [B, A]).id === 'zzrandom');
  ok('同时建的按编号选，和数组顺序无关', [[A, B, C], [C, B, A], [B, A, C], [B, C, A]].every(l => read(d1, l).id === 'aasame'));
  ok('目录并起来、scope 取有的那条，两种顺序一样', JSON.stringify(read(d1, [A, B])) === JSON.stringify(read(d1, [B, A])) && read(d1, [B, A]).dirs.join() === 'X:\\a,Y:\\b' && read(d1, [B, A]).scope === 'crawler');
  ok('读不改文件，两条都还在', (read(d1, [A, B]), JSON.parse(fs.readFileSync(path.join(d1, 'projects.json'), 'utf8')).length === 2));

  read(d1, [B]);
  const wb = projects.start(d1, 'paaaa', { title: '旧编号名下的事', by: '你' });
  read(d1, [A, B, O]);
  const wa = projects.start(d1, 'zzrandom', { title: '现编号名下的事', by: '你' });
  ok('getProject(旧编号) 给现用那条', projects.getProject(d1, 'paaaa').id === 'zzrandom');
  ok('两个编号都列得出两件事', ['zzrandom', 'paaaa'].every(id => projects.works(d1, id).map(x => x.id).sort().join() === [wa.id, wb.id].sort().join()));
  ok('open 计数含旧编号名下的', projects.projectList(d1).find(x => x.name === '桌宠').open === 2);
  ok('find 找得到旧编号名下的事', projects.find(d1, wb.id).project.id === 'zzrandom');
  const safe = fn => { try { return fn(); } catch { return null; } };   // 出错留给后面的断言报，不中断整份测试
  safe(() => projects.log(d1, 'zzrandom', wb.id, { who: 'a', kind: '备注', text: '用现编号记' }));
  safe(() => projects.log(d1, 'paaaa', wa.id, { who: 'a', kind: '备注', text: '用旧编号记' }));
  const file = id => JSON.parse(fs.readFileSync(path.join(d1, 'works', id + '.json'), 'utf8'));
  ok('log 写回事原来所在的文件，不搬家不复制', file('paaaa').length === 1 && file('paaaa')[0].events.length === 2 && file('zzrandom').length === 1 && file('zzrandom')[0].events.length === 2);
  const wc = projects.start(d1, 'paaaa', { title: '用旧编号新开', by: '你' });
  ok('用旧编号开的新事落在现用编号文件里', file('zzrandom').some(x => x.id === wc.id) && file('paaaa').length === 1);
  safe(() => projects.rename(d1, 'zzrandom', wb.id, '改过名'));
  safe(() => projects.done(d1, 'zzrandom', wb.id, { who: '你' }));
  ok('旧编号名下的事能改名、完成', file('paaaa')[0].title === '改过名' && file('paaaa')[0].status === 'done');
  safe(() => projects.reopen(d1, 'zzrandom', wb.id));
  ok('旧编号名下的事能重开', file('paaaa')[0].status === 'open');

  const imp = projects.importWorkbench(d1, [{ id: 'wb1', title: '导入的', body: '', createdAt: '2026-11-25T10:00:00+08:00', project: 'crawler' }]);
  ok('导入落在现用编号文件里，不把旧编号的事抄过来', imp.created === 1 && file('zzrandom').length === 3 && !file('zzrandom').some(x => x.id === wb.id));
  const f2 = file('paaaa'); f2[0].source = { workbench: 'wb2' };
  fs.writeFileSync(path.join(d1, 'works', 'paaaa.json'), JSON.stringify(f2));
  ok('导入查重看得到旧编号名下的', projects.importWorkbench(d1, [{ id: 'wb2', title: 'x', body: '', project: 'crawler' }]).skipped === 1);

  read(d1, [A, B, O]);
  const saved = safe(() => projects.saveProject(d1, { id: 'zzrandom', name: '桌宠二', dirs: ['Z:\\c'], scope: 'crawler' }));
  ok('改名：同名两条一起改，旧名字不冒出来', saved?.id === 'zzrandom' && projects.projects(d1).map(x => x.name).sort().join() === ['别的', '桌宠二'].sort().join());
  ok('改名后 dirs 就是填的那些', safe(() => projects.getProject(d1, '桌宠二').dirs.join()) === 'Z:\\c');
  ok('改名后旧编号仍指向它', safe(() => projects.getProject(d1, 'paaaa').name) === '桌宠二');
  ok('用旧编号保存也是改这条', safe(() => projects.saveProject(d1, { id: 'paaaa', name: '桌宠二', dirs: [], scope: 'crawler' }).id) === 'zzrandom' && projects.projects(d1).length === 2);
  let clash = false; try { projects.saveProject(d1, { id: 'zzrandom', name: '别的' }); } catch { clash = true; }
  ok('改成别的项目的名字仍然拒', clash);
  read(d1, [A, B, O]);
  safe(() => projects.removeProject(d1, 'zzrandom'));
  ok('删项目：重复那条不会冒出来', projects.projects(d1).map(x => x.name).join() === '别的');
  ok('删项目：事文件都留着', file('paaaa').length === 1 && safe(() => file('zzrandom').length) >= 1);
  read(d1, [A, B]);
  safe(() => projects.removeProject(d1, 'paaaa'));
  ok('用旧编号删也是整个删掉', projects.projects(d1).length === 0);

  const raw = { id: 'w', title: 't', status: 'done', waiting: '你', events: [] };
  ok('summary：done 时 waiting 为空', projects.summary(raw).waiting === '' && projects.summary({ ...raw, status: 'open' }).waiting === '你');
  fs.rmSync(d1, { recursive: true, force: true }); fs.rmSync(d2, { recursive: true, force: true });
}

// ask_bot 派活和「停」（src/delegation.js）。execRun 用假的：只接 begin / prompt / end，会话挂着不返回，直到被 abort
async function delegationTests() {
  const { make } = require('../src/delegation.js');
  const { massTools } = await import('../src/engine/tools.mjs');
  const bots = ['甲', '乙', '丙', '丁'].map(n => ({ id: n, name: n }));
  const [A, B, C, D] = bots;
  const active = new Map(), saved = [], logged = [], execs = [], prompts = [], aborted = [];
  const gates = new Map();   // bot 编号 → 卡住「打开会话」的 promise
  let ctl;
  const execRun = async (bot, run, text) => {
    execs.push(run);
    active.set(bot.id, run.id);
    const entry = ctl.begin(bot, run);
    await gates.get(bot.id);   // 相当于 engine.open
    let finish;
    const session = {
      prompt: () => { prompts.push(bot.name); return new Promise(r => { finish = r; }); },
      abort: async () => { aborted.push(bot.name); finish?.(); },
    };
    try { await ctl.prompt(entry, session, text); }
    finally { ctl.end(entry); active.delete(bot.id); }
    return Object.assign(run, entry.stopped ? { status: 'failed', text: '被停下了' } : { status: 'done', text: 'ok' });
  };
  ctl = make({
    store: { list: () => bots, saveRun: (bot, run) => saved.push(run.id) }, dataDir: () => '', active, needRun: () => {}, execRun,
    workRef: id => ({ project: 'p', id }), logWork: (...a) => logged.push(a), firstLineOf: t => t, usageLine: () => '',
  });
  const tick = () => new Promise(r => setTimeout(r, 10));
  const call = (from, to, by, depth = 0, task = '干活') => ctl.delegate(from, to.name, task, depth, by).then(t => t, e => e.message);
  const entryOf = bot => ctl.running.get(active.get(bot.id));

  // (b) 空 task
  const parent = ctl.begin(A, { id: 'parent', work: { project: 'p', id: 'w' } });
  for (const [label, task] of [['undefined', undefined], ['null', null], ['空串', ''], ['纯空白', ' \n\t '], ['数字', 123], ['对象', { text: 'x' }]]) {
    const msg = await ctl.delegate(A, '乙', task, 0, parent, 'w').then(() => '没报错', e => e.message);
    ok(`ask_bot task ${label}：报「task 不能空」`, msg === 'task 不能空');
  }
  ok('ask_bot 空 task：没开 run、没记 children、没记派活事件、没存盘', execs.length === 0 && !parent.run.children && logged.length === 0 && saved.length === 0 && ctl.running.size === 1);

  // MCP 入口的字段名：那次真实调用是 { bot, work, message }
  const seen = [];
  const tool = massTools({ askBot: (bot, task) => { seen.push(task); return 'x'; }, work: null }, 'chat').get('ask_bot');
  for (const a of [{ message: '正文甲' }, { prompt: '正文乙' }, { task: '正文丙', message: '别的' }, { task: '', message: '别的' }, {}]) await tool.call({ bot: '乙', ...a });
  ok('ask_bot MCP：task 写成 message / prompt 时正文不丢', seen[0] === '正文甲' && seen[1] === '正文乙');
  ok('ask_bot MCP：有 task 就用 task（空串也不换别的），都没有给 undefined', seen[2] === '正文丙' && seen[3] === '' && seen[4] === undefined);

  // (a) 停父，子和孙一起停
  const kid = call(A, B, parent);
  await tick();
  const b = entryOf(B);
  const grand = call(B, C, b, 1);
  await tick();
  ok('派出去的记在这一段的 kids 里（含嵌套）', parent.kids.has(b.run.id) && b.kids.has(entryOf(C).run.id) && prompts.join() === '乙,丙');
  await ctl.stop(parent);
  ok('停父 run：子 run 停了', (await kid).includes('被停下了'));
  ok('停父 run：孙 run 也停了', (await grand).includes('被停下了') && aborted.sort().join() === ['丙', '乙'].sort().join());
  ok('停完没有残留', ctl.running.size === 1 && ctl.live.size === 0 && parent.kids.size === 0 && b.kids.size === 0 && active.size === 0);

  // 父已停之后 ask_bot 才到
  let n = execs.length;
  ok('父已被停后到达的 ask_bot 不派', (await call(A, B, parent)).includes('不再派活') && execs.length === n);
  ctl.end(parent);
  const gone = ctl.begin(A, { id: 'gone' }); ctl.end(gone);
  ok('父已收工后到达的 ask_bot 不派', (await call(A, B, gone)).includes('不再派活') && execs.length === n);
  const again = ctl.begin(A, { id: 'gone' });
  ok('同编号接着跑了新一段，上一段的 ask_bot 不派', (await call(A, B, gone)).includes('不再派活') && execs.length === n);
  ctl.end(again);

  // 子 run 的会话还没开好时父被停
  let open; gates.set('乙', new Promise(r => { open = r; }));
  const p2 = ctl.begin(A, { id: 'p2' });
  const early = call(A, B, p2);
  await tick();
  const b2 = entryOf(B);
  ok('会话没开好：在 running、不在 live', !!b2 && !ctl.live.has(b2.run.id));
  n = prompts.length;
  await ctl.stop(p2);
  open();
  ok('会话没开好时父被停：开好后不跑，记成被停下', (await early).includes('被停下了') && prompts.length === n);
  gates.delete('乙'); ctl.end(p2);

  // 从 ask 回复后接着跑：children 里的旧 run 不按它停
  const other = ctl.owner();
  const old = call(A, D, other);
  await tick();
  const d = entryOf(D);
  const p3 = ctl.begin(A, { id: 'p3', children: [{ bot: '丁', run: d.run.id }, { bot: '丁', run: 'finished' }] });
  await ctl.stop(p3);
  ok('children 里不是这一段派的 run 不被误停', !d.stopped && ctl.running.get(d.run.id) === d);
  ctl.end(p3);
  await ctl.stop(other);
  await old;

  // (c) 聊天的「停」
  let chatAborted = 0;
  const chat = ctl.owner();
  const fromChat = call(A, B, chat);
  await tick();
  const b3 = entryOf(B);
  const fromChat2 = call(B, C, b3, 1);
  await tick();
  ok('聊天派的 run 记在聊天名下', chat.kids.has(b3.run.id) && b3.run.parent === null);
  await ctl.stop(chat, { abort: async () => { chatAborted++; } });
  ok('聊天「停」：聊天会话、派出的 run、它再派的 run 都停', chatAborted === 1 && (await fromChat).includes('被停下了') && (await fromChat2).includes('被停下了'));
  ok('聊天「停」之后迟到的 ask_bot 不派', (await call(A, B, chat)).includes('不再派活'));
  chat.stopped = false;   // chat:send 开新一轮时
  const next = call(A, B, chat);
  await tick();
  ok('聊天新一轮能照常派', !!entryOf(B));
  await ctl.stop(chat);
  await next;
}

projects.removeProject(dir, p.id);
ok('删项目', projects.projects(dir).every(x => x.id !== p.id));
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(real, { recursive: true, force: true });
const note = projects.leadOpenedNote('w123', '荒诞日常');
ok('主管提示：带事 id、项目名、不要再 work_start', note.includes('w123') && note.includes('「荒诞日常」') && note.includes('不要再 work_start'));
// ask_bot 等待期间的进度心跳：按间隔发 notifications/progress，清掉后不再发
import('../src/engine/tools.mjs').then(async ({ progressTimer }) => {
  const got = [];
  const stop = progressTimer(m => got.push(m), 'tok1', 20);
  await new Promise(r => setTimeout(r, 90));
  stop();
  const n = got.length;
  await new Promise(r => setTimeout(r, 60));
  ok('进度心跳：发了 notifications/progress 且带 token、progress 递增', n >= 2 && got.every(m => m.method === 'notifications/progress' && m.params.progressToken === 'tok1') && got[1].params.progress === 2);
  ok('进度心跳：清掉定时器后不再发', got.length === n);
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(real, { recursive: true, force: true });
  await delegationTests();
  console.log(fail ? `${fail} failed` : 'all passed');
  process.exit(fail ? 1 : 0);
});
