// Sign-in by OAuth 2.0 with PKCE for a computer without a public address: the network sends the browser to an address on
// this computer that nothing listens on, and the owner pastes that address back. Only node: imports and Desk's own.
import crypto from 'node:crypto';
import { SendError } from '../transport.mjs';
import { readKeys, writeKeys } from './account.mjs';
import { netFailure, request } from './http.mjs';

/** The address to register with the network and to paste back. */
export const REDIRECT = 'http://127.0.0.1:53682/callback';

/** → { authUrl, state, verifier } */
export function authorize(endpoint, params) {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(24).toString('base64url');
  const url = new URL(endpoint);
  const all = { response_type: 'code', redirect_uri: REDIRECT, state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...params };
  for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
  return { authUrl: url.href, state, verifier };
}

/** The pasted address → { code, state } or null. */
export function pastedCode(text) {
  try {
    const u = new URL(String(text).trim());
    const code = u.searchParams.get('code');
    const state = u.searchParams.get('state');
    return code && state ? { code, state } : null;
  } catch {
    return null;
  }
}

/** One call of a token address. An app with a secret sends it as `basic` or in the form. */
export async function token(endpoint, form, { basic = null } = {}) {
  let res;
  try {
    res = await request(endpoint, { method: 'POST', form, headers: basic ? { authorization: `Basic ${Buffer.from(basic).toString('base64')}` } : {} });
  } catch (e) {
    throw netFailure(e, { safe: true });
  }
  if (res.status >= 500 || res.status === 429) throw new SendError('network', 'The sign-in server did not answer. Try again.');
  if (res.status !== 200 || !res.data?.access_token) throw new SendError('token', 'The sign-in was not taken or has ended. Sign in again.');
  return res.data;
}

const refreshing = new Map();
/**
 * The account's keys with a token that still works: renewed by `refresh(keys)` when it ends within a minute, or when
 * `refused` is the token the network just refused. One renewal at a time per account (a refresh token is used once).
 */
export async function freshKeys(number, refresh, { refused = null } = {}) {
  const keys = readKeys(number);
  if (!keys) throw new SendError('token', 'Sign in again.');
  if (keys.until > Date.now() + 60_000 && keys.access !== refused) return keys;
  let p = refreshing.get(number);
  if (!p) {
    p = (async () => {
      const d = await refresh(keys);
      const next = { ...keys, access: d.access_token, refresh: d.refresh_token ?? keys.refresh, until: Date.now() + Number(d.expires_in || 3600) * 1000 };
      writeKeys(number, next);
      return next;
    })().finally(() => refreshing.delete(number));
    refreshing.set(number, p);
  }
  return p;
}

/** A call with the account's token; a refused one is renewed once. `send(access)` → the answer of request(). */
export async function authorized(number, refresh, send) {
  let keys = await freshKeys(number, refresh);
  let res = await send(keys.access);
  if (res.status === 401) {
    keys = await freshKeys(number, refresh, { refused: keys.access });
    res = await send(keys.access);
  }
  return res;
}
