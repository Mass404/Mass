// 把工作台的更新日志搬进 Mass 的数据目录（12-26）。只读工作台的 projects/<游戏>/library/releases，不改它。
//   node scripts/move-changelog.cjs <工作台目录> <数据目录>           搬，搬完自己核对
//   node scripts/move-changelog.cjs <工作台目录> <数据目录> --check   只核对
// 传过的构建不搬：Mass 的 release/builds.json 里早就有了，核对时少一条都算错。目标里已经有的版本不覆盖。
const fs = require('fs'), path = require('path');
const changelog = require('../src/changelog'), upload = require('../src/upload');

const [from, to] = process.argv.slice(2).filter(a => !a.startsWith('--')), check = process.argv.includes('--check');
if (!from || !to) { console.error('用法：node scripts/move-changelog.cjs <工作台目录> <数据目录> [--check]'); process.exit(1); }
const json = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), bad = [], say = (n, t) => bad.push(`${n}：${t}`);
const apps = upload.config(to).apps.map(a => a.id), built = upload.builds(to);
let total = 0, lines = 0, texts = 0, wrote = 0;
for (const app of fs.readdirSync(path.join(from, 'projects'))) {
  const dir = path.join(from, 'projects', app, 'library', 'releases'); if (!fs.existsSync(dir)) continue;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); if (!files.length) continue;
  if (!apps.includes(app)) { say(app, `发行部的上传名单里没有这个游戏，${files.length} 版没搬`); continue; }
  for (const f of files) {
    const o = json(path.join(dir, f)), n = `${app} ${o.id}`; total++;
    if (`${o.id}.json` !== f) say(n, `文件名对不上：${f}`);
    const r = { id: o.id, date: o.date, lines: o.lines.map(l => ({ kind: l.kind, texts: l.texts, tasks: l.tasks || [] })), tasks: o.tasks || [], createdAt: o.createdAt, updatedAt: o.updatedAt };
    if (!check && !fs.existsSync(path.join(changelog.dirOf(to, app), f))) { changelog.put(to, app, r); wrote++; }
    for (const u of o.uploads || []) {
      const edition = /demo$/.test(u.edition) ? 'demo' : 'full', store = u.edition.startsWith('itch') ? 'itch.io' : 'Steam';
      if (!built.some(b => b.app === app && b.version === o.id && b.edition === edition && b.store === store && b.build === String(u.buildId))) say(n, `传过的 ${store} ${edition} ${u.buildId} 在 builds.json 里没有`);
    }
    let got = null; try { got = json(path.join(changelog.dirOf(to, app), f)); } catch { say(n, '没搬到'); continue; }
    if (JSON.stringify(got) !== JSON.stringify(r)) say(n, '和工作台的不一样');
    for (const l of got.lines) { lines++; texts += Object.keys(l.texts).length; if (!changelog.KINDS.includes(l.kind) || !l.texts['zh-CN']) say(n, '有一行类型不对或没有中文'); }
  }
  const seen = changelog.releases(to, app).map(r => r.id); for (const f of files) if (!seen.includes(f.slice(0, -5))) say(`${app} ${f}`, 'Mass 里读不出来');
}
console.log(`${total} 版，${lines} 行，${texts} 条文字${check ? '' : `，这次写了 ${wrote} 版`}`);
console.log(bad.length ? `不对的 ${bad.length} 处\n${bad.slice(0, 40).join('\n')}` : '都对');
process.exit(bad.length ? 1 : 0);
