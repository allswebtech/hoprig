// The auto-compact window of a session Hoprig starts, by the provider it starts on: Claude Code summarises the
// conversation as its context nears this many tokens. By default Hoprig writes none, for any provider: every model
// keeps its own window. `compactWindow` in Hoprig's config.json is the owner's choice alone:
//
//   "compactWindow": 300000                               the built-in gateway's providers compact at 300000
//   "compactWindow": { "gateway": 300000, "sub": 200000 } the same, and the provider "sub" at 200000
//   "compactWindow": { "gateway": "off" }                 the built-in gateway keeps the model's own (also null)
//
// A provider's own name comes first, then "gateway" for a provider of the built-in gateway (on this computer, from a
// linked computer or a main computer's row: gatewaypriority.mjs and gateway/remoteuse.mjs know it, never a label). A
// provider he did not name gets nothing. A value that is no whole number from 100000 to below 1000000, nor "off" or
// null, counts as not given. The window goes into the session's own settings file (the --settings file), never into
// the owner's Claude Code settings.
//
// What Claude Code does with it (read in the programs of 2.1.330, 2.1.336 and 2.1.337): the window is the variable
// CLAUDE_CODE_AUTO_COMPACT_WINDOW if set, else the setting `autoCompactWindow` (top level, or per model under
// `modelSettings`), merged over the layers user, project, local, flag (--settings), managed: a LATER layer wins, so a
// value in our flag file would beat the owner's own user or project value. So the key is written only where the owner
// named no window himself: not in the session's environment, not in his user, project or local settings (/autocompact
// writes `modelSettings` there), not with --autocompact. Claude Code's own `autoCompactWindowsCache` (.claude.json)
// comes from its server's answer at start, not from him, and is not read. A model with a smaller window: Claude Code
// takes the smaller of the two.
//
// A helper (a --agents definition) has its own `autoCompactWindow`, which only lowers the window it would inherit from
// the session (the definition's schema says so since 2.1.330). A helper whose requests go to another provider than the
// lead's gets that provider's window there (helperAgents).

import fs from 'node:fs';
import path from 'node:path';
import { claudeVersionKnown } from './claudecode.mjs';
import { claudeDir } from './paths.mjs';
import { readProfile } from './profiles.mjs';
import { QUEUED_ID, queuedGateway } from './addons/gatewaypriority.mjs';
import { remoteUse } from './gateway/remoteuse.mjs';
import { compareVersions } from './setup/system.mjs';

// The built-in gateway's window when the owner names none: a number, or null (the model's own). Shipped as null.
export const GATEWAY_WINDOW = null;
// The oldest program the resolution above was read in; an older or unknown Claude Code gets nothing.
export const COMPACT_SINCE = '2.1.330';
const MIN = 100000; // Claude Code's own floor for the setting
const MAX = 1000000; // a window this large is no early compaction: Claude Code's own default then
const OFF = Symbol('off');

// One value of the config: a window, OFF (the model's own), or undefined (not given or not usable).
const valueOf = (v) => (v === null || v === 'off' ? OFF : Number.isSafeInteger(v) && v >= MIN && v < MAX ? v : undefined);

/** Whether provider `p` (a profile) is one of the built-in gateway: on this computer, a main computer's row, or shared by another computer. */
export function isGatewayProvider(p, cfg) {
  if (!p || !p.env) return false;
  if (queuedGateway(p, cfg)) return true;
  const use = remoteUse(p);
  return !!use && use.gateway === QUEUED_ID;
}

/**
 * The provider a session starts on, as a profile: `p` itself, the profile of that name, or for Auto mode the account it
 * runs as (its profile's `identity`, or the /as/<name> of its address in `env`). null when it is not known.
 */
export function startProvider(p, env = {}) {
  try {
    if (p && typeof p === 'object') return p.router ? (p.identity ? readProfile(p.identity) : null) : p;
    if (typeof p !== 'string' || !p) return null;
    if (p !== 'auto') return readProfile(p);
    const m = /\/as\/([^/]{1,64})$/.exec(String((env && env.ANTHROPIC_BASE_URL) || ''));
    return m ? readProfile(m[1]) : null;
  } catch {
    return null;
  }
}

