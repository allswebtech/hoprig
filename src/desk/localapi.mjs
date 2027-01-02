// The local API between the dashboard and Desk, both directions, and the local key both prove
// themselves with.
//   to Desk         the dashboard calls Desk's local socket (paths.mjs deskSocket: a Unix socket in <state>/desk, a named
//                   pipe on Windows), plain HTTP over it. The public link never points at the socket.
//   to the dashboard Desk calls the dashboard's `/api/desk/*` routes on 127.0.0.1 (HOPRIG_DESK_DASHBOARD, set by the add-on
//                   when it starts Desk). These routes answer the local key only, never a browser's cookie.
// Every call carries the local key in the header LOCAL_HEADER; the side that answers compares it in constant time and
// refuses anything a browser sent (an Origin or Sec-Fetch-Site header). Bodies are JSON of at most LOCAL_LIMIT bytes and
// are checked against the route's shape on both sides (src/desk/shape.mjs): the caller checks the answer, the answerer
// the body. Customer text crosses only in `/api/desk/tia` (to be fenced there) and never in a tell or a push.
//
// The key: 32 random bytes as base64url in <config>/desk/local.key (paths.mjs localKeyFile, mode 600). The dashboard
// makes it when Desk is turned on (makeLocalKey) and Desk reads it (readLocalKey); never in a backup, never logged.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { replaceFile } from '../replacefile.mjs';
import { localKeyFile, deskSocket } from './paths.mjs';
import { checkShape, ShapeError } from './shape.mjs';

export const LOCAL_HEADER = 'x-hoprig-desk-key';
export const LOCAL_LIMIT = 256 * 1024;
export const LOCAL_TIMEOUT_MS = 15_000;
/** Tia's call takes longer: a model answers it (the dashboard's own limit for her call is shorter than this). */
export const TIA_TIMEOUT_MS = 120_000;
/** A recording of an hour takes minutes, and one is written down at a time. */
export const TRANSCRIBE_TIMEOUT_MS = 20 * 60_000;
/** An install of libraries takes longer than a look. */
export const INSTALL_TIMEOUT_MS = 10 * 60_000;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

const Person = { id: 'string:64', name: 'string:200' };
/** The shapes of both directions: `route` is "<METHOD> <path>", `body` null for a GET. */
export const RECORDS = Object.freeze({
  NumberState: { id: 'id', kind: 'string:20', label: 'string:60', state: 'enum:new|linking|open|retrying|ended|relink|token', phone: 'phone?' },
  TokenEnd: { number: 'id', at: 'ms' },
  PostCounts: { failed: 'int', drafts: 'int', scheduled: 'int' },
  TeamPerson: { ...Person, linked: 'bool' },
  ChatLine: { who: 'enum:contact|person|rule|phone', at: 'ms', text: 'string:4000' },
  Answer: { id: 'string:64', text: 'string:4000' },
});

/** Dashboard → Desk, over Desk's local socket. */
export const TO_DESK = Object.freeze({
  /** Desk's state for the Add-ons row, the Needs-you row and `hoprig desk`. */
  'GET /local/status': {
    body: null,
    answer: { schema: 'int', numbers: ['NumberState'], waiting: 'int', rulesToApprove: 'int', tokenEnds: ['TokenEnd'], posts: 'PostCounts?' },
  },
  /** Open Desk: a one-use ticket that signs the owner in within 60 s (the page takes it from the address's #fragment). */
  'POST /local/ticket': { body: {}, answer: { ticket: 'string:64', expiresAt: 'ms' } },
  /** Backup group `desk`: a copy of the store made while Desk runs (paths.mjs backupCopyDir); the dashboard seals it and deletes the copy. */
  'POST /local/backup': { body: {}, answer: { file: 'string:4000', bytes: 'int' } },
  /** After a restore: every QR number is marked "Link WhatsApp again" (its link is never in a backup). */
  'POST /local/restored': { body: {}, answer: { relink: 'int' } },
  /**
   * `hoprig desk link`: without `number`, a new QR number starts linking (with `phone`, by the 8-character pairing code);
   * with it, that number's state now. The QR string and the code are the owner's, on his own terminal: never stored.
   */
  'POST /local/link': {
    body: { number: 'id?', phone: 'phone?' },
    answer: { number: 'id', state: 'enum:linking|qr|code|open|ended', qr: 'string:2000?', code: 'string:16?' },
  },
  /** `hoprig desk unlink <number>`: logged out on WhatsApp, its keys deleted, its chats kept as history. */
  'POST /local/unlink': { body: { number: 'id' }, answer: { state: 'enum:unlinked|unknown' } },
  /**
   * `hoprig desk api-check [off]`: the owner allows Connect the WhatsApp API on Desk's temporary address, for a check
   * (Desk's memory only, until that address changes); `on: false` ends it. `custom`: Desk has the Custom public link
   * and needs no allowance; `none`: Desk has no temporary address now.
   */
  'POST /local/api-check': { body: { on: 'bool' }, answer: { state: 'enum:on|off|custom|none', url: 'string:2000?' } },
  /** `hoprig desk export`: one JSON file of a contact or of all, inside `<state>/desk` (the command copies it out and deletes it). */
  'POST /local/export': { body: { contact: 'id?' }, answer: { file: 'string:4000', bytes: 'int' } },
});

