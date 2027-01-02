// What must not leave this computer by itself, and which addresses a stranger's text may make Inbox ask.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-sec-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { kit, clock } = await import('./kit.mjs');
const follow = await import('../../../src/desk/grow/followups.mjs');
const { ruleBlocked, textHash } = await import('../../../src/desk/rules.mjs');
const { outsideUrl } = await import('../../../src/desk/social/http.mjs');
const { readFeed } = await import('../../../src/desk/posts/feed.mjs');

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 11, 21, 12);
const tick = () => new Promise((r) => setTimeout(r, 25));

async function seeded() {
  const k = await kit(tmp, { features: null, now: clock(NOON) });
  const owner = await k.owner();
  const number = await k.desk.addAccount({ kind: 'api', label: 'Shop' });
  const t = k.fakes.get(number);
  const post = (url, body = {}, cookie = owner) => k.call('POST', url, { cookie, body });
  await post('/api/grow/settings', { quietOn: false, quietFrom: '21:00', quietTo: '09:00', zone: 'UTC', standingOn: false, standingHours: 2, standingText: '', standingNumbers: [], firstOn: false, firstPerDay: 2 });
  const say = async (person, text) => {
    k.now.t += 1000;
    await t.inbound({ person, text });
    await tick();
    const chat = (await k.call('GET', '/api/inbox', { cookie: owner })).json.rows.find((r) => r.name === `Test Person ${person}`).chat;
    k.now.t += 1000;
    return chat;
  };
  const sys = k.desk.store.view(SYSTEM);
  const why = () => sys.all("SELECT state, json_extract(data, '$.why') AS why FROM followup WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))").map((r) => ({ ...r }));
  const error = () => sys.get("SELECT error FROM outbox WHERE author = 'followup' AND number_id IN (SELECT id FROM seen)")?.error;
  const due = async () => {
    k.now.t += 2 * HOUR;
    follow.run(k.desk);
    await k.desk.outbox.runOnce();
    await tick();
    follow.run(k.desk);
  };
  return { k, owner, number, t, post, say, sys, why, error, due };
}

test('a removed member\'s follow-up does not go', async () => {
  const s = await seeded();
  try {
    const chat = await s.say(1, 'price?');
    const ravi = await (await s.k.member('p_ravi', s.owner)).cookie;
    await s.post(`/api/numbers/${s.number}`, { seenBy: 'team' });
    assert.equal((await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'Still there?' }, ravi)).status, 200);
    await s.post('/api/people/p_ravi/remove');
    await s.due();
    assert.equal(s.t.sent.length, 0);
    assert.equal(s.error(), 'rejected');
  } finally {
    await s.k.close();
  }
});

test('a follow-up does not go to a phone that said STOP on another chat', async () => {
  const s = await seeded();
  try {
    const chat = await s.say(1, 'price?');
    const other = await s.say(2, 'hi');
    assert.equal((await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'Still there?' })).status, 200);
    // Person 2 is the same phone under another contact, and has said STOP.
    const contactOf = (id) => s.sys.get('SELECT contact_id AS c FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', id).c;
    const phone = s.sys.get('SELECT phone FROM identity WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', contactOf(chat)).phone;
    s.sys.run('UPDATE identity SET phone = ? WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', phone, contactOf(other));
    s.sys.run('UPDATE contact SET opted_out = 1 WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', contactOf(other));
    await s.due();
    assert.equal(s.t.sent.length, 0);
  } finally {
    await s.k.close();
  }
});

test('a rule for "every number" answers the WhatsApp numbers only; another account only when the rule names it', () => {
  const rule = { state: 'approved', on: true, deleted: false, text: 'Our price list.', file: null, textHash: textHash('Our price list.'), numbers: [], toWhom: 'everyone' };
  const at = (kind) => ruleBlocked(rule, { number: { id: 'n_1', kind }, contact: { isNew: false } });
  assert.deepEqual(['qr', 'api', 'email', 'telegram', 'hosted'].map(at), [null, null, 'number', 'number', 'number']);
  assert.equal(ruleBlocked({ ...rule, numbers: ['n_1'] }, { number: { id: 'n_1', kind: 'telegram' }, contact: {} }), null);
});

test('an outside address is never this computer, also with a trailing dot', () => {
  for (const u of ['https://localhost./x', 'https://api.localhost./x', 'https://printer.local./x', 'https://127.0.0.1./x', 'https://[::1]/x', 'http://example.test/x']) assert.equal(outsideUrl(u), null, u);
  assert.ok(outsideUrl('https://example.test./x'));
});

test('a feed\'s redirect never leads to this computer or to plain http', async () => {
  const real = globalThis.fetch;
  try {
    for (const to of ['http://127.0.0.1:1/admin', 'https://localhost/admin', 'http://example.test/feed']) {
      const asked = [];
      globalThis.fetch = async (url, o) => {
        asked.push(String(url));
        if (asked.length > 1) return new Response('<feed></feed>');
        assert.equal(o.redirect, 'manual');
        return new Response(null, { status: 302, headers: { location: to } });
      };
      await assert.rejects(readFeed('https://example.test/feed.xml'));
      assert.deepEqual(asked, ['https://example.test/feed.xml'], to);
    }
    globalThis.fetch = async (url) => (String(url).endsWith('/old') ? new Response(null, { status: 301, headers: { location: '/new' } }) : new Response('<feed><entry><id>1</id><title>v1</title></entry></feed>'));
    assert.equal((await readFeed('https://example.test/old'))[0].title, 'v1');
  } finally {
    globalThis.fetch = real;
  }
});
