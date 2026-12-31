// 「工具」页的三个架子：技能（固定做法，所有 bot 共用）、工具箱（外面找到的）、插件（自己的）。左边一样一行，右边选中的那样。技能在 skills.js，另外两个的数据和规矩在 toolbox.js。
(() => {
  const page = $('#box'), run = (op, a) => call(window.mass.toolbox(op, a));
  let data = null, tab = 'skills', at = '', form = null, pageNo = { main: 0, text: 0 }, q = '', kind = '', busy = false, armed = false;
  const OFF = '收起来的';
  const opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  const input = (name, label, value = '', more = '') => `<label>${label}<input name="${name}" autocomplete="off" value="${esc(value)}" ${more}></label>`;
  const select = (name, label, list, cur) => `<label>${label}<select name="${name}">${list.map(x => (Array.isArray(x) ? opt(x[0], x[1], cur) : opt(x, x, cur))).join('')}</select></label>`;
  const area = (name, label, value = '', hint = '') => `<label class="cal-note">${label}<textarea name="${name}" spellcheck="false" placeholder="${hint}">${esc(value)}</textarea></label>`;
  const pager = w => `<i class="hr-gap"></i><span class="cal-pager" hidden><button type="button" class="cal-turn" data-pg="-1" data-w="${w}" aria-label="上一页">‹</button><span></span><button type="button" class="cal-turn" data-pg="1" data-w="${w}" aria-label="下一页">›</button></span>`;
  const turn = (pg, w, pages) => { const i = pageNo[w] = Math.max(0, Math.min(pageNo[w], pages - 1)); pg.hidden = pages < 2; pg.children[1].textContent = `${i + 1} / ${pages}`; pg.firstElementChild.disabled = !i; pg.lastElementChild.disabled = i === pages - 1; return i; };
  const tone = u => (/^可商用/.test(u) ? 'ok' : /别进游戏|不可商用/.test(u) ? 'bad' : '');
  const projName = id => projects.find(p => p.scope === id)?.name || id;
  const has = (texts, words) => { const h = texts.join('\n').toLowerCase(); return words.every(w => h.includes(w)); };
  const cur = () => data[tab].find(x => x.id === at);
  const text = new Map(), usersOf = id => bots.filter(b => (b.skills || []).includes(id));   // 技能全文读过一次就留着；谁常用它
  function shown() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (tab === 'skills') return data.skills.filter(s => (!kind || s.group === kind) && has([s.name, s.group, s.in, s.out, ...usersOf(s.id).map(b => b.name)], words));
    if (tab === 'plugins') return data.plugins.filter(p => (!kind || p.group === kind) && has([p.name, p.group, p.what, p.how], words));
    return data.items.filter(i => (kind === OFF ? i.off : words.length && !kind ? true : !i.off && (!kind || i.kind === kind)) && has([i.name, i.summary, i.why, i.verdict, i.notes, i.kind, i.license, i.url, ...i.tags, ...i.projects.map(projName), i.repo?.description], words));
  }
  const row = (x, sub, right, u = '') => `<button type="button" class="cal-row rel-row${x.id === at ? ' on' : ''}${x.status === '不行' ? ' off' : ''}" data-act="pick" data-id="${esc(x.id)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(x.name)}</b><small>${esc(sub)}</small></span><span class="rel-n" data-u="${u}">${esc(right)}</span></button>`;
  const rowOf = x => (tab === 'skills' ? row(x, x.out || x.in, usersOf(x.id).map(b => b.name).join('、')) : tab === 'items' ? row(x, x.summary || x.kind, x.use, tone(x.use)) : row(x, x.what, x.own ? (x.own.job?.busy ? '在装' : x.own.state === '好了' ? '' : x.own.state) : x.here ? '' : x.others.length ? `在 ${x.others.join('、')}` : '找不到文件夹', x.here || x.others.length ? '' : 'bad'));

  function drawList() {
    const el = page.querySelector('.cal-main .cal-list'), rows = shown().map(rowOf), same = `${tab}|${kind}|${q}`, top = el.dataset.of === same ? el.scrollTop : 0;   // 往下滚，不翻页；换了分类才回到最上面
    el.dataset.of = same;
    el.innerHTML = rows.join('') || `<p class="muted">${q || kind ? '没搜到' : tab === 'skills' ? '还没有技能' : tab === 'items' ? '还没记东西，点「记一样」贴个链接' : '架子空着，点「加插件」选文件夹'}</p>`;
    el.scrollTop = top;
  }
  function drawMain() {
    const box = page.querySelector('.cal-main'), n = shown().length;
    if (box.dataset.tab !== tab) {
      box.dataset.tab = tab;
      box.innerHTML = `<header class="cal-head"><span class="rel-tabs"></span><nav class="box-kinds"></nav>
        <input id="box-q" type="search" placeholder="搜名字、用途" aria-label="搜" autocomplete="off" value="${esc(q)}">${tab === 'skills' ? '' : `<button type="button" class="button primary" data-act="add">${tab === 'items' ? '记一样' : '加插件'}</button>`}</header>
        <div class="cal-list"></div><footer><span class="muted box-n"></span></footer>`;
    }
    box.querySelector('.rel-tabs').innerHTML = [['skills', '技能'], ['items', '工具箱'], ['plugins', '插件']].map(([k, name]) => `<button type="button" class="mem-kind ${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${name}</button>`).join('');
    const all = data[tab], of = x => (tab === 'items' ? x.kind : x.group), chip = (k, name, c) => `<button type="button" class="mem-kind ${k === kind ? 'on' : ''}" data-act="kind" data-k="${esc(k)}"${c ? '' : ' disabled'}>${esc(name)}<b>${c}</b></button>`;
    box.querySelector('.box-kinds').innerHTML = chip('', '全部', all.filter(x => !x.off).length) + (tab === 'items' ? data.kinds : tab === 'skills' ? data.skillGroups : data.groups).map(k => chip(k, k, all.filter(x => !x.off && of(x) === k).length)).join('') + (tab === 'items' ? chip(OFF, OFF, all.filter(x => x.off).length) : ''); asPick(box.querySelector('.box-kinds'), '哪一类');
    box.querySelector('.box-n').textContent = q ? `找到 ${n} 样` : '';
    drawList();
  }

  const para = (label, t, cls = '') => (t ? `<p${cls ? ` class="${cls}"` : ''}>${label ? `<span>${label}　</span>` : ''}${esc(t)}</p>` : '');
  function itemHtml(i) {
    const r = i.repo;
    return `<h3 class="box-title" title="${esc(i.name)}">${esc(i.name)}</h3><div class="box-sts">${data.statuses.map(s => `<button type="button" class="mem-kind ${s === i.status ? 'on' : ''}" data-act="status" data-s="${s}">${s}</button>`).join('')}</div>
      <div class="box-text">${para('', i.stale, 'bad')}${para('', i.summary)}${para('为什么记', i.why)}${para('心得', i.verdict)}${para('能不能进游戏', i.useSet ? i.use : `${i.use}。${data.uses[i.use]}`)}${para('许可证', i.license || '没写')}${para('用在', i.projects.map(projName).join('、'))}${para('备注', i.notes)}${r ? para('GitHub', [`${r.stars.toLocaleString()} 星`, r.language, r.pushedAt && `${r.pushedAt} 更新`].filter(Boolean).join('，')) : ''}${para('标签', i.tags.join('、'))}${para('', `${[i.addedBy, i.createdAt.slice(0, 10)].filter(Boolean).join('，')} 记的`)}</div>
      <footer>${i.url ? '<button type="button" class="button primary" data-act="open">打开网页</button>' : ''}<button type="button" class="link-quiet" data-act="edit">改</button><button type="button" class="link-quiet" data-act="tuck">${i.off ? '放回来' : '收起来'}</button>${i.github ? '<button type="button" class="link-quiet" data-act="refresh" title="重新看星数、许可证、还更不更新">刷新</button>' : ''}<button type="button" class="link-quiet danger" data-act="del">${armed ? '再点一次删除' : '删除'}</button>${pager('text')}</footer>`;
  }
  const plugState = o => (o.job?.busy ? para('在装', o.job.step) : para('', o.job?.error, 'bad') + para('这台电脑', o.state === '好了' ? '能用' : `${o.state}${o.setup && o.size ? `，要下 ${o.size}` : ''}`, o.state === '好了' ? '' : 'bad'));
  const plugHtml = p => `<h3 class="box-title" title="${esc(p.name)}">${esc(p.name)}</h3>
      <div class="box-text">${para('', p.what)}${para('怎么用', p.how)}${p.path ? para('文件夹', p.path) : ''}${p.own ? plugState(p.own) : ''}${p.here ? '' : para('', p.path ? '这个文件夹不在了，点「改」重新选' : '这台电脑没装', 'bad')}${para('还在', p.others.join('、'))}</div>
      <footer>${p.own?.job?.busy ? '<button type="button" class="button subtle" data-act="install-stop">停下</button>' : p.own?.setup && p.own.state !== '好了' ? `<button type="button" class="button primary" data-act="install">${p.own.state === '要升级' ? '升级' : '安装'}</button>` : ''}${p.here ? `<button type="button" class="${p.own ? 'link-quiet' : 'button primary'}" data-act="open">打开文件夹</button>` : ''}<button type="button" class="link-quiet" data-act="edit">改</button><button type="button" class="link-quiet danger" data-act="del" title="只从架子上拿掉，文件夹不动">${armed ? '再点一次移出' : '移出'}</button>${pager('text')}</footer>`;
  const skillHtml = s => `<h3 class="box-title" title="${esc(s.name)}">${esc(s.name)}</h3><div class="box-sts">${bots.filter(b => !b.intern).map(b => `<button type="button" class="mem-kind ${(b.skills || []).includes(s.id) ? 'on' : ''}" data-act="use" data-bot="${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>
      <div class="box-text"><div class="sk-text">${text.has(s.id) ? md(text.get(s.id).trim()).replace(/^#+ (.+)$/gm, '<b>$1</b>') : ''}</div></div>
      <footer>${pager('text')}</footer>`;
  const formEnd = ok => `<p class="error"></p><menu><i class="hr-gap"></i><button type="button" class="button subtle" data-act="back">取消</button><button class="button primary">${ok}</button></menu>`;
  const formHtml = f => (tab === 'items' ? `<form class="cal-form" data-op="save"><h3>${f.id ? `改 ${esc(f.name)}` : '记一样'}</h3>${f.id ? '<div class="box-cols"><div>' : ''}${input('url', '链接', f.url, 'placeholder="https://…"')}${input('name', f.id ? '名字' : '名字（GitHub 的不用填）', f.name)}${input('summary', '一句话：干什么用的', f.summary)}
      <div class="cal-two">${select('kind', '类别', data.kinds, f.kind || (kind !== OFF && kind) || '其他')}${select('status', '状态', data.statuses, f.status || '想试')}</div><div class="cal-two">${input('license', '许可证', f.license, 'placeholder="MIT、CC BY 4.0…"')}${select('use', '能不能进游戏', [['', '按许可证判断'], ...Object.keys(data.uses)], f.useSet ? f.use : '')}</div>${f.id ? '</div><div>' : ''}
      ${area('why', '为什么记', f.why, '想拿它干什么')}${f.id ? `${area('verdict', '心得', f.verdict, '试过以后写；标「不行」要写为什么')}${area('notes', '备注', f.notes)}</div></div>` : ''}${formEnd(f.id ? '存' : '记下')}</form>`
    : `<form class="cal-form" data-op="plugin"><h3>${f.id ? '改插件' : '加插件'}</h3><label>文件夹<span class="box-dir"><input name="path" readonly value="${esc(f.path || '')}"><button type="button" class="button subtle" data-act="folder">选</button></span></label><div class="cal-two">${input('name', '名字', f.name)}${select('group', '类别', data.groups, f.group || '画面')}</div>${area('what', '干什么用的', f.what)}${area('how', '怎么用', f.how, '命令、先读哪个文件')}${formEnd(f.id ? '存' : '加上')}</form>`);
  function drawText() {
    const t = page.querySelector('.box-text'), pg = page.querySelector('.cal-side .cal-pager'); if (!t) return;
    t.style.columnWidth = `${t.clientWidth}px`;
    const pages = Math.max(1, Math.round(t.scrollWidth / (t.clientWidth || 1))); t.scrollLeft = turn(pg, 'text', pages) * t.clientWidth;
  }
  function drawSide(force) {
    const box = page.querySelector('.cal-side');
    if (!force && box.querySelector('form')) return;   // 正在填：别冲掉
    page.classList.toggle('wide', !!form?.id && tab === 'items');   // 改：项目多，铺满整页，左右两栏
    if (form) { box.innerHTML = formHtml(form); box.querySelector(form.path !== undefined ? '[name=name]' : 'input')?.focus(); return; }
    const x = cur();
    box.innerHTML = !x ? `<p class="muted rel-pick">${tab === 'skills' ? '点左边一个看怎么做' : tab === 'items' ? '点左边一样看说明' : '点左边一个插件看怎么用'}</p>` : tab === 'skills' ? skillHtml(x) : tab === 'items' ? itemHtml(x) : plugHtml(x);
    drawText();
    if (x && tab === 'skills' && !text.has(x.id)) window.mass.readSkill(x.id).then(r => { text.set(x.id, r.ok ? r.value : r.error); if (at === x.id) drawSide(); });
  }
  function draw() { if (data && view === 'box') { drawMain(); drawSide(); } }
  const load = async () => {
    const [d] = await Promise.all([run('view', {}), readState()]);
    text.clear();
    data = { ...d, skills: appState.skills || [], skillGroups: [...new Set((appState.skills || []).map(s => s.group).filter(Boolean))] };
    draw();
  };
  const go = f => { form = f; armed = false; pageNo.text = 0; drawSide(true); drawList(); };

  page.innerHTML = '<div class="cal-main"></div><aside class="cal-side"></aside><button type="button" class="side-x" data-act="shut" aria-label="收起右边"><i class="mdl">&#xE711;</i></button>';
  page.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (busy) return;
    const f = ev.target, v = Object.fromEntries(new FormData(f)), ok = f.querySelector('menu .primary');
    const label = ok.textContent; busy = true; ok.disabled = true; ok.textContent = '在记…';
    try {
      const r = await run(f.dataset.op, { ...(form.id ? { id: form.id } : {}), ...v });
      const was = form.id; form = null; at = r.id; pageNo.text = 0;
      await load(); drawSide(true); drawList();
      toast(was ? '存好了' : r.existed ? '早就记过了，这是那一条' : r.note || (tab === 'items' ? '记下了' : '加上了'));
    } catch (e) { f.querySelector('.error').textContent = e.message; ok.disabled = false; ok.textContent = label; } finally { busy = false; }
  });
  page.addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b || b.type === 'submit') return;
    const act = b.dataset.act, x = data && cur();
    try {
      if (b.dataset.pg) { pageNo[b.dataset.w] += +b.dataset.pg; return b.dataset.w === 'main' ? drawList() : drawText(); }
      if (act !== 'del') armed = false;
      if (act === 'tab') { if (tab === b.dataset.tab) return; tab = b.dataset.tab; at = ''; form = null; q = kind = ''; pageNo = { main: 0, text: 0 }; drawMain(); return drawSide(true); }
      if (act === 'kind') { kind = b.dataset.k; pageNo.main = 0; return drawMain(); }
      if (act === 'pick') { at = b.dataset.id; return go(null); }
      if (act === 'use') { b.disabled = true; await call(window.mass.useSkill(x.id, b.dataset.bot, !b.classList.contains('on'))); await loadBots(); drawSide(); return drawList(); }
      if (act === 'back') return go(null);
      if (act === 'shut') { at = ''; return go(null); }
      if (act === 'add') { if (tab === 'items') return go({}); const p = await run('pick', {}); return p && go(p); }
      if (act === 'folder') { const p = await run('pick', {}); if (p) page.querySelector('[name=path]').value = p.path; return; }
      if (act === 'edit') return go({ ...x });
      if (act === 'open') return await run('open', tab === 'items' ? { id: x.id } : { plugin: x.id });
      if (act === 'install' || act === 'install-stop') { await run(act, { id: x.id }); return await load(); }
      if (act === 'refresh') { b.disabled = true; await run('refresh', { id: x.id }); await load(); return toast('刷新了'); }
      if (act === 'tuck') { await run('save', { id: x.id, off: !x.off, ...(x.off && ['看到了', '不行'].includes(x.status) ? { status: '想试' } : {}) }); return await load(); }
      if (act === 'status') {
        if (b.dataset.s === '不行' && !x.verdict) { go({ ...x, status: '不行' }); page.querySelector('[name=verdict]').focus(); page.querySelector('.cal-side .error').textContent = '写一句为什么不行'; return; }
        await run('save', { id: x.id, status: b.dataset.s }); return await load();
      }
      if (act === 'del') {
        if (!armed) { armed = true; b.textContent = tab === 'items' ? '再点一次删除' : '再点一次移出'; return; }
        armed = false; await run(tab === 'items' ? 'remove' : 'drop-plugin', { id: x.id }); at = ''; await load();
      }
    } catch (e) { b.disabled = false; toast(e.message); }
  });
  let timer = 0;
  page.addEventListener('input', ev => { if (ev.target.id !== 'box-q') return; clearTimeout(timer); timer = setTimeout(() => { q = $('#box-q').value.trim(); pageNo.main = 0; drawMain(); }, 150); });
  window.mass.onEvent(e => { if (e?.type === 'toolbox' || e?.type === 'synced') load().catch(() => {}); });
  new ResizeObserver(() => draw()).observe(page);
  window.MassBox = {
    count: k => data?.[k].length ?? null,
    open: async t => { if (t && t !== tab) { tab = t; at = ''; form = null; q = kind = ''; pageNo = { main: 0, text: 0 }; } showView('box'); try { await load(); drawSide(true); } catch (e) { toast(e.message); } },
  };
  load().catch(() => {});
})();
