// Gmail 草稿在聊天里直接发（12-29 用户：「能不能像 grokbot 一样直接在聊天里面点发送邮件」）。
// bot 只有写草稿的工具；发只从界面上那个按钮走到这里。发的是 Gmail 里原封那一份，发之前再读一遍，和用户刚看到的对不上就不发。
const crypto = require('crypto');
const API = 'https://gmail.googleapis.com/gmail/v1/users/me/', ID = /^[\w-]{4,80}$/;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = s => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => { try { return d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENT[n.toLowerCase()] ?? m; } catch { return m; } });
/** 带格式的信 → 字。链接要去哪写出来：对方点的是它 */
function textOf(html) {
  return plain(String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '').replace(/\s+/g, ' ')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi, (_, a, b, c, t) => { const to = (a ?? b ?? c).trim(), w = t.replace(/<[^>]+>/g, '').trim(), same = x => x.replace(/^(mailto:|https?:\/\/)/i, '').replace(/\/$/, ''); return !to || same(plain(to)) === same(plain(w)) ? w : `${w}（${to}）`; })
    .replace(/<img\b[^>]*>/gi, '（图）').replace(/<li\b[^>]*>/gi, '\n• ').replace(/<br\b[^>]*>|<\/(p|h\d|ul|ol|table|blockquote)>/gi, '\n').replace(/<(div|p|h\d|tr|blockquote)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** 一封信摆出来的样子。对方看到的是带格式那份，有就用它 */
function viewOf(msg) {
  const p = msg?.payload || {}, head = n => (p.headers || []).filter(h => h.name?.toLowerCase() === n).map(h => h.value).join(', '), files = [], got = {};
  (function walk(x) {
    if (x.filename) files.push({ name: x.filename, size: x.body?.size || 0 });
    else if (/^text\/(plain|html)$/.test(x.mimeType) && x.body?.data) got[x.mimeType] = (got[x.mimeType] || '') + Buffer.from(x.body.data, 'base64url').toString('utf8');
    for (const y of x.parts || []) walk(y);
  })(p);
  const v = { to: head('to'), cc: head('cc'), bcc: head('bcc'), subject: head('subject'), text: got['text/html'] ? textOf(got['text/html']) : (got['text/plain'] || '').replace(/\r\n/g, '\n').trim(), files };
  return { ...v, stamp: crypto.createHash('sha256').update(JSON.stringify([v, got])).digest('hex').slice(0, 24) };
}

/** token(旧的) 给凭证；q：{ op: read | send, draft, msg, stamp }。
 * read → { state: draft|sent|gone, …样子 }；send → { state: sent, msg } 或 { state: draft, changed: true, …新样子 } */
async function run({ fetch, token }, q) {
  const id = v => { if (!ID.test(String(v || ''))) throw new Error('没有这封信'); return String(v); };
  async function ask(path, body, again = true, old = '') {
    const pass = await token(old);
    if (!pass) throw new Error('Gmail 没登录，去「AI」页点登录');
    const r = await fetch(API + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(body ? 45000 : 20000), headers: { Authorization: `Bearer ${pass}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (r.status === 401 && again) { r.body?.cancel?.().catch(() => {}); return ask(path, body, false, pass); }   // 没进门，没动过手
    const v = await r.json().catch(() => ({}));
    if (r.ok) return v;
    const say = String(v.error?.message || '').slice(0, 300), off = /SERVICE_DISABLED|accessNotConfigured/.test(JSON.stringify(v.error || ''));
    throw Object.assign(new Error(off ? 'Google 后台还没打开 Gmail API，去 console.cloud.google.com 打开它' : r.status === 401 ? 'Gmail 登录过期了，去「AI」页重新登录' : say || `Gmail 回了 ${r.status}`), { status: r.status });
  }
  const read = async () => { try { return viewOf((await ask(`drafts/${id(q.draft)}?format=full`)).message); } catch (e) { if (e.status === 404) return null; throw e; } };
  if (q.op === 'read') {
    if (q.msg) return { state: 'sent', ...viewOf(await ask(`messages/${id(q.msg)}?format=full`)) };
    const v = await read(); return v ? { state: 'draft', ...v } : { state: 'gone' };
  }
  if (q.op !== 'send') throw new Error('不认得要做什么');
  const v = await read();
  if (!v) return { state: 'gone' };
  if (v.stamp !== q.stamp) return { state: 'draft', changed: true, ...v };
  if (!v.to && !v.cc && !v.bcc) throw new Error('没写收件人');
  try { const m = await ask('drafts/send', { id: id(q.draft) }); return { state: 'sent', msg: m.id || '' }; }
  catch (e) {
    if (e.status) throw e;
    const left = await read().catch(() => undefined);   // 发到一半断了：草稿没了就是发出去了
    if (left === null) return { state: 'sent', msg: '' };
    throw new Error(left ? '没发出去，网断了' : '网断了，不知道发出去没有，去 Gmail 看一眼');
  }
}

// ---------------------------------------------------------------- 哪个 bot 写了哪封：只记编号，信的内容不落盘、不同步
const fs = require('fs'), path = require('path');
/** 写草稿的工具回来的东西 → 这封草稿的编号 */
function draftOf(args, text) {
  let v = null; try { v = JSON.parse(text); } catch { /* 不是 JSON */ }
  const draft = String(v?.id || v?.draftId || args?.draftId || ''), url = String(v?.viewUrl || '');
  return ID.test(draft) ? { draft, url: /^https:\/\/mail\.google\.com\//.test(url) ? url : '' } : null;
}
function book(dir) {
  const file = d => path.join(dir(), `${d}.json`), get = d => { if (!ID.test(String(d || ''))) return null; try { return JSON.parse(fs.readFileSync(file(d), 'utf8')); } catch { return null; } };
  const put = m => { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(`${file(m.draft)}.tmp`, JSON.stringify(m)); fs.renameSync(`${file(m.draft)}.tmp`, file(m.draft)); return m; };
  return {
    get, set: (d, patch) => { const m = get(d); return m && put({ ...m, ...patch }); },
    /** 写了一封，或者又改了 */
    wrote: (d, m) => put({ url: '', ...get(d.draft), draft: d.draft, ...(d.url ? { url: d.url } : {}), ...m, state: 'draft' }),
    of: mine => { let l = []; try { l = fs.readdirSync(dir()); } catch { return []; } return l.filter(f => f.endsWith('.json')).map(f => get(f.slice(0, -5))).filter(m => m?.draft && m.at && mine(m.bot)); },
    prune: before => { let l = []; try { l = fs.readdirSync(dir()); } catch { return; } for (const f of l) { const m = f.endsWith('.json') && get(f.slice(0, -5)); if (m && Date.parse(m.sentAt || m.at) < before) fs.rmSync(file(m.draft), { force: true }); } },
  };
}
module.exports = { run, viewOf, textOf, draftOf, book, ID };
