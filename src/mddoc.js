// 整篇的 Markdown（页面、待办的说明）变成 HTML：标题、列表、勾选、表格、引用、代码、分隔线；一行里的粗体、链接、文件路径交给 textlinks.js。
// 先整段转义再认格式，正文里写什么标签都不会当真。测试 scripts/mddoc-test.cjs
(function (root) {
  const escape = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inline = t => (root.MassLinks || require('./textlinks')).links(escape(t)).replace(/\[\[([^\]\n]+)\]\]/g, '<i class="md-ref">$1</i>');
  const cells = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  const isRule = l => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes('-') && l.includes('|');
  const ITEM = /^(\s*)([-*+]|\d+[.)、])\s+(.*)$/;

  function list(lines) {   // 一串列表行，按缩进嵌套
    let html = ''; const open = [];   // [{ at, tag }]
    for (const l of lines) {
      const m = ITEM.exec(l), at = m[1].replace(/\t/g, '  ').length, tag = /\d/.test(m[2]) ? 'ol' : 'ul', box = /^\[([ xX])\]\s+(.*)$/.exec(m[3]);
      while (open.length > 1 && at < open[open.length - 1].at) html += `</li></${open.pop().tag}>`;
      const top = open[open.length - 1];
      if (!top || at > top.at + 1) { html += `<${tag}${tag === 'ol' && parseInt(m[2], 10) > 1 ? ` start="${parseInt(m[2], 10)}"` : ''}>`; open.push({ at, tag }); }
      else if (top.tag !== tag) { html += `</li></${open.pop().tag}><${tag}>`; open.push({ at, tag }); }
      else html += '</li>';
      html += box ? `<li class="md-box${box[1] === ' ' ? '' : ' on'}">${inline(box[2])}` : `<li>${inline(m[3])}`;
    }
    while (open.length) html += `</li></${open.pop().tag}>`;
    return html;
  }

  function doc(text) {
    const L = String(text ?? '').replace(/\r\n?/g, '\n').split('\n'), out = []; let i = 0;
    while (i < L.length) {
      const l = L[i]; let m;
      if (!l.trim()) { i++; continue; }
      if ((m = /^\s*(`{3,}|~{3,})/.exec(l))) {
        const code = []; i++;
        while (i < L.length && !L[i].trim().startsWith(m[1])) code.push(L[i++]);
        i++; out.push(`<pre class="code">${escape(code.join('\n'))}</pre>`); continue;
      }
      if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(l))) { const n = Math.min(6, m[1].length + 1); out.push(`<h${n}>${inline(m[2])}</h${n}>`); i++; continue; }
      if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (l.includes('|') && isRule(L[i + 1] || '')) {
        const head = cells(l), rows = []; i += 2;
        while (i < L.length && L[i].includes('|') && L[i].trim()) rows.push(cells(L[i++]));
        out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
      }
      if (/^\s*>/.test(l)) { const q = []; while (i < L.length && /^\s*>/.test(L[i])) q.push(L[i++].replace(/^\s*>\s?/, '')); out.push(`<blockquote>${doc(q.join('\n'))}</blockquote>`); continue; }
      if (ITEM.test(l)) {
        const items = [];
        while (i < L.length && (ITEM.test(L[i]) || (L[i].trim() && /^\s{2,}/.test(L[i]) && !/^\s*(`{3,}|~{3,}|>)/.test(L[i])))) { if (ITEM.test(L[i])) items.push(L[i]); else items[items.length - 1] += ` ${L[i].trim()}`; i++; }
        out.push(list(items)); continue;
      }
      const p = [];
      while (i < L.length && L[i].trim() && !/^(#{1,6}\s|\s*(`{3,}|~{3,}|>))/.test(L[i]) && !ITEM.test(L[i]) && !(L[i].includes('|') && isRule(L[i + 1] || ''))) p.push(L[i++]);
      if (!p.length) p.push(L[i++]);
      out.push(`<p>${p.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }
  root.MassDoc = { doc };
  if (typeof module !== 'undefined') module.exports = { doc };
})(typeof window !== 'undefined' ? window : globalThis);
