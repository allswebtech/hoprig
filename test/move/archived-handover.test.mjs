// The archived chats and the names given in Hoprig go with the move like the chats: after the hand-over the archived route
// of the old computer lists nothing and the names file is gone; Restore here brings both back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { expectStatus, fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-archived');
const { A } = W;
test.after(() => W.cleanup());
const { loadConfig } = await import('../../src/config.mjs');
const { chatFeature } = await import('../../src/chat/feature.mjs');
const conv = '77777777-7777-4777-8777-777777777777';
const st = (n) => path.join(A.home, '.state', n);

test('the archived chat and its name leave with the move and come back with Restore here', async () => {
  A.use();
  const cwd = path.join(A.home, 'Workspace');
  fs.writeFileSync(st('chat-archived.json'), JSON.stringify([{ id: 'x', cwd, conversationId: conv, title: 'Old work', tool: 'claude', profile: 'shop-api', at: 1 }]), { mode: 0o600 });
  fs.writeFileSync(st('session-names.json'), JSON.stringify({ [conv]: { title: 'Old work', size: 1 } }), { mode: 0o600 });
  class HttpError extends Error {}
  const f = chatFeature({ HttpError, config: () => loadConfig(), readJson: async () => ({}), backend: { list: async () => [] }, caller: () => 'page' }, {});
  test.after(() => f.close());
  const archived = async () => {
    A.use();
    const r = f.routes.find(([m, re]) => m === 'GET' && re.test('/api/chats/archived'));
    return (await r[2]({ headers: {} }, r[1].exec('/api/chats/archived'), new URLSearchParams(), null)).list.map((x) => x.conversationId);
  };
  assert.deepEqual(await archived(), [conv]);
  await fullMove(W);
  assert.deepEqual(await archived(), [], 'the archived route lists nothing');
  assert.equal(fs.existsSync(st('session-names.json')), false, 'the names left');
  expectStatus(await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' }), 200, 'restore');
  assert.deepEqual(await archived(), [conv], 'the archived chat is back');
  A.use();
  assert.equal(JSON.parse(fs.readFileSync(st('session-names.json'), 'utf8'))[conv].title, 'Old work', 'the name is back');
});
