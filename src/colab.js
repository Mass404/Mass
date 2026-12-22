// Colab：把重活（出图、训练）交给谷歌的云端机器跑（12-22 用户：「把colab也接入mass，以后走mass使用」）。
// 别的程序派活：往收件夹丢一个 <编号>.json，等 <编号>.rc 出现；过程写在 <编号>.log。收件夹默认是 本机目录/colab/req，可以再加项目自己的。
// 活 = { name, machine, files: [{from, to}], setup, run, get: [{from, to}], env, minutes }
//   files 传过去的（from 是文件或文件夹）；setup 装机命令，同一台机器只跑一次；run 要跑的 bash 命令，在 /content 里跑；
//   get 取回来的（from 是那边的路径，可以带 *；to 是这边的文件夹）；minutes 最多跑多久，默认 60。
// 规矩：没设每天的点数上限就不开机；到了上限全关；没活 10 分钟关机；每种机器最多一台；重开 Mass 先把落下的机器关掉。
// 命令行的报错原文可能带连接地址和口令：只按类别说，原文不记。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./redact');

const PRE = 'mass-', IDLE = 10 * 60e3, MAX_MIN = 12 * 60, TRY = 2;
const MACHINES = {
  highmem: { name: '大内存处理器机', args: ['--high-mem'], rate: 0.26 },   // 出图用这个
  cpu: { name: '处理器机', args: [], rate: 0.1 },
  t4: { name: 'T4 显卡机', args: ['--gpu', 'T4'], rate: 1.32 },
  l4: { name: 'L4 显卡机', args: ['--gpu', 'L4'], rate: 0 },   // 价钱没量过，开机后照实际的算
  a100: { name: 'A100 显卡机', args: ['--gpu', 'A100'], rate: 0 },
};
const SECRET = /(^|[\\/])(\.env(\.[^\\/]*)?|(api_?)?keys?\.json|secrets?\.json|credentials?(\.json)?|token\.json|id_(rsa|ed25519)[^\\/]*|\.git|\.ssh)([\\/]|$)/i;

