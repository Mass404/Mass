// Antigravity 引擎：把一个 bot 跑在这台电脑装好的 Antigravity 命令行（agy，stream-json，一轮一个进程，--conversation 接着同一段）上。
// agy 不打进 Mass，用原版的；登录用它自己的（agy login）。只许这样用：谷歌条款不让别的程序直接拿它的登录去调接口。
// 协议、钩子、参数照 antigravity.google/docs/cli/headless、/docs/hooks、/docs/cli/reference（2026-12-22 看的）。
// 文件边界：每次动手前它的 PreToolUse 钩子来问 Mass，越界就拒。官方写明钩子出错会放行，所以这里三道一起上：
//   钩子连不上 Mass → 命令行自己回「拒」；开头没收到钩子的报到 → 掐掉这一轮；有哪一步没来问过就做了 → 掐掉这一轮。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { massTools, register } from './tools.mjs';
import secretenv from '../secretenv.js';

let exePath = '', auth = false, home = '';
let list = [];   // agy models 列出来的编号

export function find() {
  const local = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin');
  return [local, ...(process.env.PATH || '').split(';')].filter(Boolean).map(d => path.join(d, 'agy.exe')).find(p => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || '';
}
export function setExe(p) { exePath = p || ''; auth = false; }
export const exe = () => exePath;
export const loggedIn = () => auth;
export const ready = () => !!exePath && auth && list.length > 0;

/** 每段会话的钩子、工具地址放在这（Mass 自己的文件夹，bot 碰不到）。上次没收走的先清掉 */
export function setHome(dir) {
  home = path.join(dir, 'agy');
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* 占着就留着 */ }
}

const run = args => new Promise(resolve => {
  try { execFile(exePath, args, { windowsHide: true, timeout: 60000, env: secretenv.clean(process.env) }, (e, out) => resolve({ ok: !e, out: String(out || '') })); }
  catch { resolve({ ok: false, out: '' }); }
});

/** 登录了没有、有哪些模型 */
export async function refresh() {
  if (!exePath) exePath = find();
  if (!exePath) { auth = false; return false; }
  auth = (await run(['login', '--status'])).ok;
  if (auth) { const r = await run(['models']); const got = parseModels(r.out); if (r.ok && got.length) list = got; }
  return auth;
}
/** 一行一个：编号、名字，中间两个以上空格（1.6 起是一个制表符）。会自己派一堆分身的 orchestrator 不要 */
export const parseModels = out => String(out).split(/\r?\n/).map(l => /^\s*([a-z][a-z0-9.-]+)(?:\t|\s{2,})\s*\S/.exec(l)?.[1]).filter(s => s && !/orchestrator/.test(s));

const LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** 它把思考强度写在编号末尾（gemini-helium-high）：拆成模型 + 档位 */
function groups() {
  const out = new Map();
  for (const s of list) {
    const m = new RegExp(`^(.+)-(${LEVELS.join('|')})$`).exec(s), base = m ? m[1] : s;
    if (!out.has(base)) out.set(base, []);
    if (m) out.get(base).push(m[2]);
  }
  for (const l of out.values()) l.sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b));
  return out;
}
export const models = () => [...groups().keys()].map(m => `agy/${m}`);
export const modelEfforts = () => Object.fromEntries([...groups()].filter(([, l]) => l.length).map(([m, l]) => [`agy/${m}`, l]));
/** bot 的模型 + 强度 → 它认的编号。没选强度：有高用高，没有就用它有的最后一档 */
export function slugOf(model, effort) {
  const base = String(model).split('/').slice(1).join('/'), l = groups().get(base) || [];
  if (!l.length) return base;
  return `${base}-${l.includes(effort) ? effort : l.includes('high') ? 'high' : l.at(-1)}`;
}

