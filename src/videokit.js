// 一条视频要发哪几家、每家用哪个文件、封面、标题、简介、标签（12-29 用户：「然后是几个视频发布平台的发布插件」）。
// 做视频的 bot、Claude Code 用 video_kit 交上来，缺封面、字数超了当场退回；素材盘和 Chrome 插件都从这里读。视频留在原来的文件夹，不搬。
const fs = require('fs'), path = require('path');
const LIST = '视频单.json', PIC = /\.(jpe?g|png|webp)$/i, FILM = /\.(mp4|mov|webm|mkv)$/i;
// 字数按各家发布页；cover 是要给几种比例的封面，第一种必须有
const SITES = {
  B站: { title: 80, text: 2000, tags: 10, tag: 20, need: ['title', 'tags'], covers: ['16:10', '4:3'] },
  抖音: { title: 30, text: 1000, tags: 5, need: ['title'], covers: ['3:4', '4:3'] },
  视频号: { title: 16, text: 1000, tags: 10, need: ['text'], covers: ['3:4'] },
  小红书: { title: 20, text: 1000, tags: 10, need: ['title'], covers: ['3:4'] },
  YouTube: { title: 100, text: 5000, tags: 30, all: 500, need: ['title'], covers: ['16:9'] },
  TikTok: { title: 0, text: 2200, tags: 5, need: ['text'], covers: [] },
  X: { title: 0, text: 25000, tags: 3, need: ['text'], covers: [], link: true },   // 没有标题，封面发的时候在 X 上挑一帧；标签 2～3 个是用户 12-22 定的；link 是 01-01：「x发游戏是要配地址的」
};
const len = t => [...String(t || '')].length, clean = t => String(t || '').replace(/\r\n/g, '\n').trim(), is = f => path.isAbsolute(f) && !!fs.statSync(f, { throwIfNoEntry: false })?.isFile();

