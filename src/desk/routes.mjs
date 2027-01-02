// Desk's public routes: one handler per route of src/desk/routes.list.mjs, and nothing else (server.mjs answers 404 to
// any other request). server.mjs has already checked, before a handler runs: the sign-in (who: person or owner), the
// owner's routes (a member gets 403), the path's ids, the query and the body against the list's shapes. A handler's
// JSON answer is checked against the list's answer shape after it (an answer out of shape is a 500), so no field the
// list does not name (a token, a secret, a key) can leave.
//
// The person filter is the store's: every query runs in `ctx.view`, the view of the signed-in person, and names
// the table `seen`. A row of a number the person does not see is "not found" (404), never "forbidden", so its being
// there does not show either.
//
// Parts built in other modules plug in through `desk.parts` (server.mjs startDesk), each said where it is used:
//   makeTransport({ number, kind })  a transport of the contract (qr/ or api/); the fake in the tests
//   api       { connect, hookInfo, tokenEnds }                    the API way's checks and keys
//   hook      { handshake, receive }                              Meta's callback: raw request and answer
//   rules     { list, add, edit, approve, switch, mode, remove, accept, dismiss }   rules and proposals
//   draft(ctx)                                                    Tia's draft for a chat
//   onIngest(result, event)                                       after a transport's event is stored
// A part that is missing answers 503 `not-ready`.
import fs from 'node:fs';
import path from 'node:path';
import { mediaDir, uploadsDir } from './paths.mjs';
import { channelList, channelOf } from './channels/registry.mjs';
import { newId, SYSTEM } from './store.mjs';
import { kindOfType, queueOut, textHash, UNDO_MS } from './outbox.mjs';
import { clearCookie, setCookie } from './signin.mjs';
import { readJson } from './localapi.mjs';
import { checkShape } from './shape.mjs';
import { chatLink, tellPerson } from './tell.mjs';
import { AssignError, assignChat } from './assign.mjs';

export const WINDOW_MS = 24 * 3_600_000; // both WhatsApp ways; every channel's is its capability `window`
/** A direct chat waits for a person when its newest live message (not history) came from the contact. SQL over `chat`. */
export const LAST_DIRECTION = '(SELECT m.direction FROM message m WHERE m.chat_id = chat.id AND m.history = 0 ORDER BY m.at DESC, m.rowid DESC LIMIT 1)';
export const HOLD_MS = 12 * 3_600_000;
export const MEDIA_MAX = 25 * 1024 * 1024;
const PAGE = 50;