// ---------------------------------------------------------------- 边界
const READ = /^(read_file|view_file|view_file_outline|view_code_item|read_resource_file)$/, LOOK = /^(list_dir|list_directory|find_by_name|grep_search|codebase_search|file_search|glob)$/;
const WRITE = /^(write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content)$/;
const PLAIN = /^(search_web|read_url|read_url_content|view_content_chunk|manage_task|command_status|generate_image|ask_permission|task_boundary)$/;
const PATHS = ['Path', 'AbsolutePath', 'TargetFile', 'File', 'DirectoryPath', 'SearchPath', 'SearchDirectory', 'path', 'file_path'];
const inside = (p, root) => { const r = path.relative(path.resolve(root), path.resolve(p)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** 一次工具调用许不许。许 → null；不许 → { reason, terminate? }。不认识的工具一律不许 */
export function judge({ name, args = {} }, guard, ownDir = '') {
  name = String(name || '');
  if (/^mcp_+mass_/.test(name)) return null;
  if (name === 'call_mcp_tool') return args.ServerName === 'mass' ? null : { reason: '在 Mass 里只能用 mass 这一组工具' };
  if (name === 'ask_question') return { reason: '这里没人看着弹窗。要用户拍板就用 mass 的 ask_user；没有这个工具时直接在回答里问' };
  if (/subagent|^send_message$/.test(name)) return { reason: '不开分身，自己做；要同事帮忙用 mass 的 ask_bot' };
  if (name === 'schedule') return { reason: '定时用 mass 的 schedule_add' };
  if (name === 'run_command') {
    const cmd = args.CommandLine ?? args.Command ?? args.command;
    if (!cmd) return { reason: '没看到要跑的命令' };
    return (args.Cwd && guard?.('ls', { path: args.Cwd })) || guard?.('powershell', { command: String(cmd) }) || null;
  }
  const kind = READ.test(name) ? 'read' : LOOK.test(name) ? 'ls' : WRITE.test(name) ? 'edit' : '';
  if (kind) {
    const ps = PATHS.filter(k => typeof args[k] === 'string' && args[k]).map(k => args[k].replace(/^file:\/\/\/?/, ''));
    if (!ps.length) return { reason: `没看出 ${name} 要碰哪个文件，换个工具` };
    for (const p of ps) { if (ownDir && path.isAbsolute(p) && inside(p, ownDir)) continue; const r = guard?.(kind, { path: p }); if (r) return r; }
    return null;
  }
  if (/^read_url/.test(name)) return guard?.('web_fetch', args) || null;
  return PLAIN.test(name) ? null : { reason: `Mass 还不认识 ${name} 这个工具，不让用，换个做法` };
}

// ---------------------------------------------------------------- 跑一轮
const NO_MASS = '{"decision":"deny","reason":"Mass did not answer, so nothing may be touched. Stop here."}';
/** 钩子命令：把它给的 JSON 交给 Mass，连不上就自己回 otherwise（钩子要是报错退出，它会当成放行） */
const ask4 = (url, otherwise) => `curl.exe -sf --noproxy "*" -m 290 -H "Content-Type: application/json" --data-binary @- "${url}" || echo ${otherwise}`;

/** 这段会话自己的小文件夹：钩子、工具地址 */
function prepare(reg) {
  const dir = path.join(home || path.join(os.homedir(), '.mass'), crypto.randomBytes(8).toString('hex')), agents = path.join(dir, '.agents');
  fs.mkdirSync(agents, { recursive: true });
  const hook = reg.url.replace(/\/mcp$/, '/hook');
  fs.writeFileSync(path.join(agents, 'hooks.json'), JSON.stringify({ mass: {
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: ask4(hook, NO_MASS), timeout: 300 }] }],
    PreInvocation: [{ type: 'command', command: ask4(hook, '{}'), timeout: 90 }],
  } }, null, 2));
  fs.writeFileSync(path.join(agents, 'mcp_config.json'), JSON.stringify({ mcpServers: { mass: { serverUrl: reg.url, timeoutSeconds: 3600 } } }, null, 2));
  return dir;
}
const sweep = dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 占着就等下次启动清 */ } };

function args({ slug, dir, roots, conversation }) {
  return ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands', '--model', slug,
    // 默认什么都要批准，由钩子逐个放行；买来的 AI 积分不花，套餐额度用完就停
    '--settings', JSON.stringify({ toolPermission: 'request-review', agentMode: '', useG1Credits: false, trustedWorkspaces: roots }),
    ...roots.filter(r => r !== dir.cwd).flatMap(r => ['--add-dir', r]),
    ...(conversation ? ['--conversation', conversation] : [])];
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGTERM');
}

/** 起一个进程，说一句，逐行收事件；返回 { code, err } */
function talk(argv, cwd, text, onEvent, onChild) {
  const child = spawn(exePath, argv, { cwd, windowsHide: true, env: secretenv.clean(process.env) });
  onChild(child);
  let buf = '', err = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line) { let e; try { e = JSON.parse(line); } catch { continue; } onEvent(e); }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { err = (err + d).slice(-4000); });
  const done = new Promise(r => { child.on('close', code => r({ code, err })); child.on('error', e => r({ code: -1, err: e.message })); });
  child.stdin.end(JSON.stringify({ event: 'user', message: { content: text } }) + '\n');
  return done;
}

