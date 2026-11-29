// What every check script of the bench does, so each task's check.mjs says only what is its own. A check is code, never
// a model's word: `node check.mjs <start folder> <work folder>` prints its faults and ends 0 (passed) or 1 (failed).
// The rules: no file changed, added or removed outside the task's `may` list (its specs therefore stay as they are),
// every spec of the task runs to its end with code 0 in the work folder, and the task's own `extra` finds no fault.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Claude Code may leave its own folder in the project; it is not a change of the task.
const SKIP = new Set(['.claude', 'node_modules', '.git']);

/** Every file under `dir`, as paths relative to it with forward slashes. */
export function filesOf(dir, rel = '') {
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of names) {
    if (SKIP.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...filesOf(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** The files that differ between the two folders: changed, added or removed. */
export function changedFiles(start, work) {
  const a = new Set(filesOf(start));
  const b = new Set(filesOf(work));
  const out = [];
  for (const f of new Set([...a, ...b])) {
    if (!a.has(f) || !b.has(f) || !fs.readFileSync(path.join(start, f)).equals(fs.readFileSync(path.join(work, f)))) out.push(f);
  }
  return out.sort();
}

/** Runs one spec file with Node in `work`: { ok, out } (out: its last lines, for the fault). */
export function runSpec(work, spec) {
  const r = spawnSync(process.execPath, [spec], { cwd: work, encoding: 'utf8', timeout: 60_000 });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-4).join(' | ');
  return { ok: r.status === 0, out };
}

/** The faults of `work` against `start` for the task described by `task` ({ may, specs }) and its `extra(work)`. */
export function faultsOf(task, start, work, extra = () => []) {
  const faults = [];
  const may = new Set(task.may || []);
  for (const f of changedFiles(start, work)) if (!may.has(f)) faults.push(`changed outside the task: ${f}`);
  for (const s of task.specs || []) {
    const r = runSpec(work, s);
    if (!r.ok) faults.push(`spec failed: ${s}: ${r.out}`);
  }
  try {
    faults.push(...extra(work));
  } catch (e) {
    faults.push(`the check could not read the work: ${e.message}`);
  }
  return faults;
}

/** The body of a check.mjs: reads task.json beside it and the two folders from the command line, prints, ends. */
export function runCheck(checkUrl, extra) {
  const dir = path.dirname(fileURLToPath(checkUrl));
  const task = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'));
  const [start, work] = process.argv.slice(2);
  if (!start || !work) {
    console.log('usage: node check.mjs <start folder> <work folder>');
    process.exit(2);
  }
  const faults = faultsOf(task, path.resolve(start), path.resolve(work), extra);
  console.log(faults.length ? faults.join('\n') : 'passed');
  process.exit(faults.length ? 1 : 0);
}

/** A file of the work folder as text, or '' when it is not there. */
export const readWork = (work, f) => {
  try {
    return fs.readFileSync(path.join(work, f), 'utf8');
  } catch {
    return '';
  }
};
