// Claude Code 引擎：把一个 bot 跑在这台电脑装好的 Claude Code 上（claude -p --output-format stream-json，一轮一个进程，--resume 接着同一段）。
// Claude Code 不打进 Mass（许可证不允许）：用 Claude 桌面版自带的那份，或者用户自己装的 claude。登录用它自己的（claude auth login）。
// 不读用户的 Claude Code 设置、钩子和 MCP（--setting-sources "" --strict-mcp-config）。
// 文件边界和 pi 一样每一步都查：要权限的工具调用都经 --permission-prompt-tool 问 Mass，越界就拒。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { massTools, register } from './tools.mjs';
import secretenv from '../secretenv.js';

let exePath = '';
let auth = { loggedIn: false, checked: 0 };

/** 这台上的几份 Claude Code：PATH 上的、~/.local/bin 的、Claude 桌面版自带的（取最新的一份） */
function places() {
  const home = os.homedir();
  const onPath = (process.env.PATH || '').split(';').map(d => path.join(d, 'claude.exe')).find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const local = path.join(home, '.local', 'bin', 'claude.exe');
  // Claude 桌面版自带的：它是 MSIX 包，%APPDATA%\Claude 只是它自己看得到的虚拟路径，
  // 真实位置在 %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\claude-code（别的程序要从这里找）
  const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roots = [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude-code')];
  try {
    for (const pkg of fs.readdirSync(path.join(localApp, 'Packages')).filter(n => /^Claude_/i.test(n)))
      roots.push(path.join(localApp, 'Packages', pkg, 'LocalCache', 'Roaming', 'Claude', 'claude-code'));
  } catch { /* 没有 Packages */ }
  // 新版桌面版把 Claude Code 放在 %LOCALAPPDATA%\Claude-Data\claude_<id>\claude-code\<版本>\<hash>\
  try {
    for (const d of fs.readdirSync(path.join(localApp, 'Claude-Data')).filter(n => /^claude_/i.test(n)))
      roots.push(path.join(localApp, 'Claude-Data', d, 'claude-code'));
  } catch { /* 没有 Claude-Data */ }
  let best = null;
  for (const desk of roots) {
    let vers = [];
    try { vers = fs.readdirSync(desk); } catch { continue; }
    for (const v of vers) {
      let subs = [];
      try { subs = fs.readdirSync(path.join(desk, v)); } catch { continue; }
      for (const sub of subs) {
        const p = path.join(desk, v, sub, 'claude.exe');
        if (fs.existsSync(p) && (!best || v.localeCompare(best.v, undefined, { numeric: true }) > 0)) best = { v, p };
      }
    }
  }
  return [...new Set([onPath, fs.existsSync(local) ? local : '', best?.p].filter(Boolean))];
}
/** 启动时先随手拿一份用着，马上再由 rescan 换成最新的 */
export const find = () => places()[0] || '';
const versionOf = exe => new Promise(resolve => {
  try { execFile(exe, ['--version'], { windowsHide: true, timeout: 30000, env: secretenv.clean(process.env) }, (_e, out) => resolve(/\d+\.\d+\.\d+/.exec(String(out))?.[0] || '')); }
  catch { resolve(''); }   // 还没下完、跑不起来
});

export function setExe(p) { exePath = p || ''; auth = { loggedIn: false, checked: 0 }; }
let ver = '';
/** 几份都问一遍版本，换到最新的那份（自己装的可能一直是旧的，桌面版自带的会自己更新）；没有更新的就不动 */
export async function rescan(ask = versionOf) {
  const list = await Promise.all(places().map(async p => ({ p, v: await ask(p) })));
  const best = list.filter(x => x.v).sort((a, b) => b.v.localeCompare(a.v, undefined, { numeric: true }) || (b.p === exePath) - (a.p === exePath))[0];
  if (!best) return false;
  const moved = best.p !== exePath;
  exePath = best.p; ver = best.v;
  if (moved || !auth.loggedIn) await checkAuth();   // 登录是几份共用的，换过去照样登着
  return moved;
}
export const version = () => ver;
export const exe = () => exePath;
export const loggedIn = () => auth.loggedIn;
export const ready = () => !!exePath && auth.loggedIn;

/** 问 Claude Code 登录了没有（claude auth status），结果存着 */
export function checkAuth() {
  if (!exePath) { auth = { loggedIn: false, checked: Date.now() }; return Promise.resolve(false); }
  return new Promise(resolve => execFile(exePath, ['auth', 'status'], { windowsHide: true, timeout: 30000, env: secretenv.clean(process.env) }, (_e, out) => {
    let ok = false;
    try { ok = !!JSON.parse(String(out)).loggedIn; } catch { ok = /"loggedIn":\s*true/.test(String(out)); }
    auth = { loggedIn: ok, checked: Date.now() };
    resolve(ok);
  }));
}

export const models = () => ['claude/sonnet', 'claude/opus', 'claude/fable', 'claude/haiku'];
// 思考强度：claude --help 里的 --effort 就这五档，它自己报的每个模型都支持
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const modelEfforts = () => Object.fromEntries(models().map(m => [m, [...EFFORTS]]));
const effortArgs = bot => (modelEfforts()[bot.model]?.includes(bot.effort) ? ['--effort', bot.effort] : []);

// pi 的边界检查认的工具名和参数
const GUARD = {
  Read: ['read', 'file_path'], Write: ['write', 'file_path'], Edit: ['edit', 'file_path'], MultiEdit: ['edit', 'file_path'],
  NotebookEdit: ['edit', 'notebook_path'], Glob: ['find', 'path'], Grep: ['grep', 'path'], LS: ['ls', 'path'],
  Bash: ['bash', 'command'], PowerShell: ['powershell', 'command'],
};

function permissionTool(hooks, onStop) {
  return {
    def: { name: 'permission', description: 'Mass 的权限检查（Claude Code 用，bot 不要自己调）。', inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] } },
    call: async ({ tool_name: name, input = {} }) => {
      const g = GUARD[name];
      const r = name === 'WebFetch' ? await hooks?.guard?.('web_fetch', input) : g && input[g[1]] != null ? await hooks?.guard?.(g[0], { [g[1] === 'command' ? 'command' : 'path']: input[g[1]] }) : null;
      if (!r) return JSON.stringify({ behavior: 'allow', updatedInput: input });
      if (r.terminate) onStop();
      return JSON.stringify({ behavior: 'deny', message: r.reason });
    },
  };
}

