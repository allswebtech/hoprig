// The gateway's last look right before its stop (src/addons/gatewaystage.mjs quiet({ last: true })) counts every
// session here that uses the gateway, by the rule of its other looks (src/addons/gatewayupdate.mjs gatewayQuiet): a
// provider whose address is the gateway's port, one whose PRERUN starts it, Auto with such a provider in its order, and
// a terminal session the dashboard holds no card of. Before, it counted only the gateway's own provider and an Auto
// order that names it, so a turn under another provider that began during the database copy or the drain was cut at
// the stop. The real gateway item and quiet look; real providers and Auto order in a sandbox; stand-ins for the
// gateway, its counts of requests (both say a request ended a moment ago: neither is read then) and the run records.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gwlastlook');
test.after(() => box.cleanup());
const P = await import('../../src/profiles.mjs');
const A = await import('../../src/autoswitch.mjs');
const { gatewayQuiet } = await import('../../src/addons/gatewayupdate.mjs');
const { gatewayItem } = await import('../../src/automation/updateitems.mjs');

const PORT = 20977;
const key = { ANTHROPIC_AUTH_TOKEN: 'test-key' };
P.writeProfile('api-opus', { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`, ...key } });
P.writeProfile('starts-it', { prerun: '/usr/bin/node /x/hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20978', ...key } });
P.writeProfile('other', { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20979', ...key } });
A.setAutoSwitch({ enabled: true, order: ['api-opus'] });

const here = { id: 'trouteai', title: 'TRouteAI', gateway: { port: () => PORT }, answering: async () => ({ up: true, mine: true }) };
const justEnded = { inFlight: 0, idleMs: 0 };
let runs = [];
const item = gatewayItem({
  gatewayupdate: {
    gatewayQuiet: (id, o = {}) => gatewayQuiet(id, { find: () => here, ready: async () => ({ status: 200, body: { ready: true, ...justEnded } }), sessions: async () => runs, relayed: () => justEnded, ...o }),
    updateGateway: async () => ({ ok: true }),
  },
  pin: '1.2.0', uses: async () => ({ trouteai: 'here' }), addon: { profile: () => ({ name: 'api' }), status: async () => ({ installed: true, version: '1.1.13' }) },
  newest: async () => ({ version: null }),
});
const card = (profile) => ({ kind: 'chat', status: 'working', name: 'c', profile: { name: profile }, cwd: '/p/z' });
const last = async (cards, records) => {
  runs = records;
  return (await item.quiet(cards, { last: true }))?.why ?? null;
};

test('the last look before the gateway stop counts a working session under any provider that reaches it', async () => {
  const seen = {
    // its address is the gateway's port
    port: await last([card('api-opus')], [{ profile: 'api-opus', status: 'working' }]),
    // its PRERUN starts the gateway; a terminal session the dashboard holds no card of
    prerun: await last([], [{ profile: 'starts-it', status: 'working' }]),
    // Auto, with such a provider in its order and not the gateway's own
    auto: await last([card('auto')], [{ profile: 'auto', status: 'starting' }]),
    // another provider, or a session at rest
    none: await last([card('other')], [{ profile: 'other', status: 'working' }, { profile: 'api-opus', status: 'idle' }]),
  };
  assert.deepEqual(seen, {
    port: '1 session that uses it is working (api-opus)',
    prerun: '1 session that uses it is working (starts-it)',
    auto: '1 session that uses it is working (auto)',
    none: null,
  });
});
