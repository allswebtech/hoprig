// Mastodon against a made-up server: mentions as threads, direct mentions as direct chats, replies and posts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-masto-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, lost, status } = await import('./kit.mjs');
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const M = await import('../../../src/desk/social/mastodon.mjs');

const S = 'social.example.com';
const keys = { server: `https://${S}`, token: 'token-0123456789' };
const asha = { id: '77', acct: 'asha', display_name: 'Asha' };
const post = (id, extra = {}) => ({ id, created_at: `2027-01-02T10:0${id.at(-1)}:00Z`, visibility: 'public', content: '<p>@shop how much?<br>today</p>', account: asha, url: `https://${S}/@asha/${id}`, media_attachments: [], in_reply_to_id: null, ...extra });
net.on('GET', `${S}/api/v1/accounts/verify_credentials`, { id: '1', acct: 'shop' });
net.on('GET', `${S}/api/v2/instance`, { configuration: { statuses: { max_characters: 640 } } });

test('the server and token are checked', async () => {
  const found = await M.connect({ server: S, token: keys.token });
  assert.deepEqual([found.externalId, found.name, found.settings], ['1', `@shop@${S}`, { me: '1', textMax: 640 }]);
  await assert.rejects(M.connect({ server: 'localhost', token: keys.token }), { code: 'rejected' });
});

test('mentions come in, a reply names the person and carries its key', async () => {
  const a = account(tmp, 'mastodon', { keys, settings: { me: '1', since: '100' } });
  const t = await a.start(M.createTransport);
  net.on('GET', `${S}/api/v1/notifications`, [
    { id: '102', account: asha, status: post('12', { visibility: 'direct', content: '<p>secret &amp; safe</p>' }) },
    { id: '101', account: asha, status: post('11', { in_reply_to_id: '10', media_attachments: [{ type: 'image', url: `https://files.${S}/a.jpg` }] }) },
  ]);
  net.on('GET', `${S}/api/v1/statuses/11/context`, { ancestors: [post('10', { content: '<p>our sale</p>' })] });
  await a.pull();
  assert.deepEqual(a.rows().map((r) => [r.thread, r.chat_kind, r.body]), [['10', 'public', '@shop how much?\ntoday'], ['dm:77', 'direct', 'secret & safe']]);
  assert.equal(net.of('/api/v1/notifications')[0].query.min_id, '100');
  assert.equal(a.state.get('since'), '102');
  net.on('GET', `${S}/api/v1/statuses/11`, post('11', { visibility: 'unlisted' }));
  net.on('POST', `${S}/api/v1/statuses`, { id: '20', url: `https://${S}/@shop/20` });
  assert.deepEqual(await t.send({ thread: '10', kind: 'public' }, { key: 'k1', body: '500' }), { externalId: '20' });
  const sent = net.calls.at(-1);
  assert.deepEqual([sent.body, sent.headers['idempotency-key']], [{ status: '@asha 500', in_reply_to_id: '11', visibility: 'unlisted' }, 'k1']);
  net.on('GET', `${S}/api/v1/statuses/12`, post('12', { visibility: 'direct' }));
  await t.send({ thread: 'dm:77', kind: 'direct' }, { key: 'k2', body: 'yes' });
  assert.equal(net.calls.at(-1).body.visibility, 'direct');
  net.on('GET', `files.${S}/a.jpg`, () => new Response('img', { headers: { 'content-type': 'image/jpeg' } }));
  assert.equal((await t.media(`https://files.${S}/a.jpg`)).type, 'image/jpeg');
  assert.equal(net.calls.at(-1).headers.authorization, undefined, 'a file is fetched without the token');
  await assert.rejects(t.media('https://127.0.0.1/x'), { code: 'rejected' });
  net.on('GET', `${S}/api/v1/notifications`, status(401, { error: 'revoked' }));
  await a.pull();
  assert.deepEqual([t.status().state, a.events.at(-1).reason], ['ended', 'token']);
  await t.stop();
  a.close();
});

test('a post waits for its video, and takes the server\'s length', async () => {
  const a = account(tmp, 'mastodon', { keys, settings: { textMax: 640 } });
  assert.equal(M.default.limits({ setting: a.state.get }).textMax, 640);
  const file = path.join(tmp, 'v.mp4');
  fs.writeFileSync(file, 'video');
  net.on('POST', `${S}/api/v2/media`, status(202, { id: 'm1' }));
  net.on('GET', `${S}/api/v1/media/m1`, status(206, {}));
  const media = [{ path: file, type: 'video/mp4', name: 'v.mp4' }];
  const first = await M.default.publish(a.job({ media }));
  assert.deepEqual(first, { state: 'wait', afterMs: 5000, resume: { ids: ['m1'], pending: ['m1'] } });
  net.on('GET', `${S}/api/v1/media/m1`, { id: 'm1', url: 'x' });
  net.on('POST', `${S}/api/v1/statuses`, { id: '30', url: `https://${S}/@shop/30` });
  assert.deepEqual(await M.default.publish(a.job({ media, resume: first.resume })), { externalId: '30', url: `https://${S}/@shop/30` });
  assert.equal(net.of('/api/v2/media').length, 1, 'the file is not sent again');
  assert.deepEqual(net.calls.at(-1).body.media_ids, ['m1']);
  net.on('POST', `${S}/api/v1/statuses`, lost);
  await assert.rejects(M.default.publish(a.job()), { code: 'network' });
  a.close();
});
