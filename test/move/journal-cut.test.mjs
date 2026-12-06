// A kill after the swap but before the move state is cleared (between the journal and the end of the confirm): the state
// still says confirming. The heal at the next start must put the new computer back as it was before the move, so the old
// hub that restores itself is the only hub. The journal must therefore stay until the move state is gone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fullMove, moveWorld } from './world.mjs';

const W = await moveWorld('hmove-journal-cut');
const { N } = W;
test.after(() => W.cleanup());
const S = await import('../../src/move/stage.mjs');
const { setSwapping } = await import('../../src/move/kept.mjs');

test('a cut after the swap and before the state is cleared heals to the new computer as it was', async () => {
  let atBecome = null;
  let journalAtBecome = null;
  W.featureOpts = {
    followWire: true,
    handOverTo: async () => {},
    followDeps: {
      prepare: async () => ({ to: { label: 'gamma', id: W.N.id, url: 'https://gamma.example.test' }, epoch: 1, grants: {} }),
      abort: async () => {},
      become: async () => {
        atBecome = S.readState();
        const j = path.join(atBecome.kept, 'journal.jsonl');
        journalAtBecome = fs.existsSync(j) ? fs.readFileSync(j) : null;
      },
    },
  };
  W.rebuild();
  const profile = path.join(N.home, '.profiles', 'shop-api.env');
  assert.equal(fs.existsSync(profile), false, 'gamma has no provider of alpha before');
  await fullMove(W);
  assert.ok(fs.existsSync(profile), 'the swap brought it');
  assert.equal(atBecome && atBecome.status, 'confirming');
  assert.ok(journalAtBecome, 'the journal is still there when the state is not cleared yet');
  // the kill: the state file and the journal are as they were at that moment, no confirm of this process owns them
  N.use();
  S.writeState(atBecome);
  fs.writeFileSync(path.join(atBecome.kept, 'journal.jsonl'), journalAtBecome);
  setSwapping(false);
  await W.page(N, 'GET', '/api/move/state');
  assert.equal(fs.existsSync(profile), false, 'healed: alpha s provider is gone, gamma is as it was');
});
