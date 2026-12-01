// The device's screen inside Hoprig (design B, ADDENDUM 2, part 3): the screen socket of a running device preview, as a
// server feature { name, upgrade, screen, close }.
//
//   WS  /api/preview/<id>/screen[?take=1][&video=0]   <id>: the preview's id (GET /api/preview gives it, with `screen`)
//       The framing is screenwire.mjs: the device's state, then { t: 'start', width, height } and the video units of
//       the emulator module's stream; the page's presses, swipes, keys and typed text come back on the same socket and
//       are checked here (inside the device's size, a key of the closed list, text of bounded length) before they reach
//       the emulator module. video=0: no video (a browser without a decoder asks for a picture each second instead).
//   screen(id)   for GET /api/preview: { state, width, height, since, error } of the device of preview <id>, or null
//
// Who may open it: what may open the preview itself. The owner's own page (his sign-in, the exact Origin of the
// dashboard, no token of any kind) or the hub's relay of that page (another computer's token, with the mark the hub
// sets only for its own signed-in page, never for Tia: src/machines/relay.mjs). Refused before the socket opens.
// ONE viewer per device at a time: a second one is told { t: 'busy' } and closed, until it asks with take=1; then the
// first is told { t: 'taken' } and closed. Nothing of the stream is kept: each unit goes out as it is cut, a viewer that
// falls behind gets a fresh stream (a key unit first) instead of a queue, and a hidden page pauses it.
//
// The emulator module (src/preview/emulator.mjs, the emulator lane's; `o.emulator`, an object or a function that gives
// it) has the seam: status(id) → { state: off|starting|ready|failed, serial, width, height, since, error };
// screen(id) → a readable stream of H.264 Annex-B with { width, height }; input(id, event); shot(id) → PNG.
import { WebSocketServer } from 'ws';
import { bearerOf, machineBearerOf } from '../machines/tokens.mjs';
import { OWNER_PAGE_HEADER, SELF_HEADER } from '../machines/relay.mjs';
import { AccessUnits, MESSAGE_MAX, SCREEN_PATH, checkMessage, shotMessage, videoMessage } from './screenwire.mjs';

export const CLOSE = Object.freeze({ busy: 4001, taken: 4002, off: 4404 });
export const STATE_MS = 1000; // the device's state is read again while the socket is open
export const QUIET_MS = 4; // a stream quiet this long has written its picture whole (screenwire.mjs flush)
export const LAG_BYTES = 1 << 20; // a viewer this far behind gets a fresh stream instead of the queue
const AGAIN_MS = 2000; // at most one fresh stream for falling behind in this time
const INPUT_PER_S = 60; // messages of the page in one second; more are refused
const BEAT_MS = 30_000;

