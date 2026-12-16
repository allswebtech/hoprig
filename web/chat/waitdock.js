// What waits for the person stays where the person types, as in the Claude Code desktop app: a question of the coding
// tool, an OK, a plan to approve, an MCP server's question (asks.js cards). While it waits its card sits right above the
// message box (over the status line), outside the conversation that scrolls, so later lines (an agent's steps, task notices, a second
// question) never push it away and "Show earlier messages" never folds it. Its place in the conversation keeps an
// empty mark; once answered (or no longer waited for) the card goes back there, answered. Several at once: the oldest
// shows, with "1 of 3 waiting"; the next one comes when it is answered.
import { fill, h } from '../lib.js';

/** o: { changed() (what shows here changed: its height may have) } */
export function createWaitDock(o = {}) {
  const count = h('p.chat-waitdock-count');
  const slot = h('div.chat-waitdock-card');
  const el = h('div.chat-waitdock.hidden', { role: 'region', 'aria-label': 'Waiting for your answer' }, count, slot);
  let order = []; // the cards that wait, oldest first

  /** The card shown now (the number keys answer it), or null. */
  const current = () => order.find((c) => !c.done) || null;

  let shown = { card: null, n: 0 }; // as last drawn
  function paint() {
    order = order.filter((c) => !c.done);
    const now = order[0] || null;
    const n = order.length;
    // The card shown is not put in again when only the count changed: a field of it being typed in keeps the focus.
    const cardChanged = shown.card !== now || (now && !slot.contains(now));
    if (!cardChanged && shown.n === n) return;
    if (cardChanged) fill(slot, now);
    if (shown.n !== n) fill(count, n > 1 ? `1 of ${n} waiting` : null);
    count.classList.toggle('hidden', n < 2);
    el.classList.toggle('hidden', !now);
    shown = { card: now, n };
    o.changed?.();
  }

  return {
    el,
    current,
    /** Card `card` waits for the person: it comes here (once). */
    hold(card) {
      if (!card.done && !order.includes(card)) order.push(card);
      paint();
    },
    /** The cards that wait changed (one answered, closed, removed): what shows is drawn again. */
    paint,
    /** Whether card `card` is held here. */
    holds: (card) => order.includes(card),
    /** Every card goes (the conversation starts over). */
    clear() {
      order = [];
      paint();
    },
  };
}
