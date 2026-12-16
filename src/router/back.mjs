// Where an Auto session goes: the subscription it should be restarted as when the one it runs as cannot serve (a limit) or
// a more preferred one is free again (a return). One rule for the terminal and the App chat.
import { autoIdentityChosen, isAnthropicAccount, mapModel } from '../router.mjs';
import { autoMode, replyProviders, routerFacts } from './facts.mjs';
import { listProfiles, ownFolder } from '../profiles.mjs';
import { loginSeen, noteWall, profileUsage, routerSessions, signedInAgain, usageUnread, wallsNow } from '../routerstate.mjs';
import { unavailableProfiles, usableOrder } from '../autoswitch.mjs';
import { FIXED_RESERVE, replyEnd } from './rules.mjs';
import { tightest } from './moves.mjs';
import { limitFamily } from '../server/limits.mjs';

/**
 * In an Auto session that runs as `current`: the subscription Claude Code should be restarted as, or null.
 * `why` "limit": the current account cannot serve any more and another subscription comes next in the order.
 * `why` "return": a reply just ended and a more preferred subscription is free again.
 * `out`: the current account cannot serve although it has no mark (a stored sign-in Claude Code says is logged out, or
 * one taken out of the order): "limit" then gives the first usable one other than it.
 * `model`: the model of the work, where known: a subscription at the limit of another model still takes it (a model not
 * known is held by every mark, autoswitch.mjs holdsModel).
 */
export function autoMove(current, why, { out = false, held = true, model = '' } = {}) {
  const profiles = listProfiles();
  const names = usableOrder();
  const limited = unavailableProfiles(Date.now(), model);
  // Where Hoprig chooses a conversation stays where it is (its cache is warm at a reply's end): no way back to the first one here.
  if (why !== 'limit' && autoMode() === 'choose') return null;
  const skip = out ? [current] : [];
  let best = autoIdentityChosen(names, profiles, limited, skip);
  // On at a limit: past a provider left at its wall when another one is free (the start skips it too, launch.mjs).
  if (why === 'limit' && best && best.name in wallsNow()) {
    const other = autoIdentityChosen(names, profiles, limited, [...skip, ...Object.keys(wallsNow())]);
    if (other && other.name !== current && !(other.name in limited)) best = other;
  }
  // The real start skips the stored sign-in when Claude Code says nobody is logged in (autoIdentityFor): a return to it
  // would restart as the same second account again and again.
  if (why !== 'limit' && best && best.kind === 'login' && !ownFolder(best) && loginSeen()?.loggedIn === false) {
    best = autoIdentityChosen(names, profiles, limited, [best.name]);
  }
  // R1: a provider a conversation was moved off near its wall takes no conversation back until its window resets.
  if (why !== 'limit' && best && best.name in wallsNow()) return null;
  // Nor onto one with less than the reserve left, or whose new account was not read yet (returnHold).
  if (why !== 'limit' && held && best && best.name !== current && returnHold(best.name)) return null;
  if (!best || best.name === current || best.name in limited) return null;
  if (why === 'limit') return current in limited || out ? best.name : null;
  const at = (n) => (names.indexOf(n) < 0 ? Infinity : names.indexOf(n));
  return at(best.name) < at(current) ? best.name : null;
}

/**
 * Why the way back does not go to `name` now, or null: { to, unread: true } (another account signed in and nothing of it is
 * read yet: a read decides, src/chat/automove.mjs backTo), or { to, left, until, again } (its tightest window has less
 * than the reserve left until `until`; `again`: it was signed in again since its earlier figures).
 */
export function returnHold(name, now = Date.now()) {
  if (usageUnread(name, now)) return { to: name, unread: true };
  const u = profileUsage(now)[name];
  const t = tightest(u);
  if (!t || t.left >= FIXED_RESERVE) return null;
  const w = u[t.name];
  return { to: name, left: t.left, until: w && Number.isFinite(w.resetsAt) ? w.resetsAt : null, again: signedInAgain(name, now) };
}

