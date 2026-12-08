// Ports for a preview: a free one asked of the system, the one a program prints, who holds a port, and the wait until
// something answers on it. Programs are run with an array of words (execFile), never a shell string.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

/** The ports of a preview's program when the settings name none ("preview": { "ports": [from, to] }). */
export const PORTS = Object.freeze([7440, 7499]);
const bindable = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});

/**
 * The ports of Hoprig's own programs that are chosen here and bound later by the program it starts (a free port asked
 * of the system and let go could be taken in between by any program's outgoing connection). Each range is its own and
 * lies below 7433 (the dashboard), 7434 (the router), 7435 (the preview proxy), the preview apps' 7440 to 7499, the test
 * suite's blocks 20000 to 31999, 20017 (the gateway) and every system's ephemeral range (Linux 32768 to 60999 by
 * default, macOS and Windows from 49152): the system hands out the ports of outgoing connections and of listen(0)
 * there, so it never gives away a port of these ranges. Codex and OpenCode each have their own (their starts are not
 * under one lock), and so do joined and linked computers (a joined computer's port is promised before anything binds it).
 */
export const OWN_PORTS = Object.freeze({
  codex: Object.freeze([7360, 7379]),
  opencode: Object.freeze([7380, 7399]),
  gatewayTrial: Object.freeze([7410, 7419]),
  dashboardTrial: Object.freeze([7420, 7429]),
  join: Object.freeze([7500, 7549]),
  link: Object.freeze([7550, 7599]),
});

/**
 * A free port of `range` ([from, to]) not in `not`, the search begun at `start` (default: a random port of the range,
 * so two choosers at once rarely try the same one first) and wrapped round. A full range says so.
 */
export async function portIn(range, not = [], start = null) {
  const [from, to] = range;
  const size = to - from + 1;
  const first = Number.isInteger(start) ? start - from : Math.floor(Math.random() * size);
  for (let i = 0; i < size; i += 1) {
    const p = from + ((first + i) % size);
    if (!not.includes(p) && (await bindable(p))) return p;
  }
  throw new Error(`no free port from ${from} to ${to}`);
}

/**
 * A port nothing listens on (not in `not`): with `range` ([from, to]) the first free one of it, else one asked of the
 * system. The window between this and the start is short.
 */
export async function freePort(not = [], range = null) {
  if (Array.isArray(range) && range.length === 2 && Number.isInteger(range[0]) && Number.isInteger(range[1])) return portIn(range, not, range[0]);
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

/** Every local address's port in a program's output, in order, each once. */
export function portsFromOutput(text) {
  const out = [];
  for (const m of String(text).replace(ANSI, '').matchAll(new RegExp(LOCAL_URL.source, 'g'))) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 65535 && !out.includes(n)) out.push(n);
  }
  return out;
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

/** `ss -H -ltnp` (every listening socket): [{ pid, port }] of the programs this user may see. */
export function parseSsAll(out) {
  const rows = [];
  for (const line of String(out).split('\n')) {
    const cols = line.trim().split(/\s+/);
    const m = cols.length > 3 ? /:(\d+)$/.exec(cols[3]) : null;
    if (!m) continue;
    for (const u of line.matchAll(/pid=(\d+)/g)) rows.push({ pid: Number(u[1]), port: Number(m[1]) });
  }
  return rows;
}
/** `lsof -nP -iTCP -sTCP:LISTEN -Fpn` (macOS): [{ pid, port }]. */
export function parseLsofAll(out) {
  const rows = [];
  let pid = null;
  for (const line of String(out).split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid) {
      const m = /:(\d+)$/.exec(line);
      if (m) rows.push({ pid, port: Number(m[1]) });
    }
  }
  return rows;
}
/** Every program of this user that listens on a TCP port: [{ pid, port }] (one row per pid, its first port). */
export async function listeners({ run = exec, platform = process.platform } = {}) {
  let rows = [];
  try {
    if (platform === 'linux') rows = parseSsAll(await run('ss', ['-H', '-ltnp']));
    else if (platform === 'darwin') rows = parseLsofAll(await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']));
  } catch {
    return []; // the system cannot say: nothing is found, and nothing is ended
  }
  const seen = new Map();
  for (const r of rows) if (Number.isInteger(r.pid) && r.pid > 0 && !seen.has(r.pid)) seen.set(r.pid, r);
  return [...seen.values()];
}

/**
 * What a process is, for the question whether it is a program of his in a folder: { cwd, ppid, pgid, preview } (preview:
 * the HOPRIG_PREVIEW its environment carries, Linux only), or null when the system cannot say.
 */
export async function processFacts(pid, { run = exec, platform = process.platform, read = (f) => fs.readFileSync(f, 'utf8'), link = fs.readlinkSync } = {}) {
  try {
    if (platform === 'linux') {
      const stat = read(`/proc/${pid}/stat`);
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      let preview = null;
      try {
        preview = (read(`/proc/${pid}/environ`).split('\0').find((x) => x.startsWith('HOPRIG_PREVIEW=')) || '').slice(15) || null;
      } catch { /* not ours to read */ }
      return { cwd: link(`/proc/${pid}/cwd`), ppid: Number(f[1]), pgid: Number(f[2]), preview };
    }
    if (platform === 'darwin') {
      const [ppid, pgid] = String(await run('ps', ['-o', 'ppid=,pgid=', '-p', String(pid)])).trim().split(/\s+/).map(Number);
      const cwd = /^n(.+)$/m.exec(String(await run('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'])));
      return cwd ? { cwd: cwd[1], ppid, pgid, preview: null } : null;
    }
  } catch { /* gone, or not readable */ }
  return null;
}
