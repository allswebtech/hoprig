// Inbox tools (src/desk/features/organise.mjs): done, snooze, star, pin, labels, views, many chats at once, saved
// replies, send later, Undo send and the keyboard. Loaded with the inbox: everything here is added through hooks.
import { addCalls, addHook, api, chatHash, closeSheet, fill, go, h, icon, iconBtn, isOwner, menuItem, openChat, paintInbox, S, sendRefused, sheet, toast, val, whenWords as when, WORDS } from '../desk.js';

export const TEXT = Object.freeze({
  title: 'Labels and saved replies',
  views: { unread: 'Unread', starred: 'Starred', snoozed: 'Snoozed', done: 'Done' },
  done: 'Done', reopen: 'Reopen', snooze: 'Snooze', star: 'Star', unstar: 'Remove star', pin: 'Pin to the top', unpin: 'Unpin',
  labels: 'Labels', noLabels: 'No labels yet. The owner makes them in the menu, under Labels and saved replies.', read: 'Mark read',
  select: 'Select chats', all: 'All of them', pick: 'Pick a chat first.', count: (n) => `${n} ${n === 1 ? 'chat' : 'chats'}`,
  tools: 'Saved replies and send later', replies: 'Saved replies', noReplies: 'No saved replies yet.', later: 'Send later', when: 'Date and time',
  inHours: 'In 3 hours', tomorrow: 'Tomorrow 09:00', monday: 'Monday 09:00', atTime: 'At this time',
  sending: 'Sending…', undoSend: 'Undo', notSent: 'Not sent.', cancelSend: 'Cancel', scheduled: (t) => `Scheduled: ${t}`, scheduledToast: (t) => `It goes ${t}.`,
  snoozedUntil: (t) => `Snoozed until ${t}`, marked: 'Done.', snoozed: 'Snoozed.',
  addLabel: 'Add label', labelName: 'Name of the label', addReply: 'Add saved reply', replyTitle: 'Short title', replyBody: 'Text',
  remove: 'Delete', keys: 'Keyboard shortcuts',
});

export const SHORTCUTS = Object.freeze([
  ['j / k', 'Next or previous chat'], ['e', 'Done or reopen'], ['s', 'Snooze'], ['*', 'Star'], ['p', 'Pin'], ['l', 'Labels'],
  ['r', 'Write a reply'], ['/', 'Search'], ['Esc', 'Back to the list'], ['?', 'This list'],
]);

let view = '';
let lists = null; // { labels, replies }
let loading = null;

function load() {
  loading ||= api('organise-lists').then((l) => (lists = l)).finally(() => (loading = null));
  return loading;
}

/** The ready times of Snooze and Send later: [words, ms]. Monday is left out when it is tomorrow. */
export function laterChoices(now = Date.now()) {
  const nine = (days) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };
  const toMonday = ((8 - new Date(now).getDay()) % 7) || 7;
  return [[TEXT.inHours, now + 3 * 3_600_000], [TEXT.tomorrow, nine(1)], ...(toMonday > 1 ? [[TEXT.monday, nine(toMonday)]] : [])];
}
function timeSheet(title, run) {
  const at = h('input.field', { type: 'datetime-local', 'aria-label': TEXT.when });
  sheet(title, h('div.menu', laterChoices().map(([word, ms]) => menuItem(word, () => run(ms)))),
    h('form.stack', { onsubmit: async () => {
      const ms = new Date(val(at)).getTime();
      if (!Number.isFinite(ms)) return toast(WORDS.errors['bad-time']);
      await run(ms);
      closeSheet();
    } }, h('label.field-label', TEXT.when), at, h('button.btn.primary', { type: 'submit' }, TEXT.atTime)));
}

