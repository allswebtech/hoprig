// PROVIDERS-21 and 26: a provider that goes through the gateway Hoprig sets up is not "Available" when that gateway
// cannot answer it: its copy was removed (install), or it runs with no account turned on (account). A stopped gateway
// with accounts says nothing more: the provider's first session starts it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-gwneeds');
test.after(() => box.cleanup());

const { writeProfile } = await import('../../src/profiles.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

let st = { installed: true, running: true };
let on = 0;
let asked = 0;
const gw = {
  id: 'trouteai', title: 'TRouteAI', words: {}, gateway: { port: () => 8999 },
  status: async () => ({ ...st }),
  profile: () => ({ name: 'api', label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999' } }),
};
const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, {
  gateways: [gw],
  gatewayAccounts: async () => {
    asked += 1;
    if (on === null) throw new Error('no answer');
    return on;
  },
});
const list = async () => (await feature.routes.find(([m, re]) => m === 'GET' && re.test('/api/accounts'))[2]({}, ['/api/accounts'])).accounts;
writeProfile('api', { label: 'API via TRouteAI', prerun: 'node hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999', ANTHROPIC_AUTH_TOKEN: 'made-up-0123456789' } });
writeProfile('claude-api', { label: 'Claude API', env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com', ANTHROPIC_API_KEY: 'made-up-0123456789' } });

test('PROVIDERS-21: it runs with no account turned on: the provider needs an account', async () => {
  st = { installed: true, running: true };
  on = 0;
  const rows = await list();
  assert.equal(rows.find((a) => a.name === 'api').gatewayNeeds, 'account');
  assert.equal(rows.find((a) => a.name === 'claude-api').gatewayNeeds, undefined, 'a provider of its own address is not asked about');
});

test('PROVIDERS-21: with an account turned on, nothing more is said', async () => {
  on = 1;
  assert.equal((await list()).find((a) => a.name === 'api').gatewayNeeds, undefined);
});

test('PROVIDERS-21: stopped, it is not asked; what was read while it ran still holds', async () => {
  on = 0;
  await list();
  st = { installed: true, running: false };
  const before = asked;
  assert.equal((await list()).find((a) => a.name === 'api').gatewayNeeds, 'account');
  assert.equal(asked, before, 'a stopped gateway is not asked');
});

test('PROVIDERS-21: an answer that does not come says nothing (no guess)', async () => {
  st = { installed: true, running: true };
  on = null;
  assert.equal((await list()).find((a) => a.name === 'api').gatewayNeeds, undefined);
});

test('PROVIDERS-26: its copy was removed: the provider says the gateway is not installed', async () => {
  st = { installed: false, running: false };
  assert.equal((await list()).find((a) => a.name === 'api').gatewayNeeds, 'install');
});
