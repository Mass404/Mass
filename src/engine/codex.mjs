// Codex 引擎：把一个 bot 跑在 Codex（codex exec --json，一轮一个进程，用 resume 接着同一个线程）上。
// 用这台电脑上已经登录的 Codex 账号（~/.codex/auth.json），但不读用户的 Codex 配置（--ignore-user-config）。
// 文件边界靠 Codex 自己的沙盒：只能写 bot 的文件夹和临时目录，读不拦。Mass 的工具（大脑、同事、定时、问用户）
// 经一个只听本机的 MCP 服务给它，每段会话一个随机地址。会话记录照 pi 的格式写进 bot 的 sessions/ 或 runs/，界面和收件箱照常读。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';

let exePath = '';
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

export function setExe(p) { exePath = p || ''; }
export const exe = () => exePath;
export const loggedIn = () => fs.existsSync(path.join(codexHome(), 'auth.json'));
export const ready = () => !!exePath && fs.existsSync(exePath) && loggedIn();

/** 这个账号能用的模型：Codex 自己缓存的模型表 */
export function models() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(codexHome(), 'models_cache.json'), 'utf8'));
    return (j.models || []).map(m => m.slug || m.id).filter(s => s && !/auto-review|reserve/.test(s)).map(s => `codex/${s}`);
  } catch { return []; }
}

// ---------------------------------------------------------------- 给 Codex 的 Mass 工具（本机 MCP）
const sessions = new Map();   // 随机令牌 → { tools: Map(name → { def, call }) }
let server = null, port = 0;

