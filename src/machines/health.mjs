// One computer's health in one answer (Computers → Health): GET /api/health on every computer, which a hub that
// controls it reads with its own token over its own link. Only what this list names leaves the computer:
//
//   { hoprig: 'health', at, checks: [{ group, id, label, status, detail, fix, fixId, where, action, admin, commands,
//     product, repair }], plan: { self, ask, owner } | null, line,
//     versions: { hoprig, claude, opencode }, service: { status, detail }, listens: { host, port },
//     load: [1, 5, 15], cpus, memory: { total, available }, disks: [{ mount, size, used, avail }],
//     own: { working, runs: { running, atOnce }, holdLeftMs, mount } | null }
//
// own: what its dashboard knows about new work there (sessions working now, Work's runs against its limit, how long a
// "Start nothing new" hold still stands), so a hub can say its room (src/operator/rooms.mjs). The hold travels as the
// time left, so a computer whose clock is wrong does not move it.
//
// checks are the doctor's (`hoprig doctor --json` there). fixId: a check Setup's Fix can run there (POST
// /api/pcsetup/fix { id }); commands: what that Fix runs (its kit's plan), admin: whether they need administrator
// rights, so the page shows them and asks first. Read when the owner opens the view or presses Refresh, never on a tick.
//
// The doctor's look runs online (LOOK_MS) for a reader that waits for it: the owner's own page and Tia on this computer,
// or a request with ?look=online, which a hub of this version sends only where its own limit is LOOK_MS or longer
// (hub.mjs health, index.mjs relay). Any other reader with a token (an older hub: its rooms read the whole health with
// 5 s, its Health with 30 s) gets the look offline, as 0.4.28 gave everyone.
//
// GET /api/health?room=1 answers only { hoprig, at, load, cpus, memory, disks, own } and in `checks` the lines of its
// failed background jobs (the read of ?units=1; the doctor's look has the same lines), without the rest of the look:
// the rooms keeper (src/operator/rooms.mjs) reads it with a 5 s limit when the New session sheet or the Operator opens,
// for Tia's starts and, with "Look at my other computers too", once a minute. The doctor's look online asks the network
// (`claude doctor` up to 20 s, macOS `softwareupdate -l` about 30 s). An older Hoprig there ignores the query and sends
// its whole health, which a hub reads the same way.
//
// product and repair: the doctor's (src/setup/fixes.mjs): which product a check is of, and its fix's class (by itself,
// asks once, only you) and when it may run. plan: the check ids of the fixes by class, as Health's card shows them
// (web/health.js). An older Hoprig sends no `repair`: its plan is null, and the page shows the rows it always showed.
import { defaultHubLabel } from './hub.mjs';
import { dashboardAddress, VERSION } from './pairing.mjs';
import { mountHolding } from '../operator/room.mjs';
import { healthLineRoute } from './healthline.mjs';
import { writeDoctorNote } from './doctornote.mjs';
import { CLASSES, PRODUCTS, fixPlan, folded, withRepairs } from '../setup/fixes.mjs';
import { failedUnits, unitChecks } from '../setup/userunits.mjs';

const pickDisk = (d) => ({ mount: String(d.mount || ''), size: Number(d.size) || 0, used: Number(d.used) || 0, avail: Number(d.avail) || 0 });
/** A number another computer sent, kept only when it is one: null, '', true, [] or '8' become null, never 0 or 8. */
const typed = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Another computer's disk: a size or a use that is not a number stays null, so its room is "could not be read".
const answerDisk = (d) => (d && typeof d === 'object' ? { mount: String(d.mount || '').slice(0, 200), size: typed(d.size), used: typed(d.used), avail: typed(d.avail) } : { mount: '', size: null, used: null, avail: null });

/**
 * The doctor's checks as the health view shows them. `plans`: { <kit>: { admin, commands } }, what Setup's Fix runs
 * for a check with that kit (kits.mjs buildPlan): its administrator rights are the plan's, never a guess from the
 * fix's words (a fix line "hoprig pc setup --kits github" runs sudo apt there).
 */
