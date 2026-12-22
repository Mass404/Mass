// 「每台电脑」的 bot（主管）跨电脑的同一段对话。不碰 electron，测试直接 require。
//
// 聊天原文（工具调用、文件内容）照旧只留本机。这里另记一份只有文字的：
//   数据目录/bots/<编号>/thread/<设备>.jsonl，一行 { at, dev, name, role: 'user'|'bot', text }。
// 每台只往自己那个文件追加，同步永远不冲突。
// 在这台说话时，把别台上它还没看到的那几句包成一段放在用户的话前面交给它（wrap），
// 显示时再拆回来（unwrap），聊天框里按原来的先后显示、标是哪台。
const fs = require('./fsturn');
const path = require('path');

const MAX_TEXT = 4000;        // 一句最多记这么长
const FEED_MAX = 40;          // 一次最多补给它这么多句
const FEED_CHARS = 12000;     // 也最多这么多字
const FEED_SPAN = 3 * 24 * 3600 * 1000;   // 太久以前的不补（要紧的在记忆和「最近做过的事」里）

const dirOf = (dataDir, botId) => path.join(dataDir, 'bots', botId, 'thread');
const fileOf = (dataDir, botId, dev) => path.join(dirOf(dataDir, botId), `${String(dev).replace(/[^\w-]/g, '')}.jsonl`);

/** 这台说了一句 / 它在这台回了一句。text 先由调用方遮掉 key */
function append(dataDir, botId, { dev, name, role, text, at = Date.now() }) {
  text = String(text || '').trim();
  if (!text || !dev) return;
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '…';
  const file = fileOf(dataDir, botId, dev);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const e = { at, dev, name, role: role === 'user' ? 'user' : 'bot', text };
  fs.appendFileSync(file, JSON.stringify(e) + '\n');
  return e;
}

function readFile(file) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (Number.isFinite(e.at) && typeof e.text === 'string') out.push(e);
    } catch { /* 半行（同步到一半）跳过 */ }
  }
  return out;
}

/** 别台上 since 之后说的，按时间排。liveDir：局域网直连刚收到、同步还没带来的（本机目录，不同步），同一句只算一次 */
function others(dataDir, botId, me, since = 0, liveDir = '') {
  const out = [], seen = new Set();
  const take = dir => {
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')); } catch { return; }
    for (const f of files) {
      if (f === `${String(me).replace(/[^\w-]/g, '')}.jsonl`) continue;
      for (const e of readFile(path.join(dir, f))) {
        const k = `${e.dev}|${e.at}|${e.role}`;
        if (e.at > since && e.dev !== me && !seen.has(k)) { seen.add(k); out.push(e); }
      }
    }
  };
  take(dirOf(dataDir, botId));
  if (liveDir) take(path.join(liveDir, String(botId).replace(/[^\w-]/g, '')));
  return out.sort((a, b) => a.at - b.at);
}

/** 局域网直连收到别台的一句：记进本机的 liveDir（不同步；同步带来正式那份后两边按 dev|at|role 去重） */
function appendLive(liveDir, botId, e) {
  if (!e || !Number.isFinite(e.at) || typeof e.text !== 'string' || !e.dev) return false;
  const file = path.join(liveDir, String(botId).replace(/[^\w-]/g, ''), `${String(e.dev).replace(/[^\w-]/g, '')}.jsonl`);
  if (readFile(file).some(x => x.at === e.at && x.role === e.role)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ at: e.at, dev: e.dev, name: e.name, role: e.role === 'user' ? 'user' : 'bot', text: String(e.text).slice(0, MAX_TEXT + 1) }) + '\n');
  return true;
}

/** 要补给它的：太久以前的不要，太多就留最后那些 */
function feed(entries, now = Date.now()) {
  let list = entries.filter(e => now - e.at <= FEED_SPAN).slice(-FEED_MAX);
  while (list.length > 1 && list.reduce((n, e) => n + e.text.length, 0) > FEED_CHARS) list = list.slice(1);
  return list;
}

const OPEN = '〔别的电脑上的对话〕', CLOSE = '〔以上是别的电脑上的对话，下面是用户现在在这台说的〕';
const p2 = n => String(n).padStart(2, '0');
const stamp = at => { const d = new Date(at); return `${d.getMonth() + 1}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const HEAD = /^【(.+?) · (\d{1,2}-\d{2} \d{2}:\d{2}) · (用户|你)】$/;

/** 把别台的几句包在用户这句话前面 */
function wrap(entries, text) {
  if (!entries.length) return text;
  const body = entries.map(e => `【${e.name || e.dev} · ${stamp(e.at)} · ${e.role === 'user' ? '用户' : '你'}】\n${e.text}`).join('\n\n');
  return `${OPEN}\n你在别的电脑上跟用户接着聊过，这台的你还没看到。先读完，当作同一段对话接着往下：\n\n${body}\n${CLOSE}\n\n${text}`;
}

/** 拆回来：{ remote: [{ name, time, role, text }], text } */
function unwrap(text) {
  const s = String(text || '');
  if (!s.startsWith(OPEN)) return { remote: [], text: s };
  const end = s.indexOf(CLOSE);
  if (end < 0) return { remote: [], text: s };
  const body = s.slice(OPEN.length, end).split('\n').slice(2);   // 去掉开头那句说明
  const remote = [];
  for (const line of body) {
    const m = HEAD.exec(line.trim());
    if (m) remote.push({ name: m[1], time: m[2], role: m[3] === '用户' ? 'user' : 'bot', text: '' });
    else if (remote.length) remote.at(-1).text += (remote.at(-1).text ? '\n' : '') + line;
  }
  for (const r of remote) r.text = r.text.trim();
  return { remote, text: s.slice(end + CLOSE.length).replace(/^\n+/, '') };
}

const view = e => ({ name: e.name || e.dev, time: stamp(e.at), role: e.role, text: e.text });

module.exports = { append, appendLive, others, feed, wrap, unwrap, view, fileOf, dirOf, stamp };
