// pi 引擎：把一个 bot 跑在内嵌的 pi（SDK，同一个进程里）上。
// bot 的身份（名字、职责）和记忆拼进系统提示；对话存在 bot 自己的 sessions/，定时运行存在 runs/。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Type } from 'typebox';
import {
  createAgentSession, createBashToolDefinition, createPowerShellToolDefinition,
  defineTool, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager,
  getShellConfig,
} from '@earendil-works/pi-coding-agent';
import { execFile } from 'node:child_process';
import { workTools, handTools, HAND_ARGS, calendarTools, toolboxTools, planTools, entryTools, outsideTools, releaseTools, checkupTools, minimaxTools, socialTools, videoTools, adviceTools, sendTools } from './tools.mjs';
import secretenv from '../secretenv.js';
import interns from '../interns.js';
import * as providers from './providers.mjs';

// Mass 认识的模型接口见 providers.mjs。key 不写进文件，也不放进环境变量（bot 的 shell 会继承）：用 setRuntimeApiKey 只放在 pi 的内存里。
let cat = providers.catalog('', []);   // { 接口: { models, first, outside } }
let known = [];                        // pi 自带的模型资料

const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// 模型真实支持的思考强度（不含 off；按 pi 的规则：显式 null 的不支持，xhigh/max 没映射的不支持）
function effortLevels(model) {
  if (!model?.reasoning) return [];
  const map = model.thinkingLevelMap || {};
  return THINKING_LEVELS.filter(l => {
    if (l === 'off') return false;
    const mapped = map[l];
    if (mapped === null) return false;
    if (l === 'xhigh' || l === 'max') return mapped !== undefined;
    return true;
  });
}

/** 每个模型可选的真实档位（设置页用） */
export function modelEfforts() {
  const out = {};
  for (const [p, cfg] of Object.entries(cat)) {
    for (const m of cfg.models) {
      const levels = effortLevels(m);
      if (levels.length) out[`${p}/${m.id}`] = levels;
    }
  }
  return out;
}

/** 所选档位 → 开会话的参数；不设或模型不支持时用不带 reasoning 的副本（请求和以前一样） */
export function thinkingConfig(model, effort) {
  if (effort && effortLevels(model).includes(effort)) return { model, thinkingLevel: effort };
  return { model: { ...model, reasoning: false }, thinkingLevel: undefined };
}

let runtime = null;
let home = '';
const keyed = {};                    // 哪个接口现在有 key（值本身只在 runtime 里）
const listKeys = {};                 // 列表也要 key 才给的那几家（Gemini）：留一份在内存里
let keyReady = Promise.resolve();    // pi 收 key、换列表是异步的，开会话前等它

function writeModels() {
  const file = Object.fromEntries(Object.entries(providers.PROVIDERS).map(([p, x]) => [p, { name: x.name, ...x.config, models: cat[p].models }]));
  fs.writeFileSync(path.join(home, 'models.json'), JSON.stringify({ providers: file }, null, 2));
}

/** 准备 pi：agentDir 放 Mass 自己的（不碰本机 ~/.pi），写好 models.json。 */
export async function init({ agentDir, keys, own = [] }) {
  fs.mkdirSync(agentDir, { recursive: true });
  home = agentDir;
  providers.setOwn(own);
  cat = providers.catalog(home, []);
  writeModels();
  runtime = await ModelRuntime.create({ authPath: path.join(agentDir, 'auth.json'), modelsPath: path.join(agentDir, 'models.json') });
  known = runtime.getModels().filter(m => !providers.PROVIDERS[m.provider]);
  await reload();
  for (const [p, x] of Object.entries(providers.PROVIDERS)) await setKey(p, x.own ? x.own.key : keys[p]);
  return { agentDir };
}

function reload() {
  cat = providers.catalog(home, known);
  writeModels();
  keyReady = keyReady.then(() => runtime.refresh({ allowNetwork: false }))
    .then(() => { const e = runtime.getError(); if (e) console.error('pi 读模型列表', e); })
    .catch(error => console.error('pi 换模型列表失败', error.message));
  return keyReady;
}

