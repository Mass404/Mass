// 桌面上的球：平时一个小黑洞（数字 = 等你的几件，谁在干活谁挨在旁边），点开它翻过来，中间的黑就是页面。
// 边上八个方向各一类，手过去才出字；中间一次只说一件事，滚轮往下翻，上下各露一行。
(() => {
  const $ = s => document.querySelector(s), api = window.mass, body = document.body;
  const STEP = 187, C = 310, W = 620, FACE = '../../assets/team/planet/';
  const make = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== '') e.textContent = text; return e; };
  const orb = (op, a) => api.orb(op, a);
  const img = f => { const i = make('img'); i.alt = ''; i.src = `${FACE}${f}.png`; return i; }, ico = g => make('i', 'ico', String.fromCharCode(g));
  const { D, CATS, call, first, face, count, working, light, full, team, stale } = window.OrbCats({ show: () => show(), refresh: () => refresh(), toast: t => toast(t), open: p => into(p), swap: p => { stack.pop(); into(p); }, big: to => { orb('big', to); hide(); } });

  // ---------------------------------------------------------------- 球
  const at = { x: C, y: C }, hole = window.Hole($('#hole'));
  let isOpen = false;
  let Z = 1;   // 整个放大几倍：窗口那头按屏幕定
  function put(e) {
    if (e.zoom !== Z) { Z = e.zoom; document.documentElement.style.zoom = Z; } const p = { x: e.at.x / Z, y: e.at.y / Z }; Object.assign(at, p); body.style.setProperty('--bx', `${p.x - C}px`); body.style.setProperty('--by', `${p.y - C}px`); hole.at(p.x - C, p.y - C, e.home, Z);
  }
  // 它后面的桌面：小的时候一直看着，好把它折弯；开着的时候不看
  let shown = null;
  const sky = window.Behind({ ask: async () => { const r = await orb('look'); return r.ok ? r.value : null; }, seen: async v => { const r = await orb('trail'); return hole.sky(v, r.ok ? r.value : null); }, gone: () => hole.blind(), busy: on => { clearTimeout(calmer); if (on) hole.tight(true); else settleDown(); } });
  let calmer = 0; const settleDown = () => { clearTimeout(calmer); calmer = setTimeout(() => { if (!press.on) hole.tight(false); }, 160); };
  /** 手到哪了（屏幕上的位置）；离球远了是 null */
  function hand(p) {
    if (press.on || isOpen) return; if (!p) return hole.lean(0, 0);
    const x = (p.x - screenX) / Z - at.x, y = (p.y - screenY) / Z - at.y, d = Math.hypot(x, y) || 1, k = Math.min(1, d / 40) * Math.max(0, 1 - d / 240); hole.lean(x / d * k, y / d * k);
  }
  /** 黑洞跟着球一起大一点、小一点 */
  const fit = () => { const b = $('#ball'), calm = body.classList.contains('calm'), over = b.matches(':hover'); hole.size((calm ? .74 : 1) * (press.on && !press.moved ? .94 : over ? (calm ? 1.108 : 1.06) : 1)); hole.stir(over); };
  function dot() {
    const n = count(); $('#count').textContent = n || '';
    $('#ball').setAttribute('aria-label', n ? `打开 Mass，${n} 件等你` : '打开 Mass');
    const names = working().slice(0, 8), key = names.join();
    if ($('#crew').dataset.key !== key) { $('#crew').dataset.key = key; $('#crew').replaceChildren(...names.map((f, k) => { const s = make('span'), a = (k * 44 - 180) * Math.PI / 180; s.append(img(f)); s.style.translate = `${(Math.cos(a) * 47).toFixed(1)}px ${(Math.sin(a) * 47).toFixed(1)}px`; return s; })); }
    body.classList.toggle('calm', !n); glow(); fit();
  }
  const glow = () => hole.state(working().length, count(), CATS.map(c => !!c.call && c.n() > 0));
  const press = { on: false, moved: false, x: 0, y: 0 };
  $('#ball').addEventListener('pointerdown', e => { if (e.button) return; Object.assign(press, { on: true, moved: false, x: e.screenX, y: e.screenY, px: e.screenX, py: e.screenY, t: performance.now(), wx: screenX, wy: screenY }); e.currentTarget.setPointerCapture(e.pointerId); });
  $('#ball').addEventListener('pointermove', e => { if (!press.on) return; const x = e.screenX - press.x, y = e.screenY - press.y; if (!press.moved && Math.hypot(x, y) < 5) return; press.moved = true; orb('drag', { x, y }); hole.tight(true); hole.follow({ x: press.wx + x, y: press.wy + y }); const t = performance.now(), dt = Math.max(8, t - press.t); press.t = t; hole.lean((e.screenX - press.px) / dt * -.9, (e.screenY - press.py) / dt * -.9); press.px = e.screenX; press.py = e.screenY; clearTimeout(press.rest); press.rest = setTimeout(() => hole.lean(0, 0), 90); });
  $('#ball').addEventListener('pointerup', () => { press.on = false; if (press.moved) { orb('drop'); sky.wake(); } });
  $('#ball').addEventListener('click', () => { if (!press.moved) said ? tap() : show(); press.moved = false; });
  for (const e of ['pointerenter', 'pointerleave', 'pointerdown', 'pointerup', 'pointercancel']) $('#ball').addEventListener(e, () => { if (e === 'pointercancel') press.on = false; fit(); });
  addEventListener('contextmenu', e => { e.preventDefault(); if (isOpen) back(); else orb('menu'); });

  /** at：直接停到哪一件（从冒出来的那句点进来的） */
  async function show(at) {
    if (isOpen) return; isOpen = true; hush();
    await orb('open'); body.classList.add('open'); hole.open(true); dot();
    if (!stack.length || at) await turn(0, '', at); else draw();
    setTimeout(() => { orb('opened'); if (isOpen) sky.nap(true); }, 560);
    try { await again(); refresh(at); } catch (e) { toast(e.message); }
  }
  async function hide() {
    if (!isOpen) return; isOpen = false;
    clearInterval(watching); await orb('close'); sky.nap(false); body.classList.remove('open'); aim({ near: false, h: -1 }); hole.open(false); dot();
    setTimeout(() => { if (!isOpen) { hole.land(); orb('closed'); } }, 300);
  }

  // ---------------------------------------------------------------- 球旁边冒一句：有人问你、做完了、到点了。点它就到那件事
  let said = null;
  function speak(e) {
    if (isOpen) { toast([e.title, first(e.text)].filter(Boolean).join('：')); return later(300); }
    said = e; const b = $('#said'), left = at.x > C;
    const who = face(e.title.split(' ')[0]), box = make('div'); box.append(make('b', '', e.title)); if (e.text) box.append(make('span', '', first(e.text))); b.replaceChildren(...(who === null ? [] : [img(who)]), box); b.hidden = false;
    b.style.left = left ? '' : `${at.x + 64}px`; b.style.right = left ? `${W - at.x + 64}px` : ''; b.classList.toggle('left', left);
    b.style.top = `${Math.max(12, Math.min(W - 14 - b.offsetHeight, at.y - b.offsetHeight / 2))}px`;
    const r = b.getBoundingClientRect(); orb('bubble', { x: r.left - 14, y: r.top - 12, width: r.width + 28, height: r.height + 32 });
    requestAnimationFrame(() => b.classList.add('on'));
  }
  function hush() { said = null; $('#said').classList.remove('on'); $('#said').hidden = true; }
  async function tap() { const at = said?.at; hush(); const r = await orb('tap'); if (r.ok && r.value) show(at); }
  $('#said').addEventListener('click', tap);

  // ---------------------------------------------------------------- 外圈
  let cat = 0, hot = -1;
  const angle = i => (-90 + i * 45) * Math.PI / 180;
  CATS.forEach((c, i) => {
    const b = make('button'); b.type = 'button'; b.append(make('em', '', c.name)); b.style.setProperty('--x', `${Math.cos(angle(i)) * 206}px`); b.style.setProperty('--y', `${Math.sin(angle(i)) * 206}px`);
    b.addEventListener('click', e => { e.stopPropagation(); pick(i); }); $('#rim').append(b);
  });
  function rim() {
    [...$('#rim').children].forEach((b, i) => { const c = CATS[i], n = c.call ? c.n() : 0; b.classList.toggle('on', i === cat); b.classList.toggle('hot', i === hot); b.setAttribute('aria-label', n ? `${c.name}，${n} 件等你` : c.name); });
    $('#globe').classList.toggle('inner', stack.length > 1); hole.beam(angle(hot < 0 ? cat : hot), hot < 0 ? .46 : .56); glow();
    $('#up').hidden = stack.length < 2; if (stack.length > 1) $('#up').replaceChildren(ico(0xE76B), stack.at(-2).name);
  }
  /** 看到第几件：右边一小条。转的时候才亮，上下两件也才露出来；停了就只剩正中这一件 */
  let dialTimer = 0;
  function bead() {
    const L = top(), n = L.items?.length || 0, len = Math.max(4, 24 / n), th = $('#thumb').style; $('#dial').classList.toggle('none', n < 2); if (n < 2) return;
    th.strokeDasharray = `${len * 4.57} 1700`; th.transform = `rotate(${(-12 + (24 - len) * Math.max(0, Math.min(1, L.pos / (n - 1)))).toFixed(2)}deg)`;
    if (!rolling && L.pos === L.to) return; $('#globe').classList.add('rolling'); clearTimeout(dialTimer); dialTimer = setTimeout(() => $('#globe').classList.remove('rolling'), 420);
  }
  // 点外圈只看手在哪个方向、离圆心多远，不用压在字上；冲出圆边一点也算。中间的字和按钮先算它们自己的
  const NEAR = 118, RING = 146, SURE = 172, PAST = 306;
  function spot(e) {
    const r = $('#globe').getBoundingClientRect(), x = (e.clientX - r.left) / Z - 270, y = (e.clientY - r.top) / Z - 270, d = Math.hypot(x, y), t = e.target?.closest ? e.target : null;
    if (!isOpen || top()?.page || d > PAST || d < NEAR) return { near: false, h: -1 };
    const own = t?.closest('input, textarea, button:not(#rim button)') || (d < SURE && t?.closest('h2, p, .big, .top, .hero'));
    return { near: true, h: d < RING || own ? -1 : Math.round((Math.atan2(y, x) * 180 / Math.PI + 90 + 360) / 45) % 8 };
  }
  function aim({ near, h }) {   // 光跟着手走
    $('#globe').classList.toggle('near', near); if (h === hot) return; hot = h; [...$('#rim').children].forEach((b, i) => b.classList.toggle('hot', i === hot));
    $('#globe').classList.toggle('aim', hot >= 0); body.style.cursor = hot < 0 ? '' : 'pointer'; hole.beam(angle(hot < 0 ? cat : hot), hot < 0 ? .46 : .56);
  }
  document.documentElement.addEventListener('mouseleave', () => aim({ near: false, h: -1 }));
  addEventListener('mousemove', e => aim(spot(e)));
  // 按下去就换，不等松手：按着滑开一点也不会落空。跟在后面的那次 click 不再算
  let took = false;
  addEventListener('pointerdown', e => { took = false; if (e.button) return; const at = spot(e); if (at.h < 0) return; took = true; aim(at); pick(at.h); }, true);
  addEventListener('mousedown', e => { if (took) e.preventDefault(); }, true);   // 不然点「说」以后光标被这一按抢走，打不了字
  addEventListener('click', e => { if (!took || !e.detail) return; took = false; e.stopImmediatePropagation(); e.preventDefault(); }, true);
  addEventListener('click', e => { if (isOpen && e.detail && !e.target.closest('#globe, #ball, #said')) hide(); });   // 点在影子上也算点外面；点球、点那句话是张开
  function pick(i) { if (i === cat) { if (stack.length > 1) { stack.length = 1; draw('out'); } else if (top()?.items?.length) go(0); return; } const d = ((i - cat + 12) % 8) - 4; turn(i, d >= 0 ? 'r' : 'l'); }

  // ---------------------------------------------------------------- 一层一层：stack[0] 是这一类，往里点一层加一层
  const saved = new Map();   // 每一类转到哪了
  let stack = [], node = null;
  const top = () => stack.at(-1);
  async function turn(i, way, item) {
    if (stack.length) saved.set(cat, stack[0].item);
    const c = CATS[cat = i]; 
    if (c.key === 'say') { stack = [{ name: c.name, say: true }]; return draw(way); }
    stack = [level({ name: c.name, none: c.none, source: c.items, load: c.load }, item || saved.get(i))]; draw(way);
    if (c.load) try { await c.load(); if (cat === i) refresh(); } catch (e) { toast(e.message); }
  }
  function level(L, item) { if (L.source) { L.items = L.source(); L.sig = JSON.stringify(L.items); } L.pos = L.to = Math.max(0, L.items.findIndex(x => x.id === item)); L.item = L.items[L.pos]?.id; return L; }
  /** 数据变了：停在原来那件上；那件没了就停在原位的下一件。item：改停到这一件 */
  function refresh(item) {
    if (!isOpen) return;
    let same = !item;
    for (const L of stack) if (L.source) {
      const list = L.source(), sig = JSON.stringify(list); if (sig === L.sig && !item) continue;   // 没变就不重画：正转着的、正要点的都不打断
      if (L === top()) same = false;
      const old = L.items || [], to = item && L === stack[0] ? item : old[Math.round(L.to)]?.id, off = L.pos - L.to, was = Math.round(L.to || 0), k = list.findIndex(x => x.id === to);
      for (const x of list) { const o = old.find(y => y.id === x.id); if (o?.loaded && !x.more && o.state === x.state) x.more = o.more; }   // 现读来的那句先留着，免得闪
      L.items = list; L.sig = sig; L.to = Math.max(0, k >= 0 ? k : Math.min(was, list.length - 1)); L.item = list[L.to]?.id;
      L.pos = item ? L.to : Math.max(0, Math.min(list.length - 1, L.to + (off || 0)));
    }
    if (top()?.items && !same) draw(); else rim();
    ended();
  }
  /** 正看着的那次跑完了：这一页换成结果 */
  async function ended() {
    const L = top(); if (!L?.steps || L.live() || L.over) return; L.over = true;
    try { const p = await L.after(); if (top() !== L) return; stack.pop(); if (p) into(p, ''); else draw('out'); } catch { /* 停在原来的步骤上 */ }
  }
  /** 全读一遍，连开着的这几层自己的 */
  async function again() { await full(); for (const L of [...stack]) await L.load?.(); }
  /** 往里开一页：全文、说话、填表 */
  function into(p, way = 'in') { stack.push({ name: p.title, page: true, ...p }); draw(way); }
  function back() { if (stack.length > 1) { stack.pop(); draw('out'); } else hide(); }
  $('#up').addEventListener('click', back);

  function draw(way) {
    const L = top(), old = node, enter = { r: 'from-r', l: 'from-l', in: 'from-in', out: 'from-out' }[way], leave = { r: 'from-l', l: 'from-r', in: 'from-out', out: 'from-in' }[way];
    $('#globe').classList.toggle('deep', !!L.page);
    node = L.say ? sayNode(L) : L.page ? pageNode(L) : listNode(L);
    if (enter) node.classList.add(enter);
    $('#stage').append(node); if (old) { if (leave) { old.classList.add(leave); old.inert = true; setTimeout(() => old.remove(), 260); } else old.remove(); }
    if (enter) { node.offsetWidth; node.classList.remove(enter); }
    $('#dial').classList.toggle('none', !L.items || L.items.length < 2 || !!L.page); if (!L.say && !L.page) { place(L); bead(); if (L.pos === L.to) arrive(L); else go(L.to); }
    const box = node.querySelector('textarea, input'); if (box) box.focus(); else document.activeElement?.blur?.(); watch(); rim();
  }

  // ---------------------------------------------------------------- 转着看的一圈
  function listNode(L) { const n = make('div', 'list'); L.rows = new Map(); L.box = n; if (!L.items.length) n.append(make('p', 'none', L.none || '空的')); return n; }
  function rowOf(L, i) {
    if (L.rows.has(i)) return L.rows.get(i);
    const it = L.items[i], row = make('div', 'row'), line = make('button', 'line'), card = make('div', 'card'); line.type = 'button'; line.tabIndex = -1;
    const has = it.face !== undefined && it.face !== null;
    if (it.lead) line.append(make('i', '', it.lead)); line.append(make('span', '', it.text)); if (it.tail) line.append(make('i', '', String(it.tail)));
    line.addEventListener('click', e => { e.stopPropagation(); go(i); });
    if (it.big) { const b = make('div', 'big'), s = make('span'); s.append(it.big.a, make('b', it.big.call ? 'call' : '', it.big.b || '')); b.append(make('b', '', String(it.big.n)), s); card.append(b); }
    else if (has) { const h = make('div', it.ring === 'work' ? 'hero run' : 'hero'); h.append(img(it.face)); card.append(h); }
    const t = make('div', 'top'), about = it.top.filter(Boolean); for (const x of has && it.state ? about.slice(0, it.ring === 'work' ? 2 : 1) : about) t.append(make('span', '', x)); if (it.state && !it.big) t.append(make('span', `tag${it.call ? ' call' : ''}`, it.state));
    const h = make('h2', '', it.text), p = make('p', '', dash(it.more)), acts = make('div', 'acts');
    buttons(acts, it.acts, async () => { await again(); refresh(); });
    card.append(t, h, p, acts); p.hidden = !it.more; if (it.go || it.level) { card.style.cursor = 'pointer'; card.addEventListener('click', e => { e.stopPropagation(); enter(i); }); }
    row.append(line, card); L.box.append(row);
    const r = { row, line, card, p, it, h: 0 }; r.h = card.offsetHeight; L.rows.set(i, r); return r;
  }
  /** 一排按钮：点了先都变灰，做成了 done()，没做成说为什么。fn 返回 'stay' = 它自己换了页，不用再管 */
  function buttons(box, list, done) {
    for (const a of list || []) {
      const b = make('button', a.main ? 'main' : '', a.t); b.type = 'button'; box.append(b);
      const lock = on => { for (const x of box.children) x.disabled = on; };
      b.addEventListener('click', async e => { e.stopPropagation(); lock(true); try { if (await a.fn() !== 'stay') await done(); } catch (err) { toast(err.message); } lock(false); });
    }
  }
  const dash = t => String(t || '').replace(/(\d)-(?=\d)/g, '$1\u2011');   // 「12-31」别从中间断开
  const ease = t => t * t * (3 - 2 * t);
  function place(L) {
    const n = L.items.length; if (!n) return;
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(L.pos))), near = i => ease(Math.max(0, 1 - Math.abs(i - L.pos))), seen = new Set();
    const set = (i, s) => {
      const d = Math.abs(i - L.pos); if (d >= 2) return false; seen.add(i);
      const r = rowOf(L, i), w = near(i); r.row.style.transform = `translateY(${s.toFixed(2)}px)`; r.row.style.zIndex = w > .5 ? 2 : 1;
      r.line.style.opacity = (Math.max(0, 1 - w * 2) * Math.min(1, 2 - d) * .5).toFixed(3); r.line.style.visibility = w > .5 ? 'hidden' : '';
      r.card.style.opacity = Math.max(0, w * 2 - 1).toFixed(3); r.card.style.visibility = w > .5 ? '' : 'hidden';
      r.card.style.filter = w > .995 ? '' : `blur(${((1 - w) * 10).toFixed(1)}px)`; r.card.style.transform = w > .995 ? '' : `scale(${(.92 + .08 * w).toFixed(3)})`; return true;
    };
    for (let i = i0 - 1; i <= i0 + 2; i++) if (i >= 0 && i < n) set(i, (i - L.pos) * STEP);
    for (const [i, r] of L.rows) if (!seen.has(i)) { r.row.remove(); L.rows.delete(i); }
  }
  let rolling = 0, before = 0;
  function go(i) { const L = top(); if (!L?.items?.length) return; L.to = Math.max(0, Math.min(L.items.length - 1, i)); if (!rolling) { before = performance.now(); rolling = requestAnimationFrame(tick); } }
  function tick(t) {
    const L = top(); rolling = 0; if (!L?.items || L.page) return;
    const dt = Math.min(.05, (t - before) / 1000); before = t;
    for (let k = 0; k < 2; k++) { L.v = (L.v || 0) + ((L.to - L.pos) * 260 - (L.v || 0) * 26) * dt / 2; L.pos += L.v * dt / 2; }   // 弹簧
    if (Math.abs(L.to - L.pos) < .003 && Math.abs(L.v) < .05) { L.pos = L.to; L.v = 0; }
    place(L); if (L.pos !== L.to) rolling = requestAnimationFrame(tick); bead(); if (!rolling) arrive(L);
  }
  /** 停稳了：把要现读的那一句补上 */
  async function arrive(L) {
    const i = Math.round(L.pos), it = L.items[i]; if (!it) return; L.item = it.id; rim();
    if (it.load && !it.loaded) { it.loaded = true; const was = it.more; try { await it.load(it); } catch { return; } if (it.more === was) return; const r = L.rows.get(i); if (r && r.it === it && it.more && top() === L) { r.p.textContent = dash(it.more); r.p.hidden = false; r.h = r.card.offsetHeight; place(L); } }
  }
  async function enter(i) {
    const L = top(), it = L.items?.[i]; if (!it) return; if (Math.round(L.pos) !== i) return go(i);
    if (it.level) { const n = level(it.level()); stack.push(n); draw('in'); if (n.load) try { await n.load(); if (top() === n) refresh(); } catch (e) { toast(e.message); } return; }
    if (it.go) try { const p = await it.go(); if (top() === L) into(p); } catch (e) { toast(e.message); }
  }

  // ---------------------------------------------------------------- 点进去：全文、说话
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const rich = t => esc(t).replace(/```[^\n]*\n?/g, '').replace(/^#+\s*(.+)$/gm, '<b>$1</b>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`\n]+)`/g, '<code>$1</code>');
  const talkHtml = L => {
    const l = L.talk.map(m => (m.me ? `<div class="me">${rich(m.me)}</div>` : `<div>${rich(m.it)}</div>`));
    if (L.busy) l.push(`<div>${L.live ? rich(L.live) : ''}<span class="busy">${esc(L.tool || (L.live ? '' : '在想'))}</span></div>`);
    if (L.fail) l.push(`<div class="fail">${esc(L.fail)}</div>`);
    return l.join('') || '<div class="mute">还没说过话</div>';
  };
  const stepsHtml = l => (l.length ? l.slice(-40).map((s, i, a) => `<div class="step${i === a.length - 1 ? ' now' : ''}">${esc(s.text)}${s.sub.length ? `<small>${esc(s.sub.at(-1))}</small>` : ''}</div>`).join('') : '<div class="mute">还没动手</div>');
  /** 重画字；本来就在最底下的，画完还停在最底下 */
  function paint(L, html, down) { const e = L.el; if (L.html === html) return; const end = down || e.scrollTop + e.clientHeight > e.scrollHeight - 24; L.html = e.innerHTML = html; if (end) e.scrollTop = 1e6; }
  const say = (L, down) => { if (L.el && top() === L) paint(L, talkHtml(L), down); };
  function pageNode(L) {
    const n = make('div', 'page'), acts = make('div', 'acts'); n.append(make('h2', '', L.title)); if (L.sub) n.append(make('span', 'sub', L.sub));
    if (L.form) return formNode(L, n);
    const text = make('div', L.talk ? 'text talk' : 'text'); L.el = text; L.html = ''; text.innerHTML = L.talk ? talkHtml(L) : L.steps ? '' : rich(L.text || '没写内容');
    buttons(acts, [...(L.acts || []), ...(L.big ? [{ t: '在大窗口里看', fn: () => { orb('big', L.big); hide(); return 'stay'; } }] : [])], async () => { if (!L.steps) return; await full(); if (top() === L) { stack.pop(); draw('out'); } refresh(); });
    n.append(text, acts);
    if (L.send) {
      const f = make('form', 'ask'), i = make('input'), go = make('button'); go.setAttribute('aria-label', '发'); go.append(ico(0xE74A)); i.placeholder = L.ask; i.autocomplete = 'off'; f.append(i, go); n.append(f);
      f.addEventListener('submit', async e => {
        e.preventDefault(); const t = i.value.trim(); if (!t) return; i.disabled = true;
        try { if (L.talk) { L.talk.push({ me: t }); L.fail = ''; say(L, true); } await L.send(t); i.value = ''; if (!L.stay) { toast('说了'); if (top() === L) back(); later(300); } }
        catch (err) { if (L.talk) { L.talk.pop(); say(L); } toast(err.message); }
        i.disabled = false; i.focus();
      });
    }
    if (L.talk) requestAnimationFrame(() => { text.scrollTop = 1e6; }); return n;
  }
  function formNode(L, n) {
    const f = make('form', 'fields'), acts = make('div', 'acts'), ok = make('button', 'main', L.done);
    for (const x of L.form) { const l = make('label'), i = make('input'); i.name = x.k; i.value = x.value; i.placeholder = x.hint || ''; i.autocomplete = 'off'; l.append(make('span', '', x.label), i); f.append(l); }
    acts.append(ok); f.append(acts); n.append(f); n.classList.add('filling');
    f.addEventListener('submit', async e => { e.preventDefault(); ok.disabled = true; try { if (await L.submit(Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, v.trim()]))) !== 'stay') { await full(); if (top() === L) { stack.pop(); draw('out'); } refresh(); } } catch (err) { toast(err.message); } ok.disabled = false; });
    return n;
  }
  /** 开着的这一层要自己跟着变的：在做的活每 3 秒看一眼做到哪了 */
  let watching = 0;
  function watch() {
    clearInterval(watching); const L = top(); if (!isOpen || !L) return;
    if (L.steps) { const look = async () => { try { const l = await L.steps(); if (top() === L) paint(L, stepsHtml(l)); } catch { /* 刚好做完了 */ } }; look(); watching = setInterval(look, 3000); }
    else if (L.items) watching = setInterval(() => { const it = L.items[Math.round(L.pos)]; if (it?.fresh && !rolling) { it.loaded = false; arrive(L); } }, 5000);
  }
  let whom = '';
  function sayNode(L) {
    const n = make('div', 'say'), t = make('textarea'), who = make('div', 'who'), big = make('div', 'hero lead'), bots = D.team.bots, lead = bots.find(b => b.lead); whom ||= lead?.id || '';
    t.value = L.text || ''; t.addEventListener('input', () => { L.text = t.value; });
    const name = () => { const b = bots.find(x => x.id === whom); t.placeholder = b ? `要${b.name}做什么` : '要做什么'; big.replaceChildren(...(b ? [img(b.look ?? 0)] : [])); [...who.children].forEach((x, i) => x.classList.toggle('on', bots[i].id === whom)); };
    for (const b of bots) { const x = make('button'); x.type = 'button'; x.title = b.name; x.setAttribute('aria-label', b.name); x.append(img(b.look ?? 0)); x.addEventListener('click', () => { whom = b.id; name(); t.focus(); }); who.append(x); }
    t.addEventListener('keydown', async e => { if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return; e.preventDefault(); const v = t.value.trim(); if (!v) return; t.disabled = true; try { await call(whom === lead?.id ? api.askLead(v) : api.send(whom, v, [], [])); t.value = L.text = ''; toast('交出去了'); later(300); } catch (err) { toast(err.message); } t.disabled = false; t.focus(); });
    n.append(big, t, who); name(); return n;
  }
  let toastTimer = 0;
  function toast(t) { $('#toast').textContent = t; $('#toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2600); }

  // ---------------------------------------------------------------- 手：滚轮转、方向键走、直接打字就是说
  let wheel = 0;
  $('#globe').addEventListener('wheel', e => { const L = top(); if (!L?.items || L.page) return; wheel += e.deltaY; const k = Math.trunc(wheel / 60); if (k) { wheel = 0; go(L.to + Math.sign(k) * Math.min(3, Math.abs(k))); } }, { passive: true });
  addEventListener('keydown', e => {
    if (!isOpen) return; if (e.key === 'Escape') return back();
    if (e.target.matches('textarea, input')) return; const L = top();
    if (e.key === 'ArrowDown') go(L.to + 1); else if (e.key === 'ArrowUp') go(L.to - 1); else if (e.key === 'ArrowRight') pick((cat + 1) % 8); else if (e.key === 'ArrowLeft') pick((cat + 7) % 8);
    else if (e.key === 'Enter' && !e.target.matches('button')) enter(Math.round(L.pos)); else if (e.key === 'Backspace') back();
    else if ((e.key.length === 1 && e.key !== ' ' || e.key === 'Process') && !e.ctrlKey && !e.altKey && !e.metaKey && !L.page) turn(CATS.findIndex(c => c.key === 'say'), 'r');
  });

  // ---------------------------------------------------------------- 开张
  api.onOrb(e => {
    if (e.type === 'place') { put(e); if (shown !== null && shown !== e.screen) sky.again(); shown = e.screen; } else if (e.type === 'hand') hand(e.at); else if (e.type === 'here') { hole.here(e.on); sky.here(e.on); } else if (e.type === 'use') sky.use(e.on); else if (e.type === 'lock') { if (e.on) sky.off(); else if (!isOpen) sky.on(); } else if (e.type === 'blur' && isOpen && !window.orbPin) hide();
    else if (e.type === 'say') speak(e); else if (e.type === 'hush') hush(); else if (e.type === 'pop') show();
  });
  let soon = 0;
  const later = ms => { clearTimeout(soon); soon = setTimeout(async () => { try { await (isOpen ? again() : light()); dot(); if (isOpen) refresh(); } catch { /* 下次再读 */ } }, ms); };
  const TOOL = { bash: '跑命令', read: '看文件', edit: '改文件', write: '写文件', grep: '找东西', websearch: '搜网页', webfetch: '看网页', ask_bot: '找同事' };
  api.onEvent(async e => {
    if (!e) return; if (['changed', 'synced', 'release', 'toolbox', 'repos', 'ais', 'features', 'plan'].includes(e.type)) { stale(e.type); later(800); }
    if (e.type === 'synced') team().then(dot).catch(() => {}); if (['busy', 'idle'].includes(e.type)) later(300);
    const L = stack.find(x => x.talk && x.bot === e.botId); if (!L) return;
    if (e.type === 'busy') Object.assign(L, { busy: true, live: '', tool: '', fail: '' });
    else if (e.type === 'delta') { if (L.tool) L.live = L.tool = ''; L.live = (L.live || '') + e.text; }
    else if (e.type === 'tool') L.tool = TOOL[String(e.name).toLowerCase()] || e.name;
    else if (e.type === 'idle') { L.talk = await L.again().catch(() => L.talk); Object.assign(L, { busy: false, live: '', tool: '', fail: e.error || '' }); }
    else return; say(L);
  });
  setInterval(() => later(0), 60e3);
  orb('ready').then(r => { if (r.ok) { put(r.value); shown = r.value.screen; sky.on(); } });
  team().then(light).then(dot).catch(() => {});
  window.Orb = { show, hide, pick, go, enter, back, D, dot, top, turn, hole, sky };
})();
