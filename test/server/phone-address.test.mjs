// The address a phone can reach, carried by the sign-in code: POST /api/login/links { for: 'phone' } picks the
// configured public address first, else a private network address of this computer when the dashboard listens beyond
// itself, else answers 409 phone-address (the page then shows the ways). Plain http is only ever offered on a private
// network: the app refuses it anywhere else.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sandbox } from './helpers.mjs';

const box = sandbox('phone-address');
test.after(() => box.cleanup());

const { saveConfig } = await import('../../src/config.mjs');
const { hashPassword } = await import('../../src/server/auth.mjs');
const { createServer } = await import('../../src/server/server.mjs');
const { phoneBase } = await import('../../src/server/phoneaddr.mjs');

const nic = (address, extra = {}) => ({ address, family: 'IPv4', internal: false, ...extra });
const nets = (o) => o;

test('phoneBase: the public address first; a private address of this computer when it listens beyond itself; else nothing', () => {
  const lan = nets({ lo: [nic('127.0.0.1', { internal: true })], wlan0: [nic('192.168.1.20')] });
  assert.deepEqual(phoneBase({ publicUrl: 'https://box.example.com', listen: { address: '127.0.0.1', port: 7433 }, interfaces: lan }), { base: 'https://box.example.com', reach: 'anywhere' });
  assert.deepEqual(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: lan }), { base: 'http://192.168.1.20:7433', reach: 'wifi' });
  assert.deepEqual(phoneBase({ publicUrl: null, listen: { address: '::', port: 8080 }, interfaces: lan }), { base: 'http://192.168.1.20:8080', reach: 'wifi' });
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '127.0.0.1', port: 7433 }, interfaces: lan }), null, 'listening only to itself');
  assert.equal(phoneBase({ publicUrl: null, listen: null, interfaces: lan }), null, 'not listening');
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '::1', port: 7433 }, interfaces: lan }), null);
});

test('phoneBase: bound to one address, that address; the home network before a container bridge; never a public address in plain http', () => {
  const lan = nets({ docker0: [nic('172.17.0.1')], eth0: [nic('10.0.0.5')], wlan0: [nic('192.168.1.20')], ts: [nic('100.101.102.103')] });
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: lan }).base, 'http://192.168.1.20:7433');
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: nets({ docker0: [nic('172.17.0.1')], eth0: [nic('10.0.0.5')] }) }).base, 'http://10.0.0.5:7433');
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: nets({ docker0: [nic('172.17.0.1')], ts: [nic('100.101.102.103')] }) }).base, 'http://100.101.102.103:7433', 'Tailscale before a container bridge');
  assert.deepEqual(phoneBase({ publicUrl: null, listen: { address: '10.0.0.5', port: 7433 }, interfaces: lan }), { base: 'http://10.0.0.5:7433', reach: 'wifi' });
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: nets({ eth0: [nic('203.0.113.9')] }) }), null, 'a server with only a public address: no plain http');
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '203.0.113.9', port: 7433 }, interfaces: nets({ eth0: [nic('203.0.113.9')] }) }), null);
  assert.equal(phoneBase({ publicUrl: null, listen: { address: '0.0.0.0', port: 7433 }, interfaces: nets({ eth0: [nic('fe80::1', { family: 'IPv6' })] }) }), null, 'IPv4 only');
});

async function withServer(listenHost, opts, fn, server = {}) {
  saveConfig({ server: { passwordHash: await hashPassword('right-password'), publicUrl: '', ...server } });
  const app = createServer({ watch: false, backend: { list: async () => [], capture: async () => '' }, ...opts });
  const { port } = await app.listen(0, listenHost);
  const base = `http://127.0.0.1:${port}`;
  const post = async (p, body, headers = {}) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json(), cookie: r.headers.get('set-cookie') };
  };
  try {
    const cookie = (await post('/api/login', { password: 'right-password' })).cookie.split(';')[0];
    await fn({ post: (p, b) => post(p, b, { Cookie: cookie }), anon: post, port, base });
  } finally {
    await app.close();
  }
}

test('a code for a phone on a dashboard that listens only to itself: 409 phone-address, nothing made', async () => {
  await withServer('127.0.0.1', { interfaces: () => nets({ wlan0: [nic('192.168.1.20')] }) }, async ({ post, anon }) => {
    const r = await post('/api/login/links', { for: 'phone' });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'phone-address');
    assert.match(r.json.error, /phone/i);
    assert.equal('url' in r.json, false);
    assert.equal((await anon('/api/login/links', { for: 'phone' })).status, 401, 'needs the sign-in');
  });
});

test('a code for a phone on a dashboard that listens to the network: the code carries the private address and its port', async () => {
  await withServer('0.0.0.0', { interfaces: () => nets({ lo: [nic('127.0.0.1', { internal: true })], wlan0: [nic('192.168.1.20')] }) }, async ({ post, port }) => {
    const r = await post('/api/login/links', { for: 'phone' });
    assert.equal(r.status, 200);
    assert.match(r.json.url, new RegExp(`^http://192\\.168\\.1\\.20:${port}/login#link=[A-Za-z0-9_-]{43}$`));
    assert.equal(r.json.base, `http://192.168.1.20:${port}`);
    assert.equal(r.json.reach, 'wifi');
    assert.equal(r.json.local, false);
    assert.ok(Array.isArray(r.json.qr) && r.json.qr.length >= 21);
    assert.match(r.json.id, /^[0-9a-f]{12}$/);
  });
});

test('a configured public address comes first, even for a dashboard that listens only to itself', async () => {
  await withServer('127.0.0.1', { interfaces: () => nets({ wlan0: [nic('192.168.1.20')] }) }, async ({ post }) => {
    const r = await post('/api/login/links', { for: 'phone' });
    assert.equal(r.status, 200);
    assert.ok(r.json.url.startsWith('https://box.example.com/login#link='), r.json.url);
    assert.equal(r.json.base, 'https://box.example.com');
    assert.equal(r.json.reach, 'anywhere');
  }, { publicUrl: 'https://box.example.com' });
});

test('the old call is unchanged, and anything else in for is refused', async () => {
  await withServer('127.0.0.1', {}, async ({ post, base }) => {
    const r = await post('/api/login/links', {});
    assert.equal(r.status, 200);
    assert.ok(r.json.url.startsWith(`${base}/login#link=`));
    assert.equal('reach' in r.json, false);
    assert.equal((await post('/api/login/links', { for: 'tablet' })).status, 400);
    assert.equal((await post('/api/login/links', { for: ['phone'] })).status, 400);
  });
});
