// A move whose confirm failed on the new computer, after the old one handed over and queued its notices, and after the old
// one took its state back by itself: the linked computers must stay with the old hub. Made-up computers only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import { miniDashboard } from '../machines/harness.mjs';
import { followWorld } from './world.mjs';

const w = await followWorld('failedmove');
const { A, B, N } = w;
test.after(() => w.cleanup());
const { createMachines } = await import('../../src/machines/index.mjs');
const F = await import('../../src/machines/follow.mjs');
const FW = await import('../../src/move/followwire.mjs');
const T = await import('../../src/machines/tokens.mjs');
const J = await import('../../src/machines/join.mjs');
const S = await import('../../src/machines/store.mjs');
const { saveConfig } = await import('../../src/config.mjs');

const own = net.createServer((s) => s.end());
await new Promise((r) => own.listen(0, '127.0.0.1', r));
test.after(() => own.close());
B.use();
saveConfig({ server: { port: own.address().port, tokens: [] }, follow: { epoch: 0, hub: null } });
fs.rmSync(J.joinedFile(), { force: true });
const alphaOnB = T.createToken('alpha', { hub: true });

N.use();
const nova = await miniDashboard({ createMachines, opts: { claudeVersion: async () => null } }).listen();
nova.server.prependListener('request', (req, res) => {
  N.use();
  res.on('finish', () => B.use());
});
test.after(() => nova.close());

test('a confirm that failed after the hand-over leaves the linked computers with the old hub', async () => {
  // N: Make this my hub. prepare (as followwire.prepare does): a grant for beta of epoch 1.
  N.use();
  const { grants } = F.expectFollowers({ computers: [{ label: 'beta', id: B.id }], epoch: 1, from: { label: 'alpha', id: A.id } });
  const to = { label: 'nova', id: N.id, url: nova.base };
  // A: saw confirming, entered moved mode, queued its notices (followwire.handOverTo calls handOver).
  A.use();
  S.saveMachines([{ name: 'beta', label: 'beta', via: 'url', url: 'https://beta.example.test', token: alphaOnB.token, own: true, info: { workspace: 'beta' } }]);
  saveConfig({ movedTo: { label: 'nova', id: N.id, at: Date.now(), epoch: 1 } });
  F.handOver({ to, epoch: 1, computers: [{ name: 'beta', label: 'beta', id: B.id }], grants });
  // N: the swap failed (or the hand-over wait ran out): confirm calls follow.abort() and goes back to staged.
  N.use();
  await FW.abort();
  // A: its tick saw N waiting again and called restoreBackup, which clears movedTo (moved.mjs line 208) and nothing else.
  A.use();
  saveConfig({ movedTo: undefined });
  // A's follow keeper keeps running its outbox: one round, delivered to beta as the gate would (with alpha's token).
  await F.sendNotices({
    endpointOf: async () => ({}),
    send: async (_ep, o) => {
      B.use();
      try {
        const r = await F.applyNotice(o.body, { dir: B.ws, callerTokenId: alphaOnB.id });
        return { status: 200, json: r };
      } catch (e) {
        return { status: e.status || 500, json: { code: e.code } };
      } finally {
        A.use();
      }
    },
  });
  B.use();
  assert.ok(T.verifyToken(alphaOnB.token), 'beta must still take commands from alpha, the hub again');
  assert.equal(J.loadJoined().length, 0, 'beta must not follow nova, whose confirm failed');
});
