// 写进同步数据目录之前，把文字里的 key 换成 ***（进了 git 就删不掉）。要截断的地方先过这里再截：截到一半的 key 匹配不上。
// 两路：这台已知的值原样匹配（主进程用 setSource 给出来，每次现取），加上几种认得出的格式。
const MASK = '***';
const MIN_LEN = 8;   // 比这短的值不拿来匹配，免得把正文打成一片 ***

let source = () => [];
function setSource(fn) { source = fn; }

const FORMATS = [
  // sk-：前面不能接着字母数字（task-、desk-、ask-me 不算），里面要有数字（sk-some-long-name 这种不算）
  [/(?<![A-Za-z0-9_-])sk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/g, MASK],
  [/(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, MASK],
  [/(\bBearer[ \t]+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{12,}/gi, `$1${MASK}`],
  // XXX_KEY=…：带引号的留着引号；值是 $VAR、%VAR% 这种引用的不动
  [/((?<![A-Za-z0-9_])[A-Z0-9_]*_KEY[ \t]*=[ \t]*)(["'])(?![$%])[^"'\r\n]+\2/g, `$1$2${MASK}$2`],
  [/((?<![A-Za-z0-9_])[A-Z0-9_]*_KEY[ \t]*=[ \t]*)(?![$%=*"'])[^\s"'`;,&|)，。；、）]+/g, `$1${MASK}`],
  [/(--api-key(?:=|[ \t]+))(["'])(?![$%])[^"'\r\n]+\2/g, `$1$2${MASK}$2`],
  [/(--api-key=)(?![$%*"'])[^\s"'`;,&|)，。；、）]+/g, `$1${MASK}`],
  // 空格隔开的要像个 key（够长、有数字）：「--api-key parameter」这种说明文字不算
  [/(--api-key[ \t]+)(?=[A-Za-z0-9._~+/=:@-]*\d)[A-Za-z0-9_][A-Za-z0-9._~+/=:@-]{7,}/g, `$1${MASK}`],
];

function known() {
  try {
    // 长的先换：一个值是另一个的前缀时不留半截
    return [...new Set((source() || []).filter(v => typeof v === 'string').map(v => v.trim()).filter(v => v.length >= MIN_LEN))]
      .sort((a, b) => b.length - a.length);
  } catch { return []; }   // 取不到 key 不能让交回写不下去：只剩按格式认
}

/** 取一次当前的 key，返回 v => 脱敏后的 v。字符串、数组、对象都收；对象只动字符串值、不动字段名。一次要过很多段文字时用它 */
function make() {
  const values = known();
  const str = s => {
    for (const v of values) if (s.includes(v)) s = s.split(v).join(MASK);
    for (const [re, to] of FORMATS) s = s.replace(re, to);
    return s;
  };
  const go = v => {
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return v.map(go);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)]));
    return v;
  };
  return go;
}

const redact = v => make()(v);

/** 只用于检测、不改写（交回的附件带不带）：取一次当前的 key，返回 (buf, formats) => 这份字节像不像含密钥。formats 为 false（图片）时只查已知值和私钥头 */
function detector() {
  const clean = make();
  const needles = known().flatMap(v => [Buffer.from(v), Buffer.from(v, 'utf16le'), Buffer.from(v, 'utf16le').swap16()]);
  const PRIVATE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
  return (buf, formats = true) => {
    if (needles.some(n => buf.includes(n))) return true;
    const texts = [buf.toString('latin1')];
    if (buf.includes(0)) texts.push(texts[0].replace(/\0/g, ''));   // 没 BOM 的 UTF-16 里的 ASCII
    const even = buf.subarray(2, buf.length - (buf.length % 2));
    if (buf[0] === 0xff && buf[1] === 0xfe) texts.push(even.toString('utf16le'));
    if (buf[0] === 0xfe && buf[1] === 0xff) texts.push(Buffer.from(even).swap16().toString('utf16le'));
    if (texts.some(t => PRIVATE.test(t))) return true;
    if (!formats) return false;
    texts[0] = buf.toString('utf8');   // 按格式认要用真的字符边界（值到「，」「。」为止）
    return texts.some(t => clean(t) !== t);
  };
}

module.exports = { redact, make, setSource, detector };
