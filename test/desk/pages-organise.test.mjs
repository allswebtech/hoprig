// The Inbox tools' page module (web/desk/m/organise.js) in the page tests' stand-in DOM: the ready times, the Send that
// waits for Undo, and the keys that must stay quiet while a person types or a sheet is open.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../chat/fakedom.mjs';

const D = await import('../../web/desk/desk.js');
const M = await import('../../web/desk/m/organise.js');

test('the ready times: three hours on, tomorrow at nine, Monday at nine when that is not tomorrow', () => {
  const friday = new Date(2026, 11, 18, 22, 15).getTime();
  assert.deepEqual(M.laterChoices(friday).map(([word, ms]) => [word, new Date(ms).getDay(), new Date(ms).getHours()]), [
    [M.TEXT.inHours, 6, 1], [M.TEXT.tomorrow, 6, 9], [M.TEXT.monday, 1, 9],
  ]);
  const sunday = new Date(2026, 11, 20, 8, 0).getTime();
  assert.deepEqual(M.laterChoices(sunday).map(([word]) => word), [M.TEXT.inHours, M.TEXT.tomorrow]);
  const monday = new Date(2026, 11, 21, 8, 0).getTime();
  assert.equal(new Date(M.laterChoices(monday)[2][1]).getDate(), 28);
});

test('the page\'s Send and a draft of Tia\'s both wait for Undo: organise takes them over', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push([url, init.body ? JSON.parse(init.body) : null]);
    return { ok: true, status: 200, json: async () => (url.startsWith('/api/chats/') && init.method === 'GET' ? {} : { outbox: 'o_queued0001', at: 1 }) };
  };
  D.S.chatId = 'h_chat0001';
  D.S.chat = { id: 'h_chat0001', card: { id: 'k_card0001', body: 'Hello' }, extra: {} };
  D.S.editCard = null;
  D.S.composer = { form: {}, text: { value: 'half typed' } };
  D.S.root = { dataset: { screen: 'inbox' }, querySelector: () => null, append() {} };
  D.S.panes = { listPane: { querySelectorAll: () => [] } };
  D.S.chatId = null; // the chat is not painted again after the send
  assert.equal(await M.takeSend({ text: 'Hello', card: { id: 'k_card0001', body: 'Hello' }, edited: false }), true);
  const [url, body] = sent.find(([u]) => u === '/api/cards/k_card0001/send');
  assert.deepEqual([url, body.hold, body.text], ['/api/cards/k_card0001/send', true, undefined]);
  assert.equal(D.S.composer.text.value, 'half typed', 'a draft sent as it is leaves the box alone');
});

test('the keys do nothing while a person types, with a modifier, or when nobody is signed in', () => {
  const press = (over) => {
    let taken = false;
    M.onKey({ key: '?', target: { tagName: 'BODY' }, preventDefault: () => (taken = true), ...over });
    return taken;
  };
  D.S.me = null;
  D.S.root = { dataset: { screen: 'inbox' }, querySelector: () => null, append() {} };
  assert.equal(press({}), false);
  D.S.me = { id: 'owner', role: 'owner' };
  assert.equal(press({ target: { tagName: 'TEXTAREA' } }), false);
  assert.equal(press({ ctrlKey: true }), false);
  D.S.root.querySelector = () => ({});
  assert.equal(press({}), false, 'a sheet has the keys');
  D.S.root.querySelector = () => null;
  D.S.root.dataset.screen = 'settings';
  assert.equal(press({}), false);
  D.S.root.dataset.screen = 'inbox';
  assert.equal(press({ key: 'e' }), false, 'no chat is open');
  assert.equal(press({}), true);
  D.closeSheet();
});
