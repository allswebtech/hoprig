// The gateway's priority header (src/addons/gatewaypriority.mjs) on a linked computer: the hub's row of the gateway that
// orders its queue by a header is known as such on the linked computer (the hub says so in its list), a session there
// gets the header in its environment, and the header goes over the link and the hub's relay to that gateway. Another
// row of the hub gets none, and the relay passes it to no other provider. Both ends run in this process, as in
// link.test.mjs; every key and computer is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { call, machineEntry, madeUpKey, upstream, until } from './helpers.mjs';

const box = sandbox('hubprov-priority');
const { SHIPPED } = await import('../../src/addons/gateways.mjs');
const QUEUED = SHIPPED.find((g) => g.priorityHeader);
const HEADER = QUEUED.priorityHeader;
const queue = await upstream(); // the gateway with a queue order, on the port this test's settings give it
const up = await upstream();
const cfgFile = path.join(box.config, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
cfg.addons = { ...cfg.addons, [QUEUED.id]: { ...(cfg.addons || {})[QUEUED.id], port: queue.port } };
fs.writeFileSync(cfgFile, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });

const { writeProfile, readProfile, profileEnv } = await import('../../src/profiles.mjs');
const { putMachine } = await import('../../src/machines/store.mjs');
const { LinkHub, LinkClient } = await import('../../src/machines/link.mjs');
const { hubprovFeature } = await import('../../src/hubprov/feature.mjs');
const { priorityEnv, queuedGateway } = await import('../../src/addons/gatewaypriority.mjs');

const GWKEY = madeUpKey('gwkey');
const KEY = madeUpKey('apikey');
writeProfile('mygw', { label: 'My gateway', env: { ANTHROPIC_AUTH_TOKEN: GWKEY, ANTHROPIC_BASE_URL: `http://127.0.0.1:${queue.port}` } });
writeProfile('mykey', { label: 'My key', env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: `http://127.0.0.1:${up.port}` } });

const ctxOf = (box2) => ({
  HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  caller: () => 'page', readJson: async () => ({}), listening: () => box2.addr,
});

// ---- A: the hub ----
const secret = 'ccl_' + crypto.randomBytes(32).toString('base64url');
putMachine({ ...machineEntry('bee'), linkHash: crypto.createHash('sha256').update(secret).digest('hex') });
const links = new LinkHub({ pingMs: 500 });
const hubA = hubprovFeature(ctxOf({ addr: null }), { machines: { links, hub: null }, pushMs: 100000 });
const aServer = http.createServer((req, res) => { res.writeHead(404); res.end(); });
aServer.on('upgrade', (req, sock, head) => links.upgrade(req, sock, head));
await new Promise((r) => aServer.listen(0, '127.0.0.1', r));

// ---- B: a linked computer ----
const bBox = { addr: null };
const entry = { id: crypto.randomBytes(6).toString('hex'), via: 'link', url: `http://127.0.0.1:${aServer.address().port}`, secret, tokenId: crypto.randomBytes(6).toString('hex'), hubLabel: 'Hub A' };
const client = new LinkClient({ entry, local: () => ({ host: '127.0.0.1', port: 1 }), minDelayMs: 100, pingMs: 500 });
const keeper = { map: new Map([[entry.id, { tunnel: client }]]) };
const hubB = hubprovFeature(ctxOf(bBox), { machines: null, joinsOf: () => keeper, joined: () => [entry], pushMs: 100000, ownList: () => [] });
const bServer = http.createServer(async (req, res) => {
  if (!(await hubB.handle(req, res))) { res.writeHead(404); res.end('{"error":"none"}'); }
});
await new Promise((r) => bServer.listen(0, '127.0.0.1', r));
bBox.addr = { address: '127.0.0.1', port: bServer.address().port };
client.start();
await client.waitUp(8000);
hubB.start();
await until('B\'s list of the hub\'s providers', () => hubB.shown().length >= 2);
test.after(async () => {
  client.close(); hubB.close(); hubA.close(); links.close(); aServer.close(); bServer.close();
  await Promise.all([queue.close(), up.close()]);
  box.cleanup();
});

const ask = (name, extra = {}) => {
  const env = profileEnv(readProfile(name), {});
  const u = new URL(env.ANTHROPIC_BASE_URL);
  return call(u.origin, `${u.pathname}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN}`, 'anthropic-version': '2023-06-01', ...extra }, body: '{"model":"m"}' });
};

test('the hub\'s row of the gateway with a queue order is that gateway on the linked computer too; another row is not', () => {
  assert.equal(queuedGateway(readProfile('mygw')), true, 'on the hub');
  assert.equal(queuedGateway(readProfile('hub-mygw')), true, 'its row on the linked computer');
  assert.equal(queuedGateway(readProfile('hub-mykey')), false);
  assert.equal(priorityEnv({}, 'hub-mygw', 'interactive').ANTHROPIC_CUSTOM_HEADERS, `${HEADER}: interactive`);
  assert.deepEqual(priorityEnv({}, 'hub-mykey', 'interactive'), {}, 'another row: the environment as it is');
});

test('a session on that row: the header reaches the gateway over the link and the relay; another row\'s provider gets none', async () => {
  const r = await ask('hub-mygw', { [HEADER]: 'interactive' });
  assert.equal(r.status, 200, r.body);
  assert.equal(queue.seen.at(-1).headers[HEADER], 'interactive');
  assert.equal(queue.seen.at(-1).headers.authorization, `Bearer ${GWKEY}`, 'the hub added the gateway\'s key');
  const b = await ask('hub-mygw', { [HEADER]: 'background' });
  assert.equal(b.status, 200, b.body);
  assert.equal(queue.seen.at(-1).headers[HEADER], 'background');
  const k = await ask('hub-mykey', { [HEADER]: 'interactive' });
  assert.equal(k.status, 200, k.body);
  assert.equal(up.seen.at(-1).headers[HEADER], undefined, 'a provider that is not that gateway never gets it');
});
