// Where an Auto session goes: the subscription it should be restarted as when the one it runs as cannot serve (a limit) or
// a more preferred one is free again (a return). One rule for the terminal and the App chat.
import { autoIdentityChosen } from '../router.mjs';
import { autoMode } from './facts.mjs';
import { listProfiles, ownFolder } from '../profiles.mjs';
import { loginSeen } from '../routerstate.mjs';
import { unavailableProfiles, usableOrder } from '../autoswitch.mjs';

/**
 * In an Auto session that runs as `current`: the subscription Claude Code should be restarted as, or null.
 * `why` "limit": the current account cannot serve any more and another subscription comes next in the order.
 * `why` "return": a reply just ended and a more preferred subscription is free again.
 * `out`: the current account cannot serve although it has no mark (a stored sign-in Claude Code says is logged out, or
 * one taken out of the order): "limit" then gives the first usable one other than it.
 */
export function autoMove(current, why, { out = false } = {}) {
  const profiles = listProfiles();
  const names = usableOrder();
  const limited = unavailableProfiles();
  // Where Hoprig chooses a conversation stays where it is (its cache is warm at a reply's end): no way back to the first one here.
  if (why !== 'limit' && autoMode() === 'choose') return null;
  let best = autoIdentityChosen(names, profiles, limited, out ? [current] : []);
  // The real start skips the stored sign-in when Claude Code says nobody is logged in (autoIdentityFor): a return to it
  // would restart as the same second account again and again.
  if (why !== 'limit' && best && best.kind === 'login' && !ownFolder(best) && loginSeen()?.loggedIn === false) {
    best = autoIdentityChosen(names, profiles, limited, [best.name]);
  }
  if (!best || best.name === current || best.name in limited) return null;
  if (why === 'limit') return current in limited || out ? best.name : null;
  const at = (n) => (names.indexOf(n) < 0 ? Infinity : names.indexOf(n));
  return at(best.name) < at(current) ? best.name : null;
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
    return autoMove(identity, 'limit') ? 'limit' : null;
  }
  if (run.stopAt && run.stopAt !== seen.stop) {
    seen.stop = run.stopAt; // used up either way: a prompt typed meanwhile must not make this end a return later
    if (holdsWork(run)) return null;
    return autoMove(identity, 'return') ? 'return' : null;
  }
  return null;
}
