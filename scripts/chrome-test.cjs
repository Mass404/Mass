// 用用户自己的 Chrome：哪些命令不让跑、用户自己的页看不见也动不了、开关状态。node scripts/chrome-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const C = require('../src/chrome.js');
let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };

const T = [
  { tabId: 't1', targetId: 'A'.repeat(32), label: null, url: 'https://mail.google.com/mail/u/0', title: '我的邮箱' },
  { tabId: 't2', targetId: 'B'.repeat(32), label: 'x', url: 'https://x.com/compose/articles', title: '写文章' },
  { tabId: 't3', targetId: 'C'.repeat(32), label: null, url: 'https://x.com/preview', title: '预览' },
  { tabId: 't4', targetId: 'D'.repeat(32), label: null, url: 'https://mp.weixin.qq.com/a', title: '公众号' },
];
const at = { tabs: () => T, mine: new Set(['D'.repeat(32)]) };
const no = c => C.refuse(c, at);
(async () => {
const pass = ['agent-browser snapshot -i', 'agent-browser tab list', 'agent-browser tab', 'agent-browser tab new --label xhh https://a.b', 'agent-browser tab x && agent-browser eval "document.title"',
  'agent-browser tab close x', 'agent-browser tab t2', 'agent-browser tab t3', 'agent-browser tab t4', 'agent-browser tab close t4', 'agent-browser fill @e1 "close cookies --session"', 'agent-browser click @e3; ls',
  'agent-browser eval "x.close()"', 'agent-browser storage local', 'agent-browser upload @e1 "D:\\a b\\c.png"', 'echo 关掉 agent-browser 之前', 'git status', 'node place.mjs place a.json x --tab t2', 'agent-browser tab keep live t2'];
for (const c of pass) ok(`能跑：${c.slice(0, 60)}`, await no(c) === '', await no(c));
const stop = [['agent-browser close', '断开'], ['cd a && agent-browser close --all', '断开'], ['agent-browser.exe close', '断开'], ['agent-browser cookies get --json > c.json', '登录'], ['agent-browser state save a.json', '登录'],
  ['agent-browser --session mine open https://a.b', '--session'], ['agent-browser --cdp 9222 tab list', '--cdp'], ['agent-browser --no-auto-connect open a', '--no-auto-connect'], ['agent-browser connect 9222', 'connect'],
  ['agent-browser tab new https://a.b', '短名'], ['agent-browser tab t1', '用户自己开的'], ['agent-browser tab close t1', '用户自己开的'], ['agent-browser tab close t3', '用户自己开的'], ['agent-browser tab close', '哪个'],
  ['agent-browser tab ' + 'A'.repeat(32), '用户自己开的'], ['agent-browser set viewport 1280 2000', '窗口'], ['unset AGENT_BROWSER_AUTO_CONNECT; agent-browser open a', 'AGENT_BROWSER_'], ['X=$(agent-browser cookies get)', '登录'],
  ['agent-browser snapshot | head; agent-browser tab t1', '用户自己开的'], ['"D:/x/agent-browser" close', '断开']];
for (const [c, why] of stop) ok(`不让跑：${c.slice(0, 60)}`, (await no(c)).includes(why), await no(c));
ok('查不到标签页：不放行没短名的', (await C.refuse('agent-browser tab t1', { tabs: () => null })).includes('tab list') && await C.refuse('agent-browser tab x', { tabs: () => null }) === '');

const text = '  [t1] 我的邮箱 - https://mail.google.com/mail/u/0\n→ [t2] x 写文章 - https://x.com/compose/articles\n  [t3] 预览 - https://x.com/preview\n  [t4] 公众号 - https://mp.weixin.qq.com/a\n';
const h = await C.hideTabs('agent-browser tab list', text, at);
ok('列表里没有用户自己的页', !/邮箱|google/.test(h) && /写文章/.test(h) && /公众号/.test(h) && /另有 2 个/.test(h), h);
const hj = await C.hideTabs('agent-browser tab list --json', JSON.stringify({ data: { tabs: T } }), at);
ok('JSON 也一样', !/google/.test(hj) && JSON.parse(hj).data.tabs.length === 2, hj);
ok('别的命令的输出不动', await C.hideTabs('cat a.txt', text, at) === text);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-chrome-'));
ok('没装', C.state(dir, '') === 'none');
ok('开关没开', C.state(dir, 'x') === 'off');
fs.writeFileSync(path.join(dir, 'Local State'), JSON.stringify({ devtools: { remote_debugging: { 'user-enabled': true } } }));
ok('开关开了、Chrome 没开', C.state(dir, 'x') === 'closed');
fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), '9222\n/devtools/browser/x');
ok('能接', C.state(dir, 'x') === 'on');
fs.rmSync(dir, { recursive: true, force: true });
  // 转存成文件再读就绕过遮挡了
  for (const c of ['agent-browser tab list > a.txt', 'agent-browser tab list 2>&1 | cat -A', 'x=$(agent-browser tab list); echo $x', '{ agent-browser tab; } > a.txt', 'agent-browser tab list --json | jq .', 'bash -c "agent-browser tab list > a"']) ok(`不让转存：${c}`, (await C.refuse(c, { tabs: () => [] })).includes('单独跑'));
  for (const c of ['agent-browser tab list 2>&1', 'agent-browser tab list --json 2>/dev/null', 'agent-browser tab list || echo x']) ok(`照常能跑：${c}`, await C.refuse(c, { tabs: () => [] }) === '');
  // 接上：弹窗只活 20 秒，要一遍遍试到用户点
  const ASK = 'Chrome is waiting for remote-debugging approval on port 9222.';
  const trial = async (answers, wait) => { let t = 0, told = 0, n = 0; const r = await C.connect('x', { wait, now: () => t, onAsk: () => told++, run: async () => { const [ms, text] = answers[Math.min(n++, answers.length - 1)]; t += ms; return text; } }); return [r, told, n]; };
  ok('本来就连着：不提醒', JSON.stringify(await trial([[50, '']])) === '["",0,1]');
  ok('第三次弹窗才点：只提醒一次，接上', JSON.stringify(await trial([[20000, ASK], [20000, ASK], [5000, '']])) === '["",1,3]');
  ok('点了不允许：不再弹', JSON.stringify(await trial([[3000, ASK]])) === '["no",0,1]');
  ok('一直没人点：到时候停', JSON.stringify(await trial([[20000, ASK]], 60000)) === '["late",1,3]');
  ok('没回话也算在等', JSON.stringify(await trial([[30000, 'the command reached the daemon but no response came back'], [100, '']])) === '["",1,2]');
  ok('别的毛病：让命令自己去报', (await trial([[100, 'No running Chrome']]))[0] === '');
console.log(fail ? `\n${fail} 个没过` : '\n全过');
process.exit(fail ? 1 : 0);
})();
