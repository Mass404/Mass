// 和住在另一台的 bot 说话（12-27 用户：球是核心；编辑、主笔都住在 Mass-PC，从 ZimaPC 跟它们说话只会报错）。
// 对话还在那台，这台只当窗口：看、说、点卡片、停，都经局域网直连（link.js）交给那台办，那台当成用户坐在它前面。
// 能敲开门的只有用户自己的两台（钥匙在私有的数据仓库里），外部 AI 走不到这里。
const TEXT = 6000, KEEP = 60, SAY = 20000;
const clip = t => { t = String(t || ''); return t.length > TEXT ? t.slice(0, TEXT) + '…' : t; };

/** deps：me() 这台的编号；botOf(id) → { here, name, device, deviceName } 或 null；peers() 最近在线的别台；ask(peer, body, opt)；do：{ open, past, say, reply, stop, seen } 这台自己怎么办 */
function make({ me, botOf, peers, ask, act }) {
  async function far(id, op, a = {}) {
    const bot = botOf(String(id));
    if (!bot) throw new Error('没有这个 bot');
    if (!Object.hasOwn(OPS, op)) throw new Error('不认得要做什么');
    const p = peers().find(x => x.id === bot.device), off = `现在连不上 ${bot.deviceName || '那台电脑'}`;
    if (!p) throw new Error(off);
    try { return await ask(p, { type: 'bot', op, id: bot.id, a, from: me() }, { wait: 20000 }); }
    catch (e) { throw e.off ? new Error(off) : /不认得要做什么/.test(e.message) ? new Error(`${bot.deviceName} 上的 Mass 要先更新`) : e; }
  }
  const OPS = {
    open: async id => { const v = await act.open(id); return { ...v, messages: (v.messages || []).slice(-KEEP).map(m => ({ kind: m.kind, role: m.role, at: m.at, name: m.name, text: m.kind === 'tool' ? '' : clip(m.text) })) }; },
    past: (id, a) => act.past(id, Math.max(1, Math.min(400, Number(a.n) || 40))),
    say: async (id, a, dev) => { const t = String(a.text || '').trim(); if (!t) throw new Error('没写字'); if (t.length > SAY) throw new Error('太长了，分几次说'); await act.say(id, t, dev); return true; },
    reply: (id, a, dev) => act.reply(id, String(a.run || ''), String(a.answer || '').slice(0, SAY), dev),
    stop: id => act.stop(id),
    seen: (id, a) => act.seen(id, String(a.run || '')),
  };
  /** 别台来问的。只管住在这台的 bot */
  async function answer(q) {
    const bot = botOf(String(q?.id || ''));
    if (!bot || !bot.here) throw new Error('这个 bot 不在这台');
    if (!Object.hasOwn(OPS, q.op)) throw new Error('不认得要做什么');
    return OPS[q.op](bot.id, q.a && typeof q.a === 'object' ? q.a : {}, String(q.from || ''));
  }
  return { far, answer };
}
module.exports = { make };
