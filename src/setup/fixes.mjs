// The doctor's fixes: for each check, what fixes it, how safe that is, and when it may run.
//
//   repair: { id, class, when }   on every check (null when it is fine)
//     class  self   by itself: only Hoprig's own files and processes, and it can be undone
//            ask    asks once: one question for all of them together
//            owner  only you: a password, a sign-in, sudo, a file of yours; the doctor gives the exact line
//            info   nothing to do (a rule, a note)
//            update the update does it (hoprig update), not the doctor
//     when   now    the thing is broken anyway, so nothing that works is cut
//            quiet  it restarts something running work uses: it waits for a quiet moment
//
// A repair id is a kind, or a kind and its object after a colon (gateway-restart:<gateway id>). A check's repair that
// names its object in a field instead (the gateway's checks: `gateway`, `unit`) gets it after the colon here, so the
// fixes of two gateways stay two. The gateway's kinds are the gateway update's (src/addons/gatewayupdate.mjs
// runGatewayRepair). A check that knows its own fix sets `repair` itself; the rest get theirs here, by their id.
//
// A fix that restarts the dashboard never runs inside the dashboard's own process tree (its terminal, an App chat):
// that would end the very process doing it. There it is handed on: the dashboard runs it itself (Health → Fix) at a
// quiet moment through its detached restart helper. The dashboard calls runFixes with `ops` of its own for that.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { binFile, configDir, profilesDir, stateDir } from '../paths.mjs';
import { SHIPPED } from '../addons/gateways.mjs';

export const CLASSES = ['self', 'ask', 'owner', 'info', 'update'];
export const WAIT_STEP_MS = 5000;
export const repair = (id, cls, when = null) => ({ id, class: cls, when });

// The products a check belongs to. Coding kits, projects and skills are folded: shown only when a line fails.
const CLAUDE_IDS = new Set(['claude', 'login', 'profiles', 'ownendpoint', 'rules', 'claude-doctor', 'claude-updater']);
const FOLDED_GROUPS = new Set(['Coding tools', 'Projects', 'Skills']);
// The shipped gateway is a product of its own here, by its id and title in the add-ons' table (gateways.mjs SHIPPED).
export const GATEWAY_PRODUCT = SHIPPED[0].id;
export const PRODUCTS = { hoprig: 'Hoprig', [GATEWAY_PRODUCT]: SHIPPED[0].title, claude: 'Claude Code', computer: 'The computer for coding' };

export function productOf(c) {
  if (c.product && PRODUCTS[c.product]) return c.product;
  const id = String(c.id || '');
  if (id === `gateway-${GATEWAY_PRODUCT}` || id.startsWith(`gateway-${GATEWAY_PRODUCT}-`)) return GATEWAY_PRODUCT;
  if (CLAUDE_IDS.has(id)) return 'claude';
  if (FOLDED_GROUPS.has(c.group)) return 'computer';
  return 'hoprig';
}

export const folded = (c) => productOf(c) === 'computer' && c.status !== 'fail';

// The computer's own lines (pcsetup/status.mjs, its group "system": operating system, disks, memory, swap, clock):
// shown with Hoprig's, but a mark of none of the products in the doctor's first line. An operating system update
// that waits made the line say "Hoprig 0.4.28 !" while Hoprig was up to date (11 Dec 2026).
const COMPUTER_LINE = /^(os|disk-\d+|memory|swap|pressure|clock|projects-left-out|optional-windows)$/;
export const computerLine = (c) => COMPUTER_LINE.test(String(c.id || ''));

/** Hoprig's own background jobs (the dashboard, its gateways, its timers): only these are restarted by the doctor. */
export const ownUnit = (u) => /^hoprig[A-Za-z0-9@._-]*\.(service|timer)$/.test(String(u));

