// Projects in step between this person's computers. A light look (every 30 minutes by the upkeep, and right before a
// session or chat starts in a project) fetches each project's repositories and moves ONE kind of branch: a clean
// branch that is only behind, with nothing under way, no session or chat open in that folder, in a place whose switch
// (automation.workspace.ffProjects: { "<place>": true }, "projects" for the projects folder) is on. The move is git's
// fast-forward only (`merge --ff-only`): it refuses by itself when a changed file of the owner's is among the new
// commits. Never a merge, a reset, a rebase, a stash or a push; a default branch is never pushed here.
//
// What is left is kept as one row each (a file in the state folder, read without any network by the page):
//   behind    the git server has newer commits and the branch was not moved (switch off, a session open, a rebase under way)
//   dirty     newer commits, but they touch a file changed here
//   diverged  both sides have new commits
//   unpushed  commits only on this computer
// Nothing in step has a row: the list is empty and the page shows nothing.
//
// The AI brain follows its git server in the same look (followBrain), whatever the workspace's "sync" switch says: a
// linked computer gets the skills and Work its main computer's brain keeper uploaded. Only git's fast-forward, only
// when the brain is purely behind (a commit here, of the owner's or Hoprig's, keeps it as it is), on its branch, with
// nothing under way, no session open in it, no cut-off map round waiting and the brain's lock free. It stops with the
// look: all places off, or the automations paused. It has no row: the doctor says a brain that is behind.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAtomic } from '../automation/store.mjs';
import { FAST_FORWARD, repoInfo } from '../pcsetup/workspace.mjs';
import { stateDir } from '../paths.mjs';
import { capture } from '../setup/system.mjs';
import { mapTargets } from './groups.mjs';
import { gitIn, kindAt, leaves } from './inside.mjs';
import { brainDir, isGitRepo, isLinkedWorktree, projectsIn, workspaceDir } from './layout.mjs';
import { pendingFile } from './mapkeep.mjs';
import { tryRepoLock } from '../work/lock.mjs';
import { readMap } from './map.mjs';
import { PROJECTS_PLACE } from './mapcheck.mjs';
import { gitRead } from '../gitread.mjs';
import { loadConfig } from '../config.mjs';
import { readSettings } from '../automation/settings.mjs';
import { isSecret } from '../editor/paths.mjs';
import { realOr } from '../server/folders.mjs';

export const START_FRESH_MS = 10 * 60_000;
export const START_CAP_MS = 3000;
const AT_ONCE = 4;
const FETCH_MS = 60_000;
// The look runs by itself: no hook of the repository (a tracked hooks folder can bring one in the very commit that is
// fetched) may run in it. A pull the owner presses keeps its hooks. Windows has no /dev/null for it: an empty folder of
// this process's own, removed when the process ends.
let emptyHooks = null;
export const noHooks = () => {
  if (process.platform !== 'win32') return ['-c', 'core.hooksPath=/dev/null'];
  if (!emptyHooks || !fs.existsSync(emptyHooks)) {
    const made = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-nohooks-'));
    emptyHooks = made;
    process.once('exit', () => {
      try {
        fs.rmSync(made, { recursive: true, force: true });
      } catch {
        /* left in the temporary folder: the system clears it */
      }
    });
  }
  return ['-c', `core.hooksPath=${emptyHooks.replaceAll('\\', '/')}`];
};
const ENV = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0' });

export const instepFile = () => path.join(stateDir(), 'workspace-instep.json');
const placeKey = (place) => place || PROJECTS_PLACE;

/** What the last looks kept: { at, items: [row], looked: { label: ms } }; empty when there is nothing yet. */
export function readInstep(file = instepFile()) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (d && typeof d === 'object' && !Array.isArray(d)) return { at: Number(d.at) || 0, items: Array.isArray(d.items) ? d.items : [], looked: d.looked && typeof d.looked === 'object' ? d.looked : {} };
  } catch {
    /* nothing kept yet */
  }
  return { at: 0, items: [], looked: {} };
}

/** A project that left this computer (a drop): its rows are taken off the list at once. Never throws. */
export function forgetProject(name, file = instepFile()) {
  try {
    const kept = readInstep(file);
    const items = kept.items.filter((i) => i.project !== name);
    if (items.length !== kept.items.length) writeAtomic(file, { ...kept, items });
  } catch {
    /* the next look leaves it out */
  }
}

/** The list for the page: rows only, from the last look. */
export const instepList = (file = instepFile()) => {
  const { at, items } = readInstep(file);
  return { at, items };
};

/** The list and the credentials row (read from this computer's folders, no network). */
export async function instepNow({ dir = workspaceDir(), file = instepFile() } = {}) {
  const l = instepList(file);
  const row = await (await import('./credrepo.mjs')).credentialsRow({ dir }).catch(() => null);
  return row ? { ...l, items: [...l.items, row] } : l;
}

