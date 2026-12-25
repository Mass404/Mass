// Mass 界面：左边 bot 列表，右边和选中的 bot 对话。数据都在主进程（window.mass）。
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let bots = [];
let current = null;          // 选中的 bot 编号
let editing = null;
let allowDraft = [];          // 对话框里正在改的允许文件夹          // 编辑对话框里的 bot（null = 新建）
let brainGroupOpen = false;    // 收件箱里大脑待验收那一行展开了没有
let checkAsked = false;       // 点了版本号检查更新，等结果提示
let view = 'chat';            // chat | inbox | brain | project | settings
let panel = null;            // 对话右边：null | schedules | memory
let inbox = [];
let nowInfo = { open: [], done: [], loose: [], busy: {}, today: { input: 0, output: 0, cost: 0 }, intervene: { today: { count: 0, works: 0 }, week: { count: 0, works: 0, perWork: 0 } } };   // 「现在」页的数据（main 的 now:get）
let showAll = false;
let olderOpen = '';           // 「现在」页里更早的事是否展开
const RECENT_MS = 7 * 86400000;
let listMode = false;          // 收件箱：false = 一张张卡片看要处理的；true = 全部列表
let cardIndex = 0;
let lastCard = '';             // 上次画的是哪张：同一张重画（后台刷新）不再播动效
let appState = null;          // 版本、本机、模型、设备
const running = new Set();   // 正在跑定时的 bot
const busy = new Set();      // 正在干活的 bot
const live = new Map();      // 正在干活的 bot → 这一轮已经画出来的元素

async function call(promise) {
  const r = await promise;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  document.body.append(t);
  setTimeout(() => { t.classList.add('leave'); setTimeout(() => t.remove(), 200); }, 3800);
}

// ---------------------------------------------------------------- 文字
// 够用的 Markdown：代码块、行内代码、粗体、链接和文件路径（textlinks.js）；其余原样（保留换行）
function md(text) {
  const parts = String(text).split(/```[^\n]*\n?/);
  return parts.map((p, i) => i % 2
    ? `<pre class="code">${esc(p.replace(/\n$/, ''))}</pre>`
    : window.MassLinks.links(esc(p))).join('');
}
// 文字里的路径：在资源管理器里指出来；网址用自己的浏览器开。抢在卡片自己的点击前面，免得同时把卡片翻过去
document.addEventListener('click', e => {
  const a = e.target.closest?.('a.path-link');
  if (!a) return;
  e.preventDefault(); e.stopPropagation();
  call(a.dataset.path ? window.mass.showPath(a.dataset.path) : window.mass.openLink(a.dataset.url)).catch(x => toast(x.message));
}, true);

// ---------------------------------------------------------------- 列表
// 线条图标（16px，跟字的颜色走）
const ICONS = {
  now: '<circle cx="10" cy="10" r="6.5"/><circle cx="10" cy="10" r="2" fill="currentColor" stroke="none"/>',
  team: '<rect x="4.5" y="4.5" width="11" height="13" rx="2"/><path d="M8 2.5v2h4v-2"/><circle cx="10" cy="9.5" r="1.8"/><path d="M7.5 14h5"/>',
  brain: '<path d="M8 4a2.5 2.5 0 0 0-2.5 2.5v.2A2.6 2.6 0 0 0 4 11a2.6 2.6 0 0 0 1.6 2.4A2.5 2.5 0 0 0 8 16.5h.5V4z"/><path d="M12 4a2.5 2.5 0 0 1 2.5 2.5v.2A2.6 2.6 0 0 1 16 11a2.6 2.6 0 0 1-1.6 2.4A2.5 2.5 0 0 1 12 16.5h-.5V4z"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  gear: '<circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1 4.7 4.7"/>',
  clock: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.5"/>',
  book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H15v12H5.5A1.5 1.5 0 0 0 4 16.5z"/><path d="M4 16.5A1.5 1.5 0 0 0 5.5 18H15v-3"/>',
  compose: '<path d="M9 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-4"/><path d="M13.5 3.5l3 3L10 13H7v-3z"/>',
  send: '<path d="M10 15V5M5.5 9.5 10 5l4.5 4.5"/>',
  stop: '<rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" stroke="none"/>',
  search: '<circle cx="9" cy="9" r="5"/><path d="m13 13 3.5 3.5"/>',
  close: '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>',
  left: '<path d="M12 5l-5 5 5 5"/>',
  right: '<path d="M8 5l5 5-5 5"/>',
  arrow: '<path d="M3.5 10h13M12.5 6l4 4-4 4"/>',
  shot: '<path d="M3.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2M13 3.5h2A1.5 1.5 0 0 1 16.5 5v2M16.5 13v2a1.5 1.5 0 0 1-1.5 1.5h-2M7 16.5H5A1.5 1.5 0 0 1 3.5 15v-2"/><circle cx="10" cy="10" r="2.75"/>',
  file: '<path d="M5.5 2.5h6L15 6v11.5H5.5z"/><path d="M11.5 2.5V6H15"/>',
};
const ico = name => `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
function paintIcons(root = document) { for (const el of root.querySelectorAll('i.ico[data-ico]')) if (!el.firstChild) el.innerHTML = ico(el.dataset.ico); }

// 头像：名字第一个字，颜色按名字算（同名同色，换电脑也一样）
function hue(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) % 360; return h; }
// 大楼（游戏外壳）开着时，认识的 bot 用像素头像（assets/team/b/face_N.png），和楼里的小人是同一个人
const LITE = document.documentElement.dataset.theme === 'light';   // 轻界面（shell.js），不是像素大楼
const pixFace = name => (document.body.classList.contains('g-on') ? window.MassGame?.faceOf?.(name) ?? null : null);
const picOf = n => (LITE ? `../assets/team/planet/${n ?? 0}.png` : `../assets/team/c/face_${n ?? 0}.png`), facePic = b => picOf(LITE ? b?.look : b?.face);   // 轻界面里一人一颗星球
const avatar = (name, cls = '') => {
  const f = pixFace(name);
  if (f !== null) return `<span class="avatar pix ${cls}"><img src="${picOf(f)}" alt="" draggable="false"></span>`;
  return `<span class="avatar ${cls}" data-h="${hue(name)}">${esc([...String(name || '?')][0] || '?')}</span>`;
};
// 页面不许内联 style（CSP），颜色用脚本设：新出现的头像都补上
const paintAvatars = root => { for (const el of root.querySelectorAll('.avatar[data-h]')) el.style.setProperty('--h', el.dataset.h); };
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches('.avatar[data-h]')) paintAvatars(n.parentNode); else paintAvatars(n); } }).observe(document.body, { childList: true, subtree: true });

// 谁交给谁：外部 agent 用 via，同事 bot 用 from，定时用 scheduleId；都没有就只显示 bot
function runOrigin(r) {
  if (r.type === 'brain') return null;
  if (r.via) return { name: r.via, av: avatar(r.via, 'sm') };
  if (r.from) return { name: r.from, av: avatar(r.from, 'sm') };
  if (r.scheduleId) return { name: '定时', av: `<span class="avatar sm brain">${ico('clock')}</span>` };
  return null;
}
const runTask = (r, max = 120) => {
  const t = String(r.title || '').replace(/^来自[^：:\n]{1,40}[：:]\s*/, '').split('\n').map(s => s.trim()).find(Boolean) || '';
  return t.length > max ? t.slice(0, max) + '…' : t;
};
// 这件活拉了哪些同事：小头像，名字放在 title 里
const arrowIco = () => `<span class="route-arrow">${ico('arrow')}</span>`;

function renderBots() {
  $('#bots').innerHTML = bots.map(b => `
    <button class="bot-item ${b.id === current ? 'active' : ''} ${busy.has(b.id) || running.has(b.id) ? 'working' : ''}" data-id="${esc(b.id)}">
      ${avatar(b.name)}<span class="bot-name"><span class="bot-nm">${esc(b.name)}</span>${nowInfo.busy[b.id] ? `<span class="bot-doing">${esc(runTask({ title: nowInfo.busy[b.id] }, 16))}</span>` : ''}</span>
    </button>`).join('');
  $('#empty').innerHTML = bots.length ? '' : '<button id="empty-new" class="button primary">新建 bot</button>';
  $('#empty').hidden = !!current || view === 'inbox' || view === 'team' || view === 'brain' || view === 'project' || view === 'hr' || view === 'cal';
  renderProjects();
}

async function loadBots() {
  bots = await call(window.mass.bots());
  $('#lead-form').hidden = !bots.some(b => b.lead);   // 没有主管就不显示提需求的输入框
  renderBots();
}

// 「现在」页提需求：回车发给主管，发出后清空；主管忙就把拒绝的话显示在下面
async function sendLead() {
  const input = $('#lead-input'), text = input.value.trim();
  if (!text) return;
  $('#lead-error').textContent = '';
  try { await call(window.mass.askLead(text)); }
  catch (error) { $('#lead-error').textContent = error.message; return; }
  input.value = '';
  $('#lead-form').classList.remove('has-text');
  input.style.height = 'auto';
  loadInbox();
}
$('#lead-form').addEventListener('submit', e => { e.preventDefault(); sendLead(); });
$('#lead-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendLead(); }
});
$('#lead-input').addEventListener('input', () => {
  const t = $('#lead-input');
  $('#lead-form').classList.toggle('has-text', !!t.value.trim());
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 200) + 'px';
});

// ---------------------------------------------------------------- 对话
function toolHtml(t) {
  const state = t.result === null ? 'running' : t.isError ? 'failed' : 'done';
  return `<details class="tool ${state}" data-tool="${esc(t.id)}">
    <summary><span class="tool-name">${esc(t.name)}</span><span class="tool-args">${esc(t.args)}</span></summary>
    <pre class="tool-result">${esc(t.result ?? '')}</pre>
  </details>`;
}

// 工具步骤收成一行「做了 N 步」，点开才看每一步；正在做的那步名字显示在这行上（12-18 用户：read/recall 一行行太乱）
function toolsHtml(list) {
  return `<details class="tools"><summary class="tools-sum"></summary>${list.map(toolHtml).join('')}</details>`;
}
function syncTools(g) {
  const all = [...g.querySelectorAll(':scope > .tool')], run = all.filter(t => t.classList.contains('running')), bad = all.filter(t => t.classList.contains('failed'));
  const last = run.at(-1) || all.at(-1);
  g.classList.toggle('running', run.length > 0);
  g.querySelector('.tools-sum').innerHTML = `<span class="tools-n">${run.length ? '正在做' : '做了'} ${all.length} 步</span>${bad.length ? `<span class="tools-bad">${bad.length} 步出错</span>` : ''}${last ? `<span class="tools-last">${esc(last.querySelector('.tool-name').textContent)} ${esc(last.querySelector('.tool-args').textContent)}</span>` : ''}`;
}
// bot 的话放气泡里，左边一个小头像；接着同一个 bot 说的不再重复头像（CSS 藏）
function botRow(inner, cls = '') {
  const bot = bots.find(b => b.id === current);
  return `<div class="msg-row bot">${avatar(bot?.name || '?', 'sm')}<div class="msg bot ${cls}">${inner}</div></div>`;
}

function itemHtml(m) {
  if (m.kind === 'user') {
    const images = m.images || [], docs = m.docs || [];
    if (images.length || docs.length) {
      const imgHtml = images.length ? `<div class="msg-images">${images.map(id => `<img alt="" data-shot="${esc(id)}">`).join('')}</div>` : '';
      const docHtml = docs.length ? `<div class="msg-files">${docs.map(f => `<span class="msg-file">${ico('file')}<span>${esc(f.name)}</span></span>`).join('')}</div>` : '';
      return `<div class="msg user">${imgHtml}${docHtml}${m.text ? `<div class="msg-text">${esc(m.text)}</div>` : ''}</div>`;
    }
    return `<div class="msg user">${esc(m.text)}</div>`;
  }
  if (m.kind === 'assistant') return botRow(md(m.text), m.live ? 'live' : '');
  if (m.kind === 'tool') return toolHtml(m);
  if (m.kind === 'error') return `<div class="msg error">${esc(m.text)}</div>`;
  // 「每台电脑」的 bot 在别台上说的：样子和本机的一样，上面标是哪台、什么时候
  if (m.kind === 'remote') return m.role === 'user'
    ? `<div class="msg user remote"><div class="msg-from">在 ${esc(m.name)} 上 · ${esc(m.time)}</div><div class="msg-text">${esc(m.text)}</div></div>`
    : botRow(`<div class="msg-from">在 ${esc(m.name)} 上 · ${esc(m.time)}</div>${md(m.text)}`, 'remote');
  return '';
}

function renderLog(messages) {
  const bot = bots.find(b => b.id === current);
  const parts = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].kind !== 'tool') { parts.push(itemHtml(messages[i])); continue; }
    const run = [];
    while (i < messages.length && messages[i].kind === 'tool') run.push(messages[i++]);
    i--;
    parts.push(toolsHtml(run));
  }
  $('#log').innerHTML = messages.length ? parts.join('')
    : bot ? `<div class="chat-empty">${avatar(bot.name, 'big')}<div class="chat-empty-name">${esc(bot.name)}</div>${bot.lead ? '' : `<div class="chat-empty-duty">${esc(bot.duty || '')}</div>`}</div>` : '';
  for (const g of document.querySelectorAll('#log .tools')) syncTools(g);
  loadShotThumbs();
  scrollDown();
}

// 按主进程给的一段对话重画；正在出的那条（streaming 是已经出了的字）接着往后面的 delta 上写
function applyChat(r) {
  renderLog(r.messages);
  if (!r.streaming) { live.delete(current); return; }   // 没在出字：清掉旧的那条，免得下一个 delta 写进已经换掉的元素
  const st = liveText(current);
  st.buffer = r.streaming;
  st.text = document.querySelector('#log .msg.live');
  if (!st.text) {
    $('#log').insertAdjacentHTML('beforeend', botRow(md(r.streaming), 'live'));
    st.text = $('#log').lastElementChild.querySelector('.msg');
  }
}

// 消息里的图只有编号，缩略图现向主进程要；过了 7 天删掉的就不显示
const shotThumbs = new Map();   // 图编号 → data URL
async function loadShotThumbs() {
  const bot = current;
  for (const img of document.querySelectorAll('#log img[data-shot]:not([src])')) {
    const id = img.dataset.shot;
    let url = shotThumbs.get(id);
    if (!url) {
      const r = await window.mass.shotThumb(bot, id);
      url = r.ok ? r.value : '';
      if (url) shotThumbs.set(id, url);
    }
    if (url) img.src = url; else img.remove();
  }
}

function scrollDown() {
  const log = $('#log');
  log.scrollTop = log.scrollHeight;
}

function setBusy(id, on) {
  if (on) busy.add(id); else busy.delete(id);
  if (id === current) {
    $('#send').hidden = on;
    $('#stop').hidden = !on;
  }
  renderBots();
}

// 主管室：左边是主管在做的、做完的、接下来的，右边是对话（12-22 用户：要显示主管做的那些事情）
let deedOpen = '';
const deedAt = at => { const d = new Date(at), t = new Date(), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5), hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; return `${({ 0: '今天', '-1': '昨天', 1: '明天' })[days] || `${d.getMonth() + 1}/${d.getDate()}`} ${hm}`; };
async function loadDeeds() {
  const box = $('#deeds'), bot = bots.find(b => b.id === current), lead = !!bot?.lead;
  $('#chat').classList.toggle('is-lead', lead);
  box.hidden = !lead;
  if (!lead) return;
  const d = await call(window.mass.deeds(bot.id));
  if (current !== bot.id) return;
  const row = x => { const key = x.id || x.at; return `<button type="button" class="deed${deedOpen === key ? ' open' : ''}" data-deed="${esc(key)}" data-state="${x.state}"><span class="deed-top"><b>${esc(x.title)}</b>${x.state === 'failed' ? '<em>没做成</em>' : ''}<time>${deedAt(x.at)}</time></span>${x.text ? `<span class="deed-text">${esc(x.text)}</span>` : ''}</button>`; };
  const html = `${d.doing.length ? `<h3>在做</h3>${d.doing.map(row).join('')}` : ''}
    ${d.next.length ? `<h3>接下来</h3><div class="deed-next">${d.next.slice(0, 4).map(x => `<span title="${esc(x.when)}"><b>${esc(x.title)}</b> ${deedAt(x.at)}</span>`).join('')}</div>` : ''}
    <h3>做完的</h3><div class="deed-list">${d.done.map(row).join('') || '<p class="muted">还没有</p>'}</div>`;
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
}
$('#deeds').addEventListener('click', e => {
  const b = e.target.closest('[data-deed]');
  if (!b) return;
  deedOpen = deedOpen === b.dataset.deed ? '' : b.dataset.deed;
  loadDeeds();
});

async function selectBot(id) {
  current = id;
  showView('chat');
  live.delete(id);
  const bot = bots.find(b => b.id === id);
  $('#chat').hidden = false;
  $('#bot-name').textContent = bot.name;
  $('#bot-avatar').outerHTML = avatar(bot.name).replace('class="avatar ', 'id="bot-avatar" class="avatar ');
  $('#bot-model').textContent = modelLabel(bot.model, bot.device);
  $('#bot-note').textContent = bot.paused ? '停用了，在人事部复工了才接活' : !bot.here ? `在 ${bot.deviceName} 上` : [bot.model, bot.fallback].some(m => appState.runnable.includes(m)) ? '' : `本机跑不了 ${modelLabel(bot.model)}`;
  $('#composer').hidden = !bot.here || bot.paused;
  renderAttach();
  renderRunStops();
  renderBots();
  loadPanel();
  loadDeeds();
  $('#log').innerHTML = '';
  try {
    const r = await call(window.mass.open(id, false));
    if (current !== id) return;
    applyChat(r);
    setBusy(id, r.busy);
  } catch (error) { $('#log').innerHTML = `<div class="msg error">${esc(error.message)}</div>`; }
  $('#input').focus();
}

function showView(v) {
  view = v;
  document.body.dataset.view = v;   // 轻界面的左栏按它标出在哪一页
  $('#inbox').hidden = v !== 'inbox';
  $('#team').hidden = v !== 'team';
  $('#team-link').classList.toggle('active', v === 'team');
  $('#hr').hidden = v !== 'hr';
  $('#hr-link').classList.toggle('active', v === 'hr');
  $('#cal').hidden = v !== 'cal';
  $('#rel').hidden = v !== 'rel';
  $('#git').hidden = v !== 'git';
  $('#box').hidden = v !== 'box';
  $('#cal-link').classList.toggle('active', v === 'cal');
  $('#brain').hidden = v !== 'brain';
  $('#project').hidden = v !== 'project';
  $('#settings').hidden = v !== 'settings';
  $('#open-settings').classList.toggle('active', v === 'settings');
  $('#brain-link').classList.toggle('active', v === 'brain');
  $('#chat').hidden = v !== 'chat' || !current;
  $('#inbox-link').classList.toggle('active', v === 'inbox');
}

// 对话右边的面板：定时 / 记忆
async function loadPanel() {
  $('#panel').hidden = !panel || !current;
  for (const b of document.querySelectorAll('[data-panel]')) b.classList.toggle('on', b.dataset.panel === panel);
  if (!panel || !current) return;
  $('#panel-schedules').hidden = panel !== 'schedules';
  $('#panel-memory').hidden = panel !== 'memory';
  const id = current;
  if (panel === 'memory') {
    const [text, recent, upkeep] = await Promise.all([call(window.mass.memory(id)), call(window.mass.recent(id)), call(window.mass.lastUpkeep(id))]);
    if (id !== current) return;
    $('#upkeep-info').innerHTML = upkeep && !upkeep.undone
      ? `${when(upkeep.at)} ${esc(upkeep.summary)} <button class="link-quiet" data-undo="${esc(upkeep.id)}">撤销</button>` : '';
    const items = t => t.map(l => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean).map(l => `<li>${esc(l)}</li>`).join('');
    $('#memory-text').innerHTML = items(text.split('\n')) || '<li class="muted">（空）</li>';
    $('#recent-text').innerHTML = items(recent.split('\n').reverse()) || '<li class="muted">（空）</li>';
    return;
  }
  const list = await call(window.mass.schedules(id));
  if (id !== current) return;
  $('#schedule-list').innerHTML = list.length ? list.map(s => `
    <div class="schedule" data-id="${esc(s.id)}" title="${esc(s.what)}">
      <div class="schedule-name">${esc(s.name || firstLine(s.what))}</div>
      <div class="schedule-when">${esc(s.when)}<span class="schedule-actions"><button class="link-quiet" data-act="run">现在跑</button><button class="link-quiet danger" data-act="remove">删除</button></span></div>
    </div>`).join('') : '';
}

$('#upkeep-now').addEventListener('click', async () => {
  if (!current) return;
  const id = current;
  $('#upkeep-now').disabled = true;
  $('#upkeep-now').textContent = '整理中…';
  try { await call(window.mass.upkeep(id)); }
  catch (error) { toast(error.message); }
  finally { $('#upkeep-now').disabled = false; $('#upkeep-now').textContent = '整理'; if (id === current) loadPanel(); }
});

$('#upkeep-info').addEventListener('click', async e => {
  const btn = e.target.closest('[data-undo]');
  if (!btn || !current) return;
  try { await call(window.mass.undoUpkeep(current, btn.dataset.undo)); loadPanel(); }
  catch (error) { toast(error.message); }
});

$('#schedule-list').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn || !current) return;
  const sid = btn.closest('.schedule').dataset.id;
  try {
    if (btn.dataset.act === 'run') { await call(window.mass.runNow(current, sid)); toast('开始跑了，结果进收件箱'); }
    else { await call(window.mass.removeSchedule(current, sid)); loadPanel(); }
  } catch (error) { toast(error.message); }
});