/** Does a terminal session's run record say background work runs (agents, shells, workflows)? It lives in Claude Code's process. */
export const holdsWork = (run) => !!(run && ((Array.isArray(run.background) && run.background.length) || run.bgCommands > 0));

/**
 * One look at a terminal Auto session's run record: 'limit' | 'return' | null. `seen` ({ limit, stop }) keeps what was
 * answered. A return never ends a session that holds background work: that reply end is used up, so only a later
 * reply end (with the work gone) decides. A limit move stays as it is.
 */
export function terminalStep(run, seen, identity) {
  if (run.limit && run.limit.at !== seen.limit) {
    seen.limit = run.limit.at;
    // The work that hit the limit of one model is work on that model: the move skips only providers that hold it.
    return autoMove(identity, 'limit', { model: limitFamily(run.limit.text) || '' }) ? 'limit' : null;
  }
  if (run.stopAt && run.stopAt !== seen.stop) {
    seen.stop = run.stopAt; // used up either way: a prompt typed meanwhile must not make this end a return later
    // R1 first: near the wall the session moves on now, background work or not (the wall would end that work anyway, in
    // the middle); the continue prompt then names nothing but carries the work on.
    const end = replyEndFor(identity, run.sessionId);
    if (end) {
      seen.end = end;
      seen.work = holdsWork(run);
      return 'wall';
    }
    if (holdsWork(run)) return null;
    return autoMove(identity, 'return') ? 'return' : null;
  }
  return null;
}

/**
 * The rules of design E at a reply's end (src/router/rules.mjs replyEnd) for a conversation that runs as subscription
 * `current` (the terminal's launcher at stopAt; the chat at its turn end): null, or { to, rule, why, compactFirst } when
 * it must be restarted as another subscription now. A move the router can make by itself (to a key or a gateway) is left
 * to the router's next turn start, so it is null here. The measured reserve is the router's (router-sessions.json
 * `shares` of `sessionId`). A move off a provider at its wall is kept (walls.json), so that no way back goes onto it.
 * `model`: the conversation's model when known (a provider below its tier is not a place to go). `window`: the context
 * window (tokens) a provider is taken to have when its own is not known (the chat's: its model's), for E8: one number,
 * or a function of the provider's name that never throws (the chat: each target's own compact window).
 */
export function replyEndFor(current, sessionId, { now = Date.now(), model = '', size = null, window = null } = {}) {
  try {
    const profiles = listProfiles();
    const names = usableOrder();
    if (!names.includes(current)) return null;
    const list = names.map((n) => profiles.find((p) => p.name === n)).filter(Boolean);
    const facts = routerFacts(list, { now, limited: unavailableProfiles(now, model), model, isAnthropic: isAnthropicAccount, mapModel });
    const tier = model ? Object.keys(facts.providers.find((p) => p.id === current)?.models || {})[0] : undefined;
    const shares = (sessionId && routerSessions(now)[sessionId]?.shares) || [];
    const walls = wallsNow(now);
    delete walls[current]; // the one in use: replyEnd reads its own windows
    const providers = replyProviders(facts, tier, walls);
    // `window`: one number for every provider, or name → its window (the target's own compact window, automove.mjs).
    const windowOf = typeof window === 'function' ? window : () => window;
    for (const [n, p] of Object.entries(providers)) {
      const w = Number.isFinite(p.window) ? p.window : windowOf(n);
      if (Number.isFinite(w) && w > 0) p.window = w;
    }
    const r = replyEnd({ mode: autoMode(), current, order: names, providers, shares, size });
    if (!r) return null;
    const to = profiles.find((p) => p.name === r.to);
    if (!to || !(to.kind === 'login' || to.kind === 'subscription')) return null; // the router serves it at the next turn start
    if (r.rule === 'W') {
      const t = tightest(profileUsage(now)[current]);
      const w = profileUsage(now)[current]?.[t ? t.name : 'fiveHour'];
      noteWall(current, { left: t ? t.left : null, until: w && w.resetsAt }, now);
    }
    return r;
  } catch {
    return null;
  }
}
