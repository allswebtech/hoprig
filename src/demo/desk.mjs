// Desk's pages with made-up chats, needing no WhatsApp number, no Meta account and no Desk server: a stand-in that
// answers the routes the pages call (src/desk/routes.list.mjs) from a real store (src/desk/store.mjs). Every body a
// page sends and every answer given is checked against the route list, so a page that drifts from the contract fails
// here first. Used by the page tests (with the fake transport of test/desk/fakes) and for the public pictures:
//
//   node src/demo/desk.mjs [--port N] [--member] [--ready-file <file>]
//
// It listens on 127.0.0.1 only, with Desk's security headers (the strict CSP), and keeps its store in a temp
// folder that goes when it stops. The real Desk server is src/desk/server.mjs with routes.mjs; this file
// answers only what the pages need, in the same shapes, and refuses with the same codes ({ error: <code> }). The
// routes of the features (src/desk/features/) are answered by the features' own handlers, on the demo's store, with no
// timer, no send and no network: Tia's calls get fixed words and every connect is refused.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkShape, ShapeError } from '../desk/shape.mjs';
import { ID_PREFIX, SYSTEM, memberViewer, newId, openStore, ownerViewer } from '../desk/store.mjs';
import { PAGES as FEATURE_PAGES, RECORDS, ROUTES } from '../desk/routes.list.mjs';
import { channelList } from '../desk/channels/registry.mjs';
import { writeAccount } from '../desk/mail/account.mjs';
import { makeOutbox } from '../desk/outbox.mjs';
import { loadFeatures } from '../desk/features/registry.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'desk');
const PAGES = { '/': ['index.html', 'text/html; charset=utf-8'], '/desk.js': ['desk.js', 'text/javascript; charset=utf-8'], '/desk.css': ['desk.css', 'text/css; charset=utf-8'] };
/** The routes that would sign in somewhere or fetch from the network: the demo connects to nothing. */
const CONNECTS = new Set(['social-connect', 'social-finish', 'mail-add', 'mail-older', 'meta-connect', 'meta-token', 'posts-connect', 'hosted-connect', 'posts-sources-run', 'grow-campaign-test']);
/** Tia in the demo: the same fixed words for every question (the card's shape, or a text). */
const DEMO_TIA = Object.freeze({
  card: { about: 'A question about a price list and delivery.', wants: 'The prices, and delivery today.', next: 'Send the price list and say when delivery is possible.', tone: 'calm', category: 'price' },
  translate: { text: 'Hello! Please send the price list, and can you deliver today?' },
  write: { text: 'Namaste! Here is our price list. Delivery today is possible for orders before 4 pm.' },
});
const allFeatures = await loadFeatures();

/** Desk's security headers (the strict CSP), on every answer. */
export const HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
});
const DAY = 24 * 3600 * 1000;

class Refused extends Error {
  constructor(status, error) {
    super(error);
    this.status = status;
  }
}

