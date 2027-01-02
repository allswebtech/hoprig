// Desk's assignment (src/desk/assign.mjs) and the closed kinds of what Desk asks the dashboard to say
// (src/desk/tell.mjs): by hand among the people who see the number, by the routing rule (in turn among
// the Available people, or one person per number); a person is told only in a kind of the closed list, with Desk's own link and nothing of a customer, and only when the
// owner approved that class for him. Made-up people and numbers only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskHome, deskStore } from './helpers.mjs';

const H = deskHome('assign');
test.after(() => H.cleanup());
const G = await import('../../../src/desk/assign.mjs');
const T = await import('../../../src/desk/tell.mjs');
const { ownerViewer, memberViewer } = await import('../../../src/desk/store.mjs');

const OWNER = ownerViewer('owner');
const RAVI = memberViewer('p_ravi');
const contactOf = (d, chatId) => d.sys.get('SELECT contact.assignee, contact.holder, contact.hold_until FROM contact JOIN chat ON chat.contact_id = contact.id WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen)', chatId);

test('by hand: a person who sees the chat gives it to a person who sees its number', async () => {
  const d = await deskStore(H.tmp);
  const m = await d.inbound(d.tApi, { text: 'hello' });
  const r = G.assignChat(d.store, RAVI, m.chatId, 'p_sita', { now: d.now() });
  assert.deepEqual(r, { assignee: 'p_sita', tell: 'p_sita' });
  assert.equal(contactOf(d, m.chatId).assignee, 'p_sita');
  assert.deepEqual(G.assignChat(d.store, RAVI, m.chatId, 'p_ravi', { now: d.now() }), { assignee: 'p_ravi', tell: null }, 'nobody is told what he did himself');
  assert.throws(() => G.assignChat(d.store, RAVI, m.chatId, 'p_nobody', { now: d.now() }), /no such person/);
  assert.deepEqual(G.assignChat(d.store, OWNER, m.chatId, null, { now: d.now() }), { assignee: null, tell: null });
  const ev = d.sys.all("SELECT actor FROM event WHERE kind = 'assign' ORDER BY id");
  assert.deepEqual(ev.map((e) => e.actor), ['person:p_ravi', 'person:p_ravi', 'owner']);
});

test('by hand: a member never sees, nor assigns, a number the owner did not share; nobody gets a chat he cannot see', async () => {
  const d = await deskStore(H.tmp, { seenBy: 'owner' });
  const m = await d.inbound(d.tApi, { text: 'hello' });
  assert.throws(() => G.assignChat(d.store, RAVI, m.chatId, 'p_ravi', { now: d.now() }), /no such chat/);
  assert.throws(() => G.assignChat(d.store, OWNER, m.chatId, 'p_ravi', { now: d.now() }), /does not see/);
  assert.equal(G.assignChat(d.store, OWNER, m.chatId, 'owner', { now: d.now() }).assignee, 'owner');
});

test('a group is never assigned', async () => {
  const d = await deskStore(H.tmp);
  const g = await d.inbound(d.tApi, { text: 'hello all', group: true });
  assert.throws(() => G.assignChat(d.store, OWNER, g.chatId, 'p_ravi', { now: d.now() }), /group/);
  assert.equal(G.routeChat(d.store, g.chatId, { now: d.now() }), null);
});

test('routing in turn: among the Available people who see the number, one after the other', async () => {
  const d = await deskStore(H.tmp);
  d.sys.run("INSERT INTO setting (key, value) VALUES ('routing', ?)", JSON.stringify('in-turn'));
  d.sys.run('UPDATE person SET available = 0 WHERE id = ?', 'owner');
  const got = [];
  for (let i = 1; i <= 4; i += 1) {
    const m = await d.inbound(d.tApi, { text: 'hi', person: i });
    got.push(G.routeChat(d.store, m.chatId, { now: d.now() }).assignee);
  }
  assert.deepEqual(got, ['p_ravi', 'p_sita', 'p_ravi', 'p_sita']);
  d.sys.run('UPDATE person SET available = 0 WHERE id = ?', 'p_sita');
  const m5 = await d.inbound(d.tApi, { text: 'hi', person: 5 });
  assert.equal(G.routeChat(d.store, m5.chatId, { now: d.now() }).assignee, 'p_ravi');
  assert.equal(G.routeChat(d.store, m5.chatId, { now: d.now() }), null, 'an assigned chat is not routed again');
});

