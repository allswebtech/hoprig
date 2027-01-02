// The hosted social inbox (Zernio) against a made-up Zernio: direct messages and comments come in once, only what
// arrived after connecting; replies go with an Idempotency-Key; the key is never in a route's answer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-hosted-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { internet, status, account } = await import('../social/kit.mjs');
const { createTransport, idOfKey } = await import('../../../src/desk/hosted/transport.mjs');
const { kit } = await import('../server/kit.mjs');

const KEY = ['sk', 'test', 'zernio', 'value', '0123456789'].join('_');
const API = 'api.zernio.com/v2';
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const T0 = Date.now() + 60_000; // after the account connects
const iso = (ms) => new Date(ms).toISOString();
const page = (data, more = {}) => ({ data, pagination: { hasMore: false, nextCursor: null }, ...more });
net.on('GET', `${API}/accounts`, page([{ id: 'ac1', platform: 'instagram', username: 'shop', status: 'connected', needsReconnection: false }]));
net.on('GET', `${API}/conversations`, page([{ id: 'cv1', accountId: 'ac1', platform: 'instagram', participantId: '555', participantName: 'Made Up' }], { meta: { accountsFailed: 0 }, sync: { nextUpdatedSince: iso(T0 + 5000) } }));
const messages = [
  { id: 'm2', direction: 'outgoing', message: 'Yes it is', createdAt: iso(T0 + 2000), sentVia: 'human', attachments: [] },
  { id: 'm1', direction: 'incoming', message: 'Is this available?', senderId: '555', senderName: 'Made Up', createdAt: iso(T0 + 1000), attachments: [{ type: 'image', mimeType: 'image/png', name: 'a.png', url: 'https://cdn.example.test/a.png' }] },
  { id: 'old', direction: 'incoming', message: 'last year', createdAt: iso(T0 - 40 * 86_400_000), attachments: [] },
];
net.on('GET', `${API}/conversations/cv1/messages`, page(messages));
net.on('GET', `${API}/comments/posts`, page([{ id: 'p1', accountId: 'ac1', platform: 'instagram', permalink: 'https://example.test/p1', commentCount: 2 }]));
net.on('GET', `${API}/comments`, page([{ id: 'ac1:p1:c1', message: 'Price?', createdTime: iso(T0 + 3000), from: { id: '777', name: 'Passer By' }, replyCount: 1, replies: [{ id: 'ac1:p1:c2', message: 'Sent you a note', createdTime: iso(T0 + 4000), from: { id: 'me', isOwner: true } }] }]));

test('conversations and comments come in once, only what came after connecting', async () => {
  const a = account(tmp, 'hosted', { keys: { key: KEY } });
  try {
    const t = await a.start(createTransport);
    assert.equal(a.events[0].type, 'linked');
    assert.equal(a.events[0].self.externalId, idOfKey(KEY));
    await a.pull();
    await a.pull();
    assert.deepEqual(a.store.view({ role: 'system', id: 'system' }).all('SELECT message.external_id AS id, chat.thread, chat.kind FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen) ORDER BY message.at').map((r) => [r.id, r.thread, r.kind]), [
      ['m1', 'dm.cv1', 'direct'], ['m2', 'dm.cv1', 'direct'], ['ac1:p1:c1', 'c.ac1:p1:c1', 'public'], ['ac1:p1:c2', 'c.ac1:p1:c1', 'public'],
    ]);
    assert.equal(a.state.get('since'), iso(T0 + 5000));
    assert.equal(a.state.get('p:dm.cv1'), 'instagram');
    // The comments of a post whose count is the same are not read again.
    assert.equal(net.of('/v2/comments?').length, 1);
    assert.ok(net.calls.filter((c) => c.url.host === 'api.zernio.com').every((c) => c.headers.authorization === `Bearer ${KEY}`));

    net.on('POST', `${API}/messages`, { conversationId: 'cv1', messageId: 'm3' });
    assert.deepEqual(await t.send({ thread: 'dm.cv1', kind: 'direct' }, { key: 'p:owner:1', body: 'Here' }), { externalId: 'm3' });
    const sent = net.calls.at(-1);
    assert.deepEqual(sent.body, { conversationId: 'cv1', message: 'Here' });
    assert.match(sent.headers['idempotency-key'], /^[0-9a-f]{64}$/);

    // A reply in a comment thread goes under the newest comment that came in, not under our own.
    net.on('POST', /comments\/.*\/replies$/, status(201, { id: 'ac1:p1:c3' }));
    await t.send({ thread: 'c.ac1:p1:c1', kind: 'public' }, { key: 'p:owner:2', body: 'Hello' });
    assert.equal(decodeURIComponent(net.calls.at(-1).url.pathname.split('/')[3]), 'ac1:p1:c1');

    // A file: its working address is asked first, and fetched without the key.
    net.on('GET', `${API}/conversations/cv1/messages/m1/attachments/0`, { url: 'https://cdn.example.test/a.png', refreshed: false });
    net.on('GET', 'cdn.example.test/a.png', () => new Response('png', { headers: { 'content-type': 'image/png' } }));
    const ref = a.messages()[0].message.media.ref;
    assert.equal((await t.media(ref)).bytes.toString(), 'png');
    assert.equal(net.calls.at(-1).headers.authorization, undefined);
    await t.stop();
  } finally {
    a.close();
  }
});

test('a server fault is tried again, a refusal and a dead key are not', async () => {
  const a = account(tmp, 'hosted', { keys: { key: KEY } });
  try {
    const t = await a.start(createTransport);
    const send = (key) => t.send({ thread: 'dm.cv1', kind: 'direct' }, { key, body: 'x' });
    net.on('POST', `${API}/messages`, () => status(500));
    await assert.rejects(send('k1'), { code: 'network', retry: true });
    net.on('POST', `${API}/messages`, () => status(422, { error: { code: 'window', message: 'Outside the messaging window' } }));
    await assert.rejects(send('k2'), { code: 'rejected', message: /Outside the messaging window/ });
    net.on('POST', `${API}/messages`, () => status(401));
    await assert.rejects(send('k3'), { code: 'token' });
    await t.stop();
  } finally {
    a.close();
  }
});

test('only the owner connects, a bad key is refused, and no answer holds the key', async () => {
  const k = await kit(tmp, { features: null });
  try {
    const owner = await k.owner();
    const member = await k.member('p_ravi', owner);
    const post = (cookie, body) => k.call('POST', '/api/hosted', { cookie, body });
    assert.equal((await post(member.cookie, { key: KEY })).status, 403);
    assert.equal((await post(null, { key: KEY })).status, 401);
    assert.equal((await post(owner, { key: 'short' })).json.error, 'hosted-key');
    net.on('GET', `${API}/accounts`, () => status(401));
    assert.equal((await post(owner, { key: KEY })).json.error, 'hosted-key');
    net.on('GET', `${API}/accounts`, page([{ id: 'ac1', platform: 'instagram', username: 'shop', status: 'connected' }]));
    const made = await post(owner, { key: KEY });
    assert.equal(made.status, 200);
    assert.equal((await post(owner, { key: KEY })).json.error, 'hosted-already');
    const list = await k.call('GET', '/api/hosted', { cookie: owner });
    assert.deepEqual(list.json.inboxes[0].accounts, [{ platform: 'instagram', username: 'shop', ok: true }]);
    assert.ok(!list.text.includes(KEY) && !made.text.includes(KEY));
  } finally {
    await k.close();
  }
});
