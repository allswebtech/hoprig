// The review cards a page was shown (POST /api/connectors/review, routes-look.mjs), kept 30 minutes in memory so that
// Add (routes-own.mjs) takes only a review's id and a card's number and adds exactly what was shown. Nothing here runs
// or reads a file. A card:
//   { def: { kind: 'program', command, args } | { kind: 'address', url, transport: 'http' | 'sse' },
//     secrets: [{ name, label, where, header, prefix } | { name, label, where, env }], signin: boolean,
//     title, for, source: { how, package, version, repo, reviewed }, name (the name proposed) }
import crypto from 'node:crypto';

export const REVIEW_MS = 30 * 60_000;
const kept = new Map(); // id → { at, cards }

/** Keep the cards of one review → its id. `now`: the clock (tests). */
export function keepReview(cards, now = Date.now()) {
  for (const [id, r] of kept) if (now - r.at > REVIEW_MS) kept.delete(id);
  const id = `r_${crypto.randomBytes(9).toString('hex')}`;
  kept.set(id, { at: now, cards: (Array.isArray(cards) ? cards : []).slice(0, 20) });
  return id;
}

/** Card `n` of review `id`, or null when it is not known or older than 30 minutes. */
export function reviewCard(id, n, now = Date.now()) {
  const r = typeof id === 'string' ? kept.get(id) : null;
  if (!r || now - r.at > REVIEW_MS) return null;
  if (!Number.isInteger(n) || n < 0 || n >= r.cards.length || (r.used && r.used.has(n))) return null;
  return r.cards[n];
}

/** Card `n` of review `id` was added: it is used up; the review goes once every card of it is (a paste of several). */
export function useCard(id, n) {
  const r = kept.get(id);
  if (!r) return;
  r.used = r.used || new Set();
  r.used.add(n);
  if (r.used.size >= r.cards.length) kept.delete(id);
}

/** A review is used up once a card of it was added. */
export const dropReview = (id) => void kept.delete(id);
