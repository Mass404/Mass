// 我们自己的插件（12-23 用户：全搬过来，都是底层设施）。不碰 electron。
//
// 代码：数据目录/plugins/<编号>/，plugin.json 写名字、版本、提供哪些工具；跟着数据仓库同步，两台一样。
// 装好的环境（Blender、Python 包、模型，几个 GB）：userData/plugins/<编号>/，每台各装各的，不同步。
//   代码文件夹里的 bin 是指到那里的目录链接，脚本照旧找自己旁边的 bin；同步的忽略清单里有它（sync.js IGNORE）。
// 命令：userData/plugins/cmd/<编号>.cmd，后面直接跟参数。bot、外部 agent、终端都用它。
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { why } = require('./installer');

const NAME = /^[a-z0-9-]{1,40}$/;
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const text = f => { try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim(); } catch { return ''; } };
const kindOf = p => { try { const s = fs.lstatSync(p); return s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : 'file'; } catch { return ''; } };
const put = (f, s) => { if (text(f) === s.trim() && fs.existsSync(f)) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };

/**
 * code()：代码的总文件夹；home()：这台装环境的总文件夹；changed()：状态变了叫一声
 * extra()：别处装好、插件也要用的工具和文件夹 { tools: { ffmpeg: 路径 }, notebook: 工作台文件夹 }
 */
