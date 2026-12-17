// Doctor's line about a gateway on a server that listens wider than this computer. A gateway Hoprig starts on a server
// gets its "this computer only" words (localgateway.mjs hostArgs), but one an earlier version started keeps listening
// where it started until it is started again: on a server that is the internet, over plain http, with the providers'
// keys behind it. Only a gateway Hoprig started is looked at (its pid file in Hoprig's state folder): a program the
// owner runs himself is his own. Where it listens is read from the kernel's table of sockets (/proc/net/tcp and tcp6,
// Linux): no connection is made and no program is started.
//
// Each line that has a fix carries `repair: { id, class, when }` (DESIGN-doctor-update section 4): `id` names the fix in
// addons/gatewayupdate.mjs GATEWAY_REPAIRS (run by the doctor, setup/fixes.mjs), `class` is 'self' (by itself), 'ask'
// (asks once) or 'owner' (only he can: a password, sudo, a sign-in), `when` is 'now' (it is broken anyway) or 'quiet'
// (it restarts what running work uses: at a quiet moment). Its `gateway` (and `unit`) say what the fix acts on. The
// `fix` text stays as it was, for an older page.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { filedProcess, freshAfter, statStart, system } from '../procid.mjs';
import { compareVersions } from './system.mjs';
import { otherStarters, placeOf, readyOf, runsFrom, runsInside } from '../addons/gatewaystage.mjs';
import { handMadeElsewhere, lingerOf, serviceFileCurrent, servicePlan, unitName } from '../addons/gatewayservice.mjs';
import { updateMark } from '../addons/gatewaypress.mjs';

/** A repair field (see the head of this file). */
const repairOf = (id, cls, when, more = {}) => ({ id, class: cls, when: when || null, ...more });

/** The listening sockets in /proc/net/tcp text: [{ port, wide }], wide when the address is not a loopback one. */
export function listeners(text) {
  const out = [];
  for (const line of String(text || '').split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4 || f[3] !== '0A') continue; // 0A: LISTEN
    const [addr, portHex] = f[1].split(':');
    if (!portHex) continue;
    // IPv4 is written as one little-endian word ("0100007F" is 127.0.0.1); IPv6 as four, ::1 is "…01000000", and an
    // IPv4-mapped address ends in the IPv4 word.
    const loop = addr.length === 8 ? addr.endsWith('7F') : addr === '00000000000000000000000001000000' || (/^0{16}FFFF0000/i.test(addr) && addr.endsWith('7F'));
    out.push({ port: parseInt(portHex, 16), wide: !loop });
  }
  return out;
}

const readNet = () => ['/proc/net/tcp', '/proc/net/tcp6'].map((f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
}).join('\n');

/**
 * Does the gateway `id` that Hoprig started still run: its pid file names a process that is shown to be that one (the
 * add-on's own rule, procid.mjs filedProcess)? A file a crash or a restart of the computer left behind is not: the port
 * may now be another program's, the owner's own.
 */
function startedByHoprig(id) {
  const file = path.join(stateDir(), 'addons', `${id}.pid`);
  let rec;
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    rec = /^\d+$/.test(text) ? { pid: Number(text) } : JSON.parse(text);
  } catch {
    return false;
  }
  return Number.isInteger(rec?.pid) && rec.pid > 0 && filedProcess(file, rec, { after: freshAfter() }) === true; // a fresh identity (procid.mjs freshAfter)
}

/**
 * The doctor results for gateways on a server: one failing line for each gateway Hoprig started whose port listens on
 * an address beyond this computer. `gateways`: the add-ons (gateways.mjs gatewayAddons); `net`: the text of
 * /proc/net/tcp(6), for tests.
 */
