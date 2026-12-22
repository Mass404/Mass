// Colab 命令行怎么跑：走代理、收输出、能掐。规矩和排队在 colab.js。
// 命令行是谷歌官方的 google-colab-cli（用户自己装、自己登录，口令在 Windows 凭据管理器里，Mass 不碰）。
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

/** exe() 命令行在哪；proxy() 代理地址，没有就空；script 传文件小程序的位置 */
function make({ exe, proxy, script }) {
  const env = async () => { const p = await proxy(); return { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ...(p ? { HTTPS_PROXY: p, HTTP_PROXY: p, https_proxy: p, http_proxy: p } : {}) }; };
  async function run(file, args, { stdin, onOut, kill, ms = 0 } = {}) {
    const e = await env();
    return new Promise(resolve => {
      let out = '', err = '', done = false, timer = null, child;
      const end = code => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err }); };
      // colab.exe 是个壳，真正干活的是它起的 python：要连着一起掐
      const stop = () => { if (done || !child?.pid) return end(1); if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); else child.kill('SIGKILL'); setTimeout(() => end(1), 3000).unref?.(); };
      try { child = spawn(file, args, { env: e, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (x) { err = x.code || ''; return end(1); }
      kill?.push(stop);
      if (ms) timer = setTimeout(() => { err += ' timed out'; stop(); }, ms);
      child.stdout.setEncoding('utf8').on('data', d => { out = (out + d).slice(-200000); onOut?.(d); });
      child.stderr.setEncoding('utf8').on('data', d => { err = (err + d).slice(-20000); });
      child.on('error', x => { err += ' ' + (x.code || ''); end(1); });
      child.on('close', c => end(c ?? 1));
      child.stdin.on('error', () => {}); child.stdin.end(stdin || '');
    });
  }
  const py = () => path.join(path.dirname(exe()), process.platform === 'win32' ? 'python.exe' : 'python');
  return {
    // exec 走自己的小程序，不用官方的：它会丢回信（见 colab-xfer.py 的 once）
    cli: (args, o = {}) => (args[0] === 'exec' ? run(py(), ['-X', 'utf8', script, 'exec', args[2]], o) : run(exe(), args, { ms: 180e3, ...o })),
    async xfer(way, session, items, { kill } = {}) {
      const list = path.join(path.dirname(script), `list-${process.pid}-${Date.now()}.json`);
      fs.writeFileSync(list, JSON.stringify(items));
      try {
        const r = await run(py(), ['-X', 'utf8', script, way, session, list], { kill, ms: 2 * 36e5 });
        const last = r.out.trim().split(/\r?\n/).pop() || '';
        return { ok: r.code === 0 && /^OK /.test(last), text: /^(OK|ERR) /.test(last) ? last.replace(/^ERR /, '') : '传文件的程序没跑起来' };
      } finally { fs.rmSync(list, { force: true }); }
    },
    /** Mass 退出时用：另起一个不跟着退的进程去关机器 */
    async stopLater(names) {
      const e = await env();
      for (const n of names) try { spawn(exe(), ['stop', '-s', n], { env: e, detached: true, windowsHide: true, stdio: 'ignore' }).unref(); } catch { /* 重开 Mass 时还会再关一次 */ }
    },
  };
}
module.exports = { make };
