// Follow-ups, consent, CSV import, segments, template campaigns, the first message on a QR number and the overview on
// the running server, with the fake numbers. The clock is the test's; every phone is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-grow-')));
const home = path.join(tmp, 'h');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'c'), HOPRIG_STATE_DIR: path.join(home, 's') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { SYSTEM } = await import('../../../src/desk/store.mjs');
const { outboxAllowed } = await import('../../../src/desk/approve.mjs');
const { callDesk } = await import('../../../src/desk/localapi.mjs');
const { kit, clock } = await import('../server/kit.mjs');
const { afterIngest } = await import('../../../src/desk/inbound.mjs');
const follow = await import('../../../src/desk/grow/followups.mjs');
const campaigns = await import('../../../src/desk/grow/campaigns.mjs');
const { contactsOf } = await import('../../../src/desk/grow/csv.mjs');
const { afterQuiet, inSpan, dayStart } = await import('../../../src/desk/grow/when.mjs');

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 11, 21, 12);
const SETTINGS = { quietOn: true, quietFrom: '21:00', quietTo: '09:00', zone: 'UTC', standingOn: false, standingHours: 2, standingText: '', standingNumbers: [], firstOn: false, firstPerDay: 2 };
const tick = () => new Promise((r) => setTimeout(r, 25));

async function seeded(kind = 'api') {
  const k = await kit(tmp, { features: null, now: clock(NOON) });
  const owner = await k.owner();
  // An opt-out word is marked by the rules' step after an event (the kit has none of its own).
  k.desk.parts.onIngest = (result) => afterIngest(k.desk.store, result, { call: k.desk.dashboard, now: k.now() });
  const number = await k.desk.addAccount({ kind, label: 'Shop' });
  const t = k.fakes.get(number);
  if (kind === 'qr') await t.scan();
  const get = async (url, cookie = owner) => (await k.call('GET', url, { cookie })).json;
  const post = (url, body = {}, cookie = owner) => k.call('POST', url, { cookie, body });
  const say = async (person, text) => {
    k.now.t += 1000;
    await t.inbound({ person, text });
    await tick();
  };
  const chatOf = async (name) => (await get('/api/inbox')).rows.find((r) => r.name === name)?.chat;
  const settings = (more = {}) => post('/api/grow/settings', { ...SETTINGS, ...more });
  await settings();
  const sys = k.desk.store.view(SYSTEM);
  const followups = () => sys.all("SELECT state, json_extract(data, '$.why') AS why, due_at FROM followup WHERE chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY rowid").map((r) => ({ ...r }));
  const reply = async (chat, text) => {
    k.now.t += 1000;
    await post(`/api/chats/${chat}/send`, { key: `k${k.now.t}`, text });
    await tick();
  };
  return { k, owner, number, t, get, post, say, reply, chatOf, settings, sys, followups };
}

test('clock words: spans over midnight, the end of quiet hours, the day\'s start', () => {
  const q = { from: '21:00', to: '09:00' };
  assert.equal(inSpan(Date.UTC(2026, 0, 1, 22), q, 'UTC'), true);
  assert.equal(inSpan(Date.UTC(2026, 0, 1, 9), q, 'UTC'), false);
  assert.equal(afterQuiet(Date.UTC(2026, 0, 1, 22, 30), q, 'UTC'), Date.UTC(2026, 0, 2, 9));
  assert.equal(afterQuiet(NOON, q, 'UTC'), NOON);
  assert.equal(afterQuiet(NOON, null, 'UTC'), NOON);
  assert.equal(dayStart(NOON + 61_500, 'UTC'), Date.UTC(2026, 11, 21));
  assert.equal(dayStart(Date.UTC(2026, 0, 1, 20), 'Asia/Kolkata'), Date.UTC(2026, 0, 1, 18, 30));
});

test('a contact list: header or order, quotes, doubles and national numbers left out', () => {
  assert.deepEqual(contactsOf('name,phone,proof\n"Rao, A",+91 99900 00001,"Said ""yes"""\nB,919990000001,\nC,09999000002,\n'), {
    rows: [{ phone: '919990000001', name: 'Rao, A', proof: 'Said "yes"' }], skipped: 2,
  });
  assert.deepEqual(contactsOf('919990000002;Bee').rows, [{ phone: '919990000002', name: 'Bee', proof: null }]);
});

