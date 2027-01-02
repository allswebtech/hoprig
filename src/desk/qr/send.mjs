// Sending on a QR number: the rules the transport keeps itself (src/desk/transport.mjs: "a second wall, not the first";
// Desk's routes and rules check the same before they queue), and what Baileys is given. The store's row of a sent
// message is the outbox's (src/desk/outbox.mjs), with the rule for the echo of the send that came first.
//
//   replies only   a QR number writes only within 24 hours of the contact's last message in that chat (WhatsApp's
//                  Terms name auto-messaging), in a group too. The one exception: a first message a person pressed,
//                  to one person who never wrote, with the caps of features/grow.mjs
//   pace           typing is shown before every send (2 to 5 s for a rule, about a second for a person), sends of one
//                  number go one after the other, and a number sends at most PER_HOUR.rule rule answers and
//                  PER_HOUR.all messages in all in any 60 minutes (WhatsApp's Terms name auto-messaging; Baileys'
//                  docs say no pace makes unwanted messages safe, so the caps are low)
//   groups         a rule never writes in a group; a person may, in his own groups
//   one id per key the message id is made from the outbox key, so a retry after a cut sends the same message again
//                  (WhatsApp keeps one per id) and the store keeps one row (unique per chat and id)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SendError } from '../transport.mjs';

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const PER_HOUR = Object.freeze({ rule: 30, all: 120 });
/** WhatsApp's own limits by kind (bytes): a picture, a video or a voice note at 16 MB, a document at 100 MB. */
export const MEDIA_MAX = Object.freeze({ image: 16 * 1024 * 1024, video: 16 * 1024 * 1024, audio: 16 * 1024 * 1024, document: 100 * 1024 * 1024 });

/** May a QR number write in a chat whose contact last wrote at `lastInAt`? (null: he never wrote: no) */
export function canReply(lastInAt, now) {
  return Number.isFinite(lastInAt) && lastInAt > 0 && now - lastInAt <= REPLY_WINDOW_MS;
}

/** How long typing shows before a send: a rule 2 to 5 s, a person 0.8 to 1.5 s. */
export const typingMs = (author, rand = Math.random) => (author === 'rule' ? 2000 + Math.floor(rand() * 3000) : 800 + Math.floor(rand() * 700));

/**
 * The hourly caps of one number. check(author) → { ok: true } | { ok: false, retryAt } (when the oldest send of the
 * window leaves it); take(author) counts a send.
 */
export function makePacer({ now = Date.now, perHour = PER_HOUR } = {}) {
  let sent = [];
  const prune = () => {
    const from = now() - HOUR_MS;
    sent = sent.filter((s) => s.at > from);
  };
  return {
    check(author) {
      prune();
      if (sent.length >= perHour.all) return { ok: false, retryAt: sent[0].at + HOUR_MS };
      const rules = sent.filter((s) => s.author === 'rule');
      if (author === 'rule' && rules.length >= perHour.rule) return { ok: false, retryAt: rules[0].at + HOUR_MS };
      return { ok: true };
    },
    take(author) {
      sent.push({ at: now(), author: author === 'rule' ? 'rule' : 'person' });
    },
    count: () => (prune(), sent.length),
  };
}

/** The WhatsApp message id of the send with outbox key `key` on number `number`: the same key, the same id. */
export const outId = (number, key) => `3EB0${crypto.createHash('sha256').update(`${number}\n${key}`).digest('hex').toUpperCase().slice(0, 18)}`;

/** The kind of a file by its type: a picture (never SVG: it is a document), a video, a voice note or a document. */
export function fileKind(type) {
  const t = String(type || '').toLowerCase();
  if (t.startsWith('image/') && t !== 'image/svg+xml') return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  return 'document';
}

/** Is `file` inside `dir` (both by their real places)? */
function inside(dir, file) {
  let d;
  let f;
  try {
    d = fs.realpathSync(dir);
    f = fs.realpathSync(file);
  } catch {
    return false;
  }
  const rel = path.relative(d, f);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * What Baileys' sendMessage is given for a checked OUT_MESSAGE: text, or one file from Desk's media folder (`mediaDir`)
 * with the text as its caption. A template is the API's alone: refused.
 */
export function contentFor(m, { mediaDir }) {
  if (m.template) throw new SendError('rejected', 'templates are for API numbers');
  if (!m.media) return { text: m.body };
  if (!mediaDir || !inside(mediaDir, m.media.path)) throw new SendError('rejected', 'a file is sent only from Desk\'s media folder');
  const kind = fileKind(m.media.type);
  const size = fs.statSync(m.media.path).size;
  if (size > MEDIA_MAX[kind]) throw new SendError('too-big');
  const bytes = fs.readFileSync(m.media.path);
  const caption = m.body || undefined;
  if (kind === 'document') return { document: bytes, mimetype: m.media.type, fileName: m.media.name || path.basename(m.media.path), caption };
  if (kind === 'audio') return { audio: bytes, mimetype: m.media.type };
  return { [kind]: bytes, mimetype: m.media.type, caption };
}

/** A Baileys send failure as the contract's SendError: a closed link, the network, or a refusal. */
export function sendErrorOf(e) {
  if (e instanceof SendError) return e;
  const code = e?.output?.statusCode;
  if (code === 428 || code === 440 || code === 401 || /connection closed/i.test(String(e?.message))) return new SendError('not-linked');
  if (code === 408 || (Number.isSafeInteger(code) && code >= 500) || ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED'].includes(e?.code)) return new SendError('network');
  return new SendError('rejected', 'WhatsApp refused the message');
}
