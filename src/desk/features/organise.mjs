// Inbox tools: done, snooze, star, pin, labels (one chat or many), saved replies, send later, Undo send and the views
// over them. The tables are the core's (store.mjs): chat_mark, chat_label, label, saved_reply, outbox.
//
// A chat is put away while chat_mark.done_at is not older than the contact's last message: done for good, or until
// `snoozed_until`. So a new message brings it back by the query alone, and an ended snooze needs no write.
//
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import { LATE_MS, queueOut, textHash, UNDO_MS } from '../outbox.mjs';
import { actorOf, chatSeen, checkWindow, DeskError, HANDLERS as CORE, hold, no, notFound, ownKey, queued, sendTarget, windowOf } from '../routes.mjs';
import { channelOf } from '../channels/registry.mjs';
import { ID_PREFIX, newId, SYSTEM, SEEN_CHAT } from '../store.mjs';

export { LATE_MS, UNDO_MS };
const AHEAD_MS = 366 * 24 * 3_600_000;
const MARK_MAX = 100;
const LABEL_MAX = 50;
const REPLY_MAX = 200;

const MARKED = (more) => `EXISTS (SELECT 1 FROM chat_mark k WHERE k.chat_id = chat.id AND ${more})`;
const PUT_AWAY = 'k.done_at >= coalesce(chat.last_in, 0)';
const AWAY = MARKED(`${PUT_AWAY} AND (k.snoozed_until IS NULL OR k.snoozed_until > ?)`);

/** The inbox's filter of a view; without one (or with another feature's) the put-away chats are left out. */
function inbox({ view, at }) {
  const here = { sql: `NOT ${AWAY}`, params: [at] };
  // Every chat, put away or not (the merge sheet).
  if (view === 'any') return { sql: '1', params: [] };
  if (view === 'unread') return { sql: `chat.unread > 0 AND NOT ${AWAY}`, params: [at] };
  if (view === 'starred') return { sql: MARKED('k.starred = 1'), params: [] };
  if (view === 'pinned') return { sql: `${MARKED('k.pinned = 1')} AND NOT ${AWAY}`, params: [at] };
  if (view === 'done') return { sql: MARKED(`${PUT_AWAY} AND k.snoozed_until IS NULL`), params: [] };
  if (view === 'snoozed') return { sql: MARKED(`${PUT_AWAY} AND k.snoozed_until > ?`), params: [at] };
  if (view?.startsWith('label-')) return { sql: 'EXISTS (SELECT 1 FROM chat_label l WHERE l.chat_id = chat.id AND l.label_id = ?)', params: [view.slice(6)] };
  if (view?.startsWith('ch-')) return { sql: `chat.number_id IN (SELECT id FROM number WHERE kind = ?) AND NOT ${AWAY}`, params: [view.slice(3), at] };
  return here;
}

/** The chats marked with this one: every direct chat of its contact the viewer sees, or the group or thread alone. */
const together = (view, c) => (c.kind === 'direct'
  ? view.all("SELECT id, number_id, last_in, last_at FROM chat WHERE kind = 'direct' AND contact_id = ? AND number_id IN (SELECT id FROM seen)", c.contact_id)
  : [c]);

/** Star, pin, done, snooze and labels of each of `keys` (a contact's id for a direct chat, else the chat's). */
function marksOf(view, keys, at) {
  const out = new Map(keys.map((k) => [k, { starred: false, pinned: false, done: true, snoozedUntil: null, labels: [] }]));
  const chats = view.all(
    `SELECT CASE WHEN chat.kind = 'direct' THEN chat.contact_id ELSE chat.id END AS key, chat.last_in, chat.last_at, k.done_at, k.snoozed_until, k.starred, k.pinned
     FROM chat LEFT JOIN chat_mark k ON k.chat_id = chat.id
     WHERE chat.number_id IN (SELECT id FROM seen) AND (chat.id IN (SELECT value FROM json_each(?)) OR (chat.kind = 'direct' AND chat.contact_id IN (SELECT value FROM json_each(?))))`,
    JSON.stringify(keys), JSON.stringify(keys),
  );
  for (const c of chats) {
    const m = out.get(c.key);
    if (!m) continue;
    m.starred ||= c.starred === 1;
    m.pinned ||= c.pinned === 1;
    const away = c.done_at !== null && c.done_at >= (c.last_in ?? 0);
    if (away && c.snoozed_until > at) m.snoozedUntil = c.snoozed_until;
    if (c.last_at !== null && !(away && c.snoozed_until === null)) m.done = false;
  }
  const labels = view.all(
    `SELECT DISTINCT CASE WHEN chat.kind = 'direct' THEN chat.contact_id ELSE chat.id END AS key, label.id, label.name
     FROM chat JOIN chat_label ON chat_label.chat_id = chat.id JOIN label ON label.id = chat_label.label_id
     WHERE chat.number_id IN (SELECT id FROM seen) AND (chat.id IN (SELECT value FROM json_each(?)) OR (chat.kind = 'direct' AND chat.contact_id IN (SELECT value FROM json_each(?))))
     ORDER BY label.name`,
    JSON.stringify(keys), JSON.stringify(keys),
  );
  for (const l of labels) out.get(l.key)?.labels.push({ id: l.id, name: l.name });
  return out;
}

