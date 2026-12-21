// The Google sign-in of `hoprig store` for Play: an access token for the Android Publisher API from one of two key files
// the owner gives once (kept in Hoprig's key folder, keys.mjs):
//   - a service account's JSON key ("type": "service_account"): a JWT signed here with node:crypto (RS256), exchanged
//     at Google's token address;
//   - his own Google sign-in ("type": "authorized_user", the file `gcloud auth application-default login` writes): its
//     refresh token, exchanged at the same address.
// Only GOOGLE names an address: a key file's own token_uri is not followed. Nothing here prints, logs or returns a key.
import crypto from 'node:crypto';

export const GOOGLE = Object.freeze({
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://androidpublisher.googleapis.com',
  scope: 'https://www.googleapis.com/auth/androidpublisher',
});

const LIFE_S = 3600; // the longest life Google gives such a token
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

/**
 * The key in the text of a key file: { kind: 'service', email, keyId, privateKey } or { kind: 'user', clientId,
 * clientSecret, refreshToken }. Throws a plain sentence (never with a value of the file) when it is neither.
 */
export function readGoogleKey(raw) {
  let k;
  try {
    k = JSON.parse(raw);
  } catch {
    throw new Error('the Google key file is not JSON');
  }
  if (!k || typeof k !== 'object') throw new Error('the Google key file is not a JSON object');
  if (k.type === 'service_account') {
    if (!text(k.client_email, 320) || !/^[^@\s]+@[^@\s]+$/.test(k.client_email)) throw new Error('the service account key has no client_email');
    if (!text(k.private_key, 8192) || !k.private_key.includes('PRIVATE KEY')) throw new Error('the service account key has no private_key');
    try {
      crypto.createPrivateKey(k.private_key);
    } catch {
      throw new Error('the private_key of the service account key cannot be read');
    }
    return { kind: 'service', email: k.client_email, keyId: text(k.private_key_id, 200) ? k.private_key_id : null, privateKey: k.private_key };
  }
  if (k.type === 'authorized_user') {
    for (const f of ['client_id', 'client_secret', 'refresh_token']) if (!text(k[f], 2048)) throw new Error(`the Google sign-in file has no ${f}`);
    return { kind: 'user', clientId: k.client_id, clientSecret: k.client_secret, refreshToken: k.refresh_token };
  }
  throw new Error('the Google key file is neither a service account key nor a Google sign-in (type service_account or authorized_user)');
}

/** The signed assertion a service account sends for a token (RS256, an hour at most). `now`: seconds. */
export function serviceAssertion(key, now = Math.floor(Date.now() / 1000)) {
  const head = { alg: 'RS256', typ: 'JWT', ...(key.keyId ? { kid: key.keyId } : {}) };
  const claims = { iss: key.email, scope: GOOGLE.scope, aud: GOOGLE.token, iat: now, exp: now + LIFE_S };
  const body = `${b64url(head)}.${b64url(claims)}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(body), key.privateKey).toString('base64url');
  return `${body}.${sig}`;
}

/** The form a key sends to the token address. */
export function tokenForm(key, now) {
  if (key.kind === 'service') return new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceAssertion(key, now) });
  return new URLSearchParams({ grant_type: 'refresh_token', client_id: key.clientId, client_secret: key.clientSecret, refresh_token: key.refreshToken });
}

/**
 * A token source for `key`: an async function that answers an access token, asking Google again a minute before the
 * last one ends. o: { fetch, tokenUrl (tests only), now () → ms }.
 */
export function tokenSource(key, o = {}) {
  const fetchFn = o.fetch || globalThis.fetch;
  const url = o.tokenUrl || GOOGLE.token;
  const now = o.now || Date.now;
  let held = null;
  return async function token() {
    if (held && held.until - 60_000 > now()) return held.token;
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: tokenForm(key, Math.floor(now() / 1000)).toString() });
    let j = null;
    try {
      j = await res.json();
    } catch {
      /* said below */
    }
    if (!res.ok || !j || typeof j.access_token !== 'string' || !j.access_token) {
      const why = j && typeof j.error === 'string' ? j.error.slice(0, 60) : `HTTP ${res.status}`;
      throw Object.assign(new Error(`Google did not give a token (${why})`), { code: 'google-token', status: res.status });
    }
    const life = Number.isFinite(j.expires_in) ? Math.min(j.expires_in, LIFE_S) : 300;
    held = { token: j.access_token, until: now() + life * 1000 };
    return held.token;
  };
}
