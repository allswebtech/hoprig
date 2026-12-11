// The log of moves to another provider (src/movelog.mjs) and the marker of the one-time bypass step
// (src/bypassgate.mjs firstLook) are made readable by their owner only, like Hoprig's other state files.
// On Windows a file has no such mode bits: only that the files are written is checked there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('privatefiles');
const { noteMove } = await import('../src/movelog.mjs');
const { firstLook } = await import('../src/bypassgate.mjs');
const modeOf = (f) => fs.statSync(f).mode & 0o777;
const posix = process.platform !== 'win32';

test('the move log and the bypass marker are the owner\'s only', () => {
  const was = process.umask(0o022);
  try {
    noteMove({ session: 's1', from: 'a', to: 'b' });
    const moves = path.join(box.state, 'moves.json');
    assert.ok(fs.existsSync(moves));
    const marker = path.join(box.state, 'first-look.json');
    assert.deepEqual(firstLook({ cfg: {}, save: () => {}, marker }), { allow: false, why: [] });
    assert.ok(fs.existsSync(marker));
    if (posix) {
      assert.equal(modeOf(moves), 0o600, 'moves.json');
      assert.equal(modeOf(marker), 0o600, 'the marker');
    }
  } finally {
    process.umask(was);
  }
});

test('a bypass marker an older version left readable by others becomes the owner\'s only at the next start', { skip: !posix && 'no mode bits on Windows' }, () => {
  const marker = path.join(box.state, 'first-look-old.json');
  fs.writeFileSync(marker, `${JSON.stringify({ at: 1, allow: false, why: [] })}\n`, { mode: 0o644 });
  fs.chmodSync(marker, 0o644);
  assert.equal(firstLook({ cfg: {}, save: () => {}, marker }), null, 'the step was done already');
  assert.equal(modeOf(marker), 0o600);
});
