// A chat at its provider's usage limit goes on by itself (the owner's "Keep working at a limit" is on): under the
// next provider of the order, with the continue prompt as Hoprig's own message, and back on the first provider at the
// start of a later turn once that one is free again. Always the order the owner made (usableOrder: a provider billed
// for every use takes part only when he allowed that). Nothing moves with the switch off: the card asks, as before.
//
// Each move says one plain line with its reason ("Moved to B at the end of this reply: A reached its limit.").
//
// Two ways to move, the rules of the terminal's Auto mode:
// - A chat on one provider: that provider is left and the next one takes the conversation (Chat.setProfile: the
//   process ends, the next starts there with the conversation resumed). A subscription is only ever used by Claude
//   Code itself, started again as that account.
// - A chat that runs as Auto: the router moves a request inside a turn wherever it may; when the turn still ended at a
//   limit, the process starts again so that Auto picks the next free account.
import { getAutoSwitch, nextProfile, unavailableProfiles, usableOrder } from '../autoswitch.mjs';
import { endedOnUsageLimit, usageLimitText } from './providerlimit.mjs';
import { billedLogin, isHandoffText, routerSessions } from '../routerstate.mjs';
import { countWords } from './tasks.mjs';
import { readProfile } from '../profiles.mjs';
import { autoMove } from '../router/back.mjs';

const RECHECK_MS = 30_000; // background work still runs at the limit: look again this often

// What the limit killed: agents and workflows the chat knows (tasks.mjs) that failed with the limit's own words or the router's hand-off sentence, from the
// last quarter hour before the limit. Named in the continue prompt by type and id only (never a title or a summary,
// which the session wrote) so the model starts them again.
function stoppedWork(c, since) {
  const out = [];
  try {
    for (const t of c.tasks ? c.tasks.values() : []) {
      if ((t.type !== 'agent' && t.type !== 'workflow') || t.status !== 'failed') continue;
      const said = String(t.error || t.summary || '');
      if (!usageLimitText(said) && !isHandoffText(said)) continue; // the limit's words, or the router's own hand-off sentence
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(t.taskId || ''))) continue;
      if (Math.max(t.updatedAt || 0, t.startedAt || 0) < since - 15 * 60_000) continue;
      out.push({ id: `${t.type} ${t.taskId}`, type: t.type, title: String(t.title || '').replace(/\s+/g, ' ').slice(0, 60) });
    }
  } catch {
    /* the table is only a help */
  }
  return out.slice(0, 12);
}

// The line to the owner (titles are for him; the model gets only type and id, below): "The limit stopped 2 agents: A, B."
const killedLine = (lost, to) => {
  const n = (type) => lost.filter((x) => x.type === type).length;
  const part = (type, word) => (n(type) ? `${n(type)} ${word}${n(type) === 1 ? '' : 's'}` : '');
  const what = [part('agent', 'agent'), part('workflow', 'workflow')].filter(Boolean).join(' and ');
  const names = lost.map((x) => x.title).filter(Boolean);
  return `The limit stopped ${what}${names.length ? `: ${names.join(', ')}` : ''}. ${to} is told to resume ${lost.length === 1 ? 'it' : 'them'}.`;
};

/** The chat waits for a provider to be free again: no timer, no mark of it on the record. */
export function clearWait(c) {
  clearTimeout(c.limitTimer);
  c.limitTimer = null;
  if (c.limitWait) {
    c.limitWait = null;
    c.emit?.('record');
  }
}

// No provider of the order is free: look again one second after the first one is, once. A chat that ended at a limit
// with nobody free goes on by itself (the owner's word), never in a loop: carryOn's own guards decide again then.
function waitForFree(c, ev, o, until) {
  clearTimeout(c.limitTimer);
  const at = Number.isFinite(until) ? until : Date.now();
  c.limitWait = { until: at };
  c.pendingMove = null; // the wait overtook a move whose answer never came: its line would name the wrong provider
  c.limitTimer = setTimeout(() => {
    c.limitTimer = null;
    c.limitWait = null;
    c.emit?.('record');
    if (c.closed || c.busy() || c.turn || (c.queue && c.queue.length)) return;
    carryOn(c, ev, { ...o, timed: true });
  }, Math.max(o.waitMinMs ?? 1000, at + 1000 - Date.now()));
  c.limitTimer.unref?.();
  c.emit?.('record');
}

/**
 * A chat that waits for a provider to be free (every provider of the order was out): when one is free now (a limit's end
 * passed, a new sign-in, "Available": they all clear the mark the watcher reads), it goes on at once, not at the old end.
 * → true when it was woken.
 */
