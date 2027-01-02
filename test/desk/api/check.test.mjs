// An API number's key file (src/desk/api/keys.mjs) and the paste checks (src/desk/api/check.mjs): each pasted value
// checked at once against a fake Graph on 127.0.0.1 (the number's name and state, the token's end date, the app secret
// by its proof), error 190 read as "needs a new token", and the reminder 7 days before the token ends. The key
// file is written in a temporary home only; its values never come back in an answer or an error.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd2c-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });

const K = await import('../../../src/desk/api/keys.mjs');
const C = await import('../../../src/desk/api/check.mjs');
const P = await import('../../../src/desk/paths.mjs');
const F = await import('./fixtures/meta.mjs');
const { channelOf } = await import('../../../src/desk/channels/registry.mjs');
const { fakeGraph } = await import('./fakegraph.mjs');

const g = await fakeGraph();
test.after(async () => {
  await g.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const NOW = Date.UTC(2026, 11, 21, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const paste = (over = {}) => ({ phoneNumberId: F.PHONE_NUMBER_ID, token: F.TOKEN, appSecret: F.APP_SECRET, ...over });
const noSecret = (v) => {
  const s = JSON.stringify(v, (k, x) => (x instanceof Error ? { message: x.message, ...x } : x));
  assert.ok(!s.includes(F.TOKEN) && !s.includes(F.APP_SECRET), `a secret came back: ${s}`);
};

test('keys: written in the key folder with mode 600, read back, removed; a bad id or value is refused', () => {
  const file = P.apiKeyFile('n_api_keys1');
  const vt = K.makeVerifyToken();
  assert.match(vt, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(K.makeVerifyToken(), vt);
  K.writeApiKeys('n_api_keys1', { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: vt, phoneNumberId: F.PHONE_NUMBER_ID, businessId: F.WABA_ID, tokenEnds: NOW + 60 * DAY });
  assert.ok(file.startsWith(P.deskKeyDir() + path.sep));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^WHATSAPP_TOKEN=/m);
  assert.match(text, /^WHATSAPP_APP_SECRET=/m);
  assert.match(text, /^WHATSAPP_VERIFY_TOKEN=/m);
  assert.deepEqual(K.readApiKeys('n_api_keys1'), { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: vt, phoneNumberId: F.PHONE_NUMBER_ID, businessId: F.WABA_ID, tokenEnds: NOW + 60 * DAY });
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
  // a token that never ends, no business id
  K.writeApiKeys('n_api_keys1', { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: vt, phoneNumberId: F.PHONE_NUMBER_ID, businessId: null, tokenEnds: null });
  assert.equal(K.readApiKeys('n_api_keys1').tokenEnds, null);
  assert.equal(K.readApiKeys('n_api_keys1').businessId, null);
  channelOf('api').forget('n_api_keys1'); // what Unlink does
  assert.equal(fs.existsSync(file), false);
  assert.equal(K.readApiKeys('n_api_keys1'), null);
  channelOf('api').forget('n_api_keys1'); // twice is fine
  assert.throws(() => K.writeApiKeys('../x', { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: vt, phoneNumberId: F.PHONE_NUMBER_ID }), /number id/);
  for (const bad of [{ token: 'a\nWHATSAPP_APP_SECRET=x' }, { appSecret: '' }, { verifyToken: 'has space' }, { phoneNumberId: 'abc' }]) {
    assert.throws(() => K.writeApiKeys('n_api_keys2', { token: F.TOKEN, appSecret: F.APP_SECRET, verifyToken: vt, phoneNumberId: F.PHONE_NUMBER_ID, ...bad }), /not a/, JSON.stringify(Object.keys(bad)));
  }
  assert.equal(fs.existsSync(P.apiKeyFile('n_api_keys2')), false);
  // a file that lost a line reads as no keys, not as half of them
  fs.writeFileSync(P.apiKeyFile('n_api_keys3'), `WHATSAPP_TOKEN=${F.TOKEN}\n`, { mode: 0o600 });
  assert.equal(K.readApiKeys('n_api_keys3'), null);
});

test('check: the three values pass against Graph: name, phone, state, business account and the token end date', async () => {
  const r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  noSecret(r);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.phone, '15550783881');
  assert.equal(r.name, 'Test Shop');
  assert.equal(r.nameStatus, 'APPROVED');
  assert.equal(r.businessId, F.WABA_ID);
  assert.equal(r.tokenEnds, Date.UTC(2027, 1, 19));
  assert.deepEqual(r.missingScopes, []);
  // every call carried the proof; the token went only in the header (never in a recorded query)
  assert.ok(g.calls.length >= 3);
  noSecret(g.calls);
});

test('check: a token that never ends has no end date; a token without the messaging scope says which is missing', async () => {
  g.state.expiresAt = 0;
  let r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.tokenEnds, null);
  g.state.expiresAt = Math.floor(Date.UTC(2027, 1, 19) / 1000);
  g.state.scopes = ['business_management', 'whatsapp_business_management'];
  r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.field, 'token');
  assert.deepEqual(r.missingScopes, ['whatsapp_business_messaging']);
  g.state.scopes = ['business_management', 'whatsapp_business_messaging', 'whatsapp_business_management'];
});

