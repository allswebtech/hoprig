// Desk's pages (web/desk/desk.js) in the page tests' stand-in DOM, driven by the fake transport
// into a real store and answered by the stand-in of the routes (src/demo/desk.mjs), which checks every body the page
// sends and every answer against src/desk/routes.list.mjs. The six screens: Inbox, Chat, the contact
// sheet, Rules, Settings, Sign-in.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';
import { fakeTransport } from './fakes/transport.mjs';
import { SYSTEM, openStore } from '../../src/desk/store.mjs';
import { deskStandIn, seedDemo, serveStandIn } from '../../src/demo/desk.mjs';

delete globalThis.WebSocket; // the live socket is driven by hand here (onLive), never a connection
const BASE = Date.UTC(2026, 11, 21, 9, 0, 0);
const NOW = BASE + 3600_000;
let media = { wide: true, coarse: false };
globalThis.matchMedia = (q) => ({ matches: q.includes('min-width') ? media.wide : q.includes('coarse') ? media.coarse : false });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/', pathname: '/', search: '', protocol: 'http:', host: '127.0.0.1' };
globalThis.history = { replaceState: (a, b, to) => (location.hash = String(to).includes('#') ? String(to).slice(String(to).indexOf('#')) : '') };

const store = openStore(':memory:');
const sent = [];
const transports = new Map();
const people = [{ id: 'ravi', name: 'Ravi', linked: true }, { id: 'neha', name: 'Neha', linked: false }];
let desk;
const bodies = [];
desk = deskStandIn({
  store, people, now: () => NOW,
  features: [], // the core's screens; the feature pages have their own tests and demo.test.mjs
  send: async (number, chat, message) => (sent.push({ number, chat, message }), transports.get(number).send(chat, message)),
  onLink: async (number) => {
    const t = fakeTransport({ number, kind: 'qr' });
    transports.set(number, t);
    await t.start(async (ev) => {
      const r = store.ingest(ev);
      if (ev.type === 'link') desk.live.linking({ number, state: ev.state, qr: ev.qr ?? null, code: ev.code ?? null });
      if (ev.type === 'linked') desk.live.linking({ number, state: r.state === 'open' ? 'open' : 'ended' }); // as Inbox's server does
      return r;
    });
  },
});
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  if (body) bodies.push({ url, body });
  const out = await desk.handle(init.method || 'GET', url, body);
  return { status: out.status, ok: out.status < 300, json: async () => out.body ?? {} };
};

const D = await import('../../web/desk/desk.js');
const { linkSheet, paintSettings } = await import('../../web/desk/m/settings.js');
const { WORDS } = D;
// Only the linking records: a change would repaint later, in the middle of the next test.
desk.live.listen((m) => m.linking && D.onLive(m));

// ---- the made-up numbers and chats, through the fake transport ----
const shop = store.addNumber({ kind: 'qr', label: 'Shop' });
const sales = store.addNumber({ kind: 'api', label: 'Sales' });
const qr = fakeTransport({ number: shop, kind: 'qr', linked: true, clock: (() => { let t = BASE; return () => (t += 1000); })() });
const api = fakeTransport({ number: sales, kind: 'api', linked: true, clock: (() => { let t = BASE; return () => (t += 1000); })() });
transports.set(shop, qr).set(sales, api);
await qr.start((ev) => store.ingest(ev));
await api.start((ev) => store.ingest(ev));
await qr.history(3);
await qr.inbound({ text: 'Price list bhej do please', person: 1 });
await qr.inbound({ text: 'see https://example.test/menu.', person: 2 });
await qr.inbound({ group: true, text: 'hello all', person: 3 });
await qr.inbound({ text: 'old question', person: 4, at: BASE - 30 * 3600_000 });
await api.inbound({ text: 'need a quote', person: 6, at: BASE - 30 * 3600_000 });
const sys = store.view(SYSTEM);
const chatOf = (name) => sys.get('SELECT chat.id FROM chat JOIN contact ON contact.id = chat.contact_id WHERE contact.name = ? AND chat.number_id IN (SELECT id FROM seen)', name).id;
const groupChat = sys.get("SELECT id FROM chat WHERE kind = 'group' AND number_id IN (SELECT id FROM seen)").id;

