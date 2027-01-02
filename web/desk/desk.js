// Desk's pages: the inbox of Hoprig's Desk add-on. This module is the shell, the inbox, a chat and the sign-in; every
// other page is a module of web/desk/m/, loaded when it is opened (loadModule). Desk serves them from its own origin
// with a strict CSP, so nothing of the dashboard's page modules can be loaded here. The helpers below follow
// web/lib.js: text only (never innerHTML), nothing-children skipped, every route named in CALLS.
//
// Screens: Inbox (Mine, Waiting, All, Groups in a fold, search over all history), Chat, the contact sheet, Rules and
// Settings (the owner's), Sign-in. Phone first: one pane at a time below 900 px, the list and the chat side by side
// above. A customer's text is drawn as text; a link in it opens on a tap with noopener; media come from Desk's own
// address. The live socket (/live) says what changed; the page asks for it again.

// ---------- words (the page's words in one place; the tests read them) ----------
export const WORDS = Object.freeze({
  app: 'Inbox',
  mine: 'Mine', waiting: 'Waiting', all: 'All', groups: 'Groups',
  search: 'Search all chats',
  emptyMine: 'No chat is given to you.',
  emptyWaiting: 'Nothing waits for an answer.',
  emptyAll: 'No chats yet.',
  emptyAllOwner: 'No chats yet. Link a WhatsApp number in Settings.',
  emptyView: 'No chat here.',
  noHits: 'Nothing found.',
  pick: 'Pick a chat on the left.',
  group: 'Group',
  earlier: 'Earlier, from your phone',
  loadEarlier: 'Show earlier messages',
  windowOpen: (t) => `Reply window closes in ${t}`,
  windowClosed: 'Closed: send a template',
  repliesOnly: 'Replies only: he must write first',
  sendTemplate: 'Send a template',
  draft: 'Draft by Tia',
  picked: 'Tia picked an approved answer',
  needsPerson: 'Tia says a person should answer this.',
  resting: 'Tia is resting until tomorrow.',
  send: 'Send', edit: 'Edit', discard: 'Discard',
  reply: 'Write a reply',
  from: (label) => `From ${label}`,
  assign: 'Assign', nobody: 'Nobody', me: 'Me',
  handBack: 'Hand back to the rules', askDraft: 'Ask Tia for a draft', makeTask: 'Make a task', won: 'Mark won', lost: 'Mark lost', hideGroup: 'Hide group',
  taskTitle: 'Title of the task', taskMade: 'Task made in Work.',
  stages: { new: 'New', talking: 'Talking', won: 'Won', lost: 'Lost' },
  note: 'Note', saveNote: 'Save note', saved: 'Saved.',
  has: (who) => `With ${who}`,
  mergeWith: 'Merge with …', merged: 'Merged.', undo: 'Undo',
  exportOne: 'Export', exportAll: 'Export all chats', deleteContact: 'Delete everything of this contact',
  deleteContactSure: 'His messages, files and notes are deleted on this computer. This cannot be undone.',
  deleteSure: 'Delete',
  rules: 'Rules', addRule: 'Add rule', accept: 'Accept', dismiss: 'Dismiss', approve: 'Approve',
  ruleDraft: 'Draft: waits for your Approve', ruleOn: 'On', ruleOff: 'Off',
  noRules: 'No rules yet. A rule answers a message by itself with the exact text you approve.',
  whenKinds: { words: 'The message has a word', first: "The contact's first message", closed: 'A message outside opening hours', pick: 'Tia picks one of the approved answers' },
  toWhom: { new: 'New contacts only', everyone: 'Everyone' },
  pickMode: { ask: 'Ask first: a person sends her pick', auto: 'Send by itself' },
  pickModeLater: 'Send by itself opens after 10 of her picks were sent unchanged.',
  settings: 'Settings', numbers: 'Numbers', people: 'People', business: 'About the business', hours: 'Opening hours', more: 'More',
  linkWhatsApp: 'Link WhatsApp',
  qrCard: 'Linking by QR is not WhatsApp\u2019s official way, and WhatsApp may block a number used like this. Best use a separate number on the WhatsApp Business app, and never send bulk messages.',
  byPhone: 'Link with phone number instead', byQr: 'Link with QR instead',
  qrHint: 'On the phone with this number: WhatsApp, Linked devices, Link a device, then scan this code.',
  codeHint: 'On the phone with this number: WhatsApp, Linked devices, Link a device, Link with phone number instead, then type this code.',
  linked: 'Linked. Earlier chats come in now.',
  relinkOwn: (phone) => `Link it again with its own phone, +${phone}. Another phone is logged out at once, and nothing of it comes in: link that one as a new number.`,
  linkEnded: 'The link did not finish. Try again.',
  relinkEnded: (phone) => `The link did not finish. Only the phone with +${phone} links this number again. Try again.`,
  connectApi: 'Connect the WhatsApp API',
  ways: ['QR: groups and earlier chats; not official, WhatsApp may block the number.', 'API: official; no groups, no earlier chats; Meta charges past 1,000 messages a month.'],
  apiPaste: 'Paste these two into your Meta app, WhatsApp, Configuration, Webhook.',
  onTemporary: 'For a check only: this number uses Inbox\u2019s temporary address. Meta\u2019s messages stop when that address changes, at the next start. Real use needs the Custom public link: Hoprig, Settings, Public link. Once it is set, paste this number\u2019s new callback address into Meta again.',
  customGone: 'Inbox has no Custom public link now, so Meta\u2019s messages for this number stop until it is back: Hoprig, Settings, Public link.',
  freeLine: (n) => `${n} sent this month. 1,000 free a month, then Meta charges.`,
  metaCharges: 'Meta charges for this.',
  newToken: 'Paste a new token', newTokenHint: 'Make a new access token in your Meta app and paste it here. This number, its chats and its callback stay.',
  unlink: 'Unlink', unlinkSure: 'WhatsApp logs this link out and its keys are deleted. Its chats stay.', removeSure: 'Its keys are deleted on this computer. Its chats stay.',
  seenBy: { owner: 'Only you see it', team: 'Your team sees it' },
  sendLink: 'Send a sign-in link', linkSent: 'Sent to his Telegram.', copyLink: 'Copy this link and give it to him. It works once, for 10 minutes.',
  devices: 'Signed-in devices', endDevice: 'Sign out', addToDesk: 'Add to Inbox', remove: 'Remove',
  tiaDrafts: 'Tia drafts by herself', routing: 'Who gets a new chat',
  routings: { 'in-turn': 'Everyone in turn, among those available', 'per-number': 'One person per number', none: 'Nobody: chats wait in Waiting' },
  deleteData: "Delete Inbox's data", deleteDataSure: (c) => `Every chat, contact and file of Inbox on this computer is deleted. Type ${c ? `"${c}"` : 'the name of this computer'} to confirm.`,
  save: 'Save', cancel: 'Cancel', close: 'Close', signOut: 'Sign out', available: 'Available for new chats',
  signInOpen: 'Open the link you were sent.',
  signInAsk: 'Ask the owner for a new link.',
  signingIn: 'Signing in…',
  offline: 'Cannot reach Inbox. Check the connection.',
  failed: 'That did not work. Try again.',
  today: 'Today', yesterday: 'Yesterday',
  sending: 'Sending', statuses: { queued: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent', unsure: 'Maybe sent: check before sending again' },
  loadFile: 'Load file', openFile: 'Open file',
  // Desk's refusals come as a code (src/desk/routes.mjs DeskError); the page says each in its own words.
  errors: {
    'post-sending': 'A post of this account is being sent right now. Try again in a moment.', 'post-held-there': 'The posting service still holds a post of this account and did not stop it. Cancel it there first.',
    'replies-only': 'Replies only: he must write first.', 'window-closed': 'The reply window is closed: send a template.',
    'window-open': 'The reply window is open: write a reply instead.', 'link-used-or-old': 'This link was used or is too old.',
    'signed-out': 'You are signed out. Open the link you were sent.', 'owner-only': 'Only the owner can do this.', 'not-found': 'This is no longer here.',
    'card-stale': 'A new message came in since this draft. Read it first.', 'card-used': 'This draft was already sent or discarded.',
    group: 'Not in a group.', 'needs-custom-link': 'The WhatsApp API needs the Custom public link: set it up in Hoprig under Settings, Public link.',
    'not-linked': 'This number is not linked. Link WhatsApp again in Settings.', linked: 'This number is linked already.',
    'other-phone': 'This number links again only with its own phone. Type its own number, or link the other phone as a new number.', undone: 'That was undone already.', 'too-big': 'The file is too big (at most 25 MB).',
    wait: 'Too many tries. Wait a minute, then try again.', dashboard: 'Hoprig did not answer. Is its dashboard running?', 'not-ready': 'Inbox is starting. Try again in a moment.',
    'computer-name': 'That is not the name of this computer.', confirm: 'Confirm it first.', empty: 'Write something first.', 'nothing-to-send': 'Nothing to send.',
    'same-contact': 'That is the same contact.', label: 'Give the number a short name.', params: 'Fill in every part of the template.',
    'not-shared': 'This person does not see this number. Share it with your team first.',
    'other-site': 'Open Inbox from its own address.', token: 'Meta did not take this token. Make a new one in your Meta app.',
    demo: 'This is the demo: it connects to nothing.',
    'rule-changed': 'The rule changed since you read it. Read it again.', 'not-approved': 'Approve the rule first.',
  },
  days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
});

// ---------- the routes the pages call (each the same as in src/desk/routes.list.mjs; a test holds them equal) ----------
// A page module adds its own with addCalls.
export const CALLS = {
  signin: ['POST', '/api/signin'], signout: ['POST', '/api/signout'], me: ['GET', '/api/me'], available: ['POST', '/api/me/available'],
  inbox: ['GET', '/api/inbox'], search: ['GET', '/api/search'],
  chat: ['GET', '/api/chats/:chat'], 'chat-earlier': ['GET', '/api/chats/:chat/messages'], 'chat-read': ['POST', '/api/chats/:chat/read'],
  send: ['POST', '/api/chats/:chat/send'], assign: ['POST', '/api/chats/:chat/assign'], handback: ['POST', '/api/chats/:chat/handback'],
  hide: ['POST', '/api/chats/:chat/hide'], task: ['POST', '/api/chats/:chat/task'], 'ask-draft': ['POST', '/api/chats/:chat/draft'],
  'template-send': ['POST', '/api/chats/:chat/template'],
  'card-send': ['POST', '/api/cards/:card/send'], 'card-discard': ['POST', '/api/cards/:card/discard'],
  media: ['GET', '/api/media/:media'], 'media-fetch': ['POST', '/api/media/:media/fetch'],
  contact: ['GET', '/api/contacts/:contact'], 'contact-edit': ['POST', '/api/contacts/:contact'], merge: ['POST', '/api/contacts/:contact/merge'],
  'merge-undo': ['POST', '/api/merges/:undo/undo'], 'contact-export': ['GET', '/api/contacts/:contact/export'], 'contact-delete': ['POST', '/api/contacts/:contact/delete'],
  rules: ['GET', '/api/rules'], 'rule-add': ['POST', '/api/rules'], 'rule-edit': ['POST', '/api/rules/:rule'], 'rule-approve': ['POST', '/api/rules/:rule/approve'],
  'rule-switch': ['POST', '/api/rules/:rule/switch'], 'rule-mode': ['POST', '/api/rules/:rule/mode'], 'rule-delete': ['POST', '/api/rules/:rule/delete'],
  'proposal-accept': ['POST', '/api/proposals/:card/accept'], 'proposal-dismiss': ['POST', '/api/proposals/:card/dismiss'],
  settings: ['GET', '/api/settings'], 'settings-save': ['POST', '/api/settings'],
  numbers: ['GET', '/api/numbers'], 'number-link': ['POST', '/api/numbers/link'], 'number-api': ['POST', '/api/numbers/api'],
  'number-edit': ['POST', '/api/numbers/:number'], 'number-hook': ['GET', '/api/numbers/:number/hook'], 'number-templates': ['GET', '/api/numbers/:number/templates'],
  'number-unlink': ['POST', '/api/numbers/:number/unlink'],
  'number-token': ['POST', '/api/numbers/:number/token'],
  people: ['GET', '/api/people'], 'person-add': ['POST', '/api/people/:person/add'], 'person-remove': ['POST', '/api/people/:person/remove'],
  'person-link': ['POST', '/api/people/:person/link'], devices: ['GET', '/api/people/:person/devices'], 'device-end': ['POST', '/api/devices/:device/end'],
  export: ['GET', '/api/export'], 'data-delete': ['POST', '/api/data/delete'],
  live: ['GET', '/live'],
};
/** The routes of a page module (its features/<name>.list.mjs), and the words of its refusal codes. */
export function addCalls(calls, errors = {}) {
  for (const [name, call] of Object.entries(calls)) {
    if (CALLS[name]) throw new Error(`${name} is a route already`);
    CALLS[name] = call;
  }
  Object.assign(WORDS.errors, errors);
}

// ---------- hooks: what a page module adds to the inbox and a chat ----------
//   menu()        menu items (menuItem)            inboxTop()    nodes above the list
//   inboxQuery()  { view, ... } added to the inbox's query      inboxRow(row)  nodes on a row
//   chatHead(chat), chatMenu(chat), chatAbove(chat), composer(), message(message)   nodes of a chat
//   accounts()    buttons in Settings, Numbers (connect a channel)   change(change)  the live socket said something changed
//   checkSend(text)            why this text may not go yet, or nothing
//   takeSend({ text, card, edited })  true: this module sends it (Undo). `card`: Tia's draft being sent
const HOOKS = {};
export function addHook(name, fn) {
  (HOOKS[name] ||= []).push(fn);
}
export const hooked = (name, ...args) => (HOOKS[name] || []).flatMap((fn) => fn(...args) ?? []);
/** Said to the person when a text may not go yet. → true then */
export function sendRefused(text) {
  const why = hooked('checkSend', text)[0];
  if (why) toast(why);
  return !!why;
}
const sendTaken = async (what) => {
  for (const take of HOOKS.takeSend || []) if (await take(what)) return true;
  return false;
};

// ---------- page modules (web/desk/m/), each loaded once, when first needed ----------
const loaded = new Map();
export function loadModule(name) {
  if (!loaded.has(name)) {
    loaded.set(name, import(`./m/${name}.js`).then((m) => (m.setup?.(), (mods[name] = m))).catch((e) => {
      loaded.delete(name);
      throw e;
    }));
  }
  return loaded.get(name);
}
/** The modules that are in, for what must not load one (a live change, a QR). */
const mods = {};

/** The address of a call: its path with the parts filled in (each encoded), and the query. */
export function callUrl(name, params = {}, query = null) {
  const c = CALLS[name];
  if (!c) throw new Error(`not a route of Inbox: ${name}`);
  const p = c[1].replace(/:([a-z]+)/g, (_, k) => {
    if (params[k] === undefined || params[k] === null) throw new Error(`${name} needs ${k}`);
    return encodeURIComponent(params[k]);
  });
  const q = query ? Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '') : [];
  return q.length ? `${p}?${new URLSearchParams(q.map(([k, v]) => [k, String(v)]))}` : p;
}