// ---------- marks ----------
const marks = (x) => x?.extra?.organise || { starred: false, pinned: false, done: false, snoozedUntil: null, labels: [], scheduled: [] };
async function refresh() {
  await paintInbox();
  if (S.chatId && S.root.dataset.screen === 'chat') await openChat(S.chatId);
}
async function mark(chats, action, extra = {}) {
  await api('organise-mark', { body: { chats, action, ...extra } });
  await refresh();
}
/** Done and snooze say so, with Undo. */
async function putAway(chats, action, extra) {
  await mark(chats, action, extra);
  toast(action === 'done' ? TEXT.marked : TEXT.snoozed, { label: WORDS.undo, run: () => mark(chats, 'reopen').catch((e) => toast(e.message)) });
}
const isAway = (m) => m.done || !!m.snoozedUntil;
const toggleDone = () => (isAway(marks(S.chat)) ? mark([S.chat.id], 'reopen') : putAway([S.chat.id], 'done'));
const snoozeSheet = (chats) => timeSheet(TEXT.snooze, (until) => putAway(chats, 'snooze', { until }));
const toggle = (flag, on, off) => mark([S.chat.id], marks(S.chat)[flag] ? off : on);

async function labelSheet(chats, current = []) {
  await load();
  const has = new Set(current.map((l) => l.id));
  sheet(TEXT.labels, lists.labels.length ? lists.labels.map((l) => h('label.check', h('input', { type: 'checkbox', checked: has.has(l.id), onchange: async (e) => {
    await mark(chats, e.target.checked ? 'label' : 'unlabel', { label: l.id }).catch((err) => toast(err.message));
  } }), h('span', l.name))) : h('p.muted', TEXT.noLabels));
}

// ---------- many chats ----------
export function selectSheet() {
  const rows = [...S.rows, ...S.groups];
  const boxes = rows.map((r) => h('input', { type: 'checkbox', value: r.chat }));
  const picked = () => boxes.filter((b) => b.checked).map((b) => b.value);
  const act = (words, run) => h('button.btn.small', { type: 'button', onclick: () => {
    const chats = picked();
    if (!chats.length) return toast(TEXT.pick);
    return run(chats);
  } }, words);
  const plain = (action) => async (chats) => {
    await mark(chats, action);
    closeSheet();
    toast(`${TEXT.count(chats.length)}: ${TEXT.done.toLowerCase()}.`);
  };
  sheet(TEXT.select,
    h('div.sheet-acts',
      view === 'done' || view === 'snoozed' ? act(TEXT.reopen, plain('reopen')) : act(TEXT.done, async (chats) => (closeSheet(), putAway(chats, 'done'))),
      act(TEXT.snooze, (chats) => snoozeSheet(chats)), act(TEXT.read, plain('read')), act(TEXT.star, plain('star')), act(TEXT.pin, plain('pin')),
      act(TEXT.labels, (chats) => labelSheet(chats))),
    h('label.check', h('input', { type: 'checkbox', onchange: (e) => boxes.forEach((b) => (b.checked = !!e.target.checked)) }), h('strong', TEXT.all)),
    h('div.stack', rows.map((r, i) => h('label.check', boxes[i], h('span', r.name)))));
}

// ---------- the inbox ----------
function setView(next) {
  view = view === next ? '' : next;
  S.hits = null;
  return paintInbox();
}
const viewChip = (id, words) => h('button.chip.org-chip', { type: 'button', 'aria-pressed': String(view === id), onclick: () => setView(id) }, words);
function inboxTop() {
  if (!lists) load().then(() => paintInbox()).catch(() => {});
  const kinds = [...new Set(S.numbers.map((n) => n.kind))];
  const channelName = (k) => {
    const c = S.channels.find((x) => x.kind === k);
    // The name alone, with its tag only where two kinds share it (WhatsApp QR and API).
    if (!c) return k;
    return S.channels.filter((x) => kinds.includes(x.kind) && x.name === c.name).length > 1 ? `${c.name} ${c.tag}` : c.name;
  };
  // Select comes first: the row scrolls sideways once there are labels.
  return h('div.org-views', { role: 'group', 'aria-label': 'Views' },
    h('button.chip.org-chip', { type: 'button', onclick: selectSheet }, TEXT.select),
    Object.entries(TEXT.views).map(([id, words]) => viewChip(id, words)),
    (lists?.labels || []).map((l) => viewChip(`label-${l.id}`, l.name)),
    kinds.length > 1 ? kinds.map((k) => viewChip(`ch-${k}`, channelName(k))) : null);
}
function inboxRow(r) {
  const m = marks(r);
  return [
    m.pinned ? h('span.org-flag', { title: TEXT.pin }, '\u{1F4CC}') : null,
    m.starred ? h('span.org-flag.org-star', { title: TEXT.star }, '\u2605') : null,
    m.snoozedUntil ? h('span.tag', when(m.snoozedUntil)) : null,
    m.labels.slice(0, 2).map((l) => h('span.tag.org-label', l.name)),
    m.labels.length > 2 ? h('span.tag', `+${m.labels.length - 2}`) : null,
  ];
}

