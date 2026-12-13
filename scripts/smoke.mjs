// 命令行冒烟：建一个临时 bot，问一句，打印回答和用到的工具。key 从环境变量 MASS_OCGO_KEY 来。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { init, open } from '../src/engine/pi.mjs';

const root = fs.mkdtempSync(path.join(process.argv[2] || os.tmpdir(), 'mass-smoke-'));
const bot = { name: '试用', duty: '回答问题，简短', model: 'ocgo/deepseek-v4.1-flash', workdir: root, memoryPath: path.join(root, 'MEMORY.md'), sessionsDir: path.join(root, 'sessions') };
const agentDir = path.join(root, 'pi');
await init({ agentDir, keys: { ocgo: process.env.MASS_OCGO_KEY } });
const session = await open(bot, { agentDir, fresh: true });
session.subscribe(e => {
  if (e.type === 'message_update' && e.assistantMessageEvent.type === 'text_delta') process.stdout.write(e.assistantMessageEvent.delta);
  if (e.type === 'tool_execution_start') process.stdout.write(`\n[工具 ${e.toolName}]\n`);
});
const t = Date.now();
await session.prompt(process.argv[3] || '你是谁？你的职责是什么？一句话回答。');
console.log(`\n--- ${((Date.now() - t) / 1000).toFixed(1)} 秒，会话文件 ${session.sessionFile}`);
session.dispose();
