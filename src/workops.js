// 管事的操作：MCP 派活接口（外部 agent）和 bot 自己的工具（主管等）共用一份实现。
// 外部 agent 自己报名字（who 参数），bot 的名字由 forBot 固定填上，bot 不能冒充别人。
const fs = require('./fsturn');
const path = require('path');
const projects = require('./projects');
const S = require('./steps');

// 厂牌配置：数据目录/brand/ 下的这几个文件，缺哪个就给空
const BRAND_FILES = ['brand.json', 'rules.json', 'games.json', 'guide.md', 'writing.md', 'writing-examples.md'];

// 老数据里没有「厂牌」项目就补上
function ensureBrand(dir) {
  if (!projects.projects(dir).some(p => require('./posts').roomOf(p).room === 'editorial')) projects.saveProject(dir, { name: '厂牌', dirs: [], scope: '宣发' });
}

/** opts.changed(ref, 改之前的事)：要求、步骤变了，主进程据此告诉正在做的人；opts.nameOf(哪一行)：流程模板里的这一步现在归谁 */
function make(dataDir, opts = {}) {
  const d = () => (typeof dataDir === 'function' ? dataDir() : dataDir);
  const ref = workId => { const f = projects.find(d(), String(workId)); return { project: f.project.id, id: f.work.id }; };
  const logAll = (f, events) => { for (const e of events) projects.log(d(), f.project.id, f.work.id, e); };
  const look = f => { const v = S.view(projects.find(d(), f.work.id).work); return { brief: v.brief.filter(b => b.on).map(b => ({ id: b.id, text: b.text })), steps: v.steps.map(s => ({ id: s.id, text: s.text, who: s.who || '还没定人', state: S.STATES[s.state] })) }; };
  /** 开事时带的要求、步骤：没写步骤的，写了 flow 就照模板 */
  const begin = (f, { who, brief, steps, flow }) => {
    const want = (Array.isArray(brief) ? brief : brief ? [brief] : []).map(text => ({ op: 'add', text }));
    const name = flow || S.guess(f.work.title), list = Array.isArray(steps) && steps.length ? steps : name ? S.fromTemplate(name, opts.nameOf) : [];
    if (flow && !S.TEMPLATES[flow]) throw new Error(`没有这种流程：${flow}（有：${Object.keys(S.TEMPLATES).join('、')}）`);
    logAll(f, [...(want.length ? S.changeEvents(f.work, who, { ops: want }) : []), ...(list.length ? [S.planEvent(who, list)] : [])]);
  };
  return {
    /** 改要求：加、改、划掉；redo 是因此要重做的步骤。做完的步骤要重做，只有用户点头才算（force） */
    brief: ({ work, who, ops, redo = [], force }) => {
      const f = projects.find(d(), String(work)); if (f.work.status === 'done') throw new Error('这件事已经完成了，先重开');
      const v = S.view(f.work), over = force ? [] : redo.filter(id => ['check', 'done'].includes(v.steps.find(s => s.id === id)?.state)), at = new Date().toISOString();
      const events = S.changeEvents(f.work, who, { ops: ops || [], redo: redo.filter(id => !over.includes(id)) });
      if (!events.length && !over.length) throw new Error('没有要改的');
      logAll(f, events); if (events.length) opts.changed?.({ project: f.project.id, id: f.work.id }, at);
      return { ...look(f), did: events.map(e => e.text), ...(over.length ? { redo: over, note: `已经做过的「${over.map(id => v.steps.find(s => s.id === id).text).join('、')}」要不要重做，等用户点头` } : {}) };
    },
    /** 改步骤：set 整个重列，add 加一步，edit 改内容或换人，drop 去掉没开工的，ok 标好了，redo 要重做 */
    plan: ({ work, who, op, steps, step, after, id, ids, text, to, flow }) => {
      const f = projects.find(d(), String(work)), v = S.view(f.work), all = (ids || (id ? [id] : [])).map(String), name = x => v.steps.find(s => s.id === x)?.text, miss = all.find(x => !name(x));
      if (f.work.status === 'done') throw new Error('这件事已经完成了，先重开');
      if (miss) throw new Error(`没有这一步：${miss}`);
      let e;
      if (op === 'set') e = S.planEvent(who, Array.isArray(steps) && steps.length ? steps.map(x => ({ ...(v.steps.find(o => o.id === x.id) || {}), ...x })) : S.fromTemplate(flow, opts.nameOf));
      else if (op === 'add') { const x = S.step(step || { text, who: to }); e = { who, kind: '步骤', text: `加一步：${x.text}${x.who ? `（${x.who}）` : ''}`, ref: { op, step: x, ...(after ? { after } : {}) } }; }
      else if (!all.length) throw new Error('要写是哪一步（id）');
      else if (op === 'edit') { const s = v.steps.find(o => o.id === all[0]); e = { who, kind: '步骤', text: `改一步：${s.text}${text ? ` → ${text}` : ''}${to !== undefined ? `，换成${to || '还没定人'}` : ''}`, ref: { op, id: s.id, ...(text ? { text: S.step({ text }).text } : {}), ...(to !== undefined ? { who: String(to).slice(0, 20) } : {}) } }; }
      else if (op === 'drop' || op === 'ok' || op === 'redo') e = { who, kind: '步骤', text: `${{ drop: '去掉', ok: '好了', redo: '要重做' }[op]}：${all.map(name).join('、')}`, ref: { op, ids: all } };
      else throw new Error('op 只能是 set、add、edit、drop、ok、redo');
      logAll(f, [e]);
      return look(f);
    },
    /** 一件事挂到哪：{ project: 项目编号, id: 事编号 }，事不存在就抛错 */
    ref,
    projects: () => { ensureBrand(d()); return projects.projectList(d()).filter(p => !p.off).map(p => ({ name: p.name, dirs: projects.localDirs(d(), p), open: p.open })); },
    start: ({ project, title, text, who, brief, steps, flow }) => {
      if (flow && !S.TEMPLATES[flow]) throw new Error(`没有这种流程：${flow}（有：${Object.keys(S.TEMPLATES).join('、')}）`);
      const p = projects.getProject(d(), project), plan = Array.isArray(steps) ? steps.map(S.step) : [];   // 步骤写错的先报，不留半件事
      const w = projects.start(d(), p.id, { title, by: who, text });
      begin({ project: p, work: w }, { who, brief, steps: plan, flow });
      return { id: w.id, project: p.name, projectId: p.id };
    },
    log: ({ work, who, kind, text, ref: r }) => {
      const f = projects.find(d(), String(work));
      // 放行、指纹、用户说的发没发，只由 Mass 自己记，谁报的都不认
      if (r && typeof r === 'object') { r = { ...r }; delete r.approved; delete r.approvedAll; delete r.hash; delete r.sent; delete r.notSent; delete r.auto; }
      if (kind === '提交' && !r?.action && require('./posts').roomOf(f.project).room === 'editorial') {
        const E = require('./editorial'), why = E.badSubmit(String(text || ''), E.isPiece(f.work) ? E.pieceOf(f.work).text : ''); if (why) throw new Error(why);
      }
      return { id: projects.log(d(), f.project.id, f.work.id, { who, kind, text, ref: r }).id };
    },
    done: ({ work, who, text }) => {
      const f = projects.find(d(), String(work));
      return projects.summary(projects.done(d(), f.project.id, f.work.id, { who, text }));
    },
    rename: ({ work, title }) => {
      const f = projects.find(d(), String(work));
      return projects.summary(projects.rename(d(), f.project.id, f.work.id, title));
    },
    /** 不给 project 就列所有项目的 */
    works: ({ project, status } = {}) => {
      const list = project ? [projects.getProject(d(), project)] : projects.projects(d());
      return list.flatMap(p => projects.works(d(), p.id).filter(w => !status || w.status === status).map(w => ({ project: p.name, ...projects.summary(w) })));
    },
    /** 厂牌配置（品牌、规则、游戏、写作指南）；缺文件给空。顺便保证有「厂牌」项目。 */
    brand: () => {
      ensureBrand(d());
      const out = {};
      for (const f of BRAND_FILES) {
        let raw = '';
        try { raw = fs.readFileSync(path.join(d(), 'brand', f), 'utf8'); } catch { /* 没有就空 */ }
        const key = f.replace(/\.\w+$/, '');
        if (f.endsWith('.json')) { try { out[key] = raw ? JSON.parse(raw) : {}; } catch { out[key] = {}; } }
        else out[key] = raw;
      }
      return out;
    },
    /** 稿件 / 互动的放行状态：{ approved, hash, posted, unsure, items } */
    pieceStatus: ({ work }) => projects.pieceStatus(projects.find(d(), String(work)).work),
    work: ({ id }) => {
      const f = projects.find(d(), String(id));
      return { project: f.project.name, interventions: projects.interventions(f.work), now: look(f), ...f.work };
    },
  };
}