export function wakeIfFree(c, o = {}) {
  try {
    if (!c.limitWait || c.closed || c.busy() || c.turn || (c.queue && c.queue.length) || !getAutoSwitch().enabled) return false;
    const limited = unavailableProfiles();
    if (!usableOrder().some((n) => !(n in limited))) return false;
    clearWait(c);
    c.limitRestored = true; // as after a dashboard start: the chat did end at a limit, the record says so
    carryOn(c, { ok: false }, { ...o, timed: true });
    return true;
  } catch {
    return false;
  }
}

/** After a dashboard start: a chat whose record says it waited for a provider gets its timer again. */
export function resumeWait(c, o = {}) {
  if (!c.limitWait || c.closed || !getAutoSwitch().enabled) return false;
  c.limitRestored = true;
  waitForFree(c, { ok: false }, o, c.limitWait.until);
  return true;
}

// Is this provider billed for every use? Unknown counts as no (nothing is said that is not known).
function billed(name) {
  try {
    const pr = readProfile(name);
    return !!pr && (pr.paid === true || billedLogin(pr));
  } catch {
    return false;
  }
}

const refusedReason = (limited, from, fallback) => (from && limited[from] ? limited[from].reason === 'auth' : fallback) ? 'refused its sign-in' : 'reached its limit';

/**
 * At the end of every turn of a chat that runs as Auto: who really answered, from the record the router keeps for the
 * conversation. When it is another provider than at the turn before, ONE plain line with its true name and the reason
 * (billed by use said), once per change. A move that carryOn started (its line waits for the answer, which only now says
 * who took the work) is said here too. → true when a line was written.
 */
export function noteAnswer(c, ev, o = {}) {
  try {
    if (!ev || !ev.ok || !c.conversationId || c.profile !== o.auto || ((c.engine && c.engine.id) || 'claude') !== 'claude') return false;
    const sv = routerSessions()[c.conversationId];
    const pend = c.pendingMove || null;
    const known = sv && usableOrder().includes(sv.profile) ? sv.profile : null;
    // A record older than the move has not seen the answer yet: the one moved to is then the best known.
    const who = pend ? (known && sv.at >= pend.at ? known : pend.to) : known;
    c.pendingMove = null;
    if (!who) return false;
    const prev = c.lastAnswer || null;
    c.lastAnswer = who;
    if (who === prev && !pend) return false;
    const limited = unavailableProfiles();
    const from = pend ? pend.from : prev;
    const paid = billed(who) ? ' (billed by use)' : '';
    let line;
    if (pend && pend.timed) line = `${o.label(who)}${paid} is free again: carried on.`;
    else if (pend || (from && limited[from])) line = `Moved to ${o.label(who)}${paid} at the end of this reply: ${from ? o.label(from) : 'The provider'} ${pend ? pend.reason : refusedReason(limited, from)}.`;
    else if (from && usableOrder().indexOf(who) < usableOrder().indexOf(from)) line = `Back on ${o.label(who)}${paid}: it is free again.`;
    else if (from) line = `Moved to ${o.label(who)}${paid} at the end of this reply: ${o.label(from)} could not take the work.`;
    else if (paid) {
      const m = usableOrder().find((n) => n !== who && limited[n]); // why the work went to a key: the provider before it is out
      line = `Answered by ${o.label(who)}${paid}${m ? `: ${o.label(m)} ${refusedReason(limited, m)}` : ''}.`;
    }
    else return false; // the first answer seen: nothing changed
    c.push({ kind: 'notice', level: 'info', text: line });
    c.emit?.('record');
    return true;
  } catch {
    return false;
  }
}

/** "2 agents, 1 shell" for what a chat's background work is made of (tasks.mjs work()), or what is only owed. */
export function workWords(c) {
  const list = c.tasks && c.tasks.work ? c.tasks.work() : [];
  return list.length ? countWords(list) : 'the last result of its background work';
}