/** The route of a method and a path: { route, params } or null. */
export function matchRoute(method, pathname) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const names = [];
    const re = new RegExp(`^${r.path.replace(/:([a-z]+)/g, (_, n) => (names.push(n), '([^/]+)'))}$`);
    const m = re.exec(pathname);
    if (m) return { route: r, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

const hash = (t) => crypto.createHash('sha256').update(String(t ?? ''), 'utf8').digest('hex');
const parse = (j, d = null) => {
  try {
    return j == null ? d : JSON.parse(j);
  } catch {
    return d;
  }
};

/**
 * The stand-in. `store`: an open store; `me`: the person signed in (null: nobody); `people`: the team's people
 * ({ id, name, linked }); `onLink(number, phone)`: what a Link WhatsApp press starts (a fake transport in the tests);
 * `send(number, chat, message)`: the transport's send ({ externalId }), else the message is only stored. `features`:
 * the features answered ([]: the core's pages alone). `outboxTick`: how often a message that waits (Undo, send later) is
 * looked at, 0 for only when a route asks.
 * → { handle(method, url, body), calls, live: { change, linking, listen }, me(person) }
 */
export function deskStandIn({ store, me = { id: 'owner', name: 'Owner', role: 'owner', available: true }, people = [], onLink = null, send = null, computer = 'demo-computer', now = Date.now, features = allFeatures, outboxTick = 0 } = {}) {
  let signedIn = me;
  const calls = [];
  const listeners = new Set();
  const live = {
    change: (kind, id = null) => live.emit({ change: { kind, ...(id ? { id } : {}) } }),
    linking: (l) => live.emit({ linking: checkShape(RECORDS.Linking, l, 'linking', RECORDS) }),
    emit: (msg) => {
      for (const fn of listeners) fn(msg);
    },
    listen: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  };
  const sys = store.view(SYSTEM);
  const viewOf = () => store.view(signedIn.role === 'owner' ? ownerViewer(signedIn.id) : memberViewer(signedIn.id));
  const merges = new Map();
  const team = new Map(people.map((p) => [p.id, { ...p }]));
  const personName = (id) => (id === 'owner' ? 'Owner' : team.get(id)?.name || id);

  // ---- records ----
  const numberRec = (n) => ({
    id: n.id, kind: n.kind, label: n.label, phone: n.phone, seenBy: n.seen_by, routeTo: n.route_to, state: n.state, stateAt: n.state_at,
    tokenEnds: n.kind === 'api' ? n.state_at + 50 * DAY : null, sentThisMonth: n.kind === 'api' ? 12 : null,
  });
  const numbers = (v) => v.all('SELECT * FROM number WHERE id IN (SELECT id FROM seen) AND removed_at IS NULL ORDER BY created_at');
  const lastOf = (v, chatId) => v.get('SELECT direction, body, kind, history, at FROM message WHERE chat_id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY at DESC LIMIT 1', chatId);
  const chatRows = (v, more = []) => v.all(`SELECT chat.*, number.label AS number_label, contact.name AS contact_name, contact.holder, contact.assignee, contact.merged_into,
      (SELECT identity.phone FROM identity WHERE identity.contact_id = chat.contact_id AND identity.number_id = chat.number_id LIMIT 1) AS peer_phone
    FROM chat JOIN number ON number.id = chat.number_id LEFT JOIN contact ON contact.id = chat.contact_id
    WHERE chat.number_id IN (SELECT id FROM seen) AND number.removed_at IS NULL ${more.map((m) => `AND (${m.sql})`).join(' ')}`, ...more.flatMap((m) => m.params));
  const nameOf = (c) => (c.kind === 'group' ? c.title || 'Group' : c.contact_name || (c.peer_phone ? `+${c.peer_phone}` : 'Unknown'));
  const lineOf = (m) => (m ? (m.body ? m.body.slice(0, 300) : `[${m.kind}]`) : null);
  /** The inbox: a contact's direct chats on every number in one row (the newest), a group its own row. */
  function inbox(v, show, q, view) {
    const rows = new Map();
    for (const c of chatRows(v, filtersOf(show, view, signedIn))) {
      const key = c.kind === 'group' ? c.id : c.merged_into || c.contact_id;
      const last = lastOf(v, c.id);
      const was = rows.get(key);
      const row = {
        chat: c.id, kind: c.kind, contact: c.contact_id, name: nameOf(c), lastLine: lineOf(last), lastAt: c.last_at, unread: c.unread + (was ? was.unread : 0),
        number: c.number_id, numberLabel: c.number_label, holder: c.holder, assignee: c.assignee,
        waiting: c.kind === 'direct' && !!last && last.direction === 'in' && !last.history && !c.holder, hidden: !!c.hidden,
      };
      if (!was || (row.lastAt || 0) > (was.lastAt || 0)) rows.set(key, was ? { ...row, waiting: row.waiting || was.waiting } : row);
      else was.unread = row.unread;
    }
    let out = [...rows.values()].filter((r) => !r.hidden);
    if (show === 'groups') out = out.filter((r) => r.kind === 'group');
    else if (show === 'mine') out = out.filter((r) => r.kind === 'direct' && (r.assignee === signedIn.id || r.holder === signedIn.id));
    else if (show === 'waiting') out = out.filter((r) => r.waiting);
    else out = out.filter((r) => r.kind === 'direct');
    if (q) out = out.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
    return out.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  }
  const chatRow = (v, id) => {
    const c = v.get('SELECT chat.*, number.kind AS number_kind FROM chat JOIN number ON number.id = chat.number_id WHERE chat.id = ? AND chat.number_id IN (SELECT id FROM seen)', id);
    if (!c) throw new Refused(404, 'not-found');
    return c;
  };
  const chatsOfContact = (v, contact) => v.all('SELECT chat.id, chat.number_id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', contact);
  const mediaRec = (m) => {
    const media = parse(m.media);
    if (!media) return null;
    const inline = /^(image\/(png|jpeg|gif|webp)|video\/mp4|audio\/(ogg|mpeg|mp4))$/.test(media.type);
    return { id: m.id, type: media.type, size: media.size ?? null, name: media.name ?? null, fetched: false, shown: inline ? 'inline' : 'download' };
  };
  const messageRec = (v, m, numberId) => {
    const sender = m.sender_id ? v.get('SELECT identity.name, identity.phone FROM identity WHERE id = ? AND number_id IN (SELECT id FROM seen)', m.sender_id) : null;
    return {
      id: m.id, chat: m.chat_id, direction: m.direction, author: m.author, authorName: m.author === 'person' ? personName(m.author_id) : m.author === 'rule' ? 'Rule' : null,
      sender: sender ? sender.name || (sender.phone ? `+${sender.phone}` : null) : null, kind: m.kind, body: m.body, media: mediaRec(m), replyTo: null,
      status: m.direction === 'out' ? m.status || 'queued' : null, history: !!m.history, at: m.at, number: numberId,
    };
  };
  const chatIds = (v, c) => (c.kind === 'direct' ? chatsOfContact(v, c.contact_id) : [{ id: c.id, number_id: c.number_id }]);
  function messages(v, c, before = null, limit = 60) {
    const ids = chatIds(v, c);
    const by = new Map(ids.map((x) => [x.id, x.number_id]));
    const all = ids.flatMap((x) => v.all('SELECT * FROM message WHERE chat_id = ? AND (? IS NULL OR at < ?) AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY at DESC LIMIT ?', x.id, before, before, limit + 1));
    all.sort((a, b) => b.at - a.at);
    const more = all.length > limit;
    return { messages: all.slice(0, limit).reverse().map((m) => messageRec(v, m, by.get(m.chat_id))), more };
  }
  const windowOf = (c) => {
    if (c.kind !== 'direct') return null;
    const closesAt = c.last_in ? c.last_in + DAY : null;
    return { kind: c.number_kind, open: !!closesAt && closesAt > now(), closesAt };
  };
  const cardOf = (v, chatId) => {
    const k = v.get("SELECT * FROM card WHERE chat_id = ? AND state = 'pending' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)) ORDER BY created_at DESC LIMIT 1", chatId);
    return k ? { id: k.id, kind: k.kind, body: k.body, rule: k.rule_id, madeBy: k.made_by, expiresAt: k.expires_at, person: k.answer_id === 'person' } : null;
  };
  const contactRec = (v, id) => {
    const c = v.get('SELECT * FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', id);
    if (!c) throw new Refused(404, 'not-found');
    const ids = v.all('SELECT identity.number_id, identity.phone, identity.name, number.label FROM identity JOIN number ON number.id = identity.number_id WHERE identity.contact_id = ? AND identity.number_id IN (SELECT id FROM seen)', id);
    return {
      id: c.id, name: c.name, stage: c.stage, note: c.note, assignee: c.assignee, holder: c.holder, optedOut: !!c.opted_out,
      identities: ids.map((i) => ({ number: i.number_id, numberLabel: i.label, phone: i.phone, name: i.name })),
    };
  };
  function chatAnswer(v, id) {
    const c = chatRow(v, id);
    const ids = chatIds(v, c);
    const card = ids.map((x) => cardOf(v, x.id)).find(Boolean) || null;
    const contact = c.kind === 'direct' ? contactRec(v, c.contact_id) : null;
    const hist = ids.map((x) => v.get('SELECT max(at) AS at FROM message WHERE chat_id = ? AND history = 1 AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', x.id)?.at).filter(Boolean);
    return {
      chat: {
        id: c.id, kind: c.kind, title: c.kind === 'group' ? c.title || 'Group' : contact.name || (contact.identities[0]?.phone ? `+${contact.identities[0].phone}` : 'Unknown'),
        contact: c.contact_id, number: c.number_id, numbers: [...new Set(ids.map((x) => x.number_id))], holder: contact?.holder ?? null,
        holdUntil: contact?.holder ? now() + 12 * 3600 * 1000 : null, assignee: contact?.assignee ?? null, window: windowOf(c), card, earlierFrom: hist.length ? Math.max(...hist) : null,
      },
      contact,
      ...messages(v, c),
    };
  }
  const ruleRec = (r) => {
    const when = parse(r.when_json, { kind: 'words', words: [] });
    return {
      id: r.id, name: r.name, state: r.state, on: !!r.is_on, version: r.version, when: { kind: when.kind, words: when.words || [] }, toWhom: r.to_whom,
      numbers: parse(r.numbers_json, []), text: r.then_text, file: null, assign: r.then_assign, stage: r.then_stage, mode: r.mode, picksUnchanged: r.picks_unchanged,
      proposed: !!r.proposed, approvedAt: r.approved_at, textHash: hash(r.then_text),
    };
  };
  const ruleGet = (v, id) => {
    const r = v.get('SELECT * FROM rule WHERE id = ? AND deleted_at IS NULL', id);
    if (!r) throw new Refused(404, 'not-found');
    return r;
  };
  const SETTINGS = { business: '', hours: { zone: 'Asia/Kolkata', days: [] }, tiaDrafts: false, routing: 'in-turn' };
  const settingsGet = (v) => ({ ...SETTINGS, ...Object.fromEntries(v.all("SELECT key, value FROM setting WHERE key IN ('business', 'hours', 'tiaDrafts', 'routing')").map((s) => [s.key, parse(s.value)])) });
  const personRec = (p) => {
    const row = sys.get('SELECT * FROM person WHERE id = ?', p.id);
    return { id: p.id, name: p.name, role: p.id === 'owner' ? 'owner' : 'member', available: row ? !!row.available : true, inDesk: !!row && !row.removed_at, linked: !!p.linked, devices: p.devices ?? (row && !row.removed_at ? 1 : 0) };
  };
  const outbox = (v, c, key, body, author = 'person') => {
    const id = newId(ID_PREFIX.outbox);
    let externalId = `local-${key}`;
    return { id, then: async () => {
      if (send) externalId = (await send(c.number_id, { thread: c.thread, kind: c.kind }, { key, body })).externalId;
      sys.run(`INSERT INTO message (id, chat_id, direction, author, author_id, external_id, kind, body, status, at) SELECT ?, ?, 'out', ?, ?, ?, 'text', ?, 'sent', ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))
        ON CONFLICT (chat_id, external_id) DO UPDATE SET author = excluded.author, author_id = excluded.author_id`, newId(ID_PREFIX.message), c.id, author, signedIn.id, externalId, body, now(), c.id);
      sys.run('UPDATE chat SET last_at = ?, unread = 0 WHERE id = ? AND number_id IN (SELECT id FROM seen)', now(), c.id);
      if (c.contact_id) sys.run('UPDATE contact SET holder = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', signedIn.id, c.contact_id);
      live.change('chat', c.id);
      return { outbox: id };
    } };
  };
  const sendCheck = (c) => {
    const w = windowOf(c);
    if (w && !w.open) throw new Refused(409, w.kind === 'qr' ? 'replies-only' : 'window-closed');
  };

  // ---- the features (their own handlers) ----
  const deskOfFeatures = {
    store, now, features, pages: features.length ? FEATURE_PAGES : [], parts: {},
    // Every number has a transport that only takes the message: nothing leaves this computer.
    transports: { get: (number) => ({ send: async (chat, message) => (send ? send(number, chat, message) : { externalId: `local-${message.key}` }) }) },
    log: () => {},
    changed: (c) => live.change(c.kind, c.id),
    address: async () => ({ url: null, kind: 'unknown' }),
    dashboard: async (route, b) => {
      if (route === 'POST /api/desk/tia') return { state: 'ok', text: JSON.stringify(DEMO_TIA[b.door] || DEMO_TIA.write) };
      if (route === 'POST /api/desk/transcribe') return { state: 'off' };
      return { ok: false };
    },
    scheduler: { every() {}, once() {}, remove() {}, kick() {} },
    attach: async () => {},
    detach: async () => {},
    fetchMedia: async () => {},
    addAccount: async () => {
      throw new Refused(409, 'demo');
    },
  };
  deskOfFeatures.outbox = makeOutbox({ store, transports: deskOfFeatures.transports, now, changed: (chat) => live.change('message', chat), tick: outboxTick });
  for (const f of features) f.start?.(deskOfFeatures);
  const fromFeatures = Object.assign({}, ...features.map((f) => f.HANDLERS ?? {}));
  const filtersOf = (show, view, viewer) => features.map((f) => f.inbox?.({ show, view: view ?? null, viewer, at: now() })).filter(Boolean);

  // ---- the routes ----
  const A = {
    me: (v) => ({ me: signedIn, numbers: numbers(v).map(numberRec), channels: channelList(), pages: deskOfFeatures.pages.filter((p) => p.who !== 'owner' || signedIn.role === 'owner') }),
    signin: (v, p, b) => {
      if (!/^[A-Za-z0-9_-]{20,64}$/.test(b.token) || b.token.startsWith('used')) throw new Refused(401, 'link-used-or-old');
      signedIn = me || { id: 'owner', name: 'Owner', role: 'owner', available: true };
      return { me: signedIn };
    },
    signout: () => ((signedIn = null), { ok: true }),
    available: (v, p, b) => ((signedIn = { ...signedIn, available: b.available }), { ok: true }),
    inbox: (v, p, b, q) => ({ rows: inbox(v, q.show || 'all', q.q, q.view), more: false }),
    search: (v, p, b, q) => ({ hits: v.search(q.q).slice(0, 50).map((x) => ({ chat: x.chat_id, message: x.id, at: x.at, line: String(x.body || '').slice(0, 300) })) }),
    chat: (v, p) => chatAnswer(v, p.chat),
    'chat-earlier': (v, p, b, q) => messages(v, chatRow(v, p.chat), q.before),
    'chat-read': (v, p) => {
      for (const x of chatIds(v, chatRow(v, p.chat))) v.run('UPDATE chat SET unread = 0 WHERE id = ? AND number_id IN (SELECT id FROM seen)', x.id);
      return { ok: true };
    },
    send: async (v, p, b) => {
      let c = chatRow(v, p.chat);
      if (b.number && b.number !== c.number_id) c = { ...chatRow(v, chatIds(v, c).find((x) => x.number_id === b.number)?.id || c.id) };
      sendCheck(c);
      return outbox(v, c, b.key, b.text || '').then();
    },
    assign: (v, p, b) => {
      const c = chatRow(v, p.chat);
      if (c.contact_id) v.run('UPDATE contact SET assignee = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', b.person ?? null, c.contact_id);
      live.change('inbox');
      return { ok: true };
    },
    handback: (v, p) => {
      const c = chatRow(v, p.chat);
      if (c.contact_id) v.run('UPDATE contact SET holder = NULL, hold_until = NULL WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.contact_id);
      return { ok: true };
    },
    hide: (v, p, b) => (v.run('UPDATE chat SET hidden = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', b.hidden ? 1 : 0, chatRow(v, p.chat).id), { ok: true }),
    task: () => ({ task: `w_${crypto.randomBytes(6).toString('hex')}` }),
    'ask-draft': (v, p) => {
      const c = chatRow(v, p.chat);
      const id = newId(ID_PREFIX.card);
      sys.run("INSERT INTO card (id, kind, chat_id, body, made_by, created_at, expires_at) SELECT ?, 'draft', ?, ?, 'tia', ?, ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", id, c.id, 'Thank you for writing. We will send the details shortly.', now(), now() + 600_000, c.id);
      return { card: cardOf(v, c.id), resting: false };
    },
    'template-send': (v, p, b) => outbox(v, chatRow(v, p.chat), b.key, `[template ${b.name}]`).then(),
    'card-send': (v, p, b) => {
      const k = v.get("SELECT * FROM card WHERE id = ? AND state = 'pending' AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", p.card);
      if (!k) throw new Refused(409, 'card-used');
      const c = chatRow(v, k.chat_id);
      sendCheck(c);
      v.run("UPDATE card SET state = 'sent', used_at = ?, used_by = ? WHERE id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", now(), signedIn.id, k.id);
      return outbox(v, c, b.key, b.text ?? k.body).then();
    },
    'card-discard': (v, p) => (v.run("UPDATE card SET state = 'discarded' WHERE id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))", p.card), { ok: true }),
    'media-fetch': (v, p) => {
      const m = v.get('SELECT * FROM message WHERE id = ? AND chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))', p.media);
      if (!m || !m.media) throw new Refused(404, 'not-found');
      return { media: { ...mediaRec(m), fetched: true } };
    },
    contact: (v, p) => ({ contact: contactRec(v, p.contact) }),
    'contact-edit': (v, p, b) => {
      const c = contactRec(v, p.contact);
      v.run('UPDATE contact SET name = ?, stage = ?, note = ? WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', b.name ?? c.name, b.stage ?? c.stage, b.note ?? c.note, c.id);
      return { contact: contactRec(v, c.id) };
    },
    merge: (v, p, b) => {
      const a = contactRec(v, p.contact);
      contactRec(v, b.with);
      const undo = crypto.randomBytes(16).toString('base64url');
      const moved = v.all('SELECT id FROM chat WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', b.with).map((x) => x.id);
      merges.set(undo, { from: b.with, moved });
      for (const id of moved) v.run('UPDATE chat SET contact_id = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', a.id, id);
      v.run('UPDATE identity SET contact_id = ? WHERE contact_id = ? AND number_id IN (SELECT id FROM seen)', a.id, b.with);
      return { contact: contactRec(v, a.id), undo };
    },
    'merge-undo': (v, p) => {
      const m = merges.get(p.undo);
      if (!m) throw new Refused(404, 'undone');
      for (const id of m.moved) v.run('UPDATE chat SET contact_id = ? WHERE id = ? AND number_id IN (SELECT id FROM seen)', m.from, id);
      merges.delete(p.undo);
      return { ok: true };
    },
    'contact-delete': (v, p, b) => {
      if (!b.confirm) throw new Refused(400, 'confirm');
      const c = contactRec(v, p.contact);
      v.run('DELETE FROM contact WHERE id = ? AND id IN (SELECT contact_id FROM chat WHERE number_id IN (SELECT id FROM seen))', c.id);
      return { ok: true };
    },
    rules: (v) => ({
      rules: v.all('SELECT * FROM rule WHERE deleted_at IS NULL AND proposed = 0 ORDER BY created_at').map(ruleRec),
      proposals: v.all("SELECT * FROM card WHERE kind = 'proposal' AND state = 'pending' AND (chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)))").map((k) => ({ id: k.id, kind: k.kind, body: k.body, rule: k.rule_id, madeBy: k.made_by, expiresAt: k.expires_at, person: false })),
    }),
    'rule-add': (v, p, b) => {
      const id = newId(ID_PREFIX.rule);
      v.run('INSERT INTO rule (id, name, when_json, to_whom, numbers_json, then_text, then_assign, then_stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, b.name, JSON.stringify(b.when), b.toWhom, JSON.stringify(b.numbers), b.text, b.assign, b.stage, now(), now());
      return { rule: ruleRec(ruleGet(v, id)) };
    },
    'rule-edit': (v, p, b) => {
      const r = ruleGet(v, p.rule);
      v.run("UPDATE rule SET name = ?, when_json = ?, to_whom = ?, numbers_json = ?, then_text = ?, then_assign = ?, then_stage = ?, state = 'draft', is_on = 0, version = ?, approved_by = NULL, approved_at = NULL, text_hash = NULL, updated_at = ? WHERE id = ?",
        b.name, JSON.stringify(b.when), b.toWhom, JSON.stringify(b.numbers), b.text, b.assign, b.stage, r.version + 1, now(), r.id);
      return { rule: ruleRec(ruleGet(v, r.id)) };
    },
    'rule-approve': (v, p, b) => {
      const r = ruleGet(v, p.rule);
      if (b.version !== r.version || b.hash !== hash(r.then_text)) throw new Refused(409, 'rule-changed');
      v.run("UPDATE rule SET state = 'approved', is_on = 1, approved_by = ?, approved_at = ?, text_hash = ? WHERE id = ?", signedIn.id, now(), hash(r.then_text), r.id);
      return { rule: ruleRec(ruleGet(v, r.id)) };
    },
    'rule-switch': (v, p, b) => {
      const r = ruleGet(v, p.rule);
      if (r.state !== 'approved') throw new Refused(409, 'not-approved');
      v.run('UPDATE rule SET is_on = ? WHERE id = ?', b.on ? 1 : 0, r.id);
      return { rule: ruleRec(ruleGet(v, r.id)) };
    },
    'rule-mode': (v, p, b) => (v.run('UPDATE rule SET mode = ? WHERE id = ?', b.mode, ruleGet(v, p.rule).id), { rule: ruleRec(ruleGet(v, p.rule)) }),
    'rule-delete': (v, p) => (v.run('UPDATE rule SET deleted_at = ? WHERE id = ?', now(), ruleGet(v, p.rule).id), { ok: true }),
    'proposal-accept': (v, p) => {
      const k = v.get("SELECT * FROM card WHERE id = ? AND kind = 'proposal' AND (chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)))", p.card);
      if (!k) throw new Refused(404, 'not-found');
      v.run("UPDATE card SET state = 'sent' WHERE id = ? AND (chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)))", k.id);
      v.run('UPDATE rule SET proposed = 0 WHERE id = ?', k.rule_id);
      return { rule: ruleRec(ruleGet(v, k.rule_id)) };
    },
    'proposal-dismiss': (v, p) => (v.run("UPDATE card SET state = 'discarded' WHERE id = ? AND (chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)))", p.card), { ok: true }),
    settings: (v) => ({ settings: settingsGet(v) }),
    'settings-save': (v, p, b) => {
      for (const [k, val] of Object.entries(b)) v.run('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(val));
      return { settings: settingsGet(v) };
    },
    numbers: (v) => ({ numbers: numbers(v).map(numberRec) }),
    'number-link': async (v, p, b) => {
      const id = b.number || store.addNumber({ kind: 'qr', label: b.label });
      if (onLink) await onLink(id, b.phone ?? null);
      return { number: id };
    },
    'number-api': (v, p, b) => {
      if (!/^[A-Za-z0-9_-]{20,}$/.test(b.token)) throw new Refused(400, 'token');
      const id = store.addNumber({ kind: 'api', label: b.label });
      return { number: numberRec(numbers(v).find((n) => n.id === id)), callback: `https://desk.example.test/hook/whatsapp/${id}`, verifyToken: crypto.randomBytes(12).toString('base64url') };
    },
    'number-edit': (v, p, b) => {
      v.run('UPDATE number SET label = coalesce(?, label), seen_by = coalesce(?, seen_by), route_to = coalesce(?, route_to) WHERE id = ? AND id IN (SELECT id FROM seen)', b.label, b.seenBy, b.routeTo, p.number);
      return { number: numberRec(numbers(v).find((n) => n.id === p.number)) };
    },
    'number-hook': (v, p) => ({ callback: `https://desk.example.test/hook/whatsapp/${p.number}`, verifyToken: 'made-up-verify-word', proven: now() - 3600_000 }),
    'number-templates': () => ({ templates: [{ name: 'order_update', language: 'en', category: 'utility', params: 1, text: 'Hello, your order {{1}} is ready.' }, { name: 'festive_offer', language: 'en', category: 'marketing', params: 0, text: 'Our festive offer is on this week.' }] }),
    'number-token': (v, p, b) => {
      if (!/^[A-Za-z0-9_-]{20,}$/.test(b.token)) throw new Refused(400, 'token');
      v.run("UPDATE number SET state = 'open', state_at = ? WHERE id = ? AND kind = 'api' AND id IN (SELECT id FROM seen)", now(), p.number);
      return { number: numberRec(numbers(v).find((n) => n.id === p.number)) };
    },
    'number-unlink': (v, p) => (v.run('UPDATE number SET removed_at = ? WHERE id = ? AND id IN (SELECT id FROM seen)', now(), p.number), { ok: true }),
    people: () => ({ people: [...team.values()].map(personRec) }),
    'person-add': (v, p) => {
      const t = team.get(p.person);
      if (!t) throw new Refused(404, 'not-found');
      sys.run('INSERT INTO person (id, name, role, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET removed_at = NULL', t.id, t.name, 'member', now());
      return { person: personRec(t) };
    },
    'person-remove': (v, p) => (sys.run('UPDATE person SET removed_at = ? WHERE id = ?', now(), p.person), { ok: true }),
    'person-link': (v, p) => (team.get(p.person)?.linked ? { sent: true, link: null } : { sent: false, link: `https://desk.example.test/#signin=${crypto.randomBytes(32).toString('base64url')}` }),
    devices: (v, p) => ({ devices: personRec(team.get(p.person) || { id: p.person, name: p.person }).devices ? [{ id: `d_${p.person.padEnd(8, 'x')}`, person: p.person, label: 'Chrome on Android', createdAt: now() - 5 * DAY, lastUsed: now() - 3600_000 }] : [] }),
    'device-end': () => ({ ok: true }),
    'data-delete': (v, p, b) => {
      if (b.computer !== computer) throw new Refused(400, 'computer-name');
      return { ok: true };
    },
  };

  /** One request: (method, path with query, parsed JSON body) → { status, body } (body JSON, or a page for the three page routes). */
  async function handle(method, url, body = null) {
    const u = new URL(url, 'http://desk.local');
    const hit = matchRoute(method, u.pathname);
    if (!hit) return { status: 404, body: { error: 'not-found' } };
    const { route, params } = hit;
    calls.push(route.name);
    try {
      if (route.answer === 'page') return { status: 200, page: PAGES[u.pathname] };
      if (route.who !== 'public' && !signedIn) throw new Refused(401, 'signed-out');
      if (route.who === 'owner' && signedIn.role !== 'owner') throw new Refused(403, 'owner-only');
      const b = route.body === null ? null : checkShape(typeof route.body === 'string' ? RECORDS[route.body] : route.body, body ?? {}, `${route.name} body`, RECORDS);
      const q = route.query ? checkShape(route.query, Object.fromEntries([...u.searchParams].map(([k, val]) => [k, /^(before)$/.test(k) ? Number(val) : val])), `${route.name} query`, RECORDS) : {};
      if (CONNECTS.has(route.name)) throw new Refused(409, 'demo');
      const fn = A[route.name];
      const theirs = !fn && Object.hasOwn(fromFeatures, route.name) ? fromFeatures[route.name] : null;
      // A file the demo has none of (a route that writes its answer itself).
      if (route.answer === 'bytes' || route.name === 'meta-media') return { status: 200, bytes: Buffer.from('{}'), type: 'application/json' };
      if (!fn && !theirs) throw new Refused(404, 'not-found');
      const v = signedIn ? viewOf() : store.view(SYSTEM);
      const viewer = signedIn && (signedIn.role === 'owner' ? ownerViewer(signedIn.id) : memberViewer(signedIn.id));
      const ctx = { route, params, query: q, body: b, desk: deskOfFeatures, me: signedIn, viewer, view: v, device: null };
      const out = fn ? await fn(v, params, b, q) : await theirs(ctx);
      // What the features add to a row and a chat, as Desk's own routes do.
      if (route.name === 'inbox') for (const f of features) await f.decorateInbox?.(out.rows, ctx);
      if (route.name === 'chat') for (const f of features) await f.decorateChat?.(out.chat, ctx);
      return { status: 200, body: checkShape(route.answer, out, `${route.name} answer`, RECORDS) };
    } catch (e) {
      if (e instanceof Refused) return { status: e.status, body: { error: e.message } };
      if (e && Number.isInteger(e.status) && typeof e.code === 'string') return { status: e.status, body: { error: e.code } };
      // A page that sends a body or a query out of shape is refused, as Desk refuses it; an answer out of shape is the stand-in's fault.
      if (e instanceof ShapeError && (e.where.startsWith(`${route.name} body`) || e.where.startsWith(`${route.name} query`))) return { status: 400, body: { error: e.message } };
      throw e;
    }
  }
  return { handle, calls, live, store, close: () => deskOfFeatures.outbox.stop(), signOut: () => (signedIn = null), signIn: (p = me) => (signedIn = p) };
}

// ---- made-up chats for the pictures and the demo ----

const at = (base, min) => base - min * 60_000;
/** A store filled with made-up chats: a QR number (a DM in Hinglish with a draft, a group, history, one past 24 h) and an API number (one closed window). */
export function seedDemo(store, { now = Date.now() } = {}) {
  const shop = store.addNumber({ kind: 'qr', label: 'Shop' });
  const sales = store.addNumber({ kind: 'api', label: 'Sales' });
  const ev = (number, e, min) => store.ingest({ number, at: at(now, min), ...e });
  ev(shop, { type: 'linked', self: { externalId: '90000001@lid', phone: '919990000001', name: 'Sharma Sweets' }, phone: '919990000001' }, 600);
  ev(sales, { type: 'linked', self: { externalId: '1000000001', phone: '919990000002', name: 'Sharma Sweets Sales' }, phone: '919990000002' }, 600);
  const asha = { externalId: '10000101@lid', phone: '919990000101', name: 'Asha Verma' };
  const ravi = { externalId: '10000102@lid', phone: '919990000102', name: 'Ravi Kumar' };
  const meena = { externalId: '10000103@lid', phone: '919990000103', name: 'Meena Joshi' };
  const imran = { externalId: '2000000104', phone: '919990000104', name: 'Imran Shaikh' };
  const dm = (who, thread = who.externalId) => ({ thread, kind: 'direct', peer: who });
  let n = 0;
  const msg = (number, chat, who, body, min, extra = {}) => ev(number, { type: 'message', chat, message: { externalId: `DEMO${(n += 1)}`, direction: who ? 'in' : 'out', from: who, at: at(now, min), kind: 'text', body, ...extra } }, min);
  store.ingest({ number: shop, at: at(now, 590), type: 'history', batch: { index: 0, done: true, total: 4 }, items: [
    { chat: dm(asha), message: { externalId: 'DEMOH1', direction: 'in', from: asha, at: at(now, 9000), kind: 'text', body: 'Diwali ke liye 2 kg kaju katli chahiye thi' } },
    { chat: dm(asha), message: { externalId: 'DEMOH2', direction: 'out', from: null, at: at(now, 8990), kind: 'text', body: 'Ji, ho jayega. Kal tak ready.' } },
    { chat: dm(meena), message: { externalId: 'DEMOH3', direction: 'in', from: meena, at: at(now, 7000), kind: 'text', body: 'Thank you, sab ko bahut pasand aaya' } },
  ] });
  msg(shop, dm(asha), asha, 'Namaste! Price list bhej do please, aur kya aaj delivery ho sakti hai?', 6);
  msg(shop, dm(ravi), ravi, 'Order #2231 kab tak aayega?', 42);
  msg(shop, dm(ravi), null, 'Aaj shaam 6 baje tak pahunch jayega.', 40);
  msg(shop, dm(meena), meena, 'Is the shop open on Sunday?', 26 * 60);
  const group = { thread: '120363000000000101@g.us', kind: 'group', title: 'Wholesale buyers' };
  ev(shop, { type: 'group', thread: group.thread, title: group.title, members: [asha, ravi, meena] }, 300);
  msg(shop, group, ravi, 'Next week bulk order ka rate same rahega?', 18);
  msg(shop, group, meena, 'Mujhe bhi 10 dabbe chahiye', 15);
  msg(sales, dm(imran, imran.externalId), imran, 'Hi, I need 50 gift boxes for our office. Can you share a quote?', 30 * 60);
  const sys = store.view(SYSTEM);
  const chatOf = (who) => sys.get('SELECT chat.id FROM chat JOIN identity ON identity.contact_id = chat.contact_id WHERE identity.external_id = ? AND chat.number_id IN (SELECT id FROM seen)', who.externalId).id;
  sys.run("INSERT INTO card (id, kind, chat_id, body, made_by, created_at, expires_at) SELECT ?, 'draft', ?, ?, 'tia', ?, ? WHERE ? IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))",
    newId(ID_PREFIX.card), chatOf(asha), 'Namaste Asha ji! Our price list is attached in the next message. Delivery today is possible for orders before 4 pm.', now, now + 600_000, chatOf(asha));
  sys.run('INSERT INTO rule (id, name, when_json, to_whom, numbers_json, then_text, state, is_on, approved_by, approved_at, text_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId(ID_PREFIX.rule), 'Opening hours', JSON.stringify({ kind: 'words', words: ['open', 'timing', 'kab khulta'] }), 'everyone', JSON.stringify([shop]), 'We are open every day from 9 am to 9 pm.', 'approved', 1, 'owner', now - 3 * DAY, hash('We are open every day from 9 am to 9 pm.'), now - 4 * DAY, now - 3 * DAY);
  sys.run('INSERT INTO rule (id, name, when_json, to_whom, numbers_json, then_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId(ID_PREFIX.rule), 'Price list', JSON.stringify({ kind: 'words', words: ['price', 'rate', 'kitne ka'] }), 'new', JSON.stringify([shop]), 'Here is our price list. Prices are per kg.', now - DAY, now - DAY);
  const proposed = newId(ID_PREFIX.rule);
  sys.run('INSERT INTO rule (id, name, when_json, to_whom, numbers_json, then_text, proposed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
    proposed, 'Delivery today', JSON.stringify({ kind: 'words', words: ['delivery', 'aaj'] }), 'everyone', JSON.stringify([shop]), 'Orders before 4 pm are delivered the same day.', now, now);
  sys.run("INSERT INTO card (id, kind, rule_id, body, made_by, created_at) SELECT ?, 'proposal', ?, ?, 'tia', ? WHERE EXISTS (SELECT 1 FROM seen)", newId(ID_PREFIX.card), proposed, 'Tia suggests a rule: 6 people asked about delivery today this week.', now);
  sys.run("INSERT INTO setting (key, value) VALUES ('business', ?)", JSON.stringify('Sharma Sweets, Main Bazaar. Open 9 am to 9 pm every day. Delivery in the city for orders above 500 rupees.'));
  return { shop, sales };
}

/**
 * What the feature pages show, added through their own routes so it is what Desk would hold: an email and a Bluesky
 * account, labels, saved replies, a segment, a post waiting for its time and a draft. Call it after seedDemo, with
 * Hoprig's folders pointing at a folder of the demo's own (an account's settings are a file).
 */
export async function seedMore(desk, { now = Date.now() } = {}) {
  const { store } = desk;
  const mail = store.addNumber({ kind: 'email', label: 'Orders mail' });
  const sky = store.addNumber({ kind: 'bluesky', label: 'Sharma Sweets on Bluesky' });
  writeAccount(mail, { address: 'orders@example.test', user: 'orders@example.test', password: 'made-up', imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', aliases: [], blocked: [] });
  store.ingest({ number: mail, at: now, type: 'linked', self: { externalId: 'orders@example.test', name: 'Orders mail' } });
  store.ingest({ number: sky, at: now, type: 'linked', self: { externalId: 'did:example:shop', name: 'Sharma Sweets' } });
  const neha = { externalId: 'neha@example.test', name: 'Neha Gupta' };
  store.ingest({ number: mail, at: at(now, 55), type: 'message', chat: { thread: 'demo-mail-1', kind: 'direct', peer: neha }, message: { externalId: 'DEMOM1', direction: 'in', from: neha, at: at(now, 55), kind: 'text', subject: 'Gift boxes for a wedding', body: 'Hello, we need 120 gift boxes for the 14th. What would they cost?' } });
  const ok = async (url, body) => {
    const r = await desk.handle('POST', url, body);
    if (r.status !== 200) throw new Error(`demo: ${url} answered ${r.status} ${r.body.error}`);
    return r.body;
  };
  await ok('/api/organise/labels', { name: 'Wedding' });
  await ok('/api/organise/replies', { title: 'Opening hours', body: 'We are open every day from 9 am to 9 pm.' });
  await ok('/api/grow/segments', { name: 'Talking now', stages: ['talking'] });
  await ok('/api/posts/save', { body: 'Fresh kaju katli from 9 am today.', due: now + 26 * 3_600_000, targets: [{ account: sky, media: [] }] });
  await ok('/api/posts/save', { body: 'Our festive boxes are ready to order.', targets: [{ account: sky, media: [] }] });
  return { mail, sky };
}

/** The stand-in as an HTTP server on 127.0.0.1 (the pages, the routes, the live socket). → { url, server, close() } */
export async function serveStandIn(desk, { port = 0 } = {}) {
  const server = http.createServer(async (req, res) => {
    const send = (status, type, data) => {
      res.writeHead(status, { ...HEADERS, 'Content-Type': type });
      res.end(data);
    };
    try {
      let body = null;
      if (req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return send(400, 'application/json', JSON.stringify({ error: 'Not JSON.' }));
        }
      }
      const module = req.method === 'GET' ? /^\/m\/([a-z][a-z0-9-]{0,30}\.js)$/.exec(req.url) : null;
      if (module) return send(200, 'text/javascript; charset=utf-8', fs.readFileSync(path.join(WEB, 'm', module[1])));
      const out = await desk.handle(req.method, req.url, body);
      if (out.page) return send(200, out.page[1], fs.readFileSync(path.join(WEB, out.page[0])));
      if (out.bytes) return send(200, out.type, out.bytes);
      send(out.status, 'application/json', JSON.stringify(out.body));
    } catch (e) {
      // As Desk's server: the page gets the plain code, the error itself goes to the terminal of the demo.
      console.error('Inbox demo:', e);
      send(500, 'application/json', JSON.stringify({ error: 'failed' }));
    }
  });
  // The live socket: text frames from the stand-in to the page; what the page sends is read and dropped.
  server.on('upgrade', (req, socket) => {
    if (new URL(req.url, 'http://x').pathname !== '/live' || !req.headers['sec-websocket-key']) return socket.destroy();
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const off = desk.live.listen((msg) => {
      const data = Buffer.from(JSON.stringify(msg));
      const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
      socket.write(Buffer.concat([head, data]));
    });
    socket.on('data', () => {});
    socket.on('close', off);
    socket.on('error', off);
  });
  const sockets = new Set();
  server.on('upgrade', (req, socket) => (sockets.add(socket), socket.on('close', () => sockets.delete(socket))));
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const close = () => new Promise((r) => {
    server.close(r);
    server.closeAllConnections?.();
    for (const s of sockets) s.destroy();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, server, close };
}

// `node src/demo/desk.mjs`: the made-up Desk until Ctrl+C.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-demo-'));
  // Hoprig's folders are the demo's own: nothing of this computer is read or written.
  process.env.HOPRIG_CONFIG_DIR = path.join(dir, 'config');
  process.env.HOPRIG_STATE_DIR = path.join(dir, 'state');
  const store = openStore(path.join(dir, 'desk.sqlite'));
  const { shop } = seedDemo(store);
  const people = [{ id: 'ravi', name: 'Ravi', linked: true }, { id: 'neha', name: 'Neha', linked: false }];
  const member = process.argv.includes('--member');
  const desk = deskStandIn({
    store, people, outboxTick: 1000, me: member ? { id: 'ravi', name: 'Ravi', role: 'member', available: true } : undefined,
    // Link WhatsApp in the demo: a made-up QR string, then the pairing code when a phone number was given.
    onLink: async (number, phone) => setTimeout(() => desk.live.linking(phone ? { number, state: 'code', code: 'K7QD4M2X' } : { number, state: 'qr', qr: `2@demo${'-made-up'.repeat(20)},${crypto.randomBytes(32).toString('base64')},${crypto.randomBytes(32).toString('base64')}` }), 300),
  });
  if (member) {
    store.view(SYSTEM).run("UPDATE number SET seen_by = 'team' WHERE id = ? AND id IN (SELECT id FROM seen)", shop);
    store.view(SYSTEM).run("INSERT INTO person (id, name, role, added_at) VALUES ('ravi', 'Ravi', 'member', ?)", Date.now());
  }
  await seedMore(desk);
  const s = await serveStandIn(desk, { port: Number(arg('--port') || 0) });
  if (arg('--ready-file')) fs.writeFileSync(arg('--ready-file'), JSON.stringify({ url: s.url }));
  console.log(`Inbox with made-up chats: ${s.url}`);
  const stop = async () => {
    await s.close();
    desk.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
