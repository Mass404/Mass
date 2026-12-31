// 本机派活接口：一个 MCP 服务（Streamable HTTP，直接回 JSON），只听 127.0.0.1，要带口令。
// Claude Code 之类的 agent 用它给 bot 派活、看进度、回 bot 的问题、停下。活就是收件箱里的一次运行，用户在 Mass 里也看得到。
const http = require('http');
const body = require('./body.js');
const CAL = require('./calendar').TOOL;
const RELEASE = [require('./steamkeys').TOOL, require('./contacts').TOOL, require('./advice').TOOL, require('./toolbox').TOOL, require('./planops').TODO_TOOL, require('./planops').PAGE_TOOL, require('./changelog').TOOL, require('./steamstats').TOOL, require('./entryops').TOOL, require('./mcpout').TOOL];

const { BRIEF_TOOL, PLAN_TOOL, START_MORE } = require('./workops'), ROOM_TOOL = require('./room').TOOL;
const withWho = t => ({ ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, who: { type: 'string', description: '你是谁，比如 Claude Code' } } } });
const SEND = { name: 'send_file', description: '把这台电脑上的一个文件直接传到用户的另一台电脑（两台 Mass 走局域网，视频这类大文件也行），回它在那台的路径。那台没开就排着，等它上线自动传；再调一次同样的参数看传到哪了。文件夹先打包成一个文件。',
  inputSchema: { type: 'object', properties: { file: { type: 'string', description: '完整路径' }, to: { type: 'string', description: '哪台电脑；只有一台别的电脑时不用填' } }, required: ['file'] } };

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
    description: '给一个 bot 派一件活。派活前先 work_start 开一件事，task_send 带上 work；不带时 Mass 会按任务文字和 bot 的工作目录猜项目。它在后台开新的一段去做（带上 resume 就在以前那件活的同一段会话里接着做），马上返回活的编号；用 task_status 看进度和结果。bot 正在跑别的活时会被拒。',
    inputSchema: {
      type: 'object',
      properties: {
        bot: { type: 'string', description: 'bot 的名字' },
        task: { type: 'string', description: '要做的事，写全：目标、要求、做完交什么' },
        from: { type: 'string', description: '派活的是谁（显示在收件箱里），比如 Claude Code' },
        project: { type: 'string', description: '属于哪个项目（项目名，projects 能看到）；没带 work 时会在这个项目里新开一件事' },
        work: { type: 'string', description: '挂在哪件事上（work_start 返回的 id）；带了就记一条「派活」，bot 做完、提问都会记进这件事' },
        step: { type: 'string', description: '做这件事的哪一步（步骤编号，work 的 now 里有）；不填就按这个 bot 名下没做的那一步算' },
        device: { type: 'string', description: '指定在哪台电脑上做：填电脑名（如 Mass-PC）。每台能不能做，看 bots 里那个 bot 的 devices。只有分工能挑；那台没开、跑不了就报原因，不会换电脑；主模型额度用完、配了候补才由候补做，返回的 model、note 写着。不写就由 Mass 挑' },
        resume: { type: 'string', description: '接着以前哪件活的会话做：填 task_send 当时返回的编号，它记得前面做过什么。只能是同一个 bot，在原来那台、用原来的模型接；接不上会报原因。做的时候额度用完或断了、又配了候补，就由候补接手，结果里写明。那件还在做就用 task_reply 补一句。不写 work 就还挂在那次的事上' },
      },
      required: ['bot', 'task'],
    },
  },
  {
    name: 'task_status',
    description: '看一件活：status 是 running / done / ask（在等人回答，question 和 options）/ failed / remote（它派了活到另一台电脑，在等交回，还没做完，交回后会自己接着跑）。派到另一台的活本身还有 queued / claimed / lost。running 时带最近几步。wait 秒数内会等它变化（最多 50）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, wait: { type: 'number', description: '最多等几秒，默认 0' } },
      required: ['id'],
    },
  },
  {
    name: 'task_reply',
    description: '回答 bot 在活里问的问题（status 为 ask 时），它接着做。活还在跑或在排队时也能用：当插话，在它下一步之前送到，不用停掉重派。要它用别的文件夹这类权限问题只能用户在 Mass 收件箱里点，这里不能代答。',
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
  {
    name: 'projects',
    description: '项目列表：名字、目录、没完成的事有几件。一件事 = 从提出到交付的全过程，按项目记。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'work_start',
    description: '在项目里开一件事，返回它的 id。派活前先调用；之后 task_send 带上 work，自己做的那部分用 work_log 报。',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: '项目名' }, title: { type: 'string', description: '这件事要做成什么' }, from: { type: 'string', description: '你是谁，比如 Claude Code' }, text: { type: 'string', description: '用户的原话或背景' }, ...START_MORE }, required: ['project', 'title'] },
  },
  withWho(BRIEF_TOOL), withWho(PLAN_TOOL), withWho(ROOM_TOOL),
  {
    name: 'work_log',
    description: '往一件事里记一条自己做的事：kind 是 审查 / 返工 / 动手 / 提交 / 发版 / 备注 / 纠正（也可以是 提出 / 派活 / 交回 / 问 / 答 / 完成）。用户在对话里纠正你、要你返工、亲自动手时，用 who 为「你」记 纠正/返工/动手。text 写一句话；ref 可选：{commit} / {version} / {files:[…]} / {run, bot}。派给 bot 的部分 Mass 自己会记，不用重复报。填稿填好、停在发布前：记 kind=动手，ref {platform, ready:true}，用户才看得到「等你点发布」。填稿时断了、卡住了，看不出到底发出去没有：记 kind=动手，ref {platform, unsure:true}，不要再填第二份。',
    inputSchema: { type: 'object', properties: { work: { type: 'string' }, who: { type: 'string', description: '谁做的' }, kind: { type: 'string' }, text: { type: 'string' }, ref: { type: 'object' } }, required: ['work', 'who', 'kind', 'text'] },
  },
  {
    name: 'piece_status',
    description: '一件事里稿件 / 互动的放行状态：{ approved, hash, posted, unsure, items }；approved 只在用户通过了最新一版提交时为真；unsure 是没法确认发没发的平台，不要再填。',
    inputSchema: { type: 'object', properties: { work: { type: 'string' } }, required: ['work'] },
  },
  {
    name: 'work_rename',
    description: '改一件事的标题。',
    inputSchema: { type: 'object', properties: { work: { type: 'string' }, title: { type: 'string' } }, required: ['work', 'title'] },
  },
  {
    name: 'work_done',
    description: '这件事做完了：标记完成，不再等任何人。',
    inputSchema: { type: 'object', properties: { work: { type: 'string' }, who: { type: 'string' }, text: { type: 'string', description: '一句话交代结果' } }, required: ['work'] },
  },
  {
    name: 'works',
    description: '事的列表（interventions 是用户介入的次数）：状态、谁提出、现在等谁、最近一条事件的时间。不填 project 就列所有项目的。',
    inputSchema: { type: 'object', properties: { project: { type: 'string' }, status: { type: 'string', description: 'open 或 done，不填就都列' } } },
  },
  {
    name: 'work',
    description: '看一件事的全貌：标题、状态、等谁，以及全部事件（谁、什么时候、做了什么、交回的用量）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  SEND, require('./videokit').TOOL,
  require('./ais').TOOL,
  ...RELEASE.map(t => ({ ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, who: { type: 'string', description: '你是谁，比如 Claude Code' } } } })),
  { ...CAL, inputSchema: { ...CAL.inputSchema, properties: { ...CAL.inputSchema.properties, who: { type: 'string', description: '你是谁，比如 Claude Code' } } } },
  {
    name: 'colab',
    description: '把重活（Blender 出图、训练）交给谷歌云端机器。send 派一份，返回编号；result 看结果和日志；cancel 取消；status 看开着几台、今天花了多少点。机器连着用，传过的文件不重传，没活 10 分钟自动关；每天的点数上限由用户定，没定或到了就排着等。出图用 highmem，显卡机只留给训练和大模型。',
    inputSchema: { type: 'object', required: ['action'], properties: {
      action: { type: 'string', enum: ['send', 'result', 'cancel', 'status'] }, id: { type: 'string', description: 'result / cancel：编号' },
      name: { type: 'string', description: '这份活叫什么' }, machine: { type: 'string', enum: ['highmem', 'cpu', 't4', 'l4', 'a100'], description: '默认 highmem' },
      files: { type: 'array', description: '传过去的：from 是这边的文件或文件夹，to 是 /content/ 开头的路径', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } } },
      setup: { type: 'string', description: '装机的 bash 命令，同一台机器只跑一次' }, run: { type: 'string', description: '要跑的 bash 命令，在 /content 里跑；结果别写在传过去的文件上' },
      get: { type: 'array', description: '取回来的：from 是那边的路径（可带 *），to 是这边的文件夹（全路径）', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } } },
      env: { type: 'object', description: '环境变量；不要放 key' }, minutes: { type: 'number', description: '最多跑多久，默认 60' },
    } },
  },
  {
    name: 'recall',
    description: '搜 Mass 的大脑（所有 bot 和 agent 共用的长期记忆：约定、规范、经验，审过的「现行」才搜得到）。动手做不熟的事之前先搜一下。返回 [{ id, title, body, kind, scope, status }]，kind 是「页面」的只给了一小段，用 page 读全文。',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: '关键词或一句话' }, scope: { type: 'string', description: '只看某个范围（项目 scope，如 hvz / crawler / workbench / mass），不填就全搜' } }, required: ['query'] },
  },
  {
    name: 'brain_propose',
    description: '把一条经验交给大脑，Mass 每天自动审一遍，过了就能搜到，不用用户点。只记页面和代码里看不出来的经验（用户的规则和偏好、定下的决定、踩过的坑、某件事的正确做法），过几个月还成立的；一条一个事实。不要记做到哪了、还差什么。返回 id。',
    inputSchema: { type: 'object', properties: {
      title: { type: 'string', description: '一句话标题（把结论写进标题）' },
      text: { type: 'string', description: '正文：情况、做法、为什么' },
      kind: { type: 'string', description: '约定（用户和 agent 怎么合作）/ 规范（某个项目必须照做）/ 经验（坑和做法），默认经验' },
      scope: { type: 'string', description: '范围：项目 scope（hvz / crawler / workbench / mass…），默认 mass' },
      who: { type: 'string', description: '你是谁，比如 Claude Code；记进来源' },
    }, required: ['title', 'text', 'who'] },
  },
];

