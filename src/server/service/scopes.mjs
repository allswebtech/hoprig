// Linux with a systemd user manager, dashboard run as Hoprig's own unit: what the dashboard starts that may grow large
// runs in a scope of its own (a transient unit of the user manager; `systemd-run --scope` makes it and then becomes
// the program, with the same pid, pipes, folder and environment), so that one session that eats memory cannot take
// the dashboard, the gateway or the other sessions with it.
//
//   the gateway   hoprig-gateway-<id>-<tag>.scope, beside the dashboard (app.slice): a limit or a kill among the
//                 sessions never touches it, and a restart of the dashboard's unit leaves it running as before (its
//                 pid file and port find it again), no longer as a "left-over process" of that unit. Started by the
//                 CLI from inside a chat's scope, the same (scopesForChat), at the dashboard's score.
//   each App chat hoprig-chat-<chat id>-<tag>.scope (one per start of its coding tool) in hoprig-chats.slice: the
//                 coding tool and everything it starts (dev servers, browsers, builds). A kill is said in that chat
//                 (memwatch.mjs reads the scope in the kernel's line). When the chat ends (archive, delete, a chat
//                 put aside for a new one) its scopes are stopped: what it left running ends with it.
//
// The limits (memoryLimits): a room of a quarter of the memory, at least 1 GiB and at most 4 GiB, is kept for the
// dashboard, the gateway and the system (measured on a 16 GB computer: gateway up to 2.1 GB, dashboard and its helper
// 0.7 GB). All chats together may use the rest (hoprig-chats.slice MemoryMax), slowed from 90 % of it (MemoryHigh);
// one chat alone the same at most, slowed from 75 % of it, so that it slows before it fills the room of the others.
// A kill comes only at MemoryMax: on 16 GB that is 11.9 GB for a chat, where the largest program measured was a dev
// server of 3.2 GB. Below 2 GiB of memory nothing is limited (the room would be smaller than one coding tool).
//
// OOMPolicy=continue on a chat's scope: the kernel ending a browser of a chat does not stop the chat's coding tool.
// Asked once at the dashboard's start (probeScopes): systemd-run missing, refused, an option it does not know (older
// systemd), or a dashboard not started as the unit: every start stays as it was, and nothing is said.
//
// A safety feature is never the reason a start fails (startInScope). Inside the scope a small gate runs first: it says
// it is there on fd 3 and execs the program only after Hoprig answered "go" on fd 4. So a wrapped start whose gate
// never spoke has not run the program: systemd-run ended first (the user manager or its bus gone or restarting), or it
// did not get there within START_MS (a slow manager under memory pressure; it is ended then, and the gate never gets
// its "go"). Then scopes are put off (one line in the log), the same start runs once more as it would without scopes,
// and so do the next starts, until a probe REPROBE_MS later says yes again. Once the gate spoke, every end is the
// program's own, as before.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { which } from '../../setup/system.mjs';
import { CHILD_SCORE_VAR } from './oomscore.mjs';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
export const SLICE = 'hoprig-chats.slice';
const CHAT = 'hoprig-chat-';
const GATEWAY = 'hoprig-gateway-';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STOP_S = 10; // a stop: SIGTERM, then SIGKILL after this
const START_MS = 5000; // how long a wrapped start may take to reach its program (measured: about 50 ms)
const REPROBE_MS = 10 * 60_000; // after a start that could not use its scope: the next probe
// The gate (scopegate.sh): a file of the package that /bin/sh runs with the program and its words as its arguments.
export const GATE_FILE = fileURLToPath(new URL('./scopegate.sh', import.meta.url));

const mib = (n) => Math.floor(n / MiB) * MiB;

/** The limits for a computer of `total` bytes: { keep, chat: { high, max }, all: { high, max } } (bytes), or null. */
export function memoryLimits(total) {
  if (!Number.isFinite(total) || total < 2 * GiB) return null;
  const keep = Math.min(4 * GiB, Math.max(GiB, total / 4));
  const max = mib(total - keep);
  return { keep: mib(keep), chat: { high: mib(max * 0.75), max }, all: { high: mib(max * 0.9), max } };
}