const n = (k) => `${k} commit${k > 1 ? 's' : ''}`;
const ROWS = {
  behind: (s, why) => `${n(s.behind)} newer on the git server${why ? `, ${why}` : ''}`,
  dirty: (s) => `${n(s.behind)} newer on the git server, in files you changed here`,
  diverged: (s) => `${n(s.ahead)} here and ${n(s.behind)} there`,
  unpushed: (s) => `${n(s.ahead)} only on this computer`,
};
// Each row's next step: what the git server has comes in; a decision (both sides moved, or the new commits touch a
// file changed here) goes to the App; commits only here go up on the owner's own press (the page asks first).
export const BUTTON = { behind: 'Get it', dirty: 'Sort it out in the App', diverged: 'Sort it out in the App', unpushed: 'Upload' };

/** A rebase, merge, cherry-pick or revert under way in the repository: nothing is moved under it. */
async function underWay(dir, run) {
  const g = await gitRead(dir, ['rev-parse', '--git-dir'], { run });
  if (!g.ok) return true;
  const gd = path.resolve(dir, g.stdout.trim());
  return ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some((f) => fs.existsSync(path.join(gd, f)));
}

/** The folders of the sessions and chats open now (read once per look). */
async function openFolders() {
  const { listRuns } = await import('../runs.mjs');
  return listRuns({ chats: true, usage: false }).filter((r) => r.cwd).map((r) => path.resolve(r.cwd));
}

/** Is a session or chat open in this folder (or in a folder that holds it, inside its project)? */
export const sessionOpenIn = (folders) => (dir, root) => {
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  // Sessions and chats stand in real folders: the workspace may be reached through a link.
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const here = real(dir);
  const top = real(root || dir);
  return folders.some((c0) => {
    const c = real(c0);
    return inside(c, here) || (inside(here, c) && inside(c, top));
  });
};

/** One repository: fetch, then move it when that is safe. → { label, row?, moved?: n, fetched } */
async function lookOne(t, { dir, projects, move, busy, run, fetchMs, cancelled }) {
  const at = { root: t.root, dir, projects };
  const f = await gitIn(at, t.dir, [...noHooks(), 'fetch', '--prune', '--quiet'], run, { env: ENV(), timeout: fetchMs });
  const s = await repoInfo(t.dir, run);
  const out = { label: t.label, fetched: f.ok };
  if (!s.ok || !s.upstream || s.branch === '(detached)') return out;
  const name = t.project || t.label;
  const row = (state, why) => ({ id: t.label, label: t.label, project: name, state, why: ROWS[state](s, why), button: BUTTON[state], dir: t.dir, ...(state === 'unpushed' ? { branch: s.branch, ahead: s.ahead } : {}) });
  if (s.ahead && s.behind) return { ...out, row: row('diverged') };
  if (s.ahead) return { ...out, row: row('unpushed') };
  if (!s.behind) return out;
  if (!move) return { ...out, row: row('behind') };
  if (cancelled()) return out; // the start it was for went on without it
  if (await underWay(t.dir, run)) return { ...out, row: row('behind', 'something is under way there') };
  if (await busy(t.dir, t.root)) return { ...out, row: row('behind', 'a session is open there') };
  if (cancelled()) return out;
  const p = await gitIn(at, t.dir, [...noHooks(), ...FAST_FORWARD('@{u}')], run, { env: ENV(), timeout: 60_000 });
  if (p.ok) return { ...out, moved: s.behind };
  return { ...out, row: row(s.changes ? 'dirty' : 'behind', s.changes ? '' : 'it could not be moved') };
}

/**
 * The brain, fast-forwarded when it is only behind its git server and nothing of the owner's is in the way (see the top
 * of this file). Never throws, never a row. → { moved?: n }
 */
export async function followBrain({ dir = workspaceDir(), run = capture, busy = () => false, fetchMs = FETCH_MS, cancelled = () => false } = {}) {
  const brain = brainDir(dir);
  const at = { root: brain, dir };
  try {
    if (!isGitRepo(brain) || isLinkedWorktree(brain) || leaves(brain, brain, at)) return {};
    // The upkeep, a save of Work or the brain keeper holds the brain: this look leaves it to them.
    const release = await tryRepoLock(brain, { who: 'upkeep' });
    if (!release) return {};
    try {
      const f = await gitIn(at, brain, [...noHooks(), 'fetch', '--quiet'], run, { env: ENV(), timeout: fetchMs });
      if (!f.ok) return {};
      const s = await repoInfo(brain, run);
      if (!s.ok || !s.upstream || s.branch === '(detached)' || s.ahead || !s.behind || cancelled()) return {};
      if (kindAt(pendingFile(brain)) !== 'none' || (await underWay(brain, run)) || (await busy(brain, brain))) return {};
      const p = await gitIn(at, brain, [...noHooks(), ...FAST_FORWARD('@{u}')], run, { env: ENV(), timeout: 60_000 });
      return p.ok ? { moved: s.behind } : {};
    } finally {
      release();
    }
  } catch {
    return {};
  }
}