/** An answer that is not 200: `code` is a word the page turns into its own words. */
export class DeskError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export const no = (status, code) => {
  throw new DeskError(status, code);
};
export const notFound = () => no(404, 'not-found');
const notReady = () => no(503, 'not-ready');
/** The handler wrote its own answer (bytes, a page, text, the WebSocket). */
export const RAW = Symbol('raw');

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/** A customer's text as one short line of a record (no control character, at most `n` characters). */
export const line = (t, n = 300) => (t == null ? null : String(t).replace(CONTROL, ' ').slice(0, n));
const bool = (v) => v === 1 || v === true;
const live = (holder, until, at) => (holder && until && until > at ? holder : null);
const likeText = (q) => `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The line above the composer: the API's 24-hour window, or the QR number's replies-only rule; both from the contact's last message. */
export function windowOf(kind, lastIn, at) {
  const ms = channelOf(kind)?.capabilities.window ?? WINDOW_MS;
  const open = !!lastIn && at - lastIn < ms;
  return { kind, open, closesAt: lastIn ? lastIn + ms : null };
}

/** The types a page may show inline, each checked by its first bytes; anything else is a download. SVG never inline (it can carry script). */
const INLINE = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'video/mp4': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
  'audio/mp4': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
  'video/webm': (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  'audio/webm': (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  'audio/ogg': (b) => b.subarray(0, 4).toString('latin1') === 'OggS',
  'audio/mpeg': (b) => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
};
const baseType = (t) => String(t || '').split(';')[0].trim().toLowerCase();
export const shownAs = (type) => (Object.hasOwn(INLINE, baseType(type)) ? 'inline' : 'download');
/** How a media file is served: its own type only when its bytes are that type, else a download. */
export function serveAs(type, bytes) {
  const t = baseType(type);
  if (Object.hasOwn(INLINE, t) && bytes.length >= 12 && INLINE[t](bytes)) return { type: t, inline: true };
  return { type: 'application/octet-stream', inline: false };
}

const mediaFile = (messageId) => path.join(mediaDir(), messageId);
const uploadFile = (id) => path.join(uploadsDir(), id);
/** The uploads not sent of these chats (a contact deleted), each with its record. */
function dropUploads(chats) {
  const of = new Set(chats);
  let names = [];
  try {
    names = fs.readdirSync(uploadsDir()).filter((n) => n.endsWith('.json'));
  } catch {
    return;
  }
  for (const n of names) {
    const file = path.join(uploadsDir(), n);
    try {
      if (!of.has(JSON.parse(fs.readFileSync(file, 'utf8')).chat)) continue;
    } catch {
      continue;
    }
    fs.rmSync(file.slice(0, -'.json'.length), { force: true });
    fs.rmSync(file, { force: true });
  }
}

// ---- records ----

function numberRecord(view, n, desk) {
  const month = new Date(desk.now());
  const from = Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);
  const sent = n.kind === 'api' ? Number(view.get("SELECT count(*) AS c FROM outbox WHERE number_id = ? AND state = 'sent' AND created_at >= ? AND number_id IN (SELECT id FROM seen)", n.id, from).c) : null;
  let tokenEnds = null;
  try {
    tokenEnds = n.kind === 'api' && desk.parts.api?.tokenEnds ? desk.parts.api.tokenEnds(n.id) ?? null : null;
  } catch {
    tokenEnds = null;
  }
  // Where an API number's callback was given to Meta (its number-add event: the temporary address only by the owner's
  // check allowance; before that event said so, always the Custom link), and Desk's address now. Connected on the
  // temporary address: for a check only. Connected on the Custom link while Desk has no Custom link now: Meta's
  // messages stop until it is back. Not said while Desk's address is not known (the dashboard did not answer).
  const nowOn = n.kind === 'api' ? desk.knownAddress?.()?.kind ?? null : null;
  // (The event table is the owner's: read through the system view, for a number the viewer already sees.)
  const metaOn = n.kind === 'api' ? (desk.store.view(SYSTEM).get("SELECT json_extract(detail, '$.on') AS on_ FROM event WHERE kind = 'number-add' AND number_id = ? AND number_id IN (SELECT id FROM seen) ORDER BY id DESC LIMIT 1", n.id)?.on_ === 'temporary' ? 'temporary' : 'custom') : null;
  const temporary = n.kind === 'api' ? metaOn === 'temporary' && nowOn === 'temporary' : null;
  const customGone = n.kind === 'api' ? metaOn === 'custom' && nowOn !== null && nowOn !== 'custom' && nowOn !== 'unknown' : null;
  return { id: n.id, kind: n.kind, label: n.label, phone: n.phone, seenBy: n.seen_by, routeTo: n.route_to, state: n.state, stateAt: n.state_at, tokenEnds, sentThisMonth: sent, temporary, customGone };
}
const numbersOf = (view, desk) => view.all('SELECT * FROM number WHERE id IN (SELECT id FROM seen) AND removed_at IS NULL ORDER BY created_at').map((n) => numberRecord(view, n, desk));
export function numberSeen(view, id, { kind = null } = {}) {
  const n = view.get('SELECT * FROM number WHERE id = ? AND id IN (SELECT id FROM seen) AND removed_at IS NULL', id);
  if (!n || (kind && n.kind !== kind)) notFound();
  return n;
}

export function chatSeen(view, id) {
  const c = view.get(
    `SELECT chat.*, number.kind AS number_kind, number.label AS number_label FROM chat JOIN number ON number.id = chat.number_id
     WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen)`,
    id,
  );
  return c || notFound();
}
export function contactSeen(view, id) {
  const c = view.get('SELECT * FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', id);
  return c || notFound();
}

/** A number of the contact's chats the viewer sees: who may be told of a change of the contact. */
const contactNumber = (view, id) => view.get('SELECT number_id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen) LIMIT 1', id)?.number_id ?? null;

function personNames(desk) {
  const out = new Map();
  for (const p of desk.store.view(SYSTEM).all('SELECT id, name FROM person')) out.set(p.id, p.name);
  return out;
}

function contactRecord(view, c, desk) {
  const ids = view.all(
    `SELECT identity.number_id, number.label, identity.phone, identity.name FROM identity JOIN number ON number.id = identity.number_id
     WHERE identity.contact_id = ? AND identity.number_id IN (SELECT id FROM seen) ORDER BY number.created_at`,
    c.id,
  );
  return {
    id: c.id, name: c.name, stage: c.stage, note: c.note, assignee: c.assignee, holder: live(c.holder, c.hold_until, desk.now()), optedOut: bool(c.opted_out),
    identities: ids.map((i) => ({ number: i.number_id, numberLabel: i.label, phone: i.phone, name: i.name })),
  };
}

function mediaRecord(messageId, json) {
  if (!json) return null;
  let m;
  try {
    m = JSON.parse(json);
  } catch {
    return null;
  }
  return { id: messageId, type: line(m.type, 120) || 'application/octet-stream', size: Number.isSafeInteger(m.size) ? m.size : null, name: line(m.name), fetched: fs.existsSync(mediaFile(messageId)), shown: shownAs(m.type) };
}

function messageRecords(view, rows, desk) {
  const names = personNames(desk);
  return rows.map((m) => {
    let replyTo = null;
    if (m.reply_to) replyTo = view.get('SELECT id FROM message WHERE chat_id = ? AND external_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', m.chat_id, m.reply_to)?.id ?? null;
    return {
      id: m.id, chat: m.chat_id, direction: m.direction, author: m.author, authorName: m.author === 'person' ? names.get(m.author_id) ?? null : null,
      sender: m.chat_kind === 'group' && m.direction === 'in' ? line(m.sender_name || m.sender_phone, 200) : null,
      kind: m.kind, body: m.body, subject: line(m.subject, 1000), media: mediaRecord(m.id, m.media), replyTo, status: m.status, history: bool(m.history), at: m.at, number: m.number_id,
    };
  });
}
/** The outbox rows not yet sent, shown at the end of the timeline as queued (or failed). */
function pendingRecords(view, chatIds, desk) {
  const names = personNames(desk);
  return view.all(
    `SELECT outbox.* FROM outbox WHERE outbox.chat_id IN (SELECT id FROM chat WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen))
     AND outbox.message_id IS NULL AND outbox.state <> 'sent' ORDER BY outbox.created_at`,
    JSON.stringify(chatIds),
  ).map((o) => {
    const media = o.media ? JSON.parse(o.media) : null;
    return {
      id: o.id, chat: o.chat_id, direction: 'out', author: o.author === 'person' || o.author === 'rule' ? o.author : 'system', authorName: o.author === 'person' ? names.get(o.author_id) ?? null : null, sender: null,
      kind: media ? kindOfType(media.type) : 'text', body: o.template ? null : o.body, media: null, replyTo: null, status: o.state !== 'failed' ? 'queued' : o.error === 'unsure' ? 'unsure' : 'failed', history: false, at: o.created_at, number: o.number_id,
    };
  });
}

/** The chats of one timeline: every direct chat of the contact the viewer sees, or the group alone. */
const timelineChats = (view, c) => (c.kind !== 'direct' ? [c.id] : view.all("SELECT id FROM chat WHERE kind = 'direct' AND contact_id = ? AND number_id IN (SELECT id FROM seen) ORDER BY last_at DESC", c.contact_id).map((r) => r.id));

function messagesOf(view, chatIds, desk, before = null) {
  const rows = view.all(
    `SELECT message.*, chat.number_id, chat.kind AS chat_kind, identity.name AS sender_name, identity.phone AS sender_phone
     FROM message JOIN chat ON chat.id = message.chat_id LEFT JOIN identity ON identity.id = message.sender_id
     WHERE chat.id IN (SELECT value FROM json_each(?)) AND chat.number_id IN (SELECT id FROM seen) AND (? IS NULL OR message.at < ?)
     ORDER BY message.at DESC, message.rowid DESC LIMIT ?`,
    JSON.stringify(chatIds), before, before, PAGE + 1,
  );
  const more = rows.length > PAGE;
  return { messages: messageRecords(view, rows.slice(0, PAGE).reverse(), desk), more };
}

function cardRecord(k) {
  // Tia's "needs a person" is kept in the card's maker (approve.mjs TIA_PERSON): no column of its own.
  return k ? { id: k.id, kind: k.kind, body: k.body, rule: k.rule_id, madeBy: k.made_by === 'tia:person' ? 'tia' : k.made_by, expiresAt: k.expires_at, person: k.made_by === 'tia:person' } : null;
}

function chatRecord(view, c, desk) {
  const at = desk.now();
  const contact = c.contact_id ? view.get('SELECT * FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id) : null;
  const chats = timelineChats(view, c);
  const numbers = view.all('SELECT DISTINCT number_id FROM chat WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen)', JSON.stringify(chats)).map((r) => r.number_id);
  const card = view.get(
    `SELECT * FROM card WHERE chat_id IN (SELECT value FROM json_each(?)) AND kind IN ('draft','pick') AND state = 'pending' AND (expires_at IS NULL OR expires_at > ?)
     AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY created_at DESC LIMIT 1`,
    JSON.stringify(chats), at,
  );
  const earlier = view.get('SELECT max(message.at) AS at FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.id IN (SELECT value FROM json_each(?)) AND message.history = 1 AND chat.number_id IN (SELECT id FROM seen)', JSON.stringify(chats));
  return {
    id: c.id, kind: c.kind, title: line(c.kind !== 'direct' ? c.title || contact?.name : contact?.name || titlePhone(view, c.contact_id), 300) || '', contact: c.contact_id, number: c.number_id, numbers,
    holder: contact ? live(contact.holder, contact.hold_until, at) : null, holdUntil: contact && live(contact.holder, contact.hold_until, at) ? contact.hold_until : null,
    url: c.url ?? null, assignee: contact?.assignee ?? null, window: c.kind === 'direct' && channelOf(c.number_kind)?.capabilities.window ? windowOf(c.number_kind, c.last_in, at) : null, card: cardRecord(card), earlierFrom: earlier?.at ?? null,
  };
}
const titlePhone = (view, contactId) => (contactId ? view.get('SELECT phone FROM identity WHERE contact_id = ? AND phone IS NOT NULL AND number_id IN (SELECT id FROM seen) LIMIT 1', contactId)?.phone ?? null : null);

// ---- who may be told, and the audit's actor ----

export const actorOf = (viewer) => (viewer.role === 'owner' ? 'owner' : `person:${viewer.id}`);
export function livePerson(desk, id) {
  return desk.store.view(SYSTEM).get("SELECT id, name, role, available, tell FROM person WHERE id = ? AND removed_at IS NULL AND (role = 'owner' OR role = 'member')", id) || null;
}
const meRecord = (p) => ({ id: p.id, name: p.name, role: p.role, available: bool(p.available) });
async function base(desk, req) {
  const a = await desk.address();
  if (a.url) return a.url.replace(/\/+$/, '');
  const host = String(req.headers.host || '').replace(/[^A-Za-z0-9.:[\]-]/g, '');
  return `https://${host}`;
}

