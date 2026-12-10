// The owner's choices of the week's table (src/work/use.mjs choose) are written as a whole new file renamed over the
// old one (replacefile.mjs), never rewritten in place: a reader meanwhile sees the old file or the new one, and a file
// left readable by others by an older version is the owner's only afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-use-whole-'));
process.env.HOPRIG_STATE_DIR = state;
test.after(() => fs.rmSync(state, { recursive: true, force: true }));
const U = await import('../../src/work/use.mjs');

test('a choice replaces the file whole', () => {
  const file = path.join(state, U.CHOICES_FILE);
  fs.writeFileSync(file, '{"use":{},"keep":{}}\n', { mode: 0o644 });
  fs.chmodSync(file, 0o644);
  const before = fs.statSync(file);
  // A second name of the old file: a write in place would show the new text there too.
  const old = path.join(state, 'old-choices.json');
  fs.linkSync(file, old);
  U.choose(U.KIND_IDS[0], 'keep', Date.parse('2026-12-10T12:00:00.000Z'));
  assert.equal(fs.readFileSync(old, 'utf8'), '{"use":{},"keep":{}}\n', 'the old file was not written in place');
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(c.keep[U.KIND_IDS[0]], 'the choice is in the new file');
  assert.deepEqual(fs.readdirSync(state).filter((f) => f.endsWith('.tmp')), [], 'no temporary file is left');
  if (process.platform !== 'win32') {
    assert.notEqual(fs.statSync(file).ino, before.ino);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});
