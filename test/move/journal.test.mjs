// After a good swap the journal of the kept files is gone: a second move confirmed the same day and then cut must not roll
// back the first move's files with it (UNDO-DESIGN.md, notes: one line mend).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-journal');
const { N } = W;
test.after(() => W.cleanup());

test('a good swap leaves no journal in its kept folder', async () => {
  const { confirm } = await fullMove(W);
  N.use();
  const kept = path.join(N.home, '.state', 'move-kept', confirm.json.kept);
  assert.ok(fs.existsSync(kept), 'the kept folder stays (the way back by hand)');
  assert.equal(fs.existsSync(path.join(kept, 'journal.jsonl')), false, 'the journal of a finished swap is gone');
});
