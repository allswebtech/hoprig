// Running a tool: one job at a time on this computer, the others wait. A job's work is a child process started through
// exec() (an array of arguments, an environment without the dashboard's own variables), which ends with the job.
// A job's result files are in <stateDir>/tools-results/<job id>/ and an uploaded input in tools-results/in-<tool>/;
// both are deleted after 24 hours (the input as soon as its job ended). Jobs are kept in memory only: nothing of a
// job's text or audio is written to a log.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';

export const KEEP_MS = 24 * 3600_000;
const WAITING_MAX = 20;
const DONE_MAX = 50;
const OUTPUT_MAX = 1024 * 1024;

export const resultsDir = () => path.join(stateDir(), 'tools-results');

const KEEP_ENV = /^(PATH|HOME|USER|LOGNAME|LANG|LANGUAGE|LC_[A-Z_]+|TZ|TMPDIR|TEMP|TMP|SystemRoot|SystemDrive|windir|ComSpec|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA|HTTPS?_PROXY|NO_PROXY|https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE)$/;
/** The environment a tool's program gets: what it needs to run, never a provider's key or Hoprig's own variables. */
export const toolEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => KEEP_ENV.test(k)));

const stopped = () => Object.assign(new Error('Stopped.'), { stopped: true });

/** Kill a child and what it started. */
function killTree(child, platform = process.platform) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/**
 * Run a program: argv is an array, never a shell line. Resolves { stdout, stderr } on exit 0; else rejects with the
 * last line of stderr. `signal` kills it and what it started. `onLine(line)` gets each line of both streams.
 */
export function exec(argv, { signal, onLine, input, cwd, env, timeout = 3600_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    const child = spawn(argv[0], argv.slice(1), { cwd, env: env || toolEnv(), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    const kept = { stdout: '', stderr: '' };
    let late = false;
    const stop = () => killTree(child);
    const timer = setTimeout(() => {
      late = true;
      stop();
    }, timeout);
    signal?.addEventListener('abort', stop, { once: true });
    for (const name of ['stdout', 'stderr']) {
      let rest = '';
      child[name].setEncoding('utf8').on('data', (c) => {
        kept[name] = (kept[name] + c).slice(-OUTPUT_MAX);
        if (!onLine) return;
        const lines = (rest + c).split(/[\r\n]+/);
        rest = lines.pop().slice(-4096);
        for (const l of lines) if (l) onLine(l);
      });
    }
    child.stdin?.on('error', () => {}); // it ended before it read everything: its exit says why
    child.stdin?.end(input);
    const done = (e) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      return e;
    };
    child.on('error', (e) => reject(done(new Error(`${path.basename(argv[0])} could not start (${e.code || e.message}).`))));
    child.on('close', (code) => {
      done();
      if (signal?.aborted) reject(stopped());
      else if (late) reject(new Error('It took too long and was stopped.'));
      else if (code !== 0) reject(new Error(kept.stderr.trim().split('\n').pop().slice(-300) || `${path.basename(argv[0])} ended with ${code}.`));
      else resolve(kept);
    });
  });
}

/** Delete result folders and uploaded files older than 24 hours. */
export function sweep(dir = resultsDir(), now = Date.now()) {
  let list = [];
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const old = (p) => now - fs.statSync(p).mtimeMs > KEEP_MS;
  for (const e of list) {
    const p = path.join(dir, e.name);
    try {
      if (e.name.startsWith('in-')) {
        for (const f of fs.readdirSync(p)) if (old(path.join(p, f))) fs.rmSync(path.join(p, f), { force: true });
      } else if (old(p)) fs.rmSync(p, { recursive: true, force: true });
    } catch {
      /* gone meanwhile: the next sweep looks again */
    }
  }
}

/** The one-at-a-time queue. */
export function createJobs() {
  const jobs = new Map(); // id → { id, tool, state, progress, result, error }
  const queue = [];
  let running = null;
  let closed = false;
  let sweeper = null;

  const view = (j) => ({
    id: j.id, tool: j.tool, state: j.state, progress: j.progress, error: j.error, result: j.result,
    ahead: j.state === 'waiting' ? queue.indexOf(j) + (running ? 1 : 0) : 0,
  });

  async function next() {
    if (running || closed) return;
    const j = queue.shift();
    if (!j) return;
    running = j;
    j.state = 'running';
    const outDir = path.join(resultsDir(), j.id);
    try {
      fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
      const out = (await j.run({ outDir, signal: j.abort.signal, exec: (argv, o) => exec(argv, { signal: j.abort.signal, ...o }), progress: (p) => { j.progress = p; } })) || {};
      if (j.abort.signal.aborted) throw stopped();
      const files = (out.files || []).map((name) => ({ name: path.basename(name), size: fs.statSync(path.join(outDir, path.basename(name))).size }));
      j.result = { text: typeof out.text === 'string' ? out.text : null, files };
      j.state = 'done';
    } catch (e) {
      j.state = j.abort.signal.aborted || e.stopped ? 'stopped' : 'failed';
      j.error = j.state === 'failed' ? String(e.message || e).slice(0, 500) : null;
      fs.rmSync(outDir, { recursive: true, force: true });
    } finally {
      j.cleanup?.();
      running = null;
      // Finished jobs: the oldest are forgotten (their files stay until the 24 hours are up).
      const done = [...jobs.values()].filter((x) => !['waiting', 'running'].includes(x.state));
      for (const x of done.slice(0, Math.max(0, done.length - DONE_MAX))) jobs.delete(x.id);
      // Only while results can be on the disk; the timer never keeps the process alive.
      if (!closed) sweeper ||= setInterval(() => sweep(), 3600_000).unref();
      next();
    }
  }

  return {
    /** `run({ outDir, signal, exec, progress })` → { text?, files?: names in outDir }. → the job as the page sees it */
    add(tool, run, cleanup) {
      if (queue.length >= WAITING_MAX) throw Object.assign(new Error('Too many jobs are waiting. Let some finish first.'), { status: 429 });
      sweep();
      const j = { id: crypto.randomBytes(12).toString('hex'), tool, state: 'waiting', progress: null, result: null, error: null, run, cleanup, abort: new AbortController() };
      jobs.set(j.id, j);
      queue.push(j);
      next();
      return view(j);
    },
    get: (id) => (jobs.has(id) ? view(jobs.get(id)) : null),
    busy: (tool) => [...jobs.values()].some((j) => j.tool === tool && ['waiting', 'running'].includes(j.state)),
    stop(id) {
      const j = jobs.get(id);
      if (!j) return false;
      if (j.state === 'waiting') {
        queue.splice(queue.indexOf(j), 1);
        j.state = 'stopped';
        j.cleanup?.();
      }
      j.abort.abort();
      return true;
    },
    close() {
      closed = true;
      clearInterval(sweeper);
      for (const j of jobs.values()) j.abort.abort();
    },
  };
}