// ---------- a chat ----------
function chatHead(chat) {
  return h('button.btn.small.org-done', { type: 'button', onclick: toggleDone }, isAway(marks(chat)) ? TEXT.reopen : TEXT.done);
}
function chatMenu(chat) {
  const m = marks(chat);
  return [
    menuItem(TEXT.snooze, () => snoozeSheet([chat.id])),
    menuItem(m.starred ? TEXT.unstar : TEXT.star, () => toggle('starred', 'star', 'unstar')),
    menuItem(m.pinned ? TEXT.unpin : TEXT.pin, () => toggle('pinned', 'pin', 'unpin')),
    menuItem(TEXT.labels, () => labelSheet([chat.id], m.labels)),
    menuItem(TEXT.keys, keysSheet),
  ];
}
function chatAbove(chat) {
  const m = marks(chat);
  if (!m.starred && !m.snoozedUntil && !m.labels.length) return null;
  return h('div.org-marks',
    m.starred ? h('span.org-flag.org-star', { title: TEXT.star }, '\u2605') : null,
    m.snoozedUntil ? h('span.tag.warn-tag', TEXT.snoozedUntil(when(m.snoozedUntil))) : null,
    m.labels.map((l) => h('span.tag.org-label', l.name)));
}

// ---------- send later and Undo ----------
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

/** Take a queued message back; its words go into the composer of its chat again. */
export async function unsend(outbox, chat) {
  const { text } = await api('organise-unsend', { params: { outbox }, body: {} });
  if (S.chatId !== chat) {
    await openChat(chat);
    go(chatHash(chat));
  } else await openChat(chat);
  const box = S.composer?.text;
  if (box && text && !val(box).trim()) box.value = text;
  // In place of the "Sending…" note, whose Undo has nothing left to do.
  toast(TEXT.notSent);
}
let sending = false;
async function queue(at) {
  const chat = S.chatId;
  const box = S.composer.text;
  const text = val(box).trim();
  if (!text) return toast(WORDS.errors.empty);
  if (sendRefused(text) || sending) return null;
  sending = true;
  try {
    S.composerKey ||= newKey();
    const from = S.fromNumber && S.fromNumber !== S.chat.number ? { number: S.fromNumber } : {};
    const { outbox, at: goes } = await api('organise-later', { params: { chat }, body: { key: S.composerKey, text, ...(at ? { at } : {}), ...from } });
    box.value = '';
    S.composerKey = null;
    toast(at ? TEXT.scheduledToast(when(goes)) : TEXT.sending, { label: TEXT.undoSend, run: () => unsend(outbox, chat).catch((e) => toast(e.message)) });
    await openChat(chat);
  } finally {
    sending = false;
  }
  return null;
}
/** A draft of Tia's, sent with the same seconds of Undo: taken back, it is a draft again. */
async function sendDraft(card, edited) {
  const chat = S.chatId;
  const { outbox } = await api('card-send', { params: { card: card.id }, body: { key: newKey(), hold: true, ...(edited === null ? {} : { text: edited }) } });
  S.chat.card = null;
  if (S.editCard) S.composer.text.value = '';
  S.editCard = null;
  toast(TEXT.sending, { label: TEXT.undoSend, run: () => unsend(outbox, chat).catch((e) => toast(e.message)) });
  await openChat(chat);
}
/** The page's Send: the message, or Tia's draft, waits a few seconds, with Undo. */
export async function takeSend({ text, card = null, edited = false }) {
  if (card) await sendDraft(card, edited ? text : null);
  else await queue(null);
  return true;
}
function message(m) {
  if (m.status !== 'queued') return null;
  const s = marks(S.chat).scheduled?.find((x) => x.id === m.id);
  if (!s) return null;
  const soon = s.at - Date.now() < 60_000;
  const chat = S.chatId;
  return h('div.org-later',
    soon ? null : h('span', TEXT.scheduled(when(s.at))),
    s.mine ? h('button.btn.small', { type: 'button', onclick: () => unsend(s.id, chat) }, soon ? TEXT.undoSend : TEXT.cancelSend) : null);
}

