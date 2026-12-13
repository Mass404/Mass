// 开发用：通过调试端口操作正在跑的 Mass 窗口。node scripts/drive.mjs <端口> <js 表达式|shot:文件>
const [port, ...rest] = process.argv.slice(2);
setTimeout(() => { console.log('"timeout"'); process.exit(2); }, 20000);
const what = rest.join(' ');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let n = 0;
const rpc = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++n;
  const onMsg = ev => { const m = JSON.parse(ev.data); if (m.id !== id) return; ws.removeEventListener('message', onMsg); m.error ? reject(new Error(m.error.message)) : resolve(m.result); };
  ws.addEventListener('message', onMsg);
  ws.send(JSON.stringify({ id, method, params }));
});
if (what.startsWith('shot:')) {
  await rpc('Page.bringToFront');
  const { data } = await rpc('Page.captureScreenshot', { format: 'png' });
  (await import('node:fs')).writeFileSync(what.slice(5), Buffer.from(data, 'base64'));
  console.log('saved');
} else {
  const r = await rpc('Runtime.evaluate', { expression: what, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result.value ?? r.exceptionDetails?.exception?.description ?? r.result));
}
ws.close();
process.exit(0);