// ---- the send checks: the person sees the number (the view), the window, the outbox ----

export function sendTarget(view, c, number) {
  if (!number || number === c.number_id) return c;
  if (c.kind !== 'direct') notFound();
  const other = view.get(
    `SELECT chat.*, number.kind AS number_kind, number.label AS number_label FROM chat JOIN number ON number.id = chat.number_id
     WHERE chat.kind = 'direct' AND chat.contact_id = ? AND chat.number_id = ? AND chat.number_id IN (SELECT id FROM seen)`,
    c.contact_id, number,
  );
  return other || notFound();
}
export function checkWindow(c, at) {
  if (c.kind !== 'direct' || channelOf(c.number_kind)?.capabilities.window === null) return;
  if (!windowOf(c.number_kind, c.last_in, at).open) no(409, c.number_kind === 'qr' ? 'replies-only' : 'window-closed');
}
/** A person's reply takes the chat for 12 h: the rules and Tia's picks stop in it. */
export function hold(ctx, c) {
  if (c.kind !== 'direct') return;
  const until = ctx.desk.now() + HOLD_MS;
  ctx.view.run('UPDATE contact SET holder = ?, hold_until = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', ctx.viewer.id, until, c.contact_id);
  ctx.desk.store.audit({ kind: 'hold', actor: actorOf(ctx.viewer), number: c.number_id, chat: c.id, contact: c.contact_id, detail: { until } });
}
/** The key a person gave, made his own: two people cannot reach each other's rows by a key. */
export const ownKey = (viewer, key) => `p:${viewer.id}:${key}`;
export const queued = (ctx, c, id) => {
  ctx.desk.outbox.kick();
  ctx.desk.changed({ kind: 'chat', id: c.id }, c.number_id);
  return { outbox: id };
};

// ---- the handlers, by route name ----

const page = (file, type) => async (ctx) => {
  let bytes;
  try {
    bytes = fs.readFileSync(path.join(ctx.desk.web, file));
  } catch {
    notFound();
  }
  ctx.res.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
  ctx.res.end(bytes);
  return RAW;
};
const rulePart = (name) => async (ctx) => {
  const r = ctx.desk.parts.rules;
  if (!r || typeof r[name] !== 'function') notReady();
  return r[name](ctx);
};

