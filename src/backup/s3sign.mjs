// AWS Signature Version 4 for S3 requests, in Node's own crypto (docs/BACKUP.md: any S3-compatible bucket). Held to
// the examples of AWS's own documentation by test/backup/s3.test.mjs.
import crypto from 'node:crypto';

export const EMPTY_SHA = crypto.createHash('sha256').update('').digest('hex');
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** RFC 3986 encoding, as SigV4 wants it: every byte but A-Z a-z 0-9 - . _ ~ ("/" kept in a path). */
export function encode(s, keepSlash = false) {
  return [...Buffer.from(String(s), 'utf8')].map((b) => {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === '/')) return c;
    return `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }).join('');
}

/** "20130524T000000Z" of a time. */
export const amzDate = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * The Authorization header of one request. `path`: the plain path (encoded here); `query`: { name: value };
 * `headers`: { name: value } (host, x-amz-date and x-amz-content-sha256 among them); `payload`: the body's SHA-256.
 */
export function authorization({ method, path, query = {}, headers, payload, region, service = 's3', accessKey, secretKey }) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  const names = Object.keys(h).sort();
  const date = h['x-amz-date'];
  const scope = `${date.slice(0, 8)}/${region}/${service}/aws4_request`;
  const q = Object.entries(query).map(([k, v]) => [encode(k), encode(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = [method, encode(path, true), q, names.map((n) => `${n}:${h[n]}\n`).join(''), names.join(';'), payload].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n');
  let k = hmac(`AWS4${secretKey}`, date.slice(0, 8));
  for (const part of [region, service, 'aws4_request']) k = hmac(k, part);
  const signature = crypto.createHmac('sha256', k).update(toSign).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}`;
}