// Checks that `pc setup --yes` cannot do (a name to type, a sign-in): their Fix would end "ok" and change nothing.
// They point to the part of Setup that does them instead.
const ASKED = { identity: 'Setup → Git and GitHub', signin: 'Setup → Git and GitHub' };
// Checks a part of the page does with a press (Health links there instead of showing a command to type): by id, or for
// a family of ids by its prefix. The page knows each place's address (web/health.js PLACES).
const DONE_ON = { root: 'Settings → Runs as root', profiles: 'Providers', 'skill:': 'Skills', 'skill-update:': 'Skills', 'idle:': 'Home' };
const PLACES = [...new Set([...Object.values(ASKED), ...Object.values(DONE_ON)])];
const placeOf = (id) => ASKED[id] || DONE_ON[id] || Object.entries(DONE_ON).find(([k]) => k.endsWith(':') && String(id).startsWith(k))?.[1] || null;

// The page parts a check may name as its press (src/setup/checks.mjs `action`).
const ACTIONS = ['claude-login'];
// A repair id as the doctor takes it (src/setup/doctor.mjs ID_RE): a kind, or a kind and its object after a colon.
const REPAIR_ID = /^[a-z][a-z0-9-]{0,40}(:[A-Za-z0-9@._:-]{1,200})?$/;

/** A check's repair as it may be shown and sent back: { id, class, when } of known words, else null. */
export function cleanRepair(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !REPAIR_ID.test(r.id) || !CLASSES.includes(r.class)) return null;
  return { id: r.id, class: r.class, when: r.when === 'now' || r.when === 'quiet' ? r.when : null };
}

/**
 * The fixes of the checks by class, as check ids: { self, ask, owner } (the doctor's fixPlan: one per fix, folded
 * groups only when they fail). A check that fails with nothing the doctor can do is the owner's. Null when the checks
 * carry no `repair` at all: they came from an older Hoprig.
 */
export function doctorPlan(list) {
  if (!(list || []).some((c) => c && 'repair' in c)) return null;
  const p = fixPlan(list);
  const owner = [...p.owner];
  for (const c of list) if (c.status === 'fail' && !folded(c) && (!c.repair || c.repair.class === 'info') && !owner.includes(c)) owner.push(c);
  return { self: p.self.map((c) => c.id), ask: p.ask.map((c) => c.id), owner: owner.map((c) => c.id) };
}

// A line that Setup's Fix installs (POST /api/pcsetup/fix: its kit, after one yes) needs your yes, on Setup and on
// Health alike: this one rule decides it for both (the doctor's own classifier names any line with a fix line "only
// you", walk F33). Its repair id names the check: the doctor has no fix of that kind, so Health's Fix sends it to
// Setup's Fix (web/health.js fixAll). An optional line (information) is offered, never asked.
export const SETUP_FIX = 'setup-fix';
const setupRepair = (c, fixId) => (fixId && (c.status === 'fail' || c.status === 'warn') ? { id: `${SETUP_FIX}:${fixId}`, class: 'ask', when: 'now' } : null);

export function healthChecks(results, plans = {}) {
  return (results || []).map((c) => {
    const bad = c.status !== 'ok';
    // `where: null`: a check that no page does, whatever its id (Hoprig's skill with no record: its line to type).
    const where = bad && c.where !== null && (placeOf(c.id) || (typeof c.where === 'string' && PLACES.includes(c.where) ? c.where : null)) || null;
    const plan = bad && c.fixKit && !where ? plans[c.fixKit] || null : null;
    const fixId = bad && c.fixKit && !where ? String(c.id) : null;
    return {
      group: c.group || null,
      id: String(c.id || ''),
      label: String(c.label || ''),
      status: ['ok', 'fail', 'warn', 'info'].includes(c.status) ? c.status : 'info',
      detail: String(c.detail || ''),
      fix: bad && c.fix ? String(c.fix) : '',
      fixId,
      where,
      // A press of the page does it (the coding tool's sign-in: web/claudelogin.js): never a line to type there.
      action: bad && !where && !plan && ACTIONS.includes(c.action) ? c.action : null,
      admin: bad && (plan ? plan.admin === true : /(^|\s|&&\s*)sudo\s/.test(String(c.fix || ''))),
      commands: plan && Array.isArray(plan.commands) ? plan.commands.map(String) : [],
      ...(typeof c.product === 'string' && PRODUCTS[c.product] ? { product: c.product } : {}),
      ...('repair' in c ? { repair: bad ? setupRepair(c, fixId) || cleanRepair(c.repair) : null } : {}),
    };
  });
}

