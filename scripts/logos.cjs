// 「AI」页和球里各家的图标 → src/logos.js。加了新的一家：在 FROM 里补一行，再跑
//   node scripts/logos.cjs <解开的 @lobehub/icons-static-svg> <解开的 simple-icons>
// 两套都没有的不用管，界面上用名字的第一个字
const fs = require('node:fs'), path = require('node:path');
const [lobe, simple] = process.argv.slice(2);
if (!simple) { console.error('要两个文件夹：lobe-icons、simple-icons'); process.exit(1); }
const L = 'l', S = 's';
const FROM = {
  // 登录、填 key 的
  claude: [L, 'claude'], codex: [L, 'codex'], agy: [L, 'antigravity'], ocgo: [L, 'opencode'], cmdcode: [L, 'commandcode'], gemini: [L, 'gemini'], minimax: [L, 'minimax'], colab: [L, 'colab'],
  // 外面的服务（mcpout.js）
  gmail: [S, 'gmail'], gcal: [S, 'googlecalendar'], gdrive: [S, 'googledrive'], cloudflare: [L, 'cloudflare'], github: [L, 'github'], gitlab: [S, 'gitlab'], sentry: [S, 'sentry'], posthog: [S, 'posthog'], exa: [L, 'exa'], tavily: [L, 'tavily'], huggingface: [L, 'huggingface'],
  neon: [S, 'neon'], supabase: [S, 'supabase'], upstash: [S, 'upstash'], vercel: [L, 'vercel'], netlify: [S, 'netlify'], buffer: [S, 'buffer'], crowdin: [S, 'crowdin'], krea: [L, 'krea'], meshy: [L, 'meshy'], kling: [L, 'kling'], runway: [L, 'runway'], pika: [L, 'pika'],
  // 自己加的模型（ais.js 的 VENDORS）
  deepseek: [L, 'deepseek'], 'moonshotai-cn': [L, 'moonshot'], 'kimi-coding': [L, 'kimi'], 'zai-coding-cn': [L, 'zhipu'], 'qwen-token-plan-cn': [L, 'qwen'], siliconflow: [L, 'siliconcloud'], ark: [L, 'volcengine'], modelscope: [L, 'modelscope'], xiaomi: [L, 'xiaomimimo'], 'ant-ling': [L, 'ling'],
  openrouter: [L, 'openrouter'], openai: [L, 'openai'], anthropic: [L, 'anthropic'], xai: [L, 'xai'], mistral: [L, 'mistral'], groq: [L, 'groq'], cerebras: [L, 'cerebras'], nvidia: [L, 'nvidia'], together: [L, 'together'], fireworks: [L, 'fireworks'], meta: [L, 'meta'], ollama: [L, 'ollama'], lmstudio: [L, 'lmstudio'],
  '-mcp': [L, 'mcp'],
};
const out = {};
for (const [id, [k, file]] of Object.entries(FROM)) {
  const svg = fs.readFileSync(path.join(k === L ? lobe : simple, 'icons', `${file}.svg`), 'utf8');
  if (!/viewBox="0 0 24 24"/.test(svg)) throw new Error(`${file} 不是 24×24`);
  const body = svg.replace(/<title>[^<]*<\/title>/, '').replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, ''), tags = body.match(/<[^>]+>/g) || [];
  // 只收画线的：别的标签、脚本、行内样式一概不要
  const paths = [...body.matchAll(/<path\b([^>]*?)\/?>/g)].map(m => Object.fromEntries([...m[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])));
  if (!paths.length || tags.some(t => !/^<\/?path\b/.test(t))) throw new Error(`${file} 里有认不出的东西：${tags.find(t => !/^<\/?path\b/.test(t))}`);
  for (const p of paths) if (!/^[\w\s.,+-]+$/.test(p.d || '')) throw new Error(`${file} 的线看不懂`);
  out[id] = [/<svg[^>]*fill-rule="evenodd"/.test(svg) ? 1 : 0, ...paths.map(p => (p.opacity || p['fill-opacity'] ? [p.d, +(p.opacity || p['fill-opacity'])] : p.d))];
}
const head = `// scripts/logos.cjs 生成的，别手改。各家的单色图标，24×24。商标归各家所有，这里只用来认是哪一家
// Lobe Icons（MIT，Copyright (c) 2023 LobeHub，https://github.com/lobehub/lobe-icons）；Simple Icons（CC0-1.0，https://github.com/simple-icons/simple-icons）
/* MIT License: Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE. */
`;
const code = `(root => {
  const P = {
${Object.entries(out).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}
  };
  const esc = s => s.replace(/[&<>"]/g, c => \`&#\${c.charCodeAt(0)};\`);
  const one = (id, from) => (Object.hasOwn(P, id) ? P[id] : from && Object.hasOwn(P, from) ? P[from] : null);
  /** 一家的图标。没有图标的用名字的第一个字 */
  function logo({ id = '', from = '', name = '' }) {
    const p = one(String(id).replace(/^-mcp:/, ''), String(from || ''));
    if (!p) return \`<i class="logo" aria-hidden="true">\${esc([...String(name).trim()][0] || '?').toUpperCase()}</i>\`;
    return \`<svg class="logo" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"\${p[0] ? ' fill-rule="evenodd"' : ''}>\${p.slice(1).map(d => (Array.isArray(d) ? \`<path opacity="\${d[1]}" d="\${d[0]}"/>\` : \`<path d="\${d}"/>\`)).join('')}</svg>\`;
  }
  const api = { logo, has: (id, from) => !!one(id, from) };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MassLogo = api;
})(globalThis);
`;
fs.writeFileSync(path.join(__dirname, '..', 'src', 'logos.js'), head + code);
console.log(Object.keys(out).length, '家', (head + code).length, '字节');
