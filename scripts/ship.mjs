// 发一版：代码都提交了 → 跑全部测试 → 版本号加一 → 提交、打标签、推上去 → GitHub 打包发布（.github/workflows/release.yml）→ 等它发好。
// node scripts/ship.mjs（或 npm run ship）；要跳版本号就写在后面：node scripts/ship.mjs 1.0.0。Mass 的「代码仓库」页点「发版」跑的也是它。
// 随时能停、能再来一次：推上去之前什么都没公开；没推成就退回原样，测过的代码不重测；推完再跑一次就是接着等 GitHub。
// 「» 」开头的行是现在做到哪，「✗ 」开头的行是为什么停（src/shiprun.js 认这两样）。
import { execFileSync, execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), BRANCH = 'main', PKG = ['package.json', 'package-lock.json'];
const { say: plain } = createRequire(import.meta.url)('../src/repos.js');
const WEB = process.env.MASS_SHIP_WEB || 'https://github.com', API = process.env.MASS_SHIP_API || 'https://api.github.com';   // 测试里换成假的
const EVERY = Number(process.env.MASS_SHIP_EVERY) || 60e3, GIVE_UP = Number(process.env.MASS_SHIP_GIVE_UP) || 45 * 60e3;   // 不登录问 GitHub，一小时最多 60 次
const say = t => console.log(`» ${t}`);
class Stop extends Error {}
const stop = t => { throw new Stop(t); };

const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' };   // 要登录就报错说清楚，不弹窗卡在那里
const run = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1048576 }).trimEnd();   // 开头的空格要留：git status 用它表示「没暂存」
const git = (...args) => { try { return run(...args); } catch (e) { return stop(plain(e.stderr || e.message)); } };
const tryGit = (...args) => { try { return run(...args); } catch { return null; } };

const version = () => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
/** 逢 9 进位：0.2.9 → 0.3.0，0.9.9 → 1.0.0 */
const after = v => { let [a, b, c] = v.split('.').map(Number); if (++c > 9) { c = 0; if (++b > 9) { b = 0; a++; } } return [a, b, c].join('.'); };
const remoteTag = v => git('ls-remote', '--tags', 'origin', `refs/tags/v${v}`).split(/\s/)[0];
/** 没提交的：改过的都算；新文件只算会进安装包、会影响测试的那几个文件夹 */
const loose = () => run('status', '--porcelain', '--no-renames', '-z', '-uall').split('\0').filter(Boolean)
  .map(l => ({ kind: l.slice(0, 2), file: l.slice(3) })).filter(f => f.kind !== '??' || /^(src|scripts|assets|build|tools|\.github)\/|^package(-lock)?\.json$/.test(f.file)).map(f => f.file);
const clean = why => { const l = loose(); if (l.length) stop(`${why}：${l.slice(0, 3).join('、')}${l.length > 3 ? ` 等 ${l.length} 个` : ''}`); };
/** 退回改版本号之前。只退自己做的那条提交 */
function undo(v) { tryGit('tag', '-d', `v${v}`); git('reset', '-q', '--soft', 'HEAD~1'); git('restore', '--staged', '--worktree', ...PKG); }