/**
 * Each line's class as Health's card gives it, by check id ({ 'node.pnpm': 'ask' }), from the same rules as Health
 * (the doctor's repairs, healthChecks, doctorPlan): Setup's answer carries it, so both tabs say one word.
 */
export function fixClasses(results) {
  const plan = doctorPlan(healthChecks(withRepairs(results || [])));
  return plan ? Object.fromEntries(['self', 'ask', 'owner'].flatMap((k) => plan[k].map((id) => [id, k]))) : {};
}

/** What Setup's Fix would run for each kit the checks name: { <kit>: { admin, commands } } (nothing is run). */
async function fixPlans(results) {
  const kits = [...new Set((results || []).filter((c) => c.status !== 'ok' && c.fixKit && !placeOf(c.id)).map((c) => c.fixKit))];
  if (!kits.length) return {};
  const { sysFacts, detectKits } = await import('../pcsetup/detect.mjs');
  const { buildPlan } = await import('../pcsetup/kits.mjs');
  const { showCommand } = await import('../setup/system.mjs');
  const sys = await sysFacts();
  const found = await detectKits(sys, kits);
  return Object.fromEntries(kits.map((k) => {
    const plan = buildPlan([k], found, sys);
    return [k, { admin: plan.admin, commands: plan.steps.map((st) => showCommand(st.argv)) }];
  }));
}

/**
 * The longest the doctor's look online takes, its steps one after the other at their own limits: Claude Code's newest
 * version (6 s), git over HTTPS on Windows (10 s), `claude doctor` (20 s), then the slowest of the checks that run side
 * by side (the operating system's update check, macOS `softwareupdate -l` and Arch `checkupdates`, and a skill's newest
 * commit, `git ls-remote`: 60 s each), then the box's self-test on macOS and Linux (20 s). Not counted: a skill whose
 * repository has new commits also fetches that commit (git's own limit, 180 s; seconds in practice). Every reader that
 * gets this look waits at least this long (test/machines/lookwaits.test.mjs walks them).
 */
export const LOOK_MS = 116_000;

/**
 * The doctor's checks of this computer, each with its product and repair (`parts.checks` in tests and the demo: their
 * lines get the doctor's repair here too; `parts.look` and `parts.box` in tests: the doctor's look and the box's check).
 */
const doctorChecks = (parts, offline = false) => (parts.checks ? async () => withRepairs(await parts.checks()) : async () => {
  const [{ sysInfo }, doctor, { boxLine }] = await Promise.all([import('../setup/checks.mjs'), import('../setup/doctor.mjs'), import('../box/doctorline.mjs')]);
  const look = parts.look || doctor.look; // tests: a look of their own, to see what it is asked
  // Offline: the look 0.4.28 gave every reader (no network, no box self-test), for one that does not wait LOOK_MS.
  if (offline) return (await look({ sys: sysInfo(), offline: true, readOnly: true })).results;
  // The look of `hoprig doctor --check`, row for row: online, changing nothing, with the box's line. Offline it said
  // "not checked (offline)" on a computer that is online and left out two rows (measured 11 Dec 2026 on a server:
  // the look takes 0.35 to 0.8 s offline, 1.1 to 1.6 s online; the newest versions, `claude doctor` and the box's
  // self-test are kept 5 to 10 minutes in this process, so a second look asks none of them again). The ready state of
  // the shipped gateway used from elsewhere is asked again at every look (freshReady, beside the other checks): Health
  // is read only when the owner opens it or presses Refresh, and a kept answer showed a gateway that answers again as
  // still down, or one that went down as ready, for up to 10 minutes.
  return (await look({ sys: sysInfo(), offline: false, readOnly: true, freshReady: true, box: () => boxLine(parts.box) })).results;
});

/**
 * Whether a request gets the look online: the owner's page and Tia here (no time limit of Hoprig's in front), or a
 * reader with a token that asks for it with ?look=online. `ctx.caller` (server.mjs): 'page', 'self' or 'computer'.
 */
export function onlineFor(ctx, req, q) {
  const by = ctx && typeof ctx.caller === 'function' ? ctx.caller(req) : 'page';
  return by !== 'computer' || !!(q && typeof q.get === 'function' && q.get('look') === 'online');
}

/** This computer's checks as Health lists them (healthChecks), without the rest of its health. */
export async function localChecks({ parts = {}, offline = false } = {}) {
  const results = await doctorChecks(parts, offline)().catch((e) => [{ id: 'health', label: 'Checks', status: 'warn', detail: `could not be run: ${e.message}` }]);
  return healthChecks(results, await (parts.plans || fixPlans)(results).catch(() => ({})));
}

