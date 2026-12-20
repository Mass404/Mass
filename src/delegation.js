// 找同事（ask_bot）和「停」：记着正在跑的运行、每次运行 / 每段聊天派出去还没交回的子活，停的时候整棵一起停。
// 不碰 electron，读写和真正开跑由主进程传进来，测试直接 require。
const crypto = require('crypto');
const { redact } = require('./redact');

const MAX_DEPTH = 2;   // 层数有限，免得互相转来转去

function make({ store, dataDir, active, needWorking = () => {}, needPost = () => {}, needRun, execRun, workRef, logWork, firstLineOf, usageLine, dispatchRemote }) {
  const place = require('./place');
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

  /** 会话开好了就跑这一句；开的过程中已经被停了就不跑 */
  async function prompt(entry, session, text) {
    live.set(entry.run.id, session);
    if (entry.stopped) return;
    await session.prompt(text);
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
    const target = store.list(dataDir()).find(b => b.name === String(name).trim());
    if (!target) throw new Error(`没有叫「${name}」的同事`);
    if (target.id === from.id) throw new Error('不能找自己');
    needWorking(target);
    needPost(target, (workId ? workRef(workId) : by.run?.work)?.project);
    // 绑在别台的：不在这里跑，写进队列就返回，不等
    if (dispatchRemote && !place.of(dataDir(), target.id).here) return dispatchRemote({ target, task, from, depth, by, work: () => (workId ? workRef(workId) : by.run?.work) });
    place.needDispatchable(dataDir(), target);   // 在建运行、往事里记派活之前
    needRun(target);
    if (active.has(target.id)) throw new Error(`「${target.name}」正在忙别的，过会儿再找或者自己做`);
    const root = by.run?.job || by.run?.jobRoot;   // 另一台派来的活里再找的同事：问不了用户，和那张单一样处理
    const run = { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), from: from.name, depth: depth + 1, parent: by.run ? { bot: from.id, run: by.run.id } : null, ...(root ? { jobRoot: root } : {}), scheduleId: null, title: `来自${from.name}：${redact(task).split('\n')[0].slice(0, 30)}`, startedAt: new Date().toISOString(), sessionFile: null, seen: true };
    const text = `同事「${from.name}」请你帮忙：\n\n${task}\n\n做完后把要交回的结果完整写在最后一条消息里，它会原样交给「${from.name}」。最后一条消息第一行先用一句话写结论，再写细节；只写对方用得上的，别铺开。`;
    // 挂在哪件事：明说了 work 就用它，否则沿用父活挂的
    const at = workId ? workRef(workId) : by.run?.work;
    if (at) { run.work = at; logWork(at, { who: from.name, kind: '派活', text: firstLineOf(task), ref: { run: run.id, bot: target.name } }, target.name); }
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

  return { running, live, owner, begin, end, prompt, stop, delegate };
}

module.exports = { make };
