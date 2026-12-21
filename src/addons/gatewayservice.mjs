// A gateway run as a service of this computer's user, so it comes back after a restart (Health → Gateways → Run as a
// service): a systemd user unit on Linux, a launchd agent on macOS, one plain sentence elsewhere. The page shows the
// file in full and the commands first (plan); the file is written and the commands run only on the owner's press
// (make), and taken away the same way (remove). On Linux a user service starts after a restart only with lingering on,
// which needs administrator rights once: lingerOf says whether it is on.
//
// Every program here (systemctl, launchctl, loginctl, sudo) runs through `run(argv)` (capture by default), so a test
// passes its own stand-in and nothing of the real system is reached.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_NAME } from '../server/brand.mjs';
import { capture, showCommand, which } from '../setup/system.mjs';
import { replaceFile } from '../replacefile.mjs';
import { serverReason } from '../setup/server.mjs';
// A cycle (localgateway.mjs imports servicePid from here): only functions, called after both are loaded.
import { keepsLocal } from './localgateway.mjs';
import { portTwins, removeOwnDropIn, takeOver, writtenByUs } from './servicetakeover.mjs';

const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
// The service's names: a gateway's carry "gateway" (hoprig-gateway-<id>.service); an add-on of Hoprig's own that is no
// gateway (Desk, src/addons/desk.mjs: `ownService: true`) has its plain id (hoprig-desk.service, local.hoprig.desk).
export const unitName = (id, own = false) => (own ? `${APP_NAME}-${id}.service` : `${APP_NAME}-gateway-${id}.service`);
export const agentLabel = (id, own = false) => (own ? `local.${APP_NAME}.${id}` : `local.${APP_NAME}.gateway.${id}`);
const unitFile = (id, env, home, own = false) => path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user', unitName(id, own));
const agentFile = (id, home, own = false) => path.join(home, 'Library', 'LaunchAgents', `${agentLabel(id, own)}.plist`);
const ownOf = (addon) => addon.ownService === true;

/** Where its service listens: what every start of the gateway gets (localgateway.mjs listenRule), so all go one way. */
export function listenHere(addon) {
  if (typeof addon.listen === 'function') return addon.listen();
  // An add-on without words of its own: HOST where the rule keeps a gateway on this computer, as listenRule gives it.
  return keepsLocal({ reason: serverReason() }) ? { args: [], env: { HOST: '127.0.0.1' } } : { args: [], env: {} };
}

/**
 * The file a service's output goes to: the one log file Hoprig reads (the add-on's logPath), for a gateway with a copy of
 * its own in Hoprig's folder. Another gateway's output stays as it was (the journal, or nothing where it prints a first
 * password).
 */
const logOf = (addon) => (typeof addon.logPath === 'function' && !addon.marksFirst ? addon.logPath() : null);

/**
 * What taking the service of gateway `id` away needs, without its program being there: { kind, file, undo } or null where
 * a service cannot be made.
 */
export function removalPlan(id, title = id, { platform = process.platform, env = process.env, home = os.homedir(), uid = process.getuid?.(), own = false } = {}) {
  if (!ID_RE.test(id)) return null;
  if (platform === 'linux') {
    const unit = unitName(id, own);
    return { kind: 'systemd', unit, file: unitFile(id, env, home, own), undo: [['systemctl', '--user', 'disable', '--now', unit], ['systemctl', '--user', 'daemon-reload']] };
  }
  if (platform === 'darwin') {
    const label = agentLabel(id, own);
    return { kind: 'launchd', label, file: agentFile(id, home, own), undo: [['launchctl', 'bootout', `gui/${uid}/${label}`]] };
  }
  return null;
}

/**
 * The command of the unit's ExecCondition: this Node knocks on the gateway's port and ends with 1 (skip the start)
 * when something answers there, 0 when nothing does (or nothing answers within 3 seconds). Null without a port.
 */
