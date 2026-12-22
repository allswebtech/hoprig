// Desk's pages: the WhatsApp inbox of Hoprig's Desk add-on. One module on purpose: Desk serves its
// pages from its own origin with a strict CSP and three page routes only (/, /desk.js, /desk.css in
// src/desk/routes.list.mjs), so nothing of the dashboard's page modules can be loaded here. The helpers below follow
// web/lib.js: text only (never innerHTML), nothing-children skipped, every route named in CALLS.
//
// Screens: Inbox (Mine, Waiting, All, Groups in a fold, search over all history), Chat, the contact sheet, Rules and
// Settings (the owner's), Sign-in. Phone first: one pane at a time below 900 px, the list and the chat side by side
// above. A customer's text is drawn as text; a link in it opens on a tap with noopener; media come from Desk's own
// address. The live socket (/live) says what changed; the page asks for it again.

// ---------- words (the page's words in one place; the tests read them) ----------
export const WORDS = Object.freeze({
  app: 'Desk',
  mine: 'Mine', waiting: 'Waiting', all: 'All', groups: 'Groups',
  search: 'Search all chats',
  emptyMine: 'No chat is given to you.',
  emptyWaiting: 'Nothing waits for an answer.',
  emptyAll: 'No chats yet.',
  emptyAllOwner: 'No chats yet. Link a WhatsApp number in Settings.',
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
  onTemporary: 'For a check only: this number uses Desk\u2019s temporary address. Meta\u2019s messages stop when that address changes, at the next start. Real use needs the Custom public link: Hoprig, Add-ons, Public link. Once it is set, paste this number\u2019s new callback address into Meta again.',
  customGone: 'Desk has no Custom public link now, so Meta\u2019s messages for this number stop until it is back: Hoprig, Add-ons, Public link.',
  freeLine: (n) => `${n} sent this month. 1,000 free a month, then Meta charges.`,
  metaCharges: 'Meta charges for this.',
  newToken: 'Paste a new token', newTokenHint: 'Make a new access token in your Meta app and paste it here. This number, its chats and its callback stay.',
  unlink: 'Unlink', unlinkSure: 'WhatsApp logs this link out and its keys are deleted. Its chats stay.',
  seenBy: { owner: 'Only you see it', team: 'Your team sees it' },
  sendLink: 'Send a sign-in link', linkSent: 'Sent to his Telegram.', copyLink: 'Copy this link and give it to him. It works once, for 10 minutes.',
  devices: 'Signed-in devices', endDevice: 'Sign out', addToDesk: 'Add to Desk', remove: 'Remove',
  tiaDrafts: 'Tia drafts by herself', routing: 'Who gets a new chat',
  routings: { 'in-turn': 'Everyone in turn, among those available', 'per-number': 'One person per number', none: 'Nobody: chats wait in Waiting' },
  deleteData: "Delete Desk's data", deleteDataSure: (c) => `Every chat, contact and file of Desk on this computer is deleted. Type ${c ? `"${c}"` : 'the name of this computer'} to confirm.`,
  save: 'Save', cancel: 'Cancel', close: 'Close', signOut: 'Sign out', available: 'Available for new chats',
  signInOpen: 'Open the link you were sent.',
  signInAsk: 'Ask the owner for a new link.',
  signingIn: 'Signing in…',
  offline: 'Cannot reach Desk. Check the connection.',
  failed: 'That did not work. Try again.',
  today: 'Today', yesterday: 'Yesterday',
  sending: 'Sending', statuses: { queued: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent' },
  loadFile: 'Load file', openFile: 'Open file',
  // Desk's refusals come as a code (src/desk/routes.mjs DeskError); the page says each in its own words.
  errors: {
    'replies-only': 'Replies only: he must write first.', 'window-closed': 'The reply window is closed: send a template.',
    'window-open': 'The reply window is open: write a reply instead.', 'link-used-or-old': 'This link was used or is too old.',
    'signed-out': 'You are signed out. Open the link you were sent.', 'owner-only': 'Only the owner can do this.', 'not-found': 'This is no longer here.',
    'card-stale': 'A new message came in since this draft. Read it first.', 'card-used': 'This draft was already sent or discarded.',
    group: 'Not in a group.', 'needs-custom-link': 'The WhatsApp API needs the Custom public link: set it up in Hoprig under Add-ons, Public link.',
    'not-linked': 'This number is not linked. Link WhatsApp again in Settings.', linked: 'This number is linked already.',
    'other-phone': 'This number links again only with its own phone. Type its own number, or link the other phone as a new number.', undone: 'That was undone already.', 'too-big': 'The file is too big (at most 25 MB).',
    wait: 'Too many tries. Wait a minute, then try again.', dashboard: 'Hoprig did not answer. Is its dashboard running?', 'not-ready': 'Desk is starting. Try again in a moment.',
    'computer-name': 'That is not the name of this computer.', confirm: 'Confirm it first.', empty: 'Write something first.', 'nothing-to-send': 'Nothing to send.',
    'same-contact': 'That is the same contact.', label: 'Give the number a short name.', params: 'Fill in every part of the template.',
    'not-shared': 'This person does not see this number. Share it with your team first.',
    'other-site': 'Open Desk from its own address.', token: 'Meta did not take this token. Make a new one in your Meta app.',
    'rule-changed': 'The rule changed since you read it. Read it again.', 'not-approved': 'Approve the rule first.',
  },
  days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
});

// ---------- the routes the pages call (each the same as in src/desk/routes.list.mjs; a test holds them equal) ----------
export const CALLS = Object.freeze({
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
});

/** The address of a call: its path with the parts filled in (each encoded), and the query. */
export function callUrl(name, params = {}, query = null) {
  const c = CALLS[name];
  if (!c) throw new Error(`not a route of Desk: ${name}`);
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
function icon(name, size = 20) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: String(size), height: String(size), fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v);
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
const iconBtn = (name, label, onclick, cls = '') => h(`button.btn.icon${cls ? `.${cls}` : ''}`, { type: 'button', 'aria-label': label, title: label, onclick }, icon(name));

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
  return w.open ? null : { text: WORDS.repliesOnly, closed: true };
}
/** A control's text: '' when nothing was typed. */
const val = (el) => String(el?.value ?? '');
const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();
const sizeWord = (n) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
const wide = () => typeof matchMedia === 'function' && matchMedia('(min-width: 900px)').matches;
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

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
const S = {
  root: null, me: null, numbers: [], people: null,
  show: 'all', q: '', rows: [], groups: [], groupsOpen: false, hits: null,
  chatId: null, chat: null, contact: null, messages: [], more: false, composerKey: null, editCard: null, fromNumber: null,
  linking: null, live: null, liveTries: 0, timer: null,
};
const STORE_KEY = 'desk.show';
const isOwner = () => S.me && S.me.role === 'owner';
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
const menuItem = (label, onclick, cls = '') => h(`button.menu-item${cls ? `.${cls}` : ''}`, { type: 'button', onclick: async () => {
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
function topBar(title, ...right) {
  return h('header.top', h('h1.top-title', title), h('div.top-right', ...right));
}
function menuButton() {
  return iconBtn('list', WORDS.more, () => {
    const items = [];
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
const go = (hash) => {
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
  if (r.screen === 'rules') return paintRules();
  if (r.screen === 'settings') return paintSettings();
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
    api('inbox', { query: { show: S.show } }),
    S.show === 'all' ? api('inbox', { query: { show: 'groups' } }) : Promise.resolve({ rows: [] }),
  ]);
  S.rows = all.rows.filter((r) => !r.hidden && (S.show !== 'all' || r.kind === 'direct'));
  S.groups = groups.rows.filter((r) => !r.hidden && r.kind === 'group');
}
export async function paintInbox() {
  const pane = S.panes.listPane;
  if (!pane.dataset.built) {
    const field = h('input.field.search-field', { type: 'search', placeholder: WORDS.search, 'aria-label': WORDS.search, value: S.q, oninput: (e) => searchSoon(e.target.value) });
    const chips = h('div.chips', { role: 'tablist', 'aria-label': WORDS.app });
    const list = h('div.rows');
    S.inbox = { field, chips, list };
    fill(pane, topBar(WORDS.app, menuButton()), h('div.find', h('span.find-icon', icon('search', 18)), field), chips, list);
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
  if (S.hits) return paintHits();
  await loadInbox().catch((e) => toast(e.message));
  const multi = S.numbers.length > 1;
  const empty = S.show === 'mine' ? WORDS.emptyMine : S.show === 'waiting' ? WORDS.emptyWaiting : isOwner() && !S.numbers.length ? WORDS.emptyAllOwner : WORDS.emptyAll;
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
      h('span.row-top', h('span.row-name', names.get(x.chat) || ''), h('span.row-time', timeWord(x.at))), h('span.row-sub', h('span.row-line', x.line)))))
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
    iconBtn('more', WORDS.more, chatMore));
  const nearEnd = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 120;
  fill(timeline, S.more ? h('button.btn.small.earlier-btn', { type: 'button', onclick: loadEarlier }, WORDS.loadEarlier) : null, timelineNodes());
  fill(above, cardNode(), windowNode());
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
    m.body ? h('div.msg-text', richText(m.body)) : null,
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
  const form = h('form.composer', { onsubmit: sendNow }, from, h('div.compose-row', text, sendBtn));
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
  if (k && k.id === S.editCard) await sendCard(k, text);
  else {
    S.composerKey ||= newKey();
    await api('send', { params: { chat: S.chatId }, body: { key: S.composerKey, text, ...(S.fromNumber && S.fromNumber !== S.chat.number ? { number: S.fromNumber } : {}) } });
    await openChat(S.chatId);
  }
  S.composer.text.value = '';
  S.composerKey = null;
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
  const { rows } = await api('inbox', { query: { show: 'all' } });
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

// ---------- Rules (the owner's) ----------
const ruleSummary = (r) => [WORDS.whenKinds[r.when.kind] + (r.when.kind === 'words' && r.when.words.length ? `: ${r.when.words.join(', ')}` : ''), WORDS.toWhom[r.toWhom]].join(' · ');
export async function paintRules() {
  const pane = S.panes.pagePane;
  delete S.panes.listPane.dataset.built;
  const { rules, proposals } = await api('rules');
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', WORDS.rules),
      h('div.top-right', h('button.btn.primary.small', { type: 'button', onclick: () => ruleSheet(null) }, WORDS.addRule))),
    h('div.page-body',
      proposals.map((k) => h('div.card-tia.proposal', h('div.card-head', icon('sparkle', 16), h('span', k.body || '')),
        h('div.card-acts', h('button.btn.small.primary', { type: 'button', onclick: async () => (await api('proposal-accept', { params: { card: k.id }, body: {} }), paintRules()) }, WORDS.accept),
          h('button.btn.small.ghost', { type: 'button', onclick: async () => (await api('proposal-dismiss', { params: { card: k.id }, body: {} }), paintRules()) }, WORDS.dismiss)))),
      rules.length ? h('div.rows.card-rows', rules.map(ruleRow)) : h('p.empty', WORDS.noRules)));
}
function ruleRow(r) {
  const approved = r.state === 'approved';
  return h('div.rule-row',
    h('button.rule-main', { type: 'button', onclick: () => ruleSheet(r) }, h('span.row-name', r.name || WORDS.rules), h('span.row-line', ruleSummary(r)),
      approved ? null : h('span.tag.warn-tag', WORDS.ruleDraft)),
    approved ? h('label.switch', { title: r.on ? WORDS.ruleOn : WORDS.ruleOff },
      h('input', { type: 'checkbox', role: 'switch', checked: r.on, 'aria-label': `${r.name}: ${r.on ? WORDS.ruleOn : WORDS.ruleOff}`, onchange: async (e) => {
        await api('rule-switch', { params: { rule: r.id }, body: { on: !!e.target.checked } });
        await paintRules();
      } }), h('span.knob')) : null);
}
async function ruleSheet(r) {
  if (!S.people) S.people = (await api('people').catch(() => ({ people: [] }))).people;
  const v = r || { name: '', when: { kind: 'words', words: [] }, toWhom: 'new', numbers: S.numbers.map((n) => n.id), text: '', assign: null, stage: null };
  const name = h('input.field', { type: 'text', maxLength: 200, value: v.name, 'aria-label': 'Name' });
  const kind = h('select.field', { 'aria-label': 'When', onchange: () => (words.hidden = val(kind) !== 'words') }, Object.entries(WORDS.whenKinds).map(([k, w]) => h('option', { value: k, selected: v.when.kind === k }, w)));
  const words = h('input.field', { type: 'text', value: v.when.words.join(', '), placeholder: 'price, rate, kitne ka', 'aria-label': 'Words', hidden: v.when.kind !== 'words' });
  const toWhom = h('select.field', { 'aria-label': 'To whom' }, Object.entries(WORDS.toWhom).map(([k, w]) => h('option', { value: k, selected: v.toWhom === k }, w)));
  const nums = S.numbers.map((n) => h('input', { type: 'checkbox', value: n.id, checked: v.numbers.includes(n.id) }));
  const text = h('textarea.field', { rows: 4, maxLength: 4000, value: v.text || '', 'aria-label': 'Then send' });
  const assign = h('select.field', { 'aria-label': WORDS.assign }, h('option', { value: '' }, WORDS.nobody), (S.people || []).filter((p) => p.inDesk).map((p) => h('option', { value: p.id, selected: v.assign === p.id }, p.name)));
  const stage = h('select.field', { 'aria-label': 'Stage' }, h('option', { value: '' }, '—'), Object.entries(WORDS.stages).map(([k, w]) => h('option', { value: k, selected: v.stage === k }, w)));
  const body = () => ({
    name: val(name).trim(), when: { kind: val(kind), words: val(kind) === 'words' ? val(words).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50) : [] },
    toWhom: val(toWhom), numbers: nums.filter((x) => x.checked).map((x) => x.value), text: val(text) || null, ...(val(assign) ? { assign: val(assign) } : {}), ...(val(stage) ? { stage: val(stage) } : {}),
  });
  const row = (label, ...kids) => h('label.field-row', h('span.field-label', label), ...kids);
  sheet(r ? r.name || WORDS.rules : WORDS.addRule,
    h('form.stack', { onsubmit: async () => {
      if (!val(name).trim()) return toast('Give the rule a name.');
      await api(r ? 'rule-edit' : 'rule-add', { ...(r ? { params: { rule: r.id } } : {}), body: body() });
      closeSheet();
      await paintRules();
    } },
    row('Name', name), row('When', kind, words), row('To whom', toWhom),
    S.numbers.length > 1 ? h('fieldset.field-row', h('legend.field-label', WORDS.numbers), S.numbers.map((n, i) => h('label.check', nums[i], h('span', n.label)))) : null,
    row('Then send this exact text', text), row(WORDS.assign, assign), row('Stage', stage),
    r && r.when.kind === 'pick' ? h('div.field-row', h('span.field-label', 'Tia picks'), h('select.field', { 'aria-label': 'Tia picks', disabled: r.picksUnchanged < 10 && r.mode !== 'auto', onchange: async (e) => {
      await api('rule-mode', { params: { rule: r.id }, body: { mode: e.target.value } });
    } }, Object.entries(WORDS.pickMode).map(([k, w]) => h('option', { value: k, selected: r.mode === k }, w))), r.picksUnchanged < 10 ? h('p.muted', WORDS.pickModeLater) : null) : null,
    h('div.sheet-acts',
      h('button.btn', { type: 'submit' }, WORDS.save),
      r && r.state === 'draft' ? h('button.btn.primary', { type: 'button', onclick: async () => {
        await api('rule-approve', { params: { rule: r.id }, body: { version: r.version, hash: r.textHash || '' } });
        closeSheet();
        await paintRules();
      } }, WORDS.approve) : null,
      r ? h('button.btn.ghost.danger-text', { type: 'button', onclick: async () => (await api('rule-delete', { params: { rule: r.id }, body: {} }), closeSheet(), paintRules()) }, 'Delete') : null)));
}

