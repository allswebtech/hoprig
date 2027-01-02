// Desk's public routes: names and shapes only. The core's are here; a feature adds its own in features/<name>.list.mjs.
// Desk's server answers them (src/desk/routes.mjs, server.mjs), Desk's pages
// call them, the server's tests walk every one. A route is { name, method, path, who, body, answer }:
//   who     public  anyone (the pages, the sign-in, Meta's callback)
//           person  any signed-in person of Desk (the owner too); what he gets is filtered by the numbers he sees,
//                   in the store (store.mjs view): never by the route
//           owner   the owner's sign-in only (a member gets 403, and the page does not show the step)
//   body    the JSON body's shape (src/desk/shape.mjs), null for a GET or a body that is not JSON
//   query   the query's names and shapes, for a GET that takes any
//   answer  the JSON answer's shape, or a word for what is not JSON ('page', 'bytes', 'text', 'websocket')
// `:name` in a path is one part, Desk's own id ('id' in shape.mjs) unless the route's `params` says otherwise.
// Everything answers with Desk's security headers (the strict CSP). No route answers a token, an app secret,
// the local key or a link's keys; a customer's text only to a person who sees its number.

import { CHANNEL_KINDS } from './channels/registry.mjs';
import { combine, loadLists } from './features/registry.mjs';

const KIND = `enum:${CHANNEL_KINDS.join('|')}`;
const CHAT_KIND = 'enum:direct|group|public';

const CORE_RECORDS = {
  Me: { id: 'string:64', name: 'string:200', role: 'enum:owner|member', available: 'bool' },
  Number: {
    id: 'id', kind: KIND, label: 'string:60', phone: 'phone?', seenBy: 'enum:owner|team', routeTo: 'string:64?',
    state: 'enum:new|linking|open|retrying|ended|relink|token', stateAt: 'ms',
    // API numbers: the token's end date, this month's sent count (Meta charges past 1,000 a month), whether it was
    // connected on Desk's temporary address and Desk still has it (only by the owner's check allowance: Meta's messages
    // stop when it changes), and whether it was connected on the Custom link that Desk has no more (they stop until it is back)
    tokenEnds: 'ms?', sentThisMonth: 'int?', temporary: 'bool?', customGone: 'bool?',
  },
  InboxRow: {
    chat: 'id', channel: 'string:20?', extra: 'any?', kind: CHAT_KIND, contact: 'id?', name: 'string:300', lastLine: 'string:300?', lastAt: 'ms?',
    unread: 'int', number: 'id', numberLabel: 'string:60', holder: 'string:64?', assignee: 'string:64?', waiting: 'bool', hidden: 'bool',
  },
  Media: { id: 'id', type: 'string:120', size: 'int?', name: 'string:300?', fetched: 'bool', shown: 'enum:inline|download' },
  Message: {
    id: 'id', chat: 'id', direction: 'enum:in|out', author: 'enum:contact|person|rule|phone|system', authorName: 'string:200?',
    sender: 'string:200?', kind: 'string:20', body: 'text?', subject: 'string:1000?', media: 'Media?', replyTo: 'id?', status: 'enum:queued|sent|delivered|read|failed|unsure?',
    history: 'bool', at: 'ms', number: 'id',
  },
  /** The line above the composer: the API window, or the QR number's replies-only rule. */
  Window: { kind: KIND, open: 'bool', closesAt: 'ms?' },
  Card: { id: 'id', kind: 'enum:draft|pick|proposal|template', body: 'string:4000?', rule: 'id?', madeBy: 'string:64', expiresAt: 'ms?', person: 'bool' },
  Chat: {
    id: 'id', kind: CHAT_KIND, title: 'string:300', contact: 'id?', number: 'id', numbers: ['id'],
    holder: 'string:64?', holdUntil: 'ms?', assignee: 'string:64?', window: 'Window?', card: 'Card?', earlierFrom: 'ms?', url: 'string:2000?', extra: 'any?',
  },
  Contact: {
    id: 'id', name: 'string:200?', stage: 'enum:new|talking|won|lost', note: 'string:4000', assignee: 'string:64?', holder: 'string:64?',
    optedOut: 'bool', identities: [{ number: 'id', numberLabel: 'string:60', phone: 'phone?', name: 'string:200?' }],
  },
  Rule: {
    id: 'id', name: 'string:200', state: 'enum:draft|approved', on: 'bool', version: 'int',
    when: { kind: 'enum:words|first|closed|pick', words: ['string:200'] },
    toWhom: 'enum:new|everyone', numbers: ['id'], text: 'string:4000?', file: 'Media?', assign: 'string:64?', stage: 'enum:new|talking|won|lost?',
    mode: 'enum:ask|auto', picksUnchanged: 'int', proposed: 'bool', approvedAt: 'ms?', textHash: 'string:100?',
  },
  RuleIn: {
    name: 'string:200', when: { kind: 'enum:words|first|closed|pick', words: ['string:200'] }, toWhom: 'enum:new|everyone',
    numbers: ['id'], text: 'string:4000?', file: 'id?', assign: 'string:64?', stage: 'enum:new|talking|won|lost?',
  },
  Template: { name: 'string:512', language: 'string:20', category: 'enum:authentication|marketing|utility', params: 'int', text: 'string:4000?' },
  Settings: {
    business: 'string:8000', hours: { zone: 'string:64', days: [{ day: 'int', from: 'string:5', to: 'string:5' }] },
    tiaDrafts: 'bool', routing: 'enum:in-turn|per-number|none',
  },
  Person: { id: 'string:64', name: 'string:200', role: 'enum:owner|member', available: 'bool', inDesk: 'bool', linked: 'bool', devices: 'int' },
  Device: { id: 'id', person: 'string:64', label: 'string:200?', createdAt: 'ms', lastUsed: 'ms' },
  /** One change the live socket tells a page; the page fetches what it shows again. */
  Change: { kind: 'enum:inbox|chat|message|status|card|number|link|rule|people', id: 'string:64?' },
  /** The QR way while linking: the QR string to draw, or the pairing code (only the owner's socket gets these). */
  Linking: { number: 'id', state: 'enum:connecting|qr|code|retrying|open|ended', qr: 'string:2000?', code: 'string:16?' },
};

