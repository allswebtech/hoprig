// Lane portpick: the trial dashboard of the move away from root is started on a port of its own range
// (OWN_PORTS.dashboardTrial), never on one the system handed out and let go.
import assert from 'node:assert/strict';
import test from 'node:test';
import { OWN_PORTS } from '../../src/preview/port.mjs';

const W = await import('../../src/setup/moveswitch.mjs');

test('the trial dashboard port is of its own range', async () => {
  const sys = W.realSwitchSys({ name: 'hoprig', uid: 1001, gid: 1001, home: '/nonexistent/made-up-user' }, { env: {} });
  const [from, to] = OWN_PORTS.dashboardTrial;
  const p = await sys.freePort();
  assert.ok(p >= from && p <= to, `port ${p} is of ${from} to ${to}`);
});
