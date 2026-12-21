// The HTTPS line to a hosting panel (cPanel's UAPI on 2083, WHM API 1 on 2087): HTTPS only, the certificate checked.
// A panel whose certificate the system does not trust (cPanel's own self-signed one, or one made for the server's name
// and not the address typed) is reached only with its SHA-256 fingerprint pinned: the person sees the fingerprint at
// the first link and confirms it (hoprig host link --pin). The TLS handshake ends, and the certificate is judged,
// BEFORE the request is written: a token never reaches a certificate that is neither trusted nor the pinned one. Every
// request has the system's check on; a pinned panel's line trusts exactly its pinned certificate.
// Every failure is a HostError whose message says the next step. No token or password is ever part of a message.
import crypto from 'node:crypto';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export const PORTS = { cpanel: 2083, whm: 2087 };
export const TIMEOUT_MS = 20_000;
export const MAX_BYTES = 8 * 1024 * 1024;

export class HostError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/**
 * What a person typed or pasted for a panel ("example.com", "example.com:2083", the browser's whole address of a
 * panel page) → { host, port } (port null when none was given). Only https; no user name or password in it.
 */
export function parseAddress(text) {
  const s = String(text ?? '').trim();
  if (!s) throw new HostError('name the panel\'s address, as your browser opens it (example.com or example.com:2083)', 'address');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https:\/\//i.test(s)) {
    throw new HostError('Hoprig talks to a panel over HTTPS only: give its https:// address (cPanel on port 2083, WHM on 2087)', 'address');
  }
  let u;
  try {
    u = new URL(/^https:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new HostError('that is not an address: give the panel\'s name, as example.com or example.com:2083', 'address');
  }
  if (u.username || u.password) throw new HostError('give the address without a user name or password: Hoprig asks for them', 'address');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || (!net.isIP(host) && !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(host))) {
    throw new HostError('that is not an address: give the panel\'s name, as example.com or example.com:2083', 'address');
  }
  return { host, port: u.port ? Number(u.port) : null };
}

