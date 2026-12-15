// 空闲时自动装更新的判断：新版已下好、电脑空闲够久、没有 bot 在跑、主窗口没有焦点
const IDLE_SECONDS = 600;

function shouldAutoInstall({ ready, idleSeconds, activeCount, focused }) {
  return !!ready && idleSeconds >= IDLE_SECONDS && activeCount === 0 && !focused;
}

module.exports = { IDLE_SECONDS, shouldAutoInstall };
