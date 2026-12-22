const { check } = require(process.argv[2] || '../src/boundary.js');
const cwd = 'D:\\MassData\\bots\\b1';
const ctx = { cwd, roots: [cwd, 'D:\\Notes', 'C:\\Users\\me\\Videos\\Astra 6.3'] };
const cases = [
  ['read', { path: 'MEMORY.md' }, null],
  ['write', { path: 'sub/x.md' }, null],
  ['read', { path: 'D:/Mass/src/app.js' }, 'D:\\Mass\\src'],
  ['read', { path: '../b2/MEMORY.md' }, 'D:\\MassData\\bots\\b2'],
  ['read', { path: 'D:\\Notes\\a.md' }, null],
  ['read', { path: 'd:/notes/A.md' }, null],
  ['ls', { path: 'D:/Mass' }, 'D:\\Mass'],
  ['ls', {}, null],
  ['bash', { command: 'ls -la; cat MEMORY.md' }, null],
  ['bash', { command: 'ls D:/Mass | head -50' }, 'D:\\Mass'],
  ['bash', { command: 'cd /d/Mass && cat package.json' }, 'D:\\Mass'],
  ['bash', { command: 'cat ../../../secrets.txt' }, 'D:\\'],
  ['bash', { command: 'cat ~/.ssh/id_rsa' }, null /* checked below */],
  ['bash', { command: 'cd /tmp && echo hi > a.txt && node -e "console.log(1)"' }, null],
  ['bash', { command: 'date "+%Y-%m-%d %H:%M"' }, null],
  ['bash', { command: 'echo a/b | sed s/a/b/ > /dev/null' }, null],
  ['bash', { command: 'cat "D:/Notes/x.md"' }, null],
  ['bash', { command: 'grep -rn foo . --include=*.md' }, null],
  ['edit', { path: 'D:/MassData/bots/b1-evil/x.md' }, 'D:\\MassData\\bots\\b1-evil'],
  ['bash', { command: "node -e \"console.log([...s].length)\"" }, null],
  ['bash', { command: 'echo a...b' }, null],
  ['bash', { command: 'cd .. && ls' }, 'D:\\MassData\\bots'],
  ['bash', { command: 'node -e "t.match(/ /g); s.replace(/\\s/g, 1)"' }, null],
  ['bash', { command: 'ls /c/Users' }, 'C:\\Users'],
  ['bash', { command: 'cd /d && ls' }, 'D:\\'],
  ['schedule_add', { what: 'D:/Mass' }, null],
  ['bash', { command: 'yt-dlp -o "C:\\Users\\me\\Videos\\Astra 6.3\\a.mp4" https://x.com/a/status/1' }, null],
  ['bash', { command: "ls '/c/Users/me/Videos/Astra 6.3/'" }, null],
  ['bash', { command: 'cp a.mp4 "C:/Users/me/Videos/Astra 7/b.mp4"' }, 'C:\\Users\\me\\Videos\\Astra 7'],
  ['bash', { command: 'cat "D:/Notes/x.md" "D:/Mass/y.md"' }, 'D:\\Mass'],
  // 误报放行：盘符不存在、正则片段、heredoc 里的文本
  // 盘符用运行时找出的第一个不存在的（Z: 在有些机器上是真盘）
  ['bash', { command: `ls ${'ZYXWVUTSRQPONMLKJIHGFE'.split('').find(c => !require('fs').existsSync(c + ':\\')) || 'Z'}:\\不存在\\x` }, null],
  ['bash', { command: 'grep -E "~\\/[^\\s]+\\$\\.test" a.js' }, null],
  ['bash', { command: "grep -E '~\\/[^\\s]+\\$\\.test' a.js" }, null],
  ['bash', { command: 'cat > p.cjs <<\'EOF\'\nconst s = "C:\\\\Users\\\\secrets"; t.replace(/~\\/[^\\s]+\\$\\.test/, "")\n// 约 ~ 左右\nEOF\nnode p.cjs' }, null],
  ['bash', { command: 'cat > p.cjs <<\'EOF\'\nx = "~/a/b";\nEOF' }, null],
  ['bash', { command: 'echo a~b' }, null],
  ['bash', { command: 'node -e "t.match(/\\d\\d:\\d\\d/g)"' }, null],
  ['bash', { command: 'agent-browser eval "s.replace(/\\\\d:\\\\d\\\\d/g, 1)"' }, null],
  // 先 cd 再用 ../：从 cd 到的地方算
  ['bash', { command: 'cd "D:/Notes/a" && ls ../img' }, null],
  ['bash', { command: 'cd "D:/Notes/a/b" && cp ../x.png "../../img/y.png"' }, null],
  ['bash', { command: 'cd D:/Notes/a && cd b && ls ../../img' }, null],
  ['bash', { command: 'cd "D:/Notes/a" && ls ../../Secret' }, 'D:\\Secret'],
  ['bash', { command: 'cd "D:/Secret/a" && ls ../b' }, 'D:\\Secret\\a'],
  ['bash', { command: 'ls ../img; cd D:/Notes/a' }, require('path').resolve(cwd, '../img')],
  ['bash', { command: '(cd D:/Notes/a); ls ../img' }, require('path').resolve(cwd, '../img')],
  ['bash', { command: 'cd "$X" && ls ../img' }, require('path').resolve(cwd, '../img')],
  ['powershell', { command: 'Set-Location "D:/Notes/a"; ls ../img' }, null],
  // 仍要拦
  ['bash', { command: 'type D:\\d\\x\\a.txt' }, 'D:\\d\\x'],
  ['bash', { command: 'type \\\\?\\D:\\Secret\\a.txt' }, 'D:\\Secret'],
  ['bash', { command: 'type D:\\data\\a.txt' }, 'D:\\data'],
  ['bash', { command: 'cat ~' }, require('os').homedir()],
  ['bash', { command: 'cat > p.cjs <<\'EOF\'\nfs.readFileSync("D:/Secret/a.txt")\nEOF' }, 'D:\\Secret'],
  ['bash', { command: 'node - <<\'EOF\'\nconsole.log("D:/Secret/a.txt")\nEOF' }, 'D:\\Secret'],
  ['bash', { command: 'python - <<EOF\nopen("C:/Windows/x.ini").read()\nEOF' }, 'C:\\Windows'],
  ['bash', { command: 'node -e "fs.readFileSync(\'D:/x/a.txt\')"' }, 'D:\\x'],
];
let fail = 0;
for (const [tool, input, want] of cases) {
  const r = check(tool, input, ctx);
  const got = r ? r.folder : null;
  const ok = input.command?.includes('~/.ssh') ? !!r : got === want;
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', tool, JSON.stringify(input).slice(0, 60), '→', got);
}
// 没人看着的活：不存在的不问，头一次先让它换做法，再碰同一处才问
{
  const { askGate } = require(process.argv[2] || '../src/boundary.js');
  let t = 0;
  const gate = askGate({ exists: p => !/没有/.test(p), now: () => t, gapMs: 1000 });
  const at = (ms, folder) => { t = ms; return gate({ folder }); };
  for (const [name, got, want] of [
    ['不存在的文件夹：不问', at(0, 'C:\\没有\\Temp'), 'missing'],
    ['不存在的再碰也不问', at(9000, 'C:\\没有\\Temp'), 'missing'],
    ['真有的头一次：先不问', at(10000, 'D:\\Secret'), 'first'],
    ['同一口气里又碰：还不问', at(10200, 'D:\\Secret'), 'first'],
    ['碰别的文件夹：各算各的', at(12000, 'D:\\Other'), 'first'],
    ['又来碰同一处：问', at(13000, 'd:\\secret\\'), 'ask'],
  ]) { if (got !== want) fail++; console.log(got === want ? 'ok  ' : 'FAIL', name, got); }
}
// Claude Code 存下来的长返回：自己的能读，别的一概照拦
{
  const os = require('os'), path = require('path');
  const wd = 'D:\\Program Files (x86)\\Mass\\data\\bots\\b1', pj = path.join(os.homedir(), '.claude', 'projects');
  const c = (tool, p, own = true) => !!check(tool, tool === 'bash' ? { command: `cat "${p}"` } : { path: p }, { cwd: wd, roots: [wd], ownOutputs: own });
  const mine = path.join(pj, 'D--Program-Files--x86-Mass-data-bots-b1', 's1');
  for (const [name, got, want] of [
    ['自己的长返回', c('read', path.join(mine, 'tool-results', 't.txt')), false],
    ['命令里读', c('bash', path.join(mine, 'tool-results', 't.txt')), false],
    ['写进去照拦', c('write', path.join(mine, 'tool-results', 't.txt'), false), true],
    ['聊天记录照拦', c('read', path.join(pj, 'D--Program-Files--x86-Mass-data-bots-b1', 's1.jsonl')), true],
    ['绕出去照拦', c('read', mine + '\\tool-results\\..\\..\\s1.jsonl'), true],
    ['别的 bot 照拦', c('read', path.join(pj, 'D--Program-Files--x86-Mass-data-bots-b12', 's1', 'tool-results', 't.txt')), true],
    ['.claude 设置照拦', c('read', path.join(os.homedir(), '.claude', 'settings.json')), true],
  ]) { if (got !== want) fail++; console.log(got === want ? 'ok  ' : 'FAIL', name); }
}
// 整个盘、把 Mass 自己的大文件夹包进去的：不拿去问用户
{
  const { tooWide } = require(process.argv[2] || '../src/boundary.js');
  const holds = ['D:\\Program Files (x86)\\Mass\\data', 'D:\\Program Files (x86)\\Mass\\data\\bots', 'D:\\Mass\\local', ''];
  for (const [p, want] of [['D:\\', true], ['d:', true], ['C:\\', true], ['D:\\Mass', true], ['D:\\mass\\local\\', true], ['D:\\Program Files (x86)\\Mass\\data\\bots', true],
    ['D:\\Program Files (x86)\\Mass\\data\\brand', false], ['D:\\Mass\\local\\editorial-media\\w1', false], ['D:\\Mass\\local2', false], ['D:\\FlamencoShared\\编辑部', false]]) {
    const got = tooWide(p, holds); if (got !== want) fail++; console.log(got === want ? 'ok  ' : 'FAIL', '太大的不问', p, got);
  }
}
console.log(fail ? `${fail} failed` : 'all passed');
