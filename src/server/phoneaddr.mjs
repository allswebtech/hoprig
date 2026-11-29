// The address a phone can reach this dashboard at, for the sign-in code made for a phone (POST /api/login/links
// { for: 'phone' }, src/server/server.mjs):
//
//   1. the configured public address (the owner's domain, a running public link): https, from anywhere;
//   2. else a private network address of this computer, when the dashboard listens beyond itself: plain http, this
//      network only. Only a private address is ever offered in plain http (the app refuses it anywhere else), so a
//      server with a public address only gets nothing here. The home network comes before Tailscale's addresses, and
//      those before a container bridge (172.16/12), which a phone can never reach;
//   3. else null: the sheet then shows the ways to make one (the caller answers 409 phone-address).
import net from 'node:net';
import os from 'node:os';

const RANGES = [
  ['192.168.0.0', 16],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // Tailscale's addresses are in it
  ['172.16.0.0', 12],
];
const lists = RANGES.map(([a, p]) => {
  const l = new net.BlockList();
  l.addSubnet(a, p, 'ipv4');
  return l;
});
const rank = (ip) => lists.findIndex((l) => l.check(ip, 'ipv4')); // -1: not a private address

/** `{ base, reach }` ('anywhere' | 'wifi') or null. `listen`: { address, port } of the running server, or null. */
export function phoneBase({ publicUrl, listen, interfaces = os.networkInterfaces } = {}) {
  if (publicUrl) return { base: publicUrl, reach: 'anywhere' };
  if (!listen || !listen.port) return null;
  const a = String(listen.address || '');
  let ip = null;
  if (a === '0.0.0.0' || a === '::') {
    const all = Object.values(typeof interfaces === 'function' ? interfaces() : interfaces).flat().filter((n) => n && n.family === 'IPv4' && !n.internal && net.isIPv4(n.address) && rank(n.address) >= 0);
    all.sort((x, y) => rank(x.address) - rank(y.address));
    ip = all.length ? all[0].address : null;
  } else if (net.isIPv4(a) && rank(a) >= 0) {
    ip = a;
  }
  return ip ? { base: `http://${ip}:${listen.port}`, reach: 'wifi' } : null;
}
