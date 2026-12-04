// PROVIDERS-1 (the part left for the gateway pages): on Providers, TRouteAI on this computer has its own row under
// Gateway, so the card "Gateways on your computers" does not show it a second time. It keeps another computer's
// TRouteAI and a gateway the owner defined here, and with nothing else to show it says where TRouteAI is.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', hostname: '127.0.0.1', origin: 'http://127.0.0.1', replace() {} };
globalThis.history ||= { replaceState() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

let all = null;
globalThis.fetch = async (u) => (String(u) === '/api/gateways/all'
  ? { ok: true, status: 200, json: async () => structuredClone(all) }
  : { ok: false, status: 404, json: async () => ({}) });
const { gatewaysPanel } = await import('../../web/gateways.js');

const tr = (more = {}) => ({ id: 'trouteai', title: 'TRouteAI', installed: true, running: false, version: '1.1.2', ready: true, shared: false, ...more });
async function card(computers) {
  all = { computers };
  const el = gatewaysPanel({ useLocal() {}, changed() {}, ownRow: 'trouteai' });
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 2));
  return texts(el).join(' ');
}
const count = (t, s) => t.split(s).length - 1;

test('PROVIDERS-1: this computer\'s TRouteAI is not shown a second time in the card; the card says where it is', async () => {
  const t = await card([{ machine: null, label: 'test-pc', state: 'online', gateways: [tr({ usedAs: { name: 'api', label: 'API via TRouteAI' } })] }]);
  assert.equal(count(t, 'TRouteAI '), 1, `once, in the sentence that says where it is: ${t}`);
  assert.doesNotMatch(t, /This computer|used here as|No gateway is known on your computers/);
  assert.match(t, /TRouteAI on this computer has its own row, under Gateway\./);
  assert.match(t, /Add a shared gateway/);
});

test('PROVIDERS-1: another computer\'s TRouteAI and a gateway defined here stay in the card', async () => {
  const t = await card([
    { machine: null, label: 'test-pc', state: 'online', gateways: [tr(), { id: 'mine', title: 'My gateway', installed: true, running: true, ready: true }] },
    { machine: 'laptop', label: 'laptop', state: 'online', gateways: [tr({ running: true })] },
  ]);
  assert.match(t, /My gateway\s+This computer/);
  assert.match(t, /TRouteAI\s+laptop/);
  assert.equal(count(t, 'This computer'), 1, 'this computer once: its own gateway, not its TRouteAI');
  assert.doesNotMatch(t, /its own row, under Gateway/);
});
