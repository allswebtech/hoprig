// Follow-ups: "no answer in N hours, send this". The exact text is approved by a person (one chat) or by the owner (the
// standing one for every chat of the numbers he picks). Any message of the contact stops it; quiet hours put it off; it
// goes only inside the reply window. One timer for the next due one; the standing one looks every 10 minutes, only while on.
import { addSendGate } from '../approve.mjs';
import { queueOut, textHash } from '../outbox.mjs';
import { channelOf } from '../channels/registry.mjs';
import { LAST_DIRECTION, windowOf } from '../routes.mjs';
import { SYSTEM, ID_PREFIX, newId } from '../store.mjs';
import { SEEN_CHAT, phoneStopped, quietOf, settingsOf } from './base.mjs';
import { afterQuiet, inSpan } from './when.mjs';

export const LATE_MS = 3_600_000;
const HOUR = 3_600_000;
const SCAN_MS = 10 * 60_000;
const SCAN_MAX = 20;

/** The hash an approved text is held to. */
export const hashOf = textHash;

const inChats = `chat_id IN (${SEEN_CHAT})`;

/** May free text go to this chat at `at`? */
export const inWindow = (c, at) => c.kind === 'direct' && (channelOf(c.number_kind)?.capabilities.window === null || windowOf(c.number_kind, c.last_in, at).open);

/** A queued one whose outbox row is done says so. */
export function settle(sys) {
  sys.run(`UPDATE followup SET state = 'sent' WHERE state = 'queued' AND ${inChats} AND EXISTS (SELECT 1 FROM outbox o WHERE o.author = 'followup' AND o.author_id = followup.id AND o.state = 'sent' AND o.number_id IN (SELECT id FROM seen))`);
  sys.run(`UPDATE followup SET state = 'stopped', data = json_set(coalesce(data, '{}'), '$.why', 'failed') WHERE state = 'queued' AND ${inChats} AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.author = 'followup' AND o.author_id = followup.id AND o.state <> 'failed' AND o.number_id IN (SELECT id FROM seen))`);
}

export function stop(sys, id, why) {
  sys.run(`DELETE FROM outbox WHERE author = 'followup' AND author_id = ? AND state = 'queued' AND number_id IN (SELECT id FROM seen)`, id);
  sys.run(`UPDATE followup SET state = 'stopped', data = json_set(coalesce(data, '{}'), '$.why', ?) WHERE id = ? AND state IN ('waiting', 'queued') AND ${inChats}`, why, id);
}

/** A message of the contact came (on any of his chats): what waits for his silence is over. */
export function stopFor(sys, contact, why) {
  const rows = sys.all(`SELECT id FROM followup WHERE state IN ('waiting', 'queued') AND ${inChats} AND chat_id IN (SELECT id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen))`, contact);
  for (const r of rows) stop(sys, r.id, why);
}

function add(sys, { chat, text, dueAt, by, approvedBy, now }) {
  const id = newId(ID_PREFIX.followup);
  sys.run(
    `INSERT INTO followup (id, chat_id, body, text_hash, due_at, approved_by, data, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? IN (${SEEN_CHAT})`,
    id, chat, text, textHash(text), dueAt, approvedBy, JSON.stringify({ by }), now, chat,
  );
  return id;
}

/** A person's follow-up on one chat; it takes the place of the one before. → { id, dueAt } or null (the window closes first) */
export function addFor(desk, c, { hours, text, viewer }) {
  const sys = desk.store.view(SYSTEM);
  const now = desk.now();
  const s = settingsOf(desk.store);
  const dueAt = afterQuiet(now + hours * HOUR, quietOf(s), s.zone);
  if (!inWindow(c, dueAt)) return null;
  const id = desk.store.tx(() => {
    for (const r of sys.all(`SELECT id FROM followup WHERE chat_id = ? AND state IN ('waiting', 'queued') AND ${inChats}`, c.id)) stop(sys, r.id, 'replaced');
    return add(sys, { chat: c.id, text, dueAt, by: 'person', approvedBy: viewer.id, now });
  });
  arm(desk);
  return { id, dueAt };
}

/** The standing follow-up: chats whose last word is ours, silent for long enough since it was switched on. */
export function scan(desk) {
  const sys = desk.store.view(SYSTEM);
  const s = settingsOf(desk.store);
  if (!s.standingOn || s.standingHash !== textHash(s.standingText)) return 0;
  const now = desk.now();
  const last = "(SELECT max(m.at) FROM message m WHERE m.chat_id = chat.id AND m.history = 0)";
  const rows = sys.all(
    `SELECT chat.id, chat.kind, chat.last_in, number.kind AS number_kind FROM chat JOIN number ON number.id = chat.number_id JOIN contact ON contact.id = chat.contact_id
     WHERE chat.kind = 'direct' AND chat.hidden = 0 AND chat.number_id IN (SELECT id FROM seen) AND number.removed_at IS NULL
       AND chat.number_id IN (SELECT value FROM json_each(?)) AND contact.opted_out = 0 AND (contact.holder IS NULL OR contact.hold_until <= ?)
       AND chat.last_in IS NOT NULL AND ${LAST_DIRECTION} = 'out' AND ${last} >= ? AND ${last} <= ?
       AND NOT EXISTS (SELECT 1 FROM followup f WHERE f.chat_id = chat.id AND f.created_at >= chat.last_in)
     ORDER BY chat.last_in LIMIT ?`,
    JSON.stringify(s.standingNumbers), now, s.standingSince ?? now, now - s.standingHours * HOUR, SCAN_MAX * 5,
  ).filter((c) => inWindow(c, afterQuiet(now, quietOf(s), s.zone))).slice(0, SCAN_MAX);
  for (const c of rows) add(sys, { chat: c.id, text: s.standingText, dueAt: now, by: 'standing', approvedBy: 'owner', now });
  if (rows.length) arm(desk);
  return rows.length;
}