const keyOfRow = (r) => (r.kind === 'direct' ? r.contact : r.chat);

async function decorateInbox(rows, ctx) {
  const { view, query } = ctx;
  // Pinned chats lead the plain list, however old they are.
  if (!query.view && !query.q && !query.before
    && view.get(`SELECT 1 AS one FROM chat_mark WHERE pinned = 1 AND chat_id IN (${SEEN_CHAT}) LIMIT 1`)) {
    const { rows: pinned } = await CORE.inbox({ ...ctx, query: { ...query, view: 'pinned' } });
    const first = new Set(pinned.map(keyOfRow));
    rows.splice(0, rows.length, ...pinned, ...rows.filter((r) => !first.has(keyOfRow(r))));
  }
  const marks = marksOf(view, rows.map(keyOfRow), ctx.desk.now());
  for (const r of rows) r.extra = { ...r.extra, organise: marks.get(keyOfRow(r)) };
}

function decorateChat(chat, ctx) {
  const { view, viewer, desk } = ctx;
  const at = desk.now();
  const key = chat.kind === 'direct' ? chat.contact : chat.id;
  const scheduled = view.all(
    `SELECT id, next_at, author_id FROM outbox WHERE state = 'queued' AND tries = 0 AND error IS NULL AND author = 'person' AND next_at > ? AND number_id IN (SELECT id FROM seen)
     AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen) AND (id = ? OR (kind = 'direct' AND contact_id = ?))) ORDER BY next_at`,
    at, chat.id, chat.kind === 'direct' ? chat.contact : null,
  ).map((o) => ({ id: o.id, at: o.next_at, mine: viewer.role === 'owner' || o.author_id === viewer.id }));
  chat.extra = { ...chat.extra, organise: { ...marksOf(view, [key], at).get(key), scheduled } };
}

/** One timer for the next snooze that ends: the open pages ask for the list again. */
function wake(desk) {
  const next = desk.store.view(SYSTEM).get(`SELECT min(snoozed_until) AS at FROM chat_mark WHERE snoozed_until > ? AND chat_id IN (${SEEN_CHAT})`, desk.now())?.at;
  if (!next) return desk.scheduler.remove('organise-wake');
  desk.scheduler.once('organise-wake', next, () => {
    desk.changed({ kind: 'inbox' }, null);
    wake(desk);
  });
}

const SCHEDULED = "state = 'queued' AND author = 'person' AND tries = 0 AND next_at - created_at > 60000";

function start(desk) {
  desk.store.view(SYSTEM).run(`UPDATE outbox SET state = 'failed', error = 'missed' WHERE ${SCHEDULED} AND next_at < ? AND number_id IN (SELECT id FROM seen)`, desk.now() - LATE_MS);
  wake(desk);
}

/** A new message of the contact: the chat is here again, and a STOP ends what was scheduled for him. */
function onIngest(result, event, desk) {
  if (result.type !== 'message' || !result.stored || event.message.direction !== 'in') return;
  const sys = desk.store.view(SYSTEM);
  sys.run(`UPDATE chat_mark SET done_at = NULL, snoozed_until = NULL WHERE chat_id = ? AND done_at IS NOT NULL AND chat_id IN (${SEEN_CHAT})`, result.chatId);
  if (result.contactId) {
    sys.run(
      `UPDATE outbox SET state = 'failed', error = 'opted-out' WHERE ${SCHEDULED} AND number_id IN (SELECT id FROM seen)
       AND chat_id IN (SELECT chat.id FROM chat JOIN contact ON contact.id = chat.contact_id WHERE contact.id = ? AND contact.opted_out = 1 AND chat.number_id IN (SELECT id FROM seen))`,
      result.contactId,
    );
  }
}

