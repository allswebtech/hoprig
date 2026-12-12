// Which state folder a running Hoprig process serves, and whether it is this Hoprig's own. A router and the dashboard
// are found by a port or a unit name that every Hoprig of the user shares, also one started with another HOME, config
// or state folder (a rehearsal, a test, a second checkout): only the Hoprig whose state folder a process serves may end,
// replace or restart it (10 Dec 2026: a doctor run under copies of the folders replaced the computer's live router, and
// every chat failed once the copies were deleted).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir, stateDirOf } from './paths.mjs';

/** A folder as compared: its real path when it is there, else the path resolved. */
export const folderKey = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(String(p));
  }
};

export const sameFolder = (a, b) => Boolean(a) && Boolean(b) && folderKey(a) === folderKey(b);

/** The environment of process `pid` (Linux: /proc/<pid>/environ, readable for the user's own processes), or null. */
export function processEnv(pid, { proc = '/proc', platform = process.platform } = {}) {
  if (platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    const out = {};
    for (const kv of fs.readFileSync(`${proc}/${pid}/environ`, 'utf8').split('\0')) {
      const i = kv.indexOf('=');
      if (i > 0) out[kv.slice(0, i)] = kv.slice(i + 1);
    }
    return out;
  } catch {
    return null;
  }
}

/** The state folder process `pid` serves (paths.mjs's rule on its environment), or null when it cannot be told. */
export function stateOfProcess(pid, opts = {}) {
  const e = processEnv(pid, opts);
  return e ? stateDirOf(e) : null;
}

/**
 * The state folder of a running Hoprig process when it is NOT this one's: { state, gone }, or null when it is this one's
 * or cannot be told (then everything goes on as before). `named`: the folder the process says itself (a router's
 * /__router answer), else it is read from its environment. `isGone(folder)`: whether that folder is gone for that
 * process; by default it is not there any more (a router's callers look at its key file instead: router.mjs
 * routerFolderGone, because a router's own writes make a deleted folder again).
 */
export function otherState({ named = null, pid = null, own = stateDir(), stateOf = stateOfProcess, isGone = (p) => !fs.existsSync(p) } = {}) {
  const theirs = typeof named === 'string' && named ? named : Number.isInteger(pid) ? stateOf(pid) : null;
  if (!theirs || sameFolder(theirs, own)) return null;
  return { state: theirs, gone: Boolean(isGone(theirs)) };
}
