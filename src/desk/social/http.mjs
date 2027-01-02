// The HTTP calls of the social networks (Telegram included): https only, no redirect, a time limit and a size limit.
// No token ever reaches an error's words. Only node: imports and Desk's own, so Desk's process loads it.
import { SendError } from '../transport.mjs';

export const TIMEOUT_MS = 20_000;
export const JSON_MAX = 4 * 1024 * 1024;
export const FILE_MAX = 25 * 1024 * 1024;
// A failure before the request left this computer: nothing can have arrived.
export const NEVER_LEFT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/** No answer. `left`: the request may have reached the network. */
export class NetError extends Error {
  constructor(left) {
    super('the network did not answer');
    this.name = 'NetError';
    this.left = left;
  }
}

/** An outside https address (never this computer or a bare address), or null. */
export function outsideUrl(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  // "localhost." is localhost: the root's dot is no part of the name.
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || host.startsWith('[') || /^[0-9.]+$/.test(host)) return null;
  if (!host.includes('.') || host === 'localhost' || /\.(localhost|local|internal|home\.arpa)$/.test(host)) return null;
  return u;
}

async function readCapped(res, max) {
  if (Number(res.headers.get('content-length') || 0) > max) {
    await res.body?.cancel();
    throw new SendError('too-big');
  }
  const parts = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) throw new SendError('too-big'); // leaving the loop cancels the rest
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/**
 * One call. `json`: a JSON body; `form`: URL-encoded fields; `body`: as it is (bytes, FormData).
 * → { status, headers, data } (data: the parsed JSON or null; with `bytes: true` the raw bytes of a 2xx answer)
 * Throws NetError when there is no answer, SendError 'too-big' past `maxBytes`.
 */
export async function request(url, { method = 'GET', headers = {}, json, form, body, timeoutMs = TIMEOUT_MS, signal, bytes = false, maxBytes = bytes ? FILE_MAX : JSON_MAX } = {}) {
  if (!outsideUrl(url)) throw new SendError('rejected', 'not an outside https address');
  const h = { 'user-agent': 'Hoprig Inbox', ...headers };
  let payload = body;
  if (json !== undefined) {
    h['content-type'] = 'application/json';
    payload = JSON.stringify(json);
  } else if (form !== undefined) {
    h['content-type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form).toString();
  }
  const limit = AbortSignal.timeout(timeoutMs);
  let res;
  let raw;
  try {
    res = await fetch(url, { method, headers: h, body: payload, redirect: 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit });
    raw = await readCapped(res, maxBytes);
  } catch (e) {
    if (e instanceof SendError) throw e;
    // An answer that broke off after its status is an answer we do not know: the request had arrived.
    throw new NetError(!!res || !NEVER_LEFT.has(e?.cause?.code));
  }
  const ok = res.status >= 200 && res.status < 300;
  if (bytes && ok) return { status: res.status, headers: res.headers, data: raw };
  let data = null;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, data };
}

/**
 * What a failed write means for the outbox and the post queue. `safe`: the network drops a repeat (an idempotency key),
 * so it may always be tried again. Else a write that may have arrived is never sent again by itself: code 'network' is
 * only for one that never left ('maybe' is what a publisher says with `publishing`).
 */
export function netFailure(e, { safe = false, publishing = false } = {}) {
  if (!(e instanceof NetError)) return e;
  // `sent: 'no'` tells the post queue too that it may be tried again.
  if (safe || !e.left) return Object.assign(new SendError('network', 'The network did not answer.'), { sent: 'no' });
  // A publisher's 'network' code without it counts as "may have gone out"; the outbox's would be tried again.
  return new SendError(publishing ? 'network' : 'rejected', 'No answer came back: it may have gone out. Look there before sending again.');
}

/** An answer that refused a write or a read, as a SendError. `words`: the network's own short reason (never a token). */
export function refusal(res, network, words = '') {
  const said = String(words || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 200);
  const tail = said ? `: ${said}` : '.';
  if (res.status === 401) return new SendError('token', `${network} no longer takes this sign-in. Sign in again.`);
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'));
    const reset = Number(res.headers.get('x-rate-limit-reset') || res.headers.get('ratelimit-reset'));
    const retryAt = after > 0 ? Date.now() + after * 1000 : reset > 0 ? reset * 1000 : null;
    return new SendError('pace', `${network} asks to wait${tail}`, { retryAt });
  }
  if (res.status === 413) return new SendError('too-big', `${network} says it is too big${tail}`);
  // A 5xx may come after the write was done.
  if (res.status >= 500) return new SendError('rejected', `${network} had a fault (${res.status}); it may have gone out. Look there before sending again.`);
  return new SendError('rejected', `${network} refused it (${res.status})${tail}`);
}
