// 在后台跑官方的安装脚本（Claude Code、Antigravity），进度和结果写回「AI」页那一行。
// 以前是开一个 PowerShell 窗口让用户看（12-22 用户：点安装一直没反应）：从 Mass 里开的那个窗口一启动就退，命令没跑，也不报错。
const { spawn, execFile } = require('child_process');

/** 报错挑一句用户看得懂的 */
function why(text) {
  const t = String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
  if (/checksum|校验/i.test(t)) return '下载的文件校验不过，再点一次';
  if (/manifest|DNS|network|download|resolve|connect|timed? ?out|SSL|TLS|无法连接|未能解析|超时|基础连接/i.test(t)) return '下不下来，看看代理开了没，再点一次';
  if (/permission|denied|locked|拒绝访问|being used/i.test(t)) return '写不进去：它可能正开着，关掉再点一次';
  return '没装上：' + (t.split(/\r?\n/).map(l => l.trim()).find(l => l && !/^(\+|所在位置|At line)/.test(l)) || '没说原因').slice(0, 120);
}

/** run：测试时换掉真正跑的命令。changed：状态变了叫一声；found：装完找不找得到 */
function make({ url, found, changed, env = () => process.env, limit = 15 * 60e3, run = null }) {
  const job = { busy: false, step: '', error: null };
  async function install() {
    if (job.busy) return;
    const t0 = Date.now();
    Object.assign(job, { busy: true, step: '在装', error: null }); changed();
    const tick = setInterval(() => { job.step = `在装，${Math.round((Date.now() - t0) / 1000)} 秒`; changed(); }, 5000);
    try {
      const cmd = run || `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; irm ${url} | iex`;
      const r = await new Promise(resolve => {
        let out = '', late = false;
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: env() });
        const add = d => { out = (out + d).slice(-8000); };
        child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');   // 一个汉字断在两块里也不乱
        child.stdout.on('data', add); child.stderr.on('data', add);
        const timer = setTimeout(() => { late = true; execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); }, limit);
        child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: e.message, late }); });
        child.on('exit', code => { clearTimeout(timer); setTimeout(() => resolve({ code, out, late }), 200); });   // 它装完可能留个后台进程占着管道，不等 close
      });
      const ok = await found();
      if (r.late && !ok) throw new Error('装了一刻钟还没好，停掉了，再点一次');
      if (r.code !== 0 && !r.late) throw new Error(why(r.out));   // 更新没成也要说，哪怕旧的那份还在
      if (!ok) throw new Error('脚本跑完了，但没找到装好的程序');
    } catch (e) { job.error = e.message; }
    finally { clearInterval(tick); Object.assign(job, { busy: false, step: '' }); changed(); }
  }
  return { job, install };
}

module.exports = { make, why };