/** 列表过了一天就去拉新的；有变化返回 true */
export async function refreshModels(opts) {
  if (!runtime || !await providers.refresh(home, { ...opts, keys: listKeys })) return false;
  await reload();
  return true;
}

/** 自己加的那几家变了：去掉的收走 key，留下的重新摆好 */
export async function setOwn(own) {
  for (const p of providers.setOwn(own)) { delete keyed[p]; delete listKeys[p]; keyReady = keyReady.then(() => runtime.removeRuntimeApiKey(p)).catch(() => {}); fs.rmSync(path.join(home, `models-${p}.json`), { force: true }); }
  await reload();
  for (const d of own) await setKey(d.id, d.key);
}
export const vendors = () => providers.vendorsOf(known);

export function setKey(provider, key) {
  const x = providers.PROVIDERS[provider];
  if (!x) return keyReady;
  if (x.own && !key) key = 'none';   // 本机的服务不要 key，pi 要有个东西占着
  keyed[provider] = !!key;
  if (x.auth) listKeys[provider] = key || '';
  keyReady = keyReady
    .then(() => (key ? runtime.setRuntimeApiKey(provider, key) : runtime.removeRuntimeApiKey(provider)))
    .catch(error => console.error('pi 收 key 失败', provider, error.message));
  return keyReady;
}

const entry = m => { const [p, ...rest] = String(m || '').split('/'); return { p, id: rest.join('/') }; };

/** 这个模型看不看得了图 */
export function canSee(m) {
  const { p, id } = entry(m);
  return !!cat[p]?.models.find(x => x.id === id)?.input?.includes('image');
}

/** 设置页要的：默认列出来的几个、套餐外的 */
export const firstModels = () => Object.entries(cat).flatMap(([p, c]) => c.models.filter(m => c.first.has(m.id)).map(m => `${p}/${m.id}`));
export const outsideModels = () => Object.entries(cat).flatMap(([p, c]) => [...c.outside].map(id => `${p}/${id}`));

// Gemini 3 以后的模型按档位收思考强度；pi 靠名字认，gemini-helium 名字里没有版本号，会被当成老的按 token 数发（-1 = 随它），档位就丢了
const geminiEffort = (model, level) => ({
  name: 'mass-gemini', hidden: true,
  factory: pi => pi.on('before_provider_request', e => {
    const t = e.payload?.config?.thinkingConfig;
    if (model.provider !== 'gemini' || !level || t?.thinkingBudget !== -1) return undefined;
    const { thinkingBudget, ...rest } = t;
    return { ...e.payload, config: { ...e.payload.config, thinkingConfig: { ...rest, thinkingLevel: level.toUpperCase() } } };
  }),
});

// bot 的 shell 工具换成我们建的同名工具，只多一步：子进程环境里再滤一遍 MASS_*_KEY
function shellTools(cwd, settingsManager) {
  const spawnHook = ctx => ({ ...ctx, env: secretenv.clean(ctx.env) });
  return [
    createBashToolDefinition(cwd, { commandPrefix: settingsManager.getShellCommandPrefix(), shellPath: settingsManager.getShellPath(), spawnHook }),
    { ...createPowerShellToolDefinition(cwd, { spawnHook }), defaultActive: false },   // pi 默认不开它；设置里开了也走这份
  ];
}

const text = t => ({ content: [{ type: 'text', text: t }], details: {} });

// 实习生（免费档）只有这几样：自己那个文件夹的读写，和看公开网页。没有命令行，也没有 Mass 的别的工具
// 常用出图、配音技能的多那几样 MiniMax 工具（12-22 用户定：MiniMax 实习生管出图和音频）
const INTERN_TOOLS = ['read', 'write', 'edit', 'ls', 'web_read'];
const internTools = intern => [defineTool({
  name: 'web_read', label: '看网页',
  description: '打开一个公开网址，回网页里的文字和链接。长的分页给。不能登录、不能提交表单。',
  parameters: Type.Object({
    url: Type.String({ description: '完整网址，http 或 https' }),
    page: Type.Optional(Type.Number({ description: '第几页，从 1 开始' })),
  }),
  async execute(_id, params) { return text(await intern.web(params)); },
}), ...minimaxTools(intern.minimax).map(t => defineTool({
  name: t.def.name, label: t.def.name, description: t.def.description, parameters: Type.Unsafe(t.def.inputSchema),
  async execute(_id, params) { return text(await t.call(params)); },
}))];

