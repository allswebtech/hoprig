// The auto-compact window of a session Hoprig starts, by the provider it starts on: Claude Code summarises the
// conversation as its context nears this many tokens. Hoprig chooses no window by itself, for any provider: with no
// `compactWindow` in its config.json this module writes nothing, and Claude Code compacts at its own default (since
// 2.1.336 about 400,000 tokens for the current models, measured from 367,000 to 443,000, also for a model's [1m] form)
// or at a window the owner set in his own Claude Code settings. `compactWindow` is the owner's choice per provider:
//
//   "compactWindow": 300000                               the built-in gateway's providers compact at 300000
//   "compactWindow": { "gateway": 300000, "sub": 200000 } the same, and the provider "sub" at 200000
//   "compactWindow": { "sub": "off" }                     "sub" compacts at Claude Code's own default (also null)
//   "compactWindow": { "gateway": 300000, "others": "off" } every provider not named by itself or as "gateway": "off"
//
// A provider's own name comes first, then "gateway" for a provider of the built-in gateway (on this computer, from a
// linked computer or a main computer's row: gatewaypriority.mjs and gateway/remoteuse.mjs know it, never a label),
// then "others". A value that is no whole number from 100000 to below 1000000, nor "off" or null, counts as not given
// (the next key is read). A provider the config does not name gets nothing written: a window of the owner's own
// applies there, else Claude Code's default.
//
// What Claude Code does with it (read in the programs of 2.1.330, 2.1.336 and 2.1.337; measured on 2.1.339 and 2.1.340
// with get_context_usage): the window is the variable CLAUDE_CODE_AUTO_COMPACT_WINDOW if set, else the setting
// `autoCompactWindow` (top level, or per model under `modelSettings`), merged over the layers user, project, local,
// flag (--settings), managed: a later layer wins. The variable may come from the process environment or from a
// settings file's own `env` block, and the `env` of the flag file beats both the process and the owner's user
// settings; an empty value counts as not set. So where the config names a value for the session's provider, the
// session's own settings file (the --settings file) carries it so that it holds over a general line of his
// (CLAUDE_CODE_AUTO_COMPACT_WINDOW in his user settings reaches every session):
//
//   a number n      { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '' }, autoCompactWindow: n }   measured: n, source settings
//   "off" or null   { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '' } }                         measured: what a session without
//                   the line gets (2.1.339, 2.1.340: 400000, source experiment, after the first request of a conversation
//                   still below it; 1000000, source model-default, before it or on a resume already past it)
//
// "off" adds no number of Hoprig's: an `autoCompactWindow` in his own Claude Code settings (/autocompact writes one)
// still applies then, else Claude Code's own default. His --autocompact on the start itself stands above the number:
// Claude Code reads the variable before it, so the emptied variable alone is written then, and his --autocompact
// applies. For a provider not named nothing is written, so there, as in a plain terminal, a set variable stands above
// --autocompact. The owner's Claude Code settings are never written.
//
// A helper (a --agents definition) has its own `autoCompactWindow`, which only lowers the window it would inherit from
// the session (the definition's schema says so since 2.1.330). A helper whose requests go to another provider than the
// lead's gets that provider's number there (helperAgents), only where the owner named no window himself, as before.

import fs from 'node:fs';
import path from 'node:path';
import { claudeVersionKnown } from './claudecode.mjs';
import { claudeDir } from './paths.mjs';
import { readProfile } from './profiles.mjs';
import { QUEUED_ID, queuedGateway } from './addons/gatewaypriority.mjs';
import { remoteUse } from './gateway/remoteuse.mjs';
import { compareVersions } from './setup/system.mjs';

// The built-in gateway's window when the owner names none: a number, or null (none: Claude Code's default). Shipped as null.
export const GATEWAY_WINDOW = null;
// The oldest program the resolution above was read in; an older or unknown Claude Code gets nothing.
export const COMPACT_SINCE = '2.1.330';
const MIN = 100000; // Claude Code's own floor for the setting
const MAX = 1000000; // a window this large is no early compaction: Claude Code's own default then
const OFF = Symbol('off');

