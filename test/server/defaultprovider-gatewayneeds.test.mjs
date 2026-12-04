// Lane r32pd item 3: a provider that goes through the gateway Hoprig sets up while that gateway cannot answer it ("Needs
// an account in TRouteAI", "TRouteAI is not installed": src/server/accounts.mjs gatewayNeeds) is not the provider a new
// session starts on while another one works: its first message would fail. Providers lists it under Cannot be used,
// with that line why. The provider states the dashboard chooses from do not carry the mark, so the accounts list notes
// what it last read (src/defaultprovider.mjs noteGatewayNeeds).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('defprov-gwneeds');
test.after(() => box.cleanup());

const D = await import('../../src/defaultprovider.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

const P = (name, o = {}) => ({ name, kind: 'api', paid: false, limited: null, ...o });

test('r32pd-3: a gateway provider that needs an account is passed over while another one works', () => {
  const profiles = [P('api', { gatewayNeeds: 'account' }), P('other')];
  assert.equal(D.chooseDefault({ profiles, auto: { order: ['api', 'other'] } }), 'other');
  assert.equal(D.chooseDefault({ profiles, auto: { order: ['api'] }, last: 'api' }), 'other', 'also when the folder used it last');
  assert.equal(D.chooseDefault({ profiles: [P('api', { gatewayNeeds: 'install' }), P('other')], auto: {} }), 'other');
  assert.equal(D.chooseDefault({ profiles: [P('api', { gatewayNeeds: 'account' })], auto: {} }), 'api', 'nothing else: it stays the default');
});

test('r32pd-3: Auto mode never moves a new session to such a provider because Auto is slow', () => {
  const profiles = [P('sub', { kind: 'subscription', signedIn: true, speed: { verdict: 'slow', seconds: 30 } }), P('api', { gatewayNeeds: 'account' })];
  assert.equal(D.fasterThanAuto(profiles, { enabled: true, order: ['sub'] }), null);
});

test('r32pd-3: what the accounts list read of the gateway counts for the states that do not carry it', async () => {
  const gw = {
    id: 'trouteai', title: 'TRouteAI', words: {}, gateway: { port: () => 8999 },
    status: async () => ({ installed: true, running: true }),
    profile: () => ({ name: 'api', label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999' } }),
  };
  let on = 0;
  const feature = accountsFeature({ readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) }, { gateways: [gw], gatewayAccounts: async () => on });
  const list = () => feature.routes.find(([m, re]) => m === 'GET' && re.test('/api/accounts'))[2]({}, ['/api/accounts']);
  writeProfile('api', { label: 'API via TRouteAI', prerun: 'node hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999', ANTHROPIC_AUTH_TOKEN: 'made-up-0123456789' } });
  const states = [P('api'), P('other')];
  await list();
  assert.equal(D.chooseDefault({ profiles: states, auto: { order: ['api', 'other'] } }), 'other');
  on = 1;
  await list();
  assert.equal(D.chooseDefault({ profiles: states, auto: { order: ['api', 'other'] } }), 'api', 'an account turned on: it is the default again');
});
