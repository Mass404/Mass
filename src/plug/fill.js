// 放进用户正开着的那一页：选一篇稿子，把标题、正文、图按位置填好，停住。不点存草稿、不点发布、不碰协议；弹了验证码就停。
// 找位置靠「图前面有多少个字」，不靠网页的结构：正文先整篇填好、一个字一个字对过，再从后往前放图，前面的位置就不会跑。
(() => {
  if (window.__mass) { window.__mass.toggle(); return; }
  document.querySelectorAll('[data-mass]').forEach(e => e.remove());   // 插件换新以前留下的面板，点了也没人应
  const wait = ms => new Promise(r => setTimeout(r, ms)), norm = s => String(s || '').replace(/[\s\u200b\ufeff]+/g, ''), qa = (q, e = document) => [...e.querySelectorAll(q)];
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  const until = async (fn, sec) => { for (const end = Date.now() + sec * 1000; ;) { const v = fn(); if (v) return v; if (Date.now() > end || (stopped && !mid)) return null; await wait(150); } };
  let stopped = false, mid = false;   // mid：一张图正放到一半，点了停也先放完，不把弹窗、半张图留在页面上
  const halt = () => { if (stopped) throw new Error('停了'); };
  /** 插件被换掉了，这一页就和它断了，发出去的话永远没有回音：看到断了马上说 */
  const cut = new Promise(r => { const t = setInterval(() => { if (!chrome.runtime?.id) { clearInterval(t); r(null); } }, 300); });
  const bye = () => { try { chrome.runtime.sendMessage({ op: 'bye' }).catch(() => {}); } catch { /* 已经断了 */ } };
  const call = async (op, a) => { const r = await Promise.race([Promise.resolve().then(() => chrome.runtime.sendMessage(op === 'hook' ? { op, on: a } : { op, a })).catch(() => null), wait(28e3).then(() => ({ error: 'Mass 没有回话，再试一次' })), cut]); if (!r) throw new Error('插件刚更新过：刷新这一页，再点一次'); if (!r.ok) throw new Error(r.error); return r.value; };

  // ---------------------------------------------------------------- 公众号：作者、封面、原创（12-28 用户要的）
  // 每一步认不出来就请用户点完那个弹窗，不卡住整篇，并把看到的结构记下来（odd）。协议不勾，「确定」不点
  const odd = [], flat = e => (e?.innerText || e?.textContent || '').replace(/\s+/g, '');
  const DLG = '[class*=editor-model i],.cover-edit-dialog,.weui-desktop-dialog,[role=dialog],[class*=dialog i]';
  let base = new Set();   // 本来就在页面上、名字里带 dialog 的，不当弹窗
  const dlg = () => qa(DLG).filter(e => { if (base.has(e)) return false; const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 260 && r.height > 140 && r.top < innerHeight && r.bottom > 0 && c.visibility !== 'hidden' && +c.opacity > 0.05 && !e.closest('.ProseMirror') && flat(e); }).filter((e, i, l) => !l.some(o => o !== e && o.contains(e))).pop();
  /** 正好是这几个字的最里面那个 */
  const named = (words, root = document) => { const l = qa('button,a,label,li,span,div,p,i', root).filter(e => (words.test ? words.test(flat(e)) : words.includes(flat(e))) && !e.closest('.ProseMirror')), deep = l.filter(e => !l.some(o => o !== e && e.contains(o))); return deep.find(seen) || deep[0]; };
  const vis = (words, root) => { const e = root && named(words, root); return e && seen(e) ? e : null; };
  const hand = e => e?.closest('button,a,label,li,[role=button]') || e;
  const note1 = (what, root) => { const out = []; for (const e of [root, ...qa('*', root)].slice(0, 400)) { const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join('').slice(0, 14), c = String(e.className?.baseVal ?? e.className ?? '').slice(0, 70); if (own || /^(INPUT|BUTTON|IMG|CANVAS)$/.test(e.tagName) || /btn|crop|item|check/i.test(c)) out.push(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${c ? `.${c.replace(/\s+/g, '.')}` : ''}${seen(e) ? '' : ' (藏着)'}${own ? ` ${own}` : ''}`); } odd.push(`【${what}】\n${out.slice(0, 90).join('\n')}`); };
  /** 等用户把弹窗点完 */
  const handOver = async (say, t) => { say(t, true); await until(() => !dlg(), 600); halt(); };
  const coverAt = () => document.querySelector('#js_cover_area') || document.querySelector('.js_cover_btn_area')?.parentElement;
  const hasCover = () => { const a = coverAt(); return !!a && [a, ...qa('*', a)].some(e => seen(e) && (/url\(["']?https?:/.test(getComputedStyle(e).backgroundImage) || (e.tagName === 'IMG' && /^https?:/.test(e.src) && e.getBoundingClientRect().width > 60))); };
  const declareAt = () => document.querySelector('#js_original'), declared = () => { const a = declareAt(); return !!a && seen(a) && /文字原创|已声明/.test(flat(a)) && !/未声明/.test(flat(a)); };
  const penName = root => qa('#author,input.js_author,input[placeholder*="作者"]', root || document).find(e => seen(e) && (root || !e.closest(DLG)));
  async function type(e, v) {   // 直接改 value 它不认（字数、校验不动）：照打字的样子来
    e.scrollIntoView({ block: 'center' }); e.focus(); e.select?.(); document.execCommand('insertText', false, v);
    for (const t of ['keydown', 'keyup']) e.dispatchEvent(new KeyboardEvent(t, { key: v.at(-1), bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); await wait(200); e.blur(); await wait(200); return e.value === v;
  }
  const idOf = u => String(u).replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0].split('/').sort((a, b) => b.length - a.length)[0];
  async function pickCover(say, n = 0) {
    if (hasCover()) return '';
    const area = coverAt(); if (!area) return '没找到封面那一栏'; area.scrollIntoView({ block: 'center' }); await wait(300);
    const from = ['从正文选择', '从正文中选择'], spot = document.querySelector('.js_cover_btn_area') || area; let menu = named(from);
    for (const t of ['pointerenter', 'mouseenter', 'pointerover', 'mouseover', 'mousemove']) spot.dispatchEvent(new MouseEvent(t, { bubbles: /over|move/.test(t), view: window }));
    await wait(400); if (!seen(named(from) || document.createElement('i'))) { tap(spot); await wait(500); }
    menu = named(from); if (!menu && !dlg()) { note1('封面', area); return '没找到「从正文选择」'; }
    if (menu) tap(hand(menu));
    const first = idOf(state().out[n]?.src), look = e => (e.tagName === 'IMG' ? e.src : getComputedStyle(e).backgroundImage), tiles = () => { const d = dlg(); return d ? qa('*', d).filter(e => /mmbiz|qpic|^https?:|url\(/.test(look(e)) && look(e) !== 'none' && e.getBoundingClientRect().width > 50 && e.getBoundingClientRect().height > 30) : []; };
    const l = await until(() => tiles().length && tiles(), 10); halt();
    if (!l) { if (dlg()) note1('选封面', dlg()); return dlg() ? '选图的弹窗里没认出图' : '选图的弹窗没出来'; }
    const mine = l.find(e => first && look(e).includes(first)); if (!mine) { note1('选封面', dlg()); return '弹窗里没认出头图'; }
    tap(mine.closest('li,[class*=item i]') || mine); await wait(500);
    const next = vis(['下一步'], dlg()); if (!next) { note1('选封面', dlg()); return '没找到「下一步」'; } tap(hand(next));
    if (!await until(() => vis(['确认', '完成', '确定'], dlg()) && !vis(['下一步'], dlg()), 15)) { halt(); if (dlg()) note1('裁封面', dlg()); return '没等到裁剪那一步'; }
    note1('裁封面', dlg()); await handOver(say, '看一眼 2.35:1 和 1:1 框得对不对，点「确认」');
    await wait(800); return hasCover() ? '' : '封面没换上';
  }
  async function declare(p, say) {
    if (declared()) return '';
    const a = declareAt(); if (!a || !seen(a)) return '这一页没有原创那一栏';
    a.scrollIntoView({ block: 'center' }); await wait(300); const was = dlg();
    for (const e of [hand(named(['未声明'], a)), a.querySelector('.js_original_apply,[class*=apply i],[class*=switch i]'), a]) { if (!e || (dlg() && dlg() !== was)) continue; tap(e); await until(() => dlg() && dlg() !== was, 2.5); }
    const d = dlg(); if (!d || d === was || !/原创/.test(flat(d))) { note1('原创', a); return '原创的弹窗没出来'; }
    const kind = named([p.set.original], d); if (kind) tap(hand(kind)); else note1('原创弹窗', d); await wait(300);
    const who = penName(d); if (who && p.set.author && !who.value.trim()) await type(who, p.set.author);
    await handOver(say, kind ? '勾上原创协议，点「确定」' : `选「${p.set.original}」，勾上协议，点「确定」`);
    await wait(800); return declared() ? '' : '原创没开成';
  }
  /** 一样一样来：没成的请用户把开着的弹窗点完，再写进提醒。done(name) 看页面上是不是已经好了 */
  async function steps(say, warn, done) {
    base = new Set(); if (dlg()) { const d = dlg(); if (d.matches('.cover-edit-dialog,[class*=weui-desktop-dialog],[role=dialog],[class*=editor-model i]')) await handOver(say, '先关掉这个弹窗'); base = new Set(qa(DLG).filter(seen)); }
    return async (name, fn) => {
      let why; try { why = await fn(); } catch (e) { if (stopped || /弹了验证/.test(e.message)) throw e; why = e.message; }
      halt(); guard(); if (!why) return;
      if (dlg()) await handOver(say, `${name}这一步没认出来，你点完这个弹窗`);
      if (!done(name)) warn.push(`${name}要你自己来：${why}`);
    };
  }
  async function moreWechat(p, say, warn) {
    const set = p.set || {}, step = await steps(say, warn, n => (n === '封面' ? hasCover() : n === '原创' ? declared() : false));
    if (set.author) await step('作者', async () => { const e = penName(); if (!e) return set.original ? '' : '没找到作者那一栏'; if (e.value.trim()) return ''; say('填作者'); return await type(e, set.author) ? '' : '没填进去'; });
    if (set.cover) await step('封面', () => { say('选封面'); return pickCover(say, p.face); });
    if (set.original) await step('原创', () => { say('开原创'); return declare(p, say); });
  }

  // ---------------------------------------------------------------- 小黑盒：封面、关联社区、话题（12-28 用户要的）
  const OK = '.hb-color__btn--confirm', chosen = q => qa(q).map(e => flat(e).replace(/^#/, '')), GROUPS = '.topics .topic-item__text', TAGS = '.hashtags .hashtag-item__text';
  const thumb = () => !!document.querySelector('.form-thumb img')?.getAttribute('src');
  /** 弹窗里的「确认」：先替用户点，它不认就请用户点 */
  async function yes(say) {
    const b = qa(OK).find(seen); if (b && !byHand) { tap(b); if (await until(() => !dlg(), 2)) return; }
    if (dlg()) await handOver(say, '点弹窗里的「确认」');
  }
  /** 封面那一栏：开了「创作计划」才有（12-30 用户） */
  const coverRow = () => qa('.creator-editor__form-item').find(e => seen(e) && /封面/.test(flat(e.querySelector('.creator-editor__form-label')))) || (e => e && seen(e) ? e : null)(document.querySelector('.form-thumb')?.parentElement);
  async function heyCover(id, say, n = 0) {
    if (thumb()) return '';
    const item = coverRow(); if (!item) return '没找到封面那一栏';
    item.scrollIntoView({ block: 'center' }); await wait(300); const f = await fileOf(id, n), came = () => thumb() || dlg();
    const spots = [...qa('[class*=upload i],[class*=thumb i]', item).filter(seen), item].slice(0, 4), input = qa('input[type=file]', item)[0];
    if (input) { give(input, f); await until(came, 5); }
    for (const e of spots) { if (came()) break; const r = e.getBoundingClientRect(); for (const t of ['dragenter', 'dragover', 'drop']) e.dispatchEvent(new DragEvent(t, { dataTransfer: files(f), bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 })); await until(came, 2.5); }
    if (!came()) {   // 拖不进去：点它，接住它造的传图框
      await call('hook', true);
      try { tap(hand(vis(/^(修改|上传|添加|选择|更换)封面$/, item)) || spots[0]); const i = await until(() => document.querySelector('input[data-mass-file]') || dlg(), 4), box = i && i.tagName !== 'INPUT' && (qa('[class*=upload i]', i).find(seen) || null); if (box) tap(box); const x = await until(() => document.querySelector('input[data-mass-file]'), box ? 4 : 0.2); if (x) { give(x, f); await until(() => thumb() || qa('img,canvas', dlg() || item).some(seen), 15); } } finally { await call('hook', false); }
    }
    halt(); if (!came()) { note1('封面', item); return '传不上去'; }
    if (dlg()) { note1('封面弹窗', dlg()); await wait(1200); await yes(say); }
    return await until(thumb, 15) ? '' : '封面没换上';
  }
  /** 社区、话题：搜一个点一个。搜出来的名字要一模一样，没有就不选，不新建 */
  async function pick(kind, q, words, say) {
    const miss = [], full = () => chosen(q), field = () => qa('.editor__search-input--input,input', dlg() || document.createElement('i')).find(seen);
    for (const w of words) {
      halt(); guard(); if (full().includes(w)) continue;
      if (!field()) { const b = named(new RegExp(`^[+＋]?(添加|关联)${kind}$`)); if (!b || !seen(b)) { note1(kind, document.querySelector(q.split(' ')[0])?.parentElement || document.body); return `没找到「添加${kind}」`; } b.scrollIntoView({ block: 'center' }); await wait(200); tap(hand(b)); if (!await until(field, 5)) { halt(); if (dlg()) note1(kind, dlg()); return '搜索框没出来'; } }
      const i = field(); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, w); i.dispatchEvent(new InputEvent('input', { bubbles: true, data: w, inputType: 'insertText' }));
      const hit = () => { const d = dlg(); if (!d) return null; const l = qa('.editor-model__topic-list-item', d).filter(seen); return l.find(e => [e, ...qa('*', e)].some(x => flat(x).replace(/^#/, '').toLowerCase() === w.toLowerCase())); };
      const e = await until(hit, 6); halt(); if (!e) { if (dlg()) note1(`${kind} ${w}`, dlg()); miss.push(w); continue; }
      tap(e); await until(() => full().includes(w) || !dlg(), 1.5); await wait(400);
    }
    if (dlg()) { if (words.filter(w => !miss.includes(w)).every(w => full().includes(w))) { const x = qa('[class*=close i]', dlg()).find(seen); if (x) tap(x); if (!await until(() => !dlg(), 1.5)) await yes(say); } else await yes(say); }
    await wait(500); const no = words.filter(w => !full().includes(w)); return no.length ? `没选上 ${no.join('、')}` : '';
  }
  async function moreHeybox(p, say, warn, id) {
    const set = p.set || {}, list = k => p.todo.find(x => x.k === k)?.v || [], step = await steps(say, warn, n => n === '封面' && thumb());
    p.later = !!set.cover && p.face >= 0 && !coverRow() && !thumb();
    if (!p.later && set.cover && p.face >= 0) await step('封面', () => { say('传封面'); return heyCover(id, say, p.face); });
    if (set.groups && list('关联社区').length) await step('关联社区', () => { say('选社区'); return pick('社区', GROUPS, list('关联社区'), say); });
    if (set.tags && list('话题').length) await step('话题', () => { say('选话题'); return pick('话题', TAGS, list('话题'), say); });
  }
  const fileOf = async (id, n, op = 'pic') => { const pic = await call(op, { id, site, n }); return new File([Uint8Array.from(atob(pic.url.slice(pic.url.indexOf(',') + 1)), c => c.charCodeAt(0))], pic.name, { type: pic.url.slice(5, pic.url.indexOf(';')) }); };

  // ---------------------------------------------------------------- 公众号贴图：标题、文字、一组图（和小红书同一套）
  // 两种开法：「新的创作 → 贴图」（createType=8），和从文章转过来的（网址不带，图满了也没有加图的格子）
  const SHELF = '.image-selector', isCards = () => /(^|\.)mp\.weixin\.qq\.com$/.test(location.hostname) && (/createType=8\b/.test(location.search) || qa('[class*="image-selector"]').some(seen) || !!counter());
  /** 大图右下角的「1/19」。标题、文字旁边的字数（「18/20」）长得一样，跟框在同一行、同一块的不算 */
  const counter = () => {
    const near = [cardTitle(), cardBody()].filter(Boolean).map(e => e.getBoundingClientRect());
    for (const e of qa('div,span,p,em,i')) if (e.childElementCount < 4 && e.textContent.length < 12 && !e.closest(`[data-mass],.ProseMirror,[class*="counter"],[class*="count_"],${DLG}`)) {
      const m = /^(\d{1,2})\/(\d{1,2})$/.exec(flat(e)), r = m && +m[1] >= 1 && +m[1] <= +m[2] && seen(e) && e.getBoundingClientRect(); if (r && !near.some(t => r.bottom > t.top - 30 && r.top < t.bottom + 30)) return +m[2];
    }
    return 0;
  };
  const boxes = () => qa('textarea,input:not([type]),input[type=text],[contenteditable=true],[contenteditable=""]').filter(e => seen(e) && !e.closest(`[data-mass],${DLG}`)), hintOf = e => `${e.id} ${e.getAttribute('placeholder') || ''} ${e.getAttribute('data-placeholder') || ''} ${e.querySelector('[data-placeholder]')?.getAttribute('data-placeholder') || ''}`;
  const pms = () => boxes().filter(e => e.matches('.ProseMirror')), cardTitle = () => boxes().find(e => /标题|(^|\s)title(\s|$)/i.test(hintOf(e))) || (pms().length > 1 ? pms()[0] : undefined), cardBody = () => { const l = boxes().filter(e => e !== cardTitle()); return l.find(e => /描述|正文|说点|内容|分享/.test(hintOf(e))) || l.find(e => e.isContentEditable) || l.find(e => e.tagName === 'TEXTAREA'); };
  const dels = () => qa(`${SHELF} .comm_del,[class*="image-selector"] .comm_del`);
  /** 下面那排小图，一张一格。每张图不止一个删除钮（大图工具条、弹出菜单、小图上各一个），数删除钮会把 1 张数成 3 张（12-30：「卡在第四张」） */
  const thumbs = () => qa('.image-selector__bottom-list-item').filter(e => !e.closest('.image-selector__add') && !e.querySelector('.image-selector__add,input[type=file]'));
  const landed = e => [e, ...qa('*', e)].some(x => /^https?:/.test(x.tagName === 'IMG' ? x.src : '') || /url\(["']?https?:[^)]*(mmbiz|qpic|qlogo)/.test(getComputedStyle(x).backgroundImage));
  /** 页面上有几张图。加图格子里的加号、小图标不是图：只认传上去的地址，而且要有个图的大小 */
  const shelf = () => thumbs().length || counter() || dels().length || new Set(qa(`${SHELF} *`).filter(e => !e.closest('.image-selector__add,[class*="_add"]') && e.getBoundingClientRect().width > 40).map(e => (e.tagName === 'IMG' ? e.src : getComputedStyle(e).backgroundImage)).filter(u => /blob:|mmbiz|qpic|qlogo/.test(u))).size;
  async function put1(e, v) {
    const now = () => norm(e.value ?? e.innerText); if (now() === norm(v)) return true;
    e.scrollIntoView({ block: 'center' }); if (e.matches('.ProseMirror') && !/\n/.test(v)) { await SITES.wechat.write(e, '', v); await wait(400); if (now() === norm(v)) return true; }
    e.focus(); await wait(150); if (e.select) e.select(); else all(e); await wait(100);
    if (e.isContentEditable && /\n/.test(v)) paste(e, v.split(/\n+/).map(t => `<p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).join(''), v); else document.execCommand('insertText', false, v);
    await wait(400); return now() === norm(v);
  }
  const titled = p => { const T = cardTitle(); return !!T && norm(T.value ?? T.innerText) === norm(p.title); };
  /** 用户点了「换掉」：原来的图从后往前一张张删 */
  async function wipe(say) {
    for (let n = shelf(); n > 0; n = shelf()) {
      halt(); guard(); say(`删原来的图，还有 ${n} 张`); const x = thumbs().at(-1)?.querySelector('.comm_del') || dels().at(-1); if (!x) throw new Error('没找到删图的地方：从「新的创作 → 贴图」开一条新的');
      tap(x); if (!await until(() => shelf() < n || dlg(), 3)) throw new Error('图删不掉：从「新的创作 → 贴图」开一条新的');
      if (dlg()) { await handOver(say, '点弹窗里的「删除」'); await until(() => shelf() < n, 3); } await wait(150);
    }
  }
  /** 贴图页长什么样：认不出来的时候给 Claude 看。只有标签、类名和框上的提示字，网址里的登录串不带 */
  function mapCards() {
    odd.length = 0; const line = e => { const r = e.getBoundingClientRect(); return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${String(e.className?.baseVal ?? e.className ?? '').trim().replace(/\s+/g, '.').slice(0, 90)} ${Math.round(r.width)}x${Math.round(r.height)}`; };
    odd.push(`网址 ${location.pathname} ${[...new URLSearchParams(location.search)].filter(([k]) => /^(t|type|action|createType|isNew|isMul)$/.test(k)).map(x => x.join('=')).join('&')}`, `图 ${shelf()} 计数 ${counter()} 删 ${dels().length}`,
      `框\n${qa('textarea,input[type=text],input:not([type]),[contenteditable=true]').filter(e => !e.closest('[data-mass]')).slice(0, 14).map(e => `${line(e)} 提示「${hintOf(e).trim().slice(0, 40)}」`).join('\n')}`, `传图\n${qa('input[type=file]').slice(0, 12).map(e => `${line(e)} ${e.accept.slice(0, 40)} 在 ${e.parentElement ? line(e.parentElement) : ''}`).join('\n')}`,
      `图区\n${qa('[class*="image-selector"],[class*="swiper"],[class*="comm_del"],[class*="pic_item"],[class*="img_item"]').slice(0, 50).map(line).join('\n')}`);
  }
  async function fillCards(p, id, say) { try { return await cardsIn(p, id, say); } catch (e) { if (!stopped && !/弹了验证/.test(e.message)) mapCards(); throw e; } }
  async function cardsIn(p, id, say) {
    guard(); const T = cardTitle(); if (!T || !cardBody()) { throw new Error('没认出标题和文字的框'); }
    const n = p.images.length; if (shelf() && !titled(p)) { if (!p.wipe) throw new Error(`这一页已经有 ${shelf()} 张图`); await wipe(say); }
    const had = shelf(); if (had > n) throw new Error(`这一页有 ${had} 张图，比要传的 ${n} 张多：删掉多的，再接着填`);
    const door = () => qa('.image-selector__add input[type=file]')[0] || qa('[class*="image-selector"] input[type=file]')[0]; let slow = false;
    if (had < n && !await until(door, 6)) throw new Error('没找到传图的地方，标题和文字都没动');   // 先看能不能传，再动字
    say('填标题'); if (!await put1(cardTitle(), p.title)) throw new Error('标题没填进去');
    say('填正文'); if (!await put1(cardBody(), p.text)) throw new Error('文字没填进去');
    for (let i = had; i < n; i++) {   // 一张张传，顺序才不会乱；断了从断的那张接着
      halt(); guard(); say(`放图 ${i + 1} / ${n}`); const f = await fileOf(id, i, 'cardPic');
      const input = await until(door, 6); if (!input) throw new Error('没找到传图的地方');
      mid = true; try { give(input, f); if (!await until(() => shelf() > i, 60)) throw new Error(`第 ${i + 1} 张没传上去`); if (!slow && thumbs().length) slow = !await until(() => landed(thumbs().at(-1)), 15); await wait(500); } finally { mid = false; }   // 点了「停」也先把手上这张传完，不然接着填会重一张
      if (shelf() !== i + 1) throw new Error(`传完第 ${i + 1} 张，页面上是 ${shelf()} 张`);
    }
    if (norm(cardTitle().value ?? cardTitle().innerText) !== norm(p.title) || norm(cardBody().value ?? cardBody().innerText) !== norm(p.text)) throw new Error('填完核对没过：标题或文字变了');
    return [];
  }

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
  let noPaste = false;   // 小黑盒：图能直接贴进正文就不走弹窗；贴不进、贴错地方，这一页后面都走弹窗
  let byHand = false;   // 小黑盒弹窗的「确认」不认程序点的：试一次不行，后面都请用户点
  const SITES = {
    tietu: { name: '公众号贴图', on: isCards, go: 'https://mp.weixin.qq.com/', cards: true, title: cardTitle, body: cardBody, fill: fillCards, check: () => ({}) },
    wechat: {
      name: '公众号', on: () => /(^|\.)mp\.weixin\.qq\.com$/.test(location.hostname), go: 'https://mp.weixin.qq.com/',
      title: () => qa('.ProseMirror')[0], body: () => qa('.ProseMirror')[1],
      async write(e, html, text) { e.focus(); await wait(120); if (!key(e, 'a', 65)) all(e); await wait(200); paste(e, html, text); },
      async put(f) {
        const l = qa('input[type=file]').filter(i => /image|png|jpe?g|gif/i.test(i.accept) && !i.closest('[data-mass]')), i = l.length === 1 ? l[0] : l.find(i => i.closest('#js_editor_insertimage'));
        if (i) give(i, f); else paste(this.body(), '', '', f);
      },
      more: moreWechat,
      check: () => ({ 封面: hasCover(), 原创声明: declared(), 公众号名片: qa(CARD, SITES.wechat.body()).some(seen), 上一期: qa('a', SITES.wechat.body()).some(a => /上一期|黑话/.test(a.textContent) && /mp\.weixin\.qq\.com/.test(a.href)) }),
    },
    heybox: {
      name: '小黑盒', on: () => /(^|\.)xiaoheihe\.cn$/.test(location.hostname), go: 'https://www.xiaoheihe.cn/creator/content_management/home?article_type=all',
      title: () => document.querySelector('.hb-cpt__editor-title .hb-editor'), body: () => document.querySelector('.article__edit-content .hb-editor'), skip: true,
      async write(e, html, text) { all(e); await wait(300); if (html) paste(e, html, text); else document.execCommand('insertText', false, text); },
      more: moreHeybox,
      async put(f, say, was, at) {
        if (!noPaste) {
          const more = () => state().out.length > was.out.length;
          paste(this.body(), '', '', f);
          if (await until(() => more() || qa(BOX).some(seen), 6) && more() && await until(() => { const n = state(); return right(n, was, at) && n.out[0].up && n.out[0].ok; }, 20)) return;
          noPaste = true; if (!await undo(was)) throw new Error('图贴进去的位置不对，撤不回去');
          await caret(at); await wait(150);
        }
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
        const t = e => (e?.innerText || '').replace(/\s+/g, ' ').trim(), form = n => qa('.creator-editor__form-item').find(e => t(e.querySelector('.creator-editor__form-label')) === n), has = (q, v) => { const l = qa(q).map(e => t(e).replace(/^#\s*/, '')); return v.length > 0 && v.every(x => l.includes(x)); };
        return { 关联社区: v => has('.topics .topic-item__text', v), 话题: v => has('.hashtags .hashtag-item__text', v), 创作计划: v => !!document.querySelector('.creation-plan-join .switch__true-label.active') && t(form('选择计划')?.querySelector('.hb-cpt__radio.selected')) === v[0], 内容声明: v => t(form('内容声明')?.querySelector('.selector__active')) === v[0], 转载权限: v => t(form('转载权限')?.querySelector('.selector__active')) === v[0], 封面: () => !!document.querySelector('.form-thumb img')?.getAttribute('src'), 上一期: v => qa('.article__link-box').some(e => norm(e.textContent).includes(norm(v[0]))) };
      },
    },
  };
  let site = Object.keys(SITES).find(k => SITES[k].on()) || '', S = SITES[site];
  /** 公众号的两种页认错了，用户自己拨 */
  const other = () => (/^(wechat|tietu)$/.test(site) ? btn(site === 'tietu' ? '填文章' : '填贴图', () => { site = site === 'tietu' ? 'wechat' : 'tietu'; S = SITES[site]; list(); }) : null);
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
      const f = await fileOf(id, i);
      await until(() => state().out.length === p.images.length - 1 - i, 6);   // 上一张的占位图撤得慢，别把它数进来
      const was = state(); if (was.t.slice(0, g.at) !== want.slice(0, g.at)) throw new Error('放图的时候正文变了，先别动这一页');
      await caret(g.at); await wait(150);
      mid = true; let now; try { await S.put(f, (t, you) => say(you ? t : `放图 ${p.images.length - i} / ${p.images.length}`, you), was, g.at);
      mid = true; now = await settle(was, g.at); } finally { mid = false; } guard();
      if (!now) throw new Error(`第 ${i + 1} 张图一分钟没传上去`);
      if (!right(now, was, g.at)) await move(now, was, g.at).catch(e => { if (e.note) e.message = `第 ${i + 1} 张${e.message}`; throw e; });
      halt(); if (!await until(() => { const o = state().out[0]; return o?.up && o.ok; }, 15)) warn.push(`第 ${i + 1} 张图可能还没传完，存草稿前看一眼`);
      s = state(); const more = s.t.slice(g.at, g.at + s.t.length - was.t.length); if (more && !warn.some(w => w.includes(`「${more}」`)) && loose(more)) warn.push(`平台在图旁边加了「${more}」，看一眼要不要删`);
    }
    if (!same(p, state())) throw new Error('填完核对没过：图或者字的位置不对');
    if (site === 'wechat') for (const b of p.blocks) if (b.lv) { const e = qa('*', S.body()).filter(e => norm(e.textContent) === b.t).pop(); if (!e || Math.round(parseFloat(getComputedStyle(e).fontSize)) !== (b.lv === 2 ? 20 : 17)) { warn.push('有的小标题样子不对，看一眼'); break; } }
    odd.length = 0; if (S.more) await S.more(p, say, warn, id);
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
  const panel = el('section', 'p'), main = el('main'), foot = el('div', 'b'), sub = el('span'), head = el('header', '', el('b', '', 'Mass', sub), btn('×', () => { if (!busy) { host.remove(); bye(); } }, 'x')); panel.append(head, main, foot); root.append(panel);
  let busy = false, tick = 0;
  const show = (you, ...kids) => { clearInterval(tick); panel.classList.toggle('you', !!you); const l = kids.filter(Boolean), b = l.at(-1)?.foot ? l.pop().foot : []; main.replaceChildren(...l); foot.replaceChildren(...b); };
  const row = (...b) => ({ foot: b.filter(Boolean) });   // 按钮留在底下，不跟着滚
  const oops = (e, again) => show(true, el('div', 'big', e.message), e.note && el('div', 'mute', e.note), row(again && btn('接着填', again, 'm'), S?.cards && odd.length && btn('复制给 Claude', async b => { try { await navigator.clipboard.writeText(`${S.name}插件 ${e.message}\n${odd.join('\n')}`); b.target.textContent = '复制了'; } catch { /* 没给剪贴板就算了 */ } }), btn('换一篇', list)));
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = panel.getBoundingClientRect(), dx = e.clientX - r.x, dy = e.clientY - r.y; head.setPointerCapture(e.pointerId); const move = m => Object.assign(panel.style, { left: `${Math.min(innerWidth - 80, Math.max(80 - r.width, m.clientX - dx))}px`, top: `${Math.min(innerHeight - 50, Math.max(0, m.clientY - dy))}px`, right: 'auto', bottom: 'auto' }); head.addEventListener('pointermove', move); head.addEventListener('pointerup', () => head.removeEventListener('pointermove', move), { once: true }); });

  async function list() {
    sub.textContent = S?.name || '';
    if (!S) return show(false, el('div', 'big', '先打开写文章的页，再点一次'), row(...Object.values(SITES).map(s => btn(s.name, () => window.open(s.go, '_blank')))));
    show(false, el('div', 'mute', '在找稿子'));
    try {
      if (!S.title() || !S.body()) return show(false, el('div', 'big', '这一页没有正文框'), el('div', 'mute', '打开写文章的页，再点一次插件'), row(btn('再看一次', list, 'm'), other()));
      const l = await (S.cards ? call('cards') : call('list', { site }));
      if (!l.length) return show(false, el('div', 'big', '没有要填的稿子'), el('div', 'mute', '在 Mass 里点了「通过」的才会出现'), row(btn('再看一次', list), other()));
      show(false, ...l.map(w => { const b = btn('', () => start(w), 'w'); b.append(el('b', '', w.title), el('small', w.bad || w.no ? 'o' : '', w.no || (w.bad ? `${w.pics} 张图，还缺 ${w.bad} 张${w.why ? `，${w.why}` : ''}` : `${w.pics} 张图`))); if (w.no) b.disabled = true; return b; }), row(other()));
    } catch (e) { show(true, el('div', 'big', e.message), row(btn('再看一次', list, 'm'), other())); }
  }
  async function start(w, old1) {
    show(false, el('div', 'big', w.title), el('div', 'mute', '在对图'));
    try {
      if (S.cards) { const p = await call('card', { id: w.id }); if (p.late && !old1) return late(w); const n = shelf(), go = () => run(p, w.id); return n && !titled(p) ? show(true, el('div', 'big', `这一页已经有 ${n} 张图，会全部换掉`), row(btn('换掉', () => { p.wipe = true; go(); }, 'm'), btn('不填', list))) : go(); }
      const p = await call('piece', { id: w.id, site }); if (p.late && !old1) return late(w); const s = state(), old = s.t.length || s.out.length, go = () => run(p, w.id);
      if (p.bad.length) return show(true, el('div', 'big', `还缺 ${p.bad.length} 张图`), ...p.bad.slice(0, 6).map(t => el('div', 'mute', t)), row(btn('先填有的', () => (old && !same(p, s) ? sure(go) : go()), 'm'), btn('不填', list)));
      if (old && s.t !== text(p) && !same(p, s)) return sure(go); go();
    } catch (e) { oops(e); }
  }
  /** 另一台还没把图对完：这台的可能是旧的，让用户定 */
  const late = w => show(true, el('div', 'big', '图还没和另一台对完'), el('div', 'mute', '这台的图可能是旧的'), row(btn('再等等', () => start(w), 'm'), btn('照这台的填', () => start(w, true))));
  const sure = go => show(true, el('div', 'big', '这一页已经写了东西，会整篇换掉'), row(btn('换掉', go, 'm'), btn('不填', list)));
  async function run(p, id) {
    if (busy) return; busy = true; stopped = false;
    const t = el('div', 'big'), bar = el('i'), hint = el('div', 'mute'), n = p.images.length + 2; let k = 0;
    const say = (x, you) => { t.textContent = x; hint.textContent = you ? '' : '填的时候别动这一页'; panel.classList.toggle('you', !!you); const m = /放图 (\d+)/.exec(x); k = m ? 1 + +m[1] : /正文/.test(x) ? 1 : k; bar.style.width = `${Math.round(k / n * 100)}%`; };
    show(false, t, el('div', 'bar', bar), hint, row(btn('停', () => { stopped = true; })));
    try { const warn = await (S.fill || fill)(p, id, say); busy = false; done(p, id, warn); } catch (e) { busy = false; oops(e, () => run(p, id)); }
  }
  function done(p, id, warn) {
    const chip = v => { const c = btn(v, async () => { try { await navigator.clipboard.writeText(v); } catch { return; } c.textContent = '复制了'; setTimeout(() => { c.textContent = v; }, 900); }, 'c'); c.title = v; return c; };
    // 页面上看得出来的自己变灰；看不出来的，点前面的圈自己划掉
    const rows = p.todo.map(x => { const o = { ...x, mine: false }, dot = btn('', () => { o.mine = !o.mine; look(); }); dot.title = '好了'; o.e = el('div', 't', dot, el('div', '', x.k), el('div', '', ...x.v.map(chip))); return o; });
    const look = () => { const can = S.check(); let left = 0; for (const x of rows) { const c = can[x.k], ok = x.mine || (typeof c === 'function' ? c(x.v) : !!c); x.e.classList.toggle('ok', ok); if (!ok) left++; } panel.classList.toggle('you', left > 0); };
    show(true, el('div', 'big', p.bad.length ? `填好了，还缺 ${p.bad.length} 张图` : '填好了'), el('div', 'mute', `标题、正文、${p.images.length} 张图都对过`), ...warn.map(x => el('div', 'o', x)), p.later && el('div', 'o', '打开「创作计划」，封面自动传'), el('div', 'l', ...rows.map(x => x.e)), row(warn.some(w => /要你自己来/.test(w)) && odd.length && btn('复制给 Claude', async e => { try { await navigator.clipboard.writeText(`${S.name}插件 ${warn.join('；')}\n${odd.join('\n')}`); e.target.textContent = '复制了'; } catch { /* 没给剪贴板就算了 */ } }), btn('素材文件夹', () => call('folder', { id }).catch(oops)), btn('换一篇', list)));
    // 封面那一栏后来才出来：看到了就接着传，传完回到这里
    const more = async () => {
      p.later = false; clearInterval(tick); busy = true; stopped = false; const t = el('div', 'big', '传封面'), hint = el('div', 'mute', '填的时候别动这一页'); show(false, t, hint, row(btn('停', () => { stopped = true; }))); let no = '';
      try { no = await heyCover(id, (x, you) => { t.textContent = x; hint.textContent = you ? '' : '填的时候别动这一页'; panel.classList.toggle('you', !!you); }, p.face); } catch (e) { no = e.message; } busy = false; done(p, id, [...warn, ...(no ? [`封面要你自己来：${no}`] : [])]);
    };
    look(); tick = setInterval(() => { if (!host.isConnected) return clearInterval(tick); if (p.later && !busy && coverRow()) more(); else look(); }, 1500);
  }
  window.__mass = { toggle: () => { if (host.isConnected) { if (!busy) { host.remove(); bye(); } } else { document.documentElement.append(host); if (!main.querySelector('.l')) list(); } } };
  chrome.runtime.onMessage.addListener((m, _, reply) => { if (m === 'open') reply(host.isConnected); }); addEventListener('pagehide', bye);
  document.documentElement.append(host); list();
})();
