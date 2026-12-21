// Which folders are apps for the stores: a folder with store/store.json, at a project's top or in one of its code/
// repositories (the workspace's layout: a project's parent folder holds its repositories in code/). Names only: nothing
// of an app is read here but whether that file is there.
import fs from 'node:fs';
import path from 'node:path';
import { listProjects } from '../workspace/layout.mjs';
import { STORE_DIR } from './listing.mjs';

const isApp = (dir) => fs.existsSync(path.join(dir, STORE_DIR, 'store.json'));

/** The apps of one project folder: [{ name, root }], the project's own folder first, then its code/ repositories. */
export function appsOf(dir) {
  const out = isApp(dir) ? [{ name: path.basename(dir), root: dir }] : [];
  let repos = [];
  try {
    repos = fs.readdirSync(path.join(dir, 'code'), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
  } catch {
    /* no code folder */
  }
  for (const r of repos.sort((a, b) => a.name.localeCompare(b.name))) if (isApp(path.join(dir, 'code', r.name))) out.push({ name: r.name, root: path.join(dir, 'code', r.name) });
  return out;
}

/** Every app of the workspace's projects: [{ project, name, root }]. */
export function appsIn(projectsDir) {
  return listProjects(projectsDir).flatMap((p) => appsOf(p.dir).map((a) => ({ project: p.name, ...a })));
}

/**
 * The app the person means: `arg` a folder (".", a path), a project's name or an app's name in the workspace; no arg:
 * the current folder, or the one app above it. → { project, name, root } or throws a sentence that says what to name.
 */
export function resolveApp(arg, { cwd = process.cwd(), projectsDir = null } = {}) {
  const asFolder = arg ? path.resolve(cwd, arg) : cwd;
  if (!arg || arg.includes('/') || arg.includes(path.sep) || arg.startsWith('.')) {
    for (let d = asFolder; ; d = path.dirname(d)) {
      if (isApp(d)) return { project: path.basename(d), name: path.basename(d), root: d };
      const apps = appsOf(d);
      if (apps.length === 1) return { project: path.basename(d), ...apps[0] };
      if (apps.length > 1) throw new Error(`${path.basename(d)} has ${apps.length} apps (${apps.map((a) => a.name).join(', ')}): name one`);
      if (path.dirname(d) === d || arg) break;
    }
    throw new Error('this folder is no app for the stores yet: hoprig store doctor says how to make it one (store/store.json)');
  }
  const all = projectsDir ? appsIn(projectsDir) : [];
  const hits = all.filter((a) => a.name === arg || a.project === arg);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new Error(`${arg} has ${hits.length} apps (${hits.map((a) => a.name).join(', ')}): name one`);
  throw new Error(`no app for the stores is named ${String(arg).slice(0, 60)} in the workspace (an app has store/store.json)`);
}
