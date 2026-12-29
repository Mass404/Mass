// 外面的 MCP 用网页登录（12-27 用户：能网页登录的都网页登录）。照 MCP 的授权规矩走：
//   服务回 401 → 找到它认哪家登录 → 自己登记一个客户端（不让登记的，报 Mass 放在网上的身份说明。Leonardo 只认名单上的程序，报了也不行，12-27 试过）→ 开浏览器让用户点允许 → 本机收授权码（PKCE）→ 换凭证，快到期自己续。
// 凭证只留在这台、不跟着同步：续一次旧的就作废，两台共用会互相顶掉。登录一台就够，别台请它代查（mcpout.js 的 away / answer）。
// 不依赖 electron：fetch、开网页、加密、存哪都由调用方传。
const http = require('http');
const crypto = require('crypto');

/** 身份说明：仓库里的 assets/mcp-client.json，登录的服务自己来取。里面的 client_id 要和这个地址一字不差；收授权码的口子也写在里面，有的服务只认写明的那个 */
const CARD = 'https://cdn.jsdelivr.net/gh/Mass404/Mass@main/assets/mcp-client.json', PORT = 47829;
const MAX = 1048576, WAIT = 10 * 60e3, EARLY = 60e3;
const rand = () => crypto.randomBytes(32).toString('base64url');
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/;
/** 登录这一路的地址只收 https；本机的例外（自己电脑上跑的服务） */
const safe = u => { let x; try { x = new URL(u); } catch { return ''; } return !x.username && !x.password && (x.protocol === 'https:' || (x.protocol === 'http:' && LOCAL.test(x.hostname))) ? x.href : ''; };
const scopeList = s => [...new Set((Array.isArray(s) ? s : String(s || '').split(/\s+/)).filter(x => typeof x === 'string' && /^[\x21\x23-\x5b\x5d-\x7e]{1,120}$/.test(x)))];
const html = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** 401 / 403 回的 WWW-Authenticate → { error, scope, resource_metadata… } */
function challenge(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/([a-z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]+))/gi)) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3];
  return out;
}

async function ask(fetch, url, init = {}) {
  let r;
  try { r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000), ...init, headers: { Accept: 'application/json', 'User-Agent': 'Mass/0.1', ...init.headers } }); }
  catch { throw new Error('连不上登录的服务'); }
  const t = await r.text();
  if (t.length > MAX) throw new Error('登录的服务回的东西太大了');
  let body = null; try { body = JSON.parse(t); } catch { /* 不是 JSON */ }
  return { ok: r.ok, status: r.status, body: body && typeof body === 'object' && !Array.isArray(body) ? body : null };
}

// ---------------------------------------------------------------- 找登录的地方
/** 服务的地址 + 401 带的说明 → 去哪登录。没有网页登录、或者它不让自己登记，返回 null */
async function find({ url, says = {}, fetch, app = false }) {
  const at = new URL(url), tail = at.pathname.replace(/\/+$/, '');
  const read = async list => { for (const u of list) { if (!safe(u)) continue; const r = await ask(fetch, u).catch(() => null); if (r?.ok && r.body) return r.body; } return null; };
  const about = await read(says.resource_metadata ? [says.resource_metadata] : [...new Set([`${at.origin}/.well-known/oauth-protected-resource${tail}`, `${at.origin}/.well-known/oauth-protected-resource`])]);
  let resource = at.origin + tail, issuer = at.origin;   // 老规矩的服务没有第一份说明：登录就在它自己那
  if (about) {
    let r; try { r = new URL(about.resource); } catch { return null; }
    const base = r.pathname.replace(/\/+$/, '');
    if (r.origin !== at.origin || !(tail === base || tail.startsWith(`${base}/`))) return null;   // 说的不是这个服务：凭证不能拿去给它
    resource = about.resource; issuer = about.authorization_servers?.[0];
  }
  if (!safe(issuer)) return null;
  const i = new URL(issuer), p = i.pathname.replace(/\/+$/, '');
  const as = await read(p ? [`${i.origin}/.well-known/oauth-authorization-server${p}`, `${i.origin}/.well-known/openid-configuration${p}`, `${i.origin}${p}/.well-known/openid-configuration`] : [`${i.origin}/.well-known/oauth-authorization-server`, `${i.origin}/.well-known/openid-configuration`]);
  if (!as || String(as.issuer || '').replace(/\/+$/, '') !== issuer.replace(/\/+$/, '')) return null;
  if (!as.code_challenge_methods_supported?.includes('S256')) return null;
  const [authorize, token, register] = [as.authorization_endpoint, as.token_endpoint, as.registration_endpoint].map(safe);
  const card = !register && as.client_id_metadata_document_supported === true;
  if (!authorize || !token || !(register || card || app)) return null;   // app：用户自己在那家建好的编号，不用登记
  return { issuer: as.issuer, authorize, token, register, card, revoke: safe(as.revocation_endpoint), iss: as.authorization_response_iss_parameter_supported === true, resource,
    scopes: scopeList(says.scope || about?.scopes_supported), knows: scopeList(as.scopes_supported) };
}
/** 一上来要哪些权限：服务说要的 + 我们常用的几个只读的（它有才要）+ 能自己续期的 */
const wants = (how, more = []) => { const has = s => how.knows.includes(s); return scopeList([...how.scopes, ...more.filter(s => !how.knows.length || has(s)), ...(has('offline_access') ? ['offline_access'] : [])]); };

