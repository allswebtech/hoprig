// X against a made-up API: nothing without a money cap, every call counted against it, refused ones given back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-x-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, lost, status } = await import('./kit.mjs');
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const X = await import('../../../src/desk/social/x.mjs');

const API = 'api.x.com/2';
const keys = { clientId: 'app', access: 'a1', refresh: 'r1', until: Date.now() + 3_600_000 };
const me = { me: '100', name: '@shop' };
const month = `spend:${new Date().toISOString().slice(0, 7)}`;

test('no cap, no sign-in and no call', async () => {
  assert.throws(() => X.begin({ clientId: 'app' }), { code: 'rejected' });
  assert.match(X.begin({ clientId: 'app', capCents: 100 }).authUrl, /^https:\/\/x\.com\/i\/oauth2\/authorize\?/);
  const a = account(tmp, 'twitter', { keys, settings: me });
  const t = await a.start(X.createTransport);
  await a.pull();
  await assert.rejects(t.send({ thread: '5', kind: 'public' }, { key: 'k', body: 'hi' }), /money cap/);
  await assert.rejects(X.default.publish(a.job()), /money cap/);
  assert.equal(net.calls.length, 0);
  await t.stop();
  a.close();
});

test('mentions are paid by what came, a reply and a post by their price, and the cap stops them', async () => {
  const a = account(tmp, 'twitter', { keys, settings: { ...me, capCents: 30 } }); // $0.30 = 300 thousandths
  const t = await a.start(X.createTransport);
  net.on('GET', `${API}/users/100/mentions`, {
    data: [{ id: '2', author_id: '7', text: '@shop price?', conversation_id: '1', created_at: '2027-01-02T10:00:00Z', referenced_tweets: [{ type: 'replied_to', id: '1' }] }],
    includes: { users: [{ id: '7', username: 'asha' }] },
    meta: {},
  });
  await a.pull();
  assert.deepEqual(a.rows().map((r) => [r.external_id, r.thread, r.body]), [['2', '1', '@shop price?']]);
  assert.equal(a.state.get(month), '15', 'one post and one person');
  assert.match(net.calls.at(-1).query.start_time, /^\d{4}-\d\d-\d\dT/);
  net.on('POST', `${API}/tweets`, { data: { id: '3' } });
  assert.deepEqual(await t.send({ thread: '1', kind: 'public' }, { key: 'k1', body: '500' }), { externalId: '3' });
  assert.deepEqual(net.calls.at(-1).body, { text: '500', reply: { in_reply_to_tweet_id: '2' } });
  assert.equal(a.state.get(month), '30');
  net.on('POST', `${API}/tweets`, status(403, { detail: 'duplicate content' }));
  await assert.rejects(X.default.publish(a.job()), /duplicate content/);
  assert.equal(a.state.get(month), '30', 'a refused post is not charged');
  net.on('POST', `${API}/tweets`, { data: { id: '4' } });
  assert.deepEqual(await X.default.publish(a.job({ text: 'see https://shop.example.com' })), { externalId: '4', url: 'https://x.com/i/status/4' });
  assert.equal(a.state.get(month), '230', 'a post with a link costs $0.20');
  const before = net.calls.length;
  await assert.rejects(X.default.publish(a.job({ text: 'shop.com again' })), /money cap/);
  await a.pull();
  assert.equal(net.calls.length, before, 'nothing is asked past the cap');
  net.on('POST', `${API}/tweets`, lost);
  await assert.rejects(X.default.publish(a.job()), { code: 'network' });
  assert.equal(a.state.get(month), '245', 'a post that may have gone out stays counted');
  assert.equal(X.weight('a 世 https://a.very.long.example.com/path'), 1 + 1 + 2 + 1 + 23);
  await t.stop();
  a.close();
});

test('a look the money cap cuts short keeps what it paid for and goes on there', async () => {
  // Room for one page at its dearest (100 × 15), not for a second after it.
  const a = account(tmp, 'twitter', { keys, settings: { ...me, capCents: 151, since: '1' } });
  const t = await a.start(X.createTransport);
  const post = (id) => ({ id, author_id: '7', text: `m${id}`, conversation_id: id, created_at: '2027-01-02T10:00:00Z' });
  net.on('GET', `${API}/users/100/mentions`, { data: [post('9')], meta: { next_token: 'p2' } });
  await a.pull();
  assert.deepEqual(a.rows().map((r) => r.external_id), ['9'], 'what was paid for is kept');
  assert.equal(a.state.get('since'), '1', 'the older ones are not behind the cursor yet');
  a.state.set('capCents', '1000');
  net.on('GET', `${API}/users/100/mentions`, { data: [post('5')], meta: {} });
  await a.pull();
  assert.equal(net.calls.at(-1).query.pagination_token, 'p2');
  assert.deepEqual([a.state.get('since'), a.state.get('more')], ['9', 'null']);
  assert.deepEqual(a.rows().map((r) => r.external_id).sort(), ['5', '9']);
  await t.stop();
  a.close();
});
