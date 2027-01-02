// Connect the WhatsApp API needs the Custom public link (Meta's callback is set once). The owner alone may allow the
// temporary address for a check of his own: `hoprig desk api-check` asks Desk over its local socket (local route POST
// /local/api-check, the local key), never from a page. The allowance is in Desk's memory for that one address: it ends
// when the address changes, and while it is on an API number says that Meta's messages stop when the address changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hdac-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { kit, API_TOKEN, APP_SECRET } = await import('./kit.mjs');
const { callDesk, TO_DESK } = await import('../../../src/desk/localapi.mjs');

const FIRST = 'https://first-words.trycloudflare.com';
const OTHER = 'https://other-words.trycloudflare.com';
const MINUTE = 60_000;
const connect = (k, cookie) => k.call('POST', '/api/numbers/api', { cookie, body: { label: 'Shop API', phoneNumberId: '1234567890', token: API_TOKEN, appSecret: APP_SECRET } });
const refused = async (k, cookie) => {
  const r = await connect(k, cookie);
  return [r.status, r.json && r.json.error];
};
const allow = (k, on = true) => callDesk('POST /local/api-check', { on }, { key: k.key, socket: k.socket });

test('the allowance is a local route of hoprig desk, not a route of the pages', async () => {
  assert.ok(Object.hasOwn(TO_DESK, 'POST /local/api-check'));
  const k = await kit(tmp, { address: { url: FIRST, kind: 'temporary' } });
  try {
    const owner = await k.owner();
    assert.equal((await k.call('POST', '/local/api-check', { cookie: owner, body: { on: true } })).status, 404, 'the public listener has no such route');
    await assert.rejects(callDesk('POST /local/api-check', { on: true }, { key: 'x'.repeat(43), socket: k.socket }), 'without the local key it is refused');
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link'], 'still refused');
  } finally {
    await k.close();
  }
});

test('by default the temporary address is refused; the owner allowance lets the owner connect and the number says so', async () => {
  const k = await kit(tmp, { address: { url: FIRST, kind: 'temporary' } });
  try {
    const owner = await k.owner();
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link'], 'off by default');
    assert.deepEqual(await allow(k), { state: 'on', url: FIRST });
    const r = await connect(k, owner);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.callback, `${FIRST}/hook/whatsapp/${r.json.number.id}`);
    assert.equal(r.json.number.temporary, true, 'the answer says the number is on the temporary address');
    const list = await k.call('GET', '/api/numbers', { cookie: owner });
    assert.equal(list.json.numbers.find((n) => n.id === r.json.number.id).temporary, true);
    assert.ok(k.logs.includes('desk: the owner allowed the API on the temporary address, for a check'));
    // off ends it at once
    assert.deepEqual(await allow(k, false), { state: 'off' });
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link']);
  } finally {
    await k.close();
  }
});

test('a member cannot connect the API, even while the owner allowance is on', async () => {
  const k = await kit(tmp, { address: { url: FIRST, kind: 'temporary' } });
  try {
    const owner = await k.owner();
    const { cookie } = await k.member('p_ravi', owner);
    assert.equal((await allow(k)).state, 'on');
    assert.equal((await connect(k, cookie)).status, 403);
    assert.equal((await k.call('GET', '/api/numbers', { cookie })).status, 403);
  } finally {
    await k.close();
  }
});

test('the allowance ends by itself when the temporary address changes, and does not come back with the old one', async () => {
  const address = { url: FIRST, kind: 'temporary' };
  const k = await kit(tmp, { address });
  try {
    const owner = await k.owner();
    assert.equal((await allow(k)).state, 'on');
    assert.equal((await connect(k, owner)).status, 200);
    address.url = OTHER; // Inbox started again behind a new quick tunnel
    k.now.t += 2 * MINUTE; // past Inbox's one-minute look at its address
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link']);
    assert.ok(k.logs.includes('desk: the API on the temporary address ended: the address changed'));
    address.url = FIRST;
    k.now.t += 2 * MINUTE;
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link'], 'the old address does not bring it back');
    assert.deepEqual(await allow(k), { state: 'on', url: FIRST }, 'the owner may allow it again');
  } finally {
    await k.close();
  }
});

