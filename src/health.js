// 底层排查：每台电脑每 10 分钟把自己的情况写进 data/devices/<编号>.json（health 一段，main.js healthOf），
// 跟着同步到每台。主管的「底层排查」技能用 system_check 读这里，挑出有问题的地方。只看状态，不碰任何 key、token。
const fs = require('fs');
const path = require('path');

const MIN = 60e3;
const ago = (iso, now) => (iso ? Math.round((now - new Date(iso)) / MIN) : null);
const span = m => (m == null ? '从来没有' : m < 60 ? `${m} 分钟前` : m < 48 * 60 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`);
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

function devices(dataDir) {
  const dir = path.join(dataDir, 'devices');
  let names = [];
  try { names = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  return names.flatMap(f => { try { return [JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]; } catch { return []; } });
}

/** 每台一段：{ name, app, lastSeen, problems: [..], ok: [..] } */
function check(dataDir, now = Date.now()) {
  const all = devices(dataDir);
  const newest = all.reduce((v, d) => (d.app && (!v || newer(d.app, v)) ? d.app : v), '');
  const keysAnywhere = new Set(all.flatMap(d => Object.entries(d.health?.keys?.has || {}).filter(([, v]) => v).map(([k]) => k)));
  return all.map(d => {
    const h = d.health || {}, p = [], ok = [];
    const seen = ago(d.lastSeen, now);
    if (seen == null || seen > 30) p.push(`上次报到 ${span(seen)}：没开着，或者同步断了（它的情况传不过来）`);
    if (newest && d.app && d.app !== newest) p.push(`Mass 是 ${d.app}，最新是 ${newest}`);
    if (!d.health) { p.push('这台的 Mass 太旧，还不报底层情况'); return { name: d.name, id: d.id, app: d.app, lastSeen: d.lastSeen, problems: p, ok }; }
    const g = h.github || {};
    if (h.sync?.on && !g.login) p.push('GitHub 没登录：同步用不了');
    else if (g.login) {
      if (g.expired && !g.renews) p.push(`GitHub 登录过期了，而且不会自动续期：要在这台重新登录（${g.login}）`);
      else if (!g.renews) p.push(`GitHub 登录不会自动续期（旧登录），${g.expiresAt ? `${g.expiresAt.slice(0, 16).replace('T', ' ')} 到期，` : ''}到期前在这台重新登录一次`);
      else ok.push(`GitHub 已登录（${g.login}），会自动续期`);
      if (g.error) p.push(`GitHub 登录出错：${g.error}`);
    }
    if (h.sync) {
      if (!h.sync.on) p.push('没开同步');
      else if (h.sync.error) p.push(`同步出错：${h.sync.error}（上次成功 ${span(ago(h.sync.at, now))}）`);
      else if (ago(h.sync.at, now) == null || ago(h.sync.at, now) > 60) p.push(`同步上次成功是 ${span(ago(h.sync.at, now))}`);
      else ok.push(`同步正常（${span(ago(h.sync.at, now))}）`);
    }
    const k = h.keys;
    if (k) {
      const miss = [...keysAnywhere].filter(x => !k.has?.[x]);
      if (miss.length) p.push(`缺 key：${miss.join('、')}（别的电脑有）${k.vault ? (k.auto ? '' : '，这台还没输密钥箱口令') : ''}`);
      if (k.stale) p.push('密钥箱里有更新的 key 还没取下来（口令可能在别台换过，要重输）');
      if (!miss.length && !k.stale) ok.push('key 齐全');
    }
    if (h.fault) p.push(`程序自己出过错（${span(ago(h.fault.at, now))}，${h.fault.n} 次）：${h.fault.text}。详细的在那台的 local\\faults.log`);
    for (const [svc, e] of Object.entries(h.quotaErrors || {})) p.push(`${svc} 额度查不到：${e}`);
    return { name: d.name, id: d.id, app: d.app, lastSeen: d.lastSeen, problems: p, ok };
  });
}

/** 给 bot 看的一段话 */
function report(dataDir, now = Date.now()) {
  const list = check(dataDir, now);
  if (!list.length) return '没有任何电脑登记过（data/devices 是空的）。';
  const bad = list.filter(d => d.problems.length);
  return [`${list.length} 台电脑，${bad.length ? `${bad.length} 台有问题` : '都正常'}。`,
    ...list.map(d => `\n【${d.name}】Mass ${d.app || '?'}，上次报到 ${span(ago(d.lastSeen, now))}\n${d.problems.length ? d.problems.map(x => `- 问题：${x}`).join('\n') : '- 没发现问题'}${d.ok.length ? `\n- 正常：${d.ok.join('；')}` : ''}`)].join('\n');
}

// ---------------------------------------------------------------- token 用量和运行健康（目标是省钱）
// bots：[{ name, model, runs: [运行记录], schedules: [定时] }]，main.js 从 store 里取好再给
const fmt = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const BIG = 1e6;   // 一次运行累计读进去超过这么多 token（每一轮都重读上下文，含缓存）：这次活拖得太长或上下文太大

function usage(bots, { days = 7, now = Date.now() } = {}) {
  const since = now - days * 864e5, rows = [];
  for (const b of bots) {
    const runs = (b.runs || []).filter(r => new Date(r.startedAt) >= since);
    const u = runs.reduce((a, r) => { const x = r.usage || {}; a.input += x.input || 0; a.output += x.output || 0; a.cache += x.cacheRead || 0; a.cost += x.cost || 0; return a; }, { input: 0, output: 0, cache: 0, cost: 0 });
    const read = r => (r.usage?.input || 0) + (r.usage?.cacheRead || 0);
    const big = runs.filter(r => read(r) > BIG);
    const stuck = (b.runs || []).filter(r => r.status === 'running' && now - new Date(r.updatedAt || r.startedAt) > 60 * MIN);
    const failed = runs.filter(r => r.status === 'failed');
    const scheds = (b.schedules || []).map(x => `${x.name || x.id}（${{ hour: '每小时', day: '每天', weekday: '工作日', week: '每周' }[x.every] || x.every}）`);
    rows.push({ name: b.name, model: b.model, runs: runs.length, ...u, tokens: u.input + u.output + u.cache, big: big.length, maxRead: Math.max(0, ...runs.map(read)), stuck: stuck.length, failed: failed.length, scheds });
  }
  return rows.sort((a, b) => b.tokens - a.tokens);
}

function usageReport(bots, opt = {}) {
  const days = opt.days || 7, rows = usage(bots, { ...opt, days }), used = rows.filter(r => r.runs || r.stuck || r.scheds.length);
  if (!used.length) return `最近 ${days} 天没有 bot 跑过活。`;
  const total = used.reduce((a, r) => a + r.tokens, 0), cost = used.reduce((a, r) => a + r.cost, 0);
  return [`最近 ${days} 天：${used.reduce((a, r) => a + r.runs, 0)} 次运行，共 ${fmt(total)} token${cost ? `，记到的花费 $${cost.toFixed(2)}` : ''}（包月的服务不记钱，只看 token）。按用量从多到少：`,
    ...used.map(r => {
      const flags = [r.big ? `${r.big} 次运行累计读了超过 ${fmt(BIG)}（最多一次 ${fmt(r.maxRead)}）：活拖得太长或上下文太大` : '', r.stuck ? `${r.stuck} 条卡住超过 1 小时还在跑` : '', r.failed ? `${r.failed} 次失败` : ''].filter(Boolean);
      return `\n【${r.name}】${r.model || '?'}：${r.runs} 次，读 ${fmt(r.input)} + 缓存 ${fmt(r.cache)}，写 ${fmt(r.output)}${r.runs ? `，平均每次 ${fmt(Math.round(r.tokens / r.runs))}` : ''}${r.cost ? `，$${r.cost.toFixed(2)}` : ''}`
        + (flags.length ? `\n- 要看：${flags.join('；')}` : '') + (r.scheds.length ? `\n- 定时：${r.scheds.join('、')}` : '');
    })].join('\n');
}

module.exports = { check, report, devices, usage, usageReport };
