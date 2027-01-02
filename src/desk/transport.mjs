// The transport contract: what a WhatsApp number of either kind gives Desk, and the one shape both kinds hand their
// events in. A transport is one number: kind 'qr' (Baileys, src/desk/qr/) or 'api' (Meta's Cloud API,
// src/desk/api/). The rest of Desk (the store, the rules, the pages) sees only this contract, so the two kinds and the
// fake in test/desk/fakes/transport.mjs are interchangeable.
//
// A transport:
//   kind, number            'qr' | 'api', and the store's id of the number (`n_...`)
//   start(onEvent)          connect (or start linking), then call onEvent(event) for every event below; resolves once
//                           started, not once linked. onEvent may be async; a transport awaits it in order, one event at
//                           a time per number, so the store sees them in the order they came.
//   stop()                  close the connection; the link and its keys stay (Turn off, a restart)
//   send(chat, message, { author }?)
//                           → { externalId }: one message to one chat (OUT_MESSAGE); throws a SendError (SEND_ERRORS).
//                           `author`: the outbox row's author, 'rule' or 'person' (a person when not said): the QR kind
//                           paces a rule's send as a rule's (2 to 5 s of typing, 30 an hour) and a person's as his
//   status()                → STATUS: the link's state now, synchronously
//   media(ref, { maxBytes }) → { type, bytes }: the bytes of a message's media by its `ref`; a SendError 'too-big' past maxBytes
//   kind 'qr' also: pair(phone) → { code } (the 8-character pairing code instead of the QR), logout() (Unlink: WhatsApp
//                   forgets the linked device; the caller then deletes the link's folder), historyLeft() → how many
//                   messages of the history brought at linking were left out past the cap. A link that is not
//                   taken within 4 minutes ends by itself: `ended` with reason logged-out and relink true.
//   kind 'api' also: templates() → [TEMPLATE] (the number's approved templates, read from Meta)
//
// The rules a transport keeps itself, whatever its caller checked: never a send while not linked; the QR kind's replies
// only (24 h after the contact's last message), its pace and its hourly cap; the API kind's window and
// templates. Desk checks the same before it asks (the routes and the rules), so a refusal here is a second wall, not the first.
//
// Customer text in these records is data: nothing in Desk runs it, and Tia sees it only inside a fence.
import { checkShape, ShapeError } from './shape.mjs';

// A transport of a further channel (channels/registry.mjs) keeps the same contract; its methods beyond the five are in
// its channel file. It gets `poll` with its number: poll.every(run, { activeMs, idleMs }) for a network that must be
// asked (poll.mjs), never a timer of its own.

/** The two WhatsApp kinds; channels/registry.mjs lists every channel. */
export const KINDS = ['qr', 'api'];

/**
 * What a channel allows. Pages and rules read these instead of testing the kind.
 *   inbox          it has chats (false: it only publishes)
 *   firstMessage   may a chat be started: never; by a person's press (capped); with an approved template; freely
 *   window         ms after the contact's last message in which a reply may go; null: no window
 *   templates, campaigns, groups, media, subject, publicThreads (comments and mentions), edit, publish (posts)
 */
export const CAPABILITIES = Object.freeze({
  inbox: 'bool', firstMessage: 'enum:never|press|template|free', window: 'ms?', templates: 'bool', campaigns: 'bool', groups: 'bool',
  media: 'bool', subject: 'bool', publicThreads: 'bool', edit: 'bool', publish: 'bool',
});
export const checkCapabilities = (c) => ({ window: null, ...checkShape(CAPABILITIES, c, 'capabilities') });
export const EVENT_TYPES = ['message', 'history', 'status', 'group', 'link', 'linked', 'ended'];