// ---------------------------------------------------------------- 收件箱
const needsMe = r => (r.status === 'ask' && !r.via) || (r.status !== 'running' && !r.seen);   // 外部 agent 派的活有问题也由它来答
// 12-21 用户：每个项目自己管自己。挂在项目的事上的提问、交回留在那个项目的房间里（房间牌子变黄、点进那件事回答），大堂只放不属于哪个项目的
const ownRoom = r => !!(r.work?.project && r.work.title);
const lobbyNeeds = r => needsMe(r) && !ownRoom(r);
const roomNeeds = projectId => inbox.filter(r => needsMe(r) && ownRoom(r) && r.work.project === projectId);
const expanded = new Set();   // 点开的条目（看完也留在列表里，直到切走）

let inboxLoad = null;
function loadInbox() { const run = readInbox(); inboxLoad = run.catch(() => {}); return run; }
async function readInbox() {
  [inbox, nowInfo] = await Promise.all([call(window.mass.inbox()), call(window.mass.now())]);
  running.clear();
  for (const r of inbox) if (r.status === 'running') running.add(r.botId);
  for (const id of stopSent) if (!inbox.some(r => r.id === id && stoppable(r))) stopSent.delete(id);
  renderRunStops();
  const n = inbox.filter(r => lobbyNeeds(r) && !(LITE && r.type === 'brain')).length + yourWorks().length;   // 轻界面：待验收的记忆不算「等你」，在记忆页看
  $('#inbox-count').hidden = !n;
  $('#inbox-count').textContent = n;
  renderBots();
  try { if (projects.length) renderProjects(); } catch { /* 项目还没载入 */ }
  window.dispatchEvent(new Event('mass-asks'));
  if (view === 'inbox') renderInbox();
}

function when(iso) {
  const d = new Date(iso);
  const p = x => String(x).padStart(2, '0');
  // 和顶栏的钟同一个时区（按所在地的天气来的）；没有天气就用电脑的
  const off = window.MassGame?.offset?.();
  const at = x => (off == null ? [x.getFullYear(), x.getMonth() + 1, x.getDate(), x.getHours(), x.getMinutes()] : (y => [y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), y.getUTCHours(), y.getUTCMinutes()])(new Date(+x + off * 1000)));
  const [y, mo, da, h, mi] = at(d), n = at(new Date());
  return y === n[0] && mo === n[1] && da === n[2] ? `${p(h)}:${p(mi)}` : `${mo}-${p(da)}`;
}

// 多久了：刚刚 / N 分钟 / N 小时 / N 天
function ago(iso) {
  const m = Math.max(0, (Date.now() - new Date(iso)) / 60000);
  return m < 1 ? '刚刚' : m < 60 ? `${Math.floor(m)} 分钟` : m < 1440 ? `${Math.floor(m / 60)} 小时` : `${Math.floor(m / 1440)} 天`;
}

const ENGINES = { ocgo: 'OpenCode Go', cmdcode: 'Command Code', gemini: 'Gemini API', codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' };
const engineId = m => String(m || '').split('/')[0];
// 服务自己的编号里还有厂名（deepseek/…），只留最后一段；Claude 的简称换成那台电脑上实际的版本（claude-opus-5.6），还没报上来就照写简称
const modelShort = (m, dev) => {
  const all = appState?.modelIds || {};   // 这台没登录 Claude 就查不到，拿别台报的
  const id = all[dev && dev !== '*' ? dev : appState?.device?.id]?.[m] || Object.values(all).find(x => x?.[m])?.[m];
  return id ? id.replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, '-$1.$2') : String(m || '').split('/').slice(1).pop() || m;
};
const modelLabel = (m, dev) => (['codex', 'cmdcode', 'gemini', 'agy'].includes(engineId(m)) ? `${ENGINES[engineId(m)]} · ` : '') + modelShort(m, dev);
const firstLine = s => String(s || '').split('\n').find(l => l.trim()) || '';

// 一次运行的用量：「1.2 万 token · $0.03」，没花费就不带花费
function usageText(u) {
  const n = (u?.input || 0) + (u?.output || 0);
  if (!n) return '';
  const t = n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n);
  return `${t} token${u.cost > 0 ? ` · $${u.cost.toFixed(u.cost < 0.01 ? 4 : 2)}` : ''}`;
}

// 过程时间线：谁做了什么；找同事那步收起一块，点开看同事自己的步骤和交回的结论
const traceCache = new Map();
const traceKey = r => `${r.id}:${r.updatedAt}`;
const openSubs = new Set();
const tlLine = (who, text) => `<div class="tl-line">${avatar(who, 'xs')}<span class="tl-who">${esc(who)}</span><span class="tl-text">${esc(text)}</span></div>`;
function tlSteps(steps, key) {
  return steps.map((st, i) => {
    if (!st.child) return tlLine(st.who, st.text);
    const k = `${key}/${i}`, c = st.child;
    return `<details class="tl-sub" data-k="${esc(k)}" ${openSubs.has(k) ? 'open' : ''}><summary>${tlLine(st.who, st.text)}</summary>
      <div class="tl-in">${tlSteps(c.steps, k)}${c.result ? tlLine(c.who, '交回：' + c.result) : ''}</div></details>`;
  }).join('');
}
function traceHtml(r, t) {
  return tlSteps(t.steps, r.id);
}
async function loadTraces() {
  for (const box of document.querySelectorAll('.tl-box[data-tl]')) {
    const run = box.closest('.run');
    const r = inbox.find(x => x.id === run?.dataset.run);
    if (!r || traceCache.has(traceKey(r))) continue;
    try {
      const t = await call(window.mass.runTrace(r.botId, r.id));
      traceCache.set(traceKey(r), t);
      if (box.isConnected) box.innerHTML = traceHtml(r, t);
    } catch { /* 没有记录就不显示 */ }
  }
}

function runBody(r) {
  if (r.status === 'running' || r.status === 'waiting') return '';
  if (r.type === 'brain') return `<div class="run-body">
    <div class="run-text">${md(r.text || '')}</div>
    ${(r.similar || []).map(s => `<div class="brain-near"><details><summary>${esc(s.title)}</summary><div class="run-text">${md(s.body || '')}</div></details><button class="link-quiet" data-act="brain-replace" data-old="${esc(s.id)}">取代它</button></div>`).join('')}
    <div class="options"><button class="chip-btn primary" data-act="brain-ok">通过</button><button class="chip-btn" data-act="brain-no">不要</button></div>
  </div>`;
  const main = r.status === 'ask' ? r.question : r.text;
  return `<div class="run-body">
    <div class="tl-box" data-tl="${esc(r.id)}">${traceCache.has(traceKey(r)) ? traceHtml(r, traceCache.get(traceKey(r))) : ''}</div>
    <div class="run-text ${r.status}">${md(main || '')}</div>
    ${r.status === 'ask' && (r.options || []).length ? `<div class="options">${r.options.map(o => `<button class="chip-btn" data-act="option">${esc(o)}</button>`).join('')}</div>` : ''}
    ${/^job:.*:end$/.test(r.id) ? '' : `<form class="reply"><textarea rows="1"></textarea><button class="send" type="submit" aria-label="发送">${ico('send')}</button></form>`}
    ${r.id.startsWith('job:') ? '' : '<details class="run-log"><summary>完整记录</summary><div class="log"></div></details>'}
  </div>`;
}

// 派到别台的活能点的操作：撤回 / 停（点了等那台回话时按不动）/ 放弃等待
const JOB_ACTS = { withdraw: '撤回', stop: '停', stopping: '停', abandon: '放弃等待' };
const sayAct = id => `<button class="link-quiet" data-act="say" data-id="${esc(id)}">插话</button>`;
const jobAct = (id, action) => (JOB_ACTS[action] ? `<button class="link-quiet" data-act="job-act" data-job="${esc(id)}" data-action="${esc(action)}" ${action === 'stopping' ? 'disabled' : ''}>${JOB_ACTS[action]}</button>${['stop', 'withdraw'].includes(action) ? sayAct(id) : ''}` : '');
async function doJobAct(btn) {
  btn.disabled = true;
  try { await call(window.mass.jobAct(btn.dataset.job, btn.dataset.action)); }
  catch (error) { toast(error.message); btn.disabled = false; }
}

// 本机跑着、或在等另一台交回的运行能点「停」（和 task_stop 同一条路）。点过的按不动，直到它不再是这两种状态
const stopSent = new Set();
const stoppable = r => r.status === 'running' || r.status === 'remote';
const runAct = id => `<button class="link-quiet" data-act="run-stop" data-id="${esc(id)}" ${stopSent.has(id) ? 'disabled' : ''}>停</button>${stopSent.has(id) ? '' : sayAct(id)}`;
async function doRunStop(btn) {
  const id = btn.dataset.id;
  if (stopSent.has(id)) return;
  stopSent.add(id);
  btn.disabled = true;
  try { await call(window.mass.stopTask(id)); }
  catch (error) { stopSent.delete(id); btn.disabled = false; toast(error.message); }
}
// 对话页头上：这个 bot 名下不在这段聊天里的活（派来的、定时的、等另一台的）
function renderRunStops() {
  $('#run-stops').innerHTML = inbox.filter(r => r.botId === current && stoppable(r))
    .map(r => `<span class="run-stop"><span class="run-stop-title">${esc(runTask(r, 40))}</span>${runAct(r.id)}</span>`).join('');
}

