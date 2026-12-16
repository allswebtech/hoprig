// What still waits for the person when a page starts over (a reload, a phone that was away): a page gets only the
// newest events (timeline.mjs window: 300), so a question or an OK asked before them would be behind "Show earlier
// messages" while the coding tool waits for its answer. The answer that starts over carries those ask events too
// (`waiting`), and the page shows them where the person types (web/chat/waitdock.js).

/** The ask events of chat `c` that still wait (c.pending) and are older than event number `first`, oldest first. */
export function waitingBefore(c, first) {
  if (!c.pending || !c.pending.size) return [];
  const want = new Set(c.pending.keys());
  const out = [];
  for (let i = c.events.length - 1; i >= 0 && want.size; i--) {
    const e = c.events[i];
    if (e.i >= first || e.kind !== 'ask' || !want.has(e.request)) continue;
    want.delete(e.request);
    out.unshift(e);
  }
  return out;
}
