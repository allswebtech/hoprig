// Device keys: how a phone (the Hoprig app) is signed in. A device key is the owner's own login carried in a header
// (`Authorization: Bearer hpd_<43>`), the way a browser carries its cookie, but with a name, a last use, a list and a
// sign-out of its own. It is not a computer's token (src/machines/tokens.mjs): that is another dashboard's right.
//
// <stateDir>/devices.json keeps, per phone, only the SHA-256 of its key (a copy of the file cannot be used as a key),
// its name, platform, when it was made and last used, and the tag of the password it was made under: a new password
// changes the tag, so every key ends at once, also while the server runs (as for the browser sessions, auth.mjs).
// A key unused for 30 days ends too.
//
// A phone may also keep its push address here (`push`: { url, format, events }, notify.mjs cleanPhonePush): the app
// gives it when it signs in or later (POST /api/devices/self/push), and it goes with the phone: a sign-out, a new
// password or 30 days unused end it with the key. The list never shows it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';
import { cleanPhonePush } from './notify.mjs';

export const DEVICE_PREFIX = 'hpd_';
const KEY_RE = /^hpd_[A-Za-z0-9_-]{43}$/;
const ID_RE = /^[0-9a-f]{12}$/;
export const UNUSED_DAYS = 30;
const TOUCH_EVERY_MS = 5 * 60_000; // a phone that polls must not write a file on every request

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const PLATFORMS = { ios: 'iPhone', android: 'Android phone' };

/** The platform the app says it is: ios, android or other. */
export const platformOf = (v) => (typeof v === 'string' && ['ios', 'android'].includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : 'other');

/** The name a phone gives itself, made fit: one line, no control characters or angle brackets, at most 60; else its kind. */
export function deviceName(v, platform = 'other') {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() : '';
  return s || PLATFORMS[platformOf(platform)] || 'Phone';
}

/** The device key of a request (`Authorization: Bearer hpd_…`), or null; any other bearer is none. */
export function deviceKeyOf(req) {
  const h = req && req.headers && req.headers.authorization;
  const m = typeof h === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(h) : null;
  return m && KEY_RE.test(m[1]) ? m[1] : null;
}

/** The status of GET /api/me ({ authed }): 401 for a device key that opens nothing (signed out, or never given), as
 * every other route answers it, so the app hears it is signed out; 200 otherwise (the login page asks it signed out). */
export const meStatus = (authed, req) => (!authed && deviceKeyOf(req) !== null ? 401 : 200);

const valid = (e) => e && typeof e === 'object' && ID_RE.test(e.id) && /^[0-9a-f]{64}$/.test(e.hash) && typeof e.name === 'string';
const pushOf = (v) => {
  try {
    return cleanPhonePush(v);
  } catch {
    return null; // a push address the file holds in a shape no longer taken: none, the app gives it again
  }
};
/** The tag of the password a key is made under (server.mjs passwordTag): a new password hash, a new tag. */
export const passwordTagOf = (hash) => crypto.createHash('sha256').update(String(hash || '')).digest('hex').slice(0, 16);
const publicOf = (e) => ({ id: e.id, name: e.name, platform: e.platform, created: e.created, lastUsed: e.lastUsed });

export class DeviceStore {
  // `platform` and `rename`: for the tests (src/replacefile.mjs).
  constructor(file, { now = Date.now, platform, rename } = {}) {
    this.file = file;
    this.now = now;
    this.replace = { platform, rename };
    this.byHash = new Map();
    this.written = new Map(); // id → when its last use was last written to the file
    this.#load();
  }

  #load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const e of Array.isArray(data) ? data : []) {
        if (!valid(e)) continue;
        this.byHash.set(e.hash, { id: e.id, hash: e.hash, name: e.name, platform: platformOf(e.platform), created: Number(e.created) || 0, lastUsed: Number(e.lastUsed) || Number(e.created) || 0, tag: String(e.tag || ''), ...(pushOf(e.push) ? { push: pushOf(e.push) } : {}) });
      }
    } catch {
      /* no file yet, or unreadable: no phone is signed in (each signs in again) */
    }
  }

  #save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify([...this.byHash.values()])}\n`, { mode: 0o600 });
    replaceFile(tmp, this.file, this.replace);
    const t = this.now();
    for (const e of this.byHash.values()) this.written.set(e.id, t);
  }

  #live(e, tag) {
    return (e.tag || '') === tag && this.now() - e.lastUsed < UNUSED_DAYS * 24 * 3600 * 1000;
  }

  /**
   * A new key for a phone; returns { key, device }. The key is shown once and never stored. Ended entries are dropped.
   * `push`: its push address, already clean (cleanPhonePush), or null.
   */
  create({ name, platform, tag = '', push = null }) {
    const plat = platformOf(platform);
    const key = DEVICE_PREFIX + crypto.randomBytes(32).toString('base64url');
    const t = this.now();
    for (const [h, e] of this.byHash) if (!this.#live(e, tag)) this.byHash.delete(h);
    const e = { id: crypto.randomBytes(6).toString('hex'), hash: sha256(key), name: deviceName(name, plat), platform: plat, created: t, lastUsed: t, tag, ...(push ? { push } : {}) };
    this.byHash.set(e.hash, e);
    this.#save();
    return { key, device: publicOf(e) };
  }

  /** The phone a key belongs to under password tag `tag`, or null. A use moves its end on and is written every few minutes. */
  find(key, tag = '') {
    if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
    const h = sha256(key);
    const e = this.byHash.get(h);
    if (!e || !this.#live(e, tag)) return null;
    const t = this.now();
    e.lastUsed = t;
    if (t - (this.written.get(e.id) || 0) >= TOUCH_EVERY_MS) {
      try {
        this.#save();
      } catch {
        /* only a convenience: never fail a request over it */
      }
    }
    return publicOf(e);
  }

  /** The phones of the current password, newest first. */
  list(tag = '') {
    return [...this.byHash.values()].filter((e) => this.#live(e, tag)).sort((a, b) => b.created - a.created).map(publicOf);
  }

  #byId(id) {
    return [...this.byHash.values()].find((e) => e.id === id) || null;
  }

  /** End one phone. → its public entry, or null when there is none. */
  revoke(id) {
    const e = this.#byId(id);
    if (!e) return null;
    this.byHash.delete(e.hash);
    this.#save();
    return publicOf(e);
  }

  /** Set or clear (null) the push address of a phone, already clean (cleanPhonePush). → its public entry, or null. */
  setPush(id, push) {
    const e = this.#byId(id);
    if (!e) return null;
    if (push) e.push = push;
    else delete e.push;
    this.#save();
    return publicOf(e);
  }

  /** The phones of the current password that gave a push address: [{ id, name, push }] (for notify.mjs). */
  pushes(tag = '') {
    return [...this.byHash.values()].filter((e) => e.push && this.#live(e, tag)).map((e) => ({ id: e.id, name: e.name, push: e.push }));
  }

  /** Give a phone a new name (made fit). → its public entry, or null. */
  rename(id, name) {
    const e = this.#byId(id);
    if (!e) return null;
    e.name = deviceName(name, e.platform);
    this.#save();
    return publicOf(e);
  }
}

/**
 * The phones with a push address, read from the file (for a sender outside the dashboard's own store: the public
 * link's new address, the keeper). `config`: Hoprig's config (its password hash). Never throws: none on any error.
 */
export function phonePushes(file, config) {
  try {
    return new DeviceStore(file).pushes(passwordTagOf(config && config.server && config.server.passwordHash));
  } catch {
    return [];
  }
}
