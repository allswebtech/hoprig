// One socket per number: a lock file in the link's folder (paths.mjs linkLockFile) with the holder's pid and a
// heartbeat. A second socket on one number makes WhatsApp close the first with 440 and can break its keys, so a
// transport takes the lock before it connects and gives it back when it stops.
//
// The holder beats every BEAT_MS (it sets the lock file's time); a lock whose heartbeat is older than STALE_MS, or whose
// process is gone, is taken over (a Desk that crashed leaves its lock behind). The file is made with O_EXCL, so of two takers at
// the same moment one wins; a stale lock is removed only under a take-over file (takeOver), so of two takers one
// removes it, and never a fresh lock made in between.
import fs from 'node:fs';
import path from 'node:path';

export const BEAT_MS = 30_000;
export const STALE_MS = 90_000;
const TAKE_STALE_MS = 10_000;

// The locks this process holds: a second transport of the same number in this process has the same pid.
const HELD = new Set();

const read = (file) => {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && Number.isSafeInteger(v.pid) && Number.isSafeInteger(v.at) ? v : { pid: 0, at: 0 };
  } catch (e) {
    return e.code === 'ENOENT' ? null : { pid: 0, at: 0 };
  }
};

/** Is process `pid` still there? (A signal 0 only asks; EPERM means it is there and is another user's.) */
export function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** The time of the holder's last heartbeat: the lock file's modification time (0 when it is gone). */
const beatOf = (file) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

const write = (file, body, flag) => {
  const fd = fs.openSync(file, flag, 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(body));
  } finally {
    fs.closeSync(fd);
  }
};

/**
 * Remove the stale lock `judged` (as it was read) at `file`, under `<file>.take`, made with O_EXCL: of two takers only
 * the one holding it removes, and only while the lock is still the stale one it judged (a fresh one made meanwhile
 * stays). A take-over file older than TAKE_STALE_MS was left by a taker that stopped: it is removed. → true when the
 * stale lock is gone. No rename: a lock is never moved over another one.
 */
function takeOver(file, judged) {
  const take = `${file}.take`;
  try {
    write(take, { pid: process.pid, at: Date.now() }, 'wx');
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
      if (Date.now() - fs.statSync(take).mtimeMs > TAKE_STALE_MS) fs.rmSync(take, { force: true });
    } catch {
      /* gone meanwhile */
    }
    return false;
  }
  try {
    const v = read(file);
    if (v && (v.pid !== judged.pid || v.at !== judged.at)) return false;
    fs.rmSync(file, { force: true });
    return true;
  } finally {
    fs.rmSync(take, { force: true });
  }
}

/**
 * Take the lock at `file`. → { ok: true, beat(), release() } or { ok: false, pid } (a live holder).
 * `isAlive` and `now` are for the tests.
 */
export function takeLock(file, { pid = process.pid, now = Date.now, isAlive = alive } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 3; i += 1) {
    try {
      write(file, { pid, at: now() }, 'wx');
      const t = now() / 1000;
      fs.utimesSync(file, t, t);
      let held = true;
      HELD.add(file);
      return {
        ok: true,
        beat() {
          if (!held) return false;
          const v = read(file);
          if (!v || v.pid !== pid) {
            held = false; // taken over: this holder must stop
            HELD.delete(file);
            return false;
          }
          const t = now() / 1000;
          fs.utimesSync(file, t, t); // the heartbeat is the file's time: the lock is never rewritten
          return true;
        },
        release() {
          if (!held) return;
          held = false;
          HELD.delete(file);
          const v = read(file);
          if (v && v.pid === pid) fs.rmSync(file, { force: true });
        },
        get held() {
          return held;
        },
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const v = read(file);
    if (!v) continue; // gone between the two calls: try again
    if (v.pid === pid && pid === process.pid && HELD.has(file)) return { ok: false, pid };
    if (v.pid !== pid && now() - beatOf(file) <= STALE_MS && isAlive(v.pid)) return { ok: false, pid: v.pid };
    // stale (or our own leftover): removed under the take-over file, then made our own on the next turn
    if (!takeOver(file, v)) {
      const w = read(file);
      if (w && (w.pid !== v.pid || w.at !== v.at)) return { ok: false, pid: w.pid };
    }
  }
  const v = read(file);
  return { ok: false, pid: v ? v.pid : 0 };
}
