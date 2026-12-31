// 哪一家的额度用完了、几点恢复。有的家（Command Code）查不到周额度，只有报错里写着；记下来，后面的活直接用候补，不用每件都先撞一次。
// 跟着设备登记同步：两台用同一把 key 的，一台撞到了另一台也知道（12-31 用户：「备用的anti怎么还没有生效，现在自动选模型还是不太智能呀」）
const fs = require('./fsturn');
const SHARED = new Set(['ocgo', 'cmdcode']);   // key 两台同一份；别家各台自己登录，各算各的
const AGAIN_MS = 3 * 3600e3;   // 隔这么久放一件去试试：可能充了值、换了套餐

const read = file => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
function make(file) {
  const put = (service, v) => { fs.writeFileSync(file + '.tmp', JSON.stringify({ ...read(file), [service]: v }, null, 2)); fs.renameSync(file + '.tmp', file); };
  return {
    all: () => read(file),
    hit: (service, until, now = Date.now()) => put(service, { until, at: now }),
    /** 又能用了。本来就没记就不写，返回 false */
    clear(service, known, now = Date.now()) { if (!(known || read(file)[service]?.until)) return false; put(service, { until: 0, at: now }); return true; },
  };
}
/** 这家在那台用完了没有：返回恢复的时刻，没有是 0。mine 本机记的；devices 各台登记的（带 spent） */
function until(service, device, { me, mine, devices, now = Date.now() }) {
  const of = id => (id === me ? mine : devices.find(d => d.id === id)?.spent || {})[service];
  const r = SHARED.has(service) ? [me, ...devices.map(d => d.id).filter(id => id !== me)].map(of).filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0))[0] : of(device);
  return r && r.until > now && now - r.at < AGAIN_MS ? r.until : 0;
}
module.exports = { make, until, AGAIN_MS };
