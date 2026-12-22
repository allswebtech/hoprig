// Everything this dashboard runs over SSH: the arguments, and the remote commands for pairing, installing and
// revoking. Always BatchMode: a dashboard has nobody to type a password or accept a host key, so those fail with
// a clear message instead of hanging.
//
// A trap on many machines: node (and with it hoprig) is on PATH only in a login + interactive shell, for
// example when nvm is loaded from ~/.bashrc, which returns early for non-interactive shells. So every remote
// hoprig command is tried plainly first, then through the user's own shell as `$SHELL -lic '...'`.
import { INSTALL_SCRIPT_URL, hostName } from '../paths.mjs';
import { loadConfig } from '../config.mjs';
import { label as cleanLabel } from './names.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3'];

/** ssh arguments for the tunnel: local 127.0.0.1:localPort -> remoteHost:remotePort as seen from the target. */
export function tunnelArgs({ target, localPort, remoteHost, remotePort, extra = [], reverse = null }) {
  const rh = remoteHost.includes(':') ? `[${remoteHost}]` : remoteHost;
  // `reverse`: the hub-provider relay's port on this computer (src/hubprov): ONE more forward on the same ssh, a port that
  // sshd picks on the other computer's loopback (port 0; it prints "Allocated port N"), leading back to that relay.
  const back = Number.isInteger(reverse) && reverse > 0 && reverse < 65536 ? ['-R', `127.0.0.1:0:127.0.0.1:${reverse}`] : [];
  return [...SSH_OPTS, ...extra, '-o', 'ExitOnForwardFailure=yes', '-N', '-L', `127.0.0.1:${localPort}:${rh}:${remotePort}`, ...back, '--', target];
}

/**
 * ssh arguments for a reverse tunnel (`hoprig join`): port `hubPort` on the hub's 127.0.0.1 leads back to this
 * computer's dashboard at localHost:localPort. The hub's sshd binds it to its loopback only while GatewayPorts is
 * "no", sshd's default (join.mjs checks it). ExitOnForwardFailure: a port the hub cannot give means a failed try.
 */
export function reverseArgs({ target, hubPort, localHost = '127.0.0.1', localPort }) {
  const lh = localHost.includes(':') ? `[${localHost}]` : localHost;
  return [...SSH_OPTS, '-o', 'ExitOnForwardFailure=yes', '-N', '-R', `127.0.0.1:${hubPort}:${lh}:${localPort}`, '--', target];
}

/**
 * ssh arguments to run one command on the target. `--` ends ssh's options; the target never starts with "-". `extra`:
 * the options of a computer added with a kept key (hostkeys.mjs keyedOptions), else none.
 */
export const commandArgs = (target, command, extra = []) => [...SSH_OPTS, ...extra, '-T', '--', target, command];

/** Single-quote for a POSIX shell (and fish). Only used on values that were validated already. */
export const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The ways to run `hoprig <args>` there, in order: plain, then the user's login + interactive shell. */
export function remoteVariants(args) {
  const cmd = ['hoprig', ...args].map((a) => (/^[A-Za-z0-9._@=:/-]+$/.test(a) ? a : shq(a))).join(' ');
  return [cmd, `$SHELL -lic ${shq(cmd)}`];
}

/**
 * Run ssh. Resolves { code, stdout, stderr, timedOut }; never rejects for a failing command. `onLine` gets output
 * lines as they come (stdout and stderr both). `input` is a file whose contents become the remote stdin; `stdin` a
 * text that does (how a token travels: never on a command line, where `ps` would show it).
 */
