// The sessions of every computer (src/machines/hub.mjs sessions): which computer a row is, its name and how it is, come
// from the hub's own list, never from what that computer answers. A computer whose /api/state names no computer (the
// row of the hub itself), another computer, another label or another state stays the computer it is; its sessions
// stay its own. Made-up computers, made-up token.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('machines-sessions-own');
const { createHub } = await import('../../src/machines/hub.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const close = (s) => new Promise((r) => s.close(r));

/** A stand-in dashboard whose /api/state answers `state`. */
function other(state) {
  return http.createServer((req, res) => {
    res.writeHead(req.url === '/api/state' ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url === '/api/state' ? state : { error: 'not found' }));
  });
}

test('a computer that names itself as the hub, as another computer or as offline in its state stays itself', async () => {
  // alpha says it is the hub's own row (no computer) under the hub's label; beta says it is alpha, and offline.
  const alpha = other({ machine: null, label: 'Hub', sessions: [{ name: 'alpha-one' }] });
  const beta = other({ machine: 'alpha', label: 'Alpha', status: 'offline', error: 'made-up words', sessions: [{ name: 'beta-one' }] });
  const token = 'hop_' + 'made-up-token';
  putMachine({ name: 'alpha', label: 'Alpha', via: 'url', url: `http://127.0.0.1:${await listen(alpha)}`, token });
  putMachine({ name: 'beta', label: 'Beta', via: 'url', url: `http://127.0.0.1:${await listen(beta)}`, token });
  const hub = createHub({ hubName: 'test-hub', hubLabel: () => 'Hub', probeTimeoutMs: 3000 });
  try {
    const { machines } = await hub.sessions(async () => ({ sessions: [{ name: 'hub-own' }] }));
    assert.deepEqual(machines.map((m) => [m.machine, m.label, m.status, m.error]), [[null, 'Hub', 'online', null], ['alpha', 'Alpha', 'online', null], ['beta', 'Beta', 'online', null]]);
    assert.deepEqual(machines.map((m) => m.sessions.map((s) => s.name)), [['hub-own'], ['alpha-one'], ['beta-one']]);
  } finally {
    hub.close();
    await close(alpha);
    await close(beta);
  }
});

test.after(() => box.cleanup());
