// 插件后台：只做传话。点了图标才往那一页里放 fill.js；稿子和图只从本机的 Mass 拿，不连别处。
const conf = fetch(chrome.runtime.getURL('conf.json')).then(r => r.json()).catch(() => ({ port: 47821 }));
async function ask(op, a = {}) {
  let r;
  try { r = await fetch(`http://127.0.0.1:${(await conf).port}/plug`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...a, op }), signal: AbortSignal.timeout(25e3) }); }   // Chrome 自己 30 秒会把后台停掉，那时页面上就没有回音了
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'Mass 没有回话，再试一次' : '连不上 Mass：先打开 Mass'); }
  const v = await r.json(); if (!v.ok) throw new Error(v.error === 'forbidden' ? 'Mass 不认这个插件，从 Mass 里重新装一次' : v.error); return v.value;
}
/** Mass 更新了，文件夹里已经是新的：自己重新载入。换不过来（文件还没写好）就先用旧的，不反复载。
    叫醒后台的往往就是用户点的那一下：马上载，刚发出去的「给我稿子」就断了，面板一直停在「在找稿子」（12-30 复现）。
    所以先用着旧的，等没有事在办、面板也都关了再换 */
const pages = new Set(); let doing = 0, last = Date.now();
const shown = async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL', 'POPUP', 'TAB'] })).length > 0 || (await Promise.all([...pages].map(id => chrome.tabs.sendMessage(id, 'open').catch(() => false)))).some(Boolean);
async function swap() { if (!doing && Date.now() - last > 4e3 && !await shown() && !doing) chrome.runtime.reload(); else setTimeout(swap, 2e3); }
async function fresh() {
  const me = chrome.runtime.getManifest().version, v = await ask('hello', { version: me });
  if (!v.version || v.version === me) return;
  const disk = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  if (disk?.version === v.version) swap();
}
/** 小黑盒的传图框是点的时候才造出来的，在页面自己那边接住它，不让系统的选文件窗口弹出来 */
function hook(on) {
  const P = HTMLInputElement.prototype;
  if (window.__massClick) { P.click = window.__massClick; delete window.__massClick; }
  document.querySelectorAll('input[data-mass-file]').forEach(e => e.remove());
  if (!on) return;
  const was = window.__massClick = P.click;
  P.click = function () { if (this.type !== 'file') return was.apply(this, arguments); this.setAttribute('data-mass-file', '1'); if (!this.isConnected) { this.style.display = 'none'; document.body.appendChild(this); } };
}
/** 小红书、X：不往网页里放东西，只开插件自己的边栏（素材文件夹、要复制的字和图）。边栏要在点图标的当口开，前面不能等别的 */
const sideOf = url => { try { const h = new URL(url).hostname; return /(^|\.)(xiaohongshu|rednote)\.com$/.test(h) ? 'xhs' : /(^|\.)(x|twitter)\.com$/.test(h) ? 'x' : ''; } catch { return ''; } };
async function side(tab, site) {
  const page = `side.html?site=${site}`;
  chrome.sidePanel.setOptions({ tabId: tab.id, path: page, enabled: true });
  try { await chrome.sidePanel.open({ tabId: tab.id }); } catch { await chrome.windows.create({ url: page, type: 'popup', width: 400, height: 720 }); }
}
/** 视频平台：叫 Mass 把素材盘弹出来，停在这个平台；没有等着发的，由 Mass 说。只有 B站再放 bili.js 填字，
    别家的条款点名不许插件、脚本碰网页（12-29 查的），什么都不放进去 */
const KIT = [[/^member\.bilibili\.com$/, 'B站'], [/^creator\.douyin\.com$/, '抖音'], [/^channels\.weixin\.qq\.com$/, '视频号'], [/^studio\.youtube\.com$/, 'YouTube'], [/(^|\.)tiktok\.com$/, 'TikTok']];
const kitOf = url => { try { const h = new URL(url).hostname; return KIT.find(([re]) => re.test(h))?.[1] || ''; } catch { return ''; } };
async function open(tab) {
  last = Date.now(); pages.add(tab.id);
  const site = sideOf(tab.url), film = kitOf(tab.url); if (site) return side(tab, site);
  if (film) return ask('kit', { platform: film }).then(() => film === 'B站' && chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['bili.js'] })).then(() => chrome.action?.setBadgeText({ tabId: tab.id, text: '' }), () => chrome.action?.setBadgeText({ tabId: tab.id, text: '×' }));
  try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fill.js'] }); chrome.action?.setBadgeText({ tabId: tab.id, text: '' }); }
  catch { chrome.action?.setBadgeText({ tabId: tab.id, text: '×' }); }   // 新标签页、Chrome 自己的页放不进去
}
chrome.action?.onClicked.addListener(open);
chrome.runtime.onMessage.addListener((m, from, reply) => {
  if (from.id !== chrome.runtime.id || !(from.tab || from.url?.startsWith(chrome.runtime.getURL('')))) return;
  last = Date.now(); if (from.tab) pages.add(from.tab.id);
  if (m.op === 'bye') return;   // 面板关了：只为叫醒后台，看看要不要换新
  doing++; const go = m.op === 'hook' ? chrome.scripting.executeScript({ target: { tabId: from.tab.id }, world: 'MAIN', func: hook, args: [!!m.on] }).then(() => true) : ask(m.op, m.a);
  go.then(value => reply({ ok: true, value }), e => reply({ ok: false, error: e.message })).finally(() => { doing--; last = Date.now(); });
  return true;
});
fresh().catch(() => {});
