// The grant: what the NEW hub gives, ahead of time, so that a linked computer may link itself to it without a code.
//
// Made on the new hub, signed with its Ed25519 transfer key (transferkeys.mjs), bound to ONE computer (its label and id in
// the brain), valid 30 days, and good for one claim only: the new hub keeps the list of the grants it made and marks each as
// used at the claim (takeGrant). The old hub only carries it, inside its signed notice (follow.mjs); a grant is useless to
// anyone who is not the computer it names, because the claim must say that name and id, and useless twice.
//
// The text of a grant is `<base64url of its JSON>.<base64 signature>`; the signature is over the JSON text as it is.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { thisComputer } from '../workspace/computer.mjs';
import { ensureKeys, parsePublic, publicKeys, signText, verifyText } from '../workspace/transferkeys.mjs';

export const GRANT_TTL_MS = 30 * 24 * 3600 * 1000;
export const GRANT_DOMAIN = 'follow v1 grant';
const ID_RE = /^[0-9a-f]{32}$/;
const LABEL_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const SSH_KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521) [A-Za-z0-9+/]{20,2000}={0,2}$/;

/** `details` is what the server puts in its answer besides the message. */
const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

const storeFile = () => path.join(stateDir(), 'follow-grants.json');
const readStore = () => {
  try {
    const s = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  } catch {
    return {};
  }
};
function writeStore(s, now) {
  const live = Object.fromEntries(Object.entries(s).filter(([, g]) => g && Number.isFinite(g.exp) && g.exp > now - 24 * 3600 * 1000));
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const tmp = `${storeFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(live), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  replaceFile(tmp, storeFile());
}

/**
 * Make a grant for the computer `to` ({ label, id }) of the epoch `epoch`; `ssh`: this computer's SSH public key, so that a
 * computer that cannot reach this one can let it in by SSH (a line of authorized_keys, signed with the grant).
 * → the grant's text.
 */
export function issueGrant({ to, epoch, ssh = null, now = Date.now() }) {
  const me = thisComputer();
  if (!me.label || !me.id) throw fail(409, 'this computer has no label in the workspace yet', 'label-none');
  if (!LABEL_RE.test(String(to && to.label)) || !ID_RE.test(String(to && to.id))) throw fail(400, 'a grant is for a computer with a label and an id', 'grant');
  if (!Number.isInteger(epoch) || epoch < 1) throw fail(400, 'a grant has the epoch of the move', 'grant');
  if (ssh !== null && !SSH_KEY_RE.test(String(ssh))) throw fail(400, 'that is not an SSH public key', 'grant');
  ensureKeys();
  const payload = { v: 1, kind: 'grant', hub: { label: me.label, id: me.id }, for: { label: to.label, id: to.id }, epoch, jti: crypto.randomBytes(16).toString('hex'), exp: now + GRANT_TTL_MS, ...(ssh ? { ssh } : {}) };
  const text = JSON.stringify(payload);
  const sig = signText(GRANT_DOMAIN, text);
  const store = readStore();
  store[payload.jti] = { label: to.label, id: to.id, exp: payload.exp, used: false };
  writeStore(store, now);
  return `${Buffer.from(text).toString('base64url')}.${sig}`;
}

/** A grant's text taken apart and shape-checked, NOT yet trusted. → { payload, text, sig } or null. */
export function parseGrant(grant) {
  if (typeof grant !== 'string' || grant.length > 4000) return null;
  const [body, sig, ...more] = grant.split('.');
  if (!body || !sig || more.length || !/^[A-Za-z0-9_-]+$/.test(body)) return null;
  try {
    const text = Buffer.from(body, 'base64url').toString('utf8');
    const p = JSON.parse(text);
    const ok = p && p.v === 1 && p.kind === 'grant' && p.hub && LABEL_RE.test(String(p.hub.label)) && ID_RE.test(String(p.hub.id)) && p.for && LABEL_RE.test(String(p.for.label)) && ID_RE.test(String(p.for.id)) && Number.isInteger(p.epoch) && /^[0-9a-f]{32}$/.test(String(p.jti)) && Number.isFinite(p.exp) && (p.ssh === undefined || SSH_KEY_RE.test(String(p.ssh)));
    return ok ? { payload: p, text, sig } : null;
  } catch {
    return null;
  }
}

/**
 * On the NEW hub, at the claim: is this a grant it made, for exactly this computer, not used, not expired? Marks it used
 * (it never works again, even when what follows fails) and returns its payload; else throws 403.
 */
export function takeGrant(grant, { label, id, now = Date.now() } = {}) {
  const g = parseGrant(grant);
  const me = thisComputer();
  const mine = publicKeys();
  const key = mine ? parsePublic('ed25519', mine.ed25519) : null;
  if (!g || !key || !verifyText(GRANT_DOMAIN, g.text, g.sig, key) || g.payload.hub.label !== me.label || g.payload.hub.id !== me.id) throw fail(403, 'this grant was not made by this computer', 'grant');
  if (g.payload.for.label !== label || g.payload.for.id !== id) throw fail(403, 'this grant is for another computer', 'grant');
  if (g.payload.exp <= now) throw fail(403, 'this grant is too old: ask for a new one', 'grant-old');
  const store = readStore();
  const seen = store[g.payload.jti];
  if (!seen) throw fail(403, 'this computer made no such grant', 'grant');
  if (seen.used) throw fail(403, 'this grant was used already: ask for a new one', 'grant-used');
  store[g.payload.jti] = { ...seen, used: true };
  writeStore(store, now);
  return g.payload;
}

/**
 * On the computer that follows: is the grant the new hub's (its signature against the key the brain pinned, `hubKey`), for
 * THIS computer, of the epoch of the notice, from the hub the notice names, and not expired? → the payload; else 403.
 */
export function checkGrant(grant, { hub, hubKey, me, epoch, now = Date.now() }) {
  const g = parseGrant(grant);
  if (!g || !hubKey || !verifyText(GRANT_DOMAIN, g.text, g.sig, hubKey)) throw fail(403, 'the grant is not signed by the new main computer', 'grant');
  const p = g.payload;
  if (p.hub.label !== hub.label || p.hub.id !== hub.id) throw fail(403, 'the grant is from another computer than the notice names', 'grant');
  if (p.for.label !== me.label || p.for.id !== me.id) throw fail(403, 'the grant is for another computer', 'grant');
  if (p.epoch !== epoch) throw fail(403, 'the grant is of another move', 'grant');
  if (p.exp <= now) throw fail(403, 'the grant is too old', 'grant-old');
  return p;
}

/** A move that failed: every grant this computer made and nobody used is void (the old hub must not move computers to it). */
export function voidOpenGrants(now = Date.now()) {
  const store = readStore();
  let n = 0;
  for (const [k, g] of Object.entries(store)) {
    if (g && !g.used) {
      delete store[k];
      n++;
    }
  }
  if (n) writeStore(store, now);
  return n;
}

/** The grants this computer made that nobody used yet (counts only; the page shows who still has to follow). */
export const grantsOpen = (now = Date.now()) => Object.values(readStore()).filter((g) => g && !g.used && g.exp > now).length;