const OK = { ok: 'bool' };
const PAGE = 'page';

const CORE_ROUTES = [
  // ---- the pages and the sign-in (signin.mjs) ----
  { name: 'page', method: 'GET', path: '/', who: 'public', body: null, answer: PAGE },
  { name: 'page-script', method: 'GET', path: '/desk.js', who: 'public', body: null, answer: PAGE },
  { name: 'page-style', method: 'GET', path: '/desk.css', who: 'public', body: null, answer: PAGE },
  // A page's own module (web/desk/m/<file>), loaded when the page is opened
  { name: 'page-module', method: 'GET', path: '/m/:file', who: 'public', params: { file: 'string:40' }, body: null, answer: PAGE },
  // `token`: a one-use link's 43 characters, or the owner's 60-second ticket (both kept as hashes); sets the cookie
  { name: 'signin', method: 'POST', path: '/api/signin', who: 'public', body: { token: 'string:64', label: 'string:200?' }, answer: { me: 'Me' } },
  { name: 'signout', method: 'POST', path: '/api/signout', who: 'person', body: {}, answer: OK },
  { name: 'me', method: 'GET', path: '/api/me', who: 'person', body: null, answer: { me: 'Me', numbers: ['Number'], channels: 'any?', pages: 'any?' } },
  { name: 'available', method: 'POST', path: '/api/me/available', who: 'person', body: { available: 'bool' }, answer: OK },

  // ---- Meta's callback (api/hook.mjs): signature on the raw body first, at most 3 MB, 200 at once ----
  { name: 'hook-handshake', method: 'GET', path: '/hook/whatsapp/:number', who: 'public', body: null, query: { 'hub.mode': 'string:20', 'hub.verify_token': 'string:200', 'hub.challenge': 'string:200' }, answer: 'text' },
  { name: 'hook', method: 'POST', path: '/hook/whatsapp/:number', who: 'public', body: null, answer: 'text' },

  // ---- inbox and chats ----
  { name: 'inbox', method: 'GET', path: '/api/inbox', who: 'person', body: null, query: { show: 'enum:mine|waiting|all|groups?', view: 'string:40?', q: 'string:200?', before: 'ms?' }, answer: { rows: ['InboxRow'], more: 'bool' } },
  { name: 'search', method: 'GET', path: '/api/search', who: 'person', body: null, query: { q: 'string:200' }, answer: { hits: [{ chat: 'id', name: 'string:300?', message: 'id', at: 'ms', line: 'string:300' }] } },
  { name: 'chat', method: 'GET', path: '/api/chats/:chat', who: 'person', body: null, answer: { chat: 'Chat', contact: 'Contact?', messages: ['Message'], more: 'bool' } },
  { name: 'chat-earlier', method: 'GET', path: '/api/chats/:chat/messages', who: 'person', body: null, query: { before: 'ms' }, answer: { messages: ['Message'], more: 'bool' } },
  { name: 'chat-read', method: 'POST', path: '/api/chats/:chat/read', who: 'person', body: {}, answer: OK },
  // A person's reply: checked at the send (he sees the number; QR replies only; API window), then the outbox. `key` makes a retry safe.
  { name: 'send', method: 'POST', path: '/api/chats/:chat/send', who: 'person', body: { key: 'string:100', text: 'text?', file: 'id?', number: 'id?', replyTo: 'id?' }, answer: { outbox: 'id' } },
  // A file for the composer, before its send: the body is the file's raw bytes (not JSON, not multipart), its type in
  // Content-Type (a/b), its name URI-encoded in X-Desk-Name; at most 25 MB. The answer's `file` goes into send's `file`.
  { name: 'upload', method: 'POST', path: '/api/chats/:chat/upload', who: 'person', body: null, answer: { file: 'id' } },
  { name: 'assign', method: 'POST', path: '/api/chats/:chat/assign', who: 'person', body: { person: 'string:64?' }, answer: OK },
  { name: 'handback', method: 'POST', path: '/api/chats/:chat/handback', who: 'person', body: {}, answer: OK },
  { name: 'hide', method: 'POST', path: '/api/chats/:chat/hide', who: 'person', body: { hidden: 'bool' }, answer: OK },
  { name: 'task', method: 'POST', path: '/api/chats/:chat/task', who: 'person', body: { title: 'string:200', message: 'id?' }, answer: { task: 'string:100' } },
  { name: 'ask-draft', method: 'POST', path: '/api/chats/:chat/draft', who: 'person', body: {}, answer: { card: 'Card?', resting: 'bool' } },
  // The owner only: an approved template of the number, on an API chat whose window is closed
  { name: 'template-send', method: 'POST', path: '/api/chats/:chat/template', who: 'owner', body: { key: 'string:100', name: 'string:512', language: 'string:20', params: ['string:1024'] }, answer: { outbox: 'id' } },

  // ---- Tia's cards: a person sends them, never Tia ----
  { name: 'card-send', method: 'POST', path: '/api/cards/:card/send', who: 'person', body: { key: 'string:100', text: 'text?', hold: 'bool?' }, answer: { outbox: 'id' } },
  { name: 'card-discard', method: 'POST', path: '/api/cards/:card/discard', who: 'person', body: {}, answer: OK },

  // ---- media: Desk's own address, nosniff; a checked picture, video or audio inline, the rest a download, SVG never inline ----
  { name: 'media', method: 'GET', path: '/api/media/:media', who: 'person', body: null, answer: 'bytes' },
  { name: 'media-fetch', method: 'POST', path: '/api/media/:media/fetch', who: 'person', body: {}, answer: { media: 'Media' } },

  // ---- contacts (the lead) ----
  { name: 'contact', method: 'GET', path: '/api/contacts/:contact', who: 'person', body: null, answer: { contact: 'Contact' } },
  { name: 'contact-edit', method: 'POST', path: '/api/contacts/:contact', who: 'person', body: { name: 'string:200?', stage: 'enum:new|talking|won|lost?', note: 'string:4000?' }, answer: { contact: 'Contact' } },
  { name: 'merge', method: 'POST', path: '/api/contacts/:contact/merge', who: 'person', body: { with: 'id' }, answer: { contact: 'Contact', undo: 'string:64' } },
  { name: 'merge-undo', method: 'POST', path: '/api/merges/:undo/undo', who: 'person', params: { undo: 'string:64' }, body: {}, answer: OK },
  { name: 'contact-export', method: 'GET', path: '/api/contacts/:contact/export', who: 'owner', body: null, answer: 'bytes' },
  { name: 'contact-delete', method: 'POST', path: '/api/contacts/:contact/delete', who: 'owner', body: { confirm: 'bool' }, answer: OK },
  { name: 'export', method: 'GET', path: '/api/export', who: 'owner', body: null, answer: 'bytes' },

  // ---- rules (owner): a draft until his Approve; any edit makes it a draft again ----
  { name: 'rules', method: 'GET', path: '/api/rules', who: 'owner', body: null, answer: { rules: ['Rule'], proposals: ['Card'] } },
  { name: 'rule-add', method: 'POST', path: '/api/rules', who: 'owner', body: 'RuleIn', answer: { rule: 'Rule' } },
  { name: 'rule-edit', method: 'POST', path: '/api/rules/:rule', who: 'owner', body: 'RuleIn', answer: { rule: 'Rule' } },
  // `hash`: the text hash the owner saw; a rule edited since is not approved
  { name: 'rule-approve', method: 'POST', path: '/api/rules/:rule/approve', who: 'owner', body: { version: 'int', hash: 'string:100' }, answer: { rule: 'Rule' } },
  { name: 'rule-switch', method: 'POST', path: '/api/rules/:rule/switch', who: 'owner', body: { on: 'bool' }, answer: { rule: 'Rule' } },
  { name: 'rule-mode', method: 'POST', path: '/api/rules/:rule/mode', who: 'owner', body: { mode: 'enum:ask|auto' }, answer: { rule: 'Rule' } },
  { name: 'rule-delete', method: 'POST', path: '/api/rules/:rule/delete', who: 'owner', body: {}, answer: OK },
  { name: 'proposal-accept', method: 'POST', path: '/api/proposals/:card/accept', who: 'owner', body: {}, answer: { rule: 'Rule' } },
  { name: 'proposal-dismiss', method: 'POST', path: '/api/proposals/:card/dismiss', who: 'owner', body: {}, answer: OK },

  // ---- settings, numbers, people (owner) ----
  { name: 'settings', method: 'GET', path: '/api/settings', who: 'owner', body: null, answer: { settings: 'Settings' } },
  { name: 'settings-save', method: 'POST', path: '/api/settings', who: 'owner', body: 'Settings', answer: { settings: 'Settings' } },
  { name: 'numbers', method: 'GET', path: '/api/numbers', who: 'owner', body: null, answer: { numbers: ['Number'] } },
  // QR or pairing code: with `phone`, the 8-character code; the QR string and the code come on the live socket (Linking)
  { name: 'number-link', method: 'POST', path: '/api/numbers/link', who: 'owner', body: { label: 'string:60', phone: 'phone?', number: 'id?' }, answer: { number: 'id' } },
  // The API: each value checked at once against Meta; needs the Custom public link (Meta's callback is set once). Never answered back.
  { name: 'number-api', method: 'POST', path: '/api/numbers/api', who: 'owner', body: { label: 'string:60', phoneNumberId: 'ext', token: 'string:1024', appSecret: 'string:200' }, answer: { number: 'Number', callback: 'string:2000', verifyToken: 'string:100' } },
  { name: 'number-edit', method: 'POST', path: '/api/numbers/:number', who: 'owner', body: { label: 'string:60?', seenBy: 'enum:owner|team?', routeTo: 'string:64?' }, answer: { number: 'Number' } },
  { name: 'number-hook', method: 'GET', path: '/api/numbers/:number/hook', who: 'owner', body: null, answer: { callback: 'string:2000', verifyToken: 'string:100', proven: 'ms?' } },
  { name: 'number-templates', method: 'GET', path: '/api/numbers/:number/templates', who: 'owner', body: null, answer: { templates: ['Template'] } },
  { name: 'number-unlink', method: 'POST', path: '/api/numbers/:number/unlink', who: 'owner', body: {}, answer: OK },
  { name: 'number-token', method: 'POST', path: '/api/numbers/:number/token', who: 'owner', body: { token: 'string:1024' }, answer: { number: 'Number' } },
  { name: 'people', method: 'GET', path: '/api/people', who: 'owner', body: null, answer: { people: ['Person'] } },
  // Adding a person approves the one class of Telegram message Desk may send him (fixed words, nothing of a customer)
  { name: 'person-add', method: 'POST', path: '/api/people/:person/add', who: 'owner', params: { person: 'string:64' }, body: {}, answer: { person: 'Person' } },
  { name: 'person-remove', method: 'POST', path: '/api/people/:person/remove', who: 'owner', params: { person: 'string:64' }, body: {}, answer: OK },
  // A one-use sign-in link (43 characters, 10 minutes): sent to his Telegram chat, or shown to copy
  { name: 'person-link', method: 'POST', path: '/api/people/:person/link', who: 'owner', params: { person: 'string:64' }, body: {}, answer: { sent: 'bool', link: 'string:2000?' } },
  { name: 'devices', method: 'GET', path: '/api/people/:person/devices', who: 'owner', params: { person: 'string:64' }, body: null, answer: { devices: ['Device'] } },
  { name: 'device-end', method: 'POST', path: '/api/devices/:device/end', who: 'owner', body: {}, answer: OK },
  // Delete Desk's data: asks for the computer's name, like a gateway's removal
  { name: 'data-delete', method: 'POST', path: '/api/data/delete', who: 'owner', body: { computer: 'string:200' }, answer: OK },

  // ---- the live socket (live.mjs): one WebSocket of changes (the quick tunnel has no Server-Sent Events) ----
  { name: 'live', method: 'GET', path: '/live', who: 'person', body: null, answer: 'websocket', messages: { change: 'Change', linking: 'Linking' } },
];

/** The core's alone: what stand-in features (tests) are combined with, whatever lists lie on disk. */
export const CORE = { ROUTES: CORE_ROUTES, RECORDS: CORE_RECORDS };
const all = combine(CORE, await loadLists());
/** Records the routes return, core and features. Times in milliseconds since 1970; a person's id is the team's (src/team/people.mjs), the owner's `owner`. */
export const RECORDS = all.RECORDS;
/** The routes. Names are unique; the server answers each, and nothing else (a route not in this list answers 404). */
export const ROUTES = all.ROUTES;
/**
 * The features' pages: { id, module, title, who: 'person'|'owner', eager?, menu?, address? } (web/desk/m/<module>.js).
 * `menu: false`: not in the menu (a page that connects accounts is opened from its button in Settings, Numbers).
 * `address: false`: a module with no page of its own.
 */
export const PAGES = all.PAGES;

/** The route of a name (for the pages and the tests). */
export const routeNamed = (name) => ROUTES.find((r) => r.name === name) || null;
