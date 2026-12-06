// The turns kept beside the chats (chat-turns) go with the move like the chats: after the hand-over the old computer
// holds none of them; Restore here brings them back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { expectStatus, fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-turns');
const { A } = W;
test.after(() => W.cleanup());
const conv = '66666666-6666-4666-8666-666666666666';
const turns = () => path.join(A.home, '.state', 'chat-turns', `${conv}.jsonl`);

test('the chat turns leave with the move and come back with Restore here', async () => {
  A.use();
  fs.mkdirSync(path.dirname(turns()), { recursive: true });
  const line = JSON.stringify({ id: 'm1', cost: 0.01 }) + '\n';
  fs.writeFileSync(turns(), line, { mode: 0o600 });
  await fullMove(W);
  assert.equal(fs.existsSync(turns()), false, 'the turns left the old computer');
  expectStatus(await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' }), 200, 'restore');
  assert.equal(fs.readFileSync(turns(), 'utf8'), line, 'the turns are back');
});
