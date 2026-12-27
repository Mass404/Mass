// 找同事（ask_bot）和「停」：记着正在跑的运行、每次运行 / 每段聊天派出去还没交回的子活，停的时候整棵一起停。
// 不碰 electron，读写和真正开跑由主进程传进来，测试直接 require。
const crypto = require('crypto');
const { redact } = require('./redact');

const MAX_DEPTH = 2;   // 层数有限，免得互相转来转去

function make({ store, dataDir, active, needWorking = () => {}, needPost = () => {}, needRun, execRun, workRef, logWork, firstLineOf, usageLine, dispatchRemote, offDuty = () => '', noteFor = () => ({}), whereTo = () => null }) {
  const place = require('./place'), interns = require('./interns');
  const running = new Map();  // 运行编号 → { bot, run, kids, stopped }，run 是 execRun 手里那份记录
  const live = new Map();     // 运行编号 → 正在跑的会话

  // 能派活的一方：一次运行（begin 返回的那条）或一段聊天（owner()）。kids 只记这一段派出去还没交回的，
  // run.children 是给界面看的全部历史，里面有早就结束的、用户后来自己接着跑的，不能按它停
  const owner = () => ({ kids: new Set(), stopped: false });
  function begin(bot, run) {
    const entry = { bot, run, ...owner() };
    running.set(run.id, entry);
    return entry;
  }
  function end(entry) {
    live.delete(entry.run.id);
    running.delete(entry.run.id);
  }

  // ---- 干活中途插话。没送到的一直记在 run.says 里：停在问题上、重启、换候补都不丢，下一句一起带上
  const sayText = s => `（插话 ${s.id}）${s.who}在你干活的时候补了一句。先看要不要改做法，再接着把原来的活做完，不用从头来：\n${s.text}`;
  const heardIn = (s, messages) => (messages || []).some(m => m.role === 'user' && JSON.stringify(m.content || '').includes(`插话 ${s.id}`));
  const keep = (entry, says) => { if (says.length) entry.run.says = says; else delete entry.run.says; };

  /** 会话开好了就跑这一句；开的过程中已经被停了就不跑 */
  async function prompt(entry, session, text) {
    live.set(entry.run.id, session);
    if (entry.stopped) return;
    let says = (entry.run.says || []).filter(s => !heardIn(s, session.messages)), next = [text, ...says.map(sayText)].join('\n\n');
    for (;;) {
      const sent = new Set(says.map(s => s.id));
      await session.prompt(next);
      says = (entry.run.says || []).filter(s => !sent.has(s.id) && !heardIn(s, session.messages));
      keep(entry, says);
      // 停了、问了用户、模型断了：留着，接上的时候再给
      if (!says.length || entry.stopped || entry.asked || session.messages.findLast?.(m => m.role === 'assistant')?.errorMessage) return;
      next = says.map(sayText).join('\n\n');   // 它收尾那一下才到的：接着再跑一句
    }
  }

  /** 给正在跑的一次运行补一句话，在它下一步之前送到 */
  async function say(runId, { id, text, who }) {
    const entry = running.get(runId), t = String(text || '').trim();
    if (!entry || entry.stopped) throw new Error('这件活没在跑');
    if (!t) throw new Error('话是空的');
    const s = { id: id || crypto.randomBytes(5).toString('hex'), text: t, who: who || '用户' };
    if ((entry.run.says || []).some(x => x.id === s.id)) return s;
    (entry.run.says ||= []).push(s);
    store.saveRun(entry.bot, entry.run);
    const session = live.get(runId);
    if (session?.isStreaming && session.steer && !entry.asked) await session.steer(sayText(s));
    return s;
  }

  /** 问了用户：排着的插话先撤下来，不然它问完还会接着跑 */
  function asking(entry) {
    entry.asked = true;
    live.get(entry.run.id)?.clearQueue?.();
  }

  /** 停 who（运行或聊天）和它派出去的所有子活，含嵌套。先同步全部标记，再去掐会话 */
  function stop(who, session = who.run && live.get(who.run.id)) {
    who.stopped = true;
    const waits = [...who.kids].map(id => running.get(id)).filter(Boolean).map(kid => stop(kid));
    if (session) waits.push(Promise.resolve().then(() => session.abort()));
    return Promise.all(waits);
  }

  // 找同事：在对方名下开一次活，等它做完，把最后一段话交回来
  async function delegate(from, name, task, depth, by, workId) {
    if (typeof task !== 'string' || !task.trim()) throw new Error('task 不能空');
    // 父活已被停（或已经收工）之后才到的调用不再派
    if (by.stopped || (by.run && running.get(by.run.id) !== by)) throw new Error('这次已经被停下了，不再派活');
    if (depth >= MAX_DEPTH) throw new Error('已经是转交来的活了，不能再往下转，自己做完');
    const target = require('./hands').find(store.list(dataDir()), name);
    if (!target) throw new Error(`没有叫「${name}」的同事`);
    if (target.id === from.id) throw new Error('不能找自己');
    needWorking(target);
    const free = interns.isIntern(target);   // 实习生：不挂在项目的事上，也不派到别台
    if (free) {
      const no = interns.refuseTask(task) || (!place.of(dataDir(), target.id).here ? `「${target.name}」是实习生，只在它自己那台电脑上派` : '') || offDuty(target);
      if (no) throw new Error(no);
    } else needPost(target, (workId ? workRef(workId) : by.run?.work)?.project);
    // 绑在别台的、分工挑在别台做的：不在这里跑，写进队列就返回，不等
    const goto = target.hand ? whereTo(target, workId ? workRef(workId) : by.run?.work) : null;
    if (dispatchRemote && !(goto || place.of(dataDir(), target.id)).here) return dispatchRemote({ target, goto, task, from, depth, by, work: () => (workId ? workRef(workId) : by.run?.work) });
    place.needDispatchable(dataDir(), target);   // 在建运行、往事里记派活之前
    needRun(target);
    if (active.has(target.id)) throw new Error(`「${target.name}」正在忙别的，过会儿再找或者自己做`);
    const root = by.run?.job || by.run?.jobRoot;   // 另一台派来的活里再找的同事：问不了用户，和那张单一样处理
    const run = { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), from: from.name, depth: depth + 1, parent: by.run ? { bot: from.id, run: by.run.id } : null, ...(root ? { jobRoot: root } : {}), scheduleId: null, title: `来自${from.name}：${redact(task).split('\n')[0].slice(0, 30)}`, startedAt: new Date().toISOString(), sessionFile: null, seen: true };
    // 挂在哪件事：明说了 work 就用它，否则沿用父活挂的
    const at = free ? null : workId ? workRef(workId) : by.run?.work, plan = at ? noteFor(at, target.name) : {};
    const text = `同事「${from.name}」请你帮忙：\n\n${task}${plan.note ? `\n\n${plan.note}` : ''}\n\n做完后把要交回的结果完整写在最后一条消息里，它会原样交给「${from.name}」。最后一条消息第一行先用一句话写结论，再写细节；只写对方用得上的，别铺开。`;
    if (at) { run.work = at; logWork(at, { who: from.name, kind: '派活', text: firstLineOf(task), ref: { run: run.id, bot: target.name, ...(plan.step ? { step: plan.step } : {}) } }, target.name); }
    // 父活记下子活：改的是 execRun 手里那份对象，不然它收尾时会把 children 覆盖掉
    if (by.run) { (by.run.children ||= []).push({ bot: target.id, run: run.id, name: target.name }); store.saveRun(by.bot, by.run); }
    by.kids.add(run.id);
    let done;
    try { done = await execRun(target, run, text, { fresh: true }); }   // execRun 一进去就同步 begin，停得到
    finally { by.kids.delete(run.id); }
    if (done.status === 'ask') return `「${target.name}」需要用户拍板，已放进收件箱：${done.question}`;
    if (done.status === 'failed') throw new Error(`「${target.name}」出错了：${done.text}`);
    return `「${target.name}」的回复：\n${done.text}${usageLine(done.usage)}`;
  }

  return { running, live, owner, begin, end, prompt, say, asking, stop, delegate };
}

module.exports = { make };