// ---- helpers over the stand-in DOM ----
const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    for (const c of n.children) all(c, out);
  }
  return out;
};
const words = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const find = (root, text, tags = ['button', 'a']) => all(root).find((e) => tags.includes(e.tag) && words(e).includes(text) && !e.disabled);
async function press(root, text, tags) {
  const el = find(root, text, tags);
  assert.ok(el, `a control "${text}" in: ${words(root).slice(0, 400)}`);
  return el.listeners.click({ target: el, preventDefault() {} });
}
const submit = (form) => form.listeners.submit({ target: form, preventDefault() {} });
const pane = (cls) => all(root).find((e) => e.className.split(' ').includes(cls));
const settle = () => new Promise((r) => setTimeout(r, 30));
async function open(hash) {
  D.closeSheet();
  location.hash = hash;
  await D.route();
}
const root = new FakeElement('div');
// The page's own listeners on the window (hashchange: a screen change by the address, as a browser sends it).
const onWindow = {};
globalThis.window.addEventListener = (k, fn) => (onWindow[k] = fn);
await D.boot(root);

test('Inbox: the chips, a row per contact with his last line and unread, groups only in their own fold', async () => {
  await open('#/');
  const w = words(root);
  for (const x of [WORDS.mine, WORDS.waiting, WORDS.all, 'Test Person 1', 'Price list bhej do please', `${WORDS.groups} (1)`, 'Test Group 1']) assert.ok(w.includes(x), `${x} in: ${w}`);
  assert.ok(w.includes('Shop') && w.includes('Sales'), 'two numbers: each row says its number');
  const rows = all(root).filter((e) => e.tag === 'a' && /\brow\b/.test(e.className));
  const group = rows.find((r) => words(r).includes('Test Group 1'));
  assert.ok(all(group).some((e) => words(e) === WORDS.group), 'the group mark');
  const dm = rows.find((r) => words(r).includes('Test Person 1'));
  assert.equal(dm.attrs.href, `#chat=${chatOf('Test Person 1')}`, 'a chat link as Inbox\'s own links (src/desk/routes.mjs)');
  assert.ok(all(dm).some((e) => /\bcount\b/.test(e.className) && words(e) === '1'), 'unread: his live message; history never counts');
  await press(root, WORDS.waiting);
  const waiting = words(root);
  assert.ok(waiting.includes('Test Person 1'));
  assert.ok(!waiting.includes('Test Group 1'), 'a group never counts in Waiting');
  await press(root, WORDS.mine);
  assert.ok(words(root).includes(WORDS.emptyMine));
  await press(root, WORDS.all);
});

test('Search goes over the whole history, and a hit opens its chat', async () => {
  await D.runSearch('earlier message 2');
  const hit = all(root).find((e) => e.tag === 'a' && /\bhit\b/.test(e.className));
  assert.ok(hit, words(root));
  assert.ok(words(hit).includes('earlier message 2'));
  assert.match(hit.attrs.href, /^#chat=h_/);
  await D.runSearch('');
  assert.ok(words(root).includes('Price list bhej do please'), 'an empty search shows the inbox again');
});

test('Chat: one timeline with the Earlier line above the history; a reply goes out with an outbox key and shows as sent', async () => {
  await open(`#chat=${chatOf('Test Person 1')}`);
  assert.equal(root.dataset.screen, 'chat');
  const w = words(pane('chat-pane'));
  assert.ok(w.includes(WORDS.earlier), w);
  assert.ok(w.indexOf(WORDS.earlier) < w.indexOf('earlier message 1') && w.indexOf('earlier message 1') < w.indexOf('Price list bhej do please'), 'history first, under its line');
  assert.ok(w.includes(WORDS.from('Shop')), 'the composer says which number it sends from');
  const text = all(root).find((e) => e.tag === 'textarea');
  text.value = 'Bhej rahe hain, 2 minute';
  const before = sent.length;
  await submit(all(root).find((e) => e.tag === 'form' && /\bcomposer\b/.test(e.className)));
  assert.equal(sent.length, before + 1, 'the transport sent it');
  assert.equal(sent.at(-1).message.body, 'Bhej rahe hain, 2 minute');
  assert.match(sent.at(-1).message.key, /^[A-Za-z0-9-]{8,100}$/, 'an outbox key that makes a retry safe');
  assert.ok(words(root).includes('Bhej rahe hain, 2 minute') && words(root).includes(WORDS.statuses.sent));
  assert.equal(text.value, '', 'the composer is empty again');
});

test('a link in a customer text is a tap that opens with noopener, never a live link of the page', async () => {
  await open(`#chat=${chatOf('Test Person 2')}`);
  const link = all(root).find((e) => /\bmsg-link\b/.test(e.className));
  assert.ok(link);
  assert.equal(link.tag, 'button');
  assert.equal(words(link), 'https://example.test/menu', 'the full stop is not part of it');
  let opened = null;
  globalThis.window.open = (...a) => (opened = a);
  link.listeners.click({});
  assert.deepEqual(opened, ['https://example.test/menu', '_blank', 'noopener,noreferrer']);
});

test('Tia: Ask Tia for a draft shows her card with Send, Edit and Discard; Send is a person\'s press (card-send)', async () => {
  await open(`#chat=${chatOf('Test Person 1')}`);
  const moreBtn = all(root).find((e) => e.tag === 'button' && e.attrs['aria-label'] === WORDS.more && root.dataset.screen === 'chat' && /\bicon\b/.test(e.className) && e.parentNode && /\bchat-head\b/.test(e.parentNode.className));
  await moreBtn.listeners.click({});
  await press(root, WORDS.askDraft);
  const w = words(root);
  for (const x of [WORDS.draft, WORDS.send, WORDS.edit, WORDS.discard, 'Thank you for writing.']) assert.ok(w.includes(x), `${x} in: ${w}`);
  const card = all(root).find((e) => /\bcard-tia\b/.test(e.className));
  const before = sent.length;
  await press(card, WORDS.send);
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).message.body, 'Thank you for writing. We will send the details shortly.', 'the text of the card, as it was shown');
  assert.ok(bodies.some((b) => /\/api\/cards\/k_[^/]+\/send$/.test(b.url)), 'sent through card-send');
  assert.ok(!all(root).some((e) => /\bcard-tia\b/.test(e.className)), 'the card went');
});

