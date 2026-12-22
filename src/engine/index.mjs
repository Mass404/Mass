// 引擎分发：bot 的模型是 codex/… 的跑在 Codex 上，claude/… 的跑在 Claude Code 上，别的跑在内嵌的 pi 上。
// 几个引擎接口一样，主进程不用分。
import * as pi from './pi.mjs';
import * as codex from './codex.mjs';
import * as claude from './claude.mjs';
import * as quota from './quota.mjs';

const engineOf = model => (String(model || '').startsWith('codex/') ? 'codex' : String(model || '').startsWith('claude/') ? 'claude' : 'pi');
const fileEngine = file => { const m = /_(codex|claude)_[0-9a-f]+\.jsonl$/.exec(String(file || '')); return m ? m[1] : 'pi'; };

export async function init(opts) {
  codex.setExe(opts.codexExe);
  claude.setExe(claude.find());
  claude.checkAuth().catch(() => {}).then(() => claude.rescan()).catch(() => {});
  return pi.init(opts);
}

export const setKey = pi.setKey;
export const refreshModels = pi.refreshModels;
export const canSee = model => engineOf(model) !== 'pi' || pi.canSee(model);
// 模型服务的列表很长，默认只列推荐的几个；Codex、Claude 的都列
export const firstModels = () => [...pi.firstModels(), ...codex.models(), ...(claude.exe() ? claude.models() : [])];
export const outsideModels = pi.outsideModels;
export const probeTools = pi.probeTools;
export const readMessages = pi.readMessages;   // 别的引擎的会话记录也照 pi 的格式写
export const setCodexExe = codex.setExe;
export const codexState = () => ({ exe: codex.exe(), loggedIn: codex.loggedIn(), ready: codex.ready(), models: codex.models() });
export const claudeState = () => ({ exe: claude.exe(), loggedIn: claude.loggedIn(), ready: claude.ready(), models: claude.models() });
export const rescanClaude = claude.rescan;
export const claudeVersion = claude.version;
export async function refreshClaude() { if (!claude.exe()) claude.setExe(claude.find()); await claude.rescan(); await claude.checkAuth(); return claudeState(); }

/** 这台电脑能查的几家额度各怎么查；没装、没登录、没 key 的不列 */
export const quotaAsks = ({ ocgoKey, cmdcodeKey, fetch }) => ({
  ...(codex.ready() ? { codex: () => quota.askCodex(codex.exe()) } : {}),
  ...(claude.ready() ? { claude: () => quota.askClaude(claude.exe()) } : {}),
  ...(ocgoKey ? { ocgo: () => quota.askOpenCode(ocgoKey, fetch) } : {}),
  ...(cmdcodeKey ? { cmdcode: () => quota.askCommandCode(cmdcodeKey, fetch) } : {}),
});

export const knownModels = () => [...pi.knownModels(), ...codex.models(), ...(claude.exe() ? claude.models() : [])];
// 各模型真实支持的思考强度档位
export const modelEfforts = () => ({ ...pi.modelEfforts(), ...codex.modelEfforts(), ...(claude.exe() ? claude.modelEfforts() : {}) });
export const runnableModels = () => [...pi.runnableModels(), ...(codex.ready() ? codex.models() : []), ...(claude.ready() ? claude.models() : [])];

export async function open(bot, opts) {
  const kind = engineOf(bot.model);
  // 换过引擎的 bot：上一段是另一个引擎的记录，接不上，开新的
  if (opts.sessionFile && fileEngine(opts.sessionFile) !== kind) opts = { ...opts, sessionFile: null, fresh: true };
  if (kind === 'pi') return pi.open(bot, opts);
  const shell = kind === 'codex' ? 'PowerShell' : 'Bash（Git Bash）';
  const machine = String(opts.machine || '').replace('命令在 bash 里跑', `命令在 ${shell} 里跑`);
  const system = pi.systemAppend(bot, opts.mode || 'chat', opts.task, opts.recent, opts.colleagues, machine, opts.pinned).join('\n\n');
  const o = { mode: opts.mode || 'chat', sessionFile: opts.sessionFile, system, hooks: opts.hooks };
  return kind === 'codex' ? codex.open(bot, o) : claude.open(bot, o);
}

export function ask(bot, opts) {
  const kind = engineOf(bot.model);
  return kind === 'codex' ? codex.ask(bot, opts) : kind === 'claude' ? claude.ask(bot, opts) : pi.ask(bot, opts);
}