// bot 自己能用的 Mass 工具。hooks 由主进程给：真正读写定时和收件箱的是主进程。
function massTools(hooks, mode) {
  const tools = [
    defineTool({
      name: 'schedule_add',
      label: '加定时',
      description: '给自己加一个定时任务：到点时你会在没人看着的情况下执行 what。用户说「每天/每周…帮我…」时用。',
      parameters: Type.Object({
        name: Type.String({ description: '短名字，2-8 个字，比如「早间笔记检查」' }),
        what: Type.String({ description: '到点要做的事，写成给你自己的完整指令' }),
        every: Type.Union([Type.Literal('hour'), Type.Literal('day'), Type.Literal('weekday'), Type.Literal('week')], { description: 'hour 每小时 / day 每天 / weekday 工作日 / week 每周一次' }),
        at: Type.String({ description: '时间 HH:MM（本机时间）；every=hour 时只看分钟' }),
        day: Type.Optional(Type.Number({ description: 'every=week 时周几，0=周日 … 6=周六' })),
        ...(hooks.hands ? { kind: Type.Optional(Type.String({ description: '到点交给哪种活去做（能派的活里的名字）；不填就你自己做' })) } : {}),
      }),
      async execute(_id, params) {
        const s = hooks.scheduleAdd(params);
        return text(`已加：${s.id}，${s.when}，下次 ${s.next}`);
      },
    }),
    defineTool({
      name: 'schedule_list',
      label: '看定时',
      description: '列出自己的定时任务。',
      parameters: Type.Object({}),
      async execute() {
        const list = hooks.scheduleList();
        return text(list.length ? list.map(s => `${s.id}  ${s.name || ''}  ${s.when}  下次 ${s.next}\n  ${s.what}`).join('\n') : '没有定时任务');
      },
    }),
    defineTool({
      name: 'schedule_remove',
      label: '删定时',
      description: '删掉自己的一个定时任务。',
      parameters: Type.Object({ id: Type.String() }),
      async execute(_id, params) {
        hooks.scheduleRemove(params.id);
        return text('已删');
      },
    }),
  ];
  tools.push(defineTool({
    name: 'recall',
    label: '查大脑',
    description: '在大脑（所有 bot 和 agent 共用的长期记忆：约定、规范、经验）里搜。动手做不熟的事之前先搜一下。上了岗的默认只搜自己办公室的和通用的。',
    parameters: Type.Object({ query: Type.String({ description: '关键词或一句话，中文英文都行' }), all: Type.Optional(Type.Boolean({ description: '填 true 翻整个图书馆，包括别的项目的' })) }),
    async execute(_id, params) {
      return text(await hooks.recall(params.query, params.all === true) || '没搜到相关的');
    },
  }));
  tools.push(defineTool({
    name: 'brain_propose',
    label: '交给大脑',
    description: '把一条对谁都有用的经验交给大脑，审过后所有 bot 和 agent 都能用上。只交过几个月还成立的：用户的规则和偏好、定下的决定、踩过的坑、某件事的正确做法。只和你自己怎么干活有关的写你自己的记忆，不交这里。',
    parameters: Type.Object({
      kind: Type.String({ description: '约定（用户和 bot 怎么合作：偏好、红线、做事方式，做什么都要守）/ 规范（某个项目必须照做的标准和定下的决定）/ 经验（踩过的坑、实测的做法）' }),
      title: Type.String({ description: '一句话说清，单独读也能懂' }),
      body: Type.Optional(Type.String({ description: '补充：为什么、怎么做、例子' })),
      tags: Type.Optional(Type.Array(Type.String(), { description: '几个标签，比如 Steam、翻译、Godot' })),
      refs: Type.Optional(Type.Array(Type.String(), { description: '和它有关的已有大脑条目编号（recall 结果末尾括号里的那串）：这条是它的例外、补充或前提时写上' })),
    }),
    async execute(_id, params) {
      return text(hooks.brainPropose(params));
    },
  }));
  tools.push(defineTool({
    name: 'device_note',
    label: '记到这台电脑',
    description: '记一条关于这台电脑的事实，这台电脑上所有 bot 以后都会看到。只记对谁都成立的：装了什么、没装什么、某个命令在这里怎么用才行。',
    parameters: Type.Object({ text: Type.String({ description: '一句话' }) }),
    async execute(_id, params) {
      return text(`记下了：${hooks.deviceNote(params.text)}`);
    },
  }));
  tools.push(defineTool({
    name: 'ask_bot',
    label: '找同事',
    description: hooks.hands ? '把一件活交给对口的那种去做。在对话里派的放到后台，马上回来；定时里派的等它做完。' : '把一件事交给另一个 bot 同事去做，等它做完把结果交回来（会等它做完）。只在这件事明显属于对方职责、或者需要对方把关时用；自己能做的自己做。',
    parameters: Type.Object({
      bot: Type.String({ description: '同事的名字' }),
      task: Type.String({ description: '要它做的事，写完整：背景、要什么、交回什么。对方看不到你和用户的对话' }),
      work: Type.Optional(Type.String({ description: '挂在哪件事上（work_start 返回的 id）；不填就沿用你这次运行挂的事' })),
      ...(hooks.hands ? Object.fromEntries(Object.entries(HAND_ARGS).map(([k, v]) => [k, Type.Optional(Type.String({ description: v.description }))])) : {}),
    }),
    async execute(_id, params) {
      return text(await hooks.askBot(params.bot, params.task, params.work, { project: params.project, title: params.title }));
    },
  }));
  // 管事的工具和 MCP 那边共用一份定义
  for (const t of [...handTools(hooks.hands), ...workTools(hooks.work), ...calendarTools(hooks.calendar), ...toolboxTools(hooks.toolbox), ...planTools(hooks.plan), ...entryTools(hooks.entry), ...outsideTools(hooks.outside), ...releaseTools(hooks.release), ...checkupTools(hooks.checkup, hooks.maint), ...minimaxTools(hooks.minimax), ...socialTools(hooks.social), ...videoTools(hooks.video), ...adviceTools(hooks.advice), ...sendTools(hooks.sendFile)]) tools.push(defineTool({
    name: t.def.name, label: t.def.name, description: t.def.description, parameters: Type.Unsafe(t.def.inputSchema),
    async execute(_id, params) { return text(await t.call(params)); },
  }));
  if (mode === 'run') tools.push(defineTool({
    name: 'ask_user',
    label: '问用户',
    description: '需要用户拍板或补充信息时用：问题放进用户的收件箱，这一轮随即结束；用户回复后你会带着回复接着做。不要为小事问。',
    parameters: Type.Object({
      question: Type.String({ description: '要用户决定的事，带上做决定需要的信息' }),
      options: Type.Optional(Type.Array(Type.String(), { description: '建议的回答，2-4 个，短' })),
    }),
    async execute(_id, params) {
      hooks.ask(params.question, params.options || []);
      return { ...text('已放进收件箱。现在停下，不要再做别的。'), terminate: true };
    },
  }));
  return tools;
}

