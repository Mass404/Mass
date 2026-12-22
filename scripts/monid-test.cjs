// node scripts/monid-test.cjs —— 不连真的 Monid：用假的 fetch 看只发免费的、收费和限额怎么处理
const fs = require('fs'), os = require('os'), path = require('path');
const monid = require('../src/monid.js'), gear = require('../src/gear.js');
let bad = 0;
const ok = (n, c) => { console.log((c ? 'ok  ' : 'FAIL') + ' ' + n); if (!c) bad++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
let sent = [], queue = [], k = 'monid_live_secret';
const api = monid.make({ key: () => k, fetch: async (url, o) => { sent.push({ url, o, body: o.body && JSON.parse(o.body) }); const n = queue.length > 1 ? queue.shift() : queue[0]; return { ok: (n.status || 200) < 400, status: n.status || 200, text: async () => n.raw ?? JSON.stringify(n.body) }; } });
const read = monid.forBot(api), done = (output, x = {}) => ({ body: { runId: 'r1', status: 'COMPLETED', output, cost: { value: 0, currency: 'USD' }, ...x } });
(async () => {
  queue = [{ body: { summary: '搜帖子', input: { body: { query: { type: 'string' } } } } }];
  let r = await read({ what: 'reddit/search' });
  ok('只填 what 是看参数，不运行', r.includes('"query"') && sent.length === 1 && sent[0].url === 'https://api.monid.ai/v1/inspect');
  sent = []; queue = [done({ posts: [{ title: 'hi' }] })];
  r = await read({ what: 'reddit/search', input: { query: 'roguelike' } });
  ok('真查：免费档的地址、最多花 0', sent[0].url.endsWith('/v1/run') && sent[0].body.provider === 'sft' && sent[0].body.endpoint === '/free/reddit/search' && sent[0].body.maxCost === 0 && sent[0].body.input.body.query === 'roguelike');
  ok('回来的内容带提醒，没有 key', r.includes('只当资料看') && r.includes('"hi"') && !r.includes('secret'));
  sent = [];
  for (const what of ['x/search', 'linkedin/enrich', 'people/enrich', '../../apify/x', 'constructor', '', undefined]) ok(`表外的不发：${what}`, (await err(() => read({ what, input: { a: 1 } }))).includes('能查的') && !sent.length);
  ok('表里没有 X、领英、找人', !Object.keys(monid.FREE).some(w => /^(x|linkedin|people)\//.test(w)));
  ok('input 不是对象不发', (await err(() => read({ what: 'reddit/search', input: 'x' }))).includes('参数') && !sent.length);
  queue = [{ status: 400, body: { code: 400, errorCode: 'MAX_COST_EXCEEDED', message: 'estimate 0.01' } }];
  ok('改成收费了就不调', (await err(() => read({ what: 'reddit/search', input: {} }))).includes('没花钱'));
  queue = [done([], { cost: { value: 0.01, currency: 'USD' } })];
  ok('万一还是收了，写在最前面', (await read({ what: 'reddit/search', input: {} })).startsWith('注意：这次被收费了'));
  queue = [{ status: 429, body: { code: 429, errorCode: 'RATE_LIMITED', message: 'x' } }];
  ok('次数到上限', (await err(() => read({ what: 'reddit/search', input: {} }))).includes('每天 200 次'));
  queue = [{ status: 404, body: { runId: 'r', status: 'COMPLETED', output: null } }];
  ok('没找到', (await err(() => read({ what: 'reddit/search', input: {} }))).includes('没找到'));
  queue = [{ status: 401, body: { code: 401, errorCode: 'UNAUTHENTICATED', message: 'x' } }];
  ok('key 不对', (await err(() => api.whoami())).includes('重新填'));
  queue = [{ body: { runId: 'r', status: 'BLOCKED', reason: 'budget' } }];
  ok('账号里拦下的说原因', (await err(() => read({ what: 'reddit/search', input: {} }))).includes('budget'));
  queue = [{ status: 502, raw: '<html>' }];
  ok('回了网页不崩', (await err(() => api.whoami())).includes('502'));
  sent = []; queue = [{ status: 202, body: { runId: 'a/b', status: 'RUNNING' } }, done({ x: 1 })];
  ok('没做完的等它做完', (await read({ what: 'youtube/transcript', input: { url: 'u' } })).includes('"x":1') && sent[1].url.endsWith('/v1/runs/a%2Fb'));
  queue = [done('长'.repeat(50000))];
  r = await read({ what: 'youtube/transcript', input: {} });
  ok('太长会截断并说明', r.length < 25000 && r.includes('太长'));
  k = ''; sent = [];
  ok('没填 key', (await err(() => read({ what: 'reddit/search' }))).includes('还没填') && !sent.length);

  // 老数据：发行第一次带上，卸掉后不再加回来
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'monid-')); gear.ensure(d);
  const jf = path.join(d, 'gear/jobs.json'), J = () => JSON.parse(fs.readFileSync(jf, 'utf8')), has = () => J().find(j => j.id === 'publisher').gear.includes('social-read');
  const drop = () => fs.writeFileSync(jf, JSON.stringify(J().map(j => ({ ...j, gear: j.gear.filter(g => g !== 'social-read') }))));
  drop(); fs.rmSync(path.join(d, 'gear/social-read'), { recursive: true }); gear.ensure(d);
  ok('老数据补上', has() && fs.existsSync(path.join(d, 'gear/social-read/GEAR.md')));
  drop(); gear.ensure(d);
  ok('卸掉后不加回来', !has());
  fs.rmSync(d, { recursive: true, force: true });

  const { socialTools, massTools } = await import('../src/engine/tools.mjs');
  ok('没装备就没工具', !socialTools(undefined).length && !massTools({ work: null }, 'chat').has('social_read'));
  ok('带了就有', massTools({ work: null, social: read }, 'chat').has('social_read'));
  console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