async function test() {
  const seen = path.join(root, '.cache', 'shipped-tests.json'), head = git('rev-parse', 'HEAD');
  try { if (JSON.parse(fs.readFileSync(seen, 'utf8')).commit === head) return say('这份代码测过了'); } catch { /* 还没测过 */ }
  const file = path.join(root, 'scripts', 'test.mjs'), all = execFileSync(process.execPath, [file, '--list'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim().split('\n').length;
  say(`跑测试 0/${all}`);
  const bad = []; let n = 0, rest = '';
  const code = await new Promise(done => {
    const child = spawn(process.execPath, [file], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.setEncoding('utf8').on('data', d => {
      const lines = (rest + d).split('\n'); rest = lines.pop();
      for (const l of lines) { console.log(l); if (/^(过|没过) /.test(l)) say(`跑测试 ${++n}/${all}`); const m = /^重跑还是没过\s+(.+?)\s+\d+s/.exec(l); if (m) bad.push(m[1]); }
    });
    child.on('error', () => done(-1)); child.on('close', done);
  });
  if (code) stop(`测试没过：${bad.join('、') || '没跑完'}`);
  if (git('rev-parse', 'HEAD') !== head) stop('跑测试的时候代码又变了，再发一次');
  clean('跑测试的时候又有改动');
  fs.mkdirSync(path.dirname(seen), { recursive: true }); fs.writeFileSync(seen, JSON.stringify({ commit: head }));
}

function push(v) {
  say(`推 ${v}`);
  execSync(`npm version ${v} --no-git-tag-version --ignore-scripts`, { cwd: root, stdio: 'ignore', windowsHide: true });
  git('commit', '-q', '-m', v, '--', ...PKG);
  try { git('tag', `v${v}`); git('push', '-q', '--atomic', 'origin', `HEAD:refs/heads/${BRANCH}`, `refs/tags/v${v}`); } catch (e) {
    let there = ''; try { there = remoteTag(v); } catch { /* 连不上 */ }
    if (there) return;   // 其实推上去了，只是没等到回话
    undo(v); stop(`没推上去，已经退回原样：${e.message}`);
  }
}

/** 等 GitHub 发好。连不上不算没成，接着等 */
async function wait(v) {
  http.setGlobalProxyFromEnv?.();   // 设了代理的电脑照着走
  const { owner, repo } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).build.publish[0], t0 = Date.now(), page = `${WEB}/${owner}/${repo}/actions`;
  const get = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(20000), cache: 'no-store', headers: { 'User-Agent': 'mass-ship' } }); return r.ok ? await r.text() : ''; } catch { return ''; } };
  say(`${v} 推上去了，等 GitHub 打包`);
  for (;;) {
    if (/^version: (.+)$/m.exec(await get(`${WEB}/${owner}/${repo}/releases/latest/download/latest.yml`))?.[1].trim() === v) return say(`${v} 发好了`);
    let job = null; try { job = JSON.parse(await get(`${API}/repos/${owner}/${repo}/actions/runs?event=push&branch=v${v}&per_page=1`)).workflow_runs[0]; } catch { /* 没连上，或者还没开始 */ }
    if (job?.status === 'completed' && job.conclusion !== 'success') stop(`GitHub 打包没成，点开看，能在那里重跑：${job.html_url}`);
    if (Date.now() - t0 > GIVE_UP) stop(`推上去了，但一直没等到发好，去看一眼：${job?.html_url || page}`);
    const min = Math.round((Date.now() - t0) / 60e3); if (min) say(`${v} ${job ? 'GitHub 在打包' : '等 GitHub 打包'}，${min} 分钟了`);
    await new Promise(r => setTimeout(r, EVERY));
  }
}

try {
  const want = process.argv[2]; if (want && !/^\d+\.\d+\.\d+$/.test(want)) stop('版本号写成 1.2.3 这样');
  if (tryGit('symbolic-ref', '--short', 'HEAD') !== BRANCH) stop(`要在 ${BRANCH} 分支上发`);
  clean('还有没提交的');
  say('看看远程'); git('fetch', '-q', 'origin', BRANCH);
  let now = version();
  const [behind, ahead] = git('rev-list', '--left-right', '--count', `origin/${BRANCH}...HEAD`).split(/\s+/).map(Number);
  // 上次停在「改了版本号、还没推」：退回去重来
  if (ahead && git('log', '-1', '--format=%s') === now && git('diff', '--name-only', 'HEAD~1', 'HEAD').split('\n').every(f => PKG.includes(f)) && !remoteTag(now)) { undo(now); now = version(); }
  if (behind) stop('那边有新提交，先拉取');
  const last = remoteTag(now);
  if (last && tryGit('rev-list', '--count', `${last}..HEAD`) === '0') await wait(now);   // 没有新东西：上次推完没等到的，接着等
  else {
    const v = want || after(now); if (remoteTag(v)) stop(`${v} 已经发过了`);
    await test(); push(v); await wait(v);
  }
} catch (e) { console.error(`✗ ${e instanceof Stop ? e.message : e.stack}`); process.exitCode = 1; }
