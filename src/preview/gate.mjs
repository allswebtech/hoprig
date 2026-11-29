// Who may open a preview (the private proxy, src/preview/proxy.mjs): one-time tickets and the preview cookie.
//
// The dashboard makes a ticket for a signed-in owner (random, one use, 60 seconds, for one preview on one host). The
// proxy swaps it for a cookie (random, 12 hours, for the same preview and host). Only the SHA-256 of a ticket or a
// cookie is kept, as the dashboard's own sessions do (src/server/auth.mjs), so a copy of the memory or a log cannot be
// used as a key. In memory only: a restart of the dashboard ends them with the previews.
import crypto from 'node:crypto';

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export const TICKET_MS = 60_000;
export const COOKIE_MS = 12 * 3600_000;
const token = () => crypto.randomBytes(32).toString('base64url');

export class Gate {
  constructor({ now = Date.now, ticketMs = TICKET_MS, cookieMs = COOKIE_MS, max = 2000 } = {}) {
    Object.assign(this, { now, ticketMs, cookieMs, max });
    this.tickets = new Map(); // sha256 -> { id, host, until }
    this.cookies = new Map(); // sha256 -> { id, host, until }
  }

  #prune() {
    const t = this.now();
    for (const m of [this.tickets, this.cookies]) for (const [k, v] of m) if (v.until <= t) m.delete(k);
  }

  #add(map, id, host, ms) {
    this.#prune();
    // At the bound the oldest goes (a Map keeps the order it was filled in).
    while (this.size() >= this.max) {
      const m = this.tickets.size ? this.tickets : this.cookies;
      m.delete(m.keys().next().value);
    }
    const t = token();
    map.set(sha256(t), { id, host: String(host).toLowerCase(), until: this.now() + ms });
    return t;
  }

  /** A one-time ticket for preview `id` on `host`. */
  ticket(id, host) {
    return this.#add(this.tickets, id, host, this.ticketMs);
  }

  /** The preview a ticket opens for `host` (and the ticket is used up, also by a try on another host), or null. */
  redeem(t, host) {
    if (typeof t !== 'string' || !t) return null;
    this.#prune();
    const k = sha256(t);
    const v = this.tickets.get(k);
    if (!v) return null;
    this.tickets.delete(k);
    return v.host === String(host).toLowerCase() ? v.id : null;
  }

  /** A cookie for preview `id` on `host`. */
  cookie(id, host) {
    return this.#add(this.cookies, id, host, this.cookieMs);
  }

  /** The preview a cookie opens on `host`, or null. */
  valid(c, host) {
    if (typeof c !== 'string' || !c) return null;
    const v = this.cookies.get(sha256(c));
    if (!v || v.until <= this.now()) return null;
    return v.host === String(host).toLowerCase() ? v.id : null;
  }

  /** The preview ended: every ticket and cookie of it ends. */
  end(id) {
    for (const m of [this.tickets, this.cookies]) for (const [k, v] of m) if (v.id === id) m.delete(k);
  }

  size() {
    return this.tickets.size + this.cookies.size;
  }
}