test('routing per number, and none', async () => {
  const d = await deskStore(H.tmp);
  d.sys.run("INSERT INTO setting (key, value) VALUES ('routing', ?)", JSON.stringify('per-number'));
  d.sys.run('UPDATE number SET route_to = ? WHERE id = ? AND id IN (SELECT id FROM seen)', 'p_sita', d.qr);
  const q = await d.inbound(d.tQr, { text: 'hi' });
  assert.equal(G.routeChat(d.store, q.chatId, { now: d.now() }).assignee, 'p_sita');
  const a = await d.inbound(d.tApi, { text: 'hi' });
  assert.equal(G.routeChat(d.store, a.chatId, { now: d.now() }), null, 'no person for this number');
  d.sys.run("UPDATE setting SET value = ? WHERE key = 'routing'", JSON.stringify('none'));
  const b = await d.inbound(d.tQr, { text: 'hi', person: 2 });
  assert.equal(G.routeChat(d.store, b.chatId, { now: d.now() }), null);
});

test('tell a person: only the closed kinds, only Inbox\'s own link, only when the owner approved the class for him', async () => {
  const d = await deskStore(H.tmp);
  const calls = [];
  const call = async (route, body) => {
    calls.push({ route, body });
    return { state: 'sent' };
  };
  const address = 'https://shop-desk.example.com';
  const link = T.chatLink(address, 'h_chat000001');
  assert.equal(link, 'https://shop-desk.example.com/#chat=h_chat000001');
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'p_ravi', kind: 'chat-given', link, address }), 'sent');
  assert.deepEqual(calls[0], { route: 'POST /api/desk/tell', body: { person: 'p_ravi', kind: 'chat-given', link } });
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'p_ravi', kind: 'your-customer-said', link, address }), 'refused');
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'p_ravi', kind: 'chat-given', link: 'https://elsewhere.example.com/#chat=h_chat000001', address }), 'refused');
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'p_ravi', kind: 'chat-given', link: `${address}/#chat=please send me the price list`, address }), 'refused', 'no customer text in a link');
  d.sys.run('UPDATE person SET tell = 0 WHERE id = ?', 'p_ravi');
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'p_ravi', kind: 'chat-given', link, address }), 'held');
  assert.equal(await T.tellPerson(d.store, { call }, { person: 'owner', kind: 'chat-given', link, address }), 'refused', 'the owner gets a push, never a tell');
  assert.equal(calls.length, 1, 'nothing refused or held reached the dashboard');
  const broken = async () => {
    throw new Error('no answer');
  };
  d.sys.run('UPDATE person SET tell = 1 WHERE id = ?', 'p_ravi');
  assert.equal(await T.tellPerson(d.store, { call: broken }, { person: 'p_ravi', kind: 'chat-given', link, address }), 'failed');
});

test('push to the owner: only the closed kinds, a count and a number\'s label, never a text', async () => {
  const calls = [];
  const call = async (route, body) => {
    calls.push({ route, body });
    return { sent: true };
  };
  assert.equal(await T.pushOwner({ call }, { kind: 'chat-waits', count: 3 }), true);
  assert.deepEqual(calls[0], { route: 'POST /api/desk/push', body: { kind: 'chat-waits', count: 3 } });
  assert.equal(await T.pushOwner({ call }, { kind: 'link-ended', label: 'Shop QR' }), true);
  assert.equal(await T.pushOwner({ call }, { kind: 'customer-said', count: 1 }), false);
  assert.equal(await T.pushOwner({ call }, { kind: 'chat-waits', count: 1, text: 'price?' }), false);
  assert.equal(await T.pushOwner({ call }, { kind: 'chat-waits', count: -1 }), false);
  assert.equal(calls.length, 2);
});
