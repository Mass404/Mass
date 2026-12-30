// X 短推存进 Buffer 的草稿，引用刚发的长文（12-30 用户：「走 Buffer」）。只存草稿，发由用户在 Buffer 里点；
// 「只存草稿」在 mcpout.js 的 draftOnly 里还有一道，这里漏写也发不出去。
/** 工具回的是一段段 JSON，后面跟着额度：只要第一段 */
function first(text) {
  const s = String(text || '').trim();
  for (let i = s.length; i > 0; i = s.lastIndexOf('\n', i - 1)) try { return JSON.parse(s.slice(0, i)); } catch { /* 再短一截 */ }
  throw new Error(`Buffer 回的看不懂：${s.slice(0, 80)}`);
}
/** 长文的链接：{ url, name 账号, id 帖子编号 }。/article/ 的编号不一定是帖子编号，只当链接用 */
function linkOf(text) {
  let u; try { u = new URL(String(text || '').trim()); } catch { throw new Error('贴长文的链接'); }
  const m = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(u.hostname) && /^\/([\w]{1,20})\/(status|article)\/(\d{5,25})/.exec(u.pathname);
  if (!m) throw new Error('这不是 X 上那篇长文的链接');
  return { url: `https://x.com/${m[1]}/${m[2]}/${m[3]}`, name: m[1], id: m[2] === 'status' ? m[3] : '' };
}
/** 存一条草稿，返回它的编号。call(工具, 参数) → 回的字 */
async function quote(call, { text, link }) {
  const orgs = first(await call('get_account', {})).organizations || [], mine = [];
  for (const o of orgs) { const l = first(await call('list_channels', { organizationId: o.organizationId || o.id })); mine.push(...(Array.isArray(l) ? l : l.channels || []).filter(c => /^(twitter|x)$/i.test(c.service))); }
  if (!mine.length) throw new Error('Buffer 里还没连 X 账号');
  const same = c => [c.name, c.displayName].some(n => String(n || '').replace(/^@/, '').toLowerCase() === link.name.toLowerCase()), to = mine.find(same) || (mine.length === 1 && mine[0]);
  if (!to) throw new Error(`Buffer 里没有 @${link.name}`);
  const made = first(await call('create_post', { channelId: to.id || to.channelId, schedulingType: 'automatic', text: link.id ? text : `${text}\n\n${link.url}`, ...(link.id ? { metadata: { twitter: { retweet: { id: link.id } } } } : {}), saveToDraft: true })), post = made.post || made;
  if (post.status && post.status !== 'draft') throw new Error(`Buffer 没存成草稿，现在是 ${post.status}，去 Buffer 里看一眼`);
  return String(post.id || post.postId || '');
}
module.exports = { quote, linkOf, first };
