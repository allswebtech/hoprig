// The limit of a whole test file, for tools/test.mjs. Node's test runner holds each TEST to --test-timeout, but not the
// file around it: it waits for the file's process to exit AND for that process's output pipe to close, with no limit
// of its own (from Node 26 the wrapper of a file has no timeout at all). So a file whose process never ends (its one
// thread stuck where no timer fires) or whose child keeps the output pipe open after the file's process ended held a
// whole run until the CI job was cancelled, with no name and no result. Each test file's process writes a record when
// it starts (tools/test-flush.mjs: its pid, its file, the seal's mark HOPRIG_TEST_MARK that every process it starts
// carries in its environment); the runner looks at the records, and a file still not reported at its limit is ended
// with every process it started, found by the mark and by the tree under the file's process, so the pipe closes, Node
// reports the file as failed, and the run goes on and fails by its name.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { procTable } = require('./seal-core.cjs');

/**
 * Whether an entry of a process's environment is the mark of the run `run` (HOPRIG_TEST_RUN, tools/test.mjs): that run's
 * own, or one of a runner started inside it, which adds its own part after a slash.
 */
export const ofRun = (run) => {
  const word = `HOPRIG_TEST_RUN=${run}`;
  return (e) => e === word || e.startsWith(`${word}/`);
};

/**
 * Every process table this needs, once per look: Map pid -> ppid, for a mark the pids whose environment carries it, and
 * for a run (inRun) the pids that carry its mark.
 * Linux reads /proc; macOS and the BSDs ask ps (the computer's own: a runner started inside a test finds the suite's ps
 * stand-in first on PATH, which answers only for the outer test's tree, so it is asked for the real one). Windows has
 * no table here (null): a file there is ended through taskkill's own tree. `startedAt(pid)`: when that process started
 * (ms since 1970, null when not known; Linux to 10 ms, macOS to the second).
 */
export function processTable({ platform = process.platform, ps = spawnSync, readdir = readdirSync, read = readFileSync } = {}) {
  if (platform === 'win32') return null;
  if (platform === 'linux') {
    const { parent } = procTable('/proc', null, readdir);
    const startedAt = (pid) => {
      try {
        // Field 22 of the stat line: clock ticks since boot (Linux hands every program 100 a second); the uptime to
        // the hundredth of a second turns it into a time of day.
        const st = read(`/proc/${pid}/stat`, 'utf8');
        const ticks = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[19]);
        const up = Number(read('/proc/uptime', 'utf8').split(' ')[0]);
        return Number.isFinite(ticks) && Number.isFinite(up) ? Date.now() - (up * 1000 - ticks * 10) : null;
      } catch {
        return null;
      }
    };
    return { parent, startedAt, marked: (mark) => procTable('/proc', `HOPRIG_TEST_MARK=${mark}`, readdir).marked, inRun: (run) => procTable('/proc', ofRun(run), readdir).marked };
  }
  const env = { ...process.env, HOPRIG_SEAL_REAL: 'ps', LC_ALL: 'C' };
  const ask = (args) => String(ps('ps', args, { encoding: 'utf8', env, maxBuffer: 256 << 20 }).stdout || '');
  const parent = new Map();
  for (const l of ask(['-axo', 'pid=,ppid=']).split('\n')) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (p) parent.set(p, pp);
  }
  let envs = null;
  const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  return {
    parent,
    startedAt: (pid) => {
      // "Mon Dec  7 01:02:03 2026", in local time.
      const m = /^\w+\s+(\w{3})\s+(\d+)\s+(\d+):(\d+):(\d+)\s+(\d+)$/.exec(ask(['-o', 'lstart=', '-p', String(pid)]).trim());
      const mon = m ? MONTHS.indexOf(m[1]) : -1;
      return mon >= 0 && mon % 3 === 0 ? new Date(+m[6], mon / 3, +m[2], +m[3], +m[4], +m[5]).getTime() : null;
    },
    marked: (mark) => {
      envs ??= ask(['-axE', '-o', 'pid=,command=']).split('\n');
      const word = `HOPRIG_TEST_MARK=${mark}`;
      return envs.map((l) => l.trim().split(/\s+/)).filter((w) => Number(w[0]) && w.slice(1).includes(word)).map((w) => Number(w[0]));
    },
    inRun: (run) => {
      envs ??= ask(['-axE', '-o', 'pid=,command=']).split('\n');
      const hit = ofRun(run);
      return envs.map((l) => l.trim().split(/\s+/)).filter((w) => Number(w[0]) && w.slice(1).some(hit)).map((w) => Number(w[0]));
    },
  };
}

