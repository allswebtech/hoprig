// Waking a linked Mac that sleeps, for an iPhone build or the Simulator there (Wake on LAN). The Mac tells its MAC
// addresses when it is added by SSH (pairing.mjs pairInfo: `wake`); the hub keeps them with the computer (hub.mjs
// addSsh: info.wake). One magic packet per kept address goes out as a UDP broadcast on the hub's own network, then
// Hoprig waits up to WAIT_MS for the Mac to answer over SSH. A Mac wakes this way only while it sleeps (not when it is
// shut down), with "Wake for network access" on, and over Wi-Fi only through a sleep proxy of Apple's on that network
// (Apple TV, HomePod): the lines below say so, never that it will wake.
//
//   macsOf(interfaces)             → up to MACS_MAX addresses of this computer's own network cards, as 'aa:bb:cc:dd:ee:ff'
//   cleanMacs(list)                → the valid ones of a list another computer sent, or []
//   magicPacket(mac)               → the 102 bytes: six 0xff, then the address sixteen times
//   sendWake(macs, { socket, address, port })   → the number of packets sent
//   waitAwake(answers, { sleep, now, waitMs, everyMs })   → true once answers() is true, false after waitMs
import dgram from 'node:dgram';
import os from 'node:os';

export const MACS_MAX = 4;
export const WAKE_PORT = 9; // the discard port, where Wake on LAN packets usually go
export const BROADCAST = '255.255.255.255';
export const WAIT_MS = 60_000;
export const EVERY_MS = 5_000;
export const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/;
// Cards that are never the one a sleeping Mac listens on: loopback, tunnels, Apple's peer-to-peer Wi-Fi, bridges of
// virtual machines and containers.
const NOT_A_CARD = /^(?:lo|utun|awdl|llw|bridge|docker|veth|vmnet|vboxnet|tap|tun|gif|stf|anpi|ap)\d*$/;

/** A real card's address: not all zero, and not one a system makes up itself (the locally administered bit). */
const cardMac = (mac) => MAC_RE.test(mac) && mac !== '00:00:00:00:00:00' && (parseInt(mac.slice(0, 2), 16) & 0x02) === 0;

export function macsOf(interfaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(interfaces || {})) {
    if (NOT_A_CARD.test(name) || !Array.isArray(list)) continue;
    for (const a of list) {
      const mac = String((a && a.mac) || '').toLowerCase();
      if (a && !a.internal && a.family === 'IPv4' && cardMac(mac) && !out.includes(mac)) out.push(mac);
    }
  }
  return out.slice(0, MACS_MAX);
}

export const cleanMacs = (list) => (Array.isArray(list) ? [...new Set(list.map((m) => String(m || '').toLowerCase()).filter(cardMac))].slice(0, MACS_MAX) : []);

export function magicPacket(mac) {
  if (!cardMac(String(mac || '').toLowerCase())) throw new Error('not a network card address');
  const bytes = Buffer.from(mac.replace(/:/g, ''), 'hex');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)]);
}

/** One packet per address, as a broadcast. socket (tests): an object with setBroadcast, send(buf, port, address, cb), close. */
export async function sendWake(macs, { socket = null, address = BROADCAST, port = WAKE_PORT } = {}) {
  const list = cleanMacs(macs);
  if (!list.length) return 0;
  const s = socket || dgram.createSocket('udp4');
  try {
    if (!socket) await new Promise((resolve, reject) => s.bind(0, (e) => (e ? reject(e) : resolve())));
    if (address === BROADCAST) s.setBroadcast(true);
    for (const mac of list) await new Promise((resolve, reject) => s.send(magicPacket(mac), port, address, (e) => (e ? reject(e) : resolve())));
  } finally {
    s.close();
  }
  return list.length;
}

export async function waitAwake(answers, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, waitMs = WAIT_MS, everyMs = EVERY_MS } = {}) {
  const until = now() + waitMs;
  for (;;) {
    if (await answers()) return true;
    if (now() >= until) return false;
    await sleep(everyMs);
  }
}
