// <configDir>/config.json. Every key is optional.
//
//   claudeBin   the Claude Code executable                      default "claude"
//   sessionDefaults  how new sessions start, each optional (lead: "Lead model" for chats and plans): default {}
//                 permissionMode  one of PERMISSION_MODES (what Claude Code may do without asking)
//                 effort          one of EFFORTS
//                 model           an alias (opus, sonnet…) or a full model name
//   claudeArgs  more arguments added to every launch (advanced)  default []
//   launcher    command the dashboard types into a tmux pane to start a session, as an array; the profile name
//               and the session arguments are appended. Default: this hoprig. Set it when you start Claude
//               through your own wrapper script.
//   server      dashboard settings (see src/server); server.notify's push address and headers are kept in a key file
//               of their own (src/notifypush.mjs) and given back here
import fs from 'node:fs';
import { configDir, configFile } from './paths.mjs';
import { ALL } from './bypassgate.mjs';
import { patiently, replaceFile, writeTmp } from './replacefile.mjs';
import { hasPush, joinPush, withoutPush, writePush } from './notifypush.mjs';

export const DEFAULTS = { claudeBin: 'claude', claudeArgs: [], sessionDefaults: {}, launcher: null, server: {} };

// The values Claude Code accepts (`claude --help`, 2.1.325).
export const PERMISSION_MODES = ['manual', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'];
// Session defaults may also name Allow everything (bypassgate.mjs ALL), which only the owner's own page start takes; no other
// list (schedules, Work, Tia, the plan and new-project starts) has it.
export const OWNER_MODES = [...PERMISSION_MODES, ALL];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// The model aliases a session may start with from the page (Claude Code resolves each to its newest model).
export const MODELS = ['opus', 'sonnet', 'haiku'];
// What an override of the model table may name (a role's file, a mission's setting): the aliases, and Fable, which a
// picker does not offer on every provider but a task may ask for (the table's top tier, src/models/kinds.json).
export const OVERRIDE_MODELS = [...MODELS, 'fable'];
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+\-[\]]{0,119}$/; // as src/server/endpoint.mjs

/** A clean copy of session defaults: unknown keys and values that Claude Code would refuse are an error. */
export function cleanSessionDefaults(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('session defaults must be an object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null || v === '' || v === undefined) continue; // "not set": Claude Code's own default
    if (k === 'permissionMode') {
      if (!OWNER_MODES.includes(v)) throw new Error(`permission mode must be one of: ${OWNER_MODES.join(', ')}`);
    } else if (k === 'effort') {
      if (!EFFORTS.includes(v)) throw new Error(`effort must be one of: ${EFFORTS.join(', ')}`);
    } else if (k === 'model') {
      if (typeof v !== 'string' || !MODEL_RE.test(v)) throw new Error('model must be a model name such as opus, sonnet or claude-opus-5-5');
    } else if (k === 'others') {
      // "Use other providers": the providers ticked for new chats and plans (src/models/others.mjs checks them at a start).
      if (!Array.isArray(v) || v.length > 10 || v.some((n) => typeof n !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(n))) throw new Error('others must be a list of provider names');
      if (!v.length) continue;
      out[k] = [...new Set(v)];
      continue;
    } else if (k === 'helpers') {
      // "Helpers run on" for new chats (src/models/helpers.mjs checks the provider and its models at a start): the shape here.
      const kinds = ['runner', 'coder', 'thinker'];
      const ok = v && typeof v === 'object' && !Array.isArray(v) && typeof v.provider === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(v.provider) && Object.keys(v).every((x) => x === 'provider' || x === 'models')
        && (v.models === undefined || v.models === null || (typeof v.models === 'object' && !Array.isArray(v.models) && Object.entries(v.models).every(([x, m]) => kinds.includes(x) && (m === null || (typeof m === 'string' && MODEL_RE.test(m))))));
      if (!ok) throw new Error('Helpers must be { provider, models } with a provider name and a model name per kind (runner, coder, thinker)');
      const models = Object.fromEntries(Object.entries(v.models || {}).filter(([, m]) => m));
      out[k] = { provider: v.provider, ...(Object.keys(models).length ? { models } : {}) };
      continue;
    } else if (k === 'lead') {
      // "Lead model" for new chats and plans (src/models/lead.mjs): only on is kept; off is the default.
      if (typeof v !== 'boolean') throw new Error('lead must be true or false');
      if (!v) continue;
    } else throw new Error(`"${k}" is not a session default`);
    out[k] = v;
  }
  return out;
}