test('a follow-up goes once after the silence, and any word of the contact stops it', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'price?');
    const chat = await s.chatOf('Test Person 1');
    await s.reply(chat, 'It is 10.');
    const made = await s.post(`/api/grow/chats/${chat}/followup`, { hours: 2, text: 'Still interested?' });
    assert.equal(made.status, 200);
    assert.equal(made.json.at, s.k.now() + 2 * HOUR);
    assert.equal((await s.get(`/api/chats/${chat}`)).chat.extra.grow.followups[0].text, 'Still interested?');
    follow.run(s.k.desk);
    assert.equal(s.t.sent.length, 1, 'not yet due');
    s.k.now.t = made.json.at;
    follow.run(s.k.desk);
    await tick();
    assert.equal(s.t.sent.at(-1).message.body, 'Still interested?');
    assert.equal(s.t.sent.at(-1).author, 'rule', 'paced as a rule\'s send');
    follow.run(s.k.desk);
    assert.equal(s.followups()[0].state, 'sent');

    await s.post(`/api/grow/chats/${chat}/followup`, { hours: 2, text: 'Again?' });
    await s.say(1, 'later');
    assert.deepEqual(s.followups().map((f) => [f.state, f.why]), [['sent', null], ['stopped', 'replied']]);
    s.k.now.t += 3 * HOUR;
    follow.run(s.k.desk);
    await tick();
    assert.equal(s.t.sent.length, 2);
  } finally {
    await s.k.close();
  }
});

test('quiet hours put a follow-up off; one past the reply window, cancelled or after a STOP never goes', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'hi');
    const chat = await s.chatOf('Test Person 1');
    // 12:00 + 10 h is quiet: it moves to 09:00 tomorrow, inside the 24 h window.
    const made = await s.post(`/api/grow/chats/${chat}/followup`, { hours: 10, text: 'Morning' });
    assert.equal(made.json.at, Date.UTC(2026, 11, 22, 9));
    assert.equal((await s.post(`/api/grow/chats/${chat}/followup`, { hours: 30, text: 'Too late' })).json.error, 'window-later');
    assert.equal((await s.post(`/api/grow/followups/${made.json.followup}/cancel`)).status, 200);
    assert.equal(s.followups()[0].why, 'cancelled');
    await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'x' });
    await s.say(1, 'STOP');
    assert.equal((await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'x' })).json.error, 'grow-stopped');
    s.k.now.t += 2 * HOUR;
    follow.run(s.k.desk);
    await tick();
    assert.equal(s.t.sent.length, 0);
  } finally {
    await s.k.close();
  }
});

test('the standing follow-up: only after it is on, once per silence, and off stops what waits', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'hi');
    const chat = await s.chatOf('Test Person 1');
    await s.reply(chat, 'Hello');
    s.k.now.t += 1000;
    assert.equal((await s.settings({ standingOn: true, standingText: 'Did you see this?' })).json.error, 'grow-standing');
    assert.equal((await s.settings({ standingOn: true, standingText: 'Did you see this?', standingNumbers: [s.number] })).status, 200);
    s.k.now.t += 3 * HOUR;
    assert.equal(follow.scan(s.k.desk), 0, 'what was said before it was on is left alone');
    await s.say(1, 'one more question');
    await s.reply(chat, 'Answer');
    assert.equal(follow.scan(s.k.desk), 0, 'too early');
    s.k.now.t += 13 * HOUR; // the person's hold has ended; 04:00 is quiet
    s.k.now.t = Date.UTC(2026, 11, 22, 10);
    assert.equal(follow.scan(s.k.desk), 1);
    assert.equal(follow.scan(s.k.desk), 0, 'once');
    follow.run(s.k.desk);
    await tick();
    assert.equal(s.t.sent.at(-1).message.body, 'Did you see this?');
  } finally {
    await s.k.close();
  }
});

async function campaign(s, more = {}) {
  const made = await s.post('/api/grow/campaigns', { number: s.number, name: 'Offer', template: 'hello_world', language: 'en_US', params: [], dailyLimit: 2, from: '10:00', to: '18:00', ...more });
  assert.equal(made.status, 200, made.text);
  return made.json.id;
}

