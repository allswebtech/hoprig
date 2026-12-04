// CHK-S3 and CHK-S8: a Claude sign-in cancelled from another tab ended the first tab's wait with the wrong reason: a
// code being checked said "no answer within a minute", a start still waiting for its link said "Claude Code showed no
// sign-in link. Use the terminal instead.". A cancel now ends the sign-in with its own cause, and every tab that still
// shows it says it was cancelled.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-signin-cancel');
test.after(() => box.cleanup());

const { accountsFeature, SIGNIN_WORDS } = await import('../../src/server/accounts.mjs');

const URL_LINE = 'https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&state=xyz789abcdef\r\n';
let showLink = true;
// A stand-in for the terminal that runs `claude setup-token`: it shows the link (or not) and never answers a code.
const spawn = () => {
  const on = { data: [], exit: [] };
  const term = {
    onData: (fn) => on.data.push(fn),
    onExit: (fn) => on.exit.push(fn),
    write() {},
    kill() { setTimeout(() => on.exit.forEach((f) => f()), 0); },
  };
  if (showLink) setTimeout(() => on.data.forEach((f) => f(URL_LINE)), 5);
  return term;
};
const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, {
  spawn, times: { link: 3000, token: 3000, ttl: 60_000 },
});
const call = (method, p, body = {}) => feature.routes.find(([m, re]) => m === method && re.test(p))[2]({ body }, p.match(/.*/));
const late = (ms) => new Promise((r) => setTimeout(r, ms));

test('CHK-S3: a cancel while the code is checked ends that wait with the cancel, not a time-out', async () => {
  showLink = true;
  const s = await call('POST', '/api/accounts/subscription/start');
  assert.equal(s.state, 'link');
  const t0 = Date.now();
  const sent = call('POST', '/api/accounts/subscription/code', { code: 'abcDEF123456#stateXYZ', id: s.id }).then(() => null, (e) => e);
  await late(400);
  await call('POST', '/api/accounts/subscription/cancel', {});
  const e = await sent;
  assert.ok(Date.now() - t0 < 2000, 'said at once');
  assert.equal(e.message, SIGNIN_WORDS.cancelled);
  assert.equal(e.details.code, 'signin-cancelled');
  assert.doesNotMatch(e.message, /within a minute|no answer/);
});

test('CHK-S8: a cancel while the start waits for its link says cancelled, not "no sign-in link"', async () => {
  showLink = false;
  const started = call('POST', '/api/accounts/subscription/start').then(() => null, (e) => e);
  await late(100);
  await call('POST', '/api/accounts/subscription/cancel', {});
  const e = await started;
  assert.equal(e.message, SIGNIN_WORDS.cancelled);
  assert.equal(e.details.code, 'signin-cancelled');
  assert.doesNotMatch(e.message, /sign-in link|terminal/);
});

test('CHK-S3 and S8: after a cancel the state is none and names the sign-in that was cancelled, with the sentence', async () => {
  showLink = true;
  const s = await call('POST', '/api/accounts/subscription/start');
  await call('POST', '/api/accounts/subscription/cancel', { id: s.id });
  const st = await call('GET', '/api/accounts/subscription');
  assert.equal(st.state, 'none', 'nothing is open; a new start goes at once');
  assert.deepEqual(st.cancelled, { id: s.id, error: SIGNIN_WORDS.cancelled });
  assert.equal(SIGNIN_WORDS.cancelled, 'This sign-in was cancelled in another tab. Get a new link.');
  showLink = true;
  const again = await call('POST', '/api/accounts/subscription/start');
  assert.equal(again.state, 'link', 'a new sign-in starts as before');
  await call('POST', '/api/accounts/subscription/cancel', { id: again.id });
});