export function systemAppend(bot, mode, task, recent, colleagues, machine, pinned) {
  const memory = fs.existsSync(bot.memoryPath) ? fs.readFileSync(bot.memoryPath, 'utf8').trim() : '';
  const parts = [
    `## 你是谁\n你是「${bot.name}」，Mass 里的一个 bot。\n${bot.dutyText || `职责：${bot.duty || '（还没写）'}`}`,
    `## 跟用户汇报\n给用户看的话（聊天回复、做完的结果、汇报）要短：先一句结论，再列用户要做或要定的事，一共不超过五六行。过程、细节、逐条清单不写进来，用户要看会点「完整记录」。用户要的东西本身是一篇文字（稿子、方案）时照常给全文；同事派活要你交回全文时也照要求交，这条只管写给用户的话。`,
    `## 你的记忆\n${memory || '（还没有）'}\n\n记忆文件：${bot.memoryPath}\n学到以后还用得上的东西（用户的偏好、定下的做法、踩过的坑），用编辑工具写进这个文件，一条一行、简短。
记忆只放过几个月还成立的经验。不要写：这件活做到哪了、还差什么、在等用户回什么（活本身会记着）；你有什么权限（每次都会直接告诉你，以那个为准）；只对这一次成立的事。
发现记忆里哪条错了或过时了，直接改掉或删掉，别再加一条相反的。
记忆会被定期整理压缩；任务要用的数据（快照、清单、进度）不要放记忆，放你目录里单独的文件，并在记忆里写一条它在哪。`,
    `## 你能动什么
${String(bot.model).startsWith('codex/') ? `能写的只有这些文件夹，别处只能看：\n${[...(bot.roots || [bot.dir]), os.tmpdir()].map(r => '- ' + r).join('\n')}\n要改别处的，跟用户说清楚要改哪个、为什么。推代码、发布、装软件、改电脑设置、删找不回的东西，先用 ask_user 问；没有这个工具就直接在回答里问。` : `读写文件直接做，不用先问能不能用哪个文件夹。
收不回的事才要用户点头：删掉找不回来的、改项目外面已有的文件、推代码、往外发东西、发布、装软件、改电脑设置。照常去做就行，不用自己先问一遍：该问的 Mass 会替你停下来问，用户已经点名要做的不会再问。
有找得回的做法就用它：仓库里提交过的用 git rm，不要的挪进你自己的文件夹，重置前先 git stash。一次删几样就写清是哪几样，不要用变量拼路径。`}
不能碰：密码、钥匙、登录，Mass 自己的数据和设置${bot.never?.length ? `，还有用户划掉的 ${bot.never.join('、')}` : ''}。付钱、在网页上点发布和发送，由用户自己来。拦下来了不要换办法绕过。以这里为准，记忆里关于权限的说法不算数。
${bot.workFolder ? `这件事自己的文件夹：${bot.workFolder}\n图、截图、图单、草稿、临时脚本都放这里，命令里路径写全。别人也在这里找你要的素材，先看这里有什么。\n` : ''}临时脚本、抓下来的中间数据${bot.workFolder ? '也可以' : ''}放临时目录（${os.tmpdir()}）里你自己的子文件夹，用完删掉；你自己的 bot 文件夹会同步到所有电脑，只放要留下的东西。`,
  ];
  parts.push(`## 大脑\n大脑是所有 bot 和 agent 共用的长期记忆，审过的才算数。分三类：约定（你和用户怎么合作，下面全列着，每次都要守）、规范（某个项目必须照做的，说到那个项目时会带给你最相关的几条）、经验（踩过的坑、实测的做法，和这次相关的会自动带给你）。做不熟的事之前可以用 recall 再搜。大脑里的规则和你的记忆冲突时，以大脑为准。\n学到对谁都有用的经验，用 brain_propose 交上去（每天自动审一遍，过了生效；是某条已有记忆的例外或补充时，把它的编号写进 refs）；只关于你自己怎么干活的，写你自己的记忆。${pinned ? `\n\n跟用户的约定（每次都要守）：\n${pinned}` : ''}`);
  if (bot.kbText) parts.push(bot.kbText);
  if (bot.lead) parts.push(fs.readFileSync(new URL('./lead.md', import.meta.url), 'utf8').trim());
  if (machine) parts.push(`## 这台电脑\n${machine}\n\n发现这台电脑上别的 bot 也该知道的事（装了什么、没装什么、某个命令的坑），用 device_note 记下来；只和你的职责有关的放你自己的记忆。`);
  parts.push(`## 同事\n${colleagues || '（没有）'}\n\n需要时用 ask_bot 找他们。`);
  parts.push(`## 最近做过的事\n${recent || '（还没有）'}\n\n更早的对话不在这里；要紧的都在记忆里。`);
  if (mode === 'run') parts.push(`## 这一轮\n这是定时任务「${task}」，用户没在看。自己判断着做完。要用户回答或拍板的事一定用 ask_user（问完就停），不要只写在结果里——结果里的问题用户不会回。做完时最后一条消息用一两句话写结果，用户会在收件箱里看到它。`);
  return parts;
}