test('a campaign goes only to who agreed, inside its window and daily limit, and stops for STOP and pause', async () => {
  const s = await seeded();
  try {
    const csv = 'phone,name\n919990000011,One\n919990000012,Two\n919990000013,Three\n919990000014,Four';
    assert.deepEqual((await s.post('/api/grow/import', { number: s.number, csv })).json, { added: 4, known: 0, skipped: 0, agreed: 0 });
    assert.equal((await s.get('/api/inbox')).rows.length, 0, 'an imported contact is no chat of the inbox');
    const id = await campaign(s);
    assert.equal((await s.post(`/api/grow/campaigns/${id}/start`)).json.error, 'grow-nobody');
    assert.deepEqual((await s.post('/api/grow/import', { number: s.number, csv, proof: 'Ticked the box at the counter' })).json, { added: 0, known: 4, skipped: 0, agreed: 4 });
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].audience, 4);
    assert.equal((await s.post(`/api/grow/campaigns/${id}/start`)).status, 200);
    await tick();
    assert.deepEqual(s.t.sent.map((x) => x.message.template.name), ['hello_world', 'hello_world'], 'the daily limit');
    campaigns.tick(s.k.desk);
    await tick();
    assert.equal(s.t.sent.length, 2);
    s.k.now.t = Date.UTC(2026, 11, 22, 8);
    assert.equal(campaigns.tick(s.k.desk), 0, 'before its window');

    // One who has not had it says STOP before his turn: nothing goes to him.
    const got = new Set(s.t.sent.map((x) => x.chat.thread));
    const phone = ['11', '12', '13', '14'].map((n) => `9199900000${n}`).find((p) => !got.has(p));
    await s.t.inbound({ person: { externalId: 'IN.BSUID.9', phone, name: 'Stopper' }, text: 'STOP' });
    await tick();
    assert.equal((await s.get('/api/inbox')).rows.length, 3, 'the two written to and one chat of him, not two');
    s.k.now.t = Date.UTC(2026, 11, 22, 11);
    campaigns.tick(s.k.desk);
    await tick();
    assert.ok(!s.t.sent.some((x) => x.chat.thread === phone || x.chat.thread === 'IN.BSUID.9'));
    campaigns.tick(s.k.desk);
    const c = (await s.get('/api/grow/campaigns')).campaigns[0];
    assert.deepEqual([c.state, c.sent, c.failed], ['done', 3, 1]);
  } finally {
    await s.k.close();
  }
});

test('pause takes back what has not gone, and Start sends the rest once', async () => {
  const s = await seeded();
  try {
    await s.post('/api/grow/import', { number: s.number, csv: '919990000041\n919990000042\n919990000043', proof: 'form' });
    const id = await campaign(s, { dailyLimit: 1 });
    await s.post(`/api/grow/campaigns/${id}/start`);
    await tick();
    assert.equal((await s.post(`/api/grow/campaigns/${id}/pause`)).status, 200);
    s.k.now.t += 24 * HOUR;
    assert.equal(campaigns.tick(s.k.desk), 0);
    await s.post(`/api/grow/campaigns/${id}/start`);
    await tick();
    assert.equal(s.t.sent.length, 2);
    assert.equal(new Set(s.t.sent.map((x) => x.chat.thread)).size, 2);
  } finally {
    await s.k.close();
  }
});

test('an edit makes a campaign a draft, who got it is not written to again, and a test send is one press', async () => {
  const s = await seeded();
  try {
    await s.post('/api/grow/import', { number: s.number, csv: '919990000021,One', proof: 'form' });
    const id = await campaign(s);
    await s.post(`/api/grow/campaigns/${id}/start`);
    await tick();
    assert.equal(s.t.sent.length, 1);
    await campaign(s, { id, name: 'Offer 2' });
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].state, 'draft');
    assert.equal((await s.post(`/api/grow/campaigns/${id}/start`)).json.error, 'grow-nobody');
    assert.equal((await s.post(`/api/grow/campaigns/${id}/test`, { phone: '+91 99900 00099' })).status, 200);
    await tick();
    assert.equal(s.t.sent.length, 2);
    assert.equal((await s.post(`/api/grow/campaigns/${id}/delete`)).status, 200);
    assert.deepEqual((await s.get('/api/grow/campaigns')).campaigns, []);
  } finally {
    await s.k.close();
  }
});

