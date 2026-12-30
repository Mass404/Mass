// 要发的视频在做它的那台电脑上，用户在另一台发：把视频和封面拿过来（12-30）。
// 文件走 transfer.js 那条路（几百 MB 也行，断了接着传），落在「收到的文件」的「发布视频/<事>_<版本>」里；拿齐了，这台才写自己的视频单，路径换成这台的。
// 文件变了就是新的版本，另放一个文件夹；只改了字的不重传。拿来的只是副本，发完一天后清掉，原件不动。
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const video = require('./videokit'), { safeName } = require('./transfer');
const ROOT = '发布视频', DAY = 864e5;
const statOf = f => fs.statSync(f, { throwIfNoEntry: false }), okId = id => /^[\w-]{4,40}$/.test(id);

/** 做视频的那台：排队传给来要的那台，说传到哪了。没有视频单就是 null。again = 那台刚点开，没传成的再试 */
function give(dir, id, { to, have = [], again = false, box }) {
  const kit = video.read(dir); if (!kit || !okId(id)) return null;
  const all = [...new Set(Object.values(kit.platforms).flatMap(p => [p.video, ...p.covers.map(c => c.file)]))], gone = all.find(f => !statOf(f)?.isFile());
  if (gone) throw new Error(`${path.basename(gone)} 不在原来的地方了`);
  const tag = crypto.createHash('sha1').update(JSON.stringify(all.map(f => [f, statOf(f).size, statOf(f).mtimeMs]))).digest('hex').slice(0, 8), names = new Map(), used = new Set();
  all.forEach((f, i) => { let n = path.basename(f); if (used.has(n.toLowerCase())) n = `${i + 1}_${n}`; used.add(n.toLowerCase()); names.set(f, safeName(`${ROOT}/${id}_${tag}/${n}`)); });
  const files = all.map(f => {
    const name = names.get(f), size = statOf(f).size; if (have.includes(name)) return { name, size, sent: size };
    let x = box.list().findLast(y => y.name === name && y.to === to);
    if (!x || x.state === '传完' || (x.state === '没传成' && again)) x = box.add({ file: f, to, name, by: '素材' });
    return { name, size, sent: x.sent || 0, ...(x.state === '没传成' ? { why: x.note } : {}) };
  });
  return { files, platforms: Object.fromEntries(Object.entries(kit.platforms).map(([n, p]) => [n, { ...p, video: names.get(p.video), covers: p.covers.map(c => ({ ...c, file: names.get(c.file) })) }])) };
}

/** 要发的这台。ask(home, 问什么) 问那台；state() 马上返回 { got, all, why }，在后台接着拿 */
function make({ dir, inbox, ask, name = x => x, every = 1500, tries = 5 }) {
  const on = new Map(), at = n => path.join(inbox(), ...n.split('/')), wait = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });
  const mine = id => { const d = path.join(inbox(), ROOT); return !fs.existsSync(d) ? [] : fs.readdirSync(d).filter(f => f.startsWith(`${id}_`)).flatMap(f => fs.readdirSync(path.join(d, f)).map(x => `${ROOT}/${f}/${x}`)); };
  async function run(id, home, s) {
    for (let again = true, lost = 0; ; again = false) {
      let r; try { r = await ask(home, { id, again, have: mine(id) }); lost = 0; }
      catch (e) { if (/不认得/.test(e.message)) s.why = `先把 ${name(home)} 的 Mass 更新到新版`; else if (!e.off && !/断了|没回|看不懂/.test(e.message)) s.why = e.message; else if (again || ++lost >= tries) s.why = `${name(home)} 没连上，视频在那台`; if (s.why) return; await wait(every); continue; }
      if (!r) { s.why = `${name(home)} 上没有这条视频了`; return; }
      const bad = r.files.some(f => safeName(f.name) !== f.name || !f.name.startsWith(`${ROOT}/${id}_`)); if (bad) { s.why = '那台给的文件名不对'; return; }
      const here = r.files.map(f => statOf(at(f.name))?.size === f.size);
      s.all = r.files.reduce((n, f) => n + f.size, 0); s.got = r.files.reduce((n, f, i) => n + (here[i] ? f.size : Math.min(f.sent, f.size)), 0);
      if (here.every(Boolean)) {
        const move = p => ({ ...p, video: at(p.video), covers: p.covers.map(c => ({ ...c, file: at(c.file) })) }), next = { platforms: Object.fromEntries(Object.entries(r.platforms).map(([n, p]) => [n, move(p)])) };
        if (JSON.stringify(video.read(dir(id))) !== JSON.stringify(next)) video.save(dir(id), next); return;
      }
      const no = r.files.find(f => f.why); if (no) { s.why = `没拿过来：${no.why}`; return; }
      await wait(every);
    }
  }
  function state(id, home) {
    let s = on.get(id);
    if (!s || s.end) { s = { got: 0, all: 0, why: '' }; on.set(id, s); s.done = run(id, home, s).catch(e => { s.why = e.message; }).finally(() => { s.end = true; }); }
    return s;
  }
  return { state };
}

/** 发完一天的副本清掉。只动「发布视频」里认得出是哪件事的 */
function tidy(inbox, works, now = Date.now()) {
  const d = path.join(inbox, ROOT), gone = []; if (!fs.existsSync(d)) return gone;
  const by = new Map(works.map(w => [w.id, w]));
  for (const f of fs.readdirSync(d)) {
    const w = by.get(f.replace(/_[0-9a-f]{8}$/, '')), end = w?.status === 'done' && w.events.findLast(e => e.kind === '完成');
    if (end && now - Date.parse(end.at) > DAY) { fs.rmSync(path.join(d, f), { recursive: true, force: true }); gone.push(f); }
  }
  return gone;
}
module.exports = { give, make, tidy, ROOT };
