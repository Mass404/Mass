// 底层排查、省钱排查（src/health.js）
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const h = require('../src/health');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-health-'));
fs.mkdirSync(path.join(dir, 'devices'));
const now = Date.parse('2026-12-21T12:00:00Z');
const put = d => fs.writeFileSync(path.join(dir, 'devices', d.id + '.json'), JSON.stringify(d));
put({ id: 'a', name: 'A', app: '0.1.88', lastSeen: '2026-12-21T11:55:00Z', health: { github: { login: 'x', renews: true }, sync: { on: true, at: '2026-12-21T11:50:00Z' }, keys: { has: { ocgo: true, cmdcode: true }, vault: true, auto: true } } });
put({ id: 'b', name: 'B', app: '0.1.87', lastSeen: '2026-12-21T09:00:00Z', health: { github: { login: 'x', renews: false, expired: true }, sync: { on: true, at: '2026-12-21T08:00:00Z', error: 'auth' }, keys: { has: { ocgo: true }, vault: true, auto: false }, quotaErrors: { cmdcode: '401' } } });
const r = h.check(dir, now), a = r.find(x => x.id === 'a'), b = r.find(x => x.id === 'b');
assert.deepStrictEqual(a.problems, []); console.log('ok   正常的一台没问题');
for (const k of ['上次报到', '0.1.88', '重新登录', '同步出错', '缺 key：cmdcode', '额度查不到']) assert(b.problems.some(p => p.includes(k)), k);
console.log('ok   有问题的一台：报到、版本、登录、同步、key、额度都挑出来');
assert(/1 台有问题/.test(h.report(dir, now))); console.log('ok   汇报');
const t = h.usage([{ name: 'x', model: 'm', runs: [{ startedAt: '2026-12-20T00:00:00Z', status: 'done', usage: { input: 2e6, output: 1e3, cacheRead: 0 } }, { startedAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z', status: 'running' }, { startedAt: '2026-11-01T00:00:00Z', usage: { input: 9e9 } }], schedules: [{ name: '巡检', every: 'hour' }] }], { now });
assert.strictEqual(t[0].runs, 2); assert.strictEqual(t[0].big, 1); assert.strictEqual(t[0].stuck, 1); assert.strictEqual(t[0].scheds[0], '巡检（每小时）');
console.log('ok   用量：只算最近几天，挑出读得太多、卡住的，带上定时');
fs.rmSync(dir, { recursive: true, force: true });
console.log('全部通过');
