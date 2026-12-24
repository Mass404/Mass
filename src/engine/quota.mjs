// 各家服务还剩多少额度。额度按账号算，用同一家的 bot 共用一份。
//   Codex：codex app-server 的 account/rateLimits/read（不花额度）
//   Claude Code：stream-json 的 get_usage（不发对话，不花额度）
//   OpenCode Go：GET /inference/go/v1/usage（https://opencode.ai/docs/console/go ），用自己的 key
//   Command Code：文档里没写，但它的命令行 /usage 用的是 api.commandcode.ai 的 /v1/whoami、/v1/billing/credits、
//     /v1/billing/subscriptions、/v1/usage/summary（command-code 1.100.1 的 dist/cli.mjs），用同一个 key、算法照它的
// 统一成 { tiers: [{ key: '5h' | 'week' | 'month' | …, label, used: 0–100, resetsAt: ISO | '' }], credits? }
import os from 'node:os';
import { spawn } from 'node:child_process';
import secretenv from '../secretenv.js';

const pct = v => (Number.isFinite(+v) && v !== null ? Math.min(100, Math.max(0, Math.round(+v))) : null);
const iso = v => { const d = new Date(typeof v === 'number' ? v * 1000 : v || NaN); return isNaN(d) ? '' : d.toISOString(); };
const tier = (key, label, used, resetsAt) => ({ key, label, used: pct(used), resetsAt: iso(resetsAt) });
const good = list => list.filter(t => t.used !== null);

/** 窗口多长 → 哪一档 */
function byMinutes(m) {
  if (m === 300) return ['5h', '5 小时'];
  if (m === 10080) return ['week', '每周'];
  if (m >= 40000 && m <= 45000) return ['month', '每月'];
  return m % 1440 === 0 ? [`${m / 1440}d`, `${m / 1440} 天`] : [`${Math.round(m / 60)}h`, `${Math.round(m / 60)} 小时`];
}
export function fromCodex(r) {
  const l = r?.rateLimits;
  if (!l) throw new Error('Codex 没说额度');
  const tiers = good([l.primary, l.secondary].filter(w => w?.windowDurationMins).sort((a, b) => a.windowDurationMins - b.windowDurationMins).map(w => tier(...byMinutes(w.windowDurationMins), w.usedPercent, w.resetsAt)));
  const credits = l.credits?.hasCredits && !l.credits.unlimited ? Math.floor(+l.credits.balance) : null;   // 额度用完后接着扣的点数
  return { tiers, ...(credits > 0 ? { credits } : {}) };
}
export function fromClaude(r) {
  if (!r?.rate_limits_available || !r.rate_limits) throw new Error('Claude Code 没说额度');
  const l = r.rate_limits, t = (key, label, w) => (w ? [tier(key, label, w.utilization, w.resets_at)] : []);
  return { tiers: good([...t('5h', '5 小时', l.five_hour), ...t('week', '每周', l.seven_day), ...t('week-opus', '每周 Opus', l.seven_day_opus), ...t('week-sonnet', '每周 Sonnet', l.seven_day_sonnet)]) };
}
export function fromOpenCode(r) {
  const u = r?.usage, t = (key, label, w) => (w ? [tier(key, label, w.status === 'rate-limited' ? 100 : w.percent, w.resetsAt)] : []);
  if (!u) throw new Error('OpenCode Go 没说额度');
  return { tiers: good([...t('5h', '5 小时', u.rolling), ...t('week', '每周', u.weekly), ...t('month', '每月', u.monthly)]) };
}

/** 开一个只问一句的子进程：一行一个 JSON，onLine 返回结果就收工 */
function talk(exe, args, first, onLine, ms = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: os.tmpdir(), windowsHide: true, env: secretenv.clean(process.env) });
    let buf = '', over = false;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(timer); child.kill(); fn(v); };
    const timer = setTimeout(() => end(reject, new Error('问额度超时')), ms);
    const say = o => child.stdin.write(JSON.stringify(o) + '\n');
    child.stdin.on('error', () => {});
    child.stderr.resume();
    child.on('error', e => end(reject, e));
    child.on('close', () => end(reject, new Error('问额度时它自己退了')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        try { const r = onLine(m, say); if (r) return end(resolve, r); } catch (e) { return end(reject, e); }
      }
    });
    say(first);
  });
}