function insert(body) {
  const box = S.composer.text;
  box.value = val(box) ? `${val(box).replace(/\s+$/, '')}\n${body}` : body;
  box.dispatchEvent?.(new Event('input'));
  box.focus?.();
}
async function toolsSheet() {
  if (S.composer.text.disabled) return toast(WORDS.errors['replies-only']);
  await load();
  sheet(TEXT.tools,
    h('button.btn', { type: 'button', onclick: () => {
      if (!val(S.composer.text).trim()) return toast(WORDS.errors.empty);
      return timeSheet(TEXT.later, (at) => queue(at));
    } }, TEXT.later),
    h('h3.field-label', TEXT.replies),
    lists.replies.length ? h('div.menu', lists.replies.map((r) => h('button.menu-item.org-reply', { type: 'button', onclick: () => {
      closeSheet();
      insert(r.body);
    } }, h('strong', r.title), h('span.muted', r.body)))) : h('p.muted', TEXT.noReplies));
  return null;
}
const composer = () => iconBtn('list', TEXT.tools, toolsSheet, 'org-tools');

// ---------- the keyboard (a computer) ----------
export function keysSheet() {
  sheet(TEXT.keys, h('ul.ids', SHORTCUTS.map(([key, words]) => h('li', h('span.tag', key), h('span', words)))));
}
function step(by) {
  const list = [...S.rows, ...S.groups];
  if (!list.length) return;
  const i = list.findIndex((r) => r.chat === S.chatId);
  const next = list[i < 0 ? 0 : Math.min(list.length - 1, Math.max(0, i + by))];
  go(chatHash(next.chat));
}
export function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !S.me) return;
  const t = e.target;
  if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
  const screen = S.root?.dataset.screen;
  // A sheet has the keys to itself.
  if ((screen !== 'inbox' && screen !== 'chat') || S.root.querySelector?.('.sheet-back')) return;
  const open = screen === 'chat' && S.chat;
  const run = {
    j: () => step(1), k: () => step(-1), '?': keysSheet,
    '/': () => S.inbox?.field.focus?.(),
    ...(open ? {
      e: toggleDone, s: () => snoozeSheet([S.chat.id]), '*': () => toggle('starred', 'star', 'unstar'), p: () => toggle('pinned', 'pin', 'unpin'),
      l: () => labelSheet([S.chat.id], marks(S.chat).labels), r: () => S.composer?.text.focus?.(), Escape: () => go('#/'),
    } : {}),
  }[e.key];
  if (!run) return;
  e.preventDefault();
  Promise.resolve(run()).catch((err) => toast(err.message));
}