/** The repair of a check that sets none itself, from its id and what it says. null: nothing to do. */
export function repairOf(c, facts = {}) {
  if (c.repair !== undefined) {
    const r = c.repair;
    const obj = r && (r.unit || r.gateway);
    return r && obj && !String(r.id).includes(':') ? { ...r, id: `${r.id}:${obj}` } : r;
  }
  if (c.status === 'ok') return null;
  const id = String(c.id || '');
  const detail = String(c.detail || '');
  const fix = String(c.fix || '');
  const owner = () => repair(id, fix ? 'owner' : 'info');
  if (c.status === 'info') return fix ? repair(id, 'info') : null;
  switch (id) {
    case 'command':
      // A wrapper that is missing or points to a Node.js or Hoprig that is gone: written again (localbin.mjs).
      return /starts another Hoprig/.test(detail) ? owner() : repair('command', 'self', 'now');
    case 'dir-config': case 'dir-profiles': case 'dir-state':
      return c.status === 'warn' ? repair('dirs-private', 'self', 'now') : owner();
    case 'service':
      if (/^not installed/.test(detail)) return repair('service-install', 'ask', 'quiet');
      if (/^installed but/.test(detail)) return repair('service-start', 'self', 'now');
      return owner();
    case 'service-files': return repair('service-files', 'self', 'quiet');
    case 'port':
      if (/^not running/.test(detail)) return facts.serviceInstalled ? repair('dashboard-restart', 'self', 'now') : repair('service-install', 'ask', 'quiet');
      return owner();
    case 'access':
      if (/--access local/.test(fix)) return repair('access-local', 'ask', 'quiet');
      if (/service install/.test(fix)) return repair('dashboard-listen', 'self', 'quiet');
      return owner();
    case 'password': return repair('password', 'self', 'now');
    case 'pty': return facts.ptyBuildable ? repair('pty', 'self', 'quiet') : owner();
    case 'router': return repair('router', 'self', 'quiet');
    case 'claude':
      if (/^not installed/.test(detail)) return repair('claude-install', 'self', 'now');
      if (/does not run$/.test(detail)) {
        // By itself only with the version it had (never latest: the 24-hour wait is the updates' own).
        const had = /claude install (\d+\.\d+\.\d+)$/.exec(fix);
        return had ? repair(`claude-reinstall:${had[1]}`, 'self', 'now') : owner();
      }
      if (/not on PATH/.test(detail)) return repair('claude-path', 'self', 'now');
      if (/is available/.test(detail)) return repair('claude-update', 'update');
      return owner();
    case 'profiles': {
      const hidden = /^"([^"]+)"/.exec(detail);
      if (hidden && /command word/.test(detail)) return repair(`profiles-rename:${hidden[1]}`, 'ask', 'now');
      if (/^none yet/.test(detail)) return repair('profiles-sub', 'self', 'now');
      return owner();
    }
    case 'ownendpoint': return /could not be read/.test(detail) ? owner() : repair('ownendpoint', 'ask', 'now');
    default:
  }
  if (id.startsWith('unit:')) return ownUnit(id.slice(5)) ? repair(`unit-restart:${id.slice(5)}`, 'self', 'now') : owner();
  // A gateway's lines (gatewaycheck.mjs), until they carry their own repair.
  const gw = /^gateway-([a-z][a-z0-9-]{0,30}?)(?:-(copy|data|health))?$/.exec(id);
  if (gw) {
    const [, g, part] = gw;
    if (!part) return repair(`gateway-restart-quiet:${g}`, 'self', 'quiet'); // listens beyond this computer on a server
    if (part === 'copy') {
      if (c.status === 'fail' && /addons install/.test(fix) && !/sudo/.test(fix)) return repair(`gateway-install-pin:${g}`, 'self', 'now');
      if (/global copy/.test(detail)) return repair(`gateway-own-copy:${g}`, 'ask', 'quiet');
      return owner();
    }
    if (part === 'health' && /health route/.test(detail)) return repair(`gateway-restart:${g}`, 'self', 'now');
    return owner();
  }
  return owner();
}

