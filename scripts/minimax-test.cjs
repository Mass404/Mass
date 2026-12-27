// node scripts/minimax-test.cjs —— 不连真的 MiniMax：用假的 fetch 看发出去的对不对、回来的怎么处理
const fs = require('fs'), os = require('os'), path = require('path');
const minimax = require('../src/minimax.js');
const gear = require('../src/skills.js'), seed = require('../src/skills-seed.js');
let bad = 0;
const ok = (n, c) => { console.log((c ? 'ok  ' : 'FAIL') + ' ' + n); if (!c) bad++; };
const err = async f => { try { await f(); return ''; } catch (e) { return e.message; } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-'));
let sent = [], next = { body: {} }, k = 'sk-mm-secret';
const api = minimax.make({ key: () => k, fetch: async (url, o) => { sent.push({ url, o, body: JSON.parse(o.body) }); if (next.throw) throw next.throw; return { ok: (next.status || 200) < 400, status: next.status || 200, text: async () => next.raw ?? JSON.stringify(next.body) }; } });
const inside = f => f.startsWith(dir);
const bot = minimax.forBot(api, { cwd: dir, guard: (t, i) => (inside(i.path) ? null : { reason: `${i.path} 不在能用的文件夹里` }) });
(async () => {
  next = { body: { base_resp: { status_code: 0 }, data: { audio: Buffer.from('MP3!').toString('hex') }, extra_info: { audio_length: 2500, usage_characters: 8 } } };
  let r = await bot.speech({ text: '你好世界', voice: 'v1', file: 'out/a.mp3' });
  ok('配音存成文件', fs.readFileSync(path.join(dir, 'out/a.mp3'), 'utf8') === 'MP3!' && r.includes('2.5 秒') && r.includes('8 字符'));
  ok('发到国内站、带 key', sent[0].url === 'https://api.minimax.cn/v1/t2a_v2' && sent[0].o.headers.Authorization === 'Bearer sk-mm-secret' && sent[0].body.voice_setting.voice_id === 'v1' && sent[0].body.model === 'speech-2.8-hd');
  ok('回话里没有 key', !r.includes('secret'));
  sent = [];
  ok('不覆盖已有文件，也不发请求', (await err(() => bot.speech({ text: 'x', voice: 'v1', file: 'out/a.mp3' }))).includes('已经有这个文件') && !sent.length);
  ok('文件夹外不让写，也不发请求', (await err(() => bot.speech({ text: 'x', voice: 'v1', file: path.join(os.tmpdir(), 'x.mp3') }))).includes('不在') && !sent.length);
  ok('扩展名不对', (await err(() => bot.speech({ text: 'x', voice: 'v1', file: 'a.exe' }))).includes('.mp3') && !sent.length);
  ok('没音色、太长', (await err(() => bot.speech({ text: 'x', file: 'b.mp3' }))).includes('音色') && (await err(() => bot.speech({ text: '字'.repeat(10000), voice: 'v', file: 'b.mp3' }))).includes('一万字') && !sent.length);
  fs.writeFileSync(path.join(dir, 'ref.jpg'), 'JPG');
  next = { body: { data: [{ b64_json: Buffer.from('PNG!').toString('base64'), size: '2048x1152', revised_prompt: '改写过' }] } };
  r = await bot.image({ prompt: '一只狗', file: 'dog.png', ratio: '16:9' });
  ok('出图', fs.readFileSync(path.join(dir, 'dog.png'), 'utf8') === 'PNG!' && r.includes('2048x1152') && sent[0].url.endsWith('/v1/images/generations') && sent[0].body.aspect_ratio === '16:9' && sent[0].body.n === 1);
  await bot.image({ prompt: '换成夜晚', file: 'dog2.png', refs: ['ref.jpg'] });
  ok('带参考图走改图', sent[1].url.endsWith('/v1/images/edits') && sent[1].body.images[0].image_url === 'data:image/jpeg;base64,' + Buffer.from('JPG').toString('base64'));
  sent = [];
  ok('文件夹外的参考图不发', (await err(() => bot.image({ prompt: 'x', file: 'c.png', refs: [path.join(os.tmpdir(), 'secret.png')] }))).includes('不在') && !sent.length);
  next = { body: { base_resp: { status_code: 2049, status_msg: 'invalid api key' } } };
  ok('key 不对说人话', (await err(() => api.voices())).includes('重新填'));
  next = { status: 402, body: { error: { type: 'x', message: 'insufficient balance (1008)' } } };
  ok('没余额说人话', (await err(() => bot.image({ prompt: 'x', file: 'd.png' }))).includes('充值') && !fs.existsSync(path.join(dir, 'd.png')));
  next = { body: { data: [{ error: { code: '1027', message: 'unsafe' } }] } };
  ok('单张没过审核', (await err(() => bot.image({ prompt: 'x', file: 'd.png' }))).includes('内容审核'));
  next = { status: 502, raw: '<html>' };
  ok('回了网页不崩', (await err(() => api.voices())).includes('502'));
  next = { throw: Object.assign(new Error('t'), { name: 'TimeoutError' }) };
  ok('超时提醒别重试', (await err(() => bot.image({ prompt: 'x', file: 'd.png' }))).includes('别马上重试'));
  next = { body: { system_voice: [{ voice_id: 'zh_a', voice_name: '少女', description: ['中文', '女'] }, { voice_id: 'en_b', voice_name: 'Lady', description: ['English'] }], voice_cloning: [{ voice_id: 'my1', description: [] }] } };
  ok('音色能筛，克隆的排前', (await bot.voices({ find: '中文 女' })).startsWith('zh_a') && (await bot.voices({})).startsWith('my1'));
  k = ''; sent = [];
  ok('没填 key', (await err(() => api.voices())).includes('还没填') && !sent.length);

  // 装备：老数据里的职业第一次带上，用户卸掉后不再加回来
  const d = path.join(dir, 'data'); gear.ensure(d);
  const jf = path.join(d, 'gear/jobs.json'), jobs = () => JSON.parse(fs.readFileSync(jf, 'utf8')), of = id => jobs().find(j => j.id === id).gear;
  fs.rmSync(path.join(d, 'gear/make-voice'), { recursive: true }); fs.rmSync(path.join(d, 'gear/minimax-image'), { recursive: true });
  fs.writeFileSync(jf, JSON.stringify(jobs().map(j => ({ ...j, gear: j.gear.filter(g => !['make-voice', 'minimax-image'].includes(g)) }))));
  gear.ensure(d);
  ok('老数据补上', of('video').includes('make-voice') && of('artist').includes('minimax-image') && fs.existsSync(path.join(d, 'gear/make-voice/GEAR.md')));
  fs.writeFileSync(jf, JSON.stringify(jobs().map(j => ({ ...j, gear: j.gear.filter(g => g !== 'make-voice') })))); gear.ensure(d);
  ok('卸掉后不加回来', !of('video').includes('make-voice'));
  ok('种子里没有重复编号', new Set(seed.GEAR.map(g => g.id)).size === seed.GEAR.length);

  // 工具：带了装备才有
  const { minimaxTools, massTools } = await import('../src/engine/tools.mjs');
  ok('没装备就没工具', !minimaxTools(undefined).length && ![...massTools({ work: null }, 'chat').keys()].some(n => n.startsWith('minimax')));
  ok('只带配音就只有配音', minimaxTools({ voices() {}, speech() {} }).map(t => t.def.name).join() === 'minimax_voices,minimax_speech');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