export class DeskError extends Error {
  constructor(message, status, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
/** The words of a refusal: its code's, or WORDS.failed for a code the page does not know (never the bare code). */
export const errorWords = (code) => (typeof code === 'string' && Object.hasOwn(WORDS.errors, code) ? WORDS.errors[code] : WORDS.failed);

/** One call of Desk's routes. A 401 shows the sign-in; a refusal throws its own words. */
export async function api(name, { params, query, body } = {}) {
  const [method] = CALLS[name];
  let res;
  try {
    res = await fetch(callUrl(name, params, query), {
      method, credentials: 'same-origin',
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
    });
  } catch {
    throw new DeskError(WORDS.offline, 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && name !== 'signin') {
    S.me = null;
    paintSignin();
  }
  if (!res.ok) throw new DeskError(errorWords(data.error), res.status, data.error);
  return data;
}

// ---------- DOM helpers (as web/lib.js: text only, nothing-children skipped) ----------
const isNothing = (c) => c === null || c === undefined || c === false || c === true || c === '';
const toNodes = (kids) => kids.flat(Infinity).filter((c) => !isNothing(c)).map((c) => (c instanceof Node ? c : document.createTextNode(String(c))));

/** h('div.a.b', { onclick }, child, 'text') builds an element. A click handler that returns a promise holds its button busy. */
export function h(spec, attrs, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs !== undefined && (attrs === null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), k === 'onclick' || k === 'onsubmit' ? busy(el, v) : v);
    else if (k === 'value') el.value = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...toNodes(children));
  return el;
}
/** Replace the children of `el`. */
export function fill(el, ...children) {
  el.replaceChildren(...toNodes(children));
  return el;
}
function busy(el, fn) {
  return (e) => {
    if (el.tagName === 'FORM' || el.tag === 'form') e?.preventDefault?.();
    const out = fn(e);
    if (!out || typeof out.then !== 'function') return out;
    const b = el.tagName === 'FORM' || el.tag === 'form' ? el.querySelector?.('button[type=submit]') : el;
    if (b) b.disabled = true;
    return out.catch((err) => toast(err?.message || WORDS.failed)).finally(() => {
      if (b) b.disabled = false;
    });
  };
}

const SVG = 'http://www.w3.org/2000/svg';
// The dashboard's icons (web/icons.js), the few Desk shows.
const ICONS = {
  back: ['M15 18l-6-6 6-6'], search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'], x: ['M6 6l12 12', 'M18 6L6 18'],
  send: ['M12 19V5', 'M6 11l6-6 6 6'], more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'], sparkle: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20a7.5 7.5 0 0 1 15 0'], settings: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
  list: ['M4 7h16', 'M4 12h16', 'M4 17h16'], download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
};
export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: String(size), height: String(size), fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v);
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
export const iconBtn = (name, label, onclick, cls = '') => h(`button.btn.icon${cls ? `.${cls}` : ''}`, { type: 'button', 'aria-label': label, title: label, onclick }, icon(name));