test('with the Custom public link nothing is needed; with no temporary address nothing is allowed', async () => {
  const custom = await kit(tmp);
  try {
    assert.deepEqual(await allow(custom), { state: 'custom' });
    const owner = await custom.owner();
    const r = await connect(custom, owner);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.number.temporary, false, 'a number on the Custom link is not on the temporary address');
  } finally {
    await custom.close();
  }
  const none = await kit(tmp, { address: { kind: 'none' } });
  try {
    assert.deepEqual(await allow(none), { state: 'none' });
    const owner = await none.owner();
    assert.deepEqual(await refused(none, owner), [409, 'needs-custom-link']);
  } finally {
    await none.close();
  }
});

test('a number connected on the Custom link says, while Inbox has the temporary address, that Meta stops until the Custom link is back; never for a check only', async () => {
  const address = { url: 'https://pc-desk.example.test', kind: 'custom' };
  const k = await kit(tmp, { address });
  try {
    const owner = await k.owner();
    const r = await connect(k, owner);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.number.temporary, r.json.number.customGone], [false, false], 'on the Custom link: nothing to say');
    const flags = async () => {
      k.now.t += 2 * MINUTE; // past Inbox's one-minute look at its address
      const n = (await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers.find((x) => x.id === r.json.number.id);
      return [n.temporary, n.customGone];
    };
    Object.assign(address, { url: FIRST, kind: 'temporary' }); // the owner turned the link to Temporary
    assert.deepEqual(await flags(), [false, true], 'Meta posts to the Custom address: stopped until it is back, not a check');
    Object.assign(address, { url: null, kind: 'none' });
    assert.deepEqual(await flags(), [false, true]);
    Object.assign(address, { url: 'https://pc-desk.example.test', kind: 'custom' });
    assert.deepEqual(await flags(), [false, false], 'the Custom link is back');
    // The dashboard does not answer for its address (it restarts): not known is not "no Custom link", so no line.
    address.down = true;
    assert.deepEqual(await flags(), [false, false], 'an address read that failed says nothing');
    address.down = false;
    assert.deepEqual(await flags(), [false, false]);
    // A member who sees the number gets the same record (the owner's event table is read for him by Desk).
    await k.call('POST', `/api/numbers/${r.json.number.id}`, { cookie: owner, body: { seenBy: 'team' } });
    const { cookie } = await k.member('p_ravi', owner);
    const me = await k.call('GET', '/api/me', { cookie });
    assert.equal(me.status, 200, me.text);
    assert.equal(me.json.numbers.find((x) => x.id === r.json.number.id).customGone, false);
  } finally {
    await k.close();
  }
});

test('a number connected for a check says so only while Inbox has the temporary address; Connect reads the address fresh', async () => {
  const address = { url: FIRST, kind: 'temporary' };
  const k = await kit(tmp, { address });
  try {
    const owner = await k.owner();
    assert.equal((await allow(k)).state, 'on');
    const r = await connect(k, owner);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.number.temporary, r.json.number.customGone], [true, false]);
    // The temporary address changed a moment ago, inside Desk's one-minute look: Connect asks again and refuses.
    address.url = OTHER;
    assert.deepEqual(await refused(k, owner), [409, 'needs-custom-link'], 'no callback on an address that is gone');
    Object.assign(address, { url: 'https://pc-desk.example.test', kind: 'custom' });
    k.now.t += 2 * MINUTE;
    const n = (await k.call('GET', '/api/numbers', { cookie: owner })).json.numbers.find((x) => x.id === r.json.number.id);
    assert.deepEqual([n.temporary, n.customGone], [false, false], 'on the Custom link now: its new callback is for Meta, said by api-check and the line before');
  } finally {
    await k.close();
  }
});
