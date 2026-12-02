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
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { procTable } = require('./seal-core.cjs');

/**
 * Every process table this needs, once per look: Map pid -> ppid, and for a mark the pids whose environment carries it.
 * Linux reads /proc; macOS and the BSDs ask ps (the computer's own: a runner started inside a test finds the suite's ps
 * stand-in first on PATH, which answers only for the outer test's tree, so it is asked for the real one). Windows has
 * no table here (null): a file there is ended through taskkill's own tree.
 */
export function processTable({ platform = process.platform, ps = spawnSync, readdir = readdirSync } = {}) {
  if (platform === 'win32') return null;
  if (platform === 'linux') {
    const { parent } = procTable('/proc', null, readdir);
    return { parent, marked: (mark) => procTable('/proc', `HOPRIG_TEST_MARK=${mark}`, readdir).marked };
  }
  const env = { ...process.env, HOPRIG_SEAL_REAL: 'ps' };
  const ask = (args) => String(ps('ps', args, { encoding: 'utf8', env, maxBuffer: 256 << 20 }).stdout || '');
  const parent = new Map();
  for (const l of ask(['-axo', 'pid=,ppid=']).split('\n')) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (p) parent.set(p, pp);
  }
  let envs = null;
  return {
    parent,
    marked: (mark) => {
      envs ??= ask(['-axE', '-o', 'pid=,command=']).split('\n');
      const word = `HOPRIG_TEST_MARK=${mark}`;
      return envs.map((l) => l.trim().split(/\s+/)).filter((w) => Number(w[0]) && w.slice(1).includes(word)).map((w) => Number(w[0]));
    },
  };
}

/**
 * The processes of one test file in `table`: its own process when it is still a child of `runnerPid` (the `node
 * --test` process; a pid given to another process meanwhile is not taken), every process that carries its mark, and
 * all their descendants. `skip` (the runner's own processes) are never in it.
 */
export function fileTree(table, { pid, mark }, runnerPid, skip = []) {
  const kids = new Map();
  for (const [p, pp] of table.parent) {
    if (!kids.has(pp)) kids.set(pp, []);
    kids.get(pp).push(p);
  }
  const roots = [...(table.parent.get(pid) === runnerPid ? [pid] : []), ...(mark ? table.marked(mark) : [])];
  const out = new Set();
  for (const todo = roots.filter((p) => table.parent.has(p)); todo.length;) {
    const p = todo.pop();
    if (out.has(p) || skip.includes(p)) continue;
    out.add(p);
    todo.push(...(kids.get(p) || []));
  }
  return [...out];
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