// ---------- Settings (the owner's) ----------
export async function paintSettings() {
  const pane = S.panes.pagePane;
  delete S.panes.listPane.dataset.built;
  const [{ numbers }, { settings }, { people }] = await Promise.all([api('numbers'), api('settings'), api('people')]);
  S.numbers = numbers;
  S.people = people;
  const fold = (title, open, ...kids) => h('details.fold.panel', { open }, h('summary.fold-head', title), h('div.fold-body', ...kids));
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', WORDS.settings)),
    h('div.page-body',
      fold(WORDS.numbers, true, numbers.map((n) => numberRow(n, settings)),
        h('div.acts', h('button.btn.primary', { type: 'button', onclick: linkSheet }, WORDS.linkWhatsApp),
          h('details.fold.inner', h('summary.fold-head.small', WORDS.more), h('button.menu-item', { type: 'button', onclick: apiSheet }, WORDS.connectApi)))),
      fold(WORDS.people, false, people.filter((p) => p.role !== 'owner').map(personRow)),
      fold(WORDS.business, false, businessForm(settings)),
      fold(WORDS.hours, false, hoursForm(settings)),
      fold(WORDS.more, false, moreForm(settings))));
}
const STATE_WORDS = { new: 'Not linked yet', linking: 'Linking', open: 'Linked', retrying: 'Connecting again', ended: 'Ended', relink: 'Link WhatsApp again', token: 'Needs a new token' };
function numberRow(n, settings) {
  return h('div.num-row',
    h('div.num-head', h('span.row-name', n.label), h('span.tag', n.kind === 'qr' ? 'QR' : 'API'), h(`span.st.st-${n.state === 'open' ? 'ok' : ['ended', 'relink', 'token'].includes(n.state) ? 'bad' : 'wait'}`, STATE_WORDS[n.state])),
    n.phone ? h('div.muted', `+${n.phone}`) : null,
    n.kind === 'api' && n.sentThisMonth != null ? h('div.muted', WORDS.freeLine(n.sentThisMonth)) : null,
    n.kind === 'api' && n.tokenEnds ? h('div.muted', `Token ends ${dayWord(n.tokenEnds)}`) : null,
    n.kind === 'api' && n.temporary ? h('p.sheet-text.warn-box', WORDS.onTemporary) : null,
    n.kind === 'api' && n.customGone ? h('p.sheet-text.warn-box', WORDS.customGone) : null,
    h('div.num-acts',
      h('select.field.small-field', { 'aria-label': `${n.label}: who sees it`, onchange: async (e) => (await api('number-edit', { params: { number: n.id }, body: { seenBy: e.target.value } }), toast(WORDS.saved)) },
        Object.entries(WORDS.seenBy).map(([k, w]) => h('option', { value: k, selected: n.seenBy === k }, w))),
      settings.routing === 'per-number' ? h('select.field.small-field', { 'aria-label': `${n.label}: ${WORDS.routing}`, onchange: async (e) => (await api('number-edit', { params: { number: n.id }, body: { routeTo: e.target.value || null } }), toast(WORDS.saved)) },
        h('option', { value: '' }, WORDS.nobody), (S.people || []).filter((p) => p.inDesk).map((p) => h('option', { value: p.id, selected: n.routeTo === p.id }, p.name))) : null,
      n.kind === 'api' && n.state === 'token' ? h('button.btn.small', { type: 'button', onclick: () => tokenSheet(n) }, WORDS.newToken) : null,
      n.kind === 'api' ? h('button.btn.small', { type: 'button', onclick: async () => {
        const hook = await api('number-hook', { params: { number: n.id } });
        sheet(n.label, hookBox(hook.callback, hook.verifyToken));
      } }, 'Callback address') : null,
      n.state === 'relink' || n.state === 'new' ? h('button.btn.small', { type: 'button', onclick: () => linkSheet(n) }, WORDS.linkWhatsApp) : null,
      h('button.btn.small.ghost.danger-text', { type: 'button', onclick: () => sheet(`${WORDS.unlink} ${n.label}`, h('p.sheet-text', WORDS.unlinkSure), h('button.btn.danger', { type: 'button', onclick: async () => {
        await api('number-unlink', { params: { number: n.id }, body: {} });
        closeSheet();
        await paintSettings();
      } }, WORDS.unlink)) }, WORDS.unlink)));
}
/** Needs a new token: a new access token for the same API number, so Meta's callback and the chats stay. */
function tokenSheet(n) {
  const token = h('input.field', { name: 'token', type: 'password', autocomplete: 'off', 'aria-label': 'Access token' });
  const form = h('form.stack', { onsubmit: async () => {
    await api('number-token', { params: { number: n.id }, body: { token: val(token).trim() } });
    closeSheet();
    toast(WORDS.saved);
    await paintSettings();
  } }, h('p.sheet-text', WORDS.newTokenHint), h('label.field-row', h('span.field-label', 'Access token'), token),
  h('button.btn.primary', { type: 'submit' }, WORDS.newToken));
  sheet(`${WORDS.newToken}: ${n.label}`, form);
}
function hookBox(callback, verify) {
  const copy = (v) => h('button.btn.small', { type: 'button', onclick: () => navigator.clipboard?.writeText(v).then(() => toast('Copied.')) }, 'Copy');
  return h('div.stack', h('p.sheet-text', WORDS.apiPaste),
    h('label.field-row', h('span.field-label', 'Callback URL'), h('div.copy-row', h('input.field', { type: 'text', readOnly: true, value: callback }), copy(callback))),
    h('label.field-row', h('span.field-label', 'Verify token'), h('div.copy-row', h('input.field', { type: 'text', readOnly: true, value: verify }), copy(verify))));
}

