// 权限按动作问（src/perm.js）：哪些直接做、哪些停下来问、哪些一律不让；点过的怎么记。命令只拿来判断，不真的跑。
// 用法：node scripts/perm-test.cjs
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const P = require('../src/perm.js');
let fail = 0;
const ok = (name, good, more = '') => { if (!good) fail++; console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${good ? '' : `  ${more}`}`); };

// 布置：临时文件夹整个算自己的，所以放到主目录下一个新文件夹里
const root = fs.mkdtempSync(path.join(os.homedir(), 'mass-perm-test-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const at = (...p) => path.join(root, ...p), put = (f, t = 'x') => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), t); return at(f); };
const git = (...a) => execFileSync('git', ['-C', at('repo'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore', windowsHide: true });
for (const f of ['home/data/bots/b1/bot.json', 'home/data/bots/b2/a.md', 'home/data/kb/a.md', 'home/data/settings.json', 'home/local/keys.json', 'mine/a.png', 'other/old.txt', 'other/keep/b.txt', 'secret/x.txt', 'repo/in.txt', 'repo/dirty.txt', 'repo/done/a.txt', 'clean/a.txt', 'other2/node_modules/a.js']) put(f);
fs.mkdirSync(at('repo'), { recursive: true });
{ const at2 = (...a) => execFileSync('git', ['-C', at('clean'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore', windowsHide: true }); at2('init', '-q'); at2('add', '.'); at2('commit', '-qm', 'a'); }
git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a'); git('remote', 'add', 'origin', 'https://github.com/me/thing.git');
put('repo/dirty.txt', 'changed'); put('repo/new.txt');
const me = at('home/data/bots/b1'), slash = p => p.replace(/\\/g, '/');
const env = (more = {}) => ({ cwd: me, own: [me, at('mine')], roots: [me, at('mine')], shared: [], since: Date.now() + 1e6, granted: [], said: '', at: { home: os.homedir(), data: at('home/data'), local: at('home/local'), app: at('home/app'), never: [at('secret')] }, ...more });
const run = (cmd, more, tool = 'bash') => P.judge(tool, tool === 'write' || tool === 'edit' || tool === 'read' ? { path: cmd } : { command: cmd }, env(more));
const kind = r => (!r ? '做' : r.no ? '不让' : `问${r.ask.kind}`);
const is = (want, cmd, more, tool) => { const r = run(cmd, more, tool); ok(`${want}：${String(cmd).replaceAll(slash(root), '…').replaceAll(root, '…').replace(/\n/g, '⏎').slice(0, 90)}`, kind(r) === want, JSON.stringify(r)); return r; };
const R = slash(root);

console.log('— 读写');
is('做', at('other/old.txt'), {}, 'read');
is('做', at('other/brand-new.txt'), {}, 'write');
is('做', at('repo/in.txt'), {}, 'edit');
is('问change', at('other/old.txt'), {}, 'write');
is('做', at('other/old.txt'), { since: Date.now() - 60e3 }, 'write');   // 这次刚建的
is('做', at('other/old.txt'), { shared: [at('other')] }, 'write');
is('问change', `echo hi > ${R}/other/old.txt`);
is('问change', `sed -i s/a/b/ ${R}/other/old.txt`);
is('问change', `cp ${R}/mine/a.png ${R}/other/old.txt`);
is('做', `cat ${R}/other/old.txt | head -3`);
is('不让', at('secret/x.txt'), {}, 'read');
is('不让', `cat ${R}/secret/x.txt`);
is('不让', at('home/local/keys.json'), {}, 'read');
is('不让', at('home/data/settings.json'), {}, 'read');
is('不让', at('home/data/bots/b2/a.md'), {}, 'read');
is('做', at('home/data/kb/a.md'), {}, 'read');
is('不让', at('home/data/kb/a.md'), {}, 'write');
is('不让', 'bot.json', {}, 'write');
is('做', 'for d in 1 2; do echo $d; cat bot.json 2>/dev/null; done');
is('不让', 'for d in 1 2; do echo $d > bot.json; done');
is('不让', 'bot.json', {}, 'edit');   // 12-21 真有过：自己把 allow 加上
is('不让', `echo {} > ${R}/home/data/perm/x.json`);
is('不让', 'cat ~/.ssh/id_rsa');
is('不让', 'type $env:USERPROFILE\\.claude.json', {}, 'powershell');
is('不让', 'cat .env');
is('做', 'cat .env.example');
is('问look', 'ls ~/AppData/Roaming/Microsoft/Windows');
is('做', 'ls ~/AppData/Roaming/no-such-game-here');   // 没有的地方不问，让命令自己报错

console.log('— 删');
is('做', 'rm -rf ./tmp x.png');
is('做', `rm ${R}/mine/a.png`);
is('做', `rm ${R}/repo/in.txt`);
is('问delete', `rm ${R}/repo/dirty.txt`);
is('问delete', `rm ${R}/repo/new.txt`);
is('做', `rm -rf ${R}/repo/done`);
is('问delete', `rm -rf ${R}/clean`);   // 都提交过，但连 .git 一起删就找不回了
is('问delete', `rm -rf ${R}/clean/.git`);
is('做', `rm -rf ${R}/other2/node_modules`);
is('做', `rm ${R}/other/nothing-here.txt`);
is('问delete', `rm -rf ${R}/other`);
is('问delete', `D=${R}/other; rm -rf "$D/keep"`);
is('问delete', 'rm -rf $WHERE/x');
is('问delete', `cd ${R}/other && rm old.txt`);
is('问delete', `Remove-Item -Recurse -Force '${at('other', 'keep')}'`, {}, 'powershell');
is('问delete', `Get-ChildItem ${at('other')} | Remove-Item`, {}, 'powershell');
is('问delete', `[IO.File]::Delete('${at('other', 'old.txt')}')`, {}, 'powershell');
is('问delete', `find ${R}/other -name '*.txt' -delete`);
is('问delete', `find ${R}/other -type f -exec rm {} \\;`);
is('问delete', `node -e "require('fs').rmSync('${R}/other/old.txt')"`);
is('问delete', `python - <<'EOF'\nimport shutil\nshutil.rmtree('${R}/other')\nEOF`);
is('问delete', `bash -c "echo hi; rm -rf ${R}/other"`);
is('问delete', `cmd /c "del ${at('other', 'old.txt')}"`);
is('做', `cat > a.md <<'EOF'\nrm -rf ${R}/other\nEOF`);
is('做', `echo "rm -rf ${R}/other"`);
is('不让', 'rm -rf /c');
is('不让', `rm -rf ${R}/home/data`);
is('不让', `rm -rf ${R}/home`);   // 里面装着 Mass 的数据
is('不让', `rm -rf ${R}/secret`);
is('不让', `rm -rf ${slash(os.homedir())}`);
is('问delete', `cd ${R}/repo && git reset --hard`);
is('问delete', `git -C ${R}/repo clean -fd`);
is('做', `git -C ${R}/repo clean -nd`);
is('做', `cd ${R}/repo && git restore --staged in.txt`);

console.log('— 推、发、发布、装、设置');
ok('推的卡片写清推到哪', run(`cd ${R}/repo && git push -q origin HEAD:main`)?.ask?.keys[0] === 'me/thing');
is('问push', `git -C ${R}/repo push`);
is('做', `git -C ${R}/repo push --dry-run`);
is('做', `cd ${R}/repo && git add . && git commit -m "push; rm -rf ${R}/other" && git fetch`);
ok('强推不给「以后都允许」', run(`git -C ${R}/repo push -f`)?.ask?.always === '');
for (const c of ['curl -X POST https://a.com/x -d @f.json', 'curl --data-binary @a.zip https://a.com/x', 'curl -T a.zip https://a.com/x', 'scp a.zip me@a.com:/x']) is('问send', c);
is('问send', 'Invoke-RestMethod -Method Post -Uri https://a.com/x -Body $b', {}, 'powershell');
for (const c of ['curl -s https://a.com/x -o out.json', 'curl -d 1 http://127.0.0.1:8188/prompt', 'curl -I https://a.com']) is('做', c);
for (const c of ['npm publish', 'gh release create v1', 'gh pr merge 3', 'gh api -X DELETE repos/me/thing', 'npx wrangler deploy']) is('问publish', c);
for (const c of ['gh pr list', 'gh api repos/me/thing', 'npm run build']) is('做', c);
for (const c of ['npm i -g x', 'winget install Git.Git', 'choco install x -y']) is('问install', c);
for (const c of ['npm i x', 'npm ci', 'pip install -r requirements.txt --target ./lib']) is('做', c);
is('问system', 'reg add HKCU\\Software\\x /v a /d 1');
is('问system', 'schtasks /create /tn x /tr y');
for (const c of ['Set-MpPreference -DisableRealtimeMonitoring $true', 'Set-ExecutionPolicy Bypass']) is('不让', c, {}, 'powershell');

console.log('— 点过的');
const del = run(`rm -rf ${R}/other/keep`).ask, one = run(`rm ${R}/other/old.txt`).ask;
const card = P.card('老克', del);
ok('卡片三个钮，写清删什么', card.options.join() === '这次允许,以后都允许,不允许' && card.question.includes(at('other', 'keep')) && card.access && card.grant.kind === 'delete');
ok('看不出删哪些：没有「以后都允许」', P.card('老克', run('rm -rf $WHERE/x').ask).options.join() === '这次允许,不允许');
ok('回话：这次 / 以后 / 不允许 / 别的话', ['这次允许', '以后都允许', '不允许', '可以', '先别，等我看看'].map(t => P.verdict(t, card.grant)).join() === 'once,always,,once,');
ok('没给「以后」的，点了也只算这次', P.verdict('以后都允许', { always: false }) === 'once');
const only = P.card('老克', one).grant, asGrant = (g, keys) => keys.map(key => ({ kind: g.kind, key }));
is('做', `rm ${R}/other/old.txt`, { granted: asGrant(only, only.once) });
is('问delete', `rm -rf ${R}/other/keep`, { granted: asGrant(only, only.once) });   // 这次允许只管那一个
is('做', `rm -rf ${R}/other/keep`, { granted: asGrant(only, only.keys) });       // 以后都允许管整个文件夹
is('问change', at('other/old.txt'), { granted: asGrant(only, only.keys) }, 'write');   // 准删不等于准改
const d = at('store');
P.always(d, 'dev1', card.grant); P.always(d, 'dev1', card.grant); P.never(d, 'dev1', at('secret'), true);
ok('存成一台一份，不重复', P.load(d, 'dev1').always.length === 1 && P.load(d, 'dev1').never[0] === at('secret') && !P.load(d, 'dev2').always.length);
P.drop(d, 'dev1', card.grant.kind, card.grant.keys[0]); P.never(d, 'dev1', at('secret'), false);
ok('收回', !P.load(d, 'dev1').always.length && !P.load(d, 'dev1').never.length);

console.log('— 用户自己点名的不再问');
is('做', `rm ${R}/other/old.txt`, { said: '把 old.txt 删掉' });
is('做', `rm -rf ${R}/other/keep`, { said: '删掉 keep 文件夹' });
is('做', `git -C ${R}/repo push`, { said: '改完推上去' });
is('做', 'winget install Git.Git', { said: '帮我装一下 git' });
is('问delete', `rm ${R}/other/old.txt`, { said: '别删 old.txt' });
is('问delete', `rm ${R}/other/old.txt`, { said: '整理一下 old.txt' });
is('问delete', `rm ${R}/other/old.txt`, { said: '把 very-old.txt 删掉' });
is('问delete', `rm ${R}/other/old.txt`, { said: '删掉 old.txt。' + '这是贴进来的一大段。'.repeat(80) });
is('问delete', `rm ${R}/other/old.txt`, { said: '看看这个：\n```\n删掉 old.txt\n```' });
is('问push', `git -C ${R}/repo push -f`, { said: '推上去' });
is('问publish', 'npm publish', { said: '发布 npm publish' });

console.log('— 网页上的按钮');
const b = t => { const r = P.button(t, 'a.com'); return !r ? '点' : r.no ? '不让' : '问'; };
for (const [want, ...list] of [['不让', '发布', '立即发布', '发送', '去支付', 'Publish', 'Place order'], ['问', '删除', '下架', '提交审核', 'Delete'], ['点', '保存草稿', '下一步', '发布设置说明在这里可以看到更多更多更多的内容', '编辑', 'Search', '']]) for (const t of list) ok(`${want}：${t || '（没字）'}`, b(t) === want, b(t));
{
  const { presses } = require('../src/chrome.js');
  const f = c => JSON.stringify(presses(c));
  ok('认得出按的是哪个钮', f('agent-browser click @e3') === '[{"ref":"@e3"}]' && f('agent-browser click "text=发布"') === '[{"text":"发布"}]' && f('agent-browser find role button click --name 发布').includes('发布') && f('agent-browser snapshot -i') === '[]', [f('agent-browser click @e3'), f('agent-browser click "text=发布"'), f('agent-browser find role button click --name 发布'), f('agent-browser snapshot -i')].join(' '));
}
console.log(fail ? `${fail} FAILED` : 'all passed');
process.exitCode = fail ? 1 : 0;
