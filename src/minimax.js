// MiniMax：配音、音色列表、出图。国内站 api.minimax.cn，和海外站的账号、key 不通用。
// 接口说明：platform.minimax.cn/docs/api-reference 的 speech-t2a-http、voice-management-get、image-generation-h3-generations / -edits（2026-12-21 看的）
// 音乐接口 2026-08-20 起不收新用户，没接。
const fs = require('fs');
const path = require('path');
const HOST = 'https://api.minimax.cn';

// 错误码 → 用户看得懂、知道该干什么的话
const WHY = {
  1002: 'MiniMax 限流了，过一分钟再试', 1039: 'MiniMax 限流了，过一分钟再试', 2056: 'MiniMax 套餐用量到上限了', 2062: 'MiniMax 套餐限流了，过一会再试',
  1004: 'MiniMax 不认这个 key，去「AI」页重新填', 2049: 'MiniMax 不认这个 key，去「AI」页重新填',
  1008: 'MiniMax 余额不够了，要用户去充值', 2053: 'MiniMax 积分不够了，要用户去充值', 2067: 'MiniMax 套餐额度用完了', 2061: 'MiniMax 套餐不含这个模型', 2068: 'MiniMax 套餐不含这个模型',
  1026: '提示词没过 MiniMax 的内容审核，换个说法', 1027: '出来的结果没过 MiniMax 的内容审核，换个说法', 2054: '没有这个音色，先用 minimax_voices 查', 2064: 'MiniMax 那边太忙，过一会再试',
};
const fail = (code, msg) => new Error(`${WHY[code] || 'MiniMax 没做成'}（${[code, msg].filter(Boolean).join(' ')}）`);

/** key：函数，每次现取。fetch、host 测试时换 */
function make({ key, fetch, host = HOST }) {
  async function post(url, body, ms) {
    const k = key();
    if (!k) throw new Error('还没填 MiniMax 的 key。请用户在「AI」页里填');
    let r;
    try { r = await fetch(host + url, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? 'MiniMax 一直没回。它可能已经做完并计费了，别马上重试，先告诉用户' : `连不上 MiniMax：${e.message}`); }
    const raw = await r.text();
    let j;
    try { j = JSON.parse(raw); } catch { throw new Error(`MiniMax 回了看不懂的东西（HTTP ${r.status}）`); }
    const code = j.base_resp?.status_code;
    if (code) throw fail(code, j.base_resp.status_msg);
    if (!r.ok || j.error) { const m = String(j.error?.message || `HTTP ${r.status}`); throw fail(Number(/\((\d{4})\)\s*$/.exec(m)?.[1]) || '', m); }
    return j;
  }

  /** 能用的音色；q 按名字、编号、说明筛 */
  async function voices(q = '') {
    const j = await post('/v1/get_voice', { voice_type: 'all' }, 30e3);
    const all = [...(j.voice_cloning || []).map(v => ({ ...v, own: '克隆的' })), ...(j.voice_generation || []).map(v => ({ ...v, own: '自己生成的' })), ...(j.system_voice || [])]
      .map(v => ({ id: v.voice_id, name: v.voice_name || '', about: [].concat(v.description || []).join('；'), own: v.own || '' }));
    const w = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(v => w.every(x => `${v.id} ${v.name} ${v.about} ${v.own}`.toLowerCase().includes(x)));
  }

  /** 念一段字，返回 { data, seconds, chars } */
  async function speech({ text, voice, model = 'speech-2.8-hd', speed, emotion, language, format = 'mp3' }) {
    text = String(text || '').trim();
    if (!text) throw new Error('没给要念的字');
    if (text.length >= 10000) throw new Error('一次最多一万字，分几段来');
    if (!voice) throw new Error('没给音色，先用 minimax_voices 查');
    const j = await post('/v1/t2a_v2', {
      model, text, stream: false, output_format: 'hex',
      voice_setting: { voice_id: voice, speed: speed || 1, vol: 1, pitch: 0, ...(emotion ? { emotion } : {}) },
      audio_setting: { sample_rate: 44100, format, channel: 1, ...(format === 'mp3' ? { bitrate: 256000 } : {}) },
      language_boost: language || 'auto',
    }, 180e3);
    if (!j.data?.audio) throw new Error('MiniMax 没给声音');
    return { data: Buffer.from(j.data.audio, 'hex'), seconds: (j.extra_info?.audio_length || 0) / 1000, chars: j.extra_info?.usage_characters || 0 };
  }

  /** 出一张图；refs 是参考图路径，给了就在它们的基础上改。返回 { data, size, prompt } */
  async function image({ prompt, refs = [], ratio, area = '2K', fast = false, format = 'png' }) {
    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('没给画面描述');
    if (refs.length > 16) throw new Error('参考图最多 16 张');
    const images = refs.map(f => {
      const ext = path.extname(f).slice(1).toLowerCase().replace('jpg', 'jpeg');
      if (!['png', 'jpeg', 'webp'].includes(ext)) throw new Error(`参考图只收 png、jpg、webp：${f}`);
      return { image_url: `data:image/${ext};base64,${fs.readFileSync(f).toString('base64')}` };
    });
    const j = await post(images.length ? '/v1/images/edits' : '/v1/images/generations', {
      model: fast ? 'MiniMax-H3-Image-Highspeed' : 'MiniMax-H3-Image', prompt, ...(images.length ? { images } : {}),
      aspect_ratio: ratio || 'auto', area, n: 1, response_format: 'b64_json', output_format: format,
    }, 610e3);
    const d = j.data?.[0];
    if (!d?.b64_json) throw fail(d?.error?.code || '', d?.error?.message || '没给图');
    return { data: Buffer.from(d.b64_json, 'base64'), size: d.size || '', prompt: d.revised_prompt || '' };
  }
  return { voices, speech, image };
}

