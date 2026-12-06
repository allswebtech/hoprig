// Moved mode, the small part: has this computer handed Hoprig over? (docs/MOVE.md). Kept apart from moved.mjs so that the
// automations, the server's gate and the relay can ask it without loading the bundle, the keys and the gateway code.
import { loadConfig } from '../config.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

/** { label, id, at, epoch } when this computer handed Hoprig over, else null. */
export function movedMode(cfg = null) {
  try {
    const m = (cfg || loadConfig()).movedTo;
    return m && typeof m === 'object' && typeof m.label === 'string' ? m : null;
  } catch {
    return null;
  }
}

export const dateWords = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The one sentence of every refusal in moved mode. */
export const movedWords = (m) => `Hoprig moved to ${m.label} on ${dateWords(m.at)}. This computer is no longer your hub.`;

/** Throws 409 { code: 'moved' } with that sentence when this computer handed Hoprig over. */
export function refuseIfMoved(cfg = null) {
  const m = movedMode(cfg);
  if (m) throw fail(409, movedWords(m), 'moved');
}

/**
 * The hub acts that moved mode refuses, by route: a session or chat start, a schedule or a rule, and every command sent
 * on to another computer (the relay at /m/<computer>/) except the follow notices, which are the one duty an old hub keeps.
 * (The Auto switch is refused inside POST /api/settings, where it is set.)
 */
export const MOVED_REFUSES = [
  ['POST', /^\/api\/sessions$/], ['POST', /^\/api\/chats$/], ['POST', /^\/api\/automation\/(schedules|settings)$/], ['POST', /^\/api\/hubprov\/(switch|[a-z0-9][a-z0-9_-]{0,31}\/keep)$/],
  ['POST', /^\/m\/[^/]+\/(?!api\/follow\/notice(\?|$))/], ['GET', /^\/m\/[^/]+\/(?!api\/follow\/notice(\?|$))/], ['PUT', /^\/m\/[^/]+\/(?!api\/follow\/notice(\?|$))/], ['DELETE', /^\/m\/[^/]+\/(?!api\/follow\/notice(\?|$))/],
];

/** The refusal for this request in moved mode, or null: { status, body }. */
export function movedGate(method, path, cfg = null) {
  const m = movedMode(cfg);
  if (!m || !MOVED_REFUSES.some(([k, re]) => k === method && re.test(path))) return null;
  return { status: 409, body: { error: movedWords(m), code: 'moved' } };
}
