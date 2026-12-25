// 轻界面的壳（用户 12-24：「想把它轻量化了，首先是界面」）。左边一列字，右边就是页面，没有大楼。
// 功能页还是原来那几页，这里只管三件事：左栏怎么排、「现在」这一页、大楼以前替别的页做的几件小事。
(() => {
  if (document.documentElement.dataset.theme !== 'light') return;
  const side = $('#side'), DAY = 864e5;
  document.body.classList.add('g-on', 'g-room', 'lite');   // rooms.css 的布局按 g-on、g-room 认

  // ---------------------------------------------------------------- 左栏
  const link = (id, text) => { const b = document.createElement('button'); b.id = id; b.className = 'nav-item'; b.innerHTML = `<span class="nav-label">${text}</span>`; return b; };
  const rel = link('rel-link', '发行'), box = link('box-link', '工具');
  rel.addEventListener('click', () => { leave(); window.MassRelease.open(); });
  box.addEventListener('click', () => { leave(); window.MassBox.open(); });
  function leave() { current = null; proj.id = null; renderProjects(); renderBots(); }
  $('#hr-link .nav-label').textContent = '团队';
  $('#brain-link .nav-label').textContent = '记忆';
  $('#team-link').hidden = true;
  $('#cal-link').after($('#hr-link'), rel, box);
  const team = document.createElement('div');
  team.className = 'side-group'; team.innerHTML = '<span>bot</span>';
  team.append($('#new-bot'));
  $('#bots').before(team);
  $('#open-settings').innerHTML = '设置';
  $('#lead-input').placeholder = '交给主管做的事';

  // ---------------------------------------------------------------- 大楼以前替别的页做的事
  const faces = new Map();
  window.MassGame = {
    offset: () => null,
    faceOf: name => faces.get(name) ?? null,
    go(kind) { if (kind === 'lobby') $('#inbox-link').click(); else if (kind === 'server') openSettings(); return true; },   // 去项目、去 bot 的，叫它的那边自己会开
    home: () => $('#inbox-link').click(),
    tools: openSettings,
    weather() {}, addRoom() {},
  };
  async function readFaces() {
    const r = await window.mass.team(), was = faces.size;
    if (!r.ok) return;
    faces.clear();
    for (const b of r.value.bots) { faces.set(b.name, b.face ?? 0); faces.set(b.id, b.face ?? 0); }
    if (faces.size !== was) { renderBots(); if (view === 'inbox') renderInbox(); }
  }

  // ---------------------------------------------------------------- 现在：等你的、接下来、在做的、项目
  let cal = null, repos = null, calAt = 0;
  const iso = t => new Date(t).toISOString().slice(0, 10), md = d => `${+d.slice(5, 7)}月${+d.slice(8)}日`;
  const gap = d => { const n = Math.round((Date.parse(d) - Date.parse(cal.date)) / DAY); return n === 0 ? '今天' : n === 1 ? '明天' : `${n} 天后`; };
  async function readMore() {
    calAt = Date.now();
    const [c, g] = await Promise.all([window.mass.calendar(iso(Date.now() - 45 * DAY), iso(Date.now() + 45 * DAY)), window.mass.repos('list', {})]);
    if (c.ok) cal = c.value;
    if (g.ok) repos = g.value;
    if (view === 'inbox' && !listMode) home();
  }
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
    const list = projects.filter(p => !ROOMS.has(p.room)), used = new Set();
    const rows = list.map(p => {
      const mine = (repos || []).filter(r => under(p, r)); for (const r of mine) used.add(r.path);
      const [cls, text] = mine.length ? git(mine.sort((a, b) => (b.count || b.ahead || 0) - (a.count || a.ahead || 0))[0]) : ['', ''];
      const last = (cal?.posts || []).filter(x => x.project === p.id).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)), day = last.filter(x => x.date === last[0].date);
      const post = last.length ? `${md(last[0].date)} 发了 ${[...new Set(day.map(x => x.platform || x.name))].join('、')}` : '';
      return `<button type="button" class="hm-row hm-p" data-home="proj" data-id="${esc(p.id)}"><span class="hm-t">${esc(p.name)}</span><span class="hm-g ${cls}">${text}</span><span class="hm-s">${esc(post)}</span><span class="hm-n">${p.open ? `${p.open} 件没做完` : ''}</span></button>`;
    });
    return rows.join('');
  }
  const ROOMS = new Set(['code', 'art', 'plan', 'test', 'legacy', 'intern', 'publishing']);   // 大楼里的房间，不是项目

  let shown = '';
  function home() {
    const page = $('#inbox-list'), drafts = new Map([...page.querySelectorAll('.run textarea')].map(t => [t.closest('.run').dataset.run, t.value])), typing = document.activeElement?.closest?.('.run')?.dataset.run;
    const mine = cardQueue().filter(r => r.type !== 'brain');
    mine.push(...inbox.filter(r => expanded.has(r.id) && r.type !== 'brain' && !mine.includes(r)));   // 点开就算看过，正看着的别让它消失
    const now = nowHtml();   // 先排它，等你的那几件（yourRows）是它顺手挑出来的
    const html = sect('等你的', mine.map(runRow).join('') + yourRows || '<p class="hm-none">没有要你处理的</p>')
      + sect('接下来', soonHtml())
      + sect('在做的', now || '<p class="hm-none">没有在做的</p>')
      + sect('项目', projHtml(), repos ? `<button type="button" class="link-quiet" data-home="git">${repos.length ? '代码仓库' : '加仓库，看哪些没同步'}</button>` : '');
    if (shown === html && page.firstElementChild?.classList.contains('hm')) return;
    shown = html; page.innerHTML = html;
    for (const [id, v] of drafts) { const t = page.querySelector(`.run[data-run="${CSS.escape(id)}"] textarea`); if (t) { t.value = v; if (id === typing) t.focus(); } }
    loadTraces();
    if (Date.now() - calAt > 60e3) readMore().catch(() => {});
  }
  $('#inbox-list').addEventListener('click', e => {
    const b = e.target.closest('[data-home]'); if (!b) return;
    const to = b.dataset.home;
    if (to === 'cal') $('#cal-link').click(); else if (to === 'git') { leave(); window.MassGit.open(); } else openProject(b.dataset.id);
  });
  window.MassLite = { home };

  // ---------------------------------------------------------------- 开张
  let timer = 0;
  window.mass.onEvent(e => {
    if (!['changed', 'synced'].includes(e?.type)) return;
    clearTimeout(timer); timer = setTimeout(() => { calAt = 0; readFaces().catch(() => {}); if (view === 'inbox') renderInbox(); }, 1500);
  });
  readFaces().catch(() => {});
  if (view === 'inbox') renderInbox();
  // 从桌面上的球点过来的：直接去那一页
  const go = to => { if (to?.project) openProject(to.project, to.work); else if (to?.page === 'settings') openSettings(); else if (to?.page === 'git') { leave(); window.MassGit.open(); } else if (to?.page === 'box') { leave(); window.MassBox.open(to.tab); } else if (to?.page) $(`#${to.page}-link`)?.click(); };
  window.mass.onEvent(e => { if (e?.type === 'big') { go(e.to); window.mass.orb('to'); } });
  window.mass.orb('to').then(async r => { if (!r.ok || !r.value) return; for (let i = 0; i < 50 && !projects.length; i++) await new Promise(f => setTimeout(f, 100)); go(r.value); });   // 项目读出来了才认得去哪
})();
