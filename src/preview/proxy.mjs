// The private proxy: a listener of its own, on this computer's loopback only, that shows a project's dev server to the
// signed-in owner and to nobody else. It is never the dashboard's listener, and it never serves a dashboard route.
//
//   entry   { id, origin: 'https://<preview host>', port: <the dev server's port>, target?: '127.0.0.1' | '::1',
//             ancestors?: [origins that may frame the page] }
//   Routing is by the Host header (the name of the entry's origin). An unknown name is a plain 404.
//   /__hoprig/enter?t=<ticket>   the one path kept for itself: a ticket the dashboard made becomes the cookie
//                                hoprig_pv (HttpOnly, host-only, 12 hours), then a redirect to /.
//   everything else              needs that cookie, else the private page (401; a websocket upgrade 401). Writes and
//                                websockets also need no Origin, or the preview's own: a page of another preview on the
//                                same domain is the same site, so the cookie would travel with its requests.
//   what goes on to the program   src/preview/rewrite.mjs (local Host and Origin; no Hoprig cookie, no forwarding)
//
// The tickets and cookies are src/preview/gate.mjs (hashes only). A stopped preview shows "not running" and its cookies
// are dead; started again it needs a new ticket. Answers are streamed as they come (no limit in time: a stream or a
// hot-reload socket stays open as long as the page wants).
import http from 'node:http';
import { RateLimiter, hostName, parseCookies } from '../server/auth.mjs';
import { forwardedVisitor } from '../server/security.mjs';
import { Gate, COOKIE_MS } from './gate.mjs';
import { notAnsweringPage, notFoundPage, notRunningPage, pageHeaders, privatePage, tooManyPage } from './pages.mjs';
import { requestHeaders, responseHeaders } from './rewrite.mjs';

export const COOKIE = 'hoprig_pv';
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

export class PreviewProxy {
  constructor({ gate = new Gate(), limiter = new RateLimiter({ perIp: 5, global: 30 }) } = {}) {
    Object.assign(this, { gate, limiter });
    this.byHost = new Map(); // host name -> entry (+ running)
    this.byId = new Map();
    this.server = http.createServer((req, res) => this.#request(req, res).catch(() => this.#fail(res)));
    this.server.requestTimeout = 0; // a streamed upload or answer has no time limit
    this.server.timeout = 0;
    this.server.on('upgrade', (req, socket, head) => this.#upgrade(req, socket, head).catch(() => socket.destroy()));
    this.server.on('clientError', (_e, socket) => socket.writable && socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
    this.port = null;
    this.sockets = new Set();
    this.server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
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
    const u = originHost(e && e.origin);
    if (!e || typeof e.id !== 'string' || !e.id) throw new Error('a preview needs an id');
    if (!u) throw new Error('the origin must be an http or https address');
    if (!Number.isInteger(e.port) || e.port < 1 || e.port > 65535) throw new Error('the port is a number from 1 to 65535');
    if (e.port === this.port) throw new Error('that is the preview proxy\'s own port');
    if (e.target !== undefined && !['127.0.0.1', '::1'].includes(e.target)) throw new Error('the target is 127.0.0.1 or ::1');
    const host = hostOnly(u.host);
    const held = this.byHost.get(host);
    if (held && held.id !== e.id) throw new Error(`${host} is already another preview's`);
    const old = this.byId.get(e.id);
    if (old) {
      this.byHost.delete(old.host);
      this.gate.end(e.id);
    }
    const entry = { id: e.id, origin: u.origin, host, port: e.port, target: e.target || '127.0.0.1', ancestors: [...(e.ancestors || [])], running: true };
    this.byHost.set(host, entry);
    this.byId.set(e.id, entry);
    return entry;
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
    if (!e) return;
    this.gate.end(id);
    this.byId.delete(id);
    this.byHost.delete(e.host);
  }

  has(id) {
    return this.byId.has(id);
  }

  /** The address that signs the owner in to a running preview: a one-time ticket in it, or null. Dashboard side only. */
  ticket(id) {
    const e = this.byId.get(id);
    if (!e || !e.running) return null;
    return `${e.origin}${ENTER}?t=${this.gate.ticket(id, e.host)}`;
  }

  async close() {
    for (const e of this.byId.values()) this.gate.end(e.id);
    await new Promise((resolve) => {
      if (!this.server.listening) return resolve();
      this.server.close(() => resolve());
      for (const s of this.sockets) s.destroy();
    });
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
    return this.gate.valid(parseCookies(req.headers.cookie)[COOKIE], entry.host) === entry.id;
  }

  /** A write or a websocket from another origin than the preview's own is not the page's own doing. */
  #sameSite(req, entry) {
    const o = req.headers.origin;
    if (o === undefined) return true; // a program on this computer, not a browser page
    const u = originHost(o);
    return !!u && u.host.toLowerCase() === originHost(entry.origin).host.toLowerCase();
  }

  async #request(req, res) {
    const host = hostOnly(req.headers.host);
    // The Check on his own domain asks this: any host, no sign-in, no body, nothing of any project.
    if ((req.method === 'GET' || req.method === 'HEAD') && String(req.url || '').split('?')[0] === '/__hoprig/ping') {
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Hoprig-Preview': '1', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    const entry = host ? this.byHost.get(host) : null;
    if (!entry) return this.#page(res, 404, notFoundPage());
    const url = new URL(req.url, 'http://x');
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (url.pathname === ENTER && get) return this.#enter(req, res, entry, url);
    if (url.pathname.startsWith('/__hoprig/') || url.pathname === '/__hoprig') return this.#page(res, 404, notFoundPage(), entry);
    if (!entry.running) return this.#page(res, 503, notRunningPage(), entry);
    if (!this.#signedIn(req, entry)) return this.#page(res, 401, privatePage(), entry);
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
    const cookie = [`${COOKIE}=${this.gate.cookie(entry.id, entry.host)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${COOKIE_MS / 1000}`, secure ? 'Secure' : ''].filter(Boolean).join('; ');
    res.writeHead(302, { Location: '/', 'Set-Cookie': cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end();
  }

  #forward(req, res, entry) {
    const up = http.request({ host: entry.target, port: entry.port, method: req.method, path: req.url, headers: requestHeaders(req.headers, entry), agent: false });
    up.on('response', (pres) => {
      const headers = responseHeaders(pres.headers, entry, { ancestors: entry.ancestors });
      res.writeHead(pres.statusCode, pres.statusMessage, headers);
      res.flushHeaders();
      pres.pipe(res);
      pres.on('error', () => res.destroy());
    });
    up.on('error', () => {
      if (!res.headersSent) this.#page(res, 502, notAnsweringPage(), entry);
      else res.destroy();
    });
    res.on('close', () => {
      if (!res.writableFinished) up.destroy();
    });
    req.pipe(up);
  }

  // ---- a websocket (hot reload): checked once at the upgrade, then both sockets are piped ----

  async #upgrade(req, socket, head) {
    socket.on('error', () => {});
    const say = (status, text) => {
      if (socket.writable) socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`);
    };
    const host = hostOnly(req.headers.host);
    const entry = host ? this.byHost.get(host) : null;
    if (!entry) return say(404, 'Not Found');
    if (!entry.running) return say(503, 'Service Unavailable');
    if (!this.#signedIn(req, entry)) return say(401, 'Unauthorized');
    // A browser always sends Origin on a websocket: none means a program, which has no cookie of ours to send.
    if (!this.#sameSite(req, entry)) return say(403, 'Forbidden');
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
    up.on('error', () => say(502, 'Bad Gateway'));
    up.end();
  }
}
