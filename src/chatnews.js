// 对话里来了新的、你还没看：回话了、停下来要你点头（12-27：球是核心，说完就把球收起来，人走开了也要叫得到）。
// 话是在哪台说的就提醒哪台：从另一台的球里跟这台的 bot 说（farchat.js），回话推回那台。只在内存里，重开就没了，对话本身都还在。
const LOOK = 2500, clip = t => String(t || '').slice(0, 1500);

/** deps：nameOf(id)；askOf(id) 对话里正等点头的那一步 或 null；push(设备, 内容)；notify(标题, 字, 点了去哪)；changed(id) */
function make({ nameOf, askOf, push, notify, changed, look = LOOK }) {
  const news = new Map(), from = new Map();
  function got(id, { text, ask, bad }, far) {
    const n = { text: clip(text), ask: ask || null, bad: !!bad, far, at: new Date().toISOString(), looked: false };
    news.set(id, n); changed(id);
    setTimeout(() => {   // 正看着这段对话的不提醒：那一页会先来说一声看过了
      if (news.get(id) !== n || n.looked) return;
      const name = nameOf(id); if (name) notify(ask ? `${name} 需要你` : bad ? `${name} 出错了` : `${name} 回你了`, ask ? ask.question : n.text, `b:${id}`);
    }, look).unref?.();
  }
  return {
    /** 谁在哪台说的：dev 空着就是这台 */
    said(id, dev = '') { from.set(id, dev); news.delete(id); },
    /** 这一轮说完了（或者停在一步上等点头） */
    settled(id, { text = '', bad = false } = {}) {
      const a = askOf(id), n = { text, bad, ask: a && { id: a.id, question: a.question, options: a.options, access: a.access } }, dev = from.get(id);
      if (!n.text && !n.ask) return;
      if (dev) push(dev, { type: 'bot-news', botId: id, text: clip(text), bad, ask: n.ask }); else got(id, n, false);
    },
    /** 另一台推来的 */
    came(e) { const a = e.ask; got(e.botId, { text: String(e.text || ''), bad: !!e.bad, ask: a && /^chat:[a-z0-9]{1,16}$/.test(a.id) ? { id: a.id, question: clip(a.question), options: (Array.isArray(a.options) ? a.options : []).slice(0, 6).map(o => String(o?.label ?? o).slice(0, 200)), access: a.access ? clip(a.access) : null } : null }, true); },
    /** 看过了：回话就收掉，等点头的留着 */
    seen(id) { const n = news.get(id); if (!n) return false; n.looked = true; if (n.ask && n.far) return false; news.delete(id); return true; },
    drop(id) { news.delete(id); },
    farAsk: (id, askId) => { const n = news.get(id); return !!n?.far && n.ask?.id === askId; },
    items: () => [...news].filter(([id, n]) => nameOf(id) && (!n.ask || n.far)).map(([id, n]) => (n.ask
      ? { id: n.ask.id, status: 'ask', botId: id, botName: nameOf(id), title: '停在一步上', question: n.ask.question, options: n.ask.options, access: n.ask.access, updatedAt: n.at, seen: false }
      : { id: `talk:${id}`, type: 'talk', status: n.bad ? 'failed' : 'done', botId: id, botName: nameOf(id), title: '回你了', text: n.text, updatedAt: n.at, seen: false })),
  };
}
module.exports = { make };
