// The hub's providers on a linked computer whose dashboard listens on one address of its own (`hoprig serve --host
// <address>`), not on loopback: a session there gets that address, and a request from it is served; a request from
// another computer, or through a proxy, is still refused. A real hub (A) and a real direct link, both in this process,
// as in link.test.mjs. Every key and computer is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { call, machineEntry, madeUpKey, upstream, until } from './helpers.mjs';

// One address of this computer that is not loopback (a runner with none skips the test and says why).
const own = Object.values(os.networkInterfaces()).flat().find((a) => a && !a.internal && a.family === 'IPv4');
const skip = own ? false : 'this computer has no address but loopback';

const box = sandbox('hubprov-oneaddress');
const { writeProfile, readProfile, profileEnv } = await import('../../src/profiles.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { LinkHub, LinkClient } = await import('../../src/machines/link.mjs');
const { hubprovFeature } = await import('../../src/hubprov/feature.mjs');
const { rowsFile } = await import('../../src/hubprov/rows.mjs');

const KEY = madeUpKey('apikey');
const up = await upstream();
writeProfile('mykey', { label: 'My key', env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: `http://127.0.0.1:${up.port}` } });

const ctxOf = (b) => ({
  HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  caller: () => 'page', readJson: async () => ({}), listening: () => b.addr,
});

// ---- A: the hub ----
const secret = 'ccl_' + crypto.randomBytes(32).toString('base64url');
putMachine({ ...machineEntry('bee'), linkHash: crypto.createHash('sha256').update(secret).digest('hex') });
const links = new LinkHub({ pingMs: 500 });
const hubA = hubprovFeature(ctxOf({ addr: null }), { machines: { links, hub: null }, pushMs: 100000 });
const aServer = http.createServer((req, res) => { res.writeHead(404); res.end(); });
aServer.on('upgrade', (req, sock, head) => links.upgrade(req, sock, head));
await new Promise((r) => aServer.listen(0, '127.0.0.1', r));

// ---- B: a linked computer whose dashboard listens on its own address alone ----
const bBox = { addr: null };
const entry = { id: crypto.randomBytes(6).toString('hex'), via: 'link', url: `http://127.0.0.1:${aServer.address().port}`, secret, tokenId: crypto.randomBytes(6).toString('hex'), hubLabel: 'Hub A' };
const client = new LinkClient({ entry, local: () => ({ host: '127.0.0.1', port: 1 }), minDelayMs: 100, pingMs: 500 });
const keeper = { map: new Map([[entry.id, { tunnel: client }]]) };
const hubB = hubprovFeature(ctxOf(bBox), { machines: null, joinsOf: () => keeper, joined: () => [entry], pushMs: 100000, ownList: () => [] });
const bServer = http.createServer(async (req, res) => {
  if (!(await hubB.handle(req, res))) { res.writeHead(404); res.end('{"error":"none"}'); }
});
if (own) {
  await new Promise((r) => bServer.listen(0, own.address, r));
  bBox.addr = { address: own.address, port: bServer.address().port };
  client.start();
  await client.waitUp(8000);
  hubB.start();
  await until('B\'s list of the hub\'s providers', () => hubB.shown().some((r) => r.name === 'hub-mykey'));
}
test.after(async () => {
  client.close(); hubB.close(); hubA.close(); links.close(); aServer.close();
  if (bServer.listening) bServer.close();
  await up.close();
  box.cleanup();
});

const session = () => profileEnv(readProfile('hub-mykey'), {});
const ask = (base, headers = {}) => call(base.replace(/\/hub\/p\/.*/, ''), `${new URL(base).pathname}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...headers }, body: '{"model":"m"}' });

test('a session on a hub row gets the one address the dashboard listens on, and its request reaches the hub', { skip }, async () => {
  const env = session();
  assert.equal(env.ANTHROPIC_BASE_URL, `http://${own.address}:${bBox.addr.port}/hub/p/mykey`, 'the address B listens on, not loopback');
  const r = await ask(env.ANTHROPIC_BASE_URL, { authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN}` });
  assert.equal(r.status, 200, r.body);
  assert.equal(up.seen.at(-1).headers['x-api-key'], KEY, 'the hub added its key');
  assert.ok(!JSON.stringify(up.seen.at(-1).headers).includes('hop_hl_'), 'the session key stays on B');
});

test('on that address a request through a proxy, or without the session key, is refused', { skip }, async () => {
  const env = session();
  const auth = { authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN}` };
  for (const h of [{ 'x-forwarded-for': '203.0.113.9' }, { forwarded: 'for=203.0.113.9' }, { 'cf-connecting-ip': '203.0.113.9' }, { via: '1.1 proxy' }]) {
    const r = await ask(env.ANTHROPIC_BASE_URL, { ...auth, ...h });
    assert.equal(r.status, 404, `${Object.keys(h)[0]}: ${r.body}`);
  }
  const none = await ask(env.ANTHROPIC_BASE_URL);
  assert.equal(none.status, 401, none.body);
});

test('a request from an address that is not this computer\'s is 404, also with a right key', { skip }, async () => {
  const env = session();
  const seen = up.seen.length;
  const res = { headersSent: false, status: 0, body: '', writeHead(s) { this.status = s; }, end(b) { this.body = String(b || ''); } };
  const req = { url: '/hub/p/mykey/v1/messages', method: 'POST', headers: { authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN}`, 'content-type': 'application/json' }, socket: { remoteAddress: '203.0.113.9' }, resume() {} };
  assert.equal(await hubB.handle(req, res), true);
  assert.equal(res.status, 404, res.body);
  assert.equal(up.seen.length, seen, 'nothing reached the hub');
});

test('a dashboard on every address (:: or 0.0.0.0) gives its sessions 127.0.0.1, which such a listen always takes', { skip }, async () => {
  const was = bBox.addr;
  try {
    for (const address of ['::', '0.0.0.0']) {
      bBox.addr = { address, port: was.port };
      await hubB.refresh();
      assert.equal(JSON.parse(fs.readFileSync(rowsFile(), 'utf8')).base, `http://127.0.0.1:${was.port}`, address);
    }
  } finally {
    bBox.addr = was;
    await hubB.refresh();
  }
});