const WHY = [
  [/invalid_grant|reauth|not (logged|authenticated)|credentials|401/i, '要重新登录 Colab'],
  [/insufficient|quota|compute unit|TooManyAssignments|412|429/i, '点数不够，或者那种机器现在没有'],
  [/timed? ?out|proxy|connection|resolve|getaddrinfo|ssl/i, '连不上谷歌，看看代理开着没有'],
];
const why = err => (WHY.find(([re]) => re.test(err || '')) || [0, 'Colab 命令行报错（原文可能带口令，没记）'])[1];
/** 那边程序自己打的字能进日志，但连接地址和口令要去掉 */
const clean = s => redact(String(s)).replace(/https?:\/\/[^\s'"]*(?:colab|googleusercontent|token=)[^\s'"]*/gi, '（地址略）').replace(/ya29\.[\w.-]+/g, '***').replace(/(token["'=: ]+)[\w.~-]{16,}/gi, '$1***');
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const day = (ms, offset) => new Date(ms + offset * 1000).toISOString().slice(0, 10);

function hashFile(f) {
  return new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
}
/** 清单摊平成一个个文件：文件夹里的都算上 */
function flatten(files) {
  const out = [];
  const go = (from, to) => {
    if (SECRET.test(from)) throw new Error(`这个文件像是口令或密钥，不往外传：${path.basename(from)}`);
    const st = fs.statSync(from);
    if (st.isDirectory()) for (const n of fs.readdirSync(from)) go(path.join(from, n), `${to.replace(/\/$/, '')}/${n}`);
    else out.push({ from, to, size: st.size, mtime: st.mtimeMs });
  };
  for (const f of files || []) {
    if (!f?.from || !/^\/content\//.test(f.to || '') || /(^|\/)\.\.(\/|$)/.test(f.to)) throw new Error('files 每条要写 from（这边的路径）和 to（/content/ 开头）');
    if (!fs.existsSync(f.from)) throw new Error(`找不到要传的：${f.from}`);
    go(path.resolve(f.from), f.to);
  }
  return out;
}
function check(job) {
  if (!job || typeof job.run !== 'string' || !job.run.trim()) throw new Error('没写 run（要跑的命令）');
  if (!MACHINES[job.machine || 'highmem']) throw new Error(`machine 只有：${Object.keys(MACHINES).join('、')}`);
  for (const g of job.get || []) if (!/^\/content\//.test(g?.from || '') || !path.isAbsolute(g?.to || '')) throw new Error('get 每条要写 from（/content/ 开头）和 to（这边的文件夹，写全路径）');
  const m = job.minutes === undefined ? 60 : Number(job.minutes);
  if (!(m > 0 && m <= MAX_MIN)) throw new Error(`minutes 要在 1 到 ${MAX_MIN} 之间`);
  return { ...job, machine: job.machine || 'highmem', minutes: m };
}
/**
 * 在那边跑一条命令：放到后台自己跑，输出写进文件，这边每次连上去看最多 40 秒，没完再连。
 * 12-22 真机器上试出来的：官方命令行有时收不到「跑完了」的回信，会一直等下去；这样断了也只是再连一次，活不受影响。
 * 每段输出后面跟一行 MASS-AT 读到第几个字节，下次从那里接着读；完了打 MASS-RC 退出码，没完打 MASS-MORE。
 */
const shell = (cmd, env, id, at) => `import subprocess as s,os,time
d='/content/_mass_run/${id}'
if not os.path.isdir(d):
    os.makedirs(d); open(d+'/c.sh','w').write(${JSON.stringify(cmd)})
    s.Popen(['bash','-c','bash "$0/c.sh" > "$0/log" 2>&1; echo $? > "$0/rc.tmp"; mv "$0/rc.tmp" "$0/rc"',d],cwd='/content',env=dict(os.environ,**${JSON.stringify(env || {})}),stdin=s.DEVNULL,start_new_session=True)
n=${at}; end=time.time()+40; rc=None; k=0
while True:
    if os.path.exists(d+'/rc'): rc=open(d+'/rc').read().strip()
    b=b''
    if os.path.exists(d+'/log'):
        with open(d+'/log','rb') as f: f.seek(n); b=f.read(65536)
    if rc is None and len(b)<65536: b=b[:b.rfind(b'\\n')+1]
    if b: n+=len(b); print(b.decode('utf8','replace')+'\\nMASS-AT',n,flush=True); continue
    if rc is not None: print('\\nMASS-RC',rc,flush=True); break
    if time.time()>end: print('\\nMASS-MORE',flush=True); break
    k+=1; time.sleep(1)
    if k%10==0: print('\\nMASS-AT',n,flush=True)
`;

/** cli(args, { stdin, onOut, kill }) → { code, out, err }；xfer('up'|'down', 会话, 清单) → { ok, text }；config() → { on, cap, inboxes } */
function make({ dir, cli, xfer, config, notify = () => {}, now = () => Date.now(), offset = () => 28800, idle = IDLE, quiet = 100e3, pause = 5000 }) {
  const main = path.join(dir, 'req'), stateFile = path.join(dir, 'state.json');
  let st = { machines: {}, spend: {}, history: [], tries: {} }, ready = false, trouble = '', balance = null, rate = 0, lastUse = 0, lastTry = -Infinity, lastMeter = 0, ticking = null, closing = false, others = 0, lost = false;
  const running = {};   // 机器种类 → { id, box, kill }
  try { st = { ...st, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* 第一次用 */ }
  const save = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile + '.tmp', JSON.stringify(st)); fs.renameSync(stateFile + '.tmp', stateFile); };
  const today = () => day(now(), offset());
  const spent = () => Math.round((st.spend[today()] || 0) * 1000) / 1000;
  const boxes = () => [...new Set([main, ...(config().inboxes || [])])];
  const put = (f, v) => { fs.writeFileSync(f + '.tmp', typeof v === 'string' ? v : JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
  const log = (box, id, s) => fs.appendFileSync(path.join(box, `${id}.log`), clean(s));

  /** 收件夹里等着的，先来的在前 */
  function queue() {
    const all = [];
    for (const box of boxes()) {
      let names = [];
      try { names = fs.readdirSync(box); } catch { continue; }
      for (const n of names) if (n.endsWith('.json') && n !== 'alive.json') { const f = path.join(box, n); try { all.push({ id: n.slice(0, -5), box, f, at: fs.statSync(f).mtimeMs }); } catch { /* 刚被拿走 */ } }
    }
    return all.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).filter(q => !Object.values(running).some(r => r.id === q.id && r.box === q.box));
  }
  function finish(q, rc, text, extra = {}) {
    put(path.join(q.box, `${q.id}.rc`), { rc, why: clean(text || ''), ...extra });
    fs.rmSync(q.f, { force: true }); fs.rmSync(path.join(q.box, `${q.id}.cancel`), { force: true });
    delete st.tries[q.f];
    st.history = [{ id: q.id, name: extra.name || q.id, machine: extra.machine || '', rc, why: clean(text || ''), at: new Date(now()).toISOString(), seconds: extra.seconds || 0, points: extra.points || 0 }, ...st.history].slice(0, 30);
    save(); notify();
  }

  /** 走表：按开着的机器每小时多少点往今天的账上记。余额是谷歌那边的数，会晚到，只拿来给人看 */
  function meter() {
    const t = now(), h = Math.max(0, t - lastMeter) / 36e5;   // 电脑睡着时那边照样扣点，不能少算
    if (lastMeter) for (const m of Object.values(st.machines)) { const p = m.rate * h; st.spend[today()] = (st.spend[today()] || 0) + p; m.points = (m.points || 0) + p; }
    lastMeter = t;
    for (const d of Object.keys(st.spend).sort().slice(0, -60)) delete st.spend[d];
  }
  async function usage() {
    const r = await cli(['usage']);
    const b = /balance: ([\d.]+)/i.exec(r.out), v = /rate: ([\d.]+)/i.exec(r.out);
    if (r.code || !b) { trouble = why(r.err); return false; }
    balance = Number(b[1]); rate = v ? Number(v[1]) : 0; lastUse = now(); trouble = '';
    notify();
    return true;
  }
  async function listed() {
    const r = await cli(['sessions']);
    if (r.code) { trouble = why(r.err); return null; }
    return [...r.out.matchAll(/^\[([^\]]+)\] (\S+) \|/gm)].filter(m => m[1] !== 'colab').map(m => ({ name: m[1], end: m[2] }));
  }
  async function stop(kind) {
    const m = st.machines[kind];
    if (!m) return true;
    const r = await cli(['stop', '-s', m.name]);
    if (r.code && !/not found/i.test(r.err)) { m.stuck = true; trouble = `有一台没关掉：${why(r.err)}`; save(); return false; }   // 留在账上，下一轮再关
    meter(); delete st.machines[kind]; save(); notify();
    return true;
  }
  /** 刚打开 Mass：上次落下的 mass- 机器都关掉（传过什么、装过什么已经说不准了）；不是 Mass 开的只数出来 */
  async function recover() {
    const live = await listed();
    if (!live) return false;
    for (const s of live.filter(s => s.name.startsWith(PRE))) { const r = await cli(['stop', '-s', s.name]); if (r.code && !/not found/i.test(r.err)) { trouble = `上次落下的机器没关掉：${why(r.err)}`; return false; } }
    others = live.filter(s => !s.name.startsWith(PRE)).length;
    st.machines = {}; save(); await usage();
    return true;
  }

  async function open(kind) {
    if (st.machines[kind]) return st.machines[kind];
    const name = PRE + kind, before = rate;
    // 先记账再开：开到一半 Mass 没了，重开时也知道要关
    st.machines[kind] = { name, kind, rate: MACHINES[kind].rate, at: now(), idleAt: now(), have: {}, setups: [], points: 0 }; save(); notify();
    const r = await cli(['new', '-s', name, ...MACHINES[kind].args]);
    if (r.code || !/READY/.test(r.out)) { const w = why(r.err); await stop(kind); throw Object.assign(new Error(`没开成${MACHINES[kind].name}：${w}`), { again: true }); }
    if (await usage()) st.machines[kind].rate = Math.max(rate - (Object.keys(st.machines).length > 1 ? before : 0), 0) || MACHINES[kind].rate;
    save();
    return st.machines[kind];
  }

  async function one(q, job) {
    const kind = job.machine, t0 = now(), me = { id: q.id, box: q.box, name: job.name || q.id, at: t0, step: '开机', kill: [] };
    running[kind] = me; notify();
    const step = s => { me.step = s; log(q.box, q.id, `[Mass] ${s}\n`); notify(); };
    const gone = () => { if (me.end) throw new Error(me.end); };
    const run = async (cmd, env) => {
      const id = hash(`${q.id}|${t0}|${cmd}`);
      let at = 0, miss = 0;
      for (;;) {
        let buf = '', rc = null, more = false, last = Date.now(), done;
        const kill = [], seen = new Promise(r => { done = r; });
        me.kill.push(() => kill.forEach(k => k()));
        const watch = setInterval(() => { if (Date.now() - last > quiet) kill.forEach(k => k()); }, Math.min(quiet / 4, 5000));
        const eat = d => {
          last = Date.now(); buf += d.replace(/\r\n/g, '\n');
          for (let m; (m = /\n?MASS-(AT|RC|MORE)(?: (-?\d+))?\n/.exec(buf));) {   // 只有后面跟着记号的才算收到，断在半截的下次重读
            if (m.index) log(q.box, q.id, buf.slice(0, m.index).replace(/\n?$/, '\n'));
            buf = buf.slice(m.index + m[0].length);
            if (m[1] === 'AT') { at = Number(m[2]); miss = 0; } else { if (m[1] === 'RC') rc = Number(m[2]); else more = true; done(); }
          }
        };
        const call = cli(['exec', '-s', PRE + kind, '--timeout', '0'], { stdin: shell(cmd, env, id, at), kill, onOut: eat }).then(r => { eat('\n'); return r; });
        const r = await Promise.race([call, seen.then(() => ({ code: 0, out: '', err: '' }))]);
        clearInterval(watch); me.kill.pop();
        if (rc !== null || more) setTimeout(() => kill.forEach(k => k()), 5000).unref?.();   // 该收的都收到了，不等它自己退
        gone();
        if (rc !== null) return rc;
        if (more) { miss = 0; continue; }
        if (++miss >= 4 || /appears to be lost|not found/i.test(r.out + r.err)) throw Object.assign(new Error(`和机器断开了：${why(r.err)}`), { broken: true });
        log(q.box, q.id, '[Mass] 断了一下，重新连\n');
        await new Promise(res => setTimeout(res, pause)); gone();
      }
    };
    const p0 = st.machines[kind]?.points || 0;
    let rc = 1, text = '', broken = false;
    const timer = setTimeout(() => { me.end = `跑了 ${job.minutes} 分钟还没完，停了`; me.kill.forEach(k => k()); }, job.minutes * 60e3);
    me.stop = w => { me.end = w; me.kill.forEach(k => k()); };
    try {
      st.tries[q.f] = (st.tries[q.f] || 0) + 1; save();
      const files = flatten(job.files);
      step(st.machines[kind] ? '机器开着，接着用' : `开${MACHINES[kind].name}`);
      const m = await open(kind); gone();
      const send = [];
      for (const f of files) { const h = await hashFile(f.from); if (m.have[f.to] !== h) send.push({ from: f.from, to: f.to, h, size: f.size }); }
      if (send.length) {
        step(`传 ${send.length} 个文件，${(send.reduce((a, f) => a + f.size, 0) / 1e6).toFixed(1)} MB${files.length > send.length ? `；${files.length - send.length} 个传过了` : ''}`);
        const r = await xfer('up', PRE + kind, send.map(({ from, to }) => ({ from, to })), { kill: me.kill }); gone();
        if (!r.ok) throw Object.assign(new Error(`没传上去：${clean(r.text)}`), { broken: true });
        for (const f of send) m.have[f.to] = f.h;
        save();
      } else if (files.length) step('文件都传过了');
      if (job.setup && !m.setups.includes(hash(job.setup))) {
        step('装东西');
        const c = await run(job.setup, job.env);
        if (c) throw new Error(`装东西没成（${c}）`);
        m.setups.push(hash(job.setup)); save();
      }
      step('跑');
      // 跑的时候可能改了传过去的文件：这份活写过的，下次重传才保险。这里只认「传过去的」，改没改由派活的人保证（写结果请写到别处）
      rc = await run(job.run, job.env);
      text = rc ? `命令退出 ${rc}` : '';
      if ((job.get || []).length && (rc === 0 || job.getAlways)) {
        step('取结果');
        const r = await xfer('down', PRE + kind, job.get.map(({ from, to }) => ({ from, to })), { kill: me.kill }); gone();
        if (!r.ok) { rc = rc || 1; text = `没取回来：${clean(r.text)}`; }
      }
    } catch (e) { rc = me.end === '取消了' ? 130 : me.end ? 124 : 75; text = me.end || e.message; broken = !!(e.broken || me.end); if (e.again) broken = false; }
    clearTimeout(timer); meter();
    if (closing) return;   // Mass 在退出：活留在收件夹里，重开后再跑一次
    const m = st.machines[kind], points = Math.round(((m?.points || 0) - p0) * 1000) / 1000;
    if (m) m.idleAt = now();
    if (broken) await stop(kind);   // 停在半路的机器里有什么说不准，关掉，下一份活重开
    log(q.box, q.id, `[Mass] ${rc ? `没成：${text}` : '做完'}，${Math.round((now() - t0) / 1000)} 秒，${points} 点\n`);
    finish(q, rc, text, { name: me.name, machine: kind, seconds: Math.round((now() - t0) / 1000), points });
    delete running[kind]; notify();
  }

  const blocked = () => { const c = config(); return !c.on ? '没开' : !(c.cap > 0) ? '还没设每天最多花多少点' : spent() >= c.cap ? `今天花了 ${spent()} 点，到上限了` : trouble; };
  function beat() {
    const q = queue().length;
    for (const box of boxes()) try { fs.mkdirSync(box, { recursive: true }); put(path.join(box, 'alive.json'), { t: now() / 1000, ready: ready && !blocked(), why: blocked() || '', queue: q, running: Object.values(running).map(r => r.id), machines: Object.keys(MACHINES), xfer: 'files/get' }); } catch { /* 那个目录写不了 */ }
  }

  async function step() {
    const c = config();
    if (!c.on || closing) { if (Object.keys(st.machines).length) for (const k of Object.keys(st.machines)) if (!running[k]) await stop(k); beat(); return; }
    if (!ready || trouble) {   // 连不上、没登录：一分钟试一次，好了自己接着干
      if (now() - lastTry < 60e3) { meter(); beat(); return; }
      lastTry = now();
      if (!(ready ? await usage() : (ready = await recover()))) { beat(); return; }
    }
    meter();
    if (Object.keys(st.machines).length && now() - lastUse > 60e3) { await usage(); save(); }
    if (c.cap > 0 && spent() >= c.cap && Object.keys(st.machines).length) {
      for (const r of Object.values(running)) r.stop?.(`今天的点数到上限 ${c.cap} 了，停了`);
      if (lost !== today()) { lost = today(); notify('cap', `Colab 今天花了 ${spent()} 点，到上限 ${c.cap} 了，机器都关了。要接着跑就去工具房改上限。`); }
    }
    for (const q of queue()) {
      if (fs.existsSync(path.join(q.box, `${q.id}.cancel`))) { finish(q, 130, '取消了'); continue; }
      let job;
      try { job = check(JSON.parse(fs.readFileSync(q.f, 'utf8'))); } catch (e) { finish(q, 64, e instanceof SyntaxError ? '活的 json 写错了' : e.message); continue; }
      if (running[job.machine] || blocked()) continue;
      if ((st.tries[q.f] || 0) >= TRY) { finish(q, 75, '两次都被打断，没再试', { name: job.name, machine: job.machine }); continue; }
      one(q, job).catch(e => { delete running[job.machine]; finish(q, 75, e.message); });
    }
    for (const r of Object.values(running)) if (fs.existsSync(path.join(r.box, `${r.id}.cancel`))) r.stop?.('取消了');
    for (const [k, m] of Object.entries(st.machines)) if (!running[k] && (m.stuck || now() - m.idleAt >= idle || (c.cap > 0 && spent() >= c.cap))) await stop(k);
    // 三天前的记录清掉
    for (const box of boxes()) for (const n of (() => { try { return fs.readdirSync(box); } catch { return []; } })()) if (/\.(rc|log)$/.test(n)) { const f = path.join(box, n); try { if (now() - fs.statSync(f).mtimeMs > 3 * 864e5) fs.rmSync(f); } catch { /* 没了 */ } }
    beat();
  }
  const tick = () => (ticking ||= step().catch(e => { trouble = clean(e.message); }).finally(() => { ticking = null; }));

  return {
    tick,
    /** 派一份活，返回编号和要等的文件 */
    send(job) {
      check(job); flatten(job.files);
      const id = `${now()}_${crypto.randomBytes(3).toString('hex')}`;
      fs.mkdirSync(main, { recursive: true }); put(path.join(main, `${id}.json`), job); notify();
      return { id, rc: path.join(main, `${id}.rc`), log: path.join(main, `${id}.log`), waiting: blocked() };
    },
    result(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('编号不对');
      for (const box of boxes()) {
        const f = path.join(box, id), tail = () => { try { return fs.readFileSync(f + '.log', 'utf8').slice(-4000); } catch { return ''; } };
        if (fs.existsSync(f + '.rc')) return { id, status: 'done', ...JSON.parse(fs.readFileSync(f + '.rc', 'utf8')), log: tail() };
        const r = Object.values(running).find(r => r.id === id && r.box === box);
        if (r) return { id, status: 'running', step: r.step, log: tail() };
        if (fs.existsSync(f + '.json')) return { id, status: 'queued', why: blocked() || '前面还有活' };
      }
      throw new Error(`没有这份活：${id}`);
    },
    cancel(id) { const q = [...queue(), ...Object.values(running)].find(x => x.id === id); if (!q) throw new Error(`没有在排或在跑的：${id}`); fs.writeFileSync(path.join(q.box, `${id}.cancel`), ''); },
    view: () => ({ on: !!config().on, cap: config().cap || 0, spent: spent(), balance, others, trouble: blocked(), machines: Object.values(st.machines).map(m => ({ kind: m.kind, name: MACHINES[m.kind].name, rate: m.rate, at: m.at, points: m.points || 0, step: running[m.kind]?.step || '', job: running[m.kind]?.name || '', idleAt: running[m.kind] ? 0 : m.idleAt })), queue: queue().length, history: st.history.slice(0, 10) }),
    /** 一键全关：在跑的停下，机器都关；all 连不是 Mass 开的一起关 */
    async stopAll({ all = false, why: w = '你关掉了' } = {}) {
      for (const r of Object.values(running)) r.stop?.(w);
      for (let i = 0; i < 100 && Object.keys(running).length; i++) await new Promise(r => setTimeout(r, 50));
      for (const k of Object.keys(st.machines)) await stop(k);
      if (all) { const r = await cli(['stop', '--all']); if (r.code) throw new Error(why(r.err)); others = 0; }
      if (Object.keys(st.machines).length) throw new Error(trouble);
    },
    /** 退出 Mass 时：返回还开着的机器名，主进程另起一个不跟着退的进程去关 */
    leaving() { closing = true; for (const r of Object.values(running)) r.kill.forEach(k => k()); return Object.values(st.machines).map(m => m.name); },
  };
}
module.exports = { make, MACHINES, clean, why, flatten, check };
