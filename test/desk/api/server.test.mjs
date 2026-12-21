// The API way inside Desk's real server (startDesk and routes) with the parts of src/desk/api/parts.mjs and
// the real API transport, against a fake Graph on 127.0.0.1: the owner connects a number (no token or secret ever in an
// answer), Meta's handshake and a signed message come in by the public callback, a reply goes out through the outbox
// with the exact text, and a free-form reply outside the window is refused while a template goes. Ports from the system.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd2s-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const { startDesk } = await import('../../../src/desk/server.mjs');
const { openSignin } = await import('../../../src/desk/signin.mjs');
const S = await import('../../../src/desk/store.mjs');
const { callDesk, makeLocalKey } = await import('../../../src/desk/localapi.mjs');
const { makeApiParts } = await import('../../../src/desk/api/parts.mjs');
const { apiTransport } = await import('../../../src/desk/api/transport.mjs');
const F = await import('./fixtures/meta.mjs');
const { fakeGraph } = await import('./fakegraph.mjs');

const H = 60 * 60 * 1000;
const clock = { t: 1766307600 * 1000 + H };
const now = () => clock.t;
const g = await fakeGraph();
const web = path.join(tmp, 'web');
fs.mkdirSync(web);
for (const f of ['index.html', 'desk.js', 'desk.css']) fs.writeFileSync(path.join(web, f), '/* desk */');
const store = S.openStore(path.join(tmp, 'desk.sqlite'));
const signin = openSignin(path.join(tmp, 'signin.sqlite'), { now });
const key = makeLocalKey(path.join(tmp, 'local.key'));
const socket = process.platform === 'win32' ? `\\\\.\\pipe\\hoprig-desk-d2-${crypto.randomBytes(6).toString('hex')}` : path.join(tmp, 'd.sock');
const parts = {
  ...makeApiParts({ base: g.base }),
  makeTransport: ({ number, kind }) => apiTransport({ number, base: g.base, now }),
  dashboard: async (route) => {
    if (route === 'GET /api/desk/address') return { url: 'https://shop-desk.example.test', kind: 'custom' };
    if (route === 'GET /api/desk/people') return { people: [] };
    throw new Error(`no stand-in for ${route}`);
  },
  computer: () => 'test-computer',
};
const running = await startDesk({ store, signin, key, port: 0, socket, parts, web, now, log: () => {}, outboxTick: 0 });
const { desk } = running;
test.after(async () => {
  await running.close();
  store.close();
  signin.close();
  await g.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const call = (method, p, { cookie = null, body, raw = null, headers = {} } = {}) => new Promise((resolve, reject) => {
  const data = raw !== null ? Buffer.from(raw) : body === undefined ? null : Buffer.from(JSON.stringify(body));
  const h = { host: 'shop-desk.example.test', ...(cookie ? { cookie } : {}), ...(data && raw === null ? { 'content-type': 'application/json' } : {}), ...(data ? { 'content-length': data.length } : {}), ...headers };
  const req = http.request({ host: '127.0.0.1', port: running.port, method, path: p, headers: h }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      resolve({ status: res.statusCode, headers: res.headers, text, json });
    });
  });
  req.on('error', reject);
  req.end(data ?? undefined);
});
const settle = () => new Promise((r) => setTimeout(r, 60));
const { ticket } = await callDesk('POST /local/ticket', {}, { key, socket });
const signed = await call('POST', '/api/signin', { body: { token: ticket, label: 'Owner phone' } });
const cookie = ([].concat(signed.headers['set-cookie'] || [])[0] || '').split(';')[0];
const noSecret = (text) => assert.ok(!text.includes(F.TOKEN) && !text.includes(F.APP_SECRET), 'a secret in an answer');

test('desk server: the owner connects an API number; Meta handshake, a message in, a reply out with the exact text', async () => {
  assert.equal(signed.status, 200);
  assert.match(cookie, /=/);
  const bad = await call('POST', '/api/numbers/api', { cookie, body: { label: 'Shop API', phoneNumberId: F.PHONE_NUMBER_ID, token: 'not-the-' + 'right-token', appSecret: F.APP_SECRET } });
  assert.deepEqual([bad.status, bad.json], [400, { error: 'bad-token' }]);
  const r = await call('POST', '/api/numbers/api', { cookie, body: { label: 'Shop API', phoneNumberId: F.PHONE_NUMBER_ID, token: F.TOKEN, appSecret: F.APP_SECRET } });
  noSecret(r.text);
  assert.equal(r.status, 200, r.text);
  const number = r.json.number;
  assert.deepEqual([number.kind, number.state, number.phone, number.tokenEnds], ['api', 'open', '15550783881', Date.UTC(2027, 1, 19)]);
  assert.equal(r.json.callback, `https://shop-desk.example.test/hook/whatsapp/${number.id}`);
  const hookInfo = await call('GET', `/api/numbers/${number.id}/hook`, { cookie });
  noSecret(hookInfo.text);
  assert.deepEqual([hookInfo.status, hookInfo.json.verifyToken, hookInfo.json.proven], [200, r.json.verifyToken, null]);

  const hs = await call('GET', `/hook/whatsapp/${number.id}?hub.mode=subscribe&hub.verify_token=${r.json.verifyToken}&hub.challenge=777`);
  assert.deepEqual([hs.status, hs.text], [200, '777']);
  const who = F.customer(1);
  const raw = JSON.stringify(F.inbound('text', { who, id: 'wamid.SRV1', at: Math.floor((clock.t - H) / 1000) }));
  const posted = await call('POST', `/hook/whatsapp/${number.id}`, { raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': F.sign(raw) } });
  assert.equal(posted.status, 200);
  const forged = await call('POST', `/hook/whatsapp/${number.id}`, { raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': F.sign(raw, 'x') } });
  assert.equal(forged.status, 401);
  await settle();
  const inbox = await call('GET', '/api/inbox?show=all', { cookie });
  assert.equal(inbox.status, 200);
  const row = inbox.json.rows[0];
  assert.ok(row, inbox.text);

  const text = 'Yes :smile: {{emoji:wave}} *blue*, in stock';
  const before = g.sends().length;
  const sent = await call('POST', `/api/chats/${row.chat}/send`, { cookie, body: { key: 'k-srv-1', text } });
  assert.equal(sent.status, 200, sent.text);
  await desk.outbox.runOnce();
  await settle();
  const out = g.sends().slice(before);
  assert.equal(out.length, 1);
  assert.equal(out[0].body.text.body, text);
  assert.equal(out[0].body.to, who.phone);

  // a day later the window is closed: the route refuses free form; the owner sends an approved template
  clock.t += 25 * H;
  const late = await call('POST', `/api/chats/${row.chat}/send`, { cookie, body: { key: 'k-srv-2', text: 'hello again' } });
  assert.deepEqual([late.status, late.json], [409, { error: 'window-closed' }]);
  const tpls = await call('GET', `/api/numbers/${number.id}/templates`, { cookie });
  assert.deepEqual(tpls.json.templates.map((t) => t.name), ['hello_world', 'order_ready', 'offer_named', 'login_code']);
  const tpl = await call('POST', `/api/chats/${row.chat}/template`, { cookie, body: { key: 'k-srv-3', name: 'order_ready', language: 'en', params: ['Ravi', 'A-12'] } });
  assert.equal(tpl.status, 200, tpl.text);
  await desk.outbox.runOnce();
  await settle();
  assert.equal(g.sends().at(-1).body.type, 'template');
  assert.equal(g.sends().length, before + 2);
});
