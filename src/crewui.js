// 谁在做这个项目（项目页右边）、聊天室里能叫谁。
(() => {
  let seats = new Map();
  const STATE = { idle: '空闲', working: '干活中', waiting: '等你', offline: '那台不在线', paused: '停用', error: '出错' };
  const DO = { running: '在做', rest: '等额度恢复', ask: '问你', queued: '还没接' };
  async function load() { seats = new Map((await call(window.mass.team())).bots.map(b => [b.id, b])); }
  /** 手上的活：在做的写哪件、多久了；派了还没接的也写 */
  function doingHtml(b, projectId) {
    const x = b.doing?.[0];
    if (!x) return b.chat ? '<div class="crew-doing"><b>在和你说话</b></div>' : '';
    const say = y => (y.off && y.state !== 'queued' ? '做到一半' : DO[y.state]), more = b.doing.length - 1;
    const link = x.work && x.project === projectId ? ` data-act="p-work" data-work="${esc(x.work)}"` : '';
    return `<div class="crew-doing s-${x.off ? 'off' : x.state}"${link} title="${esc(b.doing.map(y => `${say(y)}：${y.title}`).join('\n'))}"><b>${say(x)}${since(x.at)}${more ? `<i>后面还有 ${more} 件</i>` : ''}</b><span>${esc(x.title)}</span></div>`;
  }
  function html(projectId) {
    const here = [...seats.values()].filter(b => b.at === projectId || b.doing?.some(x => x.project === projectId));
    return here.length ? `<h3>正在做</h3>${here.map(b => `<button type="button" class="crew-row" data-bot="${esc(b.id)}"><img src="${facePic(b)}" alt="" draggable="false"><span>${esc(b.name)}</span><em class="hr-state s-${b.state}">${STATE[b.state] || ''}</em></button>${doingHtml(b, projectId)}`).join('')}` : '';
  }
  /** 能派给谁：实习生不接项目的活，别的都行 */
  const canDo = () => bots.filter(b => !b.paused && !b.intern && !b.hand);
  const tagOf = b => (b.label && b.label !== b.name ? b.label : b.lead && b.name !== '助理' ? '助理' : '');
  $('#project').addEventListener('click', e => { const b = e.target.closest('.crew-row'); if (b) selectBot(b.dataset.bot); });
  window.MassCrew = { load, html, crew: () => canDo().map(b => ({ id: b.id, name: b.name, post: tagOf(b) })) };
})();