/**
 * 打开 bot 的一段会话。
 * mode: chat（和用户聊，接着最近一段或 fresh 开新的）| run（定时运行：fresh 新开，或 sessionFile 接着某一次）
 */
export async function open(bot, { agentDir, mode = 'chat', fresh = false, sessionFile = null, task = '', recent = '', colleagues = '', machine = '', pinned = '', hooks, intern = null }) {
  if (!runtime) throw new Error('pi 还没准备好');
  await keyReady;
  const [provider, ...rest] = bot.model.split('/');
  const found = runtime.getModel(provider, rest.join('/'));
  if (!found) throw new Error(`没有这个模型：${bot.model}`);
  const { model, thinkingLevel } = thinkingConfig(found, bot.effort);
  process.env.MASS_RUN_ID = crypto.randomUUID();
  if (interns.isIntern(bot) && !intern) throw new Error('免费档的模型要按实习生的规矩开');   // 漏了哪个入口也不会把资料带过去
  const cwd = intern ? intern.folder : bot.workdir;
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const dir = mode === 'run' ? bot.runsDir : bot.sessionsDir;
  fs.mkdirSync(dir, { recursive: true });
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    ...(intern ? { noContextFiles: true, noExtensions: true, noSkills: true, noPromptTemplates: true, systemPromptOverride: () => intern.system } : {}),
    appendSystemPromptOverride: base => (intern ? [] : [...base, ...systemAppend(bot, mode, task, recent, colleagues, machine, pinned)]),
    extensionFactories: [geminiEffort(model, thinkingLevel), {
      name: 'mass-boundary',
      hidden: true,
      factory: pi => pi.on('tool_call', async event => {
        const r = await (intern || hooks)?.guard?.(event.toolName, event.input);
        if (r) return { block: true, reason: r.reason, terminate: !!r.terminate };
      }),
    }, {
      name: 'mass-seen',
      hidden: true,
      factory: pi => pi.on('tool_result', async event => {
        if (intern || !hooks?.seen) return;
        let hit = false;
        const content = [];
        for (const c of event.content) { const text = c.type === 'text' ? await hooks.seen(event.input, c.text) : undefined; if (text === undefined || text === c.text) content.push(c); else { hit = true; content.push({ ...c, text }); } }
        if (hit) return { content };
      }),
    }, {
      name: 'mass-brain',
      hidden: true,
      factory: pi => pi.on('before_agent_start', async event => {
        if (intern || event.messageType !== 'user' || !event.prompt || !hooks?.brainFor) return;
        const found = hooks.brainFor(event.prompt);
        if (!found) return;
        return { message: { customType: 'mass-brain', content: `大脑里可能相关的记忆（用不上就不管）：\n${found}`, display: false } };
      }),
    }],
  });
  await loader.reload();
  const sessionManager = sessionFile ? SessionManager.open(sessionFile, dir)
    : fresh ? SessionManager.create(cwd, dir) : SessionManager.continueRecent(cwd, dir);
  const { session } = await createAgentSession({
    cwd, agentDir, model, ...(thinkingLevel ? { thinkingLevel } : {}), modelRuntime: runtime, resourceLoader: loader, sessionManager, settingsManager,
    ...(intern ? { tools: [...INTERN_TOOLS, ...minimaxTools(intern.minimax).map(t => t.def.name)], customTools: internTools(intern) } : { customTools: [...shellTools(cwd, settingsManager), ...(hooks ? massTools(hooks, mode) : [])] }),
  });
  // 接着旧记录开的会话，先前的消息不算这一段
  const from = session.messages.length;
  Object.defineProperty(session, 'usage', { get: () => sumUsage(session.messages.slice(from)) });
  return session;
}

