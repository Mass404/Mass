// 后台调模型失败后的退避：30 秒起翻倍、最多 1 小时；同一个输入失败 3 次就停，输入变了再试。
// 只记在内存里，重启清零。
const BASE = 30 * 1000;
const MAX = 60 * 60 * 1000;
const TRIES = 3;

const delay = fails => Math.min(BASE * 2 ** (fails - 1), MAX);

function make() {
  const state = new Map();   // key → { input, fails, until }
  return {
    ready(key, input, now) {
      const s = state.get(key);
      if (!s || s.input !== input) return true;
      return s.fails < TRIES && now >= s.until;
    },
    fail(key, input, now) {
      const s = state.get(key);
      const fails = s && s.input === input ? s.fails + 1 : 1;
      state.set(key, { input, fails, until: now + delay(fails) });
    },
    ok(key) { state.delete(key); },
  };
}

module.exports = { make, delay };
