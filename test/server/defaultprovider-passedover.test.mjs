// LBL-54: New session says why it does not start on the provider a person would expect (the first of the order),
// when that one cannot work now: chooseDefault's reason (src/defaultprovider.mjs chooseDefaultWhy), sent by the state
// beside `recommended`, and one line in the popup (web/newsession-popup.js passedOverLine). Nothing when it works.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';
import '../chat/fakedom.mjs';

const box = sandbox('passedover');
test.after(() => box.cleanup());
globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = globalThis.location || { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false, addEventListener() {} }));
const D = await import('../../src/defaultprovider.mjs');
const { saveConfig } = await import('../../src/config.mjs');
const { writeProfile } = await import('../../src/profiles.mjs');
const { markLimited, setAutoSwitch } = await import('../../src/autoswitch.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { passedOverLine } = await import('../../web/newsession-popup.js');

const P = (name, o = {}) => ({ name, kind: 'subscription', paid: false, limited: null, ...o });

test('LBL-54: chooseDefault says which expected provider it passed over, and why', () => {
  const auto = { enabled: false, order: ['gw', 'sub'] };
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw', { kind: 'gateway', gatewayNeeds: 'account' }), P('sub')], auto }), { name: 'sub', passedOver: [{ name: 'gw', why: 'account' }] });
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw', { limited: { until: 1 } }), P('sub')], auto }).passedOver, [{ name: 'gw', why: 'limit' }]);
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw', { signedIn: false }), P('sub')], auto }).passedOver, [{ name: 'gw', why: 'signin' }]);
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw'), P('sub')], auto }), { name: 'gw', passedOver: [] }, 'it works: nothing passed over');
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw', { kind: 'api', paid: true }), P('sub')], auto }).passedOver, [], 'a key left for money is no fault');
  assert.deepEqual(D.chooseDefaultWhy({ profiles: [P('gw', { limited: { until: 1 } })], auto: { enabled: true } }).passedOver, [], 'Auto mode chooses');
  assert.equal(D.chooseDefault({ profiles: [P('gw', { signedIn: false }), P('sub')], auto }), 'sub', 'the name alone, as before');
});

test('LBL-54: the state sends passedOver beside recommended, only when there is one', async (t) => {
  saveConfig({ launcher: ['launcher'], server: { roots: [box.root], passwordHash: await hashPassword('right-password') } });
  writeProfile('plana', { label: 'Plan A' });
  writeProfile('planb', { label: 'Plan B' });
  setAutoSwitch({ enabled: false, order: ['plana', 'planb'] });
  const app = createServer({ backend: { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} }, watch: false, dashboardFile: false });
  const { port } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: 'right-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const state = async () => (await fetch(`${base}/api/state`, { headers: { Origin: base, Cookie: cookie } })).json();
  let st = await state();
  assert.equal(st.recommended, 'plana');
  assert.equal(st.passedOver, undefined);
  markLimited('plana', { until: Date.now() + 3600_000, reason: 'rate_limit', text: 'limit' });
  st = await state();
  assert.equal(st.recommended, 'planb');
  assert.deepEqual(st.passedOver, [{ name: 'plana', why: 'limit' }]);
});

test('LBL-54: the popup line names both providers by their labels, and is absent with nothing passed over', () => {
  const profiles = [{ name: 'gw', label: 'Team gateway' }, { name: 'sub', label: 'Plan B' }];
  assert.equal(passedOverLine({ recommended: 'sub', profiles, passedOver: [{ name: 'gw', why: 'account' }] }), 'Starts on Plan B: Team gateway needs an account in its gateway.');
  assert.equal(passedOverLine({ recommended: 'sub', profiles, passedOver: [{ name: 'gw', why: 'limit' }] }), 'Starts on Plan B: Team gateway is at its usage limit.');
  assert.equal(passedOverLine({ recommended: 'sub', profiles }), null);
  assert.equal(passedOverLine({ recommended: 'sub', profiles, passedOver: [{ name: 'gw', why: 'other' }] }), null);
  assert.equal(passedOverLine(null), null);
});
