// A gateway add-on made from a definition: a program on this computer that offers Claude's API on a local port and
// passes it on to other AI providers (you add those in the gateway's own page). As a Hoprig profile it is an "api"
// account that Auto mode can fall back to. The definitions are data (gateways.mjs): the ones Hoprig ships, and the
// ones the owner defined himself.
//
// A definition: { id, title, summary, homepage,
//   npm        the npm package that installs and updates it, or null: then `bin` is a program already on the computer
//   own        (a shipped one only) { pin, from? } (from: the oldest copy that takes --data-dir): Install puts the package into Hoprig's own folder at that version
//              (owncopy.mjs) and it is started as Node plus the copy's entry file; a copy that is on the computer
//              already (npm install -g) is used until then
//   allowScripts  (a shipped one only) the packages of it whose install scripts npm may run, as its README names them
//   bin        the program: a plain name found on PATH, or an absolute path
//   port       the default port (config.json addons.<id>.port changes it)
//   args       how the port is passed: a list of words in which PORT stands for the port
//   version    the arguments that make it print its version, or null (never asked then)
//   dashboard  the path of its own page on the port, or null when it has none
//   profile    { name, label, token }: the provider `addons setup` and the page write (token: the variable of its key)
//   words      { what, choice, add, key }: the sentences of the page's steps (what it is, the line under "Other
//              providers", what to do in its page, how to get a key there) }
// shipped: a gateway Hoprig itself ships. Only such a one may be started through cmd.exe (an npm .cmd shim on
// Windows, every argument escaped: startPlan); one the owner defined never is. Nothing starts through shell: true.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.mjs';
import { knock } from '../knock.mjs';
import { binFile, stateDir } from '../paths.mjs';
import { alive, filedProcess, sameProcess, startOf, statStart, system } from '../procid.mjs';
import { clearGaveUp, pressBegin, pressEnd, updateMark, waitOtherPress, waitUpdate } from './gatewaypress.mjs';
import { workspaceDir } from '../workspace/layout.mjs';
import { belongsTo, groupOf, parentOf } from './proctree.mjs';
import { capture, npmArgv, ownNodeBin, showCommand, stream, which } from '../setup/system.mjs';
import { dataFolder, sameUserListener } from '../gateway/trouteaibase.mjs';
import { baseEnv } from './trouteaipublic.mjs';
import { atLeast, dataProblem, entryProblem, ownCopyOf, packageJsonOf, packageVersion, pointerFile, spawnReason, versionsDir } from './owncopy.mjs';
import { windowsSpawnPlan } from '../winspawn.mjs';
import { DASHBOARD_SCORE, atScore, keepOwnScore } from '../server/service/oomscore.mjs';
import { chatScopeKept, fromDashboardUnit, inScope, scopesForChat, scopesOn, startInScope } from '../server/service/scopes.mjs';
import { forGateway, forInstalls } from '../secretenv.mjs';
import { makeService, removalPlan, removeService, rewriteService, serviceFileCurrent, servicePid, servicePlan, serviceNow } from './gatewayservice.mjs';
import { runFacts, stagedUpdate } from './gatewaystage.mjs';
import { filesLook, waitForPort, workWatch } from './gatewaywork.mjs';
import { FirstLines } from './firstlines.mjs';

// The filter a gateway's output goes through when its definition names its first password's line (firstlines.mjs).
const FILTER = fileURLToPath(new URL('./firstlines.mjs', import.meta.url));
import { openHost, serverReason } from '../setup/server.mjs';
import { runningDashboard } from '../server/dashboardfile.mjs';
import { resolveListen } from '../server/serveopts.mjs';

/**
 * How long a stop waits after its SIGTERM before SIGKILL: for the port to close, and for the processes it signalled
 * and the group they lead to end. A server that drains closes its port first and then writes and closes its database
 * (the shipped gateway ends at most 9.5 s after the signal): it is stopped only when it has ended.
 */
const STOP_PORT_MS = 10_000;
const STOP_MS = 15_000;

