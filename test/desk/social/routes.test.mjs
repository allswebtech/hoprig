// The social routes on a running Desk: every one walked without a sign-in, by a member of the team and from another
// site; then an account connected, signed in again, set and unlinked, with its keys only in its own folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-social-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { internet, status } = await import('./kit.mjs');
const { kit } = await import('../server/kit.mjs');
const list = await import('../../../src/desk/features/social.list.mjs');
const social = (await import('../../../src/desk/features/social.mjs')).default;
const { accountDir } = await import('../../../src/desk/paths.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');

const TOKEN = ['123456', 'TESTtesttestTESTtesttest0123'].join(':');
const API = `api.telegram.org/bot${TOKEN}`;
const net = internet();
test.after(() => {
  net.restore();
  fs.rmSync(tmp, { recursive: true, force: true });
});
net.on('POST', `${API}/getMe`, { ok: true, result: { id: 123456, username: 'shop_bot' } });
net.on('POST', `${API}/getWebhookInfo`, { ok: true, result: { url: '' } });

const features = () => [{ name: 'social', ...social, ...list }];

test('only the owner, signed in, from Inbox\'s own page', async () => {
  const k = await kit(tmp, { features: features() });
  try {
    const owner = await k.owner();
    const member = await k.member('p_ravi', owner);
    for (const route of list.ROUTES) {
      const at = route.path.replace(':number', 'n_none0000');
      const body = route.method === 'POST' ? { kind: 'telegram', pasted: 'x' } : undefined;
      assert.equal((await k.call(route.method, at, { body })).status, 401, `${route.name} without a sign-in`);
      assert.equal((await k.call(route.method, at, { body, cookie: member.cookie })).status, 403, `${route.name} for a member`);
      if (route.method === 'POST') assert.equal((await k.call('POST', at, { body, cookie: owner, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403, `${route.name} from another site`);
    }
  } finally {
    await k.close();
  }
});

test('connect, sign in again, set, unlink', async () => {
  const k = await kit(tmp, { features: features() });
  try {
    const cookie = await k.owner();
    const post = (p, body) => k.call('POST', p, { cookie, body });
    const made = await post('/api/social/connect', { kind: 'telegram', token: ` ${TOKEN} ` });
    assert.equal(made.status, 200, made.text);
    const id = made.json.number;
    const file = path.join(accountDir(id), 'keys.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { token: TOKEN });
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(k.desk.store.view(SYSTEM).get('SELECT external_id AS e FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', id).e, '123456');
    assert.deepEqual((await post('/api/social/connect', { kind: 'telegram', token: TOKEN })).json, { error: 'social-already' });
    const again = await post('/api/social/connect', { kind: 'telegram', token: TOKEN, number: id });
    assert.equal(again.json.number, id, again.text);

    assert.deepEqual((await post(`/api/social/accounts/${id}`, { channel: 'not a channel' })).json, { error: 'social-input' });
    assert.equal((await post(`/api/social/accounts/${id}`, { channel: '@shopnews' })).status, 200);
    const seen = await k.call('GET', '/api/social/accounts', { cookie });
    assert.deepEqual([seen.json.accounts.length, seen.json.accounts[0].channel], [1, '@shopnews']);
    assert.ok(!seen.text.includes(TOKEN));

    // A refusal of the network is the page's own word, never what the network said.
    net.on('POST', `${API}/getMe`, status(401, { ok: false, description: `bad ${TOKEN}` }));
    const refused = await post('/api/social/connect', { kind: 'telegram', token: TOKEN });
    assert.deepEqual([refused.status, refused.json], [400, { error: 'social-refused' }]);

    // YouTube: the sign-in starts with an address; a pasted one that is not of it is refused.
    const started = await post('/api/social/connect', { kind: 'youtube', clientId: 'app', clientSecret: 'secret' });
    assert.match(started.json.authUrl, /^https:\/\/accounts\.google\.com\//);
    assert.deepEqual((await post('/api/social/finish', { pasted: 'http://127.0.0.1:53682/callback?code=a&state=other' })).json, { error: 'social-expired' });
    assert.deepEqual((await post('/api/social/connect', { kind: 'twitter', clientId: 'app' })).json, { error: 'social-input' }, 'X needs a cap');

    assert.equal((await post(`/api/numbers/${id}/unlink`, {})).status, 200);
    assert.equal(fs.existsSync(accountDir(id)), false);
    assert.ok(!k.logs.join('\n').includes(TOKEN));
  } finally {
    await k.close();
  }
});