let state = null; // { bin, flags, limits, base } while scopes are used
let asked = null; // the options of the last probe, for the probe after a start that could not use its scope
let again = null; // the timer of that probe
let chatSeen = null; // a probe from inside an App chat's scope (fromChat): that chat's id
let unitSeen = false; // a probe of the command (fromChat) from inside the dashboard's own unit (the router's PRERUN)

const runQuiet = (cmd, args, { env, timeout = 3000 } = {}) => new Promise((resolve) => {
  execFile(cmd, args, { env, timeout, encoding: 'utf8', windowsHide: true }, (err, stdout) => resolve({ ok: !err, stdout: String(stdout || '') }));
});
const readOrNull = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/** The dashboard's own cgroup, when it is Hoprig's unit of a user manager: { base (…/user@<uid>.service) } or null. */
export function unitCgroup(text) {
  const line = String(text || '').split('\n').find((l) => l.startsWith('0::'));
  const m = line && /^0::(\/.*\/user@\d+\.service)\/(?:.*\/)?hoprig\.service$/.exec(line.trim());
  return m ? { base: m[1] } : null;
}

/** This process's cgroup when it is an App chat's scope of a user manager: { base, chat (its id) } or null. */
export function chatCgroup(text) {
  const line = String(String(text || '').split('\n').find((l) => l.startsWith('0::')) || '').trim();
  const m = /^0::(\/.*\/user@\d+\.service)\//.exec(line);
  const chat = m && chatOfCgroup(line);
  return chat ? { base: m[1], chat } : null;
}

const chatProps = (l) => ['-p', `MemoryHigh=${l.chat.high}`, '-p', `MemoryMax=${l.chat.max}`, '-p', 'OOMPolicy=continue', '-p', `TimeoutStopSec=${STOP_S}`];
const head = (s, unit) => [`--user`, '--scope', '--quiet', '--collect', ...s.flags, `--unit=${unit}`];

/**
 * Ask once whether scopes can be used here, and use them from now on when they can. `run`, `readFile`, `readDir`,
 * `find(cmd, env)`, `exists(file)`, `log(line)`, `startMs`, `reprobeMs`: stand-ins in tests. → true when they are used.
 */
export async function probeScopes(opts = {}) {
  const { platform = process.platform, env = process.env, total = os.totalmem(), run = runQuiet, readFile = readOrNull, readDir = (d) => fs.readdirSync(d), find = (c, e = env) => which(c, e), exists = (f) => fs.existsSync(f), log = (l) => console.error(l), startMs = START_MS, reprobeMs = REPROBE_MS, fromChat = false } = opts;
  state = null;
  asked = opts;
  chatSeen = null;
  unitSeen = false;
  clearTimeout(again);
  // The score's name is in the environment of the dashboard's unit and of everything it starts (a chat too).
  if (platform !== 'linux' || !env[CHILD_SCORE_VAR]) return false;
  const text = readFile('/proc/self/cgroup');
  // The command started inside the dashboard's own unit (a session's PRERUN that the router runs, a command of Tia's)
  // counts as one inside a chat: a gateway it starts plainly would stay in hoprig.service at the score of the programs
  // the dashboard starts (on 10 Dec a copy started that way ran there while an update had stopped it).
  const inChat = fromChat ? chatCgroup(text) : null;
  const own = fromChat ? inChat || unitCgroup(text) : unitCgroup(text);
  if (inChat) chatSeen = inChat.chat;
  else if (fromChat && own) unitSeen = true;
  const limits = memoryLimits(total);
  // The gate is a file of the package: without it (a copy of the package that is not whole) nothing is wrapped.
  const bin = own && limits && fs.existsSync(GATE_FILE) ? find('systemd-run') : null;
  if (!bin) return false;
  // All chats together (the dashboard's own probe sets it). Refused: each chat's own limit still holds.
  const ctl = find('systemctl');
  if (ctl && !fromChat) await run(ctl, ['--user', 'set-property', '--runtime', SLICE, `MemoryHigh=${limits.all.high}`, `MemoryMax=${limits.all.max}`], { env }).catch(() => null);
  // systemd 254 and later put the environment's $NAME into the command's words unless told not to; one that does not
  // know the option does not do it either. The probe's word must come back as it was, from inside its own scope.
  for (const flags of [['--expand-environment=no'], []]) {
    const unit = `hoprig-probe-${process.pid}-${Date.now().toString(36)}`;
    const args = [...head({ flags }, unit), `--slice=${SLICE}`, ...chatProps(limits), '--', '/bin/sh', '-c', 'printf "%s\\n" "$1"; cat /proc/self/cgroup', 'sh', '$HOPRIG_PROBE'];
    const r = await run(bin, args, { env: { ...env, HOPRIG_PROBE: 'expanded' } }).catch(() => null);
    if (r && r.ok && r.stdout.split('\n')[0] === '$HOPRIG_PROBE' && r.stdout.includes(`/${unit}.scope`)) {
      state = { bin, flags, limits, base: own.base, ctl, run, readFile, readDir, find, exists, log, startMs, reprobeMs };
      return true;
    }
  }
  return false;
}