// ---------- small words ----------
// The one time and date form of Hoprig's pages (web/timeform.js: "14:02", "Fri 18 Dec"), copied as it is: Desk's own
// origin serves this file alone. test/desk/pages-contract.test.mjs holds the copy to the same answers.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');
export const timeOf = (ms, { seconds = false } = {}) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`;
};
export const dateOf = (ms, now = Date.now(), { weekday = true } = {}) => {
  const d = new Date(ms);
  return `${weekday ? `${DAYS[d.getDay()]} ` : ''}${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`}`;
};
/** A time ahead as a person says it: "at 5:00 pm" today, else the day too. */
export const whenWords = (ms, now = Date.now()) => (new Date(ms).toDateString() === new Date(now).toDateString() ? `at ${timeOf(ms)}` : `${dateOf(ms, now)}, ${timeOf(ms)}`);
const daysAgo = (ms, now) => Math.round((new Date(new Date(now).toDateString()) - new Date(new Date(ms).toDateString())) / 86400000);
/** A row's time: the hour today, Yesterday, the day this week, else the date. */
export function timeWord(ms, now = Date.now()) {
  if (!ms) return '';
  const days = daysAgo(ms, now);
  if (days === 0) return timeOf(ms);
  if (days === 1) return WORDS.yesterday;
  if (days > 1 && days < 7) return DAYS[new Date(ms).getDay()];
  return dateOf(ms, now, { weekday: false });
}
const clock = (ms) => timeOf(ms);
/** The line between the days of a chat: Today, Yesterday, else the date. */
export function dayWord(ms, now = Date.now()) {
  const days = daysAgo(ms, now);
  if (days === 0) return WORDS.today;
  if (days === 1) return WORDS.yesterday;
  return dateOf(ms, now);
}
const left = (ms) => {
  const min = Math.max(1, Math.round(ms / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`;
};
/** The line above the composer: the API window, or the QR number's replies-only rule. null: nothing to say. */
export function windowLine(w, now = Date.now()) {
  if (!w) return null;
  if (w.kind === 'api') return w.open ? { text: WORDS.windowOpen(left((w.closesAt || now) - now)), closed: false } : { text: WORDS.windowClosed, closed: true, template: true };
  if (w.kind === 'qr') return w.open ? null : { text: WORDS.repliesOnly, closed: true };
  return w.open ? { text: WORDS.windowOpen(left((w.closesAt || now) - now)), closed: false } : { text: WORDS.repliesOnly, closed: true };
}
/** A control's text: '' when nothing was typed. */
export const val = (el) => String(el?.value ?? '');
export const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
const sizeWord = (n) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
export const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** A customer's text: plain text; an http(s) address becomes a tap that opens it with noopener, never a live link in the page. */
export function richText(text) {
  const out = [];
  const re = /\bhttps?:\/\/[^\s<>"']{1,2000}/g;
  let i = 0;
  for (const m of String(text || '').matchAll(re)) {
    if (m.index > i) out.push(text.slice(i, m.index));
    const url = m[0].replace(/[.,;:!?)]+$/, '');
    out.push(h('button.msg-link', { type: 'button', title: url, onclick: () => void window.open(url, '_blank', 'noopener,noreferrer') }, url));
    i = m.index + url.length;
  }
  if (i < String(text || '').length) out.push(String(text).slice(i));
  return out;
}

// ---------- state ----------
export const S = {
  root: null, me: null, numbers: [], people: null,
  show: 'all', q: '', rows: [], groups: [], groupsOpen: false, hits: null,
  channels: [], pages: [], chatId: null, chat: null, contact: null, messages: [], more: false, composerKey: null, editCard: null, fromNumber: null,
  linking: null, live: null, liveTries: 0, timer: null,
};
const STORE_KEY = 'desk.show';
export const isOwner = () => S.me && S.me.role === 'owner';
const numberOf = (id) => S.numbers.find((n) => n.id === id) || null;
const personName = (id) => {
  if (!id) return '';
  if (S.me && id === S.me.id) return WORDS.me;
  const p = (S.people || []).find((x) => x.id === id);
  return p ? p.name : id;
};

// ---------- toast and sheets ----------
let toastEl = null;
export function toast(text, action = null) {
  if (!S.root) return;
  if (toastEl) toastEl.remove();
  toastEl = h('div.toast', { role: 'status' }, h('span', text), action ? h('button.btn.small', { type: 'button', onclick: () => ((toastEl?.remove(), action.run())) }, action.label) : null);
  S.root.append(toastEl);
  const mine = toastEl;
  const t = setTimeout(() => mine.remove(), action ? 8000 : 3500);
  t?.unref?.(); // a test process does not wait for it
}

let sheetEl = null;
/** One sheet at a time: slides up on a phone, a dialog on a wide screen. Escape and the cross close it. → { el, close, body } */
export function sheet(title, ...body) {
  closeSheet();
  const box = h('div.sheet-body');
  fill(box, ...body);
  const panel = h('div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
    h('div.sheet-head', h('h2.sheet-title', title), iconBtn('x', WORDS.close, () => closeSheet())), box);
  sheetEl = h('div.sheet-back', { onclick: (e) => e.target === sheetEl && closeSheet(), onkeydown: (e) => e.key === 'Escape' && closeSheet() }, panel);
  S.root.append(sheetEl);
  // The focus goes into the sheet; on a phone not into a text field, whose keyboard would cover the sheet at once.
  setTimeout(() => (coarse() ? panel : panel.querySelector?.('input, textarea, select, button.btn.primary') || panel).focus?.(), 0);
  return { el: panel, body: box, close: closeSheet };
}
export function closeSheet() {
  if (sheetEl) sheetEl.remove();
  sheetEl = null;
}
export const menuItem = (label, onclick, cls = '') => h(`button.menu-item${cls ? `.${cls}` : ''}`, { type: 'button', onclick: async () => {
  closeSheet();
  await onclick();
} }, label);

// ---------- the shell ----------
function shell() {
  const listPane = h('section.list-pane', { 'aria-label': 'Chats' });
  const chatPane = h('section.chat-pane', { 'aria-label': 'Chat' });
  const pagePane = h('section.page-pane');
  S.panes = { listPane, chatPane, pagePane };
  fill(S.root, h('div.panes', listPane, chatPane, pagePane));
}
export function topBar(title, ...right) {
  return h('header.top', h('h1.top-title', title), h('div.top-right', ...right));
}
function menuButton() {
  return iconBtn('list', WORDS.more, () => {
    const items = [];
    items.push(...S.pages.filter((p) => p.menu !== false).map((p) => menuItem(p.title, () => go(`#/${p.id}`))), ...hooked('menu'));
    if (isOwner()) items.push(menuItem(WORDS.rules, () => go('#/rules')), menuItem(WORDS.settings, () => go('#/settings')));
    items.push(h('label.toggle', h('input', { type: 'checkbox', checked: !!S.me?.available, onchange: async (e) => {
      await api('available', { body: { available: !!e.target.checked } });
      S.me = { ...S.me, available: !!e.target.checked };
    } }), h('span', WORDS.available)));
    items.push(menuItem(WORDS.signOut, async () => {
      await api('signout', { body: {} });
      S.me = null;
      paintSignin();
    }));
    sheet(S.me?.name || WORDS.app, h('div.menu', ...items));
  });
}
export const go = (hash) => {
  if (typeof location !== 'undefined' && location.hash !== hash) location.hash = hash;
  else route();
};

