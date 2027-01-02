// The server side of grow.list.mjs: follow-ups, consent, contact lists, segments, template campaigns, a first message on
// a QR number and the overview. The work is in src/desk/grow/. The tables are the core's (store.mjs): followup, consent,
// segment, campaign, campaign_recipient.
//
// Contacts merged by hand: a consent is not moved (the contact that stays must have agreed itself); a STOP is kept by
// the contact it was said on.
//
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import { queueOut } from '../outbox.mjs';
import { actorOf, chatSeen, hold, line, no, notFound, numberSeen, ownKey, queued } from '../routes.mjs';
import { channelOf } from '../channels/registry.mjs';
import { ID_PREFIX, newId, SYSTEM } from '../store.mjs';
import { adopt, chatFor, phoneStopped, saveSettings, SEEN_CHAT, SEEN_CONTACT, settingsOf, quietOf } from '../grow/base.mjs';
import * as campaigns from '../grow/campaigns.mjs';
import { contactsOf, phoneOf } from '../grow/csv.mjs';
import * as follow from '../grow/followups.mjs';
import { statsOf } from '../grow/stats.mjs';
import { CLOCK, dayStart, inSpan, knownZone } from '../grow/when.mjs';

const CAMPAIGN_CHANNEL = campaigns.CHANNEL;
export const FIRST_GAP_MS = 20_000;
export const FIRST_SPAN = Object.freeze({ from: '09:00', to: '21:00' });
const FIRST_KEY = 'first:';
const STAGES = ['new', 'talking', 'won', 'lost'];
const SEGMENT_MAX = 50;
const CAMPAIGN_MAX = 100;
const PARAMS_MAX = 20;

const word = (v) => v.replace(/\s+/g, ' ').trim();
const between = (n, a, b) => Number.isSafeInteger(n) && n >= a && n <= b;
const campaignsOn = (kind) => channelOf(kind)?.capabilities.campaigns === true;

function publicSettings(s) {
  const { standingHash, standingSince, ...shown } = s;
  return shown;
}

function endConsent(sys, contact, at) {
  sys.run(`UPDATE consent SET ended_at = ? WHERE contact_id = ? AND ended_at IS NULL AND contact_id IN (${SEEN_CONTACT})`, at, contact);
}
function giveConsent(sys, contact, proof, at, { again }) {
  const more = again ? 'UPDATE SET proof = excluded.proof, given_at = excluded.given_at, ended_at = NULL' : 'NOTHING';
  return Number(sys.run(
    `INSERT INTO consent (contact_id, channel, proof, given_at) SELECT ?, ?, ?, ? WHERE ? IN (${SEEN_CONTACT}) ON CONFLICT (contact_id, channel) DO ${more}`,
    contact, CAMPAIGN_CHANNEL, proof, at, contact,
  ).changes);
}

const campaignRow = (view, id) => view.get('SELECT * FROM campaign WHERE id = ? AND number_id IN (SELECT id FROM seen)', id) || notFound();

/** The number's approved templates; the campaign's must be one of them, with as many values. */
async function checkTemplate(desk, numberId, data) {
  const t = desk.transports.get(numberId);
  if (!t || typeof t.templates !== 'function') no(409, 'not-linked');
  const tpl = (await t.templates()).find((x) => x.name === data.template && x.language === data.language);
  if (!tpl) no(409, 'grow-template');
  if (tpl.params !== data.params.length) no(400, 'params');
}

function told(ctx, detail, number = null) {
  ctx.desk.store.audit({ kind: 'campaign', actor: actorOf(ctx.viewer), number, detail });
  ctx.desk.changed({ kind: 'campaign' }, null, { ownerOnly: true });
}