export function runSsh(args, { sshBin = 'ssh', spawnImpl = spawn, timeoutMs = 30_000, onLine, input, stdin, env = process.env } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawnImpl(sshBin, args, { stdio: [input || stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'], env, windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, stdout: '', stderr: e.message, timedOut: false });
    }
    // Split into lines per stream; \r too, so progress bars show as they move.
    const splitter = () => {
      let rest = '';
      return (chunk) => {
        rest += chunk.toString('utf8');
        const parts = rest.split(/\r?\n|\r/);
        rest = parts.pop();
        for (const l of parts) onLine(l);
      };
    };
    child.stdout.on('data', (c) => {
      stdout = (stdout + c.toString('utf8')).slice(-256 * 1024);
    });
    child.stderr.on('data', (c) => {
      stderr = (stderr + c.toString('utf8')).slice(-64 * 1024);
    });
    if (onLine) {
      child.stdout.on('data', splitter());
      child.stderr.on('data', splitter());
    }
    if (stdin !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    } else if (input) {
      const src = fs.createReadStream(input);
      src.on('error', () => child.stdin.end());
      child.stdin.on('error', () => {});
      src.pipe(child.stdin);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2000).unref();
    }, timeoutMs);
    child.on('error', (e) => {
      stderr += `\n${e.message}`;
    });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, timedOut });
    };
    child.on('close', finish);
    // After a timeout, do not wait for the pipes: something ssh started may still hold them open.
    child.on('exit', (code) => timedOut && finish(code));
  });
}

/** Why ssh itself failed (exit 255), in words the user can act on. */
export function sshFailure(target, stderr) {
  const s = String(stderr || '');
  if (/Permission denied/i.test(s)) return { code: 'ssh-auth', message: `SSH could not log in to ${target} without a password. Set up a key once: ssh-copy-id ${target}` };
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(s)) {
    return { code: 'ssh-hostkey-changed', message: `${target} shows another host key than the one kept for it. Nothing is sent to it until you compare the two prints and choose.` };
  }
  if (/Host key verification failed/i.test(s)) {
    return { code: 'ssh-hostkey', message: `${target}'s host key is not known yet (or changed). Connect once by hand to check and accept it: ssh ${target}` };
  }
  if (/remote port forwarding failed|administratively prohibited/i.test(s)) {
    return { code: 'ssh-forward', message: `${target} did not open the port for this computer (${lastLine(s)}). Its sshd must allow forwarding (AllowTcpForwarding yes, the default).` };
  }
  if (/Could not resolve hostname/i.test(s)) return { code: 'ssh-resolve', message: `No computer called "${target}" was found. Check the name, or add it to ~/.ssh/config.` };
  if (/Connection refused|timed out|No route to host|Network is unreachable|Connection closed/i.test(s)) {
    return { code: 'ssh-unreachable', message: `${target} cannot be reached by SSH (${lastLine(s)}).` };
  }
  return { code: 'ssh-failed', message: `SSH to ${target} failed: ${lastLine(s) || 'no reason given'}` };
}

const lastLine = (s) => String(s).trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 300) || '';

const notFound = (r) => r.code === 127 || /command not found|: not found|No such file or directory|Unknown command: hoprig/i.test(r.stderr);
const tooOld = (r) => /is neither a command nor a profile/.test(r.stdout + r.stderr);

/** The last stdout line that is a JSON object with hoprig === kind. Login shells may print other lines. */
export function findJson(stdout, kind) {
  const lines = String(stdout).split(/\r?\n/).reverse();
  for (const l of lines) {
    const t = l.trim();
    if (!t.startsWith('{')) continue;
    try {
      const o = JSON.parse(t);
      if (o && o.hoprig === kind) return o;
    } catch {
      /* not it */
    }
  }
  return null;
}

/**
 * Run `hoprig <args>` on the target, plain first and then through the login shell. Resolves
 *   { ok: true, result, variant }                   the command ran (exit 0)
 *   { ok: false, code, message, tried }             ssh-*, not-installed, too-old, failed, timeout
 */
