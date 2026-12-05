// The device's screen in the page (web/chat/devicescreen.js and its pure rules web/chat/screencore.js), without a
// browser: the decoder is faked (the real one is proven by test/preview/screen-browser.test.mjs). Presses mapped to the
// device's pixels for a portrait, a landscape and a scaled picture; long presses and swipes; the bar and the keyboard;
// the state words; the no-decoder way (a picture each second, presses still work); pause while hidden; reconnect by
// itself after a cut; another screen and Take over; the measured delay and frames a second; the sheet's Open and the
// pane beside the chat for a device preview, and a website's sheet as before.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { makeStream } from '../preview/fixtures/h264.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
// A canvas that remembers what was drawn on it last, so "the picture changed" can be seen: a frame's `colour`, a
// `spot` of another colour (a part of the screen as fractions { x, y, w, h, colour }: a small change such as one digit)
// and `noise` (each pixel up to that much off, as a video's coding leaves it); `spots` (rectangles as fractions, as a
// digit's strokes) make each pixel of the small copy the true mean of its part of the screen, as the page smooths it.
FakeElement.prototype.getContext = function getContext() {
  const c = this;
  const mean = (fx, fy, w, hgt) => c.spots.reduce((v, r) => {
    const ox = Math.max(0, Math.min(fx + 1 / w, r.x + r.w) - Math.max(fx, r.x));
    const oy = Math.max(0, Math.min(fy + 1 / hgt, r.y + r.h) - Math.max(fy, r.y));
    return v + ox * oy * w * hgt * (r.colour - (c.colour || 0));
  }, c.colour || 0);
  return {
    drawImage: (src) => { c.colour = src.colour ?? src.drawn ?? 0; c.drawn = c.colour; c.spot = src.spot || null; c.spots = src.spots || null; c.noise = src.noise || 0; },
    getImageData: (x0, y0, w = 16, hgt = 16) => {
      const data = new Uint8ClampedArray(w * hgt * 4);
      for (let j = 0; j < hgt; j++) {
        for (let i = 0; i < w; i++) {
          const fx = (i + 0.5) / w;
          const fy = (j + 0.5) / hgt;
          const sp = c.spot;
          let v = c.spots ? mean(i / w, j / hgt, w, hgt) : sp && fx >= sp.x && fx < sp.x + sp.w && fy >= sp.y && fy < sp.y + sp.h ? sp.colour : c.colour || 0;
          if (c.noise) v += ((j * w + i) * 37) % (2 * c.noise + 1) - c.noise;
          data.set([v, v, v, 255], (j * w + i) * 4);
        }
      }
      return { data };
    },
  };
};
globalThis.location = { protocol: 'http:', host: 'dash.test:7433', hash: '', search: '', pathname: '/' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
let wide = true;
let coarse = false;
globalThis.matchMedia = (q) => ({ matches: q.includes('min-width') ? wide : q.includes('coarse') ? coarse : false });
let visibility = null;
document.addEventListener = (k, fn) => { if (k === 'visibilitychange') visibility = fn; };
document.removeEventListener = (k) => { if (k === 'visibilitychange') visibility = null; };

class FakeSocket {
  static all = [];
  constructor(url) {
    Object.assign(this, { url, sent: [], readyState: 1, closed: false });
    FakeSocket.all.push(this);
  }
  send(m) { this.sent.push(JSON.parse(m)); }
  close() { this.closed = true; this.readyState = 3; }
  text(m) { this.onmessage({ data: JSON.stringify(m) }); }
  bin(bytes) { this.onmessage({ data: new Uint8Array(bytes).buffer }); }
}
globalThis.WebSocket = FakeSocket;
const last = () => FakeSocket.all.at(-1);

const decoders = [];
class FakeDecoder {
  constructor({ output, error }) {
    Object.assign(this, { output, error, chunks: [], state: 'unconfigured', decodeQueueSize: 0 });
    decoders.push(this);
  }
  configure(c) { this.config = c; this.state = 'configured'; }
  decode(chunk) {
    this.chunks.push(chunk);
    this.output({ displayWidth: 48, displayHeight: 80, colour: chunk.colour ?? FakeDecoder.colour, spot: FakeDecoder.spot, spots: FakeDecoder.spots, noise: FakeDecoder.noise, close() { this.closed = true; } });
  }
  close() { this.state = 'closed'; }
}
FakeDecoder.colour = 10;
FakeDecoder.spot = null;
FakeDecoder.spots = null;
FakeDecoder.noise = 0;
class FakeChunk {
  constructor(o) { Object.assign(this, o); }
}
const withDecoder = () => Object.assign(globalThis, { VideoDecoder: FakeDecoder, EncodedVideoChunk: FakeChunk });
const withoutDecoder = () => { delete globalThis.VideoDecoder; delete globalThis.EncodedVideoChunk; };

const C = await import('../../web/chat/screencore.js');
const { createDeviceScreen } = await import('../../web/chat/devicescreen.js');
const W = await import('../../src/preview/words.mjs');
const { machine } = await import('../../web/lib.js');
const PW = await import('../../web/chat/previewwords.js');
const { createPreviewPane } = await import('../../web/chat/previewpane.js');
const { createPreview } = await import('../../web/chat/preview.js');
const STREAM = makeStream(['red', 'green'], 2);
const unitMsg = (u) => [1, u.key ? 1 : 0, ...u.bytes];
const say = (n) => texts(n).join(' | ');
const btn = (root, label) => byClass(root, 'btn').find((b) => texts(b).join('') === label || b.attrs['aria-label'] === label);
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const box = (w, hgt) => () => ({ left: 0, top: 0, width: w, height: hgt });

test('presses go to the device\'s pixels: portrait, landscape, a scaled picture with bars, and outside it', () => {
  const portrait = { width: 1080, height: 2400 };
  // A picture of 540 × 1200 (the stream half the device's size) shown at 270 × 600 on the page.
  assert.deepEqual(C.toDevice(135, 300, { left: 0, top: 0, width: 270, height: 600 }, { width: 540, height: 1200 }, portrait), { x: 540, y: 1200 });
  assert.deepEqual(C.toDevice(0, 0, { left: 0, top: 0, width: 270, height: 600 }, { width: 540, height: 1200 }, portrait), { x: 0, y: 0 });
  assert.deepEqual(C.toDevice(269.9, 599.9, { left: 0, top: 0, width: 270, height: 600 }, { width: 540, height: 1200 }, portrait), { x: 1079, y: 2399 });
  // The page's box is wider than the picture: bars at the sides; a press on a bar is outside.
  const wideRoom = { left: 100, top: 50, width: 600, height: 600 };
  assert.deepEqual(C.toDevice(400, 350, wideRoom, { width: 540, height: 1200 }, portrait), { x: 540, y: 1200 }, 'the middle');
  assert.equal(C.toDevice(120, 350, wideRoom, { width: 540, height: 1200 }, portrait), null, 'on the bar');
  assert.equal(C.toDevice(400, 49, wideRoom, { width: 540, height: 1200 }, portrait), null, 'above');
  // The device turned: the picture is landscape while its status says portrait; points are in the turned device.
  assert.deepEqual(C.toDevice(300, 135, { left: 0, top: 0, width: 600, height: 270 }, { width: 1200, height: 540 }, portrait), { x: 1200, y: 540 });
  assert.deepEqual(C.toDevice(599, 0, { left: 0, top: 0, width: 600, height: 270 }, { width: 1200, height: 540 }, portrait), { x: 2396, y: 0 });
  assert.equal(C.toDevice(1, 1, { left: 0, top: 0, width: 10, height: 10 }, null, portrait), null, 'no picture yet');
  assert.deepEqual(C.fitBox({ width: 600, height: 600 }, 540, 1200), { x: 165, y: 0, width: 270, height: 600 });
});

test('a press held in place is a tap or a long press; one that moved is a swipe as long as it took', () => {
  const p = (x, y, dx, dy, at) => ({ page: { x, y }, dev: { x: dx, y: dy }, at });
  assert.deepEqual(C.gesture(p(10, 10, 100, 200, 0), p(14, 12, 110, 210, 120)), { t: 'tap', x: 100, y: 200 });
  assert.deepEqual(C.gesture(p(10, 10, 100, 200, 0), p(10, 10, 100, 200, 800)), { t: 'swipe', x1: 100, y1: 200, x2: 100, y2: 200, ms: 800 });
  assert.deepEqual(C.gesture(p(10, 300, 100, 2000, 0), p(10, 50, 100, 300, 180)), { t: 'swipe', x1: 100, y1: 2000, x2: 100, y2: 300, ms: 180 });
  assert.equal(C.gesture(p(10, 300, 1, 1, 0), p(10, 50, 1, 2, 9000)).ms, C.SWIPE_MAX_MS, 'within the server\'s bound');
  assert.equal(C.gesture(p(10, 300, 1, 1, 0), p(10, 50, 1, 2, 5)).ms, 50, 'a flick is at least 50 ms');
  assert.deepEqual(C.textPieces('ab\ncd'), ['abcd']);
  assert.deepEqual(C.textPieces('x'.repeat(450)).map((t) => t.length), [200, 200, 50]);
  assert.equal(C.deviceKey('Enter'), 'enter');
  assert.equal(C.deviceKey('Backspace'), 'delete');
  assert.equal(C.deviceKey('a'), null);
  assert.equal(C.codecOf(STREAM.units[0].bytes), 'avc1.42c01e', 'Baseline 3.0 from the stream\'s own settings');
  assert.equal(C.codecOf(STREAM.units[1].bytes), null);
  assert.deepEqual([C.againIn(0), C.againIn(1), C.againIn(5)], [300, 1000, 2000]);
  assert.equal(C.median([5, 1, 3]), 3);
  assert.equal(C.median([]), null);
  assert.deepEqual(C.readBinary(new Uint8Array([2, 9, 9])), { kind: 'shot', key: false, bytes: new Uint8Array([9, 9]) });
  assert.equal(C.readBinary(new Uint8Array([7, 1])), null);
});

test('the video: the state words, then the stream decoded from its first key unit, the newest picture drawn', async () => {
  withDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
  const s = last();
  assert.equal(s.url, 'ws://dash.test:7433/api/preview/p1/screen');
  assert.match(say(v.el), /Waiting for the first picture…/);
  s.onopen();
  s.text({ t: 'state', state: 'starting', since: Date.now() - 12_000, error: null });
  assert.match(say(v.el), /Starting the device… \| 12 s so far\. A first start can take a minute\./);
  s.text({ t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
  s.text({ t: 'start', width: 1080, height: 2400 });
  s.bin(unitMsg(STREAM.units[1])); // a delta before any key unit: nothing to decode it from
  assert.equal(decoders.at(-1)?.chunks.length ?? 0, 0);
  for (const u of STREAM.units) s.bin(unitMsg(u));
  const d = decoders.at(-1);
  assert.equal(d.config.codec, 'avc1.42c01e');
  assert.equal(d.config.optimizeForLatency, true);
  assert.deepEqual(d.chunks.map((c) => c.type), STREAM.units.map((u) => (u.key ? 'key' : 'delta')));
  const canvas = v.el.querySelector('canvas');
  assert.equal(canvas.width, 48);
  assert.equal(canvas.height, 80);
  assert.ok(canvas.parentNode.className.includes('dscr-stage'), 'the canvas is on the stage');
  assert.doesNotMatch(say(v.el), /Waiting/, 'the first picture took the words away');
  // A new stream (after a pause or a fresh start) begins with a new decoder.
  s.text({ t: 'start', width: 1080, height: 2400 });
  assert.equal(d.state, 'closed');
  v.close();
  assert.equal(s.closed, true);
});

test('presses, long presses and swipes on the canvas in device pixels; the bar\'s keys; typed text', async () => {
  withDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
  const s = last();
  s.onopen();
  s.text({ t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
  s.text({ t: 'start', width: 1080, height: 2400 });
  s.bin(unitMsg(STREAM.units[0]));
  const canvas = v.el.querySelector('canvas');
  canvas.getBoundingClientRect = box(240, 400);
  const pd = (x, y, at) => canvas.listeners.pointerdown({ clientX: x, clientY: y, timeStamp: at, button: 0, preventDefault() {} });
  const pu = (x, y, at) => canvas.listeners.pointerup({ clientX: x, clientY: y, timeStamp: at });
  pd(120, 200, 1000);
  pu(121, 201, 1080);
  pd(24, 40, 2000);
  pu(24, 40, 2700);
  pd(120, 380, 3000);
  pu(120, 40, 3250);
  pd(239, 399, 4000);
  pu(500, 900, 4100); // let go outside: the start counts
  pd(-5, 10, 5000); // outside the picture: nothing
  pu(-5, 10, 5050);
  btn(v.el, 'Back').listeners.click();
  btn(v.el, 'Home').listeners.click();
  btn(v.el, 'Recents').listeners.click();
  const typing = v.el.querySelector('input');
  typing.value = 'नमस्ते';
  typing.listeners.input();
  typing.listeners.keydown({ key: 'Enter', preventDefault() {} });
  typing.listeners.keydown({ key: 'Backspace', preventDefault() {} });
  canvas.listeners.keydown({ key: 'q', preventDefault() {} });
  assert.deepEqual(s.sent, [
    { t: 'tap', x: 540, y: 1200 },
    { t: 'swipe', x1: 108, y1: 240, x2: 108, y2: 240, ms: 700 },
    { t: 'swipe', x1: 540, y1: 2280, x2: 540, y2: 240, ms: 250 },
    { t: 'tap', x: 1075, y: 2394 },
    { t: 'key', key: 'back' },
    { t: 'key', key: 'home' },
    { t: 'key', key: 'recents' },
    { t: 'text', text: 'नमस्ते' },
    { t: 'key', key: 'enter' },
    { t: 'key', key: 'delete' },
    { t: 'text', text: 'q' },
  ]);
  v.close();
});

test('the delay from a press to the changed picture and the frames a second are measured and shown', async () => {
  withDecoder();
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  try {
    const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
    const s = last();
    s.onopen();
    s.text({ t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
    s.text({ t: 'start', width: 1080, height: 2400 });
    FakeDecoder.colour = 10;
    s.bin(unitMsg(STREAM.units[0]));
    const canvas = v.el.querySelector('canvas');
    canvas.getBoundingClientRect = box(240, 400);
    canvas.listeners.pointerdown({ clientX: 50, clientY: 50, timeStamp: 1, button: 0, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 50, clientY: 50, timeStamp: 2 });
    clock += 40;
    s.bin(unitMsg(STREAM.units[1])); // the same picture: not yet
    clock += 80;
    FakeDecoder.colour = 200;
    s.bin(unitMsg(STREAM.units[2])); // changed, 120 ms after the press
    assert.equal(v.stats().pressMs, 120);
    clock += 1000;
    s.bin(unitMsg(STREAM.units[3]));
    assert.ok(v.stats().fps > 0);
    assert.match(say(v.el), /Press to screen: about 120 ms here · \d+ frames a second/);
    v.close();
  } finally {
    Date.now = realNow;
    FakeDecoder.colour = 10;
  }
  assert.equal(W.screenMeasureWords({}), '');
  assert.equal(W.screenMeasureWords({ pressMs: 87.4 }), 'Press to screen: about 87 ms here');
});

// One digit of the counter at its real size on a 1080 x 2400 phone: thin strokes (5 px) in about 34 x 52 px, its
// corner at (x, y) of the device, as fractions of the screen; dark (30) on a light screen (240).
const SEGMENTS = { a: [0, 0, 34, 5], b: [29, 5, 5, 18.5], c: [29, 28.5, 5, 18.5], d: [0, 47, 34, 5], e: [0, 28.5, 5, 18.5], f: [0, 5, 5, 18.5], g: [0, 23.5, 34, 5] };
const SHAPES = { 3: 'abcdg', 4: 'bcfg' };
const digit = (n, x, y) => [...SHAPES[n]].map((k) => {
  const [dx, dy, w, hgt] = SEGMENTS[k];
  return { x: (x + dx) / 1080, y: (y + dy) / 2400, w: w / 1080, h: hgt / 2400, colour: 30 };
});

test('E6 M1 one digit at its real size counts as the changed picture (3 to 4); the noise of the video does not', async () => {
  withDecoder();
  const realNow = Date.now;
  let clock = 2_000_000;
  Date.now = () => clock;
  try {
    const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
    const s = last();
    s.onopen();
    s.text({ t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
    s.text({ t: 'start', width: 1080, height: 2400 });
    FakeDecoder.colour = 240;
    FakeDecoder.spots = digit(3, 491, 727);
    s.bin(unitMsg(STREAM.units[0]));
    const canvas = v.el.querySelector('canvas');
    canvas.getBoundingClientRect = box(240, 400);
    canvas.listeners.pointerdown({ clientX: 200, clientY: 350, timeStamp: 1, button: 0, preventDefault() {} });
    canvas.listeners.pointerup({ clientX: 200, clientY: 350, timeStamp: 2 });
    clock += 50;
    FakeDecoder.noise = 6; // the same screen, coded again: noise, not a change
    s.bin(unitMsg(STREAM.units[1]));
    assert.equal(v.stats().pressMs, null, 'noise is not a change');
    clock += 60;
    FakeDecoder.spots = digit(4, 491, 727);
    s.bin(unitMsg(STREAM.units[2]));
    assert.equal(v.stats().pressMs, 110, 'the first picture with the digit changed');
    v.close();
  } finally {
    Date.now = realNow;
    Object.assign(FakeDecoder, { colour: 10, spot: null, spots: null, noise: 0 });
  }
});

test('E10 one frame a second is said in the singular', () => {
  assert.equal(W.screenMeasureWords({ fps: 1.2 }), '1 frame a second');
  assert.equal(W.screenMeasureWords({ fps: 0.6 }), '1 frame a second');
  assert.equal(W.screenMeasureWords({ pressMs: 615, fps: 4 }), 'Press to screen: about 615 ms here · 4 frames a second');
});

test('E10 the name: a short true name, and the rest of the whole name where there is room', () => {
  withDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator · 1080 × 2400', full: true });
  const name = byClass(v.el, 'dscr-name')[0];
  assert.equal(texts(name).join(''), 'Android emulator · 1080 × 2400', 'the whole name');
  assert.equal(texts(byClass(name, 'dscr-name-short')[0]).join(''), 'Android emulator');
  assert.equal(texts(byClass(name, 'dscr-name-more')[0]).join(''), ' · 1080 × 2400');
  assert.equal(name.attrs.title, 'Android emulator · 1080 × 2400');
  v.close();
  const plain = createDeviceScreen({ id: 'p2', name: 'Pixel' });
  assert.equal(texts(byClass(plain.el, 'dscr-name')[0]).join(''), 'Pixel');
  assert.equal(byClass(plain.el, 'dscr-name-more').length, 0);
  plain.close();
});

test('a browser without the decoder: the design\'s line and a picture each second; presses still work', async () => {
  withoutDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
  const s = last();
  assert.equal(s.url, 'ws://dash.test:7433/api/preview/p1/screen?video=0', 'no video is asked for');
  s.onopen();
  s.text({ t: 'state', state: 'ready', width: 1080, height: 2400, since: 1, error: null });
  assert.match(say(v.el), /This browser cannot play the screen: use Chrome, or Safari 17 or later\. Showing a picture every second instead\. Presses still work\./);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(s.sent.filter((m) => m.t === 'shot').length, 1, 'a picture asked after a second');
  s.bin([2, 0x89, 0x50, 0x4e, 0x47]);
  const img = v.el.querySelector('img');
  assert.match(img.src, /^blob:/);
  Object.assign(img, { naturalWidth: 540, naturalHeight: 1200 });
  img.onload();
  assert.equal(img.parentNode && img.parentNode.className.includes('dscr-stage'), true, 'not an empty box: the picture');
  img.getBoundingClientRect = box(270, 600);
  img.listeners.pointerdown({ clientX: 135, clientY: 300, timeStamp: 1, button: 0, preventDefault() {} });
  img.listeners.pointerup({ clientX: 135, clientY: 300, timeStamp: 50 });
  assert.deepEqual(s.sent.at(-1), { t: 'tap', x: 540, y: 1200 });
  v.close();
  withDecoder();
});

test('a hidden page pauses the stream and plays it again when shown', () => {
  withDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
  const s = last();
  s.onopen();
  assert.equal(typeof visibility, 'function');
  document.hidden = true;
  visibility();
  document.hidden = false;
  visibility();
  assert.deepEqual(s.sent, [{ t: 'pause' }, { t: 'play' }]);
  v.close();
  assert.equal(visibility, null, 'closed: it listens no more');
});

test('a cut connects again by itself, saying so; another screen is told, with Take over; a stopped device says so', async () => {
  withDecoder();
  const v = createDeviceScreen({ id: 'p1', name: 'Android emulator' });
  let s = last();
  s.onopen();
  const before = FakeSocket.all.length;
  s.onclose({ code: 1006 });
  assert.match(say(v.el), /The screen stopped: the connection was cut\. \| Connecting again…/);
  assert.ok(btn(v.el, 'Reconnect'));
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(FakeSocket.all.length, before + 1, 'connected again within the first 300 ms');
  s = last();
  s.onopen();
  s.onclose({ code: 4001 });
  assert.match(say(v.el), /Opened on another screen\./);
  btn(v.el, 'Take over').listeners.click();
  assert.equal(last().url, 'ws://dash.test:7433/api/preview/p1/screen?take=1');
  s = last();
  s.onopen();
  s.onclose({ code: 4002 });
  assert.match(say(v.el), /Opened on another screen\./);
  assert.ok(btn(v.el, 'Take over'), 'the one taken over can take it back');
  btn(v.el, 'Take over').listeners.click();
  s = last();
  s.onopen();
  s.text({ t: 'state', state: 'failed', since: 1, error: 'The emulator did not start: no space left on the device.' });
  assert.match(say(v.el), /The device did not start \| The emulator did not start: no space left on the device\./);
  assert.doesNotMatch(say(v.el), /did not start: The emulator/, 'the sentence is said once');
  s.text({ t: 'state', state: 'failed', since: 2, error: 'The emulator stopped: killed.' });
  assert.match(say(v.el), /The device stopped \| The emulator stopped: killed\./);
  s.onclose({ code: 4404 });
  assert.match(say(v.el), /Not running \| The device is not running\./);
  const n = FakeSocket.all.length;
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(FakeSocket.all.length, n, 'a stopped device is not asked again');
  v.close();
});

test('another computer\'s page: the socket goes to /m/<computer>/…, the hub\'s relay', () => {
  withDecoder();
  machine.set('box2');
  try {
    const v = createDeviceScreen({ id: 'p9', name: 'Android emulator' });
    assert.equal(last().url, 'ws://dash.test:7433/m/box2/api/preview/p9/screen');
    v.close();
  } finally {
    machine.set(null);
  }
});

// ---------- the sheet and the pane ----------
const DEVICE = { id: 'pv1', project: 'app', state: 'running', port: null, appKind: 'flutter', kind: 'computer', address: null, open: null, frame: null, tail: [], kinds: [], checking: 0, check: null, screen: { state: 'ready', width: 1080, height: 2400, since: 1, error: null } };
const SITE = { id: 'pv2', project: 'shop', state: 'running', port: 5100, appKind: 'next', kind: 'computer', address: 'http://127.0.0.1:5100/', open: 'http://127.0.0.1:5100/', frame: 'allowed', tail: [], kinds: [], checking: 0, check: null };
// The emulator of the project as GET /api/preview/emulator gives it: the app runs on it, its screen is ready.
const EMU = { app: { state: 'running', emulator: { state: 'ready' }, reload: null, tail: [] }, setup: { state: 'none' }, screen: { id: 'pv1', state: 'ready', width: 1080, height: 2400, since: 1, error: null } };
const posted = [];
function serve(state, emu = EMU) {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init && init.method === 'POST') posted.push([u, JSON.parse(init.body || '{}')]);
    const data = u.startsWith('/api/preview/devices') ? { mobile: true, rows: [{ id: 'android', state: 'offered', press: 'Open', line: '' }], away: [], recommended: 'android', pick: 'android' }
      : u.startsWith('/api/preview/emulator/reload') ? { ...emu, app: { ...emu.app, reload: { how: 'reload', state: 'done', at: 0, line: 'Reloaded 1 of 9 libraries in 210ms.' } }, reloaded: 'done' }
        : u.startsWith('/api/preview/emulator') ? emu : u.startsWith('/api/preview?') ? state : {};
    return { ok: true, status: 200, json: async () => data };
  };
}

test('what the pane shows: the device\'s screen for a device preview; a website exactly as before', () => {
  assert.equal(PW.paneShows(DEVICE), 'screen');
  assert.equal(PW.paneShows({ ...DEVICE, state: 'starting' }), 'screen', 'the viewer says the device\'s own state words');
  assert.equal(PW.paneShows({ ...DEVICE, state: 'none' }), 'screen', 'the emulator runs with no website of the project');
  assert.equal(PW.paneShows({ ...DEVICE, state: 'stopped', screen: null }), 'gone');
  assert.equal(PW.paneShows({ ...SITE, screen: DEVICE.screen }), 'frame', 'a website that shows stays');
  assert.equal(PW.paneShows(SITE), 'frame');
  assert.equal(PW.screenName(DEVICE), 'Android emulator · 1080 × 2400');
  withDecoder();
  const p = createPreviewPane({ id: 'c1', put() {}, onToggle() {} });
  assert.equal(p.show(DEVICE), true);
  assert.ok(p.el.querySelector('.dscr'), 'the viewer in the pane');
  assert.equal(p.el.querySelector('iframe'), null);
  assert.equal(last().url, 'ws://dash.test:7433/api/preview/pv1/screen');
  const s = last();
  p.sync({ ...DEVICE });
  assert.equal(last(), s, 'the same device: the same viewer, not a new socket');
  p.sync(SITE);
  assert.equal(s.closed, true, 'a website again: the viewer ends');
  assert.ok(p.el.querySelector('iframe'));
  p.close();
});

test('the chat page is left while the pane shows a device: its viewer ends, the socket is closed and does not connect again', () => {
  withDecoder();
  wide = true;
  const p = createPreviewPane({ id: 'c1', put() {}, onToggle() {} });
  assert.equal(p.show(DEVICE), true);
  const s = last();
  const before = FakeSocket.all.length;
  p.stop(); // another page of Hoprig: the chat page's clean-up
  assert.equal(s.closed, true, 'the one viewer of the device does not stay behind the page');
  assert.equal(visibility, null, 'no listener of the page left behind');
  s.onclose?.({ code: 1006 });
  assert.equal(FakeSocket.all.length, before, 'no new socket after the page went');
});

test('the sheet\'s Open for a device: beside the chat on a wide screen, the whole screen with a way back on a phone', async () => {
  withDecoder();
  serve({ ...DEVICE, state: 'none', screen: { ...DEVICE.screen, id: 'pv1' } });
  wide = true;
  const shown = [];
  const pane = { show: (s) => (shown.push(s.id), true), sync() {}, listen() {}, close() {} };
  const wideSheet = createPreview({ id: 'c1', put() {}, pane });
  await wideSheet.open();
  await settle();
  const sheet = () => document.body.children.at(-1);
  const press = (label) => byClass(document.body, 'btn').find((b) => texts(b).join('') === label);
  assert.ok(press('Open'), say(document.body));
  assert.ok(!byClass(document.body, 'btn').some((b) => texts(b).join('').includes('Open at phone size')), 'not a website\'s Open');
  press('Open').listeners.click();
  assert.deepEqual(shown, ['pv1']);
  sheet()?.close?.();
  await settle();
  wide = false;
  coarse = true;
  const phoneSheet = createPreview({ id: 'c2', put() {}, pane: null });
  await phoneSheet.open();
  await settle();
  press('Open').listeners.click();
  const full = byClass(document.body, 'dscr-full')[0];
  assert.ok(full, 'the whole screen on a phone');
  assert.ok(btn(full, 'Back to the chat'));
  // The viewer's Reload is the app's hot reload on the emulator (flutter run's own r), said at the tool's own line.
  btn(full, 'Reload').listeners.click();
  await settle();
  assert.ok(posted.some(([u, b]) => u.endsWith('/api/preview/emulator/reload') && b.how === 'reload'), JSON.stringify(posted));
  btn(full, 'Back to the chat').listeners.click();
  assert.equal(byClass(document.body, 'dscr-full').length, 0, 'back to the chat');
  // Another page of Hoprig (the address changed) ends the whole-screen view too.
  let hashFn = null;
  const was = window.addEventListener;
  window.addEventListener = (k, fn) => { if (k === 'hashchange') hashFn = fn; };
  await phoneSheet.open();
  await settle();
  press('Open').listeners.click();
  assert.equal(byClass(document.body, 'dscr-full').length, 1);
  hashFn();
  assert.equal(byClass(document.body, 'dscr-full').length, 0, 'gone with the page');
  window.addEventListener = was;
  wide = true;
  coarse = false;
});
