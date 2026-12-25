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

const JUST = 90e3, STUCK = 5 * 60e3;

/** 能装了，先看是不是最新的：刚问过 → 'install'；没问过 → 'ask'（问完下一轮再装）；正在问 → 'wait'，卡太久就不等了 */
function lastLook({ askedAt = 0, checking, now = Date.now() }) {
  const ago = now - askedAt;
  if (checking) return ago >= 0 && ago < STUCK ? 'wait' : 'install';
  return ago >= 0 && ago < JUST ? 'install' : 'ask';
}

/**
 * 接上 electron-updater 的事件，记在 update 里。下好一版以后又出了更新的：换成下更新的那版（旧的安装包这时就没了，ready 清掉），
 * 不然会先装旧的、再装新的，自己关两次。
 * 返回 look(again)：去问一次；again = 已经下好一版了也再问
 */
function follow(updater, update, changed, now = Date.now) {
  const set = v => { Object.assign(update, v); changed(); };
  updater.autoDownload = false;   // 下不下由下面定：同一版不重下
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => set({ checking: true, latest: false, error: null }));
  updater.on('update-not-available', () => set({ checking: false, latest: true }));
  updater.on('update-available', info => {
    if (info.version === update.ready) return set({ checking: false });
    set({ checking: false, ready: null, downloading: info.version, percent: 0 });
    updater.downloadUpdate().catch(() => { /* 下面的 error 事件会记 */ });
  });
  updater.on('download-progress', p => { const percent = Math.floor(p.percent || 0); if (percent !== update.percent) set({ percent }); });
  updater.on('update-downloaded', info => set({ ready: info.version, downloading: null, checking: false }));
  updater.on('error', e => { console.error('检查更新失败', e.message); set({ checking: false, downloading: null, error: e.message }); });
  return again => {
    if ((update.ready && !again) || update.downloading || update.checking) return update;
    update.askedAt = now();
    updater.checkForUpdates().catch(e => set({ checking: false, error: e.message }));
    return update;
  };
}

/** 这次打开是不是刚换了新版：是就返回 { version, at }（at = 自己装的那一刻，看不出来就是空），同一版只报一次 */
function landed({ file, logFile, version }) {
  let last = null, at = '';
  try { last = JSON.parse(fs.readFileSync(file, 'utf8')).version || null; } catch { /* 头一次 */ }
  if (last === version) return null;
  try { fs.writeFileSync(file, JSON.stringify({ version })); } catch { return null; }   // 记不下就不说，免得每次打开都说
  try { at = fs.readFileSync(logFile, 'utf8').split('\n').reverse().find(l => l.includes(` 开始装 ${version}（`))?.split(' ')[0] || ''; } catch { /* 没有日志 */ }
  const num = v => String(v).split('.').map(Number), older = (a, b) => { for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); return false; };
  if (last ? older(num(version), num(last)) : !at) return null;   // 退回旧版的、第一次用的，不说
  return { version, at };
}

module.exports = { IDLE_SECONDS, blockReason, shouldAutoInstall, appendLog, lastLook, follow, landed };
