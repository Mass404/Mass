// 「页面」页：左边按项目、分组列目录，右边读和改。数据和规矩在 pages.js。
(() => {
  const page = $('#pages'), run = (op, a) => call(window.mass.plan(op, a));
  let list = null, all = [], proj = '', at = '', cur = null, q = '', hits = null, editing = false, old = false, shut = new Set(), timer = 0;
  const KIND = ['设定', '规则', '草稿'];
  const hid = p => all.some(x => x.off && x.ids.includes(p.pid));   // 收起来的项目：不混在「全部」里
  const mine = () => list.filter(p => (proj ? null : !hid(p)) ?? all.find(x => x.id === proj)?.ids.includes(p.pid));

  const row = (p, near) => `<button type="button" class="pg-row${p.id === at ? ' on' : ''}${p.archived ? ' off' : ''}" data-act="pick" data-id="${esc(p.id)}"><span>${esc(p.title)}</span><i>${esc(proj ? '' : p.section || '')}</i><i>${p.updatedAt.slice(5, 10)}</i>${near ? `<small>${esc(near)}</small>` : ''}</button>`;
  function drawList() {
    const box = page.querySelector('.pg-list'), top = box.scrollTop, byNew = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
    if (hits) box.innerHTML = hits.map(h => { const p = list.find(x => x.id === h.id); return p ? row(p, h.near) : ''; }).join('') || '<p class="muted">没搜到</p>';
    else {
      const g = new Map(), rows = mine().filter(p => old || !p.archived).sort(byNew);
      for (const p of rows) { const k = proj ? p.section || p.kind : p.projectName; if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
      box.innerHTML = [...g].map(([k, ps]) => `<section><button type="button" class="td-h" data-act="fold" data-name="${esc(k)}" aria-expanded="${!shut.has(k)}">${esc(k)}<b>${ps.length}</b></button>${shut.has(k) ? '' : ps.map(p => row(p)).join('')}</section>`).join('') || '<p class="muted">还没有页面</p>';
    }
    box.scrollTop = top;
  }
  function drawTop() {
    const n = p => list.filter(x => !x.archived && p.ids.includes(x.pid)).length, chips = all.map(p => ({ ...p, n: n(p) })).filter(p => (p.n && !p.off) || p.id === proj).sort((a, b) => b.n - a.n);
    const chip = (id, name, c) => `<button type="button" class="mem-kind ${id === proj ? 'on' : ''}" data-act="proj" data-id="${esc(id)}">${esc(name)}<b>${c}</b></button>`;
    page.querySelector('.box-kinds').innerHTML = chip('', '全部', list.filter(p => !p.archived && !hid(p)).length) + chips.map(p => chip(p.id, p.name, p.n)).join(''); asPick(page.querySelector('.box-kinds'), '哪个项目');
    const off = mine().filter(p => p.archived).length, b = page.querySelector('[data-act="old"]'); b.hidden = !off; b.textContent = old ? '收起归档的' : `归档的 ${off}`;
    page.querySelector('[data-act="new"]').hidden = !proj;
  }
  function draw() {
    const box = page.querySelector('.pg-side'), p = cur;
    if (!p) { box.innerHTML = ''; return; }
    const top = box.dataset.id === p.id ? box.querySelector('.pg-doc')?.scrollTop || 0 : 0; box.dataset.id = p.id || '';
    const kinds = `<select name="kind" aria-label="类别">${KIND.map(k => `<option${k === p.kind ? ' selected' : ''}>${k}</option>`).join('')}</select>`;
    box.innerHTML = editing ? `<form class="pg-edit"><div class="pg-top"><input name="title" value="${esc(p.title)}" placeholder="标题" aria-label="标题" autocomplete="off">${kinds}<input name="section" value="${esc(p.section)}" placeholder="分组" aria-label="分组" autocomplete="off"></div><textarea name="body" aria-label="正文" spellcheck="false">${esc(p.body)}</textarea><footer><button class="button primary">存下</button><button type="button" class="link-quiet" data-act="back">取消</button></footer></form>`
      : `<header><h2>${esc(p.title)}</h2><span class="muted">${esc([p.projectName, p.section, p.updatedAt.slice(0, 10), p.archived && '归档了'].filter(Boolean).join('　'))}</span></header>${p.other?.length ? `<p class="error">两台同时改过这一页，这里是后改的。${p.other.map(f => `<a class="path-link" data-path="${esc(f)}">另一份</a>`).join(' ')}</p>` : ''}<div class="pg-doc md">${window.MassDoc.doc(p.body.replace(/^\s*#\s+(.+)/, (m, t) => (p.title.startsWith(t.trim()) ? '' : m)))}</div><footer><button type="button" class="button subtle" data-act="edit">改</button><button type="button" class="link-quiet" data-act="copy">复制全文</button><button type="button" class="link-quiet" data-act="arch">${p.archived ? '拿回来' : '归档'}</button></footer>`;
    const d = box.querySelector('.pg-doc'); if (d) d.scrollTop = top;
  }
  async function load() { const [ps, v] = await Promise.all([run('pages'), run('view')]); list = ps; all = v.projects; if (view !== 'pages') return; drawTop(); drawList(); }
  async function pick(id) { at = id; editing = false; if (list) drawList(); const p = await run('page', { id }); if (at !== id) return; cur = p; at = p.id; draw(); }
  async function search() { const t = q.trim(); hits = t ? await run('find', { q: t, project: proj }).catch(e => { toast(e.message); return []; }) : null; if (q.trim() === t) drawList(); }

  page.innerHTML = `<div class="pg-main"><header class="cal-head"><nav class="box-kinds"></nav><input class="td-q" type="search" placeholder="搜正文" aria-label="搜页面" autocomplete="off"><button type="button" class="link-quiet" data-act="old"></button><button type="button" class="button primary" data-act="new">新开一页</button></header><div class="pg-list"></div></div><div class="pg-side"></div><button type="button" class="side-x" data-act="shut" aria-label="收起右边"><i class="mdl">&#xE711;</i></button>`;
  page.addEventListener('input', e => { if (e.target.matches('.td-q')) { q = e.target.value; clearTimeout(timer); timer = setTimeout(search, 250); } });
  page.addEventListener('submit', async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    try {
      const r = await run('write', cur.id ? { id: cur.id, version: cur.version, ...f } : { project: proj, ...f });
      editing = false; await load(); await pick(r.id);
    } catch (x) { toast(x.message); }
  });
  page.addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const a = b.dataset.act;
    try {
      if (a === 'pick') { if (editing && b.dataset.id !== at) return toast('先存下或者取消'); return await pick(b.dataset.id); }
      if (a === 'fold') { const n = b.dataset.name; if (shut.has(n)) shut.delete(n); else shut.add(n); return drawList(); }
      if (a === 'proj') { proj = b.dataset.id; shut.clear(); drawTop(); page.querySelector('.pg-list').scrollTop = 0; return q.trim() ? search() : drawList(); }
      if (a === 'old') { old = !old; drawTop(); return drawList(); }
      if (a === 'edit') { editing = true; draw(); return page.querySelector('.pg-edit textarea').focus(); }
      if (a === 'back') { editing = false; if (!cur.id) { cur = null; at = ''; } return draw(); }
      if (a === 'new') { cur = { id: '', title: '', kind: '草稿', section: '', body: '' }; at = ''; editing = true; draw(); return page.querySelector('.pg-edit [name=title]').focus(); }
      if (a === 'shut') { if (editing) return toast('先存下或者取消'); at = ''; cur = null; drawList(); return draw(); }
      if (a === 'copy') { await navigator.clipboard.writeText(cur.body); return toast('复制了'); }
      if (a === 'arch') { await run('write', { id: cur.id, archived: !cur.archived }); await load(); return await pick(cur.id); }
    } catch (x) { toast(x.message); }
  });
  window.mass.onEvent(e => { if (view === 'pages' && !editing && ['plan', 'synced'].includes(e?.type)) { clearTimeout(timer); timer = setTimeout(() => load().then(() => at && pick(at)).catch(() => {}), 500); } });
  window.MassPages = { open: async (id, project) => { showView('pages'); if (project !== undefined) proj = project; if (list) { drawTop(); drawList(); } try { await load(); if (id) await pick(id); } catch (e) { toast(e.message); } } };
})();