/** The command runs inside the dashboard's own unit (not the dashboard itself): its gateway start gets a scope of its own. */
export const fromDashboardUnit = () => Boolean(asked && asked.fromChat && unitSeen);

/** Scopes are used now (probeScopes said yes). */
export const scopesOn = () => !!state;
/** Tests: back to no scopes. */
export const resetScopes = () => {
  state = null;
  asked = null;
  chatSeen = null;
  unitSeen = false;
  clearTimeout(again);
};

/**
 * Before a start of the gateway outside the dashboard (the CLI): a process inside an App chat's scope (the chat's
 * coding tool ran `hoprig addons update` for it) would leave the gateway there, under that chat's limits and ended
 * with it, which cuts every session that uses it. Only Hoprig's own chat scope counts: it is the one Hoprig itself ends
 * (endScopes) and limits; any other (a terminal's session, a service of the owner's) is where the owner chose to run it,
 * as before. Asked once per process, by probeScopes as the dashboard does, its words of a later fallback kept quiet (the
 * start says one line itself). → the chat's id (inScope then makes the gateway's scope when systemd-run can), or null:
 * not inside a chat, or the dashboard's own probe holds in this process.
 */
export async function scopesForChat(opts = {}) {
  if (!asked) await probeScopes({ log: () => {}, ...opts, fromChat: true });
  return asked && asked.fromChat ? chatSeen : null;
}

/**
 * Does the App chat's scope this process runs in also hold a tmux server (the terminals of every session, started from
 * that chat)? endScopes leaves such a scope running when the chat ends, so what runs in it is not ended with the chat.
 * `readFile`, `readDir`: stand-ins in tests. False outside a chat's scope or where it cannot be read.
 */
export function chatScopeKept({ readFile = asked?.readFile || readOrNull } = {}) {
  const line = String(String(readFile('/proc/self/cgroup') || '').split('\n').find((l) => l.startsWith('0::')) || '').trim();
  if (!chatOfCgroup(line)) return false;
  const pids = String(readFile(`/sys/fs/cgroup${line.slice(3)}/cgroup.procs`) || '').split('\n').filter(Boolean);
  return pids.some((pid) => /^tmux: server/.test(String(readFile(`/proc/${pid}/comm`) || '')));
}

/** A wrapped start could not reach its program: no scopes from now on, said once, and a probe again later. */
function scopesFailed(why) {
  const s = state;
  if (!s) return; // another start said it already
  state = null;
  s.log(`scopes: ${why}; this start and the next ones run without a scope until systemd answers again`);
  const opts = asked;
  const later = () => {
    again = setTimeout(() => {
      if (state || asked !== opts) return;
      probeScopes(opts).then((ok) => (ok ? s.log('scopes: systemd answers again; the next starts use scopes') : later()), later);
    }, s.reprobeMs);
    again.unref?.();
  };
  later();
}

let seq = 0;
const tag = () => `${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}`;
const word = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);

/**
 * `plan` ({ command, args, options }) started in a scope of its own: `chat` (a chat's id) in the chats' slice with
 * the chat limits, `gateway` (its id) beside the dashboard; `env`: the start's own. Unchanged when scopes are not used.
 */
