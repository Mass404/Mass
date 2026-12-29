// 读长文的那一块：画字、按需取图、通过或者说哪里要改。窗口在 window.js，字怎么排在 doc.js。
(() => {
  const $ = s => document.querySelector(s), body = document.body, slab = $('#slab'), text = $('#text'), art = $('article');
  const make = (tag, cls, t) => { const n = document.createElement(tag); if (cls) n.className = cls; if (t !== undefined) n.textContent = t; return n; };
  const call = async p => { const r = await p; if (!r.ok) throw new Error(r.error); return r.value; }, api = window.mass, act = (op, a) => call(api.reader(op, a));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let D = null, name = null, tab = 0, quote = '', shut = false, turn = 0, shown = '';
  const spots = new Map();   // 每一篇看到哪了

  let hush = 0; function toast(t, stay = 2600) { const n = $('#toast'); n.textContent = t; n.classList.add('on'); clearTimeout(hush); hush = setTimeout(() => n.classList.remove('on'), stay); }
  const tryIt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

  // ---------------------------------------------------------------- 画
  const eyes = new IntersectionObserver(l => { for (const x of l) if (x.isIntersecting) { eyes.unobserve(x.target); fetchPic(x.target); } }, { root: text, rootMargin: '900px 0px' });
  async function fetchPic(f, far = false) {
    const box = f.querySelector('.pic'), i = +f.dataset.pic, my = turn;
    if (f.classList.contains('far') && !far) { const b = make('button', '', '看这张图'); b.type = 'button'; b.onclick = () => { box.textContent = '…'; fetchPic(f, true); }; return box.replaceChildren(b); }
    try {
      const src = await act('pic', { tab, i, far }), img = make('img'); img.alt = f.querySelector('figcaption')?.firstChild?.textContent || ''; img.src = src; await img.decode();
      if (my !== turn) return; box.replaceChildren(img);
    } catch (e) { if (my === turn) box.textContent = e.message; }
  }
  // 标题：稿子的点一下就能改，也能让主笔想几个来挑。name 是正在改的样子
  const titleNow = () => D.tabs[tab].title || D.title;
  function top() {
    const box = art.querySelector('.top'), h = make('h1', '', titleNow()); if (!D.name) return box.replaceChildren(h);
    const size = t => [...t.trim()].length, over = t => !tab && size(t) > D.max;
    if (!name) {
      const pen = make('button', 'pen'); pen.type = 'button'; pen.setAttribute('aria-label', '换标题'); pen.append(make('i', 'ico', '\uE70F')); h.append(pen); h.classList.add('can'); if (over(titleNow())) h.append(make('span', 'len over', `${size(titleNow())} / ${D.max}`));
      h.onclick = () => { if (String(getSelection()).trim()) return; name = { v: titleNow(), was: titleNow(), ideas: [], given: [], hint: '', busy: '' }; top(); const i = box.querySelector('textarea'); i.focus(); i.select(); };
      return box.replaceChildren(h);
    }
    const my = name, i = make('textarea'), row = make('div', 'row'), btn = (cls, t, fn) => { const b = make('button', cls, t); b.type = 'button'; b.disabled = !!my.busy; b.onclick = fn; return b; }, off = () => { name = null; top(); };
    const go = btn('go', '换上', () => use(i.value)), len = make('span', 'len'), grow = () => { i.style.height = 'auto'; i.style.height = `${i.scrollHeight}px`; len.textContent = tab ? '' : `${size(i.value)} / ${D.max}`; len.classList.toggle('over', over(i.value)); go.disabled = !!my.busy || over(i.value); };
    const use = tryIt(async t => { if (!t.trim() || t.trim() === my.was) return off(); if (over(t)) return; my.v = t; my.busy = 'use'; top(); try { const said = await act('do', { op: 'title', tab, hash: D.hash, text: t }); if (name === my) name = null; await again(); toast(said); } finally { my.busy = ''; top(); } });
    const think = tryIt(async () => { my.busy = 'think'; top(); try { const got = await act('do', { op: 'titles', tab, hash: D.hash, given: my.given, last: my.ideas, hint: my.hint, text: my.v }); my.ideas = got; my.given.push(...got); my.hint = ''; } finally { my.busy = ''; if (name === my) { top(); box.querySelector('.hint input').focus(); } } });
    i.rows = 1; i.value = my.v; i.disabled = !!my.busy; i.spellcheck = false; i.setAttribute('aria-label', '标题'); i.addEventListener('input', () => { my.v = i.value; grow(); });
    i.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); use(i.value); } else if (e.key === 'Escape') { e.stopPropagation(); off(); } });
    row.append(go, btn('', '不换', off), len);
    // 给意见：写一句要什么样的，空着就让主笔自己想；上面手写了一半的也带给它
    const say = make('div', 'hint'), h2 = make('input'); h2.placeholder = my.ideas.length ? '哪个好，怎么改' : '想要什么样的'; h2.value = my.hint; h2.disabled = !!my.busy; h2.setAttribute('aria-label', '意见');
    h2.addEventListener('input', () => { my.hint = h2.value; }); h2.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); think(); } else if (e.key === 'Escape') { e.stopPropagation(); off(); } });
    say.append(h2, btn('', my.busy === 'think' ? '在想' : my.ideas.length ? '再想几个' : '想几个', think));
    const ideas = make('div', 'ideas'); ideas.append(...my.ideas.map(t => btn('', t, () => use(t)))); ideas.hidden = !my.ideas.length;
    box.replaceChildren(i, row, ideas, say); grow();
  }
  const key = () => `${D.id}|${tab}`;
  function draw(stay) {
    const t = D.tabs[tab] ||= D.tabs[tab = 0], at = stay ? text.scrollTop : spots.get(key()) || 0; same = stay && t.html === shown; shown = t.html; if (!same) { turn++; eyes.disconnect(); quote = ''; }
    const sub = make('p', 'sub'), bits = [D.stage, D.sub, t.chars > 60 ? (t.words ? `${t.words} 词` : `${t.chars} 字`) : '', t.wants ? `图 ${t.has} / ${t.wants}` : ''].filter(Boolean); bits.forEach((b, i) => { if (i) sub.append('　'); sub.append(b === D.stage && D.you ? make('em', '', b) : b); });
    if (same) art.querySelector('.sub').replaceWith(sub); else { art.innerHTML = t.html; art.prepend(make('div', 'top'), sub); } if (!same || !name) top(); document.title = $('#name').textContent = t.title || D.title || 'Mass';
    if (!same) for (const f of art.querySelectorAll('figure[data-pic]')) eyes.observe(f);
    $('#tabs').replaceChildren(...(D.tabs.length > 1 ? D.tabs.map((x, i) => { const b = make('button', i === tab ? 'on' : '', x.name); b.type = 'button'; b.onclick = () => { if (i === tab) return; spots.set(key(), text.scrollTop); tab = i; name = null; draw(); }; return b; }) : []));
    $('#heads').replaceChildren(...(t.heads.length > 2 && t.heads.length < 15 ? t.heads.map((h, i) => { const b = make('button', '', h); b.type = 'button'; b.onclick = () => { const e = art.querySelector(`#h${i}`); text.scrollTo({ top: e.offsetTop - 92, behavior: still ? 'auto' : 'smooth' }); }; return b; }) : []));
    foot(); body.classList.toggle('you', !!D.you); text.scrollTop = at; where();
  }
  let quiet = 0;
  function where() {
    const all = text.scrollHeight, h = text.clientHeight, y = text.scrollTop; body.classList.toggle('short', all <= h + 4); body.classList.toggle('down', y > 110);
    const n = Math.max(12, Math.min(100, h / all * 100)), s = (100 - n) * (all > h ? y / (all - h) : 0); Object.assign($('#thumb').style, { strokeDasharray: `${n} 200`, strokeDashoffset: -s });
    let on = -1; for (const e of art.querySelectorAll('h2[id]')) if (e.offsetTop - 130 <= y) on++; if (y + h >= all - 4) on = art.querySelectorAll('h2[id]').length - 1; [...$('#heads').children].forEach((b, i) => b.classList.toggle('on', i === on));
  }
  text.addEventListener('scroll', () => { where(); body.classList.add('rolling'); clearTimeout(quiet); quiet = setTimeout(() => body.classList.remove('rolling'), 420); }, { passive: true });
  addEventListener('resize', where);

  // ---------------------------------------------------------------- 稿子：通过，或者说哪里要改；选中一段再写就是说那一段
  function foot() {
    const f = $('#foot'), typed = f.querySelector('textarea')?.value || ''; f.hidden = !D.acts?.length; body.classList.toggle('has-foot', !f.hidden); if (f.hidden) return f.replaceChildren();
    const kids = D.acts.map(a => { const b = make('button', '', a.t); b.type = 'button'; b.onclick = tryIt(async () => { b.disabled = true; try { const said = await act('do', { op: a.op, hash: D.hash }); if (said) toast(said); await again(); } finally { b.disabled = false; } }); return b; });
    if (D.ask) {
      const box = make('div', 'ask'), q = make('q'), i = make('textarea'), go = make('button'); q.hidden = true; go.type = 'submit'; go.setAttribute('aria-label', '发'); go.append(make('i', 'ico', '\uE74A')); i.rows = 1; i.placeholder = D.ask; i.value = typed;
      const grow = () => { i.style.height = '44px'; i.style.height = `${Math.min(140, i.scrollHeight)}px`; }; i.addEventListener('input', grow); if (typed) requestAnimationFrame(grow);
      i.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } }); box.append(q, i, go); kids.push(box);
    }
    f.replaceChildren(...kids);
  }
  $('#foot').addEventListener('submit', tryIt(async e => {
    e.preventDefault(); const i = $('#foot textarea'), t = i?.value.trim(); if (!t) return; i.disabled = true;
    try { toast(await act('do', { op: 'back', hash: D.hash, text: quote ? `「${quote}」这一段：${t}` : t })); i.value = ''; pin(''); await again(); } finally { i.disabled = false; }
  }));
  function pin(t) { quote = t; const q = $('#foot q'); if (q) { q.textContent = t; q.hidden = !t; } }
  document.addEventListener('mouseup', e => { if (e.target.closest?.('#foot, header')) return; setTimeout(() => { const s = getSelection(), t = s.isCollapsed || !art.contains(s.anchorNode) ? '' : String(s).replace(/\s+/g, ' ').trim(); pin(t.length > 160 ? `${t.slice(0, 80)}…${t.slice(-60)}` : t); }, 0); });

  // ---------------------------------------------------------------- 点、按键、拉大小
  art.addEventListener('click', tryIt(async e => {
    const a = e.target.closest('a'), img = e.target.closest('figure img');
    if (img) { $('#big img').src = img.src; $('#big').hidden = false; }
    else if (a?.dataset.url) await call(api.openLink(a.dataset.url)); else if (a?.dataset.path) await call(api.showPath(a.dataset.path));
  }));
  const unzoom = () => { $('#big').hidden = true; $('#big img').removeAttribute('src'); }; $('#big').addEventListener('click', unzoom); $('#close').addEventListener('click', () => close());
  addEventListener('keydown', e => {
    const typing = e.target.matches?.('textarea, input');
    if (e.key === 'Escape') { if (!$('#big').hidden) unzoom(); else if (typing) e.target.blur(); else close(); }
    else if (e.ctrlKey && ['=', '+', '-', '0'].includes(e.key)) { e.preventDefault(); act('zoom', { d: e.key === '0' ? 0 : e.key === '-' ? -1 : 1 }).then(z => toast(`${Math.round(z * 100)}%`)).catch(() => {}); }
    else if (!typing && [' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) && !e.target.closest?.('button')) text.focus({ preventScroll: true });
  });
  addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); act('zoom', { d: e.deltaY < 0 ? 1 : -1 }).catch(() => {}); } }, { passive: false });
  // ---------------------------------------------------------------- 从那个圆长成一块，关的时候收回去（../slab.js）
  const board = window.Slab(act);
  async function close() { if (shut) return; shut = true; spots.set(key(), text.scrollTop); await board.fold(); act('close').catch(() => {}); }
  async function again() { const v = await act('get'), same = D && v.id === D.id; if (D && !same) spots.set(key(), text.scrollTop); D = v; if (!same) { tab = 0; name = null; } draw(same); }
  api.onReader(e => { if (e.type === 'say') toast(e.text, 7000); if (e.type === 'doc') again().catch(x => toast(x.message)); });
  again().then(() => board.rise(D.from)).catch(e => { body.classList.add('shown', 'open'); art.textContent = e.message; act('ready').catch(() => {}); });
  window.Reader = { close, again, get D() { return D; } };
})();