const word = (v) => v.replace(/\s+/g, ' ').trim();
const labelsChanged = (ctx, detail) => {
  ctx.desk.store.audit({ kind: 'organise', actor: actorOf(ctx.viewer), detail });
  ctx.desk.changed({ kind: 'inbox' }, null);
  return { ok: true };
};
/** Insert or change a row of one of the two lists (label, saved_reply), within its limit. */
function saveRow(ctx, table, prefix, max, values) {
  const { view, body, desk } = ctx;
  const names = Object.keys(values);
  const at = desk.now();
  if (body.id) {
    const extra = table === 'saved_reply' ? ', updated_at = ?' : '';
    const r = view.run(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')}${extra} WHERE id = ?`, ...Object.values(values), ...(extra ? [at] : []), body.id);
    if (Number(r.changes) !== 1) notFound();
  } else {
    if (view.get(`SELECT count(*) AS c FROM ${table}`).c >= max) no(409, 'too-many');
    const times = table === 'saved_reply' ? ['created_at', 'updated_at'] : ['created_at'];
    view.run(`INSERT INTO ${table} (id, ${[...names, ...times].join(', ')}) VALUES (?, ${[...names, ...times].map(() => '?').join(', ')})`, newId(prefix), ...Object.values(values), ...times.map(() => at));
  }
  return labelsChanged(ctx, { action: `${table}-save` });
}
function deleteRow(ctx, table, id) {
  if (Number(ctx.view.run(`DELETE FROM ${table} WHERE id = ?`, id).changes) !== 1) notFound();
  return labelsChanged(ctx, { action: `${table}-delete` });
}

const upsert = (view, column, chatId, value) => view.run(
  `INSERT INTO chat_mark (chat_id, ${column}) SELECT ?, ? WHERE ? IN (${SEEN_CHAT}) ON CONFLICT (chat_id) DO UPDATE SET ${column} = excluded.${column}`,
  chatId, value, chatId,
);
const putAway = (view, chatId, doneAt, until) => view.run(
  `INSERT INTO chat_mark (chat_id, done_at, snoozed_until) SELECT ?, ?, ? WHERE ? IN (${SEEN_CHAT}) ON CONFLICT (chat_id) DO UPDATE SET done_at = excluded.done_at, snoozed_until = excluded.snoozed_until`,
  chatId, doneAt, until, chatId,
);

const handlers = {
  async 'organise-lists'({ view }) {
    // SQLite's rows have no prototype; the answer's check takes plain objects.
    const plain = (sql) => view.all(sql).map((r) => ({ ...r }));
    return {
      labels: plain('SELECT id, name FROM label ORDER BY name COLLATE NOCASE'),
      replies: plain('SELECT id, title, body FROM saved_reply ORDER BY title COLLATE NOCASE'),
    };
  },

  async 'organise-mark'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const { action } = body;
    if (!body.chats.length) no(400, 'empty');
    if (body.chats.length > MARK_MAX) no(409, 'too-many');
    const at = desk.now();
    if (action === 'snooze' && !(body.until > at && body.until <= at + AHEAD_MS)) no(400, 'bad-time');
    // All of them are the viewer's to see, or nothing changes.
    const chats = body.chats.map((id) => chatSeen(view, id));
    const label = action === 'label' || action === 'unlabel' ? view.get('SELECT id FROM label WHERE id = ?', body.label) || notFound() : null;
    const all = new Map(chats.flatMap((c) => together(view, c)).map((c) => [c.id, c.number_id]));
    desk.store.tx(() => {
      for (const id of all.keys()) {
        if (action === 'done') putAway(view, id, at, null);
        else if (action === 'snooze') putAway(view, id, at, body.until);
        else if (action === 'reopen') putAway(view, id, null, null);
        else if (action === 'star' || action === 'unstar') upsert(view, 'starred', id, action === 'star' ? 1 : 0);
        else if (action === 'pin' || action === 'unpin') upsert(view, 'pinned', id, action === 'pin' ? 1 : 0);
        else if (action === 'label') view.run(`INSERT OR IGNORE INTO chat_label (chat_id, label_id) SELECT ?, ? WHERE ? IN (${SEEN_CHAT})`, id, label.id, id);
        else if (action === 'unlabel') view.run(`DELETE FROM chat_label WHERE chat_id = ? AND label_id = ? AND chat_id IN (${SEEN_CHAT})`, id, label.id);
        else view.run('UPDATE chat SET unread = 0 WHERE id = ? AND number_id IN (SELECT id FROM seen)', id);
      }
      const one = chats.length === 1 ? chats[0] : null;
      desk.store.audit({ kind: 'organise', actor: actorOf(viewer), number: one?.number_id ?? null, chat: one?.id ?? null, detail: { action, chats: chats.length } });
    });
    if (action === 'done' || action === 'reopen' || action === 'snooze') wake(desk);
    for (const [id, number] of all) desk.changed({ kind: 'inbox', id }, number);
    return { ok: true };
  },

  async 'organise-label-save'(ctx) {
    const name = word(ctx.body.name);
    if (!name) no(400, 'empty');
    if (ctx.view.get('SELECT 1 AS one FROM label WHERE lower(name) = lower(?) AND id IS NOT ?', name, ctx.body.id ?? null)) no(409, 'label-taken');
    return saveRow(ctx, 'label', ID_PREFIX.label, LABEL_MAX, { name });
  },
  'organise-label-delete': async (ctx) => deleteRow(ctx, 'label', ctx.params.label),
  async 'organise-reply-save'(ctx) {
    const title = word(ctx.body.title);
    const body = ctx.body.body.trim();
    if (!title || !body) no(400, 'empty');
    return saveRow(ctx, 'saved_reply', ID_PREFIX.reply, REPLY_MAX, { title, body });
  },
  'organise-reply-delete': async (ctx) => deleteRow(ctx, 'saved_reply', ctx.params.reply),

  async 'organise-later'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const c = sendTarget(view, chatSeen(view, ctx.params.chat), body.number);
    if (!body.text.trim()) no(400, 'nothing-to-send');
    const now = desk.now();
    const at = body.at ?? now + UNDO_MS;
    if (at < now || at > now + AHEAD_MS) no(400, 'bad-time');
    checkWindow(c, now);
    // The window only moves forward with a new message: open at `at` by what is known now, or not scheduled.
    if (c.kind === 'direct' && channelOf(c.number_kind)?.capabilities.window !== null && !windowOf(c.number_kind, c.last_in, at).open) throw new DeskError(409, 'window-later');
    const id = desk.store.tx(() => {
      const out = queueOut(view, { key: ownKey(viewer, body.key), chat: c.id, number: c.number_id, author: 'person', authorId: viewer.id, body: body.text.trim(), at: now, sendAt: at });
      hold(ctx, c);
      return out;
    });
    queued(ctx, c, id);
    return { outbox: id, at };
  },

  async 'organise-unsend'(ctx) {
    const { view, viewer, desk } = ctx;
    const o = view.get("SELECT * FROM outbox WHERE id = ? AND author = 'person' AND number_id IN (SELECT id FROM seen)", ctx.params.outbox);
    if (!o || (viewer.role !== 'owner' && o.author_id !== viewer.id)) notFound();
    const gone = view.run("DELETE FROM outbox WHERE id = ? AND state = 'queued' AND tries = 0 AND number_id IN (SELECT id FROM seen)", o.id);
    if (Number(gone.changes) !== 1) no(409, 'already-sent');
    desk.store.audit({ kind: 'organise', actor: actorOf(viewer), number: o.number_id, chat: o.chat_id, detail: { action: 'unsend', outbox: o.id } });
    // A draft of Tia's that was sent with Undo is a draft again (card-send wrote both with one time).
    const card = view.get(`SELECT * FROM card WHERE chat_id = ? AND state = 'sent' AND used_at = ? AND used_by = ? AND chat_id IN (${SEEN_CHAT})`, o.chat_id, o.created_at, o.author_id);
    const unchanged = !!card && textHash(o.body) === textHash(card.body);
    if (card) {
      view.run(`UPDATE card SET state = 'pending', used_at = NULL, used_by = NULL WHERE id = ? AND chat_id IN (${SEEN_CHAT})`, card.id);
      // Not sent, so it does not count toward "Send by itself".
      if (card.kind === 'pick' && card.rule_id && unchanged) desk.store.view(SYSTEM).run('UPDATE rule SET picks_unchanged = max(picks_unchanged - 1, 0) WHERE id = ?', card.rule_id);
    }
    desk.changed({ kind: 'chat', id: o.chat_id }, o.number_id);
    return { text: unchanged ? null : o.body };
  },
};

export default { HANDLERS: handlers, start, onIngest, inbox, decorateInbox, decorateChat };