/** The records of the contract. Times are milliseconds since 1970. */
export const RECORDS = Object.freeze({
  /** A person on WhatsApp as one number sees him: the LID (QR) or the business-scoped user id (API); his phone when given. */
  Identity: { externalId: 'ext', phone: 'phone?', name: 'string:200?' },
  /**
   * A chat on one number. `thread` is the chat's own id on that number (a jid on QR, the user id on the API). A direct
   * chat names the other side (`peer`); a group has a title and never a peer.
   */
  // `public`: a comment or mention thread; `peer` is who began it (he becomes a contact), `postRef` the post, `url` its page.
  ChatRef: { thread: 'ext', kind: 'enum:direct|group|public', peer: 'Identity?', title: 'string:300?', postRef: 'ext?', url: 'string:2000?' },
  /** A message's media, not yet fetched: `ref` is the transport's own handle for media(ref). */
  Media: { type: 'string:120', size: 'int?', name: 'string:300?', ref: 'string:2000', sha256: 'string:100?' },
  /**
   * One message. `from`: who wrote it (a group's member, or the peer of a direct chat); null for one this number sent.
   * `kind` names what it is; a location, a contact card or a reaction carries a short text rendering in `body` and its
   * facts in `extra` (both kinds fill it the same way: { lat, lng } | { vcard } | { to, emoji }).
   */
  Message: {
    externalId: 'ext',
    direction: 'enum:in|out',
    from: 'Identity?',
    at: 'ms',
    kind: 'enum:text|image|video|audio|document|sticker|location|contact|reaction|other',
    body: 'text?',
    subject: 'string:1000?',
    // Cleaned HTML of a mail: a page shows it only in a sandboxed frame.
    html: 'html?',
    media: 'Media?',
    replyTo: 'ext?',
    extra: 'any?',
  },
  /** A template the owner may send on an API number (made in Meta's WhatsApp Manager). */
  Template: { name: 'string:512', language: 'string:20', category: 'enum:authentication|marketing|utility', params: 'int', text: 'string:4000?' },
});

/**
 * The events. Every one has { type, number, at }.
 *   message  a live message, in or out (out: sent from the phone itself or another linked device)
 *   history  a batch of earlier messages brought at linking: stored as history (no rule, no draft, no unread, no window)
 *   status   a delivery mark of a message this number sent
 *   group    a group's name and members, new or changed; `left` when this number is no longer in it
 *   link     the link's state while it is not open: connecting, a QR to show, a pairing code, retrying (never stored;
 *            the QR and the code go to the owner's page only)
 *   linked   the link is open (a QR or a code was taken, a restart reconnected, an API number's check passed)
 *   ended    the link ended and does not come back by itself; `relink` when the owner must link it again
 */
export const EVENTS = Object.freeze({
  message: { type: 'enum:message', number: 'id', at: 'ms', chat: 'ChatRef', message: 'Message' },
  history: {
    type: 'enum:history',
    number: 'id',
    at: 'ms',
    batch: { index: 'int', done: 'bool', total: 'int?' },
    items: [{ chat: 'ChatRef', message: 'Message' }],
  },
  status: { type: 'enum:status', number: 'id', at: 'ms', thread: 'ext', externalId: 'ext', status: 'enum:sent|delivered|read|failed', error: 'string:300?' },
  group: { type: 'enum:group', number: 'id', at: 'ms', thread: 'ext', title: 'string:300?', members: ['Identity'], left: 'bool?' },
  link: { type: 'enum:link', number: 'id', at: 'ms', state: 'enum:connecting|qr|code|retrying', qr: 'string:2000?', code: 'string:16?', retryAt: 'ms?' },
  linked: { type: 'enum:linked', number: 'id', at: 'ms', self: 'Identity', phone: 'phone?', name: 'string:200?' },
  ended: {
    type: 'enum:ended',
    number: 'id',
    at: 'ms',
    // logged-out: unlinked on the phone (401); replaced: another socket took the number (440); banned: WhatsApp refused
    // it (403); token: the API token ended or was refused (error 190); changed: a close code outside the table
    reason: 'enum:logged-out|replaced|banned|token|changed|removed',
    code: 'int?',
    relink: 'bool',
  },
});

/**
 * What send() takes: text, or one file (a path inside Desk's media folder, with the text as its caption), or an
 * approved template alone. `key` is the outbox's idempotency key: a retry with the same key sends nothing twice.
 */
export const OUT_MESSAGE = Object.freeze({ key: 'string:100', body: 'text?', subject: 'string:1000?', media: 'OutMedia?', replyTo: 'ext?', template: 'OutTemplate?' });
export const OUT_RECORDS = Object.freeze({
  ...RECORDS,
  OutMedia: { path: 'string:4000', type: 'string:120', name: 'string:300?' },
  OutTemplate: { name: 'string:512', language: 'string:20', params: ['string:1024'] },
});