/** What the address asks for: #/ the inbox, #chat=<id> (Desk's own links say it so), #/rules, #/settings. */
export const chatHash = (id) => `#chat=${id}`;
export function parseRoute(hash) {
  const m = /^#(?:chat=|\/chat\/)([a-z]{1,8}_[A-Za-z0-9_-]{4,55})$/.exec(hash || '');
  if (m) return { screen: 'chat', id: m[1] };
  if (hash === '#/rules') return { screen: 'rules' };
  if (hash === '#/settings') return { screen: 'settings' };
  return { screen: 'inbox' };
}
export async function route() {
  if (!S.me) return paintSignin();
  const r = parseRoute(typeof location !== 'undefined' ? location.hash : '');
  if ((r.screen === 'rules' || r.screen === 'settings') && !isOwner()) return go('#/');
  S.root.dataset.screen = r.screen;
  if (r.screen === 'rules') return (await loadModule('rules')).paintRules();
  if (r.screen === 'settings') return (await loadModule('settings')).paintSettings();
  const page = S.pages.find((p) => p.address !== false && location.hash === `#/${p.id}`);
  if (page) {
    S.root.dataset.screen = 'page';
    delete S.panes.listPane.dataset.built;
    return (await loadModule(page.module)).paint(S.panes.pagePane);
  }
  if (r.screen === 'chat') {
    await Promise.all([paintInbox(), openChat(r.id)]);
    return;
  }
  S.chatId = null;
  fill(S.panes.chatPane, h('div.empty.pick', WORDS.pick));
  return paintInbox();
}

