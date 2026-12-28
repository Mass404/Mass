// 「待办」页：左边按轻重排好的一列，等你的在最前；右边是点开的那一条。数据和规矩在 todos.js。
(() => {
  const page = $('#todo'), run = (op, a) => call(window.mass.plan(op, a));
  let data = null, proj = '', at = '', item = null, q = '', hits = null, open = new Set(), editing = '', armed = '', loading = null;
  const NEED = { 拍板: '等你拍板', 动手: '等你动手', 验收: '等你验收' }, DAY = 864e5;
  const ago = t => { const n = Math.floor((Date.now() - Date.parse(t)) / DAY); return n < 1 ? '今天' : n < 2 ? '昨天' : n < 60 ? `${n} 天前` : `${Math.floor(n / 30)} 个月前`; };
  const hid = r => data.projects.some(p => p.off && p.ids.includes(r.project));   // 收起来的项目：不混在「全部」里
  const inProj = r => (proj ? null : !hid(r)) ?? data.projects.find(p => p.id === proj)?.ids.includes(r.project);
  const live = r => r.state === '待办' || r.state === '进行中';

  const row = r => `<button type="button" class="td-row${r.id === at ? ' on' : ''}" data-act="pick" data-id="${esc(r.id)}"><span class="td-t">${esc(r.title)}</span>${r.need && r.state !== '完成' && hits ? `<em>${NEED[r.need].slice(2)}</em>` : r.waits ? '<i>等前置</i>' : ''}<span class="td-p">${proj ? esc(r.group) : esc(r.projectName)}</span><span class="td-d">${ago(r.doneAt || r.updatedAt)}</span></button>`;
  function sections() {
    const list = (hits || data.rows).filter(r => hits || inProj(r));
    if (hits) return [['找到的', list, true]];
    const act = list.filter(live), mine = act.filter(r => r.need), rest = act.filter(r => !r.need), p = x => rest.filter(r => r.state === '待办' && r.priority === x);
    const old = r => Date.now() - Date.parse(r.updatedAt) > 14 * DAY;   // 说在做、两周没动过的，不和真在做的混在一起
    const doing = rest.filter(r => r.state === '进行中');
    return [...['拍板', '动手', '验收'].map(k => [NEED[k], mine.filter(r => r.need === k), true, 'you']), ['在做的', doing.filter(r => !old(r)), true], ['先做', p('P0'), true], ['接下来', p('P1'), true], ['以后', p(''), !!proj], ['做到一半停着的', doing.filter(old), false], ['搁置的', list.filter(r => r.state === '搁置'), false], ['两周内做完的', list.filter(r => r.state === '完成').sort((a, b) => b.doneAt.localeCompare(a.doneAt)), false]].filter(s => s[1].length);
  }
  function drawList() {
    const box = page.querySelector('.td-list'), top = box.scrollTop;
    box.innerHTML = sections().map(([name, rows, on, cls]) => { const show = open.has(name) ? !on : on; return `<section class="${cls || ''}"><button type="button" class="td-h" data-act="fold" data-name="${name}" aria-expanded="${show}">${name}<b>${rows.length}</b></button>${show ? rows.map(row).join('') : ''}</section>`; }).join('') || `<p class="muted">${q ? '没搜到' : '没有待办'}</p>`;
    box.scrollTop = top;
  }
  function drawTop() {
    const act = data.rows.filter(live), all = act.filter(r => !hid(r)), n = p => act.filter(r => p.ids.includes(r.project)).length, list = data.projects.map(p => ({ ...p, n: n(p) })).filter(p => (p.n && !p.off) || p.id === proj).sort((a, b) => b.n - a.n);
    const chip = (id, name, c) => `<button type="button" class="mem-kind ${id === proj ? 'on' : ''}" data-act="proj" data-id="${esc(id)}">${esc(name)}<b>${c}</b></button>`;
    page.querySelector('.box-kinds').innerHTML = chip('', '全部', all.length) + list.map(p => chip(p.id, p.name, p.n)).join(''); asPick(page.querySelector('.box-kinds'), '哪个项目');
    const sel = page.querySelector('.td-add select'), was = sel.value; sel.hidden = !!proj;
    sel.innerHTML = data.projects.filter(p => !p.off).sort((a, b) => n(b) - n(a)).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); if (was) sel.value = was;
  }
  const pickOne = (k, label, list, cur) => `<label><span>${label}</span><select data-k="${k}">${list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  function drawItem() {
    const box = page.querySelector('.td-side');
    if (!item) { box.innerHTML = ''; return; }
    const i = item, top = box.querySelector('.td-body')?.scrollTop || 0, note = box.dataset.id === i.id ? box.querySelector('.td-note')?.value || '' : '';
    const ms = data.projects.find(p => p.ids.includes(i.project))?.milestones.filter(m => !['达成', '放弃'].includes(m.status) || m.id === i.milestone) || [], who = i.on?.list?.[0];
    box.dataset.id = i.id;
    box.innerHTML = editing === i.id ? `<form class="td-edit"><input name="title" value="${esc(i.title)}" maxlength="200" aria-label="标题" autocomplete="off"><textarea name="body" aria-label="说明" spellcheck="false">${esc(i.body)}</textarea><footer><button class="button primary">存下</button><button type="button" class="link-quiet" data-act="back">取消</button></footer></form>`
      : `<h2>${esc(i.title)}</h2><div class="td-set">${pickOne('status', '状态', ['待办', '进行中', '搁置', '完成'].map(x => [x, x]), i.state)}${pickOne('need', '等你', [['none', '不用'], ['拍板', '拍板'], ['动手', '动手'], ['验收', '验收']], i.need || 'none')}${pickOne('priority', '先后', [['none', '以后'], ['P0', '先做'], ['P1', '接下来']], i.priority || 'none')}${pickOne('type', '类型', [['none', '没定'], ...data.types.map(t => [t, t])], i.type || 'none')}${ms.length ? pickOne('milestone', '里程碑', [['none', '没挂'], ...ms.map(m => [m.id, m.title])], i.milestone || 'none') : ''}</div>
      <div class="td-body"><p class="td-from">${[esc(i.projectName), esc(i.group), who ? `${esc(who.name)} 在做` : ''].filter(Boolean).join('　')}</p>${i.after.length ? `<h4>前置</h4>${i.after.map(row).join('')}` : ''}<div class="md">${i.body ? window.MassDoc.doc(i.body) : '<p class="muted">没写说明</p>'}</div>
        ${i.pages.length ? `<h4>页面</h4>${i.pages.map(p => `<button type="button" class="link-quiet td-pg" data-act="page" data-id="${esc(p.id)}">${esc(p.title)}</button>`).join('')}` : ''}
        ${i.log.length ? `<h4>记录${i.total > i.log.length ? `（最近 ${i.log.length} 条）` : ''}</h4>${[...i.log].reverse().map(e => `<div class="td-log"><span>${esc(e.at.slice(5, 10))} ${esc(e.who)}</span><div class="md">${window.MassDoc.doc(e.text)}</div></div>`).join('')}` : ''}</div>
      <form class="td-say"><input class="td-note" placeholder="记一句" aria-label="记一句" autocomplete="off" value="${esc(note)}"></form>
      <footer>${i.state === '完成' ? '<button type="button" class="button subtle" data-act="reopen">重开</button>' : `<button type="button" class="button primary" data-act="done">${i.need === '验收' ? '没问题，做完了' : '做完了'}</button><select class="td-give" aria-label="交给谁做"${who ? ' disabled' : ''}><option value="">交给…</option>${bots.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>`}<button type="button" class="link-quiet" data-act="edit">改</button>${i.started ? '<button type="button" class="link-quiet" data-act="work">看过程</button>' : ''}</footer>`;
    const b = box.querySelector('.td-body'); if (b) b.scrollTop = top;
  }
  const busyTyping = () => editing || page.querySelector('.td-side')?.contains(document.activeElement) && document.activeElement.matches('input, select');
  async function load() {
    if (loading) return loading;
    loading = (async () => { data = await run('view'); if (at) item = await run('item', { id: at }).catch(() => null); })().finally(() => { loading = null; });
    await loading; if (view !== 'todo') return;
    drawTop(); drawList(); if (!busyTyping()) drawItem();
  }
  async function pick(id) { at = id; editing = ''; armed = ''; drawList(); item = await run('item', { id }); if (at === id) drawItem(); }
  const act = async (fn, said) => { try { await fn(); if (said) toast(said); } catch (e) { toast(e.message); } editing = ''; await load().catch(e => toast(e.message)); drawItem(); };
  let timer = 0;
  async function search() { const t = q.trim(); hits = t ? await run('search', { q: t, project: proj }).catch(e => { toast(e.message); return []; }) : null; if (q.trim() === t) drawList(); }

  page.innerHTML = `<div class="td-main"><header class="cal-head"><nav class="box-kinds"></nav><form class="td-add"><input placeholder="记一条" aria-label="记一条待办" maxlength="200" autocomplete="off"><select aria-label="记到哪个项目"></select></form><input class="td-q" type="search" placeholder="搜" aria-label="搜待办" autocomplete="off"></header>
    <div class="td-list"></div></div><div class="td-side"></div><button type="button" class="side-x" data-act="shut" aria-label="收起右边"><i class="mdl">&#xE711;</i></button>`;
  page.addEventListener('input', e => { if (e.target.matches('.td-q')) { q = e.target.value; clearTimeout(timer); timer = setTimeout(search, 200); } });
  page.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.matches('.td-add')) { const i = e.target.querySelector('input'), title = i.value.trim(); if (!title) return; const to = proj || e.target.querySelector('select').value; i.value = ''; return act(async () => { at = await run('add', { title, project: to }); }); }
    if (e.target.matches('.td-say')) { const i = e.target.querySelector('input'), text = i.value.trim(); if (!text) return; i.value = ''; i.blur(); return act(() => run('log', { id: at, text })); }
    if (e.target.matches('.td-edit')) { const f = new FormData(e.target); return act(() => run('edit', { id: at, title: f.get('title'), body: f.get('body') })); }
  });
  page.addEventListener('change', e => {
    const s = e.target;
    if (s.dataset.k) { s.blur(); return act(() => run('edit', { id: at, [s.dataset.k]: s.value })); }
    if (s.matches('.td-give') && s.value) { const b = s.value, name = s.selectedOptions[0].text; s.blur(); return act(() => call(window.mass.teamAssign(b, at)), `交给${name}了`); }
  });
  page.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'pick') return pick(b.dataset.id).catch(x => toast(x.message));
    if (a === 'fold') { const n = b.dataset.name; if (open.has(n)) open.delete(n); else open.add(n); return drawList(); }
    if (a === 'proj') { proj = b.dataset.id; drawTop(); page.querySelector('.td-list').scrollTop = 0; return q.trim() ? search() : drawList(); }
    if (a === 'shut') { at = editing = ''; item = null; drawList(); return drawItem(); }
    if (a === 'edit') { editing = at; drawItem(); return page.querySelector('.td-edit textarea').focus(); }
    if (a === 'back') { editing = ''; return drawItem(); }
    if (a === 'done') return act(() => run('log', { id: at, status: '完成', text: '' }));
    if (a === 'reopen') return act(() => run('log', { id: at, status: '待办', text: '' }));
    if (a === 'page') return window.MassPages.open(b.dataset.id);
    if (a === 'work') return openProject(item.project, item.id);
  });
  window.mass.onEvent(e => { if (view === 'todo' && ['plan', 'changed', 'synced'].includes(e?.type)) { clearTimeout(timer); timer = setTimeout(() => load().catch(() => {}), 400); } });
  window.MassTodo = { open: async (to = {}) => { showView('todo'); if (to.project !== undefined) proj = to.project; if (to.id) { at = to.id; editing = ''; } if (data) { drawTop(); drawList(); } try { await load(); drawItem(); } catch (e) { toast(e.message); } } };
})();
