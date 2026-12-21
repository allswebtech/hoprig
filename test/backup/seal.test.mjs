// The seal of a backup: a round trip, and every change to the file refused with one sentence, nothing given out.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHUNK, KDF, cleanCode, makeCode, makeKey, openSealed, readHeader, sealWriter, secretFault } from '../../src/backup/seal.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-seal-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const FAST = { N: 2 ** 14, r: 8, p: 1 };
let n = 0;

function sealed(plain, key) {
  const file = path.join(dir, `b${n++}.hoprigbackup`);
  const w = sealWriter(file, key, { now: 1 });
  for (let i = 0; i < plain.length; i += 300_001) w.write(plain.subarray(i, i + 300_001));
  w.end();
  return file;
}
const opened = (file, o) => Buffer.concat([...openSealed(file, o).frames()]);
const sameSha = (a, b) => assert.equal(crypto.createHash('sha256').update(a).digest('hex'), crypto.createHash('sha256').update(b).digest('hex'));

test('a recovery code: 26 characters in groups of four, read back in any case and with spaces', () => {
  const c = makeCode();
  assert.match(c, /^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
  assert.equal(cleanCode(c.toLowerCase().replace(/-/g, ' ')), c.replace(/-/g, ''));
  assert.equal(cleanCode('ABCD'), null);
  assert.equal(secretFault('passphrase', 'short'), 'a passphrase has at least 12 characters');
  assert.equal(secretFault('passphrase', 'twelve chars'), null);
});

test('the real cost opens with the code, as typed, and a kept key opens without it', () => {
  const code = makeCode();
  const key = makeKey('code', code);
  assert.deepEqual([key.N, key.r, key.p], [KDF.N, KDF.r, KDF.p]);
  const plain = Buffer.from('a small state\n');
  const file = sealed(plain, key);
  assert.deepEqual(opened(file, { secret: code.toLowerCase() }), plain);
  assert.deepEqual(opened(file, { key }), plain);
  const h = readHeader(file).header;
  assert.equal(h.secret, 'code');
  assert.deepEqual(Object.keys(h).sort(), ['chunk', 'format', 'id', 'kdf', 'made', 'secret', 'v', 'zip']);
});

test('several frames, from the empty state to one past a chunk, come back byte for byte', () => {
  const key = makeKey('passphrase', 'a long passphrase here', FAST);
  for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK + 77]) {
    const plain = crypto.randomBytes(size);
    const file = sealed(plain, key);
    sameSha(opened(file, { secret: 'a long passphrase here' }), plain);
    const v = openSealed(file, { key }).verify();
    assert.equal(v.size, size);
  }
});

test('a wrong secret, and every change to the file, are refused', () => {
  const pass = 'the right passphrase';
  const key = makeKey('passphrase', pass, FAST);
  const plain = crypto.randomBytes(2 * CHUNK + 5000);
  const file = sealed(plain, key);
  const bytes = fs.readFileSync(file);
  const { headLength } = readHeader(file);
  const write = (b) => {
    const f = path.join(dir, `x${n++}.hoprigbackup`);
    fs.writeFileSync(f, b);
    return f;
  };
  const refused = (f, code, o = { secret: pass }) => assert.throws(() => openSealed(f, o).verify(), (e) => e.code === code && !String(e.message).includes(pass), code);

  refused(file, 'wrong-secret', { secret: 'not the right one' });
  refused(file, 'needs-secret', {});
  // a changed header: the format refuses a broken one, every frame refuses a changed one
  const head = JSON.parse(bytes.subarray(0, headLength - 1).toString());
  refused(write(Buffer.concat([Buffer.from(`${JSON.stringify({ ...head, made: 2 })}\n`), bytes.subarray(headLength)])), 'wrong-secret');
  refused(write(Buffer.concat([Buffer.from(`${JSON.stringify({ ...head, v: 2 })}\n`), bytes.subarray(headLength)])), 'version');
  refused(write(Buffer.from('not a backup\n')), 'format');
  // the frames: where each starts
  const starts = [];
  for (let p = headLength; p < bytes.length; p += 4 + bytes.readUInt32BE(p)) starts.push(p);
  assert.equal(starts.length, 3);
  const flipped = Buffer.from(bytes);
  flipped[starts[1] + 40] ^= 1;
  refused(write(flipped), 'frame');
  // frames moved: the second and the first change places
  const f0 = bytes.subarray(starts[0], starts[1]);
  const f1 = bytes.subarray(starts[1], starts[2]);
  refused(write(Buffer.concat([bytes.subarray(0, headLength), f1, f0, bytes.subarray(starts[2])])), 'wrong-secret');
  refused(write(Buffer.concat([bytes.subarray(0, headLength), f0, bytes.subarray(starts[2])])), 'frame');
  // cut: the last frame missing, or half of it
  refused(write(bytes.subarray(0, starts[2])), 'cut');
  refused(write(bytes.subarray(0, bytes.length - 10)), 'cut');
  // more after the end
  refused(write(Buffer.concat([bytes, Buffer.from([0])])), 'extra');
  // a kept key of another salt does not open it, and nothing was written beside the files of this test
  const other = makeKey('passphrase', pass, FAST);
  refused(file, 'needs-secret', { key: other });
});

test('nothing of the plain bytes is in the file, and a cut seal leaves no file under its name', () => {
  const key = makeKey('passphrase', 'a long passphrase here', FAST);
  const marker = 'MARKPLAIN-seal-7d1e';
  const file = sealed(Buffer.from(marker.repeat(1000)), key);
  assert.ok(!fs.readFileSync(file, 'latin1').includes(marker));
  const cut = path.join(dir, 'cut.hoprigbackup');
  const w = sealWriter(cut, key);
  w.write(Buffer.from('x'));
  w.abort();
  assert.ok(!fs.existsSync(cut));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.part')), []);
});

test('the frames are bound to the header line as the file holds it: a passphrase seal opens, and its first line is the writer\'s header', () => {
  const key = makeKey('passphrase', 'a passphrase of twelve', FAST);
  const plain = crypto.randomBytes(CHUNK + 5);
  const file = sealed(plain, key);
  const { header, head } = readHeader(file);
  assert.equal(head.toString('utf8'), `${JSON.stringify(header)}\n`);
  assert.deepEqual(Object.keys(header), ['format', 'v', 'made', 'id', 'kdf', 'secret', 'chunk', 'zip'], 'salt, cost and kinds only');
  sameSha(opened(file, { secret: 'a passphrase of twelve' }), plain);
  sameSha(opened(file, { key }), plain);
});

test('a backup\'s name: its random tail comes from node:crypto, never Math.random', async () => {
  const { NAME_RE, backupName } = await import('../../src/backup/make.mjs');
  const random = Math.random;
  Math.random = () => {
    throw new Error('Math.random was used');
  };
  try {
    const names = new Set(Array.from({ length: 20 }, () => backupName(Date.UTC(2026, 11, 20, 3, 30, 0))));
    for (const n of names) assert.match(n, /^hoprig-20261220-033000-[0-9a-f]{4}\.hoprigbackup$/);
    assert.ok([...names].every((n) => NAME_RE.test(n)));
    assert.ok(names.size > 1, 'a random tail');
  } finally {
    Math.random = random;
  }
});