export async function runHoprig(target, args, opts = {}) {
  const tried = [];
  for (const cmd of remoteVariants(args)) {
    const r = await runSsh(commandArgs(target, cmd, opts.sshExtra), opts);
    tried.push(cmd);
    if (r.timedOut) return { ok: false, code: 'timeout', message: `${target} did not answer in time.`, tried };
    if (r.code === 255) return { ok: false, ...sshFailure(target, r.stderr), tried };
    if (r.code === 0) return { ok: true, result: r, variant: cmd };
    if (tooOld(r)) return { ok: false, code: 'too-old', message: `The Hoprig on ${target} is too old for this. Update it there: hoprig update`, tried };
    if (notFound(r)) continue;
    return { ok: false, code: 'failed', message: `Hoprig on ${target} failed: ${lastLine(r.stderr) || lastLine(r.stdout) || `exit ${r.code}`}`, tried };
  }
  return { ok: false, code: 'not-installed', message: `${target} has no Hoprig (or the hoprig command is not on its PATH).`, tried };
}

/** Pair over SSH: `hoprig pair --json --name <hub>` there. Resolves { ok, info } or the failure. */
export async function pairOverSsh(target, hubName, opts = {}) {
  // --hub: the token is a hub's (the owner adds that computer here), so its Workspace page may drop through it. A
  // Hoprig there from before --hub refuses the word, and is asked again without it.
  let r = await runHoprig(target, ['pair', '--json', '--name', hubName, '--hub'], opts);
  if (!r.ok && r.code === 'failed' && /unknown option --hub/.test(r.message)) r = await runHoprig(target, ['pair', '--json', '--name', hubName], opts);
  if (!r.ok) return r;
  const info = findJson(r.result.stdout, 'pair');
  if (!info || typeof info.token !== 'string' || !Number.isInteger(info.port)) {
    return { ok: false, code: 'failed', message: `Hoprig on ${target} gave an answer this dashboard does not understand. Update both to the same version.` };
  }
  return { ok: true, info };
}

/**
 * Best effort, when a machine is removed: revoke this dashboard's token there. Over SSH there is no terminal to say yes
 * in, and removing the computer here was the owner's yes, so --yes goes with it; a Hoprig there from before --yes
 * refuses that word, and is asked again without it.
 */
export async function revokeOverSsh(target, tokenId, opts = {}) {
  if (!/^[0-9a-f]{12}$/.test(String(tokenId))) return { ok: false, code: 'failed', message: 'no token id' };
  const o = { timeoutMs: 20_000, ...opts };
  const r = await runHoprig(target, ['tokens', 'revoke', tokenId, '--yes'], o);
  if (r.ok || r.code !== 'failed' || !/unknown option --yes/.test(r.message)) return r;
  return runHoprig(target, ['tokens', 'revoke', tokenId], o);
}

/** Bring the hub mark of this dashboard's token up to date there: the token goes on the remote input, never on a command line. */
export const markHubOverSsh = (target, token, opts = {}) => runHoprig(target, ['tokens', 'mark-main'], { timeoutMs: 20_000, ...opts, stdin: `${token}\n` });

/** The two lines bash prints when it is started with -i but without a terminal (the installer's login shell). */
export const JOB_CONTROL_RE = /^(?:-?[a-z]*sh: )?(?:cannot set terminal process group \(-?\d+\): Inappropriate ioctl for device|no job control in this shell)\s*$/;