/** The arguments the session defaults stand for. They come first, so anything given later wins. */
export function sessionArgs(cfg = loadConfig()) {
  let d;
  try {
    d = cleanSessionDefaults(cfg.sessionDefaults || {});
  } catch {
    return []; // a broken setting must not stop a session from starting; the doctor and Settings report it
  }
  return [
    ...(d.permissionMode ? ['--permission-mode', d.permissionMode === ALL ? 'bypassPermissions' : d.permissionMode] : []),
    ...(d.effort ? ['--effort', d.effort] : []),
    ...(d.model ? ['--model', d.model] : []),
  ];
}

// On Windows a file another process is replacing this moment (two dashboards saving their settings at once), or one a
// virus scan holds open for a moment, refuses a read or a replace with EPERM, EACCES or EBUSY until it lets go: such a
// step is tried again for up to a second there (src/replacefile.mjs). On other systems it runs once.
export { patiently };

export function loadConfig() {
  let raw = {};
  try {
    raw = JSON.parse(patiently(() => fs.readFileSync(configFile(), 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${configFile()}: ${e.message}`);
  }
  // A config.json an older Hoprig wrote holds the push address itself: it moves to its key file, once (a failed move
  // is tried again at the next load; the address is used as it is meanwhile).
  if (raw.server && hasPush(raw.server.notify)) {
    try {
      raw = saveConfig({ server: { notify: raw.server.notify } }, raw);
    } catch {
      /* read-only for now: the next load tries again */
    }
  }
  const cfg = { ...DEFAULTS, ...raw, server: { ...DEFAULTS.server, ...(raw.server || {}) } };
  if (!hasPush(cfg.server.notify)) {
    const n = joinPush(cfg.server.notify);
    if (n !== undefined) cfg.server.notify = n;
  }
  if (!Array.isArray(cfg.claudeArgs) || cfg.claudeArgs.some((a) => typeof a !== 'string')) {
    throw new Error(`${configFile()}: "claudeArgs" must be an array of strings`);
  }
  if (cfg.launcher !== null && (!Array.isArray(cfg.launcher) || !cfg.launcher.length || cfg.launcher.some((a) => typeof a !== 'string'))) {
    throw new Error(`${configFile()}: "launcher" must be a non-empty array of strings`);
  }
  return cfg;
}

/**
 * Merge `patch` into config.json (top-level keys; `server` is merged one level deep). File mode 600. A server.notify in
 * the patch replaces the whole setting: its push address and headers go to their key file (notifypush.mjs), the rest
 * to config.json. `was`: config.json as just read (loadConfig's move of an older file). → config.json as written
 */
export function saveConfig(patch, was = null) {
  let raw = was || {};
  if (!was) {
    try {
      raw = JSON.parse(patiently(() => fs.readFileSync(configFile(), 'utf8')));
    } catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`${configFile()}: ${e.message}`);
    }
  }
  const next = { ...raw, ...patch };
  if (patch.server) next.server = { ...(raw.server || {}), ...patch.server };
  if (patch.server && Object.hasOwn(patch.server, 'notify')) {
    writePush(patch.server.notify); // the key file first: a stop in between leaves the address in both, never in none
    next.server.notify = withoutPush(patch.server.notify);
  }
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const tmp = `${configFile()}.${process.pid}.tmp`;
  writeTmp(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  replaceFile(tmp, configFile());
  return next;
}