const portOf = (addon) => {
  const p = addon.gateway ? addon.gateway.port : addon.servicePort;
  const port = Number(typeof p === 'function' ? p() : p);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
};
export function portFreeCheck(addon, node = process.execPath) {
  const port = portOf(addon);
  if (port === null) return null;
  const js = `const s=require('net').connect(${port},'127.0.0.1');s.on('connect',()=>process.exit(1));s.on('error',()=>process.exit(0));setTimeout(()=>process.exit(0),3000)`;
  return [node, '-e', js];
}

/** The gateway's program and arguments as the service runs it, or null when its program is not on this computer. */
export function programOf(addon, lookup = which) {
  const [bin, ...args] = addon.command();
  const file = path.isAbsolute(bin) ? bin : lookup(bin);
  if (!file) return null;
  return [file, ...args]; // command() holds the listen words already
}

// systemd reads "%" as a specifier and "$" as a variable in ExecStart; both doubled, quotes and backslashes escaped.
const sdQuote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;
const envLine = (k, v) => `Environment="${k}=${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * What making the service would do: { kind: 'systemd' | 'launchd', file, text, commands, undo } (commands: argv lists
 * run one after the other), or { kind: 'none', sentence } / { kind: 'missing', sentence }.
 */
export function servicePlan(addon, { platform = process.platform, env = process.env, home = os.homedir(), uid = process.getuid?.(), lookup = which } = {}) {
  if (!ID_RE.test(addon.id)) return { kind: 'none', sentence: 'That gateway cannot run as a service.' };
  const own = ownOf(addon);
  const argv = programOf(addon, lookup);
  if (!argv) return { kind: 'missing', sentence: `${addon.title} is not installed on this computer: install it first.` };
  const vars = { PATH: env.PATH || '/usr/bin:/bin', ...listenHere(addon).env };
  const logFile = logOf(addon);
  const portFree = portFreeCheck(addon);
  if (platform === 'linux') {
    const unit = unitName(addon.id, own);
    const file = unitFile(addon.id, env, home, own);
    const text = [
      own ? `# Written by ${APP_NAME} (Settings → Add-ons → ${addon.title}). Removed when it is turned off.` : `# Written by ${APP_NAME} (Health → Gateways → Run as a service). Removed there too.`,
      '[Unit]',
      own ? `Description=${addon.title} (set up by ${APP_NAME})` : `Description=${addon.title} (a gateway, set up by ${APP_NAME})`,
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      // Its start at boot (or a restart after a failure) is skipped while something answers on its port: a copy that
      // runs already is left alone, so the service never restarts every few seconds against the port it holds.
      ...(portFree ? [`ExecCondition=${portFree.map(sdQuote).join(' ')}`] : []),
      `ExecStart=${argv.map(sdQuote).join(' ')}`,
      ...Object.entries(vars).map(([k, v]) => envLine(k, v)),
      ...(logFile
        ? [`StandardOutput=append:${logFile.replace(/%/g, '%%')}`, `StandardError=append:${logFile.replace(/%/g, '%%')}`]
        // What it prints (a first password, where a gateway makes one) is not kept in the journal; its errors are.
        : ['StandardOutput=null', 'StandardError=journal']),
      'Restart=on-failure',
      'RestartSec=5',
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ].join('\n');
    return {
      kind: 'systemd', unit, file, text, logFile, port: portOf(addon),
      commands: [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', unit]],
      undo: [['systemctl', '--user', 'disable', '--now', unit], ['systemctl', '--user', 'daemon-reload']],
    };
  }
  if (platform === 'darwin') {
    const label = agentLabel(addon.id, own);
    const file = agentFile(addon.id, home, own);
    const text = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '  <dict>',
      `    <key>Label</key>\n    <string>${xml(label)}</string>`,
      '    <key>ProgramArguments</key>',
      '    <array>',
      ...argv.map((a) => `      <string>${xml(a)}</string>`),
      '    </array>',
      '    <key>EnvironmentVariables</key>',
      '    <dict>',
      ...Object.entries(vars).map(([k, v]) => `      <key>${xml(k)}</key>\n      <string>${xml(v)}</string>`),
      '    </dict>',
      ...(logFile ? [`    <key>StandardOutPath</key>\n    <string>${xml(logFile)}</string>`, `    <key>StandardErrorPath</key>\n    <string>${xml(logFile)}</string>`] : []),
      '    <key>RunAtLoad</key>\n    <true/>',
      '    <key>KeepAlive</key>\n    <dict>\n      <key>SuccessfulExit</key>\n      <false/>\n    </dict>',
      '  </dict>',
      '</plist>',
      '',
    ].join('\n');
    const domain = `gui/${uid}`;
    const target = `${domain}/${label}`;
    return { kind: 'launchd', label, domain, target, file, text, logFile, commands: [['launchctl', 'bootstrap', domain, file]], undo: [['launchctl', 'bootout', target]] };
  }
  return { kind: 'none', sentence: `On this system (${platform}) ${APP_NAME} cannot run a gateway as a service: start it from here when you need it.` };
}

