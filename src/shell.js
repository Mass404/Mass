// 大窗口的壳：左边一列字，右边就是页面。只管两件事：左栏怎么排、「现在」这一页。
(() => {
  const side = $('#side'), DAY = 864e5;

  // ---------------------------------------------------------------- 左栏
  const link = (id, text) => { const b = document.createElement('button'); b.id = id; b.className = 'nav-item'; b.innerHTML = `<span class="nav-label">${text}</span>`; return b; };
  const todo = link('todo-link', '待办'), pgs = link('pages-link', '页面'), ent = link('entry-link', '条目'), rel = link('rel-link', '发行'), box = link('box-link', '工具'), ai = link('ai-link', 'AI');
  todo.addEventListener('click', () => { leave(); window.MassTodo.open(); });
  pgs.addEventListener('click', () => { leave(); window.MassPages.open(); });
  ent.addEventListener('click', () => { leave(); window.MassEntry.open(); });
  rel.addEventListener('click', () => { leave(); window.MassRelease.open(); });
  box.addEventListener('click', () => { leave(); window.MassBox.open(); });
  ai.addEventListener('click', () => { leave(); window.MassAi.open(); });
  function leave() { current = null; proj.id = null; renderProjects(); renderBots(); }
  $('#hr-link .nav-label').textContent = '团队';
  $('#brain-link .nav-label').textContent = '记忆';
  todo.hidden = pgs.hidden = ent.hidden = true;
  const entryOn = () => { window.mass.entry('on').then(r => { ent.hidden = !(r.ok && r.value); }); };   // 这台电脑上有搬过来的游戏才有
  entryOn();
  const planOn = () => { if (todo.hidden) window.mass.plan('on').then(r => { todo.hidden = pgs.hidden = !(r.ok && r.value); }); };   // 数据搬进来才有这两页；另一台搬的，同步到就出来
  planOn();
  // 三段（12-28 重排）：每天看的在上，项目在中间，隔几天才动一次的收成底下一小块。新建 bot 在「团队」页里
  $('#cal-link').after(todo, pgs, rel, $('#bots'));
  $('#new-bot').remove();
  const more = document.createElement('div'); more.id = 'side-more'; more.append($('#hr-link'), ai, box, $('#brain-link'), ent, $('#open-settings'));
  $('#side footer').prepend(more);
  $('#open-settings').innerHTML = '设置';
  $('#lead-input').placeholder = '跟助理说';

  // ---------------------------------------------------------------- 谁是哪颗星球
  const faces = new Map();
  async function readFaces() {
    const r = await window.mass.team(), was = faces.size;
    if (!r.ok) return;
    faces.clear();
    for (const b of r.value.bots) { faces.set(b.name, b.look ?? 0); faces.set(b.id, b.look ?? 0); }
    if (faces.size !== was) { renderBots(); if (view === 'inbox') renderInbox(); }
  }

  // ---------------------------------------------------------------- 现在：等你的、接下来、在做的、项目
  let cal = null, repos = null, asked = null, calAt = 0;
  const iso = t => new Date(t).toISOString().slice(0, 10), md = d => `${+d.slice(5, 7)}月${+d.slice(8)}日`;
  const gap = d => { const n = Math.round((Date.parse(d) - Date.parse(cal.date)) / DAY); return n === 0 ? '今天' : n === 1 ? '明天' : `${n} 天后`; };
  async function readMore() {
    calAt = Date.now();
    // 各查各的，谁先回来谁先画：仓库要一个个问 git，最慢
    const one = (p, put) => p.then(r => { if (!r.ok) return; put(r.value); if (view === 'inbox' && !listMode) home(); });
    await Promise.all([one(window.mass.plan('needs'), v => { asked = v; }), one(window.mass.calendar(iso(Date.now() - 45 * DAY), iso(Date.now() + 45 * DAY)), v => { cal = v; }), one(window.mass.repos('list', {}), v => { repos = v; })]);
  }
  /** 待办里等你的：在这里只占一行，点了去待办页一条条看 */
  const askedHtml = () => (asked?.length ? `<button type="button" class="hm-row" data-home="todo"><span class="hm-day">待办</span><span class="hm-t">${asked.map(([k, n]) => `${n} 条等你${k}`).join('，')}</span><span class="hm-n"></span></button>` : '');
  const sect = (name, html, extra = '') => (html ? `<section class="hm"><h2>${name}${extra}</h2>${html}</section>` : '');
  function soonHtml() {
    if (!cal) return '';
    return cal.items.filter(i => i.state !== 'done' && i.date >= cal.date).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4)
      .map(i => `<button type="button" class="hm-row" data-home="cal"><span class="hm-day">${md(i.date)}</span><span class="hm-t">${esc(i.title)}</span><span class="hm-n">${gap(i.date)}</span></button>`).join('');
  }
  /** 哪个仓库是这个项目的：仓库在它的文件夹里 */
  const under = (p, r) => (p.places || []).flatMap(x => x.dirs).concat(p.dirs || []).some(d => { const a = d.toLowerCase().replace(/[\\/]+/g, '/'), b = r.path.toLowerCase().replace(/[\\/]+/g, '/'); return b === a || b.startsWith(a + '/') || a.startsWith(b + '/'); });
  const git = r => (r.error || r.fail ? ['bad', '读不出来'] : r.count ? ['wait', `${r.count} 个没提交`] : r.behind ? ['wait', `少 ${r.behind} 次`] : r.ahead && r.remote ? ['wait', `${r.ahead} 次没推`] : r.remote ? ['', '已同步'] : ['wait', '只在本机']);
  function projHtml() {
    const list = projects.filter(p => !ROOMS.has(p.room) && !p.off), used = new Set();
    const rows = list.map(p => {
      const mine = (repos || []).filter(r => under(p, r)); for (const r of mine) used.add(r.path);
      const [cls, text] = mine.length ? git(mine.sort((a, b) => (b.count || b.ahead || 0) - (a.count || a.ahead || 0))[0]) : ['', ''];
      const last = (cal?.posts || []).filter(x => x.project === p.id).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)), day = last.filter(x => x.date === last[0].date);
      const post = last.length ? `${md(last[0].date)} 发了 ${[...new Set(day.map(x => x.platform || x.name))].join('、')}` : '';
      return `<button type="button" class="hm-row hm-p" data-home="proj" data-id="${esc(p.id)}"><span class="hm-t">${esc(p.name)}</span><span class="hm-g ${cls}">${text}</span><span class="hm-s">${esc(post)}</span><span class="hm-n">${p.open ? `${p.open} 件没做完` : ''}</span></button>`;
    });
    return rows.join('');
  }
  const ROOMS = new Set(['intern', 'publishing']);   // 不是项目：零活、发行有自己的入口

  let shown = '';
  function home() {
    const page = $('#inbox-list'), drafts = new Map([...page.querySelectorAll('.run textarea')].map(t => [t.closest('.run').dataset.run, t.value])), typing = document.activeElement?.closest?.('.run')?.dataset.run;
    const mine = cardQueue();
    mine.push(...inbox.filter(r => expanded.has(r.id) && !mine.includes(r)));   // 点开就算看过，正看着的别让它消失
    const now = nowHtml();   // 先排它，等你的那几件（yourRows）是它顺手挑出来的
    const html = sect('等你的', askedHtml() + mine.map(runRow).join('') + yourRows || '<p class="hm-none">没有要你处理的</p>')
      + sect('接下来', soonHtml())
      + sect('在做的', now || '<p class="hm-none">没有在做的</p>')
      + sect('项目', projHtml(), repos ? `<button type="button" class="link-quiet" data-home="git">${repos.length ? '代码仓库' : '加仓库，看哪些没同步'}</button>` : '');
    if (shown === html && page.firstElementChild?.classList.contains('hm')) return;
    shown = html; page.innerHTML = html;
    fold();
    for (const [id, v] of drafts) { const t = page.querySelector(`.run[data-run="${CSS.escape(id)}"] textarea`); if (t) { t.value = v; if (id === typing) t.focus(); } }
    loadTraces();
    if (Date.now() - calAt > 60e3) readMore().catch(() => {});
  }
  /** 等你的一多就把后面几段全压到看不见的地方：先摆 7 件，点开的那件一直在 */
  let every = false;
  function fold() {
    const box = $('#inbox-list .hm'), rows = box ? [...box.children].filter(x => x.matches('.now-row, .run')) : [], rest = every ? [] : rows.slice(7).filter(x => !x.matches('.open')); if (rows.length < 10) return;
    for (const r of rest) r.hidden = true;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'hm-all'; b.textContent = every ? '收起' : `还有 ${rest.length} 件`; b.onclick = () => { every = !every; shown = ''; home(); }; box.append(b);
  }
  $('#inbox-list').addEventListener('click', e => {
    const b = e.target.closest('[data-home]'); if (!b) return;
    const to = b.dataset.home;
    if (to === 'cal') $('#cal-link').click(); else if (to === 'todo') { leave(); window.MassTodo.open({ project: '' }); } else if (to === 'git') { leave(); window.MassGit.open(); } else openProject(b.dataset.id);
  });
  window.MassLite = { home, faceOf: name => faces.get(name) ?? null };

  // ---------------------------------------------------------------- 开张
  let timer = 0;
  window.mass.onEvent(e => {
    if (!['changed', 'synced', 'plan'].includes(e?.type)) return;
    if (e.type !== 'changed') { planOn(); entryOn(); }
    clearTimeout(timer); timer = setTimeout(() => { calAt = 0; readFaces().catch(() => {}); if (view === 'inbox') renderInbox(); }, 1500);
  });
  readFaces().catch(() => {});
  if (view === 'inbox') renderInbox();
  // 从桌面上的球点过来的：直接去那一页
  const go = to => { if (to?.project) openProject(to.project, to.work); else if (to?.page === 'settings') openSettings(); else if (to?.page === 'git') { leave(); window.MassGit.open(); } else if (to?.page === 'ai') { leave(); window.MassAi.open(to.id); } else if (to?.page === 'todo') { leave(); window.MassTodo.open(to); } else if (to?.page === 'pages') { leave(); window.MassPages.open(to.id, to.project); } else if (to?.page === 'box') { leave(); window.MassBox.open(to.tab); } else if (to?.page) $(`#${to.page}-link`)?.click(); };
  window.mass.onEvent(e => { if (e?.type === 'big') { go(e.to); window.mass.orb('to'); } });
  window.mass.orb('to').then(async r => { if (!r.ok || !r.value) return; for (let i = 0; i < 50 && !projects.length; i++) await new Promise(f => setTimeout(f, 100)); go(r.value); });   // 项目读出来了才认得去哪
})();
