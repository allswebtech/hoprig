// CHK-M1: `hoprig passwd --generate FILE` (also through `hoprig public on --new-password FILE`) and a typed new password
// left the set-up's dashboard-password.txt as it was: the login page points there, and it held a password that no
// longer worked. A new password written anywhere else removes that old file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('passwd-oldfile');
test.after(() => box.cleanup());

const cli = await import('../../src/server/cli.mjs');
const old = path.join(box.config, 'dashboard-password.txt');
const quiet = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

test('CHK-M1: a new password written to another file removes the old dashboard-password.txt', async () => {
  assert.equal(await quiet(() => cli.main('passwd', ['--generate', old])), 0);
  assert.ok(fs.existsSync(old), 'written where the set-up writes it');
  // The same file again: it holds the new password, and stays.
  assert.equal(await quiet(() => cli.main('passwd', ['--generate', old])), 0);
  assert.ok(fs.existsSync(old));
  const other = path.join(box.home, 'my-password.txt');
  assert.equal(await quiet(() => cli.main('passwd', ['--generate', other])), 0);
  assert.equal(fs.existsSync(old), false, 'the old file with a password that no longer works is gone');
  assert.ok(fs.readFileSync(other, 'utf8').trim().length >= 32);
});
