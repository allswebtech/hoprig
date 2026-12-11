// The private proxy: a listener of its own, on this computer's loopback only, that shows a project's dev server to the
// signed-in owner and to nobody else. It is never the dashboard's listener, and it never serves a dashboard route.
//
//   entry   { id, origin: 'https://<preview host>', port: <the dev server's port>, target?: '127.0.0.1' | '::1',
//             ancestors?: [origins that may frame the page] }
//   Routing is by the Host header (the name of the entry's origin). An unknown name is a plain 404.
//   local   { id, local: true, port, ... }: a preview opened on the computer itself. It has a listener of its own on
//           127.0.0.1 (local(id) gives its port, kept for the dashboard's life: the same address after Stop and Start).
//           A request there is that preview's, if its Host is a loopback name with that port (else 404: a page that
//           rebinds its own name to this computer is refused). Its ticket names the loopback name (the one the
//           dashboard page is NOT on: the dashboard's cookie never goes there); the cookie is for that name and port
//           only (hoprig_pv_<port>, so two local previews on one name keep their own; hoprig_pvf_<port> holds the same
//           sign-in partitioned, for the frame beside the chat, which is another site).
//   /__hoprig/enter?t=<ticket>   the one path kept for itself: a ticket the dashboard made becomes the cookie
//                                hoprig_pv (HttpOnly, host-only, 12 hours), then a redirect to /.
//   /__hoprig/state              behind the same cookie: { state: 'starting' | 'ready' | 'stopped' } (the waiting page asks)
//   a manifest without cookies   a fixed stand-in (a browser asks for it with credentials "omit"): nothing of the project
//   everything else              needs that cookie, else the private page (401; a websocket upgrade 401). Writes and
//                                websockets also need no Origin, or the preview's own: a page of another preview on the
//                                same domain is the same site, so the cookie would travel with its requests.
//   what goes on to the program   src/preview/rewrite.mjs (local Host and Origin; no Hoprig cookie, no forwarding)
//
// The tickets and cookies are src/preview/gate.mjs (hashes only). A stopped preview shows "not running" and its cookies
// are dead; started again it needs a new ticket. While a preview is STARTING (`status`, the runner's state: its kind's
// readiness rule not met yet) nothing is passed on to it: a signed-in page load gets the waiting page (it reloads itself
// once at Ready), everything else 503 with Retry-After, so no browser keeps an answer of a half-built app (a Flutter
// app's empty module list while it builds left a tab white for ever). Answers are streamed as they come (no limit in time: a stream or a
// hot-reload socket stays open as long as the page wants).
import crypto from 'node:crypto';
import http from 'node:http';
import { RateLimiter, hostName, parseCookies } from '../server/auth.mjs';
import { forwardedVisitor } from '../server/security.mjs';
import { otherLoopback } from '../machines/forward.mjs';
import { Gate, COOKIE_MS } from './gate.mjs';
import { STATE_PATH, notAnsweringPage, notFoundPage, notRunningPage, pageHeaders, privatePage, tooManyPage, waitingHeaders, waitingPage } from './pages.mjs';
import { DEBUG_LINK_MAX, debugLinkHere, mayCarryDebugLink, requestHeaders, responseHeaders } from './rewrite.mjs';

export const COOKIE = 'hoprig_pv';
// An entry reached through a forward (a preview of another computer): `appPort` is the program's own port there, which
// it sees in Host and Origin (rewrite.mjs appPortOf); `port` is where the proxy connects (the forward on this loopback).
const appPort = (e) => {
  if (e.appPort === undefined) return { appPort: undefined };
  if (!Number.isInteger(e.appPort) || e.appPort < 1 || e.appPort > 65535) throw new Error('the program\'s own port is a number from 1 to 65535');
  return { appPort: e.appPort };
};
export const ENTER = '/__hoprig/enter';

