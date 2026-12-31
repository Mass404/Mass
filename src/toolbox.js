// 「工具」页的两个架子。
// 工具箱：外面找到的开源库、工具、素材、数据集。数据目录/toolbox/<编号>.json，一样一个文件。
// 插件：我们自己的成套工具。代码在 数据目录/plugins/<编号>/ 的由 plugins.js 管（own），别的只记文件夹。名单 数据目录/plugins.json：[{ id, name, group, what, how, at: { 电脑编号: 文件夹 }, createdAt, updatedAt }]，文件夹各台电脑不一样，按电脑记。
const fs = require('./fsturn');
const path = require('path');
const crypto = require('crypto');

const STATUSES = ['看到了', '想试', '好用', '不行', '在用'], KINDS = ['人物动作', '立绘动画', '像素体素', '3D 特效', '图片视频', '声音', '小游戏', '宣发', '开发工具', '其他'];   // 按拿来做什么分（12-22 用户：原来按代码库、工具、服务分太乱）
const OLD_KIND = { 动画动捕: '人物动作', 音效素材: '声音', 代码库: '其他', 工具: '其他', 美术素材: '其他', 字体: '其他', 数据集: '其他', 'AI 模型': '其他', 服务: '其他' };
const GROUPS = ['画面', '视频', '上架', '日常', '环境'];   // 插件的类
const USES = {   // 能不能进游戏，从宽到严
  可商用: '公有领域 / CC0：随便用，不用署名',
  '可商用·附许可': 'MIT、BSD、Apache、zlib 这类：能商用，许可全文要随包发',
  '可商用·要署名': 'CC BY、OFL 这类：能商用，要写明出处',
  '弱传染·看用法': 'LGPL、MPL、EPL：当独立的库动态链接可以，静态链进去前先核对',
  '传染·别进游戏': 'GPL、AGPL：进了游戏代码整个游戏都要开源，只能当外部工具用',
  不可商用: 'NC、仅研究、个人用：不能进要卖的游戏',
  要核对: '没写许可证或认不出：用之前自己看条款',
};
// 架子上只摆在用、好用、想试的；只是看到过的、试了不行的，和手动收的（off）都在「收起来的」里，搜得到（12-31 用户：「工具箱整理精简一下」）
const tucked = i => !!i.off || ['看到了', '不行'].includes(i.status);
const RANK = { 在用: 0, 好用: 1, 想试: 2, 看到了: 3, 不行: 4 };
const boxDir = dir => path.join(dir, 'toolbox'), plugFile = dir => path.join(dir, 'plugins.json');
const newId = () => crypto.randomBytes(5).toString('hex');
const stamp = (now = Date.now()) => { const d = new Date(now); return new Date(now - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };
const str = v => String(v ?? '').trim(), list = v => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,，、\n]/)).map(x => str(x).replace(/^#/, '')).filter(Boolean))];

/** 按许可证判断能不能进游戏；认不出就是「要核对」，不猜 */
function useOf(license) {
  const l = str(license).toUpperCase().replace(/_/g, '-');
  if (!l || l === 'NOASSERTION' || l === 'OTHER') return '要核对';
  if (/\bNC\b|NONCOMMERCIAL|NON-COMMERCIAL|仅研究|研究用|非商用|不可商用|个人用|PERSONAL USE|RESEARCH ONLY|ACADEMIC/.test(l)) return '不可商用';
  if (/\bAGPL|(^|[^L])GPL/.test(l)) return '传染·别进游戏';
  if (/\bLGPL|\bMPL|\bEPL|\bCDDL/.test(l)) return '弱传染·看用法';
  if (l.includes('可商用') && l.includes('署名')) return '可商用·要署名';
  if (/\bCC0|UNLICENSE|PUBLIC DOMAIN|公有领域|0BSD|WTFPL/.test(l)) return '可商用';
  if (/CC[- ]?BY|\bOFL|OPEN FONT/.test(l)) return l.includes('ND') ? '要核对' : '可商用·要署名';
  if (/\bMIT\b|\bBSD|APACHE|\bZLIB|\bISC\b|BOOST|BSL-1|\bMS-PL|PYTHON|PSF/.test(l)) return '可商用·附许可';
  return '要核对';
}
/** 同一个东西只记一条：协议、www、结尾斜杠、.git、#… 都不算数 */
function urlKey(url) {
  let u = str(url).replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').split('#')[0];
  if (/^github\.com\//i.test(u)) u = u.split('?')[0];
  return u.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
}
function githubOf(url) {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i.exec(str(url));
  return !m || ['orgs', 'topics', 'sponsors', 'marketplace', 'settings'].includes(m[1]) ? null : `${m[1]}/${m[2].replace(/\.git$/i, '')}`;
}
function staleOf(repo, now = Date.now()) {
  if (!repo) return '';
  if (repo.archived) return '仓库已归档，不再维护';
  return repo.pushedAt && now - Date.parse(repo.pushedAt) > 365 * 864e5 ? `${repo.pushedAt} 以后没更新过` : '';
}

// ---------------------------------------------------------------- 工具箱
const cache = new Map();   // 文件 → { key, item }：149 个文件不用每次都重读
function read(dir) {
  let names; try { names = fs.readdirSync(boxDir(dir)); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!/^[a-z0-9]{1,40}\.json$/.test(n)) continue;
    const f = path.join(boxDir(dir), n);
    try {
      const s = fs.statSync(f), key = `${s.mtimeMs}|${s.size}`; let c = cache.get(f);
      if (c?.key !== key) { c = { key, item: JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) }; c.item.kind = OLD_KIND[c.item.kind] || c.item.kind; cache.set(f, c); }
      if (c.item?.id && c.item.name) out.push(c.item);
    } catch { /* 坏的那个跳过，不影响别的 */ }
  }
  return out.sort((a, b) => (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function write(dir, i) {
  const f = path.join(boxDir(dir), i.id + '.json');
  fs.mkdirSync(boxDir(dir), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(i, null, 2)); fs.renameSync(f + '.tmp', f);
}
function clean(i) {
  const r = i.repo || null, o = {
    id: i.id || '', name: str(i.name), url: str(i.url), summary: str(i.summary), kind: OLD_KIND[str(i.kind)] || str(i.kind) || '其他', why: str(i.why), status: str(i.status) || '看到了', verdict: str(i.verdict),
    projects: list(i.projects), license: str(i.license), use: str(i.use), useSet: !!i.useSet, tags: list(i.tags), notes: str(i.notes), addedBy: str(i.addedBy), repo: r, createdAt: i.createdAt || '', updatedAt: i.updatedAt || '', version: i.version || 0, ...(i.off ? { off: true } : {}),
  };
  o.name ||= r?.fullName?.split('/').pop() || ''; o.summary ||= r?.description || ''; o.license ||= r?.license || '';
  if (!(o.use && o.useSet)) { o.useSet = false; o.use = useOf(o.license); }
  if (!o.name) throw new Error('要写名字（GitHub 的链接会自己补）');
  if (o.url && !/^https?:\/\//i.test(o.url)) throw new Error('链接要以 http:// 或 https:// 开头');
  if (!KINDS.includes(o.kind)) throw new Error(`类别只有：${KINDS.join('、')}`);
  if (!STATUSES.includes(o.status)) throw new Error(`状态只有：${STATUSES.join('、')}`);
  if (!USES[o.use]) throw new Error(`能不能进游戏只有：${Object.keys(USES).join('、')}`);
  if (o.status === '不行' && !o.verdict) throw new Error('标「不行」要写一句为什么，免得以后再试一遍');
  return o;
}
const get = (dir, id) => { const i = read(dir).find(x => x.id === id); if (!i) throw new Error('工具箱里没有这个'); return i; };
const EDIT = ['name', 'url', 'summary', 'kind', 'why', 'status', 'verdict', 'projects', 'license', 'tags', 'notes', 'use', 'off'];
const picked = a => { const o = {}; for (const k of EDIT) if (a[k] !== undefined && a[k] !== null) o[k] = a[k]; if (o.use !== undefined) o.useSet = !!str(o.use); return o; };

/** 记一样。同一个链接已经有了：不另建，只补空着的项，「为什么」和备注接在后面 */
function add(dir, a, { by = '你', repo = null, now } = {}) {
  const input = { ...picked(a), repo }, t = stamp(now), old = str(a.url) && read(dir).find(x => urlKey(x.url) === urlKey(a.url));
  if (!old) { const i = clean({ ...input, id: newId(), addedBy: by, createdAt: t, updatedAt: t }); write(dir, i); return { item: i, existed: false }; }
  const n = { ...old };
  for (const k of ['summary', 'license']) if (!n[k] && str(a[k])) n[k] = str(a[k]);
  if (n.kind === '其他' && a.kind) n.kind = a.kind;
  for (const k of ['why', 'notes']) if (str(a[k]) && !n[k].includes(str(a[k]))) n[k] = [n[k], str(a[k])].filter(Boolean).join('\n');
  n.tags = list([...n.tags, ...list(a.tags)]); n.projects = list([...n.projects, ...list(a.projects)]); n.repo ||= repo;
  const c = clean(n);
  if (JSON.stringify(c) === JSON.stringify(clean(old))) return { item: old, existed: true };
  c.updatedAt = t; c.version++; write(dir, c);
  return { item: c, existed: true, filled: true };
}
function edit(dir, id, a, { now, repo } = {}) {
  const old = get(dir, id), next = clean({ ...old, ...picked(a) });
  const same = next.url && read(dir).find(x => x.id !== id && urlKey(x.url) === urlKey(next.url));
  if (same) throw new Error(`这个链接已经记在「${same.name}」了`);
  if (repo) next.repo = repo; else if (urlKey(next.url) !== urlKey(old.url)) next.repo = null;
  next.updatedAt = stamp(now); next.version = (old.version || 0) + 1; write(dir, next);
  return next;
}
function remove(dir, id) { get(dir, id); fs.unlinkSync(path.join(boxDir(dir), id + '.json')); }

/** GitHub 的名字、简介、星数、许可证、最近更新；不是 GitHub 的返回 null */
async function fetchRepo(url, fetch) {
  const gh = githubOf(url);
  if (!gh) return null;
  const r = await fetch(`https://api.github.com/repos/${gh}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Mass' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) throw new Error(`GitHub 上没有 ${gh}`);
  if (r.status === 403 || r.status === 429) throw new Error('GitHub 这一小时的查询次数用完了');
  if (!r.ok) throw new Error(`GitHub 回了 ${r.status}`);
  const j = await r.json(), lic = j.license?.spdx_id;
  return { fullName: j.full_name || gh, description: str(j.description), stars: j.stargazers_count || 0, language: j.language || '', pushedAt: String(j.pushed_at || '').slice(0, 10), archived: !!j.archived, license: lic && lic !== 'NOASSERTION' ? lic : '', homepage: j.homepage || '', fetchedAt: stamp() };
}
/** 补得到就补，补不到也照样记 */
async function addFilled(dir, a, { by, fetch } = {}) {
  let repo = null, note = '';
  if (fetch && githubOf(a.url) && !read(dir).find(x => urlKey(x.url) === urlKey(a.url))?.repo) try { repo = await fetchRepo(a.url, fetch); } catch (e) { note = `GitHub 信息没补上：${e.message}`; }
  return { ...add(dir, a, { by, repo }), note };
}

// ---------------------------------------------------------------- 插件
function plugins(dir) {
  try { const v = JSON.parse(fs.readFileSync(plugFile(dir), 'utf8')); if (Array.isArray(v)) return v; throw new Error('不是名单'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw new Error('插件名单读不出来，先别改：' + e.message); }
}
function writePlugins(dir, v) { fs.writeFileSync(plugFile(dir) + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(plugFile(dir) + '.tmp', plugFile(dir)); }
/** 这台电脑上在哪、在不在，README 有没有 */
function placed(p, device, own = null) {
  const at = own?.dir || p.at?.[device] || '', here = !!at && fs.existsSync(at), readme = here && ['README.md', 'readme.md'].map(n => path.join(at, n)).find(f => fs.existsSync(f)) || '';
  return { ...p, path: at, here, readme, ...(own ? { how: (own.how || p.how).replaceAll('{run}', own.cmd), own } : {}) };
}
function savePlugin(dir, a, device, now) {
  const all = plugins(dir), old = a.id ? all.find(p => p.id === a.id) : null, t = stamp(now);
  const at = { ...old?.at }, folder = str(a.path);
  if (folder) { if (!path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Error('没有这个文件夹'); at[device] = path.resolve(folder); }
  const val = (k, d = '') => str(a[k] !== undefined ? a[k] : old?.[k] ?? d);
  const p = { id: old?.id || str(a.id) || newId(), name: val('name'), group: val('group') || '日常', what: val('what'), how: val('how'), at, createdAt: old?.createdAt || t, updatedAt: t };
  if (!p.name) throw new Error('要写名字');
  if (!GROUPS.includes(p.group)) throw new Error(`类别只有：${GROUPS.join('、')}`);
  if (!/^[a-z0-9-]{1,40}$/.test(p.id)) throw new Error('编号只能用小写字母、数字、横线');
  writePlugins(dir, old ? all.map(x => (x.id === p.id ? p : x)) : [...all, p]);
  return p;
}
/** 从一个文件夹认出插件：有 plugin.json 就读它的名字和说明 */
function plugFrom(folder) {
  let m = {}; try { m = JSON.parse(fs.readFileSync(path.join(folder, 'plugin.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { /* 没有就用文件夹名 */ }
  return { path: folder, name: str(m.name) || path.basename(folder), what: str(m.description) };
}
function dropPlugin(dir, id) { const all = plugins(dir); if (!all.some(p => p.id === id)) throw new Error('架子上没有这个'); writePlugins(dir, all.filter(p => p.id !== id)); }

// ---------------------------------------------------------------- 给 bot 和外部 agent
const hit = (texts, q) => { const h = texts.join('\n').toLowerCase(); return str(q).toLowerCase().split(/[\s,，]+/).filter(Boolean).every(w => h.includes(w)); };
const boxText = i => [i.name, i.summary, i.why, i.verdict, i.notes, i.kind, i.license, i.url, ...i.tags, ...i.projects, i.repo?.description], plugText = p => [p.id, p.name, p.group, p.what, p.how];
const line = i => `${i.id}  ${i.name}  [${i.kind} · ${i.status} · ${i.use}${i.off ? ' · 收起来了' : ''}]  ${i.summary.slice(0, 90)}${i.url ? `  ${i.url}` : ''}`;
const plugLine = p => `${p.id}  ${p.name}  [插件 · ${p.own ? (p.own.state === '好了' ? '这台电脑能用' : `这台电脑${p.own.state}`) : p.here ? '这台电脑有' : '这台电脑没有'}]  ${p.what.slice(0, 90)}`;
async function act(dir, a, { who, device, fetch, own = () => null }) {
  const action = a.action || 'find';
  if (action === 'find') {
    const ps = plugins(dir).map(p => placed(p, device, own(p.id))).filter(p => hit(plugText(p), a.q)), is = read(dir).filter(i => hit(boxText(i), a.q) && (!a.kind || i.kind === a.kind) && (!a.status || i.status === a.status)).sort((x, y) => tucked(x) - tucked(y)), all = str(a.q) || a.kind || a.status, away = all ? 0 : is.filter(tucked).length;   // 什么都没搜：只列架子上的
    const rows = [...(a.kind || a.status ? [] : ps.map(plugLine)), ...is.filter(i => all || !tucked(i)).map(line)], page = Math.max(1, Number(a.page) || 1), per = 15;
    return rows.length ? `${rows.slice((page - 1) * per, page * per).join('\n')}${rows.length > page * per ? `\n还有 ${rows.length - page * per} 样，page 填 ${page + 1}` : ''}${away ? `\n收起来的 ${away} 样没列，写关键词搜得到` : ''}` : '没有对得上的。少写几个词再试；真没有就去外面找，找到了记进来';
  }
  if (action === 'get') {
    const p = plugins(dir).find(x => x.id === a.id);
    if (p) { const v = placed(p, device, own(p.id)); return [`${v.name}（插件，${v.group}）`, v.what, v.how && `怎么用：${v.how}`, v.own && v.own.state !== '好了' && `这台电脑还不能用：${v.own.state}。要下载安装，请用户在「工具」页的插件里点`, v.here ? `文件夹：${v.path}` : '这台电脑没有装', v.readme && `细节先读：${v.readme}`].filter(Boolean).join('\n'); }
    const i = get(dir, a.id);
    return [line(i), i.why && `为什么记：${i.why}`, i.verdict && `心得：${i.verdict}`, `许可证：${i.license || '没写'}（${i.use}${i.useSet ? '，人定的' : `：${USES[i.use]}`}）`, staleOf(i.repo), i.projects.length && `用在：${i.projects.join('、')}`, i.notes && `备注：${i.notes}`].filter(Boolean).join('\n');
  }
  if (action === 'add') { const r = await addFilled(dir, a, { by: who, fetch }); return `${r.existed ? (r.filled ? '已经有了，补上了新内容' : '已经有了，没有新内容') : '记下了'}：${line(r.item)}${r.note ? `\n${r.note}` : ''}`; }
  if (action === 'edit') { if (!a.id) throw new Error('edit 要带 id'); return `改好了：${line(edit(dir, a.id, a))}`; }
  throw new Error('action 只有 find / get / add / edit');
}
const s = description => ({ type: 'string', description });
const TOOL = {
  name: 'toolbox',
  description: '工具箱和插件：我们自己的插件，和外面找到的开源库、工具、素材、数据集。要用现成的东西先来 find；外面新找到的用 add 记一条，写清为什么记和许可证。',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['find', 'get', 'add', 'edit'] }, q: s('find：关键词，空格隔开，都要有'), page: { type: 'integer', description: 'find：第几页' }, id: s('get / edit：哪一个'),
    url: s('主页，GitHub 的会自己补名字、简介、许可证'), name: s('名字'), summary: s('一句话，它是干什么的'), why: s('想拿它干什么'), kind: { type: 'string', enum: KINDS }, status: { type: 'string', enum: STATUSES },
    license: s('许可证原文写法，如 MIT、CC BY 4.0、仅研究'), verdict: s('试过以后的心得；标「不行」必须写'), projects: { type: 'array', items: { type: 'string' }, description: '用在哪几个项目' }, tags: { type: 'array', items: { type: 'string' } }, notes: s('入口、版本、注意事项'), off: { type: 'boolean', description: 'edit：不用了收起来填 true，放回架子填 false。收起来的还搜得到' },
  } },
};

module.exports = { STATUSES, KINDS, GROUPS, USES, TOOL, tucked, read, get, add, addFilled, edit, remove, fetchRepo, githubOf, useOf, urlKey, staleOf, plugins, placed, savePlugin, plugFrom, dropPlugin, act, boxDir, plugFile };
