// The 24-hour customer service window of Meta's WhatsApp Cloud API: a business may send free-form
// messages to a customer only within 24 hours of that customer's last message; outside it, only an approved template.
// Pure: Desk's routes show it (the Window record of routes.list.mjs), the API transport checks it again at the send.

export const WINDOW_MS = 24 * 60 * 60 * 1000;

const isTime = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * The window of a chat whose customer last wrote at `lastIn` (ms, null when he never wrote), seen at `now`.
 * → { kind: 'api', open, closesAt }. A `lastIn` ahead of `now` (another clock) counts as now: the window never stays
 * open longer than 24 hours from the moment Desk saw it.
 */
export function windowOf(lastIn, now = Date.now()) {
  if (!isTime(lastIn)) return { kind: 'api', open: false, closesAt: null };
  const closesAt = Math.min(lastIn, now) + WINDOW_MS;
  return { kind: 'api', open: now < closesAt, closesAt };
}

/** May this message go out now? A template always; anything else only while the window is open. */
export const mayGo = ({ template, lastIn, now = Date.now() }) => Boolean(template) || windowOf(lastIn, now).open;