// 把 assistant 消息带的 usage 加起来；input 含缓存写入、不含缓存命中
function sumUsage(messages) {
  const t = { input: 0, output: 0, cacheRead: 0, cost: 0 };
  for (const m of messages) {
    const u = m.role === 'assistant' && m.usage;
    if (!u) continue;
    t.input += (u.input || 0) + (u.cacheWrite || 0);
    t.output += u.output || 0;
    t.cacheRead += u.cacheRead || 0;
    t.cost += u.cost?.total || 0;
  }
  return t;
}

/** 读一个会话文件里的消息（看定时运行的过程用，不打开会话） */
export function readMessages(sessionFile) {
  if (!sessionFile || !fs.existsSync(sessionFile)) return [];
  return fs.readFileSync(sessionFile, 'utf8').split('\n').filter(Boolean)
    .map(line => { try { return JSON.parse(line); } catch { return null; } })
    .filter(e => e?.type === 'message' && e.message?.role !== 'system')
    .map(e => e.message);
}

/** Mass 认识的全部模型，"接口/模型" */
export function knownModels() {
  return Object.entries(cat).flatMap(([p, cfg]) => cfg.models.map(m => `${p}/${m.id}`));
}

/** 这台电脑现在能跑的模型：有这个接口的 key 才算 */
export function runnableModels() {
  return knownModels().filter(m => keyed[m.split('/')[0]]);
}

