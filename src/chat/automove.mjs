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
import { chatModel, endedOnUsageLimit, oldSignin, usageLimitText } from './providerlimit.mjs';
import { billedLogin, handoffSince, isHandoffText, loginSeen, routerSessions, wallsNow } from '../routerstate.mjs';
import { countWords } from './tasks.mjs';
import { listProfiles, ownFolder, readProfile } from '../profiles.mjs';
import { autoMove, replyEndFor, returnHold } from '../router/back.mjs';
import { compactFirst } from '../router/rules.mjs';
import { RULE_WORDS } from '../router/moves.mjs';
import { cancelAsks } from './asks.mjs';
import { AUTH_TEXT, LIMIT_TEXT } from './hear.mjs';
import { noteChat } from '../movelog.mjs';
import { busyText } from '../providers/table.mjs';
import { knownModelsFor } from '../models/catalog.mjs';
import { KINDS, familyOf, modelWords, pickTiers, servedTier } from '../models/tiers.mjs';
import { lastChecks } from '../router/facts.mjs';
import { loadConfig } from '../config.mjs';
import { ownWindow, windowChoice } from '../compactwindow.mjs';

const RECHECK_MS = 30_000; // background work still runs at the limit: look again this often
const TRIES = 3; // a move that could not continue is tried again by the look this often per change of the marks
const SWING_FAIL_MS = 2 * 60_000; // a way back whose first turn fails within this time was a swing…
const SWING_HOLD_MS = 10 * 60_000; // …and the chat does not go back there again for at least this long
const COMPACT_MS = 3 * 60_000; // the compact before a move (E8) may take this long; then the move goes on without it
const COMPACT_STOP_MS = 15_000; // a compact past its bound is stopped (its own turn); its end is waited for this long
// Claude Code's own auto-compact window where nothing names one (compactwindow.mjs: 400000 for the current models,
// measured on 2.1.339 and 2.1.340); a model with a smaller window keeps its own.
const OWN_WINDOW = 400_000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const named = (t) => ({ id: `${t.type || 'task'} ${t.taskId}`, type: t.type || 'task', title: String(t.title || '').replace(/\s+/g, ' ').slice(0, 60) });
const resumable = (t) => (t.type === 'agent' || t.type === 'workflow') && ID_RE.test(String(t.taskId || ''));

// What the limit killed: agents and workflows the chat knows (tasks.mjs) that failed with the limit's own words or the router's hand-off sentence, from the
// last quarter hour before the limit. Named in the continue prompt by type and id only (never a title or a summary,
// which the session wrote) so the model starts them again.
// `out`: the provider is out for this conversation (moveDue), so the move ends what still runs there too: a failure
// with any words of a limit or a refusal counts, a workflow that ended "completed" since the mark counts (its agents
// died inside it), and every agent and workflow that still runs is named.
function stoppedWork(c, since, out = false) {
  const res = [];
  const add = (t) => {
    const x = named(t);
    if (!res.some((y) => y.id === x.id)) res.push(x);
  };
  try {
    for (const t of c.tasks ? c.tasks.values() : []) {
      if (!resumable(t)) continue;
      const when = Math.max(t.updatedAt || 0, t.startedAt || 0);
      if (t.status === 'failed') {
        const said = String(t.error || t.summary || '');
        const bare = said.replace(/^[\s\S]{0,200}?API error:\s*/i, ''); // "Agent terminated early due to an API error: You've hit your…"
        const words = usageLimitText(said) || usageLimitText(bare) || isHandoffText(said) || (out && (LIMIT_TEXT.test(said) || AUTH_TEXT.test(said)));
        if (words && when >= since - 15 * 60_000) add(t); // the limit's words, or the router's own hand-off sentence
      } else if (out && t.type === 'workflow' && t.status === 'completed' && when >= since - 60_000) add(t);
    }
    if (out && c.tasks && c.tasks.work) for (const w of c.tasks.work()) if (resumable(w)) add(w);
  } catch {
    /* the table is only a help */
  }
  return res.slice(0, 12);
}

// What else the move ends with the process (a shell, a monitor): named so the model can run it again.
function endedShells(c) {
  try {
    return (c.tasks && c.tasks.work ? c.tasks.work() : []).filter((w) => !resumable(w) && ID_RE.test(String(w.taskId || ''))).map(named).slice(0, 12);
  } catch {
    return [];
  }
}

const merge = (a = [], b = []) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))].slice(0, 12);
// What the last continue prompt named, kept until a turn has answered on a provider that is not out (carryOn): a move
// before that names it again.
const kept = (c, key) => (c.resumeOwed && c.resumeOwed[key]) || [];

/** The continue prompt: Hoprig's own words, then what the move ended by type and id only (never a title). */
export const promptOf = (base, lost = [], shells = [], head = 'The limit stopped', shellHead = 'Ended by the move') => `${base}${lost.length ? ` ${head} this work: ${lost.map((x) => x.id).join('; ')}. Resume it (for a workflow, Workflow resume with its id) and do not start it over.` : ''}${shells.length ? ` ${shellHead}: ${shells.map((x) => x.id).join('; ')} (run it again if it is still needed).` : ''}`;

