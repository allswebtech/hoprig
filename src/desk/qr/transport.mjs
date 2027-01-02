// The QR transport: one WhatsApp number linked by QR or pairing code through Baileys, keeping Desk's transport
// contract (src/desk/transport.mjs). Desk's process makes one per QR number and hands its events to the store.
//
//   createTransport({ number, kind, store })  what Desk's process (src/desk/cli.mjs) asks of each kind's module; with
//                                             the store, a send knows when the contact last wrote after a restart
//   qrTransport({ number }).start(onEvent)    take the number's lock, open its keys, connect; link events until
//                                             the phone takes the QR or the code, then `linked`
//   send(chat, message, { author })            replies only, typing, pace and caps (send.mjs); `author` 'rule' or
//                                             'person' (the outbox row's author; a person when not said)
//
// Its parts: socket.mjs (the options), auth.mjs (the keys), lock.mjs (one socket per number), reconnect.mjs (the close
// table), link.mjs (QR, code, the link's time), map.mjs (messages), history.mjs (earlier chats), groups.mjs (names and
// members), send.mjs (the rules of a send). Events go to onEvent one at a time, in the order Baileys gave them, each
// checked against the contract first. Nothing here logs a message, a QR or a code.
import { importDep } from '../deps.mjs';
import { linkLockFile, mediaDir } from '../paths.mjs';
import { SYSTEM } from '../store.mjs';
import { checkEvent, checkOut, checkSendChat, SendError } from '../transport.mjs';
import { forgetAuth, openAuth } from './auth.mjs';
import { groupCache } from './groups.mjs';
import { historyImport, HISTORY_CAP } from './history.mjs';
import { cleanCode, linkClock, LINK_TIMEOUT_MS, pairPhone, PAIR_READY_MS, readyGate } from './link.mjs';
import { BEAT_MS, takeLock } from './lock.mjs';
import { identityOf, isGroupJid, makeIds, mapMessage, messageOfRef, normalJid, phoneOf } from './map.mjs';
import { closeAction, codeOf } from './reconnect.mjs';
import { canReply, contentFor, makePacer, outId, sendErrorOf, typingMs, PER_HOUR } from './send.mjs';
import { makeSocket, SILENT_LOGGER, socketOptions } from './socket.mjs';

