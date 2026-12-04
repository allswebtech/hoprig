// Lane r32pd item 4: GET /api/accounts asks a running gateway how many accounts it holds turned on. A gateway that takes
// the connection and does not answer must not hold every Providers list: the list waits about 300 ms, answers with what
// was known, and the answer that comes later is used by the next list. One question at a time per gateway.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-gwslow');
test.after(() => box.cleanup());

const { writeProfile } = await import('../../src/profiles.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

let asked = 0;
let answer = null; // the call under way: { resolve }
const gw = {
  id: 'trouteai', title: 'TRouteAI', words: {}, gateway: { port: () => 8999 },
  status: async () => ({ installed: true, running: true }),
  profile: () => ({ name: 'api', label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999' } }),
};
const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, {
  gateways: [gw],
  // A stand-in for a gateway that hangs: it answers only when the test says so, or after 3 s (the call's own limit).
  gatewayAccounts: () => {
    asked += 1;
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(0), 3000);
      answer = { resolve: (n) => { clearTimeout(t); resolve(n); } };
    });
  },
});
const list = async () => (await feature.routes.find(([m, re]) => m === 'GET' && re.test('/api/accounts'))[2]({}, ['/api/accounts'])).accounts;
writeProfile('api', { label: 'API via TRouteAI', prerun: 'node hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999', ANTHROPIC_AUTH_TOKEN: 'made-up-0123456789' } });

test('r32pd-4: a gateway that does not answer holds the Providers list about 300 ms, not 3 s', async () => {
  const t0 = Date.now();
  const rows = await list();
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `the list took ${ms} ms`);
  assert.ok(ms >= 250, `it waited for a quick answer first (${ms} ms)`);
  assert.equal(rows.find((a) => a.name === 'api').gatewayNeeds, undefined, 'nothing known yet: nothing said');
  assert.equal(asked, 1);
});

test('r32pd-4: a second list while the question is under way asks nothing more, and the late answer is used by the next list', async () => {
  await list();
  assert.equal(asked, 1, 'one question at a time');
  answer.resolve(0);
  await new Promise((r) => setTimeout(r, 10));
  const t0 = Date.now();
  const rows = await list(); // asks again (the gateway runs), and answers with the late answer while this one waits
  assert.equal(rows.find((a) => a.name === 'api').gatewayNeeds, 'account', 'the late answer: no account turned on');
  assert.ok(Date.now() - t0 < 1000);
  answer.resolve(2);
  await new Promise((r) => setTimeout(r, 10));
  answer.resolve(2);
});

test('r32pd-4: an answer that comes at once is used by the same list', async () => {
  const quick = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, { gateways: [gw], gatewayAccounts: async () => 0 });
  const rows = (await quick.routes.find(([m, re]) => m === 'GET' && re.test('/api/accounts'))[2]({}, ['/api/accounts'])).accounts;
  assert.equal(rows.find((a) => a.name === 'api').gatewayNeeds, 'account');
});