export const HANDLERS = Object.freeze({
  page: page('index.html', 'text/html; charset=utf-8'),
  'page-script': page('desk.js', 'text/javascript; charset=utf-8'),
  'page-style': page('desk.css', 'text/css; charset=utf-8'),
  'page-module': (ctx) => {
    if (!/^[a-z][a-z0-9-]{0,30}\.js$/.test(ctx.params.file)) notFound();
    return page(path.join('m', ctx.params.file), 'text/javascript; charset=utf-8')(ctx);
  },

  async signin(ctx) {
    const { desk, req, res, body } = ctx;
    const addr = desk.clientAddr(req);
    const wait = desk.slow.wait(addr);
    if (wait > 0) {
      res.setHeader('retry-after', String(Math.ceil(wait / 1000)));
      no(429, 'wait');
    }
    const got = desk.signin.take(body.token, { label: body.label });
    const person = got && livePerson(desk, got.person);
    if (!person) {
      if (got) desk.signin.end(got.device.id);
      desk.slow.fail(addr);
      no(401, 'link-used-or-old');
    }
    desk.slow.ok(addr);
    desk.store.audit({ kind: 'signin', actor: person.role === 'owner' ? 'owner' : `person:${person.id}`, detail: { device: got.device.id } });
    res.setHeader('set-cookie', setCookie(got.device.token));
    return { me: meRecord(person) };
  },
  async signout(ctx) {
    ctx.desk.signin.end(ctx.device);
    ctx.desk.live.dropDevice(ctx.device);
    ctx.desk.store.audit({ kind: 'signout', actor: actorOf(ctx.viewer), detail: { device: ctx.device } });
    ctx.res.setHeader('set-cookie', clearCookie());
    return { ok: true };
  },
  me: async (ctx) => ({
    me: meRecord(ctx.me), numbers: numbersOf(ctx.view, ctx.desk), channels: channelList(),
    pages: ctx.desk.pages.filter((p) => p.who !== 'owner' || ctx.me.role === 'owner'),
  }),
  async available(ctx) {
    // The one write of the people a member makes: his own Available mark, by Desk itself (the member's view never writes `person`).
    ctx.desk.store.view(SYSTEM).run('UPDATE person SET available = ? WHERE id = ? AND removed_at IS NULL', ctx.body.available ? 1 : 0, ctx.me.id);
    ctx.desk.changed({ kind: 'people', id: ctx.me.id }, null, { ownerOnly: true });
    return { ok: true };
  },

  'hook-handshake': async (ctx) => {
    if (!ctx.desk.parts.hook?.handshake) notReady();
    await ctx.desk.parts.hook.handshake({ number: ctx.params.number, query: ctx.query, req: ctx.req, res: ctx.res });
    return RAW;
  },
  hook: async (ctx) => {
    if (!ctx.desk.parts.hook?.receive) notReady();
    await ctx.desk.parts.hook.receive({ number: ctx.params.number, req: ctx.req, res: ctx.res });
    return RAW;
  },

  async inbox(ctx) {
    const { view, query, desk, viewer } = ctx;
    const at = desk.now();
    const show = query.show || 'all';
    const where = {
      mine: "chat.kind = 'direct' AND chat.hidden = 0 AND (contact.assignee = ? OR (contact.holder = ? AND contact.hold_until > ?))",
      waiting: `chat.kind = 'direct' AND chat.hidden = 0 AND contact.opted_out = 0 AND ${LAST_DIRECTION} = 'in' AND (? IS NOT NULL OR ? IS NOT NULL OR ? IS NOT NULL)`,
      all: 'chat.hidden = 0 AND (? IS NOT NULL OR ? IS NOT NULL OR ? IS NOT NULL)',
      groups: "chat.kind = 'group' AND (? IS NOT NULL OR ? IS NOT NULL OR ? IS NOT NULL)",
    }[show];
    // The features' own views and filters (features/registry.mjs `inbox`), each one more AND.
    const more = desk.features.map((f) => f.inbox?.({ show, view: query.view ?? null, viewer, at })).filter(Boolean);
    const q = query.q ? likeText(query.q) : null;
    const rows = view.all(
      `SELECT chat.id, chat.kind, chat.contact_id, chat.title, chat.last_at, chat.last_in, chat.unread, chat.hidden, chat.number_id, number.label AS number_label,
         number.kind AS channel, contact.name AS contact_name, contact.assignee, contact.holder, contact.hold_until, contact.opted_out,
         (SELECT m.body FROM message m WHERE m.chat_id = chat.id ORDER BY m.at DESC, m.rowid DESC LIMIT 1) AS last_line, ${LAST_DIRECTION} AS last_direction,
         (SELECT i.phone FROM identity i WHERE i.contact_id = chat.contact_id AND i.phone IS NOT NULL AND i.number_id IN (SELECT id FROM seen) LIMIT 1) AS phone
       FROM chat JOIN number ON number.id = chat.number_id LEFT JOIN contact ON contact.id = chat.contact_id
       WHERE chat.number_id IN (SELECT id FROM seen) AND chat.last_at IS NOT NULL AND (? IS NULL OR chat.last_at < ?) AND ${where}
         ${more.map((m) => `AND (${m.sql})`).join(' ')}
         AND (? IS NULL OR coalesce(contact.name, '') LIKE ? ESCAPE '\\' OR coalesce(chat.title, '') LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM identity i WHERE i.contact_id = chat.contact_id AND i.number_id IN (SELECT id FROM seen) AND (coalesce(i.phone, '') LIKE ? ESCAPE '\\' OR coalesce(i.name, '') LIKE ? ESCAPE '\\')))
       ORDER BY chat.last_at DESC LIMIT ?`,
      query.before ?? null, query.before ?? null, viewer.id, viewer.id, at, ...more.flatMap((m) => m.params ?? []), q, q, q, q, q, PAGE * 4 + 1,
    );
    // One row per contact (all his direct chats on every number), or per group.
    const out = [];
    const byContact = new Map();
    for (const r of rows) {
      if (r.kind === 'direct' && byContact.has(r.contact_id)) {
        byContact.get(r.contact_id).unread += r.unread;
        continue;
      }
      const row = {
        chat: r.id, channel: r.channel, kind: r.kind, contact: r.contact_id, name: line(r.kind === 'direct' ? r.contact_name || r.phone : r.title || r.contact_name, 300) || '', lastLine: line(r.last_line), lastAt: r.last_at,
        unread: r.unread, number: r.number_id, numberLabel: r.number_label, holder: live(r.holder, r.hold_until, at), assignee: r.assignee ?? null,
        waiting: r.kind === 'direct' && r.last_direction === 'in' && !bool(r.opted_out) && !bool(r.hidden), hidden: bool(r.hidden),
      };
      if (r.kind === 'direct') byContact.set(r.contact_id, row);
      out.push(row);
    }
    const shown = out.slice(0, PAGE);
    for (const f of desk.features) await f.decorateInbox?.(shown, ctx);
    return { rows: shown, more: out.length > PAGE || rows.length > PAGE * 4 };
  },
  async search(ctx) {
    const hits = ctx.view.search(ctx.query.q, { limit: PAGE });
    const names = new Map(ctx.view.all(
      `SELECT chat.id, coalesce(CASE WHEN chat.kind = 'direct' THEN contact.name ELSE chat.title END, contact.name) AS name FROM chat LEFT JOIN contact ON contact.id = chat.contact_id
       WHERE chat.id IN (SELECT value FROM json_each(?)) AND chat.number_id IN (SELECT id FROM seen)`,
      JSON.stringify(hits.map((h) => h.chat_id)),
    ).map((r) => [r.id, r.name]));
    return { hits: hits.map((h) => ({ chat: h.chat_id, name: line(names.get(h.chat_id)), message: h.id, at: h.at, line: line(h.body) || '' })) };
  },
  async chat(ctx) {
    const c = chatSeen(ctx.view, ctx.params.chat);
    const chats = timelineChats(ctx.view, c);
    const { messages, more } = messagesOf(ctx.view, chats, ctx.desk);
    const contact = c.contact_id ? contactRecord(ctx.view, contactSeen(ctx.view, c.contact_id), ctx.desk) : null;
    const shown = chatRecord(ctx.view, c, ctx.desk);
    for (const f of ctx.desk.features) await f.decorateChat?.(shown, ctx);
    return { chat: shown, contact, messages: [...messages, ...pendingRecords(ctx.view, chats, ctx.desk)], more };
  },
  async 'chat-earlier'(ctx) {
    const c = chatSeen(ctx.view, ctx.params.chat);
    return messagesOf(ctx.view, timelineChats(ctx.view, c), ctx.desk, ctx.query.before);
  },
  async 'chat-read'(ctx) {
    const c = chatSeen(ctx.view, ctx.params.chat);
    ctx.view.run('UPDATE chat SET unread = 0 WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen)', JSON.stringify(timelineChats(ctx.view, c)));
    ctx.desk.changed({ kind: 'inbox', id: c.id }, c.number_id);
    return { ok: true };
  },
  async send(ctx) {
    const { view, body, desk, viewer } = ctx;
    const c = sendTarget(view, chatSeen(view, ctx.params.chat), body.number);
    let media = null;
    if (body.file) {
      let meta;
      try {
        meta = JSON.parse(fs.readFileSync(`${uploadFile(body.file)}.json`, 'utf8'));
      } catch {
        notFound();
      }
      if (meta.chat !== ctx.params.chat || meta.by !== viewer.id) notFound();
      media = { path: uploadFile(body.file), type: meta.type, name: meta.name, size: meta.size };
    }
    if (!media && !(body.text && body.text.trim())) no(400, 'nothing-to-send');
    checkWindow(c, desk.now());
    const replyTo = body.replyTo && view.get('SELECT id FROM message WHERE id = ? AND chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', body.replyTo, c.id) ? body.replyTo : null;
    const id = desk.store.tx(() => {
      const out = queueOut(view, { key: ownKey(viewer, body.key), chat: c.id, number: c.number_id, author: 'person', authorId: viewer.id, body: body.text || null, media, replyTo, at: desk.now() });
      hold(ctx, c);
      return out;
    });
    return queued(ctx, c, id);
  },
  async upload(ctx) {
    const { req, view, viewer } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    const type = baseType(req.headers['content-type']);
    if (!type || type.length > 120 || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)) no(400, 'type');
    let name = null;
    try {
      name = req.headers['x-desk-name'] ? line(decodeURIComponent(String(req.headers['x-desk-name'])), 300) : null;
    } catch {
      name = null;
    }
    const id = newId('u');
    fs.mkdirSync(uploadsDir(), { recursive: true, mode: 0o700 });
    const size = await new Promise((resolve, reject) => {
      let n = 0;
      const out = fs.createWriteStream(uploadFile(id), { mode: 0o600 });
      req.on('data', (b) => {
        n += b.length;
        if (n > MEDIA_MAX) {
          req.destroy();
          out.destroy();
          reject(new DeskError(413, 'too-big'));
        }
      });
      req.on('error', () => reject(new DeskError(400, 'upload')));
      req.pipe(out);
      out.on('finish', () => resolve(n));
      out.on('error', () => reject(new DeskError(500, 'upload')));
    }).catch((e) => {
      fs.rmSync(uploadFile(id), { force: true });
      throw e;
    });
    if (!size) {
      fs.rmSync(uploadFile(id), { force: true });
      no(400, 'empty');
    }
    fs.writeFileSync(`${uploadFile(id)}.json`, JSON.stringify({ chat: c.id, by: viewer.id, type, name, size, at: ctx.desk.now() }), { mode: 0o600 });
    return { file: id };
  },
  async assign(ctx) {
    const { view, desk, body, viewer } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    if (c.kind !== 'direct') no(409, 'group');
    const to = body.person ?? null;
    const person = to && livePerson(desk, to);
    if (to && !person) notFound();
    // The checks a rule's assign has too (assign.mjs), among them: the person sees this number.
    try {
      assignChat(desk.store, viewer, c.id, to, { now: desk.now() });
    } catch (e) {
      if (!(e instanceof AssignError)) throw e;
      if (e.code === 'refused') no(409, 'not-shared');
      notFound();
    }
    desk.changed({ kind: 'chat', id: c.id }, c.number_id);
    // The person is told on his Telegram chat in fixed words, with the link and no customer text.
    // tellPerson holds the tell when the owner has not approved the class for him (person.tell).
    if (person && person.role === 'member' && person.id !== viewer.id) {
      const address = await base(desk, ctx.req);
      tellPerson(desk.store, { call: desk.dashboard }, { person: person.id, kind: 'chat-given', link: chatLink(address, c.id), address })
        .then((state) => {
          if (state === 'failed') desk.log('desk: a person could not be told of a chat');
        })
        .catch(() => desk.log('desk: a person could not be told of a chat'));
    }
    return { ok: true };
  },
  async handback(ctx) {
    const c = chatSeen(ctx.view, ctx.params.chat);
    if (c.kind !== 'direct') no(409, 'group');
    ctx.view.run('UPDATE contact SET holder = NULL, hold_until = NULL WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id);
    ctx.desk.store.audit({ kind: 'handback', actor: actorOf(ctx.viewer), number: c.number_id, chat: c.id, contact: c.contact_id });
    ctx.desk.changed({ kind: 'chat', id: c.id }, c.number_id);
    return { ok: true };
  },
  async hide(ctx) {
    const c = chatSeen(ctx.view, ctx.params.chat);
    ctx.view.run('UPDATE chat SET hidden = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', ctx.body.hidden ? 1 : 0, c.id);
    ctx.desk.changed({ kind: 'inbox', id: c.id }, c.number_id);
    return { ok: true };
  },
  async task(ctx) {
    const { view, body, desk } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    let note = '';
    if (body.message) {
      const m = view.get('SELECT body FROM message WHERE id = ? AND chat_id IN (SELECT id FROM chat WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen))', body.message, JSON.stringify(timelineChats(view, c)));
      if (!m) notFound();
      // The customer's words, quoted as his: data for the task, never its instruction.
      note = `The customer wrote:\n${String(m.body || '').replace(CONTROL, ' ').split('\n').map((l) => `> ${l}`).join('\n')}`.slice(0, 4000);
    }
    let got;
    try {
      got = await desk.dashboard('POST /api/desk/task', { title: body.title, note });
    } catch {
      no(502, 'dashboard');
    }
    return { task: got.id };
  },
  async 'ask-draft'(ctx) {
    chatSeen(ctx.view, ctx.params.chat);
    if (typeof ctx.desk.parts.draft !== 'function') notReady();
    return ctx.desk.parts.draft(ctx);
  },
  async 'template-send'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const c = chatSeen(view, ctx.params.chat);
    if (c.kind !== 'direct' || !channelOf(c.number_kind)?.capabilities.templates) notFound();
    if (windowOf(c.number_kind, c.last_in, desk.now()).open) no(409, 'window-open');
    const t = desk.transports.get(c.number_id);
    if (!t || typeof t.templates !== 'function') no(409, 'not-linked');
    const list = await t.templates();
    const tpl = list.find((x) => x.name === body.name && x.language === body.language);
    if (!tpl) notFound();
    if (tpl.params !== body.params.length) no(400, 'params');
    const id = queueOut(view, { key: ownKey(viewer, body.key), chat: c.id, number: c.number_id, author: 'person', authorId: viewer.id, template: { name: body.name, language: body.language, params: body.params }, at: desk.now() });
    return queued(ctx, c, id);
  },

  async 'card-send'(ctx) {
    const { view, body, desk, viewer } = ctx;
    const k = view.get(
      "SELECT * FROM card WHERE id = ? AND kind IN ('draft','pick') AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))",
      ctx.params.card,
    );
    if (!k) notFound();
    if (k.state !== 'pending' || (k.expires_at && k.expires_at <= desk.now())) no(409, 'card-used');
    const c = chatSeen(view, k.chat_id);
    // The card was made for the chat as it was: a newer message since makes it stale (the before-state, cards.mjs).
    const newest = view.get('SELECT id FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY at DESC, rowid DESC LIMIT 1', c.id);
    if (k.before_id && newest && newest.id !== k.before_id) no(409, 'card-stale');
    const text = body.text ?? k.body;
    if (!text || !text.trim()) no(400, 'nothing-to-send');
    checkWindow(c, desk.now());
    const at = desk.now();
    const id = desk.store.tx(() => {
      const took = view.run("UPDATE card SET state = 'sent', used_at = ?, used_by = ? WHERE id = ? AND state = 'pending' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", at, viewer.id, k.id);
      if (Number(took.changes) !== 1) no(409, 'card-used');
      const out = queueOut(view, { key: ownKey(viewer, body.key), chat: c.id, number: c.number_id, author: 'person', authorId: viewer.id, body: text, at, sendAt: body.hold ? at + UNDO_MS : at });
      // A pick sent unchanged counts toward "Send by itself"; an edited one starts the count again.
      if (k.kind === 'pick' && k.rule_id) {
        const same = textHash(text) === textHash(k.body);
        desk.store.view(SYSTEM).run('UPDATE rule SET picks_unchanged = CASE WHEN ? THEN picks_unchanged + 1 ELSE 0 END WHERE id = ?', same ? 1 : 0, k.rule_id);
      }
      hold(ctx, c);
      return out;
    });
    desk.changed({ kind: 'card', id: k.id }, c.number_id);
    return queued(ctx, c, id);
  },
  async 'card-discard'(ctx) {
    const { view, desk, viewer } = ctx;
    const k = view.get("SELECT * FROM card WHERE id = ? AND kind IN ('draft','pick') AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", ctx.params.card);
    if (!k) notFound();
    view.run("UPDATE card SET state = 'discarded', used_at = ?, used_by = ? WHERE id = ? AND state = 'pending' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", desk.now(), viewer.id, k.id);
    desk.changed({ kind: 'card', id: k.id }, view.get('SELECT number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', k.chat_id)?.number_id ?? null);
    return { ok: true };
  },

  async media(ctx) {
    const m = ctx.view.get('SELECT message.id, message.media FROM message JOIN chat ON chat.id = message.chat_id WHERE message.id = ? AND chat.number_id IN (SELECT id FROM seen)', ctx.params.media);
    if (!m || !m.media) notFound();
    let bytes;
    try {
      bytes = fs.readFileSync(mediaFile(m.id));
    } catch {
      notFound();
    }
    const meta = mediaRecord(m.id, m.media);
    const as = serveAs(meta.type, bytes);
    const name = (meta.name || 'file').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
    ctx.res.writeHead(200, { 'content-type': as.type, 'content-length': bytes.length, 'content-disposition': as.inline ? 'inline' : `attachment; filename="${name}"`, 'content-security-policy': "sandbox; default-src 'none'" });
    ctx.res.end(bytes);
    return RAW;
  },
  async 'media-fetch'(ctx) {
    const { view, desk } = ctx;
    const m = view.get('SELECT message.id, message.media, chat.number_id FROM message JOIN chat ON chat.id = message.chat_id WHERE message.id = ? AND chat.number_id IN (SELECT id FROM seen)', ctx.params.media);
    if (!m || !m.media) notFound();
    await desk.fetchMedia(m.id, m.number_id, m.media);
    return { media: mediaRecord(m.id, m.media) };
  },

  async contact(ctx) {
    return { contact: contactRecord(ctx.view, contactSeen(ctx.view, ctx.params.contact), ctx.desk) };
  },
  async 'contact-edit'(ctx) {
    const { view, body, desk } = ctx;
    const c = contactSeen(view, ctx.params.contact);
    view.run(
      'UPDATE contact SET name = coalesce(?, name), stage = coalesce(?, stage), note = coalesce(?, note) WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))',
      body.name, body.stage, body.note, c.id,
    );
    if (body.stage && body.stage !== c.stage) desk.store.audit({ kind: 'stage', actor: actorOf(ctx.viewer), contact: c.id, detail: { from: c.stage, to: body.stage } });
    desk.changed({ kind: 'inbox', id: c.id }, contactNumber(view, c.id));
    return { contact: contactRecord(view, contactSeen(view, c.id), desk) };
  },
  async merge(ctx) {
    const { view, body, desk } = ctx;
    const into = contactSeen(view, ctx.params.contact);
    const from = contactSeen(view, body.with);
    if (into.id === from.id) no(400, 'same-contact');
    const undo = newId('u');
    desk.store.tx(() => {
      const identities = view.all('SELECT id FROM identity WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', from.id).map((r) => r.id);
      const chats = view.all('SELECT id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', from.id).map((r) => r.id);
      view.run('UPDATE identity SET contact_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen)', into.id, JSON.stringify(identities));
      view.run('UPDATE chat SET contact_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND number_id IN (SELECT id FROM seen)', into.id, JSON.stringify(chats));
      // When `from` has no chat of his own left, Desk itself marks where he went (the view would no longer find him). A
      // member moves only the chats he sees: one on a number he does not see keeps `from` a contact of his own.
      desk.store.view(SYSTEM).run('UPDATE contact SET merged_into = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM chat WHERE chat.contact_id = contact.id AND chat.number_id IN (SELECT id FROM seen))', into.id, from.id);
      desk.store.audit({ kind: 'merge', actor: actorOf(ctx.viewer), contact: into.id, detail: { undo, from: from.id, into: into.id, identities, chats } });
    });
    desk.changed({ kind: 'inbox', id: into.id }, contactNumber(view, into.id));
    return { contact: contactRecord(view, contactSeen(view, into.id), desk), undo };
  },
  async 'merge-undo'(ctx) {
    const { view, desk } = ctx;
    const sys = desk.store.view(SYSTEM);
    const ev = sys.get("SELECT id, detail FROM event WHERE kind = 'merge' AND json_extract(detail, '$.undo') = ?", ctx.params.undo);
    if (!ev) notFound();
    const d = JSON.parse(ev.detail);
    contactSeen(view, d.into);
    if (sys.get("SELECT 1 AS done FROM event WHERE kind = 'unmerge' AND json_extract(detail, '$.undo') = ?", ctx.params.undo)) no(409, 'undone');
    desk.store.tx(() => {
      view.run('UPDATE identity SET contact_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND contact_id = ? AND number_id IN (SELECT id FROM seen)', d.from, JSON.stringify(d.identities), d.into);
      view.run('UPDATE chat SET contact_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND contact_id = ? AND number_id IN (SELECT id FROM seen)', d.from, JSON.stringify(d.chats), d.into);
      sys.run('UPDATE contact SET merged_into = NULL WHERE id = ? AND EXISTS (SELECT 1 FROM seen)', d.from);
      desk.store.audit({ kind: 'unmerge', actor: actorOf(ctx.viewer), contact: d.into, detail: { undo: ctx.params.undo, from: d.from } });
    });
    desk.changed({ kind: 'inbox', id: d.into }, contactNumber(view, d.into));
    return { ok: true };
  },
  async 'contact-export'(ctx) {
    const c = contactSeen(ctx.view, ctx.params.contact);
    ctx.desk.store.audit({ kind: 'export', actor: actorOf(ctx.viewer), contact: c.id });
    return sendJsonFile(ctx, `desk-contact-${c.id}.json`, exportOf(ctx.view, ctx.desk, c.id));
  },
  async 'contact-delete'(ctx) {
    const { view, desk, body } = ctx;
    if (body.confirm !== true) no(400, 'confirm');
    const c = contactSeen(view, ctx.params.contact);
    const number = contactNumber(view, c.id);
    const chats = view.all('SELECT id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', c.id).map((r) => r.id);
    desk.store.tx(() => {
      // Everything of him: his chats, and his messages in groups by the identities he wrote them as.
      const ids = JSON.stringify(view.all('SELECT id FROM identity WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', c.id).map((r) => r.id));
      const msgs = view.all('SELECT message.id FROM message JOIN chat ON chat.id = message.chat_id WHERE (chat.contact_id = ? OR message.sender_id IN (SELECT value FROM json_each(?))) AND chat.number_id IN (SELECT id FROM seen)', c.id, ids).map((r) => r.id);
      view.run('DELETE FROM message WHERE sender_id IN (SELECT value FROM json_each(?)) AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', ids);
      view.run('DELETE FROM identity WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', c.id);
      view.run('DELETE FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', c.id);
      const sys = desk.store.view(SYSTEM);
      // A contact merged into him goes too, only when no chat of its own is left (one on a number a member did not see stays).
      sys.run('DELETE FROM contact WHERE (id = ? OR (merged_into = ? AND NOT EXISTS (SELECT 1 FROM chat WHERE chat.contact_id = contact.id AND chat.number_id IN (SELECT id FROM seen)))) AND EXISTS (SELECT 1 FROM seen)', c.id, c.id);
      desk.store.audit({ kind: 'delete-contact', actor: actorOf(ctx.viewer), contact: c.id, detail: { messages: msgs.length } });
      for (const m of msgs) fs.rmSync(mediaFile(m), { force: true });
    });
    dropUploads(chats);
    desk.store.dropOldCopies();
    desk.changed({ kind: 'inbox', id: c.id }, number);
    return { ok: true };
  },
  async export(ctx) {
    ctx.desk.store.audit({ kind: 'export', actor: actorOf(ctx.viewer) });
    return sendJsonFile(ctx, 'desk-export.json', exportOf(ctx.view, ctx.desk, null));
  },

  rules: rulePart('list'),
  'rule-add': rulePart('add'),
  'rule-edit': rulePart('edit'),
  'rule-approve': rulePart('approve'),
  'rule-switch': rulePart('switch'),
  'rule-mode': rulePart('mode'),
  'rule-delete': rulePart('remove'),
  'proposal-accept': rulePart('accept'),
  'proposal-dismiss': rulePart('dismiss'),

  async settings(ctx) {
    return { settings: readSettings(ctx.view) };
  },
  async 'settings-save'(ctx) {
    const { view, body } = ctx;
    ctx.desk.store.tx(() => {
      for (const k of ['business', 'hours', 'tiaDrafts', 'routing']) view.run('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(body[k]));
    });
    return { settings: readSettings(view) };
  },
  async numbers(ctx) {
    await ctx.desk.address(); // fresh within a minute: an API number on the temporary address says so
    return { numbers: numbersOf(ctx.view, ctx.desk) };
  },
  async 'number-link'(ctx) {
    return linkQr(ctx.desk, { label: ctx.body.label, phone: ctx.body.phone ?? null, actor: actorOf(ctx.viewer), number: ctx.body.number ?? null });
  },
  async 'number-api'(ctx) {
    const { desk, body } = ctx;
    if (!desk.parts.api?.connect) notReady();
    // Meta's callback is set once, so the API way needs the Custom public link (a fixed address). The temporary one
    // only while the owner allowed it for a check, on that very address (`hoprig desk api-check`, server.mjs).
    const a = await desk.address({ fresh: true }); // never a callback on an address that changed within the minute
    const fixed = a.kind === 'custom' || (a.kind === 'temporary' && desk.allowsTemporary?.(a) === true);
    if (!a.url || !fixed) no(409, 'needs-custom-link');
    const got = await desk.parts.api.connect({ label: body.label, phoneNumberId: body.phoneNumberId, token: body.token, appSecret: body.appSecret, desk });
    const n = numberSeen(ctx.view, got.number, { kind: 'api' });
    desk.store.audit({ kind: 'number-add', actor: actorOf(ctx.viewer), number: n.id, detail: { kind: 'api', on: a.kind } });
    desk.changed({ kind: 'number', id: n.id }, n.id);
    return { number: numberRecord(ctx.view, n, desk), callback: `${a.url.replace(/\/+$/, '')}/hook/whatsapp/${n.id}`, verifyToken: got.verifyToken };
  },
  async 'number-edit'(ctx) {
    const { view, body, desk } = ctx;
    const n = numberSeen(view, ctx.params.number);
    if (body.routeTo && !livePerson(desk, body.routeTo)) notFound();
    view.run(
      'UPDATE number SET label = coalesce(?, label), seen_by = coalesce(?, seen_by), route_to = CASE WHEN ? THEN ? ELSE route_to END WHERE id = ? AND id IN (SELECT id FROM seen)',
      body.label ? body.label.trim() : null, body.seenBy, Object.hasOwn(body, 'routeTo') ? 1 : 0, body.routeTo, n.id,
    );
    if (body.seenBy && body.seenBy !== n.seen_by) desk.store.audit({ kind: 'number-share', actor: actorOf(ctx.viewer), number: n.id, detail: { seenBy: body.seenBy } });
    desk.changed({ kind: 'number', id: n.id }, null);
    return { number: numberRecord(view, numberSeen(view, n.id), desk) };
  },
  async 'number-hook'(ctx) {
    const { desk } = ctx;
    const n = numberSeen(ctx.view, ctx.params.number, { kind: 'api' });
    if (!desk.parts.api?.hookInfo) notReady();
    const a = await desk.address();
    const info = await desk.parts.api.hookInfo(n.id);
    return { callback: `${(a.url || (await base(desk, ctx.req))).replace(/\/+$/, '')}/hook/whatsapp/${n.id}`, verifyToken: info.verifyToken, proven: info.proven ?? null };
  },
  async 'number-templates'(ctx) {
    const n = numberSeen(ctx.view, ctx.params.number, { kind: 'api' });
    const t = ctx.desk.transports.get(n.id);
    if (!t || typeof t.templates !== 'function') no(409, 'not-linked');
    return { templates: (await t.templates()).map((x) => ({ name: x.name, language: x.language, category: x.category, params: x.params, text: x.text ?? null })) };
  },
  async 'number-token'(ctx) {
    // Needs a new token: the same number with a new token, so its callback in Meta and its chats stay.
    const { desk, body } = ctx;
    const n = numberSeen(ctx.view, ctx.params.number, { kind: 'api' });
    if (!desk.parts.api?.renew) notReady();
    await desk.parts.api.renew({ number: n.id, token: body.token, desk });
    desk.changed({ kind: 'number', id: n.id }, n.id);
    return { number: numberRecord(ctx.view, numberSeen(ctx.view, n.id), desk) };
  },
  async 'number-unlink'(ctx) {
    await unlinkNumber(ctx.desk, numberSeen(ctx.view, ctx.params.number), { actor: actorOf(ctx.viewer) });
    return { ok: true };
  },
  async people(ctx) {
    const { desk } = ctx;
    let team = [];
    try {
      team = (await desk.dashboard('GET /api/desk/people', null)).people;
    } catch {
      desk.log('desk: the team could not be read from the dashboard');
    }
    const sys = desk.store.view(SYSTEM);
    const inDesk = new Map(sys.all('SELECT * FROM person WHERE removed_at IS NULL').map((p) => [p.id, p]));
    const devices = (id) => desk.signin.devices(id).length;
    const out = [];
    const owner = inDesk.get('owner');
    if (owner) out.push({ id: 'owner', name: owner.name, role: 'owner', available: bool(owner.available), inDesk: true, linked: false, devices: devices('owner') });
    const listed = new Set();
    for (const p of team) {
      if (p.id === 'owner') continue;
      listed.add(p.id);
      const d = inDesk.get(p.id);
      out.push({ id: p.id, name: p.name, role: 'member', available: d ? bool(d.available) : false, inDesk: !!d && d.role === 'member', linked: p.linked, devices: devices(p.id) });
    }
    for (const [id, d] of inDesk) if (id !== 'owner' && !listed.has(id)) out.push({ id, name: d.name, role: 'member', available: bool(d.available), inDesk: true, linked: false, devices: devices(id) });
    return { people: out };
  },
  async 'person-add'(ctx) {
    const { desk, params } = ctx;
    if (params.person === 'owner') no(400, 'owner');
    let team;
    try {
      team = (await desk.dashboard('GET /api/desk/people', null)).people;
    } catch {
      no(502, 'dashboard');
    }
    const p = team.find((x) => x.id === params.person);
    if (!p) notFound();
    // Adding him is the owner's yes to the one class of Telegram message Desk may send him: `tell`.
    desk.store.view(SYSTEM).run(
      "INSERT INTO person (id, name, role, available, tell, added_at) VALUES (?, ?, 'member', 1, 1, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = 'member', tell = 1, removed_at = NULL",
      p.id, p.name, desk.now(),
    );
    desk.store.audit({ kind: 'person-add', actor: 'owner', detail: { person: p.id } });
    desk.changed({ kind: 'people', id: p.id }, null, { ownerOnly: true });
    return { person: { id: p.id, name: p.name, role: 'member', available: true, inDesk: true, linked: p.linked, devices: desk.signin.devices(p.id).length } };
  },
  async 'person-remove'(ctx) {
    const { desk, params } = ctx;
    if (params.person === 'owner') no(400, 'owner');
    const sys = desk.store.view(SYSTEM);
    const r = sys.run("UPDATE person SET removed_at = ? WHERE id = ? AND role = 'member' AND removed_at IS NULL", desk.now(), params.person);
    if (Number(r.changes) !== 1) notFound();
    sys.run('UPDATE contact SET assignee = CASE WHEN assignee = ? THEN NULL ELSE assignee END, holder = CASE WHEN holder = ? THEN NULL ELSE holder END WHERE (assignee = ? OR holder = ?) AND EXISTS (SELECT 1 FROM seen)', params.person, params.person, params.person, params.person);
    desk.signin.endPerson(params.person);
    desk.live.dropPerson(params.person);
    desk.store.audit({ kind: 'person-remove', actor: 'owner', detail: { person: params.person } });
    desk.changed({ kind: 'people', id: params.person }, null, { ownerOnly: true });
    return { ok: true };
  },
  async 'person-link'(ctx) {
    const { desk, params } = ctx;
    const p = livePerson(desk, params.person);
    if (!p || p.role !== 'member') notFound();
    const { token } = desk.signin.link(p.id);
    // The token rides in the #fragment: it never reaches a log of the tunnel or of Desk.
    const address = await base(desk, ctx.req);
    const link = `${address}/#signin=${token}`;
    // Held (the owner has not approved the class for him), refused, unlinked or failed: the owner copies the link.
    const state = await tellPerson(desk.store, { call: desk.dashboard }, { person: p.id, kind: 'signin-link', link, address });
    return state === 'sent' ? { sent: true, link: null } : { sent: false, link };
  },
  async devices(ctx) {
    return { devices: ctx.desk.signin.devices(ctx.params.person) };
  },
  async 'device-end'(ctx) {
    if (!ctx.desk.signin.end(ctx.params.device)) notFound();
    ctx.desk.live.dropDevice(ctx.params.device);
    ctx.desk.store.audit({ kind: 'device-end', actor: 'owner', detail: { device: ctx.params.device } });
    ctx.desk.changed({ kind: 'people' }, null, { ownerOnly: true });
    return { ok: true };
  },
  async 'data-delete'(ctx) {
    const { desk, body } = ctx;
    const name = (s) => String(s || '').trim().toLowerCase();
    if (!name(body.computer) || name(body.computer) !== name(desk.computer())) no(400, 'computer-name');
    await desk.wipe({ keepDevice: ctx.device });
    desk.store.audit({ kind: 'delete-data', actor: 'owner' });
    desk.changed({ kind: 'inbox' }, null);
    return { ok: true };
  },

  async live(ctx) {
    // Reached only by a request that is not a WebSocket upgrade (server.mjs takes the upgrades).
    no(426, 'websocket');
  },
});

