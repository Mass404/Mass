// 额度的画法，楼里、花名册、岗位卡、AI 名册共用：5 小时、每周、每月各是各的，从不合成一个数。
// 数是「还剩」多少：多于一半绿，多于两成黄，再少红。
window.MassQuota = (() => {
  const SHORT = { '5h': '5时', week: '周', month: '月' };
  const short = t => SHORT[t.key] || t.label;
  const tone = left => (left > 50 ? 'ok' : left > 20 ? 'mid' : 'low');
  function back(iso) {   // 几时恢复：今天只写钟点，别的写几号
    if (!iso) return '';
    // 照所在地的钟点，和顶栏、日历一样；还没查到所在地就用电脑的时区
    const off = window.MassZone?.() ?? -new Date().getTimezoneOffset() * 60, at = t => new Date(t + off * 1000).toISOString();
    const d = at(Date.parse(iso)), hm = d.slice(11, 16);
    return d.slice(0, 10) === at(Date.now()).slice(0, 10) ? `今天 ${hm} 恢复` : `${+d.slice(5, 7)}/${+d.slice(8, 10)} ${hm} 恢复`;
  }
  const tip = q => (q?.tiers?.length ? `${q.service || ''} 还剩\n${q.tiers.map(t => `${t.label} ${t.left}%${t.resetsAt ? `，${back(t.resetsAt)}` : ''}`).join('\n')}` : '');
  /** 最紧的那一档，写明是哪档 */
  const tag = q => (q?.tight ? `<i class="q-tag ${tone(q.tight.left)}">${esc(short(q.tight))}${q.tight.left}%</i>` : '');
  /** 楼里工位的牌子：只写剩得最少的那个数，不写是哪档（12-23 用户）；分档在人事部看 */
  const least = q => (q?.tight ? `<i class="q-tag ${tone(q.tight.left)}">${q.tight.left}%</i>` : '');
  const bar = left => `<i class="q-bar ${tone(left)}" data-left="${left}"><u></u></i>`;
  /** 每档一小条，一行排开 */
  const row = q => (q?.tiers?.length ? `<span class="q-row" title="${esc(tip(q))}">${q.tiers.map(t => `<span class="q-cell"><em>${esc(short(t))}</em>${bar(t.left)}<b>${t.left}%</b></span>`).join('')}</span>` : `<span class="q-none" title="${esc(q?.why || '')}">查不到${q?.why ? `<small>${esc(q.why)}</small>` : ''}</span>`);
  /** 名册里一家一块：每档一行，带几时恢复 */
  // 每档一格排成一行：档名、条、剩多少、几时恢复（今天只写钟点）；完整说法在悬停提示里
  const when = iso => back(iso).replace(/^今天 /, '').replace(/ 恢复$/, '');
  const full = q => `${q?.tiers?.length ? `<div class="q-lines" title="${esc(tip(q))}">${q.tiers.map(t => `<span class="q-line"><em>${esc(short(t))}</em>${bar(t.left)}<b>${t.left}%</b>${t.resetsAt ? `<span>${esc(when(t.resetsAt))}恢复</span>` : ''}</span>`).concat(q.gap ? [`<span class="q-line"><span>${esc(q.gap)}</span></span>`] : []).join('')}</div>` : ''}${q?.credits ? `<div class="q-line"><em>点数</em><span>用完后还有 ${q.credits}</span></div>` : ''}${q?.error ? `<div class="q-err">没查到：${esc(q.error)}</div>` : ''}`;
  /** 条的长短（页面不许内联 style，画完再设） */
  const paint = box => { for (const b of box.querySelectorAll('.q-bar')) b.firstElementChild.style.setProperty('width', `${b.dataset.left}%`); };

  return { tag, least, row, full, tip, paint };
})();
