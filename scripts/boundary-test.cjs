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
  // 仍要拦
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
console.log(fail ? `${fail} failed` : 'all passed');