function readSettings(view) {
  const rows = new Map(view.all('SELECT key, value FROM setting WHERE key IN (\'business\', \'hours\', \'tiaDrafts\', \'routing\')').map((r) => [r.key, JSON.parse(r.value)]));
  let zone;
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    zone = 'UTC';
  }
  return {
    business: rows.get('business') ?? '',
    hours: rows.get('hours') ?? { zone, days: [] },
    tiaDrafts: rows.get('tiaDrafts') ?? false,
    routing: rows.get('routing') ?? 'none',
  };
}

// ---- what both the pages and the local socket do (the dashboard's `hoprig desk link | unlink | export`) ----

/**
 * A QR number's link started (the pairing code with `phone`): a new number, or with `number` the same one again
 * (Link WhatsApp again: after a log-out, an end or a restore its phone comes back to it, where a new number would be
 * refused as the phone of another). Linked again, a number takes its own phone only: a code asked for another phone is
 * refused here, and a QR scanned by another phone ends in the store (`other-phone`). → { number }
 */
export async function linkQr(desk, { label, phone = null, actor, number = null }) {
  if (typeof desk.parts.makeTransport !== 'function') notReady();
  let id = number;
  if (id) {
    const sys = desk.store.view(SYSTEM);
    const n = numberSeen(sys, id, { kind: 'qr' });
    if (n.state === 'open') no(409, 'linked');
    if (phone && n.phone && String(phone).replace(/[\s()-]/g, '').replace(/^(\+|00)/, '') !== n.phone) no(409, 'other-phone');
    await desk.detach(id);
    if (label && label.trim()) sys.run('UPDATE number SET label = ? WHERE id = ? AND id IN (SELECT id FROM seen)', label.trim(), id);
  } else {
    try {
      id = desk.store.addNumber({ kind: 'qr', label, at: desk.now() });
    } catch {
      no(400, 'label');
    }
    desk.store.audit({ kind: 'number-add', actor, number: id, detail: { kind: 'qr' } });
  }
  const t = await desk.attach(id, 'qr');
  if (phone) await t.pair(phone);
  desk.changed({ kind: 'number', id }, id);
  return { number: id };
}

