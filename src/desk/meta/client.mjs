// What the Meta channels share: an account's keys, its Graph client (api/graph.mjs), Meta's refusals as the contract's
// send errors, and the fetch of a media file from Meta's hosts. Only node: imports and Desk's own modules.
import { readKeys, writeKeys } from '../social/account.mjs';
import { SendError, unsureSend } from '../transport.mjs';
import { CODES, GRAPH_BASE, GraphError, graphClient } from '../api/graph.mjs';

/** The tests point these at a fake Graph on 127.0.0.1. */
export const wire = { base: GRAPH_BASE, fetch: undefined };

// Its keys are kept as every channel's (social/account.mjs).
export { readKeys, writeKeys };

export function client({ token, appSecret }, { timeoutMs } = {}) {
  return graphClient({ token, appSecret, base: wire.base, ...(wire.fetch ? { fetch: wire.fetch } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
}

export const isTokenError = (e) => e instanceof GraphError && CODES.token.has(e.code);
/** A permission the token does not have. */
export const isPermissionError = (e) => e instanceof GraphError && (e.code === 3 || e.code === 10 || (e.code >= 200 && e.code < 300));
// Meta's subcodes for a message outside the 24-hour window (Messenger, Instagram).
const OUTSIDE = new Set([2018278, 2534022]);

/**
 * A Graph failure as a SendError. `sent`: 'no' for a step before anything a person sees (a network failure there is
 * safe to try again), 'maybe' for the step that sends: Graph has no idempotency key, so a lost answer is never
 * repeated by itself.
 */
export function sendError(e, { sent = 'maybe' } = {}) {
  if (e instanceof SendError) return e;
  const unsure = () => (sent === 'no' ? new SendError('pace', 'Meta could not take it now') : unsureSend());
  if (!(e instanceof GraphError)) return unsure();
  if (e.left === false) return Object.assign(new SendError('network', 'Meta could not be reached'), { sent: 'no' });
  if (isTokenError(e)) return new SendError('token', 'Meta refused the token: paste a new one');
  if (e.code === 'too-big') return new SendError('too-big');
  if (OUTSIDE.has(e.subcode)) return new SendError('window-closed', 'The 24-hour window is closed.');
  if (CODES.pace.has(e.code) || e.code === 17 || e.code === 32 || e.code === 613 || e.status === 429) return new SendError('pace', 'Meta asks to send more slowly');
  if (e.status === 0 || e.status >= 500 || CODES.later.has(e.code)) return unsure();
  return new SendError('rejected', `Meta refused it: ${e.message}`);
}

// Where Meta serves the media of messages: the address is signed, so no token goes with it.
const MEDIA_HOSTS = ['fbcdn.net', 'fbsbx.com', 'cdninstagram.com'];

/** The bytes at `address` on one of Meta's hosts, at most `maxBytes`. → { type, bytes } */
export async function fetchMedia(address, { maxBytes }) {
  let u;
  try {
    u = new URL(address);
  } catch {
    throw new SendError('rejected', 'no media address');
  }
  const base = new URL(wire.base);
  const ours = (u.protocol === 'https:' && MEDIA_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) || (base.protocol === 'http:' && u.origin === base.origin);
  if (!ours || u.username || u.password) throw new SendError('rejected', 'the media address is not one of Meta');
  let res;
  try {
    res = await (wire.fetch ?? globalThis.fetch)(u, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new SendError('network', 'the media could not be fetched');
  }
  if (!res.ok || !res.body) throw new SendError('network', 'the media could not be fetched');
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new SendError('too-big');
    parts.push(Buffer.from(chunk));
  }
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim();
  return { type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream', bytes: Buffer.concat(parts) };
}
