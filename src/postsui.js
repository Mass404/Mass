// 房间里的岗位表和岗位设置框。岗位归项目：谁来坐、做什么、有什么边界都写在岗位上；装备在上岗的人的员工卡片里换。
(() => {
  const dlg = document.createElement('dialog');
  dlg.id = 'post-dialog';
  dlg.innerHTML = `<form method="dialog"><h2></h2>
    <label>名字<input name="name" maxlength="20" autocomplete="off"></label>
    <label>职业<select name="job"></select></label>
    <label>谁来坐<select name="bot"></select></label>
    <label>要做的<textarea name="note" rows="3" placeholder="这个岗位负责什么，换谁来都一样"></textarea></label>
    <div class="post-limits"><span>边界</span><span class="bd-pills"></span></div>
    <p class="error"></p>
    <menu><button type="button" class="link-quiet danger" data-del>删除岗位</button><button value="cancel" formnovalidate class="button subtle">取消</button><button value="save" class="button primary">保存</button></menu></form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form'), err = dlg.querySelector('.error'), del = dlg.querySelector('[data-del]');
  let list = [], post = null, limits = new Set();

  const STATE = { idle: '空闲', working: '干活中', waiting: '等你', offline: '那台不在线', paused: '停用', error: '出错' };
  let seats = new Map(), quota = {};
  async function load() {
    const [ps, t] = await Promise.all([call(window.mass.posts()), call(window.mass.team())]);
    list = ps; seats = new Map(t.bots.map(b => [b.id, b])); quota = t.quota || {};
    return list;
  }
  /** 这个人手上的活：在做的写哪件、多久了；派了还没接的也写。没活就不占这一行 */
  const DO = { running: '在做', rest: '等额度恢复', ask: '问你', queued: '还没接' };
  const doText = x => (x.off && x.state !== 'queued' ? '做到一半' : DO[x.state]);
  function doingHtml(b, projectId) {
    const x = b.doing?.[0];
    if (!x) return b.chat ? '<div class="post-doing"><b>在和你说话</b></div>' : '';
    const link = x.work && x.project === projectId ? ` data-act="p-work" data-work="${esc(x.work)}"` : '', more = b.doing.length - 1;
    return `<div class="post-doing s-${x.off ? 'off' : x.state}"${link} title="${esc(b.doing.map(y => `${doText(y)}：${y.title}`).join('\n'))}"><b>${doText(x)}${since(x.at)}${more ? `<i>后面还有 ${more} 件</i>` : ''}</b><span>${esc(x.title || '没写名字的活')}</span></div>`;
  }
  /** 一个项目的岗位表：在岗的一人一行，空岗并成一行，点名字安排人 */
  function html(projectId) {
    const room = projects.find(p => p.id === projectId)?.room, projRoom = ['dev', 'mass', 'legacy'].includes(room);
    const mine = list.filter(p => p.project === projectId), at = p => seats.get(p.bot);
    // 项目室：谁正在做这个项目，做完各回各的办公室
    const maintIds = new Set(room === 'legacy' ? window.MassMaint?.() || [] : []);
    const here = projRoom ? [...seats.values()].filter(b => b.at && (b.at === projectId || maintIds.has(b.at)) && !mine.some(p => p.bot === b.id)) : [];
    const doing = here.map(b => `<div class="post-row"><img src="../assets/team/c/face_${b.face ?? 0}.png" alt="" draggable="false"><span class="post-who">${esc(b.name)}<i>${esc(list.find(p => p.id === b.post)?.name || '')}</i></span><em class="hr-state s-${b.state}">${(b.off ? '下班了' : STATE[b.state]) || ''}</em></div>${doingHtml(b, projectId)}`).join('');
    const rows = mine.filter(at).map(p => {
      const b = at(p);
      return `<button type="button" class="post-row" data-post="${esc(p.id)}" title="${esc(p.note || '')}"><img src="../assets/team/c/face_${b.face ?? 0}.png" alt="" draggable="false"><span class="post-who">${esc(b.name)}<i>${esc(p.name)}</i></span><em class="hr-state s-${b.state}" title="${esc(MassQuota.tip(quota[b.id]))}">${(b.off ? '下班了' : STATE[b.state]) || ''}${b.state === 'paused' ? '' : MassQuota.tag(quota[b.id])}</em></button>${doingHtml(b, projectId)}`;
    }).join('');
    const free = mine.filter(p => !at(p));
    if (projRoom) return `<h3>正在做</h3>${doing || '<p class="muted">现在没人在做</p>'}${mine.length ? `<h3>人</h3>${rows}` : ''}${free.length ? `<div class="post-free"><span>空着</span>${free.map(p => `<button type="button" class="link-quiet" data-post="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>` : ''}`;
    return `<h3>人<button type="button" class="link-quiet h3-add" data-post="">＋ 加岗位</button></h3>${rows}${free.length ? `<div class="post-free"><span>空着</span>${free.map(p => `<button type="button" class="link-quiet" data-post="${esc(p.id)}" title="点一下安排人">${esc(p.name)}</button>`).join('')}</div>` : ''}`;
  }

  function drawLimits() {
    dlg.querySelector('.bd-pills').innerHTML = (appState.gear?.limits || []).map(l => `<button type="button" class="gp-chip bd-pill" data-limit="${esc(l.id)}" aria-pressed="${limits.has(l.id)}">${esc(l.name)}</button>`).join('');
  }
  async function open(projectId, id) {
    appState = await call(window.mass.state());
    await Promise.all([load(), loadBots()]);
    const p = projects.find(x => x.id === projectId);
    post = id ? list.find(x => x.id === id) : { id: '', project: projectId, name: '', job: '', limits: ['no-password'], note: '', gearAdd: [], gearOff: [], bot: '' };
    if (!post) return;
    limits = new Set(post.limits);
    dlg.querySelector('h2').textContent = `${p?.room === 'dev' || p?.room === 'mass' ? p.name : p?.roomTitle || ''} · ${id ? post.name : '加岗位'}`;
    form.note.value = post.note || '';
    form.elements.name.value = post.name;
    form.job.innerHTML = '<option value="">不设，装备自己配</option>' + (appState.gear?.jobs || []).filter(j => j.id !== 'lead').map(j => `<option value="${esc(j.id)}">${esc(j.name)}</option>`).join('');
    form.job.value = post.job || '';
    // 没上岗的排前面；已经在别的岗上的写明是从哪调来（一个人只上一个岗）
    const can = bots.filter(b => !b.lead && !b.paused).sort((a, b) => !!a.post - !!b.post);
    form.bot.innerHTML = '<option value="">先空着</option>' + can.map(b => `<option value="${esc(b.id)}">${esc(b.name)}${b.post && b.post.id !== post.id ? `（从 ${esc(b.post.label)} 调来）` : ''}</option>`).join('');
    if (post.bot && !can.some(b => b.id === post.bot)) form.bot.insertAdjacentHTML('beforeend', `<option value="${esc(post.bot)}">${esc(seats.get(post.bot)?.name || '')}（停用）</option>`);
    form.bot.value = post.bot || '';
    drawLimits();
    err.textContent = ''; del.hidden = !id; del.textContent = '删除岗位'; delete del.dataset.armed;
    dlg.showModal();
    form.elements.name.focus();
  }
  async function refresh() { await loadBots(); if (view === 'project') await renderProject(); if (view === 'hr') await MassHr.load(); }
  form.addEventListener('submit', async e => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    try {
      const saved = await call(window.mass.savePost({ id: post.id, project: post.project, name: form.elements.name.value, job: form.job.value, limits: [...limits], note: form.note.value, gearAdd: post.gearAdd, gearOff: post.gearOff }));
      post.id = saved.id;   // 存下了但人没安排上时，再点保存不会又多一个岗位
      if (form.bot.value !== (post.bot || '')) await call(window.mass.assignPost(saved.id, form.bot.value));
      dlg.close();
      await refresh();
    } catch (error) { err.textContent = error.message; }
  });
  // 选了职业还没起名：岗位就叫职业的名字
  form.job.addEventListener('change', () => { const n = form.elements.name, j = (appState.gear?.jobs || []).find(x => x.id === form.job.value); if (j && !n.value.trim()) n.value = j.name; });
  form.addEventListener('click', e => {
    const b = e.target.closest('[data-limit]');
    if (!b) return;
    if (limits.has(b.dataset.limit)) limits.delete(b.dataset.limit); else limits.add(b.dataset.limit);
    drawLimits();
  });
  del.addEventListener('click', async () => {
    if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = '再点一次删除'; return; }
    try { await call(window.mass.removePost(post.id)); dlg.close(); await refresh(); } catch (error) { err.textContent = error.message; }
  });
  $('#project').addEventListener('click', e => {
    const b = e.target.closest('[data-post]');
    if (b) open(proj.id, b.dataset.post).catch(error => toast(error.message));
  });
  // 一件事派给谁：专业办公室、编辑部、发行部的人哪个项目都接；再加上主管、没上岗的、这个项目自己的岗
  $('#project').addEventListener('change', async e => {
    if (!e.target.matches('.work-give')) return;
    const id = e.target.value;
    if (!id) return;
    e.target.value = '';
    try { await call(window.mass.teamAssign(id, proj.work)); toast(`派给「${seats.get(id)?.name || ''}」了`); await loadProjects(); } catch (error) { toast(error.message); }
  });
  const canDo = projectId => {
    const shared = new Set(['code', 'art', 'plan', 'test', 'editorial', 'publishing']), maintIds = new Set((window.MassMaint?.() || []));
    return [...seats.values()].filter(b => b.state !== 'paused').map(b => ({ b, p: list.find(p => p.id === b.post) })).filter(({ p }) => !p || p.project === projectId || shared.has(p.room) || (p.room === 'legacy' && maintIds.has(projectId))).sort((x, y) => (y.p?.project === projectId) - (x.p?.project === projectId));
  };
  function giveHtml(projectId) {
    const can = canDo(projectId);
    return can.length ? `<select class="work-give" aria-label="派给"><option value="">派给…</option>${can.map(({ b, p }) => `<option value="${esc(b.id)}">${esc(b.name)}${p ? ` · ${esc(p.name)}` : b.lead ? ' · 主管' : ''}</option>`).join('')}</select>` : '';
  }
  const crew = projectId => canDo(projectId).map(({ b, p }) => ({ id: b.id, name: b.name, post: p?.name || (b.lead ? '主管' : '') }));
  window.MassPosts = { load, html, doText, giveHtml, crew, open };
})();
