// B站投稿页：用户点了插件才放进来。视频由用户自己拖；拖进去以后把标题、简介、标签填好，封面传到裁剪那一步，停住。
// 不点投稿、不存草稿、不选分区和声明、不收集页面上的东西；弹了验证码就停。认不出来的说一声，让用户从素材盘里拖、复制。
(() => {
  if (window.__massBili) return window.__massBili();
  const wait = ms => new Promise(r => setTimeout(r, ms)), qa = (q, e = document) => [...e.querySelectorAll(q)], norm = s => String(s || '').replace(/[\s\u200b\ufeff]+/g, ''), seen = e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  const cut = new Promise(r => { const t = setInterval(() => { if (!chrome.runtime?.id) { clearInterval(t); r(null); } }, 300); });   // 插件被换掉，这一页就和它断了，不会再有回音
  const call = async (op, a) => { const r = await Promise.race([Promise.resolve().then(() => chrome.runtime.sendMessage({ op, a })).catch(() => null), cut]); if (!r) throw new Error('插件刚更新过：刷新这一页，再点一次'); if (!r.ok) throw new Error(r.error); return r.value; };
  let turn = 0, busy = false; const guard = my => { if (my !== turn) throw new Error('停了'); if (qa('.geetest_panel,.geetest_box,[class*=captcha i]').some(e => seen(e) && getComputedStyle(e).visibility !== 'hidden')) throw new Error('弹了验证，你过一下再点插件'); };
  const until = async (fn, sec, my) => { for (const end = Date.now() + sec * 1000; ;) { guard(my); const v = fn(); if (v) return v; if (Date.now() > end) return null; await wait(200); } };

  // 角上的一小条：说做到哪，点叉就停
  const host = document.createElement('div'), root = host.attachShadow({ mode: 'open' }); host.setAttribute('data-mass', ''); host.style.cssText = 'position:fixed;right:24px;top:84px;z-index:2147483000';
  root.innerHTML = '<style>div{display:flex;gap:12px;align-items:flex-start;max-width:320px;padding:12px 12px 12px 20px;border-radius:24px;background:#000;color:#fff;font:14px/24px "Segoe UI","Microsoft YaHei UI",sans-serif;box-shadow:0 8px 24px rgb(0 0 0/.34),inset 0 0 0 1px rgb(220 230 250/.4)}span{white-space:pre-line}span.you{color:#ff7a47}button{all:unset;cursor:pointer;width:24px;height:24px;border-radius:50%;text-align:center;color:rgb(255 255 255/.6)}button:hover{color:#fff;background:rgb(255 255 255/.14)}</style><div><span role="status"></span><button aria-label="收起">×</button></div>';
  const say = (t, you) => { const s = root.querySelector('span'); s.textContent = t; s.classList.toggle('you', !!you); if (!host.isConnected) document.body.append(host); };
  root.querySelector('button').addEventListener('click', () => { turn++; host.remove(); });

  const titleBox = () => qa('input[maxlength="80"]').find(seen), text = () => qa('.ql-editor').find(seen), tagBox = () => qa('input[placeholder*="创建标签"]').find(seen);
  const put = (i, v) => { i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' })); };
  async function title(v) { const i = titleBox(); put(i, v); i.dispatchEvent(new Event('change', { bubbles: true })); i.blur(); await wait(300); return titleBox()?.value === v; }
  /** 简介：已经写了别的字就不动 */
  async function intro(v) {
    const e = text(); if (!e) return false; if (norm(e.innerText)) return norm(e.innerText) === norm(v) || 'mine';
    e.scrollIntoView({ block: 'center' }); e.focus(); const s = getSelection(); s.selectAllChildren(e); s.collapseToEnd();
    for (const [n, l] of v.split('\n').entries()) { if (n) document.execCommand('insertParagraph'); if (l) document.execCommand('insertText', false, l); }
    await wait(300); return norm(text()?.innerText) === norm(v);
  }
  /** 标签：已经有的留着，缺的补上。看到页面上多出来这一个才算 */
  async function tags(list, my) {
    const around = () => { let e = tagBox(); for (let n = 0; e && n < 4; n++) e = e.parentElement; return e; }, has = t => qa('*', around() || document.createElement('i')).some(e => !e.childElementCount && norm(e.textContent) === norm(t)), miss = [];
    for (const t of list) {
      if (has(t)) continue; const i = tagBox(); if (!i) { miss.push(t); continue; } put(i, t); await wait(150);
      for (const k of ['keydown', 'keypress', 'keyup']) i.dispatchEvent(new KeyboardEvent(k, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      if (!await until(() => tagBox()?.value !== t && has(t), 2.5, my)) { miss.push(t); if (tagBox()) put(tagBox(), ''); } await wait(200);
    }
    return miss;
  }
  /** 封面：传上去，停在裁剪那一步给用户看 */
  async function cover(p, my) {
    const spot = qa('.cover-main').find(seen); if (!spot || !p.covers.length) return false;
    const got = await call('filmPic', { id: p.id, platform: p.platform, n: 0 }), f = new File([Uint8Array.from(atob(got.url.slice(got.url.indexOf(',') + 1)), c => c.charCodeAt(0))], got.name, { type: got.url.slice(5, got.url.indexOf(';')) });
    const box = () => qa('.bcc-upload-wrapper > input[type=file]').find(i => !i.accept || /image|png|jpe?g/i.test(i.accept)); spot.scrollIntoView({ block: 'center' }); if (!box()) (spot.querySelector('[class*=btn i],[class*=edit i],img') || spot).click();
    const i = await until(box, 6, my); if (!i) return false; const d = new DataTransfer(); d.items.add(f); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }
  async function go() {
    if (busy) return; busy = true; const my = ++turn;
    try {
      const p = await call('film', { platform: 'B站' });
      if (!titleBox()) { say('把视频拖进来，剩下的我填', true); if (!await until(titleBox, 1800, my)) return host.remove(); await wait(1200); }
      say('在填'); const bad = [];
      if (!await title(p.title)) bad.push('标题'); guard(my); const did = !p.text || await intro(p.text); if (!did) bad.push('简介'); guard(my);
      const miss = await tags(p.tags, my); if (miss.length) bad.push(`标签 ${miss.join('、')}`);
      const pic = await cover(p, my).catch(e => { guard(my); return false; });
      say([bad.length ? `没填上：${bad.join('；')}。从素材盘复制` : '填好了', did === 'mine' ? '简介你写过，没动' : '', pic ? `封面 ${p.covers[0]} 传上了，框好点确认${p.covers.length > 1 ? `，${p.covers.slice(1).join('、')} 从素材盘拖` : ''}` : '封面从素材盘拖', '分区、声明你选，看过再投稿'].filter(Boolean).join('\n'), bad.length);
    } catch (e) { if (my === turn) say(e.message, true); } finally { busy = false; try { chrome.runtime.sendMessage({ op: 'bye' }).catch(() => {}); } catch { /* 已经断了 */ } }
  }
  chrome.runtime.onMessage.addListener((m, _, reply) => { if (m === 'open') reply(busy); });
  window.__massBili = go; go();
})();
