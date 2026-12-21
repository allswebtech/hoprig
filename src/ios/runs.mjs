// The runs of `hoprig ios` on GitHub's Mac, per project, in Hoprig's state folder: what Preview's iPhone block shows
// (the last run's state, its pictures, its video) and what `hoprig ios` prints. The files of a run are fetched into a
// folder of its own; only the newest KEEP runs of a project stay (the older folders are removed with them).
//
//   <state>/ios/<key of the project's folder>/runs.json     [{ id, repo, job, runner, ref, state, conclusion, step, url,
//                                                            startedAt, endedAt, files, why, detail }]   newest first
//   <state>/ios/<key>/<run id>/...                            the run's files, as its artifact brought them
//
// state: 'starting' | 'running' | 'fetching' | 'done' (conclusion says how it went) | 'failed' (why says it).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';
import { stateDir } from '../paths.mjs';
import { FILE_RE } from './cloud.mjs';

export const KEEP = 10;
// By the folder's real path (the disk's own letters, links followed): `hoprig ios` in a terminal, which names the
// folder as it was typed, and Preview, which hands real paths, list the same runs of one app.
const realOf = (dir) => {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
};
export const keyOf = (dir) => crypto.createHash('sha256').update(realOf(dir)).digest('hex').slice(0, 16);
export const projectRoot = (dir) => path.join(stateDir(), 'ios', keyOf(dir));
export const runDir = (dir, id) => path.join(projectRoot(dir), String(Number(id)));
const file = (dir) => path.join(projectRoot(dir), 'runs.json');
const FIELDS = ['id', 'repo', 'job', 'runner', 'ref', 'state', 'conclusion', 'step', 'url', 'startedAt', 'endedAt', 'files', 'why', 'detail', 'upload'];

export function listRuns(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    return Array.isArray(j) ? j.filter((r) => r && Number.isSafeInteger(r.id)) : [];
  } catch {
    return [];
  }
}

const writeAll = (dir, runs) => {
  fs.mkdirSync(projectRoot(dir), { recursive: true, mode: 0o700 });
  const f = file(dir);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(runs, null, 1)}\n`, { mode: 0o600 });
  replaceFile(tmp, f);
};

/** Add or change run `rec.id` (only the known fields); the newest KEEP stay, the folders of the rest go. */
export function saveRun(dir, rec) {
  const clean = Object.fromEntries(Object.entries(rec).filter(([k]) => FIELDS.includes(k)));
  const all = listRuns(dir);
  const at = all.findIndex((r) => r.id === clean.id);
  const next = at >= 0 ? all.map((r, i) => (i === at ? { ...r, ...clean } : r)) : [clean, ...all];
  const keep = next.slice(0, KEEP);
  for (const gone of next.slice(KEEP)) fs.rmSync(runDir(dir, gone.id), { recursive: true, force: true });
  writeAll(dir, keep);
  return keep.find((r) => r.id === clean.id);
}

export const lastRun = (dir) => listRuns(dir)[0] || null;

/** The full path of a file of run `id`, or null: only a name the run listed, inside the run's folder. */
export function runFile(dir, id, name) {
  const r = listRuns(dir).find((x) => x.id === Number(id));
  if (!r || !Array.isArray(r.files) || !r.files.includes(name)) return null;
  if (!name.split('/').every((p) => FILE_RE.test(p))) return null;
  const root = runDir(dir, id);
  const full = path.join(root, ...name.split('/'));
  try {
    const real = fs.realpathSync(full);
    return real.startsWith(fs.realpathSync(root) + path.sep) && fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}
