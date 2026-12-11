// What this computer uses, decided from its files alone: no connection is made and no program is started. The
// doctor, the update plan and the page all ask it, so a person who never uses a gateway gets no line, no install and
// no update for it.
//
//   uses({ cfg, profiles, autoOrder, sys }) → { <shipped gateway id>: 'here' | 'remote' | null, remoteGateways:
//     [{ machine, gateway }], claude, tools, link, dashboard, gateways }
//
// The shipped gateway's key is its id in the add-ons' table (gateways.mjs SHIPPED), so the seam reads as section 3
// of the design names it.
//
// `gateways` (added to the seam): the ids of every local gateway add-on used here, the shipped one among them, so a
// gateway the owner defined himself keeps its lines too. `facts` replaces the file reads in tests.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { SHIPPED, prerunAddonId } from '../addons/gateways.mjs';
import { gatewayKeyOf, remoteUse } from '../gateway/remoteuse.mjs';
import { agentLabel, unitName } from '../addons/gatewayservice.mjs';
import { enabledToolIds } from '../codetools/index.mjs';

export const RECENT_MS = 30 * 24 * 3600_000;

/**
 * The providers as a look needs them: this computer's own, then a hub's rows by name, label and kind only. The
 * profiles' own list (profiles.mjs listProfiles) makes a key for each hub row (hubprov/rows.mjs) and keeps its hash in
 * the state folder; a look must change nothing, and it needs no key.
 */
export async function profilesSeen() {
  const { ownProfiles } = await import('../profiles.mjs');
  const own = ownProfiles();
  let rows = [];
  try {
    const { rowsFile } = await import('../hubprov/rows.mjs');
    const j = JSON.parse(fs.readFileSync(rowsFile(), 'utf8'));
    rows = Array.isArray(j && j.rows) ? j.rows : [];
  } catch {
    /* no hub rows */
  }
  const hub = rows.filter((r) => r && typeof r.name === 'string' && !own.some((o) => o.name === r.name))
    .map((r) => ({ name: r.name, label: String(r.label || ''), kind: r.signin ? 'login' : r.kind === 'openai' ? 'openai' : 'api', hub: true, env: {} }));
  return [...own, ...hub];
}
export const SHIPPED_GATEWAY = SHIPPED[0].id;
const SHIPPED_KEY_RE = new RegExp(SHIPPED[0].keyShape);

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The port of a provider's address when it is this computer's (127.0.0.1, localhost, ::1), else null. */
export function localPort(url) {
  try {
    const u = new URL(String(url || ''));
    if (!LOCAL_HOSTS.has(u.hostname)) return null;
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch {
    return null;
  }
}

/** The host name of an address (no port, no path), else null. */
export function hostName(url) {
  try {
    return new URL(String(url || '')).hostname.replace(/^\[|\]$/g, '') || null;
  } catch {
    return null;
  }
}

/**
 * The host name of the shipped gateway on another computer that a provider here points straight at, known by the
 * shape of the gateway's own API key (gateways.mjs keyShape), else null. A provider at this computer's own address is
 * the gateway here; a gateway key of Hoprig is remoteUse's; a hub's row is not this computer's.
 */
export function shippedAt(profile) {
  const env = (profile && profile.env) || {};
  if (!profile || profile.hub || !env.ANTHROPIC_BASE_URL || remoteUse(profile)) return null;
  if (!SHIPPED_KEY_RE.test(gatewayKeyOf(profile)) || localPort(env.ANTHROPIC_BASE_URL) !== null) return null;
  try {
    return /^https?:$/.test(new URL(env.ANTHROPIC_BASE_URL).protocol) ? hostName(env.ANTHROPIC_BASE_URL) : null;
  } catch {
    return null;
  }
}

const mtime = (file) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
};