/**
 * This computer's health. `parts` replaces the sources (tests, the demo): { checks(), snapshot(), versions(),
 * listens() }. `offline`: the look offline (onlineFor).
 */
export async function localHealth({ parts = {}, now = Date.now, own = null, offline = false } = {}) {
  const checks = doctorChecks(parts, offline);
  const snapshot = parts.snapshot || (async () => (await import('../server/platform.mjs')).snapshot());
  const versions = parts.versions || (async () => {
    const { claudeVersionQuick } = await import('../claudecode.mjs');
    const { anyTool } = await import('../codetools/index.mjs');
    const oc = anyTool('opencode');
    return { hoprig: VERSION, claude: (await Promise.resolve(claudeVersionQuick()).catch(() => null)) || null, opencode: (oc && (await Promise.resolve(oc.installedVersion()).catch(() => null))) || null };
  });
  const listens = parts.listens || (() => dashboardAddress());
  const [results, snap, v] = await Promise.all([checks().catch((e) => [{ id: 'health', label: 'Checks', status: 'warn', detail: `could not be run: ${e.message}` }]), snapshot().catch(() => ({})), versions().catch(() => ({}))]);
  const plans = await (parts.plans || fixPlans)(results).catch(() => ({}));
  const ownNow = own ? await Promise.resolve().then(own).catch(() => null) : null; // server.mjs: rooms.mjs ownFacts
  const list = healthChecks(results, plans);
  const plan = doctorPlan(list);
  // What Home → Needs you says, from this look (./doctornote.mjs); a note that cannot be written never holds Health.
  try {
    writeDoctorNote({ plan, checks: list, now });
  } catch {
    /* said by the next look */
  }
  const svc = list.find((c) => c.id === 'service');
  const addr = listens();
  return {
    hoprig: 'health',
    at: now(),
    computer: defaultHubLabel(), // the name its Fix's confirmation sends back (src/server/ownerpress.mjs)
    checks: list,
    plan,
    line: true, // it answers POST /api/health/line: Health offers "Open a terminal with this line" for it
    versions: { hoprig: v.hoprig || null, claude: v.claude || null, opencode: v.opencode || null },
    service: svc ? { status: svc.status, detail: svc.detail } : { status: 'info', detail: 'unknown' },
    listens: { host: String(addr.host), port: Number(addr.port) },
    ...figures(snap, ownNow),
  };
}

/** The figures a room is read from (src/operator/room.mjs), from the system's snapshot and what the dashboard knows. */
function figures(snap, ownNow) {
  return {
    load: Array.isArray(snap.load) ? snap.load.slice(0, 3).map(Number) : null,
    cpus: Number(snap.cpus) || null,
    memory: snap.mem ? { total: Number(snap.mem.total) || 0, available: Number(snap.mem.available) || 0 } : null,
    disks: Array.isArray(snap.disks) ? snap.disks.slice(0, 8).map(pickDisk) : [],
    // `workspace` (the path) stays here: only the mount of its disk leaves the computer.
    own: pickOwn(ownNow ? { ...ownNow, mount: mountHolding(ownNow.workspace, (Array.isArray(snap.disks) ? snap.disks : []).map((d) => d && d.mount)) } : null),
  };
}

/**
 * Its failed background jobs (setup/userunits.mjs: [{ unit, since, code, ... }]): the user manager's on Linux, where
 * its socket is (systemctl is not started otherwise), none on macOS and Windows. `parts.units()` in tests and the demo.
 */
async function failedHere(parts = {}) {
  if (parts.units) return parts.units();
  const { capture } = await import('../setup/system.mjs');
  return failedUnits({ run: (argv) => capture(argv, { timeout: 5000 }) });
}

/**
 * GET /api/health?room=1: only the figures, `own` and the lines of its failed background jobs (a hub's Operator says
 * them on its next look, as it did from the whole health), without the doctor's look (it writes nothing either).
 */
export async function roomHealth({ parts = {}, now = Date.now, own = null } = {}) {
  const snapshot = parts.snapshot || (async () => (await import('../server/platform.mjs')).snapshot());
  const [snap, ownNow, units] = await Promise.all([snapshot().catch(() => ({})), own ? Promise.resolve().then(own).catch(() => null) : null, failedHere(parts).catch(() => [])]);
  return { hoprig: 'health', at: now(), checks: unitChecks(units), ...figures(snap || {}, ownNow) };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const whole = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);

