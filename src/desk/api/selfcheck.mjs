// Desk proves its own callback address. Meta's callback is set once in Meta's app settings; when the
// public link stops reaching Desk (the tunnel down, the name moved, a temporary address that changed at a restart),
// Meta's messages go nowhere and nobody is told. So every 6 hours Desk calls its own hook through the public link,
// the way Meta does (the handshake with the number's verify token and a fresh challenge), and expects the challenge
// back. The result goes on the number (route `number-hook`, `proven`) and, when it fails, to the owner.
//
// Connect the API needs the Custom public link (a fixed address): the temporary one changes at every start. Only the
// owner's live check may use the temporary address, by asking for it.
//
// The 6-hourly loop is the API transport's own (transport.mjs check: the proof, the token's end date, the pushes);
// this module gives it the address and the proof.
import crypto from 'node:crypto';
import { NUMBER_ID } from '../paths.mjs';

export const PROVE_EVERY_MS = 6 * 60 * 60 * 1000;
export const PROVE_TIMEOUT_MS = 15_000;

/**
 * The callback address of Desk number `number` from Desk's public address (`GET /api/desk/address`: { url?, kind }).
 * → { url, kind, why }: url null with a plain why when there is none to give Meta.
 */
export function callbackFor(address, number, { allowTemporary = false, allowHttp = false } = {}) {
  if (typeof number !== 'string' || !NUMBER_ID.test(number)) throw new Error('not an Inbox number id');
  const kind = address && typeof address.kind === 'string' ? address.kind : 'none';
  const none = (why) => ({ url: null, kind, why });
  if (kind === 'none' || !address?.url) return none('Inbox has no public link: set up the Custom public link first');
  if (kind === 'temporary' && !allowTemporary) return none('Meta needs a fixed address: set up the Custom public link (the temporary one changes at every start)');
  if (kind !== 'custom' && kind !== 'temporary') return none('Inbox has no public link');
  let u;
  try {
    u = new URL(address.url);
  } catch {
    return none('the public link is not an address');
  }
  if ((u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) || u.username || u.password || u.search || u.hash) return none('Meta calls only an https address');
  return { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}/hook/whatsapp/${number}`, kind, why: null };
}

/** Call `url` with the handshake. → { ok, at, why } (why in plain words when it is not proven). */
export async function proveAddress({ url, verifyToken, fetch = globalThis.fetch, now = Date.now, timeoutMs = PROVE_TIMEOUT_MS }) {
  const challenge = crypto.randomBytes(12).toString('hex');
  const u = new URL(url);
  u.searchParams.set('hub.mode', 'subscribe');
  u.searchParams.set('hub.verify_token', verifyToken);
  u.searchParams.set('hub.challenge', challenge);
  let res;
  try {
    res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'Hoprig Inbox self-check' } });
  } catch {
    return { ok: false, at: now(), why: 'the public link could not be reached' };
  }
  const text = (await res.text().catch(() => '')).slice(0, 300);
  if (res.status !== 200) return { ok: false, at: now(), why: `the public link answered ${res.status}` };
  if (text !== challenge) return { ok: false, at: now(), why: 'the public link answers, but not Inbox' };
  return { ok: true, at: now(), why: null };
}
