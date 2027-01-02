// Desk's routes walked whole: Desk answers exactly the route list of
// src/desk/routes.list.mjs; every route walked as a person who sees no number returns nothing of a number and changes nothing; the
// owner's routes refuse a member; without a sign-in only the public routes answer; no answer carries a token, a
// secret or the local key; every answer carries the security headers. The fake transport plays both kinds
// of number; everything is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd3r-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// The core's routes only: a feature's own are walked by that feature's tests.
const { CORE: { ROUTES }, RECORDS } = await import('../../../src/desk/routes.list.mjs');
const { HANDLERS } = await import('../../../src/desk/routes.mjs');
const { SECURITY_HEADERS } = await import('../../../src/desk/server.mjs');
const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { kit, sample, API_TOKEN, APP_SECRET } = await import('./kit.mjs');
const { fakePerson } = await import('../fakes/transport.mjs');

const SECRET = 'SECRETTEXT';

/** A desk with both kinds of number, direct chats, a group, history, media and a draft card, all seen by the owner only. */
async function seeded() {
  const k = await kit(tmp);
  const owner = await k.owner();
  const link = await k.call('POST', '/api/numbers/link', { cookie: owner, body: { label: 'Shop QR' } });
  assert.equal(link.status, 200, link.text);
  const n1 = link.json.number;
  const t1 = k.fakes.get(n1);
  await t1.scan();
  await t1.inbound({ text: `${SECRET} dm price please`, person: 1 });
  await t1.inbound({ text: `${SECRET} second contact`, person: 2, media: 'image/png' });
  await t1.inbound({ group: true, text: `${SECRET} group hello`, person: 4 });
  await t1.history(3);
  const api = await k.call('POST', '/api/numbers/api', { cookie: owner, body: { label: 'Shop API', phoneNumberId: '1234567890', token: API_TOKEN, appSecret: APP_SECRET } });
  assert.equal(api.status, 200, api.text);
  const n2 = api.json.number.id;
  await k.fakes.get(n2).inbound({ text: `${SECRET} via api`, person: 3 });
  const sys = k.store.view(SYSTEM);
  const chats = sys.all('SELECT id, kind, thread, contact_id, number_id FROM chat WHERE number_id IN (SELECT id FROM seen) ORDER BY last_at');
  const dm = chats.find((c) => c.number_id === n1 && c.thread === fakePerson(1).externalId);
  const other = chats.find((c) => c.number_id === n1 && c.thread === fakePerson(2).externalId);
  const group = chats.find((c) => c.kind === 'group');
  const media = sys.get("SELECT message.id FROM message JOIN chat ON chat.id = message.chat_id WHERE message.media IS NOT NULL AND chat.number_id IN (SELECT id FROM seen)").id;
  sys.run("INSERT INTO card (id, kind, chat_id, body, made_by, created_at, expires_at) SELECT 'k_card0001', 'draft', ?, 'Our price list is on the way', 'tia', ?, ? WHERE EXISTS (SELECT 1 FROM seen)", dm.id, k.now(), k.now() + 600_000);
  const ravi = await k.member('p_ravi', owner);
  const ids = {
    numbers: [n1, n2], chats: chats.map((c) => c.id), contacts: [...new Set(chats.map((c) => c.contact_id).filter(Boolean))],
    messages: sys.all('SELECT message.id FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.number_id IN (SELECT id FROM seen)').map((r) => r.id),
  };
  const params = { chat: dm.id, card: 'k_card0001', media, contact: dm.contact_id, undo: 'u_none0000', rule: 'r_none0000', number: n1, person: 'p_sita', device: 'd_none0000' };
  return { k, owner, ravi, n1, n2, dm, other, group, ids, params };
}

const fill = (route, params) => route.path.replace(/:([a-z]+)/g, (_, n) => encodeURIComponent(params[n]));
/** The request of a route: its path filled, the smallest body its shape takes (a few given whole). */
function requestOf(route, s) {
  const p = fill(route, s.params);
  const q = route.query ? `?${new URLSearchParams(Object.fromEntries(Object.entries(sample(route.query, RECORDS)).map(([a, b]) => [a, String(b)])))}` : '';
  const special = {
    send: { key: 'walk-1', text: 'hello' },
    merge: { with: s.other.contact_id },
    'card-send': { key: 'walk-2' },
    'contact-delete': { confirm: true },
    'data-delete': { computer: 'not-this-one' },
  };
  if (route.name === 'upload') return { method: 'POST', path: p, raw: 'made-up file', headers: { 'content-type': 'text/plain' } };
  if (route.name === 'hook') return { method: 'POST', path: p, raw: '{}', headers: { 'content-type': 'application/json' } };
  const body = route.body === null ? undefined : special[route.name] ?? sample(route.body, RECORDS);
  return { method: route.method, path: `${p}${q}`, body };
}
// Walk order: what ends a sign-in or deletes comes last.
const LAST = ['contact-delete', 'number-unlink', 'person-remove', 'device-end', 'data-delete', 'signout'];
const ordered = [...ROUTES.filter((r) => !LAST.includes(r.name)), ...LAST.map((n) => ROUTES.find((r) => r.name === n))];

