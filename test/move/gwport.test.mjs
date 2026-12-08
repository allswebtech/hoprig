// Lane portpick: the gateway copy of Make this my hub starts on a port of its own range (OWN_PORTS.gatewayTrial),
// never on one the system handed out and let go, which another program could take before the copy binds it.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { OWN_PORTS } from '../../src/preview/port.mjs';

const { realGateway } = await import('../../src/move/gw.mjs');

test('the gateway copy is started on a port of its own range', async () => {
  const seen = [];
  const spawnImpl = (command, args, options) => {
    seen.push(Number(options.env.PORT));
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn made-up ENOENT'), { code: 'ENOENT' })));
    return child;
  };
  const addon = { id: 'trouteai', command: () => ['/nonexistent/made-up-gateway'], gateway: { port: () => 20017 }, stop: async () => {}, start: async () => {} };
  const r = await realGateway({ addon: () => addon, spawnImpl, waitMs: 2000 }).check('/tmp/made-up-gateway-copy');
  assert.equal(r.ok, false);
  const [from, to] = OWN_PORTS.gatewayTrial;
  assert.equal(seen.length, 1);
  assert.ok(seen[0] >= from && seen[0] <= to, `port ${seen[0]} is of ${from} to ${to}`);
});
