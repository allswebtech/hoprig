// The only way out for the downloader: an HTTP proxy on 127.0.0.1 that lives as long as one download. yt-dlp follows
// redirects, playlists and manifests that a stranger wrote, so checking the first address is not enough: every
// connection it makes is looked up here, refused unless all its addresses are public, and opened to the address that
// was checked (a second lookup could answer differently). The bytes that come back are counted and cut at the ceiling.
import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { isPublicIp } from '../../setup/https.mjs';

// IPv6 is allowed only from the global unicast block, without the ranges in it that carry an IPv4 address (6to4,
// Teredo): those could name a private one.
const GLOBAL6 = new net.BlockList();
GLOBAL6.addSubnet('2000::', 3, 'ipv6');
const TUNNEL6 = new net.BlockList();
for (const [a, p] of [['2002::', 16], ['2001::', 32]]) TUNNEL6.addSubnet(a, p, 'ipv6');

// This computer's own addresses; with IPv6 its whole /64, where the other devices of a home network have public ones.
// Loopback is left to isPublicIp: as a /64 (::/64) it would take in every IPv4 address.
export const ownAddresses = (interfaces = os.networkInterfaces()) => {
  const list = new net.BlockList();
  for (const a of Object.values(interfaces).flat()) {
    if (a.internal) continue;
    const ip = a.address.split('%')[0];
    if (net.isIP(ip) === 6) list.addSubnet(ip, 64, 'ipv6');
    else list.addAddress(ip, 'ipv4');
  }
  return list;
};

/** Whether `ip` is a public address that is not this computer's own. */
export function publicAddress(ip, own = ownAddresses()) {
  const v = net.isIP(ip);
  if (!v || !isPublicIp(ip) || own.check(ip, v === 6 ? 'ipv6' : 'ipv4')) return false;
  return v === 4 || (GLOBAL6.check(ip, 'ipv6') && !TUNNEL6.check(ip, 'ipv6'));
}

const PORTS = new Set([80, 443]);

/**
 * → { url, state: { refused, tooBig, bytes }, close() }. `maxBytes` bounds everything received over all connections.
 * `lookup`, `connect` and `isPublic` are stand-ins of tests.
 */
export async function publicProxy({ maxBytes, lookup = dns.promises.lookup, connect = net.connect, isPublic = publicAddress }) {
  const state = { refused: false, tooBig: false, bytes: 0 };
  const sockets = new Set();
  let closed = false;
  const keep = (s) => {
    sockets.add(s);
    s.on('error', () => s.destroy());
    s.on('close', () => sockets.delete(s));
    return s;
  };

  /** A connected socket to `host`, or an error. */
  async function open(host, port) {
    const name = host.replace(/^\[|\]$/g, '');
    const list = !PORTS.has(port) ? [] : net.isIP(name) ? [{ address: name }] : await lookup(name, { all: true });
    if (!PORTS.has(port) || (list.length && !list.every((a) => isPublic(a.address)))) {
      state.refused = true;
      throw new Error('Refused');
    }
    let last = new Error('No address');
    for (const { address } of list) {
      if (closed) break;
      const s = keep(connect({ host: address, port }));
      try {
        await new Promise((resolve, reject) => {
          s.setTimeout(20_000, () => s.destroy(new Error('Timed out')));
          s.once('connect', resolve);
          s.once('error', reject);
          s.once('close', () => reject(new Error('Closed')));
        });
        s.setTimeout(120_000, () => s.destroy());
        return s;
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  function count(chunk) {
    state.bytes += chunk.length;
    if (state.bytes <= maxBytes) return;
    state.tooBig = true;
    for (const s of sockets) s.destroy();
  }

  const server = http.createServer((req, res) => {
    (async () => {
      const u = new URL(req.url);
      if (u.protocol !== 'http:') throw new Error('Not http');
      const socket = await open(u.hostname, Number(u.port || 80));
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith('proxy-')));
      const up = http.request({ method: req.method, path: u.pathname + u.search, headers: { ...headers, host: u.host, connection: 'close' }, createConnection: () => socket }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.on('data', count);
        answer.on('error', () => res.destroy());
        answer.pipe(res);
      });
      up.on('error', () => res.destroy());
      res.on('close', () => socket.destroy());
      req.pipe(up);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(403);
      res.end();
    });
  });

  server.on('connect', (req, client, head) => {
    keep(client);
    (async () => {
      const u = new URL(`http://${req.url}`);
      const up = await open(u.hostname, Number(u.port || 80));
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) up.write(head);
      up.on('data', count);
      up.on('close', () => client.destroy());
      client.on('close', () => up.destroy());
      up.pipe(client);
      client.pipe(up);
    })().catch(() => client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'));
  });
  server.on('clientError', (e, socket) => socket.destroy());

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    close() {
      closed = true;
      server.close();
      server.closeAllConnections();
      for (const s of sockets) s.destroy();
    },
  };
}
