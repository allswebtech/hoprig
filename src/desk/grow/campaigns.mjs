// Campaigns: one approved WhatsApp API template to the people who agreed to it. Only on a channel whose capability
// `campaigns` says so. Start approves exactly the template, the values, the people's filter and the limits (their hash);
// any edit makes it a draft again. It sends inside its window, never in quiet hours, up to its daily limit, and stops
// for a STOP or a consent taken back, checked again right before each send.
import crypto from 'node:crypto';
import { addSendGate } from '../approve.mjs';
import { queueOut } from '../outbox.mjs';
import { SYSTEM } from '../store.mjs';
import { phoneStopped, quietOf, settingsOf } from './base.mjs';
import { dayStart, inSpan } from './when.mjs';

export const CHANNEL = 'api';
const TICK_MS = 60_000;
const PER_TICK = 3;

const NAME = /\{name(?:\|([^{}]*))?\}/g;
/** The template's values for one person, or null when a value needs a name he does not have. */
export function fill(params, name) {
  let missing = false;
  const out = params.map((p) => p.replace(NAME, (_, other) => {
    const v = name || other;
    if (!v) missing = true;
    return v || '';
  }).slice(0, 1024));
  return missing || out.some((v) => !v.trim()) ? null : out;
}

export const filterOf = (sys, id) => {
  const row = id ? sys.get('SELECT data FROM segment WHERE id = ?', id) : null;
  return row ? JSON.parse(row.data) : { stages: [], label: null, wroteDays: null };
};