export function inScope(plan, { chat = null, gateway = null, env = process.env } = {}) {
  if (!state || !(UUID.test(String(chat)) || (!chat && gateway))) return plan;
  // A program that is not there fails as it always did (ENOENT, its own words), not as a scope that could not run it.
  if (String(plan.command).includes('/') ? !state.exists(plan.command) : !state.find(plan.command, env)) return plan;
  const unit = chat ? `${CHAT}${chat}-${tag()}` : `${GATEWAY}${word(gateway)}-${tag()}`;
  const more = chat ? [`--slice=${SLICE}`, ...chatProps(state.limits)] : ['-p', `TimeoutStopSec=${STOP_S}`];
  return { command: state.bin, args: [...head(state, unit), ...more, '--', '/bin/sh', GATE_FILE, plan.command, ...plan.args], options: plan.options || {}, plain: plan };
}

/**
 * Start `plan` (inScope's) with `spawnIt(plan, more)` (`more`: stdio entries to add after the first three). → a promise
 * of the child that runs the program. A plan without a scope starts at once, as it always did. A wrapped one gets its
 * "go" once its gate spoke; when systemd-run ends first, or the gate is not there within the time limit (systemd-run is
 * killed then, the program never ran), scopes are put off and `plan.plain` starts instead, once.
 */
export function startInScope(plan, spawnIt) {
  if (!plan.plain) return Promise.resolve(spawnIt(plan));
  const ms = state ? state.startMs : START_MS;
  return new Promise((resolve, reject) => {
    const child = spawnIt(plan, ['pipe', 'pipe']);
    const [mark, go] = [child.stdio[3], child.stdio[4]];
    for (const s of [mark, go]) s.on('error', () => {});
    let said = '';
    const hear = (d) => {
      said = (said + d).slice(-300);
    };
    child.stderr?.on('data', hear); // only systemd-run's words: the program has not run yet
    let done = false;
    const settle = () => {
      done = true;
      clearTimeout(timer);
      child.stderr?.removeListener('data', hear);
      mark.destroy();
    };
    const fallBack = (why) => {
      if (done) return;
      settle();
      go.destroy(); // no "go" ever: the gate ends without running the program
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
      for (const s of [child.stdin, child.stdout, child.stderr]) s?.destroy();
      const words = String(said).trim().split('\n').pop();
      scopesFailed(`${why}${words ? ` (${words.slice(0, 200)})` : ''}`);
      // Outside the executor here (an 'exit', an 'error' or the timer): a spawn that throws (ENOMEM and the like) rejects.
      try {
        resolve(spawnIt(plan.plain));
      } catch (e) {
        reject(e);
      }
    };
    mark.on('data', () => {
      if (done) return;
      settle();
      go.write('go\n', () => go.destroy());
      resolve(child);
    });
    child.on('error', (e) => fallBack(`systemd-run could not be started: ${e.code || e.message}`));
    child.on('exit', (code, signal) => fallBack(`systemd-run ended (${code ?? signal}) before the program started`));
    const timer = setTimeout(() => fallBack(`systemd-run did not start the program within ${ms / 1000} s`), ms);
    timer.unref?.();
  });
}

/** The chat id of a kernel line's cgroup (…/hoprig-chat-<id>-<tag>.scope), or null. */
export function chatOfCgroup(p) {
  const m = /\/hoprig-chat-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[0-9a-z]+\.scope$/.exec(String(p || ''));
  return m ? m[1] : null;
}

/**
 * Chat `id` ended: stop its scopes, so what its coding tool left running (a server, a tail) ends too. A scope that
 * holds a tmux server is left alone: the terminals and previews of every session may be served by it. → the units stopped.
 */
export async function endScopes(id) {
  if (!state || !UUID.test(String(id))) return [];
  const dir = `/sys/fs/cgroup${state.base}/hoprig.slice/${SLICE}`;
  let names = [];
  try {
    names = state.readDir(dir).filter((n) => n.startsWith(`${CHAT}${id}-`) && n.endsWith('.scope'));
  } catch {
    return [];
  }
  const units = names.filter((n) => !String(state.readFile(`${dir}/${n}/cgroup.procs`) || '').split('\n').filter(Boolean)
    .some((pid) => /^tmux: server/.test(String(state.readFile(`/proc/${pid}/comm`) || ''))));
  if (units.length && state.ctl) await state.run(state.ctl, ['--user', 'stop', '--no-block', ...units], { env: process.env }).catch(() => null);
  return units;
}
