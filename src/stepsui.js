// 一件事的页面：左边步骤和要求，右边这件事的聊天；项目聊天室也在这里画（数据在 steps.js、room.js）。
// 不出滚动条：左边太长翻页（game.js 的 PAGES）；聊天只看最近的，滚轮往上翻。
window.MassSteps = (() => {
  const STATE = { todo: '没开始', doing: '在做', ask: '等回答', you: '等你', check: '待检查', done: '好了', redo: '要重做', broke: '断了', skip: '没做' };
  let st = { work: '', open: '', add: '', edit: '', record: false }, talk = { key: '', list: [], crew: [] }, flows = null, up = false;
  const typing = new Map();   // 项目 → 正在回的人
  const min = ms => Math.max(1, Math.round(ms / 60e3)), about = u => (u.hi < 90 * 60e3 ? (min(u.lo) === min(u.hi) ? `${min(u.lo)} 分钟` : `${min(u.lo)}～${min(u.hi)} 分钟`) : `${Math.max(1, Math.round(u.lo / 36e5))}～${Math.round(u.hi / 36e5)} 小时`);
  /** 这一步多久了、平常多久。s：{ state, from, askAt, held, usual, end, ms } */
  const usual = s => { const late = Date.now() - s.from - (s.held || 0) > s.usual.late; return `<span class="wk-usual${late ? ' late' : ''}">${late ? '比平常久，' : ''}平常 ${about(s.usual)}</span>`; };
  function time(s, bare) {
    if (s.state === 'doing') return `${since(s.from + (s.held || 0))}${s.usual && !bare ? usual(s) : ''}`;
    if (s.state === 'ask' && s.askAt) return since(s.askAt);
    if ((s.state === 'check' || s.state === 'done' || s.state === 'broke') && s.ms) return `<span class="run-time">${s.ms < 60e3 ? '不到 1 分钟' : spanText(s.ms)}</span>`;
    if ((s.state === 'todo' || s.state === 'redo') && s.usual) return `<span class="wk-usual">要 ${about(s.usual)}</span>`;
    return '';
  }
  const btn = (act, text, extra = '', cls = 'link-quiet') => `<button type="button" class="${cls}" data-wk="${act}" ${extra}>${text}</button>`;
  const who = s => (s.who ? `${s.who === '你' ? '' : avatar(s.who, 'xs')}<span>${esc(s.who)}</span>` : '<span class="muted">没定人</span>');
  const people = cur => `<select data-k="who" aria-label="谁做"><option value="">没定人</option>${['你', ...talk.crew.map(b => b.name)].map(n => `<option${n === cur ? ' selected' : ''}>${esc(n)}</option>`).join('')}${cur && cur !== '你' && !talk.crew.some(b => b.name === cur) ? `<option selected>${esc(cur)}</option>` : ''}</select>`;
  const form = (op, id, value, more = '', hint = '') => `<form class="wk-form" data-op="${op}" data-id="${esc(id)}"><input data-k="${op}-${esc(id)}" name="text" value="${esc(value)}" placeholder="${hint}" autocomplete="off">${more}<button type="submit" class="button primary">好</button>${btn('x', '取消')}</form>`;

  function stepRow(w, s, i) {
    const id = `data-id="${esc(s.id)}"`, open = w.status !== 'done', bot = s.who && s.who !== '你';
    if (st.edit === s.id) return form('step', s.id, s.text, people(s.who) + (s.state === 'todo' ? btn('drop', '去掉', id, 'link-quiet danger') : ''));
    const acts = !open ? '' : s.state === 'doing' || s.state === 'ask' ? doingOn(w.id).filter(d => d.id === s.key).map(d => d.act.replace(sayAct(d.id), '')).join('')
      : s.state === 'check' ? btn('ok', '没问题', id) + (bot ? btn('go', '重做', id) : '') : s.state === 'you' ? btn('ok', '做好了', id) : ['todo', 'redo', 'broke'].includes(s.state) && bot ? btn('go', s.state === 'todo' ? '派' : '重派', id) : '';
    const detail = st.open === s.id ? `<div class="wk-out">${s.out ? esc(s.out) : '还没交东西'}${s.rounds > 1 ? `<span class="muted">第 ${s.rounds} 轮</span>` : ''}${s.wait > 60e3 ? `<span class="muted">中间等回答 ${spanText(s.wait)}</span>` : ''}${open && !s.loose ? btn('edit', '改', id) : ''}</div>` : '';
    return `<div class="wk-row s-${s.state}" data-wk="open" ${id}><span class="wk-n">${s.state === 'done' ? '✓' : i + 1}</span><span class="wk-text">${esc(s.text)}${s.state === 'doing' && s.usual ? `<small>${usual(s)}</small>` : ''}</span><span class="wk-who">${who(s)}</span><span class="wk-state">${STATE[s.state]}</span><span class="wk-time">${time(s, true)}</span>${open ? `<span class="wk-acts">${acts}</span>` : ''}</div>${detail}`;
  }
  /** 左边：步骤、要求 */
  function plan(w) {
    const v = w.v, open = w.status !== 'done', on = v.brief.filter(b => b.on), planned = v.steps.some(s => !s.loose);
    const briefs = on.map(b => (st.edit === b.id ? form('brief', b.id, b.text, btn('strike', '划掉', `data-id="${esc(b.id)}"`, 'link-quiet danger')) : `<div class="wk-brief"${open ? ` data-wk="edit" data-id="${esc(b.id)}"` : ''}><span>${esc(b.text)}</span>${b.edited ? '<span class="muted">改过</span>' : ''}</div>`)).join('');
    return `<h3>步骤${open ? btn('add-step', '＋ 加一步', '', 'link-quiet h3-add') : ''}</h3>${v.steps.map((s, i) => stepRow(w, s, i)).join('')}${st.add === 'step' ? form('add-step', '', '', people(''), '做什么') : ''}
      ${open && !planned && st.add !== 'step' ? `<div class="wk-flows"><span class="muted">照现成的来</span>${(flows || []).map(f => btn('flow', esc(f), `data-f="${esc(f)}"`)).join('')}</div>` : ''}
      <h3>要求${open ? btn('add-brief', '＋ 加一条', '', 'link-quiet h3-add') : ''}</h3>${briefs}${st.add === 'brief' ? form('add-brief', '', '', '', '一句话写清楚') : ''}${!on.length && st.add !== 'brief' ? `<p class="muted">${open ? '还没写。在右边说也行，会记到这里' : '没写'}</p>` : ''}`;
  }
  function page(p, w, piece, extra) {
    if (st.work !== w.id) st = { work: w.id, open: '', add: '', edit: '', record: false };
    const total = usageText(sumUsage(w.events));
    return `<div class="wk"><header class="wk-head"><button class="link-quiet" data-act="p-back">‹ ${esc(p.name)}</button>${extra.title}</header>
      <div class="wk-main${st.record ? ' rec' : ''}">${st.record ? `<h3><button class="link-quiet" data-wk="record">‹ 返回</button>记录</h3>${extra.record()}` : `${extra.waits}${plan(w)}${extra.topic}`}</div>
      <aside class="wk-side">${talkHtml(p.id, w.id)}</aside>
      <footer class="pj-foot">${btn('record', `记录 ${w.events.length}`)}${extra.foot}${total ? `<span>${esc(total)}</span>` : ''}${w.interventions ? `<span>你介入 ${w.interventions} 次</span>` : ''}<button class="link-quiet wk-end" type="button" data-act="${w.status === 'done' ? 'p-reopen' : 'p-finish'}">${w.status === 'done' ? '重开' : '完成'}</button></footer></div>`;
  }

  // ---- 聊天
  function line(e, all) {
    const picked = e.redo && all.some(x => x.re === e.id && x.picked), clock = when(new Date(e.at).toISOString());
    const did = (e.did || []).map(d => `<div class="tk-did">${esc(d)}</div>`).join(''), redo = e.redo && !picked ? `<div class="tk-redo"><span>「${esc(e.redo.names.join('、'))}」已经做过了，要重做吗？</span>${btn('redo', '重做', `data-id="${esc(e.id)}" data-yes="1"`, 'button primary')}${btn('redo', '不用', `data-id="${esc(e.id)}"`)}</div>` : '';
    if (e.kind === 'sys') return `<div class="tk-sys">${esc(e.text)}${did}${redo}</div>`;
    const text = esc(e.text).replace(/\*\*(.+?)\*\*/g, '$1').replace(/@([^\s@，。！？,.!?：:]{1,12})/g, '<b class="tk-at">@$1</b>');
    return `<div class="tk${e.kind === 'user' ? ' me' : ''}">${avatar(e.who, 'sm')}<div><div class="tk-who">${esc(e.kind === 'user' ? '你' : e.who)}<span>${clock}</span></div><div class="tk-text">${text}</div>${did}${redo}${e.full ? '<div class="tk-did">来回够多了，先停在这。你说一句再接着聊</div>' : ''}</div></div>`;
  }
  const nowTyping = project => [...(typing.get(project) || [])];
  const talkBody = project => talk.list.map(e => line(e, talk.list)).join('') + (nowTyping(project).length ? `<div class="tk-sys">${esc(nowTyping(project).join('、'))} 正在回…</div>` : '') || '<p class="muted">还没有人说过话</p>';
  function talkHtml(project, work) {
    return `<div class="tk-list" data-project="${esc(project)}">${talkBody(project)}</div>
      <div class="tk-at-row">${talk.crew.map(b => `<button type="button" data-wk="at" data-n="${esc(b.name)}" title="${esc(b.name)}${b.post ? `，${esc(b.post)}` : ''}">${avatar(b.name, 'xs')}</button>`).join('')}<button type="button" class="link-quiet" data-wk="at" data-n="所有人">所有人</button></div>
      <form class="pw-note tk-form" data-work="${esc(work || 'room')}"><input autocomplete="off" placeholder="${work ? '说一句，或者改要求' : '说一句，@ 谁谁回'}" aria-label="说一句"></form>`;
  }
  async function load(project, work) {
    if (!flows) flows = await call(window.mass.stepFlows()).catch(() => []);
    const key = `${project}/${work || ''}`, r = await call(window.mass.roomList(project, work || ''));
    if (talk.key !== key) up = false;
    talk = { key, ...r }; seen(project);
  }
  const box = () => document.querySelector('#project .tk-list');
  function bottom() { const b = box(); if (b && !up) b.scrollTop = b.scrollHeight; }
  /** 有人说了话：只换聊天那一块，不动左边正在写的 */
  async function heard(project) {
    const b = box(); if (!b || b.dataset.project !== project || view !== 'project' || proj.id !== project) return;
    await load(project, proj.work); if (box() === b) { b.innerHTML = talkBody(project); bottom(); }
  }
  // 没看过的有几句：只记在这台
  const mark = p => +(localStorage.getItem(`room:${p}`) || 0), seen = p => { try { localStorage.setItem(`room:${p}`, String(Date.now())); } catch { /* 存不了就算了 */ } };
  const news = (project, last) => (last || 0) > mark(project);

  // ---- 点和写
  const run = async (fn, done) => { try { const r = await fn(); if (done) toast(typeof done === 'function' ? done(r) : done); st.edit = ''; st.add = ''; await loadInbox(); await loadProjects(); } catch (e) { toast(e.message); } };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('#project [data-wk]'); if (!b) return;
    const act = b.dataset.wk, id = b.dataset.id, w = proj.work, planOp = a => () => call(window.mass.stepPlan(w, a));
    if (act === 'open') { if (window.getSelection()?.toString()) return; st.open = st.open === id ? '' : id; return renderProject(); }
    if (act === 'x') { st.edit = ''; st.add = ''; return renderProject(); }
    if (act === 'edit') { st.edit = id; st.add = ''; return renderProject(); }
    if (act === 'add-step' || act === 'add-brief') { st.add = act.slice(4); st.edit = ''; return renderProject(); }
    if (act === 'record') { st.record = !st.record; return renderProject(); }
    if (act === 'at') { const i = document.querySelector('#project .tk-form input'); i.value = `${i.value}${i.value && !/\s$/.test(i.value) ? ' ' : ''}@${b.dataset.n} `; return i.focus(); }
    b.disabled = true;
    if (act === 'ok') return run(planOp({ op: 'ok', ids: [id] }));
    if (act === 'drop') return run(planOp({ op: 'drop', ids: [id] }));
    if (act === 'flow') return run(planOp({ op: 'set', flow: b.dataset.f }));
    if (act === 'go') return run(() => call(window.mass.stepGo(w, id)), r => `派给${r.name}了`);
    if (act === 'strike') return run(() => call(window.mass.stepBrief(w, { ops: [{ op: 'drop', id }] })));
    if (act === 'redo') return run(() => call(window.mass.roomRedo(proj.id, id, !!b.dataset.yes)));
  });
  document.addEventListener('submit', async e => {
    const f = e.target; if (!f.matches?.('#project .wk-form, #project .tk-form')) return;
    e.preventDefault(); const input = f.querySelector('input'), text = input.value.trim(), w = proj.work; if (!text) return;
    if (f.matches('.tk-form')) {
      const project = proj.id; input.value = ''; up = false;
      try { await call(window.mass.roomSay(project, w || '', text)); await heard(project); } catch (error) { if (!input.value) input.value = text; toast(error.message); }
      return;
    }
    const to = f.querySelector('select')?.value, op = f.dataset.op;
    if (op === 'add-step') return run(() => call(window.mass.stepPlan(w, { op: 'add', step: { text, who: to } })));
    if (op === 'step') return run(() => call(window.mass.stepPlan(w, { op: 'edit', id: f.dataset.id, text, to })));
    return run(() => call(window.mass.stepBrief(w, { ops: [op === 'brief' ? { op: 'edit', id: f.dataset.id, text } : { op: 'add', text }] })));
  });
  document.addEventListener('scroll', e => { const b = e.target; if (b.classList?.contains('tk-list')) up = b.scrollHeight - b.scrollTop - b.clientHeight > 40; }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && e.target.closest?.('.wk-form')) { e.stopPropagation(); st.edit = ''; st.add = ''; renderProject(); } }, true);
  window.mass.onEvent(e => {
    if (e.type === 'room') heard(e.project);
    if (e.type === 'synced' && box()) heard(proj.id);
    if (e.type === 'room-typing') { const s = typing.get(e.project) || new Set(); if (e.on) s.add(e.name); else s.delete(e.name); typing.set(e.project, s); const b = box(); if (b && b.dataset.project === e.project) { b.innerHTML = talkBody(e.project); bottom(); } }
  });
  return { page, load, talkHtml, bottom, time, news, STATE };
})();
