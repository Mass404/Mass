// node scripts/effort-test.cjs
// 模型思考强度（reasoning effort）：真的 src/store.js、src/main.js、src/engine/*.mjs（electron、子进程是假的）。
// 覆盖：存/改 bot 的 effort、设置页拿到的各模型真实档位、codex 拼 -c model_reasoning_effort、pi 按选择传 thinkingLevel / 不设时照旧、claude 拼 --effort。
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), Module = require('module');
const { EventEmitter } = require('events');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..'), SRC = path.join(ROOT, 'src'), MAIN = path.join(SRC, 'main.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-effort-test-'));

let fail = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'ok  ' : 'FAIL') + ' ' + name + (!cond && extra ? `  -- ${extra}` : '')); if (!cond) fail++; };
const json = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 2)); };

(async () => {
  try {
    // ---------------------------------------------------------------- store：保存 / 读取 / 清掉思考强度
    const S = require(path.join(SRC, 'store.js'));
    const data = path.join(tmp, 'store-data');
    const b1 = S.create(data, { name: 'A', model: 'ocgo/deepseek-v4.1-flash', effort: 'high' });
    ok('store：新建时存 effort', JSON.parse(fs.readFileSync(path.join(data, 'bots', b1.id, 'bot.json'), 'utf8')).effort === 'high');
    ok('store：读出来带 effort', S.get(data, b1.id).effort === 'high');
    S.update(data, b1.id, { name: 'A', model: 'ocgo/deepseek-v4.1-flash', effort: '' });
    ok('store：不设/清空后不再写 effort（照旧）', !('effort' in JSON.parse(fs.readFileSync(path.join(data, 'bots', b1.id, 'bot.json'), 'utf8'))));
    S.update(data, b1.id, { name: 'A', model: 'codex/gpt-6.3-astra', effort: 'persistent' });
    ok('store：改成 persistent 存下来', S.get(data, b1.id).effort === 'persistent');

    // ---------------------------------------------------------------- 引擎：真实档位 / 传参
    const codexHome = path.join(tmp, 'codex-home');
    json(path.join(codexHome, 'auth.json'), {});
    json(path.join(codexHome, 'models_cache.json'), { models: [
      { slug: 'gpt-6.3-astra', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }, { effort: 'max' }, { effort: 'ultra' }, { effort: 'persistent' }], default_reasoning_level: 'medium' },
      { slug: 'gpt-small', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }], default_reasoning_level: 'low' },
      { slug: 'codex-auto-review', supported_reasoning_levels: [{ effort: 'low' }] },
    ] });
    const oldHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexHome;

    const cp = require('child_process');
    const runs = [];
    const keepSpawn = cp.spawn, keepExecFile = cp.execFile;
    cp.spawn = (exe, args) => {
      const child = new EventEmitter();
      const run = { exe, args, input: '' };
      runs.push(run);
      child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
      child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
      child.stdin = { end: t => { run.input = t; setImmediate(() => {
        child.stdout.emit('data', JSON.stringify({ type: 'thread.started', thread_id: 'th1' }) + '\n');
        child.emit('close', 0);
      }); } };
      return child;
    };
    cp.execFile = (exe, args, opts, cb) => cb(null, JSON.stringify({ loggedIn: true }));
    Module.syncBuiltinESMExports();

    const load = f => import(pathToFileURL(path.join(SRC, 'engine', f)).href);
    const codex = await load('codex.mjs');
    const pi = await load('pi.mjs');
    const engine = await load('index.mjs');

    // codex：档位来自 Codex 自己的模型缓存（models_cache.json），只列真实支持的
    ok('codex：effort 档位按模型读出来', JSON.stringify(codex.modelEfforts()['codex/gpt-6.3-astra']) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']));
    ok('codex：别的模型只有自己的档位', JSON.stringify(codex.modelEfforts()['codex/gpt-small']) === JSON.stringify(['low', 'high']));
    ok('codex：auto-review 不列出来', !('codex/codex-auto-review' in codex.modelEfforts()));

    codex.setExe(process.execPath);
    const bot = { id: 't', dir: tmp, workdir: tmp, roots: [tmp], sessionsDir: path.join(tmp, 'eng'), runsDir: path.join(tmp, 'eng'), model: 'codex/gpt-6.3-astra' };
    const cx = await codex.open({ ...bot, effort: 'persistent' }, { mode: 'chat', system: 's', hooks: null });
    await cx.prompt('hi');
    let r = runs.at(-1);
    ok('codex：选 persistent 时命令行带 -c model_reasoning_effort="persistent"', r.args.some((a, i) => a === '-c' && r.args[i + 1] === 'model_reasoning_effort="persistent"'), JSON.stringify(r.args));
    await cx.prompt('再一句');
    r = runs.at(-1);
    ok('codex：续会话（resume）也带这个参数', r.args.includes('resume') && r.args.some((a, i) => a === '-c' && r.args[i + 1] === 'model_reasoning_effort="persistent"'));
    cx.dispose();

    const cx0 = await codex.open({ ...bot, effort: '' }, { mode: 'chat', system: 's', hooks: null });
    await cx0.prompt('hi');
    r = runs.at(-1);
    ok('codex：不设 effort 时命令行不带 model_reasoning_effort（照旧）', !r.args.some(a => String(a).startsWith('model_reasoning_effort')));
    cx0.dispose();

    const cxBad = await codex.open({ ...bot, effort: 'persistent' , model: 'codex/gpt-small' }, { mode: 'chat', system: 's', hooks: null });
    await cxBad.prompt('hi');
    r = runs.at(-1);
    ok('codex：模型不支持的档位不传（不给引擎塞非法值）', !r.args.some(a => String(a).startsWith('model_reasoning_effort')));
    cxBad.dispose();

    // codex.ask（收尾/提炼用的单问单答）也按所选值传
    runs.length = 0;
    cp.execFile = (exe, args, opts, cb) => cb(null, '');   // ask 用 spawn
    let askDone = false;
    const askP = codex.ask({ ...bot, effort: 'high' }, { system: 's', prompt: 'x' }).then(() => { askDone = true; }, () => { askDone = true; });
    await new Promise(res => setTimeout(res, 30));
    const askChild = runs.at(-1);
    ok('codex：ask 也带所选档位', askChild && askChild.args.some((a, i) => a === '-c' && askChild.args[i + 1] === 'model_reasoning_effort="high"'), JSON.stringify(askChild?.args));
    // 让 ask 的 promise 结束
    if (!askDone) {
      // fake spawn 的 stdout 没发 agent_message：正常会 reject，等它 settle
      await askP.catch(() => {});
    }
    cp.spawn = keepSpawn; cp.execFile = keepExecFile; Module.syncBuiltinESMExports();

    // pi：档位来自模型元数据（thinkingLevelMap），只列非 null 的；不设时不发思考参数（照旧）
    ok('pi：deepseek-v4.1-flash 只列 low / high / max', JSON.stringify(pi.modelEfforts()['ocgo/deepseek-v4.1-flash']) === JSON.stringify(['low', 'high', 'max']), JSON.stringify(pi.modelEfforts()));
    const modelMeta = { reasoning: true, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' } };
    const pickHigh = pi.thinkingConfig(modelMeta, 'high');
    ok('pi：选了 high → 会话传 thinkingLevel=high、模型带 reasoning', pickHigh.thinkingLevel === 'high' && pickHigh.model.reasoning === true);
    const pickNone = pi.thinkingConfig(modelMeta, '');
    ok('pi：不设 → 不带 thinkingLevel、模型按不支持思考跑（请求里没有 reasoning 参数，和以前一样）', pickNone.thinkingLevel === undefined && pickNone.model.reasoning === false);
    const pickBad = pi.thinkingConfig(modelMeta, 'medium');
    ok('pi：模型不支持的 medium → 不传', pickBad.thinkingLevel === undefined && pickBad.model.reasoning === false);
    const pickMax = pi.thinkingConfig(modelMeta, 'max');
    ok('pi：max 也可以选', pickMax.thinkingLevel === 'max' && pickMax.model.reasoning === true);

    // 真开一次 pi 会话（不调模型 API）：确认 pi 的 models.json 收下档位配置、会话按选择定 thinkingLevel
    const agentDir = path.join(tmp, 'pi-agent');
    await pi.init({ agentDir, keys: { ocgo: 'test-key' } });
    const pbot = { dir: tmp, workdir: tmp, roots: [tmp], sessionsDir: path.join(tmp, 'pi-sess'), runsDir: path.join(tmp, 'pi-runs'), model: 'ocgo/deepseek-v4.1-flash' };
    const openedHigh = await pi.open({ ...pbot, effort: 'high' }, { agentDir, mode: 'chat', fresh: true, hooks: null });
    ok('pi：开会话选了 high → 会话 thinkingLevel=high', openedHigh.thinkingLevel === 'high', openedHigh.thinkingLevel);
    openedHigh.dispose();
    const openedNone = await pi.open({ ...pbot, effort: '' }, { agentDir, mode: 'chat', fresh: true, hooks: null });
    ok('pi：开会话不设 → 会话 thinkingLevel=off（照旧）', openedNone.thinkingLevel === 'off', openedNone.thinkingLevel);
    openedNone.dispose();

    // 总表：pi、codex、claude 都有档位
    const all = engine.modelEfforts();
    ok('引擎总表：有 pi 和 codex 的模型档位', !!all['ocgo/deepseek-v4.1-flash'] && !!all['codex/gpt-6.3-astra']);
    const claude = await import(pathToFileURL(path.join(SRC, 'engine', 'claude.mjs')).href);
    ok('claude：没装就不列', !Object.keys(all).some(m => m.startsWith('claude/')));
    claude.setExe('claude.exe');
    const withClaude = engine.modelEfforts();
    ok('claude：装了就列 CLI 的五档', ['opus', 'haiku'].every(m => withClaude[`claude/${m}`]?.join() === 'low,medium,high,xhigh,max'));
    claude.setExe('');

    // ---------------------------------------------------------------- main.js：app:state 下发档位、bot 存 effort
    const userData = path.join(tmp, 'ud'), mainData = path.join(tmp, 'main-data');
    json(path.join(userData, 'device.json'), { id: 'dev1', name: 'T' });
    json(path.join(userData, 'settings.json'), { dataDir: mainData });
    json(path.join(userData, 'keys.json'), {});
    const fakeEngine = {
      knownModels: () => ['ocgo/deepseek-v4.1-flash', 'codex/gpt-6.3-astra', 'claude/sonnet'],
      runnableModels: () => ['ocgo/deepseek-v4.1-flash', 'codex/gpt-6.3-astra', 'claude/sonnet'],
      modelEfforts: () => ({ 'ocgo/deepseek-v4.1-flash': ['low', 'high', 'max'], 'codex/gpt-6.3-astra': ['low', 'persistent'] }),
      readMessages: () => [], ask: async () => '{}', open: async () => { throw new Error('不该开会话'); },
    };
    const electron = {
      app: { requestSingleInstanceLock: () => true, quit() {}, getPath: () => userData, getVersion: () => '0.0.0-test', isPackaged: false, on() {}, whenReady: () => new Promise(() => {}) },
      ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
      safeStorage: { isEncryptionAvailable: () => false },
      Notification: class { static isSupported() { return false; } },
      nativeImage: {}, BrowserWindow: {}, dialog: {}, Tray: {}, Menu: {}, powerSaveBlocker: {},
    };
    const handlers = {};
    const req = Module.createRequire(MAIN), mod = { exports: {} };
    const src = fs.readFileSync(MAIN, 'utf8') + '\n;module.exports = { setEngine: e => { engine = e; }, setWin: w => { win = w; }, place };';
    vm.compileFunction(src, ['require', 'module', 'exports', '__filename', '__dirname', 'process', 'console'], { filename: MAIN })(
      id => (id === 'electron' ? electron : req(id)), mod, mod.exports, MAIN, SRC,
      { env: {}, argv: [], platform: process.platform, pid: 4242, resourcesPath: tmp }, { log() {}, error() {} });
    const M = mod.exports;
    M.place.setup({ id: 'dev1', name: 'T', sync: () => false });
    M.setEngine(fakeEngine);
    const ipc = async (ch, ...args) => { const res = await handlers[ch](null, ...args); if (!res.ok) throw new Error(res.error); return res.value; };

    const st = await ipc('app:state');
    ok('设置页下发 efforts 总表', JSON.stringify(st.efforts) === JSON.stringify(fakeEngine.modelEfforts()));
    const created = await ipc('bots:create', { name: '强度测试', model: 'ocgo/deepseek-v4.1-flash', effort: 'max' });
    ok('新建 bot 带 effort，返回里给设置页', created.effort === 'max');
    ok('bot.json 里存了 effort', JSON.parse(fs.readFileSync(path.join(mainData, 'bots', created.id, 'bot.json'), 'utf8')).effort === 'max');
    const updated = await ipc('bots:update', created.id, { name: '强度测试', model: 'ocgo/deepseek-v4.1-flash', effort: '' });
    ok('更新清掉 effort 后不再存', updated.effort === '' && !('effort' in JSON.parse(fs.readFileSync(path.join(mainData, 'bots', created.id, 'bot.json'), 'utf8'))));

    // 界面静态：设置里模型下面有思考强度下拉，没有档位的整行收起来；JS 按模型填选项
    const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
    const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
    ok('界面：模型下面有思考强度下拉，模型没有档位就整行收起来', html.includes('id="f-effort-row" hidden') && html.includes('id="f-effort"') && /row\.hidden = !list\.length/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8')));
    ok('界面：选项按模型从 state.efforts 生成、默认项是「不设置」', /function renderEfforts\(/.test(app) && /appState\.efforts/.test(app) && app.includes('默认（不设置）'));
    ok('界面：保存时把 effort 送给主进程', /effort:\s*\$\('#f-effort'\)\.value/.test(app) && app.includes("addEventListener('change'") && app.includes('renderEfforts('));
  } catch (e) { fail++; console.log('FAIL 抛错', e.stack); }
  finally {
    if (process.env.CODEX_HOME !== undefined) {} // 临时进程，不用恢复
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(fail ? `\n${fail} failed` : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