// The first provider is free but background work still runs: nothing is ended; ONE line says what the move waits for, said
// once per free-again (c.backWait names the provider; autoMove finding nobody to go back to clears it).
function sayWaiting(c, to, o) {
  if (c.backWait === to) return;
  c.backWait = to;
  c.push({ kind: 'notice', level: 'info', topic: 'back-wait', text: `${o.label(to)} is free again. This chat goes back to it when its background work has ended: ${workWords(c)}.` });
  c.emit?.('record');
  c.emit?.('state'); // the pill and the menu show the way back
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * After a turn of chat `c` (call it after limitMark, which has marked the provider). o: { auto (the name of Auto mode),
 * label(name) (the owner's name for a provider), send(c, text) (the chat's own way to deliver a message) }.
 * → true when the chat was moved and the continue prompt sent.
 */
export async function carryOn(c, ev, o = {}) {
  try {
    const as = getAutoSwitch();
    if (ev && ev.ok) c.autoCarried = null;
    if (!o.timed) clearWait(c); // a turn ended: whatever was waited for is decided again now // a turn that went well starts the count again
    if (!as.enabled || !c.profile || ((c.engine && c.engine.id) || 'claude') !== 'claude') return false;
    // A turn that really answered shows the limit is over; a result turn that Claude Code ends "ok" with no request
    // (providerlimit.mjs) says nothing: the move that was owed stays owed.
    if (ev && ev.ok && ev.usage && ev.usage.output > 0) c.limitOwed = false;
    if (c.turn || !(c.limitRestored || c.limitOwed || endedOnUsageLimit(c))) return false;
    if (c.busy()) {
      // Background work still runs (a watcher shell may never end): the move waits until it has ended, looking again soon.
      c.limitOwed = true;
      if (!c.limitSaid) {
        c.limitSaid = true;
        const left = c.profile === o.auto ? usableOrder().filter((n) => unavailableProfiles()[n]).sort((a, b) => unavailableProfiles()[b].at - unavailableProfiles()[a].at)[0] : c.profile;
        const next = nextProfile(c.profile);
        c.push({ kind: 'notice', level: 'info', text: `${left ? o.label(left) : 'The provider'} reached its limit. This chat moves${next ? ` to ${o.label(next)}` : ' on'} when its background work has ended: ${workWords(c)}.` });
        c.emit?.('record');
      }
      clearTimeout(c.carryTimer);
      c.carryTimer = setTimeout(() => carryOn(c, ev, o), o.recheckMs ?? RECHECK_MS);
      c.carryTimer.unref?.();
      return false;
    }
    clearTimeout(c.carryTimer);
    c.limitOwed = false;
    c.limitSaid = false;
    const limited = unavailableProfiles();
    const auto = c.profile === o.auto;
    // A provider that is not marked (the state folder could not be written) is not left: two providers would bounce.
    c.limitRestored = false;
    if (!auto && !limited[c.profile]) {
      // Woken by its timer (or restarted) and its own provider is free again: it goes on there, once per limit.
      if (!o.timed || (c.limit && c.limit.waked === c.limit.at)) return false;
      if (c.limit) c.limit = { ...c.limit, waked: c.limit.at };
      c.push({ kind: 'notice', level: 'info', text: `${o.label(c.profile)} is free again. Carrying on.` });
      c.emit?.('record');
      await o.send(c, as.prompt);
      return true;
    }
    const to = nextProfile(c.profile);
    if (!to) {
      // Nothing is free: the card says what each provider of the order waits for, and the chat looks again by itself.
      const order = usableOrder().filter((n) => limited[n]);
      const first = order[0];
      const ends = order.map((n) => limited[n].until);
      if (first && c.limit) {
        // The timer below is set whenever a provider has an end: say so, with the time of the first one that is only at a limit.
        const back = order.filter((n) => limited[n].reason !== 'auth').map((n) => limited[n].until);
        const itself = back.length ? ` Hoprig carries on by itself at ${clock(Math.min(...back))}.` : '';
        const refused = order.filter((n) => limited[n].reason === 'auth');
        c.limit = { ...c.limit, every: refused.length
          ? `Every provider in the order is out of reach. ${order.map((n) => (limited[n].reason === 'auth' ? `${o.label(n)} needs a sign-in` : `${o.label(n)} is free again at ${clock(limited[n].until)}`)).join('; ')}.${itself}`
          : `Every provider in the order is at its limit. ${o.label(first)} is free again at ${clock(limited[first].until)}.${itself}` };
      }
      c.emit?.('state'); // the card shows the line now
      if (ends.length) waitForFree(c, ev, o, Math.min(...ends));
      return false;
    }
    // Auto leaves the account the router served from: the one marked last among the order's.
    const from = auto ? usableOrder().filter((n) => limited[n]).sort((a, b) => limited[b].at - limited[a].at)[0] : c.profile;
    // An Auto chat whose provider refused without a new mark (a limit the router does not mark) would be moved on and
    // on: carry on only when the set of marked providers has grown since the last carry-on, else the card asks.
    const marked = usableOrder().filter((n) => limited[n]);
    if (auto) {
      if (c.autoCarried && marked.every((n) => c.autoCarried.includes(n))) return false;
      c.autoCarried = marked;
    }
    const lost = stoppedWork(c, (c.limit && c.limit.at) || Date.now());
    // Who really took the work: for an Auto chat the router wrote down which account served last (it may have gone past a
    // refused one onto a provider billed by use inside the turn); a chat on one provider is served by the one it moved to.
    let took = to;
    let known = false;
    if (auto && c.conversationId) {
      const sv = routerSessions()[c.conversationId];
      if (sv && sv.profile !== from && sv.profile !== o.auto && usableOrder().includes(sv.profile) && sv.at >= ((c.limit && c.limit.at) || 0) - 120_000) {
        took = sv.profile;
        known = true;
      }
    }
    const reason = refusedReason(limited, from, c.limit && c.limit.error === 'auth');
    // One plain line with its reason: where the work really went (billed by use said), and why the provider before it was left.
    const line = o.timed ? `${o.label(took)}${billed(took) ? ' (billed by use)' : ''} is free again: carried on.` : `Moved to ${o.label(took)}${billed(took) ? ' (billed by use)' : ''} at the end of this reply: ${from ? o.label(from) : 'The provider'} ${reason}.`;
    // An Auto chat whose answer is not there yet: the router may still pass a provider that refuses and serve a key, so the
    // line is written when the continue has been answered (noteAnswer), with the name of who really answered.
    const later = auto && !known && !!c.conversationId;
    c.pendingMove = later ? { from: from || null, to, reason, at: Date.now(), timed: o.timed === true } : null; // a move replaces an older one that was never answered
    if (auto) {
      c.stop();
    } else {
      const was = c.carried ? c.carried.from : c.profile;
      c.setProfile(to, o.label(to), { quiet: true });
      c.carried = { from: was };
      c.emit?.('state');
    }
    if (!later) {
      c.push({ kind: 'notice', level: 'info', text: line });
      if (auto) c.lastAnswer = took;
    }
    c.emit?.('record');
    if (lost.length) c.push({ kind: 'notice', level: 'info', text: killedLine(lost, o.label(took)) });
    await o.send(c, lost.length ? `${as.prompt} The limit stopped this work: ${lost.map((x) => x.id).join('; ')}. Resume it (for a workflow, Workflow resume with its id) and do not start it over.` : as.prompt);
    return true;
  } catch {
    return false; // a move that fails leaves the chat as it was: the card still asks
  }
}

/**
 * Before a turn starts (the owner's message, or an idle chat's turn end): a chat that was moved goes back to its first provider when that one is
 * free again (and still in the order). Only between turns, so one turn never mixes two providers. → true when it went back.
 */
export function backTo(c, o = {}) {
  try {
    if (!(c.queue && c.queue.length) && !c.turn && !(c.pending && c.pending.size) && getAutoSwitch().enabled) {
      if (c.profile === (o.auto || 'auto') && c.session && c.autoAs) {
        // A chat that runs as Auto has a process that holds ONE account's sign-in (c.autoAs, from its start): once a more
        // preferred one is free, the idle process ends, so that the next turn (the owner's, or one a background task
        // starts) begins on the account Auto picks first. Started there or moved there: the same. Never while background
        // work runs: it lives in that process (the owner's own press ends it, chat.mjs setProfile).
        const first = autoMove(c.autoAs, 'return');
        if (!first) {
          c.backWait = null;
          return false;
        }
        if (c.busy()) {
          sayWaiting(c, first, o);
          return false;
        }
        c.autoAs = null;
        c.backWait = null;
        c.lastAnswer = first; // its own line is this one: the next answer is not said again
        c.stop();
        c.push({ kind: 'notice', level: 'info', text: `Back on ${o.label(first)}: it is free again.` });
        c.emit?.('record');
        return true;
      }
    }
    if (!c.carried || c.turn || (c.queue && c.queue.length) || !getAutoSwitch().enabled) return false;
    const from = c.carried.from;
    if (c.profile === from) {
      c.carried = null;
      return false;
    }
    if (from in unavailableProfiles() || !usableOrder().includes(from)) {
      c.backWait = null;
      return false;
    }
    if (c.busy()) {
      sayWaiting(c, from, o); // setProfile would refuse: the move waits for the work's end
      return false;
    }
    c.backWait = null;
    c.setProfile(from, o.label(from), { quiet: true });
    c.carried = null;
    c.push({ kind: 'notice', level: 'info', text: `Back on ${o.label(from)}: it is free again.` });
    c.emit?.('state');
    c.emit?.('record');
    return true;
  } catch {
    return false;
  }
}
