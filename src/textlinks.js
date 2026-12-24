// 文字里的文件路径和网址变成能点的：文件在资源管理器里指出来，网址用用户自己的浏览器开。
// 吃的是已经转义过的 HTML 文字（app.js 的 md 里用），不碰标签。测试 scripts/textlinks-test.cjs
(function (root) {
  const MD = /\[([^\]\n]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g;   // 地址里允许一层括号：D:\Program Files (x86)\…
  const LOCAL = /^(?:file:\/{2,3})?([A-Za-z]:[\\/].+)$/;
  const BARE = /(?<![\w/\\:.])[A-Za-z]:[\\/](?:(?!&lt;|&gt;|&quot;|&#39;)[^\n|?*：，。；、（）「」`<>])*?\.[A-Za-z][A-Za-z0-9]{1,5}(?![\w.\\/])|https?:\/\/(?:(?!&lt;|&gt;|&quot;|&#39;)[^\s<>，。；、（）「」`])+/g;
  const tidy = t => t.trim().replace(/^&lt;|&gt;$/g, '');
  const file = (p, text) => `<a class="path-link" data-path="${p}" title="${p}">${text}</a>`;
  const web = (u, text) => `<a class="path-link" data-url="${u}" title="${u}">${text}</a>`;
  /** 一个地址变成链接；认不出是什么就返回 '' */
  function one(raw, text) {
    const t = tidy(raw), local = LOCAL.exec(t);
    if (local) { let p = local[1]; if (/%[0-9a-f]{2}/i.test(p)) try { p = decodeURIComponent(p); } catch { /* 名字里本来就有 % */ } return file(p.replace(/(\.\w{1,6}):\d+$/, '$1'), text); }
    return /^https?:\/\/\S+$/.test(t) ? web(t, text) : '';
  }
  function links(html) {
    const kept = [], keep = a => `\u0001${kept.push(a) - 1}\u0001`;
    return String(html)
      .replace(MD, (all, text, to) => { const a = one(to, text); return a ? keep(a) : all; })
      .replace(/`([^`\n]+)`/g, (all, t) => { const a = one(t, `<code>${t}</code>`); return keep(a || `<code>${t}</code>`); })
      .replace(BARE, t => { const tail = /^http/.test(t) ? /(?:[.,;:!?)*]|&amp;)+$/.exec(t)?.[0] || '' : ''; const u = tail ? t.slice(0, -tail.length) : t; return keep(one(u, u) || u) + tail; })
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/\u0001(\d+)\u0001/g, (_, i) => kept[i]).replace(/\u0001(\d+)\u0001/g, (_, i) => kept[i]);
  }
  root.MassLinks = { links };
  if (typeof module !== 'undefined') module.exports = { links };
})(typeof window !== 'undefined' ? window : globalThis);
