// 自家游戏在 Steam 上的数：在线人数、评测、销量、愿望单（发行部「Steam」，12-26 从工作台搬来）。不碰 electron。
//   数据目录/release/steam/<设备>/<哪一种>.json，各台只写自己的，看的时候合起来，两台同时采也不会撞。
//     players   { at, apps: { App 编号: { 日期: { peak, last, n, at } } } }                       当天采到的最高、最近一次
//     reviews   { at, apps: { App 编号: { at, total, up, down, desc, newest, days: { 日期: { n, up } }, bad: [差评] } } }
//     sales     { at, mark, days: { 日期: { App 编号: { units, returns, keys, gross, net, by: { 国家: { units, net } } } } } }   美元，太平洋时间的日期
//     wishlist  { at, apps: { App 编号: { 日期: { adds, deletes, bought, gifts, none, at, by: { 国家: 数 } } } } }                GMT 的日期
//   在线人数和评测是公开接口；销量和愿望单要财务 key，在本机插件文件夹 steam/financial_key.txt，用的时候才读，不同步、不显示、不进报错。
//   哪台采：有财务 key 的那台；它两天没采了，别的台先采公开的两种。
// 游戏和 App 编号用上传那份名单（upload.json）。没上线的 App 接口回空，安静跳过。
const fs = require('./fsturn');
const path = require('path');
const upload = require('./upload');
const { local } = require('./calendar');

const HOUR = 3600e3, KINDS = { players: ['在线人数', 2], reviews: ['评测', 6], sales: ['销量', 12], wishlist: ['愿望单', 12] };   // 几小时采一次
const REST = 48 * HOUR, AGAIN = HOUR / 2, REVIEWS_BACK = 30, WISH_BACK = 14, WISH_FRESH = 3, PAGES = 20, BAD = 100;
const API = 'https://api.steampowered.com/', PARTNER = 'https://partner.steam-api.com/IPartnerFinancialsService/';
const root = d => path.join(d, 'release', 'steam');
const int = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; }, money = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; }, cents = n => Math.round(n * 100) / 100;
const back = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
/** 财务接口的日期可能是 2026/11/19 或 20261119 */
const dayOf = v => { const s = String(v).replace(/\D/g, ''); return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : String(v); };
const regions = new Intl.DisplayNames(['zh-CN'], { type: 'region' }), country = c => { try { return regions.of(c) || c; } catch { return c; } };

