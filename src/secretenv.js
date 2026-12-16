// Mass 的 key 不放在环境变量里：bot 的 shell、claude/codex 子进程都会继承 process.env。
// Windows 的环境变量名不分大小写。
const RE = /^MASS_.*_KEY$/i;

/** 从 env 里拿走所有 MASS_*_KEY（原地删掉），返回 { 大写名字: 值 } */
function take(env) {
  const out = {};
  for (const k of Object.keys(env)) {
    if (!RE.test(k)) continue;
    out[k.toUpperCase()] = env[k];
    delete env[k];
  }
  return out;
}

/** 给子进程用的副本，不含 MASS_*_KEY */
function clean(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !RE.test(k)));
}

module.exports = { take, clean };
