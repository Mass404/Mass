// 大窗口的那块黑板：长出来、收回去、关。里面的页面还是 shell.js、desk.js 那些。
(() => {
  const act = async (op, a) => { const r = await window.mass.big(op, a); if (!r.ok) throw new Error(r.error); return r.value; }, board = window.Slab(act);
  let folding = false; const close = async () => { if (folding) return; folding = true; await board.fold(); await act('close').catch(() => {}); folding = false; };
  document.querySelector('#close').addEventListener('click', close);
  window.mass.onEvent(e => { if (e?.type === 'rise') board.rise(e.from); else if (e?.type === 'folded') document.body.classList.remove('shown', 'open'); });
  act('get').then(v => (v.quiet ? null : board.rise(v.from))).catch(() => document.body.classList.add('shown', 'open'));
})();