// ---------- Inbox ----------
async function loadInbox() {
  const [all, groups] = await Promise.all([
    api('inbox', { query: { show: S.show, ...Object.assign({}, ...hooked('inboxQuery')) } }),
    S.show === 'all' ? api('inbox', { query: { show: 'groups' } }) : Promise.resolve({ rows: [] }),
  ]);
  S.rows = all.rows.filter((r) => !r.hidden && (S.show !== 'all' || r.kind !== 'group'));
  S.groups = groups.rows.filter((r) => !r.hidden && r.kind === 'group');
}
export async function paintInbox() {
  const pane = S.panes.listPane;
  if (!pane.dataset.built) {
    const field = h('input.field.search-field', { type: 'search', placeholder: WORDS.search, 'aria-label': WORDS.search, value: S.q, oninput: (e) => searchSoon(e.target.value) });
    const chips = h('div.chips', { role: 'tablist', 'aria-label': WORDS.app });
    const list = h('div.rows');
    S.inbox = { field, chips, list };
    S.inbox.top = h('div.inbox-top');
    fill(pane, topBar(WORDS.app, menuButton()), h('div.find', h('span.find-icon', icon('search', 18)), field), chips, S.inbox.top, list);
    pane.dataset.built = '1';
  }
  fill(S.inbox.chips, ...['mine', 'waiting', 'all'].map((k) => h('button.chip', { type: 'button', role: 'tab', 'aria-selected': String(S.show === k), onclick: () => {
    S.show = k;
    try {
      localStorage.setItem(STORE_KEY, k);
    } catch {
      /* a private window keeps no setting */
    }
    S.hits = null;
    return paintInbox();
  } }, WORDS[k])));
  fill(S.inbox.top, ...hooked('inboxTop'));
  if (S.hits) return paintHits();
  await loadInbox().catch((e) => toast(e.message));
  const multi = S.numbers.length > 1;
  const viewing = Object.assign({}, ...hooked('inboxQuery')).view;
  const empty = viewing ? WORDS.emptyView : S.show === 'mine' ? WORDS.emptyMine : S.show === 'waiting' ? WORDS.emptyWaiting : isOwner() && !S.numbers.length ? WORDS.emptyAllOwner : WORDS.emptyAll;
  const groupFold = S.groups.length
    ? h('details.fold', { open: S.groupsOpen, ontoggle: (e) => (S.groupsOpen = e.target.open) }, h('summary.fold-head', `${WORDS.groups} (${S.groups.length})`), S.groups.map((r) => inboxRow(r, multi)))
    : null;
  fill(S.inbox.list, S.rows.length ? S.rows.map((r) => inboxRow(r, multi)) : h('p.empty', empty), groupFold);
}
function inboxRow(r, multi) {
  const who = r.holder || r.assignee;
  return h('a.row', { href: chatHash(r.chat), 'aria-current': S.chatId === r.chat ? 'page' : null, dataset: { chat: r.chat } },
    h('span.avatar', { 'aria-hidden': 'true' }, r.kind === 'group' ? icon('user', 18) : initial(r.name)),
    h('span.row-main',
      h('span.row-top', h('span.row-name', r.name), h('span.row-time', timeWord(r.lastAt))),
      h('span.row-sub',
        h('span.row-line', r.lastLine || ''),
        r.kind === 'group' ? h('span.tag', WORDS.group) : null,
        hooked('inboxRow', r),
        multi ? h('span.tag', r.numberLabel) : null,
        who ? h('span.who', { title: personName(who), 'aria-label': personName(who) }, initial(personName(who))) : null,
        r.unread ? h('span.count', { 'aria-label': `${r.unread} unread` }, String(r.unread)) : null)));
}
let searchTimer = null;
function searchSoon(q) {
  S.q = q;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(q), 250);
}
export async function runSearch(q) {
  S.q = q;
  if (String(q).trim().length < 2) {
    S.hits = null;
    return paintInbox();
  }
  const { hits } = await api('search', { query: { q: q.trim().slice(0, 200) } });
  S.hits = hits;
  return paintHits();
}
function paintHits() {
  const names = new Map([...S.rows, ...S.groups].map((r) => [r.chat, r.name]));
  fill(S.inbox.list, S.hits.length
    ? S.hits.map((x) => h('a.row.hit', { href: chatHash(x.chat) }, h('span.row-main',
      h('span.row-top', h('span.row-name', x.name || names.get(x.chat) || ''), h('span.row-time', timeWord(x.at))), h('span.row-sub', h('span.row-line', x.line)))))
    : h('p.empty', WORDS.noHits));
}

