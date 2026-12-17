// 界面风格：原样 / 纸质（工牌、纸条、便签）/ 像素办公室。只换样子，页面结构和数据不变。
// 记在本机（localStorage），不跟着同步：每台电脑自己挑。放在 <head> 里最先跑，免得先闪一下原样。
(() => {
  const KEY = 'mass.theme', THEMES = ['plain', 'paper', 'pixel'];
  const read = () => { try { const t = localStorage.getItem(KEY); return THEMES.includes(t) ? t : 'plain'; } catch { return 'plain'; } };
  const apply = t => {
    document.documentElement.dataset.theme = t;
    window.dispatchEvent(new CustomEvent('mass-theme', { detail: t }));
  };
  apply(read());
  window.MassTheme = {
    get: read,
    set(t) {
      if (!THEMES.includes(t)) return;
      try { localStorage.setItem(KEY, t); } catch { /* 存不了也照样换 */ }
      apply(t);
    },
  };
  document.addEventListener('DOMContentLoaded', () => {
    const pick = document.getElementById('f-theme');
    if (!pick) return;
    pick.value = read();
    pick.addEventListener('change', () => window.MassTheme.set(pick.value));
  });
})();
