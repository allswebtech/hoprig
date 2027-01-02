// LinkedIn posting against a made-up API: the token check, the escaped words, a picture, a lost answer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-li-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { account, internet, lost, status } = await import('./kit.mjs');
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const L = await import('../../../src/desk/social/linkedin.mjs');

const API = 'api.linkedin.com';
const token = 'linkedin-token-0123456789';

test('the token is checked and a post with a picture goes out', async () => {
  net.on('GET', `${API}/v2/userinfo`, { sub: 'abc', name: 'Shop Owner' });
  const found = await L.connect({ token });
  assert.deepEqual([found.externalId, found.name], ['abc', 'Shop Owner']);
  const a = account(tmp, 'linkedin', { keys: found.keys });
  const file = path.join(tmp, 'p.png');
  fs.writeFileSync(file, 'png');
  net.on('POST', `${API}/rest/images`, { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/x?ca=1', image: 'urn:li:image:1' } });
  net.on('PUT', 'www.linkedin.com/dms-uploads/x', () => new Response('', { status: 201 }));
  net.on('POST', `${API}/rest/posts`, () => new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } }));
  const out = await L.default.publish(a.job({ text: 'Sale (50%) #today', media: [{ path: file, type: 'image/png' }] }));
  assert.deepEqual(out, { externalId: 'urn:li:share:9', url: 'https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A9/' });
  const sent = net.calls.at(-1);
  assert.deepEqual([sent.body.author, sent.body.commentary, sent.body.content, sent.headers['linkedin-version']], ['urn:li:person:abc', 'Sale \\(50%\\) #today', { media: { id: 'urn:li:image:1' } }, L.VERSION]);
  net.on('POST', `${API}/rest/images`, { value: { uploadUrl: 'https://elsewhere.example.com/x', image: 'urn:li:image:2' } });
  await assert.rejects(L.default.publish(a.job({ media: [{ path: file, type: 'image/png' }] })), /not its own/);
  net.on('POST', `${API}/rest/posts`, lost);
  await assert.rejects(L.default.publish(a.job()), { code: 'network' });
  net.on('POST', `${API}/rest/posts`, status(401, {}));
  await assert.rejects(L.default.publish(a.job()), { code: 'token' });
  a.close();
});