// ---------- Chat ----------
export async function openChat(id) {
  const fresh = S.chatId !== id;
  if (fresh) {
    S.chatId = id;
    S.composerKey = null;
    S.editCard = null;
    S.fromNumber = null;
    S.composer = null;
  }
  const data = await api('chat', { params: { chat: id } }).catch((e) => (toast(e.message), null));
  if (!data || S.chatId !== id) return;
  S.chat = data.chat;
  S.contact = data.contact;
  S.messages = data.messages;
  S.more = data.more;
  if (!S.fromNumber || !S.chat.numbers.includes(S.fromNumber)) S.fromNumber = S.chat.number;
  paintChat(fresh);
  for (const row of S.panes.listPane.querySelectorAll?.('a.row') || []) row.setAttribute('aria-current', row.dataset.chat === id ? 'page' : 'false');
  if (data.messages.some((m) => m.direction === 'in')) api('chat-read', { params: { chat: id }, body: {} }).catch(() => {});
}
function paintChat(fresh) {
  const c = S.chat;
  const pane = S.panes.chatPane;
  if (fresh || !S.chatParts) {
    const head = h('header.chat-head');
    const timeline = h('div.timeline', { role: 'log', 'aria-live': 'polite' });
    const above = h('div.above');
    S.chatParts = { head, timeline, above, foot: h('div.chat-foot', above, composer()) };
    fill(pane, head, timeline, S.chatParts.foot);
  }
  const { head, timeline, above } = S.chatParts;
  const stage = S.contact ? WORDS.stages[S.contact.stage] : null;
  fill(head,
    h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')),
    h('button.chat-name', { type: 'button', onclick: () => (S.contact ? contactSheet() : null), disabled: !S.contact },
      h('span.chat-title', c.title), h('span.chat-sub', [stage, c.kind === 'group' ? WORDS.group : null, (c.holder || c.assignee) ? WORDS.has(personName(c.holder || c.assignee)) : null].filter(Boolean).join(' · '))),
    c.kind === 'direct' ? h('button.btn.small', { type: 'button', onclick: assignSheet }, WORDS.assign) : null,
    hooked('chatHead', c),
    iconBtn('more', WORDS.more, chatMore));
  const nearEnd = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 120;
  fill(timeline, S.more ? h('button.btn.small.earlier-btn', { type: 'button', onclick: loadEarlier }, WORDS.loadEarlier) : null, timelineNodes());
  fill(above, hooked('chatAbove', c), cardNode(), windowNode());
  refreshComposer();
  if (fresh || nearEnd) timeline.scrollTop = timeline.scrollHeight;
}
function timelineNodes() {
  const out = [];
  const multi = S.chat.numbers.length > 1;
  let day = null;
  let earlier = false;
  for (const m of S.messages) {
    const d = dayWord(m.at);
    if (m.history && !earlier) {
      earlier = true;
      out.push(h('div.divider.earlier', WORDS.earlier));
    }
    if (d !== day) {
      day = d;
      out.push(h('div.divider', d));
    }
    out.push(messageNode(m, multi));
  }
  return out;
}
function messageNode(m, multi) {
  const by = m.direction === 'in' ? (S.chat.kind === 'group' ? m.sender : null) : m.author === 'person' && m.authorName && m.authorName !== S.me?.name ? m.authorName : m.author === 'rule' ? m.authorName || 'Rule' : null;
  const label = multi ? numberOf(m.number)?.label : null;
  return h(`div.msg.${m.direction}${m.history ? '.past' : ''}`, { dataset: { id: m.id } },
    by ? h('div.msg-by', by) : null,
    m.media ? mediaNode(m.media) : null,
    m.subject ? h('div.msg-by', m.subject) : null,
    m.body ? h('div.msg-text', richText(m.body)) : null,
    hooked('message', m),
    h('div.msg-meta', label ? h('span.tag', label) : null, h('span', clock(m.at)), m.direction === 'out' && m.status ? h(`span.msg-status.st-${m.status}`, WORDS.statuses[m.status]) : null));
}
function mediaNode(md) {
  const src = callUrl('media', { media: md.id });
  if (md.fetched && md.shown === 'inline') {
    if (md.type.startsWith('image/')) return h('img.msg-media', { src, alt: md.name || md.type, loading: 'lazy' });
    if (md.type.startsWith('video/')) return h('video.msg-media', { src, controls: true, preload: 'none' });
    if (md.type.startsWith('audio/')) return h('audio', { src, controls: true, preload: 'none' });
  }
  if (md.fetched) return h('a.file', { href: src, download: md.name || 'file', rel: 'noopener' }, icon('download', 18), h('span', md.name || WORDS.openFile), h('span.muted', sizeWord(md.size)));
  return h('button.file', { type: 'button', onclick: async () => {
    const { media } = await api('media-fetch', { params: { media: md.id }, body: {} });
    Object.assign(md, media);
    paintChat(false);
  } }, icon('download', 18), h('span', md.name || WORDS.loadFile), h('span.muted', sizeWord(md.size)));
}
async function loadEarlier() {
  const first = S.messages[0];
  if (!first) return;
  const { messages, more } = await api('chat-earlier', { params: { chat: S.chatId }, query: { before: first.at } });
  S.messages = [...messages, ...S.messages];
  S.more = more;
  const t = S.chatParts.timeline;
  const was = t.scrollHeight - t.scrollTop;
  paintChat(false);
  t.scrollTop = t.scrollHeight - was;
}
function cardNode() {
  const k = S.chat.card;
  if (!k || S.chat.kind === 'group' || S.editCard === k.id) return null;
  return h('div.card-tia', { role: 'region', 'aria-label': k.kind === 'pick' ? WORDS.picked : WORDS.draft },
    h('div.card-head', icon('sparkle', 16), h('span', k.kind === 'pick' ? WORDS.picked : WORDS.draft)),
    k.body ? h('div.card-text', k.body) : null,
    k.person ? h('div.card-note', WORDS.needsPerson) : null,
    h('div.card-acts',
      k.body ? h('button.btn.primary.small', { type: 'button', onclick: () => sendCard(k, null) }, WORDS.send) : null,
      k.body ? h('button.btn.small', { type: 'button', onclick: () => editCard(k) }, WORDS.edit) : null,
      h('button.btn.small.ghost', { type: 'button', onclick: async () => {
        await api('card-discard', { params: { card: k.id }, body: {} });
        S.chat.card = null;
        paintChat(false);
      } }, WORDS.discard)));
}
async function sendCard(k, text) {
  if (sendRefused(text ?? k.body) || await sendTaken({ text: text ?? k.body, card: k, edited: text !== null })) return;
  await api('card-send', { params: { card: k.id }, body: { key: newKey(), ...(text !== null ? { text } : {}) } });
  S.chat.card = null;
  S.editCard = null;
  await openChat(S.chatId);
}
function editCard(k) {
  S.editCard = k.id;
  S.composer.text.value = k.body;
  paintChat(false);
  S.composer.text.focus?.();
}
function windowNode() {
  const w = windowLine(S.chat.window);
  if (!w) return null;
  return h(`div.window-line${w.closed ? '.closed' : ''}`, h('span', w.text),
    w.template && isOwner() ? h('button.btn.small', { type: 'button', onclick: templateSheet }, WORDS.sendTemplate) : null);
}
function composer() {
  const text = h('textarea.field.compose-text', { rows: 1, placeholder: WORDS.reply, 'aria-label': WORDS.reply, oninput: grow, onkeydown: (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !coarse()) {
      e.preventDefault();
      form.requestSubmit?.();
    }
  } });
  const from = h('button.from', { type: 'button', onclick: switchFrom });
  const sendBtn = h('button.btn.primary.icon.send', { type: 'submit', 'aria-label': WORDS.send, title: WORDS.send }, icon('send'));
  const form = h('form.composer', { onsubmit: sendNow }, from, h('div.compose-row', hooked('composer'), text, sendBtn));
  S.composer = { form, text, from, sendBtn };
  return form;
}
function grow() {
  const t = S.composer.text;
  t.style.height = 'auto';
  t.style.height = `${Math.min(140, t.scrollHeight || 40)}px`;
  // A scroll bar only once the text is taller than the box may grow (a one-line box would show a scroll corner).
  t.style.overflowY = (t.scrollHeight || 0) > 140 ? 'auto' : 'hidden';
  if (!S.composerKey) S.composerKey = newKey();
}
function refreshComposer() {
  const c = S.composer;
  const w = windowLine(S.chat.window);
  const closed = !!(w && w.closed);
  c.text.disabled = closed;
  c.sendBtn.disabled = closed;
  const n = numberOf(S.fromNumber);
  fill(c.from, S.chat.numbers.length > 1 || n ? WORDS.from(n ? n.label : '') : '');
  c.from.hidden = !n;
  c.from.disabled = S.chat.numbers.length < 2;
}
function switchFrom() {
  const list = S.chat.numbers;
  if (list.length < 2) return;
  S.fromNumber = list[(list.indexOf(S.fromNumber) + 1) % list.length];
  refreshComposer();
}
async function sendNow() {
  const text = val(S.composer.text).trim();
  if (!text) return;
  const k = S.editCard ? S.chat.card : null;
  // A draft of Tia's being edited goes as its card, which empties the box itself.
  if (k && k.id === S.editCard) {
    await sendCard(k, text);
    if (S.editCard) return;
  } else {
    if (sendRefused(text) || await sendTaken({ text })) return;
    S.composerKey ||= newKey();
    await api('send', { params: { chat: S.chatId }, body: { key: S.composerKey, text, ...(S.fromNumber && S.fromNumber !== S.chat.number ? { number: S.fromNumber } : {}) } });
    await openChat(S.chatId);
  }
  S.composer.text.value = '';
  grow();
  S.composerKey = null;
}
function chatMore() {
  const c = S.chat;
  const items = [];
  if (c.kind === 'direct') {
    if (c.holder) items.push(menuItem(WORDS.handBack, async () => (await api('handback', { params: { chat: c.id }, body: {} }), openChat(c.id))));
    items.push(menuItem(WORDS.askDraft, async () => {
      const { card, resting } = await api('ask-draft', { params: { chat: c.id }, body: {} });
      if (resting) return toast(WORDS.resting);
      S.chat.card = card;
      paintChat(false);
    }));
  }
  items.push(menuItem(WORDS.makeTask, taskSheet));
  if (S.contact) {
    items.push(menuItem(WORDS.won, () => setStage('won')), menuItem(WORDS.lost, () => setStage('lost')));
  }
  if (c.kind === 'group') items.push(menuItem(WORDS.hideGroup, async () => (await api('hide', { params: { chat: c.id }, body: { hidden: true } }), go('#/'))));
  items.push(...hooked('chatMenu', c));
  sheet(c.title, h('div.menu', ...items));
}
async function setStage(stage) {
  const { contact } = await api('contact-edit', { params: { contact: S.contact.id }, body: { stage } });
  S.contact = contact;
  paintChat(false);
}
function taskSheet() {
  const title = h('input.field', { type: 'text', maxLength: 200, 'aria-label': WORDS.taskTitle, placeholder: WORDS.taskTitle, value: S.chat.title });
  sheet(WORDS.makeTask, h('form.stack', { onsubmit: async () => {
    if (!val(title).trim()) return;
    const last = [...S.messages].reverse().find((m) => m.direction === 'in');
    await api('task', { params: { chat: S.chatId }, body: { title: val(title).trim(), ...(last ? { message: last.id } : {}) } });
    closeSheet();
    toast(WORDS.taskMade);
  } }, title, h('button.btn.primary', { type: 'submit' }, WORDS.makeTask)));
}
async function assignSheet() {
  const c = S.chat;
  const pickOne = (person) => async () => {
    await api('assign', { params: { chat: c.id }, body: { person } });
    closeSheet();
    await openChat(c.id);
    await paintInbox();
  };
  let list = [];
  if (isOwner()) {
    S.people = (await api('people')).people;
    list = S.people.filter((p) => p.inDesk || p.role === 'owner');
    if (!list.some((p) => p.id === S.me.id)) list.unshift({ id: S.me.id, name: WORDS.me });
  } else list = [{ id: S.me.id, name: WORDS.me }];
  const current = c.assignee;
  sheet(WORDS.assign, h('div.menu', ...list.map((p) => h('button.menu-item', { type: 'button', 'aria-pressed': String(current === p.id), onclick: pickOne(p.id) }, p.id === S.me.id ? WORDS.me : p.name)),
    h('button.menu-item', { type: 'button', 'aria-pressed': String(!current), onclick: pickOne(null) }, WORDS.nobody)));
}
async function templateSheet() {
  const { templates } = await api('number-templates', { params: { number: S.chat.number } });
  const box = h('div.stack');
  const pickT = (t) => {
    const params = Array.from({ length: t.params }, (_, i) => h('input.field', { type: 'text', maxLength: 1024, 'aria-label': `{{${i + 1}}}`, placeholder: `{{${i + 1}}}` }));
    fill(box, h('p.sheet-text', t.text || t.name), h('p.muted', `${t.category} · ${WORDS.metaCharges}`), params,
      h('button.btn.primary', { type: 'button', onclick: async () => {
        await api('template-send', { params: { chat: S.chatId }, body: { key: newKey(), name: t.name, language: t.language, params: params.map((p) => val(p)) } });
        closeSheet();
        await openChat(S.chatId);
      } }, WORDS.send));
  };
  fill(box, templates.map((t) => h('button.menu-item', { type: 'button', onclick: () => pickT(t) }, h('span', t.name), h('span.muted', ` ${t.category}`))));
  sheet(WORDS.sendTemplate, box);
}

