// A shared gateway's __status?ready=1 says the gateway's own ready state, and the doctor of a computer that uses it
// reads that answer (src/setup/remoteready.mjs): ✓ only when it is ready, its reason when it is not, "not checked"
// while it does not run there or its ready route says nothing readable. A plain __status stays as it was.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeAddon, fakeGateway, stream } from './fakegateway.mjs';

const box = sandbox('gateway-status-ready');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { forgetReady, remoteReady, readyRows } = await import('../../src/setup/remoteready.mjs');

let answer = { status: 200, body: { ready: true, reason: 'ok', usableAccounts: 3 } };
const gw = await fakeGateway({ pauseMs: 0, ready: () => answer });
test.after(() => gw.close());

saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
writeProfile('api', { label: 'API via TRouteAI', env: { ANTHROPIC_BASE_URL: `http://localhost:${gw.port}`, ANTHROPIC_AUTH_TOKEN: 'gateway-own-key-0123456789abcdef' } });
const backend = { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} };
let running = true;
const addon = { ...fakeAddon(gw.port), answering: async () => ({ up: running, mine: running }) };
const app = createServer({ backend, watch: false, dashboardFile: false, gateway: { addons: [addon] }, accounts: { gateways: [] } });
const { port } = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
test.after(() => app.close());

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const call = async (p, body) => (await fetch(base + p, { method: 'POST', headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
const get = async (p, key) => JSON.parse((await stream(`${base}${p}`, { method: 'GET', headers: { authorization: `Bearer ${key}` } })).text);

await call('/api/gateways/trouteai/share', { on: true });
const { key } = await call('/api/gateways/trouteai/keys', { name: 'laptop' });
// The provider another computer writes for this gateway at its address (gateway/index.mjs add).
const user = { name: 'gw-here', env: { ANTHROPIC_BASE_URL: `${base}/gateway/trouteai`, ANTHROPIC_AUTH_TOKEN: key } };
const look = async () => {
  forgetReady();
  return (await remoteReady({ profiles: [user] }))[0];
};

test('__status?ready=1 says the ready route; a plain __status has no ready field', async () => {
  assert.equal('ready' in (await get('/gateway/trouteai/__status', key)), false);
  assert.deepEqual((await get('/gateway/trouteai/__status?ready=1', key)).ready, { ready: true, reason: 'ok' });
  answer = { status: 503, body: { ready: false, reason: 'database', usableAccounts: 0 } };
  assert.deepEqual((await get('/gateway/trouteai/__status?ready=1', key)).ready, { ready: false, reason: 'database' });
  answer = null; // its page answers instead (a version without the route)
  assert.equal((await get('/gateway/trouteai/__status?ready=1', key)).ready, null);
  running = false;
  const off = await get('/gateway/trouteai/__status?ready=1', key);
  assert.equal(off.running, false);
  assert.equal(off.ready, null);
  running = true;
});

test('the doctor of a computer that uses it: ready, not ready with its reason, not checked; never the key or address', async () => {
  answer = { status: 200, body: { ready: true, reason: 'ok', usableAccounts: 3 } };
  assert.equal((await look()).state, 'ready');
  answer = { status: 503, body: { ready: false, reason: 'no-accounts', usableAccounts: 0 } };
  const bad = await look();
  assert.deepEqual([bad.state, bad.reason], ['not-ready', 'no-accounts']);
  const [row] = readyRows([bad], 'TRouteAI');
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /not ready on 127\.0\.0\.1: it has no account/);
  assert.equal(JSON.stringify(row).includes(key), false, 'no key in the line');
  assert.equal(JSON.stringify(row).includes(String(port)), false, 'no address in the line');
  answer = null;
  assert.equal((await look()).state, 'unread');
  running = false;
  assert.equal((await look()).state, 'stopped');
  running = true;
  // A key this gateway does not know: its own refusal, in its words.
  forgetReady();
  const wrong = (await remoteReady({ profiles: [{ ...user, env: { ...user.env, ANTHROPIC_AUTH_TOKEN: `hop_gw_${'x'.repeat(43)}` } }] }))[0];
  assert.equal(wrong.state, 'refused');
  assert.match(wrong.text, /not valid/);
});
