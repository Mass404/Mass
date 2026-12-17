// 「团队」页办公室视图里和画面无关的几件算术：桌上小物给谁、谁坐哪、放大几倍。界面和单测用同一份。
(() => {
  const SETS = [
    { name: '主管', props: ['folder', 'mug'] },
    { name: '老克', props: ['lamp', 'books'] },
    { name: '写手', props: ['notepad', 'ink'] },
    { name: '码农', props: ['can', 'duck'] },
    { name: '剪辑', props: ['camera', 'clapper'] },
    { name: '审稿', props: ['magnifier', 'cactus'] },
  ];

  /** bot 编号 → [左件, 右件]。名字对上的用本组；其余按编号排序，先领没人用的组，再从第 1 组循环，第二轮左右对调 */
  function propsFor(bots) {
    const out = new Map(), taken = new Set(), rest = [];
    const sorted = [...bots].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const b of sorted) {
      const i = SETS.findIndex(s => s.name === b.name);
      if (i < 0 || taken.has(i)) { rest.push(b); continue; }
      taken.add(i);
      out.set(b.id, [...SETS[i].props]);
    }
    const free = SETS.map((s, i) => i).filter(i => !taken.has(i));
    rest.forEach((b, n) => {
      if (n < free.length) return out.set(b.id, [...SETS[free[n]].props]);
      const k = n - free.length, pair = SETS[k % SETS.length].props;
      out.set(b.id, Math.floor(k / SETS.length) % 2 ? [...pair] : [pair[1], pair[0]]);
    });
    return out;
  }

  /** 按列数分排；主管放到最前一排（画面最下面那排）的中间 */
  function rowsFor(bots, cols) {
    const lead = bots.find(b => b.lead), list = bots.filter(b => b !== lead);
    if (lead) {
      const start = Math.floor((bots.length - 1) / cols) * cols;
      list.splice(start + Math.floor((bots.length - start) / 2), 0, lead);
    }
    const rows = [];
    for (let i = 0; i < list.length; i += cols) rows.push(list.slice(i, i + cols));
    return rows;
  }

  const need = cols => cols * 52 + 12;   // 这么多列要几个像素格宽
  const READABLE = 2.75;                 // 再小，桌前工牌上的字就放不下了
  const BIGGEST = 8;                     // 人少时也别放得比这更大
  // 这么多排要多高（CSS 像素）：后墙 40 格 + 每排桌子 51 格，外加每排桌前工牌约 60px（不跟着放大）
  const tall = (rows, s) => s * (40 + rows * 51) + rows * 60;

  /**
   * 一个素材像素占几个 CSS 像素、摆几列。放大倍率按物理像素取整。
   * 宽和高都要放得下（不出滚动条）：每种列数都试一遍，取放得最大的；一样大时取列少的。
   * bot 多到工牌字都放不下了才不得不超出。
   */
  function fit(width, height, dpr, count) {
    const n = Math.max(1, count);
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const kw = Math.floor(width / need(cols) * dpr + 1e-6);
      const kh = Math.floor((height - rows * 60) / (40 + rows * 51) * dpr + 1e-6);
      const k = Math.min(kw, kh, Math.floor(BIGGEST * dpr));
      if (!best || k > best.k) best = { cols, k };
    }
    const k = Math.max(1, best.k, Math.ceil(READABLE * dpr - 1e-6));
    return { cols: best.cols, k, s: k / dpr };
  }

  const api = { propsFor, rowsFor, fit, tall, SETS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.MassSeats = api;
})();