/** A fingerprint as the person may paste it (any case, with or without colons) → "AB:CD:…", or null. */
export function normalPin(text) {
  const hex = String(text ?? '').replace(/^sha256[:/=]?/i, '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  return hex.length === 64 ? hex.match(/../g).join(':') : null;
}

const names = (cert) => [...String(cert?.subjectaltname || '').matchAll(/(?:DNS|IP Address):([^,\s]+)/g)].map((m) => m[1].toLowerCase());
const shown = (host, port) => `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
// What the system says of a certificate it does not trust, in plain words.
function untrusted(reason, cert, host) {
  if (/SELF_SIGNED|UNABLE_TO_GET_ISSUER|UNABLE_TO_VERIFY_LEAF/.test(reason)) return 'it is self-signed: no authority your computer trusts vouches for it';
  if (/CERT_HAS_EXPIRED/.test(reason)) return 'it has expired';
  if (/ALTNAME|Hostname\/IP does not match/i.test(reason)) {
    const n = names(cert);
    return `it is made for ${n.length ? n.slice(0, 3).join(', ') : 'another name'}, not for ${host}`;
  }
  return `your computer does not trust it (${String(reason).slice(0, 80)})`;
}

/**
 * The certificate a panel shows, as the system judges it for `host`; nothing is sent (the TLS handshake only, then the
 * line is closed). The one place that reads a certificate the system does not trust, so that its fingerprint can be
 * shown at the first link and compared with a pin. → { authorized, why (the system's reason), cert }, or a HostError.
 */
function peekCertificate(host, port, { ca, timeoutMs }) {
  return new Promise((resolve, reject) => {
    // The check is off here only to read what the panel shows: this socket is closed at once and carries no byte of
    // a request. Every request goes through openLine below, with the check on (CodeQL js/disabling-certificate-validation).
    const sock = tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }), rejectUnauthorized: false, ...(ca ? { ca } : {}), ALPNProtocols: ['http/1.1'] });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new HostError(`no answer from ${shown(host, port)} in ${Math.round(timeoutMs / 1000)} s: a firewall may close that port; try the address and port your browser opens the panel with`, 'timeout'));
    }, timeoutMs);
    sock.once('secureConnect', () => {
      clearTimeout(timer);
      const cert = sock.getPeerCertificate();
      const r = { authorized: sock.authorized, why: String(sock.authorizationError || ''), cert };
      sock.destroy();
      resolve(r);
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      reject(netError(e, host, port));
    });
  });
}

const facts = (cert) => ({ fingerprint: cert?.fingerprint256 || '', names: names(cert), validTo: cert?.valid_to || '' });
const notTrusted = (host, port, p) => new HostError(`the certificate of ${shown(host, port)} is not trusted: ${untrusted(p.why, p.cert, host)}; nothing was sent`, 'certificate', facts(p.cert));
const notPinned = (host, port, p) => new HostError(`the certificate of ${shown(host, port)} is not the one you confirmed (${untrusted(p.why, p.cert, host)}); nothing was sent. If the panel got a new certificate, link it again`, 'certificate-changed', facts(p.cert));

// The pinned certificates seen in this process, by fingerprint: a pin names exactly one certificate.
const pinnedPem = new Map();

/** A line with the system's check on: rejectUnauthorized true. → Promise<TLSSocket>; a failed check is `e.tlsCheck`. */
function openLine(host, port, tlsOpts, timeoutMs) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }), ...tlsOpts, ALPNProtocols: ['http/1.1'] });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new HostError(`no answer from ${shown(host, port)} in ${Math.round(timeoutMs / 1000)} s: a firewall may close that port; try the address and port your browser opens the panel with`, 'timeout'));
    }, timeoutMs);
    sock.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      const check = /CERT|SELF_SIGNED|UNABLE_TO|ALTNAME|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH|HOSTNAME|PIN_MISMATCH/.test(String(e?.code || ''));
      reject(check ? Object.assign(e, { tlsCheck: true }) : netError(e, host, port));
    });
  });
}

/**
 * The socket of one request: TLS done and the certificate judged first, with the system's check on. A pinned panel is
 * trusted as exactly its pinned certificate: it is the only authority of the line (ca), and the name check compares the
 * fingerprint instead of the name (a panel's own certificate is often made for another name). The certificate itself
 * is read once with peekCertificate, which sends nothing, and only when its fingerprint is the pin. → Promise<TLSSocket>,
 * or a HostError; on a refusal nothing was written.
 */
async function connect(target, { ca, timeoutMs }) {
  const { host, port, pin } = target;
  const trusted = async () => {
    try {
      return await openLine(host, port, { rejectUnauthorized: true, ...(ca ? { ca } : {}) }, timeoutMs);
    } catch (e) {
      if (!e.tlsCheck) throw e;
      const p = await peekCertificate(host, port, { ca, timeoutMs });
      throw notTrusted(host, port, p.authorized ? { ...p, why: e.code } : p);
    }
  };
  if (!pin) return trusted();
  let pem = pinnedPem.get(pin);
  if (!pem) {
    const p = await peekCertificate(host, port, { ca, timeoutMs });
    if (p.authorized) return trusted(); // a certificate the system trusts for this name: as any panel's
    if (!p.cert?.raw || p.cert.fingerprint256 !== pin) throw notPinned(host, port, p);
    pem = new crypto.X509Certificate(p.cert.raw).toString();
    pinnedPem.set(pin, pem);
  }
  const checkServerIdentity = (_name, cert) => (cert?.fingerprint256 === pin ? undefined : Object.assign(new Error('the certificate is not the pinned one'), { code: 'PIN_MISMATCH' }));
  try {
    return await openLine(host, port, { rejectUnauthorized: true, ca: [pem], allowPartialTrustChain: true, checkServerIdentity }, timeoutMs);
  } catch (e) {
    if (!e.tlsCheck) throw e;
    const p = await peekCertificate(host, port, { ca, timeoutMs });
    if (p.authorized) return trusted(); // the panel got a certificate the system trusts
    if (p.cert?.fingerprint256 !== pin) throw notPinned(host, port, p);
    // The pinned certificate itself, but the system refuses it even as the only authority (it has expired, say).
    throw new HostError(`the certificate of ${shown(host, port)} is the one you confirmed, but ${untrusted(e.code, p.cert, host)}; nothing was sent`, 'certificate', facts(p.cert));
  }
}

/** A system error of the line → a HostError that says the next step. */
export function netError(e, host, port) {
  const at = shown(host, port);
  if (e instanceof HostError) return e;
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EAI_NONAME':
      return new HostError(`${host} is not found by name: check the address (the panel's, as your browser opens it)`, 'not-found');
    case 'ECONNREFUSED':
      return new HostError(`nothing answers on ${at}: cPanel answers on 2083 and WHM on 2087; give the port if your host uses another`, 'refused');
    case 'ETIMEDOUT':
    case 'ENETUNREACH':
    case 'EHOSTUNREACH':
      return new HostError(`${at} cannot be reached: a firewall may close that port; try the address and port your browser opens the panel with`, 'timeout');
    default:
      if (/EPROTO|wrong version number|packet length too long|ERR_SSL/i.test(`${e?.code} ${e?.message}`)) {
        return new HostError(`${at} does not answer over HTTPS: use the secure port (2083 for cPanel, 2087 for WHM)`, 'not-https');
      }
      return new HostError(`the line to ${at} broke (${String(e?.code || e?.message || 'unknown').slice(0, 60)}): try again`, 'line');
  }
}

