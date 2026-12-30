// 主进程里没人接住的报错：记下来接着跑，不弹 Electron 自带的那个框。
// 为什么：那个框会把整个主进程停住等人点。12-30 清旧记录时撞上一个文件夹，框开了半小时，球、服务口、定时全不动。
// 开机那段不归这里（main.js 开完机才装上）：起不来的时候还是要弹框说清楚。
const fs = require('fs');

const MAX = 256 * 1024;
let last = null;

function note(file, e, now = Date.now()) {
  const text = String(e?.stack || e?.message || e), brief = String(e?.message || e).split('\n')[0].slice(0, 200);
  last = { at: new Date(now).toISOString(), text: brief, n: last?.text === brief ? last.n + 1 : 1 };
  console.error('主进程出错', text);
  // 同一个错每 30 秒来一次的话，只写第 1、2、4、8……次
  if ((last.n & (last.n - 1)) !== 0) return last;
  try {
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${last.at} 第 ${last.n} 次 ${text}\n\n`);
  } catch { /* 写不了就算了，别在这里再出错 */ }
  return last;
}

function install(file, proc = process) { proc.on('uncaughtException', e => note(file, e)); }

module.exports = { install, note, last: () => last };
