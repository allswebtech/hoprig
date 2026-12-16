// "Helpers run on" (with "Lead model" on): the coding tool's own helpers of a chat run on another provider than its lead.
// Only an API key or a gateway can take them: the chat's process talks to the router (src/router.mjs, the /via/ address),
// which sends a helper's request there with that provider's own key. A subscription's key is never attached by Hoprig, so
// a subscription (or a key that is a subscription token) cannot run helpers of another sign-in's chat: "Use other
// providers" does that as a session of its own. The record: { provider, models?: { runner?, coder?, thinker? } }.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAutoSwitch, limitedProfiles, usableOrder } from '../autoswitch.mjs';
import { claudeDir, stateDir } from '../paths.mjs';
import { sessionMap } from '../providers/sessionmap.mjs';
import { lastChecks } from '../router/facts.mjs';
import { billedLogin, routerSessions } from '../routerstate.mjs';
import { isSubscriptionToken } from '../secretenv.mjs';
import { NAME_RE, listProfiles, readProfile, servesTools } from '../profiles.mjs';
import { MODEL_RE, knownModelsFor, modelProblem } from './catalog.mjs';
import { labelsOf } from './others.mjs';
import { KINDS, TIERS, pickTiers, servedTier } from './tiers.mjs';

export const HELPERS_LABEL = 'Helpers run on';
export const HELPERS_NEED_LEAD = 'Helpers are Lead model\'s: turn Lead model on first.';
export const KIND_IDS = Object.freeze(KINDS.kinds.map((k) => k.id));
/** Why a Claude sign-in cannot take helpers, in the list (after its label and " · "). */
export const SIGNIN_WHY = 'a Claude sign-in: only Claude Code signed in as it can use it, so it cannot run helpers of this chat. Tick it under Use other providers: a part then runs there as a session of its own.';
/** The same from the server (the settings route, the router's 503). */
export const signinRefusal = (label) => `Helpers cannot run on ${label} inside this chat: a Claude sign-in is used only by Claude Code signed in as it. Tick ${label} under Use other providers: a part then runs there as a session of its own.`;
export const NO_HELPERS_PROVIDER = 'You have no API key or gateway provider for Claude Code, so helpers run on this chat\'s provider.';

const serves = (p) => !!p && servesTools(p).includes('claude');
/**
 * A key provider whose key Hoprig may send: an API key or a gateway, never a subscription token pasted as a key. Also the
 * main computer's key or gateway row (src/hubprov/rows.mjs): a chat here may lead on it, and the router already sends
 * requests there with a key of its own for that row, so helpers on it send nothing the lead does not. Its sign-in row never.
 */
export const takesHelpers = (p) => !!p && p.kind === 'api' && serves(p) && !isSubscriptionToken(p.env && p.env.ANTHROPIC_API_KEY) && !isSubscriptionToken(p.env && p.env.ANTHROPIC_AUTH_TOKEN);
const labelOf = (p) => p.label || p.name;

/**
 * The providers "Helpers run on" lists for a chat on `own`: every other one that serves Claude Code (the main computer's
 * rows too), with `can` and, where it cannot, `why`. → [{ name, label, paid, limited, can, why }]
 */
export function helperProviders(own, { now = Date.now() } = {}) {
  const limited = limitedProfiles(now);
  const list = listProfiles().filter((p) => p.name !== own && serves(p));
  const labels = labelsOf(list); // a main computer's row with the label of another one gets its computer's name
  return list.map((p) => {
    const can = takesHelpers(p);
    const l = limited[p.name];
    return { name: p.name, label: labels.get(p.name), paid: p.paid === true || billedLogin(p), limited: l ? { until: l.until || null, ...(l.model ? { model: l.model } : {}) } : null, can, why: can ? null : SIGNIN_WHY };
  });
}

/**
 * A clean "Helpers run on" for a chat on `own` (an error in plain words for a bad one): null for none, for absent, or for
 * the chat's own provider with no model chosen. Each model named is in that provider's list as known now. On the chat's
 * own provider the helpers run in its own process, as the lead does: no other key is sent, so only the models chosen
 * count (lead.mjs puts each in its kind's place).
 */
