// Instagram takes a photo or a video only from an address it can fetch. A file of a post gets one for half an hour:
// a random ticket on Desk's public address (the route meta-media of features/meta.mjs), held in memory only.
import crypto from 'node:crypto';

const TTL_MS = 30 * 60_000;
const tickets = new Map();
let address = null;

/** `fn`: Desk's public address, as server.mjs `address()` answers it. */
export const useAddress = (fn) => {
  address = fn;
};
export const clearTickets = () => tickets.clear();

/** The ticket's file while it lasts, else null. */
export function ticketOf(ticket, now = Date.now()) {
  for (const [k, v] of tickets) if (v.until <= now) tickets.delete(k);
  return tickets.get(ticket) ?? null;
}

/** → the public address of `file` ({ path, type }), or null when Desk has no public address. */
export async function publicUrl(file, now = Date.now()) {
  const url = (await address?.())?.url;
  if (!url) return null;
  const ticket = crypto.randomBytes(32).toString('base64url');
  tickets.set(ticket, { path: file.path, type: file.type, until: now + TTL_MS });
  return `${url.replace(/\/+$/, '')}/api/meta/media/${ticket}`;
}