// 「现在」页上一张单的数据：没领的是「等 哪台」+ 等了多久，领了的是哪台，问着的是谁，那台没消息了带上多久
function spanText(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return '不到 1 分钟';
  if (m < 60) return `${m} 分钟`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`;
  return `${Math.floor(m / 1440)} 天`;
}
const since = (at, tail = '') => `<span class="run-time" data-since="${Number(at)}" data-tail="${esc(tail)}">${spanText(Date.now() - at)}${esc(tail)}</span>`;
setInterval(() => {
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = spanText(Date.now() - el.dataset.since) + el.dataset.tail;
}, 15000);
function jobInfo(j) {
  const text = j.state === 'queued' ? `等 ${j.device}` : j.state === 'ask' ? j.who : j.device;
  return `<span class="now-who">${avatar(j.bot, 'xs')}${esc(text)}</span>`;
}
const jobTime = j => (j.state === 'queued' ? since(j.since) : j.silentSince ? since(j.silentSince, '没消息') : '');

// 要你处理的排个先后：在问你的 → 出错的 → 做完的 → 大脑待验收；同类新的在前
const cardRank = r => (r.status === 'ask' ? 0 : r.status === 'failed' ? 1 : r.type === 'brain' ? 3 : 2);
function cardQueue() {
  return inbox.filter(lobbyNeeds).sort((a, b) => cardRank(a) - cardRank(b) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

// 大堂一屏（12-22 改版）：左边是等你的单子，右边是选中那件；「进行中」单独一页
let lobbyTab = '', lobbyPer = 8;   // lobbyTab 空着：有等你的先看等你的
function lobbyHtml() {
  const all = cardQueue(), of = { ask: all.filter(r => r.type !== 'brain'), brain: all.filter(r => r.type === 'brain') };
  const now = nowHtml(), tabs = [['ask', '等你', of.ask.length], ['brain', '记忆待你定', of.brain.length], ['now', '进行中', now ? nowInfo.open.filter(w => !w.idle).length + nowInfo.loose.length : 0]].filter(t => t[2] || (t[0] === 'now' && now));
  const tab = tabs.some(t => t[0] === lobbyTab) ? lobbyTab : tabs[0]?.[0] || 'now', queue = of[tab] || [];
  const nav = `<nav class="lb-tabs">${tabs.map(([id, name, n]) => `<button class="tab${id === tab ? ' on' : ''}" data-act="lobby-tab" data-tab="${id}">${name} ${n || ''}</button>`).join('')}</nav>`;
  if (!queue.length) return `<div class="lb solo">${nav}${now || '<p class="muted">没有要处理的，也没有在跑的</p>'}</div>`;
  cardIndex = Math.max(0, Math.min(cardIndex, queue.length - 1));
  const r = queue[cardIndex], page = Math.floor(cardIndex / lobbyPer), pages = Math.ceil(queue.length / lobbyPer);
  const name = x => (x.type === 'brain' ? firstLine(x.question || x.title) : runTask(x, 60));
  const rows = queue.slice(page * lobbyPer, (page + 1) * lobbyPer).map((x, i) => `<button class="lb-row${x === r ? ' on' : ''}" data-act="card-pick" data-i="${page * lobbyPer + i}">${x.type === 'brain' ? '' : avatar(x.botName, 'sm')}<span class="lb-name">${esc(name(x))}</span><span class="run-time">${when(x.updatedAt || x.startedAt)}</span></button>`).join('');
  const o = runOrigin(r), u = usageText(r.usage);
  const sub = [r.type === 'brain' ? esc(r.title) : `${o ? `${esc(o.name)} → ` : ''}${esc(r.botName)}`, when(r.updatedAt || r.startedAt), u].filter(Boolean).join(' · ');
  const work = r.work?.title ? `<button class="link-quiet" data-act="to-work" data-project="${esc(r.work.project)}" data-work="${esc(r.work.id)}">${esc(r.work.projectName)} · ${esc(r.work.title)}</button>` : '';
  return `<div class="lb">${nav}<div class="lb-list"><div class="lb-rows">${rows}</div>${pages > 1 ? `<div class="g-pager"><button data-act="lobby-page" data-d="-1" aria-label="上一页" ${page ? '' : 'disabled'}>‹</button><span>${page + 1} / ${pages}</span><button data-act="lobby-page" data-d="1" aria-label="下一页" ${page < pages - 1 ? '' : 'disabled'}>›</button></div>` : ''}</div>
    <article class="run card open ${r.status} ${r.id === lastCard ? '' : 'enter-fade'}" data-run="${esc(r.id)}" data-bot="${esc(r.botId)}">
      <h1 class="card-title">${esc(r.type === 'brain' ? firstLine(r.question || r.title) : runTask(r))}</h1>
      <div class="lb-sub">${sub}${work}</div>
      ${runBody(r)}
      ${r.type !== 'brain' && r.status !== 'ask' ? '<div class="card-actions"><button class="chip-btn primary" data-act="card-ok">知道了</button></div>' : ''}
    </article></div>`;
}
function renderCard() {
  const box = $('#inbox-list'), old = box.querySelector('.card .reply textarea'), was = lastCard, draft = old?.value, typing = old && document.activeElement === old;
  box.innerHTML = lobbyHtml();
  // 一页放几行看左边有多高
  const list = box.querySelector('.lb-list'), one = box.querySelector('.lb-row');
  if (list?.clientHeight && one) {
    const per = Math.max(3, Math.floor((list.clientHeight - 48) / one.offsetHeight));
    if (per !== lobbyPer) { lobbyPer = per; box.innerHTML = lobbyHtml(); }
  }
  const card = box.querySelector('.card'), t = card?.querySelector('.reply textarea');
  lastCard = card?.dataset.run || '';
  if (!card) return;
  fitCard();
  loadTraces();
  if (t && draft && was === lastCard) t.value = draft;   // 同步来了重画：写了一半的回答留着
  if (t && (typing || (was !== lastCard && card.classList.contains('ask')))) t.focus();
}

// 正文放不下：滚轮能翻，底下也有「往下看」，到底了回开头；不画滚动条
function fitCard() {
  const c = document.querySelector('#inbox .run.card'), t = c?.querySelector('.run-text');
  if (!t) return;
  c.classList.remove('tight'); c.querySelector('.card-down')?.remove();
  if (t.scrollHeight <= t.clientHeight + 2) return;
  c.classList.add('tight');
  t.insertAdjacentHTML('afterend', '<button class="link-quiet card-down" data-act="card-down">往下看</button>');
}
window.addEventListener('resize', () => { clearTimeout(fitCard.t); fitCard.t = setTimeout(() => { if (view === 'inbox' && !listMode && !LITE) renderCard(); }, 120); });

/** 轻界面：标着等你、又没在动的事（待检查、断了的），和提问一起摆在「等你的」。已经有提问或结果摆着的不重复 */
const yourWorks = () => (LITE ? nowInfo.open.filter(w => w.waiting === '你' && !w.idle && w.s?.state !== 'doing' && !inbox.some(r => needsMe(r) && r.work?.id === w.id)) : []);
let yourRows = '';   // nowHtml 顺手排好，shell.js 拿去摆
// 「现在」页下半：进行中 / 今天做完的 / 页底用量（有等你的卡片时接在卡片下面）
function nowHtml() {
  const yours = yourWorks(), open = nowInfo.open.filter(w => !yours.includes(w)), { done, loose, stops = [], away = [], today } = nowInfo;
  const tag = w => `<span class="now-proj">${esc(w.projectName)}</span>`;
  const cutoff = new Date(Date.now() - RECENT_MS).toISOString();
  // 一行一件事：谁、现在这一步、第几步、多久了（12-23 用户：「谁在干什么活看不出来，也不知道做到哪一步，要多久」）
  const jobsOn = new Map(nowInfo.open.map(w => [w.id, []]));
  for (const j of [...away].sort((a, b) => (a.at || '').localeCompare(b.at || ''))) jobsOn.get(j.work.id)?.push(j);
  const jobRow = (j, sub) => `<div class="now-row${sub ? ' sub' : ''}" data-act="now-work" data-project="${esc(j.work.project)}" data-work="${esc(j.work.id)}"><span class="now-title">${esc(j.title)}</span>${jobInfo(j)}${jobAct(j.id, j.action)}${jobTime(j) || `<span class="run-time">${ago(j.at)}</span>`}</div>`;
  const same = (a, b) => [...a].slice(0, 8).join('') === [...b].slice(0, 8).join('');   // 没列步骤的，步骤名就是事名：不写两遍
  const rowOf = w => {
    const s = w.s, runs = stops.filter(r => r.work === w.id), mine = jobsOn.get(w.id), name = s ? s.who || '没定人' : w.waiting || '', job = s && mine.find(j => j.id === s.key);
    const act = s ? runs.filter(r => r.id === s.key).map(r => runAct(r.id)).join('') + mine.filter(j => j.id === s.key).map(j => jobAct(j.id, j.action)).join('') : '';
    const more = runs.filter(r => r.id !== s?.key).map(r => `<div class="now-row sub" data-act="now-run" data-run="${esc(r.id)}"><span class="now-who first">${avatar(r.botName, 'xs')}${esc(r.botName)}</span><span class="now-title">${esc(runTask(r, 60))}</span>${runAct(r.id)}<span class="run-time">${ago(r.startedAt)}</span></div>`).join('') + mine.filter(j => j.id !== s?.key).map(j => jobRow(j, true)).join('');
    return `<div class="now-row wk-now s-${s?.state || 'none'}${w.waiting === '你' ? ' me' : ''}" data-act="now-work" data-project="${esc(w.projectId)}" data-work="${esc(w.id)}"><span class="now-who first">${name ? avatar(name, 'xs') : ''}${esc(name)}</span>${s && !same(s.text, w.title) ? `<span class="wk-step">${esc(s.text)}</span>` : ''}<span class="now-title${s && same(s.text, w.title) ? ' one' : ''}">${esc(w.title)}</span>${s && s.of > 1 ? `<span class="wk-of">${s.n}/${s.of}</span>` : ''}${s ? `<span class="wk-state">${job?.state === 'queued' ? `等 ${esc(job.device)}` : window.MassSteps.STATE[s.state]}</span>` : ''}${act}${(job && jobTime(job)) || (s && window.MassSteps.time(s)) || `<span class="run-time">${ago(w.lastEventAt)}</span>`}</div>${more}`;
  };
  const RANK = { you: 0, ask: 0, doing: 1, check: 2, broke: 3, redo: 3, todo: 4 }, rank = w => RANK[w.s?.state] ?? 5;
  const going = w => w.s?.state === 'doing' || jobsOn.get(w.id).length > 0 || stops.some(r => r.work === w.id), fresh = w => going(w) || (LITE ? ['ask', 'you'].includes(w.s?.state) : !w.idle && (w.lastEventAt || '') >= cutoff);   // 轻界面只摆真在跑的和在等你的，其余收起来
  const recent = open.filter(fresh).sort((a, b) => rank(a) - rank(b) || (b.lastEventAt || '').localeCompare(a.lastEventAt || '')), older = open.filter(w => !fresh(w) && !w.idle), idle = open.filter(w => !fresh(w) && w.idle);
  const fold = (key, name, list) => (list.length ? [`<button class="link-quiet fold ${olderOpen === key ? 'open' : ''}" data-act="now-older" data-key="${key}">${name} ${list.length} 件</button>`, ...(olderOpen === key ? list.map(rowOf) : [])] : []);
  const openRows = [...recent.map(rowOf), ...(LITE ? [] : [...fold('idle', '没开始的', idle), ...fold('older', '更早的', older)])];
  yourRows = yours.sort((a, b) => (b.lastEventAt || '').localeCompare(a.lastEventAt || '')).map(rowOf).join('');
  const looseRows = loose.map(r => `<div class="now-row" data-act="now-run" data-run="${esc(r.id)}"><span class="now-who first">${avatar(r.botName, 'xs')}${esc(r.botName)}</span><span class="now-title">${esc(runTask(r, 60))}</span>${runAct(r.id)}<span class="run-time">${ago(r.startedAt)}</span></div>`);
  const awayRows = away.filter(j => !jobsOn.has(j.work.id)).map(j => jobRow(j, false));   // 事已经不在进行中的（标了完成、删了）：单自己占一行
  const doneRows = done.map(w => {
    const u = usageText(w.usage);
    return `<div class="now-row" data-act="now-work" data-project="${esc(w.projectId)}" data-work="${esc(w.id)}">${tag(w)}<span class="now-title">${esc(w.title)}</span><span class="now-note">${esc(w.conclusion)}</span>${u ? `<span class="run-usage">${u}</span>` : ''}</div>`;
  });
  // 轻界面：没在动的几摞收成一行字，点开哪摞看哪摞
  const piles = [['older', '停着的', older, rowOf], ['idle', '没开始的', idle, rowOf], ['done', '今天做完的', doneRows, x => x]].filter(p => p[2].length), pile = piles.find(p => p[0] === olderOpen);
  const folds = LITE && piles.length ? `<div class="now-folds">${piles.map(([k, name, l]) => `<button class="link-quiet${k === olderOpen ? ' on' : ''}" data-act="now-older" data-key="${k}">${name} ${l.length}</button>`).join('')}</div>${pile ? pile[2].map(pile[3]).join('') : ''}` : '';
  const processed = inbox.filter(r => !needsMe(r) && !['running', 'waiting', 'remote'].includes(r.status)).length;
  const sum = usageText(today);
  const iv = nowInfo.intervene;
  const ivText = iv && (iv.week.works || iv.today.count) ? `<span>你介入 ${iv.today.count} 次</span>${iv.week.works ? `<span>近 7 天 ${iv.week.perWork.toFixed(1)} 次/件</span>` : ''}` : '';
  const foot = sum || processed || ivText ? `<div class="now-foot">${sum ? `<span>今天 ${sum}</span>` : ''}${ivText}${processed ? `<button class="link-quiet" data-act="processed">已处理 ${processed}</button>` : ''}</div>` : '';
  const html = (openRows.length + looseRows.length + awayRows.length ? [...openRows, ...looseRows, ...awayRows].join('') : '')
    + (LITE ? folds : doneRows.length ? `<h3>今天做完的</h3>${doneRows.join('')}` : '') + foot;
  return html ? `<div class="now-wrap">${html}</div>` : '';
}

/** 收件箱里的一条：一行，点开是正文 */
function runRow(r) {
  const open = expanded.has(r.id);
  const o = runOrigin(r);
  const preview = r.status === 'running' ? (r.off ? '下班了，额度恢复了接着做' : '…') : r.status === 'waiting' ? `等能跑 ${modelLabel(r.need)} 的设备` : r.status === 'remote' ? '等另一台交回' : firstLine(r.status === 'ask' || r.type === 'brain' ? r.question : r.text);
  return `<article class="run ${r.status} ${needsMe(r) ? 'unread' : ''} ${open ? 'open' : ''}" data-run="${esc(r.id)}" data-bot="${esc(r.botId)}">
    <div class="run-row" data-act="toggle">
      ${r.type === 'brain' ? `<span class="avatar brain">${ico('brain')}</span>` : avatar(r.botName)}
      <span class="run-who">${o ? `${esc(o.name)}${arrowIco()}` : ''}${esc(r.botName)}</span>
      <span class="run-title">${esc(r.type === 'brain' ? r.title : runTask(r, 60))}</span>
      <span class="run-preview">${open ? '' : esc(preview)}</span>
      ${stoppable(r) && r.botId ? runAct(r.id) : ''}
      <span class="run-time">${when(r.updatedAt || r.startedAt)}</span>
      ${open && usageText(r.usage) ? `<span class="run-usage">${usageText(r.usage)}</span>` : ''}
    </div>
    ${open ? runBody(r) : ''}
  </article>`;
}

function renderInbox() {
  const queue = cardQueue();
  if (!listMode) return LITE ? window.MassLite?.home() : renderCard();   // 轻界面的「现在」页在 shell.js
  const openLogs = new Set([...document.querySelectorAll('.run-log[open]')].map(x => x.closest('.run').dataset.run));
  const drafts = new Map([...document.querySelectorAll('.run textarea')].map(t => [t.closest('.run').dataset.run, t.value]));
  const shown = showAll ? inbox : inbox.filter(r => needsMe(r) || ['running', 'waiting', 'remote'].includes(r.status) || expanded.has(r.id));
  const rest = inbox.length - shown.length;
  // 大脑待验收的收成一行，点开才列出来，免得挤掉 bot 的活
  const brainItems = shown.filter(r => r.type === 'brain');
  const items = shown.filter(r => r.type !== 'brain');
  const group = brainItems.length ? `<article class="run group ${brainGroupOpen ? 'open-group' : ''} unread"><div class="run-row" data-act="brain-group"><span class="avatar brain">${ico('brain')}</span><span class="run-who">大脑</span><span class="run-preview">${brainItems.length} 条待验收</span><span class="run-time">${when(brainItems[0].updatedAt)}</span></div></article>` : '';
  const back = `<div class="list-head"><button class="link-quiet" data-act="cards">${queue.length ? `${queue.length} 件要处理` : '现在'}</button></div>`;
  $('#inbox-list').innerHTML = back + items.map(runRow).join('') + group + (brainGroupOpen ? `<div class="group-items">${brainItems.map(runRow).join('')}</div>` : '') + (rest || showAll ? `<button class="link-quiet more" data-act="all">${showAll ? '收起' : `已处理 ${rest}`}</button>` : '');
  for (const [id, v] of drafts) { const t = document.querySelector(`.run[data-run="${CSS.escape(id)}"] textarea`); if (t) t.value = v; }
  for (const el of document.querySelectorAll('.run-log')) if (openLogs.has(el.closest('.run').dataset.run)) { el.open = true; loadRunLog(el); }
  loadTraces();
}

async function loadRunLog(details) {
  const run = details.closest('.run');
  const messages = await call(window.mass.runLog(run.dataset.bot, run.dataset.run));
  details.querySelector('.log').innerHTML = messages.map(itemHtml).join('');
}

// 楼顶夜空的确认条（game.js 画）：所有等你点头的提问，不管属于哪个项目（12-21 用户：有要我确认的就直接在上面弹）
window.MassMaint = () => projects.filter(p => p.maint).map(p => p.id);
window.MassAsks = {
  list: () => inbox.filter(r => r.status === 'ask' && needsMe(r)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
  async answer(id, answer) {
    const r = inbox.find(x => x.id === id);
    if (!r || !String(answer || '').trim()) return false;
    let ok = true;
    try { await call(window.mass.reply(r.botId, r.id, String(answer).trim())); } catch (error) { ok = false; toast(error.message); }
    await loadInbox();
    return ok;
  },
  open(id) {   // 去看来龙去脉：属于项目的进那件事，其它的进大堂
    const r = inbox.find(x => x.id === id), p = r?.work?.project && findProject(r.work.project);
    if (p) { window.MassGame?.go(p.room === 'dev' ? 'dev' : p.room, p.id); openProject(p.id, r.work.id); }
    else window.MassGame?.go('lobby');
  },
};

// 干活中途补一句话：哪一页的「插话」都走这里
let sayTo = '';
document.addEventListener('click', e => {
  const btn = e.target.closest?.('[data-act="say"]');
  if (!btn) return;
  e.stopPropagation(); e.preventDefault();
  sayTo = btn.dataset.id;
  $('#say-dialog').showModal();
  $('#say-text').focus();
}, true);
$('#say-cancel').onclick = () => $('#say-dialog').close();
$('#say-text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#say-form').requestSubmit(); } });
$('#say-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('#say-text').value.trim();
  if (!text) return;
  try { await call(window.mass.sayTask(sayTo, text)); }
  catch (error) { toast(error.message); return; }   // 没送成：写的字留着
  $('#say-text').value = '';
  $('#say-dialog').close();
  toast('送过去了');
});

async function replyRun(run, answer) {
  if (!answer.trim()) return;
  try { await call(window.mass.reply(run.dataset.bot, run.dataset.run, answer.trim())); }
  catch (error) { toast(error.message); }
}

$('#inbox-list').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'job-act') { doJobAct(btn); return; }
  if (btn.dataset.act === 'run-stop') { doRunStop(btn); return; }
  if (btn.dataset.act === 'all') { showAll = !showAll; renderInbox(); return; }
  if (btn.dataset.act === 'card-down') {
    const t = btn.closest('.card').querySelector('.run-text'), end = t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
    t.scrollTop = end ? 0 : t.scrollTop + t.clientHeight - 48;
    btn.textContent = t.scrollTop + t.clientHeight >= t.scrollHeight - 2 ? '回到开头' : '往下看';
    btn.closest('.card').classList.toggle('at-end', btn.textContent === '回到开头');
    return;
  }
  if (btn.dataset.act === 'card-pick') { cardIndex = +btn.dataset.i; renderInbox(); return; }
  if (btn.dataset.act === 'lobby-tab') { lobbyTab = btn.dataset.tab; cardIndex = 0; renderInbox(); return; }
  if (btn.dataset.act === 'lobby-page') { cardIndex = (Math.floor(cardIndex / lobbyPer) + +btn.dataset.d) * lobbyPer; renderInbox(); return; }
  if (btn.dataset.act === 'processed') { listMode = true; showAll = true; renderInbox(); return; }
  if (btn.dataset.act === 'now-older') { olderOpen = olderOpen === btn.dataset.key ? '' : btn.dataset.key; renderInbox(); return; }
  if (btn.dataset.act === 'now-work') { jumpToWork(btn.dataset.project, btn.dataset.work); return; }
  if (btn.dataset.act === 'now-run') {
    listMode = true; expanded.add(btn.dataset.run); renderInbox();
    document.querySelector(`.run[data-run="${CSS.escape(btn.dataset.run)}"]`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (btn.dataset.act === 'cards') { listMode = false; cardIndex = 0; renderInbox(); return; }
  if (btn.dataset.act === 'card-ok') { const run = btn.closest('.run'); await call(window.mass.seen(run.dataset.bot, run.dataset.run)); loadInbox(); return; }
  if (btn.dataset.act === 'to-work') { jumpToWork(btn.dataset.project, btn.dataset.work); return; }
  if (btn.dataset.act === 'brain-group') { brainGroupOpen = !brainGroupOpen; renderInbox(); return; }
  const run = btn.closest('.run');
  if (btn.dataset.act === 'option') { replyRun(run, btn.textContent); return; }
  if (['brain-ok', 'brain-no', 'brain-replace'].includes(btn.dataset.act)) {
    const id = run.dataset.run;
    const act = { 'brain-ok': () => window.mass.brainAccept(id), 'brain-no': () => window.mass.brainReject(id), 'brain-replace': () => window.mass.brainSupersede(id, btn.dataset.old) }[btn.dataset.act];
    try { await call(act()); }
    catch (error) { toast(error.message); return; }
    expanded.delete(id);
    loadInbox();
    return;
  }
  if (btn.dataset.act === 'toggle') {
    const id = run.dataset.run;
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
    const r = inbox.find(x => x.id === id);
    if (expanded.has(id) && r && r.type !== 'brain' && r.status !== 'ask' && r.status !== 'running' && !r.seen) await call(window.mass.seen(r.botId, id));
    else renderInbox();
    if (expanded.has(id)) document.querySelector(`.run[data-run="${CSS.escape(id)}"] textarea`)?.focus();
  }
});
$('#inbox-list').addEventListener('keydown', e => {
  if (e.target.matches('.reply textarea') && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    replyRun(e.target.closest('.run'), e.target.value);
  }
});
$('#inbox-list').addEventListener('submit', e => {
  e.preventDefault();
  const t = e.target.querySelector('textarea');
  if (t?.value.trim()) replyRun(e.target.closest('.run'), t.value);
});
$('#inbox-list').addEventListener('toggle', e => {
  if (e.target.matches('.tl-sub')) {
    const k = e.target.dataset.k;
    if (e.target.open) openSubs.add(k); else openSubs.delete(k);
    return;
  }
  if (e.target.open) loadRunLog(e.target);
}, true);

// ---------------------------------------------------------------- 项目
// 左栏列表、项目页（人 / 进行中 / 已完成 / 规范）、一件事的详情（时间线）
let projects = [];
let proj = { id: null, work: null, editing: false, tab: '', mem: null, confirmDel: false };   // mem：开着记忆那一页时 { kind, q, open }
let projMem = { counts: {}, items: [] };
let projData = null;           // 当前项目的事（带事件）
let projScopes = [];
const evOpen = new Set();      // 点开过程的事件
const traceByRun = new Map();
const traceByJob = new Map();   // 派到别台的单 → 上次取到的过程步骤

// 同步合并同名项目后，手上的编号可能成了旧编号（aliases 里的一个）
const findProject = id => projects.find(p => p.id === id || p.aliases?.includes(id));

// 一阵刷新（bot 每走一步就来一条）并成一次：正在读的读完，再补最后一次
let projLoad = null, projNext = null;
function loadProjects() {
  if (projLoad) return (projNext ||= projLoad.catch(() => {}).then(() => { projNext = null; return loadProjects(); }));
  return (projLoad = readProjects().finally(() => { projLoad = null; }));
}
async function readProjects() {
  projects = await call(window.mass.projects());
  proj.id = findProject(proj.id)?.id || proj.id;
  renderProjects();
  if (view === 'project') await renderProject();
}

function renderProjects() {
  $('#projects').innerHTML = projects.map(p => `<button class="bot-item proj-item ${view === 'project' && p.id === proj.id ? 'active' : ''}" data-id="${esc(p.id)}" data-room="${esc(p.room)}" data-scope="${esc(p.scope || '')}" data-look="${esc(p.look || '')}" data-ask="${roomNeeds(p.id).filter(r => r.status === 'ask').length || ''}" data-maint="${p.maint ? 1 : ''}"><span class="bot-name">${esc(p.name)}</span>${p.open ? `<span class="count">${p.open}</span>` : ''}</button>`).join('');
}

async function openProject(id, workId = null, editing = false) {
  current = null;
  proj = { id: findProject(id)?.id || id, work: workId, editing, tab: '', mem: null, confirmDel: false };
  showView('project');
  renderBots();
  renderProjects();
  await renderProject();
  $('#project').scrollTop = 0;
}

async function fetchProjData(p) {
  return call(window.mass.allWorks(p.id));
}

// 谁参与了：每人参与的事数、交回的用量合计
function people(works) {
  const m = new Map();
  for (const w of works) {
    for (const e of w.events) {
      if (!m.has(e.who)) m.set(e.who, { who: e.who, works: new Set(), input: 0, output: 0, cost: 0 });
      const x = m.get(e.who);
      x.works.add(w.id);
      if (e.usage) { x.input += e.usage.input || 0; x.output += e.usage.output || 0; x.cost += e.usage.cost || 0; }
    }
  }
  return [...m.values()].sort((a, b) => b.works.size - a.works.size);
}
const nameOf = who => (who === '你' ? '你' : who);
const lastAt = w => w.events[w.events.length - 1]?.at || w.updatedAt;
const sumUsage = events => events.reduce((s, e) => (e.usage ? { input: s.input + (e.usage.input || 0), output: s.output + (e.usage.output || 0), cost: s.cost + (e.usage.cost || 0) } : s), { input: 0, output: 0, cost: 0 });   // 与 projects.workUsage 同口径：所有带用量的事件（交回、问）相加

async function renderProject() {
  const box = $('#project');
  const p = projects.find(x => x.id === proj.id);
  if (!p) { box.innerHTML = ''; return; }
  const id = p.id;
  const mem = proj.mem;
  const pro = p.pro ? await call(window.mass.roomWorks(p.room)) : null;
  proj.room = pro;
  proj.advice = p.room === 'publishing' ? await window.mass.release('advice').then(r => (r.ok ? r.value : []), () => []) : [];
  await inboxLoad;   // 谁在做这件事从那里来
  [projData, projMem] = await Promise.all([fetchProjData(p), call(window.mass.projectMemory(p.id, mem ? { kind: mem.kind, q: mem.q } : {})), window.MassPosts?.load()]);
  if (view !== 'project' || proj.id !== id || proj.mem !== mem) return;
  const here = proj.work || 'room', said = box.querySelector('.pw-note input'), draft = said?.closest('form').dataset.work === here ? said.value : '', saying = said && said === document.activeElement ? [said.selectionStart, said.selectionEnd] : null;   // 画之前才取：等数据那一会儿可能又打了几个字
  const typing = document.activeElement?.id === 'proj-mem-q' ? document.activeElement : null, typed = typing?.value;
  const work = proj.work && projData.find(w => w.id === proj.work);
  // 编辑部的稿件：整页换成审稿桌（desk.js）
  const piece = work && p.room === 'editorial' ? await window.mass.piece(p.id, work.id).then(r => (r.ok ? r.value : null), () => null) : null;
  const chat = p.room !== 'intern' && !p.pro && (work || proj.tab === 'room');
  if (chat) await window.MassSteps.load(p.id, work?.id).catch(() => {});
  if (view !== 'project' || proj.id !== id) return;
  if (piece && !proj.raw && window.MassDesk.isDesk(work)) {
    if (window.MassDesk.typing(work.id)) return;
    window.MassDesk.show(p, projData, work, piece);
    return;
  }
  const old = [...box.querySelectorAll('.wk-form [data-k]')].map(x => [x.dataset.k, x.value, x === document.activeElement]);   // 正在写的步骤、要求：重画不冲掉
  const html = work ? workHtml(p, work, piece) : mem ? memHtml(p) : projectHtml(p);
  // 还是同一屏就留着外框：翻到第几页记在它身上，重画不跳回第一页
  const screen = JSON.stringify([id, work?.id, mem?.kind, mem?.q, proj.tab]), body = box.querySelector('.proj-body');
  if (body && body.dataset.screen === screen) body.innerHTML = html;
  else { box.innerHTML = `<div class="proj-body">${html}</div>`; box.firstElementChild.dataset.screen = screen; }
  if (typing) { const q = $('#proj-mem-q'); q.value = typed; q.focus(); }   // 正在搜：重画不打断输入
  const input = box.querySelector('.pw-note input');
  if (input && draft) input.value = draft;
  if (input && saying && input.closest('form').dataset.work === here) { input.focus(); input.setSelectionRange(...saying); }
  const wrote = box.querySelector('.wk-form input');
  for (const [k, v] of old) { const x = [...box.querySelectorAll('.wk-form [data-k]')].find(y => y.dataset.k === k); if (x) x.value = v; }
  if (wrote && (!old.length || old.some(o => o[2]))) { wrote.focus(); wrote.setSelectionRange(wrote.value.length, wrote.value.length); }
  window.MassSteps.bottom();
  if (proj.editing) box.querySelector('.proj-edit [name=name]')?.focus();
  const field = box.querySelector('.work-title-input, .new-work');
  if (field) { field.focus(); field.select(); }
  if (work) loadEvTraces();
}

// 发行部：等你定的策略建议放最上面，点开看为什么、要花多少（releaseui.js）
function adviceHtml() {
  const l = (proj.advice || []).filter(x => x.status === '等你定');
  return l.length ? `<h3>策略建议，等你定</h3>${l.slice(0, 3).map(x => `<div class="pw-row" data-act="p-rel" data-tab="advice" data-id="${esc(x.id)}"><span class="pw-title">${esc(x.title)}</span><span class="pw-wait">${esc(x.game)}</span></div>`).join('')}${l.length > 3 ? `<button class="link-quiet" data-act="p-rel" data-tab="advice">还有 ${l.length - 3} 条</button>` : ''}<h3>在做的事</h3>` : '';
}

// 进行中的事按 group 分组：没有 group 的放最前，组内按 order（有的话）再按最近动静排
function openGroups(open, row) {
  const groups = new Map();
  for (const w of open) {
    const g = w.group || '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(w);
  }
  const byOrder = (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || lastAt(b).localeCompare(lastAt(a));
  const names = [...groups.keys()].sort((a, b) => (a === '') ? -1 : (b === '') ? 1 : a.localeCompare(b, 'zh'));
  return names.map(g => (g ? `<h3 class="grp">${esc(g)}</h3>` : '') + groups.get(g).sort(byOrder).map(row).join('')).join('');
}

// 这件事是不是在等你：稿件交上来还没审、标着等你、或者有提问等你答
function needsYou(w) {
  const ev = w.events || [], subs = ev.filter(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action), mine = ev.filter(e => e.who === '你' && e.ref && 'approved' in e.ref);
  const unreviewed = subs.length && (!mine.length || (mine[mine.length - 1].at || '') < (subs[subs.length - 1].at || ''));
  return inbox.some(r => needsMe(r) && r.status === 'ask' && r.work?.id === w.id) ? '有提问' : unreviewed ? '稿件待审' : w.sends?.unsure.length ? `${w.sends.unsure.join('、')} 发没发？` : w.sends?.ready.length ? `${w.sends.ready.join('、')} 等你点发布` : w.waiting && w.waiting !== '你' ? '' : w.waiting === '你' || inbox.some(r => needsMe(r) && r.work?.id === w.id) ? '等你看' : '';
}

// 这件事现在谁在做（12-23）：在做的写多久了，派了没接的、没人做的都写明，不再只写「等 谁」
const ON = { running: '在做', rest: '额度用完，恢复了接着做', ask: '停下来问你了', queued: '还没接' };
const onText = x => `${esc(x.name)} ${x.off ? (x.state === 'queued' ? '还没接，那台没开' : '做到一半，那台没开') : ON[x.state]}`;
function onHtml(w) {
  const x = w.on?.list[0];
  if (x) return `<span class="pw-on s-${x.off ? 'off' : x.state}"${w.on.list.length > 1 ? ` title="${w.on.list.map(onText).join('、')}"` : ''}>${onText(x)}${w.on.list.length > 1 ? ` 等 ${w.on.list.length} 人` : ''}${since(x.at)}</span>`;
  if (w.on?.idle) return `<span class="pw-on s-none">该 ${esc(w.waiting.split('@')[0])} 做，现在没在做</span>`;
  return w.waiting ? `<span class="pw-wait">等 ${esc(nameOf(w.waiting))}</span>` : '';
}

// 一间办公室一屏（12-22 改版）：左边是事，等你的在最上；右边是人；底下一行放做完的、参与的人、记忆、用量，点了换掉左边那块
function projectHtml(p) {
  const byLast = (a, b) => lastAt(b).localeCompare(lastAt(a));
  const open = projData.filter(w => w.status !== 'done').sort(byLast), done = projData.filter(w => w.status === 'done').sort(byLast);
  const row = w => {
    const why = w.status !== 'done' && needsYou(w);
    return `<div class="pw-row${why ? ' need' : ''}" data-act="p-work" data-work="${esc(w.id)}"><span class="pw-title">${esc(w.title)}</span>${w.status !== 'done' && w.sends?.posted.length ? `<span class="pw-sent">已发 ${esc(w.sends.posted.join('、'))}</span>` : ''}${why ? `<span class="pw-why">${why}</span>` : w.status !== 'done' ? onHtml(w) : ''}<span class="run-time">${when(lastAt(w))}</span></div>`;
  };
  const mine = open.filter(needsYou), who = people(projData);
  const ppl = () => who.map(x => {
    const u = usageText({ input: x.input, output: x.output, cost: x.cost });
    return `<div class="pp-row">${avatar(x.who, 'sm')}<span class="pp-name">${esc(nameOf(x.who))}</span><span class="pp-n">${x.works.size} 件事</span>${u ? `<span class="run-usage">${u}</span>` : ''}</div>`;
  }).join('');
  const back = t => `<h3><button class="link-quiet" data-act="p-tab" data-tab="">‹ 返回</button>${t}</h3>`;
  const maint = p.room === 'legacy' ? projects.filter(x => x.maint) : [];
  const now = () => `<h3>${p.room === 'editorial' ? '稿件' : '进行中'}<button class="link-quiet h3-add" data-act="p-add">＋ ${p.room === 'editorial' ? '新开一篇' : '新开一件'}</button></h3>${proj.adding ? '<input class="new-work" autocomplete="off" aria-label="新事">' : ''}
    ${adviceHtml()}${mine.map(row).join('')}${openGroups(open.filter(w => !mine.includes(w)), row)}${open.length || proj.adding ? '' : '<p class="muted">没有进行中的事</p>'}
    ${p.room === 'legacy' ? `<h3>接管的项目</h3>${maint.map(x => `<div class="pw-row" data-act="p-goto" data-id="${esc(x.id)}"><span class="pw-title">${esc(x.name)}</span>${x.open ? `<span class="pw-wait">${x.open} 件没做完</span>` : ''}</div>`).join('') || '<p class="muted">还没有。项目「改」里选「不再开发新内容」就交过来了。</p>'}` : ''}`;
  // 专业办公室：不放自己的事，列这间的人手上没做完的，点开到那个项目里看
  const craft = () => `<h3>手上的活</h3>${(proj.room || []).map(w => `<div class="pw-row" data-act="p-goto" data-id="${esc(w.project)}" data-work="${esc(w.id)}"><span class="pw-title">${esc(w.title)}</span><span class="pw-wait">${esc(w.projectName)}</span></div>`).join('') || '<p class="muted">手上没有活。派活在项目的事里点「派给…」，或者跟主管说。</p>'}`;
  const main = p.pro && !proj.tab ? craft() : proj.editing ? projectEditHtml(p) : proj.tab === 'done' ? back(`做完的 ${done.length}`) + done.map(row).join('') : proj.tab === 'room' ? `${back('聊天室')}<div class="pj-talk">${window.MassSteps.talkHtml(p.id, '')}</div>` : proj.tab === 'people' ? back(`参与的人 ${who.length}`) + ppl() : now();
  const total = usageText(who.reduce((a, x) => ({ input: a.input + x.input, output: a.output + x.output, cost: a.cost + x.cost }), { input: 0, output: 0, cost: 0 }));
  const memN = p.room === 'intern' ? 0 : MEM_KINDS.reduce((n, k) => n + (projMem.counts[k] || 0), 0);
  // 「改」「新项目」在窗口标题栏上（game.js），点的就是这里藏着的两个
  return `<div class="pj" data-room="${esc(p.room)}"><div class="proj-title"><button data-act="p-edit">改</button><button data-act="p-new">＋ 新项目</button></div>
    <div class="pj-main">${main}</div>
    <aside class="pj-side">${window.MassPosts?.html(p.id) || ''}</aside>
    <footer class="pj-foot">${p.pro || p.room === 'intern' ? '' : `<button class="link-quiet" data-act="p-tab" data-tab="room">聊天室${window.MassSteps.news(p.id, p.lastSaid) ? '<b class="tk-new"></b>' : ''}</button>`}${p.room === 'publishing' ? '<button class="link-quiet" data-act="p-rel" data-tab="advice">策略建议</button><button class="link-quiet" data-act="p-rel" data-tab="keys">激活码</button><button class="link-quiet" data-act="p-rel" data-tab="contacts">联系人</button><button class="link-quiet" data-act="p-rel" data-tab="upload">上传</button><button class="link-quiet" data-act="p-rel" data-tab="feedback">反馈</button><button class="link-quiet" data-act="p-rel" data-tab="texts">翻译</button>' : p.room === 'code' ? '<button class="link-quiet" data-act="p-git">代码仓库</button>' : ''}${done.length ? `<button class="link-quiet" data-act="p-tab" data-tab="done">做完的 ${done.length}</button>` : ''}${who.length ? `<button class="link-quiet" data-act="p-tab" data-tab="people">参与的人 ${who.length}</button>` : ''}${memN ? `<button class="link-quiet" data-act="p-mem" data-kind="${MEM_KINDS.find(k => projMem.counts[k])}">记忆 ${memN}</button>` : ''}${total ? `<span>${total}</span>` : ''}</footer></div>`;
}

// 办公室的背景，game.js 按它画
const LOOKS = [['dev', '白板'], ['dev4', '岛屿地图'], ['dev2', '星图'], ['dev3', '小动物'], ['devhvz', '荒诞日常'], ['devbench', '计划板']];
function projectEditHtml(p) {
  const places = p.places?.length ? p.places : [{ id: '', name: '', here: true, dirs: p.dirs || [] }];
  const box = d => `<textarea data-device="${esc(d.id)}" rows="${places.length > 1 ? 2 : 3}" spellcheck="false">${esc(d.dirs.join('\n'))}</textarea>`;
  const f = (name, html) => `<div class="pe-row"><span>${name}</span>${html}</div>`;
  return `<form class="proj-edit" data-id="${esc(p.id)}">
    ${f('名字', `<input name="name" value="${esc(p.name)}" autocomplete="off">`)}
    ${places.length > 1 ? places.map(d => f(`文件夹 ${esc(deviceLabel(d, places))}`, box(d))).join('') : f('文件夹', box(places[0]))}
    ${f('记忆范围', `<select name="scope"><option value="">无</option>${projScopes.map(s => `<option ${s === p.scope ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`)}
    ${p.room === 'dev' ? f('状态', `<select name="maint"><option value="">还在开发新内容</option><option value="1" ${p.maint ? 'selected' : ''}>不再开发新内容：交给老项目维护</option></select>`) : ''}
    ${p.room === 'dev' ? f('办公室背景', `<select name="look"><option value="">自动</option>${LOOKS.map(([id, name]) => `<option value="${id}" ${id === p.look ? 'selected' : ''}>${name}</option>`).join('')}</select>`) : ''}
    <div class="proj-acts"><button class="button primary" type="submit">保存</button><button class="link-quiet" type="button" data-act="p-cancel">取消</button><button class="link-quiet danger" type="button" data-act="p-del">${proj.confirmDel ? '再点一次删除' : '删除项目'}</button></div>
  </form>`;
}

// 这间办公室的记忆：一类一个按钮，点开是单独一页。改、废弃都在图书馆（资料库）里做，这里只看
const MEM_KINDS = ['规范', '经验', '约定', '通用'];
const memKinds = on => MEM_KINDS.map(k => `<button type="button" class="mem-kind ${k === on ? 'on' : ''}" data-act="p-mem" data-kind="${k}">${k}<b>${projMem.counts[k] || 0}</b></button>`).join('');
function memHtml(p) {
  const { kind, q, open } = proj.mem;
  const row = e => `<article class="mem-item ${open === e.id ? 'open' : ''}" data-id="${esc(e.id)}"><div class="mem-row" data-act="p-mem-open"><span>${esc(e.title)}</span><em>${esc((e.tags || []).filter(t => t !== 'DSH').slice(0, 3).join(' · '))}</em></div>${open === e.id ? `<div class="mem-body">${e.body ? `<div class="run-text">${md(e.body)}</div>` : ''}<button class="link-quiet" data-act="p-rule" data-id="${esc(e.id)}">去资料库改</button></div>` : ''}</article>`;
  return `<div class="proj-title mem-head"><button class="link-quiet" data-act="p-mem-back">‹ ${esc(p.room === 'dev' ? p.name : p.roomTitle)}</button>${memKinds(kind)}<input id="proj-mem-q" type="search" placeholder="搜" aria-label="搜这间办公室的记忆" autocomplete="off" value="${esc(q)}"></div>
    ${projMem.items.map(row).join('') || `<p class="muted small">${q ? '没搜到' : '还没有'}</p>`}`;
}
let memTimer = null;
$('#project').addEventListener('input', e => {
  if (e.target.id !== 'proj-mem-q') return;
  clearTimeout(memTimer);
  const q = e.target.value;
  memTimer = setTimeout(() => { if (proj.mem) { proj.mem = { ...proj.mem, q: q.trim(), open: null }; renderProject(); } }, 200);
});

// ---- 一件事
const EV_REF = e => [e.ref?.commit ? `提交 ${String(e.ref.commit).slice(0, 8)}` : '', e.ref?.version ? `版本 ${e.ref.version}` : '', e.ref?.files ? `${[].concat(e.ref.files).join('、')}` : ''].filter(Boolean).join(' · ');

// 这件事上等你的：提问（带选项就点，没有就写一句）、交回的结果。在项目房间里处理，不去大堂
// 发到哪了：填好等你点的、没法确认的，一个平台一行，点了就记下（稿件页的「没法确认」由 desk.js 画）
const SEND_ASK = { ready: ['填好了，等你点发布', [['1', '发了']]], unsure: ['发没发？', [['1', '发了'], ['0', '没发']]] };
const sendRows = (w, kinds, cls) => (w.status === 'done' ? [] : kinds).flatMap(k => (w.sends?.[k] || []).map(p => `<div class="send-row ${k}"><b>${esc(p)} ${SEND_ASK[k][0]}</b>${SEND_ASK[k][1].map(([v, t]) => `<button type="button" class="${cls}" data-act="pc-sure" data-platform="${esc(p)}" data-sent="${v}">${t}</button>`).join('')}</div>`)).join('');
function waitsHtml(w) {
  const mine = inbox.filter(r => needsMe(r) && r.work?.id === w.id);
  if (!mine.length) return '';
  return mine.map(r => r.status === 'ask'
    ? `<section class="piece w-ask" data-run="${esc(r.id)}" data-bot="${esc(r.botId)}"><div class="pc-head"><span class="pc-stage" data-stage="问">${esc(r.botName)} 问</span></div>
        <p class="pc-p keep-lines">${esc(r.question || '')}</p>
        <div class="pc-acts">${(r.options || []).map(o => `<button class="button primary" data-act="w-ans" data-a="${esc(o)}">${esc(o)}</button>`).join('')}<input class="pc-note w-note" placeholder="${r.options?.length ? '或者写一句' : '写一句回答'}" autocomplete="off" aria-label="回答"><button class="link-quiet" data-act="w-ans">答</button></div></section>`
    : '').join('');
}

// 往一件事里补一句（12-22 用户：「任务发出去我就只能看，想临时加一点东西也没办法」）：
// 正在做的人下一步之前看到；没在做就当场派给他；也可以只记一笔
const tellTo = new Map();   // 事 → 选了谁
const doingOn = id => [...(nowInfo.stops || []).filter(r => r.work === id).map(r => ({ id: r.id, bot: r.botName, title: runTask(r, 40), act: runAct(r.id) })),
  ...(nowInfo.away || []).filter(j => j.work?.id === id).map(j => ({ id: j.id, bot: j.bot, title: j.title, act: jobAct(j.id, j.action), queued: j.state === 'queued', ask: j.state === 'ask' }))];
const doingHtml = id => doingOn(id).map(d => `<div class="tell-now">${avatar(d.bot, 'xs')}<b>${esc(d.bot)}</b><span title="${esc(d.title)}">${d.queued ? '排队' : d.ask ? '等回答' : '在做'}：${esc(d.title)}</span>${d.act.replace(sayAct(d.id), '')}</div>`).join('');
function tellOptions(p, w) {
  const id = w.id;
  const on = doingOn(id).filter(d => !d.ask), rest = window.MassPosts?.crew(p.id) || [];
  const list = [...on.map(d => ({ v: `say:${d.id}`, t: `${d.bot} · 在做` })), ...rest.filter(b => !on.some(d => d.bot === b.name)).map(b => ({ v: `bot:${b.id}`, t: `${b.name}${b.post ? ` · ${b.post}` : ''}` })), { v: '', t: '只记一笔' }];
  const was = tellTo.get(id), last = [...(w.events || [])].reverse().map(e => rest.find(b => b.name === e.who)).find(Boolean);   // 没人在做：默认说给刚做过这件事的
  const pick = list.some(o => o.v === was) ? was : on.length ? list[0].v : last ? `bot:${last.id}` : '';
  return `<select class="tell-to" data-work="${esc(id)}" aria-label="说给谁">${list.map(o => `<option value="${esc(o.v)}"${o.v === pick ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
}
async function tellWork(id, to, text) {
  const [how, who] = String(to || '').split(':');
  if (how === 'say') { await call(window.mass.sayTask(who, text)); toast('送过去了，它下一步之前就能看到'); }
  else if (how === 'bot') { const r = await call(window.mass.tellWork(who, id, text)); toast(`派给${r.name}了`); }
  else await call(window.mass.logWork(proj.id, id, { who: '你', kind: '备注', text }));
}
$('#project').addEventListener('change', e => { if (e.target.matches('.tell-to')) tellTo.set(e.target.dataset.work, e.target.value); });

function workHtml(p, w, piece) {
  const ev = () => [...w.events].reverse().map(e => {
    const key = `${w.id}/${e.id}`;
    const open = evOpen.has(key);
    const u = e.usage ? [e.usage.model ? modelLabel(e.usage.model) : '', usageText(e.usage)].filter(Boolean).join(' · ') : '';
    const ref = EV_REF(e);
    return `<div class="ev ${open ? 'open' : ''}" data-key="${esc(key)}">
      <div class="ev-row ${e.local || e.trace ? 'has-run' : ''}" ${e.local ? `data-act="p-ev" data-bot="${esc(e.local)}" data-run="${esc(e.ref.run)}"` : e.trace ? 'data-act="p-ev"' : ''}>
        ${avatar(e.who, 'xs')}<span class="ev-who">${esc(nameOf(e.who))}</span><span class="ev-kind">${esc(e.kind)}</span>
        <span class="ev-text ${e.kind === '提交' ? 'keep-lines' : ''}">${esc(String(e.text).replace(/(?<!\*)\*\*(?!\*)/g, ''))}${ref ? ` <span class="ev-ref">${esc(ref)}</span>` : ''}${u ? ` <span class="ev-ref">${esc(u)}</span>` : ''}</span>
        ${e.action ? jobAct(e.ref.job, e.action) : ''}<span class="run-time">${when(e.at)}</span>${e.local || e.trace ? '<span class="ev-more">›</span>' : ''}
      </div>
      ${open && e.local ? `<div class="tl-box ev-trace" data-bot="${esc(e.local)}" data-run="${esc(e.ref.run)}"></div>` : open && e.trace ? `<div class="tl-box ev-trace" data-job="${esc(e.ref.job)}">${tlSteps(traceByJob.get(e.ref.job) || [], e.ref.job)}</div>` : ''}
    </div>`;
  }).join('');
  const title = proj.titleEditing ? `<input class="work-title work-title-input" value="${esc(w.title)}" autocomplete="off" aria-label="标题">` : `<h1 class="work-title" data-act="p-title">${esc(w.title)}</h1>`;
  return window.MassSteps.page(p, w, piece, { title, record: () => ev(), waits: `${waitsHtml(w)}${sendRows(w, ['ready', 'unsure'], 'button primary')}`, topic: piece && !piece.piece && w.status !== 'done' && w.v.steps.every(s => s.state === 'todo') ? '<div class="wk-form"><input class="pc-topic" placeholder="写成稿子：想写什么、一定要讲到什么" autocomplete="off" aria-label="想写什么"><button class="button primary" data-act="pc-start">起大纲</button></div>' : '', foot: `${proj.raw ? '<button class="link-quiet" data-act="p-raw">回审稿桌</button>' : ''}<span>${esc(nameOf(w.by))} 提出</span>` });
}

async function loadEvTraces() {
  for (const box of document.querySelectorAll('#project .ev-trace')) {
    const key = `${box.dataset.bot}:${box.dataset.run}`;
    try {
      const job = box.dataset.job;
      if (job) {   // 派到别台的：随同步会变，每次都重取；上次的先留在画面上
        const steps = await call(window.mass.jobTrace(job));
        traceByJob.set(job, steps);
        if (box.isConnected) box.innerHTML = tlSteps(steps, job);
        continue;
      }
      let t = traceByRun.get(key);
      if (!t) { t = await call(window.mass.runTrace(box.dataset.bot, box.dataset.run)); traceByRun.set(key, t); }
      // 交回的全文（只有一行时事件里已经是全文，不重复）
      const full = String(t.text || '').trim().includes('\n') ? `<div class="ev-full">${esc(t.text.trim().replace(/(?<!\*)\*\*(?!\*)/g, ''))}</div>` : '';
      if (box.isConnected) box.innerHTML = full + (t.steps.length ? tlSteps(t.steps, key) : '');
    } catch { /* 没有记录就不显示 */ }
  }
}

$('#projects').addEventListener('click', e => { const b = e.target.closest('.proj-item'); if (b) openProject(b.dataset.id); });
$('#new-project').addEventListener('click', async () => {
  try {
    let name = '新项目', n = 1;
    while (projects.some(p => p.name === name)) name = `新项目 ${++n}`;
    const p = await call(window.mass.saveProject({ name, dirs: [], scope: null }));
    await loadProjects();
    openProject(p.id, null, true);
  } catch (error) { toast(error.message); }
});

$('#project').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'job-act') return doJobAct(b);
  const p = projects.find(x => x.id === proj.id);
  try {
    if (act === 'p-new') return $('#new-project').click();
    if (act === 'p-goto') { const to = projects.find(x => x.id === b.dataset.id); if (b.dataset.work && to) window.MassGame?.go(to.room, to.id); return openProject(b.dataset.id, b.dataset.work || null); }
    if (act === 'p-edit') { projScopes = await call(window.mass.projectScopes()); proj.editing = true; return renderProject(); }
    if (act === 'p-cancel') { proj.editing = false; proj.confirmDel = false; return renderProject(); }
    if (act === 'p-del') {
      if (!proj.confirmDel) { proj.confirmDel = true; return renderProject(); }
      await call(window.mass.removeProject(p.id));
      proj = { id: null, work: null, editing: false, tab: '', mem: null, confirmDel: false };
      await loadProjects();
      $('#inbox-link').click();
      return;
    }
    if (act === 'p-git') return window.MassGit.open();
    if (act === 'p-rel') return window.MassRelease.open(b.dataset.tab, b.dataset.id);
    if (act === 'p-tab') { proj.tab = b.dataset.tab; proj.editing = false; return renderProject(); }
    if (act === 'p-mem') { proj.mem = { kind: b.dataset.kind, q: proj.mem?.q || '', open: null }; return renderProject(); }
    if (act === 'p-mem-back') { proj.mem = null; return renderProject(); }
    if (act === 'p-mem-open') { const id = b.closest('.mem-item').dataset.id; proj.mem.open = proj.mem.open === id ? null : id; return renderProject(); }
    if (act === 'p-rule') {
      brainTab = '现行'; brainKind = ''; brainOpen = b.dataset.id; brainFocus = b.dataset.id; brainEditing = null;
      $('#brain-q').value = '';
      current = null; showView('brain'); renderBots(); renderProjects();
      await loadBrain();
      $('#brain-list').scrollTop = 0;
      return;
    }
    if (act === 'pc-start') { const t = $('#project .pc-topic').value; b.disabled = true; b.textContent = '正在起大纲…'; try { await call(window.mass.pieceOutline(p.id, proj.work, t)); } finally { b.disabled = false; b.textContent = '起大纲'; } await loadProjects(); return; }
    if (act === 'p-raw') { proj.raw = false; return renderProject(); }
    if (act === 'p-work') { proj.raw = false; proj.work = b.dataset.work; await renderProject(); $('#project').scrollTop = 0; return; }
    if (act === 'p-back') { proj.work = null; proj.raw = false; proj.titleEditing = false; return renderProject(); }
    if (act === 'p-title') { proj.titleEditing = true; return renderProject(); }
    if (act === 'p-add') { proj.adding = !proj.adding; return renderProject(); }
    if (act === 'p-ev') {
      const key = b.closest('.ev').dataset.key;
      if (evOpen.has(key)) evOpen.delete(key); else evOpen.add(key);
      return renderProject();
    }
    if (act === 'w-ans') {
      const box = b.closest('.w-ask'), a = b.dataset.a || box.querySelector('.w-note')?.value || '';
      if (!a.trim()) return toast('写一句回答');
      await call(window.mass.reply(box.dataset.bot, box.dataset.run, a.trim()));
      await loadInbox(); await loadProjects(); return;
    }
    if (act === 'pc-ok') { await call(window.mass.approvePiece(p.id, proj.work)); await loadProjects(); return; }
    if (act === 'pc-no') {
      const r = await call(window.mass.rejectPiece(p.id, proj.work, $('#project .pc-note')?.value || ''));
      toast(r.sent ? `打回了，已交给${r.sent}改` : `打回了${r.why ? `，但没交给主笔：${r.why}` : ''}`);
      await loadProjects(); return;
    }
    if (act === 'pc-edit') { const who = await call(window.mass.pieceToEditor(p.id, proj.work)); toast(`交给${who}了，填好会叫你去点发布`); await loadProjects(); return; }
    if (act === 'pc-sure') { await call(window.mass.pieceSure(p.id, proj.work, b.dataset.platform, b.dataset.sent === '1')); await loadProjects(); return; }
    if (act === 'pc-open') { e.preventDefault(); window.mass.openPieceLink(b.getAttribute('href')); return; }
    if (act === 'p-finish') {
      const id = proj.work, { piece, left } = await call(window.mass.workLeft(id)), doing = [...new Set(doingOn(id).map(d => d.bot))];
      if (piece && (left.length || doing.length) && proj.finish !== id) {   // 没发完就先说一声，再点一次才算
        proj.finish = id;
        b.textContent = '还是做完';
        toast([left.length ? `还没标已发布：${left.join('、')}` : '', doing.length ? `${doing.join('、')}还在做` : ''].filter(Boolean).join('；'));
        setTimeout(() => { if (proj.finish === id) proj.finish = ''; if (b.isConnected && b.textContent === '还是做完') b.textContent = b.dataset.name || '完成'; }, 12000);
        return;
      }
      proj.finish = '';
      await call(window.mass.doneWork(p.id, id, { who: '你' }));
      if (piece) toast('做完了。图片和视频十来分钟后自动清掉，要留就点「重开」');
      await loadProjects(); return;
    }
    if (act === 'p-reopen') { await call(window.mass.reopenWork(p.id, proj.work, { who: '你' })); await loadProjects(); return; }
  } catch (error) { toast(error.message); }
});
$('#project').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  try {
    if (f.matches('.proj-edit')) {
      // 只送改过的那几台，没碰的不写回去
      const places = Object.fromEntries([...f.querySelectorAll('textarea[data-device]')].filter(t => t.value !== t.defaultValue).map(t => [t.dataset.device, t.value.split('\n')]));
      await call(window.mass.saveProject({ id: f.dataset.id, name: f.name.value, places, scope: f.scope.value || null, ...(f.look ? { look: f.look.value } : {}), ...(f.maint ? { maint: f.maint.value === '1' } : {}) }));
      proj.editing = false;
      await loadProjects();
    }
  } catch (error) { toast(error.message); }
});
$('#project').addEventListener('keydown', async e => {
  if (e.key === 'Escape' && e.target.matches('.work-title-input, .new-work')) { proj.titleEditing = false; proj.adding = false; renderProject(); return; }
  if (e.key === 'Enter' && !e.isComposing && e.target.matches('.work-title-input')) {
    e.preventDefault();
    const title = e.target.value.trim();
    proj.titleEditing = false;
    try { if (title) await call(window.mass.renameWork(proj.id, proj.work, title)); await loadProjects(); }
    catch (error) { toast(error.message); }
    return;
  }
  if (e.key === 'Enter' && !e.isComposing && e.target.matches('.new-work')) {
    e.preventDefault();
    const title = e.target.value.trim();
    if (!title) return;
    proj.adding = false;
    try {
      const w = await call(window.mass.startWork(proj.id, { title, by: '你' }));
      proj.work = w.id;
      await loadProjects();
      $('#project').scrollTop = 0;
    } catch (error) { toast(error.message); }
    return;
  }
});
$('#project').addEventListener('toggle', e => {
  if (e.target.matches('.tl-sub')) { const k = e.target.dataset.k; if (e.target.open) openSubs.add(k); else openSubs.delete(k); }
}, true);

