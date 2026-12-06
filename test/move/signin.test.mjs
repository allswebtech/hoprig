// The sign-in switch: off, the login file stays; on, it moves and alpha's copy is deleted WITHOUT the maker's sign-out.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { LOGIN, fullMove, moveWorld } from './world.mjs';
import { allText } from './helpers.mjs';

const W = await moveWorld('hmove-signin');
const { A, N } = W;
test.after(() => W.cleanup());

test('with the switch on the login file moves, alpha\'s copy is deleted, and the coding tool is never called to sign out', async () => {
  // a coding tool that records any call of it: a sign-out would be one
  const bin = path.join(A.home, 'fake-claude.sh');
  const marker = path.join(A.home, 'claude-was-called');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$@" >> ${marker}\n`, { mode: 0o755 });
  A.use();
  const { saveConfig } = await import('../../src/config.mjs');
  saveConfig({ claudeBin: bin });
  await fullMove(W, { signIn: true });
  assert.equal(fs.readFileSync(path.join(N.claude, '.credentials.json'), 'utf8'), `{"token":"${LOGIN}"}\n`);
  assert.equal(fs.existsSync(path.join(A.claude, '.credentials.json')), false, 'alpha signs out of its own copy');
  assert.equal(fs.existsSync(marker), false, 'the coding tool was never run: no sign-out reached the maker');
  assert.equal(allText(path.join(A.home, '.state', 'move-backup')).includes(LOGIN), false, 'sealed in the backup');
});

test('undo with the backup brings the login file back too', async () => {
  const r = await W.page(A, 'POST', '/api/move/undo', { restore: true, typed: 'gamma' });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(A.claude, '.credentials.json'), 'utf8'), `{"token":"${LOGIN}"}\n`);
});
