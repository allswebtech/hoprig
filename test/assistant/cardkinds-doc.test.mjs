// What a card is, for the phone app: src/assistant/cardkinds.json is made from the checks of cardkinds.mjs
// (tools/cardkinds-json.mjs) and must be the same as the code; it names every kind and the fields of each, and the
// confirm card's fields are those the dashboard lists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { CardStore } from '../../src/assistant/cards.mjs';
import { DYNAMIC, KINDS, SHAPES, cardKindsDoc, makeCard } from '../../src/assistant/cardkinds.mjs';
import { FILE, text } from '../../tools/cardkinds-json.mjs';

test('cardkinds.json is what the code makes (run node tools/cardkinds-json.mjs after a change of the kinds)', () => {
  assert.equal(fs.readFileSync(FILE, 'utf8'), text());
});

test('it names every kind, the ones that follow their subject, and each field with its type and size', () => {
  const doc = cardKindsDoc();
  assert.deepEqual(doc.kinds, [...KINDS]);
  assert.deepEqual(doc.dynamic, [...DYNAMIC]);
  assert.deepEqual(Object.keys(doc.shapes).sort(), Object.keys(SHAPES).sort());
  assert.deepEqual(doc.shapes.choice.options, { type: 'list', of: { type: 'text', max: 60 }, min: 2, max: 4 });
  assert.deepEqual(doc.shapes.choice.free, { type: 'boolean' });
  assert.deepEqual(doc.shapes.open, { label: { type: 'text', max: 80 }, href: { type: 'link' } });
  assert.deepEqual(doc.shapes.status.note, { type: 'text', max: 200, optional: true });
  assert.equal(doc.shapes.form.fields.of.fields.type.type, 'oneOf');
  assert.ok(doc.shapes.form.fields.of.fields.type.values.includes('password'));
  assert.deepEqual(doc.states.session, ['starting', 'working', 'waiting', 'asks', 'limit', 'ended', 'shell', 'online', 'offline', 'unknown', 'gone']);
  // The description follows the checks: what it calls optional, a card may leave out; what it does not, it may not.
  assert.ok(makeCard('status', { subject: { type: 'session', computer: 'this', id: 'shop' }, title: 'shop', state: 'working', step: { label: 'Open', href: '#/s/shop' } }), 'note and since left out');
  assert.equal(makeCard('open', { label: 'Open' }), null, 'href left out');
  assert.equal(JSON.stringify(doc).includes('Tia'), false, 'it holds no words: the app says each kind in its own');
});

test('the confirm card fields are those the dashboard lists', () => {
  const store = new CardStore();
  const card = store.stage({ tool: 'stop_session', input: { session: 'shop' }, lines: ['Stop the session shop'], before: {} });
  const doc = cardKindsDoc();
  for (const [k, d] of Object.entries(doc.confirm)) if (!d.optional) assert.ok(Object.hasOwn(card, k), k);
  assert.match(card.id, /^c_[0-9a-f]{12}$/);
  assert.equal(card.id.length, doc.confirm.id.max);
  assert.ok(doc.states.confirm.includes(card.status));
});