// ---------- the contact sheet ----------
export function contactSheet() {
  const k = S.contact;
  const note = h('textarea.field', { rows: 3, maxLength: 4000, 'aria-label': WORDS.note, value: k.note });
  const stageBox = h('div.seg-row', { role: 'group', 'aria-label': 'Stage' });
  const paintStages = () => fill(stageBox, Object.entries(WORDS.stages).map(([id, word]) => h('button.seg', { type: 'button', 'aria-pressed': String(S.contact.stage === id), onclick: async () => {
    await setStage(id);
    paintStages();
  } }, word)));
  paintStages();
  const who = k.holder || k.assignee;
  sheet(k.name || S.chat.title,
    h('ul.ids', k.identities.map((i) => h('li', h('span', i.phone ? `+${i.phone}` : i.name || ''), h('span.tag', i.numberLabel)))),
    stageBox,
    h('form.stack', { onsubmit: async () => {
      const { contact } = await api('contact-edit', { params: { contact: k.id }, body: { note: val(note) } });
      S.contact = contact;
      toast(WORDS.saved);
    } }, h('label.field-label', WORDS.note), note, h('button.btn.small', { type: 'submit' }, WORDS.saveNote)),
    who ? h('p.muted', WORDS.has(personName(who))) : null,
    h('button.menu-item', { type: 'button', onclick: mergeSheet }, WORDS.mergeWith),
    isOwner() ? h('a.menu-item', { href: callUrl('contact-export', { contact: k.id }), download: 'contact.json' }, WORDS.exportOne) : null,
    isOwner() ? h('button.menu-item.danger-text', { type: 'button', onclick: deleteContactSheet }, WORDS.deleteContact) : null);
}
async function mergeSheet() {
  const { rows } = await api('inbox', { query: { show: 'all', view: 'any' } });
  const others = rows.filter((r) => r.kind === 'direct' && r.contact && r.contact !== S.contact.id);
  sheet(WORDS.mergeWith, h('div.menu', others.map((r) => h('button.menu-item', { type: 'button', onclick: async () => {
    const { contact, undo } = await api('merge', { params: { contact: S.contact.id }, body: { with: r.contact } });
    S.contact = contact;
    closeSheet();
    toast(WORDS.merged, { label: WORDS.undo, run: async () => (await api('merge-undo', { params: { undo }, body: {} }), openChat(S.chatId), paintInbox()) });
    await openChat(S.chatId);
    await paintInbox();
  } }, h('span', r.name), h('span.tag', r.numberLabel)))));
}
function deleteContactSheet() {
  sheet(WORDS.deleteContact, h('p.sheet-text', WORDS.deleteContactSure),
    h('button.btn.danger', { type: 'button', onclick: async () => {
      await api('contact-delete', { params: { contact: S.contact.id }, body: { confirm: true } });
      closeSheet();
      go('#/');
    } }, WORDS.deleteSure));
}

