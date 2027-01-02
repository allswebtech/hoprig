// A small client of Meta's Graph API for one WhatsApp Cloud API number: JSON calls, a media upload and a media
// download. Vercel's Chat SDK adapter was measured on recorded payloads first, and this way was taken instead:
// the adapter drops contact cards, rewrites an approved text on the way out (emoji placeholders), splits a
// long text into several messages and keys a person on his phone, so Desk talks to Graph itself.
//
// The token goes in the Authorization header only, and every call carries `appsecret_proof` (the HMAC of the token
// with the app secret), so a token taken alone is not enough when the app asks for the proof, and the paste check
// learns at once whether the app secret is right. Neither the token nor the secret is ever put in an error, a log line
// or an answer.
import crypto from 'node:crypto';
import { NEVER_LEFT } from '../social/http.mjs';

export const GRAPH_BASE = 'https://graph.facebook.com';
export const GRAPH_VERSION = 'v27.0';
export const GRAPH_TIMEOUT_MS = 20_000;
/** Media of a message come only from Meta's own hosts (and the Graph host itself): the token is never sent elsewhere. */
export const MEDIA_HOSTS = ['fbcdn.net', 'fbsbx.com'];

/**
 * A refusal or failure of Graph: `status` (HTTP, 0 for no answer), Meta's `code` and `subcode`, a short reason. Two codes
 * are Desk's own: 'too-big' (media past the limit) and 'not-meta' (a media id or address that is not Meta's).
 */
export class GraphError extends Error {
  constructor(status, code, subcode, message) {
    super(message);
    this.name = 'GraphError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
}

/** Meta's error codes Desk reads (the Cloud API's error code list). */
export const CODES = Object.freeze({
  token: new Set([0, 190]), // the access token ended, was revoked or is not one
  window: new Set([131047]), // re-engagement: more than 24 hours since the customer last wrote
  pace: new Set([4, 80007, 130429, 131048, 131056]), // rate and pair rate limits: try again later
  later: new Set([1, 2, 131000, 131016]), // Meta's own trouble: try again later
});

const KEEP = /^[\x21-\x7e]{1,2048}$/;
/** May `base` be Graph's address? Meta's https address, or a loopback http address (the tests' fake Graph). */
export function baseAllowed(base) {
  let u;
  try {
    u = new URL(base);
  } catch {
    return false;
  }
  if (u.username || u.password || u.search || u.hash) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]');
}

const hostIn = (host, list) => list.some((h) => host === h || host.endsWith(`.${h}`));

/**
 * A Graph client for `token` and `appSecret`. `base`, `version`, `fetch`: for the tests (a fake Graph on 127.0.0.1).
 * → { get(path, query), post(path, body), upload(path, form), del(path), download(mediaId, { maxBytes }) }
 */
export function graphClient({ token, appSecret, base = GRAPH_BASE, version = GRAPH_VERSION, fetch = globalThis.fetch, timeoutMs = GRAPH_TIMEOUT_MS }) {
  if (typeof token !== 'string' || !KEEP.test(token)) throw new Error('not an access token');
  if (typeof appSecret !== 'string' || !KEEP.test(appSecret)) throw new Error('not an app secret');
  if (!baseAllowed(base)) throw new Error('not a Graph address');
  const root = `${base.replace(/\/+$/, '')}/${version}`;
  const graphHost = new URL(base).hostname;
  const proof = crypto.createHmac('sha256', appSecret).update(token).digest('hex');
  const auth = { authorization: `Bearer ${token}` };

  const url = (path, query = {}) => {
    if (typeof path !== 'string' || !/^\/[A-Za-z0-9_./-]{1,300}$/.test(path) || path.includes('..')) throw new Error('not a Graph path');
    const u = new URL(root + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    u.searchParams.set('appsecret_proof', proof);
    return u;
  };

  async function call(u, init) {
    let res;
    try {
      res = await fetch(u, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      const err = new GraphError(0, null, null, e?.name === 'TimeoutError' ? 'Graph did not answer in time' : 'Graph could not be reached');
      // False: the request never reached the network, so the same call may be made again.
      err.left = !NEVER_LEFT.has(e?.cause?.code);
      throw err;
    }
    let data = null;
    const text = await res.text().catch(() => '');
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok || (data && data.error)) {
      const e = (data && typeof data.error === 'object' && data.error) || {};
      const code = Number.isSafeInteger(e.code) ? e.code : null;
      const subcode = Number.isSafeInteger(e.error_subcode) ? e.error_subcode : null;
      const why = typeof e.message === 'string' ? e.message.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200) : `Graph answered ${res.status}`;
      throw new GraphError(res.status, code, subcode, why);
    }
    if (data === null || typeof data !== 'object') throw new GraphError(res.status, null, null, 'Graph answered no JSON');
    return data;
  }

  return {
    get: (path, query) => call(url(path, query), { method: 'GET', headers: auth }),
    post: (path, body) => call(url(path), { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    upload: (path, form) => call(url(path), { method: 'POST', headers: auth, body: form }),
    del: (path) => call(url(path), { method: 'DELETE', headers: auth }),
    /**
     * The bytes of a message's media: Graph names its address (on Meta's media hosts), then the bytes come from there,
     * at most `maxBytes` (a GraphError with code 'too-big' past it, read as a stream and stopped at the limit).
     */
    async download(mediaId, { maxBytes }) {
      if (typeof mediaId !== 'string' || !/^[0-9]{1,40}$/.test(mediaId)) throw new GraphError(0, 'not-meta', null, 'not a media id');
      const info = await call(url(`/${mediaId}`), { method: 'GET', headers: auth });
      if (Number.isSafeInteger(info.file_size) && info.file_size > maxBytes) throw new GraphError(0, 'too-big', null, 'the media is larger than the limit');
      let where;
      try {
        where = new URL(info.url);
      } catch {
        throw new GraphError(0, 'not-meta', null, 'Graph named no media address');
      }
      const ok = (where.protocol === 'https:' && hostIn(where.hostname, MEDIA_HOSTS)) || (where.hostname === graphHost && where.protocol === new URL(base).protocol);
      if (!ok || where.username || where.password) throw new GraphError(0, 'not-meta', null, 'the media address is not one of Meta');
      let res;
      try {
        res = await fetch(where, { method: 'GET', headers: auth, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new GraphError(0, null, null, 'the media could not be fetched');
      }
      if (!res.ok || !res.body) throw new GraphError(res.status, null, null, `the media answered ${res.status}`);
      const parts = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          await res.body.cancel?.().catch(() => {});
          throw new GraphError(0, 'too-big', null, 'the media is larger than the limit');
        }
        parts.push(Buffer.from(chunk));
      }
      const type = typeof info.mime_type === 'string' && /^[\x21-\x7e ]{1,120}$/.test(info.mime_type) ? info.mime_type : 'application/octet-stream';
      return { type, bytes: Buffer.concat(parts) };
    },
  };
}
