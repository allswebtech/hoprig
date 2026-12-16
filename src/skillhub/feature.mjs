// Skills in the dashboard, as a server feature: { name, routes, start, close }.
//
// Behind the owner's login like every /api route (or another dashboard's machine token: that is the same owner
// looking at this computer). Tia's token is not accepted here, and every project folder must be inside the
// dashboard's folders (server.roots).
//
//   GET  /api/skillhub?project=<dir>          installed skills (user, and the project), recent project folders, settings
//   GET  /api/skillhub/suggest?project=<dir>  catalog suggestions with their reasons (no project: the ones for you,
//                                             in every project)
//   GET  /api/skillhub/find?q=<words>         catalog + skills.sh search
//   POST /api/skillhub/review   { spec, project?, scope }   fetch into quarantine → the review (files, scan, SKILL.md)
//   POST /api/skillhub/approve  { id, overwriteLocal? }     install the reviewed files
//   POST /api/skillhub/cancel   { id }
//   POST /api/skillhub/check    { project? }                newer versions (network)
//   POST /api/skillhub/update-review { name, project? }     the review of an update, with the diff
//   POST /api/skillhub/remove   { name, project? }          POST /api/skillhub/undo { name, project? }
//   GET  /api/skillhub/tools?project=&fresh=1   tools catalog skills need: installed / latest / command, needed (a
//                                               skill installed here uses it); from the last look, stale after an hour
//   POST /api/skillhub/tools/<id>/update        start that command as a job (the page asked the owner first):
//                                               answers at once { started, command }; one at a time
//   GET  /api/skillhub/tools/job                that job: { id, bin, running, lines, ok, error } (error: why, in
//                                               one sentence from npm's words), or { id: null } before any
//   POST /api/skillhub/settings { weekly }      the weekly update check (it only tells; it never installs)
//   GET  /api/skillhub/worth                    "Worth adding": hub skills the weekly look found for your projects
//                                               (review: { hub, path, commit, project? }; find also lists hub skills)
//   GET  /api/skillhub/fit?project=<dir>  POST /api/skillhub/fit/choice { project, fit }   skills that fit its technology (fit.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recentFolders, resolveRoots, within } from '../server/folders.mjs';
import { detectProject } from './detect.mjs';
import * as fitting from './fit.mjs';
import * as hub from './hub.mjs';
import { usedHere } from './inuse.mjs';
import { hubDir } from './store.mjs';
import * as hubs from './hubs.mjs';
import { catalogTools, checkTool, failCause, updateTool } from './tools.mjs';

const WEEK = 7 * 24 * 3600_000;
const TOOL_LOOK_MS = 3600_000; // a look of the tools older than this is said to be stale
const fail = (status, message) => Object.assign(new Error(message), { status });
const settingsFile = () => path.join(hubDir(), 'settings.json');

export function readSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return { weekly: s.weekly === true, lastCheck: Number(s.lastCheck) || 0, lastResult: Array.isArray(s.lastResult) ? s.lastResult : [] };
  } catch {
    return { weekly: false, lastCheck: 0, lastResult: [] };
  }
}

function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  fs.mkdirSync(hubDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s));
  return s;
}

/** A review for the page: everything except the server's own quarantine path. */
const forPage = (r) => {
  const { folder, ...rest } = r;
  return rest;
};

/**
 * The catalog's skills meant for the person in every project (scope "user"), shaped like a project's suggestions. All of
 * them, also one from another repository where it is not used here: one press away, with its why.
 */
async function forYou() {
  const have = new Set(hub.installed({}).skills.map((s) => s.name));
  const user = hub.loadCatalog().entries.filter((e) => e.scope === 'user');
  const used = await usedHere(user.filter((e) => !have.has(e.skill)));
  const suggestions = user.map((e) => ({
    id: e.id, name: e.skill, for: e.for, license: e.license,
    source: e.bundled ? 'bundled with Hoprig' : `${e.repo}/${e.path}@${e.commit.slice(0, 7)}`,
    // The same words as a project's suggestions of these skills (detect.mjs): one wording wherever they are offered.
    scope: 'user', why: [hub.userWhy(e, used[e.id])], installed: have.has(e.skill), tool: e.tool ? e.tool.id : null,
    command: `hoprig skills add ${e.id} --user`,
  }));
  return { project: null, stacks: {}, artifacts: {}, repos: [], suggestions, ideas: [] };
}