// ---------- Sign-in ----------
// A sign-in link and the owner's ticket from Open Desk: /#signin=<token> (src/desk/routes.mjs).
const LINK = /^#signin=([A-Za-z0-9_-]{20,64})$/;
/** Sign-in: a link's token is in the #fragment (never sent to a server, never in a log); sent once, then forgotten. */
export function paintSignin(text = null, sub = null) {
  if (!S.root) return;
  S.root.dataset.screen = 'signin';
  fill(S.root, h('main.signin', h('div.signin-card', h('h1.signin-title', WORDS.app), h('p.signin-text', text || WORDS.signInOpen), sub ? h('p.muted', sub) : null)));
}
const deviceLabel = () => {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'a device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
  return `${br} on ${os}`;
};
export async function signInWith(token) {
  paintSignin(WORDS.signingIn);
  try {
    const { me } = await api('signin', { body: { token, label: deviceLabel() } });
    S.me = me;
    return true;
  } catch (e) {
    paintSignin(e.status === 0 ? WORDS.offline : e.message, WORDS.signInAsk);
    return false;
  }
}

// ---------- live changes ----------
let soon = null;
function changed(change) {
  hooked('change', change);
  clearTimeout(soon);
  soon = setTimeout(() => {
    const scr = S.root?.dataset.screen;
    if (scr === 'rules' && change.kind === 'rule') return mods.rules?.paintRules();
    if (scr === 'settings' && ['number', 'people', 'link'].includes(change.kind)) return mods.settings?.paintSettings();
    if (scr === 'inbox' || scr === 'chat') {
      paintInbox();
      if (S.chatId && (!change.id || change.id === S.chatId || change.kind !== 'chat')) openChat(S.chatId);
    }
  }, 250);
}
export function onLive(msg) {
  if (msg && msg.change) changed(msg.change);
  if (msg && msg.linking) {
    // Kept for a Link sheet that opens after it came.
    S.pendingLinking = msg.linking;
    mods.settings?.showLinking(msg.linking);
  }
}
function connectLive() {
  if (typeof WebSocket !== 'function' || typeof location === 'undefined') return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${CALLS.live[1]}`;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch {
    return;
  }
  S.live = ws;
  ws.onopen = () => (S.liveTries = 0);
  ws.onmessage = (e) => {
    try {
      onLive(JSON.parse(e.data));
    } catch {
      /* a frame that is not JSON is dropped */
    }
  };
  ws.onclose = () => {
    S.live = null;
    if (!S.me) return;
    S.liveTries += 1;
    setTimeout(connectLive, Math.min(30_000, 1000 * 2 ** Math.min(5, S.liveTries)));
  };
}

// ---------- start ----------
/** Start the pages in `root`. Called once by the page; the tests call it with their stand-in DOM. */
export async function boot(root) {
  S.root = root;
  try {
    S.show = ['mine', 'waiting', 'all'].includes(localStorage.getItem(STORE_KEY)) ? localStorage.getItem(STORE_KEY) : 'all';
  } catch {
    S.show = 'all';
  }
  const hash = typeof location !== 'undefined' ? location.hash : '';
  const m = LINK.exec(hash);
  if (m) {
    if (typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search);
    if (!(await signInWith(m[1]))) return;
  }
  try {
    const me = await api('me');
    S.me = me.me;
    S.numbers = me.numbers;
    S.channels = me.channels || [];
    S.pages = me.pages || [];
  } catch {
    if (!S.me) return paintSignin();
  }
  for (const p of S.pages.filter((x) => x.eager)) await loadModule(p.module).catch(() => toast(WORDS.failed));
  shell();
  if (typeof window !== 'undefined' && window.addEventListener) {
    // Another screen: a sheet of the one before (a contact, a link) does not stay open over it.
    window.addEventListener('hashchange', () => {
      closeSheet();
      route();
    });
    // The keyboard of a phone: the app is as tall as what is seen, so the composer stays above the keys.
    const vv = window.visualViewport;
    if (vv) vv.addEventListener('resize', () => document.documentElement.style.setProperty('--app-h', `${vv.height}px`));
  }
  connectLive();
  await route();
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
  const root = document.getElementById('desk');
  if (root) boot(root);
}