function read(d, device, kind) {
  try { return JSON.parse(fs.readFileSync(path.join(root(d), device, `${kind}.json`), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`Steam 的数读不出来：${device}/${kind}.json（${e.message}）`); }
}
function write(d, device, kind, v) { const f = path.join(root(d), device, `${kind}.json`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); }
const devices = d => { try { return fs.readdirSync(root(d), { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name); } catch { return []; } };
/** 每台采的合成一份：同一天在线取最高的，其余取后采的 */
function merged(d) {
  const all = devices(d).map(x => Object.fromEntries(Object.keys(KINDS).map(k => { try { return [k, read(d, x, k)]; } catch { return [k, {}]; } })));
  const out = { players: {}, reviews: {}, sales: {}, wishlist: {}, at: {} }, late = (a, b) => String(a?.at || '') >= String(b?.at || '');
  for (const k of Object.keys(KINDS)) out.at[k] = all.map(x => x[k].at || '').sort().at(-1) || '';
  for (const x of all) for (const [id, days] of Object.entries(x.players.apps || {})) for (const [day, v] of Object.entries(days)) { const m = out.players[id] ??= {}, o = m[day]; m[day] = o ? { ...(late(v, o) ? v : o), peak: Math.max(v.peak, o.peak) } : v; }
  for (const x of all) for (const [id, v] of Object.entries(x.reviews.apps || {})) if (!out.reviews[id] || late(v, out.reviews[id])) out.reviews[id] = v;
  for (const x of all.sort((a, b) => String(a.sales.at || '').localeCompare(String(b.sales.at || '')))) Object.assign(out.sales, x.sales.days);
  for (const x of all) for (const [id, days] of Object.entries(x.wishlist.apps || {})) for (const [day, v] of Object.entries(days)) { const m = out.wishlist[id] ??= {}; if (!m[day] || late(v, m[day])) m[day] = v; }
  return out;
}

const apps = d => { const seen = new Set(); return upload.config(d).apps.flatMap(a => ['full', 'demo'].filter(e => a[e]?.appId).map(e => ({ id: String(a[e].appId), project: a.id, game: a.name, edition: upload.EDITIONS[e] }))).filter(a => !seen.has(a.id) && seen.add(a.id)); };

/** dataDir()、device()；key()：财务 key；offset()：用户那边和 GMT 差几秒，在线人数和评测按那边的日期记；fetch；changed() */
function make({ dataDir, device, key = () => '', offset = () => 28800, fetch, changed = () => {}, now = () => Date.now(), wait = ms => new Promise(r => setTimeout(r, ms)), limit = 60e3 }) {
  const today = () => local(now(), offset()).date, d = () => dataDir(), tried = {}, failed = {}, stamp = () => new Date(now()).toISOString(); let busy = null;
  /** 网址里带着 key，所以出错时只说状态码 */
  async function get(url) {
    let r; try { r = await fetch(url, { signal: AbortSignal.timeout(limit) }); } catch { throw new Error('连不上 Steam，看看网络和代理'); }
    if (!r.ok) throw Object.assign(new Error(`Steam 回了 HTTP ${r.status}`), { status: r.status });
    try { return (await r.json()).response || {}; } catch { throw new Error('Steam 回的看不懂'); }
  }
  /** 一个 App 出错不耽误别的；最后一起报，都是一个原因就只说一遍 */
  async function each(list, fn) { const bad = []; for (const a of list) try { await fn(a); } catch (e) { if (e.stop) throw e; bad.push([`${a.game} ${a.edition}`, e.message]); } return bad.length === list.length && new Set(bad.map(x => x[1])).size === 1 ? bad[0][1] : bad.map(x => x.join('：')).join('；'); }

  const take = {
    async players(list) {
      const all = read(d(), device(), 'players'), day = today(); all.apps ??= {};
      const bad = await each(list, async a => {
        let r; try { r = await get(`${API}ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${a.id}`); } catch (e) { if (e.status === 404) return; throw e; }   // 没上线的回 404
        if (r.result !== 1 || !Number.isFinite(r.player_count)) return;
        const t = (all.apps[a.id] ??= {})[day] ??= { peak: 0, last: 0, n: 0 };
        Object.assign(t, { peak: Math.max(t.peak, r.player_count), last: r.player_count, n: t.n + 1, at: stamp() });
      });
      return [all, bad];
    },
    /** 从最新的往回翻，翻到上次看过的为止（第一次往回 30 天）；差评逐条留下 */
    async reviews(list) {
      const all = read(d(), device(), 'reviews'); all.apps ??= {};
      const bad = await each(list, async a => {
        const s = all.apps[a.id] || { newest: 0, days: {}, bad: [] }, stop = s.newest || Math.floor(now() / 1000) - REVIEWS_BACK * 86400, fresh = new Map(); let cursor = '*', sum = null;
        for (let p = 0; p < PAGES; p++) {
          if (p) await wait(1000);
          const r = await get(`${API}IUserReviewsService/GetAppReviews/v1/?input_json=${encodeURIComponent(JSON.stringify({ appid: Number(a.id), filter: 1, languages: ['all'], purchase_type: 1, num_per_page: 100, cursor, filter_offtopic_activity: false }))}`);
          if (!p) sum = r.query_summary;
          const l = r.reviews || [], newer = l.filter(x => int(x.timestamp_created) > stop);
          for (const x of newer) fresh.set(x.recommendationid, x);
          if (!l.length || newer.length < l.length || !r.cursor || r.cursor === cursor) break;
          cursor = r.cursor;
        }
        if (!sum) return;   // 没上线
        for (const x of fresh.values()) {
          const at = int(x.timestamp_created), day = (s.days[local(at * 1000, offset()).date] ??= { n: 0, up: 0 }), who = x.author?.steamid;
          day.n++; s.newest = Math.max(s.newest, at);
          if (x.voted_up ?? true) day.up++;
          else s.bad.push({ id: String(x.recommendationid), at: new Date(at * 1000).toISOString(), lang: x.language || '', text: String(x.review || '').replace(/\s+/g, ' ').trim().slice(0, 600), minutes: int(x.author?.playtime_at_review), url: who ? `https://steamcommunity.com/profiles/${who}/recommended/${a.id}/` : `https://store.steampowered.com/app/${a.id}/#app_reviews_hash` });
        }
        Object.assign(s, { at: stamp(), total: int(sum.total_reviews), up: int(sum.total_positive), down: int(sum.total_negative), desc: sum.review_score_desc || '', newest: s.newest || stop });
        s.bad = [...new Map(s.bad.map(x => [x.id, x])).values()].sort((x, y) => y.at.localeCompare(x.at)).slice(0, BAD);
        all.apps[a.id] = s;
      });
      return [all, bad];
    },
    /** 官方的做法：先问哪几天的数变过，变过的整天重取；全取成了才往前记 */
    async sales() {
      const all = read(d(), device(), 'sales'), k = encodeURIComponent(key()); all.days ??= {};
      try {
        const c = await get(`${PARTNER}GetChangedDatesForPartner/v001/?key=${k}&highwatermark=${encodeURIComponent(all.mark || '0')}`);
        for (const date of c.dates || []) {
          const by = {};
          for (let id = '0', p = 0; p < 1000; p++) {
            const r = await get(`${PARTNER}GetDetailedSales/v001/?key=${k}&date=${encodeURIComponent(date)}&highwatermark_id=${id}`), max = String(r.max_id ?? id);
            for (const x of r.results || []) addSale(by, x);
            if (max === id) break; id = max;
          }
          all.days[dayOf(date)] = by;
        }
        all.mark = String(c.result_highwatermark ?? all.mark ?? '0');
      } catch (e) { if (e.status === 401 || e.status === 403) throw new Error('Steam 不认这把财务 key，或者它没有财务权限'); throw e; }
      return [all, ''];
    },
    /** 一天问一次：最近 14 天里没有的，和最近 3 天的（Steam 每天还会改） */
    async wishlist(list) {
      const all = read(d(), device(), 'wishlist'), utc = new Date(now()).toISOString().slice(0, 10); all.apps ??= {};
      const bad = await each(list, async a => {
        const days = all.apps[a.id] || {};
        for (let n = WISH_BACK; n >= 1; n--) {
          const date = back(utc, n), had = days[date]; if (had && (had.none || n > WISH_FRESH)) continue;
          let r; try { r = await get(`${PARTNER}GetAppWishlistReporting/v001/?key=${encodeURIComponent(key())}&appid=${a.id}&date=${date}`); }
          catch (e) { if (e.status === 401) throw Object.assign(new Error('Steam 不认这把财务 key'), { stop: true }); if (e.status >= 400 && e.status < 500) break; throw e; }   // 不在这把 key 名下，或没有商店页
          const s = r.wishlist_summary;
          if (!s) { if (r.app_min_date && date < dayOf(r.app_min_date)) days[date] = { none: true, at: stamp() }; continue; }
          days[date] = { adds: int(s.wishlist_adds), deletes: int(s.wishlist_deletes), bought: int(s.wishlist_purchases), gifts: int(s.wishlist_gifts), at: stamp(), by: Object.fromEntries((r.country_summary || []).map(c => [c.country_code, int(c.summary_actions?.wishlist_adds)]).filter(([c, n2]) => c && n2 > 0)) };
        }
        if (Object.keys(days).length) all.apps[a.id] = days;
      });
      return [all, bad];
    },
  };
  const mine = kind => (!!key() || (kind !== 'sales' && kind !== 'wishlist' && !devices(d()).some(x => { if (x === device()) return false; try { return now() - Date.parse(read(d(), x, 'players').at || 0) < REST; } catch { return false; } })));
  const due = kind => { let at = 0; try { at = Date.parse(read(d(), device(), kind).at || 0); } catch { return false; } return now() - at >= KINDS[kind][1] * HOUR && now() - (tried[kind] || 0) >= AGAIN; };
  /** all：用户点了「现在取」，不管到没到点 */
  async function run(kinds) {
    if (busy) return busy;
    const list = apps(d()); if (!list.length) return;
    busy = (async () => {
      for (const k of kinds) {
        tried[k] = now();
        try { const [v, bad] = await take[k](list); v.at = stamp(); write(d(), device(), k, v); failed[k] = bad; }
        catch (e) { failed[k] = e.message; }
      }
    })().finally(() => { busy = null; changed(); });
    changed(); return busy;
  }
  const kindsHere = () => Object.keys(KINDS).filter(mine);
  const tick = () => { const k = kindsHere().filter(due); return k.length ? run(k) : null; };

  /** 每个 App 最近几天一天一行，新的在前 */
  function view({ days = 30 } = {}) {
    const m = merged(d()), t = today(), range = Array.from({ length: days }, (_, i) => back(t, i));
    return {
      busy: !!busy, key: !!key(), here: kindsHere().length > 0, at: m.at, failed: Object.entries(failed).filter(([, v]) => v).map(([k, v]) => `${KINDS[k][0]}：${v}`),
      apps: apps(d()).map(a => {
        const p = m.players[a.id] || {}, r = m.reviews[a.id], w = m.wishlist[a.id] || {}, sold = Object.entries(m.sales).filter(([, x]) => x[a.id]).map(([day, x]) => [day, x[a.id]]);
        const last = Object.values(p).sort((x, y) => String(y.at).localeCompare(String(x.at)))[0], sum = (l, f) => l.reduce((n, x) => n + (f(x) || 0), 0), s = Object.fromEntries(sold), inRange = sold.filter(([day]) => range.includes(day)).map(x => x[1]);
        const top = (l, f) => { const c = {}; for (const x of l) for (const [k, v] of Object.entries(x.by || {})) c[k] = (c[k] || 0) + f(v); return Object.entries(c).filter(x => x[1] > 0).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, n]) => [country(k), n]); };
        const wish = range.map(x => w[x]).filter(x => x && !x.none);
        return {
          ...a, now: last ? { n: last.last, at: last.at } : null, reviews: r?.total ? { total: r.total, up: r.up, desc: r.desc, at: r.at } : null, bad: r?.bad || [],
          sold: { units: sum(sold, x => x[1].units), net: cents(sum(sold, x => x[1].net)), returns: sum(sold, x => x[1].returns) }, recent: { units: sum(inRange, x => x.units), net: cents(sum(inRange, x => x.net)), adds: sum(wish, x => x.adds), deletes: sum(wish, x => x.deletes) },
          from: { sold: top(inRange, x => x.units), wish: top(wish, x => x) },
          days: range.map(day => ({ day, peak: p[day]?.peak ?? null, units: s[day]?.units ?? null, net: s[day] ? cents(s[day].net) : null, adds: w[day] && !w[day].none ? w[day].adds : null, reviews: r?.days?.[day]?.n || 0, up: r?.days?.[day]?.up || 0 })).filter(x => x.peak !== null || x.units !== null || x.adds !== null || x.reviews),
        };
      }),
    };
  }
  /** 给 AI 看的文字 */
  function act(a = {}) {
    const v = view({ days: Math.max(1, Math.min(90, Number(a.days) || 14)) }), l = v.apps.filter(x => !a.project || [x.project, x.id, x.game].includes(a.project));
    if (!l.length) throw new Error(`没有这个游戏。有：${[...new Set(v.apps.map(x => x.project))].join('、') || '还没有'}`);
    const say = (n, unit = '') => (n === null ? '—' : `${n}${unit}`);
    return [...l.flatMap(x => [`## ${x.game} ${x.edition}（App ${x.id}）`, `现在在线 ${x.now ? x.now.n : '没有数'}${x.reviews ? `；评测 ${x.reviews.total} 条，好评 ${Math.round(x.reviews.up / x.reviews.total * 100)}%` : ''}；一共卖出 ${x.sold.units} 份，净收入 ${x.sold.net} 美元，退款 ${x.sold.returns} 份`,
      ...(x.from.sold.length ? [`这几天卖得多的：${x.from.sold.map(c => c.join(' ')).join('、')}`] : []), ...(x.from.wish.length ? [`这几天加愿望单多的：${x.from.wish.map(c => c.join(' ')).join('、')}`] : []),
      '日期 | 在线最高 | 卖出 | 净收入（美元） | 加愿望单 | 新评测（好评）', ...x.days.map(y => [y.day, say(y.peak), say(y.units), say(y.net), say(y.adds), y.reviews ? `${y.reviews}（${y.up}）` : '—'].join(' | ')),
      ...(a.bad ? ['差评：', ...x.bad.slice(0, 20).map(b => `- ${b.at.slice(0, 10)} 玩了 ${Math.round(b.minutes / 6) / 10} 小时：${b.text}`)] : [])]), ...v.failed.map(f => `没取到：${f}`), `最近一次取：${Object.entries(v.at).filter(x => x[1]).map(([k, at]) => `${KINDS[k][0]} ${at.slice(0, 16)}Z`).join('，') || '还没取过'}`].join('\n');
  }
  return { view, act, tick, run: () => run(kindsHere()), on: () => apps(d()).length > 0, stop: () => busy };
}

