// The Social accounts page in the page tests' stand-in DOM: the accounts with their settings, one button per network,
// and a connect form that sends what the route takes (the money cap in cents).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../../chat/fakedom.mjs';
import { checkShape } from '../../../src/desk/shape.mjs';
import { RECORDS, ROUTES } from '../../../src/desk/features/social.list.mjs';

delete globalThis.WebSocket;
globalThis.matchMedia = () => ({ matches: false });
const sent = [];
const accounts = [
  { number: 'n_tele0001', kind: 'telegram', label: '@shop_bot', state: 'open', channel: '@news' },
  { number: 'n_xxxx0001', kind: 'twitter', label: '@shop', state: 'token', capCents: 500, spentMills: 45 },
];
globalThis.fetch = async (url, init = {}) => {
  if (init.body) sent.push({ url, body: JSON.parse(init.body) });
  const out = url === '/api/social/accounts' ? { accounts } : { number: 'n_new00001' };
  return { status: 200, ok: true, json: async () => out };
};

const D = await import('../../../web/desk/desk.js');
const page = await import('../../../web/desk/m/social.js');
page.setup();

const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    n.children.forEach((c) => all(c, out));
  }
  return out;
};
const words = (n) => texts(n).join(' ');

test('the accounts, their settings, and a connect that the route takes', async () => {
  checkShape({ accounts: ['SocialAccount'] }, { accounts }, 'answer', RECORDS);
  D.S.root = document.createElement('div');
  D.S.panes = { listPane: document.createElement('div'), pagePane: document.createElement('div') };
  await page.paint(D.S.panes.pagePane);
  const shown = words(D.S.panes.pagePane);
  for (const w of ['@shop_bot', 'Connected', 'Sign in again', 'Spent this month: $0.045. 0 switches X off.']) assert.ok(shown.includes(w), w);
  const button = (root, name) => all(root).find((e) => e.tag === 'button' && words(e) === name);
  for (const n of Object.values(page.NETWORKS)) assert.ok(button(D.S.panes.pagePane, n.name), n.name);

  button(D.S.panes.pagePane, 'X (paid)').listeners.click({});
  const sheet = D.S.root.children.at(-1);
  const input = (label) => all(sheet).find((e) => e.tag === 'input' && e.attrs['aria-label'] === label);
  input('OAuth 2.0 client ID').value = ' app ';
  input('Most to spend in a month, in US dollars').value = '2.5';
  const form = all(sheet).find((e) => e.tag === 'form');
  await form.listeners.submit({ preventDefault() {} });
  assert.deepEqual(sent.at(-1), { url: '/api/social/connect', body: { kind: 'twitter', capCents: 250, clientId: 'app' } });
  checkShape(ROUTES.find((r) => r.name === 'social-connect').body, sent.at(-1).body, 'body', RECORDS);
});
