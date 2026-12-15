# Mass

Mass 工作站的程序。现在能建 bot、和 bot 对话；bot 能给自己定时干活，要你拍板的事和跑完的结果进收件箱。

- bot = 一个角色：名字、职责、记忆（`MEMORY.md`，它自己会往里写）、对话记录。存在数据目录 `bots/<编号>/` 下，默认 `D:\MassData`，设置里可以换。以后数据目录整个进 GitHub。
- 设备：每个 Mass 安装是一台设备（编号在本机 userData），在数据目录 `devices/<编号>.json` 登记本机能跑的模型（有哪个接口的 key 就能跑哪些）。bot 固定一个模型，不自动替换；这台跑不了就不领它的活，收件箱里挂「等能跑 X 的设备」，能跑了再接着跑。换模型会记进 bot 的记忆。
- 上下文：每段会话开头 = 身份 + 记忆（`MEMORY.md`）+ 最近做过的事（`activity.json`，一次对话或定时一行）+ 本段。对话隔 2 小时没说话或点「新对话」就分段；结束的段用 bot 自己的模型收尾：新的长期事实追加进记忆、写一行流水。完整原文（`sessions/`、`runs/`）只在本机留 7 天，以后同步 GitHub 时不带。
- 记忆整理：每天 3 点后（Mass 没开就等打开后）对记忆变过的 bot 整理一次，也可以在记忆面板点「整理」。合并重复、删过时的、留住偏好和定时任务要用的东西；前后全文记在 `upkeep.json`，可以撤销（撤销时整理之后新加的条目保留）。
- 文件夹边界：bot 只能用自己的目录、工作目录和「允许的文件夹」（bot 设置里加），外加系统临时目录。文件工具的路径和命令里出现的路径都会检查（`src/boundary.js`，测试 `node scripts/boundary-test.cjs`）。聊天里越界就拦下、让它跟你说；定时的活越界时问题进收件箱（同事交来的活不问你，直接拦，它在回复里说明哪些没法核实），回「允许这个文件夹」就加上，拒绝后这一轮不再问。这是护栏不是隔离：命令能绕过，真要隔离得靠系统层。
- 记忆只放过几个月还成立的经验：任务进度、在等用户什么、权限和文件夹状态不进记忆。每次开头直接告诉 bot 它现在能用的文件夹。每段对话和每次活结束时收尾：补经验，并删掉进度类、权限类、被证明错的、前后矛盾的旧条目；删除记成一次整理，记忆面板里能撤销。
- 这台电脑：启动时在 bot 跑命令的那个 bash 里探测常用命令（node、py、python3、git、ffmpeg…，`--version` 跑得通才算有），加上设备备注，放进每个 bot 的系统提示「这台电脑」。备注在设置的本机下面加删，bot 也能用 `device_note` 记。存在本机 device.json，同步到数据目录 devices/。
- 同步：设置里填「同步仓库」（git 地址，用本机的 git 凭据）后，数据目录就是一个 git 仓库，每分钟 提交 → 拉取 → 合并 → 推送（`src/sync.js`）。聊天和运行原文（sessions/、runs/）和收件箱（runs.json）只留本机。冲突自动合并：记忆按行三方合并，JSON 按 id 逐条逐字段合并，别的文件留本机的、对方的另存为 `*.theirs-*`。开同步后定时任务用 git 抢单（schedule.claim，先推先得），多台电脑同一档只跑一次；断网时本机照跑。测试 `node scripts/sync-merge-test.cjs`。
- 大脑：所有 bot 共用的长期记忆，数据目录 `brain/` 一条一个 JSON，跟着同步走（`src/brain.js`）。只有「现行」的会被用上；每次用户发话，按话里的词在本地搜出最相关的几条，作为隐藏消息带给 bot（同一段对话不重复带）。bot 有 `recall`（搜）和 `brain_propose`（交经验，进待验收）；收尾时最多挑 2 条对谁都有用的交上去。待验收的在收件箱里点「通过」「不要」。bot 自己的 MEMORY.md 只记它自己怎么干活。工作台的记忆用 `node scripts/import-workbench-memory.cjs <工作台 workspaces/memory> <数据目录>` 导入，可重复跑补导。加第三个参数 `workbench.db` 会连使用记录一起导。
  - 用了哪些：`brain-use/<设备>.jsonl`，每台设备只追加自己的文件。记三种：自动带过、bot 搜到、收尾判断真用上了。
  - 大脑页（左栏）：搜索（每个词都要字面出现，没有再退到模糊搜）、现行 / 待验收 / 已废弃 / 体检；条目可编辑、常驻、还对（记核实时间）、废弃、恢复。体检列用得最多、90 天没核实、14 天以上没用上过的。
  - 链接：正文里出现的条目编号就是链接（「参 / 见 编号」或直接写编号），指向被取代的旧条目时自动落到新的那条。大脑页里编号显示成可点的标题，每条下面列引用、被引用、相近。自动带和 recall 会顺带一层：被带上的条目引用了谁，列出标题和编号。`brain_propose` 有 `refs`，写进正文末尾「（参 …）」。体检多一组「链接断了」。
  - 常驻的条目每次都写进系统提示。
  - 查重：按稀有度加权的词重合比例（标题算两份）。收件箱里列出 0.25 以上的相近条目，可以点「取代它」；bot 交的时候也会被告知；收尾自动交的遇到 0.45 以上的就不交。
