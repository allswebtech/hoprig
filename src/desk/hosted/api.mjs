// The calls of Zernio's API v2 (docs.zernio.com): Bearer key, cursor pages, one error shape. Only node: imports and
// Desk's own, so Desk's process loads it. The key is never in an error's words.
import { netFailure, refusal, request } from '../social/http.mjs';
import { SendError } from '../transport.mjs';

export const API = 'https://api.zernio.com/v2';

/** One answer of Zernio as its data, or a SendError. `safe`: a repeat does no harm (a read, or an Idempotency-Key). */
export function checked(res, { safe = true } = {}) {
  if (res.status >= 200 && res.status < 300) return res.data;
  const said = res.data?.error?.message;
  // With an Idempotency-Key a server fault may be tried again: Zernio answers the first result instead of sending twice.
  if (res.status >= 500 && safe) throw new SendError('network', 'Zernio had a fault.');
  throw refusal(res, 'Zernio', said);
}

export async function call(key, method, path, { query = {}, json, body, idempotencyKey, timeoutMs } = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const headers = { authorization: `Bearer ${key}`, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) };
  let res;
  try {
    res = await request(url.href, { method, headers, json, body, timeoutMs });
  } catch (e) {
    throw netFailure(e, { safe: method === 'GET' || !!idempotencyKey });
  }
  return checked(res);
}

/** The connected social accounts of the key's workspace (the first 100). */
export async function accounts(key) {
  const d = await call(key, 'GET', '/accounts', { query: { limit: 100 } });
  return (d?.data ?? []).map((a) => ({ id: String(a.id), platform: String(a.platform), username: String(a.username || a.displayName || ''), ok: a.status === 'connected' && !a.needsReconnection }));
}
