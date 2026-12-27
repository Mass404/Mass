// Codex 引擎：把一个 bot 跑在 Codex（codex exec --json，一轮一个进程，用 resume 接着同一个线程）上。
// 用这台电脑上已经登录的 Codex 账号（~/.codex/auth.json），但不读用户的 Codex 配置（--ignore-user-config）。
// 文件边界靠 Codex 自己的沙盒（命令不经过 perm.js，所以它的 bot 不能写别处）：只能写 bot 的文件夹和临时目录，读不拦。Mass 的工具（大脑、同事、定时、问用户）
// 经一个只听本机的 MCP 服务给它，每段会话一个随机地址。会话记录照 pi 的格式写进 bot 的 sessions/ 或 runs/，界面和收件箱照常读。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { massTools, register } from './tools.mjs';
import secretenv from '../secretenv.js';
import attach from '../attach.js';

let exePath = '';
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

export function setExe(p) { exePath = p || ''; }
export const exe = () => exePath;
export const loggedIn = () => fs.existsSync(path.join(codexHome(), 'auth.json'));
export const ready = () => !!exePath && fs.existsSync(exePath) && loggedIn();

/** 这个账号能用的模型：Codex 自己缓存的模型表 */
function cacheModels() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(codexHome(), 'models_cache.json'), 'utf8'));
    return Array.isArray(j) ? j : (j.models || []);
  } catch { return []; }
}

const shownModel = m => {
  const slug = m?.slug || m?.id;
  return slug && !/auto-review|reserve/.test(slug) ? slug : '';
};

function modelLevels(m) {
  return (m?.supported_reasoning_levels || []).map(x => typeof x === 'string' ? x : x?.effort).filter(Boolean);
}

export function models() {
  return cacheModels().map(shownModel).filter(Boolean).map(s => `codex/${s}`);
}

/** 每个 Codex 模型真实支持的思考强度档位（来自 Codex 自己的 models_cache.json） */
export function modelEfforts() {
  const out = {};
  for (const m of cacheModels()) {
    const slug = shownModel(m);
    const levels = modelLevels(m);
    if (slug && levels.length) out[`codex/${slug}`] = levels;
  }
  return out;
}