test('segments filter the people; consent on a chat; a template that is not there is refused', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'hi');
    const chat = await s.chatOf('Test Person 1');
    assert.equal((await s.get(`/api/chats/${chat}`)).chat.extra.grow.agreed, false);
    assert.equal((await s.post(`/api/grow/chats/${chat}/consent`, { given: true })).json.error, 'grow-proof');
    await s.post(`/api/grow/chats/${chat}/consent`, { given: true, proof: 'asked to get news' });
    assert.equal((await s.get(`/api/chats/${chat}`)).chat.extra.grow.agreed, true);
    await s.post('/api/grow/segments', { name: 'Won', stages: ['won'] });
    const [segment] = (await s.get('/api/grow/segments')).segments;
    const id = await campaign(s, { segment: segment.id });
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].audience, 0);
    await campaign(s, { id });
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].audience, 1);
    await s.post(`/api/grow/chats/${chat}/consent`, { given: false });
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].audience, 0);
    await campaign(s, { id, template: 'nope' });
    assert.equal((await s.post(`/api/grow/campaigns/${id}/start`)).json.error, 'grow-template');
  } finally {
    await s.k.close();
  }
});

test('a first message on a QR number: off by default, one press per person, inside the caps and the day', async () => {
  const s = await seeded('qr');
  try {
    const first = (phone, key) => s.post('/api/grow/first', { key, number: s.number, phone, text: 'Namaste' });
    assert.equal((await first('919990000031', 'a')).json.error, 'grow-first-off');
    await s.settings({ firstOn: true });
    assert.deepEqual(await s.get('/api/grow/first'), { on: true, left: 2 });
    const ok = await first('919990000031', 'a');
    assert.equal(ok.status, 200, ok.text);
    await tick();
    assert.equal(s.t.sent[0].chat.thread, '919990000031@s.whatsapp.net');
    assert.equal((await first('919990000031', 'a')).json.chat, ok.json.chat, 'the same press again sends nothing');
    assert.equal((await first('919990000032', 'b')).json.error, 'grow-first-wait');
    s.k.now.t += 30_000;
    assert.equal((await first('919990000031', 'c')).json.error, 'grow-first-known');
    assert.equal((await first('919990000032', 'b')).status, 200);
    s.k.now.t += 30_000;
    assert.equal((await first('919990000033', 'd')).json.error, 'grow-first-cap');
    s.k.now.t = Date.UTC(2026, 11, 22, 22);
    assert.equal((await first('919990000033', 'd')).json.error, 'grow-first-time');
    // A person's own send cannot pose as a first message: his key is his.
    assert.equal(s.sys.get("SELECT count(*) AS c FROM outbox WHERE key LIKE 'first:%' AND number_id IN (SELECT id FROM seen)").c, 2);
    // He answers under another id: still one chat.
    await s.t.inbound({ person: { externalId: '555@lid', phone: '919990000031', name: 'Asha' }, text: 'Haan' });
    await tick();
    const rows = (await s.get('/api/inbox')).rows.filter((r) => r.name === 'Asha');
    assert.equal(rows.length, 1);
    assert.equal((await s.get(`/api/chats/${rows[0].chat}`)).messages.length, 2);
  } finally {
    await s.k.close();
  }
});

test('the overview counts; the owner\'s pages are closed to a member', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'hi');
    await s.say(2, 'hello');
    const chat = await s.chatOf('Test Person 1');
    s.k.now.t += 59_000;
    await s.reply(chat, 'Yes');
    s.k.desk.store.audit({ kind: 'tia', actor: 'tia', detail: { costMicros: 1500 } });
    const o = await s.get('/api/grow/overview');
    assert.deepEqual(o.funnel, { wrote: 2, answered: 1, talking: 0, won: 0, lost: 0 });
    assert.equal(o.waiting, 1);
    assert.equal(o.replies, 1);
    assert.equal(o.aiMicros, 1500);
    assert.deepEqual(o.sources, [{ label: 'Shop', channel: 'api', wrote: 2, answered: 1, won: 0 }]);
    const member = await s.k.member('p_ravi', s.owner);
    for (const url of ['/api/grow/overview', '/api/grow/campaigns', '/api/grow/settings', '/api/grow/segments']) assert.equal((await s.k.call('GET', url, { cookie: member.cookie })).status, 403, url);
    // A number he does not see: no follow-up there.
    assert.equal((await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'x' }, member.cookie)).status, 404);
  } finally {
    await s.k.close();
  }
});