/**
 * api: { bots(), send({bot, task, from, project, work}), projects(), workStart / workLog / workDone / works / work, status(id, wait), reply(id, answer), stop(id), list({bot, n}) }，都可以是 async，出错就 throw
 */
function start({ side, port, token, api, onError }) {
  const calls = {
    bots: () => api.bots(),
    task_send: a => api.send(a),
    task_status: a => api.status(a.id, Math.max(0, Math.min(50, Number(a.wait) || 0))),
    task_reply: a => api.reply(a.id, a.answer),
    task_stop: a => api.stop(a.id),
    projects: () => api.projects(),
    work_start: a => api.workStart(a),
    work_log: a => api.workLog(a),
    video_kit: a => api.videoKit(a),
    piece_status: a => api.pieceStatus(a),
    work_rename: a => api.workRename(a),
    work_done: a => api.workDone(a),
    work_brief: a => api.workBrief(a),
    work_plan: a => api.workPlan(a),
    room: a => api.room(a),
    works: a => api.works(a),
    work: a => api.work(a),
    calendar: a => api.calendar(a),
    steam_keys: a => api.steamKeys(a),
    contacts: a => api.contacts(a),
    release_advice: a => api.releaseAdvice(a),
    toolbox: a => api.toolbox(a),
    todo: a => api.todo(a),
    entry: a => api.entry(a),
    outside: a => api.outside(a),
    page: a => api.page(a),
    changelog: a => api.changelog(a),
    steam_stats: a => api.steamStats(a),
    ais: a => api.ais(a),
    send_file: a => api.sendFile(a),
    colab: a => api.colab(a),
    recall: a => api.recall(a),
    brain_propose: a => api.brainPropose(a),
    tasks: a => api.list({ bot: a.bot, n: Math.max(1, Math.min(50, Number(a.n) || 10)) }),
  };

  async function rpc(msg) {
    const { id, method, params } = msg;
    if (id === undefined) return null;   // 通知：不用回
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    if (method === 'initialize') {
      return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'mass', version: '1' },
        instructions: 'Mass 的 bot 能替你做事（上网、下载、写东西）。先用 bots 看有谁；work_start 开事时把用户的要求（brief）和步骤（steps 或 flow）写上，用户靠它看做到哪；用 task_send 派活，要求变了用 work_brief 改，要商量用 room；再用 task_status 等结果。动手前先用 recall 找大脑里的经验；做完把学到的、页面和代码里看不出来的经验用 brain_propose 交上来（Mass 自己审）。' });
    }
    if (method === 'ping') return ok({});
    if (method === 'tools/list') { const off = [...(api.planOn && !api.planOn() ? ['todo', 'page'] : []), ...(api.entryOn?.() ? [] : ['entry']), ...(api.outsideOn?.() ? [] : ['outside']), ...(api.changelogOn?.() ? [] : ['changelog']), ...(api.steamOn?.() ? [] : ['steam_stats'])]; return ok({ tools: TOOLS.filter(t => !off.includes(t.name)) }); }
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
    if (side?.(req, res, body.read)) return;   // Chrome 插件（webfill.js），自己认来的是谁
    // 网页不能借浏览器打进来：只认本机的 Host，带 Origin 的也只认本机
    if (!localHost(req.headers.host) || (req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.origin))) return reply(403, { error: 'forbidden' });
    if ((req.headers.authorization || '') !== `Bearer ${token}`) return reply(401, { error: 'unauthorized' });
    if (req.url.split('?')[0] !== '/mcp') return reply(404, { error: 'not found' });
    if (req.method !== 'POST') return reply(405, null, { Allow: 'POST' });
    body.read(req).then(async raw => {
      if (raw === null) return reply(413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: body.TOO_BIG } });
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
