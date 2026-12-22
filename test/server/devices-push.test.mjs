// A phone's push address: the app gives it at sign-in or later, it goes with the phone (a sign-out or a new password
// ends it), the list never shows it, a browser has none, and a test push reaches that phone alone. Over real HTTP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('devices-push');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { createLoginLink } = await import('../../src/server/loginlink.mjs');
const { DeviceStore, passwordTagOf, phonePushes } = await import('../../src/server/devices.mjs');
const { Watcher } = await import('../../src/server/watcher.mjs');
const { loadConfig } = await import('../../src/config.mjs');

const PW = 'right-password';
const file = path.join(box.state, 'devices.json');

async function receiver() {
  const got = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ headers: req.headers, body });
      res.writeHead(200);
      res.end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { got, url: `http://127.0.0.1:${srv.address().port}/up/phone?up=1`, close: () => { srv.closeAllConnections(); srv.close(); } };
}

async function withServer(fn, { fetchImpl } = {}) {
  saveConfig({ server: { passwordHash: await hashPassword(PW), tokens: [] } });
  const app = createServer({ backend: { list: async () => [], capture: async () => '' }, watch: false, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const { port } = await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method, p, { body, key, cookie, o } = {}) => {
    const r = await fetch(`${origin}${p}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(o ? { Origin: o } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };
  try {
    await fn({ call, origin });
  } finally {
    await app.close();
  }
}

test('the app gives its push address at sign-in; the list never shows it; it ends with the phone', async () => {
  const rx = await receiver();
  // A phone's address is https only (notify.mjs cleanPhonePush): the push to it lands on the test's own receiver.
  const phone = 'https://push.example/up/phone?up=1';
  const toReceiver = (u, o) => fetch(String(u) === phone ? rx.url : u, o);
  try {
    await withServer(async ({ call }) => {
      const r = await call('POST', '/api/devices/signin', { body: { password: PW, name: 'Pixel 8', platform: 'android', push: { url: phone } } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const tag = passwordTagOf(loadConfig().server.passwordHash);
      assert.deepEqual(new DeviceStore(file).pushes(tag), [{ id: r.body.device.id, name: 'Pixel 8', push: { url: phone, format: 'json', events: ['attention', 'limit', 'automation', 'desk'] } }]);
      assert.deepEqual(phonePushes(file, loadConfig()).map((p) => p.id), [r.body.device.id], 'a sender outside the dashboard reads the same');
      const list = await call('GET', '/api/devices', { key: r.body.key });
      assert.equal(JSON.stringify(list.body).includes(phone), false, 'the list does not show a push address');
      assert.equal(JSON.stringify(list.body).includes('/up/'), false);

      // The test push reaches this phone, and the title is the test's.
      const t = await call('POST', '/api/devices/self/push/test', { key: r.body.key, body: {} });
      assert.equal(t.status, 200, JSON.stringify(t.body));
      assert.equal(rx.got.length, 1);
      assert.equal(JSON.parse(rx.got[0].body).title, 'Test notification');

      // Sign out from the app: the address goes with the key.
      assert.equal((await call('POST', '/api/devices/self/signout', { key: r.body.key, body: {} })).status, 200);
      assert.deepEqual(new DeviceStore(file).pushes(tag), []);
    }, { fetchImpl: toReceiver });
  } finally {
    rx.close();
  }
});

test('a push address is set, changed and cleared from the app; a bad one is 400 and burns no sign-in code; a browser has none', async () => {
  await withServer(async ({ call, origin }) => {
    const code = createLoginLink({ baseUrl: origin }).url.split('#link=').pop();
    const bad = await call('POST', '/api/devices/signin', { body: { link: code, name: 'iPhone', platform: 'ios', push: { url: 'file:///etc/passwd' } } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'bad-push');
    const ok = await call('POST', '/api/devices/signin', { body: { link: code, name: 'iPhone', platform: 'ios' } });
    assert.equal(ok.status, 200, 'the code still works after a refused push address');
    const key = ok.body.key;
    const tag = passwordTagOf(loadConfig().server.passwordHash);
    assert.deepEqual(new DeviceStore(file).pushes(tag).filter((p) => p.id === ok.body.device.id), []);

    // An iPhone: an ntfy topic the ntfy app follows, with the events the app chose.
    const set = await call('POST', '/api/devices/self/push', { key, body: { url: 'https://ntfy.sh/hoprig-abcdefghij', format: 'ntfy', events: ['attention', 'waiting'] } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body, { push: { format: 'ntfy', events: ['attention', 'waiting'] } });
    assert.equal(new DeviceStore(file).pushes(tag).find((p) => p.id === ok.body.device.id).push.url, 'https://ntfy.sh/hoprig-abcdefghij');
    for (const body of [{ url: 'nope' }, { url: 'https://x.example', headers: {} }, { url: 'https://x.example', events: ['party'] }]) {
      assert.equal((await call('POST', '/api/devices/self/push', { key, body })).status, 400, JSON.stringify(body));
    }
    const off = await call('POST', '/api/devices/self/push', { key, body: { url: null } });
    assert.deepEqual(off.body, { push: null });
    assert.deepEqual(new DeviceStore(file).pushes(tag), []);
    const none = await call('POST', '/api/devices/self/push/test', { key, body: {} });
    assert.equal(none.status, 409);

    // A browser: no device, so no address of its own (it has Settings → Notifications).
    const login = await call('POST', '/api/login', { body: { password: PW }, o: origin });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const b = await call('POST', '/api/devices/self/push', { cookie, o: origin, body: { url: 'https://ntfy.sh/x-topic' } });
    assert.equal(b.status, 409);
    assert.equal(b.body.code, 'not-a-device');
  });
});

test('a new password ends every phone push address with its key', async () => {
  await withServer(async ({ call }) => {
    const r = await call('POST', '/api/devices/signin', { body: { password: PW, name: 'Pixel', platform: 'android', push: { url: 'https://push.example/up/1' } } });
    assert.equal(r.status, 200);
    assert.equal(phonePushes(file, loadConfig()).length, 1);
    saveConfig({ server: { passwordHash: await hashPassword('another-password') } });
    assert.deepEqual(phonePushes(file, loadConfig()), []);
    assert.equal(fs.existsSync(file), true);
  });
});

test('a session event reaches the phones also when the owner set no push address of his own', async () => {
  const sent = [];
  const w = new Watcher({ cards: () => [], deck: {}, auto: {}, settings: () => ({ notify: null, publicUrl: '', phones: 1 }), send: async (n, ev) => sent.push([n, ev]) });
  w.emit('attention', 'shop', 'May I?');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], null);
  assert.equal(sent[0][1].status, 'attention');
  const none = new Watcher({ cards: () => [], deck: {}, auto: {}, settings: () => ({ notify: null, publicUrl: '', phones: 0 }), send: async (n, ev) => sent.push([n, ev]) });
  none.emit('attention', 'shop', 'May I?');
  assert.equal(sent.length, 1, 'nowhere to send: nothing is sent');
});
