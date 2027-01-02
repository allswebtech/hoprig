// The transport of one WhatsApp Cloud API number (kind 'api'): Desk's transport contract (src/desk/transport.mjs) over
// Meta's Graph API (graph.mjs) and Meta's callback (hook.mjs). Its keys come from the number's key file (keys.mjs).
//
//   start(onEvent)   reads the key file and asks Meta for the number: `linked` with its phone and name; no keys or a
//                    refused token: `ended` (token, relink); Meta not reached: `link` retrying, and again by itself
//   receive(payload) a webhook payload whose signature hook.mjs checked: its events, in order, each once; a change
//                    of another running number of the same app goes to that number (Meta posts every number of
//                    one app to the callback pasted last)
//   send(chat, msg)  text, a file or a template, after the rules this transport keeps itself, whatever its caller
//                    checked (a second wall): never while not linked, never to a group (the Cloud API cannot reach
//                    an ordinary group), free-form only inside the 24-hour window (window.mjs), a template only when
//                    Meta lists it as approved, the text exactly as given (no rendering, no splitting: past 4,096
//                    characters it is refused), and the same outbox key never twice
//   media(ref)       a message's media from Meta, within the limit
//   templates()      the approved templates Desk can fill (templates.mjs)
//   hook()           what hook.mjs needs for this number while it runs (checks with its app secret and verify token,
//                    and receive); null while stopped. The secrets stay in here.
// Error 190 at any call ends the number as "needs a new token": the store marks it, the owner pastes a new one,
// and the owner's phone is told (push `token-ended`). While it runs, every 6 hours, the transport proves its own
// callback address through the public link (selfcheck.mjs; push `link-ended` when that starts failing) and looks at
// its token's end date (push `token-ends` once a day from 7 days before).
//
// The window is read from the store when the server gives `lastInbound`; without it, from the messages this
// transport saw since it started, and a chat it has not seen goes to Meta, whose own wall refuses a free-form message
// outside the window (131047, said as window-closed). Desk's send route checks the window from the store first.
//
// A payload hook.mjs answered 200 to is first written to a file of its own (`queueDir`, paths.mjs hookQueueDir), and
// the file goes once every event of it was stored: a store that failed after the answer loses nothing, as Meta does
// not send again. A transport stopped before an event of it was stored refuses it, so its file stays. At start the
// files left are handed in again, oldest first (the store drops what it has by its id); one older than Meta's own 7
// days of retries goes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { callDashboard, readLocalKey } from '../localapi.mjs';
import { hookQueueDir, mediaDir } from '../paths.mjs';
import { SYSTEM } from '../store.mjs';
import { checkEvent, checkOut, checkSendChat, SendError, unsureSend } from '../transport.mjs';
import { CODES, GraphError, graphClient } from './graph.mjs';
import { sameText, signatureOk } from './hook.mjs';
import { readApiKeys } from './keys.mjs';
import { eventsOf, numberIdsOf } from './map.mjs';
import { needsNewToken, tokenNotice } from './check.mjs';
import { callbackFor, PROVE_EVERY_MS, proveAddress } from './selfcheck.mjs';
import { approvedTemplates, recordOf, sendPart } from './templates.mjs';
import { mayGo } from './window.mjs';

