// `hoprig passwd --generate FILE` over a file that already exists and others may read. Before, the file was made
// owner-only and the new password written into it: a process that had opened it while others could still read it went
// on reading through that descriptor, and read the new password too. Now the password goes into a new owner-only file
// beside it, renamed over it: that descriptor keeps the old file. A link (a credentials link) is written through.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('passwd-mode');
test.after(() => box.cleanup());

const cli = await import('../../src/server/cli.mjs');

const generate = async (file) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await cli.main('passwd', ['--generate', file]);
  } finally {
    console.log = log;
  }
};
const readFd = (fd) => {
  const buf = Buffer.alloc(256);
  return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
};
const leftovers = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));

test('a descriptor opened while the file was readable by others never reads the new password', { skip: process.platform === 'win32' && 'Windows keeps no mode bits' }, async () => {
  const dir = path.join(box.home, 'shared');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'shared-password.txt');
  fs.writeFileSync(file, 'old\n');
  fs.chmodSync(file, 0o644);
  const held = fs.openSync(file, 'r'); // another local user's reader, opened while the file was 0644
  try {
    assert.equal(await generate(file), 0);
    assert.equal(readFd(held), 'old\n', 'the open descriptor still reads the old file only');
  } finally {
    fs.closeSync(held);
  }
  assert.ok(fs.readFileSync(file, 'utf8').trim().length >= 32, 'the new password is in it');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(leftovers(dir), [], 'no temporary file is left beside it');
});

test('an existing file is replaced whole, on every system', async () => {
  const dir = path.join(box.home, 'plain');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'pw.txt');
  fs.writeFileSync(file, 'old\n');
  assert.equal(await generate(file), 0);
  const pw = fs.readFileSync(file, 'utf8').trim();
  assert.ok(pw.length >= 32 && pw !== 'old');
  assert.ok(fs.lstatSync(file).isFile());
  assert.deepEqual(leftovers(dir), []);
});

test('a link is written through and stays a link', async (t) => {
  const dir = path.join(box.home, 'linked');
  fs.mkdirSync(dir);
  const real = path.join(dir, 'kept.txt');
  const link = path.join(dir, 'pw-link.txt');
  fs.writeFileSync(real, 'old\n');
  try {
    fs.symlinkSync(real, link, 'file');
  } catch (e) {
    if (process.platform === 'win32' && e.code === 'EPERM') return t.skip('this Windows account may not make links');
    throw e;
  }
  assert.equal(await generate(link), 0);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is still a link');
  assert.ok(fs.readFileSync(real, 'utf8').trim().length >= 32, 'the password is in the file it points to');
  if (process.platform !== 'win32') assert.equal(fs.statSync(real).mode & 0o777, 0o600);
  assert.deepEqual(leftovers(dir), []);
});
