// 那块黑板怎么从球里长出来、怎么收回去、怎么拉大小。看文章的和大窗口共用；act(操作, 参数) 去问各自的窗口（ready、home、grip）。
window.Slab = act => {
  const slab = document.querySelector('#slab'), body = document.body, still = matchMedia('(prefers-reduced-motion: reduce)').matches, root = () => getComputedStyle(document.documentElement);
  /** 圆在窗口外面的，从窗口里离它最近的地方开始；不知道在哪就从正中间 */
  function round(c, small) { const w = innerWidth, h = innerHeight, r = Math.min(c?.r || 40, w / 2 - 2, h / 2 - 2, small || 1e4), x = Math.max(r + 2, Math.min(w - r - 2, c?.x ?? w / 2)), y = Math.max(r + 2, Math.min(h - r - 2, c?.y ?? h / 2)); return { inset: `${y - r}px ${w - x - r}px ${h - y - r}px ${x - r}px`, borderRadius: `${r}px` }; }
  const full = () => { const s = root(), p = s.getPropertyValue('--pad'); return { inset: `${p} ${p} ${p} ${p}`, borderRadius: s.getPropertyValue('--r') }; };
  let moving = null;
  async function rise(from) {
    moving?.cancel(); moving = null; body.classList.add('shown'); await act('ready'); if (still) return body.classList.add('open');
    const a = moving = slab.animate([round(from), full()], { duration: 520, easing: root().getPropertyValue('--spring').trim(), fill: 'backwards' }); setTimeout(() => { if (moving === a) body.classList.add('open'); }, 170); await a.finished.catch(() => {});
  }
  async function fold() {
    body.classList.remove('open', 'you'); if (still) return body.classList.remove('shown');
    const to = await act('home').catch(() => null), a = moving = slab.animate([full(), { ...round(to, 32), offset: .85 }, { ...round(to, 32), opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.5, 0, .2, 1)', fill: 'forwards' });
    await a.finished.catch(() => {}); body.classList.remove('shown');
  }
  for (const g of document.querySelectorAll('.grip')) {
    let from = null; const by = e => ({ x: /x/.test(g.dataset.way) ? e.screenX - from.x : 0, y: /y/.test(g.dataset.way) ? e.screenY - from.y : 0 });
    g.addEventListener('pointerdown', e => { if (e.button) return; from = { x: e.screenX, y: e.screenY }; g.setPointerCapture(e.pointerId); act('grip', { on: 'start' }).catch(() => {}); });
    g.addEventListener('pointermove', e => { if (from) act('grip', { on: 'go', ...by(e) }).catch(() => {}); });
    for (const n of ['pointerup', 'pointercancel']) g.addEventListener(n, e => { if (from) act('grip', { on: 'end', ...by(e) }).catch(() => {}); from = null; });
  }
  return { rise, fold };
};
