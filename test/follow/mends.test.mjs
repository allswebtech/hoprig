// Two faults of the check: the new hub key reaches only computers it can finish by SSH and does not stay; and a hub that has
// computers still to follow does not move again, nor finish or take a claim once it has moved on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { followWorld } from './world.mjs';

const w = await followWorld('mends');
const { A, B, N, G } = w;
test.after(() => w.cleanup());
const F = await import('../../src/machines/follow.mjs');
const Gr = await import('../../src/machines/grants.mjs');
const T = await import('../../src/machines/tokens.mjs');
const FW = await import('../../src/move/followwire.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { LinkHub } = await import('../../src/machines/link.mjs');

const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'x'.repeat(30)}`;
const authorized = () => path.join(B.home, '.ssh', 'authorized_keys');
const read = () => (fs.existsSync(authorized()) ? fs.readFileSync(authorized(), 'utf8') : '');
const offline = async () => { throw Object.assign(new Error('nova is offline'), { code: 'offline' }); };
const notice = (ssh = KEY) => {
  N.use();
  const grant = Gr.issueGrant({ to: { label: 'beta', id: B.id }, epoch: 1, ssh });
  A.use();
  const b = F.makeNotice({ to: { label: 'nova', id: N.id, url: 'https://nova.example.com' }, target: { label: 'beta', id: B.id }, epoch: 1, grant });
  B.use();
  return b;
};

test('only a computer the new hub can finish by SSH gets its key in the grant', () => {
  N.use();
  const { grants } = F.expectFollowers({ computers: [{ label: 'beta', id: B.id, target: 'dev@beta.example.test' }, { label: 'gamma', id: G.id }], epoch: 1, ssh: KEY });
  assert.equal(Gr.parseGrant(grants.beta).payload.ssh, KEY);
  assert.equal(Gr.parseGrant(grants.gamma).payload.ssh ?? null, null, 'a computer added by link has no SSH way');
});

test('a notice that came with a token that is not a hub token does not take the SSH way', async () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(authorized(), { force: true });
  const plain = T.createToken('alpha', { hub: false });
  await assert.rejects(F.applyNotice(notice(), { dir: B.ws, callerTokenId: plain.id, claim: offline }), (e) => e.code === 'offline');
  assert.equal(read(), '', 'no key was allowed');
  assert.equal(F.followState().ssh, null);
});

test('offline once, then a good claim: nothing waits and no hoprig-follow line is left', async () => {
  B.use();
  saveConfig({ server: { tokens: [] }, follow: { epoch: 0, hub: null } });
  fs.rmSync(authorized(), { force: true });
  const old = T.createToken('alpha', { hub: true });
  assert.deepEqual(await F.applyNotice(notice(), { dir: B.ws, callerTokenId: old.id, claim: offline }), { waiting: 'ssh', hub: 'nova' });
  assert.match(read(), /hoprig-follow/);
  const claim = async ({ made, now }) => ({ id: 'abcdefabcdef', name: 'nova', url: 'https://nova.example.com', secret: 'x', added: now, made });
  const r = await F.applyNotice(notice(), { dir: B.ws, callerTokenId: old.id, claim });
  assert.equal(r.following, true);
  assert.equal(F.followState().ssh, null);
  assert.doesNotMatch(read(), /hoprig-follow/);
});

test('a second move waits while computers have still to follow; Stop empties the list', () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'gamma', id: G.id }], epoch: 1 });
  assert.throws(() => F.assertNoneToFollow(), (e) => e.status === 409 && e.code === 'not-followed' && /1 computer has not followed this computer yet/.test(e.message));
  F.stopFollowing();
  assert.doesNotThrow(() => F.assertNoneToFollow());
  assert.deepEqual(F.followState().expecting ?? [], []);
});

test('a hub that has moved on finishes nobody by SSH and takes no claim by grant', async () => {
  N.use();
  F.expectFollowers({ computers: [{ label: 'beta', id: B.id, name: 'beta-box', target: 'user@example.com' }], epoch: 1 });
  saveConfig({ movedTo: { label: 'gamma', id: G.id, at: Date.now(), epoch: 2 } });
  const asked = [];
  const keeper = F.followKeeper({ ssh: { run: async (t) => (asked.push(t), null) }, everyMs: 5 });
  await keeper.tick();
  assert.deepEqual(asked, []);
  const hub = new LinkHub({});
  await assert.rejects(hub.claim({ socket: { remoteAddress: '203.0.113.9' }, headers: {} }, { grant: 'x', follow: { label: 'beta', id: B.id }, token: 'y' }), (e) => e.status === 409 && e.code === 'moved');
  saveConfig({ movedTo: null });
  keeper.stop();
});