/**
 * bot 自己用的那一份：who 固定是 bot 的名字。
 * onStart(ref)：bot 开了新事时通知一下，主进程据此把当前这次运行挂到那件事上。
 */
function forBot(ops, botName, onStart) {
  return {
    projects: () => ops.projects(),
    start: a => { const r = ops.start({ ...a, who: botName }); onStart?.({ project: r.projectId, id: r.id }); return r; },
    log: a => ops.log({ ...a, who: botName }),
    done: a => ops.done({ ...a, who: botName }),
    rename: a => ops.rename(a),
    brief: a => ops.brief({ ...a, who: botName, force: false }),
    plan: a => ops.plan({ ...a, who: botName }),
    ...(ops.room ? { room: a => ops.room({ ...a, who: botName, kind: 'bot' }) } : {}),
    works: a => ops.works(a),
    work: a => ops.work(a),
    brand: () => ops.brand(),
    pieceStatus: a => ops.pieceStatus(a),
    ref: workId => ops.ref(workId),
  };
}

// 两边（MCP、bot）共用的说明
const STEP = { type: 'object', properties: { id: { type: 'string', description: '原来就有的步骤带上编号' }, text: { type: 'string', description: '做什么，十个字左右' }, who: { type: 'string', description: 'bot 的名字；用户做的写「你」；没定就空着' } }, required: ['text'] };
const BRIEF_TOOL = { name: 'work_brief', description: '改一件事的要求：加、改、划掉。要求只有这一份是准的，派活时 Mass 自动带给做的人，正在做的人会马上收到变了的部分。编号用 work 看。已经做过的步骤要重做的写进 redo，由用户点头。',
  inputSchema: { type: 'object', properties: { work: { type: 'string' }, ops: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: ['add', 'edit', 'drop'] }, id: { type: 'string' }, text: { type: 'string' } }, required: ['op'] } }, redo: { type: 'array', items: { type: 'string' } } }, required: ['work', 'ops'] } };
