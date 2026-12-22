// 人事部：花名册。一屏看全所有 bot，勾几个一起换模型和思考强度、换电脑、停用；复制、离职、招人也在这里。
// 点名字开员工卡片（app.js 的 bot 编辑框）。状态、头像和「团队」页同一份数据（team:get）。
(() => {
  const page = $('#hr');
  page.innerHTML = `<div class="hr-row hr-head"><button type="button" class="hr-check" data-all aria-label="全选"></button><span></span><span>名字</span><span>在岗</span><span>模型</span><span>额度还剩</span><span>电脑</span><span>状态</span></div>
    <div class="hr-list"></div><div class="hr-foot"></div>`;
  const list = page.querySelector('.hr-list'), foot = page.querySelector('.hr-foot'), all = page.querySelector('[data-all]');
  const LABEL = { idle: '空闲', working: '干活中', waiting: '等你', offline: '那台不在线', paused: '停用', error: '出错' };
  const picked = new Set();
  let seats = new Map(), posts = [], quota = {}, mode = '', busyNow = false;   // mode：底栏开着哪个小表单（model / device / post / leave）

  let pop = null;   // 点了哪一行的哪一格：{ id, kind: post / model / effort / device, engine }

  // 免费档只坐实习生办公室，实习生办公室只坐免费档；没上岗的都能选，选了免费档就是实习生
  const isFree = m => (appState.free || []).includes(engineId(m));
  const fitModel = (b, m) => (b.lead ? !isFree(m) : !b.post || (posts.find(p => p.id === b.post.id)?.room === 'intern') === isFree(m));
  const fitPost = (b, p) => (p.room === 'intern') === isFree(b.model);
  const rows = () => [...bots].sort((a, b) => b.lead - a.lead || a.paused - b.paused);
  const jobsOf = b => {
    if (b.post) return esc(b.post.label);
    const names = b.jobs.map(id => appState.gear?.jobs.find(j => j.id === id)?.name).filter(Boolean);
    if (b.jobs.some(id => ['archivist', 'assistant'].includes(id))) return esc(names.join('、'));   // 公司岗位，不归哪个项目
    return b.lead ? '主管' : `<span class="hr-miss">没上岗</span>${names.length ? `<em class="hr-was">${esc(names.join('、'))}</em>` : ''}`;
  };
  function stateOf(b) {
    const s = b.paused ? 'paused' : seats.get(b.id)?.state || 'idle';
    const doing = s === 'working' && nowInfo.busy[b.id] ? runTask({ title: nowInfo.busy[b.id] }, 12) : '';
    const off = !b.paused && seats.get(b.id)?.off;
    return `<span class="hr-state s-${s}"${off ? ` title="${esc(off)}"` : ''}>${esc(off ? '下班了' : doing || LABEL[s])}</span>`;
  }
  const cell = (kind, html, tip, cls = '') => `<button type="button" class="hr-cell ${cls}" data-pop="${kind}" title="${tip}">${html}</button>`;
  // 强度：能选的都亮着，没设的写「默认」；这个模型没有档位就写明，不让点
  function effortCell(b) {
    if (!(appState.efforts?.[b.model] || []).length) return '<em class="hr-effort-tag none" title="这个模型没有强度可选">无强度</em>';
    return cell('effort', b.effort ? esc(EFFORT_TEXT[b.effort] || b.effort) : '默认', '换思考强度', `hr-effort-tag${b.effort ? '' : ' unset'}`);
  }
  // 候补：主模型用不了时顶上，要选别家的；正顶着的标出来
  const on = b => !!seats.get(b.id)?.standIn;
  const fallbackCell = b => b.intern ? '' : cell('fallback', b.fallback ? `${on(b) ? '候补中' : '候补'} ${esc(modelShort(b.fallback, b.device))}` : '选候补', b.fallback ? `主模型用不了时换它（${esc(b.fallback)}）` : '主模型用不了时谁顶上', `hr-fall${b.fallback ? '' : ' unset'}${on(b) ? ' on' : ''}`);
  // 点哪一格，就在那一格下面弹出能换的，点一下就换好
  const menu = page.appendChild(Object.assign(document.createElement('div'), { className: 'hr-pop', hidden: true }));
  function drawPop() {
    const b = pop && bots.find(x => x.id === pop.id), at = b && list.querySelector(`[data-id="${CSS.escape(b.id)}"] [data-pop="${pop.kind}"]`);
    menu.hidden = !at;
    if (!at) { pop = null; return; }
    const opt = (v, text, on) => `<button type="button" data-pick="${esc(v)}"${on ? ' class="on"' : ''}>${esc(text)}</button>`;
    let html = '';
    if (pop.kind === 'effort') html = opt('', '默认', !b.effort) + appState.efforts[b.model].map(v => opt(v, EFFORT_TEXT[v] || v, v === b.effort)).join('');
    if (pop.kind === 'device') { const devs = [{ id: '*', name: '每台电脑' }, ...appState.devices]; html = devs.map(d => opt(d.id, deviceLabel(d, devs), d.id === b.device)).join(''); }
    if (pop.kind === 'post') html = posts.filter(p => fitPost(b, p)).sort((x, y) => !!x.bot - !!y.bot).map(p => opt(p.id, p.label + (p.bot && p.bot !== b.id ? `（换下 ${bots.find(x => x.id === p.bot)?.name || ''}）` : ''), p.bot === b.id)).join('') + (b.post ? opt('', '下岗', false) : '');
    if (pop.kind === 'model' || pop.kind === 'fallback') {
      const back = pop.kind === 'fallback', cur = back ? b.fallback : b.model;
      const hidden = new Set(appState.hiddenModels || []), can = appState.models.filter(m => (!hidden.has(m) || m === cur) && (back ? !isFree(m) : fitModel(b, m)) && (!back || engineId(m) !== engineId(b.model)) && (!back || b.post?.id !== 'editorial-writer' || /gemini/i.test(m)));
      // Claude 的几点几跟着那台电脑装的 Claude Code 走：那台比别台旧，就说一声（12-23：Mass-PC 停在 5.5，看着像列表没更新）
      const mine = appState.devices.find(d => d.id === (b.device === '*' ? appState.device.id : b.device)), newest = appState.devices.map(d => d.claude || '').sort((x, y) => y.localeCompare(x, undefined, { numeric: true }))[0];
      const old = pop.engine === 'claude' && mine?.claude && mine.claude.localeCompare(newest, undefined, { numeric: true }) < 0;
      if (!can.some(m => engineId(m) === pop.engine)) pop.engine = can.length ? engineId(can[0]) : '';
      html = `<div class="hr-pop-eng">${Object.keys(ENGINES).filter(e => can.some(m => engineId(m) === e)).map(e => `<button type="button" data-eng="${e}"${e === pop.engine ? ' class="on"' : ''}>${esc(ENGINES[e])}</button>`).join('')}</div><div class="hr-pop-mod">${can.filter(m => engineId(m) === pop.engine).map(m => opt(m, modelShort(m, b.device), m === cur)).join('')}${back && cur ? opt('', '不要候补', false) : ''}${can.length ? '' : `<span>没有能选的，去机房点亮${b.post?.id === 'editorial-writer' ? '别家的 Gemini' : '别家的模型'}</span>`}${old ? `<span class="hr-pop-old">${esc(mine.name)} 的 Claude Code 旧了<br>去那台的设置里点更新<br>才有新型号</span>` : ''}</div>`;
    }
    menu.className = `hr-pop k-${pop.kind === 'fallback' ? 'model' : pop.kind}`;
    if (menu.dataset.html !== html) { menu.dataset.html = html; menu.innerHTML = html; }
    // 用 offset 算（窗口缩放时 getBoundingClientRect 对不上），放不下就往上弹
    let x = 0, y = 0; for (let n = at; n && n !== page; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    const below = y + at.offsetHeight + 4;
    menu.style.left = `${Math.max(0, Math.min(x, page.clientWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${below + menu.offsetHeight <= page.clientHeight ? below : Math.max(4, y - menu.offsetHeight - 4)}px`;
  }
  async function pick(v) {
    const { id, kind } = pop, b = bots.find(x => x.id === id);
    pop = null; drawPop();
    if (kind === 'post') {
      if (v ? b.post?.id === v : !b.post) return;
      await call(window.mass.assignPost(v || b.post.id, v ? id : ''));
      await load();
      return toast(v ? `「${b.name}」去${posts.find(p => p.id === v)?.label || ''}了` : `「${b.name}」下岗了`);
    }
    if ((b[kind] || '') === v) return;
    const r = await call(window.mass.patchBots([id], { [kind]: v }));
    await load();
    toast(r.failed[0] || r.notes?.[0] || `「${b.name}」换好了`);
  }
  function draw() {
    for (const id of [...picked]) if (!bots.some(b => b.id === id)) picked.delete(id);
    all.setAttribute('aria-pressed', String(!!bots.length && picked.size === bots.length));
    const html = rows().map(b => `<div class="hr-row${picked.has(b.id) ? ' on' : ''}${b.paused ? ' paused' : ''}" data-id="${esc(b.id)}">
      <button type="button" class="hr-check" aria-pressed="${picked.has(b.id)}" aria-label="选 ${esc(b.name)}"></button>
      <img class="hr-face" src="../assets/team/c/face_${seats.get(b.id)?.face ?? 0}.png" alt="" draggable="false">
      <span><button type="button" class="hr-name" title="打开员工卡片">${esc(b.name)}</button></span>
      ${b.lead || b.paused ? `<span>${jobsOf(b)}</span>` : cell('post', jobsOf(b), '换岗位')}<span class="hr-mod">${cell('model', esc(modelLabel(b.model, b.device)), `换模型（${esc(b.model)}）`)}${effortCell(b)}${fallbackCell(b)}</span>${b.intern ? '<span class="q-none" title="免费档没有查剩余的接口，用完了会显示「下班了」">免费，查不到剩多少</span>' : MassQuota.row(quota[b.id])}${cell('device', esc(b.deviceName || ''), '换电脑')}${stateOf(b)}</div>`).join('');
    if (list.dataset.html !== html) { list.dataset.html = html; list.innerHTML = html; MassQuota.paint(list); }
    drawPop();
    drawFoot();
  }
  function drawFoot() {
    const sel = bots.filter(b => picked.has(b.id));
    if (!sel.length) mode = '';
    const btn = (act, text, cls = '') => `<button type="button" class="button ${cls}" data-act="${act}">${text}</button>`;
    let html;
    if (mode === 'model') html = `<span>${sel.length} 个人换成</span><select class="hr-engine" aria-label="模型服务"></select><select class="hr-model" aria-label="模型"></select><select class="hr-effort" aria-label="思考强度"></select>${btn('save-model', '换', 'primary')}${btn('back', '取消', 'subtle')}`;
    else if (mode === 'device') html = `<span>${sel.length} 个人搬到</span><select class="hr-device" aria-label="电脑"></select>${btn('save-device', '搬', 'primary')}${btn('back', '取消', 'subtle')}`;
    else if (mode === 'post') html = `<span>${esc(sel[0].name)} 去</span><select class="hr-post" aria-label="岗位"></select>${btn('save-post', '安排', 'primary')}${sel[0].post ? btn('off-post', '下岗') : ''}${btn('back', '取消', 'subtle')}`;
    else if (mode === 'leave') html = `<span>${esc(sel.map(b => b.name).join('、'))} 离职？记忆和对话一起进回收站</span>${btn('save-leave', '确定离职', 'danger')}${btn('back', '取消', 'subtle')}`;
    else if (sel.length) html = `<span>选了 ${sel.length} 个</span>${sel.length === 1 && !sel[0].lead && !sel[0].paused ? btn('post', '安排岗位') : ''}${btn('model', '模型 / 强度')}${btn('device', '换电脑')}${sel.length === 1 ? btn('copy', '复制') : ''}${sel.every(b => b.paused) ? btn('resume', '复工') : btn('pause', '停用')}${btn('leave', '离职', 'danger')}`;
    else html = `<span class="muted">岗位、模型、强度、候补、电脑点一下就能换；勾几个可以一起换</span><i class="hr-gap"></i>${btn('hire', '＋ 招人', 'primary')}`;
    if (foot.dataset.html === html) return;   // 没变就不重画：正选着模型，别的 bot 状态变了不能把下拉冲掉
    foot.dataset.html = html; foot.innerHTML = html;
    if (mode === 'model') {
      const hidden = new Set(appState.hiddenModels || []), can = appState.models.filter(m => (!hidden.has(m) || sel.some(b => b.model === m)) && sel.every(b => fitModel(b, m)));
      const eng = foot.querySelector('.hr-engine'), mod = foot.querySelector('.hr-model');
      eng.innerHTML = Object.keys(ENGINES).filter(e => can.some(m => engineId(m) === e)).map(e => `<option value="${e}">${ENGINES[e]}</option>`).join('');
      eng.value = engineId(sel[0].model);
      const fill = () => { mod.innerHTML = can.filter(m => engineId(m) === eng.value).map(m => `<option value="${esc(m)}">${esc(modelShort(m, sel[0].device))}</option>`).join(''); if (can.includes(sel[0].model) && engineId(sel[0].model) === eng.value) mod.value = sel[0].model; levels(); };
      const eff = foot.querySelector('.hr-effort');
      // 强度的档位跟着模型走；这个模型没有档位可选就只剩「默认」
      function levels() {
        const have = appState.efforts?.[mod.value] || [], keep = eff.value || (sel.every(b => b.effort === sel[0].effort) ? sel[0].effort : '');
        eff.innerHTML = `<option value="">${have.length ? '强度默认' : '没有强度可选'}</option>` + have.map(v => `<option value="${esc(v)}">强度${esc(EFFORT_TEXT[v] || v)}</option>`).join('');
        eff.value = have.includes(keep) ? keep : '';
        eff.disabled = !have.length;
      }
      mod.addEventListener('change', levels);
      eng.addEventListener('change', fill); fill();
    }
    if (mode === 'post') {   // 缺人的排前面；有人的写明会把谁换下来
      const free = p => !p.bot, name = p => bots.find(b => b.id === p.bot)?.name || '';
      foot.querySelector('.hr-post').innerHTML = posts.filter(p => p.bot !== sel[0].id && fitPost(sel[0], p)).sort((a, b) => free(b) - free(a)).map(p => `<option value="${esc(p.id)}">${esc(p.label)}${free(p) ? '' : `（换下 ${esc(name(p))}）`}</option>`).join('');
    }
    if (mode === 'device') {
      const devs = [{ id: '*', name: '每台电脑' }, ...appState.devices];
      const box = foot.querySelector('.hr-device');
      box.innerHTML = devs.map(d => `<option value="${esc(d.id)}">${esc(deviceLabel(d, devs))}</option>`).join('');
      if (devs.some(d => d.id === sel[0].device)) box.value = sel[0].device;
    }
  }
  async function load() {
    const [, t, now, ps] = await Promise.all([loadBots(), call(window.mass.team()), call(window.mass.now()), call(window.mass.posts())]);
    posts = ps; quota = t.quota || {}; appState.modelIds = t.modelIds || {};
    seats = new Map(t.bots.map(b => [b.id, b]));
    nowInfo = now;
    if (view === 'hr') draw();
  }
  async function patch(change, said) {
    const r = await call(window.mass.patchBots([...picked], change));
    mode = '';
    if (!r.failed.length) picked.clear();
    await load();
    toast([r.done ? `${said} ${r.done} 个` : '', ...r.failed].filter(Boolean).join('；'));
  }
  async function seat(postId, botId, said) { await call(window.mass.assignPost(postId, botId)); mode = ''; picked.clear(); await load(); toast(said); }
  const ACTS = {
    post: () => { mode = 'post'; drawFoot(); },
    'save-post': () => { const b = bots.find(x => picked.has(x.id)), p = posts.find(x => x.id === foot.querySelector('.hr-post').value); return p && seat(p.id, b.id, `「${b.name}」去${p.label}了`); },
    'off-post': () => { const b = bots.find(x => picked.has(x.id)); return seat(b.post.id, '', `「${b.name}」下岗了`); },
    hire: () => openBotDialog(null),
    model: () => { mode = 'model'; drawFoot(); },
    device: () => { mode = 'device'; drawFoot(); },
    leave: () => { mode = 'leave'; drawFoot(); },
    back: () => { mode = ''; drawFoot(); },
    pause: () => patch({ paused: true }, '停用了'),
    resume: () => patch({ paused: false }, '复工了'),
    'save-model': () => patch({ model: foot.querySelector('.hr-model').value, effort: foot.querySelector('.hr-effort').value }, '换了'),
    'save-device': () => patch({ device: foot.querySelector('.hr-device').value }, '搬了'),
    copy: async () => {
      const b = await call(window.mass.copyBot([...picked][0]));
      picked.clear(); await load();
      toast(`多了「${b.name}」，记忆是空的`);
    },
    'save-leave': async () => {
      const gone = [], failed = [];
      for (const id of [...picked]) {
        const name = bots.find(b => b.id === id)?.name;
        try { await call(window.mass.removeBot(id)); gone.push(name); picked.delete(id); } catch (error) { failed.push(error.message); }
      }
      mode = '';
      toast([gone.length ? `${gone.join('、')} 离职了，回收站里还找得回来` : '', ...failed].filter(Boolean).join('；'));
      await load();
    },
  };
  document.addEventListener('click', e => { if (pop && !e.target.closest('.hr-pop, [data-pop]')) { pop = null; drawPop(); } });
  page.addEventListener('click', async e => {
    const eng = e.target.closest('[data-eng]'), choice = e.target.closest('[data-pick]'), spot = e.target.closest('[data-pop]');
    if (eng) { e.stopPropagation(); pop.engine = eng.dataset.eng; return drawPop(); }
    if (choice) {
      if (busyNow) return;
      busyNow = true;
      try { await pick(choice.dataset.pick); } catch (error) { toast(error.message); } finally { busyNow = false; }
      return;
    }
    if (spot) {
      const id = spot.closest('.hr-row').dataset.id, kind = spot.dataset.pop;
      pop = pop?.id === id && pop.kind === kind ? null : { id, kind, engine: engineId(bots.find(b => b.id === id).model) };
      return drawPop();
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      if (busyNow) return;
      busyNow = true;
      try { await ACTS[act.dataset.act](); } catch (error) { toast(error.message); } finally { busyNow = false; }
      return;
    }
    if (e.target.closest('[data-all]')) {
      if (picked.size === bots.length) picked.clear(); else for (const b of bots) picked.add(b.id);
      mode = ''; return draw();
    }
    const row = e.target.closest('.hr-list .hr-row');
    if (!row) return;
    const id = row.dataset.id;
    if (e.target.closest('.hr-name')) return openBotDialog(bots.find(b => b.id === id));
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    mode = ''; draw();
  });
  $('#hr-link').addEventListener('click', async () => {
    current = null; renderProjects(); picked.clear(); mode = ''; pop = null;
    showView('hr'); renderBots();
    try { appState = await call(window.mass.state()); await load(); window.mass.quota().catch(() => {}); } catch (error) { toast(error.message); }
  });
  let timer = 0;
  window.mass.onEvent(e => {
    if (view !== 'hr' || !['changed', 'synced', 'busy', 'idle'].includes(e?.type) || timer) return;
    timer = setTimeout(() => { timer = 0; load().catch(() => {}); }, 300);
  });
  window.MassHr = { load };
})();