- 同事：bot 的系统提示里列出其他 bot（名字、职责），可以用 `ask_bot` 把事交给同事：在对方名下开一次活、等它做完把结果交回。最多转两层；对方要你拍板时问题进收件箱。同事之间做完的活不提醒你。
- 定时：在对话里跟 bot 说「每天/工作日/每周…帮我…」，它自己建（`schedules.json`）。到点它在没人看着的情况下跑一轮（`runs/`），Mass 关着时错过的，下次打开补跑一次。
- 托盘：关窗口只是藏到托盘，定时照跑；托盘菜单「退出」才退出。托盘圆圈实心 = 收件箱有事。装好的版本第一次运行会打开开机自启（带 `--hidden`，开机不弹窗），托盘菜单里可以关。
- 收件箱：每次定时运行一条（`runs.json`）。它要你拍板时会提问并停下，带建议回答；你回复后它接着那一轮做。跑完的结果也在这里，看完点「知道了」。
- 引擎：内嵌的 pi（`@earendil-works/pi-coding-agent`，在主进程里跑，见 `src/engine/pi.mjs`），模型 OpenCode Go 的 `deepseek-v4.1-flash`。
- key 填在设置里，用系统加密存在这台电脑的用户目录，不进数据目录、不进 git。开发时也可以用环境变量 `MASS_OCGO_KEY`。

开发：

- `npm install`，然后 `npm start`
- 打安装包：`npm run dist`，输出 `dist/MassSetup-<版本>.exe`（安装时可以选目录，装在用户自己名下，不要管理员权限）
- `scripts/smoke.mjs`：命令行里跑一轮 bot；`scripts/drive.mjs`：带 `--remote-debugging-port` 启动后操作窗口

设计见工作台文档 `projects/notebook/工作台设计.md` 10.19。

## 不息屏 / 截图

设置里两个开关（托盘菜单里也有），只管这台电脑，默认开，改了马上生效。

- 不息屏：Mass 开着时屏幕不会自动关（`powerSaveBlocker` 的 prevent-display-sleep）。
- 截图：`tools/screenshot` 是独立的 WinForms 小程序（源自工作台截图插件，改名 MassScreenshot，可以和工作台的同时装着），Mass 启动时拉起，Mass 退出它也退出。按快捷键（默认 Alt+A，设置里点进框直接按组合键换）冻结屏幕、拖选区或单击选窗口，标注、马赛克、序号，回车复制、Ctrl+S 保存（默认 图片\截图，可换）、钉图。快捷键被占时设置里会显示。
- 编译：`npm run build:shot`（要 .NET 10 SDK；`npm run dist` 会先跑它）。装好的版本要本机有 .NET 10 桌面运行时。

