// 本机派活接口：一个 MCP 服务（Streamable HTTP，直接回 JSON），只听 127.0.0.1，要带口令。
// Claude Code 之类的 agent 用它给 bot 派活、看进度、回 bot 的问题、停下。活就是收件箱里的一次运行，用户在 Mass 里也看得到。
const http = require('http');

const PROTOCOL = '2025-06-18';

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

const TOOLS = [
  {
    name: 'bots',
    description: 'Mass 里的 bot：名字、职责、现在是不是在跑活。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'task_send',
    description: '给一个 bot 派一件活。它在后台开新的一段去做，马上返回活的编号；用 task_status 看进度和结果。bot 正在跑别的活时会被拒。',
    inputSchema: {
      type: 'object',
      properties: {
        bot: { type: 'string', description: 'bot 的名字' },
        task: { type: 'string', description: '要做的事，写全：目标、要求、做完交什么' },
        from: { type: 'string', description: '派活的是谁（显示在收件箱里），比如 Claude Code' },
      },
      required: ['bot', 'task'],
    },
  },
  {
    name: 'task_status',
    description: '看一件活：status 是 running / done / ask（在等人回答，question 和 options）/ failed。running 时带最近几步。wait 秒数内会等它变化（最多 50）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, wait: { type: 'number', description: '最多等几秒，默认 0' } },
      required: ['id'],
    },
  },
  {
    name: 'task_reply',
    description: '回答 bot 在活里问的问题（status 为 ask 时），它接着做。要它用别的文件夹这类权限问题只能用户在 Mass 收件箱里点，这里不能代答。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, answer: { type: 'string' } },
      required: ['id', 'answer'],
    },
  },
  {
    name: 'task_stop',
    description: '停下一件正在跑的活。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'tasks',
    description: '最近的活（收件箱里的运行），新的在前。',
    inputSchema: { type: 'object', properties: { bot: { type: 'string', description: '只看这个 bot' }, n: { type: 'number', description: '最多几条，默认 10' } } },
  },
];

/**
 * api: { bots(), send({bot, task, from}), status(id, wait), reply(id, answer), stop(id), list({bot, n}) }，都可以是 async，出错就 throw
 */
function start({ port, token, api, onError }) {
  const calls = {
    bots: () => api.bots(),
    task_send: a => api.send(a),
    task_status: a => api.status(a.id, Math.max(0, Math.min(50, Number(a.wait) || 0))),
    task_reply: a => api.reply(a.id, a.answer),
    task_stop: a => api.stop(a.id),
    tasks: a => api.list({ bot: a.bot, n: Math.max(1, Math.min(50, Number(a.n) || 10)) }),
  };

  async function rpc(msg) {
    const { id, method, params } = msg;
    if (id === undefined) return null;   // 通知：不用回
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    if (method === 'initialize') {
      return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'mass', version: '1' },
        instructions: 'Mass 的 bot 能替你做事（上网、下载、写东西）。先用 bots 看有谁，用 task_send 派活，再用 task_status 等结果。' });
    }
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools: TOOLS });
    if (method === 'tools/call') {
      const fn = calls[params?.name];
      if (!fn) return fail(-32602, `没有这个工具：${params?.name}`);
      try { return ok(textResult(await fn(params.arguments || {}))); }
      catch (error) { return ok({ ...textResult(error.message || String(error)), isError: true }); }
    }
    return fail(-32601, `不支持：${method}`);
  }

  const localHost = h => /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(h || '');
  const server = http.createServer((req, res) => {
    const reply = (code, body, headers = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
      res.end(body == null ? '' : JSON.stringify(body));
    };
    // 网页不能借浏览器打进来：只认本机的 Host，带 Origin 的也只认本机
    if (!localHost(req.headers.host) || (req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.origin))) return reply(403, { error: 'forbidden' });
    if ((req.headers.authorization || '') !== `Bearer ${token}`) return reply(401, { error: 'unauthorized' });
    if (req.url.split('?')[0] !== '/mcp') return reply(404, { error: 'not found' });
    if (req.method !== 'POST') return reply(405, null, { Allow: 'POST' });
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
      const batch = Array.isArray(msg);
      const out = (await Promise.all((batch ? msg : [msg]).map(rpc))).filter(Boolean);
      if (!out.length) return reply(202, null);
      reply(200, batch ? out : out[0]);
    });
  });
  server.on('error', e => onError?.(e));
  server.listen(port, '127.0.0.1');
  return server;
}

module.exports = { start, TOOLS };
