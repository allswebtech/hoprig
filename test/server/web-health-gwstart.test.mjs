// CHK-P5: Health → Gateways → Start goes at once, as Start on the gateway's own page does (web/gatewayacts.js startIt)
// and as docs/PROVIDERS.md says: no question first, the busy line while it starts, and still the computer's name sent
// as confirm.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.close = function close() {
  this.open = false;
  if (this.listeners.close) this.listeners.close({ target: this });
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/computer/health', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', replace() {} };

const gw = { id: 'trouteai', title: 'TRouteAI', installed: true, running: false, port: 20128, service: { kind: null, made: false }, marksFirst: false };
let started = null; // the start's answer waits until the test lets it go
const calls = [];
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).split('?')[0];
  calls.push({ method: o.method || 'GET', p, body: o.body ? JSON.parse(o.body) : undefined });
  let a = { __status: 404, error: 'not here' };
  if (p === '/api/health') a = { computer: 'test-pc', service: { status: 'info', detail: 'plain serve' }, versions: { hoprig: '0.4.11' }, checks: [] };
  else if (p === '/api/gatewayhost') a = { computer: 'test-pc', gateways: [gw], signedIn: [], linger: 'on' };
  else if (p === '/api/gatewayhost/trouteai/start') {
    await new Promise((r) => (started = r));
    a = { lines: ['Started TRouteAI'] };
  }
  const { __status, ...rest } = a;
  return { ok: !__status, status: __status || 200, json: async () => rest };
};

const { healthSection } = await import('../../web/health.js');
const all = (n) => (n instanceof FakeElement ? [n, ...n.children.flatMap(all)] : []);
const text = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const settle = async (until, n = 200) => {
  for (let i = 0; i < n && !until(); i++) await new Promise((r) => setTimeout(r, 5));
};
const button = (root, label) => all(root).find((e) => e.tag === 'button' && text(e).trim() === label) || null;
const press = (el) => el.listeners.click({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} });

test('CHK-P5: Start of a gateway on Health goes at once, with its busy line, and sends the computer as confirm', async () => {
  const el = healthSection({ label: () => 'test-pc' });
  await settle(() => !!button(el, 'Start'));
  press(button(el, 'Start'));
  await settle(() => !!started);
  assert.ok(!document.body.children.some((c) => c.tag === 'dialog' && c.open), 'no question first');
  assert.match(text(el), /Working on it…/, 'the busy line while it starts');
  const sent = calls.find((c) => c.method === 'POST' && c.p === '/api/gatewayhost/trouteai/start');
  assert.deepEqual(sent.body, { confirm: 'test-pc' });
  started();
  await settle(() => /Started TRouteAI\./.test(text(el)));
  assert.match(text(el), /Started TRouteAI\./);
});
