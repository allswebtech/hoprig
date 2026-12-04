// "Helpers run on" in the router (src/router.mjs): a chat's process talks to it under /via/<route id>/as/<provider>,
// which names a small route file of that chat (<state>/routes/<id>.json, written at its start, names only, never a key
// or an address). A model request of a helper of Claude Code (it carries x-claude-code-agent-id) that asks for one of
// the route's model names goes to the helpers' provider, then to the providers of `fall` in order, each with its own
// model name for that kind and, through upstreamRequest, its own key. Everything else of a pinned route goes to the
// provider it runs as and is never moved; a route that is not pinned is Auto as before. Pure, except the reading of a
// route file.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { isSubscriptionToken } from '../secretenv.mjs';

const ID = /^[0-9a-f]{32}$/;
const NAME = /^[a-z0-9_-]{1,32}$/;
const KINDS = new Set(['runner', 'coder', 'thinker']);
export const PARTS_MAX = 500; // the newest helpers of a session whose provider is kept

/** The folder of the route files, and the file of route `id`. */
export const routesDir = () => path.join(stateDir(), 'routes');
export const routeFileOf = (id) => path.join(routesDir(), `${id}.json`);

/** "/via/<32 hex>/<rest>" → { id, rest } or null. */
export function parseVia(rest) {
  const m = /^\/via\/([^/]*)(\/.*)?$/.exec(String(rest || ''));
  if (!m) return null;
  return { id: m[1], rest: m[2] || '', good: ID.test(m[1]) };
}

const modelName = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && !/[\s\0]/.test(v);

/**
 * A route file's content made safe: { v, chat, lead, pinned, helpers: { provider, models: { name: kind } }, fall: [{
 * provider, models: { name: model } }] } or null when it is not a route.
 */
export function cleanRoute(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  const h = raw.helpers;
  if (!h || typeof h !== 'object' || !NAME.test(String(h.provider || '')) || !h.models || typeof h.models !== 'object') return null;
  const models = Object.fromEntries(Object.entries(h.models).filter(([n, k]) => modelName(n) && KINDS.has(k)));
  if (!Object.keys(models).length) return null;
  const fall = (Array.isArray(raw.fall) ? raw.fall : [])
    .filter((f) => f && typeof f === 'object' && NAME.test(String(f.provider || '')) && f.provider !== h.provider && f.models && typeof f.models === 'object')
    .map((f) => ({ provider: f.provider, models: Object.fromEntries(Object.entries(f.models).filter(([n, m]) => n in models && modelName(m))) }))
    .filter((f, i, all) => Object.keys(f.models).length && all.findIndex((x) => x.provider === f.provider) === i);
  return {
    v: 1, chat: typeof raw.chat === 'string' ? raw.chat.slice(0, 64) : '', lead: typeof raw.lead === 'string' ? raw.lead : '',
    pinned: raw.pinned === true, helpers: { provider: h.provider, models }, fall,
  };
}

/** Route files read again when they changed (size and time), else from memory. read(id) → route | null. */
export function routeReader(fileOf = routeFileOf) {
  const seen = new Map();
  return {
    read(id) {
      if (!ID.test(String(id || ''))) return null;
      let st;
      try {
        st = fs.statSync(fileOf(id));
      } catch {
        seen.delete(id);
        return null;
      }
      const old = seen.get(id);
      if (old && old.size === st.size && old.mtimeMs === st.mtimeMs) return old.route;
      let route = null;
      try {
        route = cleanRoute(JSON.parse(fs.readFileSync(fileOf(id), 'utf8')));
      } catch {
        /* half written or not a route: none */
      }
      if (seen.size > 200) seen.clear();
      seen.set(id, { size: st.size, mtimeMs: st.mtimeMs, route });
      return route;
    },
  };
}

/** The model name of a helper's request that the route sends elsewhere, or '' (not a helper, or not one of its names). */
export function helperModel(route, { agent, model }) {
  if (!route || !agent || typeof model !== 'string') return '';
  return Object.hasOwn(route.helpers.models, model) ? model : '';
}

/** A provider the router may send a helper's request to with a key of its own: an API key or a gateway, no subscription token. */
export const mayCarry = (p) => !!(p && p.kind === 'api' && p.env && (p.env.ANTHROPIC_API_KEY || p.env.ANTHROPIC_AUTH_TOKEN)
  && !isSubscriptionToken(p.env.ANTHROPIC_API_KEY) && !isSubscriptionToken(p.env.ANTHROPIC_AUTH_TOKEN));

/**
 * Where a helper's request for `model` may go, in order: [{ profile, model }]. The helpers' provider first (with the
 * name as it came), then `fall`, each with its own name for that kind; a provider of `fall` only when `ok(profile)`
 * (it may carry a key of its own or is the chat's own identity, and is not billed by use while that is off).
 * `profiles`: listProfiles(). The helpers' provider is checked by the caller (helpersProblem).
 */
export function helperTargets(route, model, profiles, ok = () => true) {
  const find = (n) => profiles.find((p) => p.name === n) || null;
  const own = find(route.helpers.provider);
  const out = own ? [{ profile: own, model }] : [];
  for (const f of route.fall) {
    const p = find(f.provider);
    if (p && f.models[model] && ok(p)) out.push({ profile: p, model: f.models[model] });
  }
  return out;
}

/** The sentence of a helpers' provider that is a Claude sign-in (M7): the router's 503, the settings route's refusal. */
export const helpersRefused = (label) => `Helpers cannot run on ${label} inside this chat: a Claude sign-in is used only by Claude Code signed in as it. Tick ${label} under Use other providers: a part then runs there as a session of its own.`;

/** Why the helpers' provider of a route cannot take a helper's request: '' when it can. */
export function helpersProblem(profile, label = profile ? profile.label || profile.name : '') {
  if (!profile) return 'gone';
  return mayCarry(profile) ? '' : helpersRefused(label);
}

/** The session's note of who answered each helper: the newest PARTS_MAX, the newest last. */
export function notePart(parts, agent, provider) {
  const next = { ...(parts && typeof parts === 'object' ? parts : {}) };
  if (next[agent] === provider) return null; // nothing new
  delete next[agent];
  next[agent] = provider;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - PARTS_MAX))) delete next[k];
  return next;
}

/**
 * The session's note of a change of the helpers' provider: { from, to (null: none could take them), why, until } when
 * they did not run on it; undefined when they did (no note). Returns the next value, or the old one when nothing changed.
 */
export function noteMove(old, { from, to, why, until }) {
  if (to === from) return undefined;
  const next = { from, to: to || null, why: why || 'down', until: Number.isFinite(until) ? until : null };
  return old && old.from === next.from && old.to === next.to && old.why === next.why && old.until === next.until ? old : next;
}
