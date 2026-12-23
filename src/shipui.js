// 发行部的后三页：上传（Steam、itch.io）、反馈（玩家发来的）、翻译（游戏文字）。壳子在 releaseui.js，数据和规矩在 upload.js、feedback.js、translate.js。
// 每页一个对象：name 页名，count 页签上的数，load 取数据，rows 左边的行，foot 左边底下，home 右边默认看什么，side 右边各样，act 点按钮，submit 交表单。
window.MassShip = (() => {
  const when = v => { const d = new Date(v); return Number.isNaN(+d) ? '' : `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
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
  return { upload, feedback, texts };
})();
