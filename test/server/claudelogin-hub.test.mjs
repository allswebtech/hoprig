// Sign in here from the main computer's page: the hub's own token (the gate lets it reach start, code and cancel only) is
// accepted by those three routes, and a plain token or Tia is not; the other claude-login routes stay the owner's.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('claudelogin-hub');
test.after(() => box.cleanup());
const { claudeLoginFeature } = await import('../../src/server/claudelogin.mjs');

const make = (who) => {
  const f = claudeLoginFeature({ authed: () => who === 'page', caller: () => who, readJson: async () => ({}), config: () => ({}), poke() {} }, { status: async () => ({ loggedIn: false }) });
  const route = (method, p) => f.routes.find(([m, re]) => m === method && re.test(p));
  return { f, call: (method, p) => route(method, p)[2]({ headers: {} }, [], new URLSearchParams()) };
};

test('the computer caller (the hub token past the gate) may cancel, and only the three routes', async () => {
  const c = make('computer');
  assert.deepEqual(await c.call('POST', '/api/accounts/claude-login/cancel'), { ok: true });
  for (const [m, p] of [['POST', '/api/accounts/claude-login/logout'], ['GET', '/api/accounts/claude-login/account'], ['GET', '/api/accounts/claude-login']]) {
    await assert.rejects(c.call(m, p), (e) => e.status === 403, p);
  }
  c.f.close();
});

test('Tia (self) and an unknown caller are refused on all of them', async () => {
  for (const who of ['self', 'nobody']) {
    const c = make(who);
    await assert.rejects(c.call('POST', '/api/accounts/claude-login/cancel'), (e) => e.status === 403, who);
    c.f.close();
  }
  const page = make('page');
  assert.deepEqual(await page.call('POST', '/api/accounts/claude-login/cancel'), { ok: true });
  page.f.close();
});