/**
 * The certificate a panel shows, judged as a request would judge it; nothing is sent.
 * → { trusted, fingerprint, names, validTo, why } (why: in words, when not trusted).
 */
export async function readCertificate({ host, port }, { ca, timeoutMs = TIMEOUT_MS } = {}) {
  const p = await peekCertificate(host, port, { ca, timeoutMs });
  return { trusted: p.authorized, ...facts(p.cert), why: p.authorized ? '' : untrusted(p.why, p.cert, host) };
}

/**
 * One GET to the panel: target { host, port, pin }, `pathAndQuery` from src/host/ops.mjs, `auth` the Authorization
 * header (or none). → { status, headers, body } (body a string, MAX_BYTES at most).
 */
export const get = (target, pathAndQuery, opts = {}) => request(target, 'GET', pathAndQuery, opts);

/**
 * One request to the panel: a GET, or a POST whose `form` (a query string) is its body, as a change is sent: its values
 * (a new password) then stand in no address a panel's access log keeps. → as get().
 */
export function request(target, method, pathAndQuery, { auth = null, ca = null, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, form = null } = {}) {
  const { host, port } = target;
  const payload = method === 'POST' ? Buffer.from(form || '', 'utf8') : null;
  return new Promise((resolve, reject) => {
    let sock = null;
    let done = false;
    const end = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(v);
    };
    const req = https.request({
      host, port, method, path: pathAndQuery, // no agent: the socket is ours, made by connect() below
      headers: { Accept: 'application/json', 'User-Agent': 'hoprig', ...(auth ? { Authorization: auth } : {}),
        ...(payload ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': payload.length } : {}) },
      createConnection: (_opts, cb) => {
        connect(target, { ca, timeoutMs }).then((s) => {
          sock = s;
          cb(null, s);
        }, (e) => cb(e));
      },
    }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) {
          req.destroy();
          return end(reject, new HostError(`the answer of ${shown(host, port)} is larger than ${Math.round(maxBytes / 1048576)} MB: Hoprig did not read it`, 'too-large'));
        }
        parts.push(c);
      });
      res.on('end', () => end(resolve, { status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
      res.on('error', (e) => end(reject, netError(e, host, port)));
    });
    const timer = setTimeout(() => {
      req.destroy();
      sock?.destroy();
      end(reject, new HostError(`no answer from ${shown(host, port)} in ${Math.round(timeoutMs / 1000)} s: the panel may be busy, or a firewall closes that port; try again later`, 'timeout'));
    }, timeoutMs);
    req.on('error', (e) => end(reject, netError(e, host, port)));
    req.end(payload || undefined);
  });
}
