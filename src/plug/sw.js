// 插件后台：只做传话。点了图标才往那一页里放 fill.js；稿子和图只从本机的 Mass 拿，不连别处。
const conf = fetch(chrome.runtime.getURL('conf.json')).then(r => r.json()).catch(() => ({ port: 47821 }));
async function ask(op, a = {}) {
  let r;
  try { r = await fetch(`http://127.0.0.1:${(await conf).port}/plug`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...a, op }) }); }
  catch { throw new Error('连不上 Mass：先打开 Mass'); }
  const v = await r.json(); if (!v.ok) throw new Error(v.error === 'forbidden' ? 'Mass 不认这个插件，从 Mass 里重新装一次' : v.error); return v.value;
}
/** Mass 更新了，文件夹里已经是新的：自己重新载入。换不过来（文件还没写好）就先用旧的，不反复载 */
async function fresh() {
  const me = chrome.runtime.getManifest().version, v = await ask('hello', { version: me });
  if (!v.version || v.version === me) return;
  const disk = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  if (disk?.version === v.version) chrome.runtime.reload();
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
/** 小红书：不往网页里放东西，只弹插件自己的小窗（素材文件夹、要复制的字） */
async function red(tab) {
  try { await chrome.action.setPopup({ tabId: tab.id, popup: 'xhs.html' }); await chrome.action.openPopup(); }
  catch { await chrome.windows.create({ url: 'xhs.html', type: 'popup', width: 380, height: 520 }); }
  finally { await chrome.action.setPopup({ tabId: tab.id, popup: '' }); }   // 这一页下次可能换成别的网站了，每次点都重新认
}
const isRed = url => { try { return /(^|\.)(xiaohongshu|rednote)\.com$/.test(new URL(url).hostname); } catch { return false; } };
async function open(tab) {
  if (isRed(tab.url)) return red(tab);
  try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fill.js'] }); chrome.action?.setBadgeText({ tabId: tab.id, text: '' }); }
  catch { chrome.action?.setBadgeText({ tabId: tab.id, text: '×' }); }   // 新标签页、Chrome 自己的页放不进去
}
chrome.action?.onClicked.addListener(open);
chrome.runtime.onMessage.addListener((m, from, reply) => {
  if (from.id !== chrome.runtime.id || !(from.tab || from.url?.startsWith(chrome.runtime.getURL('')))) return;
  const go = m.op === 'hook' ? chrome.scripting.executeScript({ target: { tabId: from.tab.id }, world: 'MAIN', func: hook, args: [!!m.on] }).then(() => true) : ask(m.op, m.a);
  go.then(value => reply({ ok: true, value }), e => reply({ ok: false, error: e.message }));
  return true;
});
fresh().catch(() => {});