async function toolServer() {
  if (server) return;
  server = http.createServer((req, res) => {
    const m = /^\/s\/([A-Za-z0-9_-]+)\/mcp$/.exec(req.url.split('?')[0]);
    const s = m && sessions.get(m[1]);
    const reply = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(body == null ? '' : JSON.stringify(body)); };
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host || '') || req.headers.origin) return reply(403, null);
    if (!s) return reply(404, null);
    if (req.method !== 'POST') return reply(405, null);
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', c => { raw += c; });
    req.on('end', async () => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return reply(400, null); }
      const one = async ({ id, method, params }) => {
        if (id === undefined) return null;
        const ok = result => ({ jsonrpc: '2.0', id, result });
        if (method === 'initialize') return ok({ protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mass', version: '1' } });
        if (method === 'ping') return ok({});
        if (method === 'tools/list') return ok({ tools: [...s.tools.values()].map(t => t.def) });
        if (method === 'tools/call') {
          const t = s.tools.get(params?.name);
          if (!t) return { jsonrpc: '2.0', id, error: { code: -32602, message: `没有这个工具：${params?.name}` } };
          try { return ok({ content: [{ type: 'text', text: String(await t.call(params.arguments || {})) }] }); }
          catch (e) { return ok({ content: [{ type: 'text', text: e.message || String(e) }], isError: true }); }
        }
        return { jsonrpc: '2.0', id, error: { code: -32601, message: method } };
      };
      const out = (await Promise.all((Array.isArray(msg) ? msg : [msg]).map(one))).filter(Boolean);
      if (!out.length) return reply(202, null);
      reply(200, Array.isArray(msg) ? out : out[0]);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
}

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = description => ({ type: 'string', description });

function massTools(hooks, mode, onAsk) {
  const tools = [
    { def: { name: 'schedule_add', description: '给自己加一个定时任务：到点时你会在没人看着的情况下执行 what。用户说「每天/每周…帮我…」时用。',
      inputSchema: obj({ name: str('短名字，2-8 个字'), what: str('到点要做的事，写成给你自己的完整指令'), every: { type: 'string', enum: ['hour', 'day', 'weekday', 'week'] }, at: str('时间 HH:MM（本机时间）；every=hour 时只看分钟'), day: { type: 'number', description: 'every=week 时周几，0=周日' } }, ['name', 'what', 'every', 'at']) },
      call: a => { const s = hooks.scheduleAdd(a); return `已加：${s.id}，${s.when}，下次 ${s.next}`; } },
    { def: { name: 'schedule_list', description: '列出自己的定时任务。', inputSchema: obj({}) },
      call: () => { const l = hooks.scheduleList(); return l.length ? l.map(s => `${s.id}  ${s.name || ''}  ${s.when}  下次 ${s.next}\n  ${s.what}`).join('\n') : '没有定时任务'; } },
    { def: { name: 'schedule_remove', description: '删掉自己的一个定时任务。', inputSchema: obj({ id: str('定时编号') }, ['id']) },
      call: a => { hooks.scheduleRemove(a.id); return '已删'; } },
    { def: { name: 'recall', description: '在大脑（所有 bot 和 agent 共用的长期记忆：规则、决定、教训、操作要点）里搜。动手做不熟的事之前先搜一下。', inputSchema: obj({ query: str('关键词或一句话') }, ['query']) },
      call: a => hooks.recall(a.query) || '没搜到相关的' },
    { def: { name: 'brain_propose', description: '把一条对谁都有用的经验交给大脑，用户验收后所有 bot 和 agent 都能用上。只交过几个月还成立的：用户的规则和偏好、定下的决定、踩过的坑、某件事的正确做法。',
      inputSchema: obj({ kind: str('教训 / 规则 / 决定 / 操作要点'), title: str('一句话说清，单独读也能懂'), body: str('补充：为什么、怎么做、例子'), tags: { type: 'array', items: { type: 'string' } }, refs: { type: 'array', items: { type: 'string' }, description: '相关的已有大脑条目编号' } }, ['kind', 'title']) },
      call: a => hooks.brainPropose(a) },
    { def: { name: 'device_note', description: '记一条关于这台电脑的事实，这台电脑上所有 bot 以后都会看到。只记对谁都成立的：装了什么、没装什么、某个命令在这里怎么用才行。', inputSchema: obj({ text: str('一句话') }, ['text']) },
      call: a => `记下了：${hooks.deviceNote(a.text)}` },
    { def: { name: 'ask_bot', description: '把一件事交给另一个 bot 同事去做，等它做完把结果交回来。只在这件事明显属于对方职责、或者需要对方把关时用。', inputSchema: obj({ bot: str('同事的名字'), task: str('要它做的事，写完整：背景、要什么、交回什么') }, ['bot', 'task']) },
      call: a => hooks.askBot(a.bot, a.task) },
  ];
  if (mode === 'run') tools.push({
    def: { name: 'ask_user', description: '需要用户拍板或补充信息时用：问题放进用户的收件箱，这一轮随即结束；用户回复后你会带着回复接着做。不要为小事问。', inputSchema: obj({ question: str('要用户决定的事，带上做决定需要的信息'), options: { type: 'array', items: { type: 'string' }, description: '建议的回答，2-4 个' } }, ['question']) },
    call: a => { hooks.ask(a.question, a.options || []); onAsk(); return '已放进收件箱。现在停下，不要再做别的。'; },
  });
  return new Map(tools.map(t => [t.def.name, t]));
}

// ---------------------------------------------------------------- 会话
const toml = s => JSON.stringify(String(s));   // TOML 的基本字符串和 JSON 字符串写法兼容

function writeLine(file, entry) { fs.appendFileSync(file, JSON.stringify(entry) + '\n'); }

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGTERM');
}