// One value of the config: a window, OFF (none: Claude Code's default), or undefined (not given or not usable).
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

// The catch-all key of `compactWindow`: every provider not named by its own name nor, for the built-in gateway's, as "gateway".
export const OTHERS = 'others';

/**
 * What Hoprig's config names for provider `p` (a profile): { named: true, n } with n a window or null ("off": Claude
 * Code's own default), or { named: false, n: null } where it names nothing usable for it. Keys: its own name, then
 * "gateway" for the built-in gateway's, then "others"; one number alone names the built-in gateway's.
 */
export function windowChoice(cfg, p) {
  if (!p) return { named: false, n: null };
  const c = cfg && cfg.compactWindow;
  const gateway = isGatewayProvider(p, cfg);
  const given = c && typeof c === 'object' && !Array.isArray(c)
    ? [typeof p.name === 'string' ? p.name : null, gateway ? 'gateway' : null, OTHERS].filter((k) => k !== null && Object.hasOwn(c, k)).map((k) => c[k])
    : gateway && c !== undefined ? [c] : [];
  for (const raw of given) {
    const v = valueOf(raw);
    if (v !== undefined) return { named: true, n: v === OFF ? null : v };
  }
  return { named: false, n: null };
}

/** The window for provider `p` (a profile) from Hoprig's config, or null for none (Claude Code's default). `gatewayDefault`: for tests. */
export function windowFor(cfg, p, { gatewayDefault = GATEWAY_WINDOW } = {}) {
  if (!p) return null;
  const c = windowChoice(cfg, p);
  if (c.named) return c.n;
  const d = valueOf(gatewayDefault);
  return isGatewayProvider(p, cfg) && d !== undefined && d !== OFF ? d : null;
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
  if (autocompactArg(args)) return true;
  const dir = env.CLAUDE_CONFIG_DIR || claudeDir();
  if (names(readJson(path.join(dir, 'settings.json')))) return true;
  return projectFiles(cwd).some((f) => names(readJson(f)));
}

// Whether the Claude Code of this start surely reads what is written. A version its place does not tell is asked only
// when something would be written (claudeVersionKnown: once per program, kept, never waited for; `knownVersion` for tests).
function reads({ version, env, bin, knownVersion = claudeVersionKnown }) {
  const v = version || knownVersion({ ...(bin ? { bin } : {}), ...(env ? { env } : {}) });
  return !!v && compareVersions(v, COMPACT_SINCE) >= 0;
}

const autocompactArg = (args = []) => args.some((a) => a === '--autocompact' || String(a).startsWith('--autocompact='));

// The window to write for provider `p` where only a number counts (a helper, or the built-in gateway's default for a
// provider the config does not name): null for a provider without one, an owner with a window of his own, or a Claude
// Code that may not read it.
function windowToWrite({ cfg, version, env, cwd, args, provider, gatewayDefault, bin, knownVersion }) {
  const n = windowFor(cfg, provider, { gatewayDefault });
  if (!n || ownWindow({ env, cwd, args })) return null;
  return reads({ version, env, bin, knownVersion }) ? n : null;
}

/**
 * What goes into the settings file of a session that starts on `provider` (a profile, see startProvider). Where the
 * config names a value for that provider (windowChoice), the variable emptied in the file's own `env`, so a general
 * window of the owner's cannot change it, and beside it the number: { env, autoCompactWindow }, or for "off" { env }
 * alone. With --autocompact on this start the emptied variable alone, so his --autocompact applies (Claude Code reads
 * the variable before it). Nothing for a Claude Code that may not read it. Where the config names nothing for it: {}
 * (with the shipped constant), so the owner's own window, else Claude Code's default, applies.
 */
export function compactSettings({ cfg, version, env, cwd, args, provider = null, gatewayDefault, bin, knownVersion } = {}) {
  const c = windowChoice(cfg, provider);
  if (c.named) {
    if (!reads({ version, env, bin, knownVersion })) return {};
    return { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '' }, ...(c.n && !autocompactArg(args) ? { autoCompactWindow: c.n } : {}) };
  }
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