export const askCodex = exe => talk(exe, ['app-server'], { id: 1, method: 'initialize', params: { clientInfo: { name: 'mass', title: 'Mass', version: '0.1' } } }, (m, say) => {
  if (m.id === 1) { if (m.error) throw new Error(m.error.message); say({ method: 'initialized' }); say({ id: 2, method: 'account/rateLimits/read' }); }
  if (m.id === 2) { if (m.error) throw new Error(m.error.message); return fromCodex(m.result); }
  return null;
});

/** 握手里的 models → 简称实际是哪个版本：{ 'claude/opus': 'claude-opus-5-6' } */
export const claudeIds = list => Object.fromEntries((Array.isArray(list) ? list : []).filter(m => /^[a-z]+$/.test(m?.value) && m.value !== 'default' && m.resolvedModel).map(m => [`claude/${m.value}`, String(m.resolvedModel)]));
export const askClaude = (exe, ids = {}) => talk(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'],
  { type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } }, (m, say) => {
    const r = m.type === 'control_response' ? m.response : null;
    if (!r) return null;
    if (r.subtype === 'error') throw Object.assign(new Error(r.error || 'Claude Code 没回答'), { ids });
    if (r.request_id === 'init') ids = claudeIds(r.response?.models);
    if (r.request_id === 'init') say({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage' } });
    if (r.request_id !== 'usage') return null;
    try { return { ...fromClaude(r.response), ids }; } catch (e) { throw Object.assign(e, { ids }); }   // 额度没说，哪个版本照样留下
  });

export async function askOpenCode(key, fetch = globalThis.fetch) {
  const r = await fetch('https://opencode.ai/inference/go/v1/usage', { headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Mass/0.1' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (r.status === 401) throw new Error('key 不对');
  if (r.status === 403) throw new Error('这个 key 没有 Go 套餐');
  if (!r.ok) throw new Error(`OpenCode 回了 ${r.status}`);
  return fromOpenCode(await r.json());
}

// Command Code 各套餐每月的额度（美元），和它命令行里的表一样
const CC_PLANS = { 'individual-go': 10, 'individual-go-v1': 10, 'individual-goat': 70, 'individual-pro': 30, 'individual-pro-v1': 80, 'individual-provider': 15, 'individual-max': 150, 'individual-ultra': 300, 'teams-pro': 40 };
const ccPlan = id => { const p = String(id || '').toLowerCase().replace(/_/g, '-'); const k = Object.keys(CC_PLANS).sort((a, b) => b.length - a.length).find(x => p.startsWith(x)); return k ? CC_PLANS[k] : null; };
const share = w => (w && +w.cap > 0 ? (+w.used / +w.cap) * 100 : null);
/** credits / subscription / summary 三份 → 5 小时、每周、本月。本月的算法照它命令行的 projectUsageView */
export function fromCommandCode({ credits, subscription, summary }) {
  const c = credits?.credits || {}, sub = subscription?.data || null, wl = c.windowLimits || {};
  const monthly = Math.max(0, +c.monthlyCredits || 0), bought = Math.max(0, +c.purchasedCredits || 0), free = Math.max(0, +c.freeCredits || 0);
  const left = monthly + bought + free, spent = Math.max(0, +summary?.totalCost || 0);
  const plan = sub?.status === 'active' ? ccPlan(sub.planId) : null;
  const pool = plan !== null ? Math.max(plan, monthly) + bought + free : spent + left;
  const month = left > 0 || spent > 0 ? ((pool - left) / pool) * 100 : null;
  const tiers = good([
    ...(wl.fiveHour ? [tier('5h', '5 小时', share(wl.fiveHour), wl.fiveHour.resetAt)] : []),
    ...(wl.weekly ? [tier('week', '每周', share(wl.weekly), wl.weekly.resetAt)] : []),
    tier('month', '每月', month, sub?.currentPeriodEnd),
  ]);
  if (!tiers.length) throw new Error('Command Code 没说额度');
  // 5 小时、每周：官方命令行也只读 windowLimits，它没给就画不出。写明是官方没给，并记下它给的是什么样（只记字段和类型，不记数）
  if (tiers.some(t => t.key === '5h') || tiers.some(t => t.key === 'week')) return { tiers };
  const kind = v => (v && typeof v === 'object' ? `{${Object.keys(v).join()}}` : v === undefined ? '没有' : typeof v === 'boolean' ? String(v) : v === null ? 'null' : typeof v);
  return { tiers, gap: '5 小时、周：官方没给', shape: `credits${kind(c)} windowLimits=${c.windowLimits ? Object.entries(c.windowLimits).map(([k, v]) => `${k}:${kind(v)}`).join(' ') : kind(c.windowLimits)}`.slice(0, 400) };
}
// MiniMax：只有 M Plan 套餐的 key 查得到（platform.minimax.cn/docs/m-plan/usage-rules ，2026-12-24 看的）。按量付费的余额要另外申请的 Admin Key 才能查
// （platform.minimax.cn/docs/api-reference/admin/overview ，定向开放），普通 key 不行。
// 错误码：1003 是 key 没这个权限；1016（还有别的接口用的 1004、2049）是 key 无效，那是真有问题。none：本来就查不了，底层排查不当问题报
const mmNone = () => Object.assign(new Error('查不到：这个 key 不是包月套餐的，官方只给套餐查额度'), { none: true });
export function fromMiniMax(j) {
  const code = j?.base_resp?.status_code;
  if (code === 1003) throw mmNone();
  if (code) throw new Error([1004, 1016, 2049].includes(code) ? 'key 不对' : `MiniMax 回了 ${code} ${j.base_resp.status_msg || ''}`.trim());
  // 没报错，也没给任何一条额度：key 是好的，只是没有套餐。多出别的字段就不算，那可能是接口改了，照样往下报
  if (j?.base_resp && !j.model_remains?.length && Object.keys(j).every(k => k === 'base_resp' || k === 'model_remains')) throw mmNone();
  const m = (j?.model_remains || []).find(x => x.model_name === 'general') || j?.model_remains?.[0];
  const one = (key, label, used, total, status, end) => {   // status：1 在用、2 用完、3 不限
    const all = parseFloat(total) || 100;
    return !m || status === 3 || used == null ? [] : [tier(key, label, status === 2 ? 100 : (parseFloat(used) / all) * 100, end / 1000)];
  };
  const tiers = good(m ? [
    ...one('5h', '5 小时', m.current_interval_used_percent, m.current_interval_total_percent, m.current_interval_status, m.end_time),
    ...one('week', '每周', m.current_weekly_used_percent, m.current_weekly_total_percent, m.current_weekly_status, m.weekly_end_time),
  ] : []);
  if (!tiers.length) {   // 记下它给的是什么样：只记字段名和状态号，不记数
    const shape = `顶层{${Object.keys(j || {}).join()}} model_remains=${Array.isArray(j?.model_remains) ? `${j.model_remains.length}条` : '没有'}${m ? ` {${Object.keys(m).join()}} 状态=${m.current_interval_status}/${m.current_weekly_status}` : ''}`;
    throw Object.assign(new Error('MiniMax 没说额度'), { shape: shape.slice(0, 600) });
  }
  return { tiers };
}
export async function askMiniMax(key, fetch = globalThis.fetch) {
  const r = await fetch('https://api.minimax.cn/backend/account/token_plan/remains_percent', { headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Mass/0.1' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => null);
  if (!j?.base_resp?.status_code && !r.ok) throw new Error(r.status === 401 ? 'key 不对' : `MiniMax 回了 ${r.status}`);
  return fromMiniMax(j);
}
export async function askCommandCode(key, fetch = globalThis.fetch) {
  const get = async (p, q = {}) => {
    const u = new URL(p, 'https://api.commandcode.ai');
    for (const [k, v] of Object.entries(q)) if (v != null && v !== '') u.searchParams.set(k, v);
    const r = await fetch(u.href, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'User-Agent': 'Mass/0.1' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (r.status === 401 || r.status === 403) throw new Error('key 不对，或这个 key 查不了额度');
    if (!r.ok) throw new Error(`Command Code 回了 ${r.status}`);
    return r.json();
  };
  const orgId = (await get('/v1/whoami', { limits: '1' }))?.org?.id || '';
  const [credits, subscription] = await Promise.all([get('/v1/billing/credits', { orgId }), get('/v1/billing/subscriptions', { orgId })]);
  const summary = await get('/v1/usage/summary', { orgId, since: subscription?.data?.currentPeriodStart || '' }).catch(() => null);
  return fromCommandCode({ credits, subscription, summary });
}