// 收件箱卡片上的「项目 · 事」点进那件事
async function jumpToWork(projectId, workId) {
  if (!findProject(projectId)) await loadProjects();
  openProject(projectId, workId);
}

// 这一轮的流式输出：文字接在最后一段 bot 消息上，工具一条一行
function liveText(id) {
  let state = live.get(id);
  if (!state) { state = { text: null, buffer: '' }; live.set(id, state); }
  return state;
}

window.mass.onEvent(e => {
  if (e.type === 'chatReset') { if (e.botId === current && view === 'chat') selectBot(current); return; }
  if (e.type === 'update') { refreshVersion(); return; }
  if (e.type === 'features') { window.mass.features().then(r => r.ok && showFeatures(r.value)); return; }
  if (e.type === 'files') { filesSoon(); return; }
  if (e.type === 'sync-step') { showSyncStep(e.step, e.state); return; }
  if (e.type === 'synced') {
    if (view === 'settings' && document.activeElement?.id !== 's-note') refreshDevices();   // 别的电脑可能刚登记上来
    loadProjects(); loadBots().then(() => { loadInbox(); if (current && view === 'chat' && panel) loadPanel(); }); refreshAccount();
    // 「每台电脑」的 bot：别台刚说的同步过来了，没在出字就重新拿一遍对话
    const b = bots.find(x => x.id === current);
    if (b && b.device === '*' && view === 'chat' && !busy.has(current)) window.mass.open(current, false).then(r => { if (r.ok && current === b.id && !busy.has(current)) applyChat(r.value); });
    return;
  }
  // 两台直连：别台刚说完一句（马上，不等同步）→ 跟同步过来一样重拿对话；别台正在出字 → 末尾一条「在 X 上正在回复」
  if (e.type === 'thread') {
    if (e.botId === current && view === 'chat' && !busy.has(current)) window.mass.open(current, false).then(r => { if (r.ok && current === e.botId && !busy.has(current)) applyChat(r.value); });
    return;
  }
  if (e.type === 'remote-typing') {
    if (e.botId !== current || view !== 'chat') return;
    let el = $('#log .msg.remote.typing');
    if (!e.text) { el?.closest('.msg-row')?.remove(); return; }
    if (!el) { $('#log').insertAdjacentHTML('beforeend', botRow('', 'remote typing')); el = $('#log').lastElementChild.querySelector('.msg'); }
    el.innerHTML = `<div class="msg-from">在 ${esc(e.name)} 上 · 正在回复…</div>${md(e.text)}`;
    scrollDown();
    return;
  }
  if (e.type === 'github') { refreshAccount(); return; }
  if (e.type === 'showInbox') { $('#inbox-link').click(); return; }
  if (e.type === 'changed') { loadInbox(); loadProjects(); if (e.botId === current && panel) loadPanel(); if (view === 'chat') loadDeeds(); return; }
  if (e.type === 'busy') { setBusy(e.botId, true); return; }
  if (e.type === 'idle') {
    setBusy(e.botId, false);
    live.delete(e.botId);
    if (e.botId === current) {
      renderLog(e.messages || []);
      if (e.error) $('#log').insertAdjacentHTML('beforeend', `<div class="msg error">${esc(e.error)}</div>`);
      loadPanel();
    }
    return;
  }
  if (e.botId !== current) return;
  const state = liveText(e.botId);
  if (e.type === 'delta') {
    if (!state.text) {
      $('#log').insertAdjacentHTML('beforeend', botRow('', 'enter'));
      state.text = $('#log').lastElementChild.querySelector('.msg');
      state.buffer = '';
    }
    state.buffer += e.text;
    state.text.innerHTML = md(state.buffer);
  } else if (e.type === 'tool') {
    state.text = null;
    let g = $('#log').lastElementChild;
    if (!g?.matches('.tools')) { $('#log').insertAdjacentHTML('beforeend', toolsHtml([])); g = $('#log').lastElementChild; g.classList.add('enter'); }
    g.insertAdjacentHTML('beforeend', toolHtml({ id: e.id, name: e.name, args: e.args, result: null }));
    syncTools(g);
  } else if (e.type === 'toolDone') {
    const el = [...document.querySelectorAll('[data-tool]')].find(x => x.dataset.tool === e.id);
    if (el) {
      el.classList.remove('running');
      el.classList.add(e.isError ? 'failed' : 'done');
      el.querySelector('.tool-result').textContent = e.result;
      const g = el.closest('.tools');
      if (g) syncTools(g);
    }
  }
  scrollDown();
});