class CodexSession {
  constructor(bot, { mode, sessionFile, system, hooks, model }) {
    this.bot = bot; this.mode = mode; this.system = system; this.hooks = hooks; this.model = model;
    this.listeners = new Set(); this.queue = []; this.isStreaming = false; this.child = null; this.turnNo = 0;
    this.messages = []; this.threadId = null;
    this.token = crypto.randomBytes(18).toString('base64url');
    this.asked = false;
    sessions.set(this.token, { tools: hooks ? massTools(hooks, mode, () => { this.asked = true; }) : new Map() });
    if (sessionFile && fs.existsSync(sessionFile)) {
      this.sessionFile = sessionFile;
      for (const line of fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)) {
        try {
          const e = JSON.parse(line);
          if (e.type === 'codex') this.threadId = e.threadId;
          else if (e.type === 'message') this.messages.push(e.message);
        } catch { /* 坏行跳过 */ }
      }
    } else {
      const dir = mode === 'run' ? bot.runsDir : bot.sessionsDir;
      fs.mkdirSync(dir, { recursive: true });
      this.sessionFile = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}_codex_${crypto.randomBytes(4).toString('hex')}.jsonl`);
      writeLine(this.sessionFile, { type: 'session', engine: 'codex', cwd: bot.workdir, timestamp: new Date().toISOString() });
    }
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(e) { for (const fn of this.listeners) { try { fn(e); } catch { /* 界面出错不影响跑 */ } } }
  push(message) { this.messages.push(message); writeLine(this.sessionFile, { type: 'message', message }); }

  getLastAssistantText() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role === 'assistant') { const t = (m.content || []).filter(c => c.type === 'text').map(c => c.text).join(''); if (t) return t; }
    }
    return '';
  }

  async prompt(text) {
    if (this.isStreaming) throw new Error('还在跑上一句');
    this.isStreaming = true; this.aborted = false;
    try {
      let next = text;
      while (next != null && !this.aborted && !this.asked) {
        await this.turn(next);
        next = this.queue.shift();
      }
    } finally {
      this.isStreaming = false;
      this.emit({ type: 'agent_settled' });
    }
  }

  async followUp(text) { this.queue.push(text); }

  async abort() { this.aborted = true; this.queue = []; killTree(this.child); }

  dispose() { sessions.delete(this.token); if (this.isStreaming) this.abort(); }

  args() {
    const roots = [...new Set([...(this.bot.roots || [this.bot.dir]), os.tmpdir()])];
    return [
      '--json', '--ignore-user-config', '--skip-git-repo-check', '-m', this.model,
      '-c', 'approval_policy="never"', '-c', 'sandbox_mode="workspace-write"', '-c', 'windows.sandbox="elevated"',
      '-c', 'sandbox_workspace_write.network_access=true',
      '-c', `sandbox_workspace_write.writable_roots=[${roots.map(toml).join(',')}]`,
      '-c', `developer_instructions=${toml(this.system)}`,
      '-c', `mcp_servers.mass.url=${toml(`http://127.0.0.1:${port}/s/${this.token}/mcp`)}`,
      '-c', 'mcp_servers.mass.default_tools_approval_mode="approve"',   // Mass 自己的工具不用再审批
      '-c', 'mcp_servers.mass.startup_timeout_sec=20', '-c', 'mcp_servers.mass.tool_timeout_sec=3600',
    ];
  }

  async turn(text) {
    await toolServer();
    const turn = ++this.turnNo;
    this.push({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() });
    let input = text;
    const found = this.hooks?.brainFor?.(text);
    if (found) input = `${text}\n\n<mass-brain>\n大脑里可能相关的记忆（用不上就不管）：\n${found}\n</mass-brain>`;
    const args = this.threadId ? ['exec', 'resume', ...this.args(), this.threadId, '-'] : ['exec', ...this.args(), '-C', this.bot.workdir, '-'];
    const child = spawn(exePath, args, { cwd: this.bot.workdir, windowsHide: true, env: process.env });
    this.child = child;
    child.stdin.end(input);
    let buf = '', err = '', failed = null;
    const id = itemId => `${turn}:${itemId}`;
    const onEvent = e => {
      if (e.type === 'thread.started' && !this.threadId) { this.threadId = e.thread_id; writeLine(this.sessionFile, { type: 'codex', threadId: e.thread_id }); }
      else if (e.type === 'turn.failed') failed = e.error?.message || '出错了';
      else if (e.type === 'error' && e.message) failed = e.message;
      else if (e.type === 'item.started' || e.type === 'item.completed') {
        const it = e.item || {};
        const call = toolCall(it);
        if (call && e.type === 'item.started') {
          this.push({ role: 'assistant', content: [{ type: 'toolCall', id: id(it.id), name: call.name, arguments: call.args }], timestamp: Date.now() });
          this.emit({ type: 'tool_execution_start', toolCallId: id(it.id), toolName: call.name, args: call.args });
        } else if (call && e.type === 'item.completed') {
          if (!this.messages.some(m => m.content?.some?.(c => c.type === 'toolCall' && c.id === id(it.id)))) {
            this.push({ role: 'assistant', content: [{ type: 'toolCall', id: id(it.id), name: call.name, arguments: call.args }], timestamp: Date.now() });
          }
          const isError = it.status === 'failed' || it.status === 'declined' || !!it.error;
          const result = [{ type: 'text', text: call.result(it) }];
          this.push({ role: 'toolResult', toolCallId: id(it.id), toolName: call.name, content: result, isError, timestamp: Date.now() });
          this.emit({ type: 'tool_execution_end', toolCallId: id(it.id), isError, result: { content: result } });
          if (this.asked) killTree(child);   // 问了用户：这一轮到此为止
        } else if (it.type === 'agent_message' && e.type === 'item.completed' && it.text) {
          this.push({ role: 'assistant', content: [{ type: 'text', text: it.text }], timestamp: Date.now() });
          this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: it.text } });
        }
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line) { try { onEvent(JSON.parse(line)); } catch { /* 非 JSON 行不管 */ } }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    const code = await new Promise(r => { child.on('close', r); child.on('error', e => { failed = e.message; r(-1); }); });
    this.child = null;
    if (this.aborted || this.asked) return;
    if (!failed && code !== 0) failed = err.split('\n').filter(l => l.trim() && !/refresh available models|Reading additional input/.test(l)).slice(-3).join('\n') || `Codex 退出码 ${code}`;
    if (failed) this.push({ role: 'assistant', content: [], stopReason: 'error', errorMessage: failed, timestamp: Date.now() });
  }
}

// 去掉 Codex 包的那层 "...powershell.exe" -Command '...'，只留真正的命令
function bareCommand(cmd) {
  const m = /^"?[^"]*?(?:powershell|pwsh|cmd)(?:\.exe)?"?\s+(?:-NoProfile\s+)?(?:-Command|\/c)\s+([\s\S]*)$/i.exec(String(cmd || ''));
  if (!m) return cmd;
  const inner = m[1].trim();
  return /^'[\s\S]*'$/.test(inner) ? inner.slice(1, -1).replace(/''/g, "'") : /^"[\s\S]*"$/.test(inner) ? inner.slice(1, -1) : inner;
}

function toolCall(it) {
  const out = it => String(it.aggregated_output ?? '').slice(-4000);
  switch (it.type) {
    case 'command_execution': return { name: 'shell', args: { command: bareCommand(it.command) }, result: it => out(it) || (it.exit_code != null ? `退出码 ${it.exit_code}` : '') };
    case 'file_change': return { name: 'edit', args: { path: (it.changes || []).map(c => `${c.kind} ${c.path}`).join('；') }, result: it => it.status || '' };
    case 'mcp_tool_call': return { name: it.server === 'mass' ? it.tool : `${it.server}.${it.tool}`, args: it.arguments || {}, result: it => {
      const c = it.result?.content; return Array.isArray(c) ? c.map(x => x.text || '').join('') : it.error?.message || '';
    } };
    case 'web_search': return { name: 'web_search', args: { query: it.query }, result: () => '' };
    case 'agent_message': case 'reasoning': case 'todo_list': case 'error': return null;
    default: {   // 不认识的（新版本加的条目类型）：也当一步记下，不丢
      const { id, type, status, ...rest } = it;
      return { name: type || 'step', args: rest, result: () => JSON.stringify(rest).slice(0, 2000) };
    }
  }
}

/** 打开 bot 的一段会话（接口和 pi.open 一样）。system 是拼好的系统提示 */
export async function open(bot, { mode = 'chat', sessionFile = null, system, hooks }) {
  if (!ready()) throw new Error(!exePath || !fs.existsSync(exePath) ? '这台电脑还没装 Codex' : '这台电脑的 Codex 还没登录');
  await toolServer();
  return new CodexSession(bot, { mode, sessionFile, system, hooks, model: bot.model.split('/').slice(1).join('/') });
}

/** 一次不带工具的单问单答：只读沙盒、不留记录 */
export async function ask(bot, { system, prompt }) {
  if (!ready()) throw new Error('这台电脑的 Codex 跑不了');
  const cwd = fs.existsSync(bot.dir) ? bot.dir : os.tmpdir();
  const args = ['exec', '--json', '--ignore-user-config', '--skip-git-repo-check', '--ephemeral', '-m', bot.model.split('/').slice(1).join('/'),
    '-c', 'approval_policy="never"', '-c', 'sandbox_mode="read-only"', '-c', `developer_instructions=${toml(system)}`, '-C', cwd, '-'];
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, { cwd, windowsHide: true });
    let out = '', err = '';
    child.stdout.setEncoding('utf8'); child.stdout.on('data', d => { out += d; });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', () => {
      let text = '', failed = '';
      for (const line of out.split('\n')) {
        try { const e = JSON.parse(line); if (e.item?.type === 'agent_message') text = e.item.text; if (e.type === 'turn.failed') failed = e.error?.message; } catch { /* 跳过 */ }
      }
      if (text) resolve(text); else reject(new Error(failed || err.trim().split('\n').pop() || 'Codex 没有回答'));
    });
    child.stdin.end(prompt);
  });
}
