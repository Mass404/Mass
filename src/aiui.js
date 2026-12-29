// AI 名册：左边一家一行（能干什么、还剩多少、谁在用），右边选中的那家：登录、填 key、点亮模型、试一句。规矩在 ais.js。
(() => {
  const page = $('#ai'), run = (op, a) => call(window.mass.ais(op, a));
  const BY = {   // 要登录的三家各走各的安装和登录
    codex: { install: window.mass.installCodex, login: window.mass.loginCodex, look: window.mass.refreshCodex },
    claude: { install: window.mass.installClaude, login: window.mass.loginClaude, look: window.mass.refreshClaude },
    agy: { install: window.mass.installAgy, login: window.mass.loginAgy, look: window.mass.refreshAgy },
  };
  let data = null, at = '', can = '', shelf = '', form = null, q = '', find = '', pg = { list: 0, chips: 0 }, busy = '', armed = false, said = {}, order = { id: '', list: [] };
  const Q = window.MassQuota, cur = () => data.items.find(x => x.id === at), shown = () => data.items.filter(e => !can || e.can.includes(can));
  const btn = (act, text, cls = 'link-quiet', more = '') => `<button type="button" class="${cls}" data-act="${act}" ${more}${busy === act ? ' disabled' : ''}>${busy === act ? '…' : text}</button>`;
  const pager = w => `<i class="hr-gap"></i><span class="cal-pager" data-w="${w}" hidden><button type="button" class="cal-turn" data-pg="-1" aria-label="上一页">‹</button><span></span><button type="button" class="cal-turn" data-pg="1" aria-label="下一页">›</button></span>`;
  function turn(w, pages) {
    const i = pg[w] = Math.max(0, Math.min(pg[w], pages - 1)), el = page.querySelector(`.cal-pager[data-w="${w}"]`);
    if (el) { el.hidden = pages < 2; el.children[1].textContent = `${i + 1} / ${pages}`; el.firstElementChild.disabled = !i; el.lastElementChild.disabled = i === pages - 1; }
    return i;
  }

  // ---------------------------------------------------------------- 左边
  const backAt = iso => { const d = iso && placeTime(iso); return !d ? '' : d.day === placeTime(Date.now()).day ? d.hm : `${d.mo}/${d.da} ${d.hm}`; };
  const stateOf = e => (e.tone === 'off' && e.elsewhere.length ? `${e.elsewhere.join('、')} 能用` : e.back ? `${e.state}，${backAt(e.back)} 恢复` : e.state);
  const who = e => [e.bots.join('、'), e.spare.length ? `${e.spare.join('、')}的候补` : ''].filter(Boolean).join('，');
  const litOf = e => (e.tools || []).filter(t => t.on).length;
  const leftOf = e => (e.tone !== 'ok' ? esc(stateOf(e)) : e.quota?.tiers?.length ? Q.row({ tiers: [e.quota.tight] }) : e.way === 'mcp' && e.tools.length ? `${litOf(e)} / ${e.tools.length} 个工具` : esc(stateOf(e)));
  // 一家一行：名字、谁在用（没人用就写能干什么）、还剩多少
  const named = (e, name = e.name) => `${MassLogo.logo(e)}<span>${esc(name)}</span>`;
  const rowHtml = e => `<button type="button" class="ai-row${e.id === at ? ' on' : ''}" data-act="pick" data-id="${esc(e.id)}" data-t="${e.tone}"><b>${named(e)}</b><small>${esc(who(e) || e.what || e.can.join('、'))}</small><span class="ai-left">${leftOf(e)}</span></button>`;
  const GROUPS = [['模型', e => e.way !== 'mcp' && e.models.length], ['外面的服务', e => e.way === 'mcp'], ['别的', e => e.way !== 'mcp' && !e.models.length]];
  const listHtml = () => GROUPS.map(([name, is]) => { const l = shown().filter(is); return l.length ? `<h4 class="ai-h">${name}</h4>${l.map(rowHtml).join('')}` : ''; }).join('');
  // 加一家：整页摊开选，能搜；网页登录的点一下就去登录，要填 key 的右边才出来填
  const adding = () => form?.from !== undefined && !form.id;
  const shelves = () => ['', ...new Set(data.mcps.map(x => x.of)), '模型', '本机', '别的'];
  function tiles() {
    const w = find.trim().toLowerCase(), have = x => data.items.find(e => e.name === x.name || (x.url && e.url === x.url));
    const sect = (name, list) => { const l = w || !shelf || shelf === name ? list.filter(x => (w || !have(x)) && (!w || `${x.name} ${x.what || ''} ${name}`.toLowerCase().includes(w))) : []; return l.length ? `<section class="ai-shelf">${shelf && !w ? '' : `<h4>${esc(name)}</h4>`}<div>${l.map(x => { const old = have(x); return `<button type="button" class="ai-tile${form.from === x.from ? ' on' : ''}" data-act="${old ? 'pick' : 'from'}" data-id="${esc(old ? old.id : x.from)}"><b>${named({ id: x.from, name: ['-url', '-note'].includes(x.from) ? '+' : x.name }, x.name)}</b><small>${old ? '加过了' : esc(x.what || '')}</small></button>`; }).join('')}</div></section>` : ''; };
    return [...new Set(data.mcps.map(x => x.of))].map(g => sect(g, data.mcps.filter(x => x.of === g).map(x => ({ ...x, from: `-mcp:${x.id}` })))).join('')
      + sect('模型', data.vendors.filter(x => !x.local).map(x => ({ name: x.name, from: x.id })))
      + sect('本机', data.vendors.filter(x => x.local).map(x => ({ name: x.name, from: x.id })))
      + sect('别的', [{ name: 'MCP', what: '填网址', from: '-mcp' }, { name: '模型', what: '填网址和 key', from: '-url' }, { name: '没有接口的', what: '只记一笔', from: '-note' }]) || `<p class="muted">${w ? '没搜到' : '都加过了'}</p>`;
  }
  function drawList() {
    const el = page.querySelector('.ai-list'), of = adding() ? `+${shelf} ${find}` : can, top = el.dataset.of === of ? el.scrollTop : 0;
    page.classList.toggle('adding', adding()); el.dataset.of = of; el.innerHTML = adding() ? tiles() : listHtml();
    page.querySelector('.ai-kinds').innerHTML = adding() ? shelves().map(s => `<button type="button" class="${s === shelf && !find ? 'on' : ''}" data-act="shelf" data-s="${esc(s)}">${s || '全部'}</button>`).join('') : ''; el.scrollTop = top;
    Q.paint(el);
  }
  function drawMain() {
    page.querySelector('.ai-cans').innerHTML = ['', ...data.can].map(c => { const n = data.items.filter(e => !c || e.can.includes(c)).length; return n ? `<button type="button" class="mem-kind ${c === can ? 'on' : ''}" data-act="can" data-c="${c}">${c || '全部'}<b>${n}</b></button>` : ''; }).join(''); asPick(page.querySelector('.ai-cans'), '能干什么');
    drawList();
  }

  // ---------------------------------------------------------------- 右边
  const line = (name, html) => (html ? `<div class="ai-line"><span>${name}</span><div>${html}</div></div>` : '');
  function actions(e) {
    if (e.login?.active) return btn('go', '打开登录页', 'button primary') + (e.web ? btn('cancel', '取消') : '');
    if (e.busy) return '';
    if (e.web) return e.via ? btn('login', '这台也登录') : !e.loggedIn ? btn('login', '登录', 'button primary') : e.more.length ? btn('login', '再登录一次', 'button primary') : '';
    if (BY[e.id]) return !e.installed ? btn('install', '安装', 'button primary') : !e.loggedIn ? btn('login', '登录', 'button primary') : e.old ? btn('install', '更新', 'button primary') : '';
    if (e.id === 'colab') return btn('colab', '去设置');
    return e.way === 'key' && e.tone === 'off' ? btn('key', '填 key', 'button primary') : ['key', 'own', 'mcp'].includes(e.way) ? btn('key', '换 key') : '';
  }
  const canTry = e => (e.way === 'mcp' && (!e.web || e.loggedIn || e.via)) || (['ok', 'bad', 'out'].includes(e.tone) && (e.models.length || ['minimax', 'monid'].includes(e.id)));
  function sideHtml(e) {
    const words = e.login?.active ? (e.login.needCode ? '粘贴授权码' : e.login.code ? `网页上填 ${e.login.code}` : '等浏览器授权') : e.login?.error || stateOf(e) || (e.tone === 'ok' ? '能用' : ''), say = said[e.id];
    return `<h3>${named(e)}</h3><div class="ai-facts">
      <div class="ai-act"><span class="ai-state" data-t="${e.login?.error ? 'bad' : e.tone}">${esc(words)}</span>${actions(e)}</div>
      ${form?.key === e.id ? `<form class="ai-key" data-form="key"><input name="key" type="password" autocomplete="off" placeholder="贴上 key" aria-label="key"><button class="button primary">存</button><p class="error"></p></form>` : ''}
      ${form?.app === e.id ? `<form class="cal-form ai-key ai-form2" data-form="app">${APP}<button class="button primary">存</button><p class="error"></p></form>` : ''}
      ${e.login?.needCode ? '<form class="ai-key" data-form="code"><input name="code" autocomplete="off" spellcheck="false" placeholder="授权码" aria-label="授权码"><button class="button primary">提交</button><p class="error"></p></form>' : ''}
      ${line('能干', (e.way === 'mcp' ? esc(e.what) : e.can.map(c => `<i class="ai-tag">${c}</i>`).join('')) + (e.free ? '<i class="ai-tag free">免费档</i>' : ''))}
      ${line('还剩', e.quota ? Q.full(e.quota) : esc(e.fact || ''))}
      ${line('谁在用', esc(who(e)))}
      ${line('说明', esc(e.note || ''))}
      ${line('登录在', esc(e.via || ''))}
      ${line('还要', esc((e.more || []).join('、')))}
      ${e.last ? line('上次', `${esc(e.last.who || '')} ${esc(e.last.tool)}<small>${esc(backAt(e.last.at))}${e.last.ok ? '' : '，没成'}</small>`) : ''}
      ${say ? line('试了', `<span class="${say.bad ? 'bad' : ''}">${esc(say.text)}</span>${say.ms ? `<small>${say.model ? `${esc(modelShort(say.model))} · ` : ''}${(say.ms / 1000).toFixed(1)} 秒</small>` : ''}`) : ''}</div>
      ${e.way === 'mcp' && e.tools.length ? `<div class="ai-models">${e.tools.length > 12 ? `<input id="ai-q" class="wide" type="search" placeholder="搜 ${e.tools.length} 个工具" aria-label="搜工具" autocomplete="off" spellcheck="false" value="${esc(q)}">` : ''}<div class="ai-tools"></div></div>` : e.models.length ? `<div class="ai-models"><header><span>模型</span><b>${e.lit.length}</b> / ${e.models.length}${e.models.length > 12 ? `<input id="ai-q" type="search" placeholder="搜模型" aria-label="搜模型" autocomplete="off" spellcheck="false" value="${esc(q)}">` : ''}</header><div class="ai-chips"></div></div>` : '<div class="ai-models"></div>'}
      <footer>${canTry(e) ? btn('try', e.way === 'mcp' ? '试连' : '试一句') : ''}${e.url && !['own', 'mcp'].includes(e.way) ? btn('open', '打开网页') : ''}${e.plugin ? btn('plugin', '去插件') : ''}${e.way === 'note' ? btn('edit', '改') : ''}${e.web && e.loggedIn && !e.github && !e.via && !e.more.length && !e.login?.active ? btn('login', '重新登录') : ''}${e.app && !e.login?.active ? btn('app', '换编号') : ''}<i class="hr-gap"></i>${['own', 'note', 'mcp'].includes(e.way) ? btn('drop', armed ? '再点一次删掉' : '删掉', 'link-quiet danger') : ''}${e.way === 'mcp' ? '' : pager('chips')}</footer>`;
  }
  /** 外面服务的工具：只看的一组，会改东西的一组，各有一个总开关 */
  function drawTools(e) {
    const el = page.querySelector('.ai-tools'); if (!el) return;
    const w = q.trim().toLowerCase(), list = e.tools.filter(t => `${t.name} ${t.what}`.toLowerCase().includes(w)), top = el.scrollTop;
    el.innerHTML = [['只看', list.filter(t => t.read)], ['会改东西', list.filter(t => !t.read)]].map(([name, l]) => { const on = l.length && l.every(t => t.on); return l.length ? `<header><span>${name}</span><b>${l.filter(t => t.on).length} / ${l.length}</b>${e.via ? '' : `<button type="button" class="link-quiet" data-act="tools" data-read="${l[0].read ? 1 : ''}" data-on="${on ? '' : 1}">${on ? '全关' : '全开'}</button>`}</header>${l.map(t => `<button type="button" class="ai-tool" data-act="tool" data-name="${esc(t.name)}" aria-pressed="${t.on}" title="${esc(t.what)}"><span>${esc(t.name.replace(/[_-]+/g, ' '))}</span><i></i></button>`).join('')}` : ''; }).join('') || '<p class="muted">没有这个工具</p>';
    el.scrollTop = top;
  }
  function drawChips() {
    const e = data && cur(); if (e?.way === 'mcp') return drawTools(e);
    const el = page.querySelector('.ai-chips'); if (!el || !e) return;
    const page1 = (el, n) => { const per = Math.max(2, Math.floor((el.clientHeight + 6) / 40) * 2), i = turn('chips', Math.max(1, Math.ceil(n / per))); return [i * per, i * per + per]; };
    // 亮着的排前面，套餐外的排最后；点亮、翻页时不重排，免得点一下就跑了
    const key = `${e.id} ${e.models.length}`, lit = new Set(e.lit), out = new Set(appState?.outside || []);
    if (order.id !== key) order = { id: key, list: [...e.models].sort((a, b) => lit.has(b) - lit.has(a) || out.has(a) - out.has(b)) };
    const list = order.list.filter(m => m.toLowerCase().includes(q.trim().toLowerCase()));
    el.innerHTML = list.slice(...page1(el, list.length)).map(m => `<button type="button" class="model-chip${out.has(m) ? ' outside' : ''}" data-act="model" data-model="${esc(m)}" aria-pressed="${lit.has(m)}" title="${esc(m.split('/').slice(1).join('/'))}${out.has(m) ? '，不在套餐里' : ''}">${esc(modelShort(m))}</button>`).join('') || '<span class="muted">没有这个模型</span>';
  }

  // 加一家：选了认识的只要 key；「别的」多填网址；「没有接口」只记一笔
  const APP = `<div class="ai-app">${btn('appPage', '去 Google 建一个', 'button subtle')}</div><label>客户端 ID<input name="appId" autocomplete="off" spellcheck="false" placeholder="….apps.googleusercontent.com"></label><label>客户端密钥<input name="appSecret" type="password" autocomplete="off"></label>`;
  function formHtml(f) {
    const v = data.vendors.find(x => x.id === f.from), note = f.from === '-note', mcp = data.mcps.find(x => `-mcp:${x.id}` === f.from), other = ['-url', '-mcp'].includes(f.from);
    return `<form class="cal-form ai-form" data-form="add"><h3>${esc(f.id ? '改' : (v || mcp)?.name || { '-url': '填网址，接模型', '-mcp': '填网址，接 MCP', '-note': '只记一笔' }[f.from])}</h3>
      ${other || note ? `<label>${note ? '网址' : '接口地址'}<input name="url" autocomplete="off" spellcheck="false" placeholder="https://…" value="${esc(f.url || '')}"></label>` : ''}
      ${other || note ? `<label>名字<input name="name" autocomplete="off" maxlength="30" placeholder="${esc((v || mcp)?.name || '')}" value="${esc(f.name || '')}"></label>` : ''}
      ${(v && !v.local) || f.from === '-url' || f.needKey ? `<label>key<input name="key" type="password" autocomplete="off"></label>${/^-mcp/.test(f.from) ? '' : '<label class="rel-check"><input type="checkbox" name="free">免费档，只给实习生用</label>'}` : ''}
      ${f.needApp ? APP : ''}
      ${note ? `<fieldset class="ai-pick">${data.can.map(c => `<label><input type="checkbox" name="can" value="${c}"${(f.can || []).includes(c) ? ' checked' : ''}>${c}</label>`).join('')}</fieldset><label class="cal-note">备注<textarea name="note" spellcheck="false">${esc(f.note || '')}</textarea></label>` : ''}
      <p class="error"></p><menu><i class="hr-gap"></i>${f.id ? btn('back', '取消', 'button subtle') : ''}<button class="button primary"${f.from ? '' : ' disabled'}>${note ? '记下' : /^-mcp/.test(f.from) && !f.needKey ? '接上' : '试连并加上'}</button></menu></form>`;
  }
  function drawSide(force) {
    const box = page.querySelector('.cal-side');
    if (!force && box.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return;   // 正在填：别冲掉
    if (!force && form?.from && box.querySelector('.ai-form')) return;   // 填了一半的也别冲掉
    if (form?.from !== undefined) { box.innerHTML = form.from || form.id ? formHtml(form) : '<p class="rel-pick"></p>'; return; }
    const e = cur();
    box.innerHTML = e ? sideHtml(e) : '';
    if (e) { Q.paint(box); drawChips(); }
  }
  function draw() { if (data && view === 'ai') { drawMain(); drawSide(); } }
  async function load() {
    data = await run('view');
    if (!cur()) at = (data.items.find(e => e.bots.length) || data.items[0])?.id || '';
    draw();
  }
  const say = (id, e) => { said[id] = { text: e.message, bad: true }; };

  page.innerHTML = `<div class="cal-main"><header class="cal-head"><nav class="ai-cans"></nav><input id="ai-find" type="search" placeholder="搜名字、能干什么" aria-label="搜要加的" autocomplete="off" spellcheck="false"><button type="button" class="button subtle" data-act="back">取消</button><button type="button" class="button primary" data-act="add">加一家</button></header><nav class="ai-kinds"></nav><div class="ai-list"></div></div><aside class="cal-side"></aside>`;
  page.addEventListener('keydown', ev => { if (ev.key === 'Escape' && adding()) { ev.stopPropagation(); page.querySelector('.cal-head [data-act="back"]').click(); } });
  page.addEventListener('input', ev => { if (ev.target.id === 'ai-find') { find = ev.target.value; return drawList(); } if (ev.target.id === 'ai-q') { q = ev.target.value; pg.chips = 0; drawChips(); } });
  page.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, kind = f.dataset.form, ok = f.querySelector('.primary'), v = Object.fromEntries(new FormData(f)), text = ok.textContent, id = at;
    if (ok.disabled) return;
    ok.disabled = true; ok.textContent = '…';
    try {
      if (kind === 'code') { if (!v.code.trim()) return f.elements.code.focus(); await call(window.mass.loginCode(id, v.code.trim())); }
      else if (kind === 'key') { if (!v.key.trim()) return f.elements.key.focus(); await run('key', { id, key: v.key }); form = null; delete said[id]; toast('key 存好了'); }
      else if (kind === 'app') { await run('app', { id, appId: v.appId, appSecret: v.appSecret }); form = null; toast('去浏览器里点允许'); }
      else {
        const r = /^-mcp/.test(form.from) ? await run('link', { from: form.from.slice(5), url: v.url, name: v.name, key: v.key, appId: v.appId, appSecret: v.appSecret }) : form.from === '-note' ? await run('note', { id: form.id, name: v.name, url: v.url, note: v.note, can: new FormData(f).getAll('can') }) : await run('add', { from: form.from === '-url' ? '' : form.from, url: v.url, name: v.name, key: v.key, free: v.free === 'on' });
        if (r.needKey) { form = { ...form, url: v.url, name: v.name, needKey: true }; drawSide(true); page.querySelector('.ai-form .error').textContent = '这一家没有网页登录，要填 key'; return page.querySelector('.ai-form [name=key]').focus(); }
        toast(r.waiting ? '去浏览器里点允许' : r.tools !== undefined ? `接上了，${r.tools} 个工具` : r.n ? `加上了，${r.n} 个模型` : '记下了'); form = null; at = r.id; can = ''; pg = { list: 0, chips: 0 };
      }
      await readState(); await load(); drawSide(true);
    } catch (e) { if (f.isConnected) f.querySelector('.error').textContent = e.message; else toast(e.message); }
    finally { ok.disabled = false; ok.textContent = text; }
  });
  page.addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b || b.type === 'submit' || !data) return;
    const act = b.dataset.act, e = cur();
    if (b.dataset.pg) { const w = b.closest('.cal-pager').dataset.w; pg[w] += +b.dataset.pg; return w === 'list' ? drawList() : drawChips(); }
    if (act !== 'drop') armed = false;
    if (act === 'can') { can = b.dataset.c; pg.list = 0; return drawMain(); }
    if (act === 'pick') { at = b.dataset.id; form = null; q = ''; pg.chips = 0; drawList(); return drawSide(true); }
    if (act === 'shelf') { shelf = b.dataset.s; find = page.querySelector('#ai-find').value = ''; return drawList(); }
    if (act === 'add') { form = { from: '' }; shelf = ''; find = page.querySelector('#ai-find').value = ''; drawList(); drawSide(true); return page.querySelector('#ai-find').focus(); }
    if (act === 'from') {
      const from = b.dataset.id;
      if (!from.startsWith('-mcp:')) { form = { from }; drawList(); drawSide(true); return page.querySelector('.ai-form input')?.focus(); }
      if (busy) return;   // 认识的 MCP 什么都不用填：点一下就去登录
      busy = act; b.disabled = true;
      try {
        const r = await run('link', { from: from.slice(5) });
        if (r.needApp) { form = { from, needApp: true }; drawList(); drawSide(true); return page.querySelector('.ai-form [name=appId]').focus(); }
        if (r.needKey) { form = { from, needKey: true }; drawList(); drawSide(true); page.querySelector('.ai-form .error').textContent = '这一家没有网页登录，要填 key'; page.querySelector('.ai-form [name=key]').focus(); return; }
        toast(r.waiting ? '去浏览器里点允许' : `接上了，${r.tools} 个工具`); form = null; at = r.id; can = '';
        await readState(); await load(); drawSide(true);
      } catch (x) { toast(x.message); b.disabled = false; } finally { busy = ''; }
      return;
    }
    if (act === 'edit') { form = { from: '-note', ...e }; return drawSide(true); }
    if (act === 'back') { form = null; drawList(); return drawSide(true); }
    if (act === 'app') { form = form?.app ? null : { app: e.id }; drawSide(true); return page.querySelector('.ai-key input')?.focus(); }
    if (act === 'appPage') return void run('appPage', { from: form?.from ? form.from.slice(5) : data.mcps.find(x => x.app)?.id }).catch(x => toast(x.message));
    if (act === 'key') { form = form?.key ? null : { key: e.id }; drawSide(true); return page.querySelector('.ai-key input')?.focus(); }
    if (act === 'plugin') return window.MassBox.open('plugins');
    if (act === 'colab') return openSettings();
    if (act === 'drop' && !armed) { armed = true; return drawSide(true); }
    if (act === 'model') {
      const on = b.getAttribute('aria-pressed') === 'true';
      b.setAttribute('aria-pressed', String(!on));
      try { appState.hiddenModels = await call(window.mass.setModelHidden(b.dataset.model, on)); } catch (err) { toast(err.message); }
      return load();
    }
    if (act === 'tools') {
      const names = e.tools.filter(t => t.read === !!b.dataset.read && t.on !== !!b.dataset.on && `${t.name} ${t.what}`.toLowerCase().includes(q.trim().toLowerCase())).map(t => t.name);
      await run('tool', { id: e.id, name: names, on: !!b.dataset.on }).catch(err => toast(err.message));
      return load();
    }
    if (act === 'tool') {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      await run('tool', { id: e.id, name: b.dataset.name, on }).catch(err => toast(err.message));
      return load();
    }
    if (busy) return;
    busy = act; drawSide(true);
    try {
      if (act === 'try') { delete said[e.id]; said[e.id] = await run('try', { id: e.id }); }
      else if (act === 'open') await run('open', { id: e.id });
      else if (act === 'drop') { armed = false; await run('drop', { id: e.id }); at = ''; await readState(); }
      else if (e.web && act === 'login') { const r = await run('login', { id: e.id }); toast(r.waiting ? '去浏览器里点允许' : `接上了，${r.tools} 个工具`); }
      else if (e.web && act === 'cancel') await run('cancel', { id: e.id });
      else if (act === 'go') await (e.web ? run('page', { id: e.id }) : call(window.mass.loginOpen(e.id)));
      else await call(BY[e.id][act]());
    } catch (err) { if (act === 'try') say(e.id, err); else toast(err.message); }
    busy = '';
    await load().catch(() => {}); drawSide(true);
  });

  let timer = 0;
  const soon = () => { if (view !== 'ai') return; clearTimeout(timer); timer = setTimeout(() => load().catch(() => {}), 200); };
  window.mass.onEvent(e => { if (['ais', 'features', 'synced', 'toolbox', 'github'].includes(e?.type)) soon(); });
  window.addEventListener('focus', () => { if (view === 'ai') Promise.all(Object.values(BY).map(x => x.look())).then(soon); });   // 在浏览器里登录完切回来
  const ask = () => { if (view === 'ai') window.mass.quota().then(soon).catch(() => {}); };
  setInterval(ask, 60e3);
  new ResizeObserver(() => { if (data && view === 'ai') { drawList(); drawChips(); } }).observe(page);
  window.MassAi = { open: async id => { if (id) at = id; form = null; showView('ai'); try { await load(); drawSide(true); ask(); } catch (e) { toast(e.message); } } };
})();
