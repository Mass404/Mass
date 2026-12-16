// 空闲时自动装更新的判断：新版已下好、没有 bot 在跑，并且二者其一：
// - 这次启动后窗口还没露过面（开机自启在托盘里）：直接装。关机不走 electron-updater 的退出安装，
//   「下好没几分钟就关机」的版本只能在下次开机这里补上，等空闲 10 分钟往往等不到
// - 主窗口没有焦点、电脑空闲够久
const fs = require('fs');

const IDLE_SECONDS = 600;

/** 返回 '' 表示可以装，否则是不装的原因（写日志用） */
function blockReason({ ready, idleSeconds, activeCount, focused, unseen, triedOnStart }) {
  if (!ready) return '没有下好的新版';
  if (activeCount !== 0) return `有 ${activeCount} 个 bot 在跑`;
  if (unseen && triedOnStart !== ready) return '';
  if (focused) return `主窗口在前台（已空闲 ${idleSeconds} 秒）`;
  if (!(idleSeconds >= IDLE_SECONDS)) return `空闲 ${idleSeconds} 秒，不到 ${IDLE_SECONDS}`;
  return '';
}

function shouldAutoInstall(state) {
  return blockReason(state) === '';
}

/** 追加一行，只留最近 max 行。写不了就算了，不能影响更新本身 */
function appendLog(file, line, max = 200) {
  try {
    let lines = [];
    try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* 还没有 */ }
    lines.push(`${new Date().toISOString()} ${String(line).replace(/\s+/g, ' ')}`);
    fs.writeFileSync(file, lines.slice(-max).join('\n') + '\n');
  } catch { /* 写不了 */ }
}

module.exports = { IDLE_SECONDS, blockReason, shouldAutoInstall, appendLog };
