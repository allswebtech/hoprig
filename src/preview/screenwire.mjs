// The small framing of a device's screen socket (design B, ADDENDUM 2, part 3; the socket is screenfeature.mjs, the
// page web/chat/devicescreen.js). Pure: no socket, no program, no clock.
//
//   server → page, text (JSON)   { t: 'state', state, since, error }   the device's state (off, starting, ready, failed)
//                                { t: 'start', width, height }          a stream begins: the device's size in its
//                                                                       pixels, then video units (a key unit first)
//                                { t: 'busy' } / { t: 'taken' }         another screen has it / took it (then closed)
//                                { t: 'end', why }                      the stream ended (a new one follows while ready)
//                                { t: 'bad', why }                      a message of the page was refused
//   server → page, binary        byte 0 the kind (1 a video unit, 2 a picture), then for a video unit byte 1 its flags
//                                (bit 0: a key unit) and the H.264 Annex-B bytes of one access unit; for a picture a PNG
//   page → server, text (JSON)   { t: 'tap', x, y } · { t: 'swipe', x1, y1, x2, y2, ms } · { t: 'key', key } ·
//                                { t: 'text', text } in the DEVICE's pixels; { t: 'shot' } a picture; { t: 'pause' } /
//                                { t: 'play' } the page is hidden / shown again; { t: 'again' } a fresh stream (its
//                                decoder lost the thread)

export const KIND = Object.freeze({ video: 1, shot: 2 });
export const FLAG_KEY = 1;
export const KEYS = Object.freeze(['back', 'home', 'recents', 'enter', 'delete']);
export const TEXT_MAX = 200; // characters of one typed piece
export const SWIPE_MS = Object.freeze({ min: 1, max: 5000 }); // a long press is a swipe that stays in place
export const MESSAGE_MAX = 1024; // bytes of one message of the page
/** The socket's path on the dashboard (and behind /m/<computer> on the hub, relayed with its token). */
export const SCREEN_PATH = /^\/api\/preview\/([A-Za-z0-9_-]{1,64})\/screen$/;

const fail = (why) => ({ error: why });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// A point inside the device: whole pixels from 0 to its size less one.
const inside = (v, n) => Number.isInteger(v) && v >= 0 && v < n;
// Points inside the device as it stands: its size, or the same size turned (a status read before a rotation).
const fits = (xs, ys, w, h) => (xs.every((x) => inside(x, w)) && ys.every((y) => inside(y, h))) || (xs.every((x) => inside(x, h)) && ys.every((y) => inside(y, w)));
const only = (m, keys) => Object.keys(m).every((k) => keys.includes(k));

/**
 * One message of the page, checked against the device's size { width, height } (either way round: the page sends the
 * points of the picture it shows, which turns with the device) before it reaches the emulator module:
 * { event } (the seam's input event, or { type: 'shot' | 'pause' | 'play' | 'again' }), or { error } with why.
 */
export function checkMessage(raw, size) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > MESSAGE_MAX) return fail('a message is a short JSON text');
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return fail('a message is a short JSON text');
  }
  if (!isObj(m) || typeof m.t !== 'string') return fail('a message names what it is');
  const w = size && size.width;
  const h = size && size.height;
  switch (m.t) {
    case 'shot':
    case 'pause':
    case 'play':
    case 'again':
      return only(m, ['t']) ? { event: { type: m.t } } : fail(`${m.t} takes nothing more`);
    case 'tap':
      if (!only(m, ['t', 'x', 'y'])) return fail('a tap is x and y');
      if (!fits([m.x], [m.y], w, h)) return fail('the tap is outside the screen');
      return { event: { type: 'tap', x: m.x, y: m.y } };
    case 'swipe':
      if (!only(m, ['t', 'x1', 'y1', 'x2', 'y2', 'ms'])) return fail('a swipe is x1, y1, x2, y2 and ms');
      if (!fits([m.x1, m.x2], [m.y1, m.y2], w, h)) return fail('the swipe is outside the screen');
      if (!Number.isInteger(m.ms) || m.ms < SWIPE_MS.min || m.ms > SWIPE_MS.max) return fail(`a swipe takes ${SWIPE_MS.min} to ${SWIPE_MS.max} ms`);
      return { event: { type: 'swipe', x1: m.x1, y1: m.y1, x2: m.x2, y2: m.y2, ms: m.ms } };
    case 'key':
      if (!only(m, ['t', 'key']) || !KEYS.includes(m.key)) return fail(`a key is one of ${KEYS.join(', ')}`);
      return { event: { type: 'key', key: m.key } };
    case 'text': {
      if (!only(m, ['t', 'text']) || typeof m.text !== 'string' || !m.text) return fail('text is a piece of typed text');
      if ([...m.text].length > TEXT_MAX) return fail(`at most ${TEXT_MAX} characters at a time`);
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(m.text)) return fail('Enter and Delete are keys, not text');
      return { event: { type: 'text', text: m.text } };
    }
    default:
      return fail('that is not something the screen takes');
  }
}

