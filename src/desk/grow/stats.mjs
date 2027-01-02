// The overview's numbers, counted from the store: counts only, never a text.
import { LAST_DIRECTION } from '../routes.mjs';
import { SYSTEM } from '../store.mjs';

export const DAYS = 30;
const MESSAGES_MAX = 50_000;

const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};

export function statsOf(store, now) {
  const sys = store.view(SYSTEM);
  const from = now - DAYS * 86_400_000;
  const rows = sys.all(
    `SELECT m.direction, m.author, m.at, chat.id AS chat, chat.contact_id AS contact, chat.number_id AS number FROM message m JOIN chat ON chat.id = m.chat_id
     WHERE chat.kind = 'direct' AND chat.number_id IN (SELECT id FROM seen) AND m.history = 0 AND m.at >= ? ORDER BY m.at, m.rowid LIMIT ?`,
    from, MESSAGES_MAX,
  );
  const wrote = new Map(); // contact → the number he first wrote to
  const answered = new Set();
  const since = new Map(); // chat → when he began to wait
  const waits = [];
  for (const m of rows) {
    if (m.direction === 'in') {
      if (!wrote.has(m.contact)) wrote.set(m.contact, m.number);
      if (!since.has(m.chat)) since.set(m.chat, m.at);
    } else {
      if (wrote.has(m.contact)) answered.add(m.contact);
      if (since.has(m.chat)) {
        waits.push(m.at - since.get(m.chat));
        since.delete(m.chat);
      }
    }
  }
  const stages = new Map(sys.all('SELECT id, stage FROM contact WHERE id IN (SELECT value FROM json_each(?)) AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', JSON.stringify([...wrote.keys()])).map((c) => [c.id, c.stage]));
  const count = (ids, stage) => ids.filter((id) => stages.get(id) === stage).length;
  const ids = [...wrote.keys()];
  const sources = sys.all('SELECT id, label, kind FROM number WHERE id IN (SELECT id FROM seen) ORDER BY created_at').map((n) => {
    const mine = ids.filter((id) => wrote.get(id) === n.id);
    return { label: n.label, channel: n.kind, wrote: mine.length, answered: mine.filter((id) => answered.has(id)).length, won: count(mine, 'won') };
  }).filter((s) => s.wrote);
  const waiting = sys.get(
    `SELECT count(DISTINCT chat.contact_id) AS c FROM chat JOIN contact ON contact.id = chat.contact_id WHERE chat.kind = 'direct' AND chat.hidden = 0 AND contact.opted_out = 0 AND ${LAST_DIRECTION} = 'in' AND chat.number_id IN (SELECT id FROM seen)`,
  ).c;
  const ai = sys.get("SELECT count(*) AS calls, coalesce(sum(json_extract(detail, '$.costMicros')), 0) AS micros FROM event WHERE kind = 'tia' AND at >= ?", from);
  return {
    days: DAYS,
    funnel: { wrote: ids.length, answered: answered.size, talking: count(ids, 'talking'), won: count(ids, 'won'), lost: count(ids, 'lost') },
    sources,
    waiting,
    replyMs: median(waits),
    replies: waits.length,
    aiCalls: ai.calls,
    aiMicros: ai.micros,
  };
}
