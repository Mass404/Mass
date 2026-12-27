// 收请求正文。12-27 用户：1 MB 太小了。经 Mass 往外面传文件（网站发布那种）整个塞在一次请求里：单个文件 25 MB，编码后 33 MB。
// 超了不掐线：掐了对方只看到「断了」，不知道为什么。剩下的不存、读完，回 null，让调用的人说清楚。
const MAX = 64 * 1048576;
const TOO_BIG = `一次最多传 ${MAX / 1048576} MB，这次超了，分几次传`;

/** 正文文字；超过 max 字节给 null；对方半路断了不会回来 */
const read = (req, max = MAX) => new Promise(resolve => {
  let size = 0, chunks = [];
  req.on('data', c => { size += c.length; if (size > max) chunks = null; else chunks.push(c); });
  req.on('end', () => resolve(chunks && Buffer.concat(chunks).toString('utf8')));
});

module.exports = { MAX, TOO_BIG, read };
