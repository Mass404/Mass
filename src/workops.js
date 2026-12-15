// 管事的操作：MCP 派活接口（外部 agent）和 bot 自己的工具（主管等）共用一份实现。
// 外部 agent 自己报名字（who 参数），bot 的名字由 forBot 固定填上，bot 不能冒充别人。
const projects = require('./projects');

function make(dataDir) {
  const d = () => (typeof dataDir === 'function' ? dataDir() : dataDir);
  const ref = workId => { const f = projects.find(d(), String(workId)); return { project: f.project.id, id: f.work.id }; };
  return {
    /** 一件事挂到哪：{ project: 项目编号, id: 事编号 }，事不存在就抛错 */
    ref,
    projects: () => projects.projectList(d()).map(p => ({ name: p.name, dirs: p.dirs, open: p.open })),
    start: ({ project, title, text, who }) => {
      const p = projects.getProject(d(), project);
      const w = projects.start(d(), p.id, { title, by: who, text });
      return { id: w.id, project: p.name, projectId: p.id };
    },
    log: ({ work, who, kind, text, ref: r }) => {
      const f = projects.find(d(), String(work));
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
    work: ({ id }) => {
      const f = projects.find(d(), String(id));
      return { project: f.project.name, interventions: projects.interventions(f.work), ...f.work };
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
    works: a => ops.works(a),
    work: a => ops.work(a),
    ref: workId => ops.ref(workId),
  };
}

module.exports = { make, forBot };
