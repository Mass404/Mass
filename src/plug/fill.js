// 放进用户正开着的那一页：选一篇稿子，把标题、正文、图按位置填好，停住。不点存草稿、不点发布、不碰协议；弹了验证码就停。
// 找位置靠「图前面有多少个字」，不靠网页的结构：正文先整篇填好、一个字一个字对过，再从后往前放图，前面的位置就不会跑。
(() => {
  if (window.__mass) { window.__mass.toggle(); return; }
  const wait = ms => new Promise(r => setTimeout(r, ms)), norm = s => String(s || '').replace(/[\s\u200b\ufeff]+/g, ''), qa = (q, e = document) => [...e.querySelectorAll(q)];
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  const until = async (fn, sec) => { for (const end = Date.now() + sec * 1000; ;) { const v = fn(); if (v) return v; if (Date.now() > end || (stopped && !mid)) return null; await wait(150); } };
  let stopped = false, mid = false;   // mid：一张图正放到一半，点了停也先放完，不把弹窗、半张图留在页面上
  const halt = () => { if (stopped) throw new Error('停了'); };
  const call = async (op, a) => { const r = await chrome.runtime.sendMessage(op === 'hook' ? { op, on: a } : { op, a }).catch(() => null); if (!r) throw new Error('插件刚更新过：刷新这一页，再点一次'); if (!r.ok) throw new Error(r.error); return r.value; };

  // ---------------------------------------------------------------- 两个平台
  const CARD = 'mp-common-profile,[class*=mp_profile],[class*=common_profile]', BOX = '.editor-model__image-model';
  const files = f => { const d = new DataTransfer(); d.items.add(f); return d; };
  const give = (input, f) => { input.files = files(f).files; input.dispatchEvent(new Event('change', { bubbles: true })); };
  const paste = (e, html, text, f) => { const d = f ? files(f) : new DataTransfer(); if (html) d.setData('text/html', html); if (text) d.setData('text/plain', text); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); };
  const key = (e, k, code) => !e.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: `Key${k.toUpperCase()}`, keyCode: code, ctrlKey: true, bubbles: true, cancelable: true }));
  const key2 = (e, k, code) => e.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, keyCode: code, bubbles: true, cancelable: true }));
  /** 选中整块。落在第一段里面会冲掉开头几个字，要从第一段前面选到最后一段后面 */
  const all = e => { e.focus(); const r = document.createRange(); if (e.firstElementChild) { r.setStartBefore(e.firstElementChild); r.setEndAfter(e.lastElementChild); } else r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  const tap = e => { const r = e.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 }; for (const [T, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup']]) e.dispatchEvent(new T(t, o)); e.click(); };
  let byHand = false;   // 小黑盒弹窗的「确认」不认程序点的：试一次不行，后面都请用户点
  const SITES = {
    wechat: {
      name: '公众号', on: () => /(^|\.)mp\.weixin\.qq\.com$/.test(location.hostname), go: 'https://mp.weixin.qq.com/',
      title: () => qa('.ProseMirror')[0], body: () => qa('.ProseMirror')[1],
      async write(e, html, text) { e.focus(); await wait(120); if (!key(e, 'a', 65)) all(e); await wait(200); paste(e, html, text); },
      async put(f) {
        const l = qa('input[type=file]').filter(i => /image|png|jpe?g|gif/i.test(i.accept) && !i.closest('[data-mass]')), i = l.length === 1 ? l[0] : l.find(i => i.closest('#js_editor_insertimage'));
        if (i) give(i, f); else paste(this.body(), '', '', f);
      },
      check: () => ({ 公众号名片: qa(CARD, SITES.wechat.body()).some(seen), 上一期: qa('a', SITES.wechat.body()).some(a => /上一期|黑话/.test(a.textContent) && /mp\.weixin\.qq\.com/.test(a.href)) }),
    },
    heybox: {
      name: '小黑盒', on: () => /(^|\.)xiaoheihe\.cn$/.test(location.hostname), go: 'https://www.xiaoheihe.cn/creator/content_management/home?article_type=all',
      title: () => document.querySelector('.hb-cpt__editor-title .hb-editor'), body: () => document.querySelector('.article__edit-content .hb-editor'), skip: true,
      async write(e, html, text) { all(e); await wait(300); if (html) paste(e, html, text); else document.execCommand('insertText', false, text); },
      async put(f, say) {
        const tool = await until(() => qa('[data-name="插入图片"]').find(b => !b.disabled && !/disabled/.test(b.className)), 4); if (!tool) throw new Error('「插入图片」点不动，页面可能改版了');
        const gone = () => !qa(BOX).some(seen); if (!gone()) { mid = false; say('先关掉插图的弹窗', true); if (!await until(gone, 600)) { halt(); throw new Error('弹窗还开着'); } mid = true; }
        await call('hook', true);
        try {
          tool.click(); const box = await until(() => qa(BOX).find(seen), 6); if (!box) throw new Error('点了「插入图片」，弹窗没出来');
          const had = qa('img', box).length; (box.querySelector('.editor-image-wrapper__box.upload') || box).click();
          const input = await until(() => document.querySelector('input[data-mass-file]'), 5); if (!input) throw new Error('传图框没接住，页面可能改版了');
          give(input, f);
          if (!await until(() => gone() || qa(`${BOX} img`).filter(i => i.complete && i.naturalWidth > 0).length > had, 60)) throw new Error('图一直没传上去');
        } finally { await call('hook', false); }
        if (gone()) return;   // 用户手快，已经点了「确认」
        const ok = () => qa(`${BOX} .hb-color__btn--confirm`).find(seen);
        if (!byHand && ok()) { tap(ok()); if (await until(gone, 2)) return; byHand = true; }
        mid = false; say('点弹窗里的「确认」', true); if (!await until(gone, 600)) { halt(); throw new Error('弹窗还开着'); }
      },
      check: () => {
        const t = e => (e?.innerText || '').replace(/\s+/g, ' ').trim(), form = n => qa('.creator-editor__form-item').find(e => t(e.querySelector('.creator-editor__form-label')) === n), has = (q, v) => { const l = qa(q).map(t); return v.length > 0 && v.every(x => l.includes(x)); };
        return { 关联社区: v => has('.topics .topic-item__text', v), 话题: v => has('.hashtags .hashtag-item__text', v), 创作计划: v => !!document.querySelector('.creation-plan-join .switch__true-label.active') && t(form('选择计划')?.querySelector('.hb-cpt__radio.selected')) === v[0], 内容声明: v => t(form('内容声明')?.querySelector('.selector__active')) === v[0], 转载权限: v => t(form('转载权限')?.querySelector('.selector__active')) === v[0], 封面: () => !!document.querySelector('.form-thumb img')?.getAttribute('src'), 上一期: v => qa('.article__link-box').some(e => norm(e.textContent).includes(norm(v[0]))) };
      },
    },
  };
  const site = Object.keys(SITES).find(k => SITES[k].on()) || '', S = SITES[site];
  /** 弹没弹验证：弹了就停，不碰，等用户自己过 */
  const guard = () => {
    const big = e => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 120 && r.height > 80 && r.bottom > 0 && r.top < innerHeight && c.visibility !== 'hidden' && +c.opacity > 0.05; };
    const box = qa('iframe,[id*=captcha i],[class*=captcha i]').some(e => /captcha/i.test(`${e.tagName === 'IFRAME' ? e.src : ''} ${e.id} ${typeof e.className === 'string' ? e.className : ''}`) && big(e));
    const word = /(拖动|按住|向右滑动).{0,12}(滑块|拼图|完成)|安全验证|依次点击|访问过于频繁|操作(过于|太)频繁/.test(qa('[role=dialog],[class*=modal i],[class*=dialog i],[class*=popup i],[class*=toast i]').filter(big).map(e => e.innerText || '').join(' '));
    if (box || word) throw new Error('网站弹了验证：你先过一下，再点「接着填」');
  };

  // ---------------------------------------------------------------- 填
  /** 正文从头到尾：全部的字、每张图前面有多少个字 */
  function state() {
    const body = S.body(); if (!body) throw new Error('这一页没有正文框：先打开写文章的页');
    const pic = i => !i.closest(CARD) && !i.classList.contains('ProseMirror-separator') && i.getBoundingClientRect().width > 40, off = e => { const x = S.skip && e?.closest('[contenteditable=false]'); return x && !x.contains(body); };
    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), out = []; let t = '';
    while (w.nextNode()) { const n = w.currentNode; if (n.nodeType === 3) { if (!off(n.parentElement)) t += norm(n.data); } else if (n.tagName === 'IMG' && pic(n) && !(out.at(-1)?.at === t.length && out.at(-1).src === n.src)) out.push({ at: t.length, src: n.src, e: n, ok: n.complete && n.naturalWidth > 0, up: !/^(blob|data):/.test(n.src) }); }
    return { t, out };
  }
  /** 光标放到第 at 个字后面；0 = 最前面 */
  async function caret(at) {
    S.body().focus({ preventScroll: true }); await wait(80);   // 刚拿到焦点时，编辑器会把光标放回它记得的地方：等它放完再放
    for (let k = 0; k < 4; k++) {
      point(at); await wait(150); if (S.skip) return;
      const s = getSelection(), r = document.createRange(); if (!s.rangeCount || !S.body().contains(s.anchorNode)) continue;
      r.setStart(S.body(), 0); r.setEnd(s.anchorNode, s.anchorOffset); if (norm(r.toString()).length === at) return;
    }
    throw new Error('光标放不到放图的位置，先别动这一页，再点「接着填」');
  }
  function point(at) {
    const body = S.body(), w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); let n = 0;
    while (w.nextNode()) {
      const x = w.currentNode, off = S.skip && x.parentElement.closest('[contenteditable=false]'); if (off && !off.contains(body)) continue;
      const len = norm(x.data).length; if (!len || n + len < at) { n += len; continue; }
      let i = 0; while (i < x.data.length && n < at) if (norm(x.data[i++])) n++;
      x.parentElement.scrollIntoView({ block: 'center' }); body.focus({ preventScroll: true });
      const r = document.createRange(); r.setStart(x, i); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return;
    }
    throw new Error('找不到放图的位置');
  }
  /** 放图以后等页面定下来：位置对了、稳了半秒就认；不对的先别急着判，等它一秒多不再变（有的平台先放占位的，传完再换） */
  const settle = (was, at) => { let last = '', since = 0; const t0 = Date.now(); return until(() => { const n = state(), k = `${n.t.length} ${n.out.map(o => o.at + o.src).join()}`; if (n.out.length <= was.out.length || (Date.now() - t0 < 20e3 && !n.out.every(o => o.ok))) return null; if (k !== last) { last = k; since = Date.now(); } return Date.now() - since > (right(n, was, at) ? 450 : 1400) && n; }, 60); };
  /** 平台会在图旁边自己加几个字（12-28 公众号真页面：每张多 4 个）：多出来的紧挨着这张图、别处一个字没动，就算放对 */
  const right = (n, was, at) => { const more = n.t.length - was.t.length; return n.out.length === was.out.length + 1 && more >= 0 && more <= 40 && n.t.slice(0, at) === was.t.slice(0, at) && n.t.slice(at + more) === was.t.slice(at) && n.out[0].at >= at && n.out[0].at <= at + more; };
  /** 加的字是能看见、会跟着发出去的那种才要提醒 */
  const loose = x => { const w = document.createTreeWalker(S.body(), NodeFilter.SHOW_TEXT); while (x && w.nextNode()) { const n = w.currentNode, e = n.parentElement; if (norm(n.data) === x && !e.closest('[contenteditable=false]')?.closest('.ProseMirror') && seen(e)) return true; } return false; };
  const undo = async was => { for (let k = 0; k < 8; k++) { const n = state(); if (n.t === was.t && n.out.length === was.out.length) return true; key(S.body(), 'z', 90); await wait(250); } return false; };
  /** 传是传上去了，放错了地方：撤掉，把传好的那张贴到该在的位置 */
  async function move(now, was, at) {
    const old = new Set(was.out.map(o => o.src)), mine = now.out.filter(o => !old.has(o.src)), g = mine.find(o => o.up) || (mine.length && await until(() => state().out.find(o => !old.has(o.src) && o.up), 30));
    const where = `该在第 ${at} 个字后面，落在 ${mine.map(o => o.at).join('、') || '别处'}${now.t === was.t ? '' : `，字数从 ${was.t.length} 变成 ${now.t.length}${now.t.length > was.t.length && now.t.length - was.t.length <= 40 && now.t.startsWith(was.t.slice(0, at)) ? `，多了「${now.t.slice(at, at + now.t.length - was.t.length)}」` : ''}`}`, img = g && `<p><img src="${g.src.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></p>`;
    const no = more => { const e = new Error('图没落在该在的位置'); e.note = where + more; return e; };
    if (!await undo(was)) throw no('，撤不回去'); if (!img || site !== 'wechat') throw no('');
    await caret(at); await wait(150); if (at) { key2(S.body(), 'Enter', 13); await wait(150); } paste(S.body(), img, '');
    const n = await settle(was, at); halt(); guard(); if (n && right(n, was, at)) return n;
    const again = n ? n.out.map(o => o.at).slice(0, 3).join('、') : '没贴上'; await undo(was); throw no(`；挪过去又落在 ${again}`);
  }
  const diff = (a, b) => { let k = 0; while (k < a.length && a[k] === b[k]) k++; return `稿子「${a.slice(Math.max(0, k - 6), k + 14)}」，网页「${b.slice(Math.max(0, k - 6), k + 14)}」`; };
  /** 网页上放好的图各是稿子里第几张：位置一样的按顺序对。平台给图加的说明最多 40 个字，算进去也认 */
  const placed = (p, s) => { const text = p.blocks.map(b => b.t).join(''), left = p.images.map((g, i) => ({ ...g, i })), got = []; for (const o of s.out) { const before = s.t.slice(0, o.at), k = left.findLastIndex(g => { if (!g.at) return o.at <= 40; const tail = text.slice(Math.max(0, g.at - 24), g.at), j = before.lastIndexOf(tail); return j >= 0 && before.length - j - tail.length <= 40; }); if (k < 0) return null; got.push(left[k]); } return got; };
  const text = p => p.blocks.map(b => b.t).join('');

  async function fill(p, id, say) {
    const T = S.title(), B = S.body(); if (!T || !B) throw new Error('这一页没有标题和正文框：先打开写文章的页');
    const want = text(p), warn = []; guard();
    let s = state();
    if (s.t !== want && !(s.out.length && same(p, s))) {
      say('填标题'); await S.write(T, '', p.title); await wait(400);
      if (norm(T.value ?? T.textContent) !== norm(p.title)) throw new Error('标题没填进去');
      say('填正文'); await S.write(S.body(), p.html, p.text);
      await until(() => state().t === want, 8); halt(); guard(); s = state();
      if (s.t !== want) throw new Error(`正文和稿子对不上：${diff(want, s.t)}`);
      if (s.out.length) throw new Error('原来的正文没换干净，里面还有图');
    }
    if (norm(T.value ?? T.textContent) !== norm(p.title)) { await S.write(T, '', p.title); await wait(400); }
    // 从后往前：放好的都在后面，接着填的时候从断的地方往前
    for (let i = p.images.length - 1 - s.out.length; i >= 0; i--) {
      halt(); guard(); const g = p.images[i]; say(`放图 ${p.images.length - i} / ${p.images.length}`);
      const pic = await call('pic', { id, site, n: i }), f = new File([Uint8Array.from(atob(pic.url.slice(pic.url.indexOf(',') + 1)), c => c.charCodeAt(0))], pic.name, { type: pic.url.slice(5, pic.url.indexOf(';')) });
      await until(() => state().out.length === p.images.length - 1 - i, 6);   // 上一张的占位图撤得慢，别把它数进来
      const was = state(); if (was.t.slice(0, g.at) !== want.slice(0, g.at)) throw new Error('放图的时候正文变了，先别动这一页');
      await caret(g.at); await wait(150);
      mid = true; let now; try { await S.put(f, (t, you) => say(you ? t : `放图 ${p.images.length - i} / ${p.images.length}`, you));
      mid = true; now = await settle(was, g.at); } finally { mid = false; } guard();
      if (!now) throw new Error(`第 ${i + 1} 张图一分钟没传上去`);
      if (!right(now, was, g.at)) await move(now, was, g.at).catch(e => { if (e.note) e.message = `第 ${i + 1} 张${e.message}`; throw e; });
      halt(); if (!await until(() => { const o = state().out[0]; return o?.up && o.ok; }, 15)) warn.push(`第 ${i + 1} 张图可能还没传完，存草稿前看一眼`);
      s = state(); const more = s.t.slice(g.at, g.at + s.t.length - was.t.length); if (more && !warn.some(w => w.includes(`「${more}」`)) && loose(more)) warn.push(`平台在图旁边加了「${more}」，看一眼要不要删`);
    }
    if (!same(p, state())) throw new Error('填完核对没过：图或者字的位置不对');
    if (site === 'wechat') for (const b of p.blocks) if (b.lv) { const e = qa('*', S.body()).filter(e => norm(e.textContent) === b.t).pop(); if (!e || Math.round(parseFloat(getComputedStyle(e).fontSize)) !== (b.lv === 2 ? 20 : 17)) { warn.push('有的小标题样子不对，看一眼'); break; } }
    return warn;
  }
  /** 页面上是不是已经是这篇：字都在、放好的图正好是最后那几张 */
  function same(p, s) {
    let at = 0; for (const b of p.blocks) { const k = s.t.indexOf(b.t, at); if (k < 0 || k - at > 40 * (s.out.length + 1)) return false; at = k + b.t.length; }
    if (s.out.length > p.images.length || s.t.length - text(p).length > 40 * s.out.length) return false;
    const got = placed(p, s); return !!got && got.every((g, k) => g.at === p.images[p.images.length - s.out.length + k].at);
  }

  // ---------------------------------------------------------------- 面板：和球一个样子
  const css = `:host{all:initial}*{box-sizing:border-box;margin:0}
.p{position:fixed;right:28px;bottom:28px;width:320px;max-height:min(640px,calc(100vh - 56px));z-index:2147483600;display:flex;flex-direction:column;padding:22px 22px 20px;border-radius:32px;background:#050506;color:#f3f3f4;font:14px/1.55 "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;box-shadow:inset 0 0 0 1px rgba(214,226,255,.16),inset -14px 16px 26px -22px rgba(214,226,255,.75),0 26px 70px -18px rgba(0,0,0,.55);animation:in .28s cubic-bezier(.2,.8,.2,1)}
.p.you{box-shadow:inset 0 0 0 1px rgba(255,122,61,.5),inset 0 -22px 34px -26px rgba(255,122,61,.9),0 26px 70px -18px rgba(0,0,0,.55)}
@keyframes in{from{opacity:0;transform:translateY(14px) scale(.96)}}
header{display:flex;align-items:center;justify-content:space-between;cursor:grab;user-select:none;margin-bottom:12px}header b{font-weight:600;font-size:15px}header span{color:#8b8c92;font-size:12px;margin-left:8px;font-weight:400}
.x{width:28px;height:28px;border-radius:50%;color:#8b8c92;font-size:17px;line-height:26px}.x:hover{background:#1b1b1e;color:#fff}
button{all:unset;box-sizing:border-box;cursor:pointer;text-align:center}button:focus-visible{outline:2px solid #ff7a3d;outline-offset:2px}
main{overflow:auto;scrollbar-width:none}main::-webkit-scrollbar{display:none}
.w{display:block;width:100%;text-align:left;padding:11px 14px;border-radius:18px;margin-bottom:6px;background:#141416}.w:hover{background:#1f1f23}.w b{display:block;font-weight:600}.w small,.mute{color:#8b8c92;font-size:12px}.w[disabled]{opacity:.55;pointer-events:none}
.big{font-size:17px;font-weight:600;line-height:1.4;margin:6px 0 4px}.o{color:#ff7a47}
.bar{height:3px;border-radius:3px;background:#1e1e22;margin:14px 0 4px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:#dfe6f5;border-radius:3px;transition:width .3s}
.b{display:flex;gap:8px;margin-top:16px}.b button{padding:8px 17px;border-radius:99px;background:#1d1d20}.b button:hover{background:#2a2a2e}.b .m{background:#fff;color:#000;font-weight:600}.b .m:hover{background:#e4e4e8}
.t{display:grid;grid-template-columns:20px 74px 1fr;padding:5px 0}.t>button{width:17px;height:17px;margin:3px 0 0;display:grid;place-items:center}.t>button::before{content:'';width:9px;height:9px;border-radius:50%;box-shadow:inset 0 0 0 1.5px #ff7a47}.t.ok>button::before{background:#7f8898;box-shadow:none}.t.ok{color:#7d7e85}.l{margin-top:12px}main+.b{margin-top:14px}.b:empty{display:none}
.c{display:inline-block;padding:2px 9px;margin:0 5px 4px 0;border-radius:99px;background:#1a1a1d;color:#c9cad0;font-size:12px;max-width:172px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:top}.c:hover{background:#2a2a2e;color:#fff}
@media (prefers-reduced-motion:reduce){.p{animation:none}.bar i{transition:none}}`;
  const host = document.createElement('div'); host.dataset.mass = '1'; const root = host.attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet];
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k !== null && k !== undefined && k !== '')); return e; };
  const btn = (t, fn, cls = '') => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const panel = el('section', 'p'), main = el('main'), foot = el('div', 'b'), sub = el('span'), head = el('header', '', el('b', '', 'Mass', sub), btn('×', () => (busy ? null : host.remove()), 'x')); panel.append(head, main, foot); root.append(panel);
  let busy = false, tick = 0;
  const show = (you, ...kids) => { clearInterval(tick); panel.classList.toggle('you', !!you); const l = kids.filter(Boolean), b = l.at(-1)?.foot ? l.pop().foot : []; main.replaceChildren(...l); foot.replaceChildren(...b); };
  const row = (...b) => ({ foot: b.filter(Boolean) });   // 按钮留在底下，不跟着滚
  const oops = (e, again) => show(true, el('div', 'big', e.message), e.note && el('div', 'mute', e.note), row(again && btn('接着填', again, 'm'), btn('换一篇', list)));
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = panel.getBoundingClientRect(), dx = e.clientX - r.x, dy = e.clientY - r.y; head.setPointerCapture(e.pointerId); const move = m => Object.assign(panel.style, { left: `${Math.min(innerWidth - 80, Math.max(80 - r.width, m.clientX - dx))}px`, top: `${Math.min(innerHeight - 50, Math.max(0, m.clientY - dy))}px`, right: 'auto', bottom: 'auto' }); head.addEventListener('pointermove', move); head.addEventListener('pointerup', () => head.removeEventListener('pointermove', move), { once: true }); });

  async function list() {
    sub.textContent = S?.name || '';
    if (!S) return show(false, el('div', 'big', '先打开写文章的页，再点一次'), row(...Object.values(SITES).map(s => btn(s.name, () => window.open(s.go, '_blank')))));
    show(false, el('div', 'mute', '在找稿子'));
    try {
      if (!S.title() || !S.body()) return show(false, el('div', 'big', '这一页没有正文框'), el('div', 'mute', '打开写文章的页，再点一次插件'), row(btn('再看一次', list, 'm')));
      const l = await call('list', { site });
      if (!l.length) return show(false, el('div', 'big', '没有要填的稿子'), el('div', 'mute', '在 Mass 里点了「通过」的才会出现'), row(btn('再看一次', list)));
      show(false, ...l.map(w => { const b = btn('', () => start(w), 'w'); b.append(el('b', '', w.title), el('small', w.bad || w.no ? 'o' : '', w.no || (w.bad ? `${w.pics} 张图，还缺 ${w.bad} 张${w.why ? `，${w.why}` : ''}` : `${w.pics} 张图`))); if (w.no) b.disabled = true; return b; }));
    } catch (e) { oops(e); }
  }
  async function start(w) {
    try {
      const p = await call('piece', { id: w.id, site }), s = state(), old = s.t.length || s.out.length, go = () => run(p, w.id);
      if (p.bad.length) return show(true, el('div', 'big', `还缺 ${p.bad.length} 张图`), ...p.bad.slice(0, 6).map(t => el('div', 'mute', t)), row(btn('先填有的', () => (old && !same(p, s) ? sure(go) : go()), 'm'), btn('不填', list)));
      if (old && s.t !== text(p) && !same(p, s)) return sure(go); go();
    } catch (e) { oops(e); }
  }
  const sure = go => show(true, el('div', 'big', '这一页已经写了东西，会整篇换掉'), row(btn('换掉', go, 'm'), btn('不填', list)));
  async function run(p, id) {
    if (busy) return; busy = true; stopped = false;
    const t = el('div', 'big'), bar = el('i'), hint = el('div', 'mute'), n = p.images.length + 2; let k = 0;
    const say = (x, you) => { t.textContent = x; hint.textContent = you ? '' : '填的时候别动这一页'; panel.classList.toggle('you', !!you); const m = /放图 (\d+)/.exec(x); k = m ? 1 + +m[1] : /正文/.test(x) ? 1 : k; bar.style.width = `${Math.round(k / n * 100)}%`; };
    show(false, t, el('div', 'bar', bar), hint, row(btn('停', () => { stopped = true; })));
    try { const warn = await fill(p, id, say); busy = false; done(p, id, warn); } catch (e) { busy = false; oops(e, () => run(p, id)); }
  }
  function done(p, id, warn) {
    const chip = v => { const c = btn(v, async () => { try { await navigator.clipboard.writeText(v); } catch { return; } c.textContent = '复制了'; setTimeout(() => { c.textContent = v; }, 900); }, 'c'); c.title = v; return c; };
    // 页面上看得出来的自己变灰；看不出来的，点前面的圈自己划掉
    const rows = p.todo.map(x => { const o = { ...x, mine: false }, dot = btn('', () => { o.mine = !o.mine; look(); }); dot.title = '好了'; o.e = el('div', 't', dot, el('div', '', x.k), el('div', '', ...x.v.map(chip))); return o; });
    const look = () => { const can = S.check(); let left = 0; for (const x of rows) { const c = can[x.k], ok = x.mine || (typeof c === 'function' ? c(x.v) : !!c); x.e.classList.toggle('ok', ok); if (!ok) left++; } panel.classList.toggle('you', left > 0); };
    show(true, el('div', 'big', p.bad.length ? `填好了，还缺 ${p.bad.length} 张图` : '填好了'), el('div', 'mute', `标题、正文、${p.images.length} 张图都对过`), ...warn.map(x => el('div', 'o', x)), el('div', 'l', ...rows.map(x => x.e)), row(btn('素材文件夹', () => call('folder', { id }).catch(oops)), btn('换一篇', list)));
    look(); tick = setInterval(() => (host.isConnected ? look() : clearInterval(tick)), 1500);
  }
  window.__mass = { toggle: () => { if (host.isConnected) { if (!busy) host.remove(); } else { document.documentElement.append(host); if (!main.querySelector('.l')) list(); } } };
  document.documentElement.append(host); list();
})();
