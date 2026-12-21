// 知识页（kb.js）：找家、去重、规矩不让 bot 改、长页只带目录
const fs = require('fs'), os = require('os'), path = require('path');
const kb = require('../src/kb');
let fail = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) fail++; };
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
const w = (rel, t) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), t); };

w('kb/平台/小黑盒.md', '---\nkind: 平台\nname: 小黑盒\nkeys: xiaoheihe, heybox\n---\n## 规矩\n- 不放 Steam 链接\n## 坑\n- 封面预切 1275×680 再传\n');
w('kb/口味/写作.md', '---\nname: 写作\nrooms: editorial\n---\n## 偏好\n- 不要油腻词\n');
w('gear/publish-x/GEAR.md', '---\nid: publish-x\nname: 填 X\n---\n# 填 X\n\n## 步骤\n\n1. 打开发帖页\n');
const gear = [{ id: 'publish-x', name: '填 X', path: path.join(d, 'gear/publish-x/GEAR.md') }];

const pages = kb.list(d);
ok(pages.length === 2, '列出两页');
ok(pages.find(p => p.name === '写作').kind === '口味', '没写 kind 按目录认');
ok(kb.match(d, '帮我在 heybox 发个视频')[0]?.name === '小黑盒', '按 keys 认出平台');
ok(kb.match(d, '今天天气不错').length === 0, '没说到就不带');
ok(kb.forRoom(d, 'editorial').map(p => p.name).join() === '写作', '房间每次带的页');

ok(/小黑盒/.test(kb.note(d, { text: '小黑盒视频帖网页端不能编辑，发前核对标题', by: '编辑' })), '没给 where 按词找到小黑盒');
const xhh = fs.readFileSync(path.join(d, 'kb/平台/小黑盒.md'), 'utf8');
ok(/## 坑\n- 封面预切 1275×680 再传\n- 小黑盒视频帖网页端不能编辑，发前核对标题（\d\d-\d\d 编辑）/.test(xhh), '加在坑节末尾，带日期和谁');
ok(/没再加/.test(kb.note(d, { text: '封面要预切成 1275×680 再传', where: '小黑盒' })), '意思一样的不重复记');
let threw = ''; try { kb.note(d, { text: '可以放链接了', where: '小黑盒', section: '规矩' }); } catch (e) { threw = e.message; }
ok(/原话/.test(threw), '没有用户原话不能写规矩');
ok(/规矩/.test(kb.note(d, { text: '填好的发布页留着给用户看，不要填一个关一个', where: '小黑盒', section: '规矩', said: '填完的要留在给我看的' })), '带用户原话能记规矩');
ok(/## 规矩\n- 不放 Steam 链接\n- 填好的发布页留着给用户看，不要填一个关一个（\d\d-\d\d 用户原话：「填完的要留在给我看的」）/.test(fs.readFileSync(path.join(d, 'kb/平台/小黑盒.md'), 'utf8')), '规矩行标着用户原话');
ok(/装备「填 X」/.test(kb.note(d, { text: '填 X 时首行限 120 字', section: '坑' }, gear)), '按装备名找到装备');
ok(/## 坑\n- 填 X 时首行限 120 字/.test(fs.readFileSync(gear[0].path, 'utf8')), '装备文件补出坑节');
ok(/装备「填 X」/.test(kb.note(d, { text: 'X 图片最多 4 张', where: 'publish-x', section: '做法' }, gear)), 'where 给装备 id');
ok(/收件箱/.test(kb.note(d, { text: '某个和谁都不沾边的经验' })), '找不到家进收件箱');
ok(fs.readFileSync(path.join(d, 'kb/收件箱.md'), 'utf8').includes('- 某个和谁都不沾边的经验'), '收件箱里有');
threw = ''; try { kb.note(d, { text: 'x', where: '不存在的页' }); } catch (e) { threw = e.message; }
ok(/没有叫/.test(threw), 'where 写错会说');

w('kb/工具/长页.md', `---\nname: 长页\n---\n## 做法\n${'- 很长的一行内容内容内容\n'.repeat(300)}## 坑\n- a\n`);
const v = kb.view(kb.list(d).find(p => p.name === '长页'));
ok(/没全带/.test(v) && /做法、坑/.test(v), '长页只带节目录');
ok(/^### 平台 · 小黑盒/.test(kb.view(kb.list(d).find(p => p.name === '小黑盒'))), '短页全文');

fs.rmSync(d, { recursive: true, force: true });
console.log(fail ? `${fail} 项没过` : '全过');
process.exit(fail ? 1 : 0);