function writeLine(file, entry) { fs.appendFileSync(file, JSON.stringify(entry) + '\n'); }

class AgySession {
  constructor(bot, { mode, sessionFile, system, hooks }) {
    this.bot = bot; this.mode = mode; this.system = system; this.hooks = hooks;
    this.listeners = new Set(); this.queue = []; this.steers = []; this.isStreaming = false; this.child = null; this.turnNo = 0;
    this.usage = { input: 0, output: 0, cacheRead: 0, cost: 0 };   // 这个会话对象跑过的累计；input 不含缓存命中的
    this.messages = []; this.conversation = null; this.asked = false; this.told = false;
    if (sessionFile && fs.existsSync(sessionFile)) {
      this.sessionFile = sessionFile;
      for (const line of fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)) {
        try {
          const e = JSON.parse(line);
          if (e.type === 'agy') this.conversation = e.conversationId;
          else if (e.type === 'message') this.messages.push(e.message);
        } catch { /* 坏行跳过 */ }
      }
    } else {
      const dir = mode === 'run' ? bot.runsDir : bot.sessionsDir;
      fs.mkdirSync(dir, { recursive: true });
      this.sessionFile = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}_agy_${crypto.randomBytes(4).toString('hex')}.jsonl`);
      writeLine(this.sessionFile, { type: 'session', engine: 'agy', cwd: bot.workdir, timestamp: new Date().toISOString() });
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
  dispose() { this.reg?.dispose(); if (this.isStreaming) this.abort(); if (this.dir) sweep(this.dir); }

  /** 钩子来问：报到（顺便把系统提示交给它）、一次工具调用 */
  async onHook(e) {
    if (e?.hookEventName === 'PreInvocation' || !e?.toolCall) {
      this.beat = true;
      if (this.told) return {};
      this.told = true;
      return { injectSteps: [{ systemMessage: { systemMessage: this.system } }] };
    }
    this.hooked++;
    const r = await judge(e.toolCall, this.hooks?.guard, e.artifactDirectoryPath);
    if (!r) return { decision: 'auto_approve' };
    if (r.terminate) { this.asked = true; setTimeout(() => killTree(this.child), 300); }
    return { decision: 'deny', reason: r.reason };
  }

  async turn(text) {
    const turn = ++this.turnNo, id = i => `${turn}:${i}`;
    this.push({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() });
    const found = this.hooks?.brainFor?.(text);
    const input = found ? `${text}\n\n<mass-brain>\n大脑里可能相关的记忆（用不上就不管）：\n${found}\n</mass-brain>` : text;
    const roots = [...new Set([this.bot.workdir, ...(this.bot.roots || [this.bot.dir]), ...(this.bot.readRoots || []), os.tmpdir(), this.dir])];
    this.beat = false; this.hooked = 0;
    let failed = null, cut = false, broken = false, total = null;
    const steps = new Set(), busy = new Set(), said = new Map(), used = new Map();
    const bad = why => { if (broken) return; broken = true; failed = why; killTree(this.child); };
    const onEvent = e => {
      if (broken) return;
      const cid = e.init?.conversation_id || e.conversation_id;
      if (e.event === 'init' && cid && cid !== this.conversation) { this.conversation = cid; writeLine(this.sessionFile, { type: 'agy', conversationId: cid }); }
      const s = e.step_update;
      if (e.event === 'step_update' && s) {
        if (s.usage && s.state === 'DONE') used.set(s.step_index, s.usage);
        if (['agent_response', 'tool'].includes(s.step_type) && !this.beat) return bad('Antigravity 没有先来 Mass 报到，文件边界管不住它，这一轮停掉了');
        if (s.step_type === 'agent_response') {
          if (s.text_delta) { said.set(s.step_index, (said.get(s.step_index) || '') + s.text_delta); this.emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: s.text_delta } }); }
          const t = said.get(s.step_index);
          if (s.state === 'DONE' && t?.trim()) {
            said.delete(s.step_index);
            const message = { role: 'assistant', content: [{ type: 'text', text: t }], timestamp: Date.now() };
            this.push(message); this.emit({ type: 'message_end', message });
          }
        } else if (s.step_type === 'tool') {
          const { name, args: a } = toolOf(s), sid = id(s.step_index);
          if (!steps.has(sid)) {
            steps.add(sid); busy.add(sid);
            this.push({ role: 'assistant', content: [{ type: 'toolCall', id: sid, name, arguments: a }], timestamp: Date.now() });
            this.emit({ type: 'tool_execution_start', toolCallId: sid, toolName: name, args: a });
          }
          if (s.state !== 'DONE' || !busy.has(sid)) return;
          const why = s.tool_info?.error, isError = !!why;
          if (!isError && this.hooked < steps.size - busy.size + 1) return bad(`Antigravity 用 ${name} 时没先问 Mass，文件边界管不住它，这一轮停掉了`);
          const result = [{ type: 'text', text: String(why?.message || s.tool_info?.output || '').slice(-4000) }];
          this.push({ role: 'toolResult', toolCallId: sid, toolName: name, content: result, isError, timestamp: Date.now() });
          this.emit({ type: 'tool_execution_end', toolCallId: sid, isError, result: { content: result } });
          busy.delete(sid);
          if (this.asked) killTree(this.child);   // 问了用户 / 要用户批准：这一轮到此为止
          else if (this.steers.length && !busy.size && !cut) { cut = true; killTree(this.child); }   // 有人插话：没有做到一半的工具才掐
        }
      } else if (e.event === 'result' && e.result) {
        total = e.result.usage;
        if (e.result.status !== 'SUCCESS') failed = e.result.error || `Antigravity 没做完（${e.result.status}）`;
      }
    };
    const { code, err } = await talk(args({ slug: slugOf(this.bot.model, this.bot.effort), dir: { cwd: this.bot.workdir }, roots, conversation: this.conversation }), this.bot.workdir, input, onEvent, c => { this.child = c; });
    this.child = null;
    for (const u of used.size ? used.values() : total ? [total] : []) {
      const cached = u.cache_read_tokens || 0;
      this.usage.input += Math.max(0, (u.input_tokens || 0) - cached);
      this.usage.cacheRead += cached;
      this.usage.output += (u.output_tokens || 0) + (u.thinking_tokens || 0);
    }
    if (this.aborted || ((this.asked || cut) && !broken)) return;
    if (!failed && code !== 0) failed = err.trim().split('\n').slice(-3).join('\n') || `Antigravity 退出码 ${code}`;
    if (failed) this.push({ role: 'assistant', content: [], stopReason: 'error', errorMessage: failed, timestamp: Date.now() });
  }
}

/** 一步工具 → 界面上的名字和参数；经它转手的 Mass 工具显示成原来的名字 */
function toolOf(s) {
  const name = s.tool_name || s.tool_info?.name || 'step', a = s.tool_info?.parameters || {};
  if (name === 'call_mcp_tool') {
    let inner = a.Arguments ?? {};
    if (typeof inner === 'string') try { inner = JSON.parse(inner); } catch { inner = { text: inner }; }
    return { name: a.ToolName || name, args: inner };
  }
  if (name === 'run_command') return { name: 'shell', args: { command: a.CommandLine || a.Command || '' } };
  return { name: name.replace(/^mcp_+mass_+/, ''), args: a };
}

/** 打开 bot 的一段会话（接口和 pi.open 一样）。system 是拼好的系统提示 */
export async function open(bot, { mode = 'chat', sessionFile = null, system, hooks }) {
  if (!exePath) throw new Error('这台电脑还没装 Antigravity 命令行');
  if (!ready() && !(await refresh())) throw new Error('这台电脑的 Antigravity 还没登录');
  const s = new AgySession(bot, { mode, sessionFile, system, hooks });
  s.reg = await register(hooks ? massTools(hooks, mode, () => { s.asked = true; }) : new Map(), e => s.onHook(e));
  s.dir = prepare(s.reg);
  return s;
}

/** 一次不带工具的单问单答：在空文件夹里跑，什么工具都不许用 */
export async function ask(bot, { system, prompt }) {
  if (!ready()) throw new Error('这台电脑的 Antigravity 跑不了');
  const reg = await register(new Map(), e => (e?.toolCall ? { decision: 'deny', reason: '这次只要直接回答，不用工具' } : {}));
  const dir = prepare(reg);
  let text = '', failed = '';
  try {
    const { code, err } = await talk(args({ slug: slugOf(bot.model, bot.effort), dir: { cwd: dir }, roots: [dir] }), dir, `${system}\n\n---\n\n${prompt}`,
      e => { if (e.event === 'result' && e.result) { text = e.result.response || ''; if (e.result.status !== 'SUCCESS') failed = e.result.error || e.result.status; } }, () => {});
    if (failed || !text) throw new Error(failed || err.trim().split('\n').pop() || `Antigravity 没有回答（${code}）`);
    return text;
  } finally { reg.dispose(); sweep(dir); }
}