/** 用 bot 自己的模型做一次不带工具的单问单答（收尾提炼、记忆整理用），返回回答文字 */
export async function ask(bot, { agentDir, system, prompt }) {
  await keyReady;
  const [provider, ...rest] = bot.model.split('/');
  const found = runtime.getModel(provider, rest.join('/'));
  if (!found) throw new Error(`没有这个模型：${bot.model}`);
  const { model, thinkingLevel } = thinkingConfig(found, bot.effort);
  process.env.MASS_RUN_ID = crypto.randomUUID();
  const cwd = bot.dir;
  const loader = new DefaultResourceLoader({
    cwd, agentDir, noContextFiles: true, noExtensions: true, noSkills: true, noPromptTemplates: true, extensionFactories: [geminiEffort(model, thinkingLevel)],
    systemPromptOverride: () => system,
    appendSystemPromptOverride: () => [],
  });
  await loader.reload();
  const { session } = await createAgentSession({ cwd, agentDir, model, ...(thinkingLevel ? { thinkingLevel } : {}), modelRuntime: runtime, resourceLoader: loader, sessionManager: SessionManager.inMemory(cwd), noTools: 'all' });
  try {
    await session.prompt(prompt);
    return session.getLastAssistantText() || '';
  } finally {
    session.dispose();
  }
}

/** 在 bot 跑命令用的那个 shell 里探测命令：跑得通 --version 才算有。返回 { 命令: 版本行 | null } */
export function probeTools(cmds) {
  const script = cmds.map(c => `if command -v ${c} >/dev/null 2>&1 && v=$(${c} ${c === 'ffmpeg' ? '-version' : '--version'} 2>&1 </dev/null) && [ -n "$v" ]; then echo "${c}=$(printf %s "$v" | head -n1)"; else echo "${c}="; fi`).join('\n');
  const cfg = getShellConfig();
  const args = [...cfg.args];
  const env = secretenv.clean(process.env);
  let input = null;
  if (cfg.commandTransport === 'stdin') input = script;
  else if (cfg.commandTransport === 'env') env.PI_BASH_COMMAND = script;
  else args.push(script);
  return new Promise(resolve => {
    const child = execFile(cfg.shell, args, { env, timeout: 30000, windowsHide: true }, (_error, stdout) => {
      const found = Object.fromEntries(cmds.map(c => [c, null]));
      for (const line of String(stdout).split(/\r?\n/)) {
        const i = line.indexOf('=');
        const k = line.slice(0, i);
        if (i > 0 && k in found) found[k] = line.slice(i + 1).trim().slice(0, 60) || null;
      }
      resolve(found);
    });
    if (input != null) { child.stdin.end(input); }
  });
}