/** Link WhatsApp: the card that says what the QR way means, then the code on a phone or the QR on a wide screen. */
export function linkSheet(existing = null) {
  const byCode = { on: coarse() };
  const label = h('input.field', { type: 'text', maxLength: 60, value: existing?.label || 'WhatsApp', 'aria-label': 'Name of this number' });
  const phone = h('input.field', { type: 'tel', inputMode: 'numeric', autocomplete: 'tel', placeholder: '91 98765 43210', value: existing?.phone || '', 'aria-label': 'Phone number with the country code' });
  const box = h('div.stack');
  const paint = () => fill(box,
    h('p.sheet-text.warn-box', WORDS.qrCard),
    existing?.phone ? h('p.sheet-text', WORDS.relinkOwn(existing.phone)) : null,
    h('label.field-row', h('span.field-label', 'Name of this number'), label),
    byCode.on ? h('label.field-row', h('span.field-label', 'Phone number with the country code'), phone) : null,
    h('button.btn.primary', { type: 'button', onclick: start }, byCode.on ? 'Get the code' : 'Show the QR'),
    h('button.linkish', { type: 'button', onclick: () => ((byCode.on = !byCode.on), paint()) }, byCode.on ? WORDS.byQr : WORDS.byPhone));
  async function start() {
    const digits = val(phone).replace(/\D/g, '');
    if (byCode.on && !/^[1-9][0-9]{5,14}$/.test(digits)) return toast('Type the number with its country code, digits only.');
    // Link again: the same number (its phone comes back to it); a new one would be refused as the phone of another.
    const { number } = await api('number-link', { body: { label: val(label).trim() || 'WhatsApp', ...(byCode.on ? { phone: digits } : {}), ...(existing?.id ? { number: existing.id } : {}) } });
    S.linking = { number, box, state: 'connecting', phone: existing?.phone || null };
    fill(box, h('p.muted', 'Connecting…'));
    if (S.pendingLinking && S.pendingLinking.number === number) showLinking(S.pendingLinking);
  }
  paint();
  sheet(WORDS.linkWhatsApp, box);
}
/** A Linking record from the live socket: the QR to scan, the code to type, or the end. */
export function showLinking(l) {
  S.pendingLinking = l;
  if (!S.linking || S.linking.number !== l.number) return;
  const box = S.linking.box;
  if (l.state === 'qr' && l.qr) {
    const canvas = h('canvas.qr', { role: 'img', 'aria-label': 'QR code to scan with WhatsApp' });
    drawQr(canvas, l.qr);
    fill(box, h('p.sheet-text', WORDS.qrHint), canvas);
  } else if (l.state === 'code' && l.code) {
    fill(box, h('p.sheet-text', WORDS.codeHint), h('div.pair-code', { 'aria-label': `Code ${l.code.split('').join(' ')}` }, l.code.length === 8 ? `${l.code.slice(0, 4)}-${l.code.slice(4)}` : l.code));
  } else if (l.state === 'open') {
    fill(box, h('p.sheet-text.ok-text', WORDS.linked), h('button.btn.primary', { type: 'button', onclick: () => (closeSheet(), paintSettings()) }, WORDS.close));
    S.linking = null;
  } else if (l.state === 'ended') {
    fill(box, h('p.sheet-text', S.linking.phone ? WORDS.relinkEnded(S.linking.phone) : WORDS.linkEnded));
    S.linking = null;
  } else fill(box, h('p.muted', l.state === 'retrying' ? 'Connecting again…' : 'Connecting…'));
}
function apiSheet() {
  const f = (name, label, type = 'text') => h('label.field-row', h('span.field-label', label), h('input.field', { name, type, autocomplete: 'off', 'aria-label': label }));
  const box = h('div.stack');
  const form = h('form.stack', { onsubmit: async () => {
    const v = (n) => val(form.querySelector(`input[name=${n}]`)).trim();
    const out = await api('number-api', { body: { label: v('label') || 'WhatsApp API', phoneNumberId: v('phoneNumberId'), token: v('token'), appSecret: v('appSecret') } });
    fill(box, out.number.temporary ? h('p.sheet-text.warn-box', WORDS.onTemporary) : null, hookBox(out.callback, out.verifyToken));
  } }, f('label', 'Name of this number'), f('phoneNumberId', 'Phone number ID'), f('token', 'Access token', 'password'), f('appSecret', 'App secret', 'password'),
  h('button.btn.primary', { type: 'submit' }, WORDS.connectApi));
  fill(box, h('ul.ways', WORDS.ways.map((w) => h('li', w))), form);
  sheet(WORDS.connectApi, box);
}
function personRow(p) {
  return h('div.num-row',
    h('div.num-head', h('span.row-name', p.name), p.inDesk ? h('span.tag', 'In Desk') : null, h('span.muted', p.linked ? 'Telegram linked' : 'Telegram not linked')),
    h('div.num-acts',
      p.inDesk
        ? [h('button.btn.small', { type: 'button', onclick: async () => {
          const out = await api('person-link', { params: { person: p.id }, body: {} });
          if (out.sent) toast(WORDS.linkSent);
          else sheet(WORDS.sendLink, h('p.sheet-text', WORDS.copyLink), h('input.field', { type: 'text', readOnly: true, value: out.link || '' }));
        } }, WORDS.sendLink),
        h('button.btn.small', { type: 'button', onclick: () => devicesSheet(p) }, `${WORDS.devices} (${p.devices})`),
        h('button.btn.small.ghost', { type: 'button', onclick: async () => (await api('person-remove', { params: { person: p.id }, body: {} }), paintSettings()) }, WORDS.remove)]
        : h('button.btn.small', { type: 'button', onclick: async () => (await api('person-add', { params: { person: p.id }, body: {} }), paintSettings()) }, WORDS.addToDesk)));
}
async function devicesSheet(p) {
  const { devices } = await api('devices', { params: { person: p.id } });
  sheet(`${WORDS.devices}: ${p.name}`, devices.length ? h('div.menu', devices.map((d) => h('div.num-row', h('div.num-head', h('span.row-name', d.label || 'Device'), h('span.muted', timeWord(d.lastUsed))),
    h('button.btn.small', { type: 'button', onclick: async () => (await api('device-end', { params: { device: d.id }, body: {} }), closeSheet(), paintSettings()) }, WORDS.endDevice)))) : h('p.muted', 'No device is signed in.'));
}
const saveSettings = (settings, patch) => api('settings-save', { body: { ...settings, ...patch } }).then(({ settings: s }) => (Object.assign(settings, s), toast(WORDS.saved)));
function businessForm(settings) {
  const t = h('textarea.field', { rows: 5, maxLength: 8000, value: settings.business, 'aria-label': WORDS.business, placeholder: 'Hours, address, prices you want said' });
  return h('form.stack', { onsubmit: () => saveSettings(settings, { business: t.value }) }, h('p.muted', 'Tia may use this text in her drafts.'), t, h('button.btn', { type: 'submit' }, WORDS.save));
}
// This browser's time zone ("Asia/Kolkata"): the default of Opening hours, not a time shown.
const browserZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
function hoursForm(settings) {
  const zone = h('input.field', { type: 'text', maxLength: 64, value: settings.hours.zone || browserZone(), 'aria-label': 'Time zone' });
  const rows = WORDS.days.map((name, day) => {
    const d = settings.hours.days.find((x) => x.day === day);
    return { day, name, from: h('input.field', { type: 'time', value: d?.from || '', 'aria-label': `${name} from` }), to: h('input.field', { type: 'time', value: d?.to || '', 'aria-label': `${name} to` }) };
  });
  return h('form.stack', { onsubmit: () => saveSettings(settings, { hours: { zone: val(zone).trim(), days: rows.filter((r) => val(r.from) && val(r.to)).map((r) => ({ day: r.day, from: val(r.from), to: val(r.to) })) } }) },
    h('label.field-row', h('span.field-label', 'Time zone'), zone),
    rows.map((r) => h('div.day-row', h('span.day-name', r.name), r.from, h('span.muted', 'to'), r.to)),
    h('p.muted', 'A day left empty is closed.'), h('button.btn', { type: 'submit' }, WORDS.save));
}
function moreForm(settings) {
  const confirm = h('input.field', { type: 'text', 'aria-label': 'Name of this computer' });
  return h('div.stack',
    h('label.toggle', h('input', { type: 'checkbox', checked: settings.tiaDrafts, onchange: (e) => saveSettings(settings, { tiaDrafts: !!e.target.checked }) }), h('span', WORDS.tiaDrafts)),
    h('label.field-row', h('span.field-label', WORDS.routing), h('select.field', { onchange: (e) => saveSettings(settings, { routing: e.target.value }).then(() => paintSettings()) },
      Object.entries(WORDS.routings).map(([k, w]) => h('option', { value: k, selected: settings.routing === k }, w)))),
    h('a.menu-item', { href: callUrl('export'), download: 'desk-export.json' }, WORDS.exportAll),
    h('details.fold.inner', h('summary.fold-head.small.danger-text', WORDS.deleteData),
      h('p.sheet-text', WORDS.deleteDataSure(null)), confirm,
      h('button.btn.danger', { type: 'button', onclick: async () => {
        await api('data-delete', { body: { computer: val(confirm).trim() } });
        toast('Deleted.');
        go('#/');
      } }, WORDS.deleteData)));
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
  clearTimeout(soon);
  soon = setTimeout(() => {
    const scr = S.root?.dataset.screen;
    if (scr === 'rules' && change.kind === 'rule') return paintRules();
    if (scr === 'settings' && ['number', 'people', 'link'].includes(change.kind)) return paintSettings();
    if (scr === 'inbox' || scr === 'chat') {
      paintInbox();
      if (S.chatId && (!change.id || change.id === S.chatId || change.kind !== 'chat')) openChat(S.chatId);
    }
  }, 250);
}
export function onLive(msg) {
  if (msg && msg.change) changed(msg.change);
  if (msg && msg.linking) showLinking(msg.linking);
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
  } catch {
    if (!S.me) return paintSignin();
  }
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

