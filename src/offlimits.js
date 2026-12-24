// bot 一律不碰的平台。12-23 小红书给账号发了违规预警（疑似用工具或脚本自动浏览、查看或发布），再犯会影响账号：
// 只在本机备材料，由用户自己发。写文件、搜资料时提到它不算碰，要打开它、连它、点手机上的它才拦。
const SITES = [{ name: '小红书', re: /(?:^|[^\w-])(?:[\w-]+\.)*(?:xiaohongshu\.com|xhslink\.com|xhscdn\.com|rednote\.com)(?![\w-])|com\.xingin\.xhs/i }];
// 会把网址打开或连过去的命令。grep、cat 这类只是读字，不算
const REACH = /(?:^|[\s;&|(`"'\/\\])(?:agent-browser|curl|wget|adb|start|explorer|msedge|chrome|firefox|playwright|yt-dlp|invoke-webrequest|invoke-restmethod|iwr|irm|start-process|node|python3?|py|npx|bun|deno)(?:\.exe)?(?=["'\s]|$)/i;
const URL_TOOLS = /web_?(?:read|fetch)|fetch|navigate|browser|open_?url|goto|download/i;

/** 要碰不许碰的平台就返回原因，不碰返回 '' */
function check(tool, input) {
  const command = input && typeof input.command === 'string' ? input.command : '';
  const said = command ? (REACH.test(command) ? command : '') : URL_TOOLS.test(String(tool || '')) ? JSON.stringify(input || {}) : '';
  const hit = said && SITES.find(s => s.re.test(said));
  return hit ? `不能打开${hit.name}：它警告过账号用工具自动操作，再犯会影响账号。只在本机备好图和文字交给用户自己发，链接和数据问用户要。不要换别的办法打开` : '';
}

module.exports = { check };
