// The calls the move and the hub providers make with the present hub's token must pass the gate and the moved guard of the
// old hub, otherwise a move can never hand over and the hub cannot push its list.
import assert from 'node:assert/strict';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('seams');
test.after(() => w.cleanup());
const { tokenMayReach } = await import('../../src/machines/index.mjs');
const R = await import('../../src/machines/relay.mjs');
const { saveConfig } = await import('../../src/config.mjs');

test('the present hub token reaches the staging, peer and handed-over routes, and nothing else of them', () => {
  const hub = { id: 'abcdefabcdef', hub: true };
  const plain = { id: 'abcdefabcdef' };
  for (const p of ['/api/move/expect', '/api/move/receive', '/api/move/peer', '/api/move/handedover']) {
    assert.equal(tokenMayReach(p, hub), true, p);
    assert.equal(tokenMayReach(p, plain), false, `${p} for a plain token`);
    assert.equal(tokenMayReach(p, null), false, `${p} without a token entry`);
  }
  // The push of providers is open to every token: the route says hub-mark-missing for one that early builds made.
  for (const t of [hub, plain]) assert.equal(tokenMayReach('/api/hubprov/push', t), true);
  for (const p of ['/api/move/confirm', '/api/move/discard', '/api/move/start', '/api/move/undo', '/api/move/state', '/api/hubprov/switch', '/api/hubprov/x/keep', '/api/hubprov/push/x', '/api/move/peers']) assert.equal(tokenMayReach(p, hub), false, p);
});

test('a hub that moved still sends the move peer and handed-over calls, and nothing else with its token', async () => {
  w.A.use();
  saveConfig({ movedTo: { label: 'nova', id: w.N.id, at: Date.now(), epoch: 1 } });
  const ep = { protocol: 'http:', hostname: '127.0.0.1', port: 9, basePath: '' };
  const call = (p) => R.callJson(ep, { machine: 'nova', method: 'POST', path: p, body: {}, token: `hop_${'a'.repeat(43)}`, timeoutMs: 500 }).then(() => null, (x) => x);
  for (const p of ['/api/move/handedover', '/api/move/peer', '/api/follow/notice']) {
    const e = await call(p);
    assert.notEqual(e && e.code, 'moved', p);
  }
  for (const p of ['/api/move/expect', '/api/move/receive', '/api/sessions', '/api/move/peerx']) assert.equal((await call(p)).code, 'moved', p);
});
