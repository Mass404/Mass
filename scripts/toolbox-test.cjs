// 「工具」页的架子：工具箱（许可证判断、去重、改、和工作台同一种文件）、插件（按电脑记文件夹）。node scripts/toolbox-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const T = require('../src/toolbox');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbox-'));
let fail = 0;
const ok = (n, c, more = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${c ? '' : ' ' + more}`); if (!c) fail++; };
const err = fn => { try { fn(); return ''; } catch (e) { return e.message; } };
const repo = { full_name: 'a/b', description: '一个库', stargazers_count: 5, language: 'C#', pushed_at: '2025-01-02T00:00:00Z', archived: false, license: { spdx_id: 'MIT' } };
const reply = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });

(async () => {
  const uses = { MIT: '可商用·附许可', 'Apache-2.0': '可商用·附许可', 'CC0-1.0': '可商用', 'CC BY 4.0': '可商用·要署名', 'CC BY-ND 4.0': '要核对', 'CC BY-NC 4.0': '不可商用', 'GPL-3.0': '传染·别进游戏', 'AGPL-3.0': '传染·别进游戏', 'LGPL-2.1': '弱传染·看用法', 仅研究: '不可商用', '': '要核对', 乱写的: '要核对' };
  for (const [l, u] of Object.entries(uses)) ok(`许可证「${l}」→ ${u}`, T.useOf(l) === u, T.useOf(l));

  const a = await T.addFilled(dir, { url: 'https://github.com/a/b', why: '试试', tags: ['像素'] }, { by: '你', fetch: reply(200, repo) });
  ok('只给 GitHub 链接：名字、简介、许可证自己补', a.item.name === 'b' && a.item.summary === '一个库' && a.item.license === 'MIT' && a.item.use === '可商用·附许可' && a.item.status === '看到了');
  ok('一年没更新的会提醒', /没更新/.test(T.staleOf(a.item.repo, Date.parse('2026-12-22'))) && !T.staleOf(null));
  const b = await T.addFilled(dir, { url: 'http://www.github.com/a/b.git', why: '换个用途', tags: ['像素', '动画'] }, { by: '编辑', fetch: () => { throw new Error('不该再查'); } });
  ok('同一个链接只记一条，理由接在后面', b.existed && b.item.id === a.item.id && b.item.why === '试试\n换个用途' && b.item.tags.length === 2 && T.read(dir).length === 1);
  const same = T.add(dir, { url: 'https://github.com/a/b', why: '试试' });
  ok('没有新内容就不动那个文件', same.existed && !same.filled && same.item.version === b.item.version);
  ok('链接不同、名字也没给：GitHub 查不到就要名字', /要写名字/.test(await T.addFilled(dir, { url: 'https://github.com/x/y' }, { fetch: reply(404, {}) }).catch(e => e.message)));
  const c = await T.addFilled(dir, { url: 'https://github.com/x/y', name: '丙' }, { fetch: reply(403, {}) });
  ok('GitHub 查不了也照样记，说一声', c.item.name === '丙' && /没补上/.test(c.note));

  ok('标「不行」要写为什么', /为什么/.test(err(() => T.edit(dir, c.item.id, { status: '不行' }))) && T.edit(dir, c.item.id, { status: '不行', verdict: '太慢' }).verdict === '太慢');
  ok('不行的排最后，在用的排最前', (T.edit(dir, a.item.id, { status: '在用' }), T.read(dir)[0].id === a.item.id && T.read(dir).at(-1).id === c.item.id));
  ok('人定过能不能进游戏，换许可证也不变；清空就又按许可证', T.edit(dir, c.item.id, { use: '不可商用' }).useSet && T.edit(dir, c.item.id, { license: 'MIT' }).use === '不可商用' && T.edit(dir, c.item.id, { use: '' }).use === '可商用·附许可');
  ok('写错的不收', [{ kind: '乱写' }, { status: '乱写' }, { url: 'abc.com' }, { use: '乱写' }, { name: ' ' }].every(x => err(() => T.edit(dir, c.item.id, x))));
  ok('链接改成别人的：说已经记在哪', /已经记在「b」/.test(err(() => T.edit(dir, c.item.id, { url: 'https://github.com/a/b/' }))));
  // 工作台写的文件：带 BOM、多出来的字段、少几个字段
  fs.writeFileSync(path.join(T.boxDir(dir), 'abc123.json'), '\uFEFF' + JSON.stringify({ id: 'abc123', name: '工作台记的', url: '', summary: '', kind: '其他', why: '', status: '看到了', verdict: '', projects: ['y2k'], license: '', use: '要核对', useSet: false, tags: [], notes: '', addedBy: 'cli', repo: null, createdAt: '2026-12-01T00:00:00', updatedAt: '2026-12-01T00:00:00', version: 3 }));
  fs.writeFileSync(path.join(T.boxDir(dir), 'bad.json'), '{坏的');
  ok('工作台写的读得到，坏文件跳过', T.read(dir).length === 3 && T.edit(dir, 'abc123', { why: '有用' }).version === 4);
  ok('字段和工作台一样，一个不多一个不少', Object.keys(T.get(dir, 'abc123')).sort().join() === 'addedBy,createdAt,id,kind,license,name,notes,projects,repo,status,summary,tags,updatedAt,url,use,useSet,verdict,version,why');
  ok('旧的类别自动换成新的', T.edit(dir, 'abc123', { kind: '动画动捕' }).kind === '人物动作' && T.edit(dir, 'abc123', { kind: '代码库' }).kind === '其他');
  T.remove(dir, 'abc123'); ok('删掉就没了', T.read(dir).length === 2 && err(() => T.remove(dir, '../x')));

  const tool = path.join(dir, 'tool'); fs.mkdirSync(tool); fs.writeFileSync(path.join(tool, 'plugin.json'), '\uFEFF{"name":"剪辑","description":"剪视频"}'); fs.writeFileSync(path.join(tool, 'README.md'), 'x');
  const got = T.plugFrom(tool), p = T.savePlugin(dir, { ...got, group: '视频', how: 'cut.py' }, 'pc1');
  ok('选文件夹就认出名字和说明', got.name === '剪辑' && got.what === '剪视频');
  ok('文件夹按电脑记：另一台没装就是没装', T.placed(p, 'pc1').here && T.placed(p, 'pc1').readme.endsWith('README.md') && !T.placed(p, 'pc2').here);
  T.savePlugin(dir, { id: p.id, path: tool, name: '剪辑工具' }, 'pc2');
  ok('另一台补上文件夹，这台的不丢', Object.keys(T.plugins(dir)[0].at).length === 2 && T.plugins(dir)[0].how === 'cut.py' && T.plugins(dir).length === 1);
  ok('文件夹不存在不收', /没有这个文件夹/.test(err(() => T.savePlugin(dir, { name: 'x', path: path.join(dir, '没有') }, 'pc1'))));

  const me = { who: '编辑', device: 'pc1', fetch: reply(200, repo) };
  ok('bot 一次搜两个架子', /剪辑工具/.test(await T.act(dir, { action: 'find', q: '剪视频' }, me)) && /b  \[/.test(await T.act(dir, { action: 'find', q: '一个库' }, me)));
  ok('bot 看插件：给文件夹和先读哪个文件', /README\.md/.test(await T.act(dir, { action: 'get', id: p.id }, me)) && /没有装/.test(await T.act(dir, { action: 'get', id: p.id }, { ...me, device: 'pc3' })));
  ok('bot 记一样、改一样', /记下了/.test(await T.act(dir, { action: 'add', name: '丁', url: 'https://d.example', license: 'CC0' }, me)) && T.read(dir).find(i => i.name === '丁').addedBy === '编辑' && /改好了/.test(await T.act(dir, { action: 'edit', id: a.item.id, notes: 'v2' }, me)));
  ok('没有 remove 给 bot', /action/.test(await T.act(dir, { action: 'remove', id: a.item.id }, me).catch(e => e.message)));
  // 架子上只摆在用、好用、想试的；别的收起来，搜得到
  { const id = T.add(dir, { name: '戊', summary: '收起来试试', status: '在用' }).item.id, all = await T.act(dir, { action: 'find' }, me); T.edit(dir, id, { off: true }); const none = await T.act(dir, { action: 'find' }, me), hit = await T.act(dir, { action: 'find', q: '收起来试试' }, me);
    ok('收起来的：不搜就不列，说还有几样；搜得到，标明收起来了', /戊/.test(all) && !/戊/.test(none) && /收起来的 \d+ 样没列/.test(none) && /戊.*收起来了/.test(hit), none + hit);
    ok('只是看到过的、不行的算收起来的，在用的不算', T.tucked({ status: '看到了' }) && T.tucked({ status: '不行' }) && !T.tucked({ status: '想试' }) && T.tucked({ status: '在用', off: true }));
    ok('放回来：文件里不留记号', T.edit(dir, id, { off: false }).off === undefined && !T.tucked(T.get(dir, id))); T.remove(dir, id); }
  T.dropPlugin(dir, p.id); ok('移出架子，文件夹还在', !T.plugins(dir).length && fs.existsSync(tool));
  fs.writeFileSync(T.plugFile(dir), '{坏的');
  ok('名单坏了报错，不当成空的盖掉', /读不出来/.test(err(() => T.savePlugin(dir, { name: 'x', path: tool }, 'pc1'))) && fs.readFileSync(T.plugFile(dir), 'utf8') === '{坏的');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fail ? `${fail} 项没过` : '都过了'); process.exit(fail ? 1 : 0);
})();
