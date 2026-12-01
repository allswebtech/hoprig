// The store of device keys (src/server/devices.mjs): a phone's key is shown once, only its SHA-256 is kept, each phone
// has a name and is listed, renamed and ended one by one, a key of another password tag never works, and a key
// unused for 30 days ends.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('devices-store');
test.after(() => box.cleanup());

const D = await import('../../src/server/devices.mjs');
const file = path.join(box.state, 'devices.json');
const DAY = 24 * 3600 * 1000;
const fresh = (o = {}) => {
  fs.rmSync(file, { force: true });
  return new D.DeviceStore(file, o);
};

test('a key is hpd_ and 43 characters, shown once; the file keeps only its SHA-256', () => {
  const s = fresh();
  const { key, device } = s.create({ name: 'Pixel 8', platform: 'android', tag: 't1' });
  assert.match(key, /^hpd_[A-Za-z0-9_-]{43}$/);
  assert.match(device.id, /^[0-9a-f]{12}$/);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes(key), false, 'the key itself is not stored');
  assert.equal(raw.includes(key.slice(4)), false);
  assert.ok(raw.includes(crypto.createHash('sha256').update(key).digest('hex')));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only this user can read the file');
  assert.equal(JSON.stringify(s.list('t1')).includes('hash'), false, 'the list never shows the hash');
  assert.equal(JSON.stringify(s.list('t1')).includes(key), false);
});

test('find: the right key under the right tag; a near miss, another tag and a wrong shape are nobody', () => {
  const s = fresh();
  const { key, device } = s.create({ name: 'Phone', platform: 'ios', tag: 't1' });
  assert.equal(s.find(key, 't1').id, device.id);
  assert.equal(s.find(key, 't2'), null, 'a new password ends every key');
  assert.equal(s.find(key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A'), 't1'), null);
  assert.equal(s.find('hpd_short', 't1'), null);
  assert.equal(s.find(`hop_${key.slice(4)}`, 't1'), null);
  assert.equal(s.find(null, 't1'), null);
  assert.equal(s.find(undefined, 't1'), null);
});

test('the list: each phone with its name, platform, created and last use; revoke and rename work one by one', () => {
  let now = 1_000_000;
  const s = fresh({ now: () => now });
  const a = s.create({ name: 'iPhone 15', platform: 'ios', tag: 't' });
  now += 1000;
  const b = s.create({ name: 'Pixel 8', platform: 'android', tag: 't' });
  assert.deepEqual(s.list('t').map((d) => d.name).sort(), ['Pixel 8', 'iPhone 15']);
  assert.deepEqual(Object.keys(s.list('t')[0]).sort(), ['created', 'id', 'lastUsed', 'name', 'platform']);
  assert.equal(s.rename(a.device.id, 'Kitchen phone').name, 'Kitchen phone');
  assert.equal(s.find(a.key, 't').name, 'Kitchen phone');
  assert.equal(s.rename('0123456789ab', 'x'), null);
  assert.equal(s.revoke(a.device.id).id, a.device.id);
  assert.equal(s.find(a.key, 't'), null, 'ended at once');
  assert.ok(s.find(b.key, 't'), 'the other phone stays');
  assert.equal(s.revoke(a.device.id), null);
  assert.equal(new D.DeviceStore(file, { now: () => now }).find(b.key, 't').name, 'Pixel 8', 'kept across a restart');
});

test('a key unused for 30 days ends; a use moves the end on; the last use is written at most every few minutes', () => {
  let now = 5_000_000;
  const s = fresh({ now: () => now });
  const { key, device } = s.create({ name: 'Phone', platform: 'ios', tag: 't' });
  now += 29 * DAY;
  assert.ok(s.find(key, 't'), 'day 29');
  now += 29 * DAY;
  assert.ok(s.find(key, 't'), 'used on day 29, so alive on day 58');
  now += 31 * DAY;
  assert.equal(s.find(key, 't'), null, 'unused for 31 days');
  assert.deepEqual(s.list('t'), []);
  // The write: a use inside five minutes of the last write does not write the file again.
  const s2 = fresh({ now: () => now });
  const k = s2.create({ name: 'Phone', platform: 'ios', tag: 't' });
  const before = fs.readFileSync(file, 'utf8');
  now += 60_000;
  s2.find(k.key, 't');
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'not written again within 5 min');
  assert.equal(s2.list('t').find((d) => d.id === k.device.id).lastUsed, now, 'but the list shows it');
  now += 6 * 60_000;
  s2.find(k.key, 't');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).find((d) => d.id === k.device.id).lastUsed, now);
  assert.ok(device.id);
});

test('a new key drops the ended ones (old password, 30 days) from the file', () => {
  let now = 9_000_000;
  const s = fresh({ now: () => now });
  s.create({ name: 'Old password', platform: 'ios', tag: 'old' });
  s.create({ name: 'Unused', platform: 'ios', tag: 'new' });
  now += 40 * DAY;
  const k = s.create({ name: 'Today', platform: 'ios', tag: 'new' });
  const kept = JSON.parse(fs.readFileSync(file, 'utf8')).map((d) => d.name);
  assert.deepEqual(kept, ['Today']);
  assert.ok(s.find(k.key, 'new'));
});

test('a name is made fit: one line, at most 60 characters, never empty, an apostrophe is fine', () => {
  const s = fresh();
  assert.equal(D.deviceName("Alex's iPhone", 'ios'), "Alex's iPhone");
  assert.equal(D.deviceName('  two\n lines\u0000 ', 'ios'), 'two lines');
  assert.equal(D.deviceName('<b>x</b>', 'ios'), 'b x /b');
  assert.equal(D.deviceName('x'.repeat(100), 'ios').length, 60);
  assert.equal(D.deviceName('', 'ios'), 'iPhone');
  assert.equal(D.deviceName(undefined, 'android'), 'Android phone');
  assert.equal(D.deviceName(42, 'other'), 'Phone');
  assert.equal(D.platformOf('IOS'), 'ios');
  assert.equal(D.platformOf('windows 95'), 'other');
  assert.equal(s.create({ name: '', platform: 'android', tag: 't' }).device.name, 'Android phone');
});

test('a broken or hand-made file is ignored, never trusted', () => {
  fs.writeFileSync(file, JSON.stringify([{ id: 'x', hash: 'zz', name: 'n' }, null, 'junk', { id: '0123456789ab', hash: 'f'.repeat(64), name: 5 }]));
  const s = new D.DeviceStore(file);
  assert.deepEqual(s.list(''), []);
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(new D.DeviceStore(file).list(''), []);
});

test('deviceKeyOf reads only a Bearer hpd_ key of the right shape', () => {
  const k = `hpd_${'a'.repeat(43)}`;
  assert.equal(D.deviceKeyOf({ headers: { authorization: `Bearer ${k}` } }), k);
  assert.equal(D.deviceKeyOf({ headers: { authorization: `bearer ${k}` } }), k);
  assert.equal(D.deviceKeyOf({ headers: { authorization: `Bearer hop_${'a'.repeat(43)}` } }), null);
  assert.equal(D.deviceKeyOf({ headers: { authorization: `Bearer ${k}x` } }), null);
  assert.equal(D.deviceKeyOf({ headers: {} }), null);
  assert.equal(D.deviceKeyOf(null), null);
});
