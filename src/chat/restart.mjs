// "Carry on after a restart" (src/autoswitch.mjs carryRestart): a chat that was working when the dashboard stopped (a
// turn ran, or background work did) is sent on by Hoprig once the dashboard is up again, under the provider Auto mode
// picks now, with one line and a continue message that says a step may already have been done. Off: the one line that
// says the turn was cut, as before (feature.mjs resumeCut).
//
// What a chat was doing is kept in its record at every change of it (workingNow; feature.mjs writes the record only
// when it changes), so a dashboard that ended without its own stop (a crash, a kill) knows it too.
import { getAutoSwitch, nextProfile, unavailableProfiles } from '../autoswitch.mjs';
import { WHY, outWhy, promptOf } from './automove.mjs';
import { chatModel } from './providerlimit.mjs';
import { noteChat } from '../movelog.mjs';
import { autoMove } from '../router/back.mjs';
import { routerSessions } from '../routerstate.mjs';

export const RESTART_GAP_MS = 2000; // between two chats carried on after one restart: never all in the same second
const AGAIN_MS = 60_000; // a second restart within this time of a carry sends nothing again
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const CUT_TEXT_MAX = 20_000; // of each text block a stop keeps: its last part
const CUT_TEXTS_MAX = 10;

/**
 * The cut of chat `c` (feature.mjs close) as its record keeps it: with the text the turn was writing when the
 * dashboard stopped (its open text blocks), which the coding tool's file has not got yet. Taken once, at the first
 * write after the cut: the chat's end that follows empties the blocks. A turn that ends normally has no cut, so
 * nothing is kept.
 */
export function cutWithText(c) {
  if (!c.cut.texts) {
    const texts = [...c.live.values()].filter((b) => b.kind === 'text' && !b.agent && b.text.trim()).slice(-CUT_TEXTS_MAX).map((b) => b.text.slice(-CUT_TEXT_MAX));
    c.cut = { ...c.cut, texts };
  }
  const { texts, ...rest } = c.cut;
  return texts.length ? c.cut : rest;
}

/** The text a stop kept with its cut (cutWithText), as the record gives it back: put back by markRestartCut. */
export const keptTexts = (cut) => (cut && Number.isFinite(cut.at) && Array.isArray(cut.texts)
  ? cut.texts.filter((x) => typeof x === 'string' && x.trim()).slice(-CUT_TEXTS_MAX).map((text) => ({ text: text.slice(-CUT_TEXT_MAX), at: cut.at }))
  : []);

/**
 * The events of a conversation read back after a restart that cut its last turn: what Claude Code wrote down for that
 * cut reads as the person's Stop (a stopped result, then "Stopped."). Its calls are marked `restart` (the page says
 * "ended by the dashboard's restart") and the "Stopped." of that turn goes: nobody pressed Stop (HANDSOFF-18). An
 * earlier turn is left as it is. → the new list, or null when the last turn has nothing of it.
 */
export function restartCut(events) {
  let from = 0;
  for (let i = events.length - 1; i >= 0; i--) if (events[i].kind === 'user' && !events[i].agent) { from = i + 1; break; }
  let changed = false;
  const out = events.slice(0, from);
  for (const e of events.slice(from)) {
    if (e.kind === 'tool-result' && e.stopped && !e.restart) {
      out.push({ ...e, restart: true });
      changed = true;
    } else if (e.kind === 'notice' && !e.agent && e.text === 'Stopped.') changed = true;
    else out.push(e);
  }
  return changed ? out : null;
}

/**
 * Chat `c`, its conversation read back after a restart that cut its turn: the cut said as the restart's (restartCut),
 * and the text the turn wrote up to the cut (c.cutTexts, kept by the stop) after it, before the restart's line.
 */
export function markRestartCut(c) {
  const kept = (c.cutTexts || []).map((t, n) => ({ kind: 'text', blockId: `cut:${t.at}:${n}`, text: t.text, agent: null, at: t.at }));
  c.cutTexts = null;
  const events = restartCut(c.events || []);
  if (!events && !kept.length) return;
  c.reset([...(events || c.events), ...kept], c.base);
  c.emit?.('change');
}

/** What chat `c` does now, for its record: null at rest (or stopped by the person), else { turn, asked, work }. */
export function workingNow(c) {
  if (c.closed || c.handStop || !c.busy()) return null;
  const work = (c.tasks && c.tasks.work ? c.tasks.work() : []).filter((w) => ID_RE.test(String(w.taskId || ''))).slice(0, 12).map((w) => ({ type: w.type || 'task', taskId: String(w.taskId) }));
  return { turn: !!c.turn, asked: c.pending.size > 0, work };
}

const keyOf = (w) => (w ? JSON.stringify([w.turn, w.asked, w.work.map((x) => `${x.type} ${x.taskId}`)]) : '');

/** Keep what chat `c` does now on `c.working`. → true when it changed (the caller writes the record). */
export function noteWorking(c) {
  const w = workingNow(c);
  if (c.restartOwed && !w) return false; // kept until its continue message is sent (carryAfterRestart)
  if (keyOf(w) === keyOf(c.working)) return false;
  c.working = w ? { ...w, at: Date.now() } : null;
  return true;
}