// The headers Desk must send, held here and not read from the module, so a header dropped there fails here.
const WANT_CSP = ["default-src 'self'", "script-src 'self'", "img-src 'self' blob:", "object-src 'none'", "frame-ancestors 'none'"];
const MUST = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
test('the security headers hold: the CSP whole, nosniff, no framing, no referrer, nothing kept', () => {
  const csp = SECURITY_HEADERS['content-security-policy'].split(';').map((x) => x.trim());
  for (const part of WANT_CSP) assert.ok(csp.includes(part), part);
  for (const [k, v] of Object.entries(MUST)) assert.equal(SECURITY_HEADERS[k], v, k);
});
function headersHeld(r, where) {
  for (const [k, v] of Object.entries(MUST)) assert.equal(r.headers[k], v, `${where}: ${k}`);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (k === 'content-security-policy') {
      assert.ok(r.headers[k] === v || /^sandbox; default-src 'none'/.test(r.headers[k] || ''), `${where}: ${k}`);
    } else assert.equal(r.headers[k], v, `${where}: ${k}`);
  }
}
/** What the store holds of the numbers' rows, to see that a walk changed nothing. */
const dump = (k) => JSON.stringify(['number', 'contact', 'identity', 'chat', 'message', 'card', 'outbox'].map((t) => k.store.view(SYSTEM).all(`SELECT * FROM ${t} WHERE ${t === 'contact' ? "id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen)) OR id NOT IN (SELECT id FROM seen)" : t === 'number' ? 'id IN (SELECT id FROM seen)' : t === 'message' || t === 'card' || t === 'outbox' ? 'chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))' : 'number_id IN (SELECT id FROM seen)'} ORDER BY rowid`)));

test('Inbox answers exactly the route list: a handler per route, nothing else, and any other request is 404', async () => {
  assert.deepEqual(Object.keys(HANDLERS).sort(), ROUTES.map((r) => r.name).sort());
  // The core's 61 routes: the 59 of the first list, number-token and page-module. A feature's own come on top.
  assert.equal(ROUTES.length, 61);
  const k = await kit(tmp);
  try {
    const owner = await k.owner();
    for (const [m, p] of [['GET', '/api/nothing'], ['GET', '/api/inbox/x'], ['DELETE', '/api/rules'], ['GET', '/api/numbers/link'], ['GET', '//evil.test/api/me'], ['GET', '/api/chats/not-an-id'], ['GET', '/.env'], ['PUT', '/api/me']]) {
      const r = await k.call(m, p, { cookie: owner });
      assert.equal(r.status, 404, `${m} ${p}`);
      headersHeld(r, `${m} ${p}`);
    }
  } finally {
    await k.close();
  }
});

test('without a sign-in only the public routes answer; the hook answers without a cookie', async () => {
  const s = await seeded();
  try {
    for (const route of ROUTES) {
      const q = requestOf(route, s);
      const r = await s.k.call(q.method, q.path, q);
      headersHeld(r, route.name);
      // The sign-in itself answers 401 to a token that is not one; every other public route answers without one.
      if (route.name === 'signin') assert.deepEqual([r.status, r.json.error], [401, 'link-used-or-old']);
      else if (route.who === 'public') assert.notEqual(r.status, 401, route.name);
      else assert.equal(r.status, 401, `${route.name} answered ${r.status} without a sign-in`);
    }
    const hand = await s.k.call('GET', `/hook/whatsapp/${s.n2}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=12345`);
    assert.equal(hand.status, 200);
    assert.equal(hand.text, '12345');
    const hook = await s.k.call('POST', `/hook/whatsapp/${s.n2}`, { raw: '{}', headers: { 'content-type': 'application/json', origin: 'https://graph.example.test' } });
    assert.equal(hook.status, 200, 'Meta posts from no page of Inbox: the hook takes it');
    // A bad cookie is no sign-in either.
    assert.equal((await s.k.call('GET', '/api/me', { cookie: `desk_s=${'a'.repeat(43)}` })).status, 401);
  } finally {
    await s.k.close();
  }
});