const originHost = (origin) => {
  let u;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  return u;
};
const hostOnly = (h) => hostName(h);
const STAND_IN_MANIFEST = JSON.stringify({ name: 'Preview', display: 'browser' });
/** A page load of the browser (a tab or a frame), not a script, picture or fetch of a page. */
const navigation = (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const dest = req.headers['sec-fetch-dest'];
  if (dest !== undefined) return dest === 'document' || dest === 'iframe' || dest === 'frame';
  return /text\/html/i.test(String(req.headers.accept || ''));
};

export class PreviewProxy {
  /** status(previewId) → { state: 'starting' | 'ready' | 'stopped', name, kind, seconds, about } or null (ready).
   *  keep: { get(id), set(id, port) } where each local preview's port is kept (store.mjs), so a restart takes it again. */
  constructor({ gate = new Gate(), limiter = new RateLimiter({ perIp: 5, global: 30 }), status = () => null, keep = null } = {}) {
    Object.assign(this, { gate, limiter, status, keep });
    this.byHost = new Map(); // host name -> entry (+ running)
    this.byId = new Map();
    this.sockets = new Set();
    this.server = this.#serve();
    this.port = null;
    this.locals = new Map(); // local preview id -> { server, port, wait }
    this.byListen = new Map(); // a local listener's port -> its preview id
  }

