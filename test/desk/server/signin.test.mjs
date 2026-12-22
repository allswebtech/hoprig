// Desk's sign-in (src/desk/signin.mjs): the owner's ticket of 60 s, a person's one-use link of 10 minutes, the
// devices that stay signed in until 30 days unused or a sign-out, and the slow-down of failed sign-ins per address.
// Only hashes are kept. A made-up clock; no server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd3s-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const S = await import('../../../src/desk/signin.mjs');

let n = 0;
const clock = (t = Date.UTC(2026, 11, 21, 9)) => {
  const c = () => c.t;
  c.t = t;
  return c;
};
const fresh = (now = clock()) => ({ now, s: S.openSignin(path.join(tmp, `si${(n += 1)}.sqlite`), { now }) });

test('tokens are 43 characters of base64url, and only their hashes are kept', () => {
  const { s } = fresh();
  const { ticket } = s.ticket();
  const { token } = s.link('p1');
  for (const t of [ticket, token]) assert.match(t, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(ticket, token);
  const db = new DatabaseSync(s.file);
  const raw = JSON.stringify(db.prepare('SELECT * FROM signin').all());
  db.close();
  assert.ok(!raw.includes(ticket) && !raw.includes(token), 'no token in the file');
  assert.ok(raw.includes(S.tokenHash(ticket)));
  s.close();
});

test('the owner ticket signs the owner in once, within 60 s', () => {
  const { s, now } = fresh();
  const a = s.ticket();
  assert.equal(a.expiresAt, now.t + 60_000);
  const got = s.take(a.ticket, { label: 'Phone' });
  assert.equal(got.person, 'owner');
  assert.match(got.device.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(s.take(a.ticket), null, 'used once');
  const b = s.ticket();
  now.t += 60_001;
  assert.equal(s.take(b.ticket), null, 'too old');
  s.close();
});

test('a link is one use and ends after 10 minutes; a new link ends the older unused one', () => {
  const { s, now } = fresh();
  const one = s.link('p1');
  assert.equal(one.expiresAt, now.t + 10 * 60_000);
  assert.equal(s.take(one.token).person, 'p1');
  assert.equal(s.take(one.token), null, 'used twice is refused');
  const old = s.link('p1');
  now.t += 10 * 60_000 + 1;
  assert.equal(s.take(old.token), null, 'after 10 minutes it is refused');
  const first = s.link('p2');
  const second = s.link('p2');
  assert.equal(s.take(first.token), null, 'the older link ended with the new one');
  assert.equal(s.take(second.token).person, 'p2');
  assert.equal(s.take('x'.repeat(43)), null, 'an unknown token');
  assert.equal(s.take('short'), null);
  assert.equal(s.take(null), null);
  assert.throws(() => s.link('owner'), /owner/, 'the owner signs in by a ticket, never a link');
  s.close();
});

test('a device stays signed in until 30 days unused, a sign-out or the end of its person', () => {
  const { s, now } = fresh();
  const d = s.take(s.link('p1').token, { label: 'Ravi phone' }).device;
  assert.deepEqual(s.device(d.token), { id: d.id, person: 'p1' });
  now.t += 29 * 86_400_000;
  assert.ok(s.device(d.token), 'used within 30 days: still in, and the 30 days start again');
  now.t += 29 * 86_400_000;
  assert.ok(s.device(d.token));
  now.t += 30 * 86_400_000 + 1;
  assert.equal(s.device(d.token), null, '30 days unused');
  const e = s.take(s.link('p1').token).device;
  assert.equal(s.devices('p1').length, 1, 'an ended device is not listed');
  assert.deepEqual(Object.keys(s.devices('p1')[0]).sort(), ['createdAt', 'id', 'label', 'lastUsed', 'person']);
  assert.equal(s.end(e.id), true);
  assert.equal(s.device(e.token), null, 'signed out');
  assert.equal(s.end(e.id), false);
  const f = s.take(s.link('p2').token).device;
  const g = s.take(s.link('p2').token).device;
  assert.equal(s.endPerson('p2'), 2);
  assert.equal(s.device(f.token), null);
  assert.equal(s.device(g.token), null);
  assert.equal(s.device('nothing'), null);
  s.close();
});

test('failed sign-ins are slowed per address, and a good one clears its address', () => {
  const now = clock();
  const slow = S.slowDown({ now });
  for (let i = 0; i < S.FREE_TRIES; i += 1) {
    assert.equal(slow.wait('a'), 0);
    slow.fail('a');
  }
  const w1 = slow.wait('a');
  assert.ok(w1 > 0, 'past the free tries the address waits');
  assert.equal(slow.wait('b'), 0, 'another address does not wait');
  now.t += w1;
  assert.equal(slow.wait('a'), 0);
  slow.fail('a');
  assert.ok(slow.wait('a') >= w1 * 2, 'each more failure doubles the wait');
  for (let i = 0; i < 40; i += 1) slow.fail('a');
  assert.ok(slow.wait('a') <= S.MAX_WAIT_MS, 'the wait has a ceiling');
  slow.ok('a');
  assert.equal(slow.wait('a'), 0);
});

test('the cookie: HttpOnly, Secure, SameSite=Strict, host-only, 30 days; read back only by its own name', () => {
  const c = S.setCookie('t'.repeat(43));
  assert.match(c, /^desk_s=t{43}; /);
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', `Max-Age=${30 * 86400}`]) assert.ok(c.includes(part), part);
  assert.ok(!/Domain=/i.test(c), 'host-only');
  assert.match(S.clearCookie(), /Max-Age=0/);
  assert.equal(S.cookieOf({ headers: { cookie: `a=1; desk_s=${'t'.repeat(43)}; b=2` } }), 't'.repeat(43));
  assert.equal(S.cookieOf({ headers: { cookie: 'xdesk_s=1' } }), null);
  assert.equal(S.cookieOf({ headers: {} }), null);
});