/** https URL without characters a shell would act on inside double quotes. */
const SAFE_URL_RE = /^https:\/\/[A-Za-z0-9._~:/?#%+=&@-]+$/;
// The shell that runs the line acts on ? # and & (a query's & would start curl in the background with half the
// address, and sh would get nothing): such an address goes in single quotes (SAFE_URL_RE lets no quote through).
const urlArg = (u) => (/^[A-Za-z0-9._~:/%+=@-]+$/.test(u) ? u : `'${u}'`);

/**
 * Where the installer comes from: an https URL (fetched there with curl) or a file on this computer (sent over
 * the SSH connection). Returns { kind: 'url' | 'file', value } or null when none is usable.
 */
export function installSource(v) {
  if (typeof v !== 'string' || !v) return null;
  if (SAFE_URL_RE.test(v)) return { kind: 'url', value: v };
  if (v.startsWith('/') && fs.existsSync(v)) return { kind: 'file', value: v };
  return null;
}

/** The one line to install hoprig by hand on that computer (a command only: the page offers to copy it). */
export const installHint = (src) =>
  `curl -fsSL ${urlArg(src && src.kind === 'url' ? src.value : INSTALL_SCRIPT_URL)} | sh`;

/**
 * Run the installer there, through the user's login shell so it sees their usual PATH (an nvm Node included).
 * `--yes` because there is no terminal to answer questions in. Output lines go to onLine as they come.
 */
/**
 * A name for HOPRIG_FROM_MAIN as it may go into the login line: single-quoted inside its double quotes, so letters,
 * digits, spaces and . _ @ ( ) , + - only (no quote, $, backquote, backslash or !), at most 64. Else null.
 */
export function plainMainName(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^[\p{L}\p{N} ._@(),+-]{1,64}$/u.test(s) ? s : null;
}

/** This computer's name as the Computers list shows it (server.machineLabel, else its host name), when plain. */
export function mainName() {
  let l = null;
  try {
    l = cleanLabel(loadConfig().server.machineLabel);
  } catch {
    /* unreadable config: the host name */
  }
  return plainMainName(l) || plainMainName(hostName().split('.')[0]);
}

/**
 * The installer's line inside the login shell. `name`: this main computer, handed to the set-up there in
 * HOPRIG_FROM_MAIN so its closing words say this computer shows it now (src/setup/setup.mjs fromMainName); a variable,
 * not an option, so a set-up of before ignores it. Left out when it is not a plain name.
 */
export function installLine(src, flags, name) {
  const n = plainMainName(name);
  const sh = `${n ? `HOPRIG_FROM_MAIN='${n}' ` : ''}sh -s -- ${flags}`;
  return src.kind === 'url' ? `curl -fsSL --proto =https ${urlArg(src.value)} | ${sh}` : sh;
}

export function installOverSsh(target, src, { onLine, timeoutMs = 20 * 60_000, stayRoot = false, workUser = false, fromMain, ...opts } = {}) {
  // --stay-root: the owner typed the sentence that keeps Hoprig on root there. `workUser`: he confirmed that a root
  // login makes the work user there (install.sh's --yes as root). Otherwise --no-work-user: as root nothing is made.
  // workUser may name the user and say no administrator rights ({ name, noAdmin }); the name is checked here, it goes
  // into a shell line.
  const w = workUser && typeof workUser === 'object' ? workUser : {};
  if (w.name !== undefined && !/^[a-z_][a-z0-9_-]{0,31}$/.test(String(w.name))) throw new Error(`"${w.name}" is not a user name`);
  const more = `${w.name ? ` --user ${w.name}` : ''}${w.noAdmin === true ? ' --no-admin' : ''}`;
  const flags = stayRoot ? '--yes --stay-root' : workUser ? `--yes${more}` : '--yes --no-work-user';
  // fromMain: this computer's name unless the caller names another (null: none).
  const inner = installLine(src, flags, fromMain === undefined ? mainName() : fromMain);
  // bash started as a login shell without a terminal says so in two lines that mean nothing to a person: left out.
  const said = onLine ? (l) => !JOB_CONTROL_RE.test(l) && onLine(l) : undefined;
  return runSsh(commandArgs(target, `$SHELL -lic "${inner}"`, opts.sshExtra), { ...opts, onLine: said, timeoutMs, input: src.kind === 'file' ? src.value : undefined });
}

/**
 * The user id of the SSH login there (`id -u`, run plainly: no login shell), or null when it cannot be told (no
 * answer, not a number). Changes nothing there.
 */
export async function remoteUid(target, opts = {}) {
  const r = await runSsh(commandArgs(target, 'id -u', opts.sshExtra), { ...opts, timeoutMs: opts.timeoutMs || 20_000 });
  const v = r.code === 0 ? r.stdout.trim() : '';
  return /^\d+$/.test(v) ? Number(v) : null;
}