async function sendMessage() {
  const text = $('#input').value.trim();
  const id = current;
  const list = attachments.get(id) || [];
  const images = list.filter(x => x.kind !== 'file');
  const docs = list.filter(x => x.kind === 'file');
  if ((!text && !list.length) || !id) return;
  $('#input').value = '';
  attachments.delete(id);
  renderAttach();
  autosize();
  $('#log').insertAdjacentHTML('beforeend', itemHtml({ kind: 'user', text, images: images.map(x => x.id), docs: docs.map(x => ({ id: x.id, name: x.name })) }));
  $('#log').lastElementChild?.classList.add('enter');
  loadShotThumbs();
  liveText(id).text = null;
  scrollDown();
  try { await call(window.mass.send(id, text, images.map(x => x.id), docs.map(x => x.id))); }
  catch (error) {
    if (list.length) {   // 没发出去：图和文件挂回输入框，字也放回去
      attachments.set(id, [...list, ...(attachments.get(id) || [])]);
      if (id === current && !$('#input').value) { $('#input').value = text; autosize(); }
      renderAttach();
    }
    $('#log').insertAdjacentHTML('beforeend', `<div class="msg error">${esc(error.message)}</div>`);
  }
}

// ---------------------------------------------------------------- 聊天里截图 / 贴图和文件
const attachments = new Map();   // bot 编号 → [{ kind: 'image', id, thumb } | { kind: 'file', id, name, size }]，挂在输入框上还没发的
let shotSetup = { ready: false, key: '' };
const MAX_ATTACH_BYTES = 30 * 1024 * 1024;
const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|bmp)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const isImageFile = file => IMAGE_MIME.test(file.type || '') || IMAGE_EXT.test(file.name || '');
function fmtSize(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function renderAttach() {
  const list = attachments.get(current) || [];
  $('#attach').hidden = !list.length;
  $('#attach').innerHTML = list.map(x => x.kind === 'file'
    ? `<span class="attach-item file"><i class="ico">${ico('file')}</i><span class="attach-name">${esc(x.name)}</span><span class="attach-size">${esc(fmtSize(x.size))}</span><button type="button" data-drop="${esc(x.id)}" data-kind="file" aria-label="去掉">${ico('close')}</button></span>`
    : `<span class="attach-item"><img alt="" data-id="${esc(x.id)}"><button type="button" data-drop="${esc(x.id)}" data-kind="image" aria-label="去掉">${ico('close')}</button></span>`
  ).join('');
  for (const x of list) if (x.kind !== 'file') {
    const img = $('#attach').querySelector(`img[data-id="${CSS.escape(x.id)}"]`);
    if (img) img.src = shotThumbs.get(x.id) || x.thumb || '';
  }
  $('#composer').classList.toggle('has-text', !!$('#input').value.trim() || !!list.length);
  $('#shot').hidden = !shotSetup.ready;
}

function addAttachment(id, image) {
  const item = image.kind ? image : { kind: 'image', ...image };
  if (item.kind !== 'file' && item.thumb) shotThumbs.set(item.id, item.thumb);
  attachments.set(id, [...(attachments.get(id) || []), item]);
  renderAttach();
}

async function addFiles(id, files) {
  if (!id) return;
  for (const file of [...files]) {
    if (!file) continue;
    if (file.size > MAX_ATTACH_BYTES) { toast(`${file.name || '文件'} 太大了（最多 30MB）`); continue; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (id !== current) return;
      if (isImageFile(file)) {
        const image = await call(window.mass.shotPaste(id, bytes));
        if (id !== current) { window.mass.shotDrop(id, image.id); return; }
        addAttachment(id, { kind: 'image', ...image });
      } else {
        const doc = await call(window.mass.fileAdd(id, file.name || 'file', bytes));
        if (id !== current) { window.mass.fileDrop(id, doc.id); return; }
        addAttachment(id, { kind: 'file', ...doc });
      }
    } catch (error) { toast(error.message); }
  }
  if (id === current) $('#input').focus();
}

async function shootToChat() {
  const id = current;
  if (!id || !shotSetup.ready) return;
  try {
    const image = await call(window.mass.shotCapture(id));
    if (image) addAttachment(id, image);
  } catch (error) { toast(error.message); }
  if (id === current) $('#input').focus();
}

/** 按下的组合键写成「Ctrl+Shift+A」；不算快捷键的（光修饰键、光一个字母）返回 '' */
function keyCombo(e) {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return '';
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean);
  if (!mods.length && !/^F\d+$/.test(e.key)) return '';
  const key = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key;
  return [...mods, key].join('+');
}

$('#shot').addEventListener('click', shootToChat);
document.addEventListener('keydown', e => {
  if (view !== 'chat' || !current || $('#composer').hidden || e.repeat || e.isComposing || document.querySelector('dialog[open]')) return;
  if (!shotSetup.key || keyCombo(e) !== shotSetup.key) return;
  e.preventDefault();
  shootToChat();
});
$('#attach').addEventListener('click', e => {
  const b = e.target.closest('[data-drop]');
  if (!b || !current) return;
  if (b.dataset.kind === 'file') window.mass.fileDrop(current, b.dataset.drop);
  else window.mass.shotDrop(current, b.dataset.drop);
  attachments.set(current, (attachments.get(current) || []).filter(x => x.id !== b.dataset.drop));
  renderAttach();
  $('#input').focus();
});
$('#file').addEventListener('click', () => { if (current) $('#file-input').click(); });
$('#file-input').addEventListener('change', e => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (current && files.length) addFiles(current, files);
});
// 粘贴带文件（截图、复制的图片、文件）；带文字的（从表格、网页复制的）照常粘文字
document.addEventListener('paste', e => {
  if (view !== 'chat' || !current || $('#composer').hidden || document.querySelector('dialog[open]')) return;
  const dt = e.clipboardData;
  if (!dt) return;
  const files = [...(dt.files || [])];
  if (!files.length) files.push(...[...(dt.items || [])].filter(x => x.kind === 'file').map(x => x.getAsFile()).filter(Boolean));
  if (!files.length) return;
  const target = e.target;
  if (target && target !== $('#input') && target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (dt.getData('text/plain') && files.every(isImageFile)) return;
  e.preventDefault();
  addFiles(current, files);
});
// 拖文件进聊天窗口
const chatDrop = $('#chat');
chatDrop.addEventListener('dragover', e => {
  if (view !== 'chat' || !current || $('#composer').hidden || !Array.from(e.dataTransfer?.types || []).includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  chatDrop.classList.add('dropping');
});
chatDrop.addEventListener('dragleave', e => {
  if (!chatDrop.contains(e.relatedTarget)) chatDrop.classList.remove('dropping');
});
chatDrop.addEventListener('drop', e => {
  chatDrop.classList.remove('dropping');
  if (view !== 'chat' || !current || $('#composer').hidden || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  addFiles(current, [...e.dataTransfer.files]);
});
window.mass.features().then(r => { if (r.ok) applyShotSetup(r.value); });

function applyShotSetup(f) {
  shotSetup = f.screenshot && f.shotReady ? { ready: true, key: f.chatShotKey } : { ready: false, key: '' };
  renderAttach();
}

function autosize() {
  const input = $('#input');
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 200) + 'px';
  input.style.overflowY = input.scrollHeight > 200 ? 'auto' : 'hidden';
}

// ---------------------------------------------------------------- bot 编辑
// 同名的两台（比如装好的和开发版）带上编号区分
function deviceLabel(d, all) {
  if (d.id === '*') return d.name;
  const twin = all.some(x => x.id !== d.id && x.name === d.name);
  return d.name + (twin && d.id ? ` ${d.id}` : '') + (d.id === appState.device.id ? ' · 本机' : '');
}

// 路径框显示选中那台上的路径，只有本机的可改
let myPathsDraft = null;   // 换去看别台再换回来，本机这边改了一半的还在
function showBotPaths() {
  let id = $('#f-device').value;
  if (id === '*') id = appState.device.id;   // 每台电脑：路径还是每台各设各的，这里改的是本机的
  const mine = id === appState.device.id;
  const saved = editing?.at?.[id] || { workdir: '', allow: [] };
  const v = mine && myPathsDraft ? myPathsDraft : saved;
  $('#f-workdir').value = v.workdir;
  allowDraft = [...v.allow];
  for (const el of [$('#f-workdir'), $('#f-pick'), $('#f-allow-add')]) el.disabled = !mine;
  $('#f-pick').hidden = $('#f-allow-add').hidden = !mine;
  renderAllow();
}

// 职业和装备（12-18）：RPG 背包。选职业带一套默认装备；身上的格子点一下卸下，工具房的格子点一下装上；鼠标停在哪件，下面一行写它是干什么的
let botPost = null, gearDraft = null, bagTab = '', bagSel = '', wornPage = 0, shelfPage = 0;
const PAGE = 12;   // 身上 4×3、工具房 6×2，放不下就翻页（不滚动）
const pager = (kind, page, pages) => pages > 1 ? `<span class="bag-pager"><button type="button" class="bag-pg" data-pg="${kind}" data-d="-1" ${page ? '' : 'disabled'} aria-label="上一页">‹</button>${page + 1}/${pages}<button type="button" class="bag-pg" data-pg="${kind}" data-d="1" ${page < pages - 1 ? '' : 'disabled'} aria-label="下一页">›</button></span>` : '';
const BAG_ROWS = 3, BAG_COLS = 4;   // 身上 3×4、工具房每页 3×4，不滚动
function gearIcon(g) {
  return `<img class="bag-img" src="../assets/gear/${esc(g.id)}.png" alt="" draggable="false" data-ph="${esc([...g.name][0] || '?')}">`;
}
// 还没画图的装备：格子里放名字第一个字（页面不许内联 onerror，用捕获阶段的 error）
document.addEventListener('error', e => {
  const img = e.target;
  if (img?.classList?.contains('bag-img')) img.replaceWith(Object.assign(document.createElement('span'), { className: 'bag-ph', textContent: img.dataset.ph }));
}, true);
function renderGearPick() {
  const cat = appState.gear || { jobs: [], items: [], limits: [], talk: [] };
  const d = gearDraft, byId = new Map(cat.items.map(g => [g.id, g]));
  const fromJobs = new Set(cat.jobs.filter(j => d.jobs.has(j.id)).flatMap(j => j.gear));
  const on = [...new Set([...fromJobs, ...d.gearAdd])].filter(id => !d.gearOff.has(id) && byId.has(id));
  const chip = (kind, id, name, pressed, title = '') => `<button type="button" class="gp-chip ${kind === 'job' ? 'bd-badge' : 'bd-pill'}" data-kind="${kind}" data-id="${esc(id)}" aria-pressed="${pressed}" title="${esc(title)}">${esc(name)}</button>`;
  const slot = (g, where) => g ? `<button type="button" class="bag-slot${bagSel === g.id ? ' sel' : ''}" data-kind="${where}" data-id="${esc(g.id)}" aria-label="${esc(g.name)}">${gearIcon(g)}</button>` : '<span class="bag-slot empty"></span>';
  $('#f-jobs').innerHTML = cat.jobs.map(j => chip('job', j.id, j.name, d.jobs.has(j.id), j.gear.length ? `带 ${j.gear.length} 件装备` : '还没有装备：做过几次后从实际做法里长出来')).join('');
  // 身上：放不下就分页（一般用不到）
  const cap = BAG_ROWS * BAG_COLS, mine = on.map(id => byId.get(id));
  const wPages = Math.max(1, Math.ceil(mine.length / PAGE)); wornPage = Math.min(wornPage, wPages - 1);
  $('#f-gear').innerHTML = Array.from({ length: cap }, (_, i) => slot(mine[wornPage * PAGE + i], 'gear')).join('');
  $('#bag-n').innerHTML = `${mine.length} 件${pager('worn', wornPage, wPages)}`;
  const face = window.MassGame?.faceOf?.(editing?.name || '') ?? (editing ? 0 : bots.length % 6);
  $('#bd-char').src = LITE ? picOf(face) : `../assets/team/c/char_${face}.png`; $('#bd-char').hidden = LITE && !editing;   // 新来的还没编号，定不了是哪颗
  // 工具房：按组分页
  const groups = [...new Set([...cat.jobs.map(j => j.name), ...cat.items.map(g => g.group)])].filter(gr => cat.items.some(g => g.group === gr));   // 按职业的顺序
  if (!groups.includes(bagTab)) bagTab = groups[0] || '';
  $('#bag-tabs').innerHTML = groups.map(gr => `<button type="button" class="bag-tab" data-tab="${esc(gr)}" aria-pressed="${gr === bagTab}">${esc(gr)}</button>`).join('');
  const shelfAll = cat.items.filter(g => g.group === bagTab);
  const sPages = Math.max(1, Math.ceil(shelfAll.length / PAGE)); shelfPage = Math.min(shelfPage, sPages - 1);
  const shelf = shelfAll.slice(shelfPage * PAGE, shelfPage * PAGE + PAGE);
  $('#bag-spg').innerHTML = pager('shelf', shelfPage, sPages);
  $('#bag-shelf').innerHTML = Array.from({ length: PAGE }, (_, i) => {
    const g = shelf[i];
    return g ? slot(g, 'shelf').replace('class="bag-slot', `class="bag-slot${on.includes(g.id) ? ' worn' : ''}`) : '<span class="bag-slot empty"></span>';
  }).join('');
  const g = byId.get(bagSel);
  $('#bag-info').innerHTML = g ? `<b>${esc(g.name)}</b>　${esc(g.in)} → ${esc(g.out)}<span class="bag-hint">${on.includes(g.id) ? '点身上那格卸下' : '点一下装上'}</span>` : '<span class="bag-hint">鼠标停在道具上看它管什么活；点身上的卸下，点工具房的装上</span>';
  $('#f-limits').innerHTML = cat.limits.map(l => chip('limit', l.id, l.name, d.limits.has(l.id))).join('');
  $('#f-talk').innerHTML = cat.talk.map(t => chip('talk', t.id, t.name, d.talk.has(t.id))).join('');
}
function botPage(name) {
  for (const t of document.querySelectorAll('#bot-dialog .bd-tab')) t.setAttribute('aria-pressed', String(t.dataset.page === name));
  for (const p of document.querySelectorAll('#bot-dialog .bd-page')) p.hidden = p.dataset.page !== name;
}
$('#bot-dialog').addEventListener('click', e => {
  const pg = e.target.closest('.bd-tab');
  if (pg) { botPage(pg.dataset.page); return; }
  if (!gearDraft) return;
  const tab = e.target.closest('.bag-tab');
  if (tab) { bagTab = tab.dataset.tab; shelfPage = 0; renderGearPick(); return; }
  const pgBtn = e.target.closest('.bag-pg');
  if (pgBtn) { if (pgBtn.dataset.pg === 'worn') wornPage += +pgBtn.dataset.d; else shelfPage += +pgBtn.dataset.d; renderGearPick(); return; }
  const b = e.target.closest('.gp-chip, .bag-slot[data-id]');
  if (!b) return;
  const { kind, id } = b.dataset, d = gearDraft;
  const flip = set => set.has(id) ? set.delete(id) : set.add(id);
  if (kind === 'job') { if (botPost && !d.jobs.has(id)) d.jobs.clear(); flip(d.jobs); }   // 一个岗位一个职业
  else if (kind === 'limit') flip(d.limits);
  else if (kind === 'talk') flip(d.talk);
  else if (kind === 'gear') { if (d.gearAdd.has(id)) d.gearAdd.delete(id); else d.gearOff.add(id); }
  else if (kind === 'shelf') {
    if (b.classList.contains('worn')) { if (d.gearAdd.has(id)) d.gearAdd.delete(id); else d.gearOff.add(id); }
    else if (d.gearOff.has(id)) d.gearOff.delete(id); else d.gearAdd.add(id);
  }
  bagSel = kind === 'gear' || kind === 'shelf' ? id : bagSel;
  bagSel = ''; wornPage = 0; shelfPage = 0;
  botPage('gear');
  renderGearPick();
});
$('#bot-dialog').addEventListener('mouseover', e => {
  const b = e.target.closest('.bag-slot[data-id]');
  if (!b || !gearDraft || b.dataset.id === bagSel) return;
  bagSel = b.dataset.id;
  for (const x of document.querySelectorAll('#bot-dialog .bag-slot.sel')) x.classList.remove('sel');
  for (const x of document.querySelectorAll(`#bot-dialog .bag-slot[data-id="${CSS.escape(bagSel)}"]`)) x.classList.add('sel');
  const g = (appState.gear?.items || []).find(x => x.id === bagSel);
  if (g) $('#bag-info').innerHTML = `<b>${esc(g.name)}</b>　${esc(g.in)} → ${esc(g.out)}<span class="bag-hint">${b.dataset.kind === 'gear' || b.classList.contains('worn') ? '点一下卸下' : '点一下装上'}</span>`;
});

// 思考强度：只列这个模型真实支持的档位；不支持的隐藏下拉并说明，默认不设就照旧
const EFFORT_TEXT = { low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '超强', persistent: '持续' };
function renderEfforts(model, keep) {
  const list = appState.efforts?.[model] || [];
  const row = $('#f-effort-row'), sel = $('#f-effort'), none = $('#f-effort-none');
  row.hidden = !list.length;
  none.hidden = !!list.length;
  if (!list.length) { sel.innerHTML = ''; return; }
  const cur = list.includes(keep) ? keep : '';
  sel.innerHTML = '<option value="">默认（不设置）</option>' + list.map(v => `<option value="${esc(v)}">${esc(v)}${EFFORT_TEXT[v] ? ` · ${EFFORT_TEXT[v]}` : ''}</option>`).join('');
  sel.value = cur;
}

// 先选哪家，再选它的模型
let pickable = [];
function renderModelPick(chosen) {
  const e = $('#f-engine').value, list = pickable.filter(m => engineId(m) === e);
  $('#f-model').innerHTML = list.map(m => `<option value="${esc(m)}">${esc(modelShort(m, editing?.device))}${appState.outside?.includes(m) ? '（GOAT 外）' : ''}</option>`).join('');
  $('#f-model').value = list.includes(chosen) ? chosen : list[0] || '';
}
$('#f-engine').addEventListener('change', () => { renderModelPick(editing?.model); renderEfforts($('#f-model').value, $('#f-effort').value); });

async function openBotDialog(bot) {
  appState = await call(window.mass.state());   // 设备列表可能刚同步变过
  editing = bot;
  myPathsDraft = null;
  $('#bot-dialog-title').textContent = bot ? '编辑 bot' : '新建 bot';
  $('#f-name').value = bot?.name ?? '';
  $('#f-duty').value = bot ? bot.note ?? '' : '';
  // 在岗：背包里就是岗位的那一套，改了记在岗位上，换人来也用它
  botPost = bot?.post ? (await call(window.mass.posts())).find(p => p.id === bot.post.id) : null;
  const wear = botPost ? { ...botPost, jobs: botPost.job ? [botPost.job] : [] } : bot;
  $('#f-post').hidden = !botPost;
  if (botPost) $('#f-post').textContent = `在岗：${botPost.label}。职业和装备是岗位的，换人来也用这一套`;
  gearDraft = { jobs: new Set(wear?.jobs || []), gearAdd: new Set(wear?.gearAdd || []), gearOff: new Set(wear?.gearOff || []), limits: new Set(bot ? bot.limits || [] : ['no-system', 'no-password']), talk: new Set(bot ? bot.talk || [] : ['short', 'zh', 'conclusion']) };
  renderGearPick();
  // 同名的几条只留最近报到的那条：重装过的电脑会留下一条旧编号（12-18：两个 Mass-PC）。有 bot 绑着的旧编号照留，不然改不回来
  const bound = new Set(bots.map(b => b.device));
  const newest = new Map();
  for (const d of appState.devices) { const n = newest.get(d.name); if (!n || (d.lastSeen || '') > (n.lastSeen || '')) newest.set(d.name, d); }
  const devs = appState.devices.filter(d => newest.get(d.name) === d || bound.has(d.id) || d.id === appState.device.id).map(d => ({ id: d.id, name: d.name }));
  if (!devs.some(d => d.id === appState.device.id)) devs.push({ id: appState.device.id, name: appState.device.name });
  const at = bot ? bot.device : appState.device.id;
  devs.unshift({ id: '*', name: '每台电脑' });   // 哪台开着 Mass 就在哪台跑，对话各台连着（主管照 Grok Bot 做）
  if (!devs.some(d => d.id === at)) devs.push({ id: at, name: bot.deviceName });   // 每台电脑那项上面已经有了   // 绑的那台已经不在登记表里：留着这一项，才改得回来
  $('#f-device').innerHTML = devs.map(d => `<option value="${esc(d.id)}" ${d.id === at ? 'selected' : ''}>${esc(deviceLabel(d, devs))}</option>`).join('');
  $('#f-device').dataset.was = at;
  showBotPaths();
  const chosen = bot?.model || appState.runnable[0] || appState.models[0];
  $('#f-lead').checked = !!bot?.lead;
  // 机房「模型列表」里藏起来的不列；这个 bot 正在用的总留着，不然一打开设置就被换掉
  // 免费档只坐实习生办公室：在岗的按岗位列，没上岗的都列，选了免费档就是实习生
  const free = m => (appState.free || []).includes(engineId(m)), seat = bot?.lead ? 'other' : botPost?.room;
  pickable = appState.models.filter(m => m === chosen || (!(appState.hiddenModels || []).includes(m) && (!seat || (seat === 'intern') === free(m)) && !(free(m) && (appState.outside || []).includes(m))));
  const engines = Object.keys(ENGINES).filter(e => pickable.some(m => engineId(m) === e));
  $('#f-engine').innerHTML = engines.map(e => `<option value="${e}">${ENGINES[e]}${(appState.free || []).includes(e) ? '（免费，实习生）' : ''}${appState.keys?.[e] === false ? '（没填 key）' : ''}</option>`).join('');
  $('#f-engine').value = engineId(chosen);
  renderModelPick(chosen);
  renderEfforts(chosen, bot?.effort || '');
  $('#bot-error').textContent = '';
  const del = $('#bot-del');   // 删除：只有编辑已有的、不是主管的才有；点两次才删
  del.hidden = !bot || !!bot.lead;
  del.textContent = '删除';
  delete del.dataset.armed;
  const dlg = $('#bot-dialog');
  dlg.style.zoom = '';
  dlg.showModal();
  // 窗口不够高（比如 125% 缩放的小窗口）：整块按比例缩小，保存按钮不出框、不滚动
  const k = Math.min(1, (innerHeight - 16) / dlg.getBoundingClientRect().height, (innerWidth - 16) / dlg.getBoundingClientRect().width);
  if (k < 1) dlg.style.zoom = String(Math.floor(k * 100) / 100);
  $('#f-name').focus();
}

$('#f-model').addEventListener('change', () => renderEfforts($('#f-model').value, $('#f-effort').value));

// 弹窗里「取消」排在「保存」前面，浏览器把回车当成点第一个按钮：填完名字一回车就关了、什么都没存（12-22 用户：改名字一直失败）
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented || !e.target.matches?.('dialog form input')) return;
  const save = e.target.form?.querySelector('button[value="save"]');
  if (save) { e.preventDefault(); e.target.form.requestSubmit(save); }
});

