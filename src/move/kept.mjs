// The way back of a swap that was cut (a kill, a power loss) between the hand-over and the end of the swap on the new
// computer: confirm.mjs writes a journal of what it kept and what it made into the kept folder, one line each, as it goes.
// A confirming state that no running confirm owns is a cut one: stage.mjs puts the kept files back from this journal.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';

let busy = false;
/** True while a confirm of this process is swapping (a confirming state is then alive, not cut). */
export const swapping = () => busy;
export const setSwapping = (v) => {
  busy = v === true;
};

export const journalFile = (keptDir) => path.join(keptDir, 'journal.jsonl');

/** Add one line: { k: 'r', abs, to } a file kept (its copy is `to`), or { k: 'c', abs } a file or folder made. */
export function journal(keptDir, entry) {
  fs.mkdirSync(keptDir, { recursive: true, mode: 0o700 });
  fs.appendFileSync(journalFile(keptDir), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

/** Put back what the journal says was replaced and remove what it says was made. → the number of lines undone */
export function rollbackKept(keptDir) {
  let lines = [];
  try {
    lines = fs
      .readFileSync(journalFile(keptDir), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return 0;
  }
  let n = 0;
  for (const e of lines.slice().reverse()) {
    try {
      if (e.k === 'r') {
        fs.rmSync(e.abs, { recursive: true, force: true });
        fs.cpSync(e.to, e.abs, { recursive: true });
      } else if (e.k === 'c') fs.rmSync(e.abs, { recursive: true, force: true });
      n++;
    } catch {
      /* the kept copy stays where it is */
    }
  }
  fs.rmSync(journalFile(keptDir), { force: true });
  return n;
}

const KEPT_MS = 7 * 24 * 3600_000; // the back right's seven days (machines/tokens.mjs BACK_DAYS)

/**
 * The hourly sweep: a kept folder (N's own files from a confirm, provider files among them) goes when its seven days are
 * over. Never one that still has a journal (a cut confirm heals from it) nor the one a move in progress names (`busy`).
 * → the names removed
 */
export function sweepKept({ now = Date.now(), busy = null } = {}) {
  const root = path.join(stateDir(), 'move-kept');
  let names = [];
  try {
    names = fs.readdirSync(root).filter((n) => /^kept-\d{8}(-\d+)?$/.test(n));
  } catch {
    return [];
  }
  const gone = [];
  for (const n of names) {
    const d = path.join(root, n);
    try {
      if (busy && path.resolve(busy) === d) continue;
      if (fs.existsSync(journalFile(d))) continue;
      if (now - fs.statSync(d).mtimeMs < KEPT_MS) continue;
      fs.rmSync(d, { recursive: true, force: true });
      gone.push(n);
    } catch {
      /* the next hour */
    }
  }
  return gone;
}
