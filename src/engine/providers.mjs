// 模型服务：每家一个 key，模型列表从它们公开的接口取（不用 key），存在本机；没网用上次的。
// 列表里没写的（看不看图、思考档位）用 pi 自带的模型资料补，补不上就当不支持，不给假选项。
import fs from 'node:fs';
import path from 'node:path';
import ais from '../ais.js';

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const MAX_CONTEXT = 200000;   // 有的模型标 100 万：真塞满一次要花很多额度，到 20 万就收拢
const MAX_OUTPUT = 32000;
const DAY = 24 * 3600e3;

// GOAT 套餐里有的模型（https://commandcode.ai/docs/plans/goat ，2026-12-20 抄的；接口不说哪些在套餐里）。
// 只用来标「套餐外」，不拦：套餐会变，点了不行服务自己会报。
const GOAT = new Set(`beam-contributor-free claude-haiku-5-5 claude-sonnet-5-5 crux-alpha-free deepseek-v4-1-flash deepseek-v4-1-flash-fast deepseek-v4-1-flash-ultrafast
deepseek-v4-flash deepseek-v4-flash-fast deepseek-v4-flash-vision-exp deepseek-v4-pro ergo-1-0 flint-v1-1-free gemini-3-7-flash gemini-3-8-flash gemini-helium glm-5 glm-5-1 glm-5-2
glm-5-2-fast glm-5-3 glm-5-3-flash glm-5-3-flashx glm-5-4 glyph-cluster-free gpt-5-6-luna gpt-5-6-sol gpt-6-luna grok-4-5 grok-4-6 grok-4-7 hy4 hy4-flash hy4-preview inkling
inkling-2-mini inkling-2-small inkling-small kimi-k2-5 kimi-k2-6 kimi-k2-7-code kimi-k2-7-code-highspeed kimi-k3 kimi-k3-1-pro ling-3-1-flash ling-3-1-flash-1019 longcat-2-0
mimo-v2-6-flash mimo-v2-6-pro mimo-v2-6-pro-ultraspeed minimax-m2-5 minimax-m2-7 minimax-m3 minimax-m3-1-flash minimax-m4 mistral-5-flash mistral-5-nano mistral-large-4 muse-ember
muse-ember-1-1 muse-spark-1-2 muse-spark-1-3 muse-spark-open nemotron-3-5-super-vl nemotron-3-ultra-550b-a55b ornith-1-5-122b qwen3-6-max-preview qwen3-6-plus qwen3-7-flash
qwen3-7-max qwen3-7-plus qwen3-8-27b qwen3-8-flash qwen3-8-max qwen3-8-max-0902 qwen3-8-max-prime qwen3-8-omni-flash qwen4-max step-3-5-flash step-3-7-flash step-5
subq-savant-1-4 hy3-paid`.split(/\s+/));
const CC_FIRST = new Set(['claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6-luna', 'glm-5-3-flash', 'kimi-k3-1-pro', 'deepseek-v4-1-flash']);

export const slug = id => String(id).toLowerCase().split('/').pop().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const base = x => ({
  name: x.name || x.id,
  contextWindow: Math.min(x.contextWindow || 128000, MAX_CONTEXT),
  maxTokens: Math.min(x.maxTokens || 16384, MAX_OUTPUT),
  cost: x.cost || FREE,
});

// 一直在用的这个照原样留着：没网、列表拉不到时也跑得起来
const DEFAULT_OCGO = {
  id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 128000, maxTokens: 16384, cost: FREE, input: ['text', 'image'],
  // OpenCode Go 上这个模型真实支持的思考强度：off/minimal/medium/xhigh 没有，只有 low/high/max
  reasoning: true,
  thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
  compat: { thinkingFormat: 'deepseek', requiresReasoningContentOnAssistantMessages: true, supportsReasoningEffort: true },
};

const OC_API = { 'chat-completions': 'openai-completions', responses: 'openai-responses', messages: 'anthropic-messages', 'generate-content': 'google-generative-ai' };

