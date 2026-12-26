// Steam 上的数（src/steamstats.js）：四种怎么取、怎么合、哪台取、出错时不漏 key、给 AI 的文字、搬家脚本。接口用假的。node scripts/steamstats-test.cjs
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const S = require('../src/steamstats');
let bad = 0;
const ok = (n, v, x = '') => { console.log(`${v ? '✓' : '✗'} ${n}${v ? '' : `  ${typeof x === 'string' ? x : JSON.stringify(x)}`}`); if (!v) bad++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-steam-')), d = path.join(tmp, 'data');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };

(async () => {
  put(path.join(d, 'release', 'upload.json'), { apps: [{ id: 'hvz', name: '甲', dirs: {}, full: { appId: '100' }, demo: { appId: '200' } }, { id: 'soon', name: '没上线', dirs: {}, full: { appId: '300' } }, { id: 'no', name: '没上 Steam', dirs: {} }] });
  let t = Date.parse('2026-12-26T20:00:00Z'), online = 5, asked = [], fail = null, down = false; const H = 3600e3, sec = s => Math.floor(Date.parse(s) / 1000);
  let reviews = [{ recommendationid: '3', timestamp_created: sec('2026-12-26T17:00:00Z'), voted_up: false, review: ' 太\n难 ', language: 'schinese', author: { steamid: '7', playtime_at_review: 90 } }, { recommendationid: '2', timestamp_created: sec('2026-12-25T10:00:00Z'), voted_up: true }, { recommendationid: '1', timestamp_created: sec('2026-10-01T10:00:00Z'), voted_up: true }];
  const sale = (app, country, units, net, more = {}) => ({ primary_appid: app, appid: 9, country_code: country, net_units_sold: String(units), net_sales_usd: String(net), gross_units_returned: 0, gross_units_activated: 0, gross_sales_usd: String(net), ...more });
  let sales = { mark: '50', dates: { '2026/12/24': [[sale(100, 'CN', 3, 9.1), sale(100, 'US', 1, 4.05)], [sale(100, 'CN', 2, 6.1, { gross_units_returned: -1 })]] } };
  const wish = { 100: '2026-12-20', 200: null };
  const fetch = async url => {
    const u = new URL(url), q = u.searchParams, name = u.pathname.split('/')[2]; asked.push([name, url]);
    if (down) throw new Error(`连不上 ${url}`);
    const back = (r, status = 200) => ({ ok: status < 400, status, json: async () => ({ response: r }) });
    if (fail?.[name]) return back({}, fail[name]);
    if (name === 'GetNumberOfCurrentPlayers') return q.get('appid') === '300' ? back({ result: 42 }, 404) : back({ result: 1, player_count: q.get('appid') === '100' ? online : 0 });
    if (name === 'GetAppReviews') { const a = JSON.parse(q.get('input_json')); if (a.appid !== 100) return back(a.appid === 200 ? { query_summary: { total_reviews: 0 }, reviews: [] } : {}); const i = a.cursor === '*' ? 0 : Number(a.cursor); return back({ query_summary: { total_reviews: 10, total_positive: 8, total_negative: 2, review_score_desc: 'Positive' }, reviews: reviews.slice(i, i + 1), cursor: String(i + 1) }); }
    if (name === 'GetChangedDatesForPartner') return back(q.get('highwatermark') === sales.mark ? { result_highwatermark: sales.mark } : { dates: Object.keys(sales.dates), result_highwatermark: sales.mark });
    if (name === 'GetDetailedSales') { const pages = sales.dates[q.get('date')], i = Number(q.get('highwatermark_id')); return back({ results: pages[i] || [], max_id: String(Math.min(i + 1, pages.length)) }); }
    if (name === 'GetAppWishlistReporting') { const id = q.get('appid'); if (id === '300') return back({}, 403); const min = wish[id]; if (min && q.get('date') < min) return back({ app_min_date: min }); return min ? back({ wishlist_summary: { wishlist_adds: 4, wishlist_deletes: 1, wishlist_purchases: 2 }, country_summary: [{ country_code: 'CN', summary_actions: { wishlist_adds: 3 } }, { country_code: 'US', summary_actions: { wishlist_adds: 0 } }] }) : back({}); }
    throw new Error(name);
  };
  let key = 'SECRETKEY'; const mk = (device, k) => S.make({ dataDir: () => d, device: () => device, key: k, fetch, now: () => t, wait: async () => {} }), A = mk('pc', () => key), B = mk('other', () => '');
  const app = (v, id) => v.apps.find(x => x.id === id);

  await A.tick(); let v = A.view(), a = app(v, '100');
  ok('在线人数：没上线的回 404 不算出错', a.now.n === 5 && app(v, '300').now === null && !v.failed.length, v.failed);
  ok('日期按北京时间记', a.days[0].day === '2026-12-27' && a.days[0].peak === 5, a.days[0]);
  ok('评测：翻页到 30 天前为止，差评留原文', a.reviews.total === 10 && a.reviews.up === 8 && a.days[0].reviews === 1 && a.days[0].up === 0 && a.bad.length === 1 && a.bad[0].text === '太 难' && a.bad[0].url.includes('/profiles/7/recommended/100'), a.bad);
  ok('一条评测也没有的不显示', app(v, '200').reviews === null);
  ok('销量：几页加起来，按主 App 和国家', a.sold.units === 6 && a.sold.net === 19.25 && a.sold.returns === 1 && a.from.sold[0].join() === '中国,5' && a.days.find(x => x.day === '2026-12-24').units === 6, a.sold);
  ok('愿望单：商店页上线前的不再问，没有权限的跳过', a.recent.adds === 4 * 6 && a.from.wish[0].join() === '中国,18' && app(v, '300').recent.adds === 0, a.recent);
  const n0 = asked.length; await A.tick(); ok('没到点不取', asked.length === n0);

  t += 2 * H; online = 3; reviews = [{ recommendationid: '4', timestamp_created: sec('2026-12-26T21:00:00Z'), voted_up: true }, ...reviews]; asked = []; await A.tick(); a = app(A.view(), '100');
  ok('两小时后只取在线人数，最高的留着', asked.every(x => x[0] === 'GetNumberOfCurrentPlayers') && a.days[0].peak === 5 && a.now.n === 3, asked.map(x => x[0]));
  t += 4 * H; asked = []; await A.tick(); a = app(A.view(), '100');
  ok('再取评测只加新的', a.days[0].reviews === 2 && a.bad.length === 1 && asked.filter(x => x[0] === 'GetAppReviews' && x[1].includes('%22appid%22%3A100')).length === 2, asked.length);
  sales = { mark: '60', dates: { '2026/12/24': [[sale(100, 'CN', 9, 30)]] } }; t += 6 * H; asked = []; await A.tick(); a = app(A.view(), '100');
  ok('改过的日期整天换掉', a.sold.units === 9 && a.sold.net === 30, a.sold);
  ok('愿望单只重取最近 3 天', asked.filter(x => x[0] === 'GetAppWishlistReporting' && x[1].includes('appid=100')).length === 3);

  asked = []; ok('没有财务 key 的那台不重复取', B.tick() === null && !asked.length && B.view().here === false && app(B.view(), '100').sold.units === 9);
  t += 49 * H; await B.tick(); ok('有 key 的那台两天没取，另一台先取公开的', asked.length > 0 && asked.every(x => ['GetNumberOfCurrentPlayers', 'GetAppReviews'].includes(x[0])));
  online = 8; t += 60e3; await B.run(); ok('两台取的合在一起，新的算现在', app(A.view(), '100').now.n === 8 && app(A.view(), '100').sold.units === 9);

  fail = { GetChangedDatesForPartner: 403 }; await A.run(); v = A.view(); ok('key 不对说得清，数还在', /销量：Steam 不认这把财务 key/.test(v.failed.join()) && app(v, '100').sold.units === 9, v.failed);
  fail = null; down = true; await A.run(); v = A.view(); ok('断网：报错里没有 key 和网址', v.failed.length === 4 && v.failed.every(x => x.length < 40) && !/SECRETKEY/.test(JSON.stringify(v)) && !/http/i.test(v.failed.join()), v.failed);
  asked = []; t += 60e3; await A.tick(); ok('刚失败过半小时内不再试', !asked.length); t += 13 * H; down = false; await A.tick(); ok('过后自己好', !A.view().failed.length, A.view().failed);
  ok('存的文件里没有 key', !fs.readdirSync(path.join(d, 'release', 'steam', 'pc')).some(f => fs.readFileSync(path.join(d, 'release', 'steam', 'pc', f), 'utf8').includes('SECRETKEY')));

  const text = A.act({ project: 'hvz', days: 30, bad: true }); ok('给 AI 的文字', /一共卖出 9 份，净收入 30 美元/.test(text) && /太 难/.test(text) && /中国/.test(text) && !/没上线/.test(text), text.slice(0, 200));
  let e = ''; try { A.act({ project: 'xx' }); } catch (x) { e = x.message; } ok('没有的游戏说有哪些', /hvz/.test(e), e);

  // 从工作台搬：那边的日期没写时区，是那台电脑的当地时间
  const nb = path.join(tmp, 'nb'), old = path.join(nb, 'tmp', 'intel', 'mysteam'), d2 = path.join(tmp, 'd2'); put(path.join(d2, 'release', 'upload.json'), fs.readFileSync(path.join(d, 'release', 'upload.json'), 'utf8'));
  put(path.join(old, 'players.json'), { 100: { '2026-12-19': { peak: 9, last: 2, samples: 4, at: '2026-12-19T09:18:30' } } });
  put(path.join(old, 'reviews.json'), { 100: { at: '2026-12-20T09:12:57', total: 62, positive: 60, negative: 2, desc: 'x', newest: 5, days: { '2026-12-18': { added: 3, positive: 2 } }, negatives: [{ id: '1', at: '2026-12-18T01:00:00', language: 'en', text: 'bad', playtimeMinutes: 30, url: 'https://x' }] } });
  put(path.join(old, 'sales.json'), { highwatermark: '77', at: '2026-12-20T03:37:45', days: { '2026/12/19': { 100: { units: 4, returns: -1, activations: 0, grossUsd: 20, netUsd: 10.005, countries: { CN: { units: 4, netUsd: 10.005 } } } } } });
  put(path.join(old, 'wishlist.json'), { 100: { '2026-11-01': { none: true, at: '2026-12-20T03:37:45', countries: {} }, '2026-12-18': { adds: 6, deletes: 1, purchases: 2, gifts: 0, none: false, at: '2026-12-20T03:37:45', countries: { CN: 6 } } } });
  const move = (...x) => execFileSync(process.execPath, [path.join(__dirname, 'move-steamstats.cjs'), nb, d2, 'pc', ...x], { encoding: 'utf8' });
  const said = move(); let twice = ''; try { move(); } catch (x) { twice = String(x.stdout) + x.stderr; }
  const C = S.make({ dataDir: () => d2, device: () => 'pc', key: () => 'k', fetch, now: () => Date.parse('2026-12-20T20:00:00Z') }), c = app(C.view(), '100');
  ok('搬过来都在', c.sold.units === 4 && c.sold.returns === 1 && c.reviews.total === 62 && c.bad[0].minutes === 30 && c.recent.adds === 6 && c.days.find(x => x.day === '2026-12-19').peak === 9 && c.days.find(x => x.day === '2026-12-18').up === 2 && S.read(d2, 'pc', 'sales').mark === '77', c);
  ok('搬过一次不再盖掉', /已经有/.test(twice) && /都对/.test(said), said + twice);
  fs.rmSync(tmp, { recursive: true, force: true }); console.log(bad ? `${bad} 处不对` : '都对'); process.exit(bad ? 1 : 0);
})();
