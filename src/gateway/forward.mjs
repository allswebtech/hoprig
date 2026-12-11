// One request passed on to a gateway, streaming both ways: Claude Code reads its answers as server-sent events, so
// nothing is held back and every chunk goes on as it comes. Only the headers the API needs pass, in both
// directions; whoever calls this adds the credential of the next hop itself.
import http from 'node:http';
import https from 'node:https';
import { SHIPPED } from '../addons/gateways.mjs';
import { holdForUpdate, updatingPort } from '../addons/gatewaypress.mjs';

// Request headers a gateway reads for Claude's API. Cookie, Origin, X-Forwarded-*, Authorization and x-api-key stay
// here: the key of the next hop is added by the caller.
const PASS_REQ = ['content-type', 'content-length', 'accept', 'accept-encoding', 'anthropic-version', 'anthropic-beta', 'user-agent', 'x-app', 'x-claude-code-session-id'];
// Response headers worth passing back: the body's shape, the limits Auto mode reads (src/router.mjs judge()), and what
// Claude Code reads to stop or wait (x-should-retry, retry-after), so that a session on another computer stops and waits
// as one beside the gateway does. The own headers of a gateway Hoprig sets up pass too (gateways.mjs headerPrefix: its
// cache report, its next step); its cookies and its server's own headers do not.
const PASS_RES = ['content-type', 'content-length', 'content-encoding', 'cache-control', 'retry-after', 'retry-after-ms', 'request-id', 'x-request-id', 'x-should-retry'];
const PASS_RES_PREFIX = ['anthropic-ratelimit-', ...SHIPPED.map((d) => d.headerPrefix).filter(Boolean)];

export const BODY_MAX = 64 * 1024 * 1024; // a request with images is large; anything beyond this is not Claude Code

/** An error in the shape Claude Code shows to the person: { type: 'error', error: { type, message } }. */
export function apiError(res, status, type, message, headers = {}, more = {}) {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ type: 'error', error: { type, message }, ...more }));
}

const pickReq = (headers) => {
  const out = {};
  for (const n of PASS_REQ) if (headers[n] !== undefined) out[n] = headers[n];
  // The sign-in beta belongs to a subscription's token, which never travels this way (src/router.mjs does the same).
  if (out['anthropic-beta']) {
    const betas = String(out['anthropic-beta']).split(',').map((b) => b.trim()).filter((b) => b && !/^oauth-/.test(b));
    if (betas.length) out['anthropic-beta'] = betas.join(',');
    else delete out['anthropic-beta'];
  }
  return out;
};
const pickRes = (headers) => {
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (PASS_RES.includes(k) || PASS_RES_PREFIX.some((x) => k.startsWith(x))) out[k] = v;
  return out;
};

/**
 * Pass `req` on to `target` ({ protocol, hostname, port, path }) with `auth` (the next hop's credential headers) and
 * stream the answer back into `res`. `failed(e)` turns a connection error into { status, type, message } in plain
 * words. `idleMs`: how long nothing may move before it is given up (a long answer keeps sending, so this only
 * catches a gateway that hangs). Resolves when the exchange is over.
 *
 * The hold: a gateway on this computer that refuses the connection, or answers 503 as it drains, while an update of it
 * holds its mark (the short stop of gatewaystage.mjs) gets the request once more when that update has ended
 * (`hold(port)`, two minutes at most), with the body as it came: so a request of another computer sent inside the stop
 * is answered by the new version. Measured on a real update: one request of 356 met the draining gateway's 503.
 */
export function forward(req, res, { target, auth = {}, failed, idleMs = 10 * 60_000, tls = {}, createConnection = null, hold = holdForUpdate, marked = updatingPort }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    const fail = (e) => {
      if (done) return;
      const f = failed(e);
      apiError(res, f.status, f.type, f.message);
      req.resume(); // drain what the client still sends
      finish();
    };
    // Only a gateway on this computer is held; its body is kept for the second try.
    const local = !createConnection && target.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(target.hostname);
    const kept = [];
    let ended = false;
    let again = false;
    const mod = target.protocol === 'https:' ? https : http;
    let out = null;
    const send = (body = null) => {
      const o = mod.request({
        protocol: target.protocol, hostname: target.hostname, port: target.port, method: req.method, path: target.path,
        headers: { ...pickReq(req.headers), ...auth }, ...(createConnection ? { createConnection } : { agent: false }), ...(target.protocol === 'https:' ? tls : {}),
      });
      out = o;
      o.setTimeout(idleMs, () => o.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })));
      let erred = false;
      o.on('error', async (e) => {
        if (erred) return; // a write into it after it failed: its first error is the one that counts
        erred = true;
        if (local && !again && !done && !res.headersSent && e?.code === 'ECONNREFUSED') {
          again = true;
          req.unpipe(o);
          if (await hold(target.port)) {
            if (!ended) await new Promise((r) => req.once('end', r).once('close', r));
            if (done || res.destroyed) return finish();
            return send(Buffer.concat(kept));
          }
        }
        fail(e);
      });
      o.on('response', async (up) => {
        if (done) return void up.destroy();
        if (local && !again && up.statusCode === 503 && marked(target.port)) {
          again = true;
          up.resume();
          req.unpipe(o);
          if (await hold(target.port)) {
            if (!ended) await new Promise((r) => req.once('end', r).once('close', r));
            if (done || res.destroyed) return finish();
            return send(Buffer.concat(kept));
          }
          return fail(Object.assign(new Error('stopping'), { code: 'ECONNREFUSED' }));
        }
        done = true;
        res.writeHead(up.statusCode, pickRes(up.headers));
        res.flushHeaders();
        if (res.socket) res.socket.setNoDelay(true);
        up.pipe(res);
        up.on('end', resolve);
        up.on('error', () => {
          res.destroy();
          resolve();
        });
      });
      if (body) o.end(body);
    };
    send();
    // The client went away (Claude Code was stopped): stop the gateway too, so it stops working for nobody.
    res.on('close', () => {
      if (!res.writableFinished && out) out.destroy();
      resolve();
    });
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) {
        out.destroy();
        apiError(res, 413, 'request_too_large', 'The request is too large.');
        done = true;
        req.destroy();
        resolve();
        return;
      }
      if (local) kept.push(c);
    });
    req.on('end', () => (ended = true));
    req.pipe(out);
  });
}

/** A connection error in plain words, for `forward`'s `failed`: `who` is what could not be reached. */
export function unreachable(who, startHint = '') {
  return (e) => {
    if (e && e.code === 'timeout') return { status: 504, type: 'api_error', message: `${who} did not answer in time.` };
    if (e && e.code === 'ECONNREFUSED') return { status: 502, type: 'api_error', message: `${who} is not running.${startHint ? ` ${startHint}` : ''}` };
    return { status: 502, type: 'api_error', message: `${who} cannot be reached${e && e.code ? ` (${e.code})` : ''}.` };
  };
}
