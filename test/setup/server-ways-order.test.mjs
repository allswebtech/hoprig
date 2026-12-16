// From the new-person walk of 16 Dec 2026 (lane newuser, LEFT 8): on a server, set-up, doctor and the page listed
// "add this server to your main dashboard" first, which a new person does not have yet. The ways that work alone come
// first; the main dashboard is named for whoever has one; the ssh forward stays last, its command on a line of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { serverWays } from '../../src/setup/server.mjs';

test('server ways: the ways that work alone first, the main dashboard after them, the forward last', () => {
  const w = serverWays(7433);
  assert.equal(w.length, 4);
  assert.match(w[0], /^the public link: hoprig public on/);
  assert.match(w[1], /^Tailscale:/);
  assert.match(w[2], /your own computer too/, 'said for whoever has Hoprig on another computer');
  assert.match(w[2], /Computers → Add a computer → "I can reach it by SSH"/);
  assert.match(w[3], /^one ssh forward .*:$/, 'the forward stays last, so its command follows it');
});

test('server ways: set-up started from the main dashboard leaves out only the main dashboard way', () => {
  const src = fs.readFileSync(new URL('../../src/setup/setup.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /serverWays\(port\)\.slice\(/, 'no way is left out by its place in the list');
});
