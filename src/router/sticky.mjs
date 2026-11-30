// A conversation that stays (design E, section 4, rule 1): the router keeps, per conversation, the provider it is on, its
// model, when its last request started and how long its cache marks live (read from the request itself), and asks that
// record first. Pure: no file, no clock of its own, no network. The router (src/router.mjs) and the stand-in replay
// (test/router/sticky-policy.mjs) call the same `decide`.

export const MARK_LIFE = Object.freeze({ short: 5 * 60_000, long: 60 * 60_000 });
const TIE_KEEP = 20; // R3: the provider a conversation is on wins a tie within this many points once its cache is gone anyway

const blocksOf = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const contentOf = (m) => (m && Array.isArray(m.content) ? m.content : []);

/** How long the cache marks of this request live: one hour when any mark says ttl 1h (Claude Code asked for it), else five minutes. */
export function markLifeMs(json) {
  if (!json || typeof json !== 'object') return MARK_LIFE.short;
  const long = (b) => b && typeof b === 'object' && b.cache_control && b.cache_control.ttl === '1h';
  const parts = [blocksOf(json.tools), blocksOf(json.system), ...(Array.isArray(json.messages) ? json.messages.map(contentOf) : [])];
  return parts.some((list) => list.some(long)) ? MARK_LIFE.long : MARK_LIFE.short;
}

/**
 * Does this request start a turn? Its last message is the person's (or Hoprig's own) text, not the result of a tool: a
 * request inside a loop of tool calls ends with a tool result. Only such a request may be moved to another provider
 * (a limit apart).
 */
export function isTurnStart(json) {
  const list = json && Array.isArray(json.messages) ? json.messages : null;
  if (!list || !list.length) return false;
  const last = list[list.length - 1];
  if (!last || last.role !== 'user') return false;
  return !contentOf(last).some((b) => b && b.type === 'tool_result');
}

/** The record of one conversation: { provider, model, startedAt (ms), lifeMs }. */
export const recordOf = ({ provider, model = null, startedAt, lifeMs = MARK_LIFE.short }) => ({ provider, model, startedAt, lifeMs });

/** Is the cache of this conversation still alive at `now`? (Its life counts from the start of the last request.) */
export const isWarm = (rec, now) => Boolean(rec) && Number.isFinite(rec.startedAt) && now - rec.startedAt <= (rec.lifeMs || MARK_LIFE.short);

/** The conversations the router knows, newest kept: a small map by session id. */
export function createConversations(max = 500) {
  const map = new Map();
  return {
    get: (id) => map.get(id) || null,
    note(id, rec) {
      map.delete(id);
      map.set(id, rec);
      while (map.size > max) map.delete(map.keys().next().value);
    },
  };
}

/**
 * Which provider takes this request.
 *   mode      'order' (My order: the first of the order that can) or 'choose' (Hoprig chooses)
 *   order     the names this request may go to, in the person's order
 *   current   the provider the conversation is on (null: a conversation that starts here)
 *   turnStart the request starts a turn (isTurnStart)
 *   warm      its cache is alive (isWarm)
 *   refused   names that cannot take it now (at their limit, or refused it just now)
 *   choose(running) -> the result of src/router/choose.mjs for the providers of `order` (only called in 'choose')
 * Returns { to: name | null, rule }: 'stay' (the conversation stays), 'turn' (My order: back to the first at a turn start),
 * 'S' (it starts), 'L' (its provider cannot take it: a limit), 'W' (at a turn start its provider no longer passes the
 * filters), 'C' (its cache is gone and another provider is clearly better). Nothing moves inside a loop of tool calls.
 */
export function decide({ mode, order, current = null, turnStart = false, warm = false, refused = new Set(), choose }) {
  const may = (n) => n != null && order.includes(n) && !refused.has(n);
  const first = order.find((n) => !refused.has(n)) ?? null;
  const here = may(current);
  if (here && !turnStart) return { to: current, rule: 'stay' };
  if (mode !== 'choose') {
    if (here) return { to: first, rule: first === current ? 'stay' : 'turn' };
    return { to: first, rule: current != null ? 'L' : 'S' };
  }
  // A lower tier comes only from the person's order when no Claude provider can take the work, and choose() says it in
  // its sentence (E7): it is taken then (rather than the first of the order, which may be lower still), marked `lower`.
  const pick = (r) => (r && r.chosen && may(r.chosen.id) ? r.chosen.id : null);
  // A running conversation never moves to a lower tier: that is for a start or a limit only.
  const same = (r) => (r && r.lowerTier ? null : pick(r));
  const lowered = (r, to) => (r && r.lowerTier && r.chosen && r.chosen.id === to ? { lower: true, sentence: r.sentence } : {});
  if (here) {
    if (warm) {
      const r = choose(true);
      if (r && r.how === 'stay') return { to: current, rule: 'stay' };
      const to = same(r);
      return to && to !== current ? { to, rule: 'W' } : { to: current, rule: 'stay' };
    }
    const r = choose(false);
    const to = same(r);
    if (!to || to === current) return { to: current, rule: 'stay' };
    const mine = (r.left || []).find((x) => x.id === current);
    const best = (r.left || []).find((x) => x.id === to);
    if (mine && best && mine.score !== null && best.score !== null && best.score - mine.score <= TIE_KEEP) return { to: current, rule: 'stay' };
    return { to, rule: 'C' };
  }
  const r = choose(false);
  const to = pick(r);
  return { to: to ?? first, rule: current != null ? 'L' : 'S', ...lowered(r, to) };
}
