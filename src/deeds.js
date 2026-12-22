// 主管室（12-22 用户：「要显示主管做的那些事情」）：主管在做什么、做完了什么、接下来做什么。
// 近的看运行记录（全文），老的运行记录已经清掉，看长期留的那一行（activity.json，最多 200 字）。
const line = t => String(t || '').replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim();

/** runs：store.runs；activity：store.activity；schedules：带 next（Date）、when；now：毫秒 */
function deeds({ runs = [], activity = [], schedules = [] }) {
  const doing = [], done = [];
  for (const r of runs) {
    const one = { id: r.id, title: r.title || '', at: r.updatedAt || r.startedAt || '', text: line(r.text), work: r.work || null };
    if (['running', 'waiting', 'remote'].includes(r.status)) doing.push({ ...one, state: 'doing', at: r.startedAt || one.at, text: '' });
    else if (r.status === 'ask') doing.push({ ...one, state: 'ask', text: line(r.question) });
    else done.push({ ...one, state: r.status === 'failed' ? 'failed' : 'done' });
  }
  for (const a of activity) {
    const m = /^「(.+?)」(.*)$/s.exec(a.text || ''), title = a.kind === 'run' && m ? m[1] : '', text = line(title ? m[2] : a.text);
    if (/^(问你：|等另一台交回|被重启打断)/.test(text) || !text) continue;   // 半路的状态，不是做完的事
    const t = Date.parse(a.at);
    if (title && runs.some(r => r.title === title && Math.abs(Date.parse(r.updatedAt || r.startedAt) - t) < 5 * 60e3)) continue;   // 同一次，上面有全文
    done.push({ id: '', title: title || '和你聊的', at: a.at, text, state: /^出错：/.test(text) ? 'failed' : 'done', work: null });
  }
  done.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const next = schedules.map(s => ({ id: s.id, title: s.name || line(s.what).slice(0, 20), when: s.when, at: s.next })).sort((a, b) => a.at - b.at);
  // 同名的（底层排查一周三次）只列最近的一次
  return { doing, done, next: next.filter((s, i) => next.findIndex(x => x.title === s.title) === i).map(s => ({ ...s, at: new Date(s.at).toISOString() })) };
}
module.exports = { deeds };