test('a campaign message that meets quiet hours or the end of the window waits, and is not failed', async () => {
  const s = await seeded();
  try {
    await s.post('/api/grow/import', { number: s.number, csv: 'phone,name\n919990000021,One', proof: 'Ticked the box' });
    const id = await campaign(s);
    // Queued at noon, first tried after quiet hours began (the network was down, or the computer slept).
    const { outbox } = s.k.desk;
    s.k.desk.outbox = { ...outbox, kick() {} };
    await s.post(`/api/grow/campaigns/${id}/start`);
    s.k.now.t = Date.UTC(2026, 11, 21, 22);
    await outbox.runOnce();
    assert.equal(s.t.sent.length, 0);
    const row = s.sys.get("SELECT state, tries, error FROM outbox WHERE author = 'campaign' AND number_id IN (SELECT id FROM seen)");
    assert.deepEqual([row.state, row.tries, row.error], ['queued', 0, 'pace']);
  } finally {
    await s.k.close();
  }
});

test('after a restore nothing that waited goes by itself: the campaign is paused, the follow-up stops', async () => {
  const s = await seeded();
  try {
    await s.say(1, 'hi');
    const chat = await s.chatOf('Test Person 1');
    await s.post(`/api/grow/chats/${chat}/followup`, { hours: 1, text: 'Morning' });
    await s.post('/api/grow/import', { number: s.number, csv: 'phone,name\n919990000031,One', proof: 'Ticked the box' });
    const id = await campaign(s);
    s.k.desk.outbox = { ...s.k.desk.outbox, kick() {} };
    await s.post(`/api/grow/campaigns/${id}/start`);
    const feature = (await import('../../../src/desk/features/grow.mjs')).default;
    feature.restored(s.k.desk);
    assert.equal((await s.get('/api/grow/campaigns')).campaigns[0].state, 'paused');
    assert.deepEqual([s.followups()[0].state, s.followups()[0].why], ['stopped', 'restored']);
    assert.equal(s.sys.get("SELECT count(*) AS n FROM outbox WHERE state = 'queued' AND number_id IN (SELECT id FROM seen)").n, 0);
  } finally {
    await s.k.close();
  }
});

/** A standing follow-up switched on, with one chat due for it at 10:00. */
async function standing(s) {
  await s.say(1, 'hi');
  const chat = await s.chatOf('Test Person 1');
  await s.settings({ standingOn: true, standingText: 'Did you see this?', standingNumbers: [s.number] });
  await s.say(1, 'one more question');
  await s.reply(chat, 'Answer');
  s.k.now.t = Date.UTC(2026, 11, 22, 10);
  assert.equal(follow.scan(s.k.desk), 1);
}

test('a restore switches the standing follow-up off: what went since the backup is not known', async () => {
  const s = await seeded();
  try {
    await standing(s);
    await callDesk('POST /local/restored', {}, { key: s.k.key, socket: s.k.socket });
    assert.equal((await s.get('/api/grow/settings')).settings.standingOn, false);
    assert.equal(follow.scan(s.k.desk), 0);
  } finally {
    await s.k.close();
  }
});

test('a standing follow-up held back does not go on a number he has unticked since', async () => {
  const s = await seeded();
  try {
    await standing(s);
    const other = await s.k.desk.addAccount({ kind: 'api', label: 'Second' });
    s.k.desk.outbox = { ...s.k.desk.outbox, kick() {} };
    follow.run(s.k.desk);
    const { id } = s.sys.get("SELECT id FROM outbox WHERE author = 'followup' AND number_id IN (SELECT id FROM seen)");
    assert.equal(outboxAllowed(s.k.desk.store, id, s.k.now()), null);
    await s.settings({ standingOn: true, standingText: 'Did you see this?', standingNumbers: [other] });
    assert.equal(outboxAllowed(s.k.desk.store, id, s.k.now()), 'off');
  } finally {
    await s.k.close();
  }
});

test('a STOP counts at once, also while the step of another chat still waits for Tia', async () => {
  const s = await seeded();
  let free = () => {};
  try {
    const slow = new Promise((r) => { free = r; });
    const step = s.k.desk.parts.onIngest;
    let first = true;
    s.k.desk.parts.onIngest = async (result, ev) => {
      if (first) {
        first = false;
        await slow;
      }
      return step(result, ev);
    };
    await s.say(1, 'what is the price?');
    await s.say(2, 'STOP');
    assert.equal(s.sys.get("SELECT count(*) AS n FROM contact WHERE opted_out = 1 AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))").n, 1);
  } finally {
    free();
    await tick();
    await s.k.close();
  }
});