// ---------- the page: the two lists ----------
function editSheet(title, route, fields, row) {
  const inputs = fields.map(([key, label, max, area]) => [key, label, h(area ? 'textarea.field' : 'input.field', { ...(area ? { rows: 5 } : { type: 'text' }), maxLength: max, 'aria-label': label, value: row?.[key] || '' })]);
  sheet(title, h('form.stack', { onsubmit: async () => {
    await api(route, { body: { ...(row ? { id: row.id } : {}), ...Object.fromEntries(inputs.map(([key, , el]) => [key, val(el)])) } });
    closeSheet();
    await repaint();
  } }, inputs.map(([, label, el]) => [h('label.field-label', label), el]), h('button.btn.primary', { type: 'submit' }, WORDS.save)));
}
const labelForm = (row) => editSheet(TEXT.addLabel, 'organise-label-save', [['name', TEXT.labelName, 40]], row);
const replyForm = (row) => editSheet(TEXT.addReply, 'organise-reply-save', [['title', TEXT.replyTitle, 60], ['body', TEXT.replyBody, 4000, true]], row);

function listRow(name, line, edit, route, params) {
  if (!isOwner()) return h('div.rule-row', h('div.rule-main', h('span.row-name', name), line ? h('span.row-line', line) : null));
  return h('div.rule-row',
    h('button.rule-main', { type: 'button', onclick: edit }, h('span.row-name', name), line ? h('span.row-line', line) : null),
    h('button.btn.small.ghost', { type: 'button', 'aria-label': `${TEXT.remove}: ${name}`, onclick: async () => {
      await api(route, { params, body: {} });
      await repaint();
    } }, TEXT.remove));
}
const section = (title, add, words, rows, empty) => [
  h('div.org-head', h('h2.field-label', title), isOwner() ? h('button.btn.primary.small', { type: 'button', onclick: add }, words) : null),
  rows.length ? h('div.card-rows', rows) : h('p.muted', empty),
];
export async function paint(pane) {
  await load();
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', TEXT.title)),
    h('div.page-body',
      section(TEXT.labels, () => labelForm(null), TEXT.addLabel,
        lists.labels.map((l) => listRow(l.name, null, () => labelForm(l), 'organise-label-delete', { label: l.id })), TEXT.noLabels),
      section(TEXT.replies, () => replyForm(null), TEXT.addReply,
        lists.replies.map((r) => listRow(r.title, r.body, () => replyForm(r), 'organise-reply-delete', { reply: r.id })), TEXT.noReplies)));
}
const onPage = () => typeof location !== 'undefined' && location.hash === '#/organise';
async function repaint() {
  await load();
  if (onPage()) await paint(S.panes.pagePane);
}
/** A change with no chat named may be of the two lists. */
function change(c) {
  if (c.kind !== 'inbox' || c.id || !lists) return;
  load().then(() => (onPage() ? paint(S.panes.pagePane) : null)).catch(() => {});
}

export function setup() {
  addCalls({
    'organise-lists': ['GET', '/api/organise'], 'organise-mark': ['POST', '/api/organise/mark'],
    'organise-label-save': ['POST', '/api/organise/labels'], 'organise-label-delete': ['POST', '/api/organise/labels/:label/delete'],
    'organise-reply-save': ['POST', '/api/organise/replies'], 'organise-reply-delete': ['POST', '/api/organise/replies/:reply/delete'],
    'organise-later': ['POST', '/api/organise/chats/:chat/send'], 'organise-unsend': ['POST', '/api/organise/outbox/:outbox/undo'],
  }, {
    'already-sent': 'It was sent already.', 'bad-time': 'Pick a time after now, within a year.', 'window-later': 'The reply window closes before that time.',
    'label-taken': 'A label with this name is there already.', 'too-many': 'There are too many. Delete one first.',
  });
  addHook('inboxTop', inboxTop);
  addHook('inboxQuery', () => (view ? { view } : null));
  addHook('inboxRow', inboxRow);
  addHook('chatHead', chatHead);
  addHook('chatMenu', chatMenu);
  addHook('chatAbove', chatAbove);
  addHook('composer', composer);
  addHook('message', message);
  addHook('change', change);
  addHook('takeSend', takeSend);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', onKey, true);
  }
}
