// 接着以前那件活的会话做（task_send 的 resume）：同一个 bot、同一台电脑、同一个模型，在原来那段会话后面接着说。
// 做的时候原来的模型断了、额度用完，又配了候补：由候补接（main.js 的 castFor / execRun），前面的话交代给它，结果里写明。
// 新的一次还是一条新的运行记录，和原来那次共用一个会话文件；skip = 开始之前已有多少条消息，步骤、结果、收尾都只看自己那一截。
// 接不上就说清为什么，绝不悄悄新开一段。不碰 electron，测试直接 require。
const fs = require('fs');
const path = require('path');
const { short } = require('./standin');

const same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const AGAIN = '要做就不带 resume 重新派，把前面的情况写进任务';

/** 那次还没完：该怎么办。id 是派活的人手上的编号 */
function openText(status, id, needsUser) {
  if (status === 'ask') return needsUser ? `那件活（${id}）停在一步上等用户点头，用户在 Mass 里点了它会自己接着做` : `那件活（${id}）停下来在等回答，用 task_reply 答它，它就接着做`;
  if (status === 'remote') return `那件活（${id}）派到另一台的部分还没交回，交回了它会自己接着做，等它做完再派`;
  if (status === 'waiting' || status === 'queued') return `那件活（${id}）还排着没开，用 task_reply 补一句，开的时候一起带上`;
  return `那件活（${id}）还在做，用 task_reply 补一句就行，在它下一步之前送到`;
}
const OPEN = new Set(['running', 'waiting', 'ask', 'remote']);
/** 正占着这段会话的那次运行（except 除外） */
const holder = (runs, run, except = '') => runs.find(r => r.id !== except && OPEN.has(r.status) && (r.id === run.id || same(r.sessionFile, run.sessionFile))) || null;

/** 会话文件开头记的工作文件夹 */
function cwdOf(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').split('\n', 1)[0]).cwd || ''; } catch { return ''; }
}

/**
 * 接哪一次：能接返回要写进新运行记录的 { resumes, sessionFile, skip, model, jobsGot }，不能接就 throw 原因。
 * bot 是带上项目的那份（workdir 是对的）；runs 是它在这台的全部运行；models 这台现在能跑的；readMessages 引擎读会话的；owes 还欠着另一台的结果
 */
function take({ bot, run, id = run.id, runs, models, project = '', readMessages, owes = false }) {
  const busy = holder(runs, run);
  if (busy || owes) throw new Error(openText(busy?.status || 'remote', busy && busy.id !== run.id ? busy.job || busy.id : id, !!busy?.access));
  if (run.work && project && run.work.project !== project) throw new Error(`那次是另一个项目的活，换了项目接不上。${AGAIN}`);
  if (!run.sessionFile || !fs.existsSync(run.sessionFile)) throw new Error(`那次的会话记录没有了（放 7 天会清掉），接不上。${AGAIN}`);
  const messages = readMessages(run.sessionFile);
  if (!messages.some(m => m.role === 'assistant' && !m.errorMessage && (m.content || []).length)) throw new Error(`那次还没开口就断了，没有能接的对话。${AGAIN}`);
  const was = run.model || run.usage?.model || '';
  if (![bot.model, bot.fallback].filter(Boolean).includes(was)) throw new Error(`「${bot.name}」那次用的是 ${short(was) || '不知道哪个模型'}，现在换成 ${short(bot.model)} 了，接不上。${AGAIN}`);
  if (!models.includes(was)) throw new Error(`「${bot.name}」那次用的是 ${short(was)}，这台电脑现在跑不了它，接不上`);
  // Claude Code 的会话按工作文件夹存，换了文件夹就找不到
  const cwd = /^claude\//.test(was) && cwdOf(run.sessionFile);
  if (cwd && !same(cwd, bot.workdir)) throw new Error(`那次在 ${cwd} 里做，现在的工作文件夹是 ${bot.workdir}，接不上。${AGAIN}`);
  return { resumes: id, sessionFile: run.sessionFile, skip: messages.length, model: was, ...(run.jobsGot?.length ? { jobsGot: [...run.jobsGot] } : {}) };
}

/** 这次运行自己的那一截消息：后面又有人接着做的，到那一次开始为止 */
function own(messages, run, runs = []) {
  const from = run.skip || 0, next = runs.filter(r => r.id !== run.id && r.skip > from && same(r.sessionFile, run.sessionFile)).map(r => r.skip);
  return from || next.length ? messages.slice(from, next.length ? Math.min(...next) : undefined) : messages;
}

module.exports = { take, own, holder, openText };