## key 跟着仓库走（密钥口令）

设置里的「密钥口令」由用户自己定（至少 8 个字）。设了以后，本机的 key 用它加密写进数据目录的 `secrets.json`，跟着同步（`src/vault.js`：scrypt + AES-256-GCM，每条自带盐，两台同时写也合并不坏）。口令本身不进仓库，只在本机用系统加密记住，之后换 key 会自动更新仓库里那份。

新装的电脑：先填同步仓库，再填同一个口令，仓库里有、本机没有的 key 会解出来存到本机。口令忘了就解不开，只能在有 key 的电脑上重新设。测试：`node scripts/vault-test.cjs`。

## 许可证

GPL-3.0，见 [LICENSE](LICENSE)。`tools/screenshot` 源自作者自己的工作台截图插件。

## 发布和自动更新

改好 package.json 的版本号，`npm run release`：编译截图程序、打安装包、传到 GitHub Release（Mass404/Mass）。用的是这台电脑上 git 已有的 GitHub 登录，不用另配 token。

装好的 Mass 启动后、之后每小时、电脑睡醒后各检查一次（electron-updater），有新版就在后台下好。左下角的版本号点一下就立即检查；在下时显示进度，下好后变成「更新到 x」并弹一条通知，点它或托盘里的同名项就静默装完自动重启；不点就在下次退出时装。

## 浏览器（bot 上网）

