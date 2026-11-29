// GET /api/hello: what the Hoprig app on a phone asks before it signs in ("are you Hoprig?"). A server feature
// ({ name, handle }), answered before the sign-in, so it says only this and nothing more:
//
//   { hoprig: true, api: 1, id: <the install id>, name?: <a short label>, https: <bool> }
//
// - api: the mobile API level of this dashboard (the app needs 1 or more); there is no version number here.
// - id: a random id made once and kept in <stateDir>/install-id (only this user can read it). It is never a host name;
//   the app tells one computer found twice (directly and through a hub) apart by it.
// - name: this computer's short label, ONLY for a caller on a private network (home Wi-Fi, Tailscale, this computer)
//   that no proxy forwarded. Anyone on the internet, and anything that came through the public link, gets no name.
// - https: whether this page is reached over https.
import net from 'node:net';
import os from 'node:os';
import { installId } from './installid.mjs';
import { isHttps } from './security.mjs';

export { installId };
export const MOBILE_API = 1;

const PRIVATE = new net.BlockList();
for (const [a, p] of [['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]]) PRIVATE.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::1', 128], ['fe80::', 10], ['fc00::', 7]]) PRIVATE.addSubnet(a, p, 'ipv6');

// A header that says the request was handed on by a proxy or tunnel: its peer is then the proxy, not the caller.
const FORWARDED = new Set(['forwarded', 'via', 'x-real-ip', 'cf-connecting-ip', 'cf-ray', 'true-client-ip', 'fly-client-ip']);

/** True when the request itself came from a private network (this computer, home, Tailscale) and nothing forwarded it. */
export function isPrivatePeer(req) {
  for (const k of Object.keys((req && req.headers) || {})) if (k.startsWith('x-forwarded-') || FORWARDED.has(k)) return false;
  const ip = String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/i, '').replace(/%.*$/, '');
  const v = net.isIP(ip);
  return v !== 0 && PRIVATE.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

/** A short label for this computer: its name up to the first dot, plain characters only, 40 at most. */
export function computerLabel(host = os.hostname()) {
  const s = String(host || '').split('.')[0].replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40);
  return s || 'This computer';
}

/** What GET /api/hello answers for `req`. */
export function helloAnswer(req, { trustProxy = false } = {}) {
  return {
    hoprig: true,
    api: MOBILE_API,
    id: installId(),
    ...(isPrivatePeer(req) ? { name: computerLabel() } : {}),
    https: isHttps(req, { trustProxy }),
  };
}

/** The feature: `ctx.config()` for the trust-proxy switch. Answers GET only; anything else goes on to the other doors. */
export function helloFeature(ctx) {
  return {
    name: 'hello',
    async handle(req, res) {
      if (req.method !== 'GET' || String(req.url || '').split('?')[0] !== '/api/hello') return false;
      const body = JSON.stringify(helloAnswer(req, { trustProxy: ((ctx.config().server || {}).trustProxy) === true }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return true;
    },
  };
}
