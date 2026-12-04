// LBL-51: "Test" on a provider that goes through a gateway on this computer, while that gateway is stopped. The row
// says the next session starts it; Test did not, and said "Cannot reach 127.0.0.1:<port>". Test now starts it the way a
// session does, and a start that fails says the gateway is stopped, why, and where it is started.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-test-stopped');
test.after(() => box.cleanup());

const { writeProfile } = await import('../../src/profiles.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

let running = false;
let starts = 0;
let startAnswer = { ok: true };
const gw = {
  id: 'trouteai', title: 'TRouteAI', words: {}, gateway: { port: () => 8999 },
  status: async () => ({ installed: true, running }),
  start: async () => {
    starts += 1;
    if (startAnswer.ok) running = true;
    return { ...startAnswer };
  },
  profile: () => ({ name: 'api', label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999' } }),
};
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
const fetchStandIn = async (url) => {
  if (!running) throw refused();
  const ok = /\/v1\/messages$/.test(url);
  return new Response(JSON.stringify(ok ? { id: 'm', content: [] } : { error: { message: 'not here' } }), { status: ok ? 200 : 404, headers: { 'content-type': 'application/json' } });
};
const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, {
  gateways: [gw], fetch: fetchStandIn, gatewayAccounts: async () => 1,
});
const testOf = (name) => feature.routes.find(([m, re]) => m === 'POST' && re.test(`/api/accounts/${name}/test`))[2]({ body: {} }, `/api/accounts/${name}/test`.match(/^\/api\/accounts\/([^/]+)\/test$/));
writeProfile('viagw', { label: 'OpenAI via TRouteAI', prerun: 'node hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999', ANTHROPIC_AUTH_TOKEN: 'made-up-0123456789', ANTHROPIC_MODEL: 'gpt-made-up' } });
writeProfile('own', { label: 'Own address', env: { ANTHROPIC_BASE_URL: 'http://localhost:8998', ANTHROPIC_API_KEY: 'made-up-0123456789', ANTHROPIC_MODEL: 'm' } });

test('LBL-51: Test on a provider whose gateway is stopped starts the gateway first, as a session does', async () => {
  running = false;
  starts = 0;
  startAnswer = { ok: true };
  const r = await testOf('viagw');
  assert.equal(starts, 1, 'the gateway was started');
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.shapes, ['messages']);
});

test('LBL-51: a gateway that runs is not started again', async () => {
  running = true;
  starts = 0;
  assert.equal((await testOf('viagw')).ok, true);
  assert.equal(starts, 0);
});

test('LBL-51: a start that fails says the gateway is stopped, why, and where it starts; never "Cannot reach"', async () => {
  running = false;
  starts = 0;
  startAnswer = { ok: false, error: 'its port 8999 is taken by another program' };
  const r = await testOf('viagw');
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.error, /Cannot reach/);
  assert.equal(r.error, 'TRouteAI is stopped and did not start (its port 8999 is taken by another program). Start it on Providers → TRouteAI, then Test again.');
});

test('LBL-51: a provider of its own address is tested as before (no gateway is started)', async () => {
  running = false;
  starts = 0;
  const r = await testOf('own');
  assert.equal(starts, 0);
  assert.match(r.error, /^Cannot reach localhost:8998/);
});