async function pool(list, k, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(k, list.length) }, async () => {
    while (i < list.length) {
      const j = i++;
      out[j] = await fn(list[j]);
    }
  }));
  return out;
}

/**
 * The look. `ff`: the places whose switch is on ({ projects: true }); `only`: one project's name (its rows are
 * replaced, the others kept); `busy(dir, root)`: is a session open there. → { at, items, moved: [{ label, n }] }
 */
export async function lookProjects({ dir = workspaceDir(), projects = projectsIn(), ff = { [PROJECTS_PLACE]: true }, only = null, busy = null, run = capture, now = () => Date.now(), file = instepFile(), fetchMs = FETCH_MS, onlyDirs = null, cancelled = () => false } = {}) {
  const m = readMap(dir);
  const kept = readInstep(file);
  const out = { at: now(), items: [], moved: [] };
  if (!m.exists || m.errors) return { ...out, items: kept.items };
  const isBusy = busy || sessionOpenIn(await openFolders().catch(() => []));
  const all = await mapTargets(m.map, { dir, projects }, run);
  const skipTool = new Set(all.filter((x) => x.kind === 'project' && x.entry.sync === false).map((x) => x.project));
  const targets = all.filter((t) => {
    if (!['project', 'repo'].includes(t.kind) || t.blocked || t.entry.sync === false || skipTool.has(t.project)) return false;
    if (only && t.project !== only) return false;
    if (onlyDirs && !onlyDirs(t)) return false;
    // A secret place (the credentials folder, one set aside, a sign-in folder) is never fetched or moved by the look.
    if (isSecret(realOr(t.dir))) return false;
    return isGitRepo(t.dir) && !isLinkedWorktree(t.dir) && !leaves(t.root, t.dir, { dir, projects });
  });
  // The brain goes with a whole look that moves something (never a look of one project or one before a start).
  const follow = !only && !onlyDirs && Object.values(ff || {}).some((v) => v === true);
  const [done, brain] = await Promise.all([
    pool(targets, AT_ONCE, async (t) => {
      try {
        return await lookOne(t, { dir, projects, move: ff[placeKey(t.place)] === true, busy: isBusy, run, fetchMs, cancelled });
      } catch (e) {
        return { label: t.label, fetched: false, error: e.message };
      }
    }),
    follow ? followBrain({ dir, run, busy: isBusy, fetchMs, cancelled }) : {},
  ]);
  if (brain.moved) out.moved.push({ label: 'ai_brain', n: brain.moved });
  // The list as it is now, read again after the fetches: another look (the upkeep's, the page's, one before a start)
  // may have written it meanwhile, and what it wrote of the repositories this look did not look at is kept.
  const cur = readInstep(file);
  const looked = { ...cur.looked };
  const mine = new Set(targets.map((t) => t.label));
  for (const r of done) {
    if (r.fetched) looked[r.label] = out.at;
    if (r.moved) out.moved.push({ label: r.label, n: r.moved });
  }
  // The rows of the repositories looked at are replaced by this look's; the rest are kept (a look of one project),
  // but only while their repository is on this computer: a dropped project has no row.
  const here = new Set(all.filter((t) => isGitRepo(t.dir)).map((t) => t.label));
  out.items = [...cur.items.filter((i) => !mine.has(i.label) && here.has(i.label)), ...done.filter((r) => r.row).map((r) => r.row)];
  if (cancelled()) return out;
  writeAtomic(file, { at: only || onlyDirs ? cur.at || out.at : out.at, items: out.items, looked });
  return out;
}

/**
 * Right before a session or a chat starts in `cwd`: the project's repositories that were not looked at for 10 minutes
 * are fetched (3 seconds at most in all) and moved when that is safe. Never throws, never waits longer than the cap, and
 * does nothing where the place's switch is off.
 */
export async function lookBeforeStart(cwd, { dir = workspaceDir(), projects = projectsIn(), ff = null, file = instepFile(), now = () => Date.now(), cap = START_CAP_MS, ...rest } = {}) {
  try {
    const sw = ff || readSettings(loadConfig().automation).workspace.ffProjects;
    if (!sw || !Object.values(sw).some(Boolean)) return null;
    const folder = path.resolve(cwd);
    const inside = (a, b) => a === b || a.startsWith(b + path.sep);
    const kept = readInstep(file);
    const stale = (t) => now() - (kept.looked[t.label] || 0) >= START_FRESH_MS;
    const want = (t) => sw[placeKey(t.place)] === true && (inside(t.dir, folder) || inside(folder, t.dir) || inside(folder, t.root)) && stale(t);
    let timer;
    const stop = { v: false };
    const late = new Promise((res) => {
      timer = setTimeout(() => ((stop.v = true), res(null)), cap);
      timer.unref?.();
    });
    const go = lookProjects({ dir, projects, ff: sw, file, now, fetchMs: Math.max(500, cap - 200), onlyDirs: want, cancelled: () => stop.v, ...rest }).catch(() => null);
    const r = await Promise.race([go, late]);
    clearTimeout(timer);
    return r;
  } catch {
    return null;
  }
}