function writeLine(file, entry) { fs.appendFileSync(file, JSON.stringify(entry) + '\n'); }

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGTERM');
}

const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x.text || '').join('') : '');

class ClaudeSession {
  constructor(bot, { mode, sessionFile, system, hooks, model }) {
    this.bot = bot; this.mode = mode; this.system = system; this.hooks = hooks; this.model = model;
    this.listeners = new Set(); this.queue = []; this.steers = []; this.isStreaming = false; this.child = null;
    this.usage = { input: 0, output: 0, cacheRead: 0, cost: 0 };   // 这个会话对象跑过的累计；input 不含缓存命中的
    this.messages = []; this.sessionId = null; this.started = false; this.asked = false;
    if (sessionFile && fs.existsSync(sessionFile)) {
      this.sessionFile = sessionFile;
      for (const line of fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)) {
        try {
          const e = JSON.parse(line);
          if (e.type === 'claude') { this.sessionId = e.sessionId; this.started = true; }
          else if (e.type === 'message') this.messages.push(e.message);
        } catch { /* 坏行跳过 */ }
      }
    } else {
      const dir = mode === 'run' ? bot.runsDir : bot.sessionsDir;
      fs.mkdirSync(dir, { recursive: true });
      this.sessionFile = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}_claude_${crypto.randomBytes(4).toString('hex')}.jsonl`);
      writeLine(this.sessionFile, { type: 'session', engine: 'claude', cwd: bot.workdir, timestamp: new Date().toISOString() });
    }
    if (!this.sessionId) this.sessionId = crypto.randomUUID();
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
    const roots = [...new Set([...(this.bot.roots || [this.bot.dir]), ...(this.bot.readRoots || []), os.tmpdir()])].filter(r => path.resolve(r) !== path.resolve(this.bot.workdir));   // readRoots：另一台交回来的文件，写照样由权限检查拦
    const mass = [...this.tools.keys()].filter(n => n !== 'permission').map(n => `mcp__mass__${n}`);
    return [
      '-p', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config',
      '--mcp-config', JSON.stringify({ mcpServers: { mass: { type: 'http', url: this.reg.url } } }),
      '--permission-prompt-tool', 'mcp__mass__permission', '--allowedTools', mass.join(','),
      '--model', this.model, ...effortArgs(this.bot), '--append-system-prompt', this.system,
      ...roots.flatMap(r => ['--add-dir', r]),
      ...(this.started ? ['--resume', this.sessionId] : ['--session-id', this.sessionId]),
    ];
  }

  async turn(text) {
    this.push({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() });
    let input = text;
    const found = this.hooks?.brainFor?.(text);
    if (found) input = `${text}\n\n<mass-brain>\n大脑里可能相关的记忆（用不上就不管）：\n${found}\n</mass-brain>`;
    const child = spawn(exePath, this.args(), { cwd: this.bot.workdir, windowsHide: true, env: { ...secretenv.clean(process.env), CLAUDE_CODE_ENTRYPOINT: 'mass', MCP_TOOL_TIMEOUT: '3600000', CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '3600000', MCP_TIMEOUT: '60000' } });   // 找同事（ask_bot）要等对方做完，工具调用的超时放到 1 小时
    this.child = child;
    child.stdin.end(input);
    if (!this.started) { this.started = true; writeLine(this.sessionFile, { type: 'claude', sessionId: this.sessionId }); }
    let buf = '', err = '', failed = null;
    const names = new Map(), busy = new Set();   // busy：还没回结果的工具
    let cut = false;
    // 问人时进程被掐掉，收不到 result：先按每条 assistant 消息自带的 usage 累计（同一条消息只算最新一次），拿到 result 就以 result 为准
    const seen = new Map();
    const onEvent = e => {
      if (e.type === 'assistant') {
        if (e.message?.usage) seen.set(e.message.id || `#${seen.size}`, e.message.usage);
        const content = [];
        for (const c of e.message?.content || []) {
          if (c.type === 'text' && c.text) {
            content.push({ type: 'text', text: c.text });
            this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: c.text } });
          } else if (c.type === 'tool_use') {
            const name = String(c.name).replace(/^mcp__mass__/, '');
            names.set(c.id, name); busy.add(c.id);
            content.push({ type: 'toolCall', id: c.id, name, arguments: c.input || {} });
            this.emit({ type: 'tool_execution_start', toolCallId: c.id, toolName: name, args: c.input || {} });
          }
        }
        if (content.length) {
          const message = { role: 'assistant', content, timestamp: Date.now() };
          this.push(message);
          this.emit({ type: 'message_end', message });
        }
      } else if (e.type === 'user') {
        for (const c of e.message?.content || []) {
          if (c.type !== 'tool_result') continue;
          const result = [{ type: 'text', text: textOf(c.content).slice(-4000) }];
          this.push({ role: 'toolResult', toolCallId: c.tool_use_id, toolName: names.get(c.tool_use_id) || '', content: result, isError: !!c.is_error, timestamp: Date.now() });
          this.emit({ type: 'tool_execution_end', toolCallId: c.tool_use_id, isError: !!c.is_error, result: { content: result } });
          busy.delete(c.tool_use_id);
          if (this.asked) killTree(child);   // 问了用户 / 要用户批准：这一轮到此为止
          else if (this.steers.length && !busy.size && !cut) { cut = true; killTree(child); }   // 有人插话：没有做到一半的工具才掐
        }
      } else if (e.type === 'result') {
        seen.clear();
        const u = e.usage || {};
        this.usage.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        this.usage.cacheRead += u.cache_read_input_tokens || 0;
        this.usage.output += u.output_tokens || 0;
        this.usage.cost += e.total_cost_usd || 0;
        if (e.is_error) failed = e.result || e.subtype || '出错了';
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
    for (const u of seen.values()) {   // 没等到 result 的这一轮（问人 / 被停）：用量不丢，花费无从得知
      this.usage.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      this.usage.cacheRead += u.cache_read_input_tokens || 0;
      this.usage.output += u.output_tokens || 0;
    }
    if (this.aborted || this.asked || cut) return;
    if (!failed && code !== 0) failed = err.trim().split('\n').slice(-3).join('\n') || `Claude Code 退出码 ${code}`;
    if (failed) this.push({ role: 'assistant', content: [], stopReason: 'error', errorMessage: failed, timestamp: Date.now() });
  }
}

