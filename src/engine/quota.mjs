// 各家服务还剩多少额度。额度按账号算，用同一家的 bot 共用一份。
//   Codex：codex app-server 的 account/rateLimits/read（不花额度）
//   Claude Code：stream-json 的 get_usage（不发对话，不花额度）
//   OpenCode Go：GET /inference/go/v1/usage（https://opencode.ai/docs/console/go ），用自己的 key
//   Command Code：文档里没有能查的接口，只能在它自己的命令行里看 /usage，这里不猜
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

export const askClaude = exe => talk(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'],
  { type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } }, (m, say) => {
    const r = m.type === 'control_response' ? m.response : null;
    if (!r) return null;
    if (r.subtype === 'error') throw new Error(r.error || 'Claude Code 没回答');
    if (r.request_id === 'init') say({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage' } });
    return r.request_id === 'usage' ? fromClaude(r.response) : null;
  });

export async function askOpenCode(key, fetch = globalThis.fetch) {
  const r = await fetch('https://opencode.ai/inference/go/v1/usage', { headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Mass/0.1' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (r.status === 401) throw new Error('key 不对');
  if (r.status === 403) throw new Error('这个 key 没有 Go 套餐');
  if (!r.ok) throw new Error(`OpenCode 回了 ${r.status}`);
  return fromOpenCode(await r.json());
}
