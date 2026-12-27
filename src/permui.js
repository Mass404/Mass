// 设置页「权限」：每台电脑一份，哪些文件夹不能碰、哪些事点过「以后都允许」。数据和规矩在 perm.js。
window.MassPerm = (() => {
  const box = () => $('#s-perm');
  let rows = [];
  const chip = (text, act, attrs, title = '') => `<span class="chip note"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}<button type="button" data-perm="${act}" ${attrs} aria-label="去掉">×</button></span>`;
  const line = (k, v) => `<div class="dev-line"><span class="dev-k">${k}</span><span class="dev-v">${v}</span></div>`;
  function draw() {
    box().innerHTML = rows.map(d => {
      const at = `data-dev="${esc(d.id)}"`;
      const never = d.never.map(f => chip(f, 'free', `${at} data-key="${esc(f)}"`)).join('') + (d.me ? '<button type="button" class="link-quiet" data-perm="never">加文件夹</button>' : '');
      const always = d.always.map(x => chip(x.label, 'drop', `${at} data-kind="${esc(x.kind)}" data-key="${esc(x.key)}"`)).join('');
      const given = d.given.map(x => chip(`${x.name} ${x.folder}`, 'take', `data-bot="${esc(x.bot)}" data-key="${esc(x.folder)}"`)).join('');
      return `<div class="dev-card${d.me ? ' me' : ''}"><div class="dev-head"><b>${esc(d.name)}</b>${d.me ? '<span class="dev-tag">本机</span>' : ''}</div>${line('不能碰', never || '没有')}${line('不再问', always || '没有')}${given ? line('单独给过', given) : ''}</div>`;
    }).join('');
  }
  async function load() { rows = await call(window.mass.perm('view')); draw(); }
  box().addEventListener('click', async e => {
    const b = e.target.closest('[data-perm]');
    if (!b) return;
    const { perm: op, dev, kind, key, bot } = b.dataset;
    try {
      const folder = op === 'never' ? await call(window.mass.chooseFolder()) : key;
      if (!folder) return;
      rows = await call(window.mass.perm(op, { device: dev, kind, key: folder, bot }));
      draw();
    } catch (x) { toast(x.message); }
  });
  return { load };
})();
