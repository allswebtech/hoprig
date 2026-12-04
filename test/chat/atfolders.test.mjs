// The @ menu offers folders as well as files (src/chat/files.mjs searchFiles: a folder ends in "/"), ranked with
// them; a folder picked goes into the message as @path without the slash (web/chat/popovers.js mention).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { searchFiles } from '../../src/chat/files.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atfold-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.mkdirSync(path.join(dir, 'src', 'parts'), { recursive: true });
fs.mkdirSync(path.join(dir, 'my docs'));
fs.writeFileSync(path.join(dir, 'src', 'parts', 'a.txt'), 'a');
fs.writeFileSync(path.join(dir, 'src', 'main.js'), 'x');
fs.writeFileSync(path.join(dir, 'my docs', 'note.md'), 'n');
fs.writeFileSync(path.join(dir, 'README.md'), 'r');

test('CHATREST-1: folders are offered, ending in a slash, first where they match best', async () => {
  assert.deepEqual((await searchFiles(dir, 'src/parts')).slice(0, 2), ['src/parts/', 'src/parts/a.txt']);
  assert.equal((await searchFiles(dir, 'parts/'))[0], 'src/parts/');
  const all = await searchFiles(dir, '');
  for (const f of ['src/', 'my docs/', 'README.md']) assert.ok(all.includes(f), `${f} in ${all}`);
  assert.ok(!all.includes('src/parts/'), 'with nothing typed: the top folders only');
});

test('CHATREST-1: a folder picked goes in as @path without its slash, quoted with a space', async () => {
  globalThis.window = globalThis.window || { addEventListener() {} };
  const { mention } = await import('../../web/chat/popovers.js');
  assert.equal(mention('src/parts/'), '@src/parts ');
  assert.equal(mention('my docs/'), '@"my docs" ');
  assert.equal(mention('src/main.js'), '@src/main.js ');
});
