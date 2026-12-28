// 「条目」页：左边选游戏、分类、条目，右边直接改。数据和规矩在 entries.js，导出在 entrygame.js。
(() => {
  const page = $('#entry'), run = (op, a) => call(window.mass.entry(op, a));
  let all = null, proj = '', kind = '', rows = null, at = '', cur = null, q = '', old = false, open = new Set(), out = null, naming = false, timer = 0, seq = 0, brush = { kind: '', group: 'solid' };
  const game = () => all?.find(p => p.id === proj);
  const row = r => `<button type="button" class="pg-row${r.id === at ? ' on' : ''}${r.archived ? ' off' : ''}" data-act="pick" data-id="${esc(r.id)}"><span>${esc(r.name)}</span>${q.trim() ? `<small>${esc(r.kind)}</small>` : ''}</button>`;
  const more = n => (n > 0 ? `<p class="muted">还有 ${n} 条，搜一搜</p>` : '');
  const head = (act, id, name, n, on) => `<button type="button" class="td-h" data-act="${act}" data-id="${esc(id)}" aria-expanded="${on}">${esc(name)}<b>${n}</b></button>`;

  function drawTop() {
    page.querySelector('.box-kinds').innerHTML = all.length > 1 ? all.map(p => `<button type="button" class="mem-kind ${p.id === proj ? 'on' : ''}" data-act="proj" data-id="${esc(p.id)}">${esc(p.name)}<b>${p.n}</b></button>`).join('') : ''; asPick(page.querySelector('.box-kinds'), '哪个游戏');
    const off = game()?.cats.reduce((n, c) => n + c.off, 0) || 0, b = page.querySelector('[data-act="old"]'); b.hidden = !off; b.textContent = old ? '收起归档的' : `归档的 ${off}`;
    page.querySelector('[data-act="new"]').hidden = !kind || !!q.trim();
  }
  function drawList() {
    const box = page.querySelector('.pg-list'), top = box.scrollTop, g = game();
    if (!g) { box.innerHTML = '<p class="muted">还没有哪个游戏的条目搬进来</p>'; return; }
    if (q.trim()) box.innerHTML = rows ? rows.rows.map(row).join('') + more(rows.total - rows.rows.length) || '<p class="muted">没搜到</p>' : '';
    else {
      const inside = () => {   // 打开的那一类：写了按哪个字段分组的分着列
        if (!rows) return '';
        if (!rows.rows.some(r => r.group)) return rows.rows.map(row).join('') + more(rows.total - rows.rows.length);
        const m = new Map(); for (const r of rows.rows) { if (!m.has(r.group)) m.set(r.group, []); m.get(r.group).push(r); }
        return [...m].map(([k, l]) => `<div class="en-g">${head('group', k, k, l.length, open.has(k))}${open.has(k) ? l.map(row).join('') : ''}</div>`).join('');
      };
      const groups = new Map(); for (const c of g.cats) if (c.n || old && c.off) { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c); }
      box.innerHTML = [...groups].map(([name, cs]) => `${groups.size > 1 ? `<h4>${esc(name)}</h4>` : ''}${cs.map(c => `<section>${head('kind', c.id, c.name, c.n + (old ? c.off : 0), c.id === kind)}${c.id === kind ? inside() : ''}</section>`).join('')}`).join('');
    }
    box.scrollTop = top;
  }

  // ---------------------------------------------------------------- 右边
  const refName = v => (cur.names[v] ? `${cur.names[v]}` : v);
  const poolText = v => (v || []).map(m => [m.target, m.weight ?? '', m.count ?? ''].join('  ').trim()).join('\n');
  // 一行一行的格子：列的键、名字、多行的还是单行的；第一列要是没有名字就显示代号
  const TABLE = { params: [['name', '名字'], ['value', '值'], ['unit', '单位'], ['note', '备注', 1]], texts: [['key', '代号'], ['text', '文字', 1]], sounds: [['name', '名字'], ['db', '音量'], ['where', '在哪响', 1]] };
  const words = () => q.toLowerCase().split(/\s+/).filter(Boolean), hits = r => { const w = words(), t = Object.values(r).join('\n').toLowerCase(); return w.length && w.every(x => t.includes(x)); };
  function table(id, f) {
    const cols = TABLE[f.type], cell = (r, [k, n, long]) => { const a = `data-f="${esc(id)}" data-row="${esc(r.key)}" data-col="${k}" aria-label="${esc(`${r.name || r.key} ${n}`)}" title="${esc(r.key)}"`; return long ? `<textarea ${a} rows="1" spellcheck="false">${esc(r[k] ?? '')}</textarea>` : `<input ${a} value="${esc(r[k] ?? '')}" autocomplete="off">`; };
    return `<div class="en-table ${f.type}">${(f.value || []).map(r => `<div class="en-row${hits(r) ? ' hit' : ''}">${cols.map(c => cell(r, c)).join('')}${f.type === 'sounds' && cur.play ? `<button type="button" class="link-quiet" data-act="play" data-id="${esc(r.key)}" aria-label="听「${esc(r.name || r.key)}」">▶</button>` : ''}<button type="button" class="link-quiet" data-act="cut" data-f="${esc(id)}" data-id="${esc(r.key)}" aria-label="删掉「${esc(r.name || r.key)}」这一行">×</button></div>`).join('')}<div class="en-row"><input data-f="${esc(id)}" data-new="1" placeholder="加一行，写代号" aria-label="加一行，写代号" autocomplete="off"></div></div>`;
  }
  const SIDE = 5, at2 = (l, x, y) => l.findIndex(c => (Array.isArray(c) ? c[0] === x && c[1] === y : c.x === x && c.y === y));
  function grid(id, f) {
    const v = f.value || { cells: [], slots: [] }, slots = v.slots || [], side = Math.max(SIDE, ...v.cells.flat().map(n => n + 1), ...slots.flatMap(s => [s.x + 1, s.y + 1])), name = k => cur.slots.find(s => s.id === k)?.name || k;
    let cells = ''; for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { const s = slots[at2(slots, x, y)]; cells += `<button type="button" class="${at2(v.cells, x, y) >= 0 ? 'on' : s ? `slot ${s.group === 'hollow' ? 'hollow' : 'solid'}` : ''}" data-act="cell" data-f="${esc(id)}" data-x="${x}" data-y="${y}"${s ? ` title="${esc(name(s.kind))}"` : ''} aria-label="第 ${y + 1} 行第 ${x + 1} 格${s ? `，${esc(name(s.kind))}` : ''}">${s ? esc(name(s.kind).slice(0, 1)) : ''}</button>`; }
    const n = new Map(); for (const s of slots) { const k = `${name(s.kind)}${s.group === 'hollow' ? '（空心）' : ''}`; n.set(k, (n.get(k) || 0) + 1); }
    return `<div class="en-shape"><div class="en-grid" data-side="${side}">${cells}</div><div class="en-brush">${cur.slots.length ? `<select data-brush="kind" aria-label="点格子时放什么"><option value="">占格</option>${cur.slots.map(s => `<option value="${esc(s.id)}"${brush.kind === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>${brush.kind ? `<select data-brush="group" aria-label="实心还是空心"><option value="solid">实心</option><option value="hollow"${brush.group === 'hollow' ? ' selected' : ''}>空心</option></select>` : ''}` : ''}<span class="muted">${v.cells.length} 格${[...n].map(([k, c]) => `　${esc(k)} ${c}`).join('')}</span></div></div>`;
  }
  // 按这一行的音量放一遍；在响的时候再点是停
  let ear = null, on = null;
  async function play(b) {
    const same = on?.id === b.dataset.id; on?.src.stop(); on = null; if (same) return;
    const bytes = await run('sound', { project: proj, key: b.dataset.id }), db = Number(b.closest('.en-row').querySelector('[data-col="db"]').value) || 0;
    ear ||= new AudioContext(); const src = ear.createBufferSource(), gain = ear.createGain(); src.buffer = await ear.decodeAudioData(new Uint8Array(bytes).buffer); gain.gain.value = 10 ** (db / 20);
    src.connect(gain).connect(ear.destination); on = { id: b.dataset.id, src }; src.onended = () => { if (on?.src === src) on = null; }; src.start();
  }
  /** 点一格：占格和触发位互相顶掉，同样的再点一次拿掉 */
  function paint(v, x, y) {
    const cells = v.cells.slice(), slots = (v.slots || []).slice(), i = at2(cells, x, y), j = at2(slots, x, y), was = slots[j];
    if (i >= 0) cells.splice(i, 1); if (j >= 0) slots.splice(j, 1);
    if (!brush.kind) { if (i < 0) cells.push([x, y]); } else if (!(was?.kind === brush.kind && was.group === brush.group)) slots.push({ x, y, kind: brush.kind, group: brush.group });
    return { cells: cells.sort((a, b) => a[1] - b[1] || a[0] - b[0]), slots: slots.sort((a, b) => a.y - b.y || a.x - b.x) };
  }
  const fieldAt = id => { for (const p of cur.parts) for (const f of p.fields) if (`${p.id}.${f.key}` === id) return f; };
  function field(p, f) {
    const id = `${p.id}.${f.key}`, v = f.value, a = `data-f="${esc(id)}" data-t="${f.type}" aria-label="${esc(f.name)}"${f.from ? ' class="from"' : ''}`, area = (t, n = 0) => `<textarea ${a} rows="${Math.min(14, Math.max(2, n || String(t).split('\n').length + Math.floor(String(t).length / 60)))}" spellcheck="false">${esc(t)}</textarea>`;
    const wide = ['longtext', 'pool', 'refs'].includes(f.type) || f.type === 'text' && String(v ?? '').length > 40;
    let html;
    if (TABLE[f.type]) return `<div class="en-f wide all">${p.fields.length > 1 ? `<span>${esc(f.name)}</span>` : ''}${table(id, f)}</div>`;
    if (f.type === 'grid') return `<div class="en-f wide"><span>${esc(f.name)}</span>${grid(id, f)}</div>`;
    if (f.type === 'size') return `<div class="en-f"><span>${esc(f.name)}${f.unit ? `<i>${esc(f.unit)}</i>` : ''}</span><span class="en-size">${['w', 'h'].map(k => `<input data-f="${esc(id)}" data-t="size" data-col="${k}" value="${esc(v?.[k] ?? '')}" inputmode="decimal" autocomplete="off" aria-label="${esc(f.name)}${k === 'w' ? '宽' : '高'}">`).join('×')}</span></div>`;
    if (f.type === 'choice') { const list = [...new Set([...(f.options || []), ...(v ? [v] : [])])]; html = `<select ${a}><option value=""></option>${list.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`; }
    else if (f.type === 'bool') html = `<select ${a}><option value=""></option><option value="true"${v === true ? ' selected' : ''}>是</option><option value="false"${v === false ? ' selected' : ''}>否</option></select>`;
    else if (f.type === 'ref') html = `<span class="en-ref"><input ${a} data-ref="${esc(f.ref)}" value="${esc(v ?? '')}" autocomplete="off" list="en-near">${v ? `<button type="button" class="link-quiet" data-act="pick" data-id="${esc(v)}">${esc(refName(v))}</button>` : ''}</span>`;
    else if (f.type === 'refs') html = area((v || []).join('\n'));
    else if (f.type === 'pool') html = area(poolText(v)) + `<span class="en-refs">${(v || []).map(m => `<button type="button" class="link-quiet" data-act="pick" data-id="${esc(m.target)}">${esc(refName(m.target))}</button>`).join('')}</span>`;
    else if (f.type === 'number') html = `<input ${a} value="${esc(v ?? '')}" inputmode="decimal" autocomplete="off">`;
    else if (['text', 'color', 'asset'].includes(f.type) && !wide) html = `<input ${a} value="${esc(v ?? '')}" autocomplete="off">`;
    else if (['text', 'longtext'].includes(f.type)) html = area(v ?? '');
    else html = area(v === undefined ? '' : JSON.stringify(v));
    return `<label class="en-f${wide ? ' wide' : ''}"><span>${esc(f.name)}${f.unit ? `<i>${esc(f.unit)}</i>` : ''}</span>${html}</label>`;
  }
  function draw() {
    const box = page.querySelector('.pg-side');
    if (out) return drawOut(box);
    if (!cur) { box.innerHTML = ''; return; }
    const c = cur, fresh = box.dataset.id !== c.id, top = !fresh ? box.querySelector('.pg-doc')?.scrollTop || 0 : 0; box.dataset.id = c.id;
    const many = c.parts.length > 1, link = (id, t) => `<button type="button" class="link-quiet" data-act="pick" data-id="${esc(id)}">${esc(t || id)}</button>`;
    box.innerHTML = `<header><input class="en-name" data-k="name" value="${esc(c.name)}" aria-label="名字" autocomplete="off"><span class="muted">${esc(c.kind)}　${naming ? `<input class="en-key" value="${esc(c.key)}" aria-label="代号" autocomplete="off">` : `<button type="button" class="link-quiet" data-act="key" title="改代号">${esc(c.key)}</button>`}${c.archived ? '　归档了' : ''}${c.template ? `　模板 ${link(c.template, c.names[c.template])}` : ''}</span></header>
      <div class="pg-doc">${c.art.length ? `<div class="en-art">${c.art.map(a => `<figure><img data-file="${esc(a.file)}" alt="${esc(a.slot)}"></figure>`).join('')}</div>` : ''}${c.parts.map(p => `${many ? `<h4>${esc(p.name)}</h4>` : ''}<div class="en-form">${p.fields.map(f => field(p, f)).join('')}${p.extra ? `<label class="en-f wide"><span>自定义项</span><textarea rows="3" readonly>${esc(JSON.stringify(p.extra))}</textarea></label>` : ''}</div>`).join('')}
      <div class="en-form"><label class="en-f wide"><span>备注</span><textarea data-k="notes" rows="${Math.min(10, 2 + c.notes.split('\n').length)}" spellcheck="false">${esc(c.notes)}</textarea></label></div>
      ${c.links.length ? `<p class="en-refs"><span class="muted">关联</span>${c.links.map(l => link(l.target, `${l.label} ${c.names[l.target] || ''}`)).join('')}</p>` : ''}${c.usersN ? `<p class="en-refs"><span class="muted">${c.usersN} 条引用它</span>${c.users.map(u => link(u, c.names[u])).join('')}</p>` : ''}</div>
      <footer><button type="button" class="link-quiet" data-act="arch">${c.archived ? '拿回来' : '归档'}</button><button type="button" class="link-quiet" data-act="copy">复制编号</button></footer>`;
    box.querySelector('.pg-doc').scrollTop = top; for (const g of box.querySelectorAll('.en-grid')) g.style.setProperty('--n', g.dataset.side);
    if (fresh) box.querySelector('.en-row.hit')?.scrollIntoView({ block: 'center' });
    for (const img of box.querySelectorAll('img[data-file]')) run('art', { project: proj, file: img.dataset.file }).then(u => { if (u) img.src = u; else img.closest('figure').remove(); }).catch(() => {});
  }
  function drawOut(box) {
    const n = f => [f.added.length && `加 ${f.added.length}`, f.changed.length && `改 ${f.changed.length}`, f.gone.length && `少 ${f.gone.length}`].filter(Boolean).join('　'), ids = f => [...f.added, ...f.changed, ...f.gone];
    box.dataset.id = '';
    if (out.busy) { box.innerHTML = '<p class="muted">在看…</p>'; return; }
    if (out.ask) { box.innerHTML = `<header><h2>「${esc(game().name)}」用它自己的程序导出</h2></header><div class="pg-doc"><p>${esc(out.ask)}</p></div><footer><button type="button" class="primary" data-act="allow">在这台电脑上让它跑</button><button type="button" class="link-quiet" data-act="shut">关掉</button></footer>`; return; }
    box.innerHTML = `<header><h2>${out.wrote.length ? '导出好了' : out.blockers.length ? '先改好这些才能导出' : out.files.length ? '要导出的改动' : '游戏里的已经是最新的'}</h2></header><div class="pg-doc">${out.blockers.map(b => `<p class="error">${esc(b)}</p>`).join('')}${out.files.map(f => `<h4>${esc(f.path)}　<span class="muted">${n(f)}</span></h4><p class="muted">${esc(ids(f).slice(0, 60).join('、'))}${ids(f).length > 60 ? '…' : ''}</p>`).join('')}${out.missing.length ? `<h4>缺必填，没导出　<span class="muted">${out.missing.length}</span></h4>${out.missing.slice(0, 60).map(m => `<p><button type="button" class="link-quiet" data-act="pick" data-id="${esc(m.id)}">${esc(m.name)}</button>　<span class="muted">${esc(m.lack.join('、'))}</span></p>`).join('')}` : ''}</div>
      <footer>${!out.wrote.length && !out.blockers.length && out.files.length ? '<button type="button" class="primary" data-act="write">导出</button>' : ''}<button type="button" class="link-quiet" data-act="shut">${out.wrote.length ? '好' : '关掉'}</button></footer>`;
  }

  // ---------------------------------------------------------------- 取
  async function loadRows() { if (!all) return; const n = ++seq, t = q.trim(); rows = null; const r = t || kind ? await run('rows', { project: proj, kind, q: t, archived: old }) : null; if (n === seq) { rows = r; drawTop(); drawList(); } }
  async function load() { all = await run('view'); if (view !== 'entry') return; if (!game()) { proj = all[0]?.id || ''; kind = ''; } drawTop(); await loadRows(); drawList(); }
  async function pick(id) { out = null; naming = false; at = id; drawList(); const c = await run('item', { project: proj, id }); if (at !== id) return; cur = c; at = c.id; draw(); page.querySelector('.pg-list .pg-row.on')?.scrollIntoView({ block: 'nearest' }); }

  // 框里的字 → 存的值
  const lines = t => t.split('\n').map(s => s.trim()).filter(Boolean);
  function valueOf(el) {
    const t = el.dataset.t, v = el.value;
    if (!v.trim()) return null;
    if (t === 'bool') return v === 'true';
    if (t === 'refs') return lines(v);
    if (t === 'pool') { const was = new Map((cur.parts.flatMap(p => p.fields.map(f => [`${p.id}.${f.key}`, f.value])).find(x => x[0] === el.dataset.f)?.[1] || []).map(m => [m.target, m])); return lines(v).map(l => { const p = l.split(/\s{2,}|\t/), num = x => (x === undefined || x === '' ? undefined : Number(x)); if (p.slice(1).some(x => x && Number.isNaN(Number(x)))) throw new Error(`这一行看不懂：${l}`); return { ...(was.get(p[0]) || {}), target: p[0], ...(num(p[1]) === undefined ? {} : { weight: num(p[1]) }), ...(num(p[2]) === undefined ? {} : { count: num(p[2]) }) }; }); }
    return v;
  }
  /** 改完一格就存；存不进去把原来的放回去，说为什么 */
  async function save(el) {
    const id = cur.id, a = { project: proj, id };
    try {
      if (el.classList.contains('en-key')) { if (el.value.trim() === cur.key) { naming = false; return draw(); } const r = await run('rename', { ...a, key: el.value.trim() }); naming = false; toast(r.users ? `${r.users} 条引用它的跟着改了` : '改了'); await load(); return await pick(r.id); }
      const at3 = el.dataset.f, was = at3 && fieldAt(at3)?.value;
      if (el.dataset.new) { if (!el.value.trim()) return; if ((was || []).some(r => r.key === el.value.trim())) throw new Error('已经有这一行了'); a.values = { [`${at3}[${el.value.trim()}]`]: {} }; }
      else if (el.dataset.row !== undefined) a.values = { [`${at3}[${el.dataset.row}].${el.dataset.col}`]: el.value };
      else if (el.dataset.t === 'size') { const s = { ...was, [el.dataset.col]: el.value.trim() ? Number(el.value) : 0 }; if (Number.isNaN(s[el.dataset.col])) throw new Error(`要数字：${el.value}`); if (s.w && !s.h || !s.w && s.h) { const f = fieldAt(at3); f.value = s; return; } a.values = { [at3]: s.w && s.h ? s : null }; }
      else if (el.dataset.k) a[el.dataset.k] = el.value; else a.values = { [el.dataset.f]: valueOf(el) };
      const r = await run('set', a); if (at !== id) return;
      if (r.wrote) { const c = await run('item', { project: proj, id }); if (at !== id) return; cur = c; if (el.dataset.k === 'name') { const x = rows?.rows.find(x => x.id === id); if (x) x.name = c.name; drawList(); } if (['ref', 'refs', 'pool'].includes(el.dataset.t) || el.dataset.new || el.dataset.col === 'key' || el.classList.contains('from')) draw(); }
    } catch (x) { toast(x.message); if (at === id) draw(); }
  }

  page.innerHTML = `<div class="pg-main"><header class="cal-head"><nav class="box-kinds"></nav><input class="td-q" type="search" placeholder="搜条目" aria-label="搜条目" autocomplete="off"></header><div class="pg-list"></div><footer><button type="button" class="link-quiet" data-act="new">加一条</button><button type="button" class="link-quiet" data-act="out">导出到游戏</button><button type="button" class="link-quiet" data-act="old"></button></footer></div><div class="pg-side"></div><datalist id="en-near"></datalist>`;
  page.addEventListener('input', e => {
    if (e.target.matches('.td-q')) { q = e.target.value; clearTimeout(timer); timer = setTimeout(() => loadRows().catch(x => toast(x.message)), 200); }
    else if (e.target.dataset.ref !== undefined && e.target.value.trim()) { const t = e.target; clearTimeout(timer); timer = setTimeout(async () => { const l = await run('near', { project: proj, kind: t.dataset.ref, q: t.value }).catch(() => []); $('#en-near').innerHTML = l.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join(''); }, 150); }
  });
  page.addEventListener('change', e => { if (e.target.dataset.brush) { brush[e.target.dataset.brush] = e.target.value; return draw(); } if (e.target.closest('.pg-side') && (e.target.dataset.f || e.target.dataset.k || e.target.classList.contains('en-key'))) save(e.target); });
  page.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.pg-side input')) e.target.blur(); if (e.key === 'Escape' && naming) { naming = false; draw(); } });
  page.addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    try {
      if (a === 'pick') return await pick(id);
      if (a === 'kind') { kind = kind === id ? '' : id; open.clear(); rows = null; drawTop(); return await loadRows().then(drawList); }
      if (a === 'group') { if (open.has(id)) open.delete(id); else open.add(id); return drawList(); }
      if (a === 'proj') { proj = id; kind = ''; at = ''; cur = out = null; draw(); drawTop(); page.querySelector('.pg-list').scrollTop = 0; return await loadRows().then(drawList); }
      if (a === 'old') { old = !old; drawTop(); return await loadRows(); }
      if (a === 'key') { naming = true; draw(); const i = page.querySelector('.en-key'); i.focus(); return i.select(); }
      if (a === 'copy') { await navigator.clipboard.writeText(cur.id); return toast('复制了'); }
      if (a === 'arch') { await run('set', { project: proj, id: cur.id, archived: !cur.archived }); await load(); return await pick(cur.id); }
      if (a === 'new') { let n = 1, r; for (;; n++) try { r = await run('add', { project: proj, kind, name: n > 1 ? `新的 ${n}` : '新的' }); break; } catch (x) { if (n > 50 || !/已经有/.test(x.message)) throw x; } await load(); await pick(r); naming = true; draw(); const i = page.querySelector('.en-name'); i.focus(); return i.select(); }
      if (a === 'play') return await play(b);
      if (a === 'cut') { await run('set', { project: proj, id: cur.id, values: { [`${b.dataset.f}[${id}]`]: null } }); cur = await run('item', { project: proj, id: cur.id }); return draw(); }
      if (a === 'cell') { const f = fieldAt(b.dataset.f), x = +b.dataset.x, y = +b.dataset.y; await run('set', { project: proj, id: cur.id, values: { [b.dataset.f]: paint(f.value || { cells: [], slots: [] }, x, y) } }); cur = await run('item', { project: proj, id: cur.id }); draw(); return page.querySelector(`.en-grid [data-f="${CSS.escape(b.dataset.f)}"][data-x="${x}"][data-y="${y}"]`)?.focus(); }
      if (['out', 'write', 'allow'].includes(a)) { at = ''; cur = null; out = { busy: true }; drawList(); draw(); const p = proj; try { const r = await run('export', { project: p, dry: a !== 'write', allow: a === 'allow' }); if (p === proj && out?.busy) out = r; } catch (x) { out = null; draw(); throw x; } return draw(); }
      if (a === 'shut') { out = null; return draw(); }
    } catch (x) { toast(x.message); }
  });
  // 别处（AI、脚本）改了：正在打字的那一格不动它
  window.mass.onEvent(e => { if (view !== 'entry' || !['entry', 'synced'].includes(e?.type)) return; clearTimeout(timer); timer = setTimeout(async () => { try { await load(); const id = at; if (!id) return; const c = await run('item', { project: proj, id }); if (at === id && !out && !naming && !page.querySelector('.pg-side :is(input, textarea, select):focus')) { cur = c; draw(); } } catch { /* 下次再说 */ } }, 600); });
  window.MassEntry = { open: async (project, id) => { showView('entry'); if (project) { proj = project; kind = ''; } try { await load(); if (id) await pick(id); } catch (x) { toast(x.message); } } };
})();