export function gatewayChecks(gateways, { reason, platform = process.platform, net = null, started = startedByHoprig } = {}) {
  if (!reason || platform !== 'linux') return [];
  const out = [];
  let socks = null;
  for (const g of gateways) {
    if (!g.gateway || !started(g.id)) continue;
    const port = Number(g.gateway.port());
    socks ??= listeners(net ?? readNet());
    if (!socks.some((s) => s.port === port && s.wide)) continue;
    const kept = g.keptLocal ? g.keptLocal() : null;
    const fix = kept === false
      ? `add "localOnly": ["--host", "127.0.0.1"] (the words its program takes) to its definition in config.json, then: hoprig addons stop ${g.id} && hoprig addons start ${g.id}`
      : `hoprig addons stop ${g.id} && hoprig addons start ${g.id}   (started again, it listens on this computer only)`;
    const repair = kept === false ? repairOf('gateway-definition', 'owner', null, { gateway: g.id }) : repairOf('gateway-restart-quiet', 'self', 'quiet', { gateway: g.id });
    out.push({ id: `gateway-${g.id}`, label: g.title, status: 'fail', detail: `listens on port ${port} beyond this computer, and this computer is a server: anyone who reaches it can use your providers through it (plain http)`, fix, repair });
  }
  return out;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Doctor's lines about a gateway with a copy of its own in Hoprig's folder (an add-on with `folders()`): which copy runs
 * (and that this user can change the own one), that its data folder and the files in it are this user's, and that it
 * answers its health route when it runs, each with its next step. Nothing is said for one that is not installed and
 * not running. A folder of root's is named as root's. `uid`, `owner` (stat → a name or null): for tests.
 */
export async function ownGatewayChecks(gateways, { uid = process.getuid?.(), owner = null, ...look } = {}) {
  const out = [];
  const who = (st) => owner?.(st) || (st.uid === 0 ? 'root' : `another user (user id ${st.uid})`);
  const theirs = (st) => uid !== undefined && st.uid !== uid;
  for (const g of gateways) {
    if (typeof g.folders !== 'function') continue;
    // The copy is read from files: a computer with no copy of it is not asked anything (nothing is knocked on).
    const info = g.copyInfo();
    if (!info) continue;
    const run = await g.answering();
    const st = { ...info, running: run.mine, foreign: run.up && !run.mine, note: run.otherUser ? `its port is held by a program of another user: ${g.title} leaves it alone and sends it no key` : null };
    const { copy, data, global } = g.folders();
    const id = `gateway-${g.id}`;
    const add = (part, label, status, detail, fix = '', repair = null) => out.push({ id: `${id}-${part}`, label: `${g.title}: ${label}`, status, detail, fix, ...(repair ? { repair: { ...repair, gateway: g.id } } : {}) });
    // Which copy, and may this user change it.
    if (st.problem) add('copy', 'its program', 'fail', st.problem, `hoprig addons install ${g.id}`, repairOf('gateway-install-pin', 'self', st.running ? 'quiet' : 'now'));
    else if (st.copy === 'own') {
      let s1 = null;
      try {
        s1 = fs.statSync(copy);
        fs.accessSync(copy, fs.constants.W_OK);
      } catch {
        /* judged below */
      }
      if (s1 && !theirs(s1)) add('copy', 'its program', 'ok', `${st.version || 'a version'} is installed in Hoprig's own folder (${copy})`);
      else add('copy', 'its program', 'fail', `its copy in ${copy} ${s1 && theirs(s1) ? `belongs to ${who(s1)}` : 'cannot be changed by this user'}, so it cannot be updated or removed from here`, `sudo chown -R "$USER" ${copy}   (or: hoprig addons remove ${g.id} as its owner, then hoprig addons install ${g.id} as this user)`, repairOf('gateway-chown-copy', 'owner'));
    } else if (st.copy === 'global') {
      let rootOwned = false;
      try {
        const s2 = fs.statSync(fs.realpathSync(global));
        rootOwned = theirs(s2) && s2.uid === 0;
      } catch {
        /* not looked at */
      }
      add('copy', 'its program', rootOwned ? 'warn' : 'ok',
        `it runs from a global copy${st.version ? ` (${st.version})` : ''} that npm installed${rootOwned ? ', which belongs to root' : ''}: it is used until you press Install, which puts a copy of its own into Hoprig's folder`,
        `hoprig addons install ${g.id}`, repairOf('gateway-own-copy', 'ask', 'quiet'));
    }
    // An update of it runs now (its mark, any process): it stops and starts the gateway itself, so what a look sees in
    // the meantime (stopping, a closed port, the old version) asks for nothing: no update, no restart.
    const updating = updateMark(g.id);
    // Older than the version this Hoprig was tested with: the update brings it (not a doctor fix).
    if (!updating && st.copy === 'own' && st.version && g.pin && compareVersions(st.version, g.pin) < 0) add('version', 'its version', 'info', `${st.version} is older than ${g.pin}, the version this Hoprig was tested with`, `hoprig addons update ${g.id}`, repairOf(`update-${g.id}`, 'update', 'quiet'));
    // Its data folder and the files in it.
    try {
      const d = fs.statSync(data);
      const entries = fs.readdirSync(data).map((n) => fs.lstatSync(path.join(data, n))).filter(theirs);
      if (theirs(d) || entries.length) {
        const first = theirs(d) ? d : entries[0];
        add('data', 'its data folder', 'fail', `${data} ${theirs(d) ? 'belongs' : `holds ${plural(entries.length, 'file', 'files')} that belong`} to ${who(first)}: ${g.title} cannot write them when it runs as this user`, `sudo chown -R "$USER" ${data}`, repairOf('gateway-chown-data', 'owner'));
      } else add('data', 'its data folder', 'ok', `${data} belongs to this user`);
    } catch {
      /* none yet: it is made at the first start */
    }
    // Is it up, when it runs.
    if (updating) add('health', 'its health route', 'info', `it is being updated right now (for ${Math.max(0, Math.round((Date.now() - updating.at) / 1000))} s): the update stops and starts it, and puts the version before back if the new one fails its check`);
    else if (st.foreign) add('health', 'its port', 'warn', st.note || 'another program answers on its port', `give ${g.title} another port (addons.${g.id}.port in config.json), or stop that program as its own user`, repairOf('gateway-port-held', 'owner'));
    else if (st.running) {
      const restart = `hoprig addons stop ${g.id} && hoprig addons start ${g.id}`;
      if (typeof g.ready !== 'function' || (await g.ready())) add('health', 'its health route', 'ok', 'answers its health route');
      else add('health', 'its health route', 'warn', 'its port answers but its health route does not say it is ready', `wait a moment, or: ${restart}`, repairOf('gateway-restart', 'self', 'now'));
      await runningChecks(g, { add, restart, info, ...look });
    }
    if (!updating) serviceChecks(g, { add, ...look }); // the update writes its service file again after the switch
    await bootChecks(g, { add, ...look });
  }
  return out;
}

/** The process's start time (ms since 1970) on Linux, from /proc; 0 where it cannot be read. */
function startedAt(pid, read = (f) => fs.readFileSync(f, 'utf8')) {
  try {
    const ticks = statStart(read(`/proc/${pid}/stat`));
    return ticks ? system.bootAt() + Number(ticks) * 10 : 0;
  } catch {
    return 0;
  }
}

/**
 * The lines about a gateway that runs, from what can be read about its process and its ready route: still starting or
 * without its database for over a minute, no usable account, files replaced under it, and a place that is not its own
 * (the dashboard's service, a chat's scope). Each is pushed through `add` (it returns nothing itself).
 */
async function runningChecks(g, { add, restart, info, ready = readyOf, facts = null, now = Date.now(), started = startedAt }) {
  const port = Number(g.gateway?.port?.());
  const r = port ? await ready(port) : null;
  const f = facts ? await facts(g) : typeof g.runFacts === 'function' ? await g.runFacts() : null;
  const age = f?.pid ? now - (started(f.pid) || now) : 0;
  const reason = r?.body?.reason;
  if (r && r.status !== 200 && (reason === 'database' || reason === 'starting')) {
    if (age > 60_000) add('ready', 'its ready route', 'fail', `its ready route says "${reason}" and it started ${Math.round(age / 1000)} s ago: ${reason === 'database' ? 'its database does not answer' : 'it does not finish starting'}`, restart, repairOf('gateway-restart', 'self', 'now'));
    else add('ready', 'its ready route', 'info', `it is still starting (its ready route says "${reason}")`);
  } else if (r && r.status !== 200 && (reason === 'no-accounts' || reason === 'all-accounts-unavailable')) {
    add('accounts', 'its accounts', 'warn', reason === 'no-accounts' ? 'it has no account of a provider yet, so it cannot answer a model request' : 'none of its accounts can be used now (signed out, out of credits, or waiting out a limit)', `add or sign in an account on ${g.title}'s page`, repairOf('gateway-accounts', 'owner'));
  }
  if (!f) return; // Windows, or nothing to read: a running program's files cannot be replaced there
  const current = typeof g.currentFolder === 'function' ? g.currentFolder() : null;
  const own = info?.copy === 'own';
  let why = null;
  if (f.deleted) why = 'it runs from files that were replaced or deleted after it started';
  else if (own && current && runsInside(f, current) === false) why = `it runs from ${runsFrom(f)}, not from its current version's folder ${current}`;
  else if (own && f.pid) {
    const pj = current ? path.join(current, 'node_modules', g.npmName || g.id, 'package.json') : null;
    const t = started(f.pid);
    try {
      if (pj && t && fs.statSync(pj).mtimeMs > t + 1000) why = 'its files were changed after it started';
    } catch {
      /* no such file */
    }
  }
  if (why) add('files', 'what it runs', 'fail', `${why}: requests can fail with "Failed to load chunk" until it is started again`, restart, repairOf('gateway-restart-quiet', 'self', 'quiet'));
  const place = placeOf(f.cgroup);
  if (place === 'dashboard' || place === 'chat') {
    add('place', 'where it runs', 'warn', place === 'chat' ? "it runs inside an App chat's scope: it ends with that chat and lives under its memory limit" : "it runs inside the dashboard's own service, at the score of the programs the dashboard starts: a full memory ends it before the sessions, and its stop is the dashboard's", restart, repairOf('gateway-restart-quiet', 'self', 'quiet'));
  }
}

/** Its service (Linux, macOS): written by an older version, or made while linger is off (Linux). Pushed through `add`. */
function serviceChecks(g, { add, plan = null }) {
  if (typeof g.command !== 'function') return;
  let p;
  try {
    p = plan ? plan(g) : servicePlan(g);
  } catch {
    return;
  }
  if (serviceFileCurrent(p) !== false) return;
  // Made by hand with another data folder or port: never taken over by itself (its accounts would look gone), only on his yes.
  let left = null;
  try {
    left = handMadeElsewhere(fs.readFileSync(p.file, 'utf8'), p);
  } catch {
    /* gone meanwhile */
  }
  if (left) add('service', 'its service file', 'warn', left, `Health → Gateways → Run as a service, or: hoprig doctor --fix`, repairOf('gateway-service-takeover', 'ask', 'quiet'));
  else add('service', 'its service file', 'warn', `${p.file} is not what this version of Hoprig writes (an older version wrote it, it names a folder that does not run, or the Node it names is not there)`, `Health → Gateways → Run as a service, or: hoprig doctor --fix`, repairOf('gateway-service-rewrite', 'self', 'quiet'));
}

/**
 * Another program's unit that starts it at login or boot (one made by hand before Hoprig managed it can start an older
 * version onto a database a newer one changed), and linger off while its own service is made. Pushed through `add`.
 */
async function bootChecks(g, { add, starters = otherStarters, linger = lingerOf, plan = null, platform = process.platform }) {
  for (const u of starters(g.id, { platform, own: [unitName(g.id)] })) {
    if (!u.enabled) continue;
    const undo = platform === 'darwin' ? `launchctl enable gui/$(id -u)/${u.unit}` : `systemctl --user enable --now ${u.unit}`;
    add(`other-${u.unit}`, 'another start at login', 'fail', `${u.file} starts ${g.title} too, beside Hoprig's own start: it may start another version onto the same database`, `${platform === 'darwin' ? `launchctl disable gui/$(id -u)/${u.unit}` : `systemctl --user disable --now ${u.unit}`}   (undo: ${undo})`, repairOf('gateway-disable-other', 'ask', 'now', { unit: u.unit }));
  }
  if (platform !== 'linux' || typeof g.command !== 'function') return;
  let p;
  try {
    p = plan ? plan(g) : servicePlan(g);
  } catch {
    return;
  }
  if (p.kind !== 'systemd' || !fs.existsSync(p.file)) return;
  if ((await linger().catch(() => null)) === 'off') add('linger', 'its start after a restart', 'warn', `its service is made, but this user's services start only after a login (linger is off), so after a restart of the computer ${g.title} waits for a login`, 'sudo loginctl enable-linger "$USER"', repairOf('gateway-linger', 'owner'));
}