/** Desk → dashboard, on 127.0.0.1 at HOPRIG_DESK_DASHBOARD. */
export const TO_DASHBOARD = Object.freeze({
  /**
   * Tia's call, made by the dashboard (tiaCall: no tools, her empty folder, her provider and daily limit). Desk sends
   * the parts; the dashboard fences the chat (fenceData) and puts the business note and the answers first. `text` is her
   * raw answer: Desk parses it strictly. `resting`: her daily limit is reached.
   */
  'POST /api/desk/tia': {
    // `ask`: what the team member asks for at an Assist door (assist/prompt.mjs).
    body: { door: 'enum:draft|pick|propose|card|translate|write', business: 'string:8000', answers: ['Answer'], chat: ['ChatLine'], ask: 'string:4000?' },
    answer: { state: 'enum:ok|resting|failed', text: 'string:8000?', costMicros: 'int?' },
  },
  /**
   * The words of a voice note, by this computer's Speech to text tool (Desk may start no program). The dashboard reads
   * the file of that message in Desk's media folder, so Desk names no path. `off`: the tool is not added, or ffmpeg is
   * missing. `text` is empty when no speech was heard.
   */
  'POST /api/desk/transcribe': {
    body: { message: 'id' },
    answer: { state: 'enum:ok|off|failed', text: 'text?', lang: 'string:10?' },
  },
  /**
   * Tell a person of the team on his linked Telegram chat, in fixed words of one closed kind the owner approved, with Desk's link
   * and nothing of a customer. `held`: the owner has not approved that class for him; `unlinked`: he has no chat.
   */
  'POST /api/desk/tell': {
    body: { person: 'string:64', kind: 'enum:chat-given|signin-link', link: 'string:2000' },
    answer: { state: 'enum:sent|held|unlinked|refused' },
  },
  /** A push to the owner's phones (event `desk`), words chosen by `kind`; `label` is the number's own short label. */
  'POST /api/desk/push': {
    body: { kind: 'enum:chat-waits|link-ended|token-ends|token-ended|rule-proposed', count: 'int?', label: 'string:60?' },
    answer: { sent: 'bool' },
  },
  /** Make a task: one Work item through the Work token named Desk (the customer's words quoted in the note, as his). */
  'POST /api/desk/task': { body: { title: 'string:200', note: 'string:4000' }, answer: { id: 'string:100' } },
  /** The first email account: the mail libraries installed from their exact lock (mail/install.mjs). */
  'POST /api/desk/mail-libs': { body: {}, answer: { ok: 'bool', error: 'string:500?' } },
  /** The team's people (src/team/people.mjs), so the owner can add them to Desk: never a chat id or a token. */
  'GET /api/desk/people': { body: null, answer: { people: ['TeamPerson'] } },
  /** Desk's own public address (the Custom link's `<computer>-desk.<zone>`, or a temporary one), for sign-in links and Meta's callback. */
  'GET /api/desk/address': { body: null, answer: { url: 'string:2000?', kind: 'enum:custom|temporary|none' } },
});

const tableOf = (route) => (Object.hasOwn(TO_DESK, route) ? TO_DESK : Object.hasOwn(TO_DASHBOARD, route) ? TO_DASHBOARD : null);
const parts = (route) => {
  const [method, p] = route.split(' ');
  return { method, path: p };
};

/** The body of `route` checked (strict). */
export function checkBody(route, body) {
  const t = tableOf(route);
  if (!t) throw new ShapeError('route', `not a local route: ${route}`);
  if (t[route].body === null) {
    if (body !== undefined && body !== null) throw new ShapeError('body', 'a GET has no body');
    return null;
  }
  return checkShape(t[route].body, body ?? {}, 'body', RECORDS);
}
/** The answer of `route` checked (strict). */
export function checkAnswer(route, answer) {
  const t = tableOf(route);
  if (!t) throw new ShapeError('route', `not a local route: ${route}`);
  return checkShape(t[route].answer, answer, 'answer', RECORDS);
}

// ---- the key ----

/** The local key, made when there is none (the dashboard, at Turn on). → the key */
export function makeLocalKey(file = localKeyFile()) {
  const have = readLocalKey(file);
  if (have) return have;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const key = crypto.randomBytes(32).toString('base64url');
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${key}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
  return key;
}
/** The local key, or null when it is missing or not one. */
export function readLocalKey(file = localKeyFile()) {
  try {
    const k = fs.readFileSync(file, 'utf8').trim();
    return KEY_RE.test(k) ? k : null;
  } catch {
    return null;
  }
}
/** Constant-time comparison of two keys (their hashes, so neither the length nor a prefix shows). */
export function sameKey(given, key) {
  if (typeof given !== 'string' || typeof key !== 'string' || !KEY_RE.test(key)) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(a, b) && KEY_RE.test(given);
}

