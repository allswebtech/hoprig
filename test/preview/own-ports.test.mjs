// Lane portpick: the ports Hoprig chooses and a program of its binds later (the Codex and OpenCode servers, the
// gateway trial of Make this my hub, the trial dashboard of the move away from root, a joined or linked computer's
// port on the hub) come from ranges of their own (OWN_PORTS). The system never hands out a port of them (listen 0, an
// outgoing connection), so no other program takes it between the choice and the bind; a port another program holds is
// passed over. Before, each asked the system for a port and let it go: under load the start failed on EADDRINUSE.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import { OWN_PORTS, PORTS, portIn } from '../../src/preview/port.mjs';

const EPHEMERAL = (() => {
  try {
    const [a, b] = fs.readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/).map(Number);
    if (Number.isInteger(a) && Number.isInteger(b)) return [a, b];
  } catch { /* not Linux */ }
  return [32768, 60999];
})();
const listen = (port) => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(port, '127.0.0.1', () => resolve(s));
});
const meets = ([a, b], [c, d]) => a <= d && c <= b;

test('every own range is apart from the others, the fixed ports, the preview, the test blocks and the ephemeral range', () => {
  const ranges = Object.entries(OWN_PORTS);
  assert.ok(ranges.length >= 6);
  const fixed = [[7433, 7433], [7434, 7434], [7435, 7435], [...PORTS], [20000, 31999], [20017, 20017], EPHEMERAL, [49152, 65535]];
  for (const [name, r] of ranges) {
    assert.ok(Number.isInteger(r[0]) && r[0] > 1024 && r[1] >= r[0], name);
    for (const f of fixed) assert.equal(meets(r, f), false, `${name} ${r} meets ${f}`);
    for (const [other, o] of ranges) if (other !== name) assert.equal(meets(r, o), false, `${name} meets ${other}`);
  }
});

test('the system never gives a port of an own range: a port it picks and another program takes is never one of them', async () => {
  const own = (p) => Object.values(OWN_PORTS).some(([a, b]) => p >= a && p <= b);
  for (let i = 0; i < 20; i += 1) {
    const s = await listen(0);
    const p = s.address().port;
    s.close();
    assert.equal(own(p), false, String(p));
  }
});

test('a port of the range that another program holds is passed over; a full range says so', async () => {
  const [from] = OWN_PORTS.gatewayTrial;
  const held = await listen(from).catch(() => null);
  try {
    const got = await portIn([from, from + 1], [], from);
    if (held) assert.equal(got, from + 1, 'the held port is passed over');
    const again = await listen(got);
    again.close();
    await assert.rejects(() => portIn([from, from], [from]), /no free port from/);
  } finally {
    held?.close();
  }
});

test('without a start the search begins at random in the range, and stays in it', async () => {
  const seen = new Set();
  for (let i = 0; i < 12; i += 1) {
    const p = await portIn(OWN_PORTS.link);
    assert.ok(p >= OWN_PORTS.link[0] && p <= OWN_PORTS.link[1], String(p));
    seen.add(p);
  }
  assert.ok(seen.size > 1, 'two choosers at once rarely try the same port first');
});
