// bot 不许碰小红书：打开、连过去都拦，写稿子提到它不拦。node scripts/offlimits-test.cjs
const path = require('path'), { pathToFileURL } = require('url');
const O = require('../src/offlimits.js'), W = require('../src/webread.js');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name); if (!cond) fail++; };
(async () => {
  for (const c of ['agent-browser tab new --label xhs https://creator.xiaohongshu.com/publish', 'agent-browser open xiaohongshu.com', 'curl -s "https://www.xiaohongshu.com/explore/1"', 'start https://xhslink.com/a/b',
    'Start-Process "https://www.xiaohongshu.com"', 'adb shell monkey -p com.xingin.xhs 1', 'cd a && node -e "fetch(\'https://edith.xiaohongshu.com/api\')"', 'python.exe get.py https://WWW.XIAOHONGSHU.COM/a']) ok(`拦：${c.slice(0, 60)}`, O.check('bash', { command: c }).includes('小红书'));
  for (const c of ['agent-browser open https://mp.weixin.qq.com', 'grep -rn "xiaohongshu.com" kb', 'node xhs.mjs 图单.json 小红书', 'curl https://notxiaohongshu.com', 'echo https://www.xiaohongshu.com/a >> 来源.md']) ok(`不拦：${c.slice(0, 60)}`, O.check('bash', { command: c }) === '');
  ok('看网页的工具也拦', !!O.check('web_fetch', { url: 'https://www.xiaohongshu.com/explore' }) && !!O.check('web_read', { url: 'http://xhslink.com/x' }) && !O.check('web_fetch', { url: 'https://example.com' }));
  ok('写文件提到它不拦', O.check('write', { path: 'a.md', content: 'https://www.xiaohongshu.com/a' }) === '' && O.check('work_log', { text: 'https://www.xiaohongshu.com/a' }) === '');
  const no = await W.check('https://www.xiaohongshu.com/explore', async () => []).then(() => '', e => e.message);
  ok('实习生看网页也拦', no.includes('小红书'));
  const { judge } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'engine', 'agy.mjs')).href);
  const guard = (t, i) => { const r = O.check(t, i); return r ? { reason: r } : null; };
  ok('Antigravity 看网页也问一声', !!(await judge({ name: 'read_url_content', args: { Url: 'https://www.xiaohongshu.com/a' } }, guard)) && !(await judge({ name: 'read_url_content', args: { Url: 'https://example.com' } }, guard)));
  const seed = require('fs').readFileSync(path.join(__dirname, '..', 'src', 'skills-seed.js'), 'utf8').split("{ id: 'publish-xiaohongshu'")[1].split("{ id: 'publish-x'")[0];
  ok('出厂装备只备材料', !/打开发布页|后台的已发布列表|打开正式页，/.test(seed) && seed.includes('不打开'));
  console.log(fail ? `${fail} 项没过` : '全部通过'); process.exit(fail ? 1 : 0);
})();
