// 球后面的桌面：黑洞要把它折弯，得先看得见它。
// 画面只进本机显卡，画完就换掉：不存、不传、也不给 bot。球自己设了不进截屏，所以看到的是它后面的东西，不会自己照自己。
// 截屏的快慢定死，不能中途改：一改，系统就把截屏整个重开，将近一秒没有画面、还占大半个核（12-25 量的）。来了的帧按需要挑着用，后面真变了才每帧都用。
(() => {
  const RATE = 5, HOLD = 900, SOME = { still: 900, use: 180 };   // 一秒来几帧；变了以后盯多久；没人动、人在用电脑时，隔多少毫秒才用一帧
  // 费的是系统录屏本身，和用不用那一帧没关系：一秒 10 帧占一个核的 14%，5 帧 6%（12-28 量的），录小一点几乎不省。人走开了就整个停掉
  /** ask：问主进程球在哪块屏上，要那块屏的编号；seen(frame)：用一帧，返回球后面那一小块变了没有；gone：看不到了；busy：后面开始变了、停了 */
  window.Behind = ({ ask, seen, gone, busy }) => {
    let track = null, size = null, on = false, turn = 0, until = 0, last = 0, blind = 0, using = false, here = true, asleep = false, lively = false, again = 0, wait = 1000, used = 0;
    function drop() { clearTimeout(again); track?.stop(); track = size = null; }
    const settle = t => { const quick = t < until; if (lively !== quick) busy(lively = quick); };
    async function start() {
      const me = ++turn; drop();
      try {
        const id = await ask(); if (me !== turn || !id) return;
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: RATE, maxWidth: 7680, maxHeight: 4320 } } });
        if (me !== turn) return s.getTracks().forEach(t => t.stop());
        track = s.getVideoTracks()[0]; const r = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();   // 直接拿原始的帧：用不上的当场扔，不白转一道
        for (;;) {
          const { value: f, done } = await r.read(); if (done) break; if (me !== turn) { f.close(); return; }
          const t = performance.now(), gap = t < until ? 0 : using ? SOME.use : SOME.still; wait = 1000;
          try { if (!asleep && t >= blind && t - last >= gap - 20) { last = t; used++; size = [f.displayWidth, f.displayHeight]; if (await seen(f)) until = t + HOLD; } } finally { f.close(); } settle(t);
        }
      } catch { /* 下面一起收拾 */ }
      if (me === turn && on) fail();
    }
    /** 锁屏、换显卡、别的程序独占屏幕：先不折弯，过一会儿再试，越试越慢 */
    function fail() { drop(); gone(); clearTimeout(again); again = setTimeout(() => { if (on && here) start(); }, wait); wait = Math.min(60e3, wait * 2); }
    const wake = () => { until = performance.now() + HOLD; settle(until - 1); };
    return {
      on() { if (!on) { on = true; until = performance.now() + HOLD; if (here) start(); } },
      off() { on = false; turn++; drop(); },
      /** 球换到另一块屏上了 */
      again() { if (on && here) start(); },
      use(v) { using = v; }, here(v) { if (here === v) return; here = v; if (!on) return; if (v) { wake(); start(); } else { turn++; drop(); gone(); settle(Infinity); } }, wake,
      /** 张开的时候不看；收回来接着看，头一小会儿的不要：那几帧里还有张开的圆 */
      nap(v) { asleep = v; if (!v) { blind = performance.now() + 130; wake(); } },
      get rate() { return track ? RATE : 0; }, get used() { return used; }, get size() { return size; },
    };
  };
})();
