// Ports for a preview: a free one asked of the system, the one a program prints, who holds a port, and the wait until
// something answers on it. Programs are run with an array of words (execFile), never a shell string.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

/** A port nothing listens on, asked of the system (not in `not`). The window between this and the start is short. */
export async function freePort(not = []) {
  for (let i = 0; i < 20; i += 1) {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => {
        const p = s.address().port;
        s.close(() => resolve(p));
      });
    });
    if (!not.includes(port)) return port;
  }
  throw new Error('no free port was found');
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(?![0-9])/;

/** The port of the first local address in a program's output (colour codes removed), or null. */
export function portFromOutput(text) {
  const m = LOCAL_URL.exec(String(text).replace(ANSI, ''));
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

/** `ss -H -ltnp sport = :P`: { name, pid } (both null for a port of another user), or null when nothing listens. */
export function parseSs(out) {
  const line = String(out).split('\n').find((l) => l.trim());
  if (!line) return null;
  const m = /users:\(\("([^"]*)",pid=(\d+)/.exec(line);
  return m ? { name: m[1], pid: Number(m[2]) } : { name: null, pid: null };
}

/** `lsof -nP -iTCP:P -sTCP:LISTEN -Fpc` (macOS): fields p<pid> and c<name>. */
export function parseLsof(out) {
  const pid = /^p(\d+)$/m.exec(String(out));
  const name = /^c(.+)$/m.exec(String(out));
  return pid ? { name: name ? name[1] : null, pid: Number(pid[1]) } : null;
}

const exec = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 }, (e, out) => (e && !out ? reject(e) : resolve(String(out))));
  });

const uidOfPid = (pid) => {
  try {
    return fs.statSync(`/proc/${pid}`).uid;
  } catch {
    return null;
  }
};

// The listing names the THREAD that holds the socket (a Node 24 names its main thread MainThread). Name the program:
// its executable on Linux, else the first word of its command line, else the listing's name without a thread suffix.
const THREAD_SUFFIX = /[-_.]?(?:MainThread|main)$/i;
export function programName(pid, listed, { readLink = fs.readlinkSync, readFile = fs.readFileSync } = {}) {
  const base = (p) => String(p).replace(/ \(deleted\)$/, '').split(/[\\/]/).pop();
  try {
    const exe = base(readLink(`/proc/${pid}/exe`));
    if (exe) return exe;
  } catch {
    /* not readable: the next way */
  }
  try {
    const first = base(String(readFile(`/proc/${pid}/cmdline`)).split('\0')[0]);
    if (first) return first;
  } catch {
    /* not readable: the listing's name */
  }
  const name = listed ? listed.replace(THREAD_SUFFIX, '') : null;
  return name || listed || null;
}

/**
 * What holds `port` on this computer: { name, pid, mine } (mine: a program of the same user, the only kind the page may
 * offer to stop), or null (nothing, or the system cannot say). Linux asks ss, macOS asks lsof.
 */
export async function ownerOfPort(port, { run = exec, platform = process.platform, uid = () => process.getuid?.(), uidOf = uidOfPid } = {}) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  try {
    const found =
      platform === 'linux' ? parseSs(await run('ss', ['-H', '-ltnp', 'sport', '=', `:${n}`])) : platform === 'darwin' ? parseLsof(await run('lsof', ['-nP', `-iTCP:${n}`, '-sTCP:LISTEN', '-Fpc'])) : null;
    if (!found) return null;
    const mine = found.pid !== null && uidOf(found.pid) !== null && uidOf(found.pid) === uid();
    return { ...found, name: found.pid === null ? found.name : programName(found.pid, found.name), mine };
  } catch {
    return null;
  }
}

/** Whether something already listens on 127.0.0.1:port (a connection is made and closed). */
export const listening = (port) =>
  new Promise((resolve) => {
    const c = net.connect({ host: '127.0.0.1', port });
    c.setTimeout(1000);
    c.once('connect', () => (c.destroy(), resolve(true)));
    c.once('error', () => resolve(false));
    c.once('timeout', () => (c.destroy(), resolve(false)));
  });

/** One look: does 127.0.0.1:port (or [::1]:port) give any HTTP answer, whatever the status? */
export async function answers(port) {
  const one = (host) =>
    new Promise((resolve) => {
      const q = http.get({ host, port, path: '/', timeout: 2000, headers: { accept: 'text/html' }, agent: false }, (r) => {
        r.destroy();
        resolve(true);
      });
      q.once('error', () => resolve(false));
      q.once('timeout', () => (q.destroy(), resolve(false)));
    });
  return (await Promise.all([one('127.0.0.1'), one('::1')])).some(Boolean);
}

// `flutter run -d web-server` prints this when its build is done and the app is served (and not before).
export const FLUTTER_SERVED = /\bis being served at https?:\/\//;
/** The Flutter tool's own "served" line is in `text` (its colours removed). */
export const flutterServed = (text) => FLUTTER_SERVED.test(String(text).replace(ANSI, ''));

const getText = (port, pathName, ms = 3000) =>
  new Promise((resolve) => {
    const q = http.get({ host: '127.0.0.1', port, path: pathName, timeout: ms, agent: false }, (r) => {
      let body = '';
      r.setEncoding('utf8');
      r.on('data', (c) => {
        if (body.length < 1024 * 1024) body += c;
      });
      r.on('end', () => resolve({ status: r.statusCode, type: String(r.headers['content-type'] || ''), body }));
      r.on('error', () => resolve(null));
    });
    q.once('error', () => resolve(null));
    q.once('timeout', () => (q.destroy(), resolve(null)));
  });

/**
 * Whether a Flutter web server on `port` serves the BUILT app: a debug build's main_module.bootstrap.js lists the app's
 * modules (while it still builds it answers 200 with `var scripts = []`, and a page loaded then never draws); a build
 * without that file (release, profile) answers main.dart.js as JavaScript. A wait, an error or an HTML page: not built.
 */
export async function flutterBuilt(port, { get = getText } = {}) {
  const boot = await get(port, '/main_module.bootstrap.js');
  if (boot && boot.status === 200 && /javascript/i.test(boot.type)) return /var scripts = \[\s*\{/.test(boot.body);
  const main = await get(port, '/main.dart.js');
  return !!main && main.status === 200 && /javascript/i.test(main.type) && !/^\s*</.test(main.body) && main.body.length > 0;
}

/** Wait up to `seconds` for an answer, asking every `every` ms. true at the first answer, false at the end. */
export async function waitAnswer(port, { seconds = 180, every = 1000, stop = () => false } = {}) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    if (stop()) return false;
    if (await answers(port)) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, every));
  }
}
