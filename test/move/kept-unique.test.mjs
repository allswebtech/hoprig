// A second confirm on the same day must not copy over the first one's kept folder: N's own files kept by the first move
// stay as they were, and the answer names the folder this confirm used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-kept-unique');
const { N } = W;
test.after(() => W.cleanup());

test('a confirm on a day that already has a kept folder keeps into a new one', async () => {
  const day = new Date(W.clock.t).toISOString().slice(0, 10).replaceAll('-', '');
  const first = path.join(N.home, '.state', 'move-kept', `kept-${day}`);
  fs.mkdirSync(path.join(first, 'settings'), { recursive: true });
  fs.writeFileSync(path.join(first, 'settings', 'config.json'), 'the first move kept this\n');
  const { confirm } = await fullMove(W);
  N.use();
  assert.notEqual(confirm.json.kept, `kept-${day}`, 'another folder');
  assert.ok(fs.existsSync(path.join(N.home, '.state', 'move-kept', confirm.json.kept)), 'the answer names the folder used');
  assert.equal(fs.readFileSync(path.join(first, 'settings', 'config.json'), 'utf8'), 'the first move kept this\n');
});
