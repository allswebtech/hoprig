// GET /api/hello: the one question a phone asks before it signs in ("are you Hoprig?"). It answers without a
// sign-in, so it says only what the mobile design allows: that this is Hoprig, the mobile API level, a stable
// install id, whether the page is https, and (only to a caller on a private network) a short label.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('hello');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { installId, isPrivatePeer, MOBILE_API } = await import('../../src/server/hello.mjs');

const backend = { list: async () => [], capture: async () => '' };

async function withServer(fn) {
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const app = createServer({ backend });
  const { port } = await app.listen(0, '127.0.0.1');
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await app.close();
  }
}

test('hello answers without a sign-in with exactly the allowed fields', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/api/hello`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.deepEqual(Object.keys(j).sort(), ['api', 'hoprig', 'https', 'id', 'name']);
    assert.equal(j.hoprig, true);
    assert.equal(j.api, MOBILE_API);
    assert.equal(j.api, 1);
    assert.equal(j.https, false);
    assert.match(j.id, /^[0-9a-f]{32}$/);
    assert.equal(typeof j.name, 'string'); // this test connects from this computer: a private-network caller
    assert.ok(j.name.length > 0 && j.name.length <= 40);
  });
});

test('hello gives no name to a caller that came through a forwarding proxy, and no version, no host name', async () => {
  await withServer(async (base) => {
    for (const h of [{ 'X-Forwarded-For': '203.0.113.9' }, { 'CF-Connecting-IP': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }]) {
      const r = await fetch(`${base}/api/hello`, { headers: h });
      const text = await r.text();
      const j = JSON.parse(text);
      assert.equal(j.hoprig, true);
      assert.equal('name' in j, false, `no name for ${Object.keys(h)[0]}`);
      assert.equal(text.includes(os.hostname()) && os.hostname().length > 3, false, 'no host name');
      assert.equal(/version/i.test(text), false, 'no version');
    }
    const forwardedHttps = await (await fetch(`${base}/api/hello`, { headers: { 'X-Forwarded-Proto': 'https' } })).json();
    assert.equal(forwardedHttps.https, false, 'a forwarded proto counts only when the proxy is trusted');
  });
});

test('the install id is made once, kept in the state folder and stays the same', async () => {
  await withServer(async (base) => {
    const a = (await (await fetch(`${base}/api/hello`)).json()).id;
    const b = (await (await fetch(`${base}/api/hello`)).json()).id;
    assert.equal(a, b);
    assert.equal(installId(), a);
    const file = path.join(process.env.HOPRIG_STATE_DIR, 'install-id');
    assert.equal(fs.readFileSync(file, 'utf8').trim(), a);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only this user reads it');
  });
  await withServer(async (base) => {
    assert.equal((await (await fetch(`${base}/api/hello`)).json()).id, installId(), 'the same after a restart');
  });
});

test('a damaged id file is made again, never an empty or odd id', () => {
  fs.writeFileSync(path.join(process.env.HOPRIG_STATE_DIR, 'install-id'), 'not an id\n');
  assert.match(installId(), /^[0-9a-f]{32}$/);
});

test('hello is a read: other methods get no answer from it, and it is no sign-in', async () => {
  await withServer(async (base) => {
    const post = await fetch(`${base}/api/hello`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(post.status, 401);
    assert.equal(post.headers.get('set-cookie'), null);
    const get = await fetch(`${base}/api/hello`);
    assert.equal(get.headers.get('set-cookie'), null);
    assert.equal((await fetch(`${base}/api/chats`)).status, 401, 'the other routes still need the sign-in');
  });
});

test('isPrivatePeer: home networks, Tailscale and this computer yes; the internet and anything forwarded no', () => {
  const peer = (ip, headers = {}) => ({ socket: { remoteAddress: ip }, headers });
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.5', '172.31.255.1', '192.168.1.20', '100.64.0.7', '::ffff:192.168.1.20', 'fd7a:115c:a1e0::1', 'fe80::1']) {
    assert.equal(isPrivatePeer(peer(ip)), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '203.0.113.9', '2606:4700::1', '', undefined, 'garbage']) {
    assert.equal(isPrivatePeer(peer(ip)), false, String(ip));
  }
  assert.equal(isPrivatePeer(peer('127.0.0.1', { 'x-forwarded-for': '8.8.8.8' })), false, 'a tunnel on this computer is the internet');
  assert.equal(isPrivatePeer(peer('192.168.1.20', { via: '1.1 proxy' })), false);
});