function effortArgs(model, effort) {
  const slug = String(model || '').startsWith('codex/') ? String(model).slice(6) : '';
  const levels = modelLevels(cacheModels().find(m => shownModel(m) === slug));
  return effort && levels.includes(effort) ? ['-c', `model_reasoning_effort=${toml(effort)}`] : [];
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
    this.listeners = new Set(); this.queue = []; this.steers = []; this.isStreaming = false; this.child = null; this.turnNo = 0;
    this.messages = []; this.threadId = null;
    this.usage = { input: 0, output: 0, cacheRead: 0, cost: 0 };   // 这个会话对象跑过的累计；input 不含缓存命中的
    this.asked = false;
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
        next = this.steers.length ? this.steers.splice(0).join('\n\n') : this.queue.shift();
      }
    } finally {
      this.isStreaming = false;
      this.emit({ type: 'agent_settled' });
    }
  }

  async followUp(text) { this.queue.push(text); }
  /** 干活中途插话：手上这一步做完就掐断这一轮，带着这句话接着同一段会话跑 */
  async steer(text) { this.steers.push(text); }
  getSteeringMessages() { return []; }
  getFollowUpMessages() { return [...this.queue]; }

  async abort() { this.aborted = true; this.queue = []; this.steers = []; killTree(this.child); }

  dispose() { this.reg?.dispose(); if (this.isStreaming) this.abort(); }

  args() {
    const roots = [...new Set([...(this.bot.roots || [this.bot.dir]), os.tmpdir()])];
    return [
      '--json', '--ignore-user-config', '--skip-git-repo-check', '-m', this.model,
      ...effortArgs(this.bot.model, this.bot.effort),
      '-c', 'approval_policy="never"', '-c', 'sandbox_mode="workspace-write"', '-c', 'windows.sandbox="elevated"',
      '-c', 'sandbox_workspace_write.network_access=true',
      '-c', `sandbox_workspace_write.writable_roots=[${roots.map(toml).join(',')}]`,
      '-c', `developer_instructions=${toml(this.system)}`,
      '-c', `mcp_servers.mass.url=${toml(this.reg.url)}`,
      '-c', 'mcp_servers.mass.default_tools_approval_mode="approve"',   // Mass 自己的工具不用再审批
      '-c', 'mcp_servers.mass.startup_timeout_sec=20', '-c', 'mcp_servers.mass.tool_timeout_sec=3600',
    ];
  }

  async turn(text) {
    const turn = ++this.turnNo;
    this.push({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() });
    // 用户附的图原生传（--image=路径；用等号，不然 --image 会把后面的参数也当成图），文字里不再带路径。
    // 只认聊天会话自己附图目录里的：派来的活、定时的正文也走这里，里面写什么路径都当普通文字
    const said = this.mode === 'chat' ? attach.own(this.bot.imageDir, text) : null;
    const images = (said?.images || []).map(f => `--image=${f.path}`);
    let input = said
      ? attach.compose(said.text || (said.images.length ? '看看这张图。' : '看看这个文件。'), [], said.docs.map(f => f.path))
      : text;
    const found = this.hooks?.brainFor?.(text);
    if (found) input = `${input}\n\n<mass-brain>\n大脑里可能相关的记忆（用不上就不管）：\n${found}\n</mass-brain>`;
    const args = this.threadId ? ['exec', 'resume', ...this.args(), ...images, this.threadId, '-'] : ['exec', ...this.args(), ...images, '-C', this.bot.workdir, '-'];
    const child = spawn(exePath, args, { cwd: this.bot.workdir, windowsHide: true, env: secretenv.clean(process.env) });
    this.child = child;
    child.stdin.end(input);
    let buf = '', err = '', failed = null, cut = false;
    const busy = new Set();   // 还没回结果的工具
    const id = itemId => `${turn}:${itemId}`;
    const onEvent = e => {
      if (e.type === 'thread.started' && !this.threadId) { this.threadId = e.thread_id; writeLine(this.sessionFile, { type: 'codex', threadId: e.thread_id }); }
      else if (e.type === 'turn.completed' && e.usage) {
        const u = e.usage, cached = u.cached_input_tokens || 0;
        this.usage.input += Math.max(0, (u.input_tokens || 0) - cached);
        this.usage.cacheRead += cached;
        this.usage.output += u.output_tokens || 0;   // 已含 reasoning_output_tokens
      }
      else if (e.type === 'turn.failed') failed = e.error?.message || '出错了';
      else if (e.type === 'error' && e.message) failed = e.message;
      else if (e.type === 'item.started' || e.type === 'item.completed') {
        const it = e.item || {};
        const call = toolCall(it);
        if (call && e.type === 'item.started') {
          busy.add(it.id);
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
          busy.delete(it.id);
          if (this.asked) killTree(child);   // 问了用户：这一轮到此为止
          else if (this.steers.length && !busy.size && !cut) { cut = true; killTree(child); }   // 有人插话：没有做到一半的工具才掐
        } else if (it.type === 'agent_message' && e.type === 'item.completed' && it.text) {
          const message = { role: 'assistant', content: [{ type: 'text', text: it.text }], timestamp: Date.now() };
          this.push(message);
          this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: it.text } });
          this.emit({ type: 'message_end', message });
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
    if (this.aborted || this.asked || cut) return;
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
  const s = new CodexSession(bot, { mode, sessionFile, system, hooks, model: bot.model.split('/').slice(1).join('/') });
  s.reg = await register(hooks ? massTools(hooks, mode, () => { s.asked = true; }) : new Map());
  return s;
}

/** 一次不带工具的单问单答：只读沙盒、不留记录 */
export async function ask(bot, { system, prompt }) {
  if (!ready()) throw new Error('这台电脑的 Codex 跑不了');
  const cwd = fs.existsSync(bot.dir) ? bot.dir : os.tmpdir();
  const args = ['exec', '--json', '--ignore-user-config', '--skip-git-repo-check', '--ephemeral', '-m', bot.model.split('/').slice(1).join('/'),
    ...effortArgs(bot.model, bot.effort),
    '-c', 'approval_policy="never"', '-c', 'sandbox_mode="read-only"', '-c', `developer_instructions=${toml(system)}`, '-C', cwd, '-'];
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, { cwd, windowsHide: true, env: secretenv.clean(process.env) });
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
