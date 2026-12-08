// The ports a test runner starts its previews on: nineteen of the test process's own, below the system's ephemeral
// range, as the product's range (PORTS, port.mjs) is. A port asked of the system (port 0) is picked before the
// program binds it (after its set-up steps, if any), and under a loaded suite another program took it in between: the
// stand-in ended on EADDRINUSE and the wait for "running" timed out. The range is a block of twenty chosen by the
// process id, so files side by side try other ports first, and the block is this process's own while it runs: it
// listens on the block's first port (the kernel frees it when the process ends) and passes over a block whose first
// port another process holds. Two files whose process ids fell on one block (pid % 600; two suites side by side make
// that likely) shared it: one started its program on a port the other had just picked, that program ended on
// EADDRINUSE, and the wait for "running" timed out (runner-leftover A2, 6 Dec 2026).
//
//   makeRunner({ backend, ...ownPorts(), every: 150 })
//
// HOPRIG_TEST_PORT_RACE=1 forces what a loaded computer does: a port the runner took from the system's ephemeral range
// is taken by another program before the runner binds it. A port of the own range is never handed out by the system,
// so it is left alone.
import fs from 'node:fs';
import net from 'node:net';
import { freePort, portIn } from '../../src/preview/port.mjs';

const BLOCKS = 600; // 20000 to 31999: under 32768, where the ephemeral range starts
let held = null; // the listener that keeps the block this process's own
const hold = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(null));
  s.listen(port, '127.0.0.1', () => {
    s.unref();
    resolve(s);
  });
});
async function claim() {
  const first = process.pid % BLOCKS;
  for (let i = 0; i < BLOCKS; i += 1) {
    const at = 20000 + ((first + i) % BLOCKS) * 20;
    held = await hold(at);
    if (held) return at + 1;
  }
  throw new Error('no block of test ports from 20000 to 31999 is free');
}
const FROM = await claim();
export const ownRange = () => [FROM, FROM + 18];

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

// A port of this process's own block for a program a test starts later (a dashboard, a gateway, a stand-in server),
// where a port asked of the system and let go was taken by another program's outgoing connection before it was bound.
// One at a time, never one given out already in this process, and never a port the product names as its own (the
// shipped gateway's 20017 lies in the first block).
const PRODUCT = [20017];
const given = [...PRODUCT];
let giving = Promise.resolve();
export const ownPort = () =>
  (giving = giving.then(async () => {
    const p = await portIn(ownRange(), given);
    given.push(p);
    return p;
  }));
