// The ports a test runner starts its previews on: twenty of the test process's own, below the system's ephemeral range,
// as the product's range (PORTS, port.mjs) is. A port asked of the system (port 0) is picked before the program binds it
// (after its set-up steps, if any), and under a loaded suite another program took it in between: the stand-in ended on
// EADDRINUSE and the wait for "running" timed out. The range is chosen by the process id, so files side by side try
// other ports first.
//
//   makeRunner({ backend, ...ownPorts(), every: 150 })
//
// HOPRIG_TEST_PORT_RACE=1 forces what a loaded computer does: a port the runner took from the system's ephemeral range
// is taken by another program before the runner binds it. A port of the own range is never handed out by the system,
// so it is left alone.
import fs from 'node:fs';
import net from 'node:net';
import { freePort } from '../../src/preview/port.mjs';

const FROM = 20000 + (process.pid % 600) * 20; // 20000 to 31999: under 32768, where the ephemeral range starts
export const ownRange = () => [FROM, FROM + 19];

const EPHEMERAL = (() => {
  try {
    const [a, b] = fs.readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/).map(Number);
    if (Number.isInteger(a) && Number.isInteger(b)) return [a, b];
  } catch { /* not Linux */ }
  return [32768, 60999];
})();
/** freePort, then the port is taken by another listener when it is one the system hands out (the forced race). */
export async function raced(not, range) {
  const p = await freePort(not, range);
  if (p >= EPHEMERAL[0] && p <= EPHEMERAL[1]) {
    const s = net.createServer();
    await new Promise((r) => s.once('error', r).listen(p, '127.0.0.1', r));
    s.unref();
  }
  return p;
}

/** The runner options of a test: its own range, and the forced race when HOPRIG_TEST_PORT_RACE=1. */
export const ownPorts = () => ({ ports: ownRange, ...(process.env.HOPRIG_TEST_PORT_RACE === '1' ? { free: raced } : {}) });
