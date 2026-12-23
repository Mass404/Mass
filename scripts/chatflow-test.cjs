// 主进程里接线的几处静态检查：派活都带要求和步骤、界面和主进程的口子对得上、别人的话不能当用户点头。node scripts/chatflow-test.cjs
const fs = require('fs'), path = require('path'), assert = require('assert');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'); let n = 0; const ok = (c, t) => { assert(c, t); n++; };
const main = read('main.js'), pre = read('preload.js'), ui = read('stepsui.js'), mcp = require('../src/mcp');
for (const m of ui.matchAll(/window\.mass\.(\w+)\(/g)) ok(new RegExp(`\\b${m[1]}:`).test(pre), `界面叫的 ${m[1]} 在 preload 里`);
for (const c of ['steps:plan', 'steps:brief', 'steps:go', 'steps:flows', 'room:list', 'room:say', 'room:redo']) ok(pre.includes(`'${c}'`) && main.includes(`handle('${c}'`), `${c} 两头都有`);
for (const t of ['work_brief', 'work_plan', 'room']) ok(mcp.TOOLS.some(x => x.name === t && x.inputSchema.properties.who), `外部 agent 有 ${t}`);
ok(mcp.TOOLS.find(x => x.name === 'task_send').inputSchema.properties.step && mcp.TOOLS.find(x => x.name === 'work_start').inputSchema.properties.flow, '派活能指明哪一步，开事能带流程');
ok(/workBrief: \(\{ who, \.\.\.a \}\) => workOps\.brief\(\{ \.\.\.a, force: false/.test(main), '外部 agent 不能替用户点头重做');
ok(/kind: 'agent' \}\)/.test(main) && !/room: a => ops\.room\(\{ \.\.\.a \}\)/.test(read('workops.js')), '外部 agent、bot 说的话标着是谁');
ok(/const outside = who =>[^\n]*replace\(\/\^你\$\//.test(main), '外部 agent 不能自称「你」');
ok(/withNote\(promptFor\(at\), plan\)/.test(main) && /noteFor\(at, target\.name\)/.test(read('delegation.js')) && /deps\.noteFor/.test(read('jobs.js')), '三条派活的路都带要求和步骤');
console.log(`聊天和步骤的接线：${n} 项全过`);