/** A video unit as one binary message. */
export const videoMessage = (unit, key) => Buffer.concat([Buffer.from([KIND.video, key ? FLAG_KEY : 0]), unit]);
/** A picture (PNG) as one binary message. */
export const shotMessage = (png) => Buffer.concat([Buffer.from([KIND.shot]), png]);

// ---- H.264 Annex-B into access units ----
// The NAL unit types that matter here: 1 a slice, 5 a slice of a key picture (IDR); 6 to 9 the parts that come before a
// picture (SEI, the sequence and picture settings, the unit delimiter). A slice whose first macroblock is 0 (its first
// bit after the header is 1) starts a new picture.
const VCL = new Set([1, 5]);
const BEFORE = new Set([6, 7, 8, 9]);

/**
 * Cuts a byte stream of H.264 Annex-B into access units (one picture each, with the settings before it), so that each
 * goes to the page as one message and a key unit is known. A NAL unit is whole when the next start code comes; a
 * recorder writes a picture at once and then waits for the next, so `flush()` (called when the stream has been quiet
 * for a moment) gives the last picture without waiting a whole frame for the next one.
 */
export class AccessUnits {
  constructor() {
    this.buf = Buffer.alloc(0); // bytes not cut yet
    this.nals = []; // whole NAL units of the access unit being gathered
    this.vcl = false; // it has a picture already
    this.lost = false; // flushed a NAL that turned out to go on: wait for the next key unit
    this.flushed = false; // the last NAL was given out by flush(): bytes with no start code after it were cut off
  }

  /** Bytes in → the access units now whole: [{ unit (Buffer, Annex-B), key }]. */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    const starts = startCodes(this.buf);
    if (!starts.length) {
      // Bytes with no start code after a flush belong to the NAL that was sent already: it was cut, so wait for a key.
      if (this.flushed) {
        this.lost = true;
        this.buf = Buffer.alloc(0);
      }
      return out;
    }
    if (this.flushed && starts[0].at > 0) this.lost = true;
    this.flushed = false;
    for (let i = 0; i < starts.length - 1; i++) this.#nal(this.buf.subarray(starts[i].at, starts[i + 1].at), starts[i].len, out);
    this.buf = this.buf.subarray(starts[starts.length - 1].at);
    return out;
  }

  /** The stream is quiet: the NAL unit held back is taken as whole, and a picture gathered so far goes out. */
  flush() {
    const out = [];
    const starts = startCodes(this.buf);
    if (!starts.length || starts[0].at !== 0) return out;
    const nal = this.buf;
    this.buf = Buffer.alloc(0);
    this.#nal(nal, starts[0].len, out);
    if (this.vcl) this.#emit(out);
    this.flushed = true;
    return out;
  }

  #nal(bytes, codeLen, out) {
    if (bytes.length <= codeLen) return;
    const type = bytes[codeLen] & 0x1f;
    const first = VCL.has(type) && bytes.length > codeLen + 1 && (bytes[codeLen + 1] & 0x80) !== 0;
    if (this.vcl && (BEFORE.has(type) || first)) this.#emit(out);
    this.nals.push(bytes);
    if (VCL.has(type)) this.vcl = true;
  }

  #emit(out) {
    const unit = Buffer.concat(this.nals);
    const key = this.nals.some((n) => nalType(n) === 5);
    this.nals = [];
    this.vcl = false;
    if (this.lost && !key) return;
    this.lost = false;
    out.push({ unit, key });
  }
}

/** The type of a NAL unit that starts with its start code. */
export function nalType(n) {
  const len = n[2] === 1 ? 3 : 4;
  return n[len] & 0x1f;
}

/** Where each start code (00 00 01, or 00 00 00 01) begins: [{ at, len }]. */
function startCodes(b) {
  const out = [];
  for (let i = 0; i + 2 < b.length; i++) {
    if (b[i] !== 0 || b[i + 1] !== 0) continue;
    if (b[i + 2] === 1) {
      const four = i > 0 && b[i - 1] === 0;
      out.push(four ? { at: i - 1, len: 4 } : { at: i, len: 3 });
      i += 2;
    }
  }
  return out;
}
