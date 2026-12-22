// One socket per number (src/desk/qr/lock.mjs): a live holder keeps the lock, a stale or dead one is taken over, a
// holder that was taken over knows it, and release leaves another's lock alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { takeLock, alive, STALE_MS } from '../../../src/desk/qr/lock.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-qrlock-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const file = () => path.join(tmp, `n${(n += 1)}`, 'lock');

test('the first taker holds it; a second one with a live holder is refused', () => {
  const f = file();
  const a = takeLock(f, { pid: 1001, isAlive: () => true });
  assert.equal(a.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).pid, 1001);
  const b = takeLock(f, { pid: 1002, isAlive: () => true });
  assert.deepEqual(b, { ok: false, pid: 1001 });
  a.release();
  assert.equal(fs.existsSync(f), false);
  assert.equal(takeLock(f, { pid: 1002, isAlive: () => true }).ok, true);
});

test('a stale heartbeat or a dead holder is taken over; the old holder sees it at its next beat', () => {
  const f = file();
  let t = 1_000_000;
  const a = takeLock(f, { pid: 1001, now: () => t, isAlive: () => true });
  t += STALE_MS + 1;
  const b = takeLock(f, { pid: 1002, now: () => t, isAlive: () => true });
  assert.equal(b.ok, true, 'stale');
  assert.equal(a.beat(), false, 'the old holder lost it');
  assert.equal(a.held, false);
  a.release();
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).pid, 1002, 'its release left the new lock alone');
  const c = takeLock(f, { pid: 1003, now: () => t, isAlive: (pid) => pid !== 1002 });
  assert.equal(c.ok, true, 'a dead holder');
  assert.equal(c.beat(), true);
});

test('a broken lock file is stale; the holder writes the file 600; alive() of this process and of none', () => {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, 'not json');
  const a = takeLock(f, { pid: 1001 });
  assert.equal(a.ok, true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(alive(process.pid), true);
  assert.equal(alive(0), false);
  assert.equal(alive(-5), false);
});

test('a second holder in this same process is refused; after release it may take it', () => {
  const f = file();
  const a = takeLock(f);
  assert.equal(a.ok, true);
  assert.deepEqual(takeLock(f), { ok: false, pid: process.pid });
  a.release();
  const b = takeLock(f);
  assert.equal(b.ok, true);
  b.release();
});

test('a stale lock is removed only under the take-over file; one left by a taker that stopped is cleared', () => {
  const f = file();
  let t = 1_000_000;
  takeLock(f, { pid: 1001, now: () => t, isAlive: () => true });
  t += STALE_MS + 1;
  fs.writeFileSync(`${f}.take`, '{}'); // another taker is at it now
  assert.equal(takeLock(f, { pid: 1002, now: () => t, isAlive: () => true }).ok, false, 'it waits for that taker');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).pid, 1001, 'the stale lock is still there');
  const old = Date.now() / 1000 - 60;
  fs.utimesSync(`${f}.take`, old, old); // that taker stopped long ago
  assert.equal(takeLock(f, { pid: 1002, now: () => t, isAlive: () => true }).ok, true);
  assert.equal(fs.existsSync(`${f}.take`), false);
});
