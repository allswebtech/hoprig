// Desk's outbox: every message to a customer is a row here first, then sent by the number's transport, retried
// when the transport says so, and sent once whatever happens (the row's key is the transport's idempotency key).
// A person's reply (routes.mjs send, card-send, template-send) and an approved rule (approve.mjs) queue the same way.
//
// The approval check at sending sits here, in the sender itself, so no way of starting Desk can miss it: right before a
// row goes to its transport, approve.mjs outboxAllowed checks it again (a rule's row: the rule still approved, on and
// hashing the same, its text byte for byte, a direct chat, not held, not opted out, the reply window open). Any answer
// but null fails the row as `rejected` with an audit row; nothing of it is sent.
//
// The transport is told the row's author (send's third argument), so a QR number paces a rule's send as a rule's. A
// `pace` refusal that says when the cap frees (`retryAt`) waits until then and is not counted as a try.
//
// What is logged: the row's id and the transport's error code. Never a body, a number's phone or a contact.
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { outboxAllowed } from './approve.mjs';
import { mediaDir, uploadsDir } from './paths.mjs';
import { ID_PREFIX, newId, SYSTEM } from './store.mjs';
import { SendError, unsureSend } from './transport.mjs';

export const MAX_TRIES = 8;
/** How long a person's message waits for Undo. */
export const UNDO_MS = 8000;
/** A scheduled message found this late (the computer was off or asleep) is not sent: the person decides. */
export const LATE_MS = 3_600_000;
const BATCH = 20;
const HOURS_WAIT_MS = 10 * 60_000;
const TICK_MS = 2000;