/** The file reads uses() makes, each a plain fact. Tests hand in their own. */
export function fileFacts({ platform = process.platform, env = process.env } = {}) {
  return {
    // Hoprig started it lately: its pid file or its log, which every start writes.
    startedAt: (id) => Math.max(mtime(path.join(stateDir(), 'addons', `${id}.pid`)) ?? 0, mtime(path.join(stateDir(), 'addons', `${id}.log`)) ?? 0) || null,
    // Its own service is made here (systemd unit or launchd agent; Windows has none).
    serviceMade: (id) => {
      if (platform === 'win32') return false;
      const home = env.HOME || '';
      const file = platform === 'darwin'
        ? path.join(home, 'Library', 'LaunchAgents', `${agentLabel(id)}.plist`)
        : path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user', unitName(id));
      return fs.existsSync(file);
    },
    // Other computers use it through this dashboard: its sharing is on and a key was made for it.
    shared: (id, cfg) => {
      const g = cfg && cfg.gateways && typeof cfg.gateways === 'object' ? cfg.gateways : {};
      const on = !!(g.shared && g.shared[id] && g.shared[id].provider);
      return on && Array.isArray(g.keys) && g.keys.some((k) => k && k.gateway === id);
    },
    // Sessions of a coding tool in the run records (the newest start of each tool).
    toolRanAt: (runs, tool) => Math.max(0, ...(runs || []).filter((r) => (r.tool || 'claude') === tool).map((r) => Number(r.startedAt) || 0)) || null,
    fixedLink: () => fs.existsSync(path.join(stateDir(), 'addons', 'fixed-link', 'fixed.json')),
  };
}

/**
 * `gateways`: the local gateway add-ons [{ id, port }] (gateways.mjs gatewayAddons with its port); `runs`: the run
 * records, for the coding tools a session of ran lately. Both read from files by the caller.
 */
export function uses({ cfg = {}, profiles = [], autoOrder = [], sys = {}, gateways = [], runs = [], now = Date.now(), facts = fileFacts({ platform: sys.platform, env: sys.env }) } = {}) {
  const hub = cfg.hubOnly === true || (sys.env && sys.env.HOPRIG_HUB === '1');
  // A hub's rows offered here are not this computer's providers.
  const own = profiles.filter((p) => p && !p.hub);
  const ordered = new Set(Array.isArray(autoOrder) ? autoOrder : []);
  const recent = (t) => t != null && now - t < RECENT_MS;
  const usedGateways = [];
  for (const g of gateways) {
    const port = Number(g.port);
    const byProvider = (p) => prerunAddonId(p.prerun) === g.id || (Number.isInteger(port) && localPort(p.env && p.env.ANTHROPIC_BASE_URL) === port);
    // The Auto order names providers by name: one of them that is such a provider counts as the others do.
    const used = own.some(byProvider) || own.some((p) => ordered.has(p.name) && byProvider(p))
      || facts.serviceMade(g.id) || facts.shared(g.id, cfg) || recent(facts.startedAt(g.id));
    if (used) usedGateways.push(g.id);
  }
  const remoteGateways = [];
  for (const p of own) {
    const r = remoteUse(p);
    if (!r) continue;
    // A dashboard at an address is named by its host name: the address itself goes into no line (doctor --json).
    const machine = r.kind === 'linked' ? r.machine : hostName(r.url);
    if (!machine) continue;
    if (!remoteGateways.some((x) => x.machine === machine && x.gateway === r.gateway)) remoteGateways.push({ machine, gateway: r.gateway });
  }
  // A provider straight at the shipped gateway's address on another computer, known by its key: used there too, so
  // the doctor has its line when it does not answer (remoteready.mjs).
  for (const machine of own.map(shippedAt)) {
    if (machine && !remoteGateways.some((x) => x.machine === machine && x.gateway === SHIPPED_GATEWAY)) remoteGateways.push({ machine, gateway: SHIPPED_GATEWAY });
  }
  const shipped = usedGateways.includes(SHIPPED_GATEWAY) ? 'here' : remoteGateways.some((x) => x.gateway === SHIPPED_GATEWAY) ? 'remote' : null;
  let enabled = ['claude'];
  try {
    enabled = enabledToolIds(cfg);
  } catch {
    /* unreadable settings: the default, Claude Code */
  }
  const tools = [...new Set([...enabled.filter((t) => t !== 'claude'), ...['opencode', 'codex'].filter((t) => recent(facts.toolRanAt(runs, t)))])];
  const link = !!(cfg.publicLink && typeof cfg.publicLink === 'object' && cfg.publicLink.on === true) || facts.fixedLink();
  return { [SHIPPED_GATEWAY]: shipped, remoteGateways, claude: !hub && enabled.includes('claude'), tools, link, dashboard: !hub, gateways: usedGateways };
}