  #serve(local = null) {
    const server = http.createServer((req, res) => this.#request(req, res, local).catch(() => this.#fail(res)));
    server.requestTimeout = 0; // a streamed upload or answer has no time limit
    server.timeout = 0;
    server.on('upgrade', (req, socket, head) => this.#upgrade(req, socket, head, local).catch(() => socket.destroy()));
    server.on('clientError', (_e, socket) => socket.writable && socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
    server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    return server;
  }

  /** The port of the local preview `id`'s own listener on 127.0.0.1 (made the first time, then kept). Its last port
   *  (keep.get) is asked for first, so a tab opened before a restart still reaches it; a held one: a new port. */
  local(id) {
    if (typeof id !== 'string' || !id) return Promise.reject(new Error('a preview needs an id'));
    const had = this.locals.get(id);
    if (had) return had.wait;
    const box = { id, server: this.#serve(id), port: null };
    const kept = this.keep ? this.keep.get(id) : null;
    const usable = Number.isInteger(kept) && kept !== this.port && !this.byListen.has(kept);
    const at = (port) => new Promise((resolve, reject) => {
      const onError = (e) => reject(e);
      box.server.once('error', onError);
      box.server.listen(port, '127.0.0.1', () => {
        box.server.off('error', onError);
        resolve(box.server.address().port);
      });
    });
    box.wait = (usable ? at(kept).catch((e) => (e && e.code === 'EADDRINUSE' ? at(0) : Promise.reject(e))) : at(0)).then((port) => {
      box.port = port;
      this.byListen.set(port, id);
      if (this.keep && port !== kept) {
        try {
          this.keep.set(id, port);
        } catch { /* not kept: a new port after the next restart */ }
      }
      return port;
    }, (e) => {
      this.locals.delete(id);
      throw e;
    });
    this.locals.set(id, box);
    return box.wait;
  }

  /** Listen on this computer's loopback only. `port` 0 asks the system. → { port } */
  listen(port = 0, host = '127.0.0.1') {
    if (host !== '127.0.0.1' && host !== '::1') throw new Error('the preview proxy listens on this computer only');
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.off('error', reject);
        this.port = this.server.address().port;
        resolve({ port: this.port });
      });
    });
  }

  get listening() {
    return this.server.listening;
  }

  /** Show a preview. It runs from now on; a second add of the same id (started again) ends the cookies of the last run. */
  add(e) {
    if (!e || typeof e.id !== 'string' || !e.id) throw new Error('a preview needs an id');
    if (e.local === true) return this.#addLocal(e);
    const u = originHost(e && e.origin);
    if (!u) throw new Error('the origin must be an http or https address');
    if (!Number.isInteger(e.port) || e.port < 1 || e.port > 65535) throw new Error('the port is a number from 1 to 65535');
    if (e.port === this.port) throw new Error('that is the preview proxy\'s own port');
    if (e.target !== undefined && !['127.0.0.1', '::1'].includes(e.target)) throw new Error('the target is 127.0.0.1 or ::1');
    const host = hostOnly(u.host);
    const held = this.byHost.get(host);
    if (held && held.id !== e.id) throw new Error(`${host} is already another preview's`);
    const old = this.byId.get(e.id);
    // The same run on the same address (its port read from the output while it starts): the sign-in stays.
    if (old && old.running && !old.local && old.origin === u.origin) return Object.assign(old, { port: e.port, ...appPort(e), target: e.target || '127.0.0.1', pinned: e.target !== undefined });
    if (old) {
      this.byHost.delete(old.host);
      this.gate.end(e.id);
    }
    // of: the preview this address is of (a temporary address has an id of its own), for its state
    const entry = { id: e.id, of: typeof e.of === 'string' && e.of ? e.of : e.id, origin: u.origin, host, port: e.port, ...appPort(e), target: e.target || '127.0.0.1', pinned: e.target !== undefined, ancestors: [...(e.ancestors || [])], running: true };
    this.byHost.set(host, entry);
    this.byId.set(e.id, entry);
    return entry;
  }

  #addLocal(e) {
    const box = this.locals.get(e.id);
    if (!box || !box.port) throw new Error('a local preview needs its own listener first (local(id))');
    if (!Number.isInteger(e.port) || e.port < 1 || e.port > 65535) throw new Error('the port is a number from 1 to 65535');
    if (e.port === this.port || this.byListen.has(e.port)) throw new Error('that is one of the preview proxy\'s own ports');
    if (e.target !== undefined && !['127.0.0.1', '::1'].includes(e.target)) throw new Error('the target is 127.0.0.1 or ::1');
    const old = this.byId.get(e.id);
    if (old && old.running) return Object.assign(old, { port: e.port, ...appPort(e), target: e.target || '127.0.0.1', pinned: e.target !== undefined }); // the same run: the sign-in stays
    if (old) this.gate.end(e.id);
    const entry = { id: e.id, of: typeof e.of === 'string' && e.of ? e.of : e.id, local: true, listen: box.port, origin: null, host: null, port: e.port, ...appPort(e), target: e.target || '127.0.0.1', pinned: e.target !== undefined, ancestors: [...(e.ancestors || [])], running: true };
    this.byId.set(e.id, entry);
    return entry;
  }

  /** A local entry as one request on `hostHeader` sees it (its name and port), or null when that is not its address. */
  #localView(entry, hostHeader) {
    const h = String(hostHeader || '').toLowerCase();
    const m = /^(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})$/.exec(h);
    if (!m || Number(m[2]) !== entry.listen) return null;
    return this.#asLocal(entry, h);
  }

  #asLocal(entry, host) {
    return { ...entry, host, origin: `http://${host}`, cookie: `${COOKIE}_${entry.listen}`, frameCookie: `${COOKIE}f_${entry.listen}` };
  }

  /** The entry a request is for: on a local listener only its own preview (by its loopback names), else by Host. */
  #entryOf(req, local) {
    if (local) {
      const e = this.byId.get(local);
      return e && e.local ? this.#localView(e, req.headers.host) : null;
    }
    const host = hostOnly(req.headers.host);
    const e = host ? this.byHost.get(host) : null;
    return e && !e.local ? e : null;
  }

  /** The origin `origin` may frame preview `id` (the dashboard's own page that opened it). */
  frameBy(id, origin) {
    const e = this.byId.get(id);
    if (e && origin && !e.ancestors.includes(origin)) e.ancestors.push(origin);
  }

  /** Stopped: its name shows "not running", and every ticket and cookie of it is dead. */
  stop(id) {
    const e = this.byId.get(id);
    if (!e) return;
    e.running = false;
    this.gate.end(id);
  }

  /** Forgotten: its name is unknown again (404). */
  remove(id) {
    const e = this.byId.get(id);
    const box = this.locals.get(id);
    if (box) {
      this.locals.delete(id);
      if (box.port) this.byListen.delete(box.port);
      box.server.close();
      for (const s of this.sockets) if (s.localPort === box.port) s.destroy();
    }
    if (!e) return;
    this.gate.end(id);
    this.byId.delete(id);
    if (e.host) this.byHost.delete(e.host);
  }

  has(id) {
    return this.byId.has(id);
  }

  /**
   * The address that signs the owner in to a preview that starts or runs: a one-time ticket in it, or null. Dashboard
   * side only. A local preview's ticket is for one loopback name (`name`: 'localhost' or '127.0.0.1').
   */
  ticket(id, { name = null } = {}) {
    const e = this.byId.get(id);
    if (!e || !e.running) return null;
    if (e.local) {
      if (!['localhost', '127.0.0.1'].includes(String(name || '').toLowerCase())) return null; // its listener is on 127.0.0.1
      const v = this.#asLocal(e, `${String(name).toLowerCase()}:${e.listen}`);
      return `${v.origin}${ENTER}?t=${this.gate.ticket(id, v.host)}`;
    }
    return `${e.origin}${ENTER}?t=${this.gate.ticket(id, e.host)}`;
  }

  /** The loopback name a local preview is opened on from a dashboard page at `pageHost` (the other one), or null. */
  static localName(pageHost) {
    const h = String(pageHost || '').toLowerCase().replace(/^(\[[^\]]*\]|[^:]*)(:\d+)?$/, '$1');
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(h) ? otherLoopback(h) : null;
  }

  async close() {
    for (const e of this.byId.values()) this.gate.end(e.id);
    const all = [this.server, ...[...this.locals.values()].map((b) => b.server)];
    this.locals.clear();
    this.byListen.clear();
    await Promise.all(all.map((srv) => new Promise((resolve) => {
      if (!srv.listening) return resolve();
      srv.close(() => resolve());
    })));
    for (const s of this.sockets) s.destroy();
  }

  // ---- one request ----

  #fail(res) {
    if (res.headersSent) return res.destroy();
    this.#page(res, 500, notAnsweringPage());
  }

  #page(res, status, html, entry = null, extra = {}) {
    res.writeHead(status, { ...pageHeaders(entry ? entry.ancestors : []), ...extra });
    res.end(html);
  }

  /** The owner's cookie for `entry` on this request? */
  #signedIn(req, entry) {
    const jar = parseCookies(req.headers.cookie);
    if (this.gate.valid(jar[entry.cookie || COOKIE], entry.host) === entry.id) return true;
    return !!entry.frameCookie && this.gate.valid(jar[entry.frameCookie], entry.host) === entry.id;
  }

  /** A write or a websocket from another origin than the preview's own is not the page's own doing. */
  #sameSite(req, entry) {
    const o = req.headers.origin;
    if (o === undefined) return true; // a program on this computer, not a browser page
    const u = originHost(o);
    return !!u && u.host.toLowerCase() === originHost(entry.origin).host.toLowerCase();
  }

  /** How the preview of `entry` stands now: 'starting', 'ready' or 'stopped', with the waiting page's facts. */
  #phase(entry) {
    let st = null;
    try {
      st = this.status(entry.of);
    } catch {
      st = null;
    }
    const state = st && ['starting', 'ready', 'stopped'].includes(st.state) ? st.state : 'ready';
    return { ...(st || {}), state };
  }

  async #request(req, res, local = null) {
    // The Check on his own domain asks this: any host, no sign-in, no body, nothing of any project.
    if (!local && (req.method === 'GET' || req.method === 'HEAD') && String(req.url || '').split('?')[0] === '/__hoprig/ping') {
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Hoprig-Preview': '1', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    const entry = this.#entryOf(req, local);
    if (!entry) return this.#page(res, 404, notFoundPage());
    // A path that is no parseable address (//) is read as it was sent, as the public listener does: passed on, never a 500.
    const pathname = pathOf(req.url);
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (pathname === ENTER && get) return this.#enter(req, res, entry, new URL(req.url, 'http://x'));
    const asks = pathname === STATE_PATH && get;
    if (!asks && (pathname.startsWith('/__hoprig/') || pathname === '/__hoprig')) return this.#page(res, 404, notFoundPage(), entry);
    if (!entry.running) return this.#page(res, 503, notRunningPage(), entry);
    if (!this.#signedIn(req, entry)) {
      // A browser asks for a page's web app manifest WITHOUT cookies (credentials "omit" unless the page says
      // use-credentials): fixed bytes, nothing of the project, so a signed-in page shows no failed request for it.
      if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'manifest') {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(STAND_IN_MANIFEST);
      }
      return this.#page(res, 401, privatePage(), entry);
    }
    const now = this.#phase(entry);
    if (asks) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify({ state: now.state }));
    }
    if (now.state === 'stopped') return this.#page(res, 503, notRunningPage(), entry);
    if (now.state === 'starting') {
      if (navigation(req)) return this.#page(res, 503, req.method === 'HEAD' ? '' : waitingPage({ name: now.name, kind: now.kind, seconds: now.seconds, about: now.about }), null, waitingHeaders(entry.ancestors));
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '2', 'X-Content-Type-Options': 'nosniff' });
      return res.end('starting');
    }
    if (!get && !this.#sameSite(req, entry)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('cross-site request refused');
    }
    this.#forward(req, res, entry);
  }

  #enter(req, res, entry, url) {
    if (!entry.running) return this.#page(res, 503, notRunningPage(), entry);
    const ip = forwardedVisitor(req) || (req.socket && req.socket.remoteAddress) || '';
    if (this.limiter.retryAfter(ip, { overall: false }) > 0) return this.#page(res, 429, tooManyPage(), entry);
    const id = this.gate.redeem(url.searchParams.get('t'), entry.host);
    if (id !== entry.id) {
      this.limiter.fail(ip, { overall: false });
      return this.#page(res, 401, privatePage(), entry);
    }
    const secure = entry.origin.startsWith('https:');
    const value = this.gate.cookie(entry.id, entry.host);
    const cookies = [[`${entry.cookie || COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${COOKIE_MS / 1000}`, secure ? 'Secure' : ''].filter(Boolean).join('; ')];
    // The local way's frame beside the chat is another site: the same sign-in, partitioned to the page that framed it
    // (a browser treats a loopback name as secure, so Secure is kept there over plain http).
    if (entry.frameCookie) cookies.push([`${entry.frameCookie}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=None', 'Secure', 'Partitioned', `Max-Age=${COOKIE_MS / 1000}`].join('; '));
    res.writeHead(302, { Location: '/', 'Set-Cookie': cookies, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end();
  }

  /**
   * A program that listens on ::1 only (a typed command that binds "localhost" where it means ::1): when 127.0.0.1
   * refuses, ::1 once, and kept for the entry. Not when the target was given.
   */
  #otherTarget(entry, e) {
    if (!e || e.code !== 'ECONNREFUSED' || entry.pinned || entry.target !== '127.0.0.1') return null;
    const kept = this.byId.get(entry.id);
    if (kept) kept.target = '::1';
    return { ...entry, target: '::1' };
  }

  #forward(req, res, entry) {
    const plain = req.method === 'GET' || req.method === 'HEAD';
    const up = http.request({ host: entry.target, port: entry.port, method: req.method, path: req.url, headers: requestHeaders(req.headers, entry), agent: false });
    up.on('response', (pres) => {
      const headers = responseHeaders(pres.headers, entry, { ancestors: entry.ancestors });
      if (req.method === 'GET' && pres.statusCode === 200 && !pres.headers['content-encoding'] && mayCarryDebugLink(pathOf(req.url))) return this.#debugLink(pres, res, entry, headers);
      res.writeHead(pres.statusCode, pres.statusMessage, headers);
      res.flushHeaders();
      pres.pipe(res);
      pres.on('error', () => res.destroy());
    });
    up.on('error', (e) => {
      const again = plain && !res.headersSent ? this.#otherTarget(entry, e) : null;
      if (again) return this.#forward(req, res, again);
      if (!res.headersSent) this.#page(res, 502, notAnsweringPage(), entry);
      else res.destroy();
    });
    res.on('close', () => {
      if (!res.writableFinished) up.destroy();
    });
    if (plain) up.end(); // no body: it can be asked again of the other loopback address
    else req.pipe(up);
  }

  /** A Flutter app's bootstrap script, read whole (up to DEBUG_LINK_MAX) so its debug client connects through here. */
  #debugLink(pres, res, entry, headers) {
    const parts = [];
    let size = 0;
    pres.on('data', (c) => {
      size += c.length;
      if (size > DEBUG_LINK_MAX) return void (pres.destroy(), res.destroy());
      parts.push(c);
    });
    pres.on('error', () => res.destroy());
    pres.on('end', () => {
      const body = Buffer.from(debugLinkHere(Buffer.concat(parts).toString('utf8'), entry));
      const out = { ...headers, 'content-length': String(body.length) };
      delete out.etag; // the script is not the one the program's tag names
      res.writeHead(pres.statusCode, pres.statusMessage, out);
      res.end(body);
    });
  }

  // ---- a websocket (hot reload): checked once at the upgrade, then both sockets are piped ----

  async #upgrade(req, socket, head, local = null) {
    socket.on('error', () => {});
    const say = (status, text) => {
      if (socket.writable) socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`);
    };
    const entry = this.#entryOf(req, local);
    if (!entry) return say(404, 'Not Found');
    if (!entry.running) return say(503, 'Service Unavailable');
    if (!this.#signedIn(req, entry)) return say(401, 'Unauthorized');
    const now = this.#phase(entry).state;
    if (now !== 'ready') return say(503, 'Service Unavailable'); // nothing is passed on before Ready
    // A browser always sends Origin on a websocket: none means a program, which has no cookie of ours to send.
    if (!this.#sameSite(req, entry)) return say(403, 'Forbidden');
    this.#pipeUpgrade(req, socket, head, entry, say);
  }

  #pipeUpgrade(req, socket, head, entry, say) {
    const up = http.request({ host: entry.target, port: entry.port, method: 'GET', path: req.url, headers: requestHeaders(req.headers, entry, { upgrade: true }), agent: false });
    up.on('upgrade', (pres, psock, phead) => {
      psock.on('error', () => socket.destroy());
      socket.on('error', () => psock.destroy());
      socket.on('close', () => psock.destroy());
      psock.on('close', () => socket.destroy());
      let lines = `HTTP/1.1 ${pres.statusCode} ${pres.statusMessage}\r\n`;
      for (let i = 0; i < pres.rawHeaders.length; i += 2) lines += `${pres.rawHeaders[i]}: ${pres.rawHeaders[i + 1]}\r\n`;
      socket.write(`${lines}\r\n`);
      if (phead && phead.length) socket.write(phead);
      if (head && head.length) psock.write(head);
      psock.pipe(socket);
      socket.pipe(psock);
    });
    up.on('response', (pres) => {
      // The program did not upgrade: its plain answer, as it is, then the end.
      let lines = `HTTP/1.1 ${pres.statusCode} ${pres.statusMessage}\r\n`;
      for (let i = 0; i < pres.rawHeaders.length; i += 2) lines += `${pres.rawHeaders[i]}: ${pres.rawHeaders[i + 1]}\r\n`;
      socket.write(`${lines}Connection: close\r\n\r\n`);
      pres.pipe(socket);
    });
    up.on('error', (e) => {
      const again = this.#otherTarget(entry, e);
      if (again) return this.#pipeUpgrade(req, socket, head, again, say);
      say(502, 'Bad Gateway');
    });
    up.end();
  }
}