test('every route walked as a person who sees no number returns nothing of a number and changes nothing', async () => {
  const s = await seeded();
  try {
    const before = dump(s.k);
    const forbidden = [...s.ids.numbers, ...s.ids.chats, ...s.ids.contacts, ...s.ids.messages, 'k_card0001', SECRET, 'Shop QR', 'Shop API', 'Test Group', 'Test Person',
      ...[1, 2, 3, 4].map((i) => fakePerson(i).phone), ...[1, 2, 3, 4].map((i) => fakePerson(i).externalId)];
    let walked = 0;
    for (const route of ordered) {
      if (route.name === 'signout') continue;
      const q = requestOf(route, s);
      const r = await s.k.call(q.method, q.path, { ...q, cookie: s.ravi.cookie });
      walked += 1;
      headersHeld(r, route.name);
      if (route.who === 'owner') assert.equal(r.status, 403, `${route.name} is the owner's: ${r.status}`);
      const seen = `${r.text}\n${JSON.stringify({ ...r.headers, 'set-cookie': undefined })}`;
      for (const f of forbidden) assert.ok(!seen.includes(f), `${route.name} (${r.status}) answered something of a number: ${f}`);
    }
    assert.equal(walked, ROUTES.length - 1);
    const me = await s.k.call('GET', '/api/me', { cookie: s.ravi.cookie });
    assert.deepEqual(me.json.numbers, []);
    assert.equal(me.json.me.role, 'member');
    assert.equal(dump(s.k), before, 'the walk changed no row of a number');
    // The proof is not empty: once the owner shares the QR number, the same person sees its chats (and still not the API number's).
    const share = await s.k.call('POST', `/api/numbers/${s.n1}`, { cookie: s.owner, body: { seenBy: 'team' } });
    assert.equal(share.status, 200);
    const inbox = await s.k.call('GET', '/api/inbox?show=all', { cookie: s.ravi.cookie });
    assert.ok(inbox.json.rows.length >= 3, inbox.text);
    assert.ok(inbox.json.rows.every((row) => row.number === s.n1));
    assert.ok(!inbox.text.includes('via api'));
    assert.equal((await s.k.call('GET', `/api/chats/${s.dm.id}`, { cookie: s.ravi.cookie })).status, 200);
    const api = s.k.store.view(SYSTEM).get("SELECT id FROM chat WHERE number_id = ? AND number_id IN (SELECT id FROM seen)", s.n2).id;
    assert.equal((await s.k.call('GET', `/api/chats/${api}`, { cookie: s.ravi.cookie })).status, 404);
  } finally {
    await s.k.close();
  }
});

test('a member cannot approve a rule, send a template, or reach any owner route, even on a number he sees', async () => {
  const s = await seeded();
  try {
    await s.k.call('POST', `/api/numbers/${s.n1}`, { cookie: s.owner, body: { seenBy: 'team' } });
    const approve = await s.k.call('POST', '/api/rules/r_none0000/approve', { cookie: s.ravi.cookie, body: { version: 1, hash: 'x' } });
    assert.equal(approve.status, 403);
    assert.equal(approve.json.error, 'owner-only');
    const tpl = await s.k.call('POST', `/api/chats/${s.dm.id}/template`, { cookie: s.ravi.cookie, body: { key: 'k', name: 'hello_world', language: 'en_US', params: [] } });
    assert.equal(tpl.status, 403);
    assert.ok(!s.k.calls.some((c) => String(c.route).startsWith('rules.')), 'the rules part was never reached');
    assert.equal(s.k.store.view(SYSTEM).get('SELECT count(*) AS c FROM outbox WHERE number_id IN (SELECT id FROM seen)').c, 0);
    for (const route of ROUTES.filter((r) => r.who === 'owner')) {
      const q = requestOf(route, s);
      assert.equal((await s.k.call(q.method, q.path, { ...q, cookie: s.ravi.cookie })).status, 403, route.name);
    }
    // The owner reaches the same rule route, and the part sees him.
    const own = await s.k.call('POST', '/api/rules/r_none0000/approve', { cookie: s.owner, body: { version: 1, hash: 'x' } });
    assert.equal(own.status, 200, own.text);
    assert.deepEqual(s.k.calls.filter((c) => c.route === 'rules.approve').map((c) => c.by), ['owner']);
  } finally {
    await s.k.close();
  }
});

test('no route answers a token, a secret or the local key: every route walked as the owner', async () => {
  const s = await seeded();
  try {
    const ticket = await (await import('../../../src/desk/localapi.mjs')).callDesk('POST /local/ticket', {}, { key: s.k.key, socket: s.k.socket });
    const secrets = [s.k.key, API_TOKEN, APP_SECRET, s.ravi.token, ticket.ticket, s.ravi.cookie.split('=')[1], s.owner.split('=')[1]];
    const statuses = {};
    for (const route of ordered) {
      const q = requestOf(route, s);
      const r = await s.k.call(q.method, q.path, { ...q, cookie: s.owner });
      statuses[route.name] = r.status;
      headersHeld(r, route.name);
      const seen = `${r.text}\n${JSON.stringify(r.headers)}`;
      for (const v of secrets) assert.ok(!seen.includes(v), `${route.name} answered a secret`);
      assert.notEqual(r.status, 500, `${route.name}: ${r.text}`);
    }
    // The owner's walk reached the routes for real (not all refused by their shapes).
    for (const name of ['inbox', 'chat', 'contact', 'numbers', 'people', 'settings', 'export', 'search', 'me', 'send', 'card-send', 'merge']) assert.equal(statuses[name], 200, name);
  } finally {
    await s.k.close();
  }
});