/** The hash of what is sent, kept with the row and in the audit (never the text itself). */
export const textHash = (text) => crypto.createHash('sha256').update(String(text ?? '')).digest('hex');
/** A message's kind from a file's type. */
export const kindOfType = (type) => (/^image\//.test(type) ? 'image' : /^video\//.test(type) ? 'video' : /^audio\//.test(type) ? 'audio' : 'document');
/** The wait before try `tries` + 1: 2 s, 4 s, 8 s ... at most 10 minutes. */
export const retryAfter = (tries) => Math.min(10 * 60_000, 2000 * 2 ** Math.max(0, tries - 1));
/** A paced row waits for its cap at most this long at a time (then the transport is asked again). */
export const PACE_WAIT_MAX_MS = 60 * 60_000;

/**
 * Queue one message through `view` (the viewer's view: the chat and the number must be his to see). Idempotent: a
 * second call with the same key gives the first row. → the outbox id
 */
export function queueOut(view, { key, chat, number, author, authorId, body = null, media = null, replyTo = null, template = null, subject = null, at = Date.now(), sendAt = at }) {
  const have = view.get('SELECT id, chat_id FROM outbox WHERE key = ? AND number_id IN (SELECT id FROM seen)', key);
  if (have) {
    if (have.chat_id !== chat) throw Object.assign(new Error('a key of another chat'), { status: 409, code: 'key-used' });
    return have.id;
  }
  const id = newId(ID_PREFIX.outbox);
  const hash = textHash(template ? JSON.stringify(template) : body ?? '');
  const r = view.run(
    `INSERT INTO outbox (id, key, chat_id, number_id, author, author_id, body, media, reply_to, template, subject, text_hash, state, next_at, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ? WHERE ? IN (SELECT id FROM seen)`,
    id, key, chat, number, author, authorId, body, media ? JSON.stringify(media) : null, replyTo, template ? JSON.stringify(template) : null, subject, hash, sendAt, at, number,
  );
  if (Number(r.changes) !== 1) throw Object.assign(new Error('not a number of this viewer'), { status: 404, code: 'not-found' });
  return id;
}

/** A composer's upload goes once its row is done (sent and copied for the page, or failed for good); no other file. */
function dropUpload(media) {
  if (!media || typeof media.path !== 'string' || path.dirname(path.resolve(media.path)) !== path.resolve(uploadsDir())) return;
  fs.rmSync(media.path, { force: true });
  fs.rmSync(`${media.path}.json`, { force: true });
}

/**
 * The sender: takes due rows and hands each to its number's transport. `transports`: a Map of number id → transport.
 * `changed(chatId, numberId)`: told after each row changes (the live socket). → { kick(), runOnce(), stop() }
 */
export function makeOutbox({ store, transports, now = Date.now, log = () => {}, changed = () => {}, tick = TICK_MS }) {
  const sys = store.view(SYSTEM);
  let busy = false;
  let again = false;
  let timer = null;
  let stopped = false;

  // A row still 'sending' at the start was cut off: it may have gone out, so the owner looks; it is never sent again.
  sys.run("UPDATE outbox SET state = 'failed', error = 'unsure' WHERE state = 'sending' AND number_id IN (SELECT id FROM seen)");

  const finish = (row, sent) => {
    store.tx(() => {
      const chat = sys.get('SELECT id, kind, thread FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', row.chat_id);
      if (!chat) return;
      const media = row.media ? JSON.parse(row.media) : null;
      const at = now();
      const id = newId(ID_PREFIX.message);
      const kind = media ? kindOfType(media.type) : 'text';
      const stored = media ? JSON.stringify({ type: media.type, size: media.size ?? null, name: media.name ?? null, ref: null }) : null;
      // The transport's own echo of this message may have come first: then this row takes it (author, author id).
      sys.run(
        `INSERT INTO message (id, chat_id, direction, author, author_id, external_id, kind, body, media, reply_to, status, history, at, subject)
         SELECT ?, ?, 'out', ?, ?, ?, ?, ?, ?, ?, 'sent', 0, ?, ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))
         ON CONFLICT (chat_id, external_id) DO UPDATE SET author = excluded.author, author_id = excluded.author_id`,
        id, chat.id, row.author === 'person' || row.author === 'rule' ? row.author : 'system', row.author_id, sent.externalId, row.template ? 'text' : kind, row.template ? null : row.body, stored, row.reply_ext, at, row.subject, chat.id,
      );
      const msg = sys.get('SELECT id FROM message WHERE chat_id = ? AND external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', chat.id, sent.externalId);
      sys.run("UPDATE outbox SET state = 'sent', external_id = ?, message_id = ?, error = NULL WHERE id = ? AND number_id IN (SELECT id FROM seen)", sent.externalId, msg.id, row.id);
      sys.run('UPDATE chat SET last_at = max(coalesce(last_at, 0), ?) WHERE id = ? AND number_id IN (SELECT id FROM seen)', at, chat.id);
      if (media && media.path) {
        try {
          fs.mkdirSync(mediaDir(), { recursive: true, mode: 0o700 });
          fs.copyFileSync(media.path, path.join(mediaDir(), msg.id));
        } catch {
          /* the message is sent; only its copy for the page is missing */
        }
      }
      dropUpload(media);
      store.audit({ kind: row.template ? 'template' : 'send', actor: row.author !== 'person' ? `${row.author}:${row.author_id}` : row.author_id === 'owner' ? 'owner' : `person:${row.author_id}`, number: row.number_id, chat: row.chat_id, detail: { outbox: row.id, hash: row.text_hash } });
    });
  };

  const fail = (row, e) => {
    const code = e instanceof SendError ? (e.unsure ? 'unsure' : e.code) : 'network';
    const retry = e instanceof SendError ? e.retry : true;
    // The hourly cap frees within the hour: the row waits for it and keeps its tries.
    if (code === 'pace' && Number.isSafeInteger(e.retryAt)) {
      const at = Math.min(Math.max(e.retryAt, now() + 1000), now() + PACE_WAIT_MAX_MS);
      sys.run("UPDATE outbox SET state = 'queued', next_at = ?, error = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)", at, code, row.id);
      return;
    }
    const tries = row.tries + 1;
    if (retry && tries < MAX_TRIES) {
      sys.run("UPDATE outbox SET state = 'queued', tries = ?, next_at = ?, error = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)", tries, now() + retryAfter(tries), code, row.id);
      return;
    }
    sys.run("UPDATE outbox SET state = 'failed', tries = ?, error = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)", tries, code, row.id);
    dropUpload(row.media ? JSON.parse(row.media) : null);
    store.audit({ kind: 'send-failed', actor: 'system', number: row.number_id, chat: row.chat_id, detail: { outbox: row.id, code } });
    log(`desk outbox ${row.id}: not sent (${code})`);
  };

  async function runOnce() {
    const due = sys.all(
      `SELECT outbox.*, chat.thread, chat.kind AS chat_kind, (SELECT m.external_id FROM message m WHERE m.id = outbox.reply_to) AS reply_ext
       FROM outbox JOIN chat ON chat.id = outbox.chat_id WHERE outbox.state = 'queued' AND outbox.next_at <= ? AND outbox.number_id IN (SELECT id FROM seen)
       ORDER BY outbox.created_at LIMIT ?`,
      now(), BATCH,
    );
    for (const row of due) {
      if (stopped) return;
      const took = sys.run("UPDATE outbox SET state = 'sending' WHERE id = ? AND state = 'queued' AND number_id IN (SELECT id FROM seen)", row.id);
      if (Number(took.changes) !== 1) continue;
      const t = transports.get(row.number_id);
      let sent = null;
      try {
        // Only what the owner approved: checked again right before it goes, whatever happened between the queue and now.
        const why = outboxAllowed(store, row.id, now());
        // A follow-up or a campaign message outside its hours waits for them; no try is counted.
        if (why === 'quiet' || why === 'outside-hours') throw new SendError('pace', why, { retryAt: now() + HOURS_WAIT_MS });
        if (why) throw new SendError('rejected', `a rule's send was stopped: ${why}`);
        if (!t) throw new SendError('not-linked');
        const media = row.media ? JSON.parse(row.media) : null;
        const out = { key: row.key };
        if (row.template) out.template = JSON.parse(row.template);
        else {
          if (row.body) out.body = row.body;
          if (row.subject) out.subject = row.subject;
          if (media) out.media = { path: media.path, type: media.type, name: media.name ?? null };
          if (row.reply_ext) out.replyTo = row.reply_ext;
        }
        // To the transport, whatever no person pressed is a rule's send: the QR way paces it as one.
        // `first`: a person's press that starts a chat (features/grow.mjs alone writes such a key: a person's own keys begin `p:`).
        const how = { author: row.author === 'person' ? 'person' : 'rule', first: row.author === 'person' && row.key.startsWith('first:') };
        sent = await t.send({ thread: row.thread, kind: row.chat_kind }, out, how);
        finish(row, sent);
      } catch (e) {
        try {
          // It went and only saving that failed: never again by itself.
          fail(row, sent ? unsureSend('sent, not saved') : e);
        } catch {
          log(`desk outbox ${row.id}: its state could not be written`);
        }
      }
      changed(row.chat_id, row.number_id);
    }
  }

  async function kick() {
    if (stopped) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        await runOnce();
      } while (again && !stopped);
    } catch {
      log('desk outbox: a round failed');
    } finally {
      busy = false;
    }
  }

  if (tick > 0) {
    timer = setInterval(() => kick(), tick);
    timer.unref?.();
  }
  return Object.freeze({
    kick,
    runOnce,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  });
}
