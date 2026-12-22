// 模型服务：公开列表 → pi 的模型；真开一次请求（假的 fetch），看地址、key、会话编号对不对。
const fs = require('fs'), os = require('os'), path = require('path');
const { pathToFileURL } = require('url');
let bad = 0;
const ok = (name, cond, more) => { if (!cond) bad++; console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : more ?? ''); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-prov-')), agentDir = path.join(tmp, 'agent'), work = path.join(tmp, 'work');
fs.mkdirSync(work);
const oc = (id, api, url, extra = {}) => ({ id, type: 'chat', name: id, modalities: { input: ['text', 'image/png'] }, capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ['low', 'high'] } }, limit: { context: 1000000, output: 384000 }, api: { [api]: { base_url: url } }, recommended_api: api, go: { featured: false }, ...extra });
const OC = [
  oc('deepseek-v4.1-flash', 'chat-completions', 'https://opencode.ai/inference/go/openai/v1', { go: { featured: true } }),
  oc('glm-5.4', 'chat-completions', 'https://opencode.ai/inference/go/openai/v1'),
  oc('brand-new', 'messages', 'https://opencode.ai/inference/go/anthropic/v1', { go: { featured: true }, modalities: { input: ['text'] } }),
  oc('grok-4.7', 'responses', 'https://opencode.ai/inference/go/openai/v1'),
  oc('stolen', 'chat-completions', 'https://evil.example/v1'),
  { id: 'jev-1.14', type: 'decision', api: { systemone: {} }, recommended_api: 'systemone' },
];
const cc = (id, ...eps) => ({ id, name: id, context_length: 1000000, supported_endpoints: eps });
const CC = [cc('claude-sonnet-5-5', '/messages'), cc('claude-opus-5-5', '/messages'), cc('gpt-6-luna', '/chat/completions', '/responses'), cc('deepseek/deepseek-v4.1-flash', '/chat/completions', '/responses', '/messages'), cc('google/gemini-helium', '/chat/completions', '/responses'), cc('zai-org/GLM-5.2', '/chat/completions'), cc('x/unheard-of', '/chat/completions'), cc('x/none', '/systemone')];
const gm = (id, methods = ['generateContent'], thinking = true) => ({ name: `models/${id}`, displayName: id, inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: methods, thinking });
const GM = [gm('gemini-helium'), gm('gemini-4-neon'), gm('gemini-3.8-flash'), gm('gemini-embedding-2', ['embedContent']), gm('gemini-3.1-flash-image'), gm('gemma-4')];
let listDown = false, sent = [], listed = null;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url || input), headers = new Headers(init?.headers || input?.headers);
  if (/googleapis\.com\/v1beta\/models\?/.test(url)) { listed = { url, key: headers.get('x-goog-api-key') }; return listed.key === 'BAD' ? new Response('{}', { status: 400 }) : Response.json({ models: GM }); }
  if (/\/models$/.test(url)) return listDown ? new Response('', { status: 503 }) : Response.json({ data: /opencode/.test(url) ? OC : CC });
  sent.push({ url, h: Object.fromEntries(headers), body: JSON.parse(init?.body || '{}') });
  return new Response('{"error":{"message":"到此为止","type":"x"}}', { status: 400, headers: { 'content-type': 'application/json' } });
};
const bot = model => ({ name: 't', duty: '', model, dir: work, workdir: work, roots: [work], memoryPath: path.join(work, 'M.md'), sessionsDir: path.join(work, 's'), runsDir: path.join(work, 'r') });
(async () => {
  const P = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'pi.mjs')).href);
  await P.init({ agentDir, keys: { ocgo: 'K-OC' } });
  ok('没列表：原来那个模型照样在', P.knownModels().join() === 'ocgo/deepseek-v4.1-flash');
  ok('拉列表：有变化', await P.refreshModels() === true);
  ok('一天内不重拉', await P.refreshModels() === false);
  ok('同样的列表不算变化', await P.refreshModels({ force: true }) === false);
  const all = P.knownModels();
  ok('两家都在；不是聊天的、地址不是自家的、接口不会说的不收', all.join() === 'ocgo/deepseek-v4.1-flash,ocgo/glm-5.4,ocgo/brand-new,ocgo/grok-4.7,cmdcode/claude-sonnet-5-5,cmdcode/claude-opus-5-5,cmdcode/gpt-6-luna,cmdcode/deepseek/deepseek-v4.1-flash,cmdcode/google/gemini-helium,cmdcode/zai-org/GLM-5.2,cmdcode/x/unheard-of', all.join());
  ok('没 key 的那家不算能跑', P.runnableModels().every(m => m.startsWith('ocgo/')) && P.runnableModels().length === 4);
  ok('看图：按列表和已有资料，不知道的当看不了', P.canSee('ocgo/glm-5.4') && !P.canSee('ocgo/brand-new') && P.canSee('cmdcode/claude-sonnet-5-5') && !P.canSee('cmdcode/zai-org/GLM-5.2') && !P.canSee('cmdcode/x/unheard-of'));
  const ef = P.modelEfforts();
  ok('思考档位：列表写了的照列表', ef['ocgo/glm-5.4']?.join() === 'low,high');
  ok('思考档位：Command Code 给 Claude、GPT、Gemini（低中高）和 DeepSeek（低高最高）', !!ef['cmdcode/claude-sonnet-5-5'] && !!ef['cmdcode/gpt-6-luna'] && ef['cmdcode/deepseek/deepseek-v4.1-flash']?.join() === 'low,high,max' && ef['cmdcode/google/gemini-helium']?.join() === 'low,medium,high', JSON.stringify(ef['cmdcode/google/gemini-helium']));
  ok('默认只列推荐的', P.firstModels().join() === 'ocgo/deepseek-v4.1-flash,ocgo/brand-new,cmdcode/claude-sonnet-5-5,cmdcode/gpt-6-luna,cmdcode/deepseek/deepseek-v4.1-flash', P.firstModels().join());
  ok('GOAT 外的标出来', P.outsideModels().join() === 'cmdcode/claude-opus-5-5,cmdcode/x/unheard-of,cmdcode/x/none' || P.outsideModels().join() === 'cmdcode/claude-opus-5-5,cmdcode/x/unheard-of', P.outsideModels().join());
  await P.setKey('cmdcode', 'K-CC');
  ok('填了 key 就能跑', P.runnableModels().length === all.length);
  const go = async (model, effort = '') => { sent = []; await P.ask({ ...bot(model), effort }, { agentDir, system: 's', prompt: 'p' }).catch(() => {}); return sent[0] || { h: {}, body: {} }; };
  const key = r => r.h.authorization?.replace('Bearer ', '') || r.h['x-api-key'];
  for (const [m, url, k] of [
    ['ocgo/deepseek-v4.1-flash', 'https://opencode.ai/zen/go/v1/chat/completions', 'K-OC'],
    ['ocgo/glm-5.4', 'https://opencode.ai/inference/go/openai/v1/chat/completions', 'K-OC'],
    ['ocgo/brand-new', 'https://opencode.ai/inference/go/anthropic/v1/messages', 'K-OC'],
    ['ocgo/grok-4.7', 'https://opencode.ai/inference/go/openai/v1/responses', 'K-OC'],
    ['cmdcode/claude-sonnet-5-5', 'https://api.commandcode.ai/provider/v1/messages', 'K-CC'],
    ['cmdcode/gpt-6-luna', 'https://api.commandcode.ai/provider/v1/responses', 'K-CC'],
    ['cmdcode/deepseek/deepseek-v4.1-flash', 'https://api.commandcode.ai/provider/v1/chat/completions', 'K-CC'],
  ]) {
    const r = await go(m);
    ok(`${m}：地址、key、模型名`, r.url?.split('?')[0] === url && key(r) === k && r.body.model === m.split('/').slice(1).join('/'), JSON.stringify([r.url, key(r), r.body.model]));
    const sid = m.startsWith('ocgo') ? r.h['x-opencode-session'] : r.h['x-session-affinity'] || r.h['session-id'] || r.h.session_id;
    ok(`${m}：带会话编号`, /^[0-9a-z-]{20,}$/i.test(sid || ''), JSON.stringify(r.h));
  }
  // 同一段对话几次请求编号一样，另一段不一样；两段同时开着也不串
  const open = () => P.open(bot('cmdcode/deepseek/deepseek-v4.1-flash'), { agentDir, mode: 'chat', fresh: true, hooks: null });
  const a = await open(), b = await open(); sent = [];
  await a.prompt('1').catch(() => {}); await b.prompt('2').catch(() => {}); await a.prompt('3').catch(() => {});
  const ids = sent.map(r => r.h['x-session-affinity']);
  ok('会话编号：一段对话一个，同时开着不串', ids.length === 3 && ids[0] && ids[0] === ids[2] && ids[0] !== ids[1], ids.join());
  a.dispose(); b.dispose();
  const hi = await go('cmdcode/claude-sonnet-5-5', 'high');
  ok('Claude 选了强度会带上', JSON.stringify(hi.body.output_config || hi.body.thinking || '').includes('high'), JSON.stringify(Object.keys(hi.body)));
  const gm = await go('cmdcode/google/gemini-helium', 'medium'), g0 = await go('cmdcode/google/gemini-helium');
  ok('Gemini 选了中档带 reasoning_effort，不选不带', gm.body.reasoning_effort === 'medium' && !('reasoning_effort' in g0.body), JSON.stringify([gm.body.reasoning_effort, g0.body.reasoning_effort]));
  const d1 = await go('cmdcode/deepseek/deepseek-v4.1-flash', 'high'), d0 = await go('cmdcode/deepseek/deepseek-v4.1-flash');
  ok('DeepSeek 选了高档带上，不选和以前一样', d1.body.reasoning_effort === 'high' && d1.body.thinking?.type === 'enabled' && !('reasoning_effort' in d0.body) && !('thinking' in d0.body), JSON.stringify([d1.body.reasoning_effort, d1.body.thinking, d0.body.thinking]));
  // Gemini API：没 key 不去要列表；填了才拉，key 走请求头、只送谷歌
  ok('Gemini：没 key 时不拉、不列', !listed && !P.knownModels().some(m => m.startsWith('gemini/')));
  await P.setKey('gemini', 'BAD');
  ok('Gemini：key 不对说得清楚', /key 不对/.test(await P.refreshModels({ force: true, only: 'gemini' }).then(() => '', e => e.message)));
  await P.setKey('gemini', 'K-GM');
  ok('Gemini：填了 key 拉到列表', await P.refreshModels({ force: true, only: 'gemini' }) === true && listed.key === 'K-GM' && !listed.url.includes('K-GM'));
  const gl = P.runnableModels().filter(m => m.startsWith('gemini/'));
  ok('Gemini：只收能聊天的', gl.join() === 'gemini/gemini-helium,gemini/gemini-4-neon,gemini/gemini-3.8-flash', gl.join());
  ok('Gemini：免费档没有的标出来，默认只列推荐的', P.outsideModels().filter(m => m.startsWith('gemini/')).join() === 'gemini/gemini-4-neon' && P.firstModels().filter(m => m.startsWith('gemini/')).join() === 'gemini/gemini-helium,gemini/gemini-3.8-flash');
  ok('Gemini：档位照官方表', P.modelEfforts()['gemini/gemini-helium']?.join() === 'minimal,low,medium,high,xhigh' && P.modelEfforts()['gemini/gemini-3.8-flash']?.join() === 'low,medium,high');
  for (const id of ['gemini-helium', 'gemini-3.8-flash']) {
    const r = await go(`gemini/${id}`, 'medium'), t = r.body.generationConfig?.thinkingConfig;
    ok(`Gemini ${id}：地址、key、中档`, r.url?.startsWith(`https://generativelanguage.googleapis.com/v1beta/models/${id}:`) && !r.url.includes('K-GM') && r.h['x-goog-api-key'] === 'K-GM' && t?.thinkingLevel === 'MEDIUM' && !('thinkingBudget' in t), JSON.stringify([r.url, t]));
  }
  ok('Gemini：不选档位就不带', !(await go('gemini/gemini-helium')).body.generationConfig?.thinkingConfig);
  const mark = P.knownModels().length;
  listDown = true;
  ok('拉不到：留着上次的', await P.refreshModels({ force: true }) === false && P.knownModels().length === mark);
  const files = fs.readdirSync(agentDir).map(f => fs.statSync(path.join(agentDir, f)).isFile() ? fs.readFileSync(path.join(agentDir, f), 'utf8') : '').join('');
  ok('key 不落盘', !/K-OC|K-CC|K-GM/.test(files));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