/** Does process group `g` still have a process in it (EPERM: one of another user)? */
function groupAlive(g) {
  if (g === null) return false;
  try {
    return process.kill(-g, 0);
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// A package name as npm takes it, stricter: no flag, no path, no version (allowScripts holds names only).
const PACKAGE_RE = /^(?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99}$/;

/**
 * npm's flags for installing `def.npm`: --allow-scripts=<allowScripts> and --loglevel=error when the definition names
 * parts whose install scripts may run (npm 11 prints four warning lines about them without the log level; an npm
 * that does not know --allow-scripts takes it as an unknown setting and says nothing at that level). [] when it names
 * none, null when a name is not a package name: then nothing is installed.
 */
export function installFlags(def) {
  const names = def.allowScripts ?? [];
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string' && PACKAGE_RE.test(n))) return null;
  return names.length ? [`--allow-scripts=${names.join(',')}`, '--loglevel=error'] : [];
}

const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

/** The one line the Install confirmation says about the parts that build a helper, or null when none does. */
export function buildsLine(def) {
  const names = installFlags(def) ? def.allowScripts || [] : [];
  if (!names.length) return null;
  const n = names.length;
  return `${COUNT[n] || n} of its parts (${names.join(', ')}) ${n === 1 ? 'builds a helper program' : 'build a helper program each'} on this computer while it installs.`;
}

/** The npm command that installs (or, with `spec`, updates) `def.npm`, with its flags. */
export function installArgv(def, spec = def.npm) {
  const flags = installFlags(def);
  return flags ? npmArgv(['install', '-g', ...flags, spec]) : null;
}

/** Does something answer on the port? */
export async function listening(p, host = '127.0.0.1', timeoutMs = 3000) {
  return (await knock({ port: p, host }, timeoutMs)) === 'open';
}

/** The sha256 of a file's contents, as hex: the fingerprint a program the owner defined is kept with. */
export const fileSha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The fingerprints status() shows, by the file's identity and times: the add-ons list asks often, and a program can be
// large. A start never uses this: it reads the file again.
const seenSha = new Map();
function cachedSha256(file) {
  const st = fs.statSync(file);
  const key = `${file}:${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  if (!seenSha.has(key)) {
    if (seenSha.size > 64) seenSha.clear();
    seenSha.set(key, fileSha256(file));
  }
  return seenSha.get(key);
}

/** May this user run the file? (POSIX: its x bit for us; Windows has none to read.) */
export function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
export const notExecutable = (file) => `the program ${file} is not executable: make it so with chmod +x ${file}`;

/** Is the real path `real` inside the workspace (its real path too), where sessions write? */
export function insideWorkspace(real, workspace = workspaceDir()) {
  let ws = path.resolve(workspace);
  try {
    ws = fs.realpathSync(ws);
  } catch {
    /* no workspace folder yet */
  }
  const rel = path.relative(ws, real);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * The first of `file` and the folders above it that someone other than the owner (or the system) can change, or null.
 * Writable by everyone, or owned by another user, is never accepted. Writable by its group only when that group is the
 * owner's own primary group on Linux (a user-private group, the default there, with umask 002 making folders group-
 * writable). A folder that everyone may write with the sticky bit (/tmp) is fine: there nobody replaces another's file.
 */
export function changeableByOthers(file, platform = process.platform) {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  for (let p = file; ; p = path.dirname(p)) {
    const st = fs.statSync(p);
    const sticky = st.isDirectory() && (st.mode & 0o1000) !== 0;
    if (st.uid !== uid && st.uid !== 0) return p;
    if ((st.mode & 0o002) && !sticky) return p;
    if ((st.mode & 0o020) && !sticky && !(platform === 'linux' && st.gid === gid)) return p;
    if (path.dirname(p) === p) return null;
  }
}

/**
 * The program `def.bin` of the npm package `def.npm` as npm installs it globally: the first one on PATH whose file is
 * inside <prefix>/lib/node_modules/<package>/, the global folder's layout (POSIX), and not inside the workspace, where
 * sessions write (a folder there can be laid out like the global one), and in no folder others can change (the rule
 * pinProgram applies to a program: a folder everyone may write can be laid out like the global one too). A file of
 * that name that is something else (a project's node_modules/.bin copy, another program) is passed over. → its path on
 * PATH, or null.
 */
export function packageProgram(def, envPath = process.env.PATH || '') {
  if (process.platform === 'win32') return which(def.bin); // an npm definition is refused there (gateways.mjs)
  const inside = `${path.sep}lib${path.sep}node_modules${path.sep}${def.npm.split('/').join(path.sep)}${path.sep}`;
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const file = path.join(dir, def.bin);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      const real = fs.realpathSync(file);
      if (fs.statSync(file).isFile() && real.includes(inside) && !insideWorkspace(real) && !changeableByOthers(real)) return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/**
 * How a gateway's program is started: { command, args, options } for spawn. Never through a shell (shell: true joins
 * the arguments unescaped, which Node warns about as DEP0190): on Windows an npm .cmd shim goes to cmd.exe with every
 * argument escaped (winspawn.mjs), an .exe starts directly; elsewhere the program itself.
 */
export function startPlan(bin, args, platform = process.platform, env = process.env) {
  return platform === 'win32' ? windowsSpawnPlan(bin, args, env) : { command: bin, args, options: {} };
}

/**
 * The file a program as the owner named it leads to now: an absolute path as it is, a plain name looked up on PATH; or
 * null when there is no such file.
 */
export function typedProgram(typed, lookup = which) {
  const file = path.isAbsolute(typed) ? typed : lookup(typed);
  try {
    return file && fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

const lstatOk = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

const quote = (s) => (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(s) ? s : `"${s}"`);

/** The page's sentences for a gateway, from its definition, with plain ones where it says none. */
export function wordsOf(def) {
  const w = def.words || {};
  return {
    what: w.what || `${def.title} is a gateway on this computer: you add other AI providers in it, and Claude Code uses them through it.`,
    choice: w.choice || `Other AI providers, translated for Claude Code by ${def.title}, a gateway on this computer.`,
    add: w.add || (def.dashboard ? `Open ${def.title} and add your provider there.` : `Add your provider in ${def.title}, as its own instructions say.`),
    key: w.key || `In ${def.title}, create an API key.`,
  };
}

/** The argument list a start passes: `args` with PORT replaced by the port, then `extra` (hostArgs). */
export const startArgs = (def, port, extra = []) => [...(def.args || ['--port', 'PORT']).map((a) => a.replaceAll('PORT', String(port))), ...extra];

/**
 * Where the dashboard of this computer listens: the running one's own address (dashboard.json, written when it listens:
 * `serve --host`, HOST or the settings, whichever it started with); with none running, what a start would take
 * (serveopts.mjs resolveListen: HOST, then the settings). '' is every address, as for the server.
 */
export function dashboardHost({ env = process.env, cfg = loadConfig() } = {}) {
  const d = runningDashboard();
  const host = d ? d.host : resolveListen({ env, server: cfg.server || {}, defaults: { host: '127.0.0.1', port: 7433 } }).host;
  return host === '' ? '0.0.0.0' : host;
}

/** Is the dashboard reached over Tailscale (set-up's choice: a ts.net origin; it keeps listening on this computer)? */
const viaTailscale = (cfg = loadConfig()) => (cfg.server?.allowedOrigins || []).some((o) => /^https:\/\/[^/]+\.ts\.net$/.test(o));

/**
 * The arguments that keep a gateway Hoprig starts no wider than the dashboard of this computer: its definition's
 * `localOnly` (a shipped one's, or the owner's own words) on a server (`reason`, server.mjs serverReason) and wherever the dashboard listens on
 * this computer only; none where the owner opened the dashboard to his network or reaches it over Tailscale from his
 * other devices (as before, so a page he opens from another device at home stays open).
 */
export function hostArgs(def, { host = dashboardHost(), reason = null, tailscale = viaTailscale() } = {}) {
  const local = Array.isArray(def.localOnly) && def.localOnly.every((a) => typeof a === 'string' && ARG_SAFE.test(a)) ? def.localOnly : [];
  return local.length && keepsLocal({ host, reason, tailscale }) ? local : [];
}

/** Does the rule above keep a gateway Hoprig starts on this computer (a server, or a dashboard on this computer only)? */
export function keepsLocal({ host = dashboardHost(), reason = null, tailscale = viaTailscale() } = {}) {
  return Boolean(reason || (!openHost(host || '127.0.0.1') && !tailscale));
}

/**
 * How a start listens, the same for every start (Health, Settings → Add-ons, Tia, a session's PRERUN, the start after
 * an update, its service): where the rule keeps it on this computer, its definition's localOnly words and HOST=127.0.0.1
 * (which most servers read); elsewhere nothing is added, as before. → { args, env }.
 */
export function listenRule(def, opts = {}) {
  const o = { host: opts.host ?? dashboardHost(), reason: opts.reason ?? null, tailscale: opts.tailscale ?? viaTailscale() };
  const local = keepsLocal(o) ? { args: hostArgs(def, o), env: { HOST: '127.0.0.1' } } : { args: [], env: {} };
  // The shipped gateway also learns its own public base address while the owner has turned its public address on (trouteaipublic.mjs).
  return opts.shipped === true && def.id === 'trouteai' ? { args: local.args, env: { ...local.env, ...baseEnv() } } : local;
}
const ARG_SAFE = /^[A-Za-z0-9._=:,@/+-]{1,200}$/;

// A line of a gateway's output that may hold its first password, a token or a key: never part of an answer.
const SECRETISH = /pass(word|phrase)?|token|secret|\bkey\b|api[-_ ]?key|credential/i;

/**
 * "It said: …" with the last lines a start added to the gateway's output (from byte `from`), in an answer the page
 * shows: a person cannot open a file on a server. A line that may hold a password is left out.
 */
export function saidLines(file, from = 0) {
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(from, size - 4096);
      const buf = Buffer.alloc(Math.max(0, size - start));
      fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* nothing written */
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).map((l) => (SECRETISH.test(l) ? '(a line that may hold a password, left out)' : l.slice(0, 200)));
  return lines.length ? `It said: ${lines.join(' · ')}` : 'It said nothing.';
}

// npm's words for a cause a person can act on (its error code, as npm prints it).
const NPM_NET = /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ESOCKETTIMEDOUT)\b/;
/**
 * Why an update of `title` to `pin` failed, in one plain sentence with what to do, from npm's output; npm's own last line
 * when the cause is not one of these.
 */
export function updateWhy(output, title, pin) {
  const text = String(output || '');
  const net = NPM_NET.exec(text);
  if (net) return `This computer could not reach npm to download ${title} ${pin} (${net[1]}). Check its internet connection or proxy, then press Update again.`;
  if (/\b(ENOSPC|EDQUOT)\b/.test(text)) return `The disk is full, so ${title} ${pin} could not be installed. Free some space, then press Update again.`;
  const denied = /\b(EACCES|EPERM)\b/.exec(text);
  if (denied) return `npm was not allowed to write into Hoprig's tools folder (${denied[1]}). Check who owns that folder, then press Update again.`;
  if (/\bETARGET\b|No matching version found/.test(text)) return `npm has no ${title} ${pin}. Press Update again later; if it repeats, update Hoprig.`;
  return text.trim().split('\n').filter((l) => l.trim()).pop() || 'npm did not finish';
}

/** A gateway add-on (see index.mjs for the shape of an add-on) for `def`. */
export function localGateway(def, { shipped = false, reason = () => serverReason(), nodeDir = ownNodeBin(), tools = {}, sameUser = sameUserListener } = {}) {
  const { id, title } = def;
  // The copy in Hoprig's own folder (a shipped gateway whose definition says `own`), and where the data folder is.
  // `tools`: npm's run and check and the registry's fetch, for tests.
  // Into a folder of its own npm takes the allowed scripts from that folder's package.json (npmtool.mjs writes them), not
  // from --allow-scripts, which it refuses for an install into a project (EALLOWSCRIPTS): only the log level goes on.
  const ownFlags = () => (installFlags(def) || []).filter((f) => !f.startsWith('--allow-scripts='));
  const own = shipped && def.own && def.npm ? ownCopyOf(def, ownFlags()) : null;
  const port = () => Number(loadConfig().addons?.[id]?.port) || def.port;
  const url = () => `http://localhost:${port()}`;
  const page = () => (def.dashboard ? `${url()}${def.dashboard === '/' ? '' : def.dashboard}` : null);
  // The gateway this add-on started (only start() writes it): { pid, proc } (proc: its identity, procid.mjs), or the
  // bare pid an older version wrote.
  const pidFile = () => path.join(stateDir(), 'addons', `${id}.pid`);
  const logFile = () => path.join(stateDir(), 'addons', `${id}.log`);
  // A program the owner defined runs as the file it was pinned to (gateways.mjs pinProgram), never what PATH finds now.
  // The program of an npm package he defined is the one npm installed globally (packageProgram): a copy of that name
  // earlier on PATH (a project's node_modules/.bin, where a session starts it) is not it. The shipped gateway's is
  // found on PATH, as it always was.
  const pinned = !shipped && !def.npm;
  // What its last start printed first, for its page once (firstlines.mjs): only where its definition names that line.
  const firstLines = new FirstLines();
  // A shipped npm package is also looked for in the folder of the Node Hoprig runs on: where npm is not on PATH the
  // install goes through that Node's npm, which puts the program there. POSIX layout only (not Windows).
  const nodeFolder = () => (shipped && def.npm && process.platform !== 'win32' ? nodeDir : null); // nodeDir: null in tests
  const ownNodeProgram = () => {
    const dir = nodeFolder();
    if (!dir) return null;
    const file = path.join(dir, def.bin);
    try {
      return fs.statSync(file).isFile() && executable(file) ? file : null;
    } catch {
      return null;
    }
  };
  const program = () => {
    if (shipped) return which(def.bin) || ownNodeProgram();
    if (def.npm) return packageProgram(def);
    try {
      return fs.statSync(def.bin).isFile() ? def.bin : null;
    } catch {
      return null;
    }
  };
  /**
   * The copy that runs, { kind, bin, entry, version } or null: the own copy (kind 'own': Node plus its entry file) once it
   * is installed, else the program found on the computer (a shipped gateway's global one: kind 'global', its version read
   * from its package.json; nothing is asked of the program).
   */
  const copy = () => {
    const v = own?.version();
    const entry = v ? own.entry() : null;
    if (entry) return { kind: 'own', bin: process.execPath, entry, version: v };
    // The folder of the own copy is there but Hoprig cannot read a program out of it (a folder this user may not read, a
    // damaged install): that is said, never passed over for another copy.
    const folder = own ? path.join(own.dir(), 'node_modules', ...def.npm.split('/')) : null;
    if (folder && lstatOk(folder)) return { kind: 'own', bin: process.execPath, entry: folder, version: null, broken: true };
    const bin = program();
    return bin ? { kind: own ? 'global' : 'program', bin, entry: null, version: own ? packageVersion(bin, def.npm) : null } : null;
  };
  /** The words that name its data folder: only where the copy takes them (the own copy, or a global one of the pinned version or newer). */
  const dataArgs = (c) => (own && c && (c.kind === 'own' || atLeast(c.version, def.own.from || def.own.pin)) ? ['--data-dir', dataFolder()] : []);
  /** The command line of a start: the own copy as Node plus its entry file (the same on every system), else the program. */
  const lineOf = (c, listenArgs) => {
    const args = startArgs(def, port(), [...listenArgs, ...dataArgs(c)]);
    return c?.kind === 'own' ? [c.bin, c.entry, ...args] : [def.bin, ...args];
  };
  /**
   * Is the pinned program still the one the owner confirmed? null when it is, 'no-fingerprint' for a definition that
   * keeps none (written into config.json by hand), 'changed' when its file is another or its contents differ (an
   * update of the program too). `hash`: how the file is read (status() may use what it read before).
   */
  function confirmState(bin, hash = fileSha256) {
    if (!def.sha256) return 'no-fingerprint';
    try {
      return fs.realpathSync(bin) === def.bin && hash(def.bin) === def.sha256 ? null : 'changed';
    } catch {
      return 'changed'; // unreadable: not shown to be the same
    }
  }
  /**
   * A pinned program whose file is gone: 'gone' when what the owner typed when he added it leads to a program now (an
   * update moved it: confirm shows that one), 'gone-old' for a definition from before that was kept; else null.
   */
  const goneState = () => (!def.typed ? 'gone-old' : typedProgram(def.typed) ? 'gone' : null);
  const confirmStep = (button) => `confirm it with hoprig gateways confirm ${id}, or with ${button} in Settings → Add-ons`;
  /** Why a pinned program may not start now, with the step that keeps its definition, sharing and keys; or null. */
  function notAsConfirmed(bin) {
    const st = confirmState(bin);
    if (st === 'no-fingerprint') return `config.json keeps no fingerprint (sha256) of the program ${def.bin} for ${title}, so Hoprig does not start it: if it is yours, ${confirmStep('Confirm the program')}`;
    return st ? `the program ${def.bin} for ${title} changed after you confirmed it. If you changed it, ${confirmStep('Confirm the new program')}. If you did not, do not confirm it` : null;
  }

  /** What the gateway's port says: "open", "closed" or "silent" (no answer in time), as knock.mjs tells them. */
  const probe = (p = port()) => knock({ port: p, host: '127.0.0.1' });
  const answers = () => listening(port());

  // A gateway the owner defined is only the process this add-on started. Another program that answers on its port (his
  // own server, a service) is never reported as running, never used as the gateway and never stopped: its provider's
  // key would go to it, and a stop would end it. The shipped gateway keeps what it always did: what listens on its
  // port is the gateway.
  const foreignText = (p = port()) => `Another program answers on port ${p}: Hoprig did not start it, so it is not ${title} and it is left alone.`;
  /**
   * What of the gateway is shown to be this add-on's: { onPort: what listens on the port (null: it cannot be found
   * here), leader: the process start() spawned (startedByUs), listener: what listens, when it is that process, its
   * descendant or in the process group it leads (a wrapper script whose server is its grandchild), or the listener
   * start() wrote down (one whose wrapper has ended since) }.
   */
  async function ours(rec = readPidFile()) {
    const onPort = await pidOnPort();
    if (await byService(onPort)) return { onPort, leader: null, listener: onPort, service: true };
    if (!rec) return { onPort, leader: null, listener: null };
    const leader = await startedByUs(rec, onPort);
    let listener = null;
    if (onPort !== null) {
      if (leader !== null && (await belongsTo(onPort, leader)) === true) listener = onPort;
      else if (rec.listener?.pid === onPort && filedProcess(pidFile(), rec.listener, { after: (await system.refresh([onPort])) || 0 }) === true) listener = onPort;
    }
    return { onPort, leader, listener };
  }
  /**
   * Does its service (Health → Gateways → Run as a service) run what listens on the port? Then it is the gateway, as
   * one start() spawned is: the service runs the program Hoprig wrote into its file on the owner's press. A pinned
   * program only while it is the one he confirmed, as start() requires.
   */
  async function byService(onPort) {
    if (shipped || onPort === null) return false;
    const main = await servicePid(id);
    if (main === null || (await belongsTo(onPort, main)) !== true) return false;
    const bin = program();
    return !pinned || (bin !== null && confirmState(bin, cachedSha256) === null);
  }
  /** Does the service of this gateway run what listens on its port (the shipped one's too)? Only asked where its file is. */
  async function serviceRunsIt() {
    const main = await servicePid(id);
    if (main === null) return false;
    const onPort = await pidOnPort();
    return onPort !== null && (await belongsTo(onPort, main)) === true;
  }
  /** It is the gateway: what listens on its port is ours, or (where that cannot be found) the process start() spawned runs. */
  const isOurs = (o) => o.listener !== null || (o.onPort === null && o.leader !== null);
  /** Does the gateway run: its port answers and, for one the owner defined, it is the process this add-on started. */
  async function runs() {
    const up = await answers();
    if (!up) return { up, mine: false };
    // The shipped gateway: what listens on its port is the gateway when it runs as this user, however it was started
    // (a service of his own, a terminal). One that belongs to another user, or whose owner cannot be told, is not:
    // nothing is stopped, nothing is started over it and no key is handed to it.
    if (shipped) return (await sameUser(port())) === 'foreign' ? { up, mine: false, otherUser: true } : { up, mine: true };
    return { up, mine: isOurs(await ours()) };
  }
  const otherUserText = () => `${title} answers on port ${port()}, but that program belongs to another user of this computer (or its owner cannot be told): Hoprig leaves it alone and sends it no key.`;

  /** `version: false`: only whether it is installed and runs (the Operator's minute check starts no program for it). */
  async function status({ version: withVersion = true } = {}) {
    const found = copy();
    const bin = found?.bin ?? null;
    let version = found?.version ?? null;
    if (bin && !own && def.version && withVersion) {
      try {
        const m = /(\d+\.\d+\.\d+[\w.-]*)/.exec((await capture([bin, ...def.version], { timeout: 10_000 })).stdout || '');
        version = m ? m[1] : null;
      } catch {
        /* installed, version unknown */
      }
    }
    const { up, mine, otherUser } = await runs();
    // needsConfirm: a program of the owner's own that is not started until he confirms it again (confirmState).
    const unconfirmed = !pinned ? null : bin ? confirmState(bin, cachedSha256) : goneState();
    // byService: the copy that runs is its service's (Health → Gateways → Run as a service), not one Hoprig started.
    const byService = mine && (await serviceRunsIt());
    const stale = mine && withVersion && own ? await updatedAfterStart(found) : null;
    return {
      installed: Boolean(bin), version, running: mine, url: url(),
      // A newer version than this copy is what Install would put there: only said, never done by itself.
      ...(own && version && !atLeast(version, def.own.pin) ? { newer: true } : {}),
      ...(own && found ? { copy: found.kind } : {}),
      ...(found?.broken ? { problem: entryProblem(found.entry, title, id) || `${title}'s copy in Hoprig's own folder is damaged: install it again with: hoprig addons install ${id}` } : {}),
      ...(byService ? { byService: true } : {}),
      ...(up && !mine ? { foreign: true } : {}),
      ...(otherUser ? { note: otherUserText() } : {}),
      ...(stale ? { restart: `The copy on this computer was updated after ${title} was started: restart it to run ${stale}` } : {}),
      ...(unconfirmed ? { needsConfirm: unconfirmed } : {}),
    };
  }

  /**
   * The version of the copy when its files were changed after the running gateway of this user was started (the listener's
   * start against the copy's package.json time), else null; also null where the start cannot be read (Linux and macOS only).
   */
  async function updatedAfterStart(found) {
    try {
      const file = found && !found.broken && found.version ? packageJsonOf(found.entry || found.bin, def.npm) : null;
      const pid = file ? await pidOnPort() : null;
      if (!pid) return null;
      let started = 0;
      if (process.platform === 'linux') {
        const ticks = statStart(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
        started = ticks ? system.bootAt() + Number(ticks) * 10 : 0; // 100 ticks a second
      } else if (process.platform === 'darwin') {
        // ps names the start to the second, cut down: a copy written in the second the program started is not later than it.
        started = startOf(system.of([pid], { after: await system.refresh([pid]) }).get(pid));
        if (started) started += 1000;
      }
      return started && fs.statSync(file).mtimeMs > started ? found.version : null;
    } catch {
      return null;
    }
  }

  /** Which copy there is, from the files alone (nothing is asked of a program or of the port): { copy, version, problem } or null when there is none. */
  function copyInfo() {
    const c = copy();
    if (!c) return null;
    const problem = c.broken ? entryProblem(c.entry, title, id) || `${title}'s copy in Hoprig's own folder is damaged: install it again with: hoprig addons install ${id}` : null;
    return { copy: c.kind, version: c.version, ...(problem ? { problem } : {}) };
  }

  // What its log says when a package its install needs is missing (the build's hashed copies of a package that is not there).
  const MISSING_PART = /ERR_MODULE_NOT_FOUND|Cannot find package|Failed to load external module/;
  /** Does the end of its log say a part of its install is missing? Only a log written after the copy was (a repair clears it). */
  function missingPart() {
    try {
      const st = fs.statSync(logFile());
      const found = copy();
      const pj = found && !found.broken && found.version ? packageJsonOf(found.entry || found.bin, def.npm) : null;
      if (pj && fs.statSync(pj).mtimeMs > st.mtimeMs) return false;
      const fd = fs.openSync(logFile(), 'r');
      try {
        const len = Math.min(st.size, 16_384);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, st.size - len);
        return MISSING_PART.test(buf.toString('utf8'));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  }

  /**
   * Does it WORK, not only run: its health route says ok, its model list (asked with `auth`, the headers of the key
   * Hoprig made, when it is given) and its first page answer below 500. → { works: true }, or { works: false, why: one
   * plain line, mend: 'update' | 'restart', missing: true when the log says so } (update: the copy is older than the version Hoprig was tested with, or the
   * log says a part of its install is missing). Asked when someone looks, never by status().
   */
  async function works({ auth = {} } = {}) {
    const ask = async (p, headers = {}) => {
      try {
        return (await fetch(`http://127.0.0.1:${port()}${p}`, { redirect: 'manual', headers, signal: AbortSignal.timeout(4000) })).status;
      } catch {
        return null;
      }
    };
    const [h, m, pg] = await Promise.all([ask('/healthz'), ask('/v1/models', auth), ask('/')]);
    if (h === 200 && m !== null && m < 500 && pg !== null && pg < 500) return { works: true };
    const said = (n) => (n === null ? 'no answer' : `HTTP ${n}`);
    const missing = missingPart();
    const old = !atLeast(copy()?.version, def.own.pin);
    const mend = missing || old ? 'update' : 'restart';
    let why;
    if (h === null && m === null && pg === null) why = missing ? `A part of ${title}'s install is missing, so it does not start.` : `${title} does not answer on port ${port()}.`;
    else if (h !== 200) why = `${title} runs, but it does not say it is ready (its health check: ${said(h)}).`;
    else if (m === null || m >= 500) why = `${title} runs, but its model list does not answer (${said(m)}).`;
    else why = `${title} runs, but its pages do not answer (${said(pg)}).`;
    if (mend === 'update' && !/install is missing/.test(why)) why += missing ? ' A part of its install is missing: Update puts it back.' : ` The tested version ${def.own.pin} mends this.`;
    else if (mend === 'update') why += ` Update puts it back (version ${def.own.pin}).`;
    return { works: false, why, mend, ...(missing ? { missing: true } : {}) };
  }
  const healthy = async () => (await works()).works;

  // A program, not a package: nothing to install or update; it is there or it is not.
  async function there(onLine) {
    const ok = Boolean(program());
    onLine(ok ? `${title} is a program on this computer (${program()}): there is nothing to install.` : `${title} is not on this computer: ${def.bin} was not found.`);
    return ok ? { ok } : { ok, error: `the program ${def.bin} was not found` };
  }

  const badFlags = () => ({ ok: false, error: `the definition of ${title} names a part that is not a package name, so it is not installed` });

  const toolOptions = () => ({ ...(tools.run ? { run: tools.run } : {}), ...(tools.check ? { check: tools.check } : {}) });

  async function install({ onLine = () => {} } = {}) {
    if (!def.npm) return there(onLine);
    if (own) {
      if (!installFlags(def)) return badFlags();
      // A copy of its own is there already (a repair): installed again beside it and switched to, never over it.
      if (own.version()) {
        const u = await stagedUpdate(ctx, { target: def.own.pin, force: true, onLine });
        return u.ok ? { ok: true, version: u.version, said: u.said } : { ...u, error: String(u.error || '').replace(/press Update again/g, 'press Install again') };
      }
      const r = await own.install({ onLine, ...toolOptions() });
      if (r.ok && (await runs()).mine && copy()?.kind === 'own') onLine(`${title} is running from the copy that was there before: it uses this one from its next start.`);
      if (r.ok) return { ok: true, version: r.version, said: `${title} ${r.version} is installed.` };
      const why = r.busy ? `another install or update of ${title} is running right now. Wait a minute, then press Install again.` : updateWhy(r.output, title, def.own.pin).replace(/press Update again/g, 'press Install again');
      return { ok: false, version: r.version, ...(r.busy ? { busy: true } : {}), output: r.output || '', error: `${title} was not installed: ${why}` };
    }
    const argv = installArgv(def);
    if (!argv) return badFlags();
    const r = await stream(argv, { env: forInstalls(process.env), onLine });
    return { ok: r.ok && Boolean(program()) };
  }

  /** Is its service (Health → Gateways → Run as a service) made here, and does it run the gateway? → { plan, made, bySvc }. */
  async function serviceOf() {
    const plan = servicePlan(addon);
    const made = (plan.kind === 'systemd' || plan.kind === 'launchd') && fs.existsSync(plan.file);
    return { plan, made, bySvc: made && (await serviceRunsIt()) };
  }
  const waitUp = async (ms = 30_000) => {
    for (let t = 0; t < ms; t += 500) {
      if (await answers()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };

  /** Why an install of `pin` failed, in one sentence (npm's own words where its cause is not known). */
  const installWhy = (r, pin) => `${title} was not updated: ${r.busy ? `another install or update of ${title} is running right now. Wait a minute, then press Update again.` : updateWhy(r.output, title, pin)} Nothing was changed.`;

  // What the staged update (gatewayupdate.mjs) needs of this add-on.
  const ctx = {
    id, title, pin: def.own?.pin, own,
    copy: () => copy(), runs: () => runs(), stop: () => stop({ byUpdate: true }), start: (work) => start({ byUpdate: true, ...(work ? { work } : {}) }), port: () => port(),
    listener: () => pidOnPort(), service: () => serviceOf(), rewrite: () => rewriteService(servicePlan(addon)),
    data: () => dataFolder(), missing: () => missingPart(), healthy: () => healthy(), toolOptions: () => toolOptions(),
    why: (r, pin) => installWhy(r, pin),
  };

  /**
   * Update the own copy: to the version Hoprig was tested with (the pin), or to `target` (the owner's --version). Staged
   * (gatewayupdate.mjs): installed beside the copy that runs, then a short stop, the switch, the start and its proof,
   * and the way back when the proof fails. A stop that is refused ends it there with nothing changed.
   */
  // `room`, `snapshot`, `proofMs`, `waits`: stand-ins, a shorter proof and shorter waits of the new version's start, for
  // tests; `quiet`: the update plan's second look (gatewaystage.mjs stagedUpdate).
  async function update({ onLine = () => {}, target = null, force = false, room, snapshot, proofMs, quiet, waits } = {}) {
    if (!def.npm) return there(onLine);
    const more = { ...(room ? { room } : {}), ...(snapshot ? { snapshot } : {}), ...(proofMs ? { proofMs } : {}), ...(quiet ? { quiet } : {}), ...(waits ? { waits } : {}) };
    if (own) return installFlags(def) ? stagedUpdate(ctx, { target: target || def.own.pin, force, onLine, ...more }) : badFlags();
    const argv = installArgv(def, `${def.npm}@latest`);
    if (!argv) return badFlags();
    const was = (await runs()).mine;
    if (was) await stop();
    const r = await stream(argv, { env: forInstalls(process.env), onLine });
    if (was) await start();
    return { ok: r.ok };
  }

  /**
   * Start it in the background unless it already answers. It keeps running after this process ends. Where it
   * listens is the rule of listenRule, for every caller.
   */
  // One stop or start of this gateway at a time: in this process (a chain), and across processes (the command, a
  // session's PRERUN, the dashboard) through the record of gatewaypress.mjs, which also tells the Operator's rule that a
  // stop or start runs. The record is removed when it ends.
  // While an update holds its mark (gatewaypress.mjs; in any process, this one too), a stop or start waits for that update
  // to end (as long as its mark says it may take) instead of acting: the update starts the new version itself, and a
  // start now would run a copy of its own beside it. Only the update's own stop and start (`byUpdate`, gatewaystage.mjs through ctx) go on.
  // The wait is before the chain, so a start that waits never holds the update's own stop behind it; asked again once
  // its own record is written, for an update that began meanwhile.
  let chain = Promise.resolve();
  const updating = (kind, waited = false) => ({ ok: false, url: url(), busy: true, updating: true, error: `${title} is being updated right now${waited ? ' and the update did not end while Hoprig waited' : ''}, so it was not ${kind === 'stop' ? 'stopped' : 'started'}. Try again in a minute.` });
  async function exclusive(kind, fn, { byUpdate = false } = {}) {
    if (!byUpdate && (await waitUpdate(id, { any: true })).still) return updating(kind, true);
    const run = chain.then(async () => {
      await waitOtherPress(id);
      const mark = pressBegin(id, kind);
      let r = null;
      try {
        r = !byUpdate && updateMark(id) ? updating(kind) : await fn();
        if (kind === 'start' && r && r.ok) clearGaveUp(id);
        return r;
      } finally {
        pressEnd(id, mark, Date.now(), { changed: !(r && (r.already || r.updating)) });
      }
    });
    chain = run.catch(() => {});
    return run;
  }
  const start = (o) => exclusive('start', () => startNow(o), o);
  const stop = (o) => exclusive('stop', stopNow, o);

  /**
   * Start it through its service and wait until it answers (30 seconds; the update's start of a new version longer while
   * it works: gatewaywork.mjs). The service's file is written again first when it names another folder or an older text.
   */
  async function startByService(plan, work = null) {
    // A file of its name that Hoprig did not write (made by hand) is adopted here, or left as it is where it names another
    // data folder or port (rewriteService): the answer says which (note).
    let said = [];
    if (serviceFileCurrent(plan) === false) {
      const w = await rewriteService(plan);
      if (!w.ok) return { ok: false, url: url(), error: `${title}'s service file could not be written again: ${w.lines.at(-1)}` };
      said = w.left ? [w.left] : w.took || [];
    }
    const note = said.length ? { note: said.join(' ') } : {};
    const why = said.length ? ` ${said.join(' ')}` : ''; // a failure says it too: a file left as it is may name another port
    const from = (() => {
      try {
        return fs.statSync(logFile()).size;
      } catch {
        return 0;
      }
    })();
    const r = await serviceNow(plan, 'start');
    if (!r.ok) return { ok: false, url: url(), error: `${title}'s service did not start: ${r.error}` };
    if (work) {
      // Its process, for the signs of work: one the service ran and that ended is given up at once (a restart by the
      // service is a new process); not told (systemctl did not answer), only its files show its work.
      const pid = await servicePid(id);
      const w = await waitForPort({ answers, work, title, ended: () => pid !== null && !alive(pid), watch: workWatch({ pid: () => pid, look: () => filesLook(dataFolder(), logFile()) }) });
      if (w.ok) return { ok: true, url: url(), already: false, service: true, ...note };
      return { ok: false, url: url(), error: `${title}'s service was started, but ${title} did not answer on port ${port()}${w.words}.${why} ${saidLines(logFile(), from)}` };
    }
    if (await waitUp()) return { ok: true, url: url(), already: false, service: true, ...note };
    return { ok: false, url: url(), error: `${title}'s service was started, but ${title} did not answer on port ${port()} within 30 seconds.${why} ${saidLines(logFile(), from)}` };
  }

  async function startNow({ work = null } = {}) {
    const listen = listenRule(def, { reason: reason(), shipped });
    const now = await runs();
    if (now.mine) return { ok: true, url: url(), already: true };
    // An install or update of the own copy is working in its folder (maybe in another process): a start now would run
    // a half-replaced copy, or another one.
    if (own && own.installing()) return { ok: false, url: url(), busy: true, error: `${title} is being installed or updated right now. Try again in a minute.` };
    if (now.otherUser) return { ok: false, url: url(), error: `${otherUserText()} Start ${title} on another port (addons.${id}.port in config.json), or stop that program as its own user.` };
    if (now.up) return { ok: false, url: url(), error: `${foreignText()} Stop that program, or give ${title} another port.` };
    const found = copy();
    const bin = found?.bin;
    if (!bin) {
      const gone = pinned ? goneState() : null;
      const error = def.npm ? `${title} is not installed (hoprig addons install ${id})`
        : gone === 'gone' ? `the program ${def.bin} of ${title} is not on this computer any more (an update may have moved it), and ${def.typed} leads to another file now: if that is yours, ${confirmStep('Confirm the program')}`
        : gone === 'gone-old' ? `${title} is not on this computer: ${def.bin} was not found. If an update moved it, name the program it is now: hoprig gateways confirm ${id} --program <path>`
        : `${title} is not on this computer: ${def.bin} was not found`;
      return { ok: false, url: url(), error };
    }
    // A .cmd shim (npm on Windows) only starts through cmd.exe: only for a gateway Hoprig ships, never for one defined
    // in the configuration, which runs exactly the program and arguments its owner confirmed.
    const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    if (viaShell && !shipped) return { ok: false, url: url(), error: `the program ${bin} would need a shell to start: name the program itself (an .exe, or node with its script)` };
    const changed = pinned ? notAsConfirmed(bin) : null;
    if (changed) return { ok: false, url: url(), error: changed, code: 'gateway-not-confirmed' };
    if (pinned && process.platform !== 'win32' && !executable(bin)) return { ok: false, url: url(), error: notExecutable(bin) };
    // The own copy: a file this user cannot read, or a data folder it cannot write, is said now, not after 30 seconds.
    const unusable = found.kind === 'own' ? entryProblem(found.entry, title, id) || (found.broken ? `${title}'s copy in Hoprig's own folder is damaged: install it again with: hoprig addons install ${id}` : null) : null;
    if (unusable) return { ok: false, url: url(), error: unusable };
    const dataArg = dataArgs(found);
    const badData = dataArg.length ? dataProblem(dataArg[1], title) : null;
    if (badData) return { ok: false, url: url(), error: `${title} did not start: ${badData}` };
    // Its service is made (Health → Gateways → Run as a service): the one starter, for every gateway (one the owner
    // defined too, whose program was checked just above). Started through it, never as a second copy beside it (inside
    // the dashboard's service or a chat's scope); its file first names the folder that runs now.
    const svc = await serviceOf();
    if (svc.made) return startByService(svc.plan, work);
    const argv = found.kind === 'own' ? lineOf(found, listen.args) : [bin, ...startArgs(def, port(), [...listen.args, ...dataArg])];
    // Started by the CLI from inside an App chat's scope (scopesForChat): it would end with that chat. Then a scope of
    // its own as well, at the dashboard's score, not the chat's; one that cannot be made is said in one line below.
    const chat = await scopesForChat();
    // Started by the command inside the dashboard's own unit (the router's PRERUN): a scope of its own too, at the
    // dashboard's score (scopes.mjs fromDashboardUnit), never left in hoprig.service.
    const lower = Boolean(chat) || fromDashboardUnit();
    fs.mkdirSync(path.dirname(logFile()), { recursive: true, mode: 0o700 });
    const log = fs.openSync(logFile(), 'a', 0o600);
    fs.chmodSync(logFile(), 0o600); // also a log an older version left wider: only this user reads what a gateway prints
    const from = fs.fstatSync(log).size; // what this start adds to its output, for the answer when it fails
    // A gateway of the owner's own gets only what a server needs of the starting process's environment (forGateway):
    // a session's PRERUN runs in that session's, with other providers' keys, cloud credentials and the session's
    // marks. Its own key arrives with each request. The shipped gateway starts as it always did.
    const env = { ...(shipped ? process.env : forGateway(process.env)), ...(listen.env || {}) };
    // The shipped package's program starts with `env node`: node must be found, so the folder of Hoprig's own Node is
    // the last on PATH (after what the owner has).
    const extra = found.kind === 'own' ? null : nodeFolder();
    if (extra && !(env.PATH || '').split(path.delimiter).includes(extra)) env.PATH = [env.PATH, extra].filter(Boolean).join(path.delimiter);
    // Its definition names the line of its first password: its output goes through the filter, which keeps that line
    // out of the log and hands the first lines here, kept in memory for its page only. Else the log is as it prints.
    const marker = typeof def.firstPassword === 'string' && def.firstPassword && !viaShell ? def.firstPassword : null;
    const said = [];
    // At the dashboard's own out-of-memory score, not the one of the other programs it starts (oomscore.mjs keepOwnScore),
    // and in a scope of its own where the dashboard uses them (scopes.mjs): no session's limit or kill reaches it.
    // No shell (startPlan): on Windows an npm .cmd shim goes to cmd.exe with every argument escaped.
    const plan = inScope(marker ? { command: process.execPath, args: [FILTER, logFile(), marker, ...argv], options: {} } : startPlan(argv[0], argv.slice(1), process.platform, env), { gateway: id, env });
    // A start in a scope that cannot reach its program runs once more without it (startInScope): the log stays open till then.
    const spawnOne = (p, more) => (marker
      ? spawn(p.command, p.args, { detached: true, stdio: ['ignore', 'pipe', log, ...more], windowsHide: true, env })
      : spawn(p.command, p.args, { ...p.options, detached: true, stdio: ['ignore', log, log, ...more], windowsHide: true, env }));
    const child = await startInScope(plan, (p, more = []) => keepOwnScore(() => (lower && p.plain ? atScore(DASHBOARD_SCORE, () => spawnOne(p, more)) : spawnOne(p, more))));
    // Said once it answers (a start that fails runs nowhere), and only as far as it is true: a chat's scope that holds a
    // tmux server is not stopped when the chat ends (scopes.mjs endScopes).
    const inChat = chat && !scopesOn() ? () => console.error(chatScopeKept() ? `${title} runs inside this chat's scope: a scope of its own could not be made here. That scope also holds the terminals' tmux server, so it is kept when the chat ends, and ${title} with it; the chat's memory limit still applies to it.` : `${title} runs inside this chat's scope and ends with this chat (archived, deleted or put aside): a scope of its own could not be made here.`) : () => {};
    if (marker) {
      let rest = '';
      child.stdout.on('data', (c) => {
        const parts = (rest + c.toString('utf8')).split(/\r?\n/);
        rest = parts.pop();
        for (const l of parts) if (l.trim() && said.length < 20) said.push(l);
      });
      child.stdout.on('error', () => {});
    }
    // When this start has answered: what it said first is kept for its page, and Hoprig stops listening to it.
    const handOver = (r) => {
      if (marker) {
        firstLines.keep(said);
        child.stdout.destroy();
      }
      return r;
    };
    let failed = null; // it ended with an error before it answered: no need to wait the 30 seconds
    // A program that cannot be started (not there, not allowed): its code and reason are said at once, below.
    child.on('error', (e) => {
      failed = { code: null, signal: null, error: e };
    });
    child.on('exit', (code, signal) => {
      if (code !== 0 && !failed) failed = { code, signal };
    });
    child.unref();
    fs.closeSync(log);
    if (child.pid) {
      const after = await system.refresh([child.pid]);
      fs.writeFileSync(pidFile(), JSON.stringify({ pid: child.pid, proc: system.of([child.pid], { after }).get(child.pid) || null }), { mode: 0o600 });
    }
    const answered = async () => {
      if (child.pid) await noteListener(child.pid);
      // One the owner defined that answers but is not shown to be ours detached itself from what Hoprig started
      // (setsid, a daemon mode): it would be called another program right after and could never be stopped.
      if (!shipped && !isOurs(await ours())) {
        await endStarted(child);
        return handOver({ ok: false, url: url(), error: `${title} answered on port ${port()}, but its program detached itself from Hoprig (setsid, a daemon mode), so Hoprig could not stop it: run it in the foreground (without its daemon option) so that Hoprig can stop it. What Hoprig started of it was ended; the program now on port ${port()} is not Hoprig's and is left alone: stop it yourself.` });
      }
      // Its first lines arrive with its page's answer: a moment for what it prints right after it listens.
      if (marker) await new Promise((r) => setTimeout(r, 300));
      inChat();
      return handOver({ ok: true, url: url(), already: false });
    };
    // The update's start of a new version: waited for longer while it works on its database (gatewaywork.mjs).
    if (work) {
      const w = await waitForPort({ answers, work, title, ended: () => failed !== null || child.exitCode !== null || child.signalCode !== null, watch: workWatch({ pid: () => child.pid || null, look: () => filesLook(dataFolder(), logFile()) }) });
      if (w.ok) return answered();
      if (failed?.error) return handOver({ ok: false, url: url(), error: `${title} could not be started: ${spawnReason(failed.error, argv[0])}` });
      return handOver({ ok: false, url: url(), error: `${title} did not answer on port ${port()}${w.words}${w.why === 'ended' && Number.isInteger(failed?.code) ? ` (exit code ${failed.code})` : ''}. ${saidLines(logFile(), from)}` });
    }
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (failed && !(await answers())) return handOver({ ok: false, url: url(), error: failed.error ? `${title} could not be started: ${spawnReason(failed.error, argv[0])}` : `${title} stopped at once${failed.code !== null ? ` (exit code ${failed.code})` : ''}. ${saidLines(logFile(), from)}` });
      if (await answers()) return answered();
    }
    return handOver({ ok: false, url: url(), error: `${title} did not answer on port ${port()} within 30 seconds. ${saidLines(logFile(), from)}` });
  }

  /**
   * End what start() spawned as far as Hoprig can reach it: the process and the process group it leads (it was spawned
   * detached), while that process has not ended (after that, its pid and group id may be handed out again). Not a
   * program that left that group. The pid file goes too.
   */
  async function endStarted(child) {
    const running = () => child.pid && child.exitCode === null && child.signalCode === null;
    if (process.platform !== 'win32') {
      for (const sig of ['SIGTERM', 'SIGKILL']) {
        if (!running()) break;
        try { process.kill(-child.pid, sig); } catch { /* none left in its group */ }
        try { process.kill(child.pid, sig); } catch { /* gone */ }
        if (sig === 'SIGTERM') await new Promise((r) => setTimeout(r, 300));
      }
    }
    fs.rmSync(pidFile(), { force: true });
  }

  // The process that listens on the port, when we did not start it ourselves.
  async function pidOnPort() {
    try {
      if (process.platform === 'win32') {
        const r = await capture(['netstat', '-ano', '-p', 'TCP'], { timeout: 10_000 });
        const line = (r.stdout || '').split('\n').find((l) => /LISTENING/i.test(l) && new RegExp(`[:.]${port()}\\s`).test(l));
        return line ? Number(line.trim().split(/\s+/).pop()) || null : null;
      }
      if (which('lsof')) {
        const r = await capture(['lsof', '-ti', `TCP:${port()}`, '-sTCP:LISTEN'], { timeout: 10_000 });
        return Number((r.stdout || '').trim().split('\n')[0]) || null;
      }
      const r = await capture(['ss', '-ltnpH', `sport = :${port()}`], { timeout: 10_000 });
      const m = /pid=(\d+)/.exec(r.stdout || '');
      return m ? Number(m[1]) : null;
    } catch {
      return null;
    }
  }

  /** Write down what listens on the port, when it belongs to the process `pid` just spawned: it may outlive `pid`. */
  async function noteListener(pid) {
    const onPort = await pidOnPort();
    const rec = readPidFile();
    if (!onPort || onPort === pid || rec?.pid !== pid || (await belongsTo(onPort, pid)) !== true) return;
    const after = await system.refresh([onPort]);
    fs.writeFileSync(pidFile(), JSON.stringify({ ...rec, listener: { pid: onPort, proc: system.of([onPort], { after }).get(onPort) || null } }), { mode: 0o600 });
  }

  function readPidFile() {
    try {
      const text = fs.readFileSync(pidFile(), 'utf8').trim();
      const rec = /^\d+$/.test(text) ? { pid: Number(text) } : JSON.parse(text);
      return Number.isInteger(rec?.pid) && rec.pid > 0 ? rec : null;
    } catch {
      return null; // not started by us
    }
  }

  /**
   * The file's pid, when it is shown to be the gateway this add-on started (procid.mjs filedProcess): its identity, or
   * for a file without one, being what listens on the port (`onPort`), its ancestor or group leader (a .cmd shim, a
   * shell) or its parent. Else null: after a restart of the computer that pid may be another program's.
   */
  async function startedByUs(rec, onPort) {
    if (!rec) return null;
    // Without the process on the port nothing is related to it.
    let related = null;
    if (onPort) {
      const [below, down] = await Promise.all([belongsTo(onPort, rec.pid), parentOf(rec.pid)]);
      related = below === true || down === onPort ? true : below === false && down !== null ? false : null;
    }
    const after = (await system.refresh([rec.pid])) || 0;
    return filedProcess(pidFile(), rec, { fact: () => related, after }) === true ? rec.pid : null;
  }

  /**
   * Stop it. The shipped gateway: what listens on its port is the gateway, and the file's pid when it is shown to be
   * ours (startedByUs). One the owner defined: only the process this add-on started, the process group it leads (it
   * was spawned detached: its wrapper's children are in it) and what listens on the port when that is ours (ours()).
   * "Not running" is said only when the port refuses and no process start() spawned runs on (endNotListening); a port
   * that does not answer in time is a gateway that may run.
   */
  async function stopNow() {
    // Its service is made (the shipped gateway's own copy): stopped through it first, the one starter, so that its
    // service does not start it again (a stop is not a failure for Restart=on-failure, and launchd's job goes out).
    // What still answers after that (a copy started beside the service by an older version) is ended below as before.
    if (own) {
      const plan = servicePlan(addon);
      if ((plan.kind === 'systemd' || plan.kind === 'launchd') && fs.existsSync(plan.file)) {
        const before = await probe();
        const r = await serviceNow(plan, 'stop');
        if (!r.ok) return { ok: false, error: `${title}'s service could not be stopped: ${r.error}` };
        for (let i = 0; i < 20 && (await probe()) !== 'closed'; i++) await new Promise((res) => setTimeout(res, 250));
        if ((await probe()) === 'closed') {
          fs.rmSync(pidFile(), { force: true });
          return before === 'closed' ? { ok: true, already: true } : { ok: true };
        }
      }
    }
    const first = await probe();
    if (first === 'closed') return endNotListening();
    // Another user's program on the shipped gateway's port is left alone: no signal, whatever listens there.
    if (shipped && first === 'open' && (await sameUser(port())) === 'foreign') return { ok: true, already: true, foreign: true, note: otherUserText() };
    const rec = readPidFile();
    const was = await ours(rec);
    // Run by its service: stopped through it (Health → Gateways), never by a signal here, which its service may undo.
    if (was.service || (shipped && (await serviceRunsIt()))) {
      // TRouteAI has a page of its own with Stop under Manage; a gateway the owner defined is stopped under Health.
      return shipped
        ? { ok: false, error: `${title} runs as a service on this computer: stop it on its own page (Providers → ${title} → Manage → Stop), which stops its service`, code: 'gateway-service-own' }
        : { ok: false, error: `${title} runs as a service on this computer: stop it under Health → Gateways, which stops its service`, code: 'gateway-service' };
    }
    // The processes this stop ends are the ones it found now, each with its identity (its start time, procid.mjs): the
    // shipped gateway's listener and the process start() spawned, or for one the owner defined only what is shown to be
    // ours. Every later signal (the SIGKILL too) goes to such a pid only while it is still that process: a gateway
    // started after this stop began, also on the same port, is never one of them.
    const found = [...new Set([shipped ? was.onPort : was.listener, was.leader].filter(Boolean))].filter((p) => p !== process.pid);
    const ids = found.length ? system.of(found, { after: (await system.refresh(found)) || 0 }) : new Map();
    // The group the spawned process leads: signalled only while one of the processes found is still itself (POSIX
    // hands a group's id out again only when no process is left in it).
    const group = was.leader !== null && was.leader !== process.pid && process.platform !== 'win32' && (await groupOf(was.leader)) === was.leader ? was.leader : null;
    const still = async () => {
      if (!found.length) return [];
      const now = system.of(found, { after: (await system.refresh(found)) || 0 });
      const cur = ids.size ? null : await ours(rec);
      return found.filter((p) => {
        const same = sameProcess(ids.get(p), now.get(p));
        if (same !== null) return same;
        // No identity to compare here: only while it is still what this stop found, in the same place.
        return cur !== null && (p === (shipped ? cur.onPort : cur.listener) || p === cur.leader);
      });
    };
    const signal = async (sig) => {
      const live = await still();
      if (group !== null && live.length) try { process.kill(-group, sig); } catch { /* none left in it */ }
      for (const p of live) try { process.kill(p, sig); } catch { /* gone */ }
    };
    // One the owner defined whose port another program holds: that program gets no signal (a process this add-on
    // started that still runs, not the one on the port, is ended).
    if (!shipped && was.listener === null && (was.leader === null || was.onPort !== null)) {
      if (was.leader !== null) await signal('SIGTERM');
      return first === 'open'
        ? { ok: true, already: true, foreign: true, note: foreignText() }
        : { ok: false, error: `Port ${port()} did not answer in time, so it is not known what runs there. Try again in a moment.` };
    }
    // Stopped means ended, not only that the port refuses: the way back puts the database back right after this. What
    // this stop found that is still itself, and the group it signalled, are waited for too; the port still open after
    // STOP_PORT_MS, or one of them still there after STOP_MS: SIGKILL.
    const left = async () => (found.some(alive) ? still() : []);
    await signal('SIGTERM');
    let now = 'open';
    for (const t0 = Date.now(); Date.now() - t0 < (now === 'closed' ? STOP_MS : STOP_PORT_MS); ) {
      await new Promise((r) => setTimeout(r, 250));
      now = await probe();
      if (now === 'closed' && !groupAlive(group) && !(await left()).length) {
        fs.rmSync(pidFile(), { force: true });
        return { ok: true };
      }
    }
    await signal('SIGKILL');
    // A killed process ends, and its port closes, a moment later (its memory is freed first): looked at for two seconds.
    // Killed with its port closed is stopped: one not gone yet can do nothing more (the way back looks at its folder).
    now = await probe();
    let live = await left();
    for (let i = 0; i < 10 && (now === 'open' || live.length); i++) {
      await new Promise((r) => setTimeout(r, 200));
      [now, live] = [await probe(), await left()];
    }
    if (now === 'closed') {
      fs.rmSync(pidFile(), { force: true });
      return { ok: true };
    }
    return {
      ok: false,
      error: now === 'open'
        ? `${title} still answers on port ${port()}: the program listening there could not be stopped.`
        : `Port ${port()} did not answer in time, so it is not known whether ${title} still runs. Try again in a moment.`,
    };
  }

  /**
   * The port refuses, but what start() spawned may still run: a start that did not answer within 30 seconds goes on
   * starting (a long migration), or listens elsewhere (a wrapper whose server took a port of its own). That process and
   * the group it leads are ended, only while it is shown to be the process start() spawned (the identity in its pid
   * file: startedByUs); nothing else gets a signal. → { ok: true, already: true } when none runs, { ok: true } once it
   * ended, or { ok: false, error } when it could not be ended.
   */
  async function endNotListening() {
    const rec = readPidFile();
    const leader = rec ? await startedByUs(rec, null) : null;
    if (leader === null || leader === process.pid) return { ok: true, already: true };
    const group = process.platform !== 'win32' && (await groupOf(leader)) === leader ? leader : null;
    const same = async () => sameProcess(rec.proc, system.of([leader], { after: (await system.refresh([leader])) || 0 }).get(leader));
    const runsOn = async () => alive(leader) && (await same()) !== false;
    // Each signal only while the leader is still that process: its group's id is not handed out again before then.
    const signal = async (sig) => {
      if ((await same()) !== true) return;
      if (group !== null) try { process.kill(-group, sig); } catch { /* none left in it */ }
      try { process.kill(leader, sig); } catch { /* gone */ }
    };
    const ended = async (ms) => {
      for (const until = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 250))) {
        if (!(await runsOn()) && !groupAlive(group)) return true;
        if (Date.now() >= until) return false;
      }
    };
    await signal('SIGTERM');
    if (!(await ended(10_000))) {
      await signal('SIGKILL');
      await ended(2000);
    }
    if (await runsOn()) return { ok: false, error: `${title} does not answer on port ${port()}, but the program Hoprig started for it (process ${leader}) could not be stopped.` };
    fs.rmSync(pidFile(), { force: true });
    return { ok: true };
  }

  /**
   * Remove the own copy: it is stopped (through its service when its service runs it), its service is taken away and
   * the own folder is deleted. Its data folder and the provider profile are kept, and the answer says so; a copy that
   * npm -g made is left alone and named. A stop that is refused ends it here with nothing deleted.
   * → { ok, said } (`nothing` when there was no own copy).
   */
  async function remove({ onLine = () => {} } = {}) {
    if (!own) return { ok: false, error: `${title} has no copy of its own in Hoprig's folder to remove` };
    const kept = `Its data folder ${dataFolder()} and the provider profile ${def.profile?.name || id} were kept.`;
    const global = which(def.bin) || ownNodeProgram();
    const globalLine = global ? ` A global copy (${global}) was left alone: remove it with npm if you want it gone.` : '';
    const legacy = path.join(path.dirname(versionsDir(id)), id);
    if (![own.dir(), legacy, versionsDir(id)].some((d) => fs.existsSync(d))) {
      const said = `${title} has no copy in Hoprig's own folder: nothing was removed.${globalLine}`;
      onLine(said);
      return { ok: true, nothing: true, said };
    }
    const svc = await serviceOf();
    const now = await runs();
    if (now.mine) {
      onLine(`Stopping ${title}…`);
      const r = svc.bySvc ? await serviceNow(svc.plan, 'stop') : await stop();
      if (!r.ok) return { ok: false, error: `${title} was not removed: it could not be stopped (${r.error || 'no reason given'}). Nothing was deleted.` };
    } else if (now.otherUser) onLine(`${otherUserText()}`);
    const sp = removalPlan(id, title);
    if (sp && fs.existsSync(sp.file)) {
      onLine(`Removing the service of ${title}…`);
      await removeService(sp);
    }
    // Every version folder, the folder of the layout before them, the pointer and the locks.
    for (const d of [own.dir(), legacy, versionsDir(id), pointerFile(id), path.join(path.dirname(legacy), `.${id}.lock`), path.join(path.dirname(legacy), `.${id}-v.lock`)]) fs.rmSync(d, { recursive: true, force: true });
    fs.rmSync(pidFile(), { force: true });
    const said = `${title} was removed from Hoprig's own folder. ${kept}${globalLine}`;
    onLine(said);
    return { ok: true, said };
  }

  const words = wordsOf(def);
  const addon = {
    id,
    title,
    summary: def.summary || `${title}: a gateway on this computer that offers other AI providers through Claude's API.`,
    homepage: def.homepage || null,
    // An AI gateway with Claude's API on this port: src/gateway finds it on every computer and can share it.
    gateway: { port },
    /** Where it keeps its own data under the home of the user it runs as (gateways.mjs dataDir), or null. */
    dataDir: def.dataDir || null,
    // A program already on the computer: the page offers no Install or Update for it.
    ...(def.npm ? {} : { installable: false }),
    // The version Install and Update put into Hoprig's own folder, and the npm package it comes from (the page names both).
    ...(own ? { pin: def.own.pin, npmName: def.npm } : {}),
    defined: !shipped, // the owner defined it (gateways.mjs): it can be removed
    /** Its definition names the line of its first password: the start keeps that line out of the log, for its page once. */
    marksFirst: Boolean(def.firstPassword),
    /** What its last start printed first: given out once (take), for ten minutes at most; nothing is written. */
    firstLines,
    oldNames: (shipped && def.oldNames) || null, // the names an older page reads for it (gateways.mjs SHIPPED)
    words,
    /** Its own page as this computer reaches it, or null when it has none. */
    page,
    /** What `hoprig gateways` shows and the page's confirmation names: the exact program and arguments it runs. */
    command: () => (own ? lineOf(copy(), listenRule(def, { reason: reason(), shipped }).args) : [def.bin, ...startArgs(def, port(), listenRule(def, { reason: reason(), shipped }).args)]),
    /** How a start listens now (listenRule): its service is written with the same. */
    listen: () => listenRule(def, { reason: reason(), shipped }),
    /** On a server: true when Hoprig keeps it on this computer (its localOnly words), false when it cannot; null elsewhere. */
    keptLocal: () => (reason() ? hostArgs(def, { reason: reason() }).length > 0 : null),
    installHint: () => (def.npm ? showCommand(own ? ['npm', 'install', '--prefix', own.dir(), '--save-exact', ...ownFlags(), `${def.npm}@${def.own.pin}`] : ['npm', 'install', '-g', ...(installFlags(def) || []), def.npm]) : `${def.bin} was not found on this computer`),
    /** The line of the Install confirmation about parts that build a helper (null: none). */
    builds: buildsLine(def),
    status,
    /** { up, mine }: does its port answer, and is what answers the gateway (for one the owner defined: ours()). */
    answering: runs,
    install,
    update,
    start,
    stop,
    // Only a gateway with a copy of its own in Hoprig's folder (a shipped one) is removed here; one the owner defined is
    // removed as a definition (gateways.mjs removeDefinition).
    ...(own ? { copyInfo, ready: healthy, works, folders: () => ({ copy: own.dir(), data: dataFolder(), global: which(def.bin) || ownNodeProgram() }), remove, /** Where its output goes: the one log file Hoprig reads, also for its service. */ logPath: logFile, ownCopy: true,
      /** What the process on its port runs from and where (gatewayupdate.mjs runFacts), or null: for the doctor. */
      runFacts: async () => runFacts(await pidOnPort()),
      /** The folder the copy runs from now (the pointer's, owncopy.mjs). */
      currentFolder: () => own.dir() } : {}),
    /** The profile `addons setup` writes. The key comes from the gateway's own page and is typed by the owner. */
    profile: () => ({
      name: def.profile?.name || id,
      label: def.profile?.label || `API via ${title}`,
      env: { ANTHROPIC_BASE_URL: url() },
      // Started on demand: the first session (or the router) that needs it brings it up.
      prerun: `${quote(process.execPath)} ${quote(binFile())} addons start ${id}`,
      tokenVar: def.profile?.token || 'ANTHROPIC_AUTH_TOKEN',
      tokenHint: page() ? `Open ${page()} , sign in, create an API key and paste it here` : `${words.key} Paste it here`,
    }),
  };
  return addon;
}