// 弹窗点外面也能关（12-22 用户）。按下和松开都在外面才算：在框里拖选文字、松手拖出去的不算。
// 改过还没保存的先提醒一下，再点一次才关
{
  const outside = e => { const d = e.target; if (d.tagName !== 'DIALOG' || !d.open) return null; const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom ? d : null; };
  let down = null;
  const touch = e => { const d = e.target.closest?.('dialog'); if (d) { d.dataset.touched = '1'; delete d.dataset.warned; } };
  document.addEventListener('pointerdown', e => { down = outside(e); }, true);
  document.addEventListener('input', touch, true);
  document.addEventListener('click', e => {
    if (e.target.closest?.('.bd-pill, #bot-dialog [data-kind], #f-allow button, #f-allow-add, #f-pick')) touch(e);
    const d = outside(e);
    if (!d || d !== down) return;
    const err = d.querySelector('.error'), save = d.querySelector('button[value="save"]');
    if (save && err && d.dataset.touched && !d.dataset.warned) { d.dataset.warned = '1'; err.textContent = '改了还没保存，再点一次外面就不要了'; return; }
    d.close();
  }, true);
  document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG') { delete e.target.dataset.touched; delete e.target.dataset.warned; } }, true);
}

$('#bot-form').addEventListener('submit', async event => {
  if (event.submitter?.value !== 'save') return;
  event.preventDefault();
  if (!$('#f-name').value.trim()) { botPage('gear'); $('#f-name').focus(); $('#bot-error').textContent = '先起个名字'; return; }
  const g = gearDraft;
  const input = { name: $('#f-name').value, note: $('#f-duty').value, ...(botPost ? { jobs: editing.jobs, gearAdd: editing.gearAdd, gearOff: editing.gearOff } : { jobs: [...g.jobs], gearAdd: [...g.gearAdd], gearOff: [...g.gearOff] }), limits: [...g.limits], talk: [...g.talk], workdir: $('#f-workdir').value, model: $('#f-model').value, effort: $('#f-effort').value, allow: allowDraft, lead: $('#f-lead').checked };
  const device = $('#f-device').value;
  if (!editing || device !== $('#f-device').dataset.was) input.device = device;   // 没动就不送：老 bot 保持没绑
  try {
    const bot = editing ? await call(window.mass.updateBot(editing.id, input)) : await call(window.mass.createBot(input));
    if (botPost) await call(window.mass.savePost({ ...botPost, job: [...g.jobs][0] || '', gearAdd: [...g.gearAdd], gearOff: [...g.gearOff] }));
    $('#bot-dialog').close();
    await loadBots();
    if (view === 'hr') MassHr.load(); else selectBot(bot.id);   // 从花名册点开的，存完留在花名册
  } catch (error) { $('#bot-error').textContent = error.message; }
});

$('#bot-del').addEventListener('click', async () => {
  const del = $('#bot-del');
  if (!editing) return;
  if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = `再点一次删除「${editing.name}」`; return; }
  try {
    await call(window.mass.removeBot(editing.id));
    $('#bot-dialog').close();
    if (current === editing.id) current = null;
    await loadBots();
    if (view === 'hr') MassHr.load(); else if (bots[0]) selectBot(bots[0].id);
    toast(`删了「${editing.name}」，在数据目录的回收站里还找得回来`);
  } catch (error) { $('#bot-error').textContent = error.message; del.textContent = '删除'; delete del.dataset.armed; }
});

function renderAllow() {
  const mine = ['*', appState.device.id].includes($('#f-device').value);
  $('#f-allow').innerHTML = allowDraft.map((p, i) => `<div class="allow-row"><span>${esc(p)}</span>${mine ? `<button type="button" class="link-quiet" data-i="${i}" aria-label="去掉">×</button>` : ''}</div>`).join('');
}
let shownDevice = null;
$('#f-device').addEventListener('focus', () => { shownDevice = $('#f-device').value; });
$('#f-device').addEventListener('change', () => {
  if (shownDevice === appState.device.id || shownDevice === '*') myPathsDraft = { workdir: $('#f-workdir').value, allow: [...allowDraft] };
  shownDevice = $('#f-device').value;
  showBotPaths();
});
$('#f-allow').addEventListener('click', e => {
  const b = e.target.closest('[data-i]');
  if (b) { allowDraft.splice(+b.dataset.i, 1); renderAllow(); }
});
$('#f-allow-add').addEventListener('click', async () => {
  const dir = await call(window.mass.chooseFolder());
  if (dir && !allowDraft.includes(dir)) { allowDraft.push(dir); renderAllow(); }
});

$('#f-pick').addEventListener('click', async () => {
  const dir = await call(window.mass.chooseFolder());
  if (dir) $('#f-workdir').value = dir;
});

// ---------------------------------------------------------------- 设置
function renderDevices(state) {
  // 一台设备一张卡：名字、能用的模型、（本机）装了的工具和给 bot 看的备注
  const chips = list => list.map(x => `<span class="chip">${esc(x)}</span>`).join('');
  $('#s-devices').innerHTML = state.devices.map(d => {
    const me = d.id === state.device.id;
    const models = d.models.filter(m => !(state.hiddenModels || []).includes(m)).map(modelLabel);
    const line = (k, v) => `<div class="dev-line"><span class="dev-k">${k}</span><span class="dev-v">${v}</span></div>`;
    let body = line('模型', models.length ? chips(models) : '<span class="muted">没有可用模型</span>');
    if (me) {
      const has = Object.entries(d.tools || {}).filter(([, v]) => v).map(([k]) => k);
      if (has.length) body += line('工具', chips(has));
      const notes = (d.notes || []).map((n, i) => `<span class="chip note">${esc(n)}<button type="button" data-note="${i}" aria-label="去掉">×</button></span>`).join('');
      body += line('备注', `${notes}<span class="note-add"><input id="s-note" autocomplete="off" placeholder="给 bot 记一条这台电脑的事"><button type="button" class="link-quiet" id="s-note-add">记一条</button></span>`);
    }
    return `<div class="dev-card${me ? ' me' : ''}"><div class="dev-head"><b>${esc(d.name)}</b>${me ? '<span class="dev-tag">本机</span>' : ''}<button type="button" class="link-quiet dev-send" data-file="${me ? 'inbox' : 'send'}" data-to="${esc(d.id)}">${me ? '打开收到的文件' : '传文件过去'}</button></div>${body}<div class="dev-files" data-dev="${esc(d.id)}"></div></div>`;
  }).join('');
  drawFiles();
}