/** 打开 bot 的一段会话（接口和 pi.open 一样）。system 是拼好的系统提示 */
export async function open(bot, { mode = 'chat', sessionFile = null, system, hooks }) {
  if (!exePath) throw new Error('这台电脑没有 Claude Code');
  if (!auth.loggedIn && !(await checkAuth())) throw new Error('这台电脑的 Claude Code 还没登录');
  const s = new ClaudeSession(bot, { mode, sessionFile, system, hooks, model: bot.model.split('/').slice(1).join('/') });
  s.tools = hooks ? massTools(hooks, mode, () => { s.asked = true; }) : new Map();
  s.tools.set('permission', permissionTool(hooks, () => { s.asked = true; }));
  s.reg = await register(s.tools);
  return s;
}

/** 一次不带工具的单问单答：不留记录，要权限的一律拒 */
export async function ask(bot, { system, prompt }) {
  if (!ready()) throw new Error('这台电脑的 Claude Code 跑不了');
  const cwd = fs.existsSync(bot.dir) ? bot.dir : os.tmpdir();
  const args = ['-p', '--output-format', 'json', '--setting-sources', '', '--strict-mcp-config', '--tools', '', '--no-session-persistence',
    '--model', bot.model.split('/').slice(1).join('/'), ...effortArgs(bot), '--system-prompt', system];
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, { cwd, windowsHide: true, env: { ...secretenv.clean(process.env), CLAUDE_CODE_ENTRYPOINT: 'mass' } });
    let out = '', err = '';
    child.stdout.setEncoding('utf8'); child.stdout.on('data', d => { out += d; });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', () => {
      try {
        const j = JSON.parse(out);
        if (j.is_error) reject(new Error(j.result || 'Claude Code 出错了')); else resolve(String(j.result || ''));
      } catch { reject(new Error(err.trim().split('\n').pop() || 'Claude Code 没有回答')); }
    });
    child.stdin.end(prompt);
  });
}