参考 Orca：bot 在 bash 里用 [agent-browser](https://github.com/vercel-labs/agent-browser)（CDP 控制本机的 Chrome，没有就 Edge），下视频用 yt-dlp。两个都打进安装包（`resources/bin`），yt-dlp 由 `npm run fetch:tools` 按官方 SHA2-256SUMS 校验下载。

- 浏览器配置目录是 Mass 自己的（userData/browser-profile），和用户的 Chrome 分开。设置里「登录网站」用这个配置开一个普通窗口，用户自己登录一次，之后 bot 都是登录状态。
- 「显示窗口」：有的网站（比如 X）不接待无窗口的浏览器，打开后 bot 用看得见的 Chrome 窗口干活。
- bot 不填账号密码、不过人机验证，遇到就叫用户。

## 派活接口（MCP）

Mass 在本机开一个 MCP 服务（`http://127.0.0.1:47821/mcp`，开发版 47822），Claude Code 这类 agent 用它给 bot 派活：`bots`、`task_send`、`task_status`（可等最多 50 秒）、`task_reply`、`task_stop`、`tasks`。派的活就是收件箱里的一次运行，结果和 bot 的问题照常进收件箱；要用别的文件夹这类权限只能用户在收件箱里点。

只听 127.0.0.1，要带口令，别的网页借浏览器打不进来。口令和端口在这台电脑的 userData/mcp.json，不进同步仓库。设置里「复制连接命令」给出 `claude mcp add …` 整行。

## 项目

一件事从提出到交付的全过程（谁提出、交给谁、卡在谁手上、产出了什么、花了多少）记在项目里，左栏的「项目」点进去看。

- 数据文件：数据目录/projects.json（项目：名字、目录、规范范围），数据目录/works/<项目编号>.json（这个项目的事，每件事带一串事件）。都随同步仓库走，按 id 三方合并。
- 事件类型：提出、派活、交回、问、答、审查、返工、动手、提交、发版、完成、备注。交回事件带 status 和 usage（这一段的 token 和花费）；ref 可带 run / bot / commit / version / files。
- 派给 bot 的活，Mass 自己记派活、交回、问、答；收件箱卡片会显示「项目 · 事」，点了跳到那件事。
- 外部 agent 走上面的 MCP：先 `work_start`（项目名 + 标题）开事，`task_send` 带上 `work` 派活，自己做的那部分用 `work_log` 报（审查、返工、动手、提交、发版…），做完 `work_done`。`projects` / `works` / `work` 可以查。

## Codex 引擎

bot 的模型选「Codex · …」就跑在 Codex 上（`src/engine/codex.mjs`，`codex exec --json`，一轮一个进程，用 resume 接着同一个线程）；别的还在内嵌的 pi 上，`src/engine/index.mjs` 按模型分。

- 安装：codex.exe 几百 MB，不打进安装包。设置里点「装 Codex」，Mass 从 npm 官方仓库下 `@openai/codex` 的 Windows 版，按仓库给的 sha512 校验，解压到 userData/engines/codex/<版本>。
- 登录：用这台电脑上 Codex 已有的登录（~/.codex/auth.json）；没有就点「登录」开 `codex login`。不读用户自己的 Codex 配置（`--ignore-user-config`）。模型表取自 Codex 缓存的、这个账号能用的那些。
- Mass 的工具（大脑、同事、定时、问用户、设备备注）经一个只听本机的 MCP 服务给 Codex，每段会话一个随机地址，免审批。
- 文件边界靠 Codex 的 Windows 沙盒（elevated）：只能写 bot 的文件夹和临时目录，能联网；读不拦。沙盒用户访问不了装在用户目录里的程序（比如 `py` 启动器）。
- 会话记录照 pi 的格式写，界面、收件箱、收尾总结照常用；换引擎的 bot 下一段对话重新开。

## Claude Code 引擎

bot 的模型选「claude/…」就跑在这台电脑装好的 Claude Code 上（`src/engine/claude.mjs`，`claude -p --output-format stream-json`，`--resume` 接着同一段）。不打进 Mass：用 Claude 桌面版自带的那份或单独装的 `claude`。登录用 Claude Code 自己的（`claude auth login`，设置里「登录」），存在 ~/.claude，所有程序共用。不读用户的 Claude Code 设置、钩子和 MCP。文件边界经 `--permission-prompt-tool` 每步问 Mass，和 pi 一样。

## 大脑的连线

条目之间的关系存在数据目录的 `brain-links.json`（`{"从>到": {rel, why, by, at}}`），不改条目正文，按键合并同步。关系：补充（从这条看是「细化了」，从那条看是「细节见」）、例外、前提、同类；正文里写编号的仍算「引用」。大脑页打开一条按关系分组显示，连线悬停出 × 可去掉。自动带给 bot 时，搜到的条目会顺带两头相连的条目。之后每条记忆变成「现行」（通过、取代、恢复）时，后台自动给它连线（同样的判断和筛法，排队一条条来，出错不影响通过）。2026-12-15 跑过一遍整批自动连线：按相似度找候选对，deepseek 判关系，保留 220 条（`by: 自动`，可用 `removeLinks({by:'自动'})` 整批撤）。

## 大脑的三类

- **约定**：用户和 bot 怎么合作（偏好、红线、做事方式）。所有现行约定每次都带进每个 bot 的系统提示（只带标题）。
- **规范**：某个项目必须照做的标准和定下的决定。这次的话（或 bot 的工作目录）说到哪个项目（`brain.scopesIn`：hvz、crawler、宣发、workbench、sol、mass），就按内容挑这个项目最相关的几条规范带上；挑之前先去掉项目名，免得光凭项目名就算相关。
- **经验**：踩过的坑和实测做法，照旧按内容搜；说到某个项目时只在这个项目和通用的里面找。

旧的四类（教训、规则、决定、操作要点）交上来照样收：规则、决定 → 规范，教训、操作要点 → 经验。2026-12-15 现有条目用 deepseek 重新分过一遍，原来的分类留在 `was` 字段。
