// What the growth tools share: the owner's settings for them, who may not be written to, and a chat for a phone number
// that has not written yet.
import { SYSTEM, ID_PREFIX, newId, SEEN_CHAT } from '../store.mjs';
import { localZone } from './when.mjs';

export { SEEN_CHAT };
export const SEEN_CONTACT = 'SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen)';

export const DEFAULTS = Object.freeze({
  quietOn: true, quietFrom: '21:00', quietTo: '09:00', zone: null,
  standingOn: false, standingHours: 20, standingText: '', standingNumbers: [], standingHash: null, standingSince: null,
  firstOn: false, firstPerDay: 5,
});

export function settingsOf(store) {
  const row = store.view(SYSTEM).get("SELECT value FROM setting WHERE key = 'grow'");
  const s = { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
  return { ...s, zone: s.zone || localZone() };
}
export const quietOf = (s) => (s.quietOn ? { from: s.quietFrom, to: s.quietTo } : null);

export function saveSettings(store, value) {
  store.view(SYSTEM).run("INSERT INTO setting (key, value) VALUES ('grow', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(value));
}

/** A phone some contact of this number's people said STOP with: nothing goes to it, whichever chat it is. */
export const phoneStopped = (sys, phone) => !!phone && !!sys.get(
  `SELECT 1 AS one FROM identity JOIN contact ON contact.id = identity.contact_id WHERE identity.phone = ? AND contact.opted_out = 1 AND identity.number_id IN (SELECT id FROM seen) LIMIT 1`,
  phone,
);

/** The thread a new chat with a phone has on a number, by the channel. */
const threadOf = (kind, phone) => (kind === 'qr' ? `${phone}@s.whatsapp.net` : phone);

/** The chat of `phone` on `number`, made when there is none. → { chat, contact, made } */
export function chatFor(store, number, { phone, name = null }, now) {
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const had = sys.get(
      `SELECT chat.id AS chat, chat.contact_id AS contact FROM identity JOIN chat ON chat.contact_id = identity.contact_id AND chat.number_id = identity.number_id AND chat.kind = 'direct'
       WHERE identity.number_id = ? AND identity.phone = ? AND identity.number_id IN (SELECT id FROM seen) ORDER BY chat.last_at DESC LIMIT 1`,
      number.id, phone,
    );
    if (had) {
      if (name) sys.run('UPDATE contact SET name = coalesce(name, ?) WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', name, had.contact);
      return { ...had, made: false };
    }
    const thread = threadOf(number.kind, phone);
    const contact = newId(ID_PREFIX.contact);
    sys.run('INSERT INTO contact (id, name, created_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM seen)', contact, name, now);
    sys.run('INSERT INTO identity (id, number_id, external_id, contact_id, phone, name) SELECT ?, ?, ?, ?, ?, ? WHERE ? IN (SELECT id FROM seen)', newId(ID_PREFIX.identity), number.id, thread, contact, phone, name, number.id);
    const chat = newId(ID_PREFIX.chat);
    sys.run("INSERT INTO chat (id, number_id, kind, thread, contact_id) SELECT ?, ?, 'direct', ?, ? WHERE ? IN (SELECT id FROM seen)", chat, number.id, thread, contact, number.id);
    return { chat, contact, made: true };
  });
}

/**
 * A person we wrote to first answers under another id than his phone (WhatsApp's LID or user id), which made a second
 * chat and contact: the two become one, the one with the consent and the campaign rows. → its contact id, or null
 */
export function adopt(store, result, event) {
  const phone = event.chat?.peer?.phone;
  if (!phone || event.chat.kind !== 'direct') return null;
  const sys = store.view(SYSTEM);
  return store.tx(() => {
    const now = sys.get('SELECT chat.number_id AS number, chat.contact_id AS contact, number.kind FROM chat JOIN number ON number.id = chat.number_id WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen)', result.chatId);
    if (!now) return null;
    const thread = threadOf(now.kind, phone);
    const old = sys.get('SELECT id, contact_id AS contact FROM chat WHERE number_id = ? AND thread = ? AND id <> ? AND number_id IN (SELECT id FROM seen)', now.number, thread, result.chatId);
    if (!old || old.contact === now.contact) return null;
    const inChat = `chat_id IN (${SEEN_CHAT})`;
    for (const table of ['message', 'followup']) sys.run(`UPDATE ${table} SET chat_id = ? WHERE chat_id = ? AND ${inChat}`, result.chatId, old.id);
    sys.run(`UPDATE outbox SET chat_id = ? WHERE chat_id = ? AND number_id IN (SELECT id FROM seen)`, result.chatId, old.id);
    sys.run(`INSERT OR IGNORE INTO chat_label (chat_id, label_id) SELECT ?, label_id FROM chat_label WHERE chat_id = ? AND ${inChat}`, result.chatId, old.id);
    // What the new contact already got (a STOP, a person) goes to the one that stays.
    sys.run(
      `UPDATE contact SET
         opted_out = max(opted_out, (SELECT opted_out FROM contact c WHERE c.id = ?)),
         assignee = coalesce(assignee, (SELECT assignee FROM contact c WHERE c.id = ?)),
         holder = coalesce((SELECT holder FROM contact c WHERE c.id = ?), holder),
         hold_until = coalesce((SELECT hold_until FROM contact c WHERE c.id = ?), hold_until),
         name = coalesce(name, (SELECT name FROM contact c WHERE c.id = ?)),
         last_in = max(coalesce(last_in, 0), coalesce((SELECT last_in FROM contact c WHERE c.id = ?), 0))
       WHERE id = ? AND id IN (${SEEN_CONTACT})`,
      now.contact, now.contact, now.contact, now.contact, now.contact, now.contact, old.contact,
    );
    sys.run(`UPDATE chat SET contact_id = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)`, old.contact, result.chatId);
    sys.run('DELETE FROM identity WHERE number_id = ? AND external_id = ? AND number_id IN (SELECT id FROM seen)', now.number, thread);
    sys.run('UPDATE identity SET contact_id = ? WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', old.contact, now.contact);
    sys.run('DELETE FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', old.id);
    sys.run('DELETE FROM contact WHERE id = ? AND NOT EXISTS (SELECT 1 FROM chat WHERE chat.contact_id = contact.id AND chat.number_id IN (SELECT id FROM seen))', now.contact);
    return old.contact;
  });
}