const reject = (socket, code, text) => {
  if (!socket.destroyed) socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`);
};

export function previewScreenFeature(ctx, o = {}) {
  const emulator = () => (typeof o.emulator === 'function' ? o.emulator() : o.emulator) || null;
  const timing = { stateMs: o.stateMs ?? STATE_MS, quietMs: o.quietMs ?? QUIET_MS, lagBytes: o.lagBytes ?? LAG_BYTES };
  const viewers = new Map(); // preview id -> its one viewer
  const wss = new WebSocketServer({ noServer: true, maxPayload: MESSAGE_MAX, autoPong: false, perMessageDeflate: false });

  /** The device of preview `id` as the emulator module says, or null (no module, no such device, or off). */
  const statusOf = (id) => {
    const e = emulator();
    if (!e) return null;
    try {
      const s = e.status(id);
      return s && ['starting', 'ready', 'failed'].includes(s.state) ? s : null;
    } catch {
      return null;
    }
  };
  const view = (s) => ({ state: s.state, width: s.width ?? null, height: s.height ?? null, since: s.since ?? null, error: s.error ?? null });

  /** null when this request may open the screen, else [status, text] of the refusal. */
  const refused = (req) => {
    if (machineBearerOf(req) !== null) {
      // The hub's relay: its token was checked by the machines gate before this feature is asked (ctx.caller says so).
      if (ctx.caller(req) !== 'computer') return [401, 'Unauthorized'];
      if (req.headers[OWNER_PAGE_HEADER] !== '1' || req.headers[SELF_HEADER] === '1') return [403, 'Forbidden'];
      return null;
    }
    if (bearerOf(req) !== null) return [403, 'Forbidden']; // any other token: not the owner's page
    if (!ctx.originOk(req)) return [403, 'Forbidden'];
    if (!ctx.authed(req) || ctx.caller(req) !== 'page') return [401, 'Unauthorized'];
    return null;
  };

  function attach(id, ws, { take, video }) {
    const held = viewers.get(id);
    if (held && !take) {
      ws.send(JSON.stringify({ t: 'busy' }));
      ws.close(CLOSE.busy, 'busy');
      return;
    }
    if (held) held.end({ t: 'taken' }, CLOSE.taken);
    viewers.set(id, viewer(id, ws, video));
  }

  function viewer(id, ws, video) {
    let gone = false;
    let paused = false;
    let stream = null;
    let opening = false;
    let cutter = null;
    let quiet = null;
    let last = null; // the last status sent: { state, error }
    let size = null; // the device's size for the checks of input
    let againAt = 0;
    let shooting = false;
    let burst = { at: 0, n: 0 }; // the messages of the page in this second
    const sendJson = (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
    const bad = (why) => sendJson({ t: 'bad', why });

    const closeStream = () => {
      clearTimeout(quiet);
      quiet = null;
      const s = stream;
      stream = null;
      cutter = null;
      if (s) {
        s.removeAllListeners('data');
        s.destroy();
      }
    };
    const sendUnit = (u) => {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > timing.lagBytes) {
        // Behind (a slow line): a queue would show the past. A fresh stream starts with a key unit of the screen now.
        const now = Date.now();
        if (now - againAt >= AGAIN_MS) {
          againAt = now;
          closeStream();
          openStream();
        }
        return;
      }
      ws.send(videoMessage(u.unit, u.key));
    };
    async function openStream() {
      if (gone || paused || !video || stream || opening) return;
      const e = emulator();
      if (!e) return;
      opening = true;
      let s;
      try {
        s = await e.screen(id);
      } catch (err) {
        opening = false;
        return sendJson({ t: 'end', why: String((err && err.message) || 'the screen could not be read').slice(0, 200) });
      }
      opening = false;
      if (gone || paused || stream) return s && s.destroy && s.destroy();
      stream = s;
      cutter = new AccessUnits();
      const st = statusOf(id);
      const width = (st && st.width) || s.width;
      const height = (st && st.height) || s.height;
      size = { width, height };
      sendJson({ t: 'start', width, height });
      s.on('data', (chunk) => {
        if (stream !== s) return;
        for (const u of cutter.push(chunk)) sendUnit(u);
        clearTimeout(quiet);
        quiet = setTimeout(() => {
          if (stream === s) for (const u of cutter.flush()) sendUnit(u);
        }, timing.quietMs);
      });
      const ended = (err) => {
        if (stream !== s) return;
        closeStream();
        sendJson({ t: 'end', why: err && err.message ? String(err.message).slice(0, 200) : 'the device stopped sending it' });
      };
      s.on('error', ended);
      s.on('end', () => ended(null));
      s.on('close', () => ended(null));
    }

    // The device's state: sent when it changes; a ready device gets its stream (again, after one ended); off ends it.
    function look() {
      if (gone) return;
      const st = statusOf(id);
      if (!st) return end({ t: 'state', state: 'off', since: null, error: null }, CLOSE.off);
      if (!last || last.state !== st.state || last.error !== (st.error ?? null)) {
        last = { state: st.state, error: st.error ?? null };
        sendJson({ t: 'state', ...view(st) });
      }
      if (st.state === 'ready') {
        if (st.width && st.height) size = { width: st.width, height: st.height };
        openStream();
      } else closeStream();
    }
    const timer = setInterval(look, timing.stateMs);
    let alive = true;
    ws.on('pong', () => (alive = true));
    const beat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, BEAT_MS);

    function end(msg, code) {
      if (gone) return;
      gone = true;
      clearInterval(timer);
      clearInterval(beat);
      closeStream();
      if (viewers.get(id) === api) viewers.delete(id);
      if (msg) sendJson(msg);
      if (ws.readyState === ws.OPEN) ws.close(code || 1000);
    }

    ws.on('message', (data, binary) => {
      if (gone) return;
      const now = Date.now();
      if (now - burst.at >= 1000) burst = { at: now, n: 0 };
      if (++burst.n > INPUT_PER_S) return bad('too many messages at once');
      if (binary) return bad('a message is a short JSON text');
      const r = checkMessage(data.toString('utf8'), size);
      if (r.error) return bad(r.error);
      const ev = r.event;
      const e = emulator();
      if (ev.type === 'pause') {
        paused = true;
        return closeStream();
      }
      if (ev.type === 'play') {
        paused = false;
        return look();
      }
      if (ev.type === 'again') {
        closeStream();
        return look();
      }
      if (!e || !last || last.state !== 'ready') return bad('the device is not ready');
      if (ev.type === 'shot') {
        if (shooting) return;
        shooting = true;
        Promise.resolve()
          .then(() => e.shot(id))
          .then((png) => {
            if (!gone && Buffer.isBuffer(png) && ws.readyState === ws.OPEN) ws.send(shotMessage(png));
          }, () => bad('the device gave no picture'))
          .finally(() => (shooting = false));
        return;
      }
      Promise.resolve()
        .then(() => e.input(id, ev))
        .catch(() => bad('the device did not take it'));
    });
    ws.on('close', () => end(null));
    ws.on('error', () => end(null));

    const api = { end };
    look();
    return api;
  }

  return {
    name: 'preview-screen',
    /** The device of preview `id` for GET /api/preview, or null (a website's preview, or no device). */
    screen(id) {
      if (typeof id !== 'string' || !id) return null;
      const s = statusOf(id);
      return s ? view(s) : null;
    },
    async upgrade(req, socket, head) {
      let url;
      try {
        url = new URL(req.url, 'http://x');
      } catch {
        return false;
      }
      const m = SCREEN_PATH.exec(url.pathname);
      if (!m) return false;
      const no = refused(req);
      if (no) {
        reject(socket, no[0], no[1]);
        return true;
      }
      if (!statusOf(m[1])) {
        reject(socket, 404, 'Not Found');
        return true;
      }
      const take = url.searchParams.get('take') === '1';
      const video = url.searchParams.get('video') !== '0';
      wss.handleUpgrade(req, socket, head, (ws) => attach(m[1], ws, { take, video }));
      return true;
    },
    close() {
      for (const v of [...viewers.values()]) v.end(null, 1001);
      wss.close();
    },
  };
}
