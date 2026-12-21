// 编辑部的稿件（12-21 用户定）：主笔交稿 → 用户在稿件页审 → 编辑配图、填好发布页 → 用户亲手点发布。
// 稿件就是厂牌项目里一件「事」：主笔 work_log 提交一版正文，用户通过 / 打回都记在事上，发出去的链接是编辑记的「动手」。
// 文稿另存一份到 GitHub 的私有仓库 MassEditorial：只放文字（正文、状态、各平台链接），不放图片和视频。
// 仓库是从事里生成的存档：每次先对齐远端，再把这些稿件重写一遍，有变化才提交、推送。所以两台谁推都一样，不会冲突。
// 图片、视频在本机的素材目录（本机数据/editorial-media/<事>），发完由用户点「清理」删掉。
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const projects = require('./projects');

const REPO = 'MassEditorial';

/** 一件事是不是稿件：有提交过正文 */
const isPiece = w => (w.events || []).some(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action);

/** 稿件的现状：最新一版正文、谁交的、审到哪一步、发到了哪些平台 */
function pieceOf(w) {
  const subs = (w.events || []).filter(e => e.kind === '提交' && e.ref?.hash && !e.ref?.action);
  const last = subs[subs.length - 1];
  const st = projects.pieceStatus(w);
  const links = [];
  for (const e of w.events || []) if (e.kind === '动手' && e.ref?.url && e.ref?.platform && !links.some(l => l.platform === e.ref.platform)) links.push({ platform: String(e.ref.platform), url: String(e.ref.url) });
  const rejected = !st.approved && (w.events || []).slice((w.events || []).indexOf(last) + 1).some(e => e.who === '你' && e.kind === '返工');
  const cleaned = (w.events || []).some(e => e.who === '你' && e.ref?.cleaned);
  const stage = !last ? '' : links.length ? '已发布' : st.approved ? '已通过' : rejected ? '打回了' : '待你审';
  return { text: last?.text || '', by: last?.who || '', version: subs.length, at: last?.at || '', approved: st.approved, stage, links, cleaned };
}

const safe = s => String(s || '').replace(/[\\/:*?"<>|#\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
/** 仓库里的文件名：按开事的日期 + 事的编号（改标题不会多出一份） */
const fileOf = w => `稿件/${String(w.createdAt || '').slice(0, 10) || '未知日期'}-${w.id}.md`;

function render(w) {
  const p = pieceOf(w);
  const head = [
    `# ${w.title}`,
    '',
    `- 状态：${p.stage}${w.status === 'done' ? '（事已完成）' : ''}`,
    `- 第 ${p.version} 版，${p.by} 交的`,
    ...p.links.map(l => `- ${l.platform}：${l.url}`),
    '',
    '---',
    '',
  ];
  return head.join('\n') + p.text.trim() + '\n';
}

/** 本机的素材目录（不同步、不进仓库） */
const mediaDir = (localDir, workId) => path.join(localDir, 'editorial-media', String(workId).replace(/[^\w-]/g, ''));

function git(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: dir, windowsHide: true, timeout: 120000, encoding: 'utf8' }, (error, out, err) => {
      if (error) reject(new Error(String(err || out || error.message).trim().split('\n').slice(-2).join(' ')));
      else resolve(String(out));
    });
  });
}

/**
 * 把稿件写进文稿仓库并推上去。transport：github.js 的 transport（fetch(dir) / push(dir)）。
 * 推送被拒（另一台刚推过）就重来一次。返回 { changed }。
 */
async function archive({ dir, transport, works, device = '' }) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['config', 'user.name', `Mass (${device || '本机'})`]);
  await git(dir, ['config', 'user.email', 'mass@localhost']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  for (let attempt = 0; attempt < 2; attempt++) {
    await transport.fetch(dir);
    const remote = await git(dir, ['rev-parse', '-q', '--verify', 'refs/remotes/origin/main']).then(s => s.trim(), () => '');
    if (remote) await git(dir, ['reset', '-q', '--hard', remote]);
    for (const w of works.filter(isPiece)) {
      const f = path.join(dir, fileOf(w));
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, render(w));
    }
    if (!fs.existsSync(path.join(dir, 'README.md'))) fs.writeFileSync(path.join(dir, 'README.md'), '# 编辑部文稿\n\nMass 编辑部自动存的文稿：每篇一个文件，写着状态和发出去的链接。只放文字，不放图片和视频。\n');
    await git(dir, ['add', '-A']);
    const dirty = (await git(dir, ['status', '--porcelain'])).trim();
    if (!dirty) return { changed: false };
    await git(dir, ['commit', '-q', '-m', `稿件 ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`]);
    const r = await transport.push(dir);
    if (r.code === 0) return { changed: true };
    if (!/rejected|non-fast-forward|fetch first/i.test(r.err || '')) throw new Error('推不上去：' + String(r.err || '').trim().split('\n').pop());
  }
  throw new Error('推不上去：另一台一直在推，过会儿再试');
}

module.exports = { REPO, isPiece, pieceOf, fileOf, render, mediaDir, archive, safe };