/** Is the service made, and does it run? { made, active } (active: null where it cannot be told). */
export async function serviceState(plan, { run = capture } = {}) {
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') return { made: false, active: null };
  const made = fs.existsSync(plan.file);
  if (!made) return { made, active: false };
  if (plan.kind === 'systemd') return { made, active: (await run(['systemctl', '--user', 'is-active', plan.unit])).stdout.trim() === 'active' };
  return { made, active: null };
}

/**
 * The process the service of gateway `id` runs now, or null: no service made here (nothing is asked then), not running,
 * or it cannot be told. What listens on the gateway's port is the gateway when it is this process or its descendant
 * (localgateway.mjs ours): the service runs the program Hoprig wrote into its file, on the owner's press.
 */
export async function servicePid(id, { platform = process.platform, env = process.env, home = os.homedir(), uid = process.getuid?.(), run = capture, own = false } = {}) {
  if (!ID_RE.test(id)) return null;
  let r;
  let m;
  if (platform === 'linux') {
    if (!fs.existsSync(unitFile(id, env, home, own))) return null;
    r = await run(['systemctl', '--user', 'show', '--property=MainPID', '--value', unitName(id, own)]);
    m = r && r.ok ? /^(\d+)\s*$/.exec(r.stdout || '') : null;
  } else if (platform === 'darwin') {
    if (!fs.existsSync(agentFile(id, home, own))) return null;
    r = await run(['launchctl', 'print', `gui/${uid}/${agentLabel(id, own)}`]);
    m = r && r.ok ? /^\s*pid = (\d+)\s*$/m.exec(r.stdout || '') : null;
  }
  const pid = m ? Number(m[1]) : 0;
  return pid > 1 ? pid : null; // systemd says 0 for a service that does not run
}

/**
 * Start or stop a made service now (Health → Gateways → Start, Stop): through it, so it is the one copy that runs.
 * systemd: start or stop the unit (a stop is not a failure, so Restart=on-failure leaves it stopped). launchd: a job
 * killed by a signal has not exited successfully, so KeepAlive would start it again within seconds; Stop takes the
 * job out of launchd (bootout) and Start puts it back (bootstrap) and starts it (kickstart). Its file stays, so it
 * starts by itself again at the next login after a restart. → { ok } or { ok: false, error }.
 */
export async function serviceNow(plan, action, { run = capture } = {}) {
  let steps;
  if (plan.kind === 'systemd') steps = [['systemctl', '--user', action, plan.unit]];
  else if (plan.kind === 'launchd') {
    const loaded = Boolean((await run(['launchctl', 'print', plan.target]))?.ok);
    if (action === 'start') steps = [...(loaded ? [] : [['launchctl', 'bootstrap', plan.domain, plan.file]]), ['launchctl', 'kickstart', plan.target]];
    else steps = loaded ? [['launchctl', 'bootout', plan.target]] : []; // not loaded: it does not run
  } else return { ok: false, error: plan.sentence };
  for (const argv of steps) {
    const r = await run(argv);
    if (!r?.ok) return { ok: false, error: `${showCommand(argv)} did not work: ${((r && (r.stderr || r.stdout)) || 'no reason given').trim().split('\n').pop()}` };
  }
  return { ok: true };
}

