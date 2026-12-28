// 小红书：只是插件自己的小窗，给素材文件夹和要复制的字。不往小红书的网页里放任何东西，不读、不填、不点。
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k || k === 0)); return e; };
const call = async (op, a) => { const r = await chrome.runtime.sendMessage({ op, a }); if (!r?.ok) throw new Error(r?.error || '连不上 Mass'); return r.value; };
const btn = (t, fn, cls) => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', () => fn(b)); return b; };
const copy = (show, text, cls) => btn(show, async b => { try { await navigator.clipboard.writeText(text); } catch { return; } b.classList.add('did'); b.textContent = '复制了'; setTimeout(() => { b.textContent = show; }, 900); }, cls);
const main = document.getElementById('main'), say = (t, cls = 'mute') => main.replaceChildren(el('div', cls, t));
const row = (k, ...v) => v.some(Boolean) && el('div', 'r', el('span', '', k), el('div', '', ...v));
function piece(x) {
  if (!x.path) return el('section', '', el('h1', '', x.title), el('div', 'o', x.why || '小红书的图还没做'));
  const open = btn('打开文件夹', async b => { try { await call('xhsFolder', { id: x.id }); } catch (e) { b.after(el('div', 'o', e.message)); } }, 'm');
  return el('section', '', el('h1', '', x.title), el('div', 'mute', `${x.pics} 张图，按编号传`), el('div', 'b', open, copy('复制路径', x.path)),
    row('标题', x.head && copy(x.head, x.head, 'c')), row('正文', x.body && copy(x.body.replace(/\s+/g, ' '), x.body, 'c')), row('话题', ...x.tags.map(t => copy(`#${t}`, `#${t}`, 'c'))));
}
say('在找');
call('xhs').then(l => (l.length ? main.replaceChildren(...l.map(piece)) : say('没有等着发的小红书')), e => say(e.message, 'o'));
