// The receiver does not trust the bundle, and a swap that was cut does not leave the computer stuck.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { moveWorld } from './world.mjs';
import { makeParts, sampleEntries } from './helpers.mjs';

const W = await moveWorld('hmove-faults');
const { A, N } = W;
test.after(() => W.cleanup());

const send = async (entries) => {
  const exp = (await W.hub(N, 'POST', '/api/move/expect', { from: 'alpha' })).json;
  const { parts } = await makeParts(W, { entries, nonce: exp.nonce, partBytes: 4096 });
  let r;
  for (const p of parts) r = await W.hub(N, 'POST', '/api/move/receive', { sealed: p.toString('base64') });
  return r;
};

test('a signed bundle with a file outside the names a move carries is refused, and nothing is staged or written', async () => {
  const bad = [
    { g: 'signin', p: 'home/.ssh/authorized_keys', data: 'ssh-ed25519 AAAAmarker x\n' },
    { g: 'records', p: 'state/web-sessions.json', data: '{"x":1}\n' },
    { g: 'records', p: 'state/machines.json', data: '[]\n' },
    { g: 'settings', p: 'other.json', data: '{}' },
    { g: 'providers', p: 'profiles/sub/dir.env', data: 'A=1' },
  ];
  for (const e of bad) {
    const r = await send([...sampleEntries(A.home), e]);
    assert.ok(r.status >= 400, `${e.g}/${e.p}: ${JSON.stringify(r)}`);
    const st = await W.page(N, 'GET', '/api/move/state');
    assert.equal(st.json.incoming, null, `${e.g}/${e.p} staged`);
    N.use();
    assert.equal(fs.existsSync(path.join(N.home, '.ssh', 'authorized_keys')), false);
  }
});

test('settings keys that a move does not carry are not saved on the receiver, whatever the bundle holds', async () => {
  W.featureOpts = { handover: async () => {} };
  W.rebuild();
  const entries = sampleEntries(A.home).map((e) => (e.g === 'settings' && e.p === 'config.json' ? { ...e, data: JSON.stringify({ claudeArgs: ['--sample'], server: { port: 1, tokens: [{ id: 'x' }] }, movedTo: { label: 'zz' }, publicLink: { on: true } }) } : e));
  const r = await send(entries);
  assert.equal(r.status, 200, JSON.stringify(r));
  const c = await W.page(N, 'POST', '/api/move/confirm', {});
  assert.equal(c.status, 200, JSON.stringify(c));
  N.use();
  const cfg = JSON.parse(fs.readFileSync(path.join(N.home, '.config', 'hoprig', 'config.json'), 'utf8'));
  assert.deepEqual(cfg.claudeArgs, ['--sample']);
  assert.notEqual(cfg.server && cfg.server.port, 1);
  assert.equal(cfg.movedTo, undefined);
  assert.equal(cfg.publicLink, undefined);
  W.featureOpts = {};
  W.rebuild();
});

test('a receiver stopped after the hand-over, while the swap ran, puts its own files back and can be discarded', async () => {
  N.use();
  const S = await import('../../src/move/stage.mjs');
  const K = await import('../../src/move/kept.mjs');
  const r = await send(sampleEntries(A.home));
  assert.equal(r.status, 200, JSON.stringify(r));
  // What confirm leaves at a kill: the state is confirming and handed, the journal says what was kept and made.
  const own = path.join(N.home, '.state', 'own-file.json');
  const made = path.join(N.home, '.state', 'made-file.json');
  const kept = path.join(N.home, '.state', 'move-kept', 'kept-test');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, 'OWN');
  fs.mkdirSync(kept, { recursive: true });
  fs.writeFileSync(path.join(kept, 'own.copy'), 'OWN');
  K.journal(kept, { k: 'r', abs: own, to: path.join(kept, 'own.copy') });
  K.journal(kept, { k: 'c', abs: made });
  fs.writeFileSync(own, 'THEIRS');
  fs.writeFileSync(made, 'NEW');
  N.use();
  const s = S.readState();
  assert.equal(s.status, 'staged');
  S.writeState({ ...s, status: 'confirming', handed: true, kept, at: W.clock.t });
  W.clock.t += 10_000;
  const st = await W.page(N, 'GET', '/api/move/state');
  assert.equal(st.json.incoming && st.json.incoming.status, 'staged', 'waiting again');
  assert.equal(fs.readFileSync(own, 'utf8'), 'OWN');
  assert.equal(fs.existsSync(made), false);
  const d = await W.page(N, 'POST', '/api/move/discard', {});
  assert.equal(d.status, 200, JSON.stringify(d));
});
