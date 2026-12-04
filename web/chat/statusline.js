// The living line: the last thing in the conversation while a turn runs (as Claude Code's spinner line sits right above
// its prompt). A small turning mark, what Claude does now (Thinking, Running: npm test, Writing), the seconds of the
// turn, and on a screen with a mouse "Esc to stop". It is where the eye is; there is no status line under the box any
// more (the branch is in the rail, the context in the ring). While an OK, a question or a plan waits there is no line:
// that card is the status. Only the words are read out by a screen reader, once per step; the seconds are not.
// A provider that has sent nothing at all for QUIET_MS since it was asked: the line says so, long before the coding
// tool gives up on it (Claude Code waits 5 minutes).
// The seconds are the step's own: a command's from when it began to run, any other step's from when the last block
// of the turn ended (the state's liveAt) or its own block began, never earlier than the turn. A step that streams out
// of sight (thinking, a call's input being written) says after FLOW_MS how much arrived so far ("· 12k characters so
// far"), from the deltas this page hears (heard) and the state's blocks; nothing new for STILL_MS: "· waiting for the
// provider". So a long step is seen to move, and one that does not is said plainly.
import { fill, h } from '../lib.js';
import { icon } from '../icons.js';
import { kilo, liveWords, took, touchScreen } from './words.js';

export const QUIET_MS = 30_000;
export const QUIET_WORD = 'Waiting for the provider: no answer yet';
export const FLOW_MS = 20_000;
export const STILL_MS = 60_000;
export const STILL_WORD = 'waiting for the provider';

/** What arrived of one block so far: "3.2k tokens so far" (thinking that sends only its estimate), "12k characters so far". */
export const flowWords = (b) => (b.tokens > 0 ? `${kilo(b.tokens)} tokens so far` : `${kilo(b.chars)} character${b.chars === 1 ? '' : 's'} so far`);
/** A block's key, for its deltas, its entry in the state and its final event alike. */
const keyOf = (x) => (x.kind === 'tool' || String(x.kind).startsWith('tool-') ? `tool:${x.id}` : x.blockId);
const STREAMS = new Set(['text-delta', 'thinking-delta', 'tool-start', 'tool-input']);
const ENDS = new Set(['text', 'thinking', 'tool', 'tool-result']);

/** Asked, and not one byte back yet: no text, thinking or call of the turn's own streams. */
const quiet = (v, w) => w.step === 'thinking' && v.activity === 'requesting' && !(v.live || []).some((b) => !b.agent);

/**
 * o: { runs(toolId) (false for a call that waits, was refused or runs in the background) }
 * → { el, paint(v, { since }) → whether the line is shown, heard(events), stop() }: while it shows, its seconds count up
 * once a second.
 * The seconds count from v.turnAt (when the turn began, on the chat's computer: v.skew puts it in this page's clock),
 * so a reload does not start them again; without it (an older computer) from opts.since, else from now.
 */
