// The list of gateways of this computer (GET /api/gatewayhost) tells TRouteAI truly: a copy that runs but does not work
// carries `works: false`, the one line why and the press that mends it; one that does not start because a part of its
// install is missing says so too; a healthy one, and a stopped one with no sign of damage, carry nothing. The key that
// asks for the model list is the one of Hoprig's own provider for that port, a subscription never. Stand-ins only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gatewayhost-works');
test.after(() => box.cleanup());
const { gatewayHostFeature } = await import('../../src/addons/gatewayhost.mjs');
const { servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');

class HttpError extends Error {}
let running = true;
let answer = { works: true };
const asked = [];
const addon = {
  id: 'trouteai', title: 'TRouteAI', command: () => ['/opt/trouteai/bin/trouteai.mjs', '--port', '8731'], gateway: { port: () => 8731 },
  status: async () => ({ installed: true, running, version: '1.0.13' }),
  works: async (o) => (asked.push(o), answer),
};
const env = { PATH: '/usr/bin:/bin', XDG_CONFIG_HOME: `${box.home}/.config` }; // seal: only servicePlan's input, written into a unit's text
const run = async () => ({ ok: true, stdout: '', stderr: '' });
const feature = gatewayHostFeature({ HttpError, readJson: async (req) => req.body, caller: () => 'page' }, { run, addons: () => [addon], computer: () => 'box2', plan: (a) => servicePlan(a, { platform: 'linux', env, home: box.home }) });
const row = async () => {
  const [, , fn] = feature.routes.find(([m, re]) => m === 'GET' && re.test('/api/gatewayhost'));
  return (await fn({ body: {}, caller: 'page' }, [])).gateways[0];
};

test('a copy that runs but does not work says so, why, and which press mends it', async () => {
  running = true;
  answer = { works: false, why: 'TRouteAI runs, but its pages do not answer (HTTP 500).', mend: 'restart' };
  const r = await row();
  assert.equal(r.running, true);
  assert.deepEqual([r.works, r.worksWhy, r.mend], [false, answer.why, 'restart']);
});

test('a healthy copy carries no extra field', async () => {
  running = true;
  answer = { works: true };
  const r = await row();
  assert.equal(r.works, undefined);
  assert.equal(r.worksWhy, undefined);
});

test('a stopped copy whose log says a package is missing says so, with Update; a stopped one without that says nothing more', async () => {
  running = false;
  answer = { works: false, why: 'A part of TRouteAI\'s install is missing, so it does not start. Update puts it back (version 1.0.13).', mend: 'update', missing: true };
  const r = await row();
  assert.deepEqual([r.running, r.works, r.mend, r.worksWhy], [false, false, 'update', answer.why]);
  answer = { works: false, why: 'TRouteAI does not answer on port 8731.', mend: 'restart' };
  const quiet = await row();
  assert.equal(quiet.works, undefined, 'stopped is only "Not running"');
});

test('the model list is asked with the key of Hoprig\'s own provider for that port', async () => {
  running = true;
  answer = { works: true };
  writeProfile('api', { label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8731', ANTHROPIC_AUTH_TOKEN: 'made-up-key-1' } });
  asked.length = 0;
  await row();
  assert.deepEqual(asked.at(-1), { auth: { authorization: 'Bearer made-up-key-1' } });
});