/** Does the service start at boot? systemd: is-enabled says enabled; launchd: its file holds RunAtLoad (always). */
async function bootEnabled(plan, run) {
  if (plan.kind !== 'systemd') return true;
  const r = await run(['systemctl', '--user', 'is-enabled', plan.unit]);
  return (r?.stdout || '').trim() === 'enabled';
}

const readOr = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const twinsOf = (plan) => (plan.kind === 'systemd' ? portTwins(plan.file, plan.port) : []);

/**
 * Write the file and run the commands; { ok, lines } with what each command said. A second make changes nothing: a
 * file the same in effect (sameService: another PATH or Node of the process that makes it) is left as it is while its
 * service runs. A file Hoprig did not write is taken over (servicetakeover.mjs), with nothing of it lost.
 */
export async function makeService(plan, { run = capture } = {}) {
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') return { ok: false, lines: [plan.sentence] };
  const had = readOr(plan.file);
  const same = had !== null && sameService(had, plan.text);
  // Already: the same file, running, and (systemd) enabled, so it starts again after a restart. One that runs but is not
  // enabled (a unit made by hand and adopted at a start) gets its enable here; the file is not written again.
  if (same && !twinsOf(plan).length && (await serviceState(plan, { run })).active !== false && (await bootEnabled(plan, run))) return { ok: true, already: true, lines: [`${plan.file} is there already, unchanged.`] };
  fs.mkdirSync(path.dirname(plan.file), { recursive: true });
  // The log file is made here, for this user alone: the service manager would make it readable by everyone.
  if (plan.logFile) {
    fs.mkdirSync(path.dirname(plan.logFile), { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(plan.logFile, 'a', 0o600));
    fs.chmodSync(plan.logFile, 0o600);
  }
  const lines = takeOver(plan, had);
  if (!same) {
    fs.writeFileSync(plan.file, plan.text, { mode: 0o644 });
    lines.push(`Wrote ${plan.file}`);
  }
  for (const argv of plan.commands) {
    const r = await run(argv);
    lines.push(`${argv.join(' ')}: ${r.ok ? 'done' : (r.stderr || r.stdout || 'failed').trim().split('\n').pop()}`);
    if (!r.ok) return { ok: false, lines };
  }
  return { ok: true, lines };
}

/** The words of a unit text's ExecStart (quoted or plain), or []. */
function execWords(text) {
  const m = /^ExecStart=[-@:+!]*(.*)$/m.exec(String(text));
  return m ? (m[1].match(/"(?:[^"\\]|\\.)*"|\S+/g) || []).map((w) => (w.startsWith('"') ? unSd(w) : w)) : [];
}
const optOf = (words, name) => {
  for (let i = 0; i < words.length; i++) {
    if (words[i] === name) return words[i + 1] ?? null;
    if (words[i].startsWith(`${name}=`)) return words[i].slice(name.length + 1);
  }
  return null;
};

/**
 * A unit made by hand (not Hoprig's first line) whose start line names another data folder or port than this version's
 * text: taken over, the gateway would run on Hoprig's folder and port, and the owner's accounts would look gone. → the
 * sentence that says it is left as it is, or null. Only his press (Run as a service) takes such a file over.
 */
export function handMadeElsewhere(had, plan) {
  if (plan.kind !== 'systemd' || had === null || writtenByUs(had)) return null;
  const h = execWords(had);
  const w = execWords(plan.text);
  const diffs = [];
  const hd = optOf(h, '--data-dir');
  const wd = optOf(w, '--data-dir');
  if (hd !== null && (wd === null || path.resolve(hd) !== path.resolve(wd))) diffs.push(`another data folder (${hd}) than ${APP_NAME}'s (${wd ?? "the gateway's own"})`);
  const hp = optOf(h, '--port');
  const wp = optOf(w, '--port');
  if (hp !== null && wp !== null && hp !== wp) diffs.push(`another port (${hp}) than ${APP_NAME}'s (${wp})`);
  return diffs.length ? `Left ${plan.file} as it is: it was made by hand and names ${diffs.join(' and ')}. Run as a service takes it over (a copy of it is kept).` : null;
}

/**
 * Write the service's file again as `plan` says, without starting or stopping anything (the update's switch, the
 * doctor's mend of a file an older version wrote): systemd reads it again (daemon-reload); launchd reads its file at
 * the next bootstrap (serviceNow start). A file made by hand that names another data folder or port is left as it is
 * (`left`, handMadeElsewhere) unless `adopt` (his yes). → { ok, changed, lines, took, left? }.
 */
export async function rewriteService(plan, { run = capture, adopt = false } = {}) {
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') return { ok: false, changed: false, lines: [plan.sentence] };
  const had = readOr(plan.file);
  if (had === null) return { ok: false, changed: false, lines: [`${plan.file} is not there: the service is not made`] };
  const left = adopt ? null : handMadeElsewhere(had, plan);
  if (left) return { ok: true, changed: false, lines: [left], took: [], left };
  const same = sameService(had, plan.text);
  // Only the PATH or the Node of the process that looks differs (sameService): nothing is written, nothing restarted.
  if (same && !twinsOf(plan).length) return { ok: true, changed: false, lines: [`${plan.file} is as this version writes it.`] };
  // A file Hoprig did not write, or a hand-made port-free drop-in beside it: taken over first (servicetakeover.mjs).
  const took = takeOver(plan, had);
  const lines = [...took];
  if (!same) {
    const tmp = `${plan.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, plan.text, { mode: 0o644 });
    replaceFile(tmp, plan.file);
    lines.push(`Wrote ${plan.file}`);
  }
  if (plan.kind === 'systemd') {
    const r = await run(['systemctl', '--user', 'daemon-reload']);
    lines.push(`systemctl --user daemon-reload: ${r?.ok ? 'done' : ((r && (r.stderr || r.stdout)) || 'failed').trim().split('\n').pop()}`);
    if (!r?.ok) return { ok: false, changed: !same, lines, took };
  }
  // changed: the unit's own text was written (a restart runs what it says); a port-free twin taken over alone is not.
  // took: what was taken over (empty when nothing was), for the answer of the start that wrote it.
  return { ok: true, changed: !same, lines, took };
}

/** Is the service's file the one this version writes (sameService)? null where no service is made. */
export function serviceFileCurrent(plan, { runs = isProgram } = {}) {
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') return null;
  try {
    return sameService(fs.readFileSync(plan.file, 'utf8'), plan.text, { runs });
  } catch {
    return null;
  }
}

/** A file that runs: an absolute path to a file this user may execute. */
export function isProgram(file) {
  try {
    if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const PROGRAM = '<the program>';
const unSd = (word) => word.slice(1, -1).replace(/\\(.)/g, '$1').replace(/%%/g, '%').replace(/\$\$/g, '$');
const unXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const SD_EXEC = /^(Exec(?:Start|Condition)=)("(?:[^"\\]|\\.)*")(.*)$/;
const PL_WORD = /^(\s*<string>)(.*)(<\/string>)$/;
const firstArgument = (lines, i) => lines[i - 1]?.trim() === '<array>' && lines[i - 2]?.trim() === '<key>ProgramArguments</key>';

/**
 * Which programs of this version's text `want` are this process's own Node (`node`): the keys 'ExecStart' and
 * 'ExecCondition' (systemd) or 'ProgramArguments' (the plist's first string). Only those are the looker's own word; a
 * program of any other kind (the shipped gateway's global program in its old form, a program the owner defined) is compared as it is.
 */
function ownNodeWords(want, node) {
  const keys = new Set();
  const lines = String(want).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const sd = SD_EXEC.exec(lines[i]);
    if (sd && unSd(sd[2]) === node) keys.add(sd[1].slice(0, -1));
    const pl = PL_WORD.exec(lines[i]);
    if (pl && firstArgument(lines, i) && unXml(pl[2]) === node) keys.add('ProgramArguments');
  }
  return keys;
}

/**
 * A service text without what only the process that made it carries: its PATH (the Environment line, the plist's
 * key) is left out, and the program of the lines where this version runs its own Node (`keys`, ownNodeWords) is one
 * mark, where `runs` says the file there runs (no `runs`: always). Everything else stays: the header, the entry file
 * and so the folder that runs, the port, the data folder, the listen words, the other variables, the log file, and
 * any other program as it is written.
 */
function shapeOf(text, runs, keys) {
  const lines = String(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('Environment="PATH=')) continue;
    if (l.trim() === '<key>PATH</key>' && /^\s*<string>.*<\/string>$/.test(lines[i + 1] || '')) {
      i++;
      continue;
    }
    const sd = SD_EXEC.exec(l);
    if (sd && keys.has(sd[1].slice(0, -1)) && (!runs || runs(unSd(sd[2])))) {
      out.push(`${sd[1]}${PROGRAM}${sd[3]}`);
      continue;
    }
    const pl = PL_WORD.exec(l);
    if (pl && keys.has('ProgramArguments') && firstArgument(lines, i) && (!runs || runs(unXml(pl[2])))) {
      out.push(`${pl[1]}${PROGRAM}${pl[3]}`);
      continue;
    }
    out.push(l);
  }
  return out.join('\n');
}

/**
 * Does the service file's text `had` run what this version's text `want` runs? The text is made with the PATH and
 * the Node of the process that makes it (servicePlan: env.PATH, process.execPath), and a doctor in a terminal, a chat
 * and the dashboard's service each have their own: so the PATH is not compared, nor the Node of `had` where `want`
 * runs this process's Node (`node`). A Node the file names that is not there any more is a difference; any other line,
 * and any other program (the shipped gateway's global program in its old form, a program the owner defined), is compared as it is.
 */
export function sameService(had, want, { runs = isProgram, node = process.execPath } = {}) {
  if (had === want) return true;
  const keys = ownNodeWords(want, node);
  return shapeOf(had, runs, keys) === shapeOf(want, null, keys);
}

/** Stop it, run the undo commands and remove the file. */
export async function removeService(plan, { run = capture } = {}) {
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') return { ok: false, lines: [plan.sentence] };
  const lines = [];
  for (const argv of plan.undo) {
    const r = await run(argv);
    lines.push(`${argv.join(' ')}: ${r.ok ? 'done' : 'nothing to stop'}`);
  }
  fs.rmSync(plan.file, { force: true });
  if (plan.kind === 'systemd') removeOwnDropIn(plan.file);
  lines.push(`Removed ${plan.file}`);
  return { ok: true, lines };
}

/** Whether a user service here starts after a restart without a login: 'on', 'off' or null (cannot tell, not Linux). */
export async function lingerOf({ run = capture, platform = process.platform, user = os.userInfo().username } = {}) {
  if (platform !== 'linux') return null;
  const r = await run(['loginctl', 'show-user', user, '-p', 'Linger']);
  if (!r.ok) return null;
  return /Linger=yes/.test(r.stdout) ? 'on' : /Linger=no/.test(r.stdout) ? 'off' : null;
}

/** The administrator command that turns lingering on, as the page shows it. */
export const lingerCommand = (user = os.userInfo().username) => ['sudo', 'loginctl', 'enable-linger', user];
