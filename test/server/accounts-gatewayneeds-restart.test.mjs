// CHK-P4: how many accounts the gateway Hoprig sets up holds turned on was kept in memory only. After a restart of the
// dashboard with that gateway stopped and no account, its provider said "Stopped · the next session starts it" until the
// gateway ran once more. The last count read is kept with the dashboard's state, so the row says the same after a restart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('accounts-gwneeds-restart');
test.after(() => box.cleanup());

const { writeProfile } = await import('../../src/profiles.mjs');
const { accountsFeature } = await import('../../src/server/accounts.mjs');

let st = { installed: true, running: true };
let on = 0;
const gw = {
  id: 'trouteai', title: 'TRouteAI', words: {}, gateway: { port: () => 8999 },
  status: async () => ({ ...st }),
  profile: () => ({ name: 'api', label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999' } }),
};
const ctx = { readJson: async (req) => req.body, state: async () => ({ profiles: [] }), caller: () => null, clientIp: () => '127.0.0.1', config: () => ({}) };
// A new feature is what a restart of the dashboard makes: nothing of the last one's memory.
const dashboard = () => accountsFeature(ctx, { gateways: [gw], gatewayAccounts: async () => { if (on === null) throw new Error('no answer'); return on; } });
const needsOf = async (f) => (await f.routes.find(([m, re]) => m === 'GET' && re.test('/api/accounts'))[2]({}, ['/api/accounts'])).accounts.find((a) => a.name === 'api').gatewayNeeds;
writeProfile('api', { label: 'API via TRouteAI', prerun: 'node hoprig.mjs addons start trouteai', env: { ANTHROPIC_BASE_URL: 'http://localhost:8999', ANTHROPIC_AUTH_TOKEN: 'made-up-0123456789' } });

test('CHK-P4: read with no account while it ran, then a restart with it stopped: it still needs an account', async () => {
  st = { installed: true, running: true };
  on = 0;
  assert.equal(await needsOf(dashboard()), 'account');
  st = { installed: true, running: false };
  assert.equal(await needsOf(dashboard()), 'account', 'the restarted dashboard knows what was read');
});

test('CHK-P4: an account turned on since is kept too: after a restart nothing more is said', async () => {
  st = { installed: true, running: true };
  on = 2;
  assert.equal(await needsOf(dashboard()), undefined);
  st = { installed: true, running: false };
  assert.equal(await needsOf(dashboard()), undefined);
});

test('CHK-P4: an answer that does not come forgets the count on disk too (no guess after a restart)', async () => {
  st = { installed: true, running: true };
  on = 0;
  await needsOf(dashboard());
  on = null;
  await needsOf(dashboard());
  st = { installed: true, running: false };
  assert.equal(await needsOf(dashboard()), undefined);
});

test('CHK-P4: the file holds only the count per gateway, for this user only', async () => {
  st = { installed: true, running: true };
  on = 0;
  await needsOf(dashboard());
  const file = path.join(process.env.HOPRIG_STATE_DIR, 'gateway-accounts.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(j), ['trouteai']);
  assert.deepEqual(Object.keys(j.trouteai).sort(), ['at', 'on']);
  assert.equal(j.trouteai.on, 0);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
});