/** The window for provider `p` (a profile) from Hoprig's config, or null for the model's own. `gatewayDefault`: for tests. */
export function windowFor(cfg, p, { gatewayDefault = GATEWAY_WINDOW } = {}) {
  if (!p) return null;
  const c = cfg && cfg.compactWindow;
  const gateway = isGatewayProvider(p, cfg);
  let v;
  if (c && typeof c === 'object' && !Array.isArray(c)) {
    if (typeof p.name === 'string' && Object.hasOwn(c, p.name)) v = valueOf(c[p.name]);
    if (v === undefined && gateway && Object.hasOwn(c, 'gateway')) v = valueOf(c.gateway);
  } else if (gateway && c !== undefined) v = valueOf(c);
  if (v === undefined) v = gateway ? (valueOf(gatewayDefault) ?? OFF) : OFF;
  return v === OFF ? null : v;
}

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
// A settings object that names a window: top level, or for any model.
const names = (s) => !!s && typeof s === 'object' && (s.autoCompactWindow !== undefined || Object.values(s.modelSettings && typeof s.modelSettings === 'object' ? s.modelSettings : {}).some((m) => m && typeof m === 'object' && m.autoCompactWindow !== undefined));

// The project settings Claude Code reads for a session in `cwd`: its .claude folder, and those of the folders above up to
// the repository's top (reading one too many only makes Hoprig write less, never more).
function projectFiles(cwd) {
  const out = [];
  let d = path.resolve(cwd || '.');
  for (let i = 0; i < 40; i++) {
    out.push(path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json'));
    const up = path.dirname(d);
    if (fs.existsSync(path.join(d, '.git')) || up === d) break;
    d = up;
  }
  return out;
}

/** Whether the owner named a window himself for a session with this environment, folder and arguments. */
export function ownWindow({ env = process.env, cwd = process.cwd(), args = [] } = {}) {
  if (String(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW ?? '').trim()) return true;
  if (args.some((a) => a === '--autocompact' || String(a).startsWith('--autocompact='))) return true;
  const dir = env.CLAUDE_CONFIG_DIR || claudeDir();
  if (names(readJson(path.join(dir, 'settings.json')))) return true;
  return projectFiles(cwd).some((f) => names(readJson(f)));
}

// The window to write for provider `p`: null for a provider without one, an owner with a window of his own, or a Claude
// Code that may not read it. A version its place does not tell is asked only here, when a window would be written
// (claudeVersionKnown: once per program, kept, never waited for; `knownVersion` for tests).
function windowToWrite({ cfg, version, env, cwd, args, provider, gatewayDefault, bin, knownVersion = claudeVersionKnown }) {
  const n = windowFor(cfg, provider, { gatewayDefault });
  if (!n || ownWindow({ env, cwd, args })) return null;
  const v = version || knownVersion({ ...(bin ? { bin } : {}), ...(env ? { env } : {}) });
  return v && compareVersions(v, COMPACT_SINCE) >= 0 ? n : null;
}

/**
 * What goes into the settings file of a session that starts on `provider` (a profile, see startProvider):
 * { autoCompactWindow } when that provider has a window, the Claude Code surely reads it and the owner named none
 * himself; else {}.
 */
export function compactSettings({ cfg, version, env, cwd, args, provider = null, gatewayDefault, bin, knownVersion } = {}) {
  const n = windowToWrite({ cfg, version, env, cwd, args, provider, gatewayDefault, bin, knownVersion });
  return n ? { autoCompactWindow: n } : {};
}

/**
 * The --agents definitions `agents` of a lead whose helpers' requests go to provider `provider` (a profile): each with
 * that provider's window, under the same rules as a session's; `agents` as they are when it has none.
 */
export function helperAgents(agents, { cfg, version, env, cwd, args, provider = null, gatewayDefault, bin, knownVersion } = {}) {
  const n = agents && typeof agents === 'object' ? windowToWrite({ cfg, version, env, cwd, args, provider, gatewayDefault, bin, knownVersion }) : null;
  return n ? Object.fromEntries(Object.entries(agents).map(([k, a]) => [k, { ...a, autoCompactWindow: n }])) : agents;
}
