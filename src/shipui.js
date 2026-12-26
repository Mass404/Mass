// 发行部的后五页：上传（Steam、itch.io）、反馈（玩家发来的）、翻译（游戏文字）、更新日志、Steam 上的数。壳子在 releaseui.js，数据和规矩在 upload.js、feedback.js、translate.js、changelog.js、steamstats.js。
// 每页一个对象：name 页名，count 页签上的数，load 取数据，rows 左边的行，foot 左边底下，home 右边默认看什么，side 右边各样，act 点按钮，submit 交表单。
window.MassShip = (() => {
  const when = v => { const d = placeTime(v); return d ? `${d.mo}-${d.da} ${d.hm}` : ''; };
  const row = (on, id, title, sub, right = '', s = '') => `<button type="button" class="cal-row rel-row${on ? ' on' : ''}${s === 'old' ? ' done' : ''}" data-act="ship-open" data-id="${esc(id)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="rel-n"${s && s !== 'old' ? ` data-u="${s}"` : ''}>${esc(right)}</span></button>`;
  const btn = (act, t, cls = 'button subtle', more = '') => `<button type="button" class="${cls}" data-act="${act}"${more}>${t}</button>`;
  const facts = list => `<div class="rel-facts">${list.filter(Boolean).map(([k, v, bad]) => `<p class="rel-way"${bad ? ' data-bad' : ''}><span>${k}</span><b title="${esc(v)}">${esc(v)}</b></p>`).join('')}</div>`;
  const opts = (list, cur) => list.map(x => (Array.isArray(x) ? x : [x, x])).map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const input = (name, label, value = '', more = '') => `<label>${label}<input name="${name}" autocomplete="off" value="${esc(value)}" ${more}></label>`;
  const form = (op, title, body, ok) => `<form class="cal-form" data-op="${op}"><h3>${esc(title)}</h3>${body}<p class="error"></p><menu><i class="hr-gap"></i>${btn('ship-back', '取消')}<button class="button primary">${ok}</button></menu></form>`;
  const twice = (b, t) => { if (b.dataset.armed) return true; b.dataset.armed = '1'; b.textContent = t; return false; };

  // ---- 上传
  const steam = {};   // 目标 → Steam 上的构建；一分钟内不重取
  const upload = {
    name: '上传', load: run => run('upload', {}), count: () => null, empty: '还没有能上传的游戏，点「加一个」',
    rows: (d, side) => d.targets.map(t => { const busy = d.job.busy && d.job.id === t.id; return row(side.id === t.id, t.id, `${t.name} ${t.editionName}`, [t.store, t.last && `上次传 ${t.last.version}`].filter(Boolean).join(' · '), busy ? '在传' : !t.here ? '这台没有' : t.last?.version === t.version ? '传过了' : t.version ? `现在 ${t.version}` : '', busy ? 'ok' : ''); }),
    foot: () => btn('up-add', '加一个'),
    home: d => (d.targets[0] ? { kind: 'target', id: d.targets[0].id } : { kind: 'none' }),
    side: {
      none: () => ({ html: '<p class="muted rel-pick">加上游戏文件夹和平台编号，就能从这里导出、上传</p>' }),
      target(d, side, api) {
        const t = d.targets.find(x => x.id === side.id); if (!t) return upload.side.none();
        const j = d.job.id === t.id ? d.job : {}, s = steam[t.id];
        if (t.store === 'Steam' && d.key && (!s || Date.now() - s.at > 60e3)) { steam[t.id] = { ...s, at: Date.now() }; api.run('builds', { id: t.id }).then(r => { steam[t.id] = { at: Date.now(), ...r }; api.redraw(); }, e => { steam[t.id] = { at: Date.now(), error: e.message, builds: [] }; api.redraw(); }); }
        const head = `<h3>${esc(`${t.name} ${t.editionName}`)}</h3>${facts([['现在', t.here ? t.version || '读不到版本号' : '这台电脑没有游戏文件夹', !t.here || !t.version], t.last && ['上次传', `${t.last.version}，${when(t.last.at)}，编号 ${t.last.build}`], t.store === 'Steam' ? ['传到', `App ${t.appId}`] : ['传到', `${t.target}:${t.channel}`], j.busy && ['在传', j.step], !j.busy && j.error && ['结果', j.error, 1], !j.busy && j.done && ['结果', j.done], d.waiting && t.store === 'Steam' && ['窗口', '传完会自己记到这里']])}`;
        const rows = (s?.builds || []).map(b => row(false, `live:${b.id}`, `${b.id}${b.about ? `　${b.about}` : ''}`, b.at ? when(b.at) : '', b.on.length ? `${b.on.join('、')} 上线中` : '', b.on.length ? 'ok' : ''));
        const list = t.store !== 'Steam' ? '<i class="hr-gap"></i>' : '<h3 class="up-h">Steam 上的构建</h3><div class="cal-list"></div>';
        return { html: `${head}${list}<footer>${j.busy ? btn('up-stop', '停下') : btn('up-go', '导出并上传', 'button primary', t.here && t.version && !d.job.busy ? '' : ' disabled')}${btn('up-login', '登录')}${btn('up-edit', '改', 'link-quiet')}${t.store === 'Steam' ? api.pager('side') : ''}</footer>`, rows: t.store === 'Steam' ? rows : null, empty: !d.key ? '这台电脑没有 Steam 发行商 key，看不了构建' : esc(s?.error || (s?.builds ? '还没传过' : '在问 Steam…')) };
      },
      live(d, side) {   // 设为上线：玩家马上会更新到，所以单独一页，还要再点一次
        const t = d.targets.find(x => x.id === side.id), s = steam[side.id], b = s?.builds?.find(x => x.id === side.build); if (!t || !b) return upload.side.none();
        const names = s.branches.map(x => x.name); if (!names.includes('public')) names.unshift('public');
        return { html: `<form class="cal-form" data-op="live"><h3>把 ${esc(b.id)} 设为上线</h3>${facts([['游戏', `${t.name} ${t.editionName}`], ['构建', b.about || b.id], b.on.length && ['现在', `${b.on.join('、')} 上线中`]])}<label>哪个分支<select name="branch">${opts(names.map(n => [n, n === 'public' ? 'public（所有玩家）' : n]), names.find(n => n !== 'public' && !b.on.includes(n)) || 'public')}</select></label><p class="error"></p><menu><i class="hr-gap"></i>${btn('ship-back', '取消')}<button class="button primary">设为上线</button></menu></form>` };
      },
      edit(d, side) {
        const t = d.targets.find(x => x.id === side.id), store = side.store || t?.store || 'Steam', apps = d.apps.map(a => [a.id, a.name]);
        const same = t || d.targets.find(x => x.app === apps[0]?.[0]) || {};
        return { html: form('up-save', t ? `改 ${t.name} ${t.editionName}` : '加一个上传', `${t ? `<input type="hidden" name="app" value="${esc(t.app)}"><input type="hidden" name="edition" value="${t.edition}"><input type="hidden" name="store" value="${t.store}">`
          : `<div class="cal-two"><label>游戏<select name="app">${opts([...apps, ['', '别的游戏']], side.app ?? apps[0]?.[0] ?? '')}</select></label>${input('name', '新游戏叫什么')}</div><div class="cal-two"><label>版本<select name="edition">${opts([['full', '正式版'], ['demo', '试玩版']], 'full')}</select></label><label>平台<select name="store">${opts(['Steam', 'itch.io'], store)}</select></label></div>`}
          <label>游戏文件夹<span class="box-dir"><input name="dir" readonly value="${esc(same.dir || '')}">${btn('up-dir', '选')}</span></label><div class="cal-two">${input('exe', '主程序', same.exe)}${input('exportScript', '导出脚本', same.exportScript, 'placeholder="Tools/dev.ps1"')}</div>
          ${store === 'Steam' ? `<div class="cal-two">${input('appId', 'App 编号', t?.appId, 'inputmode="numeric"')}${input('depotId', 'depot 编号', t?.depotId, 'inputmode="numeric"')}</div>${input('content', '导出到哪个文件夹', t?.content, 'placeholder="build/full"')}<div class="cal-two">${input('account', '上传用的账号', d.account)}${input('publishSteamId', '发布账号 SteamID', d.publishSteamId, 'placeholder="17 位，设 public 才要"')}</div>`
          : `<div class="cal-two">${input('target', 'itch 项目', t?.target, 'placeholder="用户名/项目名"')}${input('channel', '频道', t?.channel, 'placeholder="windows"')}</div>`}`, '存') };
      },
    },
    async act(act, b, { d, side, go, run, load }) {
      if (act === 'ship-open') { const id = b.dataset.id; return id.startsWith('live:') ? go({ kind: 'live', id: side.id, build: id.slice(5) }) : go({ kind: 'target', id }); }
      if (act === 'ship-back') return go(side.id ? { kind: 'target', id: side.id } : upload.home(d));
      if (act === 'up-add') return go({ kind: 'edit' });
      if (act === 'up-edit') return go({ kind: 'edit', id: side.id });
      if (act === 'up-dir') { const p = await run('folder', {}); if (p) b.parentNode.querySelector('input').value = p; return; }
      if (act === 'up-stop') return run('upload-stop', {});
      const t = d.targets.find(x => x.id === side.id);
      if (act === 'up-go' && !twice(b, `再点一次，传 ${t.version}`)) return;
      if (act === 'up-go' || act === 'up-login') { b.disabled = true; await run(act === 'up-go' ? 'upload-go' : 'upload-login', { id: t.id }); toast(t.store === 'Steam' ? '开了一个窗口，要输密码或令牌就在那里输' : act === 'up-go' ? '开始导出了' : '去浏览器里点授权'); return load(); }
    },
    async submit(op, v, f, { side, go, run, load }) {
      if (op === 'live') {
        const ok = f.querySelector('menu .primary');
        if (ok.dataset.armed !== v.branch) { ok.dataset.armed = v.branch; ok.textContent = `再点一次，上到 ${v.branch}`; return; }
        const r = await run('live', { id: side.id, build: side.build, branch: v.branch, confirm: `${side.build}/${v.branch}` });
        toast(r.text); delete steam[side.id]; return go({ kind: 'target', id: side.id });
      }
      const id = await run('upload-save', v); await load(); go({ kind: 'target', id }); toast('存好了');
    },
    change(e, { side, go }) { if (e.target.name === 'store') go({ ...side, store: e.target.value, app: e.target.form.app.value }); },
  };

  // ---- 反馈
  const fid = r => `${r.app}|${r.id}`;
  const feedback = {
    name: '反馈', load: run => run('feedback', {}), count: d => d.list.filter(r => r.status === '新').length, empty: '还没有玩家反馈',
    rows: (d, side) => d.list.map(r => row(side.id === fid(r), fid(r), r.message.trim().split('\n')[0] || '没写内容', [d.names[r.app], r.version, when(r.receivedAt)].filter(Boolean).join(' · '), r.status === '已转待办' ? '开了事' : r.status, r.status === '新' ? 'ok' : 'old')),
    foot: d => `${btn('fb-pull', d.busy ? '在拉…' : '拉取', 'button subtle', d.busy ? ' disabled' : '')}${btn('fb-set', '设置', 'link-quiet')}${d.last ? `<span class="${d.last.ok ? 'muted' : 'bad'} fb-last" title="${esc(d.last.text)}">${esc(d.last.ok ? `${when(d.last.at)} 拉过` : d.last.text)}</span>` : ''}`,
    home: d => { const r = d.list.find(x => x.status === '新'); return r ? { kind: 'one', id: fid(r) } : { kind: 'none' }; },
    side: {
      none: () => ({ html: '<p class="muted rel-pick">点左边一条看玩家说了什么</p>' }),
      one(d, side, api) {
        const r = d.list.find(x => fid(x) === side.id); if (!r) return feedback.side.none();
        const size = n => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
        return { html: `${facts([['版本', `${r.version || '不知道'}，${when(r.receivedAt)}`], r.contact && ['联系', r.contact]])}<div class="rel-long"><p>${esc(r.message.trim())}</p>${r.info.trim() ? `<p class="muted">${esc(r.info.trim())}</p>` : ''}</div>
          ${r.files.length ? `<div class="fb-files">${r.files.slice(0, 6).map(f => btn('fb-file', `${esc(f.name)}　${size(f.bytes)}`, 'link-quiet', ` data-n="${esc(f.name)}"`)).join('')}</div>` : ''}
          <footer>${r.taskId ? (r.taskId.startsWith('mass:') ? btn('fb-work', '看这件事') : '<span class="muted">在工作台开过待办</span>') : `${btn('fb-task', '开成一件事', 'button primary')}${r.status === '忽略' ? btn('fb-new', '改回新的') : btn('fb-skip', '忽略')}`}${api.pager('side')}</footer>`, long: true };
      },
      set: d => ({ html: form('fb-save', '反馈从哪拉', `<label>游戏<select name="app">${opts(d.apps.map(a => [a.id, a.name]), d.apps[0]?.id)}</select></label>${input('url', '中转地址', d.apps[0]?.url, 'placeholder="https://…"')}${input('key', '密钥', '', `type="password" placeholder="${d.apps[0]?.keySet ? '填过了，要换才填' : ''}"`)}<p class="muted">反馈只留在这台电脑上，不会同步。</p>`, '存') }),
    },
    async act(act, b, { d, side, go, run, load }) {
      const r = d.list.find(x => fid(x) === side.id), a = r && { app: r.app, id: r.id };
      if (act === 'ship-open') return go({ kind: 'one', id: b.dataset.id });
      if (act === 'ship-back') return go(feedback.home(d));
      if (act === 'fb-set') return go({ kind: 'set' });
      if (act === 'fb-pull') { b.disabled = true; b.textContent = '在拉…'; const l = await run('feedback-pull', {}); toast(l.text || (l.count ? `拉到 ${l.count} 条` : '没有新的')); return load(); }
      if (act === 'fb-file') return run('feedback-file', { ...a, name: b.dataset.n });
      if (act === 'fb-work') { const [p, w] = r.taskId.slice(5).split('/'); return openProject(p, w); }
      if (act === 'fb-task') { b.disabled = true; const w = await run('feedback-task', a); toast(`在「${w.room}」开了一件事，点进去派给谁`); return load(); }
      if (act === 'fb-skip' || act === 'fb-new') { await run('feedback-status', { ...a, status: act === 'fb-skip' ? '忽略' : '新' }); const n = await load(); return go(act === 'fb-skip' ? feedback.home(n) : side); }
    },
    async submit(op, v, f, { go, run, load }) { await run('feedback-save', v); await load(); go({ kind: 'none' }); toast('存好了'); },
    change(e, { d }) { if (e.target.name !== 'app') return; const a = d.apps.find(x => x.id === e.target.value), f = e.target.form; f.url.value = a.url; f.key.placeholder = a.keySet ? '填过了，要换才填' : ''; },
  };

  // ---- 翻译
  let game = '';
  const texts = {
    name: '翻译', load: run => run('texts', { app: game }).then(d => { game = d.app; return d; }), count: d => d.items.length, empty: '没有等着看的译文',
    head: d => (d.games.length > 1 ? `<select id="ship-game" aria-label="游戏">${opts(d.games, d.app)}</select>` : ''),
    rows: (d, side) => d.items.map(i => { const bad = Object.keys(i.errors).length; return row(side.id === i.key, i.key, i.source, i.key, i.stale ? '中文又改了' : bad ? `${bad} 种要改` : `${Object.keys(i.texts).length} 种`, i.stale || bad ? 'bad' : ''); }),
    foot: d => (d.job.busy ? `${btn('tx-stop', '停下')}<span class="muted">翻了 ${d.job.done} / ${d.job.total}</span>` : `${btn('tx-run', d.texts ? `翻译 ${d.texts} 条` : '都翻好了', `button ${d.items.length ? 'subtle' : 'primary'}`, d.texts ? '' : ' disabled')}${d.items.length ? btn('tx-all', '都写进游戏', 'button primary') : ''}`),
    home: d => (d.items[0] ? { kind: 'one', id: d.items[0].key } : { kind: 'none' }),
    side: {
      none: d => ({ html: `<p class="muted rel-pick">${esc(d.job.text || (!d.games.length ? '在「上传」里加上游戏，就能翻它的文字' : !d.found ? '这台电脑上没找到这个游戏的语言文件' : d.texts ? `有 ${d.keys} 条中文是新的或改过的，要翻成 ${d.locales.length} 种语言` : `${d.locales.length} 种语言都是最新的`))}</p>` }),
      one(d, side, api) {
        const i = d.items.find(x => x.key === side.id); if (!i) return texts.side.none(d);
        const rows = d.locales.filter(([l]) => l in i.texts || i.errors[l]).map(([l, n]) => `<button type="button" class="cal-row rel-row" data-act="tx-edit" data-l="${esc(l)}"><span class="cal-dot"></span><span class="cal-t"><b title="${esc(i.texts[l] || '')}">${esc(i.texts[l] || '没翻出来')}</b><small>${esc(n)}</small></span><span class="rel-n" data-u="${i.errors[l] ? 'bad' : ''}">${esc(i.errors[l] || '')}</span></button>`);
        return { html: `<h3 class="tx-zh" title="${esc(i.source)}">${esc(i.source)}</h3>${i.oldSource ? facts([['原来是', i.oldSource]]) : ''}<div class="cal-list"></div><footer>${btn('tx-ok', '写进游戏', 'button primary', i.stale || Object.keys(i.errors).length || d.job.busy ? ' disabled' : '')}${btn('tx-drop', '扔掉重翻', 'link-quiet')}${api.pager('side')}</footer>`, rows, empty: '还没翻出来' };
      },
      edit(d, side) {
        const i = d.items.find(x => x.key === side.id), l = side.locale, n = d.locales.find(x => x[0] === l)?.[1]; if (!i) return texts.side.none(d);
        return { html: form('tx-save', n, `<p class="tx-zh">${esc(i.source)}</p>${i.old[l] ? `<p class="muted tx-zh">原来的译文：${esc(i.old[l])}</p>` : ''}<label class="cal-note">译文<textarea name="text">${esc(i.texts[l] || '')}</textarea></label>${i.errors[l] ? `<p class="bad">${esc(i.errors[l])}</p>` : ''}`, '存') };
      },
    },
    async act(act, b, { d, side, go, run, load }) {
      if (act === 'ship-open') return go({ kind: 'one', id: b.dataset.id });
      if (act === 'ship-back') return go({ kind: 'one', id: side.id });
      if (act === 'tx-edit') return go({ kind: 'edit', id: side.id, locale: b.dataset.l });
      if (act === 'tx-stop') return run('texts-stop', {});
      if (act === 'tx-run') { b.disabled = true; await run('texts-run', { app: d.app }); return load(); }
      if (act === 'tx-all' && !twice(b, '再点一次写进去')) return;
      if (act === 'tx-ok' || act === 'tx-all') { const r = await run('texts-ok', { app: d.app, ...(act === 'tx-ok' ? { keys: [side.id] } : {}) }); toast(`写进游戏 ${r.texts} 条${r.kept ? `，${r.kept} 条有问题没写` : ''}`); }
      if (act === 'tx-drop') await run('texts-drop', { app: d.app, keys: [side.id] });
      if (['tx-ok', 'tx-all', 'tx-drop'].includes(act)) { const n = await load(); return go(texts.home(n)); }
    },
    async submit(op, v, f, { d, side, go, run, load }) { const no = await run('texts-edit', { app: d.app, key: side.id, locale: side.locale, text: v.text }); await load(); go({ kind: 'one', id: side.id }); toast(no ? `存了，但是${no}` : '存好了'); },
    pick(v) { game = v; },
  };

  // ---- 更新日志：左边是还没发的和发过的每一版，右边是这一版的每一行
  let logGame = '', logOpen = '';
  const lang = (d, l) => (l === 'zh-CN' ? '中文' : d.locales.find(x => x[0] === l)?.[1] || l), langs = d => [['zh-CN', '中文'], ...d.locales];
  const lineRow = (act, n, l, right = '', bad = false) => `<button type="button" class="cal-row rel-row" data-act="${act}" data-n="${n}"><span class="cal-dot"></span><span class="cal-t log-t"><b title="${esc(l.texts['zh-CN'])}">${esc(l.texts['zh-CN'])}</b></span><span class="rel-n">${right ? `<em${bad ? ' class="bad"' : ''}>${esc(right)}</em>　` : ''}${esc(l.kind)}</span></button>`;
  const log = {
    name: '更新日志', load: run => run('changelog', { app: logGame, version: logOpen }).then(d => { logGame = d.app; return d; }), count: d => d.games.reduce((n, g) => n + g[2], 0), empty: '还没有游戏，先在「上传」里加上',
    rows: (d, side) => (!d.app ? [] : [
      row(!side.id, 'draft', '还没发的', [`${d.draft.lines.length} 行`, d.draft.internal && `${d.draft.internal} 条内部`].filter(Boolean).join(' · '), d.draft.missing.length ? `${d.draft.missing.length} 条没写好` : d.next ? `下一版 ${d.next}` : '', d.draft.missing.length ? 'bad' : ''),
      ...d.releases.map((r, i) => row(side.id === r.id, `v:${r.id}`, r.id, `${r.date} · ${r.lines} 行`, d.job.busy && d.job.version === r.id ? `翻了 ${d.job.done} / ${d.job.total}` : r.lack ? `缺 ${r.lack} 条译文` : r.sent ? '传过了' : '还没传', d.job.busy && d.job.version === r.id ? 'ok' : r.lack && !i ? 'bad' : ''))]),   // 旧版本缺译文不标红：早就发出去了
    foot: d => (d.games.length > 1 ? `<select id="ship-game" aria-label="游戏">${opts(d.games.map(([id, n, k]) => [id, k ? `${n}　${k}` : n]), d.app)}</select>` : ''),
    home: d => (d.app ? { kind: 'draft' } : { kind: 'none' }),
    side: {
      none: () => ({ html: '<p class="muted rel-pick">在「上传」里加上游戏，做完的待办就会进这里</p>' }),
      draft(d, side, api) {
        const { lines, missing, internal } = d.draft, can = !missing.length && (lines.length || internal || (d.version && d.version === d.next));
        const rows = [...missing.map((m, i) => `<button type="button" class="cal-row rel-row" data-act="log-miss" data-n="${i}"><span class="cal-dot"></span><span class="cal-t"><b title="${esc(m.title)}">${esc(m.title)}</b><small>${esc([m.group, m.doneAt && `${when(m.doneAt)} 做完`].filter(Boolean).join(' · '))}</small></span><span class="rel-n" data-u="bad">${m.kind ? '没写玩家说明' : '没分类型'}</span></button>`), ...lines.map((l, i) => lineRow('log-note', i, l, l.tasks.length > 1 ? `${l.tasks.length} 条合并` : ''))];
        return { html: `<h3>还没发的</h3>${d.version ? facts([['现在', d.version]]) : ''}<div class="cal-list"></div><footer>${btn('log-pub', `发版${d.next ? ` ${d.next}` : ''}`, 'button primary', can ? '' : ' disabled')}${api.pager('side')}</footer>`, rows, empty: internal ? `只有 ${internal} 条内部的，不进日志` : '没有做完还没发的' };
      },
      label(d, side) {   // 一条待办，或者说明一样的几条：分类型、写玩家说明
        const x = side.item;
        return { html: form('log-label', x.title, `<label>类型<select name="kind">${opts([...(x.kind ? [] : [['', '选一个']]), ...d.kinds, ['内部', '内部（不进日志）']], x.kind)}</select></label><label class="cal-note">给玩家看的一句话<textarea name="note" maxlength="500">${esc(x.note || '')}</textarea></label>`, '存') };
      },
      pub: d => ({ html: form('log-pub', '发版', `${input('version', '版本号', d.next)}${facts([['写进日志', `${d.draft.lines.length} 行`], d.draft.internal && ['内部的', `${d.draft.internal} 条，不进日志`]])}`, '发版') }),
      one(d, side, api) {
        const r = d.open; if (!r || r.id !== side.id) return { html: '' };
        const lack = l => d.locales.filter(([k]) => !l.texts[k]).length, all = r.lines.reduce((n, l) => n + lack(l), 0), mine = d.job.busy && d.job.version === r.id;
        const rows = d.kinds.flatMap(k => r.lines.map((l, i) => [l, i]).filter(([l]) => l.kind === k)).map(([l, i]) => lineRow('log-line', i, l, lack(l) ? `缺 ${lack(l)} 种` : '', r.last));
        const sent = r.builds.map(b => `${b.store} ${b.edition} ${b.build}`).join('，');
        return { html: `<h3>${esc(r.id)}</h3>${facts([['发版', r.date], ['传过', sent || '还没传'], !d.job.busy && d.job.version === r.id && d.job.text && ['翻译', d.job.text, /没成/.test(d.job.text)]])}<div class="cal-list"></div><footer>${mine ? `${btn('log-stop', '停下')}<span class="muted">翻了 ${d.job.done} / ${d.job.total}</span>` : all ? btn('log-run', `翻译 ${all} 条`, `button ${r.last ? 'primary' : 'subtle'}`, d.job.busy ? ' disabled' : '') : ''}${r.lines.length ? btn('log-post', '公告', `button ${(all && r.last) || mine ? 'subtle' : 'primary'}`) : ''}${btn('log-add', '加一行', 'link-quiet')}${r.last && !r.builds.length && !mine ? btn('log-undo', '撤回', 'link-quiet') : ''}${api.pager('side')}</footer>`, rows, empty: '这一版没有写给玩家的' };
      },
      line(d, side) {
        const l = side.n < 0 ? { kind: '修复', texts: {} } : d.open?.lines[side.n]; if (!l) return { html: '' };
        const loc = side.locale || 'zh-CN', zh = loc === 'zh-CN';
        return { html: form('log-line', side.n < 0 ? '加一行' : `改 ${side.id} 的一行`, `<div class="cal-two"><label>类型<select name="kind">${opts(d.kinds, side.kindNow || l.kind)}</select></label>${side.n < 0 ? '' : `<label>语言<select name="locale">${opts(langs(d).map(([k, n]) => [k, l.texts[k] ? n : `${n}（缺）`]), loc)}</select></label>`}</div>${zh ? '' : `<p class="tx-zh">${esc(l.texts['zh-CN'])}</p>`}<label class="cal-note">${zh ? '给玩家看的一句话' : '译文'}<textarea name="text" maxlength="500">${esc(l.texts[loc] || '')}</textarea></label>${side.n < 0 ? '' : `<p>${btn('log-drop', '删掉这一行', 'link-quiet')}</p>`}`, '存') };
      },
      post(d, side, api) {
        const p = side.post; if (!p) return { html: '' };
        return { html: `<label class="log-lang">语言<select name="locale">${opts(langs(d), side.locale)}</select></label><h3 class="tx-zh">${esc(p.title)}</h3><div class="rel-long"><p>${esc(p.body)}</p></div>${p.missing ? `<p class="bad">缺 ${p.missing} 行译文，先用别的语言顶着</p>` : ''}<footer>${btn('log-copy', '复制正文', 'button primary')}${btn('log-title', '复制标题')}${btn('ship-back', '返回', 'link-quiet')}${api.pager('side')}</footer>`, long: true };
      },
    },
    async act(act, b, { d, side, go, run, load }) {
      const id = side.id, open = async v => { logOpen = v; await load(); go({ kind: 'one', id: v }); }, post = async locale => go({ kind: 'post', id, locale, post: await run('log-post', { app: d.app, version: id, locale }) });
      if (act === 'ship-open') return b.dataset.id === 'draft' ? go({ kind: 'draft' }) : open(b.dataset.id.slice(2));
      if (act === 'ship-back') return go(id ? { kind: 'one', id } : { kind: 'draft' });
      if (act === 'log-miss') { const m = d.draft.missing[+b.dataset.n]; return go({ kind: 'label', item: { ids: [m.id], title: m.title, kind: m.kind } }); }
      if (act === 'log-note') { const l = d.draft.lines[+b.dataset.n]; return go({ kind: 'label', item: { ids: l.tasks, title: l.tasks.length > 1 ? `${l.tasks.length} 条合并的一行` : '改这一行', kind: l.kind, note: l.texts['zh-CN'] } }); }
      if (act === 'log-pub') return go({ kind: 'pub' });
      if (act === 'log-line') return go({ kind: 'line', id, n: +b.dataset.n });
      if (act === 'log-add') return go({ kind: 'line', id, n: -1 });
      if (act === 'log-post') return post('zh-CN');
      if (act === 'log-copy' || act === 'log-title') { await navigator.clipboard.writeText(act === 'log-copy' ? side.post.body : side.post.title); return toast('复制了'); }
      if (act === 'log-stop') return run('log-stop', {});
      if (act === 'log-run') { b.disabled = true; await run('log-run', { app: d.app, version: id }); return load(); }
      if (act === 'log-drop') { if (!twice(b, '再点一次删掉')) return; await run('log-set', { app: d.app, version: id, n: side.n, drop: true, from: d.open.lines[side.n].texts['zh-CN'] }); await load(); return go({ kind: 'one', id }); }
      if (act === 'log-undo') { if (!twice(b, '再点一次撤回')) return; await run('log-undo', { app: d.app, version: id }); logOpen = ''; await load(); toast(`${id} 撤回了`); return go({ kind: 'draft' }); }
    },
    async submit(op, v, f, { d, side, go, run, load }) {
      if (op === 'log-label') { if (!v.kind) throw new Error('选一个类型'); if (v.kind !== '内部' && !v.note.trim()) throw new Error('给玩家写一句话'); await run('log-label', { ids: side.item.ids, kind: v.kind, note: v.note }); await load(); return go({ kind: 'draft' }); }
      if (op === 'log-pub') { const id = await run('log-release', { app: d.app, version: v.version }); logOpen = id; await load(); toast(`${id} 发好了`); return go({ kind: 'one', id }); }
      const loc = v.locale || 'zh-CN';
      await run('log-set', { app: d.app, version: side.id, n: side.n, kind: v.kind, text: v.text, locale: loc, ...(side.n < 0 ? {} : { from: d.open.lines[side.n].texts['zh-CN'] }) });
      await load(); go({ kind: 'one', id: side.id }); toast('存好了');
    },
    async change(e, { d, side, go, run }) {
      if (e.target.name !== 'locale') return;
      if (side.kind === 'line') { const f = e.target.form; if (f.text.value !== f.text.defaultValue) { e.target.value = side.locale || 'zh-CN'; return toast('这一种改过了，先存再换'); } return go({ ...side, locale: e.target.value, kindNow: f.kind.value }); }
      const locale = e.target.value; try { go({ ...side, locale, post: await run('log-post', { app: d.app, version: side.id, locale }) }); } catch (x) { toast(x.message); }
    },
    pick(v) { logGame = v; logOpen = ''; },
  };
  // ---- Steam 上的数：左边一个 App 一行，右边一天一行
  const usd = n => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`, some = (v, f = x => x) => (v === null ? '' : f(v));
  const cells = (l, cls) => `<div class="${cls}">${l.map(x => `<span>${esc(String(x))}</span>`).join('')}</div>`;
  const steamNums = {
    name: 'Steam', load: run => run('steam', {}), count: () => null, empty: '还没有上了 Steam 的游戏，先在「上传」里加上',
    rows: (d, side) => d.apps.map(a => row(side.id === a.id, a.id, `${a.game} ${a.edition}`, a.days.length ? [a.recent.units && `30 天卖出 ${a.recent.units} 份`, a.recent.adds && `愿望单 +${a.recent.adds}`].filter(Boolean).join(' · ') : '还没有数', a.now ? `在线 ${a.now.n}` : '')),
    foot: d => (d.here ? `${btn('st-run', d.busy ? '在取…' : '现在取', 'button subtle', d.busy ? ' disabled' : '')}${d.failed.length ? `<span class="bad fb-last" title="${esc(d.failed.join('\n'))}">${esc(d.failed[0])}</span>` : d.at.players ? `<span class="muted fb-last">${when(d.at.players)} 取的</span>` : ''}` : ''),
    home: d => (d.apps[0] ? { kind: 'one', id: d.apps[0].id } : { kind: 'none' }),
    side: {
      none: () => ({ html: '' }),
      one(d, side, api) {
        const a = d.apps.find(x => x.id === side.id); if (!a) return steamNums.side.none();
        const list = l => l.map(([n, v]) => `${n} ${v}`).join('、');
        return { html: `<h3>${esc(`${a.game} ${a.edition}`)}</h3>${facts([a.sold.units && ['一共', `卖出 ${a.sold.units} 份，净收入 ${usd(a.sold.net)}，退款 ${a.sold.returns} 份`], a.reviews && ['评测', `${a.reviews.total} 条，好评 ${Math.round(a.reviews.up / a.reviews.total * 100)}%`], a.from.sold.length && ['卖到', list(a.from.sold)], a.from.wish.length && ['愿望单', list(a.from.wish)], !d.key && ['销量', '另一台电脑取的']])}
          ${a.days.length ? cells(['日期', '在线', '卖出', '净收入', '愿望单', '新评测'], 'st-r st-h') : ''}<div class="cal-list"></div><footer>${a.bad.length ? btn('st-bad', `差评 ${a.bad.length}`) : ''}${api.pager('side')}</footer>`, empty: '还没有数',
          rows: a.days.map(x => cells([x.day.slice(5), some(x.peak), some(x.units), some(x.net, usd), some(x.adds, n => `+${n}`), x.reviews ? `${x.reviews}（好评 ${x.up}）` : ''], 'cal-row st-r')) };
      },
      bad(d, side, api) {
        const a = d.apps.find(x => x.id === side.id); if (!a) return steamNums.side.none();
        return { html: `<h3>差评</h3><div class="cal-list"></div><footer>${btn('ship-back', '‹ 返回', 'link-quiet')}${api.pager('side')}</footer>`, empty: '没有差评', rows: a.bad.map(b => row(false, `bad:${b.id}`, b.text || '没写字', [when(b.at), `玩了 ${Math.round(b.minutes / 6) / 10} 小时`].join(' · '))) };
      },
      said(d, side, api) {
        const b = d.apps.find(x => x.id === side.id)?.bad.find(x => x.id === side.bad); if (!b) return steamNums.side.none();
        return { html: `${facts([['哪天', when(b.at)], ['玩了', `${Math.round(b.minutes / 6) / 10} 小时`]])}<div class="rel-long"><p>${esc(b.text)}</p></div><footer>${btn('st-bad', '‹ 返回', 'link-quiet')}<a href="${esc(b.url)}">在 Steam 上看</a>${api.pager('side')}</footer>`, long: true };
      },
    },
    async act(act, b, { side, go, run, load }) {
      if (act === 'ship-open') { const id = b.dataset.id; return id.startsWith('bad:') ? go({ kind: 'said', id: side.id, bad: id.slice(4) }) : go({ kind: 'one', id }); }
      if (act === 'ship-back') return go({ kind: 'one', id: side.id });
      if (act === 'st-bad') return go({ kind: 'bad', id: side.id });
      if (act === 'st-run') { b.disabled = true; await run('steam-run', {}); return load(); }
    },
  };
  return { upload, feedback, texts, log, steam: steamNums };
})();
