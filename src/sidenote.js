// 用户在 bot 干活的时候说话：当场送到，后面附一句怎么接（12-22 用户：说了「发掉了」「回话呀」，编辑闷头检查一句不回）。
// 以前排在队里，要等它整件做完才看得到。附的这句只给 bot 看，显示、收尾提炼、搜大脑时去掉。
const HEAD = '〔Mass 附注：', RE = /(?:(?:^|\n\n)\s*〔Mass 附注：[^〕]*〕\s*)+$/;
const add = (text, note) => `${text}\n\n${HEAD}${String(note).replace(/〕/g, '」')}〕`;
const strip = text => String(text ?? '').replace(RE, '');
/** 整句都是附注：不是用户说的，界面上不显示 */
const only = text => !strip(text).trim() && String(text ?? '').includes(HEAD);

const DONE = '他说已经做完、已经发了的，就当是真的，不要再去打开网页核对。';
/** 这段对话正忙着，插进来的 */
const BUSY = `用户在你干活的时候说的。现在就用一两句话回他这句，再看要不要接着做。${DONE}他像是在催或者不满，就停下手上的活，先说清楚做到哪了。`;
/** 对话空着，但它另有一件活在跑 */
const other = title => `你另有一件活正在跑：「${String(title || '').slice(0, 60)}」。用户这句已经原样转给那边了。要是说的就是那件活，你只用一两句话回他，不要自己动手做，也不要检查。${DONE}浏览器现在归那件活用，这边不要开。`;
/** 转给那件活的 */
const relay = text => `用户在对话里说了这句。说的是你这件活就照着调整，${DONE}和这件活无关就不用理：\n${text}`;

module.exports = { add, strip, only, BUSY, other, relay };
