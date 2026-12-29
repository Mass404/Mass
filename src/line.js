// 一个 bot 的一整段（12-27 用户：照 Grok Bot，一个 bot 就是一段一直接下去的对话）：
// 以前几次聊的、派给它的活和结果、定时跑的、它问你的，按时间排成一条。只负责拼给界面看，底下照旧分段存、分段进模型。
// 对话原文只在本机留 7 天，更早的只剩「最近做过的事」里那一行。
const ms = v => (typeof v === 'number' ? v : Date.parse(v || '')) || 0;
const TEXT = 6000;   // 一条结果最多带这么长，全文在「完整记录」里

/** talks：[{ at（文件最后改动）, messages }]；runs：收件箱里的样子；activity：[{ at, kind, text }]。返回 { items: 从旧到新, more } */
function build({ talks = [], runs = [], activity = [], mails = [], n = 150 }) {
  const out = [];
  for (const t of talks) {
    let at = ms(t.messages.find(m => m.at)?.at) || ms(t.at);
    for (const m of t.messages) out.push({ at: at = ms(m.at) || at, m });
  }
  const said = Math.min(...out.map(x => x.at), Infinity);   // 原文最早到哪
  for (const r of runs) out.push({ at: ms(r.status === 'running' ? r.startedAt || r.updatedAt : r.updatedAt || r.startedAt), run: { ...r, text: clip(r.text) } });
  for (const m of mails) out.push({ at: ms(m.sentAt || m.at), mail: m });
  for (const a of activity) {
    const text = String(a.text || '').trim(), at = ms(a.at), title = /^「(.+?)」/.exec(text)?.[1];
    if (!text || at >= said || /^「.+?」(问你：|等另一台交回|被重启打断)/.test(text)) continue;   // 半路的状态不算
    if (title && runs.some(r => String(r.title || '').startsWith(title.slice(0, 20)) && Math.abs(ms(r.updatedAt || r.startedAt) - at) < 5 * 60e3)) continue;   // 同一件，上面有全文
    out.push({ at, note: text });
  }
  out.sort((a, b) => a.at - b.at);
  return { items: out.slice(-n), more: out.length > n };
}
const clip = t => { t = String(t || ''); return t.length > TEXT ? t.slice(0, TEXT) + '…' : t; };

const { face } = require('./hands');
/** 派到别台做的单，换成收件箱里的样子（那台的运行记录这里没有，只有同步来的单）。had：已经以问题或结果列着的单号 */
function jobRuns({ list, statusOf, stateOf, resultOf, had = new Set(), workOf = w => w }) {
  return list.filter(j => !had.has(j.id)).map(j => {
    const s = statusOf(j.id), done = ['done', 'failed', 'stopped', 'lost', 'withdrawn', 'abandoned', 'unreadable'].includes(s);
    return { id: `job:${j.id}:end`, forBot: j.to.bot, botId: '', botName: j.to.name, title: String(j.task || '').split('\n').find(l => l.trim()) || '', status: done ? (s === 'done' ? 'done' : 'failed') : 'running', far: !done, seen: true,
      ...(j.via ? { via: j.via } : j.from?.name && j.from.name !== '你' ? { from: j.from.name } : {}), text: done ? resultOf(j.id) || (s === 'withdrawn' ? '撤回了' : s === 'stopped' ? '停了' : '') : '', startedAt: j.createdAt, updatedAt: stateOf(j.id)?.at || j.createdAt, work: workOf(j.work), ...face(j.to.bot, j.to.name, String(stateOf(j.id)?.usage?.model || '').split('/').slice(1).join('/')) };
  });
}

module.exports = { build, jobRuns };
