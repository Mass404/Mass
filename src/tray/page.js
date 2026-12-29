// 素材盘：上面选平台，按住图或视频拖进网页，点一下字就复制。窗口和拖文件在 window.js，列什么在 ../kit.js。
(() => {
  const $ = s => document.querySelector(s), make = (tag, cls, t) => { const n = document.createElement(tag); if (cls) n.className = cls; if (t !== undefined) n.textContent = t; return n; };
  const act = async (op, a) => { const r = await window.mass.tray(op, a); if (!r.ok) throw new Error(r.error); return r.value; };
  let D = null, tab = '', hush = 0, shut = false, gone = null; const toast = (t, stay = 1600, more) => { const n = $('#toast'); n.replaceChildren(t, ...(more ? [more] : [])); n.classList.toggle('can', !!more); n.classList.add('on'); clearTimeout(hush); hush = setTimeout(() => n.classList.remove('on', 'can'), stay); };
  const sizeOf = n => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${Math.round(n / 1e6)} MB` : ''), film = f => /\.(mp4|mov|webm|mkv)$/i.test(f.name);
  /** 按住就拖：交给系统拖真的文件 */
  const drags = (n, a) => { n.draggable = true; n.addEventListener('dragstart', e => { e.preventDefault(); n.classList.add('held'); act('drag', a).catch(x => toast(x.message)).finally(() => n.classList.remove('held')); }); return n; };
  function tile(f, g, i) {
    const n = drags(make('div', film(f) ? 'tile film' : 'tile'), { g, i }), pic = make('i'); n.title = f.name; n.append(pic, make('b', '', f.what), ...(film(f) ? [make('small', '', sizeOf(f.size))] : []));
    act('thumb', { g, i }).then(u => { if (u) pic.style.backgroundImage = `url("${u}")`; else n.classList.add('bare'); }).catch(() => n.classList.add('bare'));
    n.addEventListener('dblclick', () => act('show', { g, i }).catch(x => toast(x.message))); return n;
  }
  function word(t) { const b = make('button', t.length > 60 ? 'word long' : 'word', t); b.type = 'button'; b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(t); toast('复制了'); } catch { toast('没复制上，再点一次'); } }); return b; }
  // 发好了：这家先收起来，几秒里还能撤；过了才记下
  async function settle() { const x = gone; if (!x) return; gone = null; clearTimeout(x.t); await act('sent', { g: x.g }); }
  async function sent(g) {
    await settle().catch(() => {}); const back = make('button', '', '撤回'); back.type = 'button'; gone = { g, t: setTimeout(() => settle().catch(e => { toast(e.message); draw(); }), 5000) };
    back.addEventListener('click', () => { clearTimeout(gone?.t); gone = null; tab = g; $('#toast').classList.remove('on', 'can'); draw(); }); draw(); toast(`${g} 发好了`, 4800, back);
  }
  function draw() {
    const L = D.groups.filter(x => x.name !== gone?.g), G = L.find(x => x.name === tab) || L[0], g = G?.name; $('#name').textContent = document.title = D.title;
    if (!G) { $('#tabs').replaceChildren(); return $('#text').replaceChildren(make('p', 'none', '都发完了')); } tab = g;
    $('#tabs').replaceChildren(...L.map(x => { const b = make('button', x === G ? 'on' : '', x.name); b.type = 'button'; b.addEventListener('click', () => { tab = x.name; draw(); $('#text').scrollTop = 0; }); return b; }));
    const grid = make('div', 'grid'); grid.append(...G.files.map((f, i) => tile(f, g, i)));
    const all = G.all && G.files.length > 1 ? [drags(make('div', 'all', `按住拖全部 ${G.files.length} 张`), { g })] : [];
    $('#text').replaceChildren(...all, grid, ...G.words.map(w => { const r = make('div', 'words'); r.append(make('span', '', w.k)); const v = make('div'); v.append(...w.v.map(word)); r.append(v); return r; }), (() => { const b = make('button', 'sent', `${g} 发好了`); b.type = 'button'; b.addEventListener('click', () => sent(g)); return b; })());
  }
  const again = async asked => { D = await act('get'); if (asked && D.tab) tab = D.tab; draw(); }, board = window.Slab(act);
  const close = async () => { if (shut) return; shut = true; await settle().catch(() => {}); await board.fold(); act('close').catch(() => {}); };
  $('#close').addEventListener('click', close); addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  $('#tabs').addEventListener('wheel', e => { $('#tabs').scrollLeft += e.deltaY; }, { passive: true });
  window.mass.onTray(e => { if (e.type === 'done') return void setTimeout(close, 900); shut = false; again(e.asked).catch(e => toast(e.message)); });
  again(true).then(() => board.rise(D.from)).catch(e => { document.body.classList.add('shown', 'open'); $('#text').textContent = e.message; act('ready').catch(() => {}); });
  window.Tray = { get D() { return D; }, close };
})();