export function cleanHelpers(v, own = null) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v) || typeof v.provider !== 'string' || !NAME_RE.test(v.provider)) throw new Error('Helpers is { provider, models } with a provider name');
  for (const k of Object.keys(v)) if (k !== 'provider' && k !== 'models') throw new Error(`"${k}" is not part of helpers`);
  if (v.provider === own) {
    const p = readProfile(own);
    const models = p ? modelsOf(p, v.models) : {};
    return Object.keys(models).length ? { provider: p.name, models } : null;
  }
  const p = readProfile(v.provider);
  if (!p || !serves(p)) throw new Error(`there is no provider "${v.provider}" that serves Claude Code`);
  if (!takesHelpers(p)) throw new Error(signinRefusal(labelOf(p)));
  const models = modelsOf(p, v.models);
  return { provider: p.name, ...(Object.keys(models).length ? { models } : {}) };
}

/** The models named for the kinds, each checked against provider `p`'s list (an error in plain words). → { kind: id } */
function modelsOf(p, given) {
  const models = {};
  if (given === undefined || given === null) return models;
  if (typeof given !== 'object' || Array.isArray(given)) throw new Error('the helpers\' models are { runner, coder, thinker }');
  for (const [k, id] of Object.entries(given)) {
    if (!KIND_IDS.includes(k)) throw new Error(`"${k}" is not a kind of helper (${KIND_IDS.join(', ')})`);
    if (id === null || id === '') continue;
    const why = modelProblem(p, id);
    if (why) throw new Error(`${labelOf(p)}: ${why}`);
    models[k] = id;
  }
  return models;
}

/** "Helpers run on" as an old record or a hand-edited file may hold it: the shape only, never an error. */
export function helpersOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.provider !== 'string' || !NAME_RE.test(v.provider)) return null;
  const models = v.models && typeof v.models === 'object' && !Array.isArray(v.models)
    ? Object.fromEntries(Object.entries(v.models).filter(([k, id]) => KIND_IDS.includes(k) && typeof id === 'string' && MODEL_RE.test(id)))
    : {};
  return { provider: v.provider, ...(Object.keys(models).length ? { models } : {}) };
}

// ---- the route file of a chat's start (M3): what the router reads to send a helper's request on ----

export const SUBAGENT_MODEL_LINE = 'This computer sets CLAUDE_CODE_SUBAGENT_MODEL, so every helper runs on that model and stays on this chat\'s provider.';

/**
 * Is CLAUDE_CODE_SUBAGENT_MODEL set for a process started with `env` in folder `cwd`? In that environment, or in the
 * "env" of a settings file Claude Code reads there: its own folder's settings.json (CLAUDE_CONFIG_DIR of `env`, else
 * this computer's), and the folder's .claude/settings.json and .claude/settings.local.json. An organisation's managed
 * settings are not read here.
 */
export function subagentModelSet(env, cwd) {
  if (env && typeof env.CLAUDE_CODE_SUBAGENT_MODEL === 'string' && env.CLAUDE_CODE_SUBAGENT_MODEL !== '') return true;
  return settingsEnvSet('CLAUDE_CODE_SUBAGENT_MODEL', env, cwd);
}

/** Is variable `name` set in the "env" of a settings file Claude Code reads for a process started with `env` in `cwd`? */
function settingsEnvSet(name, env, cwd) {
  const files = [path.join((env && env.CLAUDE_CONFIG_DIR) || claudeDir(), 'settings.json')];
  if (typeof cwd === 'string' && cwd) files.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  for (const f of files) {
    try {
      const x = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (x && x.env && typeof x.env === 'object' && typeof x.env[name] === 'string' && x.env[name] !== '') return true;
    } catch {
      /* no such file, or not settings: nothing set there */
    }
  }
  return false;
}

export const OWN_ADDRESS_LINE = 'A Claude Code settings file here sets ANTHROPIC_BASE_URL, which wins over the address Hoprig starts the chat with: this chat and its helpers go where that file says, so the helpers cannot run on another provider.';

/**
 * Does a settings file Claude Code reads (the same files as subagentModelSet) set ANTHROPIC_BASE_URL in its "env"?
 * Claude Code applies that env after the one Hoprig starts it with, so the route's address (the router) is never used,
 * and a helper set on another provider would run on that address and its key with nothing said.
 */
export const settingsAddressSet = (env, cwd) => settingsEnvSet('ANTHROPIC_BASE_URL', env, cwd);

/**
 * Why a chat on provider `name` cannot lead through the router, or '': a key provider whose key is a Claude sign-in
 * (a subscription token pasted as a key) runs straight to its provider, because the router never passes such a key on.
 */
