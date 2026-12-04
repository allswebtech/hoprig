// TIAACTS-17: the start card of a chat asks "Start a session in the App …?", and its button, once the chat is there,
// names it the same way: "Open the session in the App", not the bare "Open the session" of a terminal (web/tiacards.js).
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.location ||= { hash: '#/tia', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
await import('../chat/fakedom.mjs');
globalThis.window ||= {};
window.addEventListener ||= () => {};
const { fromStore } = await import('../../web/tiacards.js');

const now = Date.parse('2026-12-04T10:00:00Z');
const card = (id, href) => ({ kind: 'status', id: 'v_000000000001', at: now, subject: { type: 'session', computer: 'this', id }, title: 'app', state: 'starting', since: now, step: { label: 'Open the session', href } });
const at = (c, s) => fromStore(c, [{ machine: null, status: 'online', sessions: [{ statusAt: now, ...s }] }]);

test('TIAACTS-17: a chat\'s button says "Open the session in the App", as its card names it', () => {
  const chat = at(card('chat:e670', '#/chat/e670'), { name: 'chat:e670', kind: 'chat', status: 'waiting' });
  assert.equal(chat.step.label, 'Open the session in the App');
  assert.equal(chat.step.href, '#/chat/e670');
  assert.equal(at(card('chat:e670', '#/chat/e670'), { name: 'chat:e670', kind: 'chat', status: 'attention' }).step.label, 'Answer it');
});

test('TIAACTS-17: a terminal\'s button keeps "Open the session"', () => {
  assert.equal(at(card('shop', '#/s/shop'), { name: 'shop', status: 'working' }).step.label, 'Open the session');
});
