// Desk's server: the public listener on Desk's own port, which the public link points at under
// Desk's own host name, and the local socket the dashboard calls Desk on (localapi.mjs TO_DESK), which nothing public
// ever reaches. Desk runs as its own process under Node's permission model (deps.mjs deskNodeFlags; cli.mjs serve).
//
// Every answer carries the security headers below. A request is answered only when it is a route of the list
// (routes.list.mjs; anything else is 404), its sign-in fits the route's `who` (public, person, owner), a POST came
// from Desk's own page (no other site's Origin or Sec-Fetch-Site), and its path, query and body fit the route's shapes.
// The handler's answer is checked against the route's answer shape before it goes out.
//
// What is logged: a route's name and an error's kind. Never a body, a query, a cookie, a token or a customer's text.
// Only node: imports, `ws` (Hoprig's own dependency, in its install folder) and Desk's own modules.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { markStop } from './inbound.mjs';
import { callDashboard, answerLocal, takeLocal, TO_DESK } from './localapi.mjs';
import { makeLive } from './live.mjs';
import { makeOutbox } from './outbox.mjs';
import { CHANNEL_KINDS, channelOf } from './channels/registry.mjs';
import { makeScheduler } from './poll.mjs';
import { accountsDir, apiKeysDir, backupCopyDir, deskSocket, DESK_PORT, exportsDir, hookQueuesDir, linksDir, mediaDir, SOCKET_MAX, socketTooLong, uploadsDir, restoredFile } from './paths.mjs';
import { installDir } from './deps.mjs';
import { hostName } from '../paths.mjs';
import { bodyOf, compileRoutes, DeskError, exportOf, HANDLERS, LAST_DIRECTION, linkQr, livePerson, matchRoute, MEDIA_MAX, queryOf, RAW, unlinkNumber } from './routes.mjs';
import { CORE, PAGES, RECORDS, ROUTES } from './routes.list.mjs';
import { combine, loadFeatures } from './features/registry.mjs';
import { cookieOf, slowDown } from './signin.mjs';
import { checkShape } from './shape.mjs';
import { memberViewer, ownerViewer, SYSTEM } from './store.mjs';
import { missingParts, SendError } from './transport.mjs';

/** On every answer of the public listener: Desk's own origin, nothing framed, nothing sniffed, nothing kept. */
export const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': "default-src 'self'; script-src 'self'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'strict-transport-security': 'max-age=31536000',
  'cache-control': 'no-store',
});

const ADDRESS_MS = 60_000;
/** An upload never sent goes after a day; the folder is looked at when Desk starts and every 6 hours. */
export const UPLOAD_KEEP_MS = 24 * 3_600_000;
const UPLOAD_CLEAN_MS = 6 * 3_600_000;
const JSON_TYPE = /^application\/json(\s*;|$)/i;

function sendJson(res, status, value) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const text = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/** Did this POST come from Desk's own page? A browser names another site in Sec-Fetch-Site or Origin; a page of Desk names its own host. */
export function fromOwnPage(req) {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === String(req.headers.host || '');
  } catch {
    return false;
  }
}

/**
 * The address a request came from, for the slow-down of failed sign-ins: Desk listens on the loopback only, so a
 * request from the public link comes through the tunnel, which names the visitor in `cf-connecting-ip`.
 */
export function clientAddr(req) {
  const own = String(req.socket?.remoteAddress || '');
  const loop = own === '127.0.0.1' || own === '::1' || own === '::ffff:127.0.0.1';
  const cf = req.headers['cf-connecting-ip'];
  if (loop && typeof cf === 'string' && /^[0-9A-Fa-f:.]{2,45}$/.test(cf)) return cf;
  return own || 'unknown';
}

/**
 * Start Desk. `store` (store.mjs openStore) and `signin` (signin.mjs openSignin) stay the caller's to close. `key`: the
 * local key (localapi.mjs readLocalKey). `socket`: the local socket's path (deskSocket()), null for none. `parts`: what
 * other modules plug in (routes.mjs, its header), and `dashboard(route, body)` in place of callDashboard (tests).
 * → { port, url, socket, desk, close() }
 */