// ---- a PUBLIC preview: a listener of its own that serves one app and nothing else ----
//
// A preview on a quick tunnel is public (docs/PREVIEW.md "The link"): anyone who has the link opens the app, with no
// sign-in and no ticket. Its tunnel leads to a listener of its own on 127.0.0.1, which passes EVERY path and the
// hot-reload socket on to that one app's port, with the local Host and Origin (src/preview/rewrite.mjs, as for the
// private proxy): no route, page, socket or file of the dashboard is behind it. Hoprig's own answers there are only:
// the waiting page while the app starts (an address is given only once it answers), "not running" after Stop, and
// 204 to a request that carries the unit's own probe word in X-Hoprig-Probe (the unit asks, to know the tunnel
// reaches here; a word nobody else has). A request whose Host is not the tunnel's name is refused (404).
//
//   const p = await openPublic({ id, port?, status(), portOf(), origin? })   → p.listen (its port, kept for a restart)
//   p.origin = 'https://<words>.trycloudflare.com'      the tunnel's address, once it is known
//   p.probe                                             the probe word
//   p.visit() → { at, open }                            the last request and the sockets open now (the idle stop)
//   p.hint                                              { to }: the app sent the browser to a loopback address that is
//                                                       not its own port (it reads its own address from a setting)
//   await p.close()
export const PROBE_HEADER = 'x-hoprig-probe';
/** The path of a request's address; one that is no parseable address (//) as it was sent, without its query. */
const pathOf = (url) => {
  try {
    return new URL(url, 'http://x').pathname;
  } catch {
    return String(url || '').split('?')[0];
  }
};
const LOOPBACK_TO =/^(?:https?:)?\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::(\d+))?(?:[/?#]|$)/i;

export function openPublic({ id, port = 0, status = () => ({ state: 'ready' }), portOf, origin = null, now = Date.now }) {
  const sockets = new Set();
  const box = { id, origin, probe: crypto.randomBytes(18).toString('base64url'), listen: null, hint: null, lastAt: now(), open: 0 };
  const entryNow = () => {
    const p = portOf();
    return Number.isInteger(p) && box.origin ? { id, origin: box.origin, host: hostOnly(new URL(box.origin).host), port: p, target: '127.0.0.1', ancestors: [] } : null;
  };
  const ownHost = (req) => !!box.origin && hostOnly(req.headers.host) === hostOnly(new URL(box.origin).host);
  const phase = () => {
    let st = null;
    try {
      st = status();
    } catch { /* not known */ }
    return st && ['starting', 'ready', 'stopped'].includes(st.state) ? st : { state: 'ready' };
  };
  const page = (res, code, html) => {
    res.writeHead(code, pageHeaders([]));
    res.end(html);
  };
  const isProbe = (req) => typeof req.headers[PROBE_HEADER] === 'string' && req.headers[PROBE_HEADER] === box.probe;
  const forward = (req, res, entry) => {
    const up = http.request({ host: entry.target, port: entry.port, method: req.method, path: req.url, headers: requestHeaders(req.headers, entry), agent: false });
    up.on('response', (pres) => {
      const to = typeof pres.headers.location === 'string' ? LOOPBACK_TO.exec(pres.headers.location) : null;
      if (to && Number(to[2] || 80) !== entry.port) box.hint = { to: pres.headers.location };
      const headers = responseHeaders(pres.headers, entry, { ancestors: [] });
      if (req.method === 'GET' && pres.statusCode === 200 && !pres.headers['content-encoding'] && mayCarryDebugLink(pathOf(req.url))) {
        const parts = [];
        let size = 0;
        pres.on('data', (c) => {
          size += c.length;
          if (size > DEBUG_LINK_MAX) return void (pres.destroy(), res.destroy());
          parts.push(c);
        });
        pres.on('end', () => {
          const body = Buffer.from(debugLinkHere(Buffer.concat(parts).toString('utf8'), entry));
          const out = { ...headers, 'content-length': String(body.length) };
          delete out.etag;
          res.writeHead(pres.statusCode, pres.statusMessage, out);
          res.end(body);
        });
        return;
      }
      res.writeHead(pres.statusCode, pres.statusMessage, headers);
      res.flushHeaders();
      pres.pipe(res);
      pres.on('error', () => res.destroy());
    });
    up.on('error', () => (res.headersSent ? res.destroy() : page(res, 502, notAnsweringPage())));
    res.on('close', () => {
      if (!res.writableFinished) up.destroy();
    });
    req.pipe(up);
  };
  const server = http.createServer((req, res) => {
    if (!ownHost(req)) return page(res, 404, notFoundPage());
    if (isProbe(req)) {
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Hoprig-Preview': '1', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    box.lastAt = now();
    const st = phase();
    const entry = entryNow();
    if (st.state === 'stopped' || !entry) return page(res, 503, notRunningPage());
    if (st.state === 'starting') {
      if (navigation(req)) return page(res, 503, req.method === 'HEAD' ? '' : waitingPage({ name: st.name, kind: st.kind, seconds: st.seconds, about: st.about }));
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '2', 'X-Content-Type-Options': 'nosniff' });
      return res.end('starting');
    }
    forward(req, res, entry);
  });
  server.requestTimeout = 0;
  server.timeout = 0;
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.on('clientError', (_e, socket) => socket.writable && socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const say = (code, text) => socket.writable && socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (!ownHost(req)) return say(404, 'Not Found');
    const entry = entryNow();
    if (!entry || phase().state !== 'ready') return say(503, 'Service Unavailable');
    box.lastAt = now();
    const up = http.request({ host: entry.target, port: entry.port, method: 'GET', path: req.url, headers: requestHeaders(req.headers, entry, { upgrade: true }), agent: false });
    up.on('upgrade', (pres, psock, phead) => {
      box.open += 1;
      let counted = true;
      const done = () => {
        if (counted) {
          counted = false;
          box.open -= 1;
          box.lastAt = now();
        }
      };
      psock.on('error', () => socket.destroy());
      socket.on('close', () => { done(); psock.destroy(); });
      psock.on('close', () => { done(); socket.destroy(); });
      let lines = `HTTP/1.1 ${pres.statusCode} ${pres.statusMessage}\r\n`;
      for (let i = 0; i < pres.rawHeaders.length; i += 2) lines += `${pres.rawHeaders[i]}: ${pres.rawHeaders[i + 1]}\r\n`;
      socket.write(`${lines}\r\n`);
      if (phead && phead.length) socket.write(phead);
      if (head && head.length) psock.write(head);
      psock.pipe(socket);
      socket.pipe(psock);
    });
    up.on('response', (pres) => {
      let lines = `HTTP/1.1 ${pres.statusCode} ${pres.statusMessage}\r\n`;
      for (let i = 0; i < pres.rawHeaders.length; i += 2) lines += `${pres.rawHeaders[i]}: ${pres.rawHeaders[i + 1]}\r\n`;
      socket.write(`${lines}Connection: close\r\n\r\n`);
      pres.pipe(socket);
    });
    up.on('error', () => say(502, 'Bad Gateway'));
    up.end();
  });
  const at = (p) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(p, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
  return (port ? at(port).catch((e) => (e && e.code === 'EADDRINUSE' ? Promise.reject(e) : at(0))) : at(0)).then((p) => Object.assign(box, {
    listen: p,
    visit: () => ({ at: box.lastAt, open: box.open }),
    close: () => new Promise((resolve) => {
      for (const s of sockets) s.destroy();
      if (!server.listening) return resolve();
      server.close(() => resolve());
    }),
  }));
}