/**
 * At the dashboard's start, for a chat whose record says it was working (`was`: its kept `working`, or { turn: true,
 * work: [] } for a record that has only the cut of an older version). → 'carry' (it goes on: send() below), or 'old'
 * (the one line of before: switch off, Tia's own chat or one marked hers or spending her paid budget, another coding tool, stopped by the person, a question open for
 * the person, or carried on less than a minute ago).
 */
export function restartWay(c, was) {
  if (!was || !getAutoSwitch().carryRestart) return 'old';
  if (c.engine.id !== 'claude' || c.byTia || c.hers || c.paidBudget || c.restoredMark || c.handStop || was.asked) return 'old';
  if (c.restartCarried && Date.now() - c.restartCarried < AGAIN_MS) return 'old';
  return 'carry';
}

/** The continue message after a restart: what may be done already, then the work it stopped by type and id only. */
export function restartPrompt(was) {
  const work = Array.isArray(was && was.work) ? was.work.filter((w) => ID_RE.test(String(w.taskId || ''))) : [];
  const named = work.map((w) => ({ id: `${w.type} ${w.taskId}` }));
  const lost = named.filter((x, i) => work[i].type === 'agent' || work[i].type === 'workflow');
  const shells = named.filter((x, i) => !(work[i].type === 'agent' || work[i].type === 'workflow'));
  const base = `The dashboard restarted while you were working. A step that was running may already have been done: check before you repeat it. ${getAutoSwitch().prompt}`;
  return promptOf(base, lost, shells, 'The restart stopped', 'Ended by the restart');
}

/**
 * Carry chat `c` on (restartWay said 'carry'): a chat on one provider that is out now goes to the next one of the
 * order first (Auto mode's own choice at a move, only with Auto mode on); an Auto chat's start picks by itself. Then
 * the continue message, as Hoprig's own (o.send). One move at a time (c.moving, automove.mjs). → true when it went.
 */
export async function carryAfterRestart(c, was, o, hh = null) {
  if (c.loading) await c.loading.catch(() => {}); // the conversation's read first: it starts the page over
  if (was && was.turn) markRestartCut(c); // a call the restart cut is not said as stopped by the person
  if (c.closed || c.busy() || c.moving || c.handStop) {
    c.restartOwed = false; // the person wrote meanwhile (his message carries it on) or pressed Stop
    return false;
  }
  c.moving = true;
  const before = c.profile; // the record of moves says from which provider it went on (src/movelog.mjs)
  try {
    // Said, and kept as carried, only now at the send: a chat whose turn never came still shows nothing and keeps its work.
    c.restartOwed = false;
    c.working = null;
    c.restartCarried = Date.now();
    const at = hh || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    // Where it starts now when the provider it ran as before the restart is out: said in the one line, in the move lines'
    // words. An Auto chat ran as the account the router last wrote down for its conversation; its start goes where the
    // line says (c.autoTo, run.mjs) and that answer is not said again (c.lastAnswer, automove.mjs noteAnswer).
    let under = '';
    const as = getAutoSwitch();
    const model = chatModel(c); // a provider at the limit of another model than the chat's is not out for it
    const out = unavailableProfiles(Date.now(), model);
    if (as.enabled && c.profile !== o.auto && c.profile in out) {
      const to = nextProfile(c.profile, Date.now(), model);
      if (to) {
        under = ` under ${o.label(to)}: ${o.label(c.profile)} ${WHY[outWhy(c.profile, false, out)]}`;
        const from = c.carried ? c.carried.from : c.profile;
        c.setProfile(to, o.label(to), { quiet: true });
        c.carried = { from };
        c.emit?.('state');
      }
    } else if (as.enabled && c.profile === o.auto && c.conversationId) {
      const before = routerSessions()[c.conversationId]?.profile;
      const why = before ? outWhy(before, true, out) : null;
      const to = why ? autoMove(before, 'limit', { out: why === 'signout' || why === 'order', model }) : null;
      if (to && to !== before) {
        under = ` under ${o.label(to)}: ${o.label(before)} ${WHY[why]}`;
        c.autoTo = to;
        c.lastAnswer = to;
      }
    }
    c.push({ kind: 'notice', level: 'info', text: `The dashboard restarted at ${at}. Carrying on${under}.` });
    c.emit?.('record');
    await o.send(c, restartPrompt(was));
    noteChat({ chat: c.id, from: before, to: c.profile, cause: 'restart', carried: true, sentence: 'restart' });
    return true;
  } catch (e) {
    c.push({ kind: 'notice', level: 'warning', text: `Could not carry on after the restart: ${String((e && e.message) || 'the coding tool did not start').replace(/\s+/g, ' ').slice(0, 160)}.` });
    return false;
  } finally {
    c.moving = false;
  }
}

/** One after another, `gap` ms apart; `gone()` true: the dashboard stops, nothing more starts. */
export async function carryAll(list, o, gap = RESTART_GAP_MS, gone = () => false) {
  for (let i = 0; i < list.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, gap).unref?.());
    if (gone()) return;
    await carryAfterRestart(list[i].c, list[i].was, o, list[i].hh).catch(() => false);
  }
}