/** 两台直接传的文件：要传的写在那台的卡上，收到的写在本机的卡上，各最多四行 */
const bytes = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
async function drawFiles() {
  const r = await window.mass.files('view');
  if (!r.ok) return;
  const v = r.value, me = appState.device.id, going = x => ['在传', '排队'].includes(x.state);
  const row = (name, side, act = '', title = '') => `<div class="dev-file"><span class="df-n" title="${esc(title || name)}">${esc(name)}</span><span class="df-s">${esc(side)}</span>${act}</div>`;
  const btn = (act, key, text) => `<button type="button" class="link-quiet" data-file="${act}" data-key="${esc(key)}">${text}</button>`;
  for (const el of document.querySelectorAll('#s-devices .dev-files')) {
    const id = el.dataset.dev, send = el.closest('.dev-card').querySelector('.dev-send');
    if (id === me) { el.innerHTML = v.got.slice(0, 4).map(x => row(x.name, bytes(x.size), btn('show', x.path, '在哪'), x.path)).join(''); continue; }
    send.hidden = !v.can.includes(id);
    const l = v.out.filter(x => x.to === id);
    el.innerHTML = [...l.filter(going), ...l.filter(x => !going(x))].slice(0, 4).map(x => {
      const name = x.name.split('/').pop();
      if (x.state === '在传') return row(name, x.sent ? `${Math.floor(x.sent / Math.max(1, x.size) * 100)}%，共 ${bytes(x.size)}` : '准备中', btn('drop', x.key, '不传了'));
      if (x.state === '排队') return row(name, x.note || '排队', btn('drop', x.key, '不传了'));
      if (x.state === '传完') return row(name, `传好了，${bytes(x.size)}`, btn('drop', x.key, '划掉'), `在那台的 ${x.path}`);
      return row(name, `没传成：${x.note}`, btn('again', x.key, '再试') + btn('drop', x.key, '划掉'));
    }).join('');
  }
}
let filesTimer = 0;
const filesSoon = () => { if (view === 'settings' && !filesTimer) filesTimer = setTimeout(() => { filesTimer = 0; drawFiles(); }, 150); };
// 文件拖到那台的卡上就传
for (const t of ['dragover', 'dragleave', 'drop']) $('#s-devices').addEventListener(t, async e => {
  const card = e.target.closest('.dev-card'), send = card?.querySelector('.dev-send[data-file="send"]:not([hidden])');
  if (!send || !e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  card.classList.toggle('over', t === 'dragover');
  if (t === 'drop') { await call(window.mass.files('send', { to: send.dataset.to, files: window.mass.pathsOf(e.dataTransfer.files) })); drawFiles(); }
});

async function refreshDevices() {
  appState = await call(window.mass.state());
  renderDevices(appState);
}

$('#s-devices').addEventListener('click', async e => {
  const f = e.target.closest('[data-file]');
  if (f) {
    const { file: op, key, to } = f.dataset;
    try {
      if (op === 'inbox') await call(window.mass.files('open')); else if (op === 'show') await call(window.mass.files('open', { path: key }));
      else await call(window.mass.files(op, { key, to }));
    } catch (x) { toast(x.message); }
    return drawFiles();
  }
  const x = e.target.closest('[data-note]');
  if (x) { await call(window.mass.removeDeviceNote(+x.dataset.note)); return refreshDevices(); }
  if (e.target.id === 's-note-add') {
    const text = $('#s-note').value.trim();
    if (!text) return $('#s-note').focus();
    await call(window.mass.addDeviceNote(text));
    refreshDevices();
  }
});
$('#s-devices').addEventListener('keydown', e => {
  if (e.target.id === 's-note' && e.key === 'Enter') { e.preventDefault(); $('#s-note-add').click(); }
});

/** 每个 key 框标上填没填过，机房照它写「没填 key / 填 key / 换 key」。只改标记，不动正在输的字 */
function keyMarks(state) {
  for (const el of document.querySelectorAll('.s-key')) {
    const has = !!state.keys?.[el.dataset.provider];
    el.placeholder = has ? '贴新的 key，回车' : '贴上 key，回车';
    el.dataset.has = has ? '1' : '';
  }
}

/** 免费档没法查还剩多少：只写今天做了几件、几点被限、几点回来 */
function internUse(state) {
  const x = state.interns?.gemini || {}, at = t => { const d = new Date(t), hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`; };
  $('#s-gemini-use').textContent = ['只给实习生用', `今天 ${x.n || 0} 件`, x.until ? `下班了，${at(x.until)} 回来` : x.hitAt ? `上次用完 ${at(x.hitAt)}` : ''].filter(Boolean).join(' · ');
}
async function openSettings() {
  const state = appState = await call(window.mass.state());
  renderDevices(state);
  for (const el of document.querySelectorAll('.s-key')) { el.value = ''; el.classList.remove('show'); }
  keyMarks(state);
  internUse(state);
  $('#s-data').value = state.dataDir;
  $('#s-sync').value = shownRemote = state.syncRemote;
  $('#s-vault').value = '';
  vaultChanging(false);
  $('#s-more').open = !!state.syncRemote && !state.github.repo;
  showAccount(state);
  showFeatures(await call(window.mass.features()));
  if (view !== 'settings') beforeSettings = { view, current };
  showView('settings');
}

// 关设置：回到打开前在看的地方
let beforeSettings = { view: 'chat', current: null };
function closeSettings() {
  if (view !== 'settings') return;
  const { view: v, current: id } = beforeSettings;
  if (v === 'chat' && id && bots.some(b => b.id === id)) selectBot(id);
  else if (v === 'brain') $('#brain-link').click();
  else if (v === 'team') $('#team-link').click();
  else if (v === 'hr') $('#hr-link').click();
  else if (v === 'cal') $('#cal-link').click();
  else if (v === 'rel') window.MassRelease.open('keys');
  else if (v === 'git') window.MassGit.open();
  else if (v === 'box') window.MassBox.open();
  else if (v === 'project' && proj.id) openProject(proj.id, proj.work);
  else $('#inbox-link').click();
}
$('#settings-close').addEventListener('click', closeSettings);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && view === 'settings' && !document.body.classList.contains('g-on') && !document.querySelector('dialog[open]')) closeSettings(); });

// 同步进度：第几步 / 共几步 + 一条进度条；同步完换回「同步于 几点」
function showSyncStep(step, st) {
  const el = $('#s-sync-state');
  if (!step) { if (st) showSyncState(st, true); return; }
  if (!el.querySelector('.sync-prog')) el.innerHTML = '<span class="sync-prog"><i></i></span><span class="sync-text"></span>';
  el.querySelector('.sync-prog i').style.width = `calc((100% - 4px) * ${step.i / step.n})`;
  el.querySelector('.sync-text').textContent = `${step.text}… ${step.i}/${step.n}`;
}

function showSyncState(st, on) {
  const at = st?.at ? new Date(st.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  $('#s-sync-state').textContent = !on ? '' : st?.error ? st.error : at ? `同步于 ${at}` : '';
}

// GitHub 那一行和口令那一行
let shownRemote = '';   // 「高级」输入框里我们填进去的地址
function showAccount(state) {
  const g = state.github, v = state.vault;
  // 地址被 main 改了（选上仓库会删掉它）：输入框跟着变，免得旧值在 change 时又写回去；用户正改着的不动
  const input = $('#s-sync'), remote = state.syncRemote || '';
  if (remote !== shownRemote && input.value.trim() === shownRemote) input.value = remote;
  shownRemote = remote;
  const button = (el, action, text) => { el.hidden = !action; el.dataset.action = action || ''; el.textContent = text || ''; el.disabled = action === 'none'; };
  let text = '', act = ['login', '用 GitHub 登录'], alt = [];
  if (g.busy) { text = g.code ? `验证码 ${g.code} 已复制，到 GitHub 页面粘贴` : '连 GitHub 中…'; act = ['cancel', '取消']; }
  else if (!g.loggedIn) { text = g.error || ''; if (!g.configured) act = ['none', '还没配置']; }
  else if (g.expired) { text = '登录过期'; act = g.configured ? ['login', '重新登录'] : ['none', '还没配置']; alt = ['logout', '退出登录']; }
  else if (g.working) { text = g.login; act = []; alt = ['logout', '退出登录']; }
  else if (!g.repo) { text = g.error || g.login; act = ['repo', '新建私有仓库']; alt = ['logout', '退出登录']; }
  else { text = g.repo; act = ['sync', '同步']; alt = ['logout', '退出登录']; }
  $('#s-gh-state').textContent = text;
  button($('#s-gh-act'), ...act);
  button($('#s-gh-alt'), ...alt);
  showSyncState(state.sync, !!(state.syncRemote || g.repo));
  $('#s-sync-now').hidden = !state.syncRemote || !!g.repo;
  if (!vaultChange) $('#s-vault').placeholder = v.auto ? '口令记住了，key 两边自动同步' : v.stale ? '输入口令，更新仓库里的 key' : v.inRepo ? (v.hasLocal ? '输入口令' : '输入口令，取回 key') : '设一个口令';
  $('#s-vault-change').hidden = !v.inRepo || vaultChange;
}

async function refreshAccount() {
  appState = await call(window.mass.state());
  if (view === 'settings') { showAccount(appState); keyMarks(appState); }
  maybePromptVault(appState);
}

let vaultChange = false;
function vaultChanging(on) {
  vaultChange = on;
  $('#s-vault-new-row').hidden = !on;
  $('#s-vault-new').value = '';
  if (on) { $('#s-vault').value = ''; $('#s-vault').placeholder = '旧口令'; $('#s-vault-change').hidden = true; $('#s-vault').focus(); }
}

$('#s-vault-change').addEventListener('click', () => vaultChanging(true));
$('#s-vault-save').addEventListener('click', async () => {
  const old = $('#s-vault').value, next = $('#s-vault-new').value;
  const r = await window.mass.changeVault(old, next);
  if (!r.ok) { $('#s-vault').value = ''; $('#s-vault-new').value = ''; $('#s-vault').focus(); return toast(r.error); }
  $('#s-vault').value = '';
  vaultChanging(false);
  toast('口令已换');
  refreshAccount();
});
$('#s-vault-new').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#s-vault-save').click(); } });

function maybePromptVault(state) {
  const d = $('#vault-dialog');
  if (!state.vault.prompt || d.open || document.querySelector('dialog[open]')) return;
  $('#vault-pass').value = '';
  $('#vault-error').textContent = '';
  d.showModal();
  window.mass.vaultPrompted();
}
$('#vault-cancel').addEventListener('click', () => $('#vault-dialog').close());
$('#vault-dialog').addEventListener('close', () => { $('#vault-pass').value = ''; });
$('#vault-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#vault-error').textContent = '';
  const r = await window.mass.setVault($('#vault-pass').value);
  $('#vault-pass').value = '';
  if (!r.ok) { $('#vault-error').textContent = r.error; return $('#vault-pass').focus(); }
  $('#vault-dialog').close();
  toast('key 已从仓库导入');
  await refreshAccount();
  if (current) selectBot(current);
});

async function ghAction(e) {
  const action = e.currentTarget.dataset.action;
  if (action === 'sync') {
    $('#s-sync-state').textContent = '同步中…';
    await window.mass.syncNow();
    return refreshAccount();
  }
  const fn = { login: 'githubLogin', cancel: 'githubCancel', logout: 'githubLogout', repo: 'githubRepo' }[action];
  if (!fn) return;
  const r = await window.mass[fn]();
  if (!r.ok) toast(r.error);
  refreshAccount();
}
$('#s-gh-act').addEventListener('click', ghAction);
$('#s-gh-alt').addEventListener('click', ghAction);

$('#s-sync-now').addEventListener('click', async () => {
  $('#s-sync-state').textContent = '同步中…';
  const r = await window.mass.syncNow();
  const state = await call(window.mass.state());
  showSyncState(r.ok ? r.value : { error: r.error }, !!(state.syncRemote || state.github.repo));
});

for (const id of ['s-key-ocgo', 's-key-cmdcode', 's-key-gemini', 's-key-minimax', 's-key-monid', 's-sync', 's-vault']) {
  $('#' + id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $('#' + id).addEventListener('change', () => saveSettings(id));
}

async function saveSettings(which) {
  const remote = $('#s-sync').value.trim();
  if (which === 's-sync' && remote !== (appState?.syncRemote || '')) {
    $('#s-sync-state').textContent = '同步中…';
    const r = await window.mass.setSync(remote);
    if (!r.ok) { toast(r.error); }
    await loadBots();
    loadInbox();
  }
  if (which === 's-sync') return refreshAccount();
  const pass = which === 's-vault' && !vaultChange ? $('#s-vault').value : '';
  const box = which.startsWith('s-key-') ? $('#' + which) : null, key = box?.value.trim();
  if (key) {
    const r = await window.mass.setKey(box.dataset.provider, key);   // 试连没过也算存了，页面照样要跟着变
    box.value = '';
    box.classList.remove('show');
    await refreshAccount();
    renderDevices(appState);
    if (current) selectBot(current);
    toast(r.ok ? 'key 已保存' : r.error);
  }
  if (pass) {
    $('#s-vault').value = '';   // 用完即弃，错了重新输
    try {
      const r = await call(window.mass.setVault(pass));
      if (r.imported && current) selectBot(current);
      toast(r.imported ? 'key 已从仓库导入' : '已保存');
    } catch (error) { toast(error.message); $('#s-vault').focus(); }
    refreshAccount();
  }
}

$('#s-data-pick').addEventListener('click', async () => {
  const dir = await call(window.mass.chooseDataDir());
  if (!dir) return;
  $('#s-data').value = dir;
  current = null;
  $('#chat').hidden = true;
  await loadBots();
});

// ---------------------------------------------------------------- 事件
$('#bots').addEventListener('click', e => { const b = e.target.closest('.bot-item'); if (b) selectBot(b.dataset.id); });
$('#empty').addEventListener('click', e => { if (e.target.id === 'empty-new') openBotDialog(null); });
$('#new-bot').addEventListener('click', () => openBotDialog(null));
$('#bot-name').addEventListener('click', async () => { await loadBots(); openBotDialog(bots.find(b => b.id === current)); });
$('#open-settings').addEventListener('click', () => (view === 'settings' ? closeSettings() : openSettings()));
for (const b of document.querySelectorAll('[data-panel]')) b.addEventListener('click', () => { panel = panel === b.dataset.panel ? null : b.dataset.panel; loadPanel(); });
$('#inbox-link').addEventListener('click', () => { current = null; renderProjects(); expanded.clear(); showAll = false; listMode = false; cardIndex = 0; lobbyTab = ''; lastCard = ''; showView('inbox'); renderBots(); renderInbox(); });
$('#new-chat').addEventListener('click', async () => {
  if (!current || busy.has(current)) return;
  const { messages } = await call(window.mass.open(current, true));
  renderLog(messages);
});
$('#composer').addEventListener('submit', e => { e.preventDefault(); sendMessage(); });
$('#input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
});
$('#input').addEventListener('input', autosize);
$('#input').addEventListener('input', () => $('#composer').classList.toggle('has-text', !!$('#input').value.trim() || !!attachments.get(current)?.length));
paintIcons();
$('#stop').addEventListener('click', async e => {
  if (!current) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try { await call(window.mass.abort(current)); }
  catch (error) { toast(error.message); }
  finally { btn.disabled = false; }
});
$('#run-stops').addEventListener('click', e => { const b = e.target.closest('[data-act="run-stop"]'); if (b) doRunStop(b); });

(async () => {
  appState = await call(window.mass.state());
  showVersion(appState);
  await loadBots();
  await loadInbox();
  loadProjects();
  const state = await call(window.mass.state());
  if (!state.hasKey) openSettings();
  else $('#inbox-link').click();
  maybePromptVault(state);
})();

// ---------------------------------------------------------------- 大脑
let brainKind = '';            // 约定 | 规范 | 经验 | ''（全部）
let brainTab = '现行';          // 现行 | 待验收 | 待你定 | 已废弃 | 体检
let brainItems = [];
let brainOpen = null;           // 点开的条目
let brainEditing = null;        // 正在编辑的条目
let brainTimer = null;
let brainRel = null;            // 点开那条的引用 / 被引用 / 相近
let brainFocus = null;          // 跳过来的那条，放在列表最上面

const useText = u => !u ? '' : [u.used ? `用上 ${u.used}` : '', u.auto ? `带过 ${u.auto}` : '', u.recall ? `搜到 ${u.recall}` : ''].filter(Boolean).join(' · ');
const day = iso => iso ? new Date(iso).toLocaleDateString('sv') : '';

const gone = e => e.status === '已废弃' || e.status === '已拦下';

// 待你定：资料库管理员出的卡片。收起一行说问题，点开看涉及的原文、写好的新写法和按钮
let cardItems = [];
const cardBusy = new Set();   // 正在写新写法的卡片
function cardRow(c) {
  const open = brainOpen === c.id;
  return `<article class="run brain-item ${open ? 'open' : ''}" data-id="${esc(c.id)}" data-kind="${esc(c.kind)}">
    <div class="run-row" data-act="b-toggle"><span class="run-title">${esc(c.kind)}</span><span class="run-preview">${esc(c.why)}</span><span class="run-time">${esc(c.action === '核实' ? '' : c.action)}</span></div>
    ${open ? cardDetail(c) : ''}
  </article>`;
}

function cardDetail(c) {
  const writes = c.action === '合并' || c.action === '改写', many = c.entries.length > 1, pick = many && !writes && c.action !== '废弃';
  const entry = e => `<div class="card-entry"><details ${writes && c.title ? '' : 'open'}><summary>${esc(e.title)}<span class="muted small"> ${esc(e.scope)}</span></summary>${e.body ? `<div class="run-text">${md(e.body)}</div>` : ''}</details>${pick ? `<button class="link-quiet" data-act="k-keep" data-keep="${esc(e.id)}">留这条</button>` : ''}</div>`;
  const main = { 废弃: '废弃', 合并: '合并', 改写: '照这样改', 核实: '还对' }[c.action];
  const acts = cardBusy.has(c.id) ? '<span class="muted small">正在写…</span>'
    : writes && !c.title ? '<button class="link-quiet" data-act="k-draft">写新写法</button>'
      : pick ? '' : `<button class="link-quiet" data-act="k-accept">${main}</button>${c.action === '核实' ? '<button class="link-quiet" data-act="k-retire">废弃</button>' : ''}`;
  return `<div class="run-body">
    <p>${esc(c.why)}</p>
    <div class="brain-acts">${acts}<button class="link-quiet" data-act="k-decline">${pick ? '都留着' : '不处理'}</button></div>
    ${writes && c.title ? `<p class="muted small">${c.action === '合并' ? '合并后' : '改成'}</p><div class="run-text"><p><b>${esc(c.title)}</b></p>${md(c.body || '')}</div><p class="muted small">原来</p>` : ''}
    ${c.entries.map(entry).join('')}
  </div>`;
}

async function cardAct(btn, c) {
  const act = btn.dataset.act;
  try {
    if (act === 'k-draft') {
      cardBusy.add(c.id); loadBrain();
      try { await call(window.mass.cardDraft(c.id)); } finally { cardBusy.delete(c.id); }
    } else {
      toast(await call(window.mass.cardDecide(c.id, act.slice(2), btn.dataset.keep || '')));
      // 处理完接着开下一张，不用一张张点开
      const i = cardItems.findIndex(x => x.id === c.id);
      brainOpen = (cardItems[i + 1] || cardItems[i - 1])?.id || null;
    }
  } catch (error) { toast(error.message); }
  loadBrain();
}

function brainRow(e) {
  const open = brainOpen === e.id;
  return `<article class="run brain-item ${open ? 'open' : ''}" data-id="${esc(e.id)}" data-kind="${esc(e.kind || '')}">
    <div class="run-row" data-act="b-toggle">
      <span class="run-title">${esc(e.kind)}</span>
      <span class="run-preview ${e.pinned ? 'pinned' : ''}">${esc(e.title)}</span>
      <span class="run-time">${esc(e.use?.used ? '用上 ' + e.use.used : '')}</span>
    </div>
    ${open ? (brainEditing === e.id ? brainEditor(e) : brainDetail(e)) : ''}
  </article>`;
}

function brainDetail(e) {
  const meta = [e.scope, ...(e.tags || [])].filter(Boolean).join(' · ');
  const facts = [useText(e.use), e.verifiedAt ? `核实 ${day(e.verifiedAt)}` : '', `建于 ${day(e.createdAt)}`, e.source || ''].filter(Boolean).join(' · ');
  const acts = e.status === '现行'
    ? [['b-edit', '编辑'], ['b-pin', e.pinned ? '取消常驻' : '常驻'], ['b-verify', '还对'], ['b-retire', '废弃']]
    : gone(e) ? [['b-restore', '恢复']]
    : [['b-accept', '通过'], ['b-edit', '编辑'], ['b-reject', '不要']];
  return `<div class="run-body">
    ${e.body ? `<div class="run-text">${linkify(md(e.body))}</div>` : ''}
    ${gone(e) && (e.reason || e.supersededBy) ? `<p class="muted small">${esc(e.reason || '')}</p>` : ''}
    ${relBlock()}
    ${(e.broken || []).map(b => `<p class="muted small">${esc(b.id)} ${esc(b.why)}</p>`).join('')}
    <p class="muted small">${esc(meta)}</p>
    <p class="muted small">${esc(facts)}</p>
    <div class="brain-acts">${acts.map(([a, t]) => `<button class="link-quiet" data-act="${a}">${t}</button>`).join('')}</div>
  </div>`;
}

function brainEditor(e) {
  return `<form class="run-body brain-edit">
    <div class="row"><select name="kind">${['约定', '规范', '经验'].map(k => `<option ${k === e.kind ? 'selected' : ''}>${k}</option>`).join('')}</select><input name="scope" value="${esc(e.scope || '')}"></div>
    <input name="title" value="${esc(e.title)}">
    <textarea name="body" rows="6">${esc(e.body || '')}</textarea>
    <input name="tags" value="${esc((e.tags || []).join('、'))}">
    <div class="brain-acts"><button class="link-quiet" data-act="b-save">保存</button><button class="link-quiet" type="button" data-act="b-cancel">取消</button></div>
  </form>`;
}

// 正文里的编号换成可点的标题
function linkify(html) {
  if (!brainRel) return html;
  const known = new Map(brainRel.out.map(x => [x.ref, x]));
  return html.replace(/\b[0-9a-f]{10}\b/g, id => {
    const x = known.get(id);
    return x ? `<a class="brain-link" data-act="b-goto" data-goto="${esc(x.id)}">${esc(x.title)}</a>` : id;
  });
}

const REL_OUT = { 引用: '引用', 补充: '细化了', 例外: '例外于', 前提: '前提于', 同类: '同类' };
const REL_BACK = { 引用: '被引用', 补充: '细节见', 例外: '例外见', 前提: '先看', 同类: '同类' };
function relBlock() {
  if (!brainRel) return '';
  const groups = new Map();
  const put = (name, x) => { if (!groups.has(name)) groups.set(name, []); groups.get(name).push(x); };
  for (const x of brainRel.out) put(REL_OUT[x.rel] || '引用', x);
  for (const x of brainRel.back) put(REL_BACK[x.rel] || '被引用', x);
  const order = ['先看', '前提于', '细化了', '细节见', '例外于', '例外见', '同类', '引用', '被引用'];
  const link = x => `<span class="brain-link-row"><a class="brain-link" data-act="b-goto" data-goto="${esc(x.id)}" title="${esc(x.why || '')}">${esc(x.title)}</a>${x.rel !== '引用' ? `<button class="link-quiet unlink" data-act="b-unlink" data-other="${esc(x.id)}" aria-label="去掉连线">×</button>` : ''}</span>`;
  const group = (name, list) => list.length ? `<div class="brain-rel"><span class="muted small">${name}</span>${list.map(link).join('')}</div>` : '';
  return order.map(k => group(k, groups.get(k) || [])).join('') + group('相近', brainRel.near);
}

async function loadBrain() {
  const q = $('#brain-q').value.trim();
  cardItems = await call(window.mass.cards());
  const cardCount = cardItems.length;
  brainRel = brainOpen && brainTab !== '待你定' ? await call(window.mass.brainRelated(brainOpen)) : null;
  let counts, kinds = null;
  if (brainTab === '体检') {
    const h = await call(window.mass.brainHealth());
    counts = h.counts;
    brainItems = [...h.broken, ...h.top, ...h.stale, ...h.idle];
    const group = (title, list) => list.length ? `<h3>${title} ${list.length}</h3>` + list.slice(0, 100).map(brainRow).join('') : '';
    $('#brain-list').innerHTML = group('链接断了', h.broken) + group('用得最多', h.top) + group('很久没核实', h.stale) + group('没用上过', h.idle);
  } else if (brainTab === '待你定') {
    counts = (await call(window.mass.brainBrowse({ status: '待验收' }))).counts;
    if (q) cardItems = cardItems.filter(c => [c.kind, c.why, ...c.entries.map(e => e.title + e.scope)].join(' ').toLowerCase().includes(q.toLowerCase()));
    $('#brain-list').innerHTML = cardItems.map(cardRow).join('') || '<p class="muted small">没有要你定的</p>';
  } else {
    const r = await call(window.mass.brainBrowse({ status: brainTab, q, kind: brainKind }));
    counts = r.counts;
    kinds = r.kinds;
    brainItems = r.items;
    if (brainFocus) {
      const f = brainItems.find(x => x.id === brainFocus) || await call(window.mass.brainGet(brainFocus));
      brainItems = [f, ...brainItems.filter(x => x.id !== brainFocus)];
    }
    $('#brain-list').innerHTML = brainItems.map(brainRow).join('');
  }
  counts = { ...counts, 待你定: cardCount };
  $('#brain-tabs').innerHTML = ['现行', '待验收', '待你定', '已废弃', '体检'].map(t => `<button class="link-quiet ${t === brainTab ? 'on' : ''}" data-tab="${t}">${t}${counts && t in counts ? ` ${counts[t]}` : ''}</button>`).join('');
  $('#brain-kinds').hidden = !kinds;
  if (kinds) $('#brain-kinds').innerHTML = [['', '全部'], ['约定', '约定'], ['规范', '规范'], ['经验', '经验']]
    .map(([k, name]) => `<button class="link-quiet ${k === brainKind ? 'on' : ''}" data-kind="${k}">${name}${k && kinds[k] ? ` ${kinds[k]}` : ''}</button>`).join('');
  $('#brain-list').querySelector('.brain-edit [name=title]')?.focus();
}

$('#brain-kinds').addEventListener('click', e => {
  const b = e.target.closest('[data-kind]');
  if (!b) return;
  brainKind = b.dataset.kind; brainOpen = null; brainEditing = null; brainFocus = null;
  loadBrain();
});

$('#brain-link').addEventListener('click', () => { current = null; renderProjects(); brainOpen = null; brainEditing = null; showView('brain'); renderBots(); loadBrain(); $('#brain-q').focus(); });
$('#brain-tabs').addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (!t) return;
  brainTab = t.dataset.tab; brainOpen = null; brainEditing = null; brainFocus = null;
  loadBrain();
});
$('#brain-q').addEventListener('input', () => { brainFocus = null; clearTimeout(brainTimer); brainTimer = setTimeout(loadBrain, 200); });

$('#brain-list').addEventListener('click', async ev => {
  const btn = ev.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.brain-item').dataset.id;
  const e = brainItems.find(x => x.id === id);
  const act = btn.dataset.act;
  if (act.startsWith('k-')) return cardAct(btn, cardItems.find(x => x.id === id));
  if (act === 'b-goto') {
    const to = await call(window.mass.brainGet(btn.dataset.goto));
    brainTab = gone(to) ? '已废弃' : to.status; brainOpen = to.id; brainFocus = to.id; brainEditing = null;
    $('#brain-q').value = '';
    await loadBrain();
    $('#brain-list').scrollTop = 0;
    return;
  }
  if (act === 'b-toggle') { brainOpen = brainOpen === id ? null : id; brainEditing = null; return loadBrain(); }
  if (act === 'b-unlink') { await call(window.mass.brainUnlink(id, btn.dataset.other)); return loadBrain(); }
  if (act === 'b-edit') { brainEditing = id; return loadBrain(); }
  if (act === 'b-cancel') { brainEditing = null; return loadBrain(); }
  if (act === 'b-save') {
    ev.preventDefault();
    const f = btn.closest('form');
    const patch = { kind: f.kind.value, scope: f.scope.value, title: f.title.value, body: f.body.value, tags: f.tags.value };
    try { await call(window.mass.brainUpdate(id, patch)); } catch (error) { return toast(error.message); }
    brainEditing = null;
    return loadBrain();
  }
  const run = {
    'b-pin': () => window.mass.brainUpdate(id, { pinned: !e.pinned }),
    'b-verify': () => window.mass.brainVerify(id),
    'b-retire': () => window.mass.brainRetire(id),
    'b-restore': () => window.mass.brainRestore(id),
    'b-accept': () => window.mass.brainAccept(id),
    'b-reject': () => window.mass.brainReject(id),
  }[act];
  if (!run) return;
  try { await call(run()); } catch (error) { return toast(error.message); }
  if (act === 'b-verify') toast('记下了');
  if (['b-retire', 'b-restore', 'b-accept', 'b-reject'].includes(act)) brainOpen = null;
  loadBrain();
  loadInbox();
});
$('#brain-list').addEventListener('submit', e => e.preventDefault());

// ---------------------------------------------------------------- 机房：模型列表。亮着 = bot 设置里能选。一家一页签，多了分页，能搜
const MODEL_COLS = 4, MODEL_ROW = 34, MODEL_GAP = 6;
const modelView = { engine: '', page: 0, q: '', all: false };
async function renderModels() {
  if (!$('#s-models')) return;
  appState = await call(window.mass.state());
  drawModels();
}
/** 高度不够时每家只留一排，放不下的收成 +N（点它看全部）；一家一排也放不下，就并成一段，每家只写有几个 */
function foldModels(box) {
  const counts = [...box.querySelectorAll('.mv-row')].map(r => `<i>${r.firstElementChild.textContent} ${r.lastElementChild.children.length}</i>`);
  if (!box.clientHeight || box.scrollHeight <= box.clientHeight) return;
  for (const row of box.querySelectorAll('.mv-row > div')) {
    const chips = [...row.children], top = chips[0].offsetTop, keep = chips.filter(c => c.offsetTop === top);
    if (keep.length === chips.length) continue;
    chips.slice(keep.length).forEach(c => c.remove());
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'link-quiet'; more.dataset.models = 'all';
    row.append(more);
    const count = () => { more.textContent = `+${chips.length - keep.length}`; };
    count();
    while (more.offsetTop > top + 8 && keep.length > 1) { keep.pop().remove(); count(); }
  }
  if (box.scrollHeight <= box.clientHeight) return;
  for (const r of box.querySelectorAll('.mv-row')) r.remove();
  box.insertAdjacentHTML('beforeend', `<div class="mv-few">${counts.join('')}</div>`);
}
function drawModels() {
  const box = $('#s-models'), st = appState, hidden = new Set(st.hiddenModels || []), v = modelView;
  const of = e => st.models.filter(m => engineId(m) === e);
  const engines = Object.keys(ENGINES).filter(e => of(e).length);
  const lit = st.models.filter(m => !hidden.has(m));
  if (!v.all) {
    box.innerHTML = `<div class="mv-head"><span>在用的模型 ${lit.length}</span><button type="button" class="link-quiet" data-models="all">＋ 加模型</button></div>
      ${engines.map(e => [e, lit.filter(m => engineId(m) === e)]).filter(x => x[1].length).map(([e, ms]) => `<div class="mv-row"><span>${ENGINES[e]}</span><div>${ms.map(m => `<i>${esc(modelShort(m))}</i>`).join('')}</div></div>`).join('')}`;
    foldModels(box);
    return;
  }
  if (!engines.includes(v.engine)) v.engine = engines.find(e => of(e).some(m => st.runnable.includes(m))) || engines[0] || '';
  // 亮着的排前面，套餐外的排最后；翻页、点亮时不重排，免得点一下就跑了
  const key = `${v.engine} ${of(v.engine).length}`;
  if (v.sorted !== key) { v.sorted = key; const out = new Set(st.outside || []);
    v.order = of(v.engine).sort((a, b) => hidden.has(a) - hidden.has(b) || out.has(a) - out.has(b)); }
  const list = v.order.filter(m => m.toLowerCase().includes(v.q.trim().toLowerCase()));
  // 一页几排跟着窗口高度走：放得下就多放，放不满就把格子拉高一点
  const search = v.order.length > 12;
  const room = box.clientHeight - 36 - (search ? 42 : 0);   // 去掉页签和搜索那两行
  const rows = box.clientHeight ? Math.max(2, Math.floor((room + MODEL_GAP) / (MODEL_ROW + MODEL_GAP))) : 6, per = rows * MODEL_COLS;
  const pages = Math.max(1, Math.ceil(list.length / per));
  v.page = Math.min(Math.max(0, v.page), pages - 1);
  const tabs = engines.map(e => { const all = of(e); return `<button type="button" class="model-tab" data-engine="${e}" aria-pressed="${e === v.engine}">${ENGINES[e]} ${all.filter(m => !hidden.has(m)).length}/${all.length}</button>`; }).join('');
  const used = pages > 1 ? rows : Math.max(1, Math.ceil(v.order.length / MODEL_COLS));
  const high = Math.max(26, Math.min(40, Math.floor((room + MODEL_GAP) / Math.min(rows, used)) - MODEL_GAP));
  const chips = list.slice(v.page * per, (v.page + 1) * per).map(m => {
    const out = st.outside?.includes(m);
    return `<button type="button" class="model-chip${out ? ' outside' : ''}" data-model="${esc(m)}" aria-pressed="${!hidden.has(m)}"${out ? ' title="不在 GOAT 套餐里"' : ''}>${esc(modelShort(m))}</button>`;
  }).join('');
  const tools = search ? `<div class="model-tools"><input id="s-model-q" autocomplete="off" spellcheck="false" placeholder="搜模型" value="${esc(v.q)}">${pages < 2 ? '' : `<button type="button" class="link-quiet" data-page="-1" aria-label="上一页" ${v.page ? '' : 'disabled'}>‹</button><span>${v.page + 1} / ${pages}</span><button type="button" class="link-quiet" data-page="1" aria-label="下一页" ${v.page < pages - 1 ? '' : 'disabled'}>›</button>`}</div>` : '';
  box.innerHTML = `<div class="model-tabs"><button type="button" class="link-quiet" data-models="">‹ 返回</button>${tabs}</div><div class="model-chips">${chips || '<span class="muted">没有这个模型</span>'}</div>${tools}`;
  box.querySelector('.model-chips').style.gridAutoRows = `${high}px`;   // CSP 不让写 style 属性
}
let modelBoxH = 0;
new ResizeObserver(() => {   // 打开机房、拉窗口：高度变了才重排
  const h = $('#s-models').clientHeight;
  if (!h || h === modelBoxH || !appState) return;
  modelBoxH = h;
  if (document.activeElement?.id !== 's-model-q') drawModels();
}).observe($('#s-models'));
document.addEventListener('input', e => {
  if (e.target.id !== 's-model-q' || e.isComposing) return;
  modelView.q = e.target.value; modelView.page = 0;
  const at = e.target.selectionStart;
  drawModels();
  const q = $('#s-model-q'); q.focus(); q.setSelectionRange(at, at);
});
document.addEventListener('click', async e => {
  const all = e.target.closest?.('[data-models]');
  if (all) { Object.assign(modelView, { all: !!all.dataset.models, page: 0, q: '', sorted: '' }); return drawModels(); }
  const tab = e.target.closest?.('.model-tab'), turn = e.target.closest?.('.model-tools [data-page]');
  if (tab) { Object.assign(modelView, { engine: tab.dataset.engine, page: 0, q: '' }); return drawModels(); }
  if (turn) { modelView.page += Number(turn.dataset.page); return drawModels(); }
  const b = e.target.closest?.('.model-chip');
  if (!b) return;
  const on = b.getAttribute('aria-pressed') === 'true';
  b.setAttribute('aria-pressed', String(!on));
  try { appState.hiddenModels = await call(window.mass.setModelHidden(b.dataset.model, on)); }
  catch (err) { toast(String(err.message || err)); }
  drawModels();
});

// ---------------------------------------------------------------- 设置：不息屏 / 截图（改了马上生效）
function showFeatures(f) {
  renderModels().catch(() => {});
  $('#f-awake').checked = f.keepAwake; $('#f-orb').checked = f.orb;
  $('#f-weather').checked = f.weather !== false;
  $('#f-shot').checked = f.screenshot;
  $('#f-colab').checked = f.colab;
  $('#f-colab').disabled = !f.colabReady;
  $('#f-colab-pick').hidden = f.colabReady;
  if (document.activeElement !== $('#f-colab-cap')) $('#f-colab-cap').value = f.colabCap || '';
  showColab(f.colabNow, f);
  const cx = f.codex || {};
  // 引擎两行一个样：中间是状态，右边一个动作（安装 / 登录）
  $('#f-codex-state').textContent = cx.busy ? cx.step : cx.error ? cx.error : !cx.installed ? '没装' : !cx.loggedIn ? '没登录' : `${cx.models} 个模型`;
  $('#f-codex-act').hidden = cx.busy || (cx.installed && cx.loggedIn);
  $('#f-codex-act').textContent = !cx.installed ? '安装' : '登录';
  $('#f-codex-act').dataset.act = !cx.installed ? 'install' : 'login';
  const cc = f.claude || {};
  $('#f-claude-state').textContent = cc.busy ? cc.step : cc.error ? cc.error : !cc.installed ? '没装' : !cc.loggedIn ? '没登录' : cc.old ? '旧了，没有最新型号' : '可以用';
  $('#f-claude-act').hidden = cc.busy || cc.installed && cc.loggedIn && !cc.old;
  $('#f-claude-act').textContent = !cc.installed ? '安装' : !cc.loggedIn ? '登录' : '更新';
  $('#f-claude-act').dataset.act = !cc.installed || cc.loggedIn ? 'install' : 'login';
  const ag = f.agy || {};
  const vd = f.video || {};
  $('#f-video-state').textContent = vd.busy ? vd.step : vd.error || (vd.ready ? '能用' : '没装');
  $('#f-video-act').hidden = vd.busy || vd.ready;
  $('#f-agy-state').textContent = ag.busy ? ag.step : ag.error ? ag.error : !ag.installed ? '没装' : !ag.loggedIn ? '没登录' : `${ag.models} 个模型`;
  $('#f-agy-act').hidden = ag.busy || ag.installed && ag.loggedIn;
  $('#f-agy-act').textContent = !ag.installed ? '安装' : '登录';
  $('#f-agy-act').dataset.act = !ag.installed ? 'install' : 'login';
  // 正在登录：状态换成「等浏览器授权」，动作换成「打开」（浏览器没弹出来时用）；要授权码时多一行输入框
  for (const [k, e] of [['codex', cx], ['claude', f.claude || {}], ['agy', ag]]) {
    const lg = e.login;
    const row = $(`#f-${k}-code-row`);
    row.hidden = !lg?.needCode;
    if (!lg) continue;
    if (lg.active) {
      $(`#f-${k}-state`).textContent = lg.needCode ? '粘贴授权码' : '等浏览器授权';
      $(`#f-${k}-act`).hidden = !lg.url;
      $(`#f-${k}-act`).textContent = '打开';
      $(`#f-${k}-act`).dataset.act = 'open';
    } else if (lg.error) {
      $(`#f-${k}-state`).textContent = lg.error;
    }
  }
  $('#f-mcp').checked = f.mcp;
  $('#f-mcp-copy').hidden = !f.mcp || !!f.mcpError;
  $('#f-mcp-copy').dataset.command = f.mcpCommand || '';
  $('#f-mcp-state').textContent = f.mcp ? f.mcpError || '' : '';
  $('#f-browser').checked = f.browser && f.browserReady;
  $('#f-browser').disabled = !f.browserReady;
  $('#f-browser-login').hidden = !(f.browser && f.browserReady);
  $('#f-chrome-state').hidden = !f.browser;
  $('#f-chrome-state').textContent = { none: '没装 Chrome', off: '还没连上你的 Chrome', closed: '你的 Chrome 没开着', on: '连着你的 Chrome' }[f.browserState] || '';
  $('#f-chrome-act').hidden = !f.browser || f.browserState !== 'off';
  $('#f-shot').disabled = !f.shotReady;
  $('#f-shot-more').hidden = !f.screenshot;
  $('#f-shot-chat').hidden = !f.screenshot || !f.shotReady;
  $('#f-chatkey').value = f.chatShotKey;
  applyShotSetup(f);
  $('#f-hotkey').value = f.shotHotkey;
  $('#f-dir').value = f.shotDir;
  $('#f-dir').placeholder = '图片\\截图';
  const st = f.shotStatus;
  $('#f-shot-state').textContent = !f.shotReady ? '没有截图程序' : !f.screenshot || !st ? '' : st.ok ? '' : st.error;
  showDeskflow(f.deskflow);
}

function showDeskflow(d) {
  $('#f-df-row').hidden = !d;
  $('#f-df-more').hidden = !d?.on;
  if (!d) return;
  $('#f-df').checked = d.on;
  $('#f-df-clip').checked = d.clip;
  const one = d.peers.length === 1 && d.peers[0].id === d.peer ? d.peers[0] : null;   // 只有一台别的电脑：不摆「另一台」下拉，名字并进状态
  $('#f-df-state').textContent = one ? `${d.state} · ${one.name}` : d.state;
  const act = $('#f-df-act');
  act.hidden = d.busy || !(d.held || d.changed);
  act.textContent = d.held ? '切换到 Mass' : '重新放行';
  act.dataset.act = d.held ? 'takeover' : 'allow';
  act.dataset.fp = d.changed;
  const peer = d.peers.find(p => p.id === d.peer);
  const options = (sel, list, value) => {
    sel.innerHTML = list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    sel.value = value;
  };
  options($('#f-df-peer'), [...(peer ? [] : [['', '']]), ...d.peers.map(p => [p.id, p.name])], peer ? d.peer : '');
  $('#f-df-peer-row').hidden = !d.peers.length || !!one;   // 没有别的电脑：一句话说清楚，不摆空下拉框；只有一台也不用选
  $('#f-df-none').hidden = !!d.peers.length;
  for (const row of document.querySelectorAll('[data-df-paired]')) row.hidden = !peer;
  $('#f-df-port-row').hidden = !peer || !/端口|占用/.test(d.state || '');   // 端口平时不用管，出了端口的问题才露出来
  if (!peer) return;
  const server = $('#f-df-server');
  options(server, [[d.me, '这台'], [peer.id, peer.name]], d.here ? d.me : peer.id);
  $('#f-df-side').value = d.side;
  $('#f-df-side-name').textContent = `${peer.name} 在`;
  if (document.activeElement !== $('#f-df-port')) $('#f-df-port').value = d.port;
}

async function setDeskflow(run) {
  try { showFeatures(await call(run())); }
  catch (error) {
    toast(error.message);
    const r = await window.mass.features();
    if (!r.ok) return;
    showFeatures(r.value);
    if (r.value.deskflow) $('#f-df-port').value = r.value.deskflow.port;   // 回车提交的框还有焦点，上面不会动它
  }
}

$('#f-df').addEventListener('change', e => setDeskflow(() => window.mass.deskflowSet({ on: e.target.checked })));
for (const k of ['peer', 'server', 'side']) $(`#f-df-${k}`).addEventListener('change', e => { if (e.target.value) setDeskflow(() => window.mass.deskflowSet({ [k]: e.target.value })); });
$('#f-df-port').addEventListener('change', e => setDeskflow(() => window.mass.deskflowSet({ port: Number(e.target.value) })));
$('#f-df-clip').addEventListener('change', e => setDeskflow(() => window.mass.deskflowSet({ clip: e.target.checked })));
$('#f-df-act').addEventListener('click', e => {
  e.preventDefault();
  const { act, fp } = e.target.dataset;
  setDeskflow(() => (act === 'takeover' ? window.mass.deskflowTakeover() : window.mass.deskflowAllow(fp)));
});

async function setFeature(patch) {
  try { showFeatures(await call(window.mass.setFeature(patch))); }
  catch (error) {   // 没改成：框里换回原来的值
    toast(error.message);
    const r = await window.mass.features();
    if (r.ok) showFeatures(r.value);
  }
}

// 云端机器：开着几台、在跑什么、今天花了多少（12-22）
let colabReady = false;
function showColab(v, f) {
  if (f) colabReady = f.colabReady;
  if (!v) return;
  const on = v.machines.map(m => `${m.name}${m.job ? `：${m.step} · ${m.job}` : '：空着，10 分钟没活就关'}`);
  const parts = !colabReady ? ['还没选 Colab 命令行'] : !v.on ? ['没开'] : [...(on.length ? on : ['没开机']), v.queue ? `排着 ${v.queue}` : '', `今天花了 ${v.spent} 点`, v.balance === null ? '' : `余额 ${v.balance}`, v.others ? `另有 ${v.others} 台不是 Mass 开的` : '', v.trouble || ''];
  $('#f-colab-state').textContent = parts.filter(Boolean).join(' · ');
  $('#f-colab-state').title = v.history.map(h => `${h.rc ? '没成' : '做完'}　${h.name}　${h.seconds} 秒　${h.points} 点${h.why ? `　${h.why}` : ''}`).join('\n');
  $('#f-colab-stop').hidden = !(v.machines.length || v.others);
}
window.mass.onColab(v => showColab(v));
$('#f-colab').addEventListener('change', e => setFeature({ colab: e.target.checked }));
$('#f-colab-cap').addEventListener('change', e => setFeature({ colabCap: e.target.value.trim() || 0 }));
$('#f-colab-pick').addEventListener('click', async () => { try { showFeatures(await call(window.mass.colabPick())); } catch (err) { toast(err.message); } });
$('#f-colab-stop').addEventListener('click', async e => {   // 先关 Mass 自己开的；还有别处开的，再问一句
  const b = e.currentTarget, all = !!b.dataset.sure; delete b.dataset.sure; b.disabled = true; b.textContent = '在关…';
  let label = '全关';
  try {
    const v = await call(window.mass.colabStopAll(all)); showColab(v);
    if (v.others) { label = `不是 Mass 开的 ${v.others} 台也关？`; b.dataset.sure = '1'; setTimeout(() => { delete b.dataset.sure; b.textContent = '全关'; }, 8000); } else toast('都关了');
  } catch (err) { toast(err.message); }
  b.disabled = false; b.textContent = label;
});
$('#f-orb').addEventListener('change', e => setFeature({ orb: e.target.checked }));
$('#f-awake').addEventListener('change', e => setFeature({ keepAwake: e.target.checked }));
// 界面用哪种（theme.js 认）：换了整页重开
$('#f-skin').checked = document.documentElement.dataset.theme === 'pixel';
$('#f-skin').addEventListener('change', e => { if (e.target.checked) localStorage.setItem('mass.skin', 'pixel'); else localStorage.removeItem('mass.skin'); location.reload(); });
$('#f-weather').addEventListener('change', e => { setFeature({ weather: e.target.checked }); window.MassGame?.weather?.(); });
$('#f-browser').addEventListener('change', e => setFeature({ browser: e.target.checked }));
$('#f-codex-act').addEventListener('click', async e => {
  e.preventDefault();
  if (e.target.dataset.act === 'install') await call(window.mass.installCodex());
  else if (e.target.dataset.act === 'open') await call(window.mass.loginOpen('codex'));
  else await call(window.mass.loginCodex());
});
window.addEventListener('focus', () => { if (view === 'settings') Promise.all([window.mass.refreshCodex(), window.mass.refreshClaude(), window.mass.refreshAgy()]).then(() => window.mass.features().then(f => f.ok && showFeatures(f.value))); });   // 登录完回来刷新
$('#f-claude-act').addEventListener('click', async e => {
  e.preventDefault();
  const act = e.target.dataset.act;
  await call(act === 'install' ? window.mass.installClaude() : act === 'open' ? window.mass.loginOpen('claude') : window.mass.loginClaude());
});
$('#f-video-act').addEventListener('click', () => call(window.mass.installVideo()));
$('#f-agy-act').addEventListener('click', async e => {
  e.preventDefault();
  const act = e.target.dataset.act;
  await call(act === 'install' ? window.mass.installAgy() : act === 'open' ? window.mass.loginOpen('agy') : window.mass.loginAgy());
});
$('#settings').addEventListener('click', async e => {
  const k = e.target.dataset?.code;
  if (!k) return;
  const v = $(`#f-${k}-code`).value.trim();
  if (!v) return $(`#f-${k}-code`).focus();
  await call(window.mass.loginCode(k, v));
  $(`#f-${k}-code`).value = '';
});
$('#f-mcp').addEventListener('change', e => setFeature({ mcp: e.target.checked }));
$('#f-mcp-copy').addEventListener('click', async e => {
  e.preventDefault();
  await navigator.clipboard.writeText(e.target.dataset.command);
  toast('已复制');
});
$('#f-chrome-act').addEventListener('click', async () => { try { await call(window.mass.browserSwitch()); toast('地址复制好了：在 Chrome 地址栏粘贴、回车，勾上 Allow remote debugging'); } catch (error) { toast(error.message); } });
// 登录网站：选哪个站开哪个，记住上次选的（12-22 用户：每次点都只打开 X）
{
  const site = $('#f-browser-site');
  if (localStorage.loginSite != null && [...site.options].some(o => o.value === localStorage.loginSite)) site.value = localStorage.loginSite;
  site.addEventListener('change', () => { localStorage.loginSite = site.value; });
  $('#f-browser-login').addEventListener('click', e => { e.preventDefault(); call(window.mass.browserLogin(site.value)); });
}
$('#f-shot').addEventListener('change', e => setFeature({ screenshot: e.target.checked }));
$('#f-dir-pick').addEventListener('click', async () => {
  const dir = await call(window.mass.chooseShotDir());
  if (dir) setFeature({ shotDir: dir });
});

// 两个快捷键（全局 / 聊天里）：点进框里直接按组合键
for (const [id, field] of [['#f-hotkey', 'shotHotkey'], ['#f-chatkey', 'chatShotKey']]) {
  $(id).addEventListener('keydown', e => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') { e.target.blur(); return; }
    const text = keyCombo(e);
    if (!text) return;   // 光一个字母太容易误按
    e.target.value = text;
    setFeature({ [field]: text });
  });
}