/** 给 bot 的三个动作：路径要在它能用的文件夹里（guard 就是命令行、写文件用的那道），已有的文件不覆盖 */
function forBot(api, { cwd, guard }) {
  const at = (tool, p) => {
    if (!p) throw new Error('没给文件路径');
    const f = path.resolve(cwd, String(p)), no = guard(tool, { path: f, file_path: f });
    if (no) throw new Error(no.reason);
    return f;
  };
  const target = (p, exts) => {
    const f = at('write', p), ext = path.extname(f).slice(1).toLowerCase();
    if (!exts.includes(ext)) throw new Error(`文件名要以 .${exts.join(' / .')} 结尾`);
    if (fs.existsSync(f)) throw new Error(`已经有这个文件了，换个名字：${f}`);
    return { f, ext };
  };
  const put = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  return {
    async voices(a) {
      const l = await api.voices(a.find);
      return l.length ? l.slice(0, 60).map(v => `${v.id}  ${v.name}${v.own ? `（${v.own}）` : ''}  ${v.about}`).join('\n') + (l.length > 60 ? `\n还有 ${l.length - 60} 个，用 find 再筛` : '') : '没有对得上的音色';
    },
    async speech(a) {
      const { f, ext } = target(a.file, ['mp3', 'wav', 'flac']);
      const r = await api.speech({ ...a, model: a.fast ? 'speech-2.8-turbo' : 'speech-2.8-hd', format: ext });
      put(f, r.data);
      return `存好了：${f}（${r.seconds.toFixed(1)} 秒，计费 ${r.chars} 字符）`;
    },
    async image(a) {
      const { f, ext } = target(a.file, ['png', 'jpg', 'jpeg', 'webp']);
      const r = await api.image({ ...a, refs: (a.refs || []).map(p => at('read', p)), format: ext });
      put(f, r.data);
      return `存好了：${f}${r.size ? `（${r.size}）` : ''}。打开看过再交${r.prompt ? `。它实际用的描述：${r.prompt.slice(0, 600)}` : ''}`;
    },
  };
}

module.exports = { make, forBot };
