// 小红书、X、视频平台：只是插件自己的边栏，给素材文件夹、要复制的字和图。不往网页里放任何东西，不读、不填、不点
// （小红书警告过账号；X 不许用脚本操作它的网页，会封号；抖音、视频号、YouTube、TikTok 的条款也不许）。
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k || k === 0)); return e; };
const call = async (op, a) => { const r = await chrome.runtime.sendMessage({ op, a }); if (!r?.ok) throw new Error(r?.error || '连不上 Mass'); return r.value; };
const btn = (t, fn, cls) => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', () => fn(b)); return b; };
const flash = (b, show, t = '复制了') => { b.classList.add('did'); b.textContent = t; setTimeout(() => { b.textContent = show; }, 900); };
/** 点了就复制的钮。go() 复制，成了返回 true；「下一样」也走它 */
const copies = (show, put, cls, after) => { const b = btn(show, () => b.go(), cls); b.go = async () => { let ok = true; try { await put(); } catch { ok = false; } (after || flash)(b, show, ok ? '复制了' : '没复制上，再点一次'); if (ok) b.dispatchEvent(new Event('copied')); return ok; }; return b; };
const copy = (show, text, cls) => copies(show, () => navigator.clipboard.writeText(text), cls);
/** 带样式的正文：小标题、加粗、列表、链接都在 */
const rich = (show, html, text, cls) => copies(show, () => navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]), cls);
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
  const face = el('i'), name = el('b', '', g.at), b = copies('', async () => {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b.warm() })]);
  }, 'g', (_, __, t) => { if (t === '复制了') b.classList.add('did'); name.textContent = t; setTimeout(() => { name.textContent = g.at; }, 900); });
  let made; b.warm = () => (made ||= (async () => { const m = await createImageBitmap(await (await fetch(await url)).blob()), c = new OffscreenCanvas(m.width, m.height); c.getContext('2d').drawImage(m, 0, 0); return c.convertToBlob({ type: 'image/png' }); })().catch(e => { made = null; throw e; }));
  const url = call('xPic', { id, lang, n: g.n }).then(p => p.url); url.then(u => { face.style.backgroundImage = `url("${u}")`; }, e => { name.textContent = e.message; });
  b.title = `${g.at}\n${g.what}`; b.append(face, el('div', '', name, el('small', 'mute', g.name))); return b;
}
/** 从上往下一样样来：点一下复制一样，写着贴在哪；贴好了回来再点（12-30 用户：「x填写能不能再自动化一点」。网页不能替他操作，只能让手上少几步） */
function inOrder(l) {
  if (!l.length) return '';
  let i = 0; const was = el('div', 'mute'), b = btn('', async () => { const s = l[i]; if (!s || busy) return; busy = true; was.textContent = `在复制${s.k}`; if (!await s.b.go()) was.textContent = '没复制上，再点一次'; busy = false; }, 'm'); let busy = false;
  const look = () => { b.hidden = i >= l.length; b.textContent = i < l.length ? `复制${l[i].k}` : ''; l[i]?.b.warm?.().catch(() => {}); };   // 大图转格式要一秒多，提前转好
  l.forEach((s, k) => s.b.addEventListener('copied', () => { i = k + 1; was.textContent = `${s.k.replace(/(\d)$/, '$1 ')}复制了，贴${s.at}${i >= l.length ? '。都齐了' : ''}`; look(); })); look();
  return el('div', 'next', b, was);
}
/** 短推：长文发了，把它的链接贴进来，点一下，引用长文的短推存进 Buffer 草稿 */
function tweetTo(id, lang, v) {
  const open = () => { const a = el('a', 'c', '打开 Buffer'); a.href = 'https://publish.buffer.com/'; a.target = '_blank'; return a; }, box = el('div', 'q');
  const kept = () => box.replaceChildren(el('span', 'mute', '在 Buffer 草稿里'), open()); if (v.kept) { kept(); return box; }
  const url = el('input'), why = el('div', 'o'); url.placeholder = '贴长文的链接'; url.spellcheck = false;
  const b = btn('存到 Buffer', async () => { if (b.disabled) return; b.disabled = true; why.textContent = ''; b.textContent = '在存'; try { await call('xTweet', { id, lang, url: url.value }); v.kept = true; kept(); } catch (e) { why.textContent = e.message; b.disabled = false; b.textContent = '存到 Buffer'; } }, 'c');
  box.append(url, b, why); return box;
}
function x(p) {
  const body = el('div'), tabs = el('div', 'two');
  const show = k => {
    const v = p.parts[k]; [...tabs.children].forEach((t, i) => t.classList.toggle('on', i === k));
    if (v.no) return body.replaceChildren(el('div', 'o', v.no));
    const T = copy(v.title, v.title, 'c'), B = rich('复制正文', v.html, v.text, 'c'), pics = v.images.map(g => pic(p.id, v.lang, g)); let no = 0;
    const todo = [{ k: '标题', at: '到标题那一行', b: T }, { k: '正文', at: '到正文', b: B }, ...v.images.map((g, i) => (g.what === '封面' ? { k: '封面', at: '到最上面的封面格', b: pics[i] } : { k: `图 ${++no}`, at: `到${g.at.replace(/^放在/, '')}`, b: pics[i] }))];
    body.replaceChildren(...[...v.bad.map(t => el('div', 'o', t)), inOrder(todo), row('标题', T), row('正文', B), v.home && row('网站', copy(v.home, v.home, 'c')), v.prev && row('上一期', copy(v.prev.url, v.prev.url, 'c')), row('短推', v.tweet && copy(v.tweet.replace(/\s+/g, ' '), v.tweet, 'c'), v.buffer && tweetTo(p.id, v.lang, v)), el('div', 'l', ...pics)].filter(Boolean));
  };
  tabs.append(...p.parts.map((v, i) => btn(v.name, () => show(i)))); show(0);
  return el('section', '', el('h1', '', p.title), top2('folder', p), tabs, body);
}

