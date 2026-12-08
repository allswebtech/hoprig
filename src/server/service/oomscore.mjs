// When the computer runs out of memory, Linux ends the program with the highest out-of-memory score. Under systemd the
// dashboard's unit gives the dashboard a low one (OOMScoreAdjust=DASHBOARD_SCORE in systemd.mjs) and says
// OOMPolicy=continue, so that the end of one program does not stop the whole service. A child inherits its parent's
// score, so without more every session, terminal, tool and gateway the dashboard starts would be as protected as the
// dashboard itself. Here each program it starts is raised back to CHILD_SCORE: the dashboard raises its own score for the
// moment of the start (a process may always raise its own) and goes back down right after (back to where it was is
// allowed too: never lower than that). The unit names the score in HOPRIG_CHILD_OOM_SCORE; a dashboard started any
// other way (a terminal, launchd, Windows) leaves every score as it is.
//
// Which starts are seen: every start through node:child_process (spawn, execFile, exec, fork: the channel
// "child_process" is told before the program is made) and the built-in terminals (nodepty.mjs calls around()). The
// short synchronous runs (spawnSync, execFileSync) are not seen: they end before the dashboard goes on.
import diagnostics from 'node:diagnostics_channel';
import fs from 'node:fs';

/** The dashboard's own score under systemd: the lowest a user's service may set without rights (the user manager's). */
export const DASHBOARD_SCORE = 100;
/** Every program it starts: systemd's default for a user's unit (DefaultOOMScoreAdjust=200). */
export const CHILD_SCORE = 200;
export const CHILD_SCORE_VAR = 'HOPRIG_CHILD_OOM_SCORE';

const FILE = '/proc/self/oom_score_adj';

/**
 * { own, active(), raise(), lower(), around(fn) } for this process. Active only on Linux, with its own score readable
 * and below `child`. A score that cannot be set back ends it for good: the dashboard never stays raised.
 */
export function childScore({ platform = process.platform, child = CHILD_SCORE, read = () => fs.readFileSync(FILE, 'utf8'), write = (v) => fs.writeFileSync(FILE, String(v)) } = {}) {
  let own = null;
  if (platform === 'linux') {
    try {
      const v = Number(String(read()).trim());
      own = Number.isInteger(v) ? v : null;
    } catch {
      own = null;
    }
  }
  let on = own !== null && Number.isInteger(child) && child > own && child <= 1000;
  let up = false;
  const raise = () => {
    if (!on || up) return;
    try {
      write(child);
      up = true;
    } catch {
      on = false;
    }
  };
  const lower = () => {
    if (!up) return;
    try {
      write(own);
      up = false;
    } catch {
      on = false; // still up: nothing more is raised; there is nothing else to do
    }
  };
  const around = (fn) => {
    raise();
    try {
      return fn();
    } finally {
      lower();
    }
  };
  return { own, active: () => on, raise, lower, around };
}

let current = null;
let ownScore = 0; // starts inside keepOwnScore: kept at the dashboard's own score

/** Starts of node:child_process and of the terminal module from now on get `child`. → the childScore, or null. */
export function keepChildrenAbove({ env = process.env, child = Number(env[CHILD_SCORE_VAR]), ...rest } = {}) {
  if (current || !Number.isInteger(child)) return current;
  const s = childScore({ child, ...rest });
  if (!s.active()) return null;
  current = s;
  // Told synchronously, before the program is made; the score goes back once the code that started it is done.
  diagnostics.subscribe('child_process', () => {
    if (ownScore) return;
    s.raise();
    queueMicrotask(s.lower);
  });
  return s;
}

/** fn() with the child score in place, when keepChildrenAbove is on (the terminal module, which child_process does not see). */
export const aroundStart = (fn) => (current ? current.around(fn) : fn());

/**
 * fn() with this process's own score at `score` for the moment of the start, then back: a process of the dashboard's
 * unit (a chat's program at CHILD_SCORE too) may go down to the unit's score (the kernel's floor is the last value a
 * privileged writer set, systemd's OOMScoreAdjust) and back up. Not Linux, already at it or below, or refused: fn() as is.
 */
export function atScore(score, fn, { platform = process.platform, read = () => fs.readFileSync(FILE, 'utf8'), write = (v) => fs.writeFileSync(FILE, String(v)) } = {}) {
  let own = null;
  if (platform === 'linux') {
    try {
      own = Number(String(read()).trim());
    } catch {
      own = null;
    }
  }
  if (!Number.isInteger(own) || own <= score) return fn();
  try {
    write(score);
  } catch {
    return fn();
  }
  try {
    return fn();
  } finally {
    try {
      write(own);
    } catch {
      /* raising one's own score is always allowed */
    }
  }
}

/**
 * fn() whose starts keep the dashboard's own score: the gateway, which every session goes through, is picked by the
 * out-of-memory killer after the builds and dev servers, never before them. Lower than the dashboard needs rights.
 */
export const keepOwnScore = (fn) => {
  ownScore++;
  try {
    return fn();
  } finally {
    ownScore--;
  }
};
