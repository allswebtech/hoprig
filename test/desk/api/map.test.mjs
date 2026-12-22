// Meta's webhook payloads into Desk's transport events (src/desk/api/map.mjs): every message kind of the contract, the four
// statuses, reactions, a username user without a phone, a payload of another number, and the duplicate keys.
// Pure: the payloads are recorded shapes from Meta's documented examples (fixtures/meta.mjs), all values made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const M = await import('../../../src/desk/api/map.mjs');
const { checkEvent } = await import('../../../src/desk/transport.mjs');
const F = await import('./fixtures/meta.mjs');

const NUMBER = 'n_api_test1';
const map = (payload) => M.eventsOf(payload, { number: NUMBER, phoneNumberId: F.PHONE_NUMBER_ID });
const one = (payload) => {
  const r = map(payload);
  assert.equal(r.events.length, 1, JSON.stringify(r));
  checkEvent(r.events[0]);
  return r.events[0];
};

test('map: a text message is a direct chat keyed on the business-scoped user id, with the phone when Meta sends it', () => {
  const who = F.customer(1);
  const ev = one(F.inbound('text', { who, id: 'wamid.T1', at: 1766307600, context: 'wamid.EARLIER' }));
  assert.equal(ev.type, 'message');
  assert.equal(ev.number, NUMBER);
  assert.deepEqual(ev.chat, { thread: who.userId, kind: 'direct', peer: { externalId: who.userId, phone: who.phone, name: who.name }, title: null });
  assert.equal(ev.message.externalId, 'wamid.T1');
  assert.equal(ev.message.direction, 'in');
  assert.equal(ev.message.at, 1766307600 * 1000);
  assert.equal(ev.message.kind, 'text');
  assert.equal(ev.message.body, 'Does it come in another color?');
  assert.equal(ev.message.replyTo, 'wamid.EARLIER');
  assert.deepEqual(ev.message.from, ev.chat.peer);
});

test('map: a username user has no phone and is still one chat by his user id', () => {
  const who = F.customer(2, { username: true });
  const ev = one(F.inbound('text', { who }));
  assert.equal(ev.chat.thread, who.userId);
  assert.equal(ev.chat.peer.phone, null);
  assert.equal(ev.chat.peer.name, who.name);
});

test('map: picture, document, audio, video and sticker carry their media by Meta id, never fetched here', () => {
  const cases = {
    image: { kind: 'image', body: 'This one', type: 'image/jpeg', name: null },
    document: { kind: 'document', body: 'Price list', type: 'application/pdf', name: 'prices.pdf' },
    audio: { kind: 'audio', body: null, type: 'audio/ogg; codecs=opus', name: null },
    video: { kind: 'video', body: null, type: 'video/mp4', name: null },
    sticker: { kind: 'sticker', body: null, type: 'image/webp', name: null },
  };
  for (const [part, want] of Object.entries(cases)) {
    const ev = one(F.inbound(part));
    assert.equal(ev.message.kind, want.kind, part);
    assert.equal(ev.message.body, want.body, part);
    assert.equal(ev.message.media.type, want.type, part);
    assert.equal(ev.message.media.name, want.name, part);
    assert.match(ev.message.media.ref, /^\d+$/, part);
    assert.equal(ev.message.media.sha256, F.PARTS[part]()[part].sha256, part);
  }
});

test('map: a location, a contact card and a reaction carry their facts in extra and a short text in body', () => {
  const loc = one(F.inbound('location'));
  assert.equal(loc.message.kind, 'location');
  assert.deepEqual(loc.message.extra, { lat: 28.6139, lng: 77.209 });
  assert.equal(loc.message.body, 'Test Shop, Test Road 1');

  const card = one(F.inbound('contacts'));
  assert.equal(card.message.kind, 'contact');
  assert.equal(card.message.body, 'Test Friend');
  assert.match(card.message.extra.vcard, /^BEGIN:VCARD\r\nVERSION:3\.0\r\nFN:Test Friend\r\n.*TEL;type=MOBILE;waid=919990000099:\+91 99900 00099\r\nEND:VCARD$/s);

  const r = one(F.inbound('reaction', {}));
  assert.equal(r.message.kind, 'reaction');
  assert.deepEqual(r.message.extra, { to: F.PARTS.reaction().reaction.message_id, emoji: '\u{1F44D}' });
  assert.equal(r.message.body, '\u{1F44D}');
});

test('map: a template button, an interactive reply and an unsupported message are kept, not dropped', () => {
  const b = one(F.inbound('button'));
  assert.equal(b.message.kind, 'text');
  assert.equal(b.message.body, 'Yes please');
  const i = one(F.inbound('interactive'));
  assert.equal(i.message.kind, 'text');
  assert.equal(i.message.body, 'Option one');
  const u = one(F.inbound('unsupported'));
  assert.equal(u.message.kind, 'other');
  assert.equal(u.message.body, null);
});

test('map: the four statuses, keyed on the recipient user id; a failed one says Meta error', () => {
  for (const s of ['sent', 'delivered', 'read', 'failed']) {
    const ev = one(F.status('wamid.OUT1', s));
    assert.equal(ev.type, 'status');
    assert.equal(ev.thread, F.customer(1).userId);
    assert.equal(ev.externalId, 'wamid.OUT1');
    assert.equal(ev.status, s);
    assert.equal(ev.error, s === 'failed' ? '131047 Re-engagement message' : null);
  }
  // a status of a kind Desk does not keep (Meta has more) is left out
  const p = F.status('wamid.OUT1', 'delivered');
  p.entry[0].changes[0].value.statuses[0].status = 'deleted';
  assert.equal(map(p).events.length, 0);
});

test('map: changes of another number, another field or a broken item are left out, the rest goes on', () => {
  assert.equal(map(F.inbound('text', { numberId: F.OTHER_NUMBER_ID })).events.length, 0);
  assert.equal(map(F.envelope({ event: 'APPROVED' }, { field: 'message_template_status_update' })).events.length, 0);
  assert.equal(map(F.envelope({ event: 'APPROVED' }, { field: 'message_template_status_update' })).templatesChanged, true);
  const two = F.inbound('text');
  const good = F.inbound('text').entry[0].changes[0].value.messages[0];
  two.entry[0].changes[0].value.messages.push({ ...good, id: 'has a space', from_user_id: undefined, from: undefined });
  two.entry[0].changes[0].value.messages.push(good);
  const r = map(two);
  assert.equal(r.events.length, 2);
  assert.equal(r.dropped, 1);
  for (const bad of [null, 'x', 1, [], {}, { entry: 'x' }, { entry: [{ changes: 'x' }] }, { entry: [{ changes: [{ field: 'messages', value: null }] }] }]) {
    assert.deepEqual(map(bad).events, [], JSON.stringify(bad));
  }
});

test('map: each event names its duplicate key (a message by its id, a status by its id and mark)', () => {
  const r = map(F.inbound('text', { id: 'wamid.D1' }));
  assert.deepEqual(r.keys, ['m:wamid.D1']);
  assert.deepEqual(map(F.status('wamid.D1', 'read')).keys, ['s:wamid.D1:read']);
});

test('map: a name longer than the contract allows is cut, a phone that is not digits is left out', () => {
  const who = { ...F.customer(3), name: 'N'.repeat(500), phone: '+91 999' };
  const ev = one(F.inbound('text', { who }));
  assert.equal(ev.chat.peer.name.length, 200);
  assert.equal(ev.chat.peer.phone, null);
});
