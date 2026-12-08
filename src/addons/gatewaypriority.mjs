// The priority header of the shipped gateway that orders its queue by one (its SHIPPED entry, addons/gateways.mjs):
// read-only, and apart from the module that adds and removes gateways, so Tia's engine may use it.
import { readProfile } from '../profiles.mjs';
import { withCustomHeader } from '../codetools/ownsettings.mjs';
import { SHIPPED, portOf, prerunAddonId } from './gateways.mjs';

// The shipped gateway that orders its queue by a header of its own, and that header's name (in its SHIPPED entry).
const QUEUED = SHIPPED.find((g) => g.priorityHeader);
export const PRIORITY_HEADER = QUEUED.priorityHeader;
// Its id, as another computer's dashboard names it in a shared gateway's address (gateway/remoteuse.mjs).
export const QUEUED_ID = QUEUED.id;

/**
 * Provider `p` is the shipped gateway with a queue order that Hoprig sets up: its PRERUN starts it, or its address is
 * this computer's on the gateway's port. A main computer's row is when that computer says so in its list (its own
 * provider is that gateway there: hubprov/list.mjs). Any other address is not.
 */
export function queuedGateway(p, cfg) {
  if (!p || !p.env) return false;
  if (p.hub) return p.queued === true;
  if (prerunAddonId(p.prerun) === QUEUED.id) return true;
  try {
    const u = new URL(String(p.env.ANTHROPIC_BASE_URL || ''));
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && Number(u.port) === portOf(QUEUED, cfg);
  } catch {
    return false;
  }
}

/**
 * The environment of a coding tool's run on provider `name` (or its profile) with the gateway's priority header added
 * when the provider is that gateway: `interactive` for the person's own chat or session, `background` for a run with
 * nobody waiting on it. Auto mode's runs get it too: the router passes it only to such a gateway, never with a helper's
 * request (router.mjs). Any other provider: the environment as it is.
 */
/**
 * The priority header of request headers `headers` as one to pass on over the main computer's relay (hubprov/): {} when
 * there is none or it is not a plain word. Only for a provider that is that gateway (the caller checks).
 */
export function priorityOf(headers) {
  const v = headers && headers[PRIORITY_HEADER];
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? { [PRIORITY_HEADER]: v } : {};
}

export function priorityEnv(env, name, priority) {
  const p = typeof name === 'string' ? (name === 'auto' ? { auto: true } : readProfile(name)) : name;
  if (!env || !p || !(p.auto || p.router || queuedGateway(p))) return env;
  return { ...env, ANTHROPIC_CUSTOM_HEADERS: withCustomHeader(env.ANTHROPIC_CUSTOM_HEADERS, PRIORITY_HEADER, priority) };
}