/** 发好了：几秒里还能撤，过了才记下；这时候把边栏关了也记 */
function sentTo(f) {
  const b = btn('发好了', async () => {
    if (t) { clearTimeout(t); t = 0; b.textContent = '发好了'; return; } if (b.disabled) return;
    b.textContent = '撤回'; t = setTimeout(save, 5000);
  }, 'c'), why = el('div', 'o'); let t = 0;
  const save = async () => { t = 0; b.disabled = true; why.textContent = ''; try { await call('filmSent', { id: f.id, platform: f.platform }); load(); } catch (e) { b.disabled = false; b.textContent = '发好了'; why.textContent = e.message; } };
  addEventListener('pagehide', () => { if (t) chrome.runtime.sendMessage({ op: 'filmSent', a: { id: f.id, platform: f.platform } }); });
  return el('div', 'end', b, why);
}
/** 一张封面：点一下复制它的路径，选文件的窗口里贴上、回车 */
function cover(f, c) {
  const face = el('i'), name = el('b', '', `封面 ${c.what}`), b = copies('', () => navigator.clipboard.writeText(c.path), 'g', (_, __, t) => { if (t.startsWith('复制了')) b.classList.add('did'); name.textContent = t; setTimeout(() => { name.textContent = `封面 ${c.what}`; }, 900); });
  call('filmPic', { id: f.id, platform: f.platform, n: c.n }).then(p => { face.style.backgroundImage = `url("${p.url}")`; }, () => {}); b.title = c.path; b.append(face, el('div', '', name, el('small', 'mute', c.name))); return b;
}
/** 一条视频。文件不用贴路径：边栏一开，素材盘就跟着出来，视频和封面按住拖进网页（12-31 用户：「视频默认就让我拖拽视频和封面吧」）。
    网页拖不了本机的文件，只能由 Mass 来拖。大钮只管字，B站的字由 bili.js 填 */
let out = false;
function film(f) {
  if (f.dropped) {
    const why = el('div', 'o'), go = again => async () => { try { await call('filmBack', { id: f.id, platform: f.platform, again }); load(); } catch (e) { why.textContent = e.message; } };
    return el('section', '', el('h1', '', f.title), el('div', 'mute', f.why), el('div', 'b', btn('还要发', go(true), 'm'), btn('不发了', go(false))), why);
  }
  if (!f.video) return el('section', '', el('h1', '', f.title), el('div', f.coming ? 'mute' : 'o', f.why));
  const bili = f.platform === 'B站', why = el('div', 'o'), go = (op, a) => async () => { why.textContent = ''; try { await call(op, { id: f.id, platform: f.platform, ...a }); } catch (e) { why.textContent = e.message; } };
  const V = copy(f.video.name, f.video.path, 'c'), T = f.head && copy(f.head, f.head, 'c'), B = f.body && copy(f.body.replace(/\s+/g, ' '), f.body, 'c'), U = f.link && copy(f.link, f.link, 'c'), L = f.line && copy('复制全部', f.line, 'c'), C = f.covers.map(c => cover(f, c));
  const todo = [...(bili ? [] : [T && { k: '标题', at: '到标题', b: T }, B && { k: f.bodyName, at: `到${f.bodyName}`, b: B }, L && { k: '标签', at: '到标签', b: L }].filter(Boolean))];
  if (!out) { out = true; go('kit')(); }
  return el('section', '', el('h1', '', f.title), el('div', 'b', btn(C.length ? '拖视频和封面' : '拖视频', go('kit'), 'm'), btn('打开文件夹', go('filmFolder'))), why, inOrder(todo), row('视频', V), row('标题', T), row(f.bodyName, B), row('网址', U), row('标签', L, ...f.tags.map(t => copy(t, t, 'c'))), row('要选的', ...f.tips.map(t => el('div', 'tip', t))), el('div', 'l', ...C), sentTo(f));
}

const q = new URLSearchParams(location.search), site = ['x', 'film'].includes(q.get('site')) ? q.get('site') : 'xhs', none = () => (site === 'film' ? `没有等着发的${q.get('film')}视频` : '没有等着发的');
/** 空着的时候隔几秒自己再看：刚备好的，从另一台同步过来要一两分钟（12-31：先打开了边栏，一直写着没有） */
let again = 0;
async function load() {
  clearTimeout(again);
  try {
    let why = ''; const films = await call('films', { platform: site === 'film' ? q.get('film') : site === 'x' ? 'X' : '小红书' }).catch(e => { if (site === 'film') throw e; why = e.message; return []; }), l = site === 'film' ? [] : await call(site);
    if (!l.length && !films.length) { say(why ? `视频没取到：${why}` : none(), why ? 'o' : 'mute'); again = setTimeout(load, 5000); }
    else main.replaceChildren(...[why && el('div', 'o', `视频没取到：${why}`), ...films.map(film), ...l.map({ x, xhs, film }[site])].filter(Boolean));
    if (films.some(f => f.coming)) setTimeout(load, 1500);
  } catch (e) { say(e.message, 'o'); again = setTimeout(load, 5000); }
}
say('在找'); load();
