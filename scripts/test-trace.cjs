// test.mjs 给每个测试（和它起的 node）装上的记录：真的打开过 src 里的哪些文件。用来核对「挑测试」有没有算漏
const dir = process.env.MASS_TEST_TRACE;
if (dir) {
  const fs = require('fs'), path = require('path'), url = require('url'), Module = require('module'), SRC = path.join(__dirname, '..', 'src') + path.sep, seen = new Set(), low = SRC.toLowerCase(), append = fs.appendFileSync;
  const note = f => { try { let p = f?.href || String(f); if (p.startsWith('file:')) p = url.fileURLToPath(p); p = path.resolve(p); if (p.toLowerCase().startsWith(low)) seen.add(p.slice(SRC.length).replace(/\\/g, '/')); } catch { /* 不是文件名 */ } };
  for (const k of ['readFileSync', 'readFile', 'openSync', 'open', 'createReadStream']) { const was = fs[k]; fs[k] = function (f, ...a) { note(f); return was.call(this, f, ...a); }; }
  const load = Module._extensions['.js']; Module._extensions['.js'] = function (m, f) { note(f); return load.call(this, m, f); };
  Module.registerHooks?.({ load(u, ctx, next) { note(u); return next(u, ctx); } });
  const dump = () => { try { if (seen.size) append(path.join(dir, `${process.pid}.txt`), [...seen].join('\n') + '\n'); seen.clear(); } catch { /* 测试把临时文件夹清了 */ } };
  process.on('exit', dump); setInterval(dump, 2000).unref();   // 有的测试是被掐掉的，走不到 exit
}
