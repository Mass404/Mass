// 待办和页面的操作：窗口、bot、外面的 AI（MCP）共用一份。东西存在哪、怎么存在 todos.js 和 pages.js。
const todos = require('./todos');
const pages = require('./pages');
const projects = require('./projects');

const day = at => String(at || '').slice(5, 10), short = id => String(id).slice(0, 8);
const clip = (t, n) => { t = String(t || '').trim(); return t.length > n ? `${t.slice(0, n)}…（还有 ${t.length - n} 字，full 填 true 看全）` : t; };
const LOGS = 12, BODY = 12000, PAGE = 60000;

/** opts.recall(文字, 项目)：派活资料里带的相关经验，返回几行字；opts.changed()：改了东西，窗口该重画 */
function make(dataDir, opts = {}) {
  const d = () => (typeof dataDir === 'function' ? dataDir() : dataDir), changed = () => opts.changed?.();
  const all = () => projects.projects(d());
  /** 存的时候用现用的那个编号；读的时候旧编号名下的也算 */
  const idsOf = p => [p.id, ...(p.aliases || [])], nameOf = pid => all().find(p => idsOf(p).includes(pid))?.name || '（没有这个项目了）';
  const pick = project => (project ? projects.getProject(d(), project) : null);
  const must = project => { const p = pick(project); if (!p) throw new Error(`要写是哪个项目（project）。有：${all().map(x => x.name).join('、')}`); return p; };
  const pageIds = (v, p) => String(v).split(/[,，]/).map(s => s.trim()).filter(Boolean).map(k => pages.need(d(), k, p && idsOf(p)).id);

  /** 一条给窗口看的样子（不带正文和记录） */
  const row = (pid, w) => ({ id: w.id, project: pid, projectName: nameOf(pid), title: w.title, state: todos.stateOf(w), type: w.type || '', priority: w.priority || '', need: w.need || '', group: w.group || '', milestone: w.milestone || '', waits: todos.waits(d(), w).length, updatedAt: w.updatedAt, doneAt: w.doneAt || '', logs: w.events.length - 1, on: todos.started(w) && w.status !== 'done' });
  const line = r => `${short(r.id)} ${r.state}${r.priority ? ` ${r.priority}` : ''}${r.need ? ` 等用户${r.need}` : ''}${r.waits ? ` 前置没做完${r.waits}条` : ''}${r.type ? ` [${r.type}]` : ''} ${r.title}（${[r.projectName, r.group, day(r.updatedAt)].filter(Boolean).join('，')}）`;

  function rows({ project, status, need, milestone, group } = {}) {
    const p = pick(project), off = p || status === 'all' ? null : projects.offIds(d()), pids = p ? idsOf(p) : todos.pids(d()).filter(x => !off?.has(x));   // 收起来的项目：点名问才给
    let list = pids.flatMap(pid => todos.list(d(), pid).map(w => ({ pid, w })));
    if (status === '完成') list.push(...pids.flatMap(pid => todos.archived(d(), pid).map(w => ({ pid, w }))));
    const want = status || 'open';
    if (want !== 'all' && want !== 'open' && !todos.STATES.includes(want)) throw new Error(`status 只能是 ${todos.STATES.join(' / ')} / open / all`);
    list = list.filter(({ w }) => { const s = todos.stateOf(w); return (want === 'all' || (want === 'open' ? s === '待办' || s === '进行中' : s === want)) && (!need || (need === 'any' ? w.need : w.need === need)) && (!milestone || String(w.milestone || '').startsWith(milestone)) && (!group || w.group === group); });
    return list.sort((a, b) => (want === '完成' ? String(b.w.doneAt).localeCompare(String(a.w.doneAt)) : todos.byWeight(a.w, b.w))).map(({ pid, w }) => row(pid, w));
  }

  /** 接一条待办要看的：说明、记录、前置、相关页面和经验 */
  function pack(id, full) {
    const { pid, item: w } = todos.need(d(), id), r = row(pid, w), log = w.events.filter(e => e.kind !== '提出'), out = [`# ${w.title}`, `编号 ${w.id}`, line(r)];
    const ms = w.milestone && todos.milestone(d(), w.milestone)?.item;
    if (ms) out.push(`里程碑：${ms.title}（${ms.status}）`);
    const before = (w.after || []).map(x => todos.find(d(), x)).filter(Boolean);
    if (before.length) out.push(`前置：\n${before.map(x => `- ${line(row(x.pid, x.item))}`).join('\n')}`);
    out.push(`## 说明\n${w.body ? (full ? w.body : clip(w.body, BODY)) : '（没写）'}`);
    const brief = require('./steps').view(w).brief.filter(b => b.on);
    if (brief.length) out.push(`## 用户的要求\n${brief.map(b => `- ${b.text}`).join('\n')}`);
    const show = full ? log : log.slice(-LOGS);
    if (log.length) out.push(`## 记录${show.length < log.length ? `（最近 ${show.length} 条，共 ${log.length} 条）` : ''}\n${show.map(e => `- ${day(e.at)} ${e.who}：${full ? e.text : clip(e.text, 1200)}`).join('\n')}`);
    const linked = (w.pages || []).map(x => pages.find(d(), x)).filter(Boolean);
    if (linked.length) out.push(`## 相关页面（用 page 读）\n${linked.map(p => `- ${short(p.id)} ${p.title}（${p.kind}，第 ${p.version} 版）`).join('\n')}`);
    const known = opts.recall?.(`${w.title}\n${String(w.body || '').slice(0, 400)}`, nameOf(pid), pid);
    if (known) out.push(`## 相关经验\n${known}`);
    return out.join('\n\n');
  }

  const msLine = m => { const list = todos.pids(d()).flatMap(pid => todos.list(d(), pid)).filter(w => w.milestone === m.id), left = list.filter(w => w.status !== 'done').length, ok = (m.checks || []).filter(c => c.done).length; return `${short(m.id)} ${m.status} ${m.title}（检查项 ${ok}/${(m.checks || []).length}，没做完的待办 ${left}${m.due ? `，${m.due} 到期` : ''}）`; };

  const calls = {
    list: async a => {
      if (a.q) { const p = pick(a.project), hit = todos.search(d(), a.q, { only: p && idsOf(p), limit: Math.min(50, a.n || 20) }); return hit.length ? hit.map(h => `${line(row(h.pid, h.item))}${h.near ? `\n  ${h.near}` : ''}`).join('\n') : '没搜到'; }
      const list = rows(a), n = Math.min(200, a.n || 40);
      return list.length ? `${list.slice(0, n).map(line).join('\n')}${list.length > n ? `\n还有 ${list.length - n} 条，加条件或把 n 写大` : ''}` : '没有';
    },
    get: a => pack(a.id, a.full),
    add: (a, who) => { const p = must(a.project), w = todos.add(d(), p.id, { ...a, ...(a.page ? { pages: pageIds(a.page, p) } : {}) }, who); changed(); return `记下了：${line(row(p.id, w))}`; },
    log: (a, who) => { const w = todos.log(d(), a.id, { ...a, who }); changed(); return `记了。现在是「${todos.stateOf(w)}」`; },
    edit: (a, who) => {
      const { pid, item } = todos.need(d(), a.id), more = a.page ? { pages: [...new Set([...(item.pages || []), ...pageIds(a.page, all().find(p => idsOf(p).includes(pid)))])] } : {};
      const w = todos.edit(d(), a.id, { ...a, ...more }, who); changed(); return `改了：${line(row(pid, w))}`;
    },
    milestones: a => { const p = must(a.project), list = idsOf(p).flatMap(pid => todos.milestones(d(), pid)).filter(m => (!a.status ? !['达成', '放弃'].includes(m.status) : a.status === 'all' || m.status === a.status)); return list.map(msLine).join('\n') || '没有'; },
    milestone: a => {
      const full = a.id && todos.pids(d()).flatMap(pid => todos.milestones(d(), pid)).filter(m => m.id.startsWith(a.id));
      if (full && full.length !== 1) throw new Error(full.length ? '编号写长一点' : `没有这个里程碑：${a.id}`);
      const m0 = full?.[0], writes = ['title', 'body', 'checks', 'due', 'status'].some(k => a[k] !== undefined);
      if (m0 && !writes) return `# ${m0.title}\n${msLine(m0)}\n\n${m0.body || ''}\n\n## 检查项\n${(m0.checks || []).map(c => `- [${c.done ? 'x' : ' '}] ${c.text}`).join('\n')}\n\n## 没做完的待办\n${rows({ milestone: m0.id }).map(line).join('\n') || '没有'}`;
      const m = todos.saveMilestone(d(), m0 ? '' : must(a.project).id, { ...a, id: m0?.id }); changed(); return `存了：${msLine(m)}`;
    },
  };

  const pageLine = p => `${short(p.id)} ${p.kind} ${p.title}（${[nameOf(p.pid), p.section, `${p.size ?? p.body.length} 字`, day(p.updatedAt), p.archived && '归档'].filter(Boolean).join('，')}）`;
  const pageRows = ({ project, kind, archived } = {}) => { const p = pick(project); return (p ? idsOf(p) : pages.pids(d())).flatMap(pid => pages.list(d(), pid)).filter(x => (!kind || x.kind === kind) && (archived ? true : !x.archived)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(x => ({ ...x, projectName: nameOf(x.pid) })); };
  const pageCalls = {
    list: async a => {
      if (a.q) { const p = pick(a.project), hit = await pages.search(d(), a.q, { only: p && idsOf(p), limit: Math.min(50, a.n || 15) }); return hit.length ? hit.map(h => `${pageLine(h.page)}\n  ${h.near}`).join('\n') : '没搜到'; }
      const list = pageRows(a), n = Math.min(300, a.n || 80);
      return list.length ? `${list.slice(0, n).map(pageLine).join('\n')}${list.length > n ? `\n还有 ${list.length - n} 页` : ''}` : '没有';
    },
    read: a => { const p = pick(a.project), x = pages.need(d(), a.id || a.title, p && idsOf(p)); return `编号 ${x.id}\n标题 ${x.title}\n${x.kind}，${nameOf(x.pid)}${x.section ? `，${x.section}` : ''}，第 ${x.version} 版，${x.updatedAt.slice(0, 10)}${x.archived ? '，归档了' : ''}\n\n${a.full ? x.body : clip(x.body, PAGE)}`; },
    write: a => { const p = pick(a.project), x = pages.write(d(), a, p?.id); changed(); return `存了：${x.title}（${short(x.id)}，第 ${x.version} 版）`; },
  };

  const act = (table, first) => async (a, who) => { const f = table[a?.action || first]; if (!f) throw new Error(`action 只能是 ${Object.keys(table).join(' / ')}`); return f(a || {}, String(who || '').trim() || '外部 agent'); };
  /** 搜记忆时顺带的几页：没归档的，给标题和一小段 */
  const near = async (q, scope) => {
    const p = scope && all().find(x => x.scope === scope || idsOf(x).includes(scope) || x.codes?.includes(scope)); if (scope && !p) return [];
    return (await pages.search(d(), q, { only: p && idsOf(p), limit: 6 })).filter(h => !h.page.archived).slice(0, 3).map(h => ({ id: h.page.id, title: h.page.title, body: h.near, kind: '页面', scope: nameOf(h.page.pid), status: h.page.kind }));
  };
  const moved = fn => async (...a) => { if (!todos.on(d())) throw new Error('待办和页面还没搬过来：数据目录里没有 todo 文件夹'); return fn(...a); };
  return { on: () => todos.on(d()), near, todo: moved(act(calls, 'list')), page: moved(act(pageCalls, 'list')), rows, row, pageRows, nameOf, idsOf };
}

const s = description => ({ type: 'string', description });
const TODO_TOOL = {
  name: 'todo',
  description: '项目的待办和里程碑，都在 Mass 里。用户说要做的事、做到一半发现的后续，记成待办，不要只在聊天里说；一件事一条，返工接着记在同一条。action：list 列（默认没做完的；q 搜，做完的也搜得到）/ get 接一条前先读，带说明、记录、相关页面和经验 / add 新建 / log 记做到哪、碰到什么，顺带改状态 / edit 改标题说明这些 / milestones 列里程碑 / milestone 读或改一个。要用户定、要用户亲手做、做完等用户看的，need 写 拍板 / 动手 / 验收，用户那边会排在最前。编号写前 8 位就行。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'get', 'add', 'log', 'edit', 'milestones', 'milestone'] }, project: s('项目名或代号；list 不写 = 所有项目'), id: s('编号'), q: s('list：搜什么，空格隔开的词都要有'),
    title: s('一句话说要做什么'), body: s('说明：要做什么、怎么算做完'), text: s('log：做到哪、碰到什么'), status: s('待办 / 进行中 / 搁置 / 完成；list 还可以 open / all；里程碑是 草拟 / 进行中 / 验收中 / 达成 / 放弃'),
    need: s('拍板 / 动手 / 验收；none = 不等了；list 里 any = 所有等用户的'), type: s(todos.TYPES.join(' / ')), priority: s('P0 先做 / P1 接下来；none = 拿掉'), group: s('分组'), milestone: s('里程碑编号；none = 拿掉'),
    after: s('前置待办的编号，逗号隔开；none = 拿掉'), page: s('相关页面的编号或标题'), replaces: s('add：代替哪条旧的，旧的自动搁置'), note: s('给玩家看的一句话，进更新日志'), kind: s('更新日志类型：新增 / 调整 / 修复 / 内部'),
    checks: { type: 'array', description: '里程碑的检查项 [{ text, done }]，整组替换', items: { type: 'object' } }, due: s('里程碑到期日 2026-12-31'), full: { type: 'boolean', description: 'get：长的也给全' }, n: { type: 'number', description: 'list：最多几条' },
  } },
};
const PAGE_TOOL = {
  name: 'page',
  description: '项目的页面：设定、规则、草稿，写的是现在是什么样，都在 Mass 里。改了规则、数值、设计就改对应的页，不要另写 md。action：list 列（q 搜正文）/ read 读 / write 写。写有两种：old + new 换一段（推荐，不怕别人同时在改）；body 整页换，要带读到的 version。没有这个标题就是新开一页，要写 project。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'read', 'write'] }, project: s('项目名或代号'), id: s('编号，前 8 位就行'), title: s('标题；write 带了 id 时是改标题'), q: s('list：搜什么'), kind: s('设定 / 规则 / 草稿'), section: s('分组'),
    old: s('write：现在正文里的一段原文，只能有一处'), new: s('write：换成什么'), body: s('write：整页正文（Markdown）'), version: { type: 'number', description: 'write body 时：读到的是第几版' }, archived: { type: 'boolean', description: 'write：归档 / 拿回来；list：归档的也列' },
    full: { type: 'boolean', description: 'read：特别长的也给全' }, n: { type: 'number' },
  } },
};

module.exports = { make, TODO_TOOL, PAGE_TOOL };
