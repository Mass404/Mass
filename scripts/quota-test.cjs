// node scripts/quota-test.cjs
// 额度：三家的回答怎么认、过了恢复时间当满的、最紧的一档；问的过程用假程序和假网络走一遍。
const path = require('path'), fs = require('fs'), os = require('os'), { pathToFileURL } = require('url');
const V = require('../src/quotaview');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const errOf = async fn => { try { await fn(); return ''; } catch (e) { return e.message; } };
(async () => {
  const Q = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'quota.mjs')).href);
  const soon = new Date(Date.now() + 3600e3).toISOString(), past = new Date(Date.now() - 1000).toISOString();
  const keys = q => q.tiers.map(t => `${t.key}:${t.used}`).join(' ');
  let q = Q.fromCodex({ rateLimits: { primary: { usedPercent: 44, windowDurationMins: 10080, resetsAt: 1798325527 }, secondary: null, credits: { hasCredits: true, unlimited: false, balance: '7936.65' } } });
  ok('Codex 只有每周一档，点数另记', keys(q) === 'week:44' && q.credits === 7936 && q.tiers[0].resetsAt === new Date(1798325527e3).toISOString(), JSON.stringify(q));
  q = Q.fromCodex({ rateLimits: { primary: { usedPercent: 80, windowDurationMins: 10080 }, secondary: { usedPercent: 10, windowDurationMins: 300 } } });
  ok('Codex 两档：短的排前', keys(q) === '5h:10 week:80');
  q = Q.fromOpenCode({ usage: { rolling: { status: 'ok', percent: 30, resetsAt: soon }, weekly: { status: 'rate-limited', percent: 100, resetsAt: soon }, monthly: { status: 'ok', percent: 50, resetsAt: soon } } });
  ok('OpenCode Go 三档分开', keys(q) === '5h:30 week:100 month:50');
  ok('最紧的是用完的每周', V.tightest(V.view(q)).key === 'week' && V.tightest(V.view(q)).left === 0);
  q = Q.fromClaude({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 12.4, resets_at: past }, seven_day: { utilization: 70, resets_at: soon }, seven_day_opus: { utilization: 90, resets_at: soon }, seven_day_sonnet: null } });
  ok('Claude 的简称认出实际版本，默认那条不算', JSON.stringify(Q.claudeIds([{ value: 'default', resolvedModel: 'claude-opus-5-6' }, { value: 'opus', resolvedModel: 'claude-opus-5-6' }])) === '{"claude/opus":"claude-opus-5-6"}' && JSON.stringify(Q.claudeIds()) === '{}');
  ok('Claude 的档', keys(q) === '5h:12 week:70 week-opus:90');
  ok('过了恢复时间：那一档算满', V.view(q).tiers[0].left === 100 && V.view(q).tiers[0].resetsAt === '');
  ok('Opus 的限额只算给 Opus', V.tightest(V.forModel(V.view(q), 'claude/opus')).key === 'week-opus' && V.tightest(V.forModel(V.view(q), 'claude/sonnet')).key === 'week');
  ok('没登录就说查不到，不报 0', /没说额度/.test(await errOf(() => Q.fromClaude({ rate_limits_available: false, rate_limits: null }))) && V.view(null) === null && V.tightest(null) === null);
  ok('认得是哪家', V.serviceOf('ocgo/x') === 'ocgo' && V.serviceOf('别的/x') === '');

  let sent;
  const net = (status, body) => async (url, o) => { sent = { url, o }; return { status, ok: status === 200, json: async () => body }; };
  await Q.askOpenCode('k1', net(200, { usage: { rolling: { status: 'ok', percent: 1, resetsAt: soon } } }));
  ok('key 只送到 opencode.ai，不跟着跳转', sent.url.startsWith('https://opencode.ai/') && sent.o.headers.Authorization === 'Bearer k1' && sent.o.redirect === 'error');
  ok('key 不对、没套餐说得清楚', /key 不对/.test(await errOf(() => Q.askOpenCode('x', net(401)))) && /没有 Go 套餐/.test(await errOf(() => Q.askOpenCode('x', net(403)))));

  // 假的 codex：照 app-server 的规矩一问一答
  ok('程序不在：报错，不挂住', !!await errOf(() => Q.askCodex(path.join(os.tmpdir(), '没有这个.exe'))));
  ok('程序马上退了：报错，不挂住', !!await errOf(() => Q.askCodex(process.execPath)));
  q = Q.fromCommandCode({ credits: { credits: { monthlyCredits: 52.5, purchasedCredits: 0, freeCredits: 0, windowLimits: { fiveHour: { used: 3, cap: 10, resetAt: soon }, weekly: { used: 20, cap: 40, resetAt: soon } } } }, subscription: { data: { planId: 'individual-goat', status: 'active', currentPeriodEnd: soon } }, summary: { totalCost: 17.5 } });
  ok('Command Code：5 小时、每周按用量/上限，本月按 GOAT 的 70 刀算', q.tiers.map(t => `${t.key}:${t.used}`).join() === '5h:30,week:50,month:25', JSON.stringify(q));
  q = Q.fromCommandCode({ credits: { credits: { monthlyCredits: 10 } }, subscription: { data: { planId: 'individual-goat', status: 'active' } } });
  ok('Command Code 没有窗口限额时只有本月', q.tiers.length === 1 && q.tiers[0].key === 'month' && q.tiers[0].used === 86 && /官方没给/.test(q.gap) && /windowLimits=没有/.test(q.shape), JSON.stringify(q));
  q = Q.fromCommandCode({ credits: { credits: { monthlyCredits: 10, windowLimits: { limited: false, fiveHour: null } } }, subscription: { data: { planId: 'individual-goat', status: 'active' } } });
  ok('只记官方给了哪些字段，不记数', /windowLimits=limited:false fiveHour:null/.test(q.shape) && !/10|86/.test(q.shape), q.shape);
  let asked = [];
  q = await Q.askCommandCode('k', async u => { asked.push(new URL(u).pathname); const p = new URL(u).pathname; return { ok: true, status: 200, json: async () => (p === '/v1/whoami' ? { org: { id: 'o1' } } : p === '/v1/billing/credits' ? { credits: { monthlyCredits: 35 } } : p === '/v1/billing/subscriptions' ? { data: { planId: 'individual-goat', status: 'active', currentPeriodStart: soon } } : { totalCost: 35 }) }; });
  ok('Command Code 问了四个接口，用 org 查', asked.sort().join() === '/v1/billing/credits,/v1/billing/subscriptions,/v1/usage/summary,/v1/whoami' && q.tiers[0].used === 50);
  // MiniMax：百分比是字符串，时间是毫秒；用完、不限、不是套餐的 key
  const mm = (x = {}) => ({ base_resp: { status_code: 0 }, model_remains: [{ model_name: 'general', current_interval_used_percent: '8%', current_interval_total_percent: '100%', current_interval_status: 1, end_time: Date.parse(soon), current_weekly_used_percent: '19%', current_weekly_total_percent: '100%', current_weekly_status: 1, weekly_end_time: Date.parse(soon), ...x }] });
  q = await Q.askMiniMax('mk', net(200, mm()));
  ok('MiniMax：5 小时和每周，key 只送国内站', keys(q) === '5h:8 week:19' && q.tiers[0].resetsAt === soon && sent.url.startsWith('https://api.minimax.cn/') && sent.o.headers.Authorization === 'Bearer mk' && sent.o.redirect === 'error', JSON.stringify(q));
  ok('MiniMax：用完算 100，不限的不列', keys(Q.fromMiniMax(mm({ current_interval_status: 2, current_weekly_status: 3 }))) === '5h:100');
  const boom = async fn => { try { await fn(); return {}; } catch (e) { return e; } }, mmErr = (status, body) => boom(() => Q.askMiniMax('x', net(status, body)));
  for (const [what, body] of [['只回 base_resp', { base_resp: { status_code: 0, status_msg: 'success' } }], ['base_resp 里连状态号都没有', { base_resp: {} }], ['model_remains 是空的', { base_resp: { status_code: 0 }, model_remains: [] }], ['1003 没权限', { base_resp: { status_code: 1003, status_msg: 'x' } }]]) {
    const e = await mmErr(200, body);
    ok(`MiniMax：不是套餐的 key（${what}）说清楚查不到，不算出错`, /不是包月套餐/.test(e.message) && e.none === true, e.message);
  }
  for (const [what, status, body, want] of [['key 无效 1016', 200, { base_resp: { status_code: 1016, status_msg: 'invalid api key' } }, /^key 不对$/], ['401', 401, null, /^key 不对$/], ['别的错误码', 200, { base_resp: { status_code: 1002, status_msg: 'rate limit' } }, /回了 1002 rate limit/], ['500', 500, null, /回了 500/], ['500 带空 base_resp', 500, { base_resp: {} }, /回了 500/], ['不是 JSON', 200, null, /没说额度/], ['空的', 200, {}, /没说额度/], ['多出不认识的字段', 200, { base_resp: { status_code: 0 }, plan_remains: [1] }, /没说额度/]]) {
    const e = await mmErr(status, body);
    ok(`MiniMax：${what}，照样算出错`, want.test(e.message) && !e.none, e.message);
  }
  const down = await boom(() => Q.askMiniMax('x', async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); }));
  ok('MiniMax：断网照样算出错', /DISCONNECTED/.test(down.message) && !down.none, down.message);
  {   // 接到 main.js：官方不给查的不进底层排查，也不留旧套餐的数；真出错的照报
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8').replace(/\r\n/g, '\n'), cut = n => src.match(new RegExp(`^function ${n}\\([\\s\\S]*?^}`, 'm'))[0];
    let reply;
    const c = { engine: { quotaAsks: () => ({ minimax: () => Q.askMiniMax('x', reply) }) }, readKey: () => '', redact: s => s, notifyChanged() {}, readJson: () => ({}), githubPath: () => '', gh: {}, syncTarget: () => null, syncState: {}, vaultView: () => ({}), PROVIDERS: [] };
    require('vm').runInNewContext(`const quotas = {}; let quotaBusy = null, quotaAt = 0;\n${cut('refreshQuota')}\n${cut('healthOf')}\nthis.quotas = quotas; this.refreshQuota = refreshQuota; this.healthOf = healthOf;`, c);
    const round = async f => { reply = f; await c.refreshQuota(-1); return c.healthOf().quotaErrors.minimax; };
    ok('底层排查：查到额度时没问题', await round(net(200, mm())) === undefined && c.quotas.minimax.tiers.length === 2);
    ok('底层排查：断网报问题，留着上次的数', /断了/.test(await round(async () => { throw new Error('断了'); })) && c.quotas.minimax.tiers.length === 2);
    ok('底层排查：不是套餐的 key 不报问题，机房仍写着原因，旧数不留', await round(net(200, { base_resp: { status_code: 0 } })) === undefined && /不是包月套餐/.test(c.quotas.minimax.error) && !c.quotas.minimax.tiers);
    ok('底层排查：之后 key 坏了照样报', /key 不对/.test(await round(net(200, { base_resp: { status_code: 1016 } }))));
  }
  const odd = (() => { try { Q.fromMiniMax({ base_resp: { status_code: 0 }, model_remains: [{ model_name: 'general', left_count: 777 }] }); } catch (e) { return e; } })();
  ok('MiniMax：看不懂的回话记下字段名，不记数', /left_count/.test(odd.shape) && !/777/.test(odd.shape), odd.shape);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8'), js = fs.readFileSync(path.join(__dirname, '..', 'src', 'quotaui.js'), 'utf8');
  ok('页面载入了额度，机房五家都有位置', html.includes('quotaui.js') && ['ocgo', 'cmdcode', 'codex', 'claude', 'minimax'].every(k => html.includes(`data-quota="${k}"`)) && !/style\s*=/.test(js));
  {   // 没查到的原因只写一遍（12-22 用户截图：重复了）
    const el = { dataset: { quota: 'minimax' }, innerHTML: '', querySelectorAll: () => [] }, w = { mass: { quota: () => ({ minimax: { error: '没说额度' } }) } };
    require('vm').runInNewContext(js, { window: w, document: { querySelector: () => null, querySelectorAll: () => [el] }, MutationObserver: class { observe() {} }, setInterval() {}, $: () => null, esc: s => s, call: x => x });
    await w.MassQuota.engines();
    ok('没查到的原因只写一遍', el.innerHTML.split('没说额度').length === 2, el.innerHTML);
  }
  // 几时恢复：照所在地的钟点，不照电脑的时区
  const page = off => { const w = { MassGame: { offset: () => off } }; require('vm').runInNewContext(js, { window: w, document: { querySelector: () => null, querySelectorAll: () => [] }, MutationObserver: class { observe() {} }, setInterval() {}, $: () => null, esc: s => s, call: null }); return w.MassQuota.full({ tiers: [{ key: 'week', label: '每周', left: 50, resetsAt: '2026-01-05T18:52:00Z' }] }); };
  ok('恢复时间照所在地算', page(28800).includes('1/6 02:52恢复') && page(-28800).includes('1/5 10:52恢复'), page(28800));

  // 几份 Claude Code：用最新的；更新了就换；没下完、跑不起来的不用
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-cc-')), exe = path.join(process.env.SystemRoot, 'System32', 'where.exe');
  const put = (...p) => { const f = path.join(root, ...p, 'claude.exe'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(exe, f); return f; };
  Object.assign(process.env, { LOCALAPPDATA: root, APPDATA: root, USERPROFILE: root, HOME: root, PATH: '' });
  const C = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'claude.mjs')).href);
  const desk = v => put('Claude-Data', 'claude_x', 'claude-code', v, 'h'), vers = new Map();
  const own = put('.local', 'bin'); vers.set(own, '2.1.99'); vers.set(desk('2.1.98'), '2.1.98');
  const ask = async p => vers.get(p) || '';
  C.setExe(C.find());
  ok('Claude Code：自己装的最新就用它，不乱换', !await C.rescan(ask) && C.exe() === own && C.version() === '2.1.99');
  const d = desk('2.1.354');
  ok('桌面版新的还没下完跑不起来：先用旧的', !await C.rescan(ask) && C.exe() === own);
  vers.set(d, '2.1.354');
  ok('桌面版更新了，换到它，不被自己装的旧版挡住', await C.rescan(ask) && C.exe() === d && C.version() === '2.1.354');
  fs.rmSync(root, { recursive: true, force: true });
  console.log(fail ? `${fail} 项没过` : '全部通过');
  process.exit(fail ? 1 : 0);
})();