/** OpenCode Go 的一条 → pi 的模型；不是聊天的、接口我们不会说的返回 null */
function fromOpenCode(m, known) {
  if (m?.type !== 'chat' || m.capabilities?.tools?.supported === false) return null;
  if (m.id === DEFAULT_OCGO.id) return { ...DEFAULT_OCGO, name: m.name || DEFAULT_OCGO.name };
  const kind = OC_API[m.recommended_api] ? m.recommended_api : Object.keys(m.api || {}).find(k => OC_API[k]);
  if (!kind) return null;
  const api = OC_API[kind];
  const builtin = known.find(k => k.provider === 'opencode-go' && k.id === m.id && k.api === api);
  let url = String(m.api[kind]?.base_url || '');
  if (!/^https:\/\/([a-z0-9-]+\.)*opencode\.ai\//.test(url)) return null;   // key 只往自家地址送
  if (api === 'anthropic-messages') url = url.replace(/\/v1\/?$/, '');   // Anthropic 的 SDK 自己会补 /v1
  const effort = m.capabilities?.reasoning?.effort || [];
  const price = m.cost?.text;
  return {
    id: m.id, api, baseUrl: url,
    ...base({ ...m, contextWindow: m.limit?.context, maxTokens: m.limit?.output, cost: builtin?.cost || (price ? { input: price.input?.price || 0, output: price.output?.price || 0, cacheRead: price.input?.cache?.read || 0, cacheWrite: price.input?.cache?.write || 0 } : FREE) }),
    input: (m.modalities?.input || []).some(x => /^image/.test(x)) ? ['text', 'image'] : ['text'],
    reasoning: !!effort.length,
    ...(effort.length ? { thinkingLevelMap: Object.fromEntries(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(l => [l, effort.includes(l) ? l : null])) } : {}),
    compat: builtin?.compat || (api === 'openai-completions' ? { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' } : {}),
  };
}

/** Command Code 的一条。Claude 只走 /messages，GPT 走 /responses，别的走 /chat/completions */
const GEMINI_LEVELS = { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null, max: null };
function fromCommandCode(m, known) {
  const eps = m?.supported_endpoints || [];
  const s = slug(m.id);
  const gpt = /^gpt-/.test(s), claude = /^claude-/.test(s);
  const api = claude && eps.includes('/messages') ? 'anthropic-messages'
    : gpt && eps.includes('/responses') ? 'openai-responses'
      : eps.includes('/chat/completions') ? 'openai-completions'
        : eps.includes('/messages') ? 'anthropic-messages' : null;
  if (!api) return null;
  const same = known.filter(k => slug(k.id) === s);
  const own = same.find(k => k.provider === (claude ? 'anthropic' : 'openai') && k.api === api);
  const any = own || same[0];
  const root = 'https://api.commandcode.ai/provider';
  const gemini = /^google\//.test(m.id) && api === 'openai-completions';
  const deepseek = /^deepseek\/deepseek-v4\.1-flash/.test(m.id) && api === 'openai-completions';   // 和 OpenCode Go 上是同一个模型，照那边的档位和传法；文档没写收不收
  return {
    id: m.id, api, baseUrl: api === 'anthropic-messages' ? root : `${root}/v1`,
    ...base({ ...m, contextWindow: m.context_length, maxTokens: any?.maxTokens, cost: any?.cost }),
    input: same.length && (own ? [own] : same).every(k => (k.input || []).includes('image')) ? ['text', 'image'] : ['text'],
    // 思考强度怎么传，文档没写；Claude 和 GPT 走的是原厂接口格式，能照原厂的来，别的不列
    // Gemini 照 OpenAI 的 reasoning_effort 给低 / 中 / 高（12-21：用户要和 Antigravity 的 Helium Medium 比）。收不收文档没写，看返回的思考用量
    ...(gemini || deepseek ? { reasoning: true, thinkingLevelMap: gemini ? GEMINI_LEVELS : DEFAULT_OCGO.thinkingLevelMap } : { reasoning: !!own?.reasoning, ...(own?.thinkingLevelMap ? { thinkingLevelMap: own.thinkingLevelMap } : {}) }),
    compat: {
      ...(gemini ? { supportsReasoningEffort: true } : {}),
      ...(deepseek ? DEFAULT_OCGO.compat : {}),
      ...(api === 'anthropic-messages' && own?.compat ? { forceAdaptiveThinking: own.compat.forceAdaptiveThinking, supportsTemperature: own.compat.supportsTemperature } : {}),
      ...(api === 'openai-completions' ? { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' } : {}),
      // 12-23 起每个请求要带会话编号，一段对话一个。pi 按会话发 x-session-affinity / session-id，它都认
      ...(api === 'openai-responses' ? { sessionAffinityFormat: 'openai' } : { sendSessionAffinityHeaders: true, ...(api === 'openai-completions' ? { sessionAffinityFormat: 'openai' } : {}) }),
    },
  };
}

// Google 的 Gemini API（aistudio.google.com 拿的 key，不是订阅）。列表要 key 才给。
// 免费档能用哪几个、每个模型收哪些思考档位：aistudio.google.com/docs/pricing 和 /docs/thinking（2026-12-22 抄的），接口不说
const GEMINI_FREE = /^gemini-(helium|4-hydrogen|3\.8-flash|3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|3-flash-preview|2\.5-flash-lite)$/;
const GEMINI_FIRST = new Set(['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']);
const GEMINI_NOT_CHAT = /image|banana|tts|audio|live|embedding|robotics|computer-use|decision|omni|veo/;
const geminiLevels = id => (id === 'gemini-helium' ? ['minimal', 'low', 'medium', 'high', 'xhigh']
  : /^gemini-4-(neon|hydrogen)/.test(id) ? ['low', 'medium', 'high', 'xhigh']
    : /^gemini-3\.[56]-flash/.test(id) ? ['minimal', 'low', 'medium', 'high'] : ['low', 'medium', 'high']);
function fromGemini(m) {
  const id = String(m?.name || '').replace(/^models\//, '');
  if (!/^gemini-/.test(id) || GEMINI_NOT_CHAT.test(id) || !(m.supportedGenerationMethods || []).includes('generateContent')) return null;
  const levels = m.thinking ? geminiLevels(id) : [];
  return {
    id, api: 'google-generative-ai',
    ...base({ name: m.displayName, contextWindow: m.inputTokenLimit, maxTokens: m.outputTokenLimit }),
    input: ['text', 'image'], reasoning: !!levels.length,
    ...(levels.length ? { thinkingLevelMap: Object.fromEntries(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(l => [l, levels.includes(l) ? l : null])) } : {}),
  };
}

export const PROVIDERS = {
  ocgo: {
    name: 'OpenCode Go', list: 'https://opencode.ai/zen/go/v1/models', convert: fromOpenCode, fallback: [DEFAULT_OCGO],
    first: m => m.id === DEFAULT_OCGO.id || !!m.go?.featured, outside: () => false,
    // OpenCode Go 要认出客户端和会话，不然会拒
    config: { baseUrl: 'https://opencode.ai/zen/go/v1', api: 'openai-completions', headers: { 'User-Agent': 'Mass/0.1', 'x-opencode-session': '$MASS_RUN_ID' } },
  },
  cmdcode: {
    name: 'Command Code', list: 'https://api.commandcode.ai/provider/v1/models', convert: fromCommandCode, fallback: [],
    first: m => CC_FIRST.has(slug(m.id)), outside: m => !GOAT.has(slug(m.id)),
    config: { baseUrl: 'https://api.commandcode.ai/provider/v1', api: 'openai-completions', headers: { 'User-Agent': 'Mass/0.1' } },
  },
  gemini: {
    name: 'Gemini API', list: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', convert: fromGemini, fallback: [],
    auth: key => ({ 'x-goog-api-key': key }), rows: j => j?.models?.map(m => ({ ...m, id: m.name })),
    first: m => GEMINI_FIRST.has(m.id.replace(/^models\//, '')), outside: m => !GEMINI_FREE.test(m.id.replace(/^models\//, '')),   // 套餐外 = 免费档没有，要绑卡
    config: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', api: 'google-generative-ai' },
  },
};

// 用户自己加的那几家（ais.js 的 x-…）。实时列表里的照 pi 的资料补全；pi 不认识的当最普通的聊天模型，不给假档位；列表要不到就用 pi 里它家的
const NOT_CHAT = /embed|rerank|tts|whisper|speech|audio|asr|transcri|moderation|dall-?e|image|flux|stable-diffusion|video|sora|veo|kolors|wan-?\d|cosyvoice|ocr/i;
function ownModels(def, raw, known) {
  const mine = def.from ? known.filter(k => k.provider === def.from) : [], byId = new Map(mine.map(m => [m.id, m]));
  return (raw.length ? raw.filter(m => m?.id && (byId.has(m.id) || !NOT_CHAT.test(m.id))) : mine).map(m => {
    const k = byId.get(m.id);
    if (k) return { id: k.id, api: k.api, baseUrl: k.baseUrl, ...base(k), input: k.input, reasoning: !!k.reasoning, ...(k.thinkingLevelMap ? { thinkingLevelMap: k.thinkingLevelMap } : {}), ...(k.compat ? { compat: k.compat } : {}) };
    const same = known.filter(x => slug(x.id) === slug(m.id));
    return {
      id: m.id, api: def.api, baseUrl: def.base,
      ...base({ name: m.name || m.display_name, contextWindow: m.context_length || m.context_window || m.max_model_len || same[0]?.contextWindow, maxTokens: same[0]?.maxTokens }),
      input: same.length && same.every(x => (x.input || []).includes('image')) ? ['text', 'image'] : ['text'], reasoning: false,
      compat: def.api === 'openai-completions' ? { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens' } : {},
    };
  });
}
/** 换成这几家；返回去掉了哪些 */
export function setOwn(defs) {
  const gone = Object.keys(PROVIDERS).filter(p => PROVIDERS[p].own && !defs.some(d => d.id === p));
  for (const p of Object.keys(PROVIDERS)) if (PROVIDERS[p].own) delete PROVIDERS[p];
  for (const d of defs) PROVIDERS[d.id] = { name: d.name, own: d, list: ais.listUrl(d.api, d.base), ...(d.key ? { auth: key => ais.headers(d.api, key) } : {}), config: { baseUrl: d.base, api: d.api } };
  return gone;
}
/** pi 认识的服务商：{ 编号: { base, api } }。一家有几种接口的取最通用的 */
export function vendorsOf(known) {
  const order = ['openai-completions', 'openai-responses', 'anthropic-messages', 'mistral-conversations'], out = {};
  for (const api of order) for (const m of known) if (m.api === api && !out[m.provider] && /^https:\/\/[^{}]+$/.test(m.baseUrl)) out[m.provider] = { base: m.baseUrl, api };
  return out;
}

const cacheFile = (dir, p) => path.join(dir, `models-${p}.json`);
function readCache(dir, p) {
  try { const c = JSON.parse(fs.readFileSync(cacheFile(dir, p), 'utf8')); return Array.isArray(c.data) ? c : null; } catch { return null; }
}

/** 本机存着的列表 → { provider: { models, first, outside } }。known：pi 自带的全部模型 */
export function catalog(dir, known) {
  const out = {};
  for (const [p, cfg] of Object.entries(PROVIDERS)) {
    const raw = readCache(dir, p)?.data || [];
    if (cfg.own) {   // 二十个以内全列；上百个的先列 8 个，别的在名册里点亮
      const models = [...new Map(ownModels(cfg.own, raw, known).map(m => [m.id, m])).values()];
      out[p] = { models, first: new Set((models.length > 20 ? models.slice(0, 8) : models).map(m => m.id)), outside: new Set() };
      continue;
    }
    const models = [], first = new Set(cfg.fallback.map(m => m.id)), outside = new Set();
    for (const m of raw) {
      let x = null;
      try { x = cfg.convert(m, known); } catch { /* 这条看不懂就跳过 */ }
      if (!x || models.some(y => y.id === x.id)) continue;
      models.push(x);
      if (cfg.first(m)) first.add(x.id);
      if (cfg.outside(m)) outside.add(x.id);
    }
    for (const m of cfg.fallback) if (!models.some(x => x.id === m.id)) models.unshift(m);
    out[p] = { models, first, outside };
  }
  return out;
}

/** 过了一天的列表重新拉。返回有没有变；拉不到就留着旧的。keys：要 key 才给列表的那几家用；only：只拉这一家，拉不到就报错 */
export async function refresh(dir, { fetch = globalThis.fetch, force = false, keys = {}, only = '' } = {}) {
  let changed = false;
  await Promise.all(Object.entries(PROVIDERS).map(async ([p, cfg]) => {
    if ((only && p !== only) || (cfg.auth && !keys[p])) return;
    const old = readCache(dir, p);
    if (!force && old && Date.now() - old.at < DAY) return;
    try {
      const r = await fetch(cfg.list, { headers: { 'User-Agent': 'Mass/0.1', ...cfg.auth?.(keys[p]) }, ...(cfg.auth || cfg.own ? { redirect: 'error' } : {}), signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(cfg.auth && [400, 401, 403].includes(r.status) ? 'key 不对，或者这个地区用不了' : `回了 ${r.status}`);
      const j = await r.json(), data = cfg.rows ? cfg.rows(j) : Array.isArray(j) ? j : j?.data;
      if (!Array.isArray(data) || !data.some(m => m?.id)) throw new Error('列表是空的');
      const tmp = `${cacheFile(dir, p)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), data }));
      fs.renameSync(tmp, cacheFile(dir, p));
      if (JSON.stringify(old?.data) !== JSON.stringify(data)) changed = true;
    } catch (e) { if (only) throw e; console.error('拉模型列表失败', p, e.message); }
  }));
  return changed;
}
