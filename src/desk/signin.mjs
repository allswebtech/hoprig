// Desk's own sign-in. No password: the owner comes in by a one-use ticket
// of 60 s that the dashboard asks of Desk (Open Desk), a person of the team by a one-use link of 10 minutes that the
// owner sends him. Either one, taken once, makes a device: a random token in a cookie of Desk's own origin, kept as a
// hash, signed in until 30 days unused, a sign-out, or the owner ending it. Failed sign-ins are slowed per address.
//
// Every token is 32 random bytes as base64url (43 characters); the file (store.mjs openSignins, paths.mjs signinFile,
// in Desk's key folder) keeps only their SHA-256, so a copy of it signs nobody in. Never in a backup.
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import crypto from 'node:crypto';
import { newId, ID_PREFIX, openSignins } from './store.mjs';

export const TICKET_MS = 60_000;
export const LINK_MS = 10 * 60_000;
export const DEVICE_IDLE_MS = 30 * 86_400_000;
export const COOKIE = 'desk_s';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const makeToken = () => crypto.randomBytes(32).toString('base64url');
export const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('base64url');

/**
 * Open the sign-ins' file. → {
 *   ticket()                → { ticket, expiresAt }   the owner's, 60 s, one use
 *   link(person)            → { token, expiresAt }    a person's, 10 minutes, one use; ends his older unused links
 *   take(token, { label })  → { person, device: { id, token } } | null   the sign-in: the token is used up
 *   device(token)           → { id, person } | null   a cookie's device, still signed in (its 30 days start again)
 *   devices(person)         → [{ id, person, label, createdAt, lastUsed }]   the signed-in ones
 *   end(id), endPerson(person), endAll({ keep })      sign-outs
 * }
 */
export function openSignin(file, { now = Date.now } = {}) {
  const { db, close } = openSignins(file);
  const q = (sql) => db.prepare(sql);
  const issue = (kind, person, ms) => {
    const token = makeToken();
    const at = now();
    q('INSERT INTO signin (hash, kind, person_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(tokenHash(token), kind, person, at, at + ms);
    return { token, expiresAt: at + ms };
  };
  return Object.freeze({
    file,
    ticket() {
      q("DELETE FROM signin WHERE expires_at < ? OR used_at IS NOT NULL AND used_at < ?").run(now(), now() - DEVICE_IDLE_MS);
      const { token, expiresAt } = issue('ticket', 'owner', TICKET_MS);
      return { ticket: token, expiresAt };
    },
    link(person) {
      if (typeof person !== 'string' || !person || person === 'owner') throw new Error('a sign-in link is for a person of the team; the owner signs in by a ticket');
      q("UPDATE signin SET expires_at = ? WHERE person_id = ? AND kind = 'link' AND used_at IS NULL AND expires_at > ?").run(now() - 1, person, now());
      return issue('link', person, LINK_MS);
    },
    take(token, { label = null } = {}) {
      if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
      const h = tokenHash(token);
      const at = now();
      const row = q('SELECT person_id, expires_at, used_at FROM signin WHERE hash = ?').get(h);
      if (!row) return null;
      if (row.used_at !== null || row.expires_at < at) {
        q('UPDATE signin SET tries = tries + 1 WHERE hash = ?').run(h);
        return null;
      }
      // Used up in the same statement that checks it, so two requests with one token cannot both sign in.
      const used = q('UPDATE signin SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at >= ?').run(at, h, at);
      if (Number(used.changes) !== 1) return null;
      const device = { id: newId(ID_PREFIX.device), token: makeToken() };
      q('INSERT INTO person_device (id, person_id, hash, label, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?)').run(device.id, row.person_id, tokenHash(device.token), label ? String(label).slice(0, 200) : null, at, at);
      return { person: row.person_id, device };
    },
    device(token) {
      if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
      const at = now();
      const row = q('SELECT id, person_id, last_used FROM person_device WHERE hash = ? AND ended_at IS NULL').get(tokenHash(token));
      if (!row) return null;
      if (row.last_used + DEVICE_IDLE_MS < at) {
        q('UPDATE person_device SET ended_at = ? WHERE id = ?').run(at, row.id);
        return null;
      }
      q('UPDATE person_device SET last_used = ? WHERE id = ?').run(at, row.id);
      return { id: row.id, person: row.person_id };
    },
    devices(person) {
      return q('SELECT id, person_id, label, created_at, last_used FROM person_device WHERE person_id = ? AND ended_at IS NULL AND last_used >= ? ORDER BY last_used DESC')
        .all(person, now() - DEVICE_IDLE_MS)
        .map((r) => ({ id: r.id, person: r.person_id, label: r.label, createdAt: r.created_at, lastUsed: r.last_used }));
    },
    end(id) {
      return Number(q('UPDATE person_device SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now(), id).changes) === 1;
    },
    endPerson(person) {
      q("UPDATE signin SET expires_at = ? WHERE person_id = ? AND used_at IS NULL").run(now() - 1, person);
      return Number(q('UPDATE person_device SET ended_at = ? WHERE person_id = ? AND ended_at IS NULL').run(now(), person).changes);
    },
    /** Every device and every unused token ends, but the device `keep` (Delete Desk's data keeps the owner who pressed it). */
    endAll({ keep = null } = {}) {
      q('UPDATE signin SET expires_at = ? WHERE used_at IS NULL').run(now() - 1);
      return Number(q('UPDATE person_device SET ended_at = ? WHERE ended_at IS NULL AND id IS NOT ?').run(now(), keep).changes);
    },
    close,
  });
}

// ---- the slow-down of failed sign-ins ----

export const FREE_TRIES = 5;
export const MAX_WAIT_MS = 15 * 60_000;
const FORGET_MS = 60 * 60_000;

/**
 * Failed sign-ins per address: the first FREE_TRIES are free, then the address waits 1 s, 2 s, 4 s ... up to 15
 * minutes before its next try is even looked at. A good sign-in clears the address; an address quiet for an hour is
 * forgotten. → { wait(addr) → ms still to wait (0: go on), fail(addr), ok(addr) }
 */
export function slowDown({ now = Date.now, max = 10_000 } = {}) {
  const seen = new Map();
  const sweep = () => {
    if (seen.size < max) return;
    for (const [k, v] of seen) if (v.last + FORGET_MS < now()) seen.delete(k);
    if (seen.size >= max) seen.delete(seen.keys().next().value);
  };
  return Object.freeze({
    wait(addr) {
      const v = seen.get(addr);
      if (!v) return 0;
      if (v.last + FORGET_MS < now()) {
        seen.delete(addr);
        return 0;
      }
      return Math.max(0, v.until - now());
    },
    fail(addr) {
      sweep();
      const v = seen.get(addr) || { fails: 0, until: 0, last: 0 };
      v.fails += 1;
      v.last = now();
      v.until = v.fails >= FREE_TRIES ? now() + Math.min(MAX_WAIT_MS, 1000 * 2 ** (v.fails - FREE_TRIES)) : 0;
      seen.set(addr, v);
    },
    ok(addr) {
      seen.delete(addr);
    },
  });
}

// ---- the cookie: Desk's own origin, host-only ----

export const setCookie = (token) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DEVICE_IDLE_MS / 1000}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
/** The device token a request's cookie carries, or null. */
export function cookieOf(req) {
  const raw = req.headers && req.headers.cookie;
  if (typeof raw !== 'string') return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      const v = part.slice(i + 1).trim();
      return TOKEN_RE.test(v) ? v : null;
    }
  }
  return null;
}