export function createLiveLine(o = {}) {
  const word = h('span.chat-live-word', { role: 'status', 'aria-live': 'polite' });
  const detail = h('span.chat-live-detail');
  const time = h('span.chat-live-time', { 'aria-hidden': 'true' });
  const flow = h('span.chat-live-flow', { 'aria-hidden': 'true' }); // what arrived of a long step, not read out
  const esc = h('span.chat-live-esc', { 'aria-hidden': 'true' }, 'Esc to stop');
  const el = h('div.chat-live.hidden', h('span.chat-live-mark', { 'aria-hidden': 'true' }, icon('sparkle', { size: 14 })), h('span.chat-live-text', word, detail), time, flow, esc);
  let since = null; // when the turn began, in this page's clock
  let v = null;
  // The turn's own blocks that stream now: { at (began, this page's clock; null unknown), chars, tokens, grewAt,
  // told (the state listed it: it goes when a later state does not) }.
  const blocks = new Map();
  let endedAt = null; // when this page heard the last block end
  const ended = new Set(); // blocks that ended: a delta of theirs that comes after (one batch: events first) is late
  let tick = null;
  let quietAt = null; // when this page first saw the provider asked with nothing back
  let w = null;
  let saidNow = null; // the words shown: filled again only when they change (a screen reader hears each fill)
  const skew = () => (v && Number.isFinite(v.skew) ? v.skew : 0);
  const newest = () => [...blocks.values()].reduce((a, b) => (!a || (b.at ?? -Infinity) >= (a.at ?? -Infinity) ? b : a), null);
  /** When this step began: a running command at its run, else the last end or the newest block, not before the turn. */
  const stepStart = () => {
    const starts = [since, v && Number.isFinite(v.liveAt) ? v.liveAt + skew() : null, endedAt];
    const run = w && w.step === 'running' ? (v.live || []).find((b) => !b.agent && b.kind === 'tool' && b.written && (!o.runs || o.runs(b.id) !== false)) : null;
    if (run) starts.push(Number.isFinite(run.runAt) ? run.runAt + skew() : null);
    else if (newest()) starts.push(newest().at);
    return Math.max(...starts.filter(Number.isFinite));
  };
  const silentNow = () => quietAt !== null && Date.now() - quietAt >= QUIET_MS;
  /** "12k characters so far", "waiting for the provider" or '' (a step that shows its own move, or a short one). */
  const flowNote = (start) => {
    if (!w || w.step !== 'thinking' || silentNow()) return '';
    const now = Date.now();
    const last = Math.max(start, ...[...blocks.values()].map((b) => b.grewAt));
    if (now - last >= STILL_MS) return STILL_WORD;
    const b = newest();
    return now - start >= FLOW_MS && b && (b.chars > 0 || b.tokens > 0) ? flowWords(b) : '';
  };
  const words = () => {
    const silent = silentNow();
    const said = silent ? QUIET_WORD : w.word;
    if (said !== saidNow) fill(word, (saidNow = said));
    el.dataset.step = silent ? 'waiting' : w.step;
  };
  const seconds = () => {
    const start = stepStart();
    fill(time, Number.isFinite(start) ? `· ${took(Math.max(0, Date.now() - start))}` : '');
    if (!w) return;
    words();
    const note = flowNote(start);
    fill(flow, note ? `· ${note}` : '');
  };
  /** The state's blocks of the turn's own: what this page did not hear (it opened mid-step) and what ended. */
  const follow = (state) => {
    const now = Date.now();
    const own = (state.live || []).filter((b) => !b.agent && !(b.kind === 'tool' && b.written));
    const keys = new Set(own.map(keyOf));
    for (const [k, b] of blocks) if (b.told && !keys.has(k)) blocks.delete(k);
    for (const x of own) {
      const k = keyOf(x);
      if (ended.has(k)) continue;
      let b = blocks.get(k);
      if (!b) blocks.set(k, (b = { at: null, chars: 0, tokens: 0, grewAt: now }));
      b.told = true;
      if (Number.isFinite(x.at)) b.at = x.at + skew();
      const chars = Number.isFinite(x.chars) ? x.chars : 0;
      const tokens = Number.isFinite(x.tokens) ? x.tokens : 0;
      if (chars > b.chars || tokens > b.tokens) b.grewAt = now;
      b.chars = Math.max(b.chars, chars);
      b.tokens = Math.max(b.tokens, tokens);
    }
  };
  return {
    el,
    paint(state, opts = {}) {
      v = state;
      w = liveWords(v, { runs: o.runs });
      const shown = !!w;
      el.classList.toggle('hidden', !shown);
      clearInterval(tick);
      tick = null;
      if (!shown) {
        delete el.dataset.step;
        quietAt = null;
        blocks.clear();
        ended.clear();
        endedAt = null;
        return false;
      }
      follow(v);
      if (!quiet(v, w)) quietAt = null;
      else if (quietAt === null) quietAt = Date.now();
      since = Number.isFinite(v.turnAt) ? v.turnAt + (Number.isFinite(v.skew) ? v.skew : 0) : Number.isFinite(opts.since) ? opts.since : Date.now();
      saidNow = null;
      fill(detail, w.detail ? [': ', h('code.chat-live-cmd', w.detail)] : '');
      esc.classList.toggle('hidden', touchScreen());
      seconds();
      tick = setInterval(seconds, 1000);
      if (tick && typeof tick.unref === 'function') tick.unref();
      return true;
    },
    /** The live deltas and the numbered events this page hears (not a reset's history): what streams and what ended. */
    heard(list) {
      const now = Date.now();
      for (const ev of list || []) {
        if (!ev || ev.agent) continue;
        if (ENDS.has(ev.kind)) {
          blocks.delete(keyOf(ev));
          ended.add(keyOf(ev));
          endedAt = now;
          continue;
        }
        if (!STREAMS.has(ev.kind)) continue;
        const k = keyOf(ev);
        if (ended.has(k)) continue;
        let b = blocks.get(k);
        if (!b) blocks.set(k, (b = { at: now, chars: 0, tokens: 0, grewAt: now, told: false }));
        const chars = ev.kind === 'tool-input' ? Number(ev.chars) || 0 : b.chars + String(ev.text || '').length;
        const tokens = Number.isFinite(ev.tokens) ? ev.tokens : b.tokens;
        if (chars > b.chars || tokens !== b.tokens) b.grewAt = now;
        b.chars = Math.max(b.chars, chars);
        b.tokens = tokens;
      }
    },
    stop: () => clearInterval(tick),
  };
}