/** Baileys' message status (proto.WebMessageInfo.Status) as the contract's marks: ERROR, SERVER_ACK, DELIVERY_ACK, READ, PLAYED. */
const MARKS = { 0: 'failed', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' };
const MEMORY_MAX = 20_000;
const GROUPS_EVERY_MS = 10 * 60 * 1000;
/** How long a link stays open before the counts of reconnects start again. */
export const STABLE_MS = 10_000;

/** A Map that forgets its oldest entries past `max`. */
const bounded = (max) => {
  const m = new Map();
  return {
    get: (k) => m.get(k),
    has: (k) => m.has(k),
    set(k, v) {
      m.delete(k);
      m.set(k, v);
      if (m.size > max) m.delete(m.keys().next().value);
    },
  };
};

export function qrTransport({
  number,
  baileys = null,
  loadBaileys = () => importDep('baileys'),
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  timers = { setTimeout, clearTimeout, setInterval, clearInterval },
  rand = Math.random,
  lastIn = null, // async (thread) → ms | null: the store's time of the contact's last message (it outlives a restart)
  media = mediaDir(),
  perHour = PER_HOUR,
  historyCap = HISTORY_CAP,
  linkTimeoutMs = LINK_TIMEOUT_MS,
  onError = () => {},
} = {}) {
  let B = baileys;
  let onEvent = null;
  let sock = null;
  let auth = null;
  let lock = null;
  let beat = null;
  let retry = null;
  let expiry = null; // the timer that ends a link not taken within linkTimeoutMs
  let stopped = true;
  let leaving = false;
  let refused = false; // the store refused this link (another number's phone, or not this number's own): nothing more goes in
  let attempt = 0;
  let counted = 0;
  let openedAt = null; // when the socket in use said `open`
  let pairing = null; // { phone, sock } while a pairing code is asked for or shown (sock: the socket it was asked on)
  let lastGroups = 0;
  let queue = Promise.resolve();
  let sendChain = Promise.resolve();
  let state = { state: 'off', since: now() };

  const ids = makeIds();
  const selfJids = () => (sock?.user ? [sock.user.id, sock.user.lid].filter(Boolean) : []);
  const groups = groupCache({ now, ids, self: selfJids });
  let history = historyImport({ cap: historyCap, ids, now });
  const clock = linkClock({ now, timeoutMs: linkTimeoutMs });
  const ready = readyGate(timers.setTimeout, timers.clearTimeout);
  const pacer = makePacer({ now, perHour });
  const lastInMem = bounded(MEMORY_MAX); // thread → time of the last message in it from someone else
  const sentByKey = bounded(5000); // outbox key → externalId
  const sending = new Map(); // outbox key → the send under way
  const threadOf = bounded(5000); // externalId of our send → its thread (a delivery mark may name the phone jid)
  const fetched = new Set(); // groups fetched for their name in this connect

  const setState = (s, extra = {}) => {
    state = { state: s, since: now(), ...extra };
  };

  /** Hand an event on: checked, then queued behind the ones before it. */
  const emit = (ev) => {
    let checked;
    try {
      checked = checkEvent({ number, at: now(), ...ev });
    } catch (e) {
      onError(e);
      return queue;
    }
    queue = queue
      .then(() => (onEvent && !refused ? onEvent(checked) : null))
      .then((r) => after(checked, r))
      .catch(onError);
    return queue;
  };

  /**
   * What the store said back: a phone another number has, or another phone than this number's own (Link WhatsApp
   * again), is not linked here. WhatsApp logs the new device out, its keys are forgotten, and the chats, groups and
   * history that came behind the link are dropped, never stored (one phone is one number in Desk).
   */
  const after = async (ev, r) => {
    if (ev.type === 'linked' && r && r.state === 'ended') {
      refused = true;
      setState('ended', { reason: r.taken ? 'taken' : 'other-phone' });
      await leave(true);
      forgetAuth(number); // the logged-out device's keys are dead: the next Link again starts with a QR
    }
  };

  const noteIn = (thread, at) => {
    if (at > (lastInMem.get(thread) || 0)) lastInMem.set(thread, at);
  };

  const clearRetry = () => {
    if (retry) timers.clearTimeout(retry);
    retry = null;
  };

  /** Close the socket and give everything back; `logout`: WhatsApp forgets this device first. */
  const clearExpiry = () => {
    if (expiry) timers.clearTimeout(expiry);
    expiry = null;
  };
  /** At the end of the link's time: a link not taken ends (relink, its half-made keys forgotten), as at a close then. */
  const armExpiry = () => {
    clearExpiry();
    expiry = timers.setTimeout(() => {
      expiry = null;
      onExpiry().catch(onError);
    }, Math.max(1000, clock.left() + 1));
    expiry?.unref?.();
  };
  async function onExpiry() {
    if (stopped || leaving || state.state === 'open' || auth?.linked()) return;
    if (!clock.expired()) return armExpiry();
    return end('logged-out', null, true, true);
  }

  const leave = async (logout) => {
    leaving = true;
    clearRetry();
    clearExpiry();
    const s = sock;
    try {
      if (s && logout) await s.logout();
      else if (s) await s.end(undefined);
    } catch {
      /* the socket was gone already */
    }
    if (sock === s) sock = null;
    if (beat) timers.clearInterval(beat);
    beat = null;
    auth?.close();
    auth = null;
    lock?.release();
    lock = null;
    stopped = true;
    leaving = false;
  };

  const end = async (reason, code, relink, forget) => {
    await leave(false);
    if (forget) forgetAuth(number);
    setState('ended', { reason });
    await emit({ type: 'ended', reason, code, relink });
  };

  const selfIdentity = (user) => identityOf(user?.lid, user?.id, user?.name || user?.notify, ids) || { externalId: normalJid(user?.id) || 'unknown', phone: null, name: null };

  async function fetchAllGroups(s) {
    if (now() - lastGroups < GROUPS_EVERY_MS || typeof s.groupFetchAllParticipating !== 'function') return;
    lastGroups = now();
    try {
      const all = await s.groupFetchAllParticipating();
      for (const meta of Object.values(all || {})) {
        const ev = groups.put(meta);
        if (ev) emit(ev);
      }
    } catch (e) {
      onError(e);
    }
  }

  async function fetchGroup(s, jid) {
    if (fetched.has(jid) || groups.has(jid)) return;
    fetched.add(jid);
    try {
      const ev = groups.put(await s.groupMetadata(jid));
      if (ev) emit(ev);
    } catch (e) {
      onError(e);
    }
  }

  async function onConnection(s, u) {
    if (s !== sock || leaving) return;
    if (u.qr) {
      ready.ready();
      if (pairing) {
        // a new socket while a code is shown: the old code is gone with the old socket, so ask for a new one
        // (while pair() still waits for its first socket, pairing.sock is not set and pair() asks itself)
        if (pairing.sock && pairing.sock !== s) await requestCode(s);
      } else {
        setState('qr');
        emit({ type: 'link', state: 'qr', qr: String(u.qr).slice(0, 2000) });
      }
    }
    if (u.connection === 'open') {
      clearExpiry();
      openedAt = now();
      pairing = null;
      const self = selfIdentity(s.user);
      const phone = phoneOf(normalJid(s.user?.id)) || self.phone || null;
      setState('open', phone ? { phone } : {});
      emit({ type: 'linked', self, phone, name: self.name });
      fetchAllGroups(s);
    }
    if (u.connection === 'close') await onClose(s, codeOf(u.lastDisconnect));
  }

  async function onClose(s, code) {
    if (s !== sock || leaving) return;
    sock = null;
    ready.reset();
    // Baileys says `open` before WhatsApp has answered its first request, so a login it then refuses also says `open`:
    // only a link that stayed open starts the counts again, or such a close would be retried for ever
    if (openedAt !== null && now() - openedAt >= STABLE_MS) {
      attempt = 0;
      counted = 0;
    }
    openedAt = null;
    const linked = !!auth?.linked();
    if (!linked && clock.expired()) return end('logged-out', code, true, true); // the link was not taken in time
    const a = closeAction(code, { attempt, counted });
    if (a.act === 'end') return end(a.reason, code, a.relink, a.forget);
    counted = a.counted;
    attempt += 1;
    if (a.delayMs === 0) return connect();
    const retryAt = now() + a.delayMs;
    setState('retrying', { retryAt });
    emit({ type: 'link', state: 'retrying', retryAt });
    retry = timers.setTimeout(() => {
      retry = null;
      connect().catch(onError);
    }, a.delayMs);
  }

  async function requestCode(s) {
    pairing.sock = s;
    const code = cleanCode(await s.requestPairingCode(pairing.phone));
    setState('code');
    emit({ type: 'link', state: 'code', code });
    return code;
  }

  function onUpsert(s, { messages }) {
    if (s !== sock) return;
    for (const msg of Array.isArray(messages) ? messages : []) {
      const r = mapMessage(msg, { ids, now });
      if (!r) continue;
      if (r.message.direction === 'in') noteIn(r.chat.thread, r.message.at);
      if (r.chat.kind === 'group' && !groups.has(r.chat.thread)) fetchGroup(s, r.chat.thread);
      emit({ type: 'message', chat: r.chat, message: r.message });
    }
  }

  function onUpdate(s, updates) {
    if (s !== sock) return;
    for (const u of Array.isArray(updates) ? updates : []) {
      const key = u?.key;
      const mark = MARKS[u?.update?.status];
      if (!key?.fromMe || !mark || typeof key.id !== 'string') continue;
      const thread = threadOf.get(key.id) || (isGroupJid(key.remoteJid) ? normalJid(key.remoteJid) : identityOf(key.remoteJid, key.remoteJidAlt, null, ids)?.externalId);
      if (thread) emit({ type: 'status', thread, externalId: key.id, status: mark });
    }
  }

  function onHistory(s, set) {
    if (s !== sock) return;
    for (const ev of history.take(set)) {
      if (ev.type === 'history') for (const i of ev.items) if (i.message.direction === 'in') noteIn(i.chat.thread, i.message.at);
      emit(ev);
    }
  }

  async function connect() {
    if (stopped) return;
    if (!auth) auth = await openAuth(B, number, { logger: SILENT_LOGGER });
    if (state.state === 'retrying') setState('connecting'); // the wait is over
    fetched.clear();
    const s = makeSocket(B, socketOptions(B, { auth: auth.state, groups }));
    sock = s;
    const on = (name, fn) => s.ev.on(name, (payload) => {
      try {
        const p = fn(payload);
        if (p && typeof p.catch === 'function') p.catch(onError);
      } catch (e) {
        onError(e);
      }
    });
    on('creds.update', () => (s === sock && auth ? auth.saveCreds() : null));
    on('connection.update', (u) => onConnection(s, u || {}));
    on('messages.upsert', (p) => onUpsert(s, p || {}));
    on('messages.update', (p) => onUpdate(s, p));
    on('messaging-history.set', (p) => onHistory(s, p));
    on('messaging-history.status', (p) => {
      if (s === sock) for (const ev of history.status(p)) emit(ev);
    });
    on('lid-mapping.update', (m) => ids.learn(m?.lid, m?.pn));
    on('groups.upsert', (list) => {
      if (s === sock) for (const meta of Array.isArray(list) ? list : []) {
        const ev = groups.put(meta);
        if (ev) emit(ev);
      }
    });
    on('groups.update', (list) => {
      if (s === sock) for (const part of Array.isArray(list) ? list : []) {
        const ev = groups.update(part);
        if (ev) emit(ev);
      }
    });
    on('group-participants.update', (u) => {
      if (s !== sock) return;
      const ev = groups.participants(u || {});
      if (ev) emit(ev);
      else if (u && isGroupJid(normalJid(u.id))) fetchGroup(s, normalJid(u.id));
    });
  }

  const t = {
    kind: 'qr',
    number,

    async start(cb) {
      if (!stopped) throw new Error('this number is started already');
      onEvent = cb;
      if (!B) B = await loadBaileys();
      const l = takeLock(linkLockFile(number), { now });
      if (!l.ok) throw new Error('another Desk process holds this number');
      lock = l;
      stopped = false;
      beat = timers.setInterval(() => {
        if (lock && !lock.beat()) end('replaced', null, true, false).catch(onError); // another process took it over
      }, BEAT_MS);
      beat?.unref?.();
      // a new start (Link again after an end) begins clean: no counts, no code asked, a new import
      attempt = 0;
      counted = 0;
      openedAt = null;
      pairing = null;
      refused = false;
      clock.restart();
      history = historyImport({ cap: historyCap, ids, now });
      try {
        auth = await openAuth(B, number, { logger: SILENT_LOGGER });
        if (!auth.linked()) {
          setState('connecting');
          emit({ type: 'link', state: 'connecting' });
          armExpiry();
        } else setState('connecting');
        await connect();
      } catch (e) {
        await leave(false);
        setState('off');
        throw e;
      }
    },

    async stop() {
      if (stopped && !sock) {
        setState('off');
        return;
      }
      await leave(false);
      await queue;
      onEvent = null;
      setState('off');
    },

    status: () => ({ ...state }),

    /** Wait until every event handed on so far was taken (the tests; a clean stop). */
    idle: () => queue,

    /** How many earlier messages the cap left out of this link's import (the line that says so). */
    historyLeft: () => history.left,

    async send(chat, message, { author = 'person', first = false } = {}) {
      const c = checkSendChat(chat);
      const m = checkOut(message);
      const who = author === 'rule' ? 'rule' : 'person';
      if (who === 'rule' && c.kind === 'group') throw new SendError('rejected', 'a rule never writes in a group');
      const done = sentByKey.get(m.key);
      if (done) return { externalId: done };
      if (sending.has(m.key)) return sending.get(m.key);
      const run = sendChain.then(async () => {
        if (state.state !== 'open' || !sock) throw new SendError('not-linked');
        const stored = typeof lastIn === 'function' ? await lastIn(c.thread) : null;
        const last = Math.max(lastInMem.get(c.thread) || 0, Number.isFinite(stored) ? stored : 0);
        // The one first message: a person's press, one person (the route's caps are features/grow.mjs).
        if (!canReply(last, now()) && !(first && who === 'person' && c.kind === 'direct' && !last)) throw new SendError('replies-only', 'he must write first: a QR number only replies, within 24 hours');
        const pace = pacer.check(who);
        if (!pace.ok) throw new SendError('pace', 'the hourly cap of this number', { retryAt: pace.retryAt });
        const content = contentFor(m, { mediaDir: media });
        const s = sock;
        await s.sendPresenceUpdate('composing', c.thread).catch(() => {});
        await sleep(typingMs(who, rand));
        if (sock !== s || state.state !== 'open') throw new SendError('not-linked');
        await s.sendPresenceUpdate('paused', c.thread).catch(() => {});
        const id = outId(number, m.key);
        threadOf.set(id, c.thread);
        pacer.take(who);
        let sent;
        try {
          sent = await s.sendMessage(c.thread, content, { messageId: id });
        } catch (e) {
          throw sendErrorOf(e);
        }
        const externalId = typeof sent?.key?.id === 'string' ? sent.key.id : id;
        threadOf.set(externalId, c.thread);
        sentByKey.set(m.key, externalId);
        return { externalId };
      });
      sending.set(m.key, run);
      sendChain = run.catch(() => {});
      try {
        return await run;
      } finally {
        sending.delete(m.key);
      }
    },

    async media(ref, { maxBytes = 25 * 1024 * 1024 } = {}) {
      const msg = messageOfRef(ref);
      if (!msg) throw new SendError('rejected', 'not a media ref of this number');
      const part = Object.values(msg.message)[0];
      if (Number.isSafeInteger(part.fileLength) && part.fileLength > maxBytes) throw new SendError('too-big');
      if (!sock || state.state !== 'open') throw new SendError('not-linked');
      const s = sock;
      let stream;
      try {
        stream = await B.downloadMediaMessage(msg, 'stream', {}, { logger: SILENT_LOGGER, reuploadRequest: (x) => s.updateMediaMessage(x) });
      } catch (e) {
        throw sendErrorOf(e);
      }
      const parts = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > maxBytes) {
          stream.destroy?.();
          throw new SendError('too-big');
        }
        parts.push(chunk);
      }
      return { type: typeof part.mimetype === 'string' && part.mimetype ? part.mimetype.slice(0, 120) : 'application/octet-stream', bytes: Buffer.concat(parts) };
    },

    async pair(phone) {
      const digits = pairPhone(phone);
      if (stopped) throw new SendError('not-linked', 'start the number first');
      if (auth?.linked()) throw new SendError('rejected', 'this number is linked already');
      pairing = { phone: digits };
      clock.restart();
      armExpiry();
      await ready.wait(PAIR_READY_MS);
      if (!sock) throw new SendError('not-linked');
      return { code: await requestCode(sock) };
    },

    async logout() {
      await leave(true);
      setState('ended', { reason: 'logged-out' });
    },
  };
  return t;
}

/** When the contact of `thread` on `number` last wrote, from the store (it outlives a restart of Desk). */
export const lastInOf = (store, number) => async (thread) => store.view(SYSTEM).get('SELECT last_in FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', number, thread)?.last_in ?? null;

/** The kind's module entry (src/desk/cli.mjs loadKinds): a QR number's transport. `store`: Desk's open store. */
export function createTransport({ number, kind = 'qr', store = null, ...rest } = {}) {
  if (kind !== 'qr') throw new Error('the QR way makes QR numbers only');
  return qrTransport({ number, ...(store ? { lastIn: lastInOf(store, number) } : {}), ...rest });
}