export async function startDesk({
  store, signin, key, port = DESK_PORT, host = '127.0.0.1', socket = deskSocket(), parts = {}, web = path.join(installDir(), 'web', 'desk'),
  now = Date.now, log = () => {}, outboxTick, autoStart = true, features: given,
}) {
  // The features (features/registry.mjs); `features` stands in for them in tests, with their routes in the objects.
  const features = given ?? await loadFeatures();
  const listed = given ? combine(CORE, given) : { ROUTES, RECORDS, PAGES };
  const handlers = { ...HANDLERS };
  for (const f of features) {
    for (const [name, fn] of Object.entries(f.HANDLERS ?? {})) {
      if (Object.hasOwn(handlers, name)) throw new Error(`Inbox: ${f.name} handles ${name} again`);
      handlers[name] = fn;
    }
  }
  for (const r of listed.ROUTES) if (!handlers[r.name]) throw new Error(`Inbox: no handler for the route ${r.name}`);
  if (socket && socketTooLong(socket)) throw new Error(`Inbox cannot listen on its local socket: its path is longer than ${SOCKET_MAX} bytes. Give Hoprig a shorter state folder (HOPRIG_STATE_DIR).`);
  const sys = store.view(SYSTEM);
  sys.run("INSERT OR IGNORE INTO person (id, name, role, available, tell, added_at) VALUES ('owner', '', 'owner', 1, 0, ?)", now());

  const transports = new Map();
  const live = makeLive({ sees: (viewer, number) => !!store.view(viewer).get('SELECT 1 AS ok FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', number), log });
  const changed = (change, number = null, { ownerOnly = false } = {}) => {
    try {
      live.change(change, { number, ownerOnly });
    } catch {
      log('desk live: a change was not told');
    }
  };
  const scheduler = makeScheduler({ now, log });
  const outbox = makeOutbox({ store, transports, now, log, changed: (chat, number) => changed({ kind: 'message', id: chat }, number), ...(outboxTick === undefined ? {} : { tick: outboxTick }) });
  const dashboard = parts.dashboard || ((route, body) => callDashboard(route, body, { key }));
  let addr = null;
  const address = async ({ fresh = false } = {}) => {
    if (!fresh && addr && addr.until > now()) return addr.value;
    let value;
    try {
      value = await dashboard('GET /api/desk/address', null);
    } catch {
      // Not answered (the dashboard restarts, for one): not known, which is not the same as no public link.
      value = { url: null, kind: 'unknown' };
    }
    addr = { value, until: now() + ADDRESS_MS };
    return value;
  };
  // The owner's allowance (`hoprig desk api-check`, local route POST /local/api-check): Connect the WhatsApp API on
  // Desk's temporary address, for his own live check. Off by default; in memory only, for the one temporary address
  // it was given on, so it ends when Desk starts again or that address changes (Meta's callback would then go nowhere).
  let temporaryApi = null;
  /** Whether Desk's address `a` may be given to Meta while it is the temporary one. A changed address ends the allowance. */
  const allowsTemporary = (a) => {
    if (!temporaryApi) return false;
    if (a && a.kind === 'temporary' && typeof a.url === 'string' && a.url === temporaryApi) return true;
    temporaryApi = null;
    log('desk: the API on the temporary address ended: the address changed');
    return false;
  };

  const fetchMedia = async (messageId, numberId, json) => {
    const t = transports.get(numberId);
    if (!t) throw new DeskError(409, 'not-linked');
    let m;
    try {
      m = JSON.parse(json);
    } catch {
      throw new DeskError(404, 'not-found');
    }
    if (!m || !m.ref) throw new DeskError(404, 'not-found');
    let got;
    try {
      got = await t.media(m.ref, { maxBytes: MEDIA_MAX });
    } catch (e) {
      throw new DeskError(e instanceof SendError && e.code === 'too-big' ? 413 : 502, e instanceof SendError && e.code === 'too-big' ? 'too-big' : 'media');
    }
    fs.mkdirSync(mediaDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(mediaDir(), messageId), got.bytes, { mode: 0o600 });
  };

  // The newest link state of each QR number while it links (the QR string, the pairing code): in memory only, for the
  // owner's `hoprig desk link` (local route POST /local/link). Never stored, never logged.
  const linking = new Map();
  // The step after an event (rules, Tia's draft) runs off the number's event queue, in order per number, so one
  // call of Tia never holds the next messages of the number.
  const after = new Map();
  // → the store's result (a transport reads it: a phone another number has ends the link). A store that failed throws,
  // so a transport that keeps what it was given until it is stored (the API way's hook queue) keeps it.
  const onEvent = (number) => async (ev) => {
    let result;
    try {
      result = store.ingest(ev);
    } catch (e) {
      log(`desk: an event (${typeof ev?.type === 'string' ? ev.type.slice(0, 20) : 'unknown'}) of a number was not stored`);
      throw e;
    }
    switch (result.type) {
      case 'message':
        if (result.stored) changed({ kind: 'message', id: result.chatId }, number);
        // Media of a direct chat comes at once (at most 25 MB); a group's only on a tap.
        // A feature's step after the event may wait for the file (`result.fetched`), and then reads it.
        if (result.stored && result.kind === 'direct' && ev.message.media) result.fetched = fetchMedia(result.messageId, number, JSON.stringify(ev.message.media)).catch(() => {});
        break;
      case 'history':
        changed({ kind: 'inbox' }, number);
        break;
      case 'status':
        if (result.updated) changed({ kind: 'status' }, number);
        break;
      case 'group':
        changed({ kind: 'chat', id: result.chatId }, number);
        break;
      default: {
        // link, linked, ended: the number's state; the QR string and the code go to the owner's pages only, never stored.
        const state = ev.type === 'link' ? ev.state : result.state === 'open' ? 'open' : 'ended';
        const link = { state, qr: ev.type === 'link' ? ev.qr ?? null : null, code: ev.type === 'link' ? ev.code ?? null : null };
        if (state === 'open' || state === 'ended') linking.delete(number);
        else linking.set(number, link);
        live.linking({ number, ...link });
        changed({ kind: 'number', id: number }, number);
      }
    }
    try {
      markStop(store, result, now());
    } catch {
      log('desk: a STOP could not be marked at once');
    }
    const steps = [parts.onIngest && (() => parts.onIngest(result, ev)), ...features.map((f) => f.onIngest && (() => f.onIngest(result, ev, desk)))].filter(Boolean);
    if (steps.length) {
      let step = after.get(number) || Promise.resolve();
      for (const run of steps) step = step.then(run).catch(() => log('desk: the step after an event failed'));
      after.set(number, step);
      step.then(() => after.get(number) === step && after.delete(number));
    }
    return result;
  };

  const attach = async (number, kind) => {
    if (typeof parts.makeTransport !== 'function') throw new DeskError(503, 'not-ready');
    const poll = Object.freeze({
      every: (run, opts) => scheduler.every(number, run, opts),
      kick: () => scheduler.kick(number),
      stop: () => scheduler.remove(number),
    });
    const t = await parts.makeTransport({ number, kind, allowTemporary: allowsTemporary, poll });
    const missing = missingParts(t, channelOf(kind)?.methods);
    if (missing.length || t.kind !== kind || t.number !== number) throw new Error(`a transport of ${kind} lacks ${missing.join(', ') || 'its number'}`);
    transports.set(number, t);
    await t.start(onEvent(number));
    return t;
  };
  const detach = async (number) => {
    const t = transports.get(number);
    transports.delete(number);
    scheduler.remove(number);
    if (t) {
      try {
        await t.stop();
      } catch {
        log('desk: a number did not stop cleanly');
      }
    }
  };

  /** Delete Desk's data: every number, chat, contact, rule and setting, the media and the links' keys; the owner's device that pressed it stays. */
  const wipe = async ({ keepDevice = null } = {}) => {
    for (const [id, t] of [...transports]) {
      // As Unlink does: WhatsApp logs each QR link out, so no phone keeps a dead linked device.
      if (typeof t.logout === 'function') {
        try {
          await t.logout();
        } catch {
          log('desk: WhatsApp did not take the log-out of a link; its keys are deleted anyway');
        }
      }
      await detach(id);
    }
    for (const f of features) await f.wipe?.(desk);
    store.tx(() => {
      sys.run('DELETE FROM card WHERE chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen))');
      sys.run('DELETE FROM number WHERE id IN (SELECT id FROM seen)');
      sys.run('DELETE FROM contact WHERE id NOT IN (SELECT contact_id FROM chat WHERE contact_id IS NOT NULL AND number_id IN (SELECT id FROM seen))');
      for (const t of ['rule', 'setting', 'event', 'segment', 'post', 'post_media', 'label', 'saved_reply']) sys.run(`DELETE FROM ${t}`);
      sys.run("DELETE FROM person WHERE id <> 'owner'");
    });
    for (const d of [mediaDir(), backupCopyDir(), exportsDir(), hookQueuesDir(), linksDir(), apiKeysDir(), accountsDir()]) fs.rmSync(d, { recursive: true, force: true });
    store.dropOldCopies();
    signin.endAll({ keep: keepDevice });
    addr = null;
  };

  /** Uploads never sent, older than UPLOAD_KEEP_MS by the time in their record, go; one an outbox row still holds stays. → how many went */
  const cleanUploads = () => {
    let names;
    try {
      names = fs.readdirSync(uploadsDir()).filter((n) => !n.endsWith('.json'));
    } catch {
      return 0;
    }
    let held;
    try {
      held = new Set(sys.all("SELECT media FROM outbox WHERE state IN ('queued', 'sending') AND media IS NOT NULL AND number_id IN (SELECT id FROM seen)").map((r) => {
        try {
          return path.basename(JSON.parse(r.media).path);
        } catch {
          return null;
        }
      }));
      // A mail's draft keeps its file.
      for (const d of sys.all("SELECT data FROM mail_draft WHERE number_id IN (SELECT id FROM seen)")) held.add(JSON.parse(d.data || '{}').file);
    } catch {
      log('desk: the uploads were not cleaned (the store could not be read)');
      return 0;
    }
    let gone = 0;
    for (const name of names) {
      if (held.has(name)) continue;
      const file = path.join(uploadsDir(), name);
      let at;
      try {
        at = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')).at;
      } catch {
        at = null;
      }
      if (!Number.isSafeInteger(at)) {
        try {
          at = Math.round(fs.statSync(file).mtimeMs);
        } catch {
          continue;
        }
      }
      if (now() - at < UPLOAD_KEEP_MS) continue;
      fs.rmSync(file, { force: true });
      fs.rmSync(`${file}.json`, { force: true });
      gone += 1;
    }
    return gone;
  };

  /** A new account of a channel, as a feature's own route adds it (after its keys are kept): stored, audited, started. → its id */
  const addAccount = async ({ kind, label, actor = 'owner', prepare = null }) => {
    const id = store.addNumber({ kind, label, at: now() });
    store.audit({ kind: 'number-add', actor, number: id, detail: { kind } });
    await prepare?.(id);
    // One that only publishes has no link to open: it is ready as it is.
    if (channelOf(kind).module) await attach(id, kind);
    else sys.run("UPDATE number SET state = 'open' WHERE id = ? AND id IN (SELECT id FROM seen)", id);
    changed({ kind: 'number', id }, id);
    return id;
  };

  const desk = {
    features, pages: listed.PAGES, addAccount,
    store, signin, live, outbox, scheduler, transports, parts, now, log, web, address, dashboard, clientAddr, attach, detach, changed, fetchMedia, wipe, cleanUploads,
    allowsTemporary, knownAddress: () => (addr ? addr.value : null),
    slow: slowDown({ now }),
    computer: typeof parts.computer === 'function' ? parts.computer : hostName,
  };

  /** The signed-in person of a request, or null: a device of a live person (the owner, or a member not removed). */
  const signedIn = (req) => {
    const d = signin.device(cookieOf(req));
    if (!d) return null;
    const me = livePerson(desk, d.person);
    if (!me) return null;
    return { me, device: d.id, viewer: me.role === 'owner' ? ownerViewer('owner') : memberViewer(me.id) };
  };

  /** The store came back from a backup: nothing that waited to be sent goes by itself. */
  const afterRestore = async () => {
    // The backup is older than now: what waited to go then may have gone since. Nothing of it is sent by itself.
    for (const f of features) await f.restored?.(desk);
    sys.run("UPDATE outbox SET state = 'failed', error = 'restored' WHERE state IN ('queued', 'sending') AND number_id IN (SELECT id FROM seen)");
    // Every account whose keys a backup does not carry links again.
    const kinds = JSON.stringify(CHANNEL_KINDS.filter((k) => channelOf(k).relinkAfterRestore && channelOf(k).module));
    const r = sys.run("UPDATE number SET state = 'relink', state_at = ? WHERE kind IN (SELECT value FROM json_each(?)) AND removed_at IS NULL AND id IN (SELECT id FROM seen)", now(), kinds);
    changed({ kind: 'number' }, null);
    fs.rmSync(restoredFile(), { force: true });
    return { relink: Number(r.changes) };
  };
  // Before the features, the outbox's timer or an account starts: any of them would send what the backup still held.
  if (fs.existsSync(restoredFile())) await afterRestore();

  const compiled = compileRoutes(listed.ROUTES);
  const onRequest = async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const raw = String(req.url || '');
    const q = raw.indexOf('?');
    const pathname = q < 0 ? raw : raw.slice(0, q);
    const search = q < 0 ? '' : raw.slice(q + 1);
    const m = pathname.startsWith('/') ? matchRoute(compiled, req.method, pathname) : null;
    if (!m) {
      req.resume();
      return sendJson(res, 404, { error: 'not-found' });
    }
    const { route, params } = m;
    try {
      let who = null;
      if (route.who !== 'public') {
        who = signedIn(req);
        if (!who) throw new DeskError(401, 'signed-out');
        if (route.who === 'owner' && who.me.role !== 'owner') throw new DeskError(403, 'owner-only');
      }
      if (req.method === 'POST' && route.name !== 'hook') {
        if (!fromOwnPage(req)) throw new DeskError(403, 'other-site');
        if (route.body !== null && !JSON_TYPE.test(String(req.headers['content-type'] || ''))) throw new DeskError(415, 'json');
      }
      const query = queryOf(route, search);
      const body = await bodyOf(route, req, listed.RECORDS);
      const ctx = { route, params, query, body, req, res, desk, me: who?.me ?? null, viewer: who?.viewer ?? null, device: who?.device ?? null, view: who ? store.view(who.viewer) : null };
      const answer = await handlers[route.name](ctx);
      if (answer === RAW) return;
      let out;
      try {
        out = checkShape(route.answer, answer, 'answer', listed.RECORDS);
      } catch {
        log(`desk: the answer of ${route.name} was out of shape`);
        return sendJson(res, 500, { error: 'answer' });
      }
      sendJson(res, 200, out);
    } catch (e) {
      req.resume();
      if (e instanceof DeskError || (e && Number.isInteger(e.status) && typeof e.code === 'string')) return sendJson(res, e.status, { error: e.code });
      log(`desk: ${route.name} failed (${e && e.name ? String(e.name).slice(0, 40) : 'error'})`);
      sendJson(res, 500, { error: 'failed' });
    }
  };

  const server = http.createServer((req, res) => {
    onRequest(req, res).catch(() => sendJson(res, 500, { error: 'failed' }));
  });
  server.on('upgrade', (req, sock, head) => {
    const refuse = (status, word) => {
      sock.end(`HTTP/1.1 ${status} ${word}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    };
    if (String(req.url || '').split('?')[0] !== '/live') return refuse(404, 'Not Found');
    // A browser always names the page's origin on a WebSocket: only Desk's own page may open one.
    if (req.headers.origin === undefined || !fromOwnPage(req)) return refuse(403, 'Forbidden');
    let who;
    try {
      who = signedIn(req);
    } catch {
      // A store that fails (a full disk, a locked or broken file) refuses this socket; Desk itself goes on.
      log('desk: the live socket was refused: the sign-in store could not be read');
      return refuse(500, 'Internal Server Error');
    }
    if (!who) return refuse(401, 'Unauthorized');
    live.upgrade(req, sock, head, { viewer: who.viewer, device: who.device, person: who.me.id });
  });
  server.on('clientError', (_e, sock) => sock.destroy());

  // ---- the local socket: the dashboard's calls (TO_DESK), with the local key ----
  const LOCAL = {
    'GET /local/status': () => {
      const numbers = sys.all('SELECT id, kind, label, state, phone FROM number WHERE id IN (SELECT id FROM seen) AND removed_at IS NULL ORDER BY created_at');
      // As the Waiting list itself: what a feature leaves out there (done, snoozed) is not counted here.
      const more = features.map((f) => f.inbox?.({ show: 'waiting', view: null, viewer: SYSTEM, at: now() })).filter(Boolean);
      const waiting = Number(sys.get(
        `SELECT count(*) AS c FROM chat JOIN contact ON contact.id = chat.contact_id WHERE chat.kind = 'direct' AND chat.hidden = 0 AND contact.opted_out = 0 AND ${LAST_DIRECTION} = 'in' AND chat.number_id IN (SELECT id FROM seen)
         ${more.map((m) => `AND (${m.sql})`).join(' ')}`,
        ...more.flatMap((m) => m.params),
      ).c);
      const drafts = Number(sys.get("SELECT count(*) AS c FROM rule WHERE state = 'draft' AND deleted_at IS NULL").c);
      const proposals = Number(sys.get("SELECT count(*) AS c FROM card WHERE kind = 'proposal' AND state = 'pending' AND (chat_id IS NULL OR chat_id IN (SELECT id FROM chat WHERE number_id IN (SELECT id FROM seen)))").c);
      const tokenEnds = [];
      for (const n of numbers) {
        if (n.kind !== 'api' || typeof parts.api?.tokenEnds !== 'function') continue;
        try {
          const at = parts.api.tokenEnds(n.id);
          if (Number.isSafeInteger(at)) tokenEnds.push({ number: n.id, at });
        } catch {
          /* unknown */
        }
      }
      // Posts, counts only: those that did not go, drafts a feed made that wait for his yes, and those that wait for their time.
      const count = (sql, ...p) => Number(sys.get(sql, ...p).c);
      const target = (states) => `EXISTS (SELECT 1 FROM post_target t WHERE t.post_id = post.id AND t.state IN (${states}) AND t.number_id IN (SELECT id FROM seen))`;
      const posts = {
        failed: count(`SELECT count(*) AS c FROM post WHERE state = 'approved' AND ${target("'failed', 'missed'")}`),
        drafts: count("SELECT count(*) AS c FROM post WHERE state = 'draft' AND json_extract(data, '$.source') IS NOT NULL AND EXISTS (SELECT 1 FROM seen)"),
        scheduled: count(`SELECT count(*) AS c FROM post WHERE state = 'approved' AND due_at > ? AND ${target("'waiting'")}`, now()),
      };
      return { posts, schema: store.version, numbers: numbers.map((n) => ({ id: n.id, kind: n.kind, label: n.label, state: n.state, phone: n.phone })), waiting, rulesToApprove: drafts + proposals, tokenEnds };
    },
    'POST /local/ticket': () => signin.ticket(),
    'POST /local/backup': async () => {
      const file = path.join(backupCopyDir(), `desk-${now()}.sqlite`);
      await store.backup(file);
      return { file, bytes: fs.statSync(file).size };
    },
    'POST /local/restored': () => afterRestore(),
    // `hoprig desk link`: a new QR number (its pairing code with `phone`), then the same number asked again until open.
    'POST /local/link': async (body) => {
      let id = body.number ?? null;
      if (!id) {
        id = (await linkQr(desk, { label: 'WhatsApp', phone: body.phone ?? null, actor: 'owner' })).number;
      } else if (!sys.get('SELECT id FROM number WHERE id = ? AND kind = ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)', id, 'qr')) {
        return { number: id, state: 'ended' };
      }
      const t = transports.get(id);
      const st = t ? t.status().state : 'off';
      if (st === 'open') return { number: id, state: 'open' };
      if (!t || st === 'ended') return { number: id, state: 'ended' };
      const l = linking.get(id);
      if (l && l.code) return { number: id, state: 'code', code: l.code };
      if (l && l.qr) return { number: id, state: 'qr', qr: l.qr };
      return { number: id, state: 'linking' };
    },
    // `hoprig desk api-check [off]`: the owner's allowance above, on the temporary address Desk has now.
    'POST /local/api-check': async (body) => {
      if (!body.on) {
        temporaryApi = null;
        return { state: 'off' };
      }
      const a = await address({ fresh: true });
      if (a.kind === 'custom' && a.url) return { state: 'custom' };
      if (a.kind !== 'temporary' || !a.url) {
        temporaryApi = null;
        return { state: 'none' };
      }
      temporaryApi = a.url;
      log('desk: the owner allowed the API on the temporary address, for a check');
      changed({ kind: 'number' }, null, { ownerOnly: true });
      return { state: 'on', url: a.url };
    },
    'POST /local/unlink': async (body) => {
      const n = sys.get('SELECT * FROM number WHERE id = ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)', body.number);
      if (!n) return { state: 'unknown' };
      await unlinkNumber(desk, n, { actor: 'owner' });
      return { state: 'unlinked' };
    },
    'POST /local/export': async (body) => {
      const view = store.view(ownerViewer('owner'));
      const value = exportOf(view, desk, body.contact ?? null);
      if (!value) throw Object.assign(new Error('no such contact'), { status: 404 });
      store.audit({ kind: 'export', actor: 'owner', ...(body.contact ? { contact: body.contact } : {}) });
      fs.mkdirSync(exportsDir(), { recursive: true, mode: 0o700 });
      const file = path.join(exportsDir(), `desk-export-${now()}.json`);
      const text = Buffer.from(JSON.stringify(value, null, 1));
      fs.writeFileSync(file, text, { mode: 0o600 });
      return { file, bytes: text.length };
    },
  };
  const local = socket
    ? http.createServer(async (req, res) => {
      const t = await takeLocal(TO_DESK, req, key);
      if (t.status) return sendJson(res, t.status, { error: t.error });
      try {
        answerLocal(res, t.route, await LOCAL[t.route](t.body));
      } catch (e) {
        if (e && e.status === 404) return sendJson(res, 404, { error: 'not-found' });
        log(`desk: the local call ${t.route} failed`);
        sendJson(res, 500, { error: 'failed' });
      }
    })
    : null;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  if (local) {
    try {
      if (process.platform !== 'win32') {
        fs.mkdirSync(path.dirname(socket), { recursive: true, mode: 0o700 });
        fs.rmSync(socket, { force: true });
      }
      await new Promise((resolve, reject) => {
        local.once('error', reject);
        local.listen(socket, () => {
          local.off('error', reject);
          resolve();
        });
      });
      if (process.platform !== 'win32') fs.chmodSync(socket, 0o600);
    } catch (e) {
      server.close();
      throw e;
    }
  }

  for (const f of features) await f.start?.(desk);

  if (autoStart && typeof parts.makeTransport === 'function') {
    for (const n of sys.all('SELECT id, kind FROM number WHERE id IN (SELECT id FROM seen) AND removed_at IS NULL')) {
      // A channel that only publishes has no transport; a kind this build does not know stays off.
      if (channelOf(n.kind)?.module) attach(n.id, n.kind).catch(() => log(`desk: a ${n.kind} number did not start`));
    }
  }

  cleanUploads();
  const cleaner = setInterval(() => cleanUploads(), UPLOAD_CLEAN_MS);
  cleaner.unref?.();

  const realPort = server.address().port;
  return Object.freeze({
    port: realPort,
    url: `http://${host.includes(':') ? `[${host}]` : host}:${realPort}`,
    socket,
    desk,
    async close() {
      clearInterval(cleaner);
      outbox.stop();
      scheduler.stop();
      for (const f of features) await f.stop?.();
      live.close();
      for (const id of [...transports.keys()]) await detach(id);
      await Promise.all([server, local].filter(Boolean).map((s) => new Promise((r) => {
        s.close(() => r());
        s.closeAllConnections?.();
      })));
      if (local && process.platform !== 'win32') fs.rmSync(socket, { force: true });
    },
  });
}