// ---------------------------------------------------------------- 换凭证
/** 带上客户端的身份：登记时给了密码的照它说的带，没给的只报编号 */
function form(client, fields) {
  const body = new URLSearchParams(Object.entries(fields).filter(([, v]) => v)), headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (client.secret && client.auth === 'client_secret_basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`).toString('base64')}`;
  else { body.set('client_id', client.id); if (client.secret) body.set('client_secret', client.secret); }
  return { method: 'POST', headers, body: body.toString() };
}
async function grant({ fetch, url, client, fields, now }) {
  const r = await ask(fetch, url, form(client, fields)), b = r.body || {};
  if (r.ok && typeof b.access_token === 'string' && b.access_token && /^bearer$/i.test(b.token_type || 'bearer')) {
    const secs = Number(b.expires_in) || 0;
    return { token: b.access_token, refresh: typeof b.refresh_token === 'string' ? b.refresh_token : '', expiresAt: secs ? now() + secs * 1000 : 0, scope: b.scope ? scopeList(b.scope) : null };
  }
  const word = String(b.error || '').replace(/[^\w .-]/g, '').slice(0, 60);
  throw Object.assign(new Error(`登录没成：${word || `它回了 ${r.status}`}`), { dead: /^(invalid_grant|invalid_client|unauthorized_client)$/.test(b.error || '') });
}

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>${html(title)}</title><style>body{font:16px/1.7 "Microsoft YaHei",sans-serif;display:grid;place-content:center;height:90vh;margin:0;text-align:center;color:#222;background:#fafafa}h1{font-size:22px;margin:0 0 6px}p{margin:0;color:#777}</style><h1>${html(title)}</h1><p>${html(text)}</p>`;

/**
 * load(id) / save(id, 那一条或 null)：存在这台、加了密的。openUrl(网址)：用系统浏览器开。changed()：界面该重画了。
 * 存的那一条：{ url, client, tokenUrl, revokeUrl, resource, token, refresh, expiresAt, scope, expired }
 */
function make({ fetch, openUrl, load, save, changed = () => {}, now = Date.now, wait = WAIT }) {
  const jobs = new Map(), errors = new Map(), more = new Map(), renewing = new Map();
  /** 地址对不上的不给：凭证只给当初登录的那个服务 */
  const saved = d => { const v = load(d.id); return v && v.url === d.url ? v : null; };

  /** 开浏览器。返回时网页已经打开，后面在背后等；done 是等到最后的结果（没成会 reject） */
  async function start(d, { says, scopes = [], app = null } = {}) {
    stop(d.id); errors.delete(d.id);
    const how = await find({ url: d.url, says, fetch, app: !!app });
    if (!how) throw new Error('这一家没有网页登录');
    const state = rand(), verifier = rand(), old = saved(d);
    let finish, server, done;
    const code = new Promise((ok, no) => { finish = { ok, no }; }); code.catch(() => {});
    server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1'), q = u.searchParams;
      const say = (status, title, text) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' }); res.end(PAGE(title, text)); };
      // 暗号对不上的当没来过：别的网页也能往这个口子上撞，不能让它把登录搅黄
      if (req.method !== 'GET' || u.pathname !== '/callback' || !same(q.get('state') || '', state)) return say(404, '没有这一页', '');
      const no = q.get('iss') !== null || how.iss ? (q.get('iss') === how.issuer ? '' : '回来的不是登录的那一家') : '';
      if (no || q.get('error') || !q.get('code')) {
        const why = no || (q.get('error') === 'access_denied' ? '你没点允许' : `登录没成：${String(q.get('error') || '没给授权码').replace(/[^\w .一-鿿-]/g, '').slice(0, 60)}`);
        say(200, '没登录成', why); return finish.no(new Error(why));
      }
      finish.ok(q.get('code'));
      done.then(() => say(200, `${d.name} 登录好了`, '可以关掉这一页，回到 Mass'), e => say(200, '没登录成', e.message));
    });
    const open = port => new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok(); }); });
    await (how.card && !app ? open(PORT).catch(() => open(0)) : open(0)).catch(() => { throw new Error('这台电脑上开不了收授权码的口子'); });
    const close = () => { server.close(); server.closeIdleConnections?.(); };
    const back = `http://127.0.0.1:${server.address().port}/callback`, scope = scopeList([...(app ? scopes : wants(how, scopes)), ...(old?.scope || []), ...(more.get(d.id) || [])]);   // 自己的编号：只要写明的那几个，它列的是全部
    let client, page;
    try {
      const r = app ? { ok: true, body: { client_id: app.id, client_secret: app.secret } } : how.card ? { ok: true, body: { client_id: CARD } } : await ask(fetch, how.register, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Mass', redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(scope.length ? { scope: scope.join(' ') } : {}) }) });
      if (!r.ok || !r.body?.client_id) throw new Error(`它不让 Mass 登记（回了 ${r.status}）`);
      client = { id: String(r.body.client_id), secret: String(r.body.client_secret || ''), auth: String(r.body.token_endpoint_auth_method || '') };
      page = new URL(how.authorize);
      for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.id, redirect_uri: back, scope: scope.join(' '), state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: how.resource, ...(app?.ask || {}) })) if (v) page.searchParams.set(k, v);
    } catch (e) { close(); throw e; }
    stop(d.id);   // 连点两下：前一次的不要了
    const job = { page: page.href, stop: () => finish.no(Object.assign(new Error('取消了'), { quiet: true })) }, timer = setTimeout(() => finish.no(new Error('等太久了，再登录一次')), wait);
    jobs.set(d.id, job);
    done = (async () => {
      try {
        const g = await grant({ fetch, url: how.token, client, now, fields: { grant_type: 'authorization_code', code: await code, redirect_uri: back, code_verifier: verifier, resource: how.resource } });
        if (jobs.get(d.id) !== job) throw Object.assign(new Error('取消了'), { quiet: true });   // 换凭证的工夫取消了，或者又点了一次登录
        save(d.id, { url: d.url, client, tokenUrl: how.token, revokeUrl: how.revoke, resource: how.resource, token: g.token, refresh: g.refresh, expiresAt: g.expiresAt, scope: g.scope || scope });
        more.delete(d.id);
      } catch (e) { if (!e.quiet && jobs.get(d.id) === job) errors.set(d.id, e.message); throw e; }
      finally { clearTimeout(timer); close(); if (jobs.get(d.id) === job) jobs.delete(d.id); changed(); }
    })();
    done.catch(() => {});
    changed();
    try { await openUrl(job.page); } catch { /* 没开出来：界面上有「打开登录页」 */ }
    return { done };
  }
  function stop(id) { const j = jobs.get(id); if (!j) return; jobs.delete(id); j.stop(); changed(); }

  /** 现在能用的凭证；快到期先续。stale：服务刚说这个不行了，换一个。没登录、续不上了返回 '' */
  async function token(d, stale = '') {
    const v = saved(d);
    if (!v || v.expired) return '';
    if (stale && v.token !== stale) return v.token;   // 别处已经续过了
    if (!stale && (!v.expiresAt || now() < v.expiresAt - EARLY)) return v.token;
    const dead = () => { const n = saved(d); if (n?.token === v.token) { save(d.id, { ...n, expired: true }); changed(); } return ''; };
    if (!v.refresh) return stale || now() >= v.expiresAt ? dead() : v.token;
    if (!renewing.has(d.id)) renewing.set(d.id, (async () => {
      try {
        const g = await grant({ fetch, url: v.tokenUrl, client: v.client, now, fields: { grant_type: 'refresh_token', refresh_token: v.refresh, resource: v.resource } });
        if (saved(d)?.token !== v.token) return saved(d)?.token || '';   // 续的工夫重新登录过，或者移出了
        save(d.id, { ...v, token: g.token, refresh: g.refresh || v.refresh, expiresAt: g.expiresAt, scope: g.scope || v.scope });
        return g.token;
      } catch (e) {
        if (e.dead) return dead();
        if (!stale && now() < v.expiresAt) return v.token;   // 没连上，手上这个还没到期
        throw e;
      }
    })().finally(() => renewing.delete(d.id)));
    return renewing.get(d.id);
  }

  return {
    start, stop, token,
    /** 服务说权限不够：记下还差什么，等用户自己点「再登录一次」。不替他开网页 */
    want(d, scopes) { const list = scopeList(scopes); if (list.length) { more.set(d.id, scopeList([...(more.get(d.id) || []), ...list])); changed(); } return list; },
    view(d) { const v = saved(d), j = jobs.get(d.id); return { loggedIn: !!v && !v.expired, expired: !!v?.expired, more: more.get(d.id) || [], login: j ? { active: true } : errors.has(d.id) ? { error: errors.get(d.id) } : null }; },
    page: id => jobs.get(id)?.page || '',
    secrets: id => { const v = load(id); return v ? [v.token, v.refresh, v.client?.secret].filter(Boolean) : []; },
    /** 移出：告诉那头作废（告诉不到也照样删） */
    async drop(id) {
      stop(id); errors.delete(id); more.delete(id);
      const v = load(id); save(id, null);
      if (v?.revokeUrl) await ask(fetch, v.revokeUrl, form(v.client, { token: v.refresh || v.token, token_type_hint: v.refresh ? 'refresh_token' : 'access_token' })).catch(() => {});
    },
  };
}

module.exports = { CARD, PORT, challenge, find, wants, make };