/** `opts`: { checkEveryMs (tests), now() }. */
export function skillhubFeature(sctx, opts = {}) {
  const roots = () => resolveRoots(sctx.config().server.roots);
  const allowed = (real) => roots().some((r) => within(real, r));
  const projectOf = (v) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !path.isAbsolute(v) || v.includes('\0')) throw fail(400, 'a project is an absolute folder path');
    return v;
  };
  const scopeOpts = (b) => (projectOf(b.project) && b.scope !== 'user' ? { project: b.project } : {});
  const nameOf = (v) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v)) throw fail(400, 'bad skill name');
    return v;
  };
  // Tia's own token never reaches these routes (the server does not trust it outside her call route); refuse it
  // here too, so a change in that rule cannot open skill installs to her.
  const ownerOnly = (req) => {
    if (/^Bearer\s+tia_/i.test(String(req.headers.authorization || ''))) throw fail(403, 'skills are managed by the owner only');
  };
  let timer = null;
  let toolJob = null; // the one tool install at a time (Skills → Tools): its lines and how it ended
  let toolLook = null; // { at, tools }: the last look of the tools (their --version, npm view, npm prefix -g)
  const checkAll = () => Promise.all(catalogTools().map((t) => checkTool(t, opts.toolRun ? { run: opts.toolRun } : {})));

  let checking = false; // one check at a time: the hourly look starts no second one while a slow network holds the first

  async function weeklyCheck() {
    const s = readSettings();
    const now = (opts.now || Date.now)();
    if (checking || !s.weekly || now - s.lastCheck < WEEK) return null;
    checking = true;
    try {
      return await weeklyRun(now);
    } finally {
      checking = false;
    }
  }

  async function weeklyRun(now) {
    const found = [];
    const scopes = [{}];
    for (const f of recentFolders([], roots(), 30)) if (fs.existsSync(path.join(f.path, '.claude', 'skills', '.hoprig-skills.json'))) scopes.push({ project: f.path });
    for (const sc of scopes) {
      const r = await hub.checkUpdates(sc, { allowed }).catch(() => []);
      for (const u of r) if (u.state === 'update') found.push({ name: u.name, project: sc.project || null });
    }
    // The scout: new skills from the hubs that fit the projects, only offered ("Worth adding"); a failure is a line.
    const hubList = opts.hubs || hubs.loadHubs().hubs;
    const worth = await hubs.scout({ hubs: hubList, projects: recentFolders([], roots(), 30), now: () => now, ...(opts.hubListing ? { list: opts.hubListing } : {}) })
      .catch((e) => ({ at: now, results: [], lines: [String(e.message)] }));
    hubs.saveWorth(worth);
    if (worth.results.length) {
      await Promise.resolve(sctx.notify({ title: `Skills worth adding: ${worth.results.length}`, message: `${worth.results.slice(0, 5).map((w) => w.name).join(', ')}. Nothing was added; see them on the Skills page.`, status: 'automation', session: '', url: '' })).catch(() => {});
    }
    writeSettings({ lastCheck: now, lastResult: found });
    if (found.length) {
      await Promise.resolve(sctx.notify({ title: `Skill updates: ${found.length}`, message: `${found.map((f) => f.name).join(', ')}. Review them on the Skills page.`, status: 'automation', session: '', url: '' })).catch(() => {});
    }
    return found;
  }

  // The first-code fit (fit.mjs): projects whose choice is on get their fit once they first have code. `looking` holds
  // the projects whose look runs now, so the page can say so; one look at a time.
  let fitTimer = null;
  const looking = new Set();
  let fitRun = null;
  const firstCodeFit = () => {
    if (fitRun) return fitRun;
    const fit = opts.fit || fitting.fitProject;
    fitRun = fitting.firstCodeFits({ allowed, fit: async (o) => {
      looking.add(o.dir);
      try {
        return await fit(o);
      } finally {
        looking.delete(o.dir);
      }
    } }).finally(() => {
      fitRun = null;
    });
    return fitRun;
  };
  /** The lists, with `looking` (its look runs now) and `hasCode` (a look would find something to go by). */
  const fitState = (lists) => {
    let code = false;
    try {
      code = fitting.hasCode(detectProject(lists.project));
    } catch {
      /* not readable now */
    }
    return { ...lists, looking: looking.has(lists.project), hasCode: code };
  };

  const routes = [
    ['GET', /^\/api\/skillhub$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      const s = readSettings();
      return {
        user: hub.installed({}),
        home: os.homedir(), // shown as ~/… on the page
        roots: roots(), // the folders a project may be in: the page's "Another folder…" refuses others before it asks
        project: project ? hub.installed({ project }, { allowed }) : null,
        projects: recentFolders([], roots(), 20).map((f) => ({ path: f.path, short: f.short, name: f.name })),
        settings: s,
      };
    }],
    ['GET', /^\/api\/skillhub\/suggest$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      return project ? hub.suggest(project, { allowed }) : forYou();
    }],
    ['GET', /^\/api\/skillhub\/find$/, async (req, m, q) => {
      ownerOnly(req);
      const r = await hub.find(String(q.get('q') || ''), opts.fetch ? { fetchImpl: opts.fetch } : {});
      return { ...r, hubs: hubs.findInHubs(r.query, opts.hubs || hubs.loadHubs().hubs) }; // the hub skills the last look read
    }],
    ['POST', /^\/api\/skillhub\/review$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      if (b.hub !== undefined) {
        // A hub skill: the address comes from the hub list, the commit is the one the weekly look read.
        const hs = hubs.hubReviewSpec(b, opts.hubs || hubs.loadHubs().hubs);
        const hsc = scopeOpts(b);
        return forPage(await hub.prepare(hs.spec, { project: hsc.project || null, forceProject: Boolean(hsc.project), commit: hs.commit, hub: hs.hub, allowed }));
      }
      if (typeof b.spec !== 'string' || !b.spec.trim() || b.spec.length > 500) throw fail(400, 'name a skill');
      const sc = scopeOpts(b);
      return forPage(await hub.prepare(b.spec.trim(), { project: sc.project || null, forceProject: Boolean(sc.project) && b.scope === 'project', allowed }));
    }],
    ['POST', /^\/api\/skillhub\/approve$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      return hub.approve(b.id, { overwriteLocal: b.overwriteLocal === true });
    }],
    ['POST', /^\/api\/skillhub\/cancel$/, async (req) => {
      ownerOnly(req);
      hub.cancel((await sctx.readJson(req)).id);
      return { ok: true };
    }],
    ['POST', /^\/api\/skillhub\/check$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      const project = projectOf(b.project);
      return { user: await hub.checkUpdates({}), project: project ? await hub.checkUpdates({ project }, { allowed }) : null };
    }],
    ['POST', /^\/api\/skillhub\/update-review$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      return forPage(await hub.prepareUpdate(nameOf(b.name), scopeOpts(b), { allowed }));
    }],
    ['POST', /^\/api\/skillhub\/remove$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      hub.remove(nameOf(b.name), scopeOpts(b), { allowed });
      return { ok: true };
    }],
    ['POST', /^\/api\/skillhub\/undo$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      hub.undo(nameOf(b.name), scopeOpts(b), { allowed });
      return { ok: true };
    }],
    ['GET', /^\/api\/skillhub\/tools$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      // The last npm look answers at once (it took seconds each time the fold opened); one older than an hour says
      // so (stale), and the page asks again with fresh=1 to fill in the newest version.
      const now = (opts.now || Date.now)();
      if (q.get('fresh') === '1' || !toolLook) toolLook = { at: now, tools: await checkAll() };
      const have = new Set([...hub.installed({}).skills, ...(project ? hub.installed({ project }, { allowed }).skills : [])].map((s) => s.name));
      return {
        tools: toolLook.tools.map((t) => ({ ...t, needed: (catalogTools().find((c) => c.id === t.id)?.skills || []).some((n) => have.has(n)) })),
        at: toolLook.at, stale: now - toolLook.at > TOOL_LOOK_MS,
      };
    }],
    ['POST', /^\/api\/skillhub\/tools\/([a-z0-9-]+)\/update$/, async (req, m) => {
      ownerOnly(req);
      await sctx.readJson(req);
      const t = catalogTools().find((x) => x.id === m[1]);
      if (!t) throw fail(404, 'no such tool');
      if (toolJob && toolJob.running) throw fail(409, `${toolJob.bin} is being installed; wait until it ends`);
      const j = { id: t.id, bin: t.bin, running: true, lines: [], ok: null, error: null };
      toolJob = j;
      let checked;
      try {
        checked = await checkTool(t, opts.toolRun ? { run: opts.toolRun } : {});
      } catch (e) {
        Object.assign(j, { running: false, ok: false, error: e.message });
        throw e;
      }
      // npm takes a minute or more: the page follows the job (GET …/tools/job) instead of waiting on this answer.
      // npm's lines name its log under the home folder: the page shows the home as ~.
      const home = os.homedir();
      const onLine = (l) => {
        j.lines.push(String(l).split(home + path.sep).join('~/'));
        if (j.lines.length > 60) j.lines.splice(0, j.lines.length - 60);
      };
      const ended = (patch) => {
        Object.assign(j, { running: false, ...patch });
        toolLook = null; // installed or not, the next list looks again
      };
      updateTool(checked, { onLine, ...(opts.toolStream ? { run: opts.toolStream } : {}) }).then(
        (r) => ended({ ok: r.ok, error: r.ok ? null : failCause(j.lines, r.code, t.bin) }),
        (e) => ended({ ok: false, error: `${t.bin} was not installed: ${e.message}` }));
      return { started: true, command: checked.commandText };
    }],
    ['GET', /^\/api\/skillhub\/tools\/job$/, async (req) => {
      ownerOnly(req);
      return toolJob ? { ...toolJob, lines: toolJob.lines.slice(-20) } : { id: null, running: false, lines: [], ok: null, error: null };
    }],
    ['POST', /^\/api\/skillhub\/settings$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      if (typeof b.weekly !== 'boolean') throw fail(400, 'weekly is true or false');
      return writeSettings({ weekly: b.weekly });
    }],
    ['GET', /^\/api\/skillhub\/worth$/, async (req) => {
      ownerOnly(req);
      return hubs.worthNow({ allowed });
    }],
    // Skills that fit a project's technology (fit.mjs): its three lists and its choice, kept in Hoprig's state.
    ['GET', /^\/api\/skillhub\/fit$/, async (req, m, q) => {
      ownerOnly(req);
      const project = projectOf(q.get('project'));
      if (!project) throw fail(400, 'name a project');
      return fitState(fitting.fitLists(project, { allowed }));
    }],
    ['POST', /^\/api\/skillhub\/fit\/choice$/, async (req) => {
      ownerOnly(req);
      const b = await sctx.readJson(req);
      const project = projectOf(b.project);
      if (!project) throw fail(400, 'name a project');
      if (typeof b.fit !== 'boolean') throw fail(400, 'fit is true or false');
      const at = hub.installed({ project }, { allowed }).root; // inside the dashboard's folders, or refused
      fitting.setFitChoice(at, b.fit);
      // Turned on for a project that has code: its first-code look runs now, not at the next hourly look (the page said
      // "Hoprig looks once the project has code" over a project with code, and nothing looked for up to an hour).
      if (b.fit) firstCodeFit().catch(() => {});
      return fitState(fitting.fitLists(at, { allowed }));
    }],
  ];


  // A project outside the dashboard's folders is refused (store.mjs scopeOf); the refusal names the folders it may use,
  // the home as ~ (it said only "outside", and the page's Try again could only fail again).
  const OUTSIDE = 'that folder is outside the folders this dashboard may use';
  const shown = (p) => (p === os.homedir() || p.startsWith(os.homedir() + path.sep) ? `~${p.slice(os.homedir().length)}` : p);
  const named = routes.map(([m, re, fn]) => [m, re, async (...a) => {
    try {
      return await fn(...a);
    } catch (e) {
      if (e && e.status === 403 && e.message === OUTSIDE) throw fail(403, `${OUTSIDE}: ${roots().map(shown).join(', ')}`);
      throw e;
    }
  }]);

  return {
    name: 'skillhub',
    routes: named,
    weeklyCheck,
    firstCodeFit,
    start() {
      // Hourly look; the real check runs once a week and only when the owner turned it on.
      timer = setInterval(() => weeklyCheck().catch(() => {}), opts.checkEveryMs || 3600_000);
      timer.unref?.();
      // Hourly too: the first-code fit of the projects whose choice is on (it changes nothing in a project without code).
      fitTimer = setInterval(() => firstCodeFit().catch(() => {}), opts.checkEveryMs || 3600_000);
      fitTimer.unref?.();
    },
    close() {
      clearInterval(timer);
      clearInterval(fitTimer);
    },
  };
}
