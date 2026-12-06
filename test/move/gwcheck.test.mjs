// The check of the staged gateway copy on the new computer (src/move/gw.mjs, check): a gateway program that is not
// installed there must end in one plain sentence, never in a crash of the dashboard (found by the replay with real
// computers: the child process emitted error with nothing listening, and the whole dashboard stopped).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

const { realGateway } = await import('../../src/move/gw.mjs');

const addon = { id: 'trouteai', command: () => ['/nonexistent/made-up-gateway', '--port', '1'], gateway: { port: () => 20017 }, stop: async () => {}, start: async () => {} };

function missingProgram() {
  return () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn made-up ENOENT'), { code: 'ENOENT' })));
    return child;
  };
}

test('a gateway program that cannot be started is a plain refusal, not an unhandled error', async () => {
  const gw = realGateway({ addon: () => addon, spawnImpl: missingProgram(), waitMs: 2000 });
  const r = await gw.check('/tmp/made-up-gateway-copy');
  assert.equal(r.ok, false);
  assert.match(r.reason, /not installed on this computer/);
  assert.match(r.reason, /set it up here/i);
});
