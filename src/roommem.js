// 哪间办公室看哪些记忆。记忆都在大脑（图书馆）里，一条只存一份；这里只决定从哪间看得到。
//   项目办公室、Mass 开发室：范围（scope）是这个项目的；项目没选范围就用项目名当范围
//   编辑部：范围是「宣发」的，加上别处标了宣发类标签的
//   发行部：哪个游戏的都算，按标签认（商店、Steamworks、发版、激活码…）
//   专业办公室：这门手艺自己的（范围是 程序 / 美术 / 策划 / 测试）；干活时加上手上那个项目的，别的项目的一概不带
//   通用、本机：哪间都看得到，单独一栏
// 上岗的 bot 也按这个读：先看自己办公室的，要翻整个图书馆得自己说。
const brain = require('./brain');
const projects = require('./projects');
const posts = require('./posts');

const COMMON = new Set(['通用', '本机']);
const KINDS = ['规范', '经验', '约定'];
const words = s => new Set(s.split(' '));
const TAGS = {
  editorial: words('宣发 厂牌 小红书 小黑盒 公众号 短视频 外联 文案 钩子 宣传片 抖音 b站 视频 视频学习 选题 reddit'),
  publishing: words('steam steamworks 商店 商店页 steam商店 steam商店页 商店文案 商店素材 商店信息 上架 发版 发行 定价 激活码 密钥 创意工坊 steam创意工坊 试玩版 数据分析 评测 巡检 更新日志 公告 发售日'),
};

const scopeOf = p => String(p.scope || p.name).slice(0, 20);
/** 这条是不是这间办公室自己的 */
function own(p) {
  const { room } = posts.roomOf(p), scope = scopeOf(p), tags = TAGS[room];
  // 靠标签认的不收出图经验：「商店主视觉怎么画」是画图的事
  return e => e.scope === scope || (!!tags && !COMMON.has(e.scope) && (e.tags || []).some(t => tags.has(String(t).toLowerCase())) && !(e.tags || []).includes('出图'));
}
const common = e => COMMON.has(e.scope);

/** 办公室页面用：kind 是 规范 / 经验 / 约定 / 通用 / ''（只要数） */
function browse(dataDir, projectId, { kind = '', q = '' } = {}) {
  const p = projects.getProject(dataDir, projectId), mine = own(p);
  const live = brain.list(dataDir).filter(e => e.status === '现行');
  const counts = { 规范: 0, 经验: 0, 约定: 0, 通用: 0 };
  for (const e of live) { if (common(e)) counts.通用++; else if (mine(e)) counts[KINDS.includes(e.kind) ? e.kind : '规范']++; }   // 有一条老的还写着「决定」，算规范
  if (!kind) return { counts, items: [] };
  const want = kind === '通用' ? common : e => !common(e) && mine(e) && (KINDS.includes(e.kind) ? e.kind : '规范') === kind;
  return { counts, items: brain.browse(dataDir, { q }).filter(want) };
}

/** 一段话说到了哪些范围：brain 认得的，加上后来新建、自己起名的项目 */
function scopesIn(dataDir, text) {
  const extra = projects.projects(dataDir).filter(p => !(p.scope in brain.SCOPE_WORDS) && posts.roomOf(p) === posts.DEV && !/^新项目/.test(p.name) && p.name.length > 1 && text.includes(p.name)).map(scopeOf);
  return [...new Set([...brain.scopesIn(text), ...extra])];
}

/** 上岗的 bot 看什么；没上岗（主管、助理）是 null，整个图书馆都看 */
function forPost(dataDir, post) {
  if (!post) return null;
  const all = projects.projects(dataDir), p = all.find(x => x.id === post.project);
  if (!p) return null;
  const pro = posts.isPro(posts.roomOf(p).room), at = pro && post.at ? all.find(x => x.id === post.at) : null;
  const craft = own(p), ofAt = at && own(at), mine = at ? e => craft(e) || ofAt(e) : craft;
  const others = new Set(all.filter(x => x !== p && x !== at && !['mass', 'workbench'].includes(x.scope)).map(scopeOf));
  return {
    name: at ? at.name : posts.roomOf(p) === posts.DEV ? p.name : posts.roomOf(p).title,
    scope: scopeOf(at || p),
    only: !!at,   // 手上有项目：别的项目的不自动带
    own: mine,
    /** 自己的、通用的，和这次说到的那个项目的 */
    sees: scopes => e => mine(e) || common(e) || (!at && scopes.includes(e.scope)),
    /** 约定每次都带：别的项目专有的不带 */
    keeps: e => !!e.pinned || mine(e) || !others.has(e.scope),
  };
}

module.exports = { scopeOf, own, common, browse, scopesIn, forPost };