test('a group: each sender named, no Assign and no draft; its More hides it', async () => {
  await open(`#chat=${groupChat}`);
  const w = words(root);
  assert.ok(w.includes('Test Person 3') && w.includes('hello all'), w);
  const head = all(root).find((e) => e.tag === 'header' && /\bchat-head\b/.test(e.className));
  assert.ok(!words(head).includes(WORDS.assign), 'no Assign in a group');
  await all(head).find((e) => e.attrs['aria-label'] === WORDS.more).listeners.click({});
  const menu = words(root);
  assert.ok(menu.includes(WORDS.hideGroup) && !menu.includes(WORDS.askDraft), menu);
  D.closeSheet();
});

test('the window line: an API chat past 24 h says Closed and the owner gets Send a template; QR past 24 h is replies only', async () => {
  await open(`#chat=${chatOf('Test Person 6')}`);
  let w = words(root);
  assert.ok(w.includes(WORDS.windowClosed) && w.includes(WORDS.sendTemplate), w);
  assert.ok(all(root).find((e) => e.tag === 'textarea').disabled, 'no free text outside the window');
  await press(root, WORDS.sendTemplate);
  w = words(root);
  assert.ok(w.includes('order_update') && w.includes('festive_offer'), w);
  await press(root, 'order_update');
  assert.ok(words(root).includes(WORDS.metaCharges));
  const param = all(root).find((e) => e.tag === 'input' && e.attrs.placeholder === '{{1}}');
  param.value = 'A-17';
  const sheetSend = all(root).filter((e) => e.tag === 'button' && words(e) === WORDS.send).at(-1);
  await sheetSend.listeners.click({});
  const tpl = bodies.filter((b) => /\/template$/.test(b.url)).at(-1);
  assert.match(tpl.url, /\/template$/);
  assert.deepEqual({ ...tpl.body, key: 'k' }, { key: 'k', name: 'order_update', language: 'en', params: ['A-17'] });
  await open(`#chat=${chatOf('Test Person 4')}`);
  w = words(root);
  assert.ok(w.includes(WORDS.repliesOnly) && !w.includes(WORDS.sendTemplate), w);
  assert.ok(all(root).find((e) => e.tag === 'textarea').disabled);
  assert.equal(D.windowLine({ kind: 'api', open: true, closesAt: 1000 + 3 * 3600_000 }, 1000).text, 'Reply window closes in 3 h');
  assert.equal(D.windowLine({ kind: 'qr', open: true, closesAt: 9e12 }, 1000), null, 'an open QR chat says nothing');
});