export const TEXT_MAX = 4096;
export const CAPTION_MAX = 1024;
const TEMPLATES_TTL_MS = 10 * 60 * 1000;
const KEEP = 20_000; // duplicate keys, outbox keys and sent ids remembered (Meta's retries come within days)
const PHONE = /^[1-9][0-9]{5,14}$/;
// Meta's media types and limits for a send (the Cloud API's supported media list)
const MEDIA_OUT = [
  { kind: 'image', types: ['image/jpeg', 'image/png'], max: 5 * 1024 * 1024, caption: true },
  { kind: 'sticker', types: ['image/webp'], max: 500 * 1024, caption: false },
  { kind: 'video', types: ['video/mp4', 'video/3gpp'], max: 16 * 1024 * 1024, caption: true },
  { kind: 'audio', types: ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'], max: 16 * 1024 * 1024, caption: false },
];
const DOCUMENT = { kind: 'document', max: 100 * 1024 * 1024, caption: true };

/** A Map that forgets its oldest entries past `max`. */
function remember(max = KEEP) {
  const m = new Map();
  return {
    has: (k) => m.has(k),
    get: (k) => m.get(k),
    set(k, v) {
      m.delete(k);
      m.set(k, v);
      while (m.size > max) m.delete(m.keys().next().value);
    },
  };
}

const retryAfter = (n) => Math.min(5 * 60 * 1000, 5000 * 2 ** n);
const DAY = 24 * 60 * 60 * 1000;
/** A queued payload older than Meta's own retries (7 days) is not handed in again. */
export const QUEUE_KEEP_MS = 7 * DAY;
const QUEUED = /^[0-9]{13}-[0-9a-f]{12}\.json$/;
let queueSeq = 0;

// The numbers running in this process: Meta's callback finds its number's hook here (parts.mjs), and the time each
// number's address was last proven (route `number-hook`, `proven`).
const running = new Map();
const provenAt = new Map();
// Meta's number id → its running transport and its app secret (held in this process only, as the transport holds it): a
// payload is handed on only to a number of the app that signed it.
const byMetaId = new Map();
/** The hook of number `number` while its transport runs, else null. */
export const runningHook = (number) => running.get(number)?.hook() ?? null;
/** When number `number`'s callback address was last proven (ms), or null. */
export const proven = (number) => provenAt.get(number) ?? null;

/**
 * May the failed send call have delivered the message? No when it never left this computer, or when Meta answered with a
 * refusal; yes for a lost, broken or unreadable answer and for Meta's own faults (Graph has no idempotency key).
 */
function mayHaveGone(e) {
  if (!(e instanceof GraphError)) return true;
  if (e.left === false || e.status === 429 || CODES.pace.has(e.code)) return false;
  if (e.status === 0) return e.code === null;
  return e.status >= 500 || e.status < 300 || CODES.later.has(e.code);
}

/**
 * A transport for Desk number `number`. For the tests and Desk's server: `keys` (else the key file), `base` and
 * `fetch` (a fake Graph), `now`, `setTimer`/`clearTimer`, `mediaRoot`; and from the store: `lastInbound(thread)` (the
 * customer's last message, ms or null) and `phoneOf(thread)` (his phone when known), both optional. `address()`: Desk's
 * public address (the dashboard's `GET /api/desk/address`), `push(body)`: the dashboard's `POST /api/desk/push`, `prove`:
 * selfcheck.mjs proveAddress; without `address` no self-check runs. `allowTemporary(address)`: Desk's server's answer
 * whether the owner allowed the temporary address for a check (server.mjs allowsTemporary); without it, never.
 */
export function apiTransport({ number, keys = null, base, fetch, now = Date.now, lastInbound = null, phoneOf = null, mediaRoot = mediaDir(), setTimer = setTimeout, clearTimer = clearTimeout, address = null, prove = proveAddress, push = null, queueDir = null, allowTemporary = null } = {}) {
  let k = null;
  let graph = null;
  let onEvent = null;
  let st = { state: 'off', since: now() };
  let chain = Promise.resolve(); // the events to Desk, one at a time
  let inbox = Promise.resolve(); // the payloads from the hook, one at a time (each then emits on `chain`)
  let timer = null;
  let tries = 0;
  let tpl = null; // { at, list } of Meta's template entries
  let checkTimer = null;
  let addressOk = true; // the last proof passed (a push only when it starts failing)
  let remindedAt = null; // the last token-ends push (once a day)
  const seen = remember();
  const sentKeys = remember();
  const sentThread = remember();
  const inflight = new Map();
  const lastIn = remember();
  const phones = remember();

  const setState = (state, extra = {}) => {
    st = { state, since: now(), ...extra };
  };
  /** One event to Desk, checked, after every event before it. `kept`: one of a payload, refused once stopped (its file stays). */
  const emit = (ev, { kept = false } = {}) => {
    const checked = checkEvent({ number, at: now(), ...ev });
    const step = chain.then(() => {
      if (onEvent) return onEvent(checked);
      if (kept) throw new Error('the transport stopped before this event was stored');
      return undefined;
    });
    chain = step.catch(() => {});
    return step;
  };
  const tell = async (body) => {
    if (!push) return;
    try {
      await push(body);
    } catch {
      // the owner's phone is told when the dashboard is there; the number's state shows it on the page anyway
    }
  };
  const endToken = async (code = null) => {
    if (st.state === 'ended') return;
    setState('ended', { reason: 'token' });
    await emit({ type: 'ended', reason: 'token', code, relink: true });
    await tell({ kind: 'token-ended' });
  };

  /** One round of the 6-hourly check: the callback address proven, the token's end date looked at. */
  async function check() {
    checkTimer = null;
    if (!k || st.state === 'off') return;
    let r;
    try {
      const a = await address();
      const cb = callbackFor(a, number, { allowTemporary: typeof allowTemporary === 'function' && allowTemporary(a) === true });
      r = cb.url ? await prove({ url: cb.url, verifyToken: k.verifyToken, now }) : { ok: false, at: now(), why: cb.why };
    } catch {
      r = { ok: false, at: now(), why: 'the self-check failed' };
    }
    if (st.state === 'off') return;
    if (r.ok) provenAt.set(number, r.at);
    if (!r.ok && addressOk) await tell({ kind: 'link-ended' });
    addressOk = r.ok;
    const notice = tokenNotice(k.tokenEnds, now());
    if ((notice.state === 'soon' || notice.state === 'ended') && (remindedAt === null || now() - remindedAt >= DAY)) {
      remindedAt = now();
      await tell({ kind: 'token-ends' });
    }
    if (st.state !== 'off') {
      checkTimer = setTimer(() => check(), PROVE_EVERY_MS);
      checkTimer?.unref?.();
    }
  }

  async function connect() {
    timer = null;
    if (!graph) return;
    let n;
    try {
      n = await graph.get(`/${k.phoneNumberId}`, { fields: 'display_phone_number,verified_name' });
    } catch (e) {
      if (!graph) return;
      if (needsNewToken(e)) return endToken(e.code);
      if (e instanceof GraphError && (e.status === 0 || e.status >= 500 || CODES.later.has(e.code) || CODES.pace.has(e.code))) {
        const ms = retryAfter(tries);
        tries += 1;
        const retryAt = now() + ms;
        setState('retrying', { retryAt, reason: 'meta-unreached' });
        timer = setTimer(() => connect().catch(() => {}), ms); // a store that failed is the server's to log
        timer?.unref?.();
        return emit({ type: 'link', state: 'retrying', retryAt });
      }
      setState('ended', { reason: 'refused' });
      return emit({ type: 'ended', reason: 'changed', code: e instanceof GraphError && Number.isSafeInteger(e.code) ? e.code : null, relink: true });
    }
    tries = 0;
    const digits = typeof n.display_phone_number === 'string' ? n.display_phone_number.replace(/[^0-9]/g, '') : '';
    const phone = PHONE.test(digits) ? digits : null;
    const name = typeof n.verified_name === 'string' && n.verified_name.trim() ? n.verified_name.trim().slice(0, 200) : null;
    setState('open', phone ? { phone } : {});
    return emit({ type: 'linked', self: { externalId: k.phoneNumberId, phone, name }, phone, name });
  }

  /** A Graph failure of a send → the contract's SendError (190 also ends the number). */
  async function refusal(e) {
    if (e instanceof SendError) return e;
    if (!(e instanceof GraphError)) return new SendError('network', 'the send failed');
    if (needsNewToken(e)) {
      await endToken(e.code);
      return new SendError('token', 'Meta refused the token: paste a new one');
    }
    if (e.code === 'too-big') return new SendError('too-big');
    if (e.code === 'not-meta') return new SendError('rejected', e.message);
    if (CODES.window.has(e.code)) return new SendError('window-closed', 'the 24-hour window is closed: send a template');
    if (CODES.pace.has(e.code) || e.status === 429) return new SendError('pace', 'Meta asks to send more slowly');
    if (e.status === 0 || e.status >= 500 || CODES.later.has(e.code)) return new SendError('network', 'Meta could not take it now');
    return new SendError('rejected', `Meta refused the message (${e.code ?? e.status})`);
  }

  async function rawTemplates() {
    if (!graph || !k.businessId) return [];
    if (tpl && now() - tpl.at < TEMPLATES_TTL_MS) return tpl.list;
    const list = await approvedTemplates(graph, k.businessId);
    tpl = { at: now(), list };
    return list;
  }

  /** The file part of a send: uploaded to Meta from Desk's media folder only. */
  async function mediaPart(media, caption) {
    const root = path.resolve(mediaRoot) + path.sep;
    const want = path.resolve(media.path);
    let real;
    try {
      real = fs.realpathSync(want);
    } catch {
      throw new SendError('rejected', 'the file is not there');
    }
    let realRoot;
    try {
      realRoot = fs.realpathSync(mediaRoot) + path.sep;
    } catch {
      realRoot = root;
    }
    if (!want.startsWith(root) || !real.startsWith(realRoot)) throw new SendError('rejected', 'a file is sent only from Inbox media folder');
    const type = media.type.toLowerCase().split(';')[0].trim();
    const how = MEDIA_OUT.find((x) => x.types.includes(type)) || DOCUMENT;
    if (caption && !how.caption) throw new SendError('rejected', `${how.kind} takes no caption on WhatsApp`);
    if (caption && caption.length > CAPTION_MAX) throw new SendError('too-big', 'the caption is longer than 1,024 characters');
    const size = fs.statSync(real).size;
    if (size > how.max) throw new SendError('too-big');
    const name = media.name || path.basename(real);
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', type);
    form.set('file', new Blob([fs.readFileSync(real)], { type }), name);
    const up = await graph.upload(`/${k.phoneNumberId}/media`, form);
    if (typeof up.id !== 'string' || !/^[0-9]{1,40}$/.test(up.id)) throw new SendError('rejected', 'Meta took no file');
    return { type: how.kind, [how.kind]: { id: up.id, ...(caption ? { caption } : {}), ...(how.kind === 'document' ? { filename: name } : {}) } };
  }

  async function sendOnce(c, m) {
    if (!m.template && (lastInbound || lastIn.has(c.thread))) {
      const fromStore = lastInbound ? await lastInbound(c.thread) : null;
      const last = Math.max(Number(fromStore) || 0, lastIn.get(c.thread) || 0) || null;
      if (!mayGo({ template: false, lastIn: last, now: now() })) throw new SendError('window-closed', 'the 24-hour window is closed: send a template');
    }
    const phone = (phoneOf && (await phoneOf(c.thread))) || phones.get(c.thread) || (PHONE.test(c.thread) ? c.thread : null);
    const to = phone && PHONE.test(phone) ? { to: phone } : { recipient: c.thread };
    let what;
    if (m.template) {
      const t = (await rawTemplates()).find((x) => x.name === m.template.name && x.language === m.template.language);
      if (!t) throw new SendError('rejected', 'not an approved template of this number');
      try {
        what = { type: 'template', template: sendPart(t, m.template.params) };
      } catch (e) {
        throw new SendError('rejected', e.message);
      }
    } else if (m.media) {
      what = await mediaPart(m.media, m.body || null);
    } else {
      if (m.body.length > TEXT_MAX) throw new SendError('too-big', 'longer than 4,096 characters');
      what = { type: 'text', text: { preview_url: false, body: m.body } };
    }
    let r;
    try {
      r = await graph.post(`/${k.phoneNumberId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', ...to, ...what, ...(m.replyTo && !m.template ? { context: { message_id: m.replyTo } } : {}) });
    } catch (e) {
      throw mayHaveGone(e) ? unsureSend() : e;
    }
    const externalId = r?.messages?.[0]?.id;
    if (typeof externalId !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(externalId)) throw unsureSend('Meta gave no message id: look before sending it again');
    sentKeys.set(m.key, externalId);
    sentThread.set(externalId, c.thread);
    return { externalId };
  }

  /** The payload in a file of its own until it is stored (null without a queue, or when it could not be written). */
  function keep(payload) {
    if (!queueDir) return null;
    try {
      fs.mkdirSync(queueDir, { recursive: true, mode: 0o700 });
      queueSeq = (queueSeq + 1) % 0x10000;
      const file = path.join(queueDir, `${String(now()).padStart(13, '0')}-${queueSeq.toString(16).padStart(4, '0')}${crypto.randomBytes(4).toString('hex')}.json`);
      fs.writeFileSync(file, JSON.stringify(payload), { mode: 0o600, flag: 'wx' });
      return file;
    } catch {
      return null; // the payload still goes on; only its copy is missing
    }
  }
  /** The payloads left from before, oldest first; one past QUEUE_KEEP_MS or not readable goes. */
  function queued() {
    let names = [];
    try {
      names = fs.readdirSync(queueDir).filter((n) => QUEUED.test(n)).sort();
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      const file = path.join(queueDir, n);
      try {
        if (now() - Number(n.slice(0, 13)) > QUEUE_KEEP_MS) throw new Error('too old');
        out.push({ file, payload: JSON.parse(fs.readFileSync(file, 'utf8')) });
      } catch {
        fs.rmSync(file, { force: true });
      }
    }
    return out;
  }

  async function handle(payload) {
    if (!k) throw new Error('the transport was never started');
    const r = eventsOf(payload, { number, phoneNumberId: k.phoneNumberId, now: now() });
    if (r.templatesChanged) tpl = null;
    for (let i = 0; i < r.events.length; i += 1) {
      const key = r.keys[i];
      if (seen.has(key)) continue;
      const ev = r.events[i];
      if (ev.type === 'message') {
        lastIn.set(ev.chat.thread, Math.max(lastIn.get(ev.chat.thread) || 0, ev.message.at));
        if (ev.chat.peer.phone) phones.set(ev.chat.thread, ev.chat.peer.phone);
      } else if (ev.type === 'status' && sentThread.has(ev.externalId)) {
        ev.thread = sentThread.get(ev.externalId);
      }
      await emit(ev, { kept: true });
      seen.set(key, true);
    }
  }

  return {
    kind: 'api',
    number,
    async start(cb) {
      onEvent = cb;
      k = keys || readApiKeys(number);
      if (!k) {
        setState('ended', { reason: 'no-keys' });
        return emit({ type: 'ended', reason: 'token', code: null, relink: true });
      }
      graph = graphClient({ token: k.token, appSecret: k.appSecret, ...(base ? { base } : {}), ...(fetch ? { fetch } : {}) });
      setState('connecting');
      running.set(number, this);
      byMetaId.set(String(k.phoneNumberId), { t: this, appSecret: k.appSecret });
      await connect();
      if (queueDir) for (const f of queued()) this.receive(f.payload, { file: f.file }).catch(() => {});
      this.checked = address ? check() : Promise.resolve();
    },
    /** The first self-check's promise (resolved at once when none runs). */
    checked: Promise.resolve(),
    async stop() {
      if (timer) clearTimer(timer);
      if (checkTimer) clearTimer(checkTimer);
      timer = null;
      checkTimer = null;
      if (running.get(number) === this) running.delete(number);
      if (k && byMetaId.get(String(k.phoneNumberId))?.t === this) byMetaId.delete(String(k.phoneNumberId));
      graph = null;
      onEvent = null;
      setState('off');
    },
    status: () => ({ ...st }),
    receive(payload, { file = null, routed = false } = {}) {
      if (!file && !routed && k) {
        for (const id of numberIdsOf(payload)) {
          const other = id !== String(k.phoneNumberId) ? byMetaId.get(id) : null;
          if (other && other.t !== this && other.appSecret === k.appSecret) other.t.receive(payload, { routed: true }).catch(() => {});
        }
      }
      const kept = file || keep(payload);
      const step = inbox.then(() => handle(payload)).then(() => {
        if (kept) fs.rmSync(kept, { force: true });
      });
      inbox = step.catch(() => {});
      return step;
    },
    hook() {
      if (st.state === 'off' || !k) return null;
      const secret = k.appSecret;
      const verify = k.verifyToken;
      return { checkSignature: (raw, header) => signatureOk(raw, header, secret), checkVerifyToken: (given) => sameText(given, verify), receive: (p) => this.receive(p) };
    },
    async send(chat, message) {
      let c;
      let m;
      try {
        c = checkSendChat(chat);
        m = checkOut(message);
      } catch {
        throw new SendError('rejected', 'not a message Inbox can send');
      }
      if (st.state !== 'open' || !graph) throw new SendError('not-linked');
      if (c.kind !== 'direct') throw new SendError('rejected', 'the WhatsApp API reaches no ordinary group');
      if (sentKeys.has(m.key)) return { externalId: sentKeys.get(m.key) };
      if (inflight.has(m.key)) return inflight.get(m.key);
      const p = sendOnce(c, m).catch(async (e) => {
        throw await refusal(e);
      });
      inflight.set(m.key, p);
      try {
        return await p;
      } finally {
        inflight.delete(m.key);
      }
    },
    async media(ref, { maxBytes = 25 * 1024 * 1024 } = {}) {
      if (!graph) throw new SendError('not-linked');
      if (typeof ref !== 'string' || !/^[0-9]{1,40}$/.test(ref)) throw new SendError('rejected', 'not a media id of Meta');
      try {
        return await graph.download(ref, { maxBytes });
      } catch (e) {
        throw await refusal(e);
      }
    },
    async templates() {
      try {
        return (await rawTemplates()).map(recordOf);
      } catch (e) {
        throw await refusal(e);
      }
    },
  };
}

/**
 * What Desk's server loads (src/desk/cli.mjs KIND_MODULES): a transport of the api kind for `number`, which tells the
 * dashboard (pushes) and asks it for Desk's public address over the local API with the local key.
 */
export function createTransport({ number, kind = 'api', store = null, ...opts }) {
  if (kind !== 'api') throw new Error('this module makes the api kind only');
  const local = (route, body) => {
    const key = readLocalKey();
    if (!key) return Promise.reject(new Error('no local key'));
    return callDashboard(route, body, { key });
  };
  return apiTransport({
    number,
    address: () => local('GET /api/desk/address', null),
    push: (body) => local('POST /api/desk/push', body),
    queueDir: hookQueueDir(number),
    ...(store ? { lastInbound: lastInboundOf(store, number), phoneOf: phoneOf(store, number) } : {}),
    ...opts,
  });
}

/** When the customer of `thread` last wrote on API number `number`, from the store (it outlives a restart of Desk). */
export const lastInboundOf = (store, number) => (thread) =>
  store.view(SYSTEM).get('SELECT last_in FROM chat WHERE number_id = ? AND thread = ? AND number_id IN (SELECT id FROM seen)', number, thread)?.last_in ?? null;
/** The customer's phone for `thread` (his business-scoped user id) on API number `number`, when Meta ever sent it. */
export const phoneOf = (store, number) => (thread) =>
  store.view(SYSTEM).get('SELECT phone FROM identity WHERE number_id = ? AND external_id = ? AND phone IS NOT NULL AND number_id IN (SELECT id FROM seen)', number, thread)?.phone ?? null;