function make({ code, home, changed = () => {}, extra = () => ({}), limit = 60 * 60e3 }) {
  const jobs = new Map();
  const dirOf = id => path.join(code(), id), homeOf = id => path.join(home(), id), cmdOf = id => path.join(home(), 'cmd', `${id}.cmd`);
  const ids = () => { try { return fs.readdirSync(code()).filter(n => NAME.test(n) && fs.existsSync(path.join(code(), n, 'plugin.json'))).sort(); } catch { return []; } };
  const entry = id => [`${id}.py`, 'run.ps1'].map(n => path.join(dirOf(id), n)).find(f => fs.existsSync(f)) || '';

  function one(id) {
    if (!NAME.test(id)) return null;
    const m = json(path.join(dirOf(id), 'plugin.json'));
    if (!m) return null;
    const setup = fs.existsSync(path.join(dirOf(id), 'install.ps1')), had = text(path.join(homeOf(id), 'version.txt')), want = String(m.toolVersion || '');
    const lost = Object.values(m.tools || {}).filter(t => !fs.existsSync(path.join(dirOf(id), t)));
    // 没有安装脚本的只用公共 Python；它没装好，这个也用不了
    const needs = id !== 'python' && entry(id).endsWith('.py') ? one('python') : null, state = !setup ? (needs?.state === '没装' ? '先装 Python 环境' : '好了') : !had || lost.length ? '没装' : had !== want ? '要升级' : '好了';
    return { id, name: String(m.name || id), what: String(m.description || ''), size: String(m.size || ''), how: String(m.how || ''), ai: [].concat(m.ai || []).map(String), dir: dirOf(id), setup, had, want, state, tools: m.tools || {}, cmd: id === 'python' ? cmdOf('py') : entry(id) ? cmdOf(id) : '', job: jobs.get(id) || null };
  }
  const list = () => ids().map(one).filter(Boolean);

  /** 某个工具的完整路径；没有就是 '' */
  function tool(name) {
    const x = extra().tools?.[name];
    if (x && fs.existsSync(x)) return x;
    for (const id of ids()) { const t = json(path.join(dirOf(id), 'plugin.json'))?.tools?.[name], f = t && path.join(dirOf(id), t); if (f && fs.existsSync(f)) return f; }
    return '';
  }

  /** 开机、同步到新插件、装完以后各跑一次：接好 bin，写命令和给脚本看的那份 here.json */
  function prepare() {
    const all = ids();
    if (!all.length) return;
    for (const id of all) {
      const bin = path.join(dirOf(id), 'bin');
      if (!fs.existsSync(path.join(dirOf(id), 'install.ps1'))) continue;
      const kind = kindOf(bin);
      if (kind === 'dir' || kind === 'file') continue;   // 真的文件夹：是别人放的，不动
      let to = ''; if (kind === 'link') try { to = path.resolve(fs.readlinkSync(bin)); } catch { /* 坏的重接 */ }
      if (to.toLowerCase() === path.resolve(homeOf(id)).toLowerCase() && fs.existsSync(homeOf(id))) continue;
      fs.mkdirSync(homeOf(id), { recursive: true });
      if (kind === 'link') fs.rmdirSync(bin);   // 只拆链接，不碰里面
      fs.symlinkSync(homeOf(id), bin, 'junction');
    }
    put(path.join(home(), 'here.json'), JSON.stringify({ code: code(), ...extra() }, null, 1));
    const py = path.join(dirOf('python'), json(path.join(dirOf('python'), 'plugin.json'))?.tools?.python || 'bin/venv/Scripts/python.exe').replace(/\//g, '\\');
    const say = s => `@echo off\r\nsetlocal\r\nchcp 65001 >nul\r\nset PYTHONUTF8=1\r\nset "MASS_PLUGINS_HERE=${path.join(home(), 'here.json')}"\r\n${s}\r\nexit /b %errorlevel%\r\n`;
    for (const id of all) {
      const f = entry(id);
      if (f) put(cmdOf(id), say(f.endsWith('.py') ? `if not exist "${py}" (echo 先在 Mass「工具」页的插件里装「Python 环境」 1>&2 & exit /b 1)\r\n"${py}" "${f}" %*` : `powershell -NoProfile -ExecutionPolicy Bypass -File "${f}" %*`));
    }
    put(cmdOf('py'), say(`"${py}" %*`));   // 用公共 Python 跑别的脚本
  }

  function run(file, args, job, env) {
    return new Promise(resolve => {
      let out = '', late = false;
      const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
      job.pid = child.pid;
      const add = d => { out = (out + d).slice(-60000); const l = d.split(/\r?\n/).map(s => s.trim()).findLast(s => /[\u4e00-\u9fff]/.test(s)); if (l) { job.step = l.slice(0, 60); changed(); } };
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', add); child.stderr.on('data', add);
      const timer = setTimeout(() => { late = true; kill(job); }, limit);
      child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out: e.message, late }); });
      child.on('exit', code => { clearTimeout(timer); setTimeout(() => resolve({ code, out, late }), 200); });
    });
  }
  const kill = job => { if (job?.pid) execFile('taskkill', ['/pid', String(job.pid), '/T', '/F'], { windowsHide: true }, () => {}); };

  /** 装或升级一个：跑它自己的 install.ps1。用户点了才装（要下载） */
  async function install(id) {
    const p = one(id);
    if (!p?.setup) throw new Error('这个插件不用装');
    if ([...jobs.values()].some(j => j.busy)) throw new Error('正在装别的，等它装完');
    const job = { busy: true, step: '在装', error: '' }; jobs.set(id, job); changed();
    try {
      prepare();
      const f = path.join(p.dir, 'install.ps1'), q = s => `'${String(s).replace(/'/g, "''")}'`;
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; try { & ${q(f)} -Bin ${q(homeOf(id))} -Version ${q(p.want)}; exit 0 } catch { Write-Host $_.Exception.Message; exit 1 }`], job, { ...process.env, PYTHONUTF8: '1' });
      put(path.join(home(), 'log', `${id}.txt`), r.out);
      if (job.stopped) throw new Error('停下了，再点一次接着装');
      if (r.late) throw new Error('装了一小时还没好，停掉了，再点一次');
      if (one(id).state !== '好了') { const last = r.out.split(/\r?\n/).map(s => s.trim()).filter(Boolean).at(-1); throw new Error(r.code === 0 ? '脚本跑完了，但还缺东西' : /(没有|装不|建不|先装|太老|不对|失败)/.test(last || '') ? last.slice(0, 160) : why(r.out)); }
      prepare(); job.error = '';
    } catch (e) { job.error = e.message; } finally { job.busy = false; job.step = ''; job.pid = 0; changed(); }
    return one(id);
  }
  const stop = id => { for (const [k, j] of jobs) if (j.busy && (!id || k === id)) { j.stopped = true; kill(j); } };

  return { notebook: () => extra().notebook || '', list, one, tool, prepare, install, stop, roots: () => [code(), home()].filter(d => fs.existsSync(d)) };
}

module.exports = { make };