/** `own` of an answer, typed and bounded: a count that cannot be true is left out (null), never guessed. */
export function pickOwn(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o.runs && typeof o.runs === 'object' ? { running: whole(o.runs.running, 100), atOnce: whole(o.runs.atOnce, 100) } : null;
  const left = typeof o.holdLeftMs === 'number' && Number.isFinite(o.holdLeftMs) && o.holdLeftMs > 0 ? Math.min(Math.round(o.holdLeftMs), 24 * 3600_000) : null;
  // mount: the mount of the disk the workspace is on there (never the workspace's path), so a hub reads that disk.
  const mount = typeof o.mount === 'string' && o.mount && o.mount.length <= 200 ? o.mount : null;
  return { working: whole(o.working, 1000), runs: r && r.running != null && r.atOnce != null ? r : null, holdLeftMs: left, mount };
}
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : null);

/** Another computer's answer, cut down to exactly the fields above (whatever else it sent stays out). */
export function pickHealth(j) {
  const v = j.versions || {};
  // A check's administrator rights and commands as that computer said them (from its own plan), cut to size. Its plan
  // is made again here from its checks, never taken as it was sent.
  const checks = (Array.isArray(j.checks) ? j.checks.slice(0, 200) : []).map((c) => {
    const kit = c && c.fixId ? `#${String(c.fixId)}` : undefined;
    const plan = kit ? { [kit]: { admin: c.admin === true, commands: Array.isArray(c.commands) ? c.commands.slice(0, 30).map((x) => String(x).slice(0, 500)) : [] } } : {};
    return healthChecks([{ ...c, fixKit: kit }], plan).map((x) => ({ ...x, fixId: x.fixId, group: str(x.group, 60), label: x.label.slice(0, 120), detail: x.detail.slice(0, 500), fix: x.fix.slice(0, 500) }))[0];
  });
  return {
    hoprig: 'health',
    at: num(j.at),
    computer: str(j.computer, 40),
    checks,
    plan: doctorPlan(checks),
    line: j.line === true, // an older Hoprig there has no such route: no press is shown for it
    versions: { hoprig: str(v.hoprig, 40), claude: str(v.claude, 40), opencode: str(v.opencode, 40) },
    service: j.service ? { status: str(j.service.status, 10), detail: str(j.service.detail, 300) } : null,
    listens: j.listens ? { host: str(j.listens.host, 100), port: num(j.listens.port) } : null,
    // The figures a room is read from (src/operator/room.mjs) are typed strictly: Number(null) is 0, which would read
    // as an idle computer with room.
    load: Array.isArray(j.load) ? j.load.slice(0, 3).map(typed) : null,
    cpus: typed(j.cpus),
    memory: j.memory && typeof j.memory === 'object' ? { total: typed(j.memory.total), available: typed(j.memory.available) } : null,
    disks: Array.isArray(j.disks) ? j.disks.slice(0, 8).map(answerDisk) : [],
    own: pickOwn(j.own),
  };
}

/** The server feature: GET /api/health (the page here, or the token of a hub that controls this computer). */
export function healthFeature(ctx, opts = {}) {
  // POST /api/health/line: one check's line, rebuilt here from this computer's own checks (./healthline.mjs), from the
  // same look the reader's Health read got (a hub of this version asks both online: index.mjs relay).
  const line = healthLineRoute(ctx, { checks: (req, q) => localChecks({ ...opts, offline: !onlineFor(ctx, req, q) }), name: defaultHubLabel, tokenId: opts.tokenId || null });
  // ?units=1: only the names of its failed background jobs (a hub reads them every 30 minutes: setup/userunits.mjs).
  const units = async () => ({ hoprig: 'health', units: (await failedHere(opts.parts).catch(() => [])).map((u) => u.unit) });
  const answer = (req, q) => (q && q.get && q.get('units') === '1' ? (opts.units || units)() : q && q.get && q.get('room') === '1' ? roomHealth(opts) : localHealth({ ...opts, offline: !onlineFor(ctx, req, q) }));
  return { name: 'health', routes: [['GET', /^\/api\/health$/, (req, m, q) => answer(req, q)], line] };
}
