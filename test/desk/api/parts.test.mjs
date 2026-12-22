// What Desk's server (src/desk/routes.mjs) calls of the API way (src/desk/api/parts.mjs): `api.connect` (the
// paste checked against a fake Graph, the number added and its key file written, a phone or Meta id Desk already has
// refused), `api.hookInfo`, `api.tokenEnds`, and `hook.handshake` / `hook.receive` for Meta's callback, which find the
// running transport of the number. Real store and real http in a temporary home; all values made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd2p-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { makeApiParts } = await import('../../../src/desk/api/parts.mjs');
const { apiTransport } = await import('../../../src/desk/api/transport.mjs');
const K = await import('../../../src/desk/api/keys.mjs');
const S = await import('../../../src/desk/store.mjs');
const F = await import('./fixtures/meta.mjs');
const { fakeGraph } = await import('./fakegraph.mjs');

const g = await fakeGraph();
const store = S.openStore(path.join(tmp, 'desk.sqlite'));
const sys = store.view(S.SYSTEM);
const transports = new Map();
const events = [];
const desk = {
  store,
  now: () => Date.UTC(2026, 11, 21, 9, 0, 0),
  async attach(number, kind) {
    const t = apiTransport({ number, base: g.base });
    transports.set(number, t);
    await t.start(async (ev) => {
      events.push(ev);
      store.ingest(ev);
    });
    return t;
  },
};
const { api, hook } = makeApiParts({ base: g.base });
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const m = /^\/hook\/whatsapp\/([^/]+)$/.exec(u.pathname);
  if (!m) return res.writeHead(404).end();
  if (req.method === 'GET') hook.handshake({ number: m[1], query: Object.fromEntries(u.searchParams), req, res });
  else hook.receive({ number: m[1], req, res });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => {
  for (const t of transports.values()) await t.stop();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  store.close();
  await g.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const paste = (over = {}) => ({ label: 'Shop API', phoneNumberId: F.PHONE_NUMBER_ID, token: F.TOKEN, appSecret: F.APP_SECRET, desk, ...over });

test('parts: a wrong paste adds no number and says which value, in a word the page turns into its own words', async () => {
  const cases = [
    [{ token: 'not-the-' + 'right-token' }, 400, 'bad-token'],
    [{ appSecret: 'not-the-' + 'right-secret' }, 400, 'bad-app-secret'],
    [{ phoneNumberId: '999999999999999' }, 400, 'bad-number-id'],
  ];
  for (const [over, status, code] of cases) {
    await assert.rejects(api.connect(paste(over)), (e) => e.status === status && e.code === code && !String(e.message).includes(F.TOKEN), code);
  }
  const down = makeApiParts({ base: 'http://127.0.0.1:1' });
  await assert.rejects(down.api.connect(paste()), (e) => e.status === 502 && e.code === 'meta-unreached');
  assert.equal(sys.get('SELECT count(*) AS c FROM number WHERE id IN (SELECT id FROM seen)').c, 0);
});

test('parts: connect adds the API number, writes its keys, starts it and gives the verify token; the same number again is refused', async () => {
  const got = await api.connect(paste());
  assert.match(got.number, /^n_/);
  assert.match(got.verifyToken, /^[A-Za-z0-9_-]{43}$/);
  const row = sys.get('SELECT kind, label, phone, state, external_id FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', got.number);
  assert.deepEqual({ ...row }, { kind: 'api', label: 'Shop API', phone: '15550783881', state: 'open', external_id: F.PHONE_NUMBER_ID });
  assert.equal(K.readApiKeys(got.number).verifyToken, got.verifyToken);
  assert.equal(api.tokenEnds(got.number), Date.UTC(2027, 1, 19));
  assert.deepEqual(await api.hookInfo(got.number), { verifyToken: got.verifyToken, proven: null });
  await assert.rejects(api.connect(paste({ label: 'Again' })), (e) => e.status === 409 && e.code === 'phone-taken');
  // a QR number that has this phone is refused the same way (one phone is one number in Desk)
  assert.equal(api.tokenEnds('n_api_nosuch'), null);
  await assert.rejects(api.hookInfo('n_api_nosuch'), (e) => e.status === 404);
});

test('parts: Meta handshake and a signed message reach the running number; a stranger gets nothing', async () => {
  const number = sys.get("SELECT id FROM number WHERE kind = 'api' AND removed_at IS NULL AND id IN (SELECT id FROM seen)").id;
  const vt = K.readApiKeys(number).verifyToken;
  let r = await fetch(`${base}/hook/whatsapp/${number}?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=4242`);
  assert.deepEqual([r.status, await r.text()], [200, '4242']);
  r = await fetch(`${base}/hook/whatsapp/n_api_nosuch?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=4242`);
  assert.equal(r.status, 404);
  const raw = JSON.stringify(F.inbound('text', { id: 'wamid.PARTS1' }));
  r = await fetch(`${base}/hook/whatsapp/${number}`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': F.sign(raw) } });
  assert.equal(r.status, 200);
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(sys.get("SELECT count(*) AS c FROM message WHERE external_id = 'wamid.PARTS1' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").c, 1);
  r = await fetch(`${base}/hook/whatsapp/${number}`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': F.sign(raw, 'x') } });
  assert.equal(r.status, 401);
});

test('parts: renew takes a new token for the same number (Needs a new token), checked with Meta; its keys else stay', async () => {
  const have = sys.get("SELECT id FROM number WHERE kind = 'api' AND removed_at IS NULL AND id IN (SELECT id FROM seen)");
  const n = have ? have.id : (await api.connect(paste())).number;
  const before = K.readApiKeys(n);
  desk.detach = async (number) => {
    await transports.get(number)?.stop();
    transports.delete(number);
  };
  await assert.rejects(api.renew({ number: n, token: 'not-the-' + 'right-token', desk }), (e) => e.status === 400 && e.code === 'bad-token');
  assert.equal(K.readApiKeys(n).token, before.token, 'a refused paste changes nothing');
  await assert.rejects(api.renew({ number: 'n_' + 'x'.repeat(16), token: F.TOKEN, desk }), (e) => e.status === 404);
  const got = await api.renew({ number: n, token: F.TOKEN, desk });
  assert.equal(got.number, n);
  const after = K.readApiKeys(n);
  assert.deepEqual([after.verifyToken, after.appSecret, after.phoneNumberId], [before.verifyToken, before.appSecret, before.phoneNumberId], 'the callback Meta has stays right');
  assert.equal(transports.get(n).status().state, 'open', 'started again');
  assert.equal(sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n).state, 'open');
});