const handlers = {
  async 'grow-settings'({ desk }) {
    return { settings: publicSettings(settingsOf(desk.store)) };
  },

  async 'grow-settings-save'(ctx) {
    const { body, desk, view } = ctx;
    const was = settingsOf(desk.store);
    const text = body.standingText.trim();
    if (![body.quietFrom, body.quietTo].every((c) => CLOCK.test(c)) || !knownZone(body.zone)) no(400, 'grow-time');
    if (!between(body.standingHours, 1, 168) || !between(body.firstPerDay, 1, 20) || text.length > 4000) no(400, 'grow-number');
    for (const n of body.standingNumbers) if (!channelOf(numberSeen(view, n).kind)?.capabilities.inbox) no(400, 'grow-number');
    if (body.standingOn && (!text || !body.standingNumbers.length)) no(400, 'grow-standing');
    // Saving is the owner's Approve of this exact text; it looks only at what was said after it.
    const same = was.standingOn && was.standingHash === follow.hashOf(text);
    const next = {
      ...body, standingText: text,
      standingHash: body.standingOn ? follow.hashOf(text) : null,
      standingSince: body.standingOn ? (same ? was.standingSince : desk.now()) : null,
    };
    saveSettings(desk.store, next);
    desk.store.audit({ kind: 'followup', actor: actorOf(ctx.viewer), detail: { standing: body.standingOn, hash: next.standingHash, first: body.firstOn } });
    follow.armScan(desk);
    return { settings: publicSettings(settingsOf(desk.store)) };
  },

  async 'grow-followups'({ view, desk }) {
    follow.settle(desk.store.view(SYSTEM));
    return {
      followups: view.all(
        `SELECT followup.id, followup.body, followup.due_at, chat.id AS chat, coalesce(contact.name, (SELECT i.phone FROM identity i WHERE i.contact_id = contact.id AND i.number_id IN (SELECT id FROM seen) LIMIT 1), '') AS name
         FROM followup JOIN chat ON chat.id = followup.chat_id JOIN contact ON contact.id = chat.contact_id
         WHERE followup.state = 'waiting' AND chat.number_id IN (SELECT id FROM seen) ORDER BY followup.due_at LIMIT 200`,
      ).map((f) => ({ id: f.id, chat: f.chat, name: line(f.name, 200), text: f.body, at: f.due_at })),
    };
  },

  async 'grow-follow'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    const text = body.text.trim();
    if (c.kind !== 'direct') notFound();
    if (!text) no(400, 'nothing-to-send');
    if (!between(body.hours, 1, 168)) no(400, 'grow-number');
    if (view.get('SELECT 1 AS one FROM contact WHERE id = ? AND opted_out = 1 AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id)) no(409, 'grow-stopped');
    const made = follow.addFor(desk, c, { hours: body.hours, text, viewer });
    if (!made) no(409, 'window-later');
    desk.store.audit({ kind: 'followup', actor: actorOf(viewer), number: c.number_id, chat: c.id, detail: { followup: made.id, hash: follow.hashOf(text) } });
    desk.changed({ kind: 'chat', id: c.id }, c.number_id);
    return { followup: made.id, at: made.dueAt };
  },

  async 'grow-follow-cancel'(ctx) {
    const { view, desk, viewer } = ctx;
    const f = view.get(`SELECT followup.id, followup.approved_by, chat.id AS chat, chat.number_id FROM followup JOIN chat ON chat.id = followup.chat_id WHERE followup.id = ? AND chat.number_id IN (SELECT id FROM seen)`, ctx.params.followup);
    if (!f || (viewer.role !== 'owner' && f.approved_by !== viewer.id)) notFound();
    follow.stop(desk.store.view(SYSTEM), f.id, 'cancelled');
    follow.arm(desk);
    desk.store.audit({ kind: 'followup', actor: actorOf(viewer), number: f.number_id, chat: f.chat, detail: { followup: f.id, cancelled: true } });
    desk.changed({ kind: 'chat', id: f.chat }, f.number_id);
    return { ok: true };
  },

  async 'grow-consent'(ctx) {
    const { view, body, desk } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    if (c.kind !== 'direct' || !campaignsOn(c.number_kind)) notFound();
    const sys = desk.store.view(SYSTEM);
    if (body.given) {
      const proof = word(body.proof ?? '');
      if (!proof) no(400, 'grow-proof');
      if (view.get('SELECT 1 AS one FROM contact WHERE id = ? AND opted_out = 1 AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id)) no(409, 'grow-stopped');
      giveConsent(sys, c.contact_id, proof, desk.now(), { again: true });
    } else endConsent(sys, c.contact_id, desk.now());
    desk.store.audit({ kind: 'consent', actor: actorOf(ctx.viewer), number: c.number_id, chat: c.id, contact: c.contact_id, detail: { given: body.given } });
    desk.changed({ kind: 'chat', id: c.id }, c.number_id);
    return { ok: true };
  },

  async 'grow-import'(ctx) {
    const { view, body, desk } = ctx;
    const number = numberSeen(view, body.number);
    if (!campaignsOn(number.kind)) notFound();
    const fallback = word(body.proof ?? '') || null;
    const { rows, skipped } = contactsOf(body.csv);
    const sys = desk.store.view(SYSTEM);
    const out = { added: 0, known: 0, skipped, agreed: 0 };
    const now = desk.now();
    desk.store.tx(() => {
      for (const r of rows) {
        const got = chatFor(desk.store, number, r, now);
        out[got.made ? 'added' : 'known'] += 1;
        const proof = r.proof ?? fallback;
        // A consent taken back, or a STOP, is not undone by a list.
        if (proof && !phoneStopped(sys, r.phone)) out.agreed += giveConsent(sys, got.contact, proof, now, { again: false });
      }
      desk.store.audit({ kind: 'consent', actor: actorOf(ctx.viewer), number: number.id, detail: { imported: out } });
    });
    desk.changed({ kind: 'campaign' }, null, { ownerOnly: true });
    return out;
  },

  async 'grow-segments'({ view }) {
    return { segments: view.all('SELECT id, name, data FROM segment ORDER BY name COLLATE NOCASE').map((s) => ({ id: s.id, name: s.name, ...JSON.parse(s.data) })) };
  },

  async 'grow-segment-save'(ctx) {
    const { view, body, desk } = ctx;
    const name = word(body.name);
    if (!name) no(400, 'empty');
    if (body.stages.some((s) => !STAGES.includes(s)) || (body.wroteDays != null && !between(body.wroteDays, 1, 3650))) no(400, 'grow-number');
    if (body.label && !view.get('SELECT id FROM label WHERE id = ?', body.label)) notFound();
    const data = JSON.stringify({ stages: [...new Set(body.stages)], label: body.label ?? null, wroteDays: body.wroteDays ?? null });
    if (body.id) {
      if (Number(view.run('UPDATE segment SET name = ?, data = ? WHERE id = ?', name, data, body.id).changes) !== 1) notFound();
    } else {
      if (view.get('SELECT count(*) AS c FROM segment').c >= SEGMENT_MAX) no(409, 'too-many');
      view.run('INSERT INTO segment (id, name, data, created_at) VALUES (?, ?, ?, ?)', newId(ID_PREFIX.segment), name, data, desk.now());
    }
    told(ctx, { segment: 'save' });
    return { ok: true };
  },

  async 'grow-segment-delete'(ctx) {
    if (Number(ctx.view.run('DELETE FROM segment WHERE id = ?', ctx.params.segment).changes) !== 1) notFound();
    told(ctx, { segment: 'delete' });
    return { ok: true };
  },

  async 'grow-campaigns'({ view, desk }) {
    const sys = desk.store.view(SYSTEM);
    const now = desk.now();
    return {
      campaigns: view.all('SELECT * FROM campaign WHERE number_id IN (SELECT id FROM seen) ORDER BY created_at DESC').map((c) => {
        campaigns.settle(sys, c.id);
        const data = JSON.parse(c.data);
        return {
          id: c.id, number: c.number_id, name: c.name, state: c.state, ...data,
          audience: campaigns.audience(sys, c.number_id, campaigns.filterOf(sys, data.segment), now).length,
          ...campaigns.countsOf(sys, c.id),
        };
      }),
    };
  },

  async 'grow-campaign-save'(ctx) {
    const { view, body, desk } = ctx;
    const { id, number: numberId, name: given, ...data } = body;
    const number = numberSeen(view, numberId);
    if (!campaignsOn(number.kind)) notFound();
    const name = word(given);
    if (!name || !data.template || !data.language) no(400, 'empty');
    if (data.params.length > PARAMS_MAX || !between(data.dailyLimit, 1, 1000)) no(400, 'grow-number');
    if (!CLOCK.test(data.from) || !CLOCK.test(data.to) || data.from === data.to) no(400, 'grow-time');
    data.segment = data.segment ?? null;
    if (data.segment && !view.get('SELECT id FROM segment WHERE id = ?', data.segment)) notFound();
    const sys = desk.store.view(SYSTEM);
    const kept = desk.store.tx(() => {
      if (!id) {
        if (view.get('SELECT count(*) AS c FROM campaign WHERE number_id IN (SELECT id FROM seen)').c >= CAMPAIGN_MAX) no(409, 'too-many');
        const made = newId(ID_PREFIX.campaign);
        view.run('INSERT INTO campaign (id, number_id, name, data, created_at) SELECT ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', made, number.id, name, JSON.stringify(data), desk.now(), number.id);
        return made;
      }
      const was = campaignRow(view, id);
      // A draft again: what waits is forgotten, what went stays, so no one is written to twice.
      campaigns.unqueue(sys, was.id);
      view.run("DELETE FROM campaign_recipient WHERE campaign_id = ? AND state IN ('waiting', 'skipped') AND campaign_id IN (SELECT id FROM campaign WHERE number_id IN (SELECT id FROM seen))", was.id);
      view.run("UPDATE campaign SET number_id = ?, name = ?, data = ?, state = 'draft', text_hash = NULL, approved_at = NULL WHERE id = ? AND number_id IN (SELECT id FROM seen)", number.id, name, JSON.stringify(data), was.id);
      return was.id;
    });
    campaigns.arm(desk);
    told(ctx, { campaign: kept, save: true }, number.id);
    return { id: kept };
  },

  async 'grow-campaign-start'(ctx) {
    const { view, desk } = ctx;
    const c = campaignRow(view, ctx.params.campaign);
    const number = numberSeen(view, c.number_id);
    const data = JSON.parse(c.data);
    await checkTemplate(desk, number.id, data);
    // Edited while the templates were read: what would be approved is not what was checked.
    if (campaignRow(view, c.id).data !== c.data) no(409, 'grow-changed');
    const sys = desk.store.view(SYSTEM);
    const filter = campaigns.filterOf(sys, data.segment);
    if (data.segment && !sys.get('SELECT id FROM segment WHERE id = ?', data.segment)) no(409, 'grow-segment');
    const hash = campaigns.hashOf(number.id, data, filter);
    desk.store.tx(() => {
      // Paused and unchanged keeps its people; anything else takes them anew.
      if (c.state !== 'paused' || c.text_hash !== hash) {
        const add = (contact) => view.run('INSERT OR IGNORE INTO campaign_recipient (campaign_id, contact_id) SELECT ?, ? WHERE ? IN (SELECT id FROM campaign WHERE number_id IN (SELECT id FROM seen))', c.id, contact, c.id);
        const people = campaigns.audience(sys, number.id, filter, desk.now());
        for (const p of people) add(p.contact);
      }
      if (!campaigns.countsOf(sys, c.id).waiting) no(409, 'grow-nobody');
      view.run("UPDATE campaign SET state = 'running', text_hash = ?, approved_at = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)", hash, desk.now(), c.id);
    });
    told(ctx, { campaign: c.id, start: true, hash }, number.id);
    campaigns.tick(desk);
    campaigns.arm(desk);
    return { ok: true };
  },

  async 'grow-campaign-pause'(ctx) {
    const { view, desk } = ctx;
    const c = campaignRow(view, ctx.params.campaign);
    if (c.state !== 'running') no(409, 'grow-state');
    desk.store.tx(() => {
      view.run("UPDATE campaign SET state = 'paused' WHERE id = ? AND number_id IN (SELECT id FROM seen)", c.id);
      campaigns.unqueue(desk.store.view(SYSTEM), c.id);
    });
    campaigns.arm(desk);
    told(ctx, { campaign: c.id, pause: true }, c.number_id);
    return { ok: true };
  },

  async 'grow-campaign-delete'(ctx) {
    const { view, desk } = ctx;
    const c = campaignRow(view, ctx.params.campaign);
    desk.store.tx(() => {
      campaigns.unqueue(desk.store.view(SYSTEM), c.id);
      view.run('DELETE FROM campaign WHERE id = ? AND number_id IN (SELECT id FROM seen)', c.id);
    });
    campaigns.arm(desk);
    told(ctx, { campaign: c.id, delete: true }, c.number_id);
    return { ok: true };
  },

  async 'grow-campaign-test'(ctx) {
    const { view, body, desk } = ctx;
    const c = campaignRow(view, ctx.params.campaign);
    const number = numberSeen(view, c.number_id);
    const data = JSON.parse(c.data);
    const phone = phoneOf(body.phone) || no(400, 'grow-phone');
    await checkTemplate(desk, number.id, data);
    const sys = desk.store.view(SYSTEM);
    if (phoneStopped(sys, phone)) no(409, 'grow-stopped');
    const { chat, contact } = chatFor(desk.store, number, { phone }, desk.now());
    const name = sys.get(`SELECT name FROM contact WHERE id = ? AND id IN (${SEEN_CONTACT})`, contact)?.name;
    const params = campaigns.fill(data.params, name || 'Test') || no(400, 'params');
    queueOut(view, { key: `test:${c.id}:${newId('t')}`, chat, number: number.id, author: 'person', authorId: ctx.viewer.id, template: { name: data.template, language: data.language, params }, at: desk.now() });
    told(ctx, { campaign: c.id, test: true }, number.id);
    desk.outbox.kick();
    return { ok: true };
  },

  async 'grow-first-state'({ view, desk }) {
    const s = settingsOf(desk.store);
    const numbers = view.all('SELECT id, kind FROM number WHERE removed_at IS NULL AND id IN (SELECT id FROM seen)').filter((n) => channelOf(n.kind)?.capabilities.firstMessage === 'press');
    const left = numbers.length ? Math.max(0, ...numbers.map((n) => s.firstPerDay - firstToday(desk, n.id, s))) : 0;
    return { on: s.firstOn, left };
  },

  // The one way Desk starts a chat: a person's press, one person, once, inside the daily cap. No rule, no campaign.
  async 'grow-first'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const number = numberSeen(view, body.number);
    if (channelOf(number.kind)?.capabilities.firstMessage !== 'press') notFound();
    const s = settingsOf(desk.store);
    if (!s.firstOn) no(409, 'grow-first-off');
    const text = body.text.trim();
    if (!text) no(400, 'nothing-to-send');
    const phone = phoneOf(body.phone) || no(400, 'grow-phone');
    const now = desk.now();
    const key = FIRST_KEY + ownKey(viewer, body.key);
    const had = view.get('SELECT chat_id FROM outbox WHERE key = ? AND number_id IN (SELECT id FROM seen)', key);
    if (had) return { chat: had.chat_id };
    const quiet = quietOf(s);
    if (!inSpan(now, FIRST_SPAN, s.zone) || (quiet && inSpan(now, quiet, s.zone))) no(409, 'grow-first-time');
    if (firstToday(desk, number.id, s) >= s.firstPerDay) no(409, 'grow-first-cap');
    const sys = desk.store.view(SYSTEM);
    const last = sys.get(`SELECT max(created_at) AS at FROM outbox WHERE number_id = ? AND key LIKE '${FIRST_KEY}%' AND number_id IN (SELECT id FROM seen)`, number.id).at;
    if (last !== null && now - last < FIRST_GAP_MS) no(429, 'grow-first-wait');
    if (phoneStopped(sys, phone)) no(409, 'grow-stopped');
    const id = desk.store.tx(() => {
      const got = chatFor(desk.store, number, { phone }, now);
      const chat = chatSeen(view, got.chat);
      // A chat that has any word in it, or one waiting to go, is not a first message.
      if (sys.get(`SELECT 1 AS one FROM message WHERE chat_id = ? AND chat_id IN (${SEEN_CHAT})`, chat.id) || sys.get('SELECT 1 AS one FROM outbox WHERE chat_id = ? AND number_id IN (SELECT id FROM seen)', chat.id)) no(409, 'grow-first-known');
      const out = queueOut(view, { key, chat: chat.id, number: number.id, author: 'person', authorId: viewer.id, body: text, at: now });
      hold(ctx, chat);
      return { chat, out };
    });
    queued(ctx, id.chat, id.out);
    return { chat: id.chat.id };
  },

  async 'grow-overview'({ desk }) {
    return statsOf(desk.store, desk.now());
  },
};

/** How many first messages this number has started today. */
const firstToday = (desk, number, s) => desk.store.view(SYSTEM).get(
  `SELECT count(*) AS c FROM outbox WHERE number_id = ? AND key LIKE '${FIRST_KEY}%' AND created_at >= ? AND number_id IN (SELECT id FROM seen)`,
  number, dayStart(desk.now(), s.zone),
).c;

function decorateChat(chat, { view, desk }) {
  if (chat.kind !== 'direct') return;
  const sys = desk.store.view(SYSTEM);
  follow.settle(sys);
  const row = view.get('SELECT contact_id, number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', chat.id);
  const kind = view.get('SELECT kind FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', row.number_id).kind;
  const followups = view.all("SELECT id, body, due_at FROM followup WHERE state = 'waiting' AND chat_id IN (SELECT id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen))", row.contact_id)
    .map((f) => ({ id: f.id, text: f.body, at: f.due_at }));
  const agreed = campaignsOn(kind)
    ? !!view.get(`SELECT 1 AS one FROM consent WHERE contact_id = ? AND channel = ? AND ended_at IS NULL AND contact_id IN (${SEEN_CONTACT})`, row.contact_id, CAMPAIGN_CHANNEL)
    : null;
  chat.extra = { ...chat.extra, grow: { followups, agreed, follow: follow.inWindow({ kind: 'direct', number_kind: kind, last_in: view.get('SELECT last_in FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', chat.id).last_in }, desk.now()) } };
}

/** A message of the contact: two chats of one phone become one, what waited for his silence stops, a STOP ends consent. */
function onIngest(result, event, desk) {
  if (result.type !== 'message' || !result.stored || event.message.direction !== 'in' || result.kind !== 'direct') return;
  // The features after this one get the contact that stays.
  result.contactId = adopt(desk.store, result, event) ?? result.contactId;
  const sys = desk.store.view(SYSTEM);
  follow.stopFor(sys, result.contactId, 'replied');
  follow.arm(desk);
  if (sys.get(`SELECT 1 AS one FROM contact WHERE id = ? AND opted_out = 1 AND id IN (${SEEN_CONTACT})`, result.contactId)) endConsent(sys, result.contactId, desk.now());
}

function start(desk) {
  follow.start(desk);
  campaigns.start(desk);
}

/**
 * Running campaigns are paused, waiting follow-ups stop and the standing follow-up goes off (which of them went since the
 * backup is not known): he starts again what has not gone.
 */
function restored(desk) {
  const sys = desk.store.view(SYSTEM);
  desk.store.tx(() => {
    for (const c of sys.all("SELECT id FROM campaign WHERE state = 'running' AND number_id IN (SELECT id FROM seen)")) {
      sys.run("UPDATE campaign SET state = 'paused' WHERE id = ? AND number_id IN (SELECT id FROM seen)", c.id);
      campaigns.unqueue(sys, c.id);
    }
    for (const f of sys.all("SELECT id FROM followup WHERE state IN ('waiting', 'queued') AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))")) follow.stop(sys, f.id, 'restored');
    const s = settingsOf(desk.store);
    if (s.standingOn) saveSettings(desk.store, { ...s, standingOn: false, standingHash: null, standingSince: null });
  });
  campaigns.arm(desk);
  follow.arm(desk);
  follow.armScan(desk);
}

export default { HANDLERS: handlers, start, onIngest, decorateChat, restored };