const LATE = 3 * 864e5;
const endOf = w => (w.status === 'done' && Date.parse((w.events || []).findLast(e => e.kind === '完成')?.at)) || 0;
/** 收掉了、这个平台还没发的（12-31：B站 发完点了「收掉」，小红书那份跟着不见了）。三天里还列得出来；同一条视频另开过一件的不算。far：视频在另一台做的，这台没拿过也没有视频单，点了还要发再去拿 */
function dropped(works, platform, { ready, sheet, far = () => false, now = Date.now() }) {
  const film = w => path.basename(sheet(w)?.platforms[platform]?.video || ''), has = w => (w.events || []).some(e => e.ref?.platform === platform);
  return works.filter(w => endOf(w) && now - endOf(w) < LATE && ready(w).includes(platform) && (film(w) || far(w)) && !works.some(o => o.id !== w.id && has(o) && o.createdAt > w.createdAt && (o.title.startsWith(w.title) || (film(w) && film(o) === film(w)))));
}
const native = f => (clean(f) ? path.normalize(clean(f)) : '');   // 系统的缩略图、拖文件只认反斜杠
/** 交上来的 → 存的样子；哪里不对一次说全 */
function check(a = {}) {
  const bad = [], out = {}, P = a.platforms && typeof a.platforms === 'object' ? a.platforms : {};
  for (const [name, p] of Object.entries(P)) {
    const S = SITES[name]; if (!S) { bad.push(`不认得「${name}」，只有 ${Object.keys(SITES).join('、')}`); continue; }
    const say = t => bad.push(`${name}：${t}`), v = { video: native(p?.video), covers: [], title: clean(p?.title), text: clean(p?.text), tags: (Array.isArray(p?.tags) ? p.tags : []).map(t => clean(t).replace(/^#/, '')).filter(Boolean), tips: (Array.isArray(p?.tips) ? p.tips : []).map(t => clean(t).slice(0, 80)).filter(Boolean).slice(0, 8), ...(S.link ? { link: clean(p?.link) } : {}) };
    if (!FILM.test(v.video) || !is(v.video)) say(`没有这个视频：${v.video || '没写 video'}（写完整路径）`);
    for (const [k, f] of Object.entries(p?.covers || {})) { if (PIC.test(f) && is(f)) v.covers.push({ what: String(k).slice(0, 12), file: native(f) }); else say(`没有这张封面：${f}`); }
    if (S.covers.length && !v.covers.length) say(`没配封面，要 ${S.covers.join('、')}`);
    if (S.need.includes('title') && !v.title) say('没写标题'); if (S.need.includes('text') && !v.text) say('没写正文'); if (S.need.includes('tags') && !v.tags.length) say('没写标签');
    if (S.link && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(v.link)) say(v.link ? `网址不对：${v.link}` : '没写 link：游戏的网址，要能直接打开');
    if (S.title && len(v.title) > S.title) say(`标题 ${len(v.title)} 字，最多 ${S.title}`); if (len(v.text) > S.text) say(`正文 ${len(v.text)} 字，最多 ${S.text}`);
    if (v.tags.length > S.tags) say(`标签 ${v.tags.length} 个，最多 ${S.tags}`); for (const t of S.tag ? v.tags.filter(t => len(t) > S.tag) : []) say(`标签「${t}」太长，最多 ${S.tag} 字`);
    if (S.all && v.tags.join(',').length > S.all) say(`标签加起来最多 ${S.all} 个字符`);
    out[name] = v;
  }
  if (!Object.keys(P).length) bad.push(`platforms 写要发哪几家：${Object.keys(SITES).join('、')}`);
  if (bad.length) throw new Error(`还不能交：\n${bad.join('\n')}`);
  return { platforms: out };
}
const save = (dir, kit) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, LIST), JSON.stringify(kit, null, 2)); };
function read(dir) { try { const k = JSON.parse(fs.readFileSync(path.join(dir, LIST), 'utf8')); return k?.platforms && typeof k.platforms === 'object' ? k : null; } catch { return null; } }
// 标签写在正文里、打 # 的那几家：复制正文时一起带上
const INSIDE = ['抖音', '视频号', 'TikTok', 'X'], hash = t => `#${t.replace(/\s+/g, '')}`;
/** 插件边栏要的：body 是贴进正文框的整段，tags 是一个个贴的，line 是一次贴完的（YouTube 认逗号） */
function sheet(name, p) {
  const list = p.tags.map(t => (['B站', 'YouTube'].includes(name) ? t : hash(t)));
  return { video: { name: path.basename(p.video), path: p.video }, head: p.title, body: INSIDE.includes(name) && (list.length || p.link) ? [p.text, p.link && !p.text.includes(p.link) && p.link, list.join(' ')].filter(Boolean).join('\n') : p.text, bodyName: name === 'B站' ? '简介' : name === 'YouTube' ? '说明' : '正文', link: p.link || '', tags: list, line: name === 'YouTube' ? p.tags.join(',') : '', tips: p.tips };
}
/** 素材盘里怎么摆 */
function groups(_w, dir) {
  const k = read(dir); if (!k) return [];
  return Object.entries(k.platforms).filter(([n]) => SITES[n]).map(([name, p]) => ({ name, files: [{ file: p.video, what: '视频' }, ...p.covers.map(c => ({ file: c.file, what: `封面 ${c.what}` }))],
    words: [{ k: '标题', v: [p.title] }, { k: name === 'B站' ? '简介' : '正文', v: [p.text] }, ...(p.link ? [{ k: '网址', v: [p.link] }] : []), { k: '标签', v: p.tags.map(t => (['B站', 'YouTube'].includes(name) ? t : `#${t}`)) }, { k: '要选的', v: p.tips }] }));
}
const TOOL = {
  name: 'video_kit',
  description: `一条视频做好了，把发布要的东西交给 Mass：每个平台用哪个视频、封面、标题、正文、标签。用户在发布页上点 Chrome 插件，边栏里就有；也能从素材盘拖文件。他自己点发布，你不要打开任何平台的发布页。视频留在原来的文件夹，写完整路径，要在你这台电脑上；用户在另一台发，Mass 会自己拿过去。缺封面、字数超了会退回。平台：${Object.entries(SITES).map(([n, s]) => `${n}（${s.title ? `标题 ≤${s.title}，` : ''}${s.link ? '要 link：游戏的网址，' : ''}标签 ≤${s.tags}${s.covers.length ? `，封面 ${s.covers.join('、')}` : ''}）`).join('；')}。视频标题和封面大字用同一句话。`,
  inputSchema: { type: 'object', properties: {
    title: { type: 'string', description: '这件事叫什么，比如「《沙海滑翔》实机视频」；补到已有的事里就写 work' }, work: { type: 'string', description: '已有的事的编号；再交一次就是换成新的' },
    platforms: { type: 'object', description: '{ "B站": { "video": "D:/…/横版.mp4", "covers": { "16:10": "D:/…png", "4:3": "D:/…png" }, "title": "…", "text": "简介", "tags": ["独立游戏"], "tips": ["分区：游戏 单机游戏"] }, "抖音": { … } }', additionalProperties: true },
    who: { type: 'string', description: '你是谁' },
  }, required: ['platforms'] },
};
module.exports = { SITES, LIST, LATE, dropped, FILM, check, save, read, groups, sheet, TOOL };
