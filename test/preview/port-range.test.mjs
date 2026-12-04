// A2 of the preview lane: a preview's port is the first free one of "preview": { "ports": [from, to] } (the settings;
// the product's default 7440 to 7499), never one in `not`; a full range says so.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { PORTS, freePort } from '../../src/preview/port.mjs';

const listen = (port) => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(port, '127.0.0.1', () => resolve(s));
});

test('A2: the first free port of the range, not one that is taken or in not', async () => {
  const any = await listen(0);
  const p = any.address().port;
  try {
    const got = await freePort([p + 1], [p, p + 9]);
    assert.ok(got >= p + 2 && got <= p + 9, String(got));
    await assert.rejects(() => freePort([], [p, p]), /no free port from/);
  } finally {
    any.close();
  }
  assert.deepEqual(PORTS, [7440, 7499]);
});

test('A2: without a range the system gives one, as before', async () => {
  const got = await freePort([]);
  assert.ok(Number.isInteger(got) && got > 0);
});
