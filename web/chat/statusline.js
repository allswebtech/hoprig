// The living line: the last thing in the conversation while a turn runs (as Claude Code's spinner line sits right above
// its prompt). A small turning mark, what Claude does now (Thinking, Running: npm test, Writing), the seconds of the
// turn, and on a screen with a mouse "Esc to stop". It is where the eye is; there is no status line under the box any
// more (the branch is in the rail, the context in the ring). While an OK, a question or a plan waits there is no line:
// that card is the status. Only the words are read out by a screen reader, once per step; the seconds are not.
// A provider that has sent nothing at all for QUIET_MS since it was asked: the line says so, long before the coding
// tool gives up on it (Claude Code waits 5 minutes).
import { fill, h } from '../lib.js';
import { icon } from '../icons.js';
import { liveWords, took, touchScreen } from './words.js';

export const QUIET_MS = 30_000;
export const QUIET_WORD = 'Waiting for the provider: no answer yet';

/** Asked, and not one byte back yet: no text, thinking or call of the turn's own streams. */
const quiet = (v, w) => w.step === 'thinking' && v.activity === 'requesting' && !(v.live || []).some((b) => !b.agent);

/**
 * o: { runs(toolId) (false for a call that waits, was refused or runs in the background) }
 * → { el, paint(v, { since }) → whether the line is shown, stop() }: while it shows, its seconds count up once a second.
 * The seconds count from v.turnAt (when the turn began, on the chat's computer: v.skew puts it in this page's clock),
 * so a reload does not start them again; without it (an older computer) from opts.since, else from now.
 */
export function createLiveLine(o = {}) {
  const word = h('span.chat-live-word', { role: 'status', 'aria-live': 'polite' });
  const detail = h('span.chat-live-detail');
  const time = h('span.chat-live-time', { 'aria-hidden': 'true' });
  const esc = h('span.chat-live-esc', { 'aria-hidden': 'true' }, 'Esc to stop');
  const el = h('div.chat-live.hidden', h('span.chat-live-mark', { 'aria-hidden': 'true' }, icon('sparkle', { size: 14 })), h('span.chat-live-text', word, detail), time, esc);
  let since = null;
  let tick = null;
  let quietAt = null; // when this page first saw the provider asked with nothing back
  let w = null;
  let saidNow = null; // the words shown: filled again only when they change (a screen reader hears each fill)
  const words = () => {
    const silent = quietAt !== null && Date.now() - quietAt >= QUIET_MS;
    const said = silent ? QUIET_WORD : w.word;
    if (said !== saidNow) fill(word, (saidNow = said));
    el.dataset.step = silent ? 'waiting' : w.step;
  };
  const seconds = () => {
    fill(time, since === null ? '' : `· ${took(Math.max(0, Date.now() - since))}`);
    if (w) words();
  };
  return {
    el,
    paint(v, opts = {}) {
      w = liveWords(v, { runs: o.runs });
      const shown = !!w;
      el.classList.toggle('hidden', !shown);
      clearInterval(tick);
      tick = null;
      if (!shown) {
        delete el.dataset.step;
        quietAt = null;
        return false;
      }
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
    stop: () => clearInterval(tick),
  };
}
