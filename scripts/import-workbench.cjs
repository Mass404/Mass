// node scripts/import-workbench.cjs <数据目录> <json 文件> [--dry]
const fs = require('fs');
const projects = require('../src/projects.js');
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const dry = process.argv.includes('--dry');
if (args.length < 2) { console.error('用法：node scripts/import-workbench.cjs <数据目录> <json 文件> [--dry]'); process.exit(1); }
const tasks = JSON.parse(fs.readFileSync(args[1], 'utf8'));
const r = projects.importWorkbench(args[0], tasks, { dry });
console.log(`${dry ? '（只看不写）' : ''}建事 ${r.created}，跳过 ${r.skipped}，新建项目 ${r.projectsCreated}，接在上一条后面的行 ${r.unparsed}`);
for (const [name, n] of Object.entries(r.byProject)) console.log(`  ${name}：${n}`);