test('the contact sheet: from the name; stage, note, Merge with, and for the owner Export and Delete', async () => {
  await open(`#chat=${chatOf('Test Person 1')}`);
  await all(root).find((e) => /\bchat-name\b/.test(e.className)).listeners.click({});
  let w = words(root);
  for (const x of ['+919990000001', 'Shop', 'New', 'Talking', 'Won', 'Lost', WORDS.saveNote, WORDS.mergeWith, WORDS.exportOne, WORDS.deleteContact]) assert.ok(w.includes(x), `${x} in: ${w}`);
  await press(root, 'Talking');
  assert.equal(bodies.at(-1).body.stage, 'talking');
  const note = all(root).find((e) => e.tag === 'textarea' && e.attrs['aria-label'] === WORDS.note);
  note.value = 'Wants 2 kg every Friday';
  await submit(all(root).find((e) => e.tag === 'form' && all(e).includes(note)));
  assert.equal(bodies.at(-1).body.note, 'Wants 2 kg every Friday');
  const exp = find(root, WORDS.exportOne, ['a']);
  assert.match(exp.attrs.href, /^\/api\/contacts\/c_[^/]+\/export$/);
  await press(root, WORDS.mergeWith);
  w = words(pane('sheet'));
  assert.ok(w.includes('Test Person 2') && !w.includes('Test Group 1'), 'a merge picks another contact, never a group');
  D.closeSheet();
});
test('join: a sheet does not stay open over the next screen when the address changes (the real look found it)', async () => {
  await open(`#chat=${chatOf('Test Person 1')}`);
  await all(root).find((e) => /\bchat-name\b/.test(e.className)).listeners.click({});
  assert.ok(words(root).includes(WORDS.mergeWith), 'the contact sheet is open');
  location.hash = '#/rules';
  assert.equal(typeof onWindow.hashchange, 'function', 'the page listens for a change of the address');
  await onWindow.hashchange({});
  await settle();
  assert.equal(root.dataset.screen, 'rules');
  assert.ok(!words(root).includes(WORDS.mergeWith), 'the sheet went with its screen');
  assert.ok(!all(root).some((e) => /\bsheet-back\b/.test(e.className)), 'no sheet left in the page');
});


test('Rules: a draft says it waits for Approve; Approve sends the version and the text hash; then it has a switch', async () => {
  const r = await desk.handle('POST', '/api/rules', { name: 'Price list', when: { kind: 'words', words: ['price', 'rate'] }, toWhom: 'new', numbers: [shop], text: 'Here is our price list.' });
  assert.equal(r.status, 200);
  await open('#/rules');
  assert.equal(root.dataset.screen, 'rules');
  let w = words(root);
  assert.ok(w.includes('Price list') && w.includes(WORDS.ruleDraft) && w.includes(WORDS.addRule), w);
  assert.ok(!all(root).some((e) => e.attrs.role === 'switch'), 'a draft has no switch');
  await press(root, 'Price list', ['button']);
  await press(pane('sheet'), WORDS.approve); // the row itself says "waits for your Approve"
  const b = bodies.filter((x) => /\/approve$/.test(x.url)).at(-1);
  assert.ok(b, 'an approve was sent');
  assert.equal(b.body.version, 1);
  assert.equal(b.body.hash, r.body.rule.textHash);
  w = words(root);
  assert.ok(!w.includes(WORDS.ruleDraft), w);
  assert.ok(all(root).some((e) => e.attrs.role === 'switch'), 'approved: on and off by the switch');
});

test('Settings: numbers with their state; Link WhatsApp says what the QR way means first, then the QR (wide) or the code (phone)', async () => {
  await open('#/settings');
  let w = words(root);
  for (const x of [WORDS.numbers, 'Shop', 'Sales', 'Linked', WORDS.people, WORDS.business, WORDS.hours, WORDS.linkWhatsApp, WORDS.freeLine(12)]) assert.ok(w.includes(x), `${x} in: ${w}`);
  media = { wide: true, coarse: false };
  await press(root, WORDS.linkWhatsApp);
  w = words(root);
  assert.ok(w.includes(WORDS.qrCard) && w.includes(WORDS.byPhone), w);
  await press(root, 'Show the QR');
  await settle();
  const canvas = all(root).find((e) => e.tag === 'canvas');
  assert.ok(canvas, `after Show the QR: ${words(pane('sheet') || root)}`);
  assert.equal(canvas.attrs['aria-label'], 'QR code to scan with WhatsApp');
  assert.ok(words(root).includes(WORDS.qrHint));
  const linkedNo = [...transports.keys()].at(-1);
  await transports.get(linkedNo).scan({ externalId: '90000077@lid', phone: '918880000077', name: 'New Shop' });
  await settle();
  assert.ok(words(root).includes(WORDS.linked), words(root));
  D.closeSheet();
  media = { wide: false, coarse: true };
  linkSheet();
  w = words(root);
  assert.ok(w.includes('Get the code') && w.includes(WORDS.byQr), 'on a phone the pairing code comes first');
  media = { wide: true, coarse: false };
  D.closeSheet();
});

