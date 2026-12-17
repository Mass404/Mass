// 开发用的样子：「团队」页。只有非打包版设了 MASS_DEV_BADGES=<套名> 才会被 main.js 注入，数据全是页面里造的，不派活、不跑模型。
// 这个文件是几套样子共用的底座：造数、侧栏入口、视图切换、拖拽；具体长相在 team-<套名>.js / .css，素材在 assets/team/<套名>/。
(() => {
  const variant = document.currentScript.dataset.variant;

  const T = window.MassTeam = {
    bots: [
      { id: 'lead', name: '主管', duty: '接需求、拆活、审交回', model: 'Opus 5.5', pc: 'Mass-PC', state: 'working', progress: .38, cost: 6.42, done: 7, hue: 158, scene: 'rays', lead: true,
        recent: [['拆「工牌」这件事', 'run', 1.18], ['审 0.1.65 更新说明', 'ok', .64], ['催剪辑交预告片', 'ok', .21], ['整理本周待验收', 'ok', .87]] },
      { id: 'ke', name: '老克', duty: '写代码、查资料、实测', model: 'Sonnet 5.5', pc: 'Mass-PC', state: 'working', progress: .71, cost: 4.87, done: 5, hue: 24, scene: 'hills',
        recent: [['团队页出两套样子', 'run', 1.93], ['交回附件查密钥', 'ok', 1.41], ['jobs-test 提速', 'ok', .92], ['双开测跨设备停止', 'ok', .61]] },
      { id: 'write', name: '写手', duty: '更新说明、公告、帖子', model: 'DeepSeek V4', pc: 'Mass-PC', state: 'idle', cost: .38, done: 3, hue: 268, scene: 'waves',
        recent: [['0.1.65 更新说明', 'ok', .12], ['Steam 周末公告', 'ok', .15], ['回达人邮件草稿', 'ok', .06], ['小红书配文', 'ok', .05]] },
      { id: 'code', name: '码农', duty: '跑脚本、修 bug、发版', model: 'GPT-6 Codex', pc: 'Mass-PC', state: 'waiting', cost: 2.15, done: 2, hue: 205, scene: 'stars',
        recent: [['0.1.66 要不要现在发', 'ask', .44], ['修托盘重影', 'ok', .98], ['导出崩溃日志', 'ok', .73]] },
      { id: 'cut', name: '剪辑', duty: '预告片、短视频、封面', model: 'Sonnet 5.5', pc: 'ZimaPC', state: 'offline', cost: 0, done: 0, hue: 330, scene: 'bricks',
        recent: [['联机预告 30 秒版', 'ok', 1.27], ['B 站封面三张', 'ok', .48], ['实机录屏粗剪', 'ok', .83]] },
      { id: 'review', name: '审稿', duty: '挑夸大、空话、不准的地方', model: 'Haiku 5.5', pc: 'Mass-PC', state: 'error', cost: .91, done: 4, hue: 46, scene: 'checks',
        recent: [['审商店页长描述', 'bad', .19], ['审公众号文章', 'ok', .31], ['审更新说明', 'ok', .22], ['审小红书配文', 'ok', .19]] },
    ],
    todos: [
      { id: 't1', title: '桌宠 1.3 的更新公告', from: '桌宠' },
      { id: 't2', title: '查手柄震动不停的反馈', from: 'HvZ' },
      { id: 't3', title: '商店页换五张新截图', from: 'Crawler' },
      { id: 't4', title: '周五直播的预热短视频', from: '宣发' },
      { id: 't5', title: '设置页深色下对比度太低', from: 'Mass' },
    ],
    render: () => {},
    assign(botId, todoId) {
      const b = T.bots.find(x => x.id === botId), i = T.todos.findIndex(x => x.id === todoId);
      if (!b || i < 0) return;
      const [t] = T.todos.splice(i, 1);
      b.recent.unshift([t.title, 'run', 0]);
      b.recent.length = Math.min(b.recent.length, 4);
      if (b.state !== 'working') { b.state = 'working'; b.progress = .06; }
      T.render();
    },
  };

  // ------------------------------------------------ 入口与视图
  const nav = document.createElement('button');
  nav.id = 'team-link';
  nav.className = 'nav-item';
  nav.innerHTML = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="4.5" width="11" height="13" rx="2"/><path d="M8 2.5v2h4v-2"/><circle cx="10" cy="9.5" r="1.8"/><path d="M7.5 14h5"/></svg><span class="nav-label">团队</span>';
  $('#inbox-link').after(nav);
  const page = document.createElement('section');
  page.id = 'team';
  page.hidden = true;
  $('#main').append(page);
  T.page = page;

  const baseShow = showView;
  showView = v => {
    baseShow(v);
    page.hidden = v !== 'team';
    nav.classList.toggle('active', v === 'team');
    document.body.classList.toggle('team-on', v === 'team');
    if (v === 'team') { $('#empty').hidden = true; T.render(); }
  };
  nav.addEventListener('click', () => { current = null; showView('team'); renderBots(); });
  const baseBots = renderBots;
  renderBots = () => {
    bots = T.bots.map(b => ({ id: b.id, name: b.name, duty: b.duty }));
    baseBots();
    if (view === 'team') $('#empty').hidden = true;
  };
  renderBots();

  // ------------------------------------------------ 拖待办到某个 bot 上。套里的目标元素写 data-drop="<bot id>"，待办写 data-todo="<id>"
  let drag = null;
  const mark = el => {
    if (drag.over === el) return;
    drag.over?.classList.remove('catch', 'deny');
    drag.over = el;
    const no = el && T.bots.find(b => b.id === el.dataset.drop).state === 'offline';
    el?.classList.add(no ? 'deny' : 'catch');
    drag.ghost.classList.toggle('denied', !!no);
    drag.ghost.classList.toggle('over', !!el && !no);
  };
  page.addEventListener('pointerdown', e => {
    const src = e.target.closest('[data-todo]');
    if (!src || e.button !== 0 || drag) return;
    e.preventDefault();
    const r = src.getBoundingClientRect(), ghost = src.cloneNode(true);
    ghost.removeAttribute('data-todo');
    ghost.classList.add('ghost');
    ghost.style.setProperty('--w', r.width + 'px');
    document.body.append(ghost);
    drag = { src, ghost, dx: e.clientX - r.left, dy: e.clientY - r.top, over: null };
    src.classList.add('lifted');
    page.classList.add('dragging');
    move(e);
  });
  function move(e) {
    if (!drag) return;
    drag.ghost.style.setProperty('--x', e.clientX - drag.dx + 'px');
    drag.ghost.style.setProperty('--y', e.clientY - drag.dy + 'px');
    mark(document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]') || null);
  }
  function end(e) {
    if (!drag) return;
    const d = drag;
    const hit = e.type === 'pointerup' && d.over?.classList.contains('catch') ? d.over.dataset.drop : null;
    d.over?.classList.remove('catch', 'deny');
    d.ghost.remove();
    d.src.classList.remove('lifted');
    page.classList.remove('dragging');
    drag = null;
    if (hit) T.assign(hit, d.src.dataset.todo);
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);

  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `dev/team-${variant}.css` }));
  document.body.append(Object.assign(document.createElement('script'), { src: `dev/team-${variant}.js` }));
})();
