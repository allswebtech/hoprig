// The rules of design E (R1 to R5) and the decision of E8: the ONE set the router (at a turn start, the first request
// after a reply's end), the launcher (at the reply's end, its run's stopAt) and the chat (at its turn's end) ask. Pure:
// every fact comes in; no file, no clock of its own. Nothing here moves anything in the middle of a turn: the callers ask
// only at a reply's end.
//
// R1 the wall ahead: the provider in use has less left in its tightest window than the reserve: twice the median share
//    of a window one reply of this conversation took there (the last five, helpers in), FIXED_RESERVE (design A's 95%)
//    while fewer than three are measured and as its floor, plus COMPACT_RESERVE when the move ahead needs a compaction first (E8).
// R2 money: on a provider billed for every use, back to a plan account that has room and serves the work.
// R3 cold anyway: once the cache marks' life has passed, choosing again is free (src/router/sticky.mjs decide, 'C').
// R4 no way back between two plans while the provider in use has room (this set never moves plan to plan but by R1;
//    My order keeps its own way back to the first provider, built in 0.4.4: src/router/back.mjs, src/chat/automove.mjs).
// R5 at a limit, wait for an exact reset within 3 minutes instead of starting cold on a provider billed for every use.
import { isWarm } from './sticky.mjs';

export const FIXED_RESERVE = 5;
export const COMPACT_RESERVE = 2; // about one compaction, in percent of a window (an estimate until measured)
export const WAIT_MAX_MS = 3 * 60_000;
const SHARES_USED = 5;
const MEASURED_AT = 3;
const WINDOW_WORDS = { fiveHour: '5-hour', week: 'weekly' };

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** R1's reserve in percent of the tightest window: { pct, measured }. `shares`: what each reply took, oldest first. */
export function reserveFor(shares, { compactAhead = false } = {}) {
  const ok = (Array.isArray(shares) ? shares : []).filter((x) => finite(x) && x >= 0).slice(-SHARES_USED);
  const measured = ok.length >= MEASURED_AT;
  // Never under FIXED_RESERVE: windows are reported in whole steps, so steady short replies measure 0 (F29).
  const base = measured ? Math.max(2 * median(ok), FIXED_RESERVE) : FIXED_RESERVE;
  return { pct: Math.round((base + (compactAhead ? COMPACT_RESERVE : 0)) * 10) / 10, measured };
}

/** The tightest window when it has less left than `reserve` percent: { name, left }, else null. No figures: no wall seen. */
export function wallOf(windows, reserve) {
  const w = windows || {};
  let tight = null;
  for (const name of ['fiveHour', 'week']) {
    const left = w[name] && w[name].left;
    if (finite(left) && (!tight || left < tight.left)) tight = { name, left };
  }
  return tight && tight.left < reserve ? tight : null;
}

/** E8: compact on the old provider first when the conversation (P, tokens) is over half of the next provider's window. */
export function compactFirst({ size, nextWindow }) {
  const compact = finite(size) && finite(nextWindow) && nextWindow > 0 && size > nextWindow / 2;
  return { compact, reservePct: compact ? COMPACT_RESERVE : 0 };
}

/** R3: has the cache of this conversation's last request run out (so choosing again costs nothing)? */
export const coldAnyway = (rec, now) => !isWarm(rec, now);

/** R5: { ms, minutes } to wait for the provider at its limit, or null to move at once. */
export function waitInstead({ until, exact, now, nextBilled }) {
  if (!nextBilled || !exact || !finite(until) || !finite(now)) return null;
  const ms = until - now;
  if (ms <= 0 || ms > WAIT_MAX_MS) return null;
  return { ms, minutes: Math.max(1, Math.round(ms / 60_000)) };
}

/** The sentence of R5, for the line of whoever waits. */
export const waitWords = (from, to, minutes) => `Waiting ${minutes} minute${minutes === 1 ? '' : 's'} for ${from} to be free again: cheaper than starting cold on ${to}.`;

/**
 * At a reply's end: does the conversation move, and where? → null (it stays) | { to, rule: 'W' | 'B', why, compactFirst }.
 *   mode       'order' (My order) or 'choose' (Hoprig chooses)
 *   current    the provider in use; order: the names it may go to, in the person's order (the current one among them)
 *   providers  { name: { name (what a person reads), billing: 'plan' | 'use', windows: { fiveHour?: { left }, week?: { left } },
 *              out (at its limit, refused, signed out), belowKind (serves no model of the work's tier), window (tokens) } }
 *   shares     what each reply of this conversation took of the current provider's tightest window
 *   size       the conversation's size in tokens (its last answer), for E8
 * R1 goes to the next of the order that may take the work (where Hoprig chooses: a plan account first), R2 to the first
 * plan account of the order that may. A provider that may take the work: not out, not under the kind, not at its own
 * wall (FIXED_RESERVE: nothing is measured there yet).
 */
export function replyEnd({ mode = 'order', current, order = [], providers = {}, shares = [], size = null }) {
  const cur = providers[current];
  if (!cur) return null;
  const name = (n) => (providers[n] && providers[n].name) || n;
  const may = (n) => n !== current && providers[n] && !providers[n].out && !providers[n].belowKind && !wallOf(providers[n].windows, FIXED_RESERVE);
  const others = order.filter(may);
  const after = [...order.slice(order.indexOf(current) + 1), ...order.slice(0, Math.max(0, order.indexOf(current)))].filter(may);
  const plans = (list) => list.filter((n) => providers[n].billing !== 'use');
  // R1: the wall ahead, with room kept for a compaction when the move ahead needs one.
  const pickWall = (list) => (mode === 'choose' ? plans(list)[0] || list[0] : list[0]);
  const target = pickWall(after.length ? after : others);
  // A provider that is out already (at its limit, refused) is past any wall: that is a limit move, not R1.
  if (target && !cur.out) {
    const e8 = compactFirst({ size, nextWindow: providers[target].window });
    const wall = wallOf(cur.windows, reserveFor(shares, { compactAhead: e8.compact }).pct);
    if (wall) {
      return { to: target, rule: 'W', compactFirst: e8.compact, why: `Moved to ${name(target)} at the end of this reply: ${name(current)} had ${Math.round(wall.left)}% of its ${WINDOW_WORDS[wall.name]} limit left.` };
    }
  }
  // R2: money.
  if (cur.billing === 'use') {
    // My order: only to a plan the order puts before it (R2 changes when, never where); Hoprig chooses: any plan with room.
    const to = plans(mode === 'order' ? others.filter((n) => order.indexOf(n) < order.indexOf(current)) : others)[0];
    if (to) return { to, rule: 'B', compactFirst: compactFirst({ size, nextWindow: providers[to].window }).compact, why: `Back on ${name(to)}: it was cheaper than staying on ${name(current)}, which is billed for every use.` };
  }
  return null;
}