/**
 * Whether `pid` in `table` is still the process of the test file whose record is `{ at, exit }`: a child of `runnerPid`
 * (the `node --test` process) that started before it wrote the record. Another test file the system gave the same pid
 * later is a child of `node --test` too, but it started after that file began to exit (or, before that, after the
 * record was written): it is not taken. A second of room, as macOS tells the start to the second. A start that cannot
 * be read leaves the parent alone to decide.
 */
export function sameProcess(table, { pid, at, exit }, runnerPid) {
  if (!table || table.parent.get(pid) !== runnerPid) return false;
  const since = typeof exit?.at === 'number' ? exit.at : at;
  const started = typeof since === 'number' && table.startedAt ? table.startedAt(pid) : null;
  return !(typeof started === 'number' && started > since + 1000);
}

/**
 * The processes of one test file in `table`: its own process when it is still that file's (sameProcess: a pid given to
 * another process meanwhile is not taken), every process that carries its mark, and all their descendants. `skip` (the
 * runner's own processes) are never in it.
 */
export function fileTree(table, record, runnerPid, skip = []) {
  const { pid, mark } = record;
  const kids = new Map();
  for (const [p, pp] of table.parent) {
    if (!kids.has(pp)) kids.set(pp, []);
    kids.get(pp).push(p);
  }
  const roots = [...(sameProcess(table, record, runnerPid) ? [pid] : []), ...(mark ? table.marked(mark) : [])];
  const out = new Set();
  for (const todo = roots.filter((p) => table.parent.has(p)); todo.length;) {
    const p = todo.pop();
    if (out.has(p) || skip.includes(p)) continue;
    out.add(p);
    todo.push(...(kids.get(p) || []));
  }
  return [...out];
}

/**
 * Ends what `find()` names (a list of pids, read again from a new table each round) until a round finds none: a process
 * that started between a look at the table and the end of its parent is found by the next look (by its mark, as its
 * parent is gone) and ended too. One look and one end left such a process alive with the file's output pipe, and Node
 * waited for it. At most 20 rounds, 50 ms apart. -> every pid ended.
 */
export function endUntilNone(find, { platform = process.platform, root, run = spawnSync, wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  const ended = new Set();
  if (platform === 'win32') {
    endAll([], { platform, root, run });
    return [];
  }
  for (let round = 0; round < 20; round++) {
    const left = find().filter((p) => {
      try {
        process.kill(p, 0);
        return true;
      } catch {
        return false;
      }
    }).filter((p) => !ended.has(p)); // a process ended already may still be listed a moment (a zombie)
    if (!left.length) break;
    endAll(left, { platform });
    for (const p of left) ended.add(p);
    wait(50);
  }
  return [...ended];
}

/**
 * Holds the process `pid` where it is (SIGSTOP), so it starts nothing more while what it started is ended: the `node
 * --test` process would start the next waiting file each time one of its files ended. Windows has no such signal
 * (process.kill throws there for it): nothing is done, and taskkill ends the tree in one call instead (endUntilNone).
 * Never throws. -> whether it was held.
 */
export function hold(pid, { platform = process.platform, kill = process.kill.bind(process) } = {}) {
  if (platform === 'win32' || !pid) return false;
  try {
    kill(pid, 'SIGSTOP');
    return true;
  } catch {
    return false;
  }
}

/** Ends `pids` at once (SIGKILL: a process whose one thread is stuck takes no other signal); Windows: the file's tree. */
export function endAll(pids, { platform = process.platform, root, run = spawnSync } = {}) {
  if (platform === 'win32') {
    if (root) run('taskkill', ['/PID', String(root), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  for (const p of pids) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {
      /* gone meanwhile */
    }
  }
}