// ---------- QR (a QR code drawn from Desk's QR string; byte mode, level L, the mask chosen as qrcode-terminal chooses) ----------
const RS_L = [[1, 26, 19], [1, 44, 34], [1, 70, 55], [1, 100, 80], [1, 134, 108], [2, 86, 68], [2, 98, 78], [2, 121, 97], [2, 146, 116], [2, 86, 68, 2, 87, 69], [4, 101, 81], [2, 116, 92, 2, 117, 93], [4, 133, 107], [3, 145, 115, 1, 146, 116], [5, 109, 87, 1, 110, 88], [5, 122, 98, 1, 123, 99], [1, 135, 107, 5, 136, 108], [5, 150, 120, 1, 151, 121], [3, 141, 113, 4, 142, 114], [3, 135, 107, 5, 136, 108], [4, 144, 116, 4, 145, 117], [2, 139, 111, 7, 140, 112], [4, 151, 121, 5, 152, 122], [6, 147, 117, 4, 148, 118], [8, 132, 106, 4, 133, 107], [10, 142, 114, 2, 143, 115], [8, 152, 122, 4, 153, 123], [3, 147, 117, 10, 148, 118], [7, 146, 116, 7, 147, 117], [5, 145, 115, 10, 146, 116], [13, 145, 115, 3, 146, 116], [17, 145, 115], [17, 145, 115, 1, 146, 116], [13, 145, 115, 6, 146, 116], [12, 151, 121, 7, 152, 122], [6, 151, 121, 14, 152, 122], [17, 152, 122, 4, 153, 123], [4, 152, 122, 18, 153, 123], [20, 147, 117, 4, 148, 118], [19, 148, 118, 6, 149, 119]];
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) {
  EXP[i] = x;
  LOG[x] = i;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const blocksOf = (t) => {
  const r = RS_L[t - 1];
  const out = [];
  for (let i = 0; i < r.length; i += 3) for (let j = 0; j < r[i]; j++) out.push({ total: r[i + 1], data: r[i + 2] });
  return out;
};
function ecc(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gen[j] && EXP[LOG[gen[j]] + i];
    }
    gen = next;
  }
  const rem = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const c = rem[i];
    if (c) for (let j = 0; j < gen.length; j++) rem[i + j] ^= gen[j] && EXP[LOG[gen[j]] + LOG[c]];
  }
  return rem.slice(data.length);
}
const bch = (data, g, bits) => {
  let d = data << bits;
  const len = (x) => (x ? 32 - Math.clz32(x) : 0);
  while (len(d) - len(g) >= 0) d ^= g << (len(d) - len(g));
  return (data << bits) | d;
};
const MASKS = [(i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0, (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0, (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0];
const alignAt = (t) => {
  if (t === 1) return [];
  const n = Math.floor(t / 7) + 2;
  const step = t === 32 ? 26 : Math.ceil((t * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let p = t * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
};
/** The QR code of `text` (byte mode, level L): rows of true (dark) and false. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let t = 1;
  for (; t <= 40; t++) {
    const cap = blocksOf(t).reduce((a, b) => a + b.data, 0) * 8;
    if (4 + (t < 10 ? 8 : 16) + bytes.length * 8 <= cap) break;
  }
  if (t > 40) throw new Error('too long for a QR code');
  const blocks = blocksOf(t);
  const cap = blocks.reduce((a, b) => a + b.data, 0) * 8;
  const bits = [];
  const put = (v, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, t < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  if (bits.length + 4 <= cap) put(0, 4);
  while (bits.length % 8) bits.push(0);
  for (let pad = 0; bits.length < cap; pad ^= 1) put(pad ? 0x11 : 0xec, 8);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  let off = 0;
  const dc = blocks.map((b) => words.slice(off, (off += b.data)));
  const ec = blocks.map((b, i) => ecc(dc[i], b.total - b.data));
  const data = [];
  for (let i = 0; i < Math.max(...dc.map((d) => d.length)); i++) for (const d of dc) if (i < d.length) data.push(d[i]);
  for (let i = 0; i < Math.max(...ec.map((d) => d.length)); i++) for (const d of ec) if (i < d.length) data.push(d[i]);
  const size = t * 4 + 17;
  const build = (test, mask) => {
    const m = Array.from({ length: size }, () => new Array(size).fill(null));
    const probe = (row, col) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        if (row + r < 0 || row + r >= size || col + c < 0 || col + c >= size) continue;
        m[row + r][col + c] = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6)) || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      }
    };
    probe(0, 0);
    probe(size - 7, 0);
    probe(0, size - 7);
    const pos = alignAt(t);
    for (const r of pos) for (const c of pos) {
      if (m[r][c] !== null) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) m[r + y][c + x] = Math.abs(y) === 2 || Math.abs(x) === 2 || (y === 0 && x === 0);
    }
    for (let i = 8; i < size - 8; i++) {
      if (m[i][6] === null) m[i][6] = i % 2 === 0;
      if (m[6][i] === null) m[6][i] = i % 2 === 0;
    }
    const info = bch((1 << 3) | mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const on = !test && ((info >> i) & 1) === 1;
      if (i < 6) m[i][8] = on;
      else if (i < 8) m[i + 1][8] = on;
      else m[size - 15 + i][8] = on;
      if (i < 8) m[8][size - i - 1] = on;
      else if (i < 9) m[8][15 - i] = on;
      else m[8][14 - i] = on;
    }
    m[size - 8][8] = !test;
    if (t >= 7) {
      const tb = bch(t, 0x1f25, 12);
      for (let i = 0; i < 18; i++) {
        const on = !test && ((tb >> i) & 1) === 1;
        m[Math.floor(i / 3)][(i % 3) + size - 11] = on;
        m[(i % 3) + size - 11][Math.floor(i / 3)] = on;
      }
    }
    let row = size - 1;
    let inc = -1;
    let bit = 7;
    let byte = 0;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (;;) {
        for (let c = 0; c < 2; c++) {
          if (m[row][col - c] !== null) continue;
          let dark = byte < data.length && ((data[byte] >>> bit) & 1) === 1;
          if (MASKS[mask](row, col - c)) dark = !dark;
          m[row][col - c] = dark;
          if (--bit === -1) {
            byte++;
            bit = 7;
          }
        }
        row += inc;
        if (row < 0 || row >= size) {
          row -= inc;
          inc = -inc;
          break;
        }
      }
    }
    return m;
  };
  let best = 0;
  let low = Infinity;
  for (let k = 0; k < 8; k++) {
    const p = lost(build(true, k));
    if (p < low) {
      low = p;
      best = k;
    }
  }
  return build(false, best);
}
// The penalty of a mask, the way qrcode-terminal (and the encoder it vendors) counts it, so both draw the same code.
function lost(m) {
  const n = m.length;
  let p = 0;
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    let same = 0;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      if ((y || x) && r + y >= 0 && r + y < n && c + x >= 0 && c + x < n && m[r + y][c + x] === m[r][c]) same++;
    }
    if (same > 5) p += 3 + same - 5;
    if (m[r][c]) dark++;
    if (r < n - 1 && c < n - 1) {
      const k = m[r][c] + m[r + 1][c] + m[r][c + 1] + m[r + 1][c + 1];
      if (k === 0 || k === 4) p += 3;
    }
    if (c < n - 6 && m[r][c] && !m[r][c + 1] && m[r][c + 2] && m[r][c + 3] && m[r][c + 4] && !m[r][c + 5] && m[r][c + 6]) p += 40;
    if (r < n - 6 && m[r][c] && !m[r + 1][c] && m[r + 2][c] && m[r + 3][c] && m[r + 4][c] && !m[r + 5][c] && m[r + 6][c]) p += 40;
  }
  return p + (Math.abs((100 * dark) / n / n - 50) / 5) * 10;
}
function drawQr(canvas, text) {
  const m = qrMatrix(text);
  const scale = 6;
  const quiet = 4;
  const px = (m.length + quiet * 2) * scale;
  canvas.width = px;
  canvas.height = px;
  const g = canvas.getContext?.('2d');
  if (!g) return;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#000000';
  m.forEach((row, r) => row.forEach((on, c) => on && g.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale)));
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
  const root = document.getElementById('desk');
  if (root) boot(root);
}
