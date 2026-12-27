// 一次性搬家（12-27 用户：岗位、装备、办公室收掉）：岗位名变成 bot 身上的标签，岗位说明、补充、边界、说话变成规矩，装备变成常用的技能。
// 只认还没搬过的（bot.json 里没有 label 和 rules）。旧字段原样留着：另一台还是旧版时照旧能读。两台各搬一次，结果一样。
const fs = require('./fsturn');
const path = require('path');
const skills = require('./skills');
const interns = require('./interns');

// 旧的边界和说话是编号，换成原来写给 bot 的那句话
const LIMITS = {
  readonly: '只读、只查，不写也不改任何文件。',
  'no-system': '不改 PATH、注册表、防火墙、计划任务，不提权；要改就交给用户。',
  'ask-first': '花钱、发消息、发布、删除之前先问用户。',
  'no-publish': '发帖、发视频只把内容填好、标签选好就停下，发布按钮由用户亲手点。',
  'no-root': '不列也不读 C:\\、D:\\ 这种盘根目录，只在给定的文件夹里做。',
  'no-password': '不输入、不保存任何密码；要登录就交给用户。',
};
const TALK = { short: '回答简短。', zh: '用中文。', conclusion: '先给结论再说理由。', evidence: '汇报做完的事时带一行证据（命令输出、文件路径、链接）。' };

const json = (f, none) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return none; } };
// 说明里提到的房间都没有了，换成现在的说法
const WORDS = [['发版前要有测试室的检查结果', '发版前要有照清单检查过的结果'], ['管公司的底层：人事部、机房、工具房、资料库、金库', '管底层：各个 bot、几台电脑、工具和记忆'], ['资料库：整理记忆', '记忆：整理记忆'], ['机房、工具房、金库：排查', '电脑：排查'], ['人事部：查', '用量：查']];
/** 一段话拆成一条条，每条一个意思 */
const lines = t => WORDS.reduce((s, [a, b]) => s.replace(a, b), String(t || '')).split(/\n|(?<=。)/).map(s => s.trim()).filter(Boolean);

function shape(raw, posts, jobs) {
  const post = posts.filter(p => p.bot === raw.id).sort((a, b) => String(b.since || '').localeCompare(String(a.since || '')))[0];
  const from = post ? { jobs: post.job ? [post.job] : [], gearAdd: post.gearAdd || [], gearOff: post.gearOff || [] } : raw;
  const own = new Set([...(from.jobs || []).flatMap(j => jobs.find(x => x.id === j)?.gear || []), ...(from.gearAdd || [])]);
  for (const g of from.gearOff || []) own.delete(g);
  const label = raw.lead ? '' : interns.isFree(raw.model) ? '实习生' : post?.name || jobs.find(j => j.id === raw.jobs?.[0])?.name || '';
  const rules = [...lines(post?.note), ...lines(raw.duty), ...[...new Set([...(raw.limits || []), ...(post?.limits || [])])].map(id => LIMITS[id]), ...(raw.talk || []).map(id => TALK[id])].filter(Boolean);
  return { label, rules: [...new Set(rules)].join('\n'), skills: [...own] };
}

/** 把还没搬的 bot 搬过来，返回搬了几个 */
function adopt(dataDir) {
  const root = path.join(dataDir, 'bots');
  if (!fs.existsSync(root)) return 0;
  const posts = json(path.join(dataDir, 'posts.json'), []), jobs = skills.jobs(dataDir);
  let n = 0;
  for (const id of fs.readdirSync(root)) {
    const f = path.join(root, id, 'bot.json'), raw = json(f, null);
    if (!raw || raw.label !== undefined || raw.rules !== undefined) continue;
    fs.writeFileSync(f, JSON.stringify({ ...raw, ...shape(raw, Array.isArray(posts) ? posts : [], jobs) }, null, 2));
    n++;
  }
  return n;
}

module.exports = { adopt, shape };