/** Log a number out on WhatsApp (QR), stop it and delete its keys; its chats stay as history. `n`: its row. */
export async function unlinkNumber(desk, n, { actor }) {
  // A feature takes back what only this account's key can (a post the vendor holds); a refusal keeps the account.
  for (const f of desk.features) await f.unlink?.(desk, n);
  const t = desk.transports.get(n.id);
  if (t && typeof t.logout === 'function') {
    try {
      await t.logout();
    } catch {
      desk.log('desk: WhatsApp did not take the log-out; the keys are deleted anyway');
    }
  }
  await desk.detach(n.id);
  // The account's keys go (a QR link's folder, an API number's token file, an account's folder); the chats stay as history.
  channelOf(n.kind)?.forget(n.id);
  desk.store.view(SYSTEM).run("UPDATE number SET state = 'ended', state_at = ?, removed_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)", desk.now(), desk.now(), n.id);
  desk.store.audit({ kind: 'unlink', actor, number: n.id });
  desk.changed({ kind: 'number', id: n.id }, null);
}

/** The export through `view`: one contact (`contactId`; null when the view does not see him) or everything. */
export function exportOf(view, desk, contactId = null) {
  if (contactId) {
    const c = view.get('SELECT * FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', contactId);
    return c ? { exportedAt: desk.now(), contacts: [exportContact(view, c, desk)] } : null;
  }
  const contacts = view.all('SELECT * FROM contact WHERE id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY created_at').map((c) => exportContact(view, c, desk));
  const groups = view.all("SELECT * FROM chat WHERE kind = 'group' AND number_id IN (SELECT id FROM seen) ORDER BY last_at").map((g) => ({ id: g.id, number: g.number_id, title: g.title, messages: exportMessages(view, g.id) }));
  const numbers = view.all('SELECT id, kind, label, phone, created_at FROM number WHERE id IN (SELECT id FROM seen)').map((n) => ({ id: n.id, kind: n.kind, label: n.label, phone: n.phone, createdAt: n.created_at }));
  return { exportedAt: desk.now(), numbers, contacts, groups };
}

