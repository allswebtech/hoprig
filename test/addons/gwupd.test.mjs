// Lane gwupd (a user's report: the gateway showed an old version as the newest, and Update seemed to do nothing). The
// server side: the list of gateways names the version this Hoprig sets up (the pin) and the newest one npm has, an
// add-on job says which press it is and ends in one sentence, and a failed update says why in plain words. Stand-ins
// only: no registry, no npm, no gateway is reached.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('gwupd');
test.after(() => box.cleanup());
const { gatewayHostFeature } = await import('../../src/addons/gatewayhost.mjs');
const { servicePlan } = await import('../../src/addons/gatewayservice.mjs');
const { addonsFeature } = await import('../../src/addons/feature.mjs');
const { updateWhy } = await import('../../src/addons/localgateway.mjs');

class HttpError extends Error {}
const env = { PATH: '/usr/bin:/bin', XDG_CONFIG_HOME: `${box.home}/.config` }; // seal: only servicePlan's input, written into a unit's text
const shipped = { id: 'trouteai', title: 'TRouteAI', pin: '1.1.5', npmName: 'trouteai', command: () => ['/opt/x', '--port', '8741'], gateway: { port: () => 8741 }, status: async () => ({ installed: true, running: false, version: '1.1.2', newer: true, copy: 'own' }) };
const defined = { id: 'relay', title: 'Relay', defined: true, command: () => ['/opt/relay'], gateway: { port: () => 8742 }, status: async () => ({ installed: true, running: false, version: '2.0.0' }) };
const asked = [];
const host = (registry) => gatewayHostFeature({ HttpError, readJson: async (req) => req.body, caller: () => 'page' }, { run: async () => ({ ok: true, stdout: '', stderr: '' }), addons: () => [shipped, defined], computer: () => 'box2', plan: (a) => servicePlan(a, { platform: 'linux', env, home: box.home }), registry });
const list = async (f) => {
  const [, , fn] = f.routes.find(([m, re]) => m === 'GET' && re.test('/api/gatewayhost'));
  return (await fn({ body: {}, caller: 'page' }, [])).gateways;
};

test('gwupd-2: the list names the version this Hoprig sets up and the newest one npm has, for its own gateway only', async () => {
  const [own, mine] = await list(host(async (pkg) => (asked.push(pkg), '1.1.7')));
  assert.deepEqual([own.version, own.pin, own.registry], ['1.1.2', '1.1.5', '1.1.7']);
  assert.deepEqual(asked, ['trouteai'], 'npm is asked for the package of the shipped gateway only');
  assert.equal(mine.pin, undefined, 'a gateway the owner defined has no pin');
  assert.equal(mine.registry, undefined);
});

test('gwupd-2: npm not reached, or slow: the newest is unknown and the list still comes', async () => {
  const [own] = await list(host(async () => null));
  assert.equal(own.pin, '1.1.5');
  assert.equal(own.registry, undefined, 'unknown is left out, never guessed');
  const t0 = Date.now();
  const [slow] = await list(host(() => new Promise(() => {})));
  assert.ok(Date.now() - t0 < 4000, 'a registry that never answers does not hold the list');
  assert.equal(slow.registry, undefined);
});

// An add-on job as Settings → Add-ons and the gateway pages follow it.
const call = (f) => async (method, p) => {
  const u = new URL(p, 'http://x');
  for (const [m, re, fn] of f.routes) {
    const hit = re.exec(u.pathname);
    if (hit && m === method) return fn(Readable.from([]), hit, u.searchParams);
  }
  throw new Error(`no route ${method} ${p}`);
};
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test('gwupd-3: a job says which press it is (a reload finds it) and ends in its own sentence', async () => {
  let release;
  const addon = { id: 'gw', title: 'Gateway', status: async () => ({}), update: async ({ onLine }) => { onLine('Stopping Gateway…'); await new Promise((r) => (release = r)); return { ok: true, version: '1.1.5', said: 'Gateway 1.1.5 runs.' }; } };
  const c = call(addonsFeature({ readJson: async (req) => { for await (const _ of req) { /* drain */ } return {}; } }, { addons: [addon] }));
  await c('POST', '/api/addons/gw/update');
  await settle();
  let job = await c('GET', '/api/addons/gw/job?from=0');
  assert.deepEqual([job.running, job.action, job.lines], [true, 'update', ['Stopping Gateway…']]);
  assert.equal((await c('GET', '/api/addons')).addons[0].job.action, 'update', 'the list says it too');
  release();
  await settle();
  job = await c('GET', '/api/addons/gw/job?from=1');
  assert.deepEqual([job.running, job.result.ok, job.result.said], [false, true, 'Gateway 1.1.5 runs.']);
});

test('gwupd-1b: a failed update says why in a plain sentence with what to do', () => {
  const net = updateWhy('npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/trouteai failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org', 'TRouteAI', '1.1.5');
  assert.equal(net, 'This computer could not reach npm to download TRouteAI 1.1.5 (ENOTFOUND). Check its internet connection or proxy, then press Update again.');
  assert.match(updateWhy('npm error code ENOSPC\nnpm error syscall write', 'TRouteAI', '1.1.5'), /^The disk is full, so TRouteAI 1\.1\.5 could not be installed\. Free some space, then press Update again\.$/);
  assert.match(updateWhy('npm error code EACCES\nnpm error syscall mkdir', 'TRouteAI', '1.1.5'), /^npm was not allowed to write into Hoprig's tools folder \(EACCES\)\./);
  assert.equal(updateWhy('npm error code ETARGET\nnpm error notarget No matching version found for trouteai@1.1.5.', 'TRouteAI', '1.1.5'), 'npm has no TRouteAI 1.1.5. Press Update again later; if it repeats, update Hoprig.');
  assert.equal(updateWhy('npm error something else', 'TRouteAI', '1.1.5'), 'npm error something else');
  assert.equal(updateWhy('', 'TRouteAI', '1.1.5'), 'npm did not finish');
});