/** status(): the link now. `state`: off (not started), connecting, qr or code (waiting for the phone), open, retrying, ended. */
export const STATUS = Object.freeze({
  state: 'enum:off|connecting|qr|code|open|retrying|ended',
  since: 'ms',
  phone: 'phone?',
  retryAt: 'ms?',
  reason: 'string:40?',
});

/** Why a send was refused: `retry` says whether the outbox tries again later. */
export const SEND_ERRORS = Object.freeze({
  'not-linked': { retry: true },
  'replies-only': { retry: false }, // QR: more than 24 h after the contact's last message
  'window-closed': { retry: false }, // API: the 24-hour window is closed and this is not a template
  pace: { retry: true }, // QR: the hourly cap or the wait between sends
  'too-big': { retry: false },
  rejected: { retry: false }, // WhatsApp or Meta refused this message
  token: { retry: false }, // API: the token ended (error 190)
  network: { retry: true },
});

/**
 * A refused send. `retryAt` (ms, optional): when a `pace` refusal frees (the oldest send of the hourly window leaves it):
 * the outbox waits until then and does not count it as a try.
 */
export class SendError extends Error {
  constructor(code, message = code, { retryAt = null } = {}) {
    if (!Object.hasOwn(SEND_ERRORS, code)) throw new Error(`not a send error: ${code}`);
    super(message);
    this.name = 'SendError';
    this.code = code;
    this.retry = SEND_ERRORS[code].retry;
    if (Number.isSafeInteger(retryAt)) this.retryAt = retryAt;
  }
}

/** A send whose answer was lost: it may have gone out, and with no idempotency key it is never tried again by itself. */
export function unsureSend(message = 'Meta did not answer: look before sending it again') {
  const e = new SendError('network', message);
  e.retry = false;
  e.unsure = true;
  return e;
}

/** A checked copy of an event (strict: an unknown type or key is refused), or a ShapeError. */
export function checkEvent(ev) {
  const type = ev && typeof ev === 'object' ? ev.type : undefined;
  if (typeof type !== 'string' || !Object.hasOwn(EVENTS, type)) throw new ShapeError('event.type', 'not a known event');
  const out = checkShape(EVENTS[type], ev, `event(${type})`, RECORDS);
  const chats = type === 'message' ? [out.chat] : type === 'history' ? out.items.map((i) => i.chat) : [];
  for (const c of chats) {
    if (c.kind === 'direct' && !c.peer) throw new ShapeError(`event(${type}).chat`, 'a direct chat names its peer');
    if (c.kind === 'group' && c.peer) throw new ShapeError(`event(${type}).chat`, 'a group has no peer');
  }
  return out;
}

/** A checked copy of what send() takes: exactly one of body, media or template (a caption rides with media as body). */
export function checkOut(message) {
  const m = checkShape(OUT_MESSAGE, message, 'message', OUT_RECORDS);
  if (m.template && (m.body || m.media)) throw new ShapeError('message', 'a template goes alone');
  if (!m.template && !m.media && !(typeof m.body === 'string' && m.body.length)) throw new ShapeError('message', 'nothing to send');
  return m;
}

/** A checked chat for send(): a thread and its kind. */
export const checkSendChat = (chat) => checkShape({ thread: 'ext', kind: 'enum:direct|group|public' }, chat, 'chat');

/** Does `t` keep the contract (the methods its kind must have)? → the list of what is missing ([] when it does). */
export function missingParts(t, methods = t?.kind === 'qr' ? ['pair', 'logout'] : t?.kind === 'api' ? ['templates'] : []) {
  if (!t || typeof t !== 'object') return ['a transport'];
  const out = [];
  if (typeof t.kind !== 'string' || !/^[a-z]{2,20}$/.test(t.kind)) out.push('kind');
  if (typeof t.number !== 'string') out.push('number');
  for (const m of ['start', 'stop', 'send', 'status', 'media']) if (typeof t[m] !== 'function') out.push(m);
  for (const m of methods) if (typeof t[m] !== 'function') out.push(m);
  return out;
}
