// 职业、装备、边界、说话的起始内容（设计见工作台页「Mass bot 能力包与标签（草案）」，12-18 用户定）。
// 装备第一次用时写进数据目录 gear/<id>/GEAR.md，之后以那份文件为准（bot 和用户会改它），这里不再覆盖。
// 一件装备 = 一件闭环的活：拿到什么 → 交出什么 → 怎么算做完；tools 是它要用的工具，步骤空着的等第一次真做完再补。

const GEAR = [
  // 主管
  { id: 'split-and-assign', name: '拆活派活', group: '主管', in: '用户一句需求', out: '几条派出去的活 + 一句汇报', done: '每条活都有人接、有交回',
    steps: ['先想清楚用户要的结果长什么样，再拆成能各自交回的几条活。', '每条活找最合适的同事（看他的职业和装备），派活时写清拿到什么、交出什么、怎么算做完。', '交回后按「审一份交回」过一遍，不合格就要返工。', '给用户的汇报：一句结论 + 要用户做或定的事。'] },
  { id: 'review-return', name: '审一份交回', group: '主管', in: '同事交回的结果', out: '通过 / 返工意见', done: '对照原需求逐条过',
    steps: ['把原需求和交回并排对照，逐条看做到没有。', '能自己核实的就核实（看文件、跑命令），不只看对方说了什么。', '不合格写清哪条没做到、要怎么改，派回去。'] },
  { id: 'assign-other-pc', name: '派到另一台电脑', group: '主管', in: '一条活 + 目标电脑', out: '那台的交回', done: '那台在线、活已挂在事上、拿到交回', tools: ['Mass 派活接口'],
    steps: ['先看「这台电脑」一节里的电脑列表：目标电脑 15 分钟内报到过才算在线。', '派给绑在那台（或每台电脑）的同事；跨电脑派活必须挂在一件事上。', '活里写死路径和不能碰的东西（例：不要看盘根目录、不改系统设置），那台的同事看不到这边的对话。', '等交回；那台不在线就告诉用户，不要一直等。'] },
  { id: 'weekly-checkup', name: '整理资料库', group: '主管', in: '大脑里现行和待验收的记忆', out: '一句话汇报 + 少数等用户定的卡片', done: '重复的合了、啰嗦的精简了、过时没用的废了、待验收的审完了', tools: ['brain_checkup'],
    steps: ['调一次 brain_checkup（不带参数 = 全部；用户只问某个项目时给 scope）。它用你的模型分批看完，合并、精简、废弃会自己做掉，没毛病的待验收直接转现行，要几分钟，等它回来。', '你不要自己去改或删大脑的文件，全交给 brain_checkup。', '汇报只要一两句：看了几条，合并、精简、废弃、转现行各几条。有几批没看成就照实说。', '只有牵涉用户「约定」的（要废弃约定、拿不准约定对不对、和约定冲突）才留卡片；有的话说一句「有 N 张要你定，在大脑 · 待你定」，没有就不提。'] },
  { id: 'system-check', name: '底层排查', group: '主管', in: '每台电脑报上来的底层情况', out: '有问题的地方 + 该谁去做什么', done: '每台的登录、同步、key、额度、版本都看过', tools: ['system_check'],
    steps: ['调一次 system_check，它列出每台电脑的 GitHub 登录、同步、key、额度、Mass 版本。', '没问题就不打扰用户，只在汇报里写一句「都正常」。', '有问题的：说清哪台、什么问题、用户要在哪台点什么（比如在 Mass-PC 设置里重新登录 GitHub）。你自己改不了登录和 key，不要去碰。', '同一个问题上次已经报过、还没变的，只提一句还在。'] },
  { id: 'token-check', name: '省钱排查', group: '主管', in: '各 bot 最近的运行和用量', out: '谁最费 token、为什么、怎么省', done: '每个费 token 的 bot 都有一条具体建议', tools: ['token_check'],
    steps: ['调一次 token_check（默认看 7 天），看每个 bot 的用量、累计读得特别多的运行、卡住和失败的、定时。', '找最费的两三个，结合它的职责说原因：活拖太长、上下文太大、反复重试、定时太勤、用了贵模型干简单活。', '每条建议要具体：换哪个模型、哪个定时改成多久一次、哪些固定带的记忆可以去掉、哪条卡住的该停。', '建议交给用户定，你不改 bot 的模型、定时和记忆。'] },
  // 程序
  { id: 'fix-bug', name: '修一个 bug', group: '程序', in: '现象 / 报错', out: '一个提交 + 修前修后对比', done: '复现不了了，相关测试过',
    steps: ['先复现：能稳定看到问题再动手。', '找到原因再改，改最小的那处。', '跑相关测试；能在开发版里看的就看一眼。', '提交，交回里写原因、改了哪、怎么验证的。'] },
  { id: 'small-feature', name: '加一个小功能', group: '程序', in: '一句需求', out: '一个提交 + 截图', done: '开发版里看过，测试过', steps: [] },
  { id: 'run-tests', name: '跑一遍测试', group: '程序', in: '仓库', out: '通过 / 失败清单', done: '失败的贴原样报错',
    steps: ['找仓库自带的测试脚本（package.json、scripts/）。', '一个个跑，失败的重跑一次分清是不是偶发。', '交回：通过几个、失败的原样报错。'] },
  // 12-18 用户：装备按平台分（Steam 和 itch、小黑盒和小红书差得多），不按项目分——各项目提 git 发版只差在项目自己的做法，那些写进项目的规范
  { id: 'release', name: '发一个版本', group: '程序', in: '所在项目里已提交的改动', out: '发布出去的新版本', done: '照项目的发版规范核对过', tools: ['git'],
    steps: ['只在用户说发版时做。', '先查所在项目的发版规范（recall 搜「项目名 发版」）：版本号在哪改、用什么命令打包上传、发完怎么核对，全照它做。', '这个项目还没有发版规范：先问用户怎么发，照做；做完用 brain_propose 交一条规范（范围写这个项目），下次就照它。', '改版本号，提交，推送；按规范打包上传（几分钟的放后台）。', '照规范核对，交回版本号、发布页链接和核对结果。'] },
  { id: 'set-value-export', name: '改一个数值并导出', group: '程序', in: '条目 + 新值', out: '工作台改动 + 导出', done: '游戏里读到新值', tools: ['工作台'],
    steps: ['用工作台 object_get 看现值，object_set 改，export_game 导出。', '不要直接改游戏仓库里导出来的配置。'] },
  // 助理
  { id: 'install-software', name: '装一个软件', group: '助理', in: '软件名 + 版本 + 装到哪', out: '能运行的程序', done: '校验值对、--version 能跑、没改系统设置',
    steps: ['只从官网下载；官网给了校验值（sha256）就核对，对不上就停。', '先建好目标文件夹再下载；不要看盘根目录。', '解压或安装到给定文件夹；不改 PATH、注册表、防火墙，不提权。', '跑一次 --version 或等价命令。', '删掉下载的临时文件；交回：版本、路径、校验结果。'] },
  { id: 'share-folder', name: '两台共用一个文件夹', group: '助理', in: '文件夹路径', out: '两台同一路径可读写', done: '那台写一个测试文件、这台读到',
    steps: ['共享和建符号链接要管理员：这两步交给用户，给出要运行的那一条命令。', '共享登录用专门的本机账户（例：ZimaPC\\flamenco），不用用户的微软账户。', '那台用同一路径建符号链接：mklink /D <本机路径> \\\\<IP>\\<共享名>。', '写一个测试文件、读回、删掉。'] },
  { id: 'autostart', name: '设一个开机自启', group: '助理', in: '程序路径', out: '启动文件夹里的快捷方式', done: '重复运行不会开第二个',
    steps: ['不用计划任务和注册表：在 [Environment]::GetFolderPath("Startup") 里放快捷方式。', '快捷方式指向一个 .cmd：已在运行就不再开（tasklist | findstr）。', '用 WScript.Shell 建 .lnk，WindowStyle 7（最小化）。', '运行两次 .cmd，确认进程只有一个。'] },
  { id: 'free-disk', name: '清一块磁盘', group: '助理', in: '哪个盘 + 要腾多少', out: '可删清单（等用户点头）', done: '用户确认后再删，删完报腾出多少', steps: [] },
  { id: 'send-email', name: '发一封邮件', group: '助理', in: '收件人 + 要点', out: '邮件草稿', done: '用户点头再发', tools: ['用户的 Chrome'],
    steps: ['QQ 邮箱走网页版。', '先写草稿给用户看，用户点头才发。'] },
  // 3D
  { id: 'make-model', name: '照片 / 文字出一个模型', group: '3D', in: '图或一句描述', out: '一个带贴图的模型文件', done: '尺寸摆正、落地、能在 Blender 打开', tools: ['Rodin', 'Blender'], steps: [] },
  { id: 'rig-model', name: '给模型绑骨', group: '3D', in: '模型', out: '带骨骼的模型', done: '跑一个测试动作不穿模', tools: ['Rodin', 'Blender'], steps: [] },
  { id: 'apply-motion', name: '给角色套一个动作', group: '3D', in: '带骨模型 + 动作名', out: '一段动作', done: '动作库里找、首尾帧对得上', tools: ['工作台 motion 插件', 'Blender'], steps: [] },
  { id: 'render-shot', name: '渲染一个镜头', group: '3D', in: '.blend + 帧范围', out: '一串帧 / 一段视频', done: '提交到渲染农场，两台分着跑，帧数齐', tools: ['Blender 4.5', 'Flamenco'],
    steps: ['.blend 和贴图放进共享目录 D:/FlamencoShared（两台同一路径）。', '经 Flamenco 管理端（http://192.168.1.17:8080）提交任务；两台 worker 都 awake 才分得开。', 'Blender 在两台都是 D:/Blender/4.5/blender.exe。', '跑完数一遍输出帧数，缺帧就重提那几帧。'] },
  { id: 'model-to-sprites', name: '模型转像素序列帧', group: '3D', in: '模型 + 方向数', out: '一张像素序列图', done: '照 sprite3d 配方，网格对齐、不糊', tools: ['工作台 sprite3d 插件', 'Blender'], steps: [] },
  { id: 'model-into-game', name: '模型放进游戏', group: '3D', in: '模型 + 游戏', out: '工作台条目 + 导出', done: '游戏里能看到、比例对', tools: ['工作台'],
    steps: ['美术资源存在工作台条目上（游戏图槽）再导出，不直接放进游戏仓库。'] },
  // 美术
  { id: 'draw-image', name: '画一张图（经 Codex）', group: '美术', in: '美术待办', out: '一张图给用户看', done: '一轮只改一处，用户说行', tools: ['Codex', '工作台 art_run'],
    steps: ['从工作台美术待办出发，经 art_run 让 Codex 出图。', '一轮只改用户点名的那一处，不叠加别的改动。', '返工是同一条待办的下一轮，不新建待办。'] },
  { id: 'edit-image', name: '改一张图的一处', group: '美术', in: '现有图 + 要改哪', out: '新一版', done: '别的地方不变', steps: [] },
  { id: 'make-icon', name: '做一张图标', group: '美术', in: '用途 + 尺寸', out: '各尺寸图标', done: '小尺寸也认得出', steps: [] },
  { id: 'minimax-image', name: '用 MiniMax 出图', group: '美术', in: '画面描述，可带参考图', out: '一张图', done: '自己打开看过，和要求对得上', tools: ['minimax_image'],
    steps: ['按张花钱：描述写全再出，一次一张，看过再决定要不要下一张。', '改图就把原图放进 refs，写清只改哪一处、别的不变。', '没回来或超时不要重试，先告诉用户。', '不能当文章配图：文章里只用真图。', '人物、名画开口这类对外发的，要注明 AI 生成。'] },
  { id: 'line-color', name: '线稿上色', group: '美术', in: '线稿', out: '骨色层 + 换色效果', done: '照 linefill 流程，换色不糊边', tools: ['工作台 linefill 插件'], steps: [] },
  { id: 'store-shot', name: '截一张商店 / 活动图', group: '美术', in: '游戏 + 场景', out: '一张干净截图', done: '不叠字', steps: ['Steam 活动封面、形象图都是干净截图，不叠任何字。'] },
  // 写稿
  { id: 'column-article', name: '写一篇文章', group: '写稿', in: '题目 + 要求', out: '整篇文稿（Markdown）', done: '用户审过', steps: ['先调 brand 读 writing（写法、各栏目的格式）和 writing-examples（用户改稿的前后对照：嫌弃什么、留下什么）。', '你是用户的代笔，以用户本人的名义写：独立开发者，一个人做游戏，不写「我们」。', '只写文稿。要图的地方写一行「[配图：想要什么画面]」；配图、链接、平台组件、发布都交给编辑。', '用户改过、打回的地方，想清楚为什么，用 brain_propose 交一条经验。'] },
  { id: 'devlog', name: '写一篇开发日志', group: '写稿', in: '这段时间做了什么', out: '一篇长文', done: '个人开发者口吻，不编卖点', steps: ['卖点只用用户定过的；自己的想法写成建议，等用户定。'] },
  { id: 'store-copy', name: '写一段商店介绍', group: '写稿', in: '游戏 + 用户定的卖点', out: '中英各一版', done: '字数合平台、卖点没自己加', steps: [] },
  { id: 'short-post', name: '写一条短帖', group: '写稿', in: '一个点', out: '2 版短帖', done: '各平台字数合规', steps: [] },
  { id: 'video-script', name: '写一个视频脚本', group: '写稿', in: '主题 + 时长', out: '分镜脚本', done: '开头有钩子', steps: ['开头钩子照本文件「## 做法」「## 坑」里的钩子方法。'] },
  { id: 'review-draft', name: '审一篇稿', group: '写稿', in: '一篇稿', out: '问题 + 原因', done: '不重写全文', steps: [] },
  { id: 'translate', name: '翻译一篇', group: '写稿', in: '原文 + 目标语言', out: '译文', done: '术语表一致', steps: [] },
  // 宣发
  { id: 'week-schedule', name: '排一周发布', group: '宣发', in: '一周的稿', out: '各平台排期表', done: '公众号不跨午夜、最后一轮 23:59 前', steps: [] },
  { id: 'week-stats', name: '看一周数据', group: '宣发', in: '平台账号', out: '一页数字 + 一句结论', done: '数据和评论看完，选题建议交给用户', tools: ['Mass 的浏览器'], steps: ['发出去的每一篇都看：浏览、互动、收藏、粉丝变化，还有评论里大家在说什么、问什么。', '数据记进那篇的事（work_log）。', '值得写的点子记成选题建议，交给用户定。'] },
  // 12-21 用户：外联加一件装备（规矩、节奏、渠道在知识页「外联发信」）
  { id: 'outreach', name: '做一轮外联', group: '宣发', in: '游戏 + 要找谁（媒体 / 达人 / 发行）', out: '外联名单和每封信的草稿；用户点头的填好在发送前', done: '发出的记进台账，回复分好档', tools: ['Mass 的浏览器'],
    steps: ['先读知识页「外联发信」（规矩、渠道、发信节奏、坑）和这个游戏的项目档案（卖点、链接、key 怎么给）。',
      '找对象：只采公开信息，按页里的优先级挑；每个写清在哪找到、邮箱置信度（高 / 中 / 未核实），认不准本人就不列。',
      '按收件地址查台账去重，发过的跳过。',
      '每封按页里的格式写草稿，专属那句照对方内容手写；名单和草稿一起交用户过目。',
      '用户点头的，在 Mass 的浏览器里用网页版邮箱 / 站内私信逐封填好（收件人、主题、正文），停在发送前，发送按钮由用户亲手点（和发帖一样）；照页里的节奏一批批来，结果拿不准先查已发送，绝不重填重发。',
      '每批发完回写台账（发了几封、失败几封、剩几封），回复按「主动上门 / 自动回复 / 无回复」记。'] },
  { id: 'reply-comments', name: '回一批评论', group: '宣发', in: '评论列表', out: '回复草稿', done: '用户确认后再发', steps: [] },
  { id: 'make-voice', name: '配一段音', group: '宣发', in: '定稿的旁白 + 要什么声音', out: '一个音频文件', done: '整段听过或核对过时长，没有念错、漏念', tools: ['minimax_voices', 'minimax_speech'],
    steps: ['先用 minimax_voices 找音色；拿不准就用一句话试两三个，让用户挑。', '按字数花钱：旁白定稿了再念，一句一个文件，好剪也好重念。', '多音字、英文名、数字先改成好念的写法，单独试一句。', '交回：文件、每段几秒、用了哪个音色、计费多少字符。'] },
  { id: 'promo-video', name: '剪一条宣传片', group: '宣发', in: '素材 + 时长', out: '一个视频文件', done: '开头 3 秒有钩子，字幕对', steps: [] },
  // 编辑部（12-20 用户定）：主笔只写文稿，编辑加工、填发布页、跟数据，发布按钮由用户亲手点
  { id: 'dress-article', name: '加工一篇文章', group: '宣发', in: '用户审过的文稿', out: '各平台版本：图、链接、平台组件', done: '文字没动，图和组件齐', tools: ['Mass 的浏览器'],
    steps: ['先调 brand 看 rules（各平台规格）和 writing 里各栏目的规矩。', '照文稿里的「[配图：…]」配图：讲别的游戏就用那个游戏的实机图、商店截图；自己的游戏图只放在介绍自己游戏的地方。', '按平台加组件：小黑盒用自带的游戏卡片，不放 Steam 链接；X 可以放链接；小红书不放外链，写「Steam 搜游戏名」。', '个人号长文结尾放作者卡片原图（数据目录 brand/assets），不裁不改。', '文字一个字都不改；觉得要改，写给主笔。'] },
  // 发帖：12-18 用户定每个平台单独一件（小黑盒和小红书做法差得多）。规矩取自工作台厂牌指南，那边改了这里跟着改
  { id: 'publish-xiaoheihe', name: '填小黑盒', group: '宣发', in: '个人号的长文', out: '小黑盒上的帖子链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看小黑盒后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '个人号（开发者本人讲自己做游戏），长文。', '玩家社区：讲清楚这件事、说清为什么。', '不能放 Steam 链接：用小黑盒自带的游戏卡片插入游戏。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「小黑盒 已发布」，ref 写 {"platform":"小黑盒","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-xiaohongshu', name: '填小红书', group: '宣发', in: '个人号长文里的一个点', out: '小红书上的笔记链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看小红书后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '个人号。从长文里挑一个点做成贴图，一张图讲一件事；合适的才做视频。', '标题不超过 20 字，有情绪、有反差。', '不放外链和联系方式，转化写「Steam 搜游戏名」。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「小红书 已发布」，ref 写 {"platform":"小红书","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-x', name: '填X', group: '宣发', in: '个人号的长文或一个点', out: 'X 上的帖子链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看X后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '每篇长文发两篇：中文版和英文版，各开一个草稿，都填好停在发布前。英文的标题、正文只用写稿的人交的英文稿，没有就去要，不自己翻译；图和中文版一样，封面用英文字的那张。标已发布时英文版另记一条，平台名写「X 英文版」。', '个人号，长文为主；短帖第一行就是钩子，用来带长文。', '旧长文有新进展、新数据时，发新短帖引用原长文（新帖单独看也要有用）。', '可以放 Steam 商店链接。', '周六可以带 #screenshotsaturday。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「X 已发布」，ref 写 {"platform":"X","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-wechat', name: '填公众号', group: '宣发', in: '个人号的长文', out: '公众号文章链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看公众号后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '个人号，长文首发和存档。', '开头两三句讲清为什么值得读。', '定时发布不跨午夜，最后一轮在 23:59 前。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「公众号 已发布」，ref 写 {"platform":"公众号","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-douyin', name: '填抖音', group: '宣发', in: '一条游戏推荐视频', out: '抖音上的视频链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看抖音后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '推荐号：推荐独立游戏，自己的和别人的都推；推自己的要明说「这是我们做的」。', '第一句就是钩子，画面用实机。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「抖音 已发布」，ref 写 {"platform":"抖音","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-bilibili', name: '填B站', group: '宣发', in: '一条游戏推荐视频', out: 'B站上的视频链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看B站后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '推荐号：推荐独立游戏，推自己的要明说「这是我们做的」。', '第一句就是钩子，画面用实机。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「B站 已发布」，ref 写 {"platform":"B站","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-youtube', name: '填YouTube', group: '宣发', in: '一条游戏推荐视频', out: 'YouTube 上的视频链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看YouTube后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '推荐号：推荐独立游戏，推自己的要明说「这是我们做的」。', '第一句就是钩子，画面用实机。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「YouTube 已发布」，ref 写 {"platform":"YouTube","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'publish-tiktok', name: '填TikTok', group: '宣发', in: '一条游戏推荐视频', out: 'TikTok 上的视频链接', done: '填好停在发布前，用户发完记下链接和数据', tools: ['Mass 的浏览器'],
    steps: ['先看TikTok后台的已发布列表和这件事的记录：这篇已经发了，就不要再填第二份，直接做最后的「标已发布」。', '推荐号：推荐独立游戏，推自己的要明说「这是我们做的」。', '第一句就是钩子，画面用实机。', '在 Mass 的浏览器（agent-browser，开着窗口）里打开发布页，把审过的内容原样填进去，选好标签、社区、话题和封面，停在发布按钮前，告诉用户去点。发布按钮只由用户点。', '标已发布由你自己做，不用等用户吩咐：打开正式页，核对标题、正文、图和稿子一致，再用 work_log 记 kind=动手，text 写「TikTok 已发布」，ref 写 {"platform":"TikTok","url":"正式页链接"}。草稿、审核中、打不开的不算发了，不标；内容有对不上的照样标，并把哪里不对告诉用户。', '发布 24 小时后把看得到的数据（浏览、互动、评论、粉丝变化）也记进去，看不到写「无数据」。'] },
  { id: 'reddit-comment', name: '在Reddit评论', group: '宣发', in: '一个帖子', out: '一条评论', done: '用户点过头，互动记了一行', tools: ['用户的 Chrome', '工作台'],
    steps: ['还在养号：只评论、提反馈，不发帖；什么时候开始发帖由用户定。', '只说对这个帖子具体的感受或问题；不带链接，不推自己的游戏，被问到才说自己是开发者。', '发前给用户看，点头再发；发完记一行：帖子、说了什么。'] },
  // 发行
  { id: 'edit-store-page', name: '改一次Steam商店页', group: '发行', in: '要改的字段', out: 'Steamworks 上的新内容', done: '用户 Chrome 里改，保存前预览', tools: ['用户的 Chrome'],
    steps: ['只在用户的 Chrome 里操作 Steamworks。', '本地化 JSON 通道失效时，改描述页隐藏字段、一次保存。', '保存前预览给用户看。'] },
  { id: 'upload-build', name: '传一版到Steam', group: '发行', in: '构建好的游戏 + 分支', out: 'Steam 上的新 build', done: '核对 build 号', tools: ['steampipe'],
    steps: ['steampipe 在终端标签里跑（要用户的 Steam 登录）。', '上传完在 Steamworks 核对 build 号和分支。'] },
  { id: 'patch-notes', name: '发一条更新公告', group: '发行', in: '更新内容', out: '公告草稿 + 配图', done: '配图不叠字，用户点头再发', steps: [] },
  { id: 'send-keys', name: '发一批激活码', group: '发行', in: '给谁 + 多少', out: '发出的码 + 记录', done: '工作台 keys 里标了去向', tools: ['工作台'], steps: [] },
  // 资料员
  { id: 'research', name: '查一个问题', group: '资料员', in: '问题', out: '答案 + 出处', done: '查不到就按规则估，标「推测」',
    steps: ['先搜真实数据，给出处。', '查不到就按写明的规则估一个，标「推测」，不写「不知道」。'] },
  { id: 'compare-options', name: '比较几个方案', group: '资料员', in: '几个选项', out: '对比表 + 建议', done: '每条有出处', steps: [] },
  { id: 'find-library', name: '找一个开源库 / 素材', group: '资料员', in: '需求', out: '候选 + 许可证', done: '记进工作台工具箱', tools: ['工作台'], steps: [] },
  { id: 'take-task', name: '接一条待办', group: '主管', in: '待办编号', out: '做完 + 记录', done: '先读 context_pack，做完 task_log', tools: ['工作台'],
    steps: ['先 recall 搜经验，再读这条待办的 context_pack。', '过程用 task_log 追加，做完 task_log status=完成。'] },
];

// 职业 → 默认装备。没用过的职业先空着，等真做过几次再从实际做法里长出来
const JOBS = [
  { id: 'lead', name: '主管', gear: ['split-and-assign', 'review-return', 'assign-other-pc', 'take-task'] },
  { id: 'coder', name: '程序', gear: ['fix-bug', 'small-feature', 'run-tests', 'release', 'set-value-export', 'take-task'] },
  { id: 'assistant', name: '助理', gear: ['install-software', 'share-folder', 'autostart', 'free-disk', 'send-email'] },
  { id: '3d', name: '3D', gear: ['make-model', 'rig-model', 'apply-motion', 'render-shot', 'model-to-sprites', 'model-into-game'] },
  { id: 'artist', name: '美术', gear: ['draw-image', 'minimax-image', 'edit-image', 'make-icon', 'line-color', 'store-shot'] },
  { id: 'writer', name: '写稿', gear: ['column-article', 'devlog', 'store-copy', 'short-post', 'video-script', 'review-draft', 'translate'] },
  { id: 'promo', name: '宣发', gear: ['short-post', 'week-schedule', 'publish-xiaoheihe', 'publish-xiaohongshu', 'publish-x', 'publish-wechat', 'publish-douyin', 'publish-bilibili', 'publish-youtube', 'publish-tiktok', 'reddit-comment', 'week-stats', 'reply-comments', 'promo-video'] },
  { id: 'editor', name: '编辑', gear: ['dress-article', 'publish-xiaoheihe', 'publish-wechat', 'publish-x', 'publish-xiaohongshu', 'publish-douyin', 'publish-bilibili', 'publish-youtube', 'publish-tiktok', 'week-stats', 'reply-comments', 'outreach', 'research'] },
  { id: 'video', name: '视频', gear: ['video-script', 'make-voice', 'promo-video'] },
  { id: 'publisher', name: '发行', gear: ['edit-store-page', 'upload-build', 'patch-notes', 'send-keys'] },
  { id: 'librarian', name: '资料员', gear: ['research', 'compare-options', 'find-library'] },
  { id: 'archivist', name: '资料库管理员', gear: ['weekly-checkup'] },
  { id: 'designer', name: '策划', gear: ['set-value-export', 'compare-options'] },
  { id: 'story', name: '剧本', gear: [] },
  { id: 'sfx', name: '音效', gear: ['make-voice'] },
  { id: 'composer', name: '作曲', gear: [] },
];

const LIMITS = [
  { id: 'readonly', name: '只看不改', text: '只读、只查，不写也不改任何文件。' },
  { id: 'no-system', name: '不碰系统设置', text: '不改 PATH、注册表、防火墙、计划任务，不提权；要改就交给用户。' },
  { id: 'ask-first', name: '花钱发布先问', text: '花钱、发消息、发布、删除之前先问用户。' },
  { id: 'no-publish', name: '不点发布', text: '发帖、发视频只把内容填好、标签选好就停下，发布按钮由用户亲手点。' },
  { id: 'no-root', name: '不看盘根目录', text: '不列也不读 C:\\、D:\\ 这种盘根目录，只在给定的文件夹里做。' },
  { id: 'no-password', name: '不碰密码', text: '不输入、不保存任何密码；要登录就交给用户。' },
];

const TALK = [
  { id: 'short', name: '回答简短', text: '回答简短。' },
  { id: 'zh', name: '用中文', text: '用中文。' },
  { id: 'conclusion', name: '先给结论', text: '先给结论再说理由。' },
  { id: 'evidence', name: '汇报带证据', text: '汇报做完的事时带一行证据（命令输出、文件路径、链接）。' },
];

module.exports = { GEAR, JOBS, LIMITS, TALK };

// 改过名的装备：数据目录里已有的照这个升级一次（gear.ensure）
// id 改了：旧文件夹换成新的（旧的做法已经挪进项目规范）；名字改了：旧名字还没被人改过才换
module.exports.RENAMED = { 'release-mass': 'release', 'publish-post': ['publish-xiaoheihe', 'publish-xiaohongshu', 'publish-x', 'publish-wechat', 'publish-douyin', 'publish-bilibili', 'publish-youtube', 'publish-tiktok', 'reddit-comment'] };   // 一个拆成几个的给数组
module.exports.RETITLED = { 'edit-store-page': ['改一次商店页', '改一次Steam商店页'], 'upload-build': ['上传一个版本', '传一版到Steam'] };

// 装备步骤整篇换过的：数据目录里的文件还带着这句旧话（没被人改过）就照种子重写一次
module.exports.REWRITTEN = Object.fromEntries(['publish-xiaoheihe', 'publish-xiaohongshu', 'publish-x', 'publish-wechat', 'publish-douyin', 'publish-bilibili', 'publish-youtube', 'publish-tiktok'].map(id => [id, '只在用户的 Chrome 里发'])
  .concat([['week-stats', 'tools: 工作台, 用户的 Chrome']]));