const PLAN_TOOL = { name: 'work_plan', description: `列一件事的步骤，或者改。用户靠这个看谁在做、做到哪。op：set 整个重列（steps，或者 flow 用现成的流程：${Object.keys(S.TEMPLATES).join('、')}）/ add 加一步 / edit 改内容或换人 / drop 去掉没开工的 / ok 看过没问题 / redo 要重做。在做、交回、等回答 Mass 自己会改，不用报。`,
  inputSchema: { type: 'object', properties: { work: { type: 'string' }, op: { type: 'string', enum: ['set', 'add', 'edit', 'drop', 'ok', 'redo'] }, steps: { type: 'array', items: STEP }, flow: { type: 'string' }, step: STEP, after: { type: 'string', description: 'add 时插在哪一步后面' }, ids: { type: 'array', items: { type: 'string' } }, text: { type: 'string' }, to: { type: 'string', description: 'edit 时换成谁' } }, required: ['work', 'op'] } };
const START_MORE = { brief: { type: 'array', items: { type: 'string' }, description: '用户的要求，一条一句' }, steps: { type: 'array', items: STEP, description: '分几步、每步谁做；一个人一次能做完的不用列' }, flow: { type: 'string', description: `现成的流程：${Object.keys(S.TEMPLATES).join('、')}；写了就不用列 steps` } };

module.exports = { make, forBot, BRIEF_TOOL, PLAN_TOOL, START_MORE };