/** Every check with its `product` and `repair`. `facts`: { serviceInstalled, ptyBuildable } for the ids that need them. */
export function withRepairs(results, facts = {}) {
  return results.map((c) => ({ ...c, product: productOf(c), repair: repairOf(c, facts) }));
}

/**
 * The fixes the checks ask for, by class: { self, ask, owner } (each [check], one per repair id). Folded lines (kits,
 * projects, skills) count only when they fail; information and updates are not fixes.
 */
export function fixPlan(results) {
  const plan = { self: [], ask: [], owner: [] };
  const seen = new Set();
  for (const c of results) {
    const r = c.repair;
    if (!r || !plan[r.class] || c.status === 'ok' || folded(c)) continue;
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    plan[r.class].push(c);
  }
  return plan;
}

// ---------- running them ----------

/** Hoprig's own command as a child of this one: { ok, said }. In a terminal its lines go straight to it. */
export function hoprigCommand(args, { tty = false, env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [binFile(), ...args], { env, stdio: tty ? 'inherit' : ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ ok: false, said: e.message }));
    // Its words only when it failed: the doctor says what was done in its own line.
    child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, said: out.trim().split('\n').slice(-2).join(' ').slice(0, 300) || `it ended with exit code ${code}` }));
  });
}

/**
 * A quiet moment for a restart of the dashboard: no chat turn running, and no session that a restart would end (with
 * tmux the sessions go on; without it, and on Windows, every session is a terminal of the dashboard). `runs`: the run
 * records with chats (readRuns).
 */
export function dashboardQuiet(runs, { tmux = true, platform = process.platform } = {}) {
  const live = (runs || []).filter((r) => r && r.status !== 'ended');
  const chats = live.filter((r) => r.kind === 'chat' && r.status === 'working').length;
  const held = platform === 'win32' || !tmux ? live.filter((r) => r.kind !== 'chat').length : 0;
  const why = [chats && `${chats} chat${chats === 1 ? ' is' : 's are'} working`, held && `${held} session${held === 1 ? ' runs' : 's run'} in the dashboard's own terminal`].filter(Boolean);
  return { quiet: !why.length, why: why.join(', ') };
}