// 左下角版本号：平时是版本，点了检查更新；在下就显示进度；下好了变成「更新到 x」，点了装
function showVersion(state) {
  const u = state.update || {};
  const el = $('#version');
  el.classList.toggle('ready', !!u.ready);
  el.textContent = u.ready ? `更新到 ${u.ready}` : u.downloading ? `${u.downloading} ${u.percent}%` : u.checking ? '检查中' : state.version;
  if (checkAsked && !u.checking) {
    if (u.latest && !u.downloading && !u.ready) toast('已是最新');
    else if (u.error) toast(u.error);
    checkAsked = false;
  }
}
$('#version').addEventListener('click', async () => {
  const u = appState?.update || {};
  if (u.ready) return call(window.mass.installUpdate());
  if (u.downloading || u.checking) return;
  try { checkAsked = true; await call(window.mass.checkUpdate()); } catch (error) { checkAsked = false; toast(error.message); }
});
async function refreshVersion() { appState = await call(window.mass.state()); showVersion(appState); }

document.addEventListener('keydown', e => {
  if (view !== 'inbox' || listMode || e.target?.matches?.('input, textarea') || document.querySelector('dialog[open]')) return;
  const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
  if (d && document.querySelector('.lb-row')) { e.preventDefault(); cardIndex += d; renderInbox(); }
});
