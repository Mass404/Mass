// 代码仓库页：从程序室左下角进。左边几个仓库，右边选中的那个：改了哪些、提交、推送、拉取。数据在 repos.js。
(() => {
  const page = $('#git'), run = (op, a) => call(window.mass.repos(op, a));
  let list = null, at = '', pageNo = { main: 0, side: 0 }, off = new Set(), draft = {}, clash = {}, busy = '', armed = '';
  const cur = () => list.find(r => r.path === at) || null;
  const pager = w => `<i class="hr-gap"></i><span class="cal-pager" hidden><button type="button" class="cal-turn" data-pg="-1" data-w="${w}" aria-label="上一页">‹</button><span></span><button type="button" class="cal-turn" data-pg="1" data-w="${w}" aria-label="下一页">›</button></span>`;
  function fill(box, rows, w, empty) {
    const el = box.querySelector('.cal-list'), pg = box.querySelector('.cal-pager');
    el.innerHTML = rows.length ? rows[0] : `<p class="muted">${empty}</p>`; pg.hidden = true;
    if (!rows.length) return;
    const per = Math.max(1, Math.floor(el.clientHeight / (el.firstElementChild.offsetHeight || 1))), pages = Math.ceil(rows.length / per), i = pageNo[w] = Math.min(pageNo[w], pages - 1);
    el.innerHTML = rows.slice(i * per, i * per + per).join('');
    if (pages > 1) { pg.hidden = false; pg.children[1].textContent = `${i + 1} / ${pages}`; pg.firstElementChild.disabled = !i; pg.lastElementChild.disabled = i === pages - 1; }
  }
  const state = r => (r.shipping?.on ? '在发版' : r.error ? '<em class="bad">读不出来</em>' : clash[r.path] ? '<em class="bad">两边都改了</em>' : r.fail ? '<em class="bad">自动提交没成</em>' : [r.count ? `${r.count} 个没提交` : '', r.behind ? `${r.behind} 个没拉` : '', r.ahead && r.remote ? (r.upstream ? `${r.ahead} 个没推` : '还没推过') : ''].filter(Boolean).join(' · ') || (r.remote ? '都推了' : '只在这台'));
  const row = r => `<button type="button" class="cal-row rel-row${r.path === at ? ' on' : ''}" data-act="pick" data-p="${esc(r.path)}"><span class="cal-dot"></span><span class="cal-t"><b>${esc(r.name)}</b><small>${esc(r.error || [r.lastAt ? when(r.lastAt) : '', r.lastTitle || '还没有提交'].filter(Boolean).join(' '))}</small></span><span class="rel-n">${state(r)}</span></button>`;
  const bad = r => r.error || r.blocked || r.shipping?.fail || r.fail || '';
  const need = r => (r.error || clash[r.path] || r.fail ? 2 : r.count || r.behind || r.ahead && r.remote ? 1 : 0);
  function drawMain() { fill(page.querySelector('.cal-main'), [...list].sort((a, b) => need(b) - need(a) || String(b.lastAt).localeCompare(String(a.lastAt))).map(row), 'main', '还没加仓库。点「加仓库」选文件夹，选装着好几个项目的文件夹会一起加进来'); }
  function drawSide() {
    const box = page.querySelector('.cal-side'), r = cur(), dis = busy ? ' disabled' : '';
    if (!r) { box.innerHTML = '<p class="muted rel-pick">点左边一个仓库看改动</p>'; return; }
    const both = clash[r.path], held = r.held || [], secret = held.filter(f => f.why === '像密钥').length;
    box.innerHTML = `<h3>${esc(r.name)}<button type="button" class="link-quiet git-drop" data-act="drop" title="只从名单里拿掉，文件夹不动">${armed === r.path ? '再点一次移出' : '移出'}</button></h3><div class="rel-facts"><p class="muted" title="${esc(r.path)}">${esc([r.branch, r.remote ? r.remote.replace(/^https?:\/\/|\.git$/g, '') : '没有远程仓库'].filter(Boolean).join(' · '))}</p>
      ${bad(r) ? `<p class="error rel-memo" title="${esc(bad(r))}">${esc(bad(r))}</p>` : ''}</div>
      ${both ? `<p class="rel-memo git-both" title="${esc(both.join('\n'))}">两边都改了：${esc(both.slice(0, 3).join('、'))}${both.length > 3 ? ` 等 ${both.length} 个` : ''}</p><div class="git-side"><button type="button" class="button subtle" data-act="ours"${dis}>用这边的</button><button type="button" class="button subtle" data-act="theirs"${dis}>用那边的</button></div>` : ''}
      <div class="cal-list"></div><div class="git-under">${held.length ? `<span class="muted" title="${esc(held.slice(0, 20).map(f => `${f.path}（${f.why}${f.mb ? ` ${f.mb} MB` : ''}）`).join('\n'))}">不带：${[held.length - secret ? `${held.length - secret} 个大文件` : '', secret ? `${secret} 个像密钥的` : ''].filter(Boolean).join('、')}</span>` : ''}${pager('side')}</div>
      ${r.count && !r.error ? `<input class="git-msg" autocomplete="off" maxlength="200" aria-label="这次改了什么" placeholder="这次改了什么" value="${esc(draft[r.path] || '')}">` : ''}
      <label class="rel-check git-auto"><input type="checkbox" data-act="auto"${r.auto ? ' checked' : ''}> 放着 10 分钟不动就自动提交、推送</label>
      <footer>${busy ? `<span class="muted">${busy}</span>` : r.shipping?.on ? `<span class="muted">${esc(r.shipping.text)}</span><button type="button" class="button subtle" data-act="unship">停</button>` : `${r.ship && !r.count && !r.behind && !r.blocked && !r.error ? `<button type="button" class="button primary" data-act="ship" title="现在是 ${esc(r.ship)}">${armed === `ship:${r.path}` ? '再点一次就公开发' : '发版'}</button>` : ''}${r.count ? `<button type="button" class="button primary" data-act="commit"${r.blocked ? ' disabled' : ''}>提交</button>` : ''}${r.remote && (r.ahead || r.count) ? `<button type="button" class="button subtle" data-act="push"${r.blocked ? ' disabled' : ''}>${r.count ? '提交并推送' : '推送'}</button>` : ''}${r.upstream ? '<button type="button" class="link-quiet" data-act="pull">拉取</button>' : ''}`}</footer>`;
    fill(box, (r.groups || []).map(g => `<label class="cal-row rel-row"><input type="checkbox" data-g="${esc(g.name)}"${off.has(g.name) ? '' : ' checked'}><span class="cal-t"><b>${esc(g.name)}</b><small>${esc(g.sample.join('、'))}</small></span><span class="rel-n">${g.n} 个</span></label>`), 'side', r.error ? '' : '没有没提交的改动');
  }
  function draw() { if (!list || view !== 'git') return; drawMain(); if (!page.querySelector('.git-msg')?.matches(':focus')) drawSide(); }
  let loading = null;
  const load = () => (loading ??= run('list', {}).then(v => { list = v; for (const p of Object.keys(clash)) if (!v.find(r => r.path === p)?.behind) delete clash[p]; draw(); }).finally(() => { loading = null; }));
  async function work(text, fn) {
    if (busy) return;
    busy = text; drawSide();
    try { await fn(); } catch (e) { toast(e.message); } finally { busy = ''; }
    await load().catch(e => toast(e.message)); drawSide();
  }
  page.innerHTML = `<div class="cal-main"><header class="cal-head"><span>代码仓库</span></header><div class="cal-list"></div><footer><button type="button" class="button subtle" data-act="add">加仓库</button><button type="button" class="link-quiet" data-act="fetch">看看远程有没有新的</button>${pager('main')}</footer></div><aside class="cal-side"></aside>`;
  page.addEventListener('input', e => { if (e.target.matches('.git-msg')) draft[at] = e.target.value; });
  page.addEventListener('change', async e => {
    const g = e.target.dataset.g;
    if (g) { if (e.target.checked) off.delete(g); else off.add(g); return; }
    if (e.target.dataset.act === 'auto') { try { await run('auto', { path: at, on: e.target.checked }); cur().auto = e.target.checked; } catch (x) { toast(x.message); drawSide(); } }
  });
  page.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act, r = cur();
    if (b.dataset.pg) { pageNo[b.dataset.w] += +b.dataset.pg; return b.dataset.w === 'main' ? drawMain() : drawSide(); }
    if (act !== 'drop' && act !== 'ship') armed = '';
    if (act === 'pick') { at = b.dataset.p; pageNo.side = 0; off = new Set(); return draw(), drawSide(); }
    if (act === 'add') { try { const n = await run('add', {}); if (n) { await load(); toast(`加了 ${n} 个`); } else if (n === 0) toast('这里没有新的仓库'); } catch (x) { toast(x.message); } return; }
    if (act === 'fetch') return work('在看远程…', async () => { const bad = await run('fetch', {}); if (bad.length) toast(`${bad.join('、')} 没连上`); });
    if (act === 'commit' || act === 'push') return work(act === 'push' ? '在推送…' : '在提交…', async () => {
      if (r.count) { const only = r.groups.map(g => g.name).filter(n => !off.has(n)); if (!only.length) throw new Error('一个文件夹都没勾'); const n = await run('commit', { path: r.path, message: draft[r.path] || '', only }); delete draft[r.path]; off = new Set(); if (act === 'commit') toast(`提交了 ${n} 个文件`); }
      if (act === 'push') { await run('push', { path: r.path }); toast('推上去了'); }
    });
    // 发出去就公开了，点两次；做到哪由后台一步步报回来
    if (act === 'ship') { if (armed !== `ship:${r.path}`) { armed = `ship:${r.path}`; return drawSide(); } armed = ''; return work('准备发版…', () => run('ship', { path: r.path })); }
    if (act === 'unship') return work('在停…', () => run('unship', { path: r.path }));
    if (act === 'pull') return work('在拉取…', async () => { const v = await run('pull', { path: r.path }); if (v.clash) clash[r.path] = v.clash; else toast(v.behind ? `拉下来 ${v.behind} 个提交` : '已经是最新'); });
    if (act === 'ours' || act === 'theirs') return work('在合并…', async () => { await run('resolve', { path: r.path, side: act }); delete clash[r.path]; toast('合好了，还没推'); });
    if (act === 'drop') { if (armed !== r.path) { armed = r.path; return drawSide(); } armed = ''; try { await run('drop', { path: r.path }); at = ''; await load(); drawSide(); } catch (x) { toast(x.message); } }
  });
  window.mass.onEvent(e => { if (e?.type === 'repos' && view === 'git' && !busy) load().catch(() => {}); });
  setInterval(() => { if (view === 'git' && !document.hidden && !busy) load().catch(() => {}); }, 60000);
  new ResizeObserver(() => { if (view === 'git' && list) draw(); }).observe(page);
  window.MassGit = { open: async () => { showView('git'); pageNo = { main: 0, side: 0 }; if (list) draw(); else page.querySelector('.cal-main .cal-list').innerHTML = '<p class="muted">在读…</p>'; try { await load(); drawSide(); } catch (e) { toast(e.message); } } };
})();