// "2 agents and 1 workflow" for a list of named work.
const countOf = (all) => {
  const n = (type) => all.filter((x) => x.type === type).length;
  const parts = [...new Set(all.map((x) => x.type))].map((type) => `${n(type)} ${type}${n(type) === 1 ? '' : 's'}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
};

// The line to the owner (titles are for him; the model gets only type and id, below): "The limit stopped 2 agents: A, B."
// A shell is ended by the move itself (it cannot be resumed, only run again): its own sentence.
// A new start for a new sign-in moved nothing: its shells are ended by the new start (SHELLS), not by a move.
const killedLine = (lost, to, head = 'The limit stopped', shells = [], shellHead = 'The move ended') => {
  const names = (l) => l.map((x) => x.title).filter(Boolean);
  const a = lost.length ? `${head} ${countOf(lost)}${names(lost).length ? `: ${names(lost).join(', ')}` : ''}. ${to} is told to resume ${lost.length === 1 ? 'it' : 'them'}.` : '';
  const s = shells.length ? `${shellHead} ${countOf(shells)}${names(shells).length ? ` (${names(shells).join(', ')})` : ''}: ${to} is told to run ${shells.length === 1 ? 'it' : 'them'} again if needed.` : '';
  return [a, s].filter(Boolean).join(' ');
};

export const WHY = { signin: 'was signed in again', auth: 'refused its sign-in', limit: 'reached its limit', signout: 'is not signed in', order: 'is no longer in your order', wall: 'was near its limit', billed: `is ${RULE_WORDS.B}` };
const HEAD = { signin: 'The new start ended', auth: 'The refused sign-in stopped', limit: 'The limit stopped', signout: 'The sign-out stopped', order: 'The move ended', wall: 'The move ended', billed: 'The move ended' };
// A shell ended by a new start for a new sign-in: [to the person, to the model].
const SHELLS = ['The new start ended', 'Ended by the new start'];
// What a move line says after its colon: the provider left and its reason; for R2 (back to a plan, router/rules.mjs
// replyEnd rule 'B') the true reason: the plan has room again and the one left is billed by use (it has no window).
// A move with a compact before it says ONE line: the move's words, then the compact's (E8), in one sentence.
export const withCompact = (line, compact) => (compact ? `${line.replace(/\.$/, '')}; ${compact[0].toLowerCase()}${compact.slice(1)}` : line);

// The top model a provider serves for work meant for Fable: from its own list where one is known, else by its map.
function topServed(name) {
  try {
    const p = readProfile(name);
    if (!p) return null;
    const v = knownModelsFor(p);
    if (['endpoint', 'subscription', 'auto'].includes(v.source)) {
      const t = pickTiers(v, p);
      return t.missing ? null : t.top;
    }
    const s = servedTier(KINDS.names.top.toLowerCase(), p, { check: lastChecks()[name] });
    return s ? s.model : null;
  } catch {
    return null;
  }
}
const dayClock = (ms) => `${new Date(ms).toDateString() === new Date().toDateString() ? '' : `${new Date(ms).toLocaleDateString('en-US', { weekday: 'short' })} `}${clock(ms)}`;
/**
 * Q1: a move from a provider that serves Fable to one that does not replaces the model of the Fable roles (a lead on
 * Fable, hard thinking). Said once, with the move's own line: ' Max 2 has no Fable: work meant for Fable runs on X until
 * Max is free again at Thu 04:30.', or '' when nothing is replaced.
 */
export function replacedLine(o, from, to, limited = unavailableProfiles()) {
  if (!from || !to || from === to) return '';
  const had = topServed(from);
  const has = topServed(to);
  if (!had || familyOf({ id: had }) !== 'fable' || !has || familyOf({ id: has }) === 'fable') return '';
  // "Free again" only after a limit: a provider left for its sign-in is back when it is signed in, not at a time.
  const l = limited[from];
  const atLimit = !!l && l.reason !== 'auth';
  const until = atLimit && Number.isFinite(l.until) ? ` at ${dayClock(l.until)}` : '';
  return ` ${o.label(to)} has no ${KINDS.names.top}: work meant for ${KINDS.names.top} runs on ${modelWords(has)}${atLimit ? ` until ${o.label(from)} is free again${until}` : ''}.`;
}

const leftWords = (o, from, reason, why) => (why === 'billed' ? `it has room again, and ${from ? o.label(from) : 'the provider'} ${reason}` : `${from ? o.label(from) : 'The provider'} ${reason}`);

// A stored sign-in (Claude Code's own folder) that Claude Code says nobody is logged in to any more.
function loggedOut(name) {
  try {
    const p = listProfiles().find((x) => x.name === name);
    return !!p && p.kind === 'login' && !ownFolder(p) && loginSeen()?.loggedIn === false;
  } catch {
    return false;
  }
}

/** Why provider `as` cannot serve now (the marks): 'auth' | 'limit' | 'signout' | 'order' (Auto: out of the order) | null. */
export function outWhy(as, auto, limited = unavailableProfiles()) {
  return as in limited ? (limited[as].reason === 'auth' ? 'auth' : 'limit') : loggedOut(as) ? 'signout' : auto && !usableOrder().includes(as) ? 'order' : null;
}

// The marks that hold chat \`c\`'s work: a provider at the limit of another model than the chat's serves it as usual
// (autoswitch.mjs holdsModel; a model not known is held by every mark).
const outFor = (c) => unavailableProfiles(Date.now(), chatModel(c));

// The marks as they are now: a move that could not continue is tried again only so often while they stay the same.
const marksKey = () => Object.entries(unavailableProfiles()).map(([n, v]) => `${n}:${v.at}`).sort().join(',');

/**
 * The one place that decides whether chat \`c\` must move on now: its process runs (or a move is owed) as a provider that
 * is out: marked at a limit, its sign-in refused, a stored sign-in logged out, or (Auto) no longer in the order; or, at a
 * reply's end only (o.replyEnd: the turn handler), the provider in use is near its wall (R1, router/rules.mjs replyEnd).
 * → null | { kind: 'on', from, to, why } | { kind: 'wait', from, why } (nobody to move to). Never while a turn or a start
 * runs (nothing moves in the middle of a turn), nor while a move runs (c.moving: from its decision until its continue
 * prompt was sent; one move at a time). why: 'auth' | 'limit' | 'signout' | 'order' | 'wall' (then also `reason`, the
 * words after the provider's name, and `compact`: E8 says compact on it first).
 */
export function moveDue(c, o = {}) {
  try {
    if (!c || c.closed || c.turn || c.starting || c.moving || ((c.engine && c.engine.id) || 'claude') !== 'claude') return null;
    const enabled = getAutoSwitch().enabled;
    const auto = c.profile === (o.auto || 'auto');
    const as = auto ? c.autoAs || (c.owed && c.owed.as) || null : c.profile;
    if (!as) return null;
    // Its process holds the sign-in from before the provider was signed in again: it starts again there, with the new one.
    // That is no move: whatever Auto mode says. Not by itself after the person's Stop while work still runs (his next
    // message starts it again), and with no process only when work is owed under that older sign-in (c.signinOwed: its
    // last turn was cut by the limit or a refusal): then it carries on.
    if (auto ? c.session && oldSignin(c, as) : c.session ? !(c.handStop && c.busy()) && oldSignin(c, as) : !c.handStop && oldSignin(c, as)) return { kind: 'on', from: as, to: as, why: 'signin' };
    if (!enabled || !(c.session || c.owed)) return null;
    const limited = outFor(c);
    const why = outWhy(as, auto, limited);
    if (!why) return o.replyEnd && c.session ? wallDue(c, as, o) : null;
    const to = auto ? autoMove(as, 'limit', { out: !(as in limited), model: chatModel(c) }) : nextProfile(as, Date.now(), chatModel(c));
    if (to) return { kind: 'on', from: as, to, why };
    // Nobody to restart as, but another provider of the order is not out (a key the router serves through): it works.
    if (auto && usableOrder().some((n) => n !== as && !(n in limited))) return null;
    return { kind: 'wait', from: as, why };
  } catch {
    return null;
  }
}

// R1 at a reply's end: the provider in use is near its wall, so the chat moves on now, before a request fails there. Asked
// once per reply end (kept on \`o\`, which the turn handler makes for that end); not after the person's own Stop (his
// word holds until he writes), not onto a provider the swing guard holds, and not while his message is queued (Claude Code
// starts that turn right after the result: its end decides again).
function wallDue(c, as, o) {
  if (!('wall' in o)) {
    o.wall = null;
    if (c.handStop || (c.queue && c.queue.length)) return null;
    const r = replyEndFor(as, c.conversationId, { model: c.model || '', size: finiteOr(c.usage && c.usage.contextUsed), window: (to) => finiteOr(windowAt(c, to, as)) });
    if (r && r.to && r.to !== as && !swingHeld(c, r.to)) {
      const m = / (had \d+% of its .+ limit left)\.$/.exec(String(r.why || ''));
      // R2 (rule 'B'): back to a plan because the one in use is billed by use: no wall, no limit of it is said.
      const why = r.rule === 'B' ? 'billed' : 'wall';
      // One compact per wall: once sent for this wall (c.compactTried), a later reply end moves without another.
      o.wall = { kind: 'on', from: as, to: r.to, why, reason: why === 'billed' ? WHY.billed : m ? m[1] : WHY.wall, compact: r.compactFirst === true && c.compactTried !== as };
    } else if (c.compactTried === as) c.compactTried = null; // no wall here any more: a later wall may compact again
  }
  return o.wall;
}
const finiteOr = (n) => (Number.isFinite(n) ? n : null);
// The window a move weighs the conversation against: the auto-compact window where a /context answer said it (what the
// conversation is held to), else the model's (controls.mjs usageNow keeps them apart; the page shows the model's).
const windowOf = (u) => (u && Number.isFinite(u.compactWindow) ? u.compactWindow : u && u.contextWindow);

// The window the conversation will be held to on provider `to` (E8 weighs it against that, not the one it leaves): where
// Hoprig's per-provider `compactWindow` names a number for `to`, that number (its session's settings file carries it,
// compactwindow.mjs); where it names "off", Claude Code's own window, which a conversation already past it keeps at the
// model's full window when resumed (measured on 2.1.339 and 2.1.340); where it names nothing, the same settings hold
// there as here, so the window known now, unless the window known now is Hoprig's own line for `from` (the provider it
// leaves): `to` gets no line of Hoprig's, so Claude Code's own window holds there (the owner's own window, where he set
// one, is not read: the window known now, as before). Never throws (replyEndFor asks it for every provider).
function windowAt(c, to, from) {
  const u = c.usage || {};
  const here = windowOf(u);
  let choice = { named: false, n: null };
  try {
    const cfg = loadConfig();
    choice = windowChoice(cfg, to ? readProfile(to) : null);
    if (!choice.named && from && windowChoice(cfg, readProfile(from)).named && !ownWindow({ cwd: c.cwd })) choice = { named: true, n: null };
  } catch { /* an unreadable config or provider: the window known now, as before */ }
  if (!choice.named) return here;
  if (choice.n) return choice.n;
  const model = Number.isFinite(u.contextWindow) && u.contextWindow > 0 ? u.contextWindow : null;
  if (model && Number.isFinite(u.contextUsed) && u.contextUsed >= OWN_WINDOW) return model;
  return model ? Math.min(OWN_WINDOW, model) : OWN_WINDOW;
}

// E8: does the conversation want a compact before it goes to \`to\`? Its size against the window it will have there.
function compactWanted(c, to, from) {
  const u = c.usage || {};
  return compactFirst({ size: u.contextUsed, nextWindow: windowAt(c, to, from) }).compact;
}

// E8 before a move off a provider that still serves (R1): the tool's own /compact on the old provider, sent as Hoprig's
// message; its turn's end is waited for, COMPACT_MS at most. Past that its own turn (never the person's) is stopped and
// its end waited for, COMPACT_STOP_MS at most. → null when it compacted, else why not (the move goes on).
function compactOn(c, o) {
  if (typeof o.send !== 'function' || typeof c.on !== 'function') return Promise.resolve('it could not be sent');
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    let own = null; // the id of the message that started the compact's turn, once the send says it
    const sentAt = Date.now();
    const end = (why) => {
      if (done) return;
      done = true;
      c.ownCompact = false;
      clearTimeout(timer);
      c.off?.('turn', heard);
      resolve(why);
    };
    const heard = (ev) => end(ev && ev.ok ? null : String((ev && (ev.error || ev.text)) || 'it ended with an error').replace(/\s+/g, ' ').slice(0, 120));
    const mins = Math.max(1, Math.round((o.compactMs ?? COMPACT_MS) / 60_000));
    const late = `it did not end within ${mins} minute${mins === 1 ? '' : 's'}`;
    timer = setTimeout(async () => {
      c.off?.('turn', heard);
      const t = c.turn;
      if (t && (own ? t.messageId === own : (t.at || 0) >= sentAt) && typeof c.interrupt === 'function') {
        try {
          c.interrupt();
        } catch {
          /* its end is waited for all the same */
        }
        const until = Date.now() + (o.compactStopMs ?? COMPACT_STOP_MS);
        while (c.turn === t && !c.closed && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
      }
      end(late);
    }, o.compactMs ?? COMPACT_MS);
    timer.unref?.();
    c.on('turn', heard);
    c.ownCompact = true; // its "compacted" is Hoprig's (hear.mjs): the move's one line says it
    Promise.resolve()
      .then(() => o.send(c, '/compact', { by: 'hoprig' }))
      .then((r) => {
        if (r && r.id) own = r.id;
        if (r && r.queued === false && !c.session && !c.starting) end('the coding tool did not start');
      })
      .catch((e) => end(String((e && e.message) || 'it could not be sent').slice(0, 120)));
  });
}

// A move that could not continue (the send failed, or left no process): one line, owed, tried again by the look.
function owe(c, work, to, why, o) {
  const marks = marksKey();
  const tries = c.owed && c.owed.marks === marks ? (c.owed.tries || 0) + 1 : 1;
  c.owed = { as: work.as || null, lost: work.lost || [], shells: work.shells || [], queue: work.queue || [], at: Date.now(), tries, marks };
  if (tries === 1) c.push({ kind: 'notice', level: 'warning', text: `Could not continue under ${o.label ? o.label(to) : to}: ${String(why || 'the coding tool did not start').replace(/\s+/g, ' ').slice(0, 160)}. Hoprig tries again.` });
  c.emit?.('record');
  return false;
}

// The cause of a move in the record of moves' closed words (movelog.mjs CAUSES), from moveDue's why.
const CAUSE_OF = { limit: 'limit', auth: 'signin', signout: 'signin', signin: 'signin', order: 'auto', wall: 'auto', billed: 'auto' };
/** One record of a move of chat `c` or of its cut turn carried on (from = to); the sentence by its name, never its text. */
const noteMoved = (c, from, to, cause, carried) => noteChat({ chat: c.id, from, to, cause, carried, sentence: carried ? 'continue' : null });

// Send the continue prompt; a failure makes the move owed. → true when it went.
async function sendOn(c, text, work, to, o) {
  let r;
  try {
    r = await o.send(c, text);
  } catch (e) {
    return owe(c, work, to, e && e.message, o);
  }
  if (r && r.queued === false && !c.session && !c.starting) return owe(c, work, to, c.lastError, o);
  c.owed = null;
  const lost = work.lost || [];
  const shells = work.shells || [];
  c.resumeOwed = lost.length || shells.length ? { lost, shells } : null;
  return true;
}

/**
 * Chat \`c\`'s process ended by itself (hear.mjs exited; \`info\`: { as (the account it ran as), work (what ran in it), cut
 * (a turn ran) }). A process that ended at rest (no turn, no work) owes nothing.
 * When its provider is out, or the router handed the conversation off since the last good answer, the move is owed:
 * the next look (lookOn) continues it under the next provider with that work named. → true when it is owed.
 */
export function noteExit(c, info = {}, o = {}) {
  try {
    if (c.closed || !getAutoSwitch().enabled || ((c.engine && c.engine.id) || 'claude') !== 'claude') return false;
    const as = info.as || (c.profile !== (o.auto || 'auto') ? c.profile : null);
    const work = Array.isArray(info.work) ? info.work : [];
    if (!as || !(info.cut === true || work.length)) return false; // at rest, nothing ran: nothing to carry on
    const handed = !!(c.conversationId && handoffSince(c.conversationId, Math.max(c.lastGoodAt || 0, Date.now() - 15 * 60_000)));
    if (!(as in outFor(c)) && !loggedOut(as) && !handed) return false;
    c.owed = { as, lost: merge(c.owed?.lost, work.filter(resumable).map(named)), shells: merge(c.owed?.shells, work.filter((w) => !resumable(w) && ID_RE.test(String(w.taskId || ''))).map(named)), at: Date.now(), tries: 0, marks: marksKey() };
    c.emit?.('record');
    return true;
  } catch {
    return false;
  }
}

/**
 * One look of the watcher at chat \`c\` (feature.mjs backLook), before the way back: a chat whose process runs as a
 * provider that is out, or one whose move is owed, moves on now, outside any turn end. → true when carryOn was asked.
 */
export function lookOn(c, o = {}) {
  try {
    if (c.closed || c.turn || c.starting || c.moving) return false;
    if (c.owed && (c.owed.tries || 0) >= TRIES && c.owed.marks === marksKey()) return false;
    const d = moveDue(c, o);
    if (c.limitWait && !(d && d.why === 'signin')) return false; // a wait for a free provider holds, not a new sign-in
    if (!d && !c.owed) return false;
    if (d && d.kind === 'wait') {
      // Nobody to move to: said once per change of the marks (the card and the wait), not at every look.
      const k = marksKey();
      if (c.waitSeen === k) return false;
      c.waitSeen = k;
    }
    void carryOn(c, { ok: false }, { ...o, looked: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Before a message is delivered to chat \`c\`: its process holds an older sign-in of the provider it runs as (moveDue
 * why 'signin'; on the Auto provider the account it runs as, and where the new process runs stays the router's choice)
 * and no turn runs, only background work or nothing (after the person's Stop with work running: nothing). The process
 * ends first, so the message starts the new one; what it ended is said in one line, as at the look. → null, or { lost, shells }: the work ended, which the
 * message names to the model (\`withEnded\`), so one start carries both.
 */
export function signinFirst(c, o = {}) {
  try {
    if (!c.session || c.turn || c.starting || c.moving || (c.handStop && c.busy())) return null;
    const d = moveDue(c, o);
    if (!d || d.why !== 'signin') return null;
    const lost = merge(stoppedWork(c, Date.now(), true), kept(c, 'lost'));
    const shells = merge(endedShells(c), kept(c, 'shells'));
    if (c.pending && c.pending.size) cancelAsks(c);
    c.limit = null; // a refusal of the old sign-in is over with it
    c.signinOwed = null;
    c.stop({ now: true });
    const to = d.to;
    c.push({ kind: 'notice', level: 'info', text: `${o.label(to)} was signed in again: this chat starts again with the new sign-in.` }); // carryOn's line
    if (lost.length || shells.length) c.push({ kind: 'notice', level: 'info', text: killedLine(lost, o.label(to), HEAD.signin, shells, SHELLS[0]) });
    c.resumeOwed = lost.length || shells.length ? { lost, shells } : null;
    c.emit?.('record');
    return { lost, shells };
  } catch {
    return null;
  }
}

/** The person's message with what a new start ended named after it (signinFirst), by type and id only. */
export const withEnded = (text, ended) => (ended && (ended.lost.length || ended.shells.length) ? `${text}\n\n${promptOf('', ended.lost, ended.shells, HEAD.signin, SHELLS[1]).trim()}` : text);

/** The chat waits for a provider to be free again: no timer, no mark of it on the record. */
export function clearWait(c) {
  clearTimeout(c.limitTimer);
  c.limitTimer = null;
  clearTimeout(c.busyTimer); // a carry-on after a busy gateway (busyOn) waits no more either
  c.busyTimer = null;
  if (c.limitWait) {
    c.limitWait = null;
    c.emit?.('record');
  }
}

// No provider of the order is free: look again one second after the first one is, once. A chat that ended at a limit
// with nobody free goes on by itself (the owner's word), never in a loop: carryOn's own guards decide again then.
// idle: the look set the wait on a chat with nothing owed: its end sends nothing (wakeIdle).
function waitForFree(c, ev, o, until, idle = false) {
  clearTimeout(c.limitTimer);
  const at = Number.isFinite(until) ? until : Date.now();
  c.limitWait = idle ? { until: at, idle: true } : { until: at };
  c.pendingMove = null; // the wait overtook a move whose answer never came: its line would name the wrong provider
  c.limitTimer = setTimeout(() => {
    c.limitTimer = null;
    // Busy now: the wait stays, so wakeIfFree decides at a later look (clearing it here would wake nothing ever again).
    if (!c.closed && (c.busy() || c.turn || (c.queue && c.queue.length))) return;
    const wasIdle = !!(c.limitWait && c.limitWait.idle);
    c.limitWait = null;
    c.emit?.('record');
    if (c.closed) return;
    if (wasIdle) wakeIdle(c, o);
    else carryOn(c, ev, { ...o, timed: true });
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
    if (!c.limitWait || c.closed || c.turn || c.moving || (c.queue && c.queue.length) || !getAutoSwitch().enabled) return false;
    const limited = outFor(c);
    if (!usableOrder().some((n) => !(n in limited))) return false;
    const idle = !!c.limitWait.idle;
    clearWait(c);
    if (idle) {
      wakeIdle(c, o);
      return true;
    }
    c.limitRestored = true; // as after a dashboard start: the chat did end at a limit, the record says so
    carryOn(c, { ok: false }, { ...o, timed: true });
    return true;
  } catch {
    return false;
  }
}

// The end of a wait set on a chat at rest (nothing owed): no prompt, no "carried on". The card the look set goes; a
// process that runs as an out provider ends ("The next reply goes to …", carryOn's branch for a chat at rest).
function wakeIdle(c, o) {
  if (c.limit && c.limit.looked) {
    c.limit = null;
    c.emit?.('state');
  }
  void carryOn(c, { ok: false }, { ...o, looked: true });
}

/** After a dashboard start: a chat whose record says it waited for a provider gets its timer again. */
export function resumeWait(c, o = {}) {
  if (!c.limitWait || c.closed || !getAutoSwitch().enabled) return false;
  const idle = !!c.limitWait.idle;
  if (!idle) c.limitRestored = true;
  waitForFree(c, { ok: false }, o, c.limitWait.until, idle);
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
    // A turn that asked nothing (a task notification at its end, output 0): nobody answered it, the record is older.
    if (ev.usage && Number(ev.usage.output) === 0) return false;
    const sv = routerSessions()[c.conversationId];
    const pend = c.pendingMove || null;
    // The provider the move left is never the one who answered it (the router's hand-offs move the record's time on).
    const known = sv && usableOrder().includes(sv.profile) && !(pend && sv.profile === pend.from) ? sv.profile : null;
    // A record older than the move has not seen the answer yet: the one moved to is then the best known.
    const who = pend ? (known && sv.at >= pend.at ? known : pend.to) : known;
    c.pendingMove = null;
    if (!who) return false;
    const prev = c.lastAnswer || null;
    c.lastAnswer = who;
    if (who === prev && !pend) return false;
    const limited = outFor(c);
    const from = pend ? pend.from : prev;
    const paid = billed(who) ? ' (billed by use)' : '';
    let line;
    if (pend && pend.timed) line = `${o.label(who)}${paid} is free again: carried on.`;
    else if (pend || (from && limited[from])) line = `Moved to ${o.label(who)}${paid}${pend && pend.looked ? '' : ' at the end of this reply'}: ${leftWords(o, from, pend ? pend.reason : refusedReason(limited, from), pend && pend.why)}.`;
    else if (from && usableOrder().indexOf(who) < usableOrder().indexOf(from)) line = `Back on ${o.label(who)}${paid}: it is free again.`;
    else if (from) line = `Moved to ${o.label(who)}${paid} at the end of this reply: ${o.label(from)} could not take the work.`;
    else if (paid) {
      const m = usableOrder().find((n) => n !== who && limited[n]); // why the work went to a key: the provider before it is out
      line = `Answered by ${o.label(who)}${paid}${m ? `: ${o.label(m)} ${refusedReason(limited, m)}` : ''}.`;
    }
    else return false; // the first answer seen: nothing changed
    // The provider this line moved the chat to: the look that ends the old process next says nothing again (one line per move).
    c.saidMove = /^Moved to /.test(line) ? who : null;
    c.push({ kind: 'notice', level: 'info', text: `${withCompact(line, pend && pend.compact)}${/^Moved to /.test(line) ? replacedLine(o, from, who, limited) : ''}` });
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
// once per free-again (c.backWait names the provider; autoMove finding nobody to go back to clears it). A question of that
// work still open (an agent's OK) is waited for too, and named: the person's answer comes first.
function sayWaiting(c, to, o) {
  if (c.backWait === to) return;
  c.backWait = to;
  const asked = c.pending ? c.pending.size : 0;
  const text = asked
    ? `${o.label(to)} is free again. This chat goes back to it when you have answered and its background work has ended: ${asked} ${asked === 1 ? 'question' : 'questions'} waiting for your answer, ${workWords(c)}.`
    : `${o.label(to)} is free again. This chat goes back to it when its background work has ended: ${workWords(c)}.`;
  c.push({ kind: 'notice', level: 'info', topic: 'back-wait', text });
  c.emit?.('record');
  c.emit?.('state'); // the pill and the menu show the way back
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

// The way back would go to provider `to` but it is held (router/back.mjs returnHold): signed in again and not read
// yet: one read of it (o.readUsage), which decides at a later look; under the reserve: ONE line, until when. `stay`: the
// provider the chat stays on. The one check of both ways back (an Auto chat's, a carried chat's: backTo). → true: held.
function heldBack(c, to, stay, o) {
  const h = to && !swingHeld(c, to) ? returnHold(to) : null;
  if (!h || !h.unread) c.readAsked = null;
  if (!h) return false;
  if (h.unread) {
    if (c.readAsked !== to && typeof o.readUsage === 'function') {
      c.readAsked = to;
      Promise.resolve().then(() => o.readUsage(to)).catch(() => {});
    }
    return true;
  }
  const key = `${to}:${h.until}`;
  if (c.holdSaid === key) return true;
  c.holdSaid = key;
  const until = h.until ? clock(h.until) : 'its window resets';
  c.push({ kind: 'notice', level: 'info', text: `${o.label(to)} ${h.again ? 'is signed in again but has' : 'has'} ${Math.round(h.left)}% of its window left: this chat stays on ${o.label(stay)} until ${until}.` });
  c.emit?.('record');
  return true;
}

// The swing guard (design G step 8): after a way back to `to` whose first turn failed at a limit or a refusal within
// two minutes (c.swing, carryOn), the chat goes back there only when BOTH hold: a newer fact about `to` (the mark it
// failed with is gone: a sign-in, a good read, an end that passed; the caller asks only for a provider that is usable)
// and ten minutes since that failed return.
const swingHeld = (c, to) => !!(c.swing && c.swing.to === to && Date.now() < c.swing.at + SWING_HOLD_MS);

/**
 * After a turn of chat `c` (call it after limitMark, which has marked the provider), at a look of the watcher
 * (o.looked: lookOn), or when a wait for a free provider ends (o.timed). o: { auto (the name of Auto mode), label(name)
 * (the owner's name for a provider), send(c, text) (the chat's own way to deliver a message), resend(c, item) (a queued
 * message of the person's, sent again after the move) }.
 * → true when the chat was moved (and the continue prompt sent when work was owed).
 */
export async function carryOn(c, ev, o = {}) {
  if (c.moving) return false; // one move at a time: the one under way sends the only continue prompt
  let held = false;
  const hold = () => (held = c.moving = true); // from the decision until the prompt (and what was queued) went
  try {
    const as = getAutoSwitch();
    if (ev && ev.ok) c.autoCarried = null;
    if (!o.timed) clearWait(c); // a turn ended: whatever was waited for is decided again now // a turn that went well starts the count again
    if (!c.profile || ((c.engine && c.engine.id) || 'claude') !== 'claude') return false;
    // A turn that really answered shows the limit is over; a result turn that Claude Code ends "ok" with no request
    // (providerlimit.mjs) says nothing: the move that was owed stays owed.
    if (ev && ev.ok && ev.usage && ev.usage.output > 0) {
      c.limitOwed = false;
      c.owed = null;
      c.lastGoodAt = Date.now();
      if (!c.turn && !moveDue(c, o)) c.resumeOwed = null; // answered where it stays: what the prompt named is taken up
      if (c.signinOwed) {
        c.signinOwed = null;
        c.emit?.('record');
      }
    }
    // A turn cut by the limit or a refusal on a provider picked by hand: work is owed under this sign-in, kept in the
    // record, so a new sign-in carries it on by itself, also with no process or after a restart of the dashboard.
    if (!o.looked && !o.timed && c.profile !== o.auto && c.session && c.startTag && endedOnUsageLimit(c)) {
      c.signinOwed = { as: c.profile, tag: c.startTag };
      c.emit?.('record');
    }
    // Auto mode off: only a new sign-in of the provider the chat runs as starts its process again (moveDue), nothing moves.
    if (!as.enabled && moveDue(c, o)?.why !== 'signin') return false;
    if (c.turn) return false;
    if (o.looked && c.owed && (c.owed.tries || 0) >= TRIES && c.owed.marks === marksKey()) return false;
    const due = moveDue(c, o);
    const on = !!due && due.kind === 'on';
    // Work that runs on a provider that is out dies there (every request of it is refused or handed off): the move does
    // not wait for it, it ends it and names it (a shell too: it would hold the chat on the dead provider for ever).
    // After his Stop a new sign-in of a provider picked by hand only ends the process: nothing carries on by itself.
    const owes = !(on && due.why === 'signin' && c.handStop && c.profile !== o.auto) && !!(c.limitRestored || c.limitOwed || endedOnUsageLimit(c) || c.owed || (on && (c.busy() || c.resumeOwed || (due.why === 'signin' && c.signinOwed && c.signinOwed.as === due.from))));
    if (!owes && !(due && (o.looked || due.why === 'wall' || due.why === 'billed'))) return false;
    if (c.busy() && !due && !(o.timed && c.session)) {
      // Background work still runs and the provider is not known to be out: the move waits until it has ended, looking again soon.
      c.limitOwed = true;
      if (!c.limitSaid) {
        c.limitSaid = true;
        const lim = outFor(c);
        const left = c.profile === o.auto ? usableOrder().filter((n) => lim[n]).sort((a, b) => lim[b].at - lim[a].at)[0] : c.profile;
        const next = nextProfile(c.profile, Date.now(), chatModel(c));
        c.push({ kind: 'notice', level: 'info', text: `${left ? o.label(left) : 'The provider'} ${refusedReason(lim, left, c.limit && c.limit.error === 'auth')}. This chat moves${next ? ` to ${o.label(next)}` : ' on'} when its background work has ended: ${workWords(c)}.` });
        c.emit?.('record');
      }
      clearTimeout(c.carryTimer);
      c.carryTimer = setTimeout(() => carryOn(c, ev, o), o.recheckMs ?? RECHECK_MS);
      c.carryTimer.unref?.();
      return false;
    }
    clearTimeout(c.carryTimer);
    c.carryTimer = null;
    c.limitOwed = false;
    c.limitSaid = false;
    const limited = outFor(c);
    const auto = c.profile === o.auto;
    // A provider that is not marked (the state folder could not be written) is not left: two providers would bounce.
    c.limitRestored = false;
    if (auto && o.timed && c.session && c.autoAs && !due) {
      // Woken because a provider is free, and it is the one this process runs as: the work goes on in it, nothing ends.
      const lost = merge(stoppedWork(c, (c.limit && c.limit.at) || Date.now()), kept(c, 'lost'));
      const shells = kept(c, 'shells');
      hold();
      c.push({ kind: 'notice', level: 'info', text: `${o.label(c.autoAs)} is free again: carried on.` });
      c.lastAnswer = c.autoAs; // its own line is this one: the answer is not said again
      c.emit?.('record');
      const went = await sendOn(c, promptOf(as.prompt, lost, shells), { as: c.autoAs, lost, shells }, c.autoAs, o);
      if (went) noteMoved(c, c.autoAs, c.autoAs, 'limit', true);
      return went;
    }
    if (c.owed && !due) {
      // Owed work, and the provider it ran on is usable again (or the start picks one): it only goes on.
      hold();
      const owed = { ...c.owed, lost: merge(c.owed.lost, kept(c, 'lost')), shells: merge(c.owed.shells, kept(c, 'shells')) };
      const target = c.profile === o.auto ? nextProfile(o.auto, Date.now(), chatModel(c)) || owed.as : c.profile;
      const went = await sendOn(c, promptOf(as.prompt, owed.lost, owed.shells), owed, target, o);
      if (went) noteMoved(c, owed.as || target, target, 'limit', true);
      if (went) for (const q of owed.queue || []) await (o.resend ? o.resend(c, q) : o.send(c, q.text));
      return went;
    }
    if (!auto && !limited[c.profile] && !on) {
      // Woken by its timer (or restarted) and its own provider is free again: it goes on there, once per limit.
      if (!o.timed || (c.limit && c.limit.waked === c.limit.at)) return false;
      if (c.limit) c.limit = { ...c.limit, waked: c.limit.at };
      hold();
      c.push({ kind: 'notice', level: 'info', text: `${o.label(c.profile)} is free again. Carrying on.` });
      c.emit?.('record');
      await o.send(c, as.prompt);
      noteMoved(c, c.profile, c.profile, 'limit', true);
      return true;
    }
    const to = due ? due.to || null : nextProfile(c.profile, Date.now(), chatModel(c));
    if (!to) {
      // Nothing is free: the card says what each provider of the order waits for, and the chat looks again by itself.
      const order = usableOrder().filter((n) => limited[n]);
      const first = order[0];
      const ends = order.map((n) => limited[n].until);
      if (!c.limit && o.looked && due && limited[due.from]) c.limit = { at: Date.now(), error: due.why === 'auth' ? 'auth' : 'rate_limit', text: limited[due.from].text || '', looked: true }; // seen by the look: the card shows it before a turn fails
      const idle = !!o.looked && !owes; // a chat at rest: its wait ends with nothing sent (wakeIdle)
      if (first && c.limit) {
        // The timer below is set whenever a provider has an end: say so, with the time of the first one that is only at a limit.
        const back = order.filter((n) => limited[n].reason !== 'auth').map((n) => limited[n].until);
        const itself = back.length && !idle ? ` Hoprig carries on by itself at ${clock(Math.min(...back))}.` : '';
        const refused = order.filter((n) => limited[n].reason === 'auth');
        c.limit = { ...c.limit, every: refused.length
          ? `Every provider in the order is out of reach. ${order.map((n) => (limited[n].reason === 'auth' ? `${o.label(n)} needs a sign-in` : `${o.label(n)} is free again at ${clock(limited[n].until)}`)).join('; ')}.${itself}`
          : `Every provider in the order is at its limit. ${o.label(first)} is free again at ${clock(limited[first].until)}.${itself}` };
      }
      c.emit?.('state'); // the card shows the line now
      if (ends.length) waitForFree(c, ev, o, Math.min(...ends), idle);
      return false;
    }
    // Auto leaves the account its process ran as (moveDue), else the one the router marked last among the order's.
    const from = on ? due.from : auto ? usableOrder().filter((n) => limited[n]).sort((a, b) => limited[b].at - limited[a].at)[0] : c.profile;
    const reason = on ? due.reason || WHY[due.why] : refusedReason(limited, from, c.limit && c.limit.error === 'auth');
    const cause = on ? CAUSE_OF[due.why] || 'limit' : (from && limited[from] && limited[from].reason === 'auth') || (c.limit && c.limit.error === 'auth') ? 'signin' : 'limit';
    const wall = on && (due.why === 'wall' || due.why === 'billed'); // a move at a reply end (R1 or R2): the old one still serves
    const again = on && due.why === 'signin'; // the same provider, signed in again: the process starts again, nothing moves
    const againLine = again ? `${o.label(to)} was signed in again: this chat starts again with the new sign-in.` : '';
    if (again) {
      c.limit = null; // a refusal of the old sign-in is over with it, and so is the work owed under it
      c.signinOwed = null;
    }
    // E8, once the move is decided and before the old process stops. Near the wall (it still serves): its own /compact
    // there first, then the move. Out already (a limit, a refused sign-in): no compact can run there; said with the move.
    let compactLine = '';
    if (wall && due.compact) {
      hold();
      c.compactTried = from; // one compact per wall (wallDue): a reply end before this move goes moves without another
      const failed = await compactOn(c, o);
      if (c.closed || c.turn) return false; // the person wrote meanwhile: his turn runs; its end decides again
      compactLine = failed ? `The compact on ${o.label(from)} before the move did not work (${failed}): moved without it.` : `Compacted on ${o.label(from)} before the move, so ${o.label(to)} starts from the shorter conversation.`;
    } else if (on && !wall && from && ['limit', 'auth', 'signout'].includes(due.why) && compactWanted(c, to, from)) {
      // Only a provider that cannot serve any more could not compact (one taken out of the order still serves).
      compactLine = `Moved without a compact first: ${o.label(from)} ${reason}, so it could not compact.`;
    }
    if (on && c.compactTried === from) c.compactTried = null; // it leaves that provider now: its wall is behind it
    if (wall && due.why === 'wall' && auto && from) c.avoidAs = [from]; // its next start skips the provider left at its wall (run.mjs)
    if (on && auto) c.autoTo = to; // …and goes where this line says, while that one is usable (run.mjs, launch.mjs)
    if (!owes) {
      // At rest, nothing owed (a look saw the provider out): the idle process ends, no prompt; the next message goes on there.
      // The reply already went to `to` and its line said so (noteAnswer): the process ends, and nothing is said twice.
      const told = auto && !again && !compactLine && c.saidMove === to && c.lastAnswer === to;
      c.saidMove = null;
      if (auto || again) {
        c.stop({ now: true });
        if (auto) c.lastAnswer = to;
      } else {
        const was = c.carried ? c.carried.from : c.profile;
        c.setProfile(to, o.label(to), { quiet: true });
        c.carried = { from: was };
        c.emit?.('state');
      }
      if (!told) c.push({ kind: 'notice', level: 'info', text: `${withCompact(againLine || `The next reply goes to ${o.label(to)}: ${leftWords(o, from, reason, due && due.why)}.`, compactLine)}${again ? '' : replacedLine(o, from, to, limited)}` });
      c.emit?.('record');
      if (!again) noteMoved(c, from || null, to, cause, false); // a new sign-in at rest only ends the process: no move
      return true;
    }
    // An Auto chat whose provider refused without a new mark (a limit the router does not mark) would be moved on and
    // on: carry on only when the set of marked providers has grown since the last carry-on, else the card asks. A
    // process that runs as a provider that is out (moveDue) is a fact of its own: it always moves.
    const marked = usableOrder().filter((n) => limited[n]);
    if (auto && !on) {
      if (c.autoCarried && marked.every((n) => c.autoCarried.includes(n))) return false;
    }
    if (auto) c.autoCarried = marked;
    hold();
    const since = (from && limited[from] && limited[from].at) || (c.limit && c.limit.at) || Date.now();
    const lost = merge(merge(stoppedWork(c, since, on), c.owed ? c.owed.lost : []), kept(c, 'lost'));
    const shells = merge(merge(on ? endedShells(c) : [], c.owed ? c.owed.shells : []), kept(c, 'shells'));
    // A message of the person's queued in the process goes with the chat: sent again after the continue prompt.
    const items = c.queue && Array.isArray(c.queue.items) ? c.queue.items : [];
    const carry = [...((c.owed && c.owed.queue) || []), ...items.filter((q) => !q.taken)];
    if (items.some((q) => !q.taken)) c.queue.items = items.filter((q) => q.taken);
    // An agent's open question: that agent ends with the process and asks again under the next provider.
    if (on && c.pending && c.pending.size) cancelAsks(c);
    // Who really took the work: for an Auto chat the router wrote down which account served last (it may have gone past a
    // refused one onto a provider billed by use inside the turn); a chat on one provider is served by the one it moved to.
    let took = to;
    let known = false;
    if (auto && c.conversationId && !again) {
      const sv = routerSessions()[c.conversationId];
      if (sv && sv.profile !== from && sv.profile !== o.auto && usableOrder().includes(sv.profile) && sv.at >= ((c.limit && c.limit.at) || 0) - 120_000) {
        took = sv.profile;
        known = true;
      }
    }
    // One plain line with its reason: where the work really went (billed by use said), and why the provider before it was left.
    const when = o.looked ? '' : ' at the end of this reply';
    const line = again ? againLine : o.timed ? `${o.label(took)}${billed(took) ? ' (billed by use)' : ''} is free again: carried on.` : `Moved to ${o.label(took)}${billed(took) ? ' (billed by use)' : ''}${when}: ${leftWords(o, from, reason, on && due.why)}.`;
    // An Auto chat whose answer is not there yet: the router may still pass a provider that refuses and serve a key, so the
    // line is written when the continue has been answered (noteAnswer), with the name of who really answered.
    const later = auto && !known && !again && !!c.conversationId;
    c.pendingMove = later ? { from: from || null, to, reason, why: on ? due.why : null, at: Date.now(), timed: o.timed === true, looked: o.looked === true, ...(compactLine ? { compact: compactLine } : {}) } : null; // a move replaces an older one that was never answered
    if (auto || again) {
      c.stop({ now: true });
    } else {
      const was = c.carried ? c.carried.from : c.profile;
      c.setProfile(to, o.label(to), { quiet: true, end: true });
      c.carried = { from: was };
      c.emit?.('state');
    }
    if (!later) {
      c.push({ kind: 'notice', level: 'info', text: `${withCompact(line, compactLine)}${again || o.timed ? '' : replacedLine(o, from, took, limited)}` });
      if (auto) c.lastAnswer = took;
    }
    c.emit?.('record');
    // It left the provider a way back had just taken it to, before any answer there: a swing. Said once; no way back
    // to it before ten minutes and a newer fact (swingHeld).
    const tried = c.backTried;
    if (tried && from && tried.to === from && Date.now() - tried.at < SWING_FAIL_MS && !((c.lastGoodAt || 0) >= tried.at)) {
      c.swing = { to: from, at: Date.now() };
      c.push({ kind: 'notice', level: 'info', text: `${o.label(from)} was not usable after all: this chat stays on ${o.label(took)} until ${clock(c.swing.at + SWING_HOLD_MS)} at least.` });
      c.emit?.('record'); // kept with the chat: a restart within the hold keeps it (chat.mjs)
    }
    c.backTried = null;
    if (lost.length || shells.length) c.push({ kind: 'notice', level: 'info', text: killedLine(lost, o.label(took), on ? HEAD[due.why] : HEAD.limit, shells, again ? SHELLS[0] : undefined) });
    const went = await sendOn(c, promptOf(as.prompt, lost, shells, again ? HEAD.signin : on && (due.why === 'order' || wall) ? HEAD.order : HEAD.limit, again ? SHELLS[1] : undefined), { as: from, lost, shells, queue: carry }, took, o);
    noteMoved(c, again ? to : from || null, took, cause, went);
    if (went) for (const q of carry) await (o.resend ? o.resend(c, q) : o.send(c, q.text));
    return went;
  } catch {
    return false; // a move that fails leaves the chat as it was: the card still asks
  } finally {
    if (held) c.moving = false;
  }
}

// The way back with background work running: with backWhen "now" the agents and workflows are ended and resumed by the
// continue prompt (a shell or a monitor cannot be continued: the move waits for it). → { lost } | null (wait)
function backEnds(c, o) {
  if (getAutoSwitch().backWhen !== 'now' || typeof o.send !== 'function') return null;
  const list = c.tasks && c.tasks.work ? c.tasks.work() : [];
  if (!list.length || list.some((w) => !resumable(w))) return null;
  return { lost: merge(list.map(named), kept(c, 'lost')) };
}

// After the way back ended work: the line, and the continue prompt sent by Hoprig (a failure makes it owed).
function backResume(c, to, ends, o) {
  if (!ends || !ends.lost.length) return;
  c.push({ kind: 'notice', level: 'info', text: killedLine(ends.lost, o.label(to), 'The move back ended') });
  c.moving = true; // one move at a time, until its prompt went
  void sendOn(c, promptOf(getAutoSwitch().prompt, ends.lost, [], 'The move back ended'), { as: null, lost: ends.lost, shells: [] }, to, o).finally(() => {
    c.moving = false;
  });
}

/**
 * Before a turn starts (the owner's message, or an idle chat's turn end) and at every look: a chat that was moved goes
 * back to its first provider when that one is free again (and still in the order). Only between turns, so one turn
 * never mixes two providers. Background work: with backWhen "now" it is ended and resumed under the first provider
 * (o.send: the continue prompt); else, or with a shell running, one line says the move waits. → true when it went back.
 */
export function backTo(c, o = {}) {
  try {
    if (c.moving) return false; // one move at a time
    // A question open while no work runs: nothing moves, nothing is said. One of running work (an agent's OK) only waits.
    if (!(c.queue && c.queue.length) && !c.turn && (!(c.pending && c.pending.size) || c.busy()) && getAutoSwitch().enabled) {
      if (c.profile === (o.auto || 'auto') && c.session && c.autoAs) {
        if (moveDue(c, o)) {
          // It runs as a provider that is out (taken out of the order, refused, signed out): a move on, with its own words.
          if (typeof o.send === 'function') void carryOn(c, { ok: false }, { ...o, looked: true });
          return false;
        }
        // A chat that runs as Auto has a process that holds ONE account's sign-in (c.autoAs, from its start): once a more
        // preferred one is free, the process ends, so that the next turn (the owner's, or one a background task
        // starts) begins on the account Auto picks first. Started there or moved there: the same.
        const first = autoMove(c.autoAs, 'return', { model: chatModel(c) });
        if (!first || swingHeld(c, first)) {
          if (!first) heldBack(c, autoMove(c.autoAs, 'return', { held: false, model: chatModel(c) }), c.autoAs, o);
          c.backWait = null;
          return false;
        }
        let ends = null;
        if (c.busy()) {
          ends = (c.pending && c.pending.size) ? null : backEnds(c, o); // an open question is never ended by the way back
          if (!ends) {
            sayWaiting(c, first, o);
            return false;
          }
        }
        noteMoved(c, c.autoAs, first, 'auto', !!(ends && ends.lost.length));
        c.autoAs = null;
        c.backWait = null;
        c.backTried = { to: first, at: Date.now() }; // its first turn there tells whether this was a swing (carryOn)
        c.lastAnswer = first; // its own line is this one: the next answer is not said again
        c.stop({ now: true });
        c.push({ kind: 'notice', level: 'info', text: `Back on ${o.label(first)}: it is free again.` });
        c.emit?.('record');
        backResume(c, first, ends, o);
        return true;
      }
    }
    if (!c.carried || c.turn || (c.queue && c.queue.length) || !getAutoSwitch().enabled) return false;
    const from = c.carried.from;
    if (c.profile === from) {
      c.carried = null;
      return false;
    }
    if (from in outFor(c) || !usableOrder().includes(from) || swingHeld(c, from) || from in wallsNow() || heldBack(c, from, c.profile, o)) {
      c.backWait = null;
      return false;
    }
    let ends = null;
    if (c.busy()) {
      ends = (c.pending && c.pending.size) ? null : backEnds(c, o);
      if (!ends) {
        sayWaiting(c, from, o); // setProfile would refuse: the move waits for the work's end
        return false;
      }
    }
    c.backWait = null;
    const left = c.profile;
    c.setProfile(from, o.label(from), { quiet: true, end: !!ends });
    noteMoved(c, left, from, 'auto', !!(ends && ends.lost.length));
    c.carried = null;
    c.backTried = { to: from, at: Date.now() };
    c.push({ kind: 'notice', level: 'info', text: `Back on ${o.label(from)}: it is free again.` });
    c.emit?.('state');
    c.emit?.('record');
    backResume(c, from, ends, o);
    return true;
  } catch {
    return false;
  }
}

// ---- a busy gateway (providers/table.mjs busyText) ----
// Its refusal is no limit: nothing moves. The turn it ended is carried on here, on the same provider, after the wait the
// answer names, with Hoprig's own continue message (o.send, as a move sends it), at most BUSY_TRIES times until a turn
// goes well or the person writes. Not for Tia's own chats or one spending her paid budget (as restart.mjs restartWay).
export const BUSY_TRIES = 3;
const BUSY_WAIT_S = 30; // when the answer names no wait
const BUSY_WAIT_MAX_S = 600;

/** The wait a busy answer names ("try again in 74 seconds"), in ms; BUSY_WAIT_S when it names none. */
export function busyWaitMs(text) {
  const m = /\btry again in (\d{1,5}) ?s(?:ec(?:ond)?s?)?\b/i.exec(String(text || ''));
  return Math.min(m ? Number(m[1]) : BUSY_WAIT_S, BUSY_WAIT_MAX_S) * 1000;
}

/**
 * After a turn of chat `c` (call it after carryOn, whose start clears what was waited for): a turn that ended on a busy
 * gateway is sent on after its wait, with one line. o: { send(c, text) }.
 * → true when a carry-on was set.
 */
export function busyOn(c, ev, o = {}) {
  clearTimeout(c.busyTimer);
  c.busyTimer = null;
  if (ev && ev.ok) c.busyTries = 0;
  if (!ev || ev.ok || c.lastEnd !== 'error' || !busyText(ev.error) || ((c.engine && c.engine.id) || 'claude') !== 'claude') return false;
  if (c.closed || c.handStop || c.byTia || c.hers || c.paidBudget || (c.busyTries || 0) >= BUSY_TRIES) return false;
  c.busyTries = (c.busyTries || 0) + 1;
  const ms = Math.max(1000, busyWaitMs(ev.error));
  // One line for a row of them: the turn ends that follow say themselves, and a turn that goes well ends the row.
  if (c.busyTries === 1) c.push({ kind: 'notice', level: 'info', text: `The gateway is busy (many requests at once). Carrying on by itself in ${Math.round(ms / 1000)} s.` });
  c.busyTimer = setTimeout(() => {
    c.busyTimer = null;
    // The person wrote, pressed Stop or the chat went on meanwhile: his step decides, nothing is sent.
    if (c.closed || c.handStop || c.turn || c.moving || c.busy() || (c.queue && c.queue.length) || c.lastEnd !== 'error') return;
    Promise.resolve(o.send(c, getAutoSwitch().prompt)).catch(() => {});
  }, ms);
  c.busyTimer.unref?.();
  return true;
}

/** Chat `c` waits to be carried on after a busy gateway (busyOn): its timer runs and no Stop or close ended it. */
export const busyWaiting = (c) => !!(c && c.busyTimer && !c.handStop && !c.closed);
