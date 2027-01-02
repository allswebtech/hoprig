// The update of the shipped gateway's own copy, and the doctor's mends of it. One way for every caller: the
// add-on's Update (Settings, Health, `hoprig addons update`), Hoprig's own update plan (automation/updater.mjs), the
// doctor's fixes (setup/fixes.mjs) and Tia.
//
// The update, staged so that nothing is replaced under a running program (the 10 Dec race):
//   1. the new version is installed into a folder of its own beside the one that runs (owncopy.mjs version folders),
//      after a look at the free disk (the copy, the database twice and 1 GiB), and asked for its version;
//   2. a snapshot of its database is taken while the old version runs (VACUUM INTO, in a Node child of its own, so a
//      large database never holds the dashboard's thread);
//   3. the update mark goes on (gatewaypress.mjs): from here every start and stop of another process, the router's
//      PRERUN and the forward for other computers wait for it instead of starting a copy of their own;
//   4. stop (through its service when one is made) → the pointer names the new folder → its service's file is written
//      again → start (through its service, else as every start; a new version that works on its database is waited for
//      past the 30 seconds of a start while it works, gatewaywork.mjs) → the proof: it listens, it is ready when it was
//      ready before, it runs from the new folder, in a scope or service of its own, at the asked version;
//   5. a failed proof is the way back: stop → the pointer back → the snapshot back → start → the same proof for the old
//      version. The mark goes off only then.
// A folder that is neither the current one nor the previous one goes a day later (pruneFolders). The database snapshot
// goes three days after an update that passed its proof (dropProvenSnapshot); any other stays until the next update.
//
// The staged update itself (stagedUpdate) and what it reads of a running gateway are in gatewaystage.mjs, which the
// add-on imports. Here are the seams (DESIGN-doctor-update section 11): updateGateway, gatewayQuiet,
// restartGatewayQuietly, installGatewayPin, disableOtherStarter; GATEWAY_REPAIRS names the doctor's fix ids of the
// gateway's checks (setup/gatewaycheck.mjs).
import { capture } from '../setup/system.mjs';
import { findAddon } from './index.mjs';
import { rewriteService, servicePlan } from './gatewayservice.mjs';
import { restartWhole } from '../operator/mends.mjs';
import { listRuns } from '../runs.mjs';
import { readProfile } from '../profiles.mjs';
import { usableOrder } from '../autoswitch.mjs';
export { QUIET_IDLE_MS, otherStarters, placeOf, readyOf, runFacts, snapshotDb, restoreDb, roomFor, stagedUpdate } from './gatewaystage.mjs';
import { QUIET_IDLE_MS, readyOf } from './gatewaystage.mjs';
import { flightState } from './gatewaypress.mjs';

const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9@._-]{0,80}\.service$/;
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/** The add-on `id` with a copy of its own, or null. */
const ownAddon = (id, find = findAddon) => {
  const a = find(id);
  return a && a.ownCopy ? a : null;
};

/**
 * Update gateway `id` to `target` (default: the version this Hoprig was tested with). The seam of the update plan.
 * `quiet`: async () → null to go on, or why not; asked after the install, before the database copy and the stop (the plan's second look).
 * → { ok, from, version, error, rolledBack, busy?, waited? }.
 */
export async function updateGateway(id, { target = null, onLine = () => {}, force = false, find = findAddon, quiet = null } = {}) {
  const a = ownAddon(id, find);
  if (!a) return { ok: false, from: null, version: null, error: `there is no gateway "${id}" with a copy in Hoprig's own folder`, rolledBack: false };
  const r = await a.update({ onLine, ...(target ? { target } : {}), force, ...(quiet ? { quiet } : {}) });
  return { ok: r.ok, from: r.from ?? null, version: r.version ?? null, error: r.ok ? null : r.error || 'it was not updated', rolledBack: r.rolledBack === true, ...(r.stopMs ? { stopMs: r.stopMs } : {}), ...(r.said ? { said: r.said } : {}), ...(r.busy ? { busy: true } : {}), ...(r.waited ? { waited: r.waited } : {}) };
}

/** Install the pinned version again (a missing or damaged copy): the doctor's `gateway-install-pin`. */
export async function installGatewayPin(id, { onLine = () => {}, find = findAddon } = {}) {
  const a = ownAddon(id, find);
  if (!a) return { ok: false, error: `there is no gateway "${id}" with a copy in Hoprig's own folder` };
  return updateGateway(id, { target: a.pin, force: true, onLine, find });
}

