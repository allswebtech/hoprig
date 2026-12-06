// The computers on the move back (alpha the old hub, nova the hub it moved to): beta followed nova by SSH and follows alpha
// back by SSH; gamma, never followed, gets follow/cancel from alpha and its key line goes; a not own computer stays not own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('backfollow');
const { A, B, N, G } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const FW = await import('../../src/move/followwire.mjs');
const T = await import('../../src/machines/tokens.mjs');
const S = await import('../../src/machines/store.mjs');
const { tokenMayReach } = await import('../../src/machines/index.mjs');
const { saveConfig } = await import('../../src/config.mjs');

const KEY = `ssh-ed25519 ${'AAAAC3NzaC1lZDI1NTE5AAAAI'}${'y'.repeat(30)}`;
const authorized = (c) => path.join(c.home, '.ssh', 'authorized_keys');
const read = (c) => (fs.existsSync(authorized(c)) ? fs.readFileSync(authorized(c), 'utf8') : '');
const offline = async () => { throw Object.assign(new Error('alpha is offline'), { code: 'offline' }); };
// nova's links as its bundle carries them: beta and delta (not own) by SSH from nova, alpha by its address
const links = [
  { name: 'beta', label: 'beta', via: 'ssh', own: true, target: 'me@beta.example.test', workspace: 'beta' },
  { name: 'gamma', label: 'gamma', via: 'ssh', own: false, target: 'me@gamma.example.test', workspace: 'gamma' },
  { name: 'alpha', label: 'alpha', via: 'url', own: true, workspace: 'alpha' },
];
let plan;

test('alpha prepares the grants: its SSH key only for computers with a target, nova with the target of alpha own entry', async () => {
  A.use();
  plan = await FW.prepare({ from: { label: 'nova', id: N.id }, epoch: 3, computers: links, url: 'https://alpha.example.test', ssh: KEY, fromTarget: 'me@nova.example.test' });
  assert.deepEqual(Object.keys(plan.grants).sort(), ['beta', 'gamma', 'nova']);
  const exp = F.followState().expecting.map((e) => e.label).sort();
  assert.deepEqual(exp, ['beta', 'gamma', 'nova']);
  const d = JSON.parse(fs.readFileSync(path.join(A.home, '.state', 'follow.json'), 'utf8'));
  assert.equal(d.expected.find((e) => e.label === 'nova').target, 'me@nova.example.test');
  assert.equal(d.expected.find((e) => e.label === 'gamma').own, false, 'not own stays not own');
});

test('nova, moved toward alpha, still sends its notices: beta takes the SSH way and alpha finishes it by SSH', async () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 2, hub: { label: 'nova', id: N.id } } });
  const novaTok = T.createToken('nova', { hub: true });
  N.use();
  saveConfig({ movedTo: { label: 'alpha', id: A.id, at: Date.now(), epoch: 3 } });
  S.putMachine({ name: 'beta', label: 'beta', via: 'url', url: 'https://beta.example.test', token: 'hop_' + 'n'.repeat(40), info: { workspace: 'beta' } });
  F.handOver({ to: plan.to, epoch: 3, computers: [{ name: 'beta', label: 'beta', id: B.id }], grants: plan.grants });
  let sent = 0;
  // the notice arrives at beta with nova's token; beta cannot dial alpha
  const send = async (ep, o) => {
    sent++;
    B.use();
    try {
      return { status: 200, json: await F.applyNotice(o.body, { callerTokenId: novaTok.id, dir: B.ws, claim: offline }) };
    } finally {
      N.use();
    }
  };
  await F.sendNotices({ endpointOf: async () => ({}), send });
  assert.equal(sent, 1);
  B.use();
  assert.match(read(B), / hoprig-follow\n$/, 'alpha key allowed on beta');
  // the keeper of nova keeps the outbox going in moved mode (only the SSH finish is skipped)
  N.use();
  F.handOver({ to: plan.to, epoch: 3, computers: [{ name: 'beta', label: 'beta', id: B.id }], grants: plan.grants });
  const tries = [];
  const k2 = F.followKeeper({ endpointOf: async (m) => (tries.push(m.name), Promise.reject(Object.assign(new Error('x'), { code: 'offline' }))), ssh: { run: async () => assert.fail('no SSH finish') }, everyMs: 5 });
  await k2.tick();
  k2.stop();
  assert.deepEqual(tries, ['beta'], 'the notice is tried in moved mode');
  // alpha finishes beta over SSH: beta swaps nova's token for alpha's
  A.use();
  const n = await F.followBySsh({ run: async (target) => {
    if (target !== 'me@beta.example.test') return null;
    B.use();
    try {
      return F.acceptBySsh();
    } finally {
      A.use();
    }
  } });
  assert.equal(n, 1);
  const m = S.loadMachines().find((x) => x.label === 'beta');
  assert.equal(m.via, 'ssh');
  B.use();
  assert.equal(read(B).includes('hoprig-follow'), false, 'the key line is gone');
  assert.equal(T.verifyToken(novaTok.token), null, 'nova commands beta no more');
});

test('gamma never followed: follow/cancel from alpha (its present hub) clears what waits and its key line', async () => {
  G.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 1, hub: { label: 'alpha', id: A.id } } });
  const alphaTok = T.createToken('alpha', { hub: true });
  const plain = T.createToken('script');
  const entry = (t) => T.storedTokens().find((x) => x.id === t.id);
  assert.equal(tokenMayReach('/api/follow/cancel', entry(alphaTok)), true, 'the present hub token');
  assert.equal(tokenMayReach('/api/follow/cancel', entry(plain)), false, 'a plain token');
  assert.equal(tokenMayReach('/api/follow/cancel', null), false);
  F.addAuthorizedKey(KEY);
  fs.writeFileSync(path.join(G.home, '.state', 'follow.json'), JSON.stringify({ outbox: [], expected: [], pending: { notice: { to: { label: 'nova' } }, at: 1 } }));
  assert.deepEqual(F.followState().ssh, { hub: 'nova' });
  assert.deepEqual(F.cancelPending(), { ok: true, cancelled: true });
  assert.equal(F.followState().ssh, null);
  assert.equal(read(G).includes('hoprig-follow'), false);
  assert.ok(T.verifyToken(alphaTok.token), 'alpha stays its hub');
});