/** 一行明细加进那天：按主 App 和国家合计。退款 Steam 给的是负数 */
function addSale(by, x) {
  const s = by[int(x.primary_appid) > 0 ? int(x.primary_appid) : int(x.appid)] ??= { units: 0, returns: 0, keys: 0, gross: 0, net: 0, by: {} }, units = int(x.net_units_sold), net = money(x.net_sales_usd);
  s.units += units; s.returns += Math.abs(int(x.gross_units_returned)); s.keys += int(x.gross_units_activated); s.gross = cents(s.gross + money(x.gross_sales_usd)); s.net = cents(s.net + net);
  if (x.country_code) { const c = s.by[x.country_code] ??= { units: 0, net: 0 }; c.units += units; c.net = cents(c.net + net); }
}

const TOOL = {
  name: 'steam_stats',
  description: '自家游戏在 Steam 上的数：在线人数、销量和净收入、愿望单、评测，一天一行。只能看。收入是没公开的，不要写进稿子或发出去。',
  inputSchema: { type: 'object', properties: { project: { type: 'string', description: '哪个游戏：hvz 这样的代号；不写 = 都看' }, days: { type: 'number', description: '看几天，默认 14，最多 90' }, bad: { type: 'boolean', description: '连最近的差评原文一起看' } } },
};

module.exports = { make, merged, read, write, dayOf, addSale, KINDS, TOOL };
