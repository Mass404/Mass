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
ok('首次种 3 个项目', seeded.map(p => p.name).join() === 'Mass,荒诞日常,桌宠');
ok('再读不重种', projects.projects(dir).length === 3 && projects.projects(dir)[0].id === seeded[0].id);

const p = projects.saveProject(dir, { name: '测试项目', dirs: [real, missing], scope: 'hvz' });
ok('建项目', projects.getProject(dir, '测试项目').id === p.id);
let bad = false; try { projects.saveProject(dir, { name: 'x', scope: '乱写' }); } catch { bad = true; }
ok('scope 不认识就拒', bad);
bad = false; try { projects.saveProject(dir, { name: '测试项目' }); } catch { bad = true; }
ok('重名拒', bad);

ok('按工作目录匹配（子目录也算）', projects.match(dir, { dir: path.join(real, 'sub', 'deep') })?.id === p.id);
ok('话里写了目录', projects.match(dir, { text: `去 ${real} 里改` })?.id === p.id);
ok('不存在的目录不参与匹配', projects.match(dir, { dir: path.join(missing, 'a') }) === null);
ok('话里写了项目名', projects.match(dir, { text: '给桌宠加个功能' })?.name === '桌宠');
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

projects.removeProject(dir, p.id);
ok('删项目', projects.projects(dir).every(x => x.id !== p.id));
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(real, { recursive: true, force: true });
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
