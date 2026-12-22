// Meta's callback for an API number: `GET` and `POST /hook/whatsapp/<number>` (routes.list.mjs `hook-handshake` and
// `hook`, public: Meta has no cookie). Desk's server hands such a request here with the number from the path.
//   GET   the handshake: hub.mode `subscribe` and the number's verify token → the challenge as text; else 403
//   POST  at most 3 MB (Meta's limit for a payload), counted while it is read; the signature in X-Hub-Signature-256
//         (sha256= and the HMAC of the RAW bytes with the app secret) checked before anything is parsed; then 200 at
//         once, and the payload is handed to the number's transport, which stores it in order and drops a duplicate
//         (Meta retries for up to 7 days)
// `find(number)` gives the number's hook (transport.mjs hook(): checkSignature, checkVerifyToken, receive) or null
// for a number Desk does not run now (404: Meta tries again later). Nothing of a body is logged.
import crypto from 'node:crypto';

export const HOOK_MAX = 3 * 1024 * 1024;
// After a 413: how much of a body is read and thrown away at most (readRaw), and for how long.
export const HOOK_DRAIN = 2 * HOOK_MAX;
const DRAIN_MS = 5000;
const SIG = /^sha256=([0-9a-f]{64})$/;
const CHALLENGE = /^[A-Za-z0-9_-]{1,200}$/;

/** Is `header` Meta's signature of `raw` with `appSecret`? Constant time on the 32 bytes. */
export function signatureOk(raw, header, appSecret) {
  if (typeof header !== 'string' || typeof appSecret !== 'string' || !appSecret.length) return false;
  const m = SIG.exec(header);
  if (!m) return false;
  const want = crypto.createHmac('sha256', appSecret).update(raw).digest();
  return crypto.timingSafeEqual(want, Buffer.from(m[1], 'hex'));
}

/**
 * Are two texts the same? Their bytes in constant time, so no prefix shows. A text of another length is refused before
 * the compare: the length of a verify token is no secret (keys.mjs makeVerifyToken: always 43 characters).
 */
export function sameText(given, want) {
  if (typeof given !== 'string' || typeof want !== 'string' || !want.length) return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(want, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function answer(res, status, text, extra = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...extra });
  res.end(text);
}

/**
 * The raw body, at most `max` bytes → a Buffer, or null when it was larger (the request is then answered 413).
 * After a 413 the rest of the body is read and thrown away (never kept, never looked at) until it ends, for at most
 * DRAIN_MS and up to `drain` bytes of the whole body; only past that is the connection cut. A connection closed while
 * the sender still writes is reset, and on macOS and Windows the sender then loses the 413 (its next write fails with
 * EPIPE, or the reset drops the answer it had not read yet). A body that says it is longer than `drain` is cut at once.
 */
function readRaw(req, res, max, drain) {
  return new Promise((resolve) => {
    const told = Number(req.headers['content-length']);
    let parts = [];
    let size = 0;
    let state = 'read'; // read → done, or read → drain → done
    let timer = null;
    const cut = () => {
      state = 'done';
      clearTimeout(timer);
      req.destroy();
    };
    const tooBig = () => {
      parts = [];
      resolve(null);
      if (Number.isFinite(told) && told > drain) {
        state = 'done';
        answer(res, 413, 'too large', { connection: 'close' });
        res.once('finish', () => req.destroy());
        return;
      }
      state = 'drain';
      answer(res, 413, 'too large');
      timer = setTimeout(cut, DRAIN_MS);
    };
    req.on('data', (c) => {
      size += c.length;
      if (state === 'drain') {
        if (size > drain) cut();
        return;
      }
      if (state !== 'read') return;
      if (size > max) return tooBig();
      parts.push(c);
    });
    req.on('end', () => {
      clearTimeout(timer);
      if (state === 'read') resolve(Buffer.concat(parts));
      state = 'done';
    });
    req.on('close', () => clearTimeout(timer));
    req.on('error', () => {
      clearTimeout(timer);
      if (state === 'read') resolve(null);
      state = 'done';
    });
    if (Number.isFinite(told) && told > max) tooBig();
  });
}

/** Answer one of Meta's requests for Desk number `number` (see the header). */
export async function handleHook(req, res, { number, find, maxBytes = HOOK_MAX, drainBytes = HOOK_DRAIN }) {
  const hook = typeof number === 'string' ? find(number) : null;
  if (req.method === 'GET') {
    if (!hook) return answer(res, 404, 'not found');
    const q = new URL(req.url, 'http://desk').searchParams;
    const challenge = q.get('hub.challenge') || '';
    if (q.get('hub.mode') === 'subscribe' && hook.checkVerifyToken(q.get('hub.verify_token') || '') && CHALLENGE.test(challenge)) return answer(res, 200, challenge);
    return answer(res, 403, 'forbidden');
  }
  if (req.method !== 'POST') return answer(res, 405, 'method not allowed', { allow: 'GET, POST' });
  if (!hook) {
    answer(res, 404, 'not found', { connection: 'close' });
    res.once('finish', () => req.destroy());
    return;
  }
  const raw = await readRaw(req, res, maxBytes, drainBytes);
  if (!raw) return;
  if (!hook.checkSignature(raw, req.headers['x-hub-signature-256'])) return answer(res, 401, 'bad signature');
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return answer(res, 400, 'not json');
  }
  answer(res, 200, 'ok');
  // After the answer: Meta waits for nobody's store. The transport keeps the order and drops duplicates.
  setImmediate(() => {
    Promise.resolve()
      .then(() => hook.receive(payload))
      .catch(() => {});
  });
}