/** Send what is due. */
export function run(desk) {
  const sys = desk.store.view(SYSTEM);
  const now = desk.now();
  const s = settingsOf(desk.store);
  settle(sys);
  const due = sys.all(
    `SELECT followup.id, followup.body, followup.due_at, chat.id AS chat, chat.kind, chat.last_in, chat.number_id, number.kind AS number_kind
     FROM followup JOIN chat ON chat.id = followup.chat_id JOIN number ON number.id = chat.number_id
     WHERE followup.state = 'waiting' AND followup.due_at <= ? AND chat.number_id IN (SELECT id FROM seen) ORDER BY followup.due_at`,
    now,
  );
  for (const f of due) {
    const later = afterQuiet(now, quietOf(s), s.zone);
    if (now - f.due_at > LATE_MS) stop(sys, f.id, 'missed');
    else if (!inWindow(f, later)) stop(sys, f.id, 'window');
    else if (later > now) sys.run(`UPDATE followup SET due_at = ? WHERE id = ? AND ${inChats}`, later, f.id);
    else {
      desk.store.tx(() => {
        queueOut(sys, { key: `followup:${f.id}`, chat: f.chat, number: f.number_id, author: 'followup', authorId: f.id, body: f.body, at: now });
        sys.run(`UPDATE followup SET state = 'queued' WHERE id = ? AND ${inChats}`, f.id);
      });
      desk.store.audit({ kind: 'followup', actor: 'system', number: f.number_id, chat: f.chat, detail: { followup: f.id, hash: textHash(f.body) } });
      desk.changed({ kind: 'chat', id: f.chat }, f.number_id);
    }
  }
  if (due.length) desk.outbox.kick();
  arm(desk);
}

/** The one timer, on the next follow-up that waits. */
export function arm(desk) {
  const next = desk.store.view(SYSTEM).get(`SELECT min(due_at) AS at FROM followup WHERE state = 'waiting' AND ${inChats}`)?.at;
  if (next === null || next === undefined) desk.scheduler.remove('grow-follow');
  else desk.scheduler.once('grow-follow', next, () => run(desk));
}

/** The standing look runs only while the standing follow-up is on. */
export function armScan(desk) {
  if (!settingsOf(desk.store).standingOn) desk.scheduler.remove('grow-standing');
  else desk.scheduler.every('grow-standing', async () => scan(desk) > 0, { activeMs: SCAN_MS, idleMs: SCAN_MS });
}

/** The check right before a follow-up goes: null, or why not. */
function gate(store, outboxId, now) {
  const sys = store.view(SYSTEM);
  const f = sys.get(
    `SELECT followup.state, followup.text_hash, followup.created_at, followup.data, outbox.body, outbox.number_id, chat.last_in, chat.kind, number.kind AS number_kind, contact.opted_out, followup.approved_by,
       (SELECT i.phone FROM identity i WHERE i.contact_id = contact.id AND i.phone IS NOT NULL AND i.number_id IN (SELECT id FROM seen) LIMIT 1) AS phone
     FROM outbox JOIN followup ON followup.id = outbox.author_id JOIN chat ON chat.id = outbox.chat_id JOIN number ON number.id = chat.number_id
     LEFT JOIN contact ON contact.id = chat.contact_id WHERE outbox.id = ? AND outbox.number_id IN (SELECT id FROM seen)`,
    outboxId,
  );
  if (!f || f.state !== 'queued') return 'stopped';
  if (textHash(f.body) !== f.text_hash) return 'text-changed';
  // A member removed since he approved it: nothing of his goes any more (as for his own messages, approve.mjs).
  if (f.approved_by !== 'owner' && !sys.get('SELECT 1 AS one FROM person WHERE id = ? AND removed_at IS NULL', f.approved_by)) return 'person-removed';
  if (f.opted_out === 1 || phoneStopped(sys, f.phone)) return 'opted-out';
  if (f.last_in >= f.created_at) return 'replied';
  const s = settingsOf(store);
  if (JSON.parse(f.data).by === 'standing' && (!s.standingOn || s.standingHash !== f.text_hash || !s.standingNumbers.includes(f.number_id))) return 'off';
  if (quietOf(s) && inSpan(now, quietOf(s), s.zone)) return 'quiet';
  return inWindow(f, now) ? null : 'window';
}

export function start(desk) {
  addSendGate('followup', gate);
  run(desk);
  armScan(desk);
}
