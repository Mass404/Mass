// 发版：仓库的 package.json 里写了 ship 这条命令的（Mass 自己是 scripts/ship.mjs），在后台跑它。只有用户在代码仓库页点得到，bot 没有这个工具。
// 命令自己说做到哪：「» 」开头的行是现在这一步，「✗ 」开头的行是为什么停。
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

/** 这个仓库能不能发版：能就给出现在的版本号 */
function canShip(dir) {
  try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); return p.scripts?.ship ? String(p.version || '') : ''; } catch { return ''; }
}

function make({ env = () => ({ ...process.env }), changed = () => {}, done = () => {} } = {}) {
  const runs = new Map(), key = dir => path.resolve(dir).toLowerCase();
  function start(dir) {
    const k = key(dir); if (runs.get(k)?.child) throw new Error('已经在发了');
    if (!canShip(dir)) throw new Error('这个仓库没写怎么发版');
    const e = env(); for (const n of Object.keys(e)) if (/^(ELECTRON_|NODE_OPTIONS$|npm_)/i.test(n)) delete e[n];   // Mass 自己的这几样会让里面的 node、测试跑歪
    const r = { text: '准备发版', fail: '', last: '', child: spawn('npm run -s ship', { cwd: dir, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: e }) };
    runs.set(k, r);
    const read = s => { let rest = ''; s.setEncoding('utf8').on('data', d => { const a = (rest + d).split(/\r?\n/); rest = a.pop(); a.forEach(line); }).on('end', () => line(rest)); };
    const line = l => {
      l = l.trim(); if (!l) return; r.last = l;
      if (l.startsWith('» ')) { r.text = l.slice(2); changed(); } else if (l.startsWith('✗ ')) r.fail = l.slice(2).slice(0, 400);
    };
    read(r.child.stdout); read(r.child.stderr);
    const end = code => {
      if (!r.child) return; r.child = null;
      if (code && !r.stopped) r.fail ||= `发版没跑完：${r.last.slice(0, 300) || '没说原因'}`; else r.fail = '';
      const text = r.text; r.text = ''; changed(); if (!r.stopped) done(dir, r.fail, text);
    };
    r.child.on('error', e2 => { r.last = e2.message; end(-1); }); r.child.on('close', end);
  }
  /** 停：连它起的测试一起。推上去之后停，只是不等了，GitHub 照样发 */
  function stop(dir) {
    const r = runs.get(key(dir)); if (!r?.child) return; r.stopped = true;
    if (process.platform === 'win32') execFile('taskkill', ['/PID', String(r.child.pid), '/T', '/F'], { windowsHide: true }, () => {}); else r.child.kill();
  }
  const of = dir => { const r = runs.get(key(dir)); return { on: !!r?.child, text: r?.text || '', fail: r?.fail || '' }; };
  return { start, stop, of, count: () => [...runs.values()].filter(r => r.child).length };
}
module.exports = { make, canShip };