test('Settings, People: add a person to Inbox, send a sign-in link (shown to copy when his Telegram is not linked)', async () => {
  await open('#/settings');
  const people = all(root).find((e) => e.tag === 'details' && words(e).startsWith(WORDS.people));
  assert.ok(words(people).includes('Neha') && words(people).includes(WORDS.addToDesk));
  const add = all(people).filter((e) => e.tag === 'button' && words(e) === WORDS.addToDesk).at(-1);
  await add.listeners.click({});
  const fresh = all(root).find((e) => e.tag === 'details' && words(e).startsWith(WORDS.people));
  const neha = all(fresh).filter((e) => /\bnum-row\b/.test(e.className)).find((e) => words(e).includes('Neha'));
  await all(neha).find((e) => words(e) === WORDS.sendLink).listeners.click({});
  const w = words(root);
  assert.ok(w.includes(WORDS.copyLink), w);
  assert.ok(all(root).some((e) => e.tag === 'input' && /#signin=/.test(e.value || '')), 'the link to copy');
  D.closeSheet();
});

test('Settings: an API number that needs a new token offers Paste a new token, for the same number', async () => {
  sys.run("UPDATE number SET state = 'token' WHERE id = ? AND id IN (SELECT id FROM seen)", sales);
  await open('#/settings');
  await paintSettings(); // already on Settings: read the numbers again
  assert.ok(words(root).includes('Needs a new token'), words(root).slice(0, 600));
  await press(root, WORDS.newToken);
  const form = all(root).find((e) => e.tag === 'form' && words(e).includes(WORDS.newTokenHint));
  assert.ok(form, words(root));
  const token = ['EAAnew', 'TOKENVALUE', '0123456789'].join('');
  all(form).find((e) => e.tag === 'input').value = token;
  await submit(form);
  await settle();
  assert.match(bodies.at(-1).url, new RegExp(`/api/numbers/${sales}/token$`));
  assert.deepEqual(bodies.at(-1).body, { token });
  assert.equal(sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', sales).state, 'open');
  D.closeSheet();
});

test('Link WhatsApp again: the sheet says only its own phone links it (the code field holds that phone); another phone ends it in those words', async () => {
  const old = store.addNumber({ kind: 'qr', label: 'Old shop' });
  sys.run("UPDATE number SET phone = '918880000099', state = 'relink' WHERE id = ? AND id IN (SELECT id FROM seen)", old);
  await open('#/settings');
  await paintSettings();
  const row = all(root).filter((e) => /\bnum-row\b/.test(e.className)).find((e) => words(e).includes('Old shop'));
  assert.ok(row && words(row).includes(WORDS.linkWhatsApp), words(root).slice(0, 600));
  media = { wide: false, coarse: true };
  await all(row).find((e) => e.tag === 'button' && words(e) === WORDS.linkWhatsApp).listeners.click({});
  assert.ok(words(root).includes(WORDS.relinkOwn('918880000099')), words(root));
  assert.equal(all(root).find((e) => e.tag === 'input' && e.attrs.type === 'tel').value, '918880000099', 'the code is asked for its own phone');
  await press(root, 'Get the code');
  await settle();
  assert.deepEqual(bodies.at(-1).body, { label: 'Old shop', phone: '918880000099', number: old });
  await transports.get(old).scan({ externalId: '90000098@lid', phone: '918880000098', name: 'Personal' });
  await settle();
  assert.ok(words(root).includes(WORDS.relinkEnded('918880000099')), words(root));
  assert.equal(sys.get('SELECT state FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', old).state, 'ended');
  assert.equal(transports.get(old).loggedOut, true);
  // A new number's sheet has no such line, and its end says the plain words.
  D.closeSheet();
  linkSheet();
  assert.ok(!words(root).includes('its own phone'), words(root));
  assert.equal(D.errorWords('other-phone'), WORDS.errors['other-phone']);
  media = { wide: true, coarse: false };
  D.closeSheet();
});

test('Sign-in: a used link says to ask the owner for a new one; a good link signs in and leaves the address', async () => {
  desk.signOut();
  location.hash = '#signin=used-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const r1 = new FakeElement('div');
  await D.boot(r1);
  assert.equal(r1.dataset.screen, 'signin');
  assert.ok(words(r1).includes(WORDS.signInAsk) && words(r1).includes(WORDS.errors['link-used-or-old']), words(r1));
  assert.ok(!words(r1).includes('link-used-or-old'), 'never the bare code');
  assert.equal(location.hash, '', 'the token leaves the address at once');
  location.hash = '#signin=good-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const r2 = new FakeElement('div');
  await D.boot(r2);
  const signin = bodies.filter((b) => b.url === '/api/signin').at(-1);
  assert.equal(signin.body.token, 'good-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.ok(signin.body.label, 'a label for the owner\'s device list');
  assert.equal(r2.dataset.screen, 'inbox');
  desk.signOut();
  location.hash = '#/';
  const r3 = new FakeElement('div');
  await D.boot(r3);
  assert.deepEqual(words(r3), `${WORDS.app} ${WORDS.signInOpen}`, 'signed out: one line, nothing else');
});

test('a member of the team: no Rules and no Settings; a number the owner did not share is not in his inbox', async () => {
  sys.run("INSERT INTO person (id, name, role, added_at) VALUES ('ravi', 'Ravi', 'member', 1)");
  sys.run("UPDATE number SET seen_by = 'team' WHERE id = ? AND id IN (SELECT id FROM seen)", sales);
  desk.signIn({ id: 'ravi', name: 'Ravi', role: 'member', available: true });
  location.hash = '#/';
  const r = new FakeElement('div');
  await D.boot(r);
  const w = words(r);
  assert.ok(w.includes('Test Person 6'), 'the shared API number');
  assert.ok(!w.includes('Test Person 1'), 'the QR number stays the owner\'s');
  await all(r).find((e) => e.attrs['aria-label'] === WORDS.more).listeners.click({});
  const menu = words(r);
  assert.ok(menu.includes(WORDS.signOut) && !menu.includes(WORDS.rules) && !menu.includes(WORDS.settings), menu);
  location.hash = '#/settings';
  await D.route();
  assert.equal(location.hash, '#/', 'a member asking for Settings is sent to the inbox');
  assert.notEqual(r.dataset.screen, 'settings');
  desk.signIn();
});

test('the demo\'s made-up chats answer every screen\'s routes in shape', async () => {
  const s = openStore(':memory:');
  seedDemo(s, { now: NOW });
  const d = deskStandIn({ store: s, people, now: () => NOW });
  const ok = async (m, u, b) => {
    const out = await d.handle(m, u, b);
    assert.equal(out.status, 200, `${m} ${u}: ${JSON.stringify(out.body)}`);
    return out.body;
  };
  const { rows } = await ok('GET', '/api/inbox?show=all');
  assert.ok(rows.length >= 4);
  assert.equal((await ok('GET', '/api/inbox?show=groups')).rows.length, 1);
  for (const r of rows) await ok('GET', `/api/chats/${r.chat}`);
  const asha = rows.find((r) => r.name === 'Asha Verma');
  assert.ok((await ok('GET', `/api/chats/${asha.chat}`)).chat.card, 'her draft card');
  const { rules, proposals } = await ok('GET', '/api/rules');
  assert.deepEqual(rules.map((r) => r.state).sort(), ['approved', 'draft']);
  assert.equal(proposals.length, 1);
  await ok('GET', '/api/settings');
  await ok('GET', '/api/numbers');
  s.close();
});

test('the demo server answers a fault of its own as Inbox does: the plain code, no message or stack; the error goes to its terminal', async () => {
  const told = [];
  const was = console.error;
  console.error = (...a) => told.push(a);
  const s = await serveStandIn({ handle: async () => { throw new Error('inner detail of the stand-in'); }, live: { listen: () => () => {} } });
  try {
    // node:http, as this file stands in its own fetch for the pages
    const { status, text } = await new Promise((resolve, reject) => {
      http.get(`${s.url}/api/inbox`, (res) => {
        let t = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (t += c));
        res.on('end', () => resolve({ status: res.statusCode, text: t }));
      }).on('error', reject);
    });
    assert.equal(status, 500);
    assert.deepEqual(JSON.parse(text), { error: 'failed' });
    assert.ok(!text.includes('inner detail') && !text.includes('at '), text);
    assert.equal(told.length, 1);
    assert.match(String(told[0][1]?.message), /inner detail/);
  } finally {
    console.error = was;
    await s.close();
  }
});
