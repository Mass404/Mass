// 在命令行里用 Mass 的工具，给没接 MCP、或者工具列表还是旧的会话和脚本用。要 Mass 开着。
//   node scripts/ask.mjs                                     有哪些工具
//   node scripts/ask.mjs entry                               这个工具怎么填
//   node scripts/ask.mjs entry action=list project=y2k q=煤球
//   node scripts/ask.mjs entry --file 参数.json               参数多的写进 JSON 文件；写 - 从管道读
import fs from 'node:fs';
import path from 'node:path';

const [tool, ...rest] = process.argv.slice(2);
const no = t => { console.error(t); process.exit(1); };
let at; try { at = JSON.parse(fs.readFileSync(path.join(process.env.MASS_LOCAL || 'D:/Mass/local', 'mcp.json'), 'utf8')); } catch { no('这台电脑上没找到 Mass'); }
async function rpc(method, params) {
  let r; try { r = await fetch(`http://127.0.0.1:${at.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${at.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); } catch { no('Mass 没开'); }
  const j = await r.json(); if (j.error) no(j.error.message); return j.result;
}
const asks = !tool || !rest.length;
if (asks) {
  const { tools } = await rpc('tools/list', {});
  if (!tool) console.log(tools.map(t => `${t.name}  ${t.description.split(/[。：]/)[0]}`).join('\n'));
  else { const t = tools.find(x => x.name === tool); if (!t) no(`没有这个工具：${tools.map(x => x.name).join('、')}`); console.log(`${t.description}\n${JSON.stringify(t.inputSchema.properties, null, 1)}`); }
  process.exit(0);
}
let args = {};
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--file') { const f = rest[++i]; Object.assign(args, JSON.parse(fs.readFileSync(f === '-' ? 0 : f, 'utf8').replace(/^\uFEFF/, ''))); continue; }
  const m = /^([a-z]\w*)=([\s\S]*)$/i.exec(rest[i]); if (!m) no(`看不懂「${rest[i]}」，写成 名字=值`);
  args[m[1]] = /^(true|false|-?\d+(\.\d+)?|[[{][\s\S]*)$/.test(m[2]) ? JSON.parse(m[2]) : m[2];
}
const r = await rpc('tools/call', { name: tool, arguments: args });
(r.isError ? console.error : console.log)(r.content.map(c => c.text).join('\n'));
process.exitCode = r.isError ? 1 : 0;
