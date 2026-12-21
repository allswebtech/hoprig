// The state of one release: store/releases/<version>.json in the project (plain JSON, fine to commit: it holds ids
// and states, never a key). Every step of `hoprig store` writes what it did there before the next one begins, so a run
// that was cut (a closed terminal, a lost network, a restart) goes on from the step it reached: a step marked done is
// not done again. Beside it, Hoprig's journal of the stores (<state>/store/journal.jsonl): one line before a step that
// changes a store begins and one when it ends, flushed to disk, so what was sent is known even when the state file
// could not be written.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { writeSynced } from '../work/journal.mjs';
import { STORE_DIR } from './listing.mjs';

export const VERSION_RE = /^\d{1,5}(\.\d{1,5}){1,3}$/;
export const STORES = Object.freeze(['play', 'apple']);
const JOURNAL_KEEP = 2000; // lines kept in the journal

export const releasesDir = (root) => path.join(root, STORE_DIR, 'releases');
export const stateFile = (root, version) => {
  if (!VERSION_RE.test(String(version))) throw new Error('a release version is numbers with dots, such as 1.4.0');
  return path.join(releasesDir(root), `${version}.json`);
};

const empty = (version) => ({ version, play: { steps: {}, review: null }, apple: { steps: {}, review: null } });

/** The state of release `version`, a new one when there is none. */
export function readState(root, version) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(root, version), 'utf8'));
    if (!s || typeof s !== 'object' || s.version !== version) return empty(version);
    for (const k of STORES) if (!s[k] || typeof s[k] !== 'object' || !s[k].steps || typeof s[k].steps !== 'object') s[k] = { steps: {}, review: null };
    return s;
  } catch {
    return empty(version);
  }
}

export function writeState(root, state) {
  writeSynced(stateFile(root, state.version), `${JSON.stringify({ ...state, written: new Date().toISOString() }, null, 2)}\n`);
}

/** Every release of the project with its state, newest version first. */
export function listStates(root) {
  let names = [];
  try {
    names = fs.readdirSync(releasesDir(root)).filter((n) => n.endsWith('.json') && VERSION_RE.test(n.slice(0, -5)));
  } catch {
    return [];
  }
  const num = (v) => v.split('.').map(Number);
  const cmp = (a, b) => {
    const [x, y] = [num(a), num(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
    return 0;
  };
  return names.map((n) => n.slice(0, -5)).sort(cmp).map((v) => readState(root, v));
}

export const journalFile = () => path.join(stateDir(), 'store', 'journal.jsonl');

/** One line of the journal, flushed to disk. e: { project, version, store, step, state: begins|done|failed, said? }. */
export function journal(e) {
  const file = journalFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const line = `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`;
  const fd = fs.openSync(file, 'a', 0o600);
  try {
    fs.writeSync(fd, line);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  trimJournal(file);
}

function trimJournal(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return;
  }
  if (st.size < 1_000_000) return;
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  writeSynced(file, `${lines.slice(-JOURNAL_KEEP).join('\n')}\n`);
}

/** The journal's lines, oldest first; `project`: only that project's. */
export function readJournal(project = null) {
  try {
    return fs.readFileSync(journalFile(), 'utf8').split('\n').filter(Boolean).flatMap((l) => {
      try {
        const j = JSON.parse(l);
        return !project || j.project === project ? [j] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/**
 * Do step `name` of `store` once: skipped when the state says it is done, else journaled, run (`fn` gets what earlier
 * steps kept and returns what this one keeps), and its outcome written to the state before anything else happens.
 * → the step's values.
 */
export async function step(ctx, store, name, fn) {
  const { root, state, project } = ctx;
  const steps = state[store].steps;
  if (steps[name] && steps[name].state === 'done') return steps[name];
  journal({ project, version: state.version, store, step: name, state: 'begins' });
  steps[name] = { state: 'running', at: new Date().toISOString() };
  writeState(root, state);
  try {
    const kept = (await fn(steps)) || {};
    steps[name] = { ...kept, state: 'done', at: new Date().toISOString() };
    writeState(root, state);
    journal({ project, version: state.version, store, step: name, state: 'done' });
    return steps[name];
  } catch (e) {
    steps[name] = { state: 'failed', at: new Date().toISOString(), said: String(e.message).slice(0, 300) };
    writeState(root, state);
    journal({ project, version: state.version, store, step: name, state: 'failed', said: String(e.message).slice(0, 300) });
    throw e;
  }
}

/** Forget steps `names` of `store` (an edit that expired is made again with its bundle). */
export function forget(ctx, store, names) {
  for (const n of names) delete ctx.state[store].steps[n];
  writeState(ctx.root, ctx.state);
}
