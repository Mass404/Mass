// 两种界面：轻的（默认，用户 12-24 要的）和像素大楼（设置里能切回去）。
// 放在 <head> 里最先跑，免得先闪一下没套样式的页面。轻界面下大楼的样式、脚本、图一样都不加载；轻界面各页的排版在 pages.css，颜色和左栏在 light.css。
(() => {
  let skin = 'light';
  try { if (localStorage.getItem('mass.skin') === 'pixel') skin = 'pixel'; } catch { /* 读不到就用轻的 */ }
  document.documentElement.dataset.theme = skin;
  for (const f of skin === 'pixel' ? ['theme-pixel', 'game', 'rooms'] : ['pages', 'light']) document.write(`<link rel="stylesheet" href="${f}.css">`);
  try { localStorage.removeItem('mass.theme'); } catch { /* 旧版存的风格，用不上了 */ }
})();