export function leadRouteProblem(name) {
  const p = typeof name === 'string' && name !== 'auto' ? readProfile(name) : null;
  if (!p || p.kind !== 'api' || !p.env || !(isSubscriptionToken(p.env.ANTHROPIC_API_KEY) || isSubscriptionToken(p.env.ANTHROPIC_AUTH_TOKEN))) return '';
  const label = labelOf(p);
  return `Helpers stay on this chat's provider: the key of ${label} is a Claude sign-in, and Hoprig never passes one on, so this chat runs straight to ${label}.`;
}
export const routesDir = () => path.join(stateDir(), 'routes');
const ROUTE_RE = /^[0-9a-f]{32}\.json$/;
const BARE = /^(haiku|sonnet|opus|fable)$/;
const rank = (t) => TIERS.indexOf(t);

/** The model of provider `p` for a kind of tier `tier`: one of its own list that it serves at that tier or above, or null. */
function fallModel(p, tier, checks) {
  const view = knownModelsFor(p);
  if (!['endpoint', 'subscription'].includes(view.source)) return null;
  const picked = pickTiers({ models: view.models.filter((m) => !BARE.test(m.id)) }, p);
  for (const t of TIERS.slice(rank(tier))) {
    const id = picked[t];
    const s = id ? servedTier(id, p, { check: checks[p.name] }) : null;
    if (s && rank(s.tier) >= rank(tier)) return id;
  }
  return null;
}

/**
 * The route of chat `chat` ({ id, profile }) for plan `plan` (leadPlan with `helpers`), at a start: `identity` is the
 * provider the process runs as (an Auto chat's /as/<name>). Written to <state>/routes/<id>.json (600), a new random id
 * each time. Names only, never a key or an address. → { id, file, route } or null (no helpers' provider in the plan).
 */
export function routeFor(chat, plan, { identity = chat.profile } = {}) {
  if (!plan || !plan.can || !plan.helpers || !plan.agents) return null;
  const own = chat.profile !== 'auto' ? readProfile(chat.profile) : null;
  // The chat's provider may rename models inside Claude Code ("Use these names for every session", modelOverrides):
  // a helper's request then carries the renamed name. Both are keyed, so an older Claude Code that renames nothing matches too.
  const over = (own && sessionMap(own).overrides) || {};
  const kindOf = {}; // the name Claude Code sends → the kind (the higher kind where two share a model)
  for (const k of KINDS.kinds) {
    const a = plan.agents[`hoprig-${k.id}`];
    if (!a || typeof a.model !== 'string') continue;
    for (const n of new Set([a.model, over[a.model]].filter(Boolean))) kindOf[n] = k.id;
  }
  const checks = lastChecks();
  // The tier a name really runs at on the helpers' provider (a kind whose tier it lacks fell to a lower model): a provider
  // of the fall needs that tier, never more than the kind's own.
  const hp = readProfile(plan.helpers.provider);
  const tierOfKind = Object.fromEntries(KINDS.kinds.map((k) => [k.id, k.tier]));
  const need = (name, kind) => {
    const s = hp ? servedTier(name, hp, { check: checks[hp.name] }) : null;
    return s && rank(s.tier) < rank(tierOfKind[kind]) ? s.tier : tierOfKind[kind];
  };
  // At the helpers' provider's limit: the person's own settings decide. Carry on off: no other provider.
  const fall = [];
  if (getAutoSwitch().enabled) {
    for (const n of usableOrder()) {
      if (n === plan.helpers.provider) continue;
      const q = readProfile(n);
      if (!q || !takesHelpers(q)) continue; // never a subscription, the chat's own sign-in neither
      const models = {};
      for (const [name, kind] of Object.entries(kindOf)) {
        const m = fallModel(q, need(name, kind), checks);
        if (m) models[name] = m;
      }
      if (Object.keys(models).length) fall.push({ provider: n, models });
    }
  }
  const id = crypto.randomBytes(16).toString('hex');
  const route = { v: 1, chat: chat.id, lead: chat.profile === 'auto' ? 'auto' : chat.profile, pinned: chat.profile !== 'auto', helpers: { provider: plan.helpers.provider, models: kindOf }, fall };
  fs.mkdirSync(routesDir(), { recursive: true, mode: 0o700 });
  const file = path.join(routesDir(), `${id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(route)}\n`, { mode: 0o600 });
  return { id, file, route };
}