/** The people a campaign on `number` may go to now: agreed, not stopped, and of the segment. → [{ contact, chat, name, phone }] */
export function audience(sys, number, filter, now) {
  const where = [];
  const params = [number];
  if (filter.stages?.length) {
    where.push('AND contact.stage IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(filter.stages));
  }
  if (filter.label) {
    where.push('AND EXISTS (SELECT 1 FROM chat_label l JOIN chat c2 ON c2.id = l.chat_id WHERE c2.contact_id = contact.id AND l.label_id = ? AND c2.number_id IN (SELECT id FROM seen))');
    params.push(filter.label);
  }
  if (filter.wroteDays) {
    where.push('AND contact.last_in >= ?');
    params.push(now - filter.wroteDays * 86_400_000);
  }
  return sys.all(
    `SELECT contact.id AS contact, contact.name, chat.id AS chat,
       (SELECT i.phone FROM identity i WHERE i.contact_id = contact.id AND i.number_id = chat.number_id AND i.phone IS NOT NULL AND i.number_id IN (SELECT id FROM seen) LIMIT 1) AS phone
     FROM chat JOIN contact ON contact.id = chat.contact_id JOIN consent ON consent.contact_id = contact.id AND consent.channel = '${CHANNEL}' AND consent.ended_at IS NULL
     WHERE chat.kind = 'direct' AND chat.number_id = ? AND chat.number_id IN (SELECT id FROM seen) AND contact.opted_out = 0 ${where.join(' ')}
     GROUP BY contact.id ORDER BY contact.created_at`,
    ...params,
  ).filter((p) => !phoneStopped(sys, p.phone));
}

/** What Start approves: anything of it changed, and the campaign is a draft again. */
export const hashOf = (numberId, data, filter) => crypto.createHash('sha256')
  .update(JSON.stringify([numberId, data.template, data.language, data.params, filter, data.dailyLimit, data.from, data.to])).digest('hex');

const recipientWhere = 'campaign_id = ? AND campaign_id IN (SELECT id FROM campaign WHERE number_id IN (SELECT id FROM seen))';

/** Queued rows whose outbox row is done say so. */
export function settle(sys, id) {
  for (const state of ['sent', 'failed']) {
    sys.run(
      `UPDATE campaign_recipient SET state = '${state}' WHERE ${recipientWhere} AND state = 'queued' AND EXISTS (SELECT 1 FROM outbox o WHERE o.author = 'campaign' AND o.author_id = campaign_recipient.campaign_id AND o.key = 'campaign:' || campaign_recipient.campaign_id || ':' || campaign_recipient.contact_id AND o.state = '${state}' AND o.number_id IN (SELECT id FROM seen))`,
      id,
    );
  }
}

export const countsOf = (sys, id) => {
  const out = { waiting: 0, queued: 0, sent: 0, failed: 0, skipped: 0 };
  for (const r of sys.all(`SELECT state, count(*) AS n FROM campaign_recipient WHERE ${recipientWhere} GROUP BY state`, id)) out[r.state] = r.n;
  return out;
};

/** Take back what has not gone: the rows wait again. */
export function unqueue(sys, id) {
  settle(sys, id);
  sys.run("DELETE FROM outbox WHERE author = 'campaign' AND author_id = ? AND state = 'queued' AND number_id IN (SELECT id FROM seen)", id);
  sys.run(
    `UPDATE campaign_recipient SET state = 'waiting', at = NULL WHERE ${recipientWhere} AND state = 'queued' AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.author = 'campaign' AND o.key = 'campaign:' || campaign_recipient.campaign_id || ':' || campaign_recipient.contact_id AND o.number_id IN (SELECT id FROM seen))`,
    id,
  );
}

/** One round of every running campaign. → how many were queued */
export function tick(desk) {
  const sys = desk.store.view(SYSTEM);
  const s = settingsOf(desk.store);
  const now = desk.now();
  let queued = 0;
  const running = sys.all("SELECT campaign.id, campaign.number_id, campaign.data, number.state FROM campaign JOIN number ON number.id = campaign.number_id WHERE campaign.state = 'running' AND number.removed_at IS NULL AND campaign.number_id IN (SELECT id FROM seen)");
  for (const c of running) {
    const data = JSON.parse(c.data);
    settle(sys, c.id);
    const counts = countsOf(sys, c.id);
    if (!counts.waiting && !counts.queued) {
      sys.run("UPDATE campaign SET state = 'done' WHERE id = ? AND number_id IN (SELECT id FROM seen)", c.id);
      desk.store.audit({ kind: 'campaign', actor: 'system', number: c.number_id, detail: { campaign: c.id, done: true } });
      desk.changed({ kind: 'campaign', id: c.id }, null, { ownerOnly: true });
      continue;
    }
    if (c.state !== 'open' || !inSpan(now, data, s.zone) || (quietOf(s) && inSpan(now, quietOf(s), s.zone))) continue;
    const today = sys.get(`SELECT count(*) AS n FROM campaign_recipient WHERE ${recipientWhere} AND at >= ? AND state <> 'skipped'`, c.id, dayStart(now, s.zone)).n;
    const room = Math.min(PER_TICK, data.dailyLimit - today);
    if (room <= 0) continue;
    const next = sys.all(
      `SELECT r.contact_id AS contact, contact.name, chat.id AS chat FROM campaign_recipient r JOIN contact ON contact.id = r.contact_id
       JOIN chat ON chat.contact_id = r.contact_id AND chat.kind = 'direct' AND chat.number_id = ?
       WHERE r.campaign_id = ? AND r.state = 'waiting' AND chat.number_id IN (SELECT id FROM seen) GROUP BY r.contact_id LIMIT ?`,
      c.number_id, c.id, room,
    );
    for (const r of next) {
      const params = fill(data.params, r.name);
      desk.store.tx(() => {
        if (params) queueOut(sys, { key: `campaign:${c.id}:${r.contact}`, chat: r.chat, number: c.number_id, author: 'campaign', authorId: c.id, template: { name: data.template, language: data.language, params }, at: now });
        sys.run(`UPDATE campaign_recipient SET state = ?, at = ?, data = ? WHERE ${recipientWhere} AND contact_id = ?`, params ? 'queued' : 'skipped', now, params ? null : '{"why":"no-name"}', c.id, r.contact);
      });
      if (params) queued += 1;
    }
    desk.changed({ kind: 'campaign', id: c.id }, null, { ownerOnly: true });
  }
  if (queued) desk.outbox.kick();
  return queued;
}

const armed = new WeakSet();
/** The tick runs only while a campaign runs. Set once: setting a job again asks it at once. */
export function arm(desk) {
  const one = desk.store.view(SYSTEM).get("SELECT 1 AS one FROM campaign WHERE state = 'running' AND number_id IN (SELECT id FROM seen) LIMIT 1");
  if (!one) {
    armed.delete(desk);
    desk.scheduler.remove('grow-campaigns');
  } else if (!armed.has(desk)) {
    armed.add(desk);
    desk.scheduler.every('grow-campaigns', async () => {
      tick(desk);
      arm(desk);
      return true;
    }, { activeMs: TICK_MS, idleMs: TICK_MS });
  }
}

function gate(store, outboxId, now) {
  const sys = store.view(SYSTEM);
  const o = sys.get(
    `SELECT campaign.state, campaign.data, r.state AS recipient, contact.opted_out, consent.ended_at, consent.given_at,
       (SELECT i.phone FROM identity i WHERE i.contact_id = contact.id AND i.phone IS NOT NULL AND i.number_id IN (SELECT id FROM seen) LIMIT 1) AS phone
     FROM outbox JOIN chat ON chat.id = outbox.chat_id JOIN contact ON contact.id = chat.contact_id JOIN campaign ON campaign.id = outbox.author_id
     JOIN campaign_recipient r ON r.campaign_id = campaign.id AND r.contact_id = contact.id
     LEFT JOIN consent ON consent.contact_id = contact.id AND consent.channel = '${CHANNEL}'
     WHERE outbox.id = ? AND outbox.number_id IN (SELECT id FROM seen)`,
    outboxId,
  );
  if (!o || o.state !== 'running' || o.recipient !== 'queued') return 'stopped';
  if (o.opted_out === 1 || phoneStopped(sys, o.phone)) return 'opted-out';
  if (o.given_at === null || o.ended_at !== null) return 'no-consent';
  const s = settingsOf(store);
  if (quietOf(s) && inSpan(now, quietOf(s), s.zone)) return 'quiet';
  // A row that waited (the computer was off, the network was down) does not go outside the campaign's hours.
  return inSpan(now, JSON.parse(o.data), s.zone) ? null : 'outside-hours';
}

export function start(desk) {
  addSendGate('campaign', gate);
  arm(desk);
}
