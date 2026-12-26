// 把工作台存的 Steam 在线人数、评测、销量、愿望单搬进 Mass（src/steamstats.js）：node scripts/move-steamstats.cjs <工作台> <数据目录> <这台的设备编号> [--check]
// 只读工作台；Mass 里已经有这台的数就不动。--check 只核对。
const fs = require('fs'), path = require('path');
const S = require('../src/steamstats');
const [nb, data, device] = process.argv.slice(2).filter(a => !a.startsWith('--')), check = process.argv.includes('--check');
if (!nb || !data || !/^[\w-]+$/.test(device || '')) { console.error('写清楚：工作台文件夹、数据目录、设备编号'); process.exit(2); }
const old = k => { try { return JSON.parse(fs.readFileSync(path.join(nb, 'tmp', 'intel', 'mysteam', `${k}.json`), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
const iso = s => (s ? new Date(s).toISOString() : ''), each = (o, f) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, f(v, k)])), last = l => l.filter(Boolean).sort().at(-1) || '';   // 那边的时间没写时区 = 这台电脑的当地时间
const p = old('players'), r = old('reviews'), s = old('sales'), w = old('wishlist');
const out = {
  players: { apps: each(p, days => each(days, x => ({ peak: x.peak, last: x.last, n: x.samples, at: iso(x.at) }))) },
  reviews: { apps: each(r, x => ({ at: iso(x.at), total: x.total, up: x.positive, down: x.negative, desc: x.desc, newest: x.newest, days: each(x.days, y => ({ n: y.added, up: y.positive })), bad: (x.negatives || []).map(b => ({ id: b.id, at: iso(b.at), lang: b.language, text: b.text, minutes: b.playtimeMinutes, url: b.url })) })) },
  sales: { at: iso(s.at), mark: s.highwatermark || '0', days: Object.fromEntries(Object.entries(s.days || {}).map(([day, by]) => [S.dayOf(day), each(by, x => ({ units: x.units, returns: Math.abs(x.returns), keys: x.activations, gross: x.grossUsd, net: x.netUsd, by: each(x.countries, c => ({ units: c.units, net: c.netUsd })) }))])) },
  wishlist: { apps: each(w, days => each(days, x => (x.none ? { none: true, at: iso(x.at) } : { adds: x.adds, deletes: x.deletes, bought: x.purchases, gifts: x.gifts, at: iso(x.at), by: x.countries || {} }))) },
};
for (const k of ['players', 'wishlist']) out[k].at = last(Object.values(out[k].apps).flatMap(days => Object.values(days).map(x => x.at)));
out.reviews.at = last(Object.values(out.reviews.apps).map(x => x.at));
const have = k => fs.existsSync(path.join(data, 'release', 'steam', device, `${k}.json`));
if (!check) { const had = Object.keys(out).filter(have); if (had.length) { console.error(`Mass 里已经有了：${had.join('、')}，没有动`); process.exit(1); } for (const [k, v] of Object.entries(out)) S.write(data, device, k, v); }
const wrong = [], now = Object.fromEntries(Object.keys(out).map(k => [k, S.read(data, device, k)])), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const [k, v] of Object.entries(out)) for (const [id, x] of Object.entries(k === 'sales' ? v.days : v.apps)) {
  const y = (k === 'sales' ? now[k].days : now[k].apps)?.[id];
  if (check) { if (!y) wrong.push(`${k} ${id}`); } else if (!same(x, y)) wrong.push(`${k} ${id}`);
}
const n = o => Object.values(o).reduce((k, x) => k + Object.keys(x).length, 0);
console.log(`在线人数 ${n(out.players.apps)} 天，评测 ${Object.values(out.reviews.apps).reduce((k, x) => k + x.total, 0)} 条，销量 ${Object.keys(out.sales.days).length} 天，愿望单 ${n(out.wishlist.apps)} 天`);
console.log(wrong.length ? `对不上 ${wrong.length} 处：${wrong.slice(0, 10).join('、')}` : '都对'); process.exit(wrong.length ? 1 : 0);
