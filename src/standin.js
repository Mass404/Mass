// 候补模型（12-22 用户定）：每个 bot 可以再配一个别家的模型，主模型用不了时顶上；下一件活先试主模型，好了自然换回来。
// 换的时机：跑不了、额度用完、服务商报错（引擎自己已经重试过）。活做错了、权限没批、被停下，换模型解决不了，不换。
const interns = require('./interns');
const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x.type === 'text').map(x => x.text).join('') : '');
const service = m => String(m || '').split('/')[0];
const short = m => String(m || '').split('/').slice(1).pop() || String(m || '');

/** 能不能拿它当候补；能就返回 ''，不能返回原因 */
function refuse(bot, fallback, { known, canSee } = {}) {
  if (!fallback) return '';
  if (known && !known.includes(fallback)) return `没有这个模型：${fallback}`;
  if (interns.isIntern(bot)) return '实习生不配候补：免费额度用完就下班，不拿付费的顶';
  if (interns.isFree(fallback)) return '免费档只给实习生用，不当候补';
  if (service(fallback) === service(bot.model)) return `候补和主模型是同一家的，会一起断，换别家的`;
  if (bot.post?.id === 'editorial-writer' && !/gemini/i.test(fallback)) return '文字都由 Gemini 写，写稿的候补也要选 Gemini';
  if (bot.post?.id === 'editorial-editor' && canSee && !canSee(fallback)) return `${short(fallback)} 看不了图，编辑要挑图、核对截图，换一个`;
  return '';
}

/** 换个模型去做：强度有同一档就留着，没有回到默认 */
const as = (bot, model, efforts = {}) => (model === bot.model ? bot : { ...bot, model, effort: (efforts[model] || []).includes(bot.effort) ? bot.effort : '' });

/** 开一件新活用哪个：{ bot, why }。why 非空 = 候补顶上的原因 */
function choose(bot, { runnable, efforts, spent = () => '' }) {
  const why = !runnable.includes(bot.model) ? '这台电脑跑不了' : spent(bot);
  if (why && bot.fallback && runnable.includes(bot.fallback)) return { bot: as(bot, bot.fallback, efforts), why };
  return { bot, why: '' };
}

/** 正用着的那个断了，还有谁能接 */
function next(bot, using, { runnable, efforts }) {
  const m = [bot.model, bot.fallback].find(x => x && service(x) !== service(using) && runnable.includes(x));
  return m ? as(bot, m, efforts) : null;
}

const calls = messages => messages.flatMap(m => (m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter(c => c.type === 'toolCall') : []));
// 往外发、收不回的：点网页、传包、推代码、发请求。只看网页不算
const OUT = /agent-browser[^\n]*\b(click|dblclick|fill|type|press|keyboard|upload|check|select|drag|eval)\b|\bplace\.mjs["']?\s+(fill|place|clear)|\bgit\b[^\n|&;]*\bpush\b|\bgh\s+(release|pr|issue)\b|\bnpm\s+(run\s+release|publish)\b|steamcmd|steampipe|\bcurl\b[^\n]*(-X\s*(POST|PUT|DELETE|PATCH)|--data|\s-d\s|\s-F\s)|Send-MailMessage/i;
const sending = messages => calls(messages).some(c => OUT.test(Object.values(c.arguments || {}).filter(v => typeof v === 'string').join('\n')));

/** 交给接手那个模型的话。prompt 是原来要做的事，一个字不删（交回的结果也在里面） */
function handover(messages, { from, why, prompt, file, again = false }) {   // again：接着以前那件的会话做，前面的活已经交回了，只当背景
  const did = calls(messages).map(c => `- ${c.name} ${JSON.stringify(c.arguments || {}).slice(0, 220)}`);
  const said = messages.filter(m => m.role === 'assistant').map(m => textOf(m.content).trim()).filter(Boolean);
  const first = textOf(messages.find(m => m.role === 'user')?.content || '').trim();
  if (!did.length && !said.length) return !first || first.includes(prompt.trim()) ? prompt : `${first}\n\n${prompt}`;
  return [
    `你来接手一件做到一半的活：原来用的模型 ${short(from)} 断了（${String(why).slice(0, 200)}）。${again ? '前面的活已经交回了，下面写着的只当背景；只做「这次要做的」那一段，做完交回。' : '要求和前面一样，做完再交回。'}`,
    '先看清现状再接着做：写到一半的文件、停在半路的网页先读一遍，做好的不要重做；发送、提交、付款、删除这类收不回的，先查上次有没有生效，查不清就问。',
    /^codex\//.test(from) ? '原来那个模型会画图，你不会：要出图的部分停下，写明在等 Codex，不要拿代码画的顶。' : '',
    first && first !== prompt.trim() ? `─── ${again ? '以前那件的要求（只当背景）' : '这件活的要求'} ───\n${first}` : '',
    `─── ${again ? '这次要做的' : first && first !== prompt.trim() ? '断之前最后收到的话' : '这件活的要求'} ───\n${prompt}`,
    did.length ? `─── 已经做过的步骤${did.length > 60 ? `（一共 ${did.length} 步，只列最后 60 步）` : ''} ───\n${did.slice(-60).join('\n')}` : '',
    said.length ? `─── 它最后说的 ───\n${said.slice(-3).join('\n\n').slice(-3000)}` : '',
    file ? `完整记录在 ${file}，上面不够再去翻。` : '',
  ].filter(Boolean).join('\n\n');
}

const askText = (from, to, why) => `${short(from)} 断在半路了（${String(why).split('\n')[0].slice(0, 160)}）。它刚在往外填或发东西，让候补 ${short(to)} 接着做吗？接之前会先查上次有没有生效。`;
const doneNote = (main, used, why) => `（${short(main)} 用不了：${String(why).split('\n')[0].slice(0, 120)}。这件是候补 ${short(used)} 做的）`;

module.exports = { service, short, refuse, as, choose, next, sending, handover, askText, doneNote };
