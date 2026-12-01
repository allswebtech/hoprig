// Tickets and preview cookies (src/preview/gate.mjs): one use, 60 seconds, bound to a preview and its host; only hashes kept.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Gate, sha256 } from '../../src/preview/gate.mjs';

const host = 'shop-box-preview.example.com';
const clock = () => {
  const c = { t: 1_000_000, now: () => c.t };
  return c;
};

test('a ticket opens once', () => {
  const g = new Gate();
  const t = g.ticket('p1', host);
  assert.equal(g.redeem(t, host), 'p1');
  assert.equal(g.redeem(t, host), null, 'the second use is refused');
});

test('a ticket ends after 60 seconds', () => {
  const c = clock();
  const g = new Gate({ now: c.now });
  const t = g.ticket('p1', host);
  c.t += 60_001;
  assert.equal(g.redeem(t, host), null);
  const ok = g.ticket('p1', host);
  c.t += 59_000;
  assert.equal(g.redeem(ok, host), 'p1');
});

test('a ticket is for its own host: another host refuses it and burns it', () => {
  const g = new Gate();
  const t = g.ticket('p1', host);
  assert.equal(g.redeem(t, 'other-box-preview.example.com'), null);
  assert.equal(g.redeem(t, host), null, 'a try on the wrong host used it up');
});

test('a made-up ticket and a cookie used as a ticket open nothing', () => {
  const g = new Gate();
  g.ticket('p1', host);
  assert.equal(g.redeem('nope', host), null);
  assert.equal(g.redeem('', host), null);
  assert.equal(g.redeem(undefined, host), null);
  const c = g.cookie('p1', host);
  assert.equal(g.redeem(c, host), null);
  const t = g.ticket('p1', host);
  assert.equal(g.valid(t, host), null, 'a ticket is not a cookie');
});

test('a cookie holds for its preview and host for 12 hours', () => {
  const c = clock();
  const g = new Gate({ now: c.now });
  const k = g.cookie('p1', host);
  assert.equal(g.valid(k, host), 'p1');
  assert.equal(g.valid(k, 'other-box-preview.example.com'), null);
  c.t += 12 * 3600_000 - 1000;
  assert.equal(g.valid(k, host), 'p1');
  c.t += 2000;
  assert.equal(g.valid(k, host), null);
});

test('ending a preview ends its tickets and cookies, and no other preview', () => {
  const g = new Gate();
  const a = g.cookie('p1', host);
  const t = g.ticket('p1', host);
  const b = g.cookie('p2', 'blog-box-preview.example.com');
  g.end('p1');
  assert.equal(g.valid(a, host), null);
  assert.equal(g.redeem(t, host), null);
  assert.equal(g.valid(b, 'blog-box-preview.example.com'), 'p2');
});

test('only hashes are kept, and the tokens are long and random', () => {
  const g = new Gate();
  const a = g.cookie('p1', host);
  const b = g.cookie('p1', host);
  const t = g.ticket('p1', host);
  assert.notEqual(a, b);
  assert.ok(a.length >= 43 && t.length >= 43);
  const kept = JSON.stringify([...g.cookies.keys(), ...g.tickets.keys()]);
  for (const s of [a, b, t]) assert.equal(kept.includes(s), false, 'the token itself is not kept');
  assert.ok(g.cookies.has(sha256(a)));
  assert.equal(g.size(), 3);
});

test('the store is bounded: a flood of tickets does not grow it without end', () => {
  const g = new Gate({ max: 50 });
  for (let i = 0; i < 500; i++) g.ticket('p1', host);
  assert.ok(g.size() <= 50);
});
