// What changed on gamma after the forward move comes along: a provider added and a chat written on gamma are on alpha
// after the move back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { backWorld, expectStatus } from './world.mjs';

const W = await backWorld('hmove-backchg');
const { A, N } = W;
test.after(() => W.cleanup());
const { movedMode } = await import('../../src/move/mode.mjs');

test('a provider added and a chat written on gamma are on alpha afterwards', async () => {
  N.use();
  fs.writeFileSync(path.join(N.home, '.profiles', 'shop-newer.env'), 'LABEL=Newer\nANTHROPIC_API_KEY=made-up-newer\n', { mode: 0o600 });
  const chats = path.join(N.home, '.state', 'chats.json');
  const list = JSON.parse(fs.readFileSync(chats, 'utf8'));
  fs.writeFileSync(chats, JSON.stringify([...list, { id: 'c-written-on-gamma' }]), { mode: 0o600 });
  expectStatus(await W.page(A, 'POST', '/api/move/undo', {}), 200, 'undo');
  expectStatus(await W.page(N, 'POST', '/api/move/back', { typed: 'alpha' }), 200, 'press');
  await W.tickOf(A);
  A.use();
  assert.equal(movedMode(), null);
  assert.ok(fs.existsSync(path.join(A.home, '.profiles', 'shop-newer.env')), 'the provider');
  assert.match(fs.readFileSync(path.join(A.home, '.state', 'chats.json'), 'utf8'), /c-written-on-gamma/, 'the chat');
  N.use();
  assert.equal(fs.existsSync(path.join(N.home, '.profiles', 'shop-newer.env')), false, 'gone from gamma, in its sealed backup');
});