test('check: a wrong token, a wrong app secret, a number Meta does not know and no network each name their field', async () => {
  let r = await C.checkPaste(paste({ token: 'not-the-' + 'right-token' }), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field, r.needsNewToken], [false, 'token', true]);
  r = await C.checkPaste(paste({ appSecret: 'not-the-' + 'right-secret' }), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field], [false, 'appSecret']);
  r = await C.checkPaste(paste({ phoneNumberId: '999999999999999' }), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field], [false, 'phoneNumberId']);
  r = await C.checkPaste(paste(), { base: 'http://127.0.0.1:1', now: NOW });
  assert.deepEqual([r.ok, r.field], [false, null]);
  assert.match(r.why, /reach/i);
  // a token that has already ended
  g.state.expiresAt = Math.floor((NOW - DAY) / 1000);
  r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field, r.needsNewToken], [false, 'token', true]);
  g.state.expiresAt = Math.floor(Date.UTC(2027, 1, 19) / 1000);
  // a value of the wrong form is refused before any call
  const before = g.calls.length;
  r = await C.checkPaste(paste({ phoneNumberId: 'abc' }), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field], [false, 'phoneNumberId']);
  r = await C.checkPaste(paste({ token: 'has space' }), { base: g.base, now: NOW });
  assert.deepEqual([r.ok, r.field], [false, 'token']);
  assert.equal(g.calls.length, before);
  for (const x of [r]) noSecret(x);
});

test('check: a number not yet registered for the Cloud API is said plainly', async () => {
  g.state.number.platform_type = 'NOT_APPLICABLE';
  g.state.number.status = 'PENDING';
  let r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.registered, false);
  g.state.number.platform_type = 'CLOUD_API';
  g.state.number.status = 'CONNECTED';
  r = await C.checkPaste(paste(), { base: g.base, now: NOW });
  assert.equal(r.registered, true);
});

test('token: error 190 means a new token, and the reminder starts 7 days before the end', () => {
  assert.equal(C.needsNewToken({ code: 190 }), true);
  assert.equal(C.needsNewToken({ code: 0 }), true);
  assert.equal(C.needsNewToken({ code: 131047 }), false);
  assert.equal(C.needsNewToken(null), false);
  assert.deepEqual(C.tokenNotice(null, NOW), { state: 'never', daysLeft: null });
  assert.deepEqual(C.tokenNotice(NOW + 30 * DAY, NOW), { state: 'ok', daysLeft: 30 });
  assert.deepEqual(C.tokenNotice(NOW + 7 * DAY + 1, NOW), { state: 'ok', daysLeft: 8 });
  assert.deepEqual(C.tokenNotice(NOW + 7 * DAY, NOW), { state: 'soon', daysLeft: 7 });
  assert.deepEqual(C.tokenNotice(NOW + 1, NOW), { state: 'soon', daysLeft: 1 });
  assert.deepEqual(C.tokenNotice(NOW, NOW), { state: 'ended', daysLeft: 0 });
  assert.deepEqual(C.tokenNotice(NOW - DAY, NOW), { state: 'ended', daysLeft: 0 });
  assert.equal(C.REMIND_DAYS, 7);
});