/** The real operations; a test or the dashboard hands in its own. */
export function realOps({ sys = {}, tty = false } = {}) {
  const env = sys.env || process.env;
  const platform = sys.platform || process.platform;
  const gw = async () => import('../addons/gatewayupdate.mjs');
  return {
    tty,
    // Their own words would repeat the doctor's line; they are kept for a failure only (`said`).
    hop: (args) => hoprigCommand(args, { tty: false, env }),
    service: async (sub) => {
      const { service } = await import('../server/service/index.mjs');
      const { log, error } = console;
      const said = [];
      console.log = console.error = (...m) => said.push(m.join(' '));
      try {
        const code = await service(sub, platform, { env, lingerNote: false });
        if (code !== 0 && said.length) error(said.slice(-2).join('\n'));
        return code;
      } finally {
        Object.assign(console, { log, error });
      }
    },
    serviceRuns: async () => (await import('../server/service/index.mjs')).serviceInstalled(platform, { env }),
    // Inside the dashboard's own process tree: its terminal, an App chat, or something they started.
    inside: async () => !!(await (await import('../server/takeover.mjs')).refusedFromInside()),
    // The dashboard service runs for another state folder than this Hoprig's ({ state, gone }), or null.
    otherDashboard: async () => dashboardOfOther({ platform, run: async (argv) => (await import('./system.mjs')).capture(argv, { env, timeout: 10_000 }) }),
    quiet: async () => {
      const { readRuns } = await import('./userunits.mjs');
      return dashboardQuiet(readRuns({ chats: true }), { tmux: !!sys.tmux, platform });
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    run: async (argv, opts = {}) => (await import('./system.mjs')).capture(argv, { env, ...opts }),
    claudeInstall: async (version, opts) => (await import('../claudecode.mjs')).claudeInstallVersion(version, opts),
    gateway: {
      // One fix of the gateway's (GATEWAY_KINDS) → { ok, said }: the gateway update's own (gatewayupdate.mjs runGatewayRepair).
      repair: async (kind, arg, onLine) => (await gw()).runGatewayRepair(kind, { ...(kind === 'gateway-disable-other' ? { unit: arg } : { gateway: arg }), onLine }),
      // Whether the gateway may be restarted now: nothing in flight and no session here working on it.
      quiet: async (id) => (await gw()).gatewayQuiet(id).catch(() => ({ quiet: false, why: 'not known' })),
    },
  };
}

/**
 * The state folder the running dashboard service serves, when it is not this Hoprig's: { state, gone } (ownstate.mjs), or
 * null (it is this one's, none runs, or it cannot be told: not Linux, no systemd). Read from its main process (systemd's
 * MainPID, then that process's environment). `run(argv)` → { ok, stdout }.
 */
export async function dashboardOfOther({ platform = process.platform, run, stateOf } = {}) {
  if (platform !== 'linux' || typeof run !== 'function') return null;
  const { UNIT } = await import('../server/service/systemd.mjs');
  const r = await run(['systemctl', '--user', 'show', '--property=MainPID', '--value', UNIT]).catch(() => null);
  const pid = Number(String(r?.stdout || '').trim());
  if (!r?.ok || !Number.isInteger(pid) || pid <= 0) return null;
  const { otherState } = await import('../ownstate.mjs');
  return (stateOf || otherState)({ pid });
}

// The fixes that act on a program of this user found by its unit name or port, which every Hoprig of the user shares,
// also one started with another HOME, config or state folder: the dashboard service, Hoprig's background units, the
// gateways. Run only by the Hoprig whose state folder the running dashboard serves (dashboardOfOther).
const sharedKind = (id) => Boolean(KINDS[kindOf(id)]?.restarts || KINDS[kindOf(id)]?.gateway || kindOf(id) === 'unit-restart');

const said = (r, fallback) => (r && (r.said || r.why || r.error || r.sentence)) || fallback;
const asResult = (r, ok = 'done') => (r && typeof r === 'object' ? { ok: r.ok !== false && !r.error, said: said(r, r.ok === false ? 'it did not succeed' : ok), ...(r.waits ? { waits: true } : {}) } : { ok: !!r, said: r ? ok : 'it did not succeed' });

/** What each kind does. `restarts`: it restarts the dashboard (never from inside it). */
export const KINDS = {
  command: { restarts: false, run: async (_, { sys }) => {
    const { ensureCommand } = await import('./localbin.mjs');
    const r = ensureCommand({ home: sys.env?.HOME || undefined, platform: sys.platform, shell: sys.env?.SHELL || '' });
    return { ok: true, said: r.did?.length ? r.did.join(', ') : 'the command was there already' };
  } },
  'dirs-private': { restarts: false, run: async () => {
    const done = [];
    for (const d of [configDir(), profilesDir(), stateDir()]) {
      try {
        const st = fs.statSync(d);
        if ((st.mode & 0o077) && (typeof process.getuid !== 'function' || st.uid === process.getuid())) {
          fs.chmodSync(d, 0o700);
          done.push(path.basename(d));
        }
      } catch {
        /* not there: nothing to make private */
      }
    }
    return { ok: true, said: done.length ? `only you can read ${done.join(', ')} now (chmod 700)` : 'they were private already' };
  } },
  password: { restarts: false, run: async (_, { ops }) => {
    const file = path.join(configDir(), 'dashboard-password.txt');
    const r = await ops.hop(['passwd', '--generate', file]);
    return r.ok ? { ok: true, said: `a password was made and kept in ${file} (only you can read it)` } : asResult(r);
  } },
  'service-install': { restarts: true, run: async (_, { ops }) => asResult(await ops.hop(['service', 'install']), 'installed and started') },
  'service-start': { restarts: true, run: async (_, { ops }) => ({ ok: (await ops.service('start')) === 0, said: 'started' }) },
  'service-files': { restarts: true, run: async (_, { ops }) => asResult(await ops.hop(['service', 'install']), 'written again and restarted') },
  'dashboard-restart': { restarts: true, run: async (_, { ops }) => ({ ok: (await ops.service('restart')) === 0, said: 'restarted' }) },
  'dashboard-listen': { restarts: true, run: async (_, { ops }) => ({ ok: (await ops.service('restart')) === 0, said: 'restarted with its settings' }) },
  'access-local': { restarts: true, run: async (_, { ops }) => {
    const { saveConfig } = await import('../config.mjs');
    saveConfig({ server: { host: '127.0.0.1' } }); // what `hoprig setup --access local` writes
    return { ok: (await ops.service('restart')) === 0, said: 'it listens on this computer only now' };
  } },
  pty: { restarts: true, run: async (_, { ops, sys, restartLater }) => {
    const { appRoot, ptyRepairArgv, ptyState, ptyWorksNow } = await import('./checks.mjs');
    const r = await ops.run(ptyRepairArgv(ptyState(), sys.platform, sys.env), { cwd: appRoot(), timeout: 600_000 });
    const works = r.ok ? await (ops.ptyWorks || ptyWorksNow)() : { ok: false, why: String(r.stderr || '').trim().split('\n').pop() };
    if (!works.ok) return { ok: false, said: `it did not build: ${works.why || 'no words'}` };
    // The dashboard loaded the module when it started: it takes the built one with a restart (one that comes later in
    // this run does it).
    if (restartLater) return { ok: true, said: 'built; the dashboard loads it at its restart below' };
    const running = ops.serviceRuns ? await ops.serviceRuns() : true;
    // The build took minutes: a look again at the quiet moment before the restart.
    const q = running && ops.quiet ? await ops.quiet() : null;
    if (q && !q.quiet) return { ok: true, said: `built; the dashboard loads it at its next restart (not restarted now: ${q.why})` };
    if (running) await ops.service('restart');
    return { ok: true, said: running ? 'built; the dashboard was restarted to load it' : 'built', restarted: running };
  } },
  router: { restarts: false, run: async () => {
    const { diskVersion, ensureRouter, routerNow } = await import('../router.mjs');
    await ensureRouter({ say: () => {} }); // replaces an older router when it carries no request (replaceDue)
    const now = await routerNow();
    return now?.version === diskVersion() && !now.other ? { ok: true, said: `replaced; it is ${now.version} now` } : { ok: false, waits: true, said: 'it carries a request now: it is replaced at the next idle moment' };
  } },
  'unit-restart': { restarts: false, run: async (unit, { ops }) => {
    if (!ownUnit(unit)) return { ok: false, said: 'not a background job of Hoprig\'s: left alone' };
    const r = await ops.run(['systemctl', '--user', 'restart', unit], { timeout: 30_000 });
    return { ok: r.ok, said: r.ok ? 'restarted once' : `it did not start: ${String(r.stderr || '').trim().split('\n').pop() || 'no words'}` };
  } },
  'claude-install': { restarts: false, run: async (_, { onLine }) => asResult(await (await import('../claudecode.mjs')).claudeInstall({ onLine }), 'installed') },
  'claude-reinstall': { restarts: false, run: async (version, { ops, onLine }) => asResult(await ops.claudeInstall(version, { onLine }), `installed again at ${version}`) },
  'claude-path': { restarts: false, run: async (_, { sys }) => {
    const { resolveClaude } = await import('../claudecode.mjs');
    const { saveConfig } = await import('../config.mjs');
    const found = resolveClaude({ env: sys.env });
    if (!found) return { ok: false, said: 'Claude Code was not found' };
    saveConfig({ claudeBin: found.path });
    return { ok: true, said: `its full path is kept in the settings (${found.path})` };
  } },
  'claude-updates-on': { restarts: false, run: async () => {
    const { loadConfig, saveConfig } = await import('../config.mjs');
    const { cleanUpdateSettings, readUpdateSettings } = await import('../automation/updates.mjs');
    saveConfig({ updates: cleanUpdateSettings({ itemModes: { claude: 'auto' } }, readUpdateSettings(loadConfig())) });
    return { ok: true, said: 'Hoprig updates Claude Code at quiet moments now' };
  } },
  'profiles-sub': { restarts: false, run: async () => {
    const made = (await import('../menu.mjs')).ensureFirstProfile({ quiet: true });
    return { ok: true, said: made ? 'made the provider "sub" for this computer\'s Claude sign-in' : 'a provider was there already' };
  } },
  'profiles-rename': { restarts: false, run: async (name) => {
    const { validName } = await import('../profiles.mjs');
    const from = path.join(profilesDir(), `${name}.env`);
    const to = path.join(profilesDir(), `${name}-provider.env`);
    if (!/^[a-z0-9_-]{1,40}$/.test(name) || !validName(`${name}-provider`)) return { ok: false, said: 'not a provider name' };
    if (fs.existsSync(to)) return { ok: false, said: `${path.basename(to)} is there already: rename it by hand` };
    fs.renameSync(from, to);
    return { ok: true, said: `renamed to ${name}-provider (undo: mv ${to} ${from})` };
  } },
  // Hoprig's own skill (overview.mjs ownSkillCheck): its copy is replaced only with the owner's yes when it was asked.
  'skill-hoprig': { restarts: false, run: async (_, { check }) => (await import('../skillhub/hub.mjs')).refreshOwnSkill({ overwriteLocal: check?.repair?.class === 'ask' }) },
  ownendpoint: { restarts: false, run: async (_, { check }) => {
    // Only the file as the look saw it (its stamp): one changed since is left for a look again.
    const r = (await import('../codetools/ownsettings.mjs')).removeOwnEndpoint({ stamp: check?.stamp });
    return r.ok ? { ok: true, said: `the address was taken out of Claude Code's settings; a copy is kept (${r.backup})` } : { ok: false, said: r.why };
  } },
};
// The gateway's fixes (lane A's GATEWAY_REPAIRS), each run through ops.gateway.repair.
export const GATEWAY_KINDS = ['gateway-install-pin', 'gateway-own-copy', 'gateway-restart', 'gateway-restart-quiet', 'gateway-service-rewrite', 'gateway-service-takeover', 'gateway-disable-other'];
for (const k of GATEWAY_KINDS) KINDS[k] = { restarts: false, gateway: true, run: async (arg, { ops, onLine }) => asResult(await ops.gateway.repair(k, arg, onLine), 'done') };

// The order fixes run in: those that restart nothing first, then the build of the terminal module, then the ones that
// write the service (each restarts the dashboard), then a plain restart, which one of those makes needless.
const STAGE = { pty: 1, 'service-install': 2, 'service-files': 2, 'service-start': 2, 'access-local': 2, 'dashboard-restart': 3, 'dashboard-listen': 3 };
const RESTARTERS = new Set(['service-install', 'service-files', 'service-start', 'access-local', 'dashboard-restart', 'dashboard-listen']);
const PLAIN_RESTART = new Set(['dashboard-restart', 'dashboard-listen', 'service-start']);
export const fixOrder = (ids) => [...new Set(ids)].map((id, i) => ({ id, i })).sort((a, b) => (STAGE[kindOf(a.id)] || 0) - (STAGE[kindOf(b.id)] || 0) || a.i - b.i).map((x) => x.id);

const kindOf = (id) => String(id).split(':')[0];
const argOf = (id) => (String(id).includes(':') ? String(id).slice(String(id).indexOf(':') + 1) : null);

/**
 * Run the fixes `ids` → [{ id, ok, said, waits? }], in the order given. `results`: the checks they came from (their
 * repair says the class and when; without them a kind's own is used). `yes`: true, or the ids of the *asks once*
 * class the person said yes to; *only you*, information and updates are never run. `wait`: a *quiet* fix that
 * restarts the dashboard waits for a quiet moment (a terminal: Ctrl+C stops); without it, it is left for later and
 * said so. `ops`: realOps() or a stand-in.
 */
export async function runFixes(ids, { yes = false, onLine = () => {}, results = [], ops = realOps(), sys = {}, wait = false } = {}) {
  const byId = new Map(results.filter((c) => c.repair).map((c) => [c.repair.id, c.repair]));
  const out = [];
  let inside = null;
  let other;
  let restarted = false;
  const order = fixOrder(ids);
  const runs = (id) => {
    const r = byId.get(id);
    return r && (r.class === 'self' || (r.class === 'ask' && (yes === true || (Array.isArray(yes) && yes.includes(id)))));
  };
  for (const [n, id] of order.entries()) {
    const r = byId.get(id) || null;
    const kind = KINDS[kindOf(id)];
    const say = (x) => {
      out.push({ id, ...x });
      onLine({ id, ...x });
    };
    if (!kind || !r) {
      say({ ok: false, said: kind ? 'nothing asks for it now' : 'not a fix the doctor knows' });
      continue;
    }
    if (r.class === 'ask' && !(yes === true || (Array.isArray(yes) && yes.includes(id)))) {
      say({ ok: false, skipped: true, said: 'waits for your yes' });
      continue;
    }
    if (r.class !== 'self' && r.class !== 'ask') {
      say({ ok: false, skipped: true, said: r.class === 'owner' ? 'only you can do this' : 'nothing for the doctor to do' });
      continue;
    }
    if (sharedKind(id)) {
      if (other === undefined) other = (await ops.otherDashboard?.().catch(() => null)) || null;
      if (other) {
        say({ ok: false, said: `left alone: this computer's dashboard service runs for another Hoprig state folder (${other.state}${other.gone ? ', which is gone' : ''}), not this one's (${stateDir()}); only that Hoprig restarts what it runs` });
        continue;
      }
    }
    // A gateway's quiet fix restarts the gateway every session here and on other computers goes through: in a terminal
    // its own wait (restartGatewayQuietly) says so and waits; without one it runs only when the gateway is quiet now.
    if (kind.gateway && r.when === 'quiet' && !wait) {
      const g = kindOf(id) === 'gateway-disable-other' ? null : argOf(id);
      const q = g ? await ops.gateway.quiet(g) : { quiet: true };
      if (!q.quiet) {
        say({ ok: false, waits: true, said: `waits for a quiet moment of the gateway (${q.why})` });
        continue;
      }
    }
    if (kind.restarts) {
      inside ??= await ops.inside();
      if (inside) {
        say({ ok: false, handed: true, said: 'not here: it restarts the dashboard this runs in. Press Fix on Health, or run hop doctor in a terminal of its own' });
        continue;
      }
      if (r.when === 'quiet') {
        let q = await ops.quiet();
        if (!q.quiet && !wait) {
          say({ ok: false, waits: true, said: `waits for a quiet moment (${q.why})` });
          continue;
        }
        if (!q.quiet) onLine({ id, waiting: true, said: `Waiting for a quiet moment: ${q.why}. Ctrl+C stops.` });
        while (!q.quiet) {
          await ops.sleep(WAIT_STEP_MS);
          q = await ops.quiet();
        }
      }
    }
    // One restart of the dashboard per run: a plain restart after one that already happened has nothing left to do.
    if (restarted && PLAIN_RESTART.has(kindOf(id))) {
      say({ ok: true, said: 'restarted above' });
      continue;
    }
    const restartLater = order.slice(n + 1).some((x) => RESTARTERS.has(kindOf(x)) && runs(x));
    try {
      const res = await kind.run(argOf(id), { ops, sys, restartLater, check: results.find((c) => c.repair?.id === id) || null, onLine: (l) => onLine({ id, line: String(l) }) });
      if (res && res.ok !== false && (RESTARTERS.has(kindOf(id)) || res.restarted)) restarted = true;
      say(res);
    } catch (e) {
      say({ ok: false, said: String(e?.message || e).split('\n')[0] });
    }
  }
  return out;
}
