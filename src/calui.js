// 日历页：左边月历，右边选中那天。顶栏「日历」按钮打开。数据和规矩在 calendar.js。
(() => {
  const page = $('#cal'), DAY = 864e5;
  const months = new Map();   // 看过的月份：翻回去立刻有东西，同时重新拿
  let data = null, month = '', picked = '', editing = null, page0 = 0, seq = 0;
  const iso = ms => new Date(ms).toISOString().slice(0, 10), ms = d => Date.parse(d + 'T00:00:00Z');
  const WD = '日一二三四五六', weekday = d => WD[new Date(ms(d)).getUTCDay()];
  const nice = d => `${+d.slice(5, 7)}月${+d.slice(8)}日 周${weekday(d)}`;
  /** 这个月要画的几个整周，周一开头 */
  function range(m) {
    const first = ms(m + '-01'), start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
    const last = Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0), end = last + (7 - (new Date(last).getUTCDay() || 7)) * DAY;
    return [iso(start), iso(end)];
  }
  const shift = (m, n) => iso(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).slice(0, 7);

  async function load() {
    const my = ++seq;
    if (!month) {   // 先问今天是几号：按所在地算，不能用电脑的
      const d = iso(Date.now()), t = await call(window.mass.calendar(d, d));
      if (my !== seq) return;
      month = t.date.slice(0, 7); picked = t.date;
    }
    if (data && data.month !== month) {   // 翻月：格子马上换，内容随后到
      data = months.get(month) || { ...data, month, items: [], posts: [], routine: [] };
      draw();
    }
    const want = month, r = await call(window.mass.calendar(...range(want)));
    if (my !== seq) return;   // 连着翻月：只认最后一次
    data = { ...r, month: want };
    months.set(want, data);
    badge(r.due);
    draw();
  }

  const where = e => [e.platform, e.projectName].filter(Boolean).join(' · ');
  const chip = e => `<button type="button" class="cal-e ${e.state}" draggable="true" data-id="${esc(e.id)}" title="${esc([e.time, e.title, where(e)].filter(Boolean).join('　'))}"><span>${esc(e.title)}${e.platform ? ` ${esc(e.platform)}` : ''}</span>${e.time ? `<i>${esc(e.time)}</i>` : ''}</button>`;
  /** 一天里同一件事发了几处，合成一条 */
  const sentOn = d => {
    const by = new Map();
    for (const p of data.posts) if (p.date === d) (by.get(p.work) || by.set(p.work, { ...p, all: [] }).get(p.work)).all.push(p);
    return [...by.values()].map(g => ({ ...g, names: [...new Set(g.all.map(p => p.name))].join('、'), tip: g.all.map(p => `${p.time} ${p.name}`).join('　') }));
  };
  const sent = g => `<span class="cal-e sent" title="${esc(`${g.title}　已发 ${g.tip}`)}"><span>已发 ${esc(g.names)}</span></span>`;
  function draw() {
    if (!data || view !== 'cal') return;
    const [from, to] = range(month), days = [];
    for (let t = ms(from); t <= ms(to); t += DAY) days.push(iso(t));
    const on = (list, d) => list.filter(x => x.date === d);
    const cells = days.map(d => {
      const all = [...on(data.items, d).map(chip), ...sentOn(d).map(sent)], bots = on(data.routine, d).length;
      return `<div class="cal-d${d.slice(0, 7) === month ? '' : ' out'}${d === data.date ? ' today' : ''}${d === picked ? ' on' : ''}" data-d="${d}" role="button" tabindex="0" aria-label="${nice(d)}">
        <div class="cal-n"><b>${+d.slice(8)}</b>${bots ? `<em title="bot 的定时，点开看">定时 ${bots}</em>` : ''}</div><div class="cal-es">${all.join('')}</div></div>`;
    }).join('');
    const html = `<header class="cal-head"><button type="button" class="cal-turn" data-m="-1" aria-label="上个月">‹</button><h2>${+month.slice(0, 4)}年${+month.slice(5)}月</h2><button type="button" class="cal-turn" data-m="1" aria-label="下个月">›</button>
        ${month === data.date.slice(0, 7) && picked === data.date ? '' : '<button type="button" class="link-quiet" data-m="0">回到今天</button>'}<span class="cal-zone">${esc(data.zone)}</span></header>
      <div class="cal-grid">${[1, 2, 3, 4, 5, 6, 0].map(i => `<div class="cal-w">${WD[i]}</div>`).join('')}${cells}</div>`;
    const box = page.querySelector('.cal-main');
    if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
    // 这个月里整周都过去了的压矮，地方让给后面
    const weeks = Array.from({ length: days.length / 7 }, (_, i) => days[i * 7 + 6]);
    box.querySelector('.cal-grid').style.gridTemplateRows = `auto ${weeks.map(end => `minmax(0, ${month === data.date.slice(0, 7) && end < data.date ? .6 : 1}fr)`).join(' ')}`;
    fit();
    drawDay();
  }
  /** 放得下就每条折成两行写全（带钟点）；放不下压成一行，再放不下的收成「还有 N 条」 */
  function fit() {
    for (const c of page.querySelectorAll('.cal-es')) {
      c.querySelector('.cal-more')?.remove();
      const all = [...c.children]; all.forEach(x => { x.hidden = false; });
      c.classList.add('wrap');
      if (!all.length || c.scrollHeight <= c.clientHeight + 1) continue;
      c.classList.remove('wrap');
      if (c.scrollHeight <= c.clientHeight + 1) continue;
      const h = all[0].offsetHeight + 2, n = Math.max(0, Math.floor(c.clientHeight / h) - 1);
      all.forEach((x, i) => { x.hidden = i >= n; });
      c.insertAdjacentHTML('beforeend', `<span class="cal-more">还有 ${all.length - n} 条</span>`);
    }
  }

  // ---- 右边：选中那天
  function rows() {
    const out = data.items.filter(e => e.date === picked).map(e => `<div class="cal-row ${e.state}" data-id="${esc(e.id)}">
        <button type="button" class="hr-check" data-act="done" aria-pressed="${e.done}" aria-label="${e.done ? '改回没办' : '办完了'}" title="${e.done ? '改回没办' : '办完了'}"></button>
        <button type="button" class="cal-t" data-act="edit" title="改"><b>${esc(e.title)}</b><small>${esc([e.state === 'late' ? '过点了' : '', e.time, e.platform || (e.kind === '事' ? '' : e.kind), e.projectName].filter(Boolean).join(' · '))}</small></button>
        ${e.work ? `<button type="button" class="link-quiet" data-act="work" data-p="${esc(e.project)}" data-w="${esc(e.work)}">看这件事</button>` : ''}</div>`);
    for (const p of sentOn(picked)) out.push(`<div class="cal-row done"><span class="cal-dot"></span><span class="cal-t" title="${esc(p.tip)}"><b>${esc(p.title)}</b><small>${esc(`${p.all.length > 1 ? '' : `${p.time} · `}已发 ${p.names}`)}</small></span><button type="button" class="link-quiet" data-act="work" data-p="${esc(p.project)}" data-w="${esc(p.work)}">看这件事</button></div>`);
    for (const r of data.routine.filter(x => x.date === picked)) out.push(`<div class="cal-row bot"><span class="cal-dot"></span><span class="cal-t"><b>${esc(r.title)}</b><small>${esc(`${r.time} · ${r.bot} 的定时`)}</small></span></div>`);
    return out;
  }
  let dayRows = [];
  function drawDay() {
    const box = page.querySelector('.cal-side');
    if (editing) return;   // 正在填：别冲掉
    dayRows = rows();
    box.innerHTML = `<h3>${nice(picked)}${picked === data.date ? ' · 今天' : ''}</h3><div class="cal-list">${dayRows.length ? '' : '<p class="muted">没有安排</p>'}</div><footer><button type="button" class="button primary" data-act="add">＋ 加一条</button><i class="hr-gap"></i><span class="cal-pager" hidden><button type="button" class="cal-turn" data-pg="-1" aria-label="上一页">‹</button><span></span><button type="button" class="cal-turn" data-pg="1" aria-label="下一页">›</button></span></footer>`;
    const list = box.querySelector('.cal-list'), pager = box.querySelector('.cal-pager');
    if (!dayRows.length) return;
    list.innerHTML = dayRows.join('');
    const per = Math.max(1, Math.floor(list.clientHeight / list.firstElementChild.offsetHeight)), pages = Math.ceil(dayRows.length / per);
    page0 = Math.min(page0, pages - 1);
    if (pages > 1) {
      list.innerHTML = dayRows.slice(page0 * per, page0 * per + per).join('');
      pager.hidden = false; pager.children[1].textContent = `${page0 + 1} / ${pages}`;
      pager.firstElementChild.disabled = !page0; pager.lastElementChild.disabled = page0 === pages - 1;
    }
  }
  function form(e) {
    editing = e;
    const opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
    const can = projects.filter(p => !p.pro);
    page.querySelector('.cal-side').innerHTML = `<form class="cal-form"><h3>${e.id ? '改这一条' : '加一条'}</h3>
      <label>什么事<input name="title" maxlength="80" autocomplete="off" value="${esc(e.title || '')}"></label>
      <div class="cal-two"><label>哪天<input name="date" autocomplete="off" value="${esc(e.date)}"></label><label>几点<input name="time" autocomplete="off" placeholder="可以不填" value="${esc(e.time || '')}"></label></div>
      <label>类别<select name="kind">${data.kinds.map(k => opt(k, k, e.kind || '事')).join('')}</select></label>
      <div class="cal-two"><label>项目<select name="project">${opt('', '不挂项目', e.project || '')}${can.map(p => opt(p.id, p.name, e.project || '')).join('')}</select></label>
        <label class="cal-plat">发到哪<input name="platform" maxlength="20" autocomplete="off" placeholder="小红书、X……" value="${esc(e.platform || '')}"></label></div>
      <label class="cal-note">备注<textarea name="note" maxlength="1000">${esc(e.note || '')}</textarea></label>
      <p class="error"></p>
      <menu>${e.id ? '<button type="button" class="link-quiet danger" data-act="del">删除</button>' : ''}<i class="hr-gap"></i><button type="button" class="button subtle" data-act="back">取消</button><button class="button primary">保存</button></menu></form>`;
    const f = page.querySelector('.cal-form'), plat = () => { f.querySelector('.cal-plat').hidden = f.kind.value !== '发布'; };
    f.kind.addEventListener('change', plat); plat();
    f.elements.title.focus();
    f.addEventListener('submit', async ev => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      if (v.kind !== '发布') v.platform = '';
      if (e.id && v.project === (e.project || '')) delete v.project;   // 没换项目：挂着的事不动
      try {
        await call(window.mass.saveCalendar({ ...(e.id ? { id: e.id } : {}), ...v }));
        editing = null;
        const d = v.date.trim().split('-').map((x, i) => (i ? x.padStart(2, '0') : x)).join('-');
        picked = d; month = d.slice(0, 7); await load();
      } catch (error) { f.querySelector('.error').textContent = error.message; }
    });
  }

  page.innerHTML = '<div class="cal-main"></div><aside class="cal-side"></aside>';
  const pickDay = d => { picked = d; page0 = 0; if (d.slice(0, 7) !== month) { month = d.slice(0, 7); editing = null; load().catch(e => toast(e.message)); } else draw(); };
  page.addEventListener('click', async ev => {
    const b = ev.target.closest('button'), day = ev.target.closest('.cal-d');
    try {
      if (b?.dataset.m) {
        const n = +b.dataset.m;
        editing = null; page0 = 0;
        if (n) { month = shift(month, n); picked = month === data.date.slice(0, 7) ? data.date : month + '-01'; } else { month = data.date.slice(0, 7); picked = data.date; }
        return await load();
      }
      if (b?.dataset.pg) { page0 += +b.dataset.pg; return drawDay(); }
      const act = b?.dataset.act, id = b?.closest('[data-id]')?.dataset.id, e = id && data.items.find(x => x.id === id);
      if (act === 'add') return form({ date: picked });
      if (act === 'back') { editing = null; return drawDay(); }
      if (act === 'edit' && e) return form(e);
      if (act === 'done' && e) {
        if (e.url) return toast('已经发出去了，不能改回没办');
        e.done = !e.done; e.state = e.done ? 'done' : 'open'; draw();   // 勾先打上，再去存
        try { await call(window.mass.saveCalendar({ id, done: e.done })); } finally { await load(); }
        return;
      }
      if (act === 'del') {
        if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '再点一次删除'; return; }
        await call(window.mass.removeCalendar(editing.id)); editing = null; return await load();
      }
      if (act === 'work') {
        const p = findProject(b.dataset.p); if (!p) return toast('那个项目不在了');
        window.MassGame?.go(p.room === 'dev' ? 'dev' : p.room, p.id); return openProject(p.id, b.dataset.w);
      }
      if (day && editing && !b) {   // 正在填：点哪天就是哪天
        page.querySelector('.cal-form [name=date]').value = day.dataset.d; picked = day.dataset.d; return draw();
      }
      if (day) { editing = null; pickDay(day.dataset.d); if (b?.classList.contains('cal-e') && e) form(e); }
    } catch (error) { toast(error.message); }
  });
  page.addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.cal-d')) { ev.preventDefault(); ev.target.click(); } });
  // 拖到别的日子 = 改期，钟点不变
  let drag = '';
  const drop = ev => (drag ? ev.target.closest?.('.cal-d') : null), clear = () => page.querySelectorAll('.cal-d.drop').forEach(x => x.classList.remove('drop'));
  page.addEventListener('dragstart', ev => { const c = ev.target.closest('.cal-e[data-id]'); if (!c) return; drag = c.dataset.id; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', drag); });
  page.addEventListener('dragover', ev => { const d = drop(ev); if (!d) return; ev.preventDefault(); if (!d.classList.contains('drop')) { clear(); d.classList.add('drop'); } });
  page.addEventListener('dragend', () => { drag = ''; clear(); });
  page.addEventListener('drop', async ev => {
    const d = drop(ev), id = drag; drag = ''; clear();
    if (!d) return;
    ev.preventDefault();
    const e = data.items.find(x => x.id === id), to = d.dataset.d;
    if (!e || e.date === to) return;
    try { await call(window.mass.saveCalendar({ id, date: to })); editing = null; picked = to; await load(); toast(`挪到 ${nice(to)}`); } catch (error) { toast(error.message); }
  });

  // ---- 顶栏上的数
  let due = { late: 0, today: 0 };
  function badge(d) { if (d.late === due.late && d.today === due.today) return; due = d; window.dispatchEvent(new CustomEvent('mass-due')); }
  async function peek() { const d = iso(Date.now()), r = await window.mass.calendar(d, d); if (r?.ok) badge(r.value.due); }
  $('#cal-link').addEventListener('click', async () => {
    current = null; editing = null; showView('cal'); renderBots(); renderProjects();
    if (data) draw();
    try { await load(); } catch (error) { toast(error.message); }
  });
  let timer = 0;
  window.mass.onEvent(e => {
    if (!['calendar', 'changed', 'synced'].includes(e?.type) || timer) return;
    timer = setTimeout(() => { timer = 0; (view === 'cal' && month ? load() : peek()).catch(() => {}); }, 300);
  });
  setInterval(() => { (view === 'cal' && month ? load() : peek()).catch(() => {}); }, 60000);   // 到点了、过了零点
  // 窗口大小变了、打开的动画放完了：重新算一格放得下几条
  new ResizeObserver(() => { if (view === 'cal' && data) { fit(); drawDay(); } }).observe(page.querySelector('.cal-main'));
  peek().catch(() => {});
  window.MassCal = { due: () => due };
})();
