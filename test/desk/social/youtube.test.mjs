// YouTube comments against a made-up API: the sign-in by a pasted address, comments in, a reply, the day's limit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-yt-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, status } = await import('./kit.mjs');
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const Y = await import('../../../src/desk/social/youtube.mjs');
const O = await import('../../../src/desk/social/oauth.mjs');
const { readKeys } = await import('../../../src/desk/social/account.mjs');

const API = 'www.googleapis.com/youtube/v3';
const TOKENS = 'oauth2.googleapis.com/token';
const app = { clientId: 'app-id', clientSecret: 'app-secret' };
const comment = (id, who, text, at, parentId) => ({ id, snippet: { authorDisplayName: who, authorChannelId: { value: who === 'Shop' ? 'UCme' : `UC${who}` }, textDisplay: text, publishedAt: at, videoId: 'vid1', ...(parentId ? { parentId } : {}) } });
net.on('GET', `${API}/channels`, { items: [{ id: 'UCme', snippet: { title: 'Shop' } }] });

test('the sign-in: PKCE, the pasted address, a lasting token', async () => {
  const started = Y.begin(app);
  const u = new URL(started.authUrl);
  assert.deepEqual([u.host, u.searchParams.get('scope'), u.searchParams.get('code_challenge_method'), u.searchParams.get('redirect_uri')], ['accounts.google.com', Y.SCOPE, 'S256', O.REDIRECT]);
  assert.deepEqual(O.pastedCode(`${O.REDIRECT}?state=${started.state}&code=abc`), { code: 'abc', state: started.state });
  assert.equal(O.pastedCode('abc'), null);
  net.on('POST', TOKENS, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 });
  const found = await Y.finish(app, 'abc', started.verifier);
  assert.deepEqual([found.externalId, found.settings, found.keys.refresh], ['UCme', { me: 'UCme' }, 'r1']);
  assert.equal(net.of(TOKENS)[0].body.code_verifier, started.verifier);
});

test('comments and their replies come in once; a reply goes under the first comment; the token is renewed', async () => {
  const a = account(tmp, 'youtube', { keys: { ...app, access: 'old', refresh: 'r1', until: 0 }, settings: { me: 'UCme', since: 0 } });
  net.on('POST', TOKENS, { access_token: 'a2', expires_in: 3600 });
  const t = await a.start(Y.createTransport);
  assert.equal(readKeys(a.number).access, 'a2');
  const top = comment('top1', 'Asha', 'price?', '2027-01-02T10:00:00Z');
  net.on('GET', `${API}/commentThreads`, { items: [{ snippet: { topLevelComment: top, totalReplyCount: 2 }, replies: { comments: [comment('top1.a', 'Shop', '500', '2027-01-02T10:01:00Z', 'top1')] } }] });
  net.on('GET', `${API}/comments`, { items: [comment('top1.b', 'Ravi', 'me too', '2027-01-02T10:02:00Z', 'top1'), comment('top1.a', 'Shop', '500', '2027-01-02T10:01:00Z', 'top1')] });
  await a.pull();
  assert.deepEqual(a.rows().map((r) => [r.external_id, r.direction, r.thread, r.body]), [['top1', 'in', 'top1', 'price?'], ['top1.a', 'out', 'top1', '500'], ['top1.b', 'in', 'top1', 'me too']]);
  assert.equal(a.rows()[0].url, 'https://www.youtube.com/watch?v=vid1&lc=top1');
  await a.pull();
  assert.equal(net.of('/comments?').length, 1, 'replies are read again only when their number changes');
  assert.equal(a.messages().length, 3);
  net.on('POST', `${API}/comments`, { id: 'top1.c' });
  assert.deepEqual(await t.send({ thread: 'top1', kind: 'public' }, { key: 'k1', body: 'yes', replyTo: 'top1.b' }), { externalId: 'top1.c' });
  assert.deepEqual(net.calls.at(-1).body, { snippet: { parentId: 'top1', textOriginal: 'yes' } });
  net.on('POST', `${API}/comments`, status(403, { error: { errors: [{ reason: 'quotaExceeded' }] } }));
  await assert.rejects(t.send({ thread: 'top1', kind: 'public' }, { key: 'k2', body: 'x' }), { code: 'pace' });
  await t.stop();
  a.close();
});
