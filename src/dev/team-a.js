// A「工牌墙」：洞洞板上挂一排员工证，点击翻面，待办拖到证上。
(() => {
  const T = window.MassTeam, page = T.page;
  const flipped = new Set();
  const svg = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const icons = {
    chip: svg('<rect x="5.5" y="5.5" width="9" height="9" rx="2"/><path d="M8 2.5v3M12 2.5v3M8 14.5v3M12 14.5v3M2.5 8h3M2.5 12h3M14.5 8h3M14.5 12h3"/>'),
    pc: svg('<rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7.5 17h5M10 13.5V17"/>'),
    unplug: svg('<rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7.5 17h5M10 13.5V17M8 6.8l4 4M12 6.8l-4 4"/>'),
    done: svg('<circle cx="10" cy="10" r="7"/><path d="m6.8 10.2 2.3 2.3 4.2-4.6"/>'),
  };
  const emote = {
    waiting: '<span class="emote"><b>?</b></span>',
    error: '<span class="emote"><b>!</b></span>',
    offline: '<span class="zzz"><i>z</i><i>z</i><i>Z</i></span>',
  };
  const label = { idle: '空闲', working: '干活中', waiting: '等你', offline: '离线', error: '出错' };
  const barcode = seed => {
    let x = 0, out = '', n = seed;
    while (x < 92) { n = (n * 73 + 41) % 251; const w = 1 + n % 3; out += `M${x} 0h${w}v14h-${w}z`; x += w + 1 + (n >> 3) % 3; }
    return `<svg class="bar" viewBox="0 0 96 14" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="${out}"/></svg>`;
  };

  const badge = (b, i) => `
    <div class="hang ${b.state}${b.lead ? ' lead' : ''}" data-id="${b.id}">
      <span class="peg"></span>
      <svg class="strap" viewBox="0 0 80 54" aria-hidden="true">
        <path class="band" d="M14 0 36 40h8L66 0H55L40 29 25 0z"/>
        <path class="stitch" d="M19.5 0 40 36 60.5 0"/>
        <rect class="metal" x="32" y="36" width="16" height="10" rx="3"/>
        <rect class="metal" x="36.5" y="44" width="7" height="10" rx="2.5"/>
      </svg>
      <div class="badge" data-drop="${b.id}" role="button" tabindex="0" aria-label="${b.name}，${label[b.state]}">
        <div class="card${flipped.has(b.id) ? ' flipped' : ''}">
          <div class="face front">
            <div class="head"><span class="org">MASS</span><span class="slot"></span><span class="led"></span></div>
            <div class="photo"><span class="px"><img src="../assets/team/a/avatar-${i + 1}.svg" alt="" draggable="false"></span>${emote[b.state] || ''}</div>
            <div class="name">${b.name}</div>
            <div class="duty">${b.duty}</div>
            <div class="prog"><i></i></div>
            <div class="facts">
              <span>${icons.chip}${b.model}</span>
              <span>${b.state === 'offline' ? icons.unplug : icons.pc}${b.pc}</span>
            </div>
            <div class="foot">
              <span class="cost"><small>$</small>${b.cost.toFixed(2)}</span>
              ${barcode(b.hue + 7)}
              <span class="done">${icons.done}${b.done}</span>
            </div>
            <div class="gloss"></div>
          </div>
          <div class="face back">
            <div class="stripe"></div>
            <div class="back-head"><span>${b.name}</span><span class="no">No.${String(i + 1).padStart(3, '0')}</span></div>
            <ul>${b.recent.map(([t, s, c]) => `<li class="${s}"><i></i><span>${t}</span><em>${c ? '$' + c.toFixed(2) : '—'}</em></li>`).join('')}</ul>
            <div class="back-foot">
              <span>今天<b>$${b.cost.toFixed(2)}</b></span>
              <span>本月<b>$${(b.cost * 9.3 + b.recent.length * 6.1).toFixed(0)}</b></span>
            </div>
            <div class="gloss"></div>
          </div>
        </div>
      </div>
    </div>`;

  const paint = () => {
    for (const el of page.querySelectorAll('.hang')) {
      const b = T.bots.find(x => x.id === el.dataset.id);
      el.style.setProperty('--h', b.hue);
      el.style.setProperty('--p', b.progress || 0);
    }
  };
  T.render = () => {
    page.innerHTML = `
      <div class="wall"><div class="rack">${T.bots.map(badge).join('')}</div></div>
      <aside class="tray">${T.todos.map(t => `
        <div class="slip" data-todo="${t.id}"><span class="slip-title">${t.title}</span><span class="slip-from">${t.from}</span></div>`).join('')}</aside>`;
    paint();
  };

  const toggle = badgeEl => {
    const id = badgeEl.dataset.drop, card = badgeEl.querySelector('.card');
    if (flipped.has(id)) flipped.delete(id); else flipped.add(id);
    card.classList.toggle('flipped', flipped.has(id));
  };
  page.addEventListener('click', e => { const el = e.target.closest('.badge'); if (el) toggle(el); });
  page.addEventListener('keydown', e => {
    const el = e.target.closest('.badge');
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(el); }
  });

  // 悬停时证件朝指针微微倾斜，高光跟着走
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let tilted = null;
  const untilt = () => {
    if (!tilted) return;
    for (const k of ['--rx', '--ry', '--gx', '--gy']) tilted.style.removeProperty(k);
    tilted = null;
  };
  page.addEventListener('pointermove', e => {
    const el = e.target.closest('.badge');
    if (el !== tilted) untilt();
    if (!el || still.matches || page.classList.contains('dragging')) return;
    tilted = el;
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--rx', ((.5 - y) * 9).toFixed(2) + 'deg');
    el.style.setProperty('--ry', ((x - .5) * 12).toFixed(2) + 'deg');
    el.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
    el.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
  });
  page.addEventListener('pointerleave', untilt);

  setTimeout(() => $('#team-link').click(), 600);   // 等 app.js 自己的首屏落定再切过来
})();
