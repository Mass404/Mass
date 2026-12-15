// 把工作台的记忆条目搬进 Mass 的大脑：node scripts/import-workbench-memory.cjs <工作台 memory 目录> <Mass 数据目录>
// 字段原样保留；已经有同 id 的、而且工作台那边没更新过的跳过。可以重复跑（补导新增和改过的）。
const fs = require('fs');
const path = require('path');
const [src, dataDir] = process.argv.slice(2);
if (!src || !dataDir) { console.error('用法：node scripts/import-workbench-memory.cjs <工作台 workspaces/memory> <Mass 数据目录>'); process.exit(1); }
const out = path.join(dataDir, 'brain');
fs.mkdirSync(out, { recursive: true });
let added = 0, updated = 0, same = 0;
for (const f of fs.readdirSync(src).filter(f => f.endsWith('.json'))) {
  const e = JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  delete e.intake;
  e.pinned = false;   // 工作台的常驻是给工作台派活用的；在 Mass 里不每次都带，靠搜索带出来
  e.source = e.source || '工作台导入';
  // 状态原样带过来：待验收导进来还是待验收；认不得的状态也按待验收，宁可让用户再看一眼，不能悄悄变成现行
  if (!['现行', '待验收', '已废弃'].includes(e.status)) e.status = '待验收';
  const target = path.join(out, `${e.id}.json`);
  if (fs.existsSync(target)) {
    const old = JSON.parse(fs.readFileSync(target, 'utf8'));
    if ((old.updatedAt || '') >= (e.updatedAt || '')) { same++; continue; }
    // Mass 里已经验收（或废弃）的，工作台那边还是待验收就不要倒退回去
    if (e.status === '待验收' && old.status !== '待验收') e.status = old.status;
    updated++;
  } else added++;
  fs.writeFileSync(target, JSON.stringify(e, null, 2));
}
console.log(`新增 ${added}，更新 ${updated}，没变 ${same}`);

// 第三个参数给工作台的 workbench.db：把使用记录（memory_use）也搬过来，体检从第一天就有数
const dbPath = process.argv[4];
if (dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const how = { 搜到: 'recall', 派活: 'auto', 用上: 'used' };
  const rows = db.prepare('select at, run, entry, how from memory_use order by at').all();
  const useDir = path.join(dataDir, 'brain-use');
  fs.mkdirSync(useDir, { recursive: true });
  const lines = rows.filter(r => how[r.how]).map(r => JSON.stringify({ at: new Date(r.at).toISOString(), id: r.entry, bot: r.run, how: how[r.how] }));
  fs.writeFileSync(path.join(useDir, 'workbench.jsonl'), lines.join('\n') + '\n');   // 整个重写：重复跑不会翻倍
  console.log(`使用记录 ${lines.length} 条`);
}
