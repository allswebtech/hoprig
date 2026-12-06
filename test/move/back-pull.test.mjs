// The pull: gamma seals its state for alpha only after its owner's press; alpha fetches every part and checks it as a
// receiver does (receiver, gamma's signature against the brain's pin, age, alpha's own number, indexes, the hash of the
// whole). A part that was cut, changed, reordered, of another number or for another receiver writes nothing on alpha.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';
import { SKIP, treeHash } from './helpers.mjs';

const W = await backWorld('hmove-backpull');
const { A, N } = W;
test.after(() => W.cleanup());
const { movedMode } = await import('../../src/move/mode.mjs');
const { openPart } = await import('../../src/move/parts.mjs');
const { thisComputer } = await import('../../src/workspace/computer.mjs');
const ASIDE = [...SKIP, '.state/move-undo.json', '.state/automation.log'];

test('no part exists before gamma\'s press; after it the parts are sealed to alpha with alpha\'s number', async () => {
  W.calls = [];
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  const asked = W.calls.find((c) => c.path === '/api/move/back/ask').body.nonce;
  W.calls = null;
  assert.equal((await W.back('GET', '/api/move/back/part?i=0')).status, 409);
  assert.equal((await W.page(N, 'POST', '/api/move/back', { typed: 'gamma' })).status, 400, 'alpha\'s name is typed');
  const r = await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' });
  expectStatus(r, 200, 'back');
  const s = (await W.back('GET', '/api/move/back/state')).json;
  assert.equal(s.status, 'ready');
  assert.ok(s.n >= 1);
  N.use();
  const out = path.join(N.home, '.state', 'move-back-out');
  if (process.platform !== 'win32') assert.equal((fs.statSync(out).mode & 0o777).toString(8), '700');
  if (process.platform !== 'win32') for (const f of fs.readdirSync(out)) assert.equal((fs.statSync(path.join(out, f)).mode & 0o777).toString(8), '600', f);
  const p = await W.back('GET', '/api/move/back/part?i=0');
  expectStatus(p, 200, 'part');
  A.use();
  const me = thisComputer();
  const opened = openPart(Buffer.from(p.json.sealed, 'base64'), { me: { label: me.label, id: me.id }, dir: A.ws, now: W.clock.t });
  assert.equal(opened.header.from, 'gamma');
  assert.equal(opened.header.nonce, asked, 'alpha\'s own number');
  N.use();
  assert.throws(() => openPart(Buffer.from(p.json.sealed, 'base64'), { me: { label: 'gamma', id: N.id }, dir: N.ws, now: W.clock.t }), 'gamma itself cannot open it');
});

const flip = (b64, at) => {
  const b = Buffer.from(b64, 'base64');
  b[at % b.length] ^= 1;
  return b.toString('base64');
};
const bad = {
  'a part cut short': (r) => ({ ...r, json: { sealed: Buffer.from(r.json.sealed, 'base64').subarray(0, 200).toString('base64') } }),
  'a part changed': (r) => ({ ...r, json: { sealed: flip(r.json.sealed, 333) } }),
  'a part with nothing in it': (r) => ({ ...r, json: { sealed: '' } }),
};

for (const [what, change] of Object.entries(bad)) {
  test(`${what}: alpha writes nothing and stays moved`, async () => {
    A.use();
    const before = treeHash(A.home, ASIDE);
    W.alter = (o, r) => (o.path.startsWith('/api/move/back/part') && r.status === 200 ? change(r) : r);
    await W.tickOf(A);
    W.alter = null;
    A.use();
    assert.ok(movedMode(), 'alpha is not the hub');
    assert.deepEqual(treeHash(A.home, ASIDE), before);
    N.use();
    assert.equal(movedMode(), null, 'gamma is still the hub');
  });
}

test('another one-time number or another receiver writes nothing on alpha', async () => {
  A.use();
  const before = treeHash(A.home, ASIDE);
  // the ask is made again with a number alpha never issued: the parts gamma seals now carry it
  N.use();
  const askFile = path.join(N.home, '.state', 'move-back.json');
  const ask = JSON.parse(fs.readFileSync(askFile, 'utf8'));
  fs.writeFileSync(askFile, JSON.stringify({ ...ask, status: 'asked', nonce: 'c'.repeat(32) }));
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'sealed with the other number');
  await W.tickOf(A);
  A.use();
  assert.ok(movedMode());
  assert.deepEqual(treeHash(A.home, ASIDE), before);
  // a part sealed by gamma for another receiver (gamma itself) is not opened by alpha
  N.use();
  const { containerWriter, sealParts } = await import('../../src/move/parts.mjs');
  const { peerKeys } = await import('../../src/workspace/transferkeys.mjs');
  const file = path.join(N.home, '.other-bundle');
  const w = containerWriter(file);
  w.add('links', 'links.json', Buffer.from('[]'), 0o600);
  const { size, sha } = w.end();
  const self = peerKeys({ label: 'gamma', dir: N.ws });
  let other = null;
  for await (const x of sealParts({ file, size, sha, me: { label: 'gamma', id: N.id }, to: { label: 'gamma', id: self.id, x25519: self.x25519 }, nonce: ask.nonce, now: W.clock.t })) other = x.sealed;
  W.alter = (o, r) => (o.path.startsWith('/api/move/back/part') ? { status: 200, json: { sealed: other.toString('base64') } } : r);
  await W.tickOf(A);
  W.alter = null;
  A.use();
  assert.ok(movedMode());
  assert.deepEqual(treeHash(A.home, ASIDE), before);
});