/** Does provider `name` reach gateway `a` (its PRERUN starts it, or its address is the gateway's port here)? */
function usesGateway(profile, a) {
  if (!profile) return false;
  if (new RegExp(`(?:^|\\s)addons start ${a.id}\\s*$`).test(profile.prerun || '')) return true;
  const m = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)/.exec(profile.env?.ANTHROPIC_BASE_URL || '');
  return Boolean(m && Number(m[1]) === Number(a.gateway?.port?.()));
}

/**
 * Is gateway `id` at a quiet moment? The shipped gateway's ready route says how many requests are in flight and how
 * long it has been idle (inFlight, idleMs, from its version 1.2.0; the requests of other computers count there too): quiet at 0
 * in flight for QUIET_IDLE_MS. Hoprig's own count, in every case: no request of another computer that this dashboard
 * passes on to its port (the forward's count, gatewaypress.mjs flightState: its share, the hub's relay of a provider
 * that points at it, any other way) for QUIET_IDLE_MS, and no session here whose provider reaches it is working. A
 * gateway that is not running is quiet. `counts: false`: its ready route is not asked, only Hoprig's own count decides
 * (the update plan's step that has waited a day: anyone who reaches the gateway can keep its count up).
 * → { quiet, why }.
 */
export async function gatewayQuiet(id, { find = findAddon, ready = readyOf, sessions = null, profiles = null, counts = true, relayed = flightState, now = Date.now } = {}) {
  const a = find(id);
  if (!a || !a.gateway) return { quiet: true, why: 'there is no such gateway here' };
  const run = await a.answering();
  if (!run.up) return { quiet: true, why: `${a.title} is not running` };
  const r = counts ? await ready(a.gateway.port()) : null;
  const b = r?.body || {};
  const counted = Number.isInteger(b.inFlight) && Number.isFinite(b.idleMs);
  if (counted && b.inFlight > 0) return { quiet: false, why: `${a.title} is answering ${b.inFlight} ${b.inFlight === 1 ? 'request' : 'requests'}` };
  if (counted && b.idleMs < QUIET_IDLE_MS) return { quiet: false, why: `${a.title} answered a request ${Math.round(b.idleMs / 1000)} s ago` };
  // The owner's other computers at work through this dashboard: a turn there sends its next request soon after the last.
  const rel = relayed(Number(a.gateway.port()), now());
  if (rel.inFlight > 0) return { quiet: false, why: `${a.title} is answering ${rel.inFlight} ${rel.inFlight === 1 ? 'request' : 'requests'} of another computer through this dashboard` };
  if (rel.idleMs < QUIET_IDLE_MS) return { quiet: false, why: `${a.title} answered a request of another computer ${Math.round(rel.idleMs / 1000)} s ago` };
  const list = sessions ? await sessions() : listRuns({ chats: true, usage: false });
  const readP = profiles || readProfile;
  const order = list.some((s) => s.profile === 'auto') ? usableOrder() : [];
  const viaAuto = order.some((n) => usesGateway(readP(n), a));
  const busy = list.filter((s) => (s.status === 'working' || s.status === 'starting') && (s.profile === 'auto' ? viaAuto : usesGateway(readP(s.profile), a)));
  if (busy.length) return { quiet: false, why: `${busy.length} ${busy.length === 1 ? 'session that uses it is' : 'sessions that use it are'} working (${[...new Set(busy.map((s) => s.profile))].join(', ')})` };
  return { quiet: true, why: counted ? `no request in flight for ${Math.round(b.idleMs / 1000)} s` : 'no session that uses it is working' };
}

/**
 * Restart gateway `id` through the one starter at its next quiet moment (the doctor's "quiet" fixes): looked at every
 * `everyMs`, `waitMs` at most; then stop and start, as the Operator's restart does. → { ok, said, held }.
 */
export async function restartGatewayQuietly(id, { waitMs = 30 * 60_000, everyMs = 10_000, onLine = () => {}, find = findAddon, quiet = gatewayQuiet } = {}) {
  const a = find(id);
  if (!a) return { ok: false, said: `there is no gateway "${id}" here` };
  const until = Date.now() + waitMs;
  let q = await quiet(id, { find });
  let told = false;
  while (!q.quiet && Date.now() < until) {
    if (!told) onLine(`Waiting for a quiet moment of ${a.title}: ${q.why}.`);
    told = true;
    await new Promise((r) => setTimeout(r, Math.min(everyMs, Math.max(0, until - Date.now()))));
    q = await quiet(id, { find });
  }
  if (!q.quiet) return { ok: false, held: true, said: `${a.title} was not restarted: no quiet moment came (${q.why})` };
  return restartWhole(a, { pressed: true });
}