/** May this request be answered as a local call? The key matches and no browser sent it. */
export function localAllowed(req, key) {
  const h = req.headers || {};
  if (h.origin !== undefined || h['sec-fetch-site'] !== undefined || h['sec-fetch-mode'] !== undefined) return false;
  const given = Array.isArray(h[LOCAL_HEADER]) ? null : h[LOCAL_HEADER];
  return sameKey(given, key);
}

/** The JSON body of a request, at most LIMIT bytes. → the value (undefined when empty); throws { status } on a bad one. */
export function readJson(req, limit = LOCAL_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (status, why) => {
      if (done) return;
      done = true;
      reject(Object.assign(new Error(why), { status }));
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        fail(413, 'too large');
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('error', () => fail(400, 'read failed'));
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('not JSON'), { status: 400 }));
      }
    });
  });
}

/**
 * The answering side's whole step for one request: key, method and path, body read and checked. → { route, body } or
 * { status, error } to answer with (401 key, 404 route, 405, 413, 400). `table`: TO_DESK in Desk, TO_DASHBOARD in the dashboard.
 */
export async function takeLocal(table, req, key) {
  if (!localAllowed(req, key)) return { status: 401, error: 'not allowed' };
  const url = String(req.url || '').split('?')[0];
  const route = `${req.method} ${url}`;
  if (!Object.hasOwn(table, route)) return { status: Object.keys(table).some((r) => parts(r).path === url) ? 405 : 404, error: 'no such route' };
  try {
    const raw = table[route].body === null ? undefined : await readJson(req);
    return { route, body: checkBody(route, raw) };
  } catch (e) {
    return { status: e.status || 400, error: e instanceof ShapeError ? e.message : 'bad body' };
  }
}

/** Send a JSON answer of a local route (checked against its shape first: a wrong answer is a fault of ours, said as 500). */
export function answerLocal(res, route, answer) {
  let body;
  let status = 200;
  try {
    body = checkAnswer(route, answer);
  } catch {
    status = 500;
    body = { error: 'answer out of shape' };
  }
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

// ---- the calling side ----

async function call(route, body, { key, timeoutMs, socketPath = null, base = null }) {
  const { method, path: p } = parts(route);
  const sent = checkBody(route, body);
  const text = sent === null ? null : JSON.stringify(sent);
  const target = socketPath ? { socketPath, path: p } : (() => {
    const u = new URL(p, base);
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port, path: u.pathname };
  })();
  return new Promise((resolve, reject) => {
    const req = http.request({
      ...target,
      method,
      headers: { [LOCAL_HEADER]: key, accept: 'application/json', ...(text === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }) },
      timeout: timeoutMs,
    }, (res) => {
      readJson(res).then((v) => {
        if (res.statusCode !== 200) return reject(Object.assign(new Error(`local call ${route}: ${res.statusCode}`), { status: res.statusCode }));
        try {
          resolve(checkAnswer(route, v));
        } catch (e) {
          reject(e);
        }
      }, reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error(`local call ${route}: no answer in time`), { status: 504 })));
    req.on('error', reject);
    req.end(text ?? undefined);
  });
}

/** The dashboard calls Desk (TO_DESK). `socket`: deskSocket() by default. */
export function callDesk(route, body, { key, socket = deskSocket(), timeoutMs = LOCAL_TIMEOUT_MS } = {}) {
  if (!Object.hasOwn(TO_DESK, route)) return Promise.reject(new Error(`not a route to Inbox: ${route}`));
  return call(route, body, { key, timeoutMs, socketPath: socket });
}

/** The dashboard's address as Desk is given it: http on the loopback only. → a base URL or null. */
export function dashboardBase(env = process.env) {
  const v = env.HOPRIG_DESK_DASHBOARD;
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(u.hostname) || u.pathname !== '/' || u.search || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

const SLOW = { 'POST /api/desk/tia': TIA_TIMEOUT_MS, 'POST /api/desk/transcribe': TRANSCRIBE_TIMEOUT_MS, 'POST /api/desk/mail-libs': INSTALL_TIMEOUT_MS };

/** Desk calls the dashboard (TO_DASHBOARD). `base`: dashboardBase() by default. */
export function callDashboard(route, body, { key, base = dashboardBase(), timeoutMs = SLOW[route] ?? LOCAL_TIMEOUT_MS } = {}) {
  if (!Object.hasOwn(TO_DASHBOARD, route)) return Promise.reject(new Error(`not a route to the dashboard: ${route}`));
  if (!base) return Promise.reject(new Error('the dashboard\'s address is not set (HOPRIG_DESK_DASHBOARD)'));
  return call(route, body, { key, timeoutMs, base });
}
