// The @ picker (src/chat/files.mjs searchFiles) names a file of a git folder as it is called: a name with a letter
// outside ASCII is the name itself, never git's quoted form ("caf\303\251.md"), which names no file.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { searchFiles } from '../../src/chat/files.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atnames-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a file with an accented name is offered by its own name in a git folder', async () => {
  execFileSync('git', ['init', '-q', dir]);
  fs.writeFileSync(path.join(dir, 'café.md'), 'notes');
  fs.writeFileSync(path.join(dir, 'plain.md'), 'notes');
  const all = await searchFiles(dir, '');
  assert.ok(all.includes('plain.md'), `git listed the folder: ${all}`);
  assert.ok(all.includes('café.md'), `the accented name as it is: ${all}`);
  assert.ok(!all.some((f) => f.includes('\\')), `no quoted name: ${all}`);
});
