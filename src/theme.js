// 界面风格只剩一种：像素大楼（用户 12-17 定，旧的「原样」「纸质」去掉了）。
// 放在 <head> 里最先跑，免得先闪一下没套样式的页面。game.js 看 data-theme="pixel" 才把大楼搭起来。
(() => {
  document.documentElement.dataset.theme = 'pixel';
  try { localStorage.removeItem('mass.theme'); } catch { /* 旧版存的风格，用不上了 */ }
})();