/** The providers a route's fall may name (routeFor asks each its model list): none while Carry on is off. */
export const fallNames = (helpers) => (getAutoSwitch().enabled ? usableOrder().filter((n) => n !== helpers && takesHelpers(readProfile(n))) : []);

/** A route ends with its process (and with its chat): its file goes. */
export function dropRoute(file) {
  if (typeof file === 'string' && ROUTE_RE.test(path.basename(file))) fs.rmSync(file, { force: true });
}

/** At the dashboard's start: the routes of an earlier run of it are of processes that ended with it: removed. */
export function sweepRoutes() {
  let names = [];
  try {
    names = fs.readdirSync(routesDir());
  } catch {
    return;
  }
  for (const n of names) if (ROUTE_RE.test(n)) fs.rmSync(path.join(routesDir(), n), { force: true });
}

/** The /via/ address of a route on the router's `url` for a process that runs as `identity` (an Auto chat's own address is given). */
export function viaAddress(url, routeId, identity, base = '') {
  const m = /^(.*)\/as\/([^/]{1,64})$/.exec(String(base || ''));
  return m ? `${m[1]}/via/${routeId}/as/${m[2]}` : `${url}/via/${routeId}/as/${identity}`;
}

// ---- what the chat shows (M5): who answered each helper, and one line when the helpers left their provider ----

/** A provider's label for the page: its own label, else its name (one that is gone is said by name). */
export function providerLabel(name) {
  const p = typeof name === 'string' && NAME_RE.test(name) ? readProfile(name) : null;
  return p ? labelOf(p) : String(name || '');
}

/**
 * The router's note of conversation `id` (router-sessions.json, src/router.mjs): { lead (the provider of its main
 * thread), parts: { <agent id>: provider }, helpers: { from, to, why, until } | null }. Names only.
 */
export function helperNotesOf(id, now = Date.now()) {
  const s = typeof id === 'string' ? routerSessions(now)[id] : null;
  const parts = s && s.parts && typeof s.parts === 'object' ? Object.fromEntries(Object.entries(s.parts).filter(([k, p]) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && typeof p === 'string' && NAME_RE.test(p))) : {};
  const h = s && s.helpers && typeof s.helpers === 'object' && typeof s.helpers.from === 'string' ? s.helpers : null;
  return { lead: s && typeof s.profile === 'string' ? s.profile : null, parts, helpers: h ? { from: h.from, to: typeof h.to === 'string' ? h.to : null, why: String(h.why || ''), until: Number.isFinite(h.until) ? h.until : null } : null };
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
// The router's note names the limit mark's own reason (autoswitch.mjs: 'rate_limit' from an answer, 'limit' by hand).
const leftWhy = (why, until, withTime) => (why === 'limit' || why === 'rate_limit' ? `reached its limit${withTime && until ? ` until ${clock(until)}` : ''}` : why === 'auth' ? 'needs a sign-in' : 'could not take them');

/** The line for a move of the helpers (`move`: helperNotesOf's helpers), or null. */
export function helpersMoveLine(move, { carryOn = getAutoSwitch().enabled } = {}) {
  if (!move || !move.from) return null;
  const from = providerLabel(move.from);
  if (move.to) {
    const p = readProfile(move.to);
    const paid = p && (p.paid === true || billedLogin(p)) ? ' (billed by use)' : '';
    return `Helpers go on under ${providerLabel(move.to)}${paid}: ${from} ${leftWhy(move.why, move.until, false)}.`;
  }
  return `Helpers stopped: ${from} ${leftWhy(move.why, move.until, true)}, and ${carryOn ? 'no other provider of your order can take them now' : 'Carry on with the next provider is off'}.`;
}

/**
 * At a turn's end of chat `c` (where the chat reads who answered): one line when its helpers left their provider, once
 * per change, never per request. → true when a line was written.
 */
export function noteHelpers(c) {
  try {
    if (!c || !c.lead || !c.helpers || !c.conversationId) return false;
    const move = helperNotesOf(c.conversationId).helpers;
    const key = move ? JSON.stringify([move.from, move.to, move.why, move.until]) : null;
    if (key === (c.helpersSaid || null)) return false;
    c.helpersSaid = key;
    const line = helpersMoveLine(move);
    if (!line) return false;
    c.push({ kind: 'notice', level: move.to ? 'info' : 'warning', text: line });
    return true;
  } catch {
    return false;
  }
}
