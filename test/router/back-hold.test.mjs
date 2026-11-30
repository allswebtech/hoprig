// The way back and the wall move hold on to what is known (router/back.mjs): never back onto a first provider with less
// than the reserve left or whose new sign-in was not read yet; a sign-in drops the earlier account's wall; R1 never sends
// a conversation onto a provider left at its wall; the start goes where the move's line says, and past a walled provider
// only while another one is free (never onto one at its limit). Labels Max, Max 2, Max 3.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-back-hold-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
delete process.env.HOPRIG_PROFILES_DIR;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const S = await import('../../src/routerstate.mjs');
const B = await import('../../src/router/back.mjs');
const L = await import('../../src/launch.mjs');
const { reserveFor, replyEnd, FIXED_RESERVE } = await import('../../src/router/rules.mjs');

P.writeProfile('sub', { label: 'Max', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-1' } });
P.writeProfile('sub2', { label: 'Max 2', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-2' } });
P.writeProfile('sub3', { label: 'Max 3', env: { CLAUDE_CODE_OAUTH_TOKEN: 'made-up-subscription-token-3' } });
const SID = '88888888-8888-4888-8888-888888888888';
const used = (name, pct, ms = 2 * 3600_000) => S.saveProfileUsage(name, { at: Date.now(), fiveHour: { pct, resetsAt: Date.now() + ms } });
const ok = async () => ({ loggedIn: true });
const fresh = (order = ['sub', 'sub2']) => {
  for (const f of ['walls.json', 'usage.json', 'limits.json', 'signin-refused.json']) fs.rmSync(path.join(process.env.HOPRIG_STATE_DIR, f), { force: true });
  A.setAutoSwitch({ enabled: true, order, mode: 'order', returnToPreferred: true });
};

test('the way back never goes onto a first provider with less than the reserve left', () => {
  fresh();
  used('sub', 99);
  used('sub2', 20);
  assert.equal(B.autoMove('sub2', 'return'), null, 'Max has 1% left');
  assert.deepEqual({ ...B.returnHold('sub'), until: 0 }, { to: 'sub', left: 1, until: 0, again: false });
  assert.equal(B.terminalStep({ stopAt: 10, sessionId: SID, background: [], bgCommands: 0 }, { limit: 0, stop: 0 }, 'sub2'), null, 'the terminal too');
  used('sub', 40);
  assert.equal(B.autoMove('sub2', 'return'), 'sub', 'room again: back');
});

test('a sign-in: the old wall goes, the new account is read before any way back, then its figures decide', () => {
  fresh();
  used('sub', 100, 5 * 86_400_000);
  S.noteWall('sub', { left: 0, until: Date.now() + 5 * 86_400_000 });
  assert.ok(S.wallsNow().sub);
  S.newSignIn('sub');
  assert.equal(S.wallsNow().sub, undefined, 'the wall was the earlier account\'s');
  assert.equal(B.autoMove('sub2', 'return'), null, 'nothing of the new account is known yet');
  assert.deepEqual(B.returnHold('sub'), { to: 'sub', unread: true });
  used('sub', 99, 4 * 60_000); // the read: the new account has 1% left
  assert.equal(B.autoMove('sub2', 'return'), null);
  assert.equal(B.returnHold('sub').again, true, 'said as signed in again');
  used('sub', 20, 4 * 60_000);
  assert.equal(B.autoMove('sub2', 'return'), 'sub', 'a new account with room: back at once');
  S.newSignIn('sub');
  S.markRead('sub'); // a read that found no figures
  assert.equal(B.autoMove('sub2', 'return'), 'sub', 'what is known decides');
});

test('R1 never sends a conversation onto a provider left at its wall', () => {
  fresh();
  used('sub', 93);
  S.noteWall('sub', { left: 7, until: Date.now() + 3600_000 });
  used('sub2', 96);
  assert.equal(B.replyEndFor('sub2', SID), null, 'Max was left at its wall: no swing back onto it');
  const providers = { a: { name: 'A', windows: { fiveHour: { left: 50 } } }, b: { name: 'B', out: true, windows: { fiveHour: { left: 0 } } } };
  assert.equal(replyEnd({ current: 'b', order: ['b', 'a'], providers }), null, 'a provider out already is a limit move, not a wall move');
});

test('the start goes where the line says: past every wall, and to the move\'s own target', async () => {
  fresh(['sub', 'sub2', 'sub3']);
  used('sub', 93);
  S.noteWall('sub', { left: 7, until: Date.now() + 3600_000 });
  used('sub2', 97);
  used('sub3', 50);
  const end = B.replyEndFor('sub2', SID);
  assert.equal(end.to, 'sub3');
  assert.match(end.why, /^Moved to Max 3 /);
  assert.equal((await L.autoIdentityFor({ loginStatus: ok, avoid: ['sub2'] })).name, 'sub3', 'not the walled Max');
  assert.equal((await L.autoIdentityFor({ loginStatus: ok, prefer: 'sub3' })).name, 'sub3');
});

test('after a wall move the next provider at its limit: the start takes the walled one, never the limited one (no loop)', async () => {
  fresh();
  used('sub', 97);
  S.noteWall('sub', { left: 3, until: Date.now() + 3600_000 });
  A.markLimited('sub2', { until: Date.now() + 3600_000 });
  assert.equal(B.autoMove('sub2', 'limit'), 'sub', '3% left is better than a limit');
  assert.equal((await L.autoIdentityFor({ loginStatus: ok, avoid: ['sub'] })).name, 'sub');
  assert.equal(B.replyEndFor('sub', SID), null, 'and no wall move back onto the limit');
  fresh(['sub', 'sub2', 'sub3']);
  S.noteWall('sub', { left: 3, until: Date.now() + 3600_000 });
  A.markLimited('sub2', { until: Date.now() + 3600_000 });
  assert.equal(B.autoMove('sub2', 'limit'), 'sub3', 'past the wall while another one is free');
});

test('the measured reserve never falls under the fixed one (steady replies measure 0)', () => {
  assert.deepEqual(reserveFor([0, 0, 0, 0]), { pct: FIXED_RESERVE, measured: true });
  const providers = { a: { name: 'A', windows: { fiveHour: { left: 3 } } }, b: { name: 'B', windows: { fiveHour: { left: 80 } } } };
  assert.equal(replyEnd({ current: 'a', order: ['a', 'b'], providers, shares: [0, 0, 0, 0] }).to, 'b');
});