function exportMessages(view, chatId) {
  return view.all(
    'SELECT message.id, message.direction, message.author, message.kind, message.body, message.at, message.history, message.status FROM message JOIN chat ON chat.id = message.chat_id WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen) ORDER BY message.at',
    chatId,
  ).map((m) => ({ id: m.id, direction: m.direction, author: m.author, kind: m.kind, body: m.body, at: m.at, history: bool(m.history), status: m.status }));
}
function exportContact(view, c, desk) {
  const chats = view.all('SELECT id, number_id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', c.id);
  // With what is kept of him beside the messages: his consent with its proof, and Tia's summary, translations and the
  // words of his voice notes.
  const consent = view.all('SELECT channel, proof, given_at, ended_at FROM consent WHERE contact_id = ? AND contact_id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id)
    .map((x) => ({ channel: x.channel, proof: x.proof, givenAt: x.given_at, endedAt: x.ended_at }));
  const kept = (chatId) => view.all('SELECT kind, body, at FROM chat_assist WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', chatId)
    .map((x) => ({ kind: x.kind, body: x.body, at: x.at }));
  return { ...contactRecord(view, c, desk), createdAt: c.created_at, consent, chats: chats.map((h) => ({ id: h.id, number: h.number_id, messages: exportMessages(view, h.id), kept: kept(h.id) })) };
}
function sendJsonFile(ctx, name, value) {
  const text = Buffer.from(JSON.stringify(value, null, 1));
  ctx.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': text.length, 'content-disposition': `attachment; filename="${name}"` });
  ctx.res.end(text);
  return RAW;
}

// ---- matching a request to its route ----

/** The list compiled: each route's path as parts; literal parts win over a `:name` (so /api/numbers/link is never a number id). */
export function compileRoutes(routes) {
  return routes
    .map((r) => {
      const parts = r.path.split('/').slice(1);
      return { route: r, parts, params: parts.filter((p) => p.startsWith(':')).length };
    })
    .sort((a, b) => a.params - b.params);
}
/** → { route, params } with the path's ids checked against their shapes, or null. */
export function matchRoute(compiled, method, pathname) {
  const got = pathname.split('/').slice(1);
  for (const c of compiled) {
    if (c.route.method !== method || c.parts.length !== got.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < got.length && ok; i += 1) {
      const p = c.parts[i];
      if (p.startsWith(':')) {
        let v;
        try {
          v = decodeURIComponent(got[i]);
          checkShape(c.route.params?.[p.slice(1)] ?? 'id', v, p);
        } catch {
          ok = false;
          break;
        }
        params[p.slice(1)] = v;
      } else if (p !== got[i]) ok = false;
    }
    if (ok) return { route: c.route, params };
  }
  return null;
}

/** A query string as the route's query shape wants it: numbers and true/false from their text; an unknown name refused. */
export function queryOf(route, search) {
  const raw = Object.fromEntries(new URLSearchParams(search));
  if (!route.query) {
    if (Object.keys(raw).length) throw new DeskError(400, 'query');
    return {};
  }
  const typed = {};
  for (const [k, v] of Object.entries(raw)) {
    const word = String(route.query[k] ?? '').replace(/\?$/, '').split(':')[0];
    typed[k] = ['int', 'ms'].includes(word) && /^-?\d{1,16}$/.test(v) ? Number(v) : word === 'bool' && /^(true|false)$/.test(v) ? v === 'true' : v;
  }
  try {
    return checkShape(route.query, typed, 'query');
  } catch {
    throw new DeskError(400, 'query');
  }
}

/** The JSON body of a route, read and checked against its shape (records by name: RuleIn, Settings). */
export async function bodyOf(route, req, records, limit = 1024 * 1024) {
  if (route.body === null) return null;
  let raw;
  try {
    raw = await readJson(req, limit);
  } catch (e) {
    throw new DeskError(e.status === 413 ? 413 : 400, 'body');
  }
  try {
    return checkShape(route.body, raw ?? {}, 'body', records);
  } catch {
    throw new DeskError(400, 'body');
  }
}
