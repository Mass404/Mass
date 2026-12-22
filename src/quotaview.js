// 额度给人看的算法（主进程用）：哪个 bot 看哪份、过了恢复时间就当满的、最紧的是哪档。读取在 engine/quota.mjs。
const SERVICES = { ocgo: 'OpenCode Go', cmdcode: 'Command Code', codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' };
const serviceOf = model => { const s = String(model || '').split('/')[0]; return SERVICES[s] ? s : ''; };

/** 一份额度 → 每档剩多少。恢复时间已经过了的，那一档重新算满 */
function view(q, now = Date.now()) {
  if (!q?.tiers?.length) return null;
  const tiers = q.tiers.map(t => {
    const back = Date.parse(t.resetsAt), fresh = Number.isFinite(back) && back <= now;
    return { key: t.key, label: t.label, left: fresh ? 100 : 100 - t.used, resetsAt: fresh ? '' : t.resetsAt };
  });
  return { tiers, credits: q.credits || 0, at: q.at || '', ...(q.gap ? { gap: q.gap } : {}) };
}
/** 最紧的一档：剩得最少的；一样少就看恢复得晚的 */
const tightest = v => (v ? [...v.tiers].sort((a, b) => a.left - b.left || String(b.resetsAt).localeCompare(String(a.resetsAt)))[0] : null);
/** 这个 Claude 模型管不着的档不算（Opus 的周限额和 Sonnet 没关系） */
const forModel = (v, model) => v && { ...v, tiers: v.tiers.filter(t => !/^week-/.test(t.key) || String(model).includes(t.key.slice(5))) };

module.exports = { SERVICES, serviceOf, view, tightest, forModel };
