// 引擎分发：bot 的模型是 codex/… 的跑在 Codex 上，别的跑在内嵌的 pi 上。两边接口一样，主进程不用分。
import * as pi from './pi.mjs';
import * as codex from './codex.mjs';

const isCodex = model => String(model || '').startsWith('codex/');
const codexFile = file => /_codex_[0-9a-f]+\.jsonl$/.test(String(file || ''));

export async function init(opts) {
  codex.setExe(opts.codexExe);
  return pi.init(opts);
}

export const setKey = pi.setKey;
export const probeTools = pi.probeTools;
export const readMessages = pi.readMessages;   // Codex 的会话记录也照 pi 的格式写
export const setCodexExe = codex.setExe;
export const codexState = () => ({ exe: codex.exe(), loggedIn: codex.loggedIn(), ready: codex.ready(), models: codex.models() });

export const knownModels = () => [...pi.knownModels(), ...codex.models()];
export const runnableModels = () => [...pi.runnableModels(), ...(codex.ready() ? codex.models() : [])];

export async function open(bot, opts) {
  // 换过引擎的 bot：上一段是另一个引擎的记录，接不上，开新的
  if (opts.sessionFile && codexFile(opts.sessionFile) !== isCodex(bot.model)) opts = { ...opts, sessionFile: null, fresh: true };
  if (!isCodex(bot.model)) return pi.open(bot, opts);
  const machine = String(opts.machine || '').replace('命令在 bash 里跑', '命令在 PowerShell 里跑');
  const system = pi.systemAppend(bot, opts.mode || 'chat', opts.task, opts.recent, opts.colleagues, machine, opts.pinned).join('\n\n');
  return codex.open(bot, { mode: opts.mode || 'chat', sessionFile: opts.sessionFile, system, hooks: opts.hooks });
}

export const ask = (bot, opts) => (isCodex(bot.model) ? codex.ask(bot, opts) : pi.ask(bot, opts));