/**
 * Turn off another program's start of the gateway (asks once, in the doctor): Linux `systemctl --user disable --now
 * <unit>`, macOS `launchctl bootout` and `launchctl disable` for the agent. Its file stays. → { ok, said, undo } (undo:
 * the line that turns it on again).
 */
export async function disableOtherStarter(unit, { platform = process.platform, run = capture, uid = process.getuid?.() } = {}) {
  if (platform === 'linux') {
    if (!UNIT_RE.test(String(unit)) || String(unit).startsWith('hoprig')) return { ok: false, said: `"${unit}" is not a unit Hoprig turns off` };
    const r = await run(['systemctl', '--user', 'disable', '--now', unit]);
    const undo = `systemctl --user enable --now ${unit}`;
    return r?.ok ? { ok: true, said: `${unit} is turned off (its file is kept). To turn it on again: ${undo}`, undo } : { ok: false, said: `${unit} was not turned off: ${((r && (r.stderr || r.stdout)) || 'no reason given').trim().split('\n').pop()}`, undo };
  }
  if (platform === 'darwin') {
    if (!LABEL_RE.test(String(unit)) || String(unit).startsWith('local.hoprig.')) return { ok: false, said: `"${unit}" is not an agent Hoprig turns off` };
    const target = `gui/${uid}/${unit}`;
    await run(['launchctl', 'bootout', target]);
    const r = await run(['launchctl', 'disable', target]);
    const undo = `launchctl enable ${target}`;
    return r?.ok ? { ok: true, said: `${unit} is turned off (its file is kept). To turn it on again: ${undo}`, undo } : { ok: false, said: `${unit} was not turned off`, undo };
  }
  return { ok: false, said: 'on this system no other program starts the gateway at login' };
}

/**
 * Write the gateway's service file again as this version writes it, then restart it at a quiet moment. `adopt`: his yes
 * to take over a file made by hand that names another data folder or port (else it is left as it is).
 */
export async function rewriteGatewayService(id, { find = findAddon, onLine = () => {}, run = capture, adopt = false } = {}) {
  const a = ownAddon(id, find);
  if (!a) return { ok: false, said: `there is no gateway "${id}" here` };
  const w = await rewriteService(servicePlan(a), { run, adopt });
  if (!w.ok) return { ok: false, said: w.lines.at(-1) };
  if (!w.changed) return { ok: true, said: w.lines.at(-1) };
  onLine(w.lines.join(' · '));
  return restartGatewayQuietly(id, { find, onLine });
}

/**
 * The doctor's fix ids of the gateway's checks (setup/gatewaycheck.mjs repair.id), each a function of { gateway, unit,
 * onLine } → { ok, said }. Classes and when are on each check's `repair`; the doctor (setup/fixes.mjs) runs these.
 */
export const GATEWAY_REPAIRS = Object.freeze({
  'gateway-install-pin': ({ gateway, onLine }) => installGatewayPin(gateway, { onLine }).then((r) => ({ ok: r.ok, said: r.ok ? r.said || `${gateway} ${r.version} is installed` : r.error })),
  'gateway-own-copy': ({ gateway, onLine }) => updateGateway(gateway, { onLine }).then((r) => ({ ok: r.ok, said: r.ok ? r.said || 'installed' : r.error })),
  'gateway-restart': async ({ gateway }) => {
    const a = findAddon(gateway);
    if (!a) return { ok: false, said: `there is no gateway "${gateway}" here` };
    return restartWhole(a, { pressed: true });
  },
  'gateway-restart-quiet': ({ gateway, onLine }) => restartGatewayQuietly(gateway, { onLine }),
  'gateway-service-rewrite': ({ gateway, onLine }) => rewriteGatewayService(gateway, { onLine }),
  'gateway-service-takeover': ({ gateway, onLine }) => rewriteGatewayService(gateway, { onLine, adopt: true }),
  'gateway-disable-other': ({ unit }) => disableOtherStarter(unit),
});

/** Run the doctor's fix `repairId` for gateway `gateway` (and `unit`, for gateway-disable-other). */
export async function runGatewayRepair(repairId, opts = {}) {
  const f = GATEWAY_REPAIRS[repairId];
  if (!f) return { ok: false, said: `there is no gateway fix "${repairId}"` };
  return f({ onLine: () => {}, ...opts });
}
