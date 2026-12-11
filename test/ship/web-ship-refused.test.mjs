// The Go live page (web/ship.js paintShip) when the server refuses it (403: reached through another computer, or a
// caller that may not ship): the refusal is said with no Try again under it, since pressing it cannot change the answer.
// Any other failure keeps its Try again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

const { paintShip } = await import('../../web/ship.js');
let answer = () => ({ status: 200, body: {} });
globalThis.fetch = async (u) => {
  const { status, body } = answer(String(u).split('?')[0]);
  return { status, ok: status === 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
};
const settle = () => new Promise((res) => setTimeout(res, 20));

async function shown(route) {
  answer = route;
  const slot = document.createElement('div');
  document.body.append(slot);
  paintShip(slot);
  for (let i = 0; i < 50 && !slot.querySelector('.error-box'); i++) await settle();
  const words = texts(slot).join(' ');
  slot.remove();
  return words;
}
const REFUSED = { status: 403, body: { error: 'only this computer\'s own page ships' } };
const BROKEN = { status: 500, body: { error: 'server error' } };

test('a refused list of projects has no Try again; a broken one has', async () => {
  const refused = await shown(() => REFUSED);
  assert.match(refused, /Could not load the projects/);
  assert.doesNotMatch(refused, /Try again/);
  assert.match(await shown(() => BROKEN), /Try again/);
});

test('a refused project has no Try again; a broken one has', async () => {
  const of = (bad) => (p) => (p === '/api/ship' ? { status: 200, body: { projects: ['shop'] } } : bad);
  const refused = await shown(of(REFUSED));
  assert.match(refused, /Could not load shop/);
  assert.doesNotMatch(refused, /Try again/);
  assert.match(await shown(of(BROKEN)), /Try again/);
});
