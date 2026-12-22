// The close table of a QR link: what Desk does when Baileys' socket closes, by the close code (Baileys'
// DisconnectReason, a Boom status code on `lastDisconnect.error`). Pure: the transport (transport.mjs) asks it and
// keeps the counts.
//
//   end     the link does not come back by itself: 401 and 411 (logged out on the phone: the keys are dead, so they
//           are forgotten and the owner links again), 403 (WhatsApp refused the number), 440 (another socket took the
//           number: never fight it)
//   now     515: WhatsApp asks for a restart (it does so right after a new link): reconnect at once
//   retry   408, 428 and the other 50x, and a close with no code (the network): reconnect later, never counted
//   count   500: reconnect later, counted; COUNTED_MAX in a row end the link
// A code outside the table ends the link as `changed` (WhatsApp changed something; an update of Hoprig
// brings the new table). The wait is min(60 s, 2^attempt s).

export const COUNTED_MAX = 5;

export const CLOSE_TABLE = Object.freeze({
  401: { act: 'end', reason: 'logged-out', relink: true, forget: true },
  411: { act: 'end', reason: 'logged-out', relink: true, forget: true },
  403: { act: 'end', reason: 'banned', relink: false, forget: false },
  440: { act: 'end', reason: 'replaced', relink: true, forget: false },
  515: { act: 'now' },
  408: { act: 'retry' },
  428: { act: 'retry' },
  500: { act: 'count' },
  501: { act: 'retry' },
  502: { act: 'retry' },
  503: { act: 'retry' },
  504: { act: 'retry' },
});

/** The wait before attempt `attempt` (0 the first): 1 s, 2 s, 4 s ... at most 60 s. */
export const backoffMs = (attempt) => Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(16, attempt | 0)));

/** The close code of a `lastDisconnect` (Baileys' connection.update), or null when it has none. */
export function codeOf(lastDisconnect) {
  const c = lastDisconnect?.error?.output?.statusCode;
  return Number.isSafeInteger(c) ? c : null;
}

/**
 * What to do after a close with `code` (null: no code). `attempt`: reconnects since the link was last open;
 * `counted`: counted closes in a row. → { act: 'end', reason, relink, forget } | { act: 'retry', delayMs, counted }
 */
export function closeAction(code, { attempt = 0, counted = 0 } = {}) {
  if (code === null || code === undefined) return { act: 'retry', delayMs: backoffMs(attempt), counted };
  const row = CLOSE_TABLE[code];
  if (!row) return { act: 'end', reason: 'changed', relink: false, forget: false };
  if (row.act === 'end') return { ...row };
  if (row.act === 'now') return { act: 'retry', delayMs: 0, counted };
  if (row.act === 'count') {
    if (counted + 1 >= COUNTED_MAX) return { act: 'end', reason: 'changed', relink: true, forget: false };
    return { act: 'retry', delayMs: backoffMs(attempt), counted: counted + 1 };
  }
  return { act: 'retry', delayMs: backoffMs(attempt), counted };
}
