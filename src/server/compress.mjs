// Fewer bytes per answer: a validator (ETag, the hash of the body) so that a browser that has a file or an answer
// already gets "304 Not Modified" instead of the body again, and br or gzip for text the browser says it takes.
// A static file is hashed and compressed once per version of it (static.mjs keeps that); a JSON answer per request.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

/** Smaller bodies are sent as they are: compressing them saves less than the headers it adds. */
export const MIN_COMPRESS = 1024;

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** 'br', 'gzip' or null, by a request's Accept-Encoding (q=0 refuses one; '*' stands for the ones not named). */
export function pickEncoding(accept) {
  if (typeof accept !== 'string' || !accept.trim()) return null;
  const q = new Map();
  for (const part of accept.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    if (!name) continue;
    const qp = params.find((s) => s.startsWith('q='));
    q.set(name, qp ? Number(qp.slice(2)) : 1);
  }
  const ok = (n) => (q.has(n) ? q.get(n) > 0 : q.has('*') && q.get('*') > 0);
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}

/**
 * `buf` compressed as `enc`, on the thread pool (the server goes on answering meanwhile). Brotli at quality 5 for
 * the files (made once each), 4 for answers made per request: near the best size at a fraction of the time.
 */
export function compress(buf, enc, quality = 5) {
  if (enc === 'br') return brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
  return gzip(buf);
}

/** The hash a validator is made of: 22 characters of the body's SHA-256. */
export const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('base64url').slice(0, 22);

// Each encoding of the same body has a validator of its own (a validator names exact bytes); a request's
// If-None-Match is compared by the hash alone, so a browser that took the br copy is answered 304 for gzip too.
const SUFFIX = { br: '.br', gzip: '.gz' };
export const etagOf = (hash, enc = null) => `"${hash}${(enc && SUFFIX[enc]) || ''}"`;

/** Whether a request's If-None-Match names this body (by its hash, or "*"). */
export function matches(ifNoneMatch, hash) {
  if (typeof ifNoneMatch !== 'string' || !ifNoneMatch) return false;
  return ifNoneMatch.split(',').some((t) => {
    const v = t.trim().replace(/^W\//, '');
    if (v === '*') return true;
    const m = /^"([^"]*)"$/.exec(v);
    return Boolean(m) && m[1].replace(/\.(br|gz)$/, '') === hash;
  });
}

/**
 * A JSON answer. A GET answered 200 carries the validator of its body and is answered 304 (no body) when the request
 * names it; one of MIN_COMPRESS bytes or more goes compressed when the request takes it. Never kept by a browser or a
 * cache in between (no-store): the 304 is for the page's own If-None-Match. `req` missing (the server's own call to
 * itself): the answer as it is.
 */
export function sendJson(req, res, status, text, headers = {}) {
  const head = { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (!req || !req.headers) {
    res.writeHead(status, head);
    return res.end(text);
  }
  const buf = Buffer.from(text);
  const hash = req.method === 'GET' && status === 200 ? hashOf(buf) : null;
  const big = buf.length >= MIN_COMPRESS;
  if (big) head.Vary = 'Accept-Encoding';
  const enc = big ? pickEncoding(req.headers['accept-encoding']) : null;
  if (hash && matches(req.headers['if-none-match'], hash)) {
    res.writeHead(304, { ETag: etagOf(hash, enc), 'Cache-Control': 'no-store', ...(big ? { Vary: 'Accept-Encoding' } : {}) });
    return res.end();
  }
  const plain = () => {
    res.writeHead(status, { ...head, ...(hash ? { ETag: etagOf(hash) } : {}), 'Content-Length': buf.length });
    res.end(text); // the text, as before: what a reader of the answer (a test, a hook) sees is unchanged
  };
  if (!enc) return plain();
  return compress(buf, enc, 4).then((z) => {
    res.writeHead(status, { ...head, ...(hash ? { ETag: etagOf(hash, enc) } : {}), 'Content-Encoding': enc, 'Content-Length': z.length });
    res.end(z);
  }, plain);
}
