// 小红书、X：只是插件自己的边栏，给素材文件夹、要复制的字和图。不往网页里放任何东西，不读、不填、不点
// （小红书警告过账号；X 不许用脚本操作它的网页，会封号）。
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k || k === 0)); return e; };
const call = async (op, a) => { const r = await chrome.runtime.sendMessage({ op, a }); if (!r?.ok) throw new Error(r?.error || '连不上 Mass'); return r.value; };
const btn = (t, fn, cls) => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', () => fn(b)); return b; };
const flash = (b, show, t = '复制了') => { b.classList.add('did'); b.textContent = t; setTimeout(() => { b.textContent = show; }, 900); };
const copy = (show, text, cls) => btn(show, async b => { try { await navigator.clipboard.writeText(text); flash(b, show); } catch { flash(b, show, '没复制上，再点一次'); } }, cls);
/** 带样式的正文：小标题、加粗、列表、链接都在 */
const rich = (show, html, text, cls) => btn(show, async b => {
  try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); flash(b, show); } catch { flash(b, show, '没复制上，再点一次'); }
}, cls);
const main = document.getElementById('main'), say = (t, cls = 'mute') => main.replaceChildren(el('div', cls, t));
const row = (k, ...v) => v.some(Boolean) && el('div', 'r', el('span', '', k), el('div', '', ...v));
const top2 = (op, x) => el('div', 'b', btn('打开文件夹', async b => { try { await call(op, { id: x.id }); } catch (e) { b.after(el('div', 'o', e.message)); } }, 'm'), btn('拖图', async b => { try { await call('kit', { id: x.id, platform: op === 'xhsFolder' ? '小红书' : 'X' }); } catch (e) { b.after(el('div', 'o', e.message)); } }, 'm'), copy('复制路径', x.path));

function xhs(x) {
  if (!x.path) return el('section', '', el('h1', '', x.title), el('div', 'o', x.why || '小红书的图还没做'));
  return el('section', '', el('h1', '', x.title), el('div', 'mute', `${x.pics} 张图，按编号传`), top2('xhsFolder', x),
    row('标题', x.head && copy(x.head, x.head, 'c')), row('正文', x.body && copy(x.body.replace(/\s+/g, ' '), x.body, 'c')), row('话题', ...x.tags.map(t => copy(`#${t}`, `#${t}`, 'c'))));
}

/** 一张图：点一下，图进剪贴板（剪贴板只收 png） */
function pic(id, lang, g) {
  const face = el('i'), name = el('b', '', g.at), b = btn('', async () => {
    try { const png = (async () => { const m = await createImageBitmap(await (await fetch(await url)).blob()), c = new OffscreenCanvas(m.width, m.height); c.getContext('2d').drawImage(m, 0, 0); return c.convertToBlob({ type: 'image/png' }); })(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); b.classList.add('did'); name.textContent = '复制了'; } catch { name.textContent = '没复制上，再点一次'; }
    setTimeout(() => { name.textContent = g.at; }, 900);
  }, 'g');
  const url = call('xPic', { id, lang, n: g.n }).then(p => p.url); url.then(u => { face.style.backgroundImage = `url("${u}")`; }, e => { name.textContent = e.message; });
  b.title = `${g.at}\n${g.what}`; b.append(face, el('div', '', name, el('small', 'mute', g.name))); return b;
}
function x(p) {
  const body = el('div'), tabs = el('div', 'two');
  const show = k => {
    const v = p.parts[k]; [...tabs.children].forEach((t, i) => t.classList.toggle('on', i === k));
    if (v.no) return body.replaceChildren(el('div', 'o', v.no));
    body.replaceChildren(...[...v.bad.map(t => el('div', 'o', t)), row('标题', copy(v.title, v.title, 'c')), row('正文', rich('复制正文', v.html, v.text, 'c')), v.home && row('网站', copy(v.home, v.home, 'c')), v.prev && row('上一期', copy(v.prev.url, v.prev.url, 'c')), row('短推', v.tweet && copy(v.tweet.replace(/\s+/g, ' '), v.tweet, 'c')), el('div', 'l', ...v.images.map(g => pic(p.id, v.lang, g)))].filter(Boolean));
  };
  tabs.append(...p.parts.map((v, i) => btn(v.name, () => show(i)))); show(0);
  return el('section', '', el('h1', '', p.title), top2('folder', p), tabs, body);
}

const site = new URLSearchParams(location.search).get('site') === 'x' ? 'x' : 'xhs', make = { x, xhs }[site];
say('在找');
call(site).then(l => (l.length ? main.replaceChildren(...l.map(make)) : say('没有等着发的')), e => say(e.message, 'o'));
