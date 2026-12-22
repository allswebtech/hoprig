// How Hoprig runs a program on a Mac for the iPhone parts: on this computer when it is the Mac, or on a linked Mac over
// the same SSH link Computers uses (src/machines/ssh.mjs: BatchMode, the kept key of a computer added with one). Both
// give the same object, so the Simulator, the build and the publish code never know which it is.
//
//   localMac({ spawnImpl, env })      → mac
//   sshMac(machine, { spawnImpl, sshBin, env })  → mac (machine: an entry of machines.json, via ssh)
//   mac: { remote, name, label, target, run(argv, { cwd, input, timeoutMs, onLine, toFile }) → { ok, code, out (Buffer),
//          err, timedOut } }   toFile: the program's output goes into that file of this computer (a signed build's
//          .ipa, larger than OUT_MAX), not into `out`
//
// Over SSH a program runs in the Mac user's login shell ($SHELL -lic), where Homebrew, Flutter and Xcode's tools are on
// PATH as in his own terminal; each word is quoted for that shell, nothing of it is built from his input unquoted.
// `cwd` there is a folder under his home. Locally the programs start by name with an array of words and the
// dashboard's secrets taken out of the environment.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { JOB_CONTROL_RE, SSH_OPTS, shq } from '../machines/ssh.mjs';
import { sshExtraOf } from '../machines/keys.mjs';
import { withoutSecrets } from '../secretenv.mjs';

export const OUT_MAX = 32 << 20; // a picture of a large iPhone's screen is 1 to 3 MB; a build's own output is cut
export const ERR_MAX = 64 << 10;
export const REACH_MS = 8_000; // "does the Mac answer": ssh's own 5 s connect time and a moment for `true`

/** One program, its output as bytes: { ok, code, out, err, timedOut }. Never throws. */
export function spawnRun(bin, args, { input = null, timeoutMs = 60_000, onLine, env = process.env, cwd, spawnImpl = spawn, toFile = null } = {}) {
  return new Promise((resolve) => {
    const out = [];
    let size = 0;
    let err = '';
    let timedOut = false;
    let child;
    try {
      child = spawnImpl(bin, args, { cwd, env, stdio: [input !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return resolve({ ok: false, code: -1, out: Buffer.alloc(0), err: String(e.message), timedOut: false });
    }
    const lines = () => {
      let rest = '';
      return (c) => {
        rest += c.toString('utf8');
        const parts = rest.split(/\r?\n|\r/);
        rest = parts.pop();
        for (const l of parts) if (!JOB_CONTROL_RE.test(l)) onLine(l);
      };
    };
    const file = toFile ? fs.createWriteStream(toFile, { mode: 0o600 }) : null;
    const written = file ? new Promise((r) => { file.on('finish', r); file.on('error', r); }) : Promise.resolve();
    if (file) child.stdout.pipe(file);
    else {
      child.stdout.on('data', (c) => {
        if (size < OUT_MAX) out.push(c);
        size += c.length;
      });
    }
    child.stderr.on('data', (c) => {
      err = (err + c.toString('utf8')).slice(-ERR_MAX);
    });
    if (onLine) {
      if (!file) child.stdout.on('data', lines());
      child.stderr.on('data', lines());
    }
    if (input !== null) {
      child.stdin.on('error', () => {});
      if (typeof input.pipe === 'function') input.pipe(child.stdin);
      else child.stdin.end(input);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2000).unref();
    }, timeoutMs);
    child.on('error', (e) => {
      err += `\n${e.message}`;
    });
    child.on('close', async (code) => {
      clearTimeout(timer);
      await written;
      const clean = err.split('\n').filter((l) => !JOB_CONTROL_RE.test(l)).join('\n').trim();
      resolve({ ok: code === 0 && !timedOut, code: code ?? -1, out: Buffer.concat(out).subarray(0, OUT_MAX), err: clean, timedOut });
    });
  });
}

/** The words as one line of a POSIX shell: plain words as they are, the rest single-quoted. */
export const lineOf = (argv) => argv.map((a) => (/^[A-Za-z0-9._@=:/,+%-]+$/.test(String(a)) ? String(a) : shq(a))).join(' ');

/** The ssh words that run `argv` in the Mac user's login shell, in `cwd` (a folder under his home) when given. */
export function sshWords(target, argv, { cwd = null, extra = [] } = {}) {
  const inner = `${cwd ? `cd ${shq(cwd)} && ` : ''}${lineOf(argv)}`;
  return [...SSH_OPTS, ...extra, '-T', '--', target, `$SHELL -lic ${shq(inner)}`];
}

export function localMac({ spawnImpl = spawn, env = process.env } = {}) {
  return {
    remote: false, name: null, label: 'this Mac', target: null,
    run: (argv, o = {}) => spawnRun(argv[0], argv.slice(1), { ...o, env: withoutSecrets(env), spawnImpl }),
  };
}

export function sshMac(m, { spawnImpl = spawn, sshBin = 'ssh', env = process.env } = {}) {
  const extra = sshExtraOf(m);
  return {
    remote: true, name: m.name, label: m.label || m.name, target: m.target,
    run: (argv, { cwd = null, ...o } = {}) => spawnRun(sshBin, sshWords(m.target, argv, { cwd, extra }), { ...o, env, spawnImpl }),
    /** Does it answer over SSH now (ssh's ConnectTimeout is 10 s; this asks with 5). */
    reach: async () => (await spawnRun(sshBin, [...SSH_OPTS.map((w) => (w === 'ConnectTimeout=10' ? 'ConnectTimeout=5' : w)), ...extra, '-T', '--', m.target, 'true'], { env, spawnImpl, timeoutMs: REACH_MS })).ok,
  };
}
