// The device screen's video in a REAL browser (headless Chrome): the recorded H.264 stream (test/preview/fixtures, made
// by hand), framed as the screen socket frames it, read back by the viewer's own rules (web/chat/screencore.js:
// readBinary, codecOf) and decoded by the browser's own WebCodecs decoder onto a canvas: one picture per access unit,
// each the colour that was recorded (within the rounding of the browser's own colour conversion). Pages on 127.0.0.1 only. Skipped where no Chrome is found, and said so where this
// Chrome has no H.264 decoder (then the faked decoder of test/chat/devicescreen.test.mjs is all there is).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { COLOURS, makeStream } from './fixtures/h264.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { findChrome, launchChrome } = await import('../../src/check/browser.mjs');
const skip = (process.platform === 'win32' && 'proven on Linux') || (!findChrome() && 'no Chrome on this computer')
  || (process.platform === 'darwin' && process.env.CI && 'Chrome on the public macOS test computers does not answer a page load within a minute; proven on Linux');

const STREAM = makeStream(['red', 'green', 'blue'], 2);
const PAGE = `<!doctype html><meta charset="utf-8"><canvas id="c"></canvas><script type="module" src="/t.js"></script>`;
const SCRIPT = `
import { codecOf, readBinary } from '/screencore.js';
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
window.result = (async () => {
  const units = await (await fetch('/units.json')).json();
  if (typeof VideoDecoder !== 'function') return { decoder: false };
  const codec = codecOf(bytes(units[0].b64));
  const support = await VideoDecoder.isConfigSupported({ codec, optimizeForLatency: true });
  if (!support.supported) return { decoder: true, supported: false, codec };
  const c = document.getElementById('c');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const colours = [];
  let err = null;
  const dec = new VideoDecoder({
    output: (f) => {
      if (c.width !== f.displayWidth || c.height !== f.displayHeight) { c.width = f.displayWidth; c.height = f.displayHeight; }
      ctx.drawImage(f, 0, 0);
      f.close();
      colours.push([...ctx.getImageData(24, 40, 1, 1).data.slice(0, 3)]);
    },
    error: (e) => { err = String(e); },
  });
  dec.configure({ codec, optimizeForLatency: true });
  let ts = 0;
  for (const u of units) {
    const b = bytes(u.b64);
    const msg = new Uint8Array(b.length + 2);
    msg[0] = 1;
    msg[1] = u.key ? 1 : 0;
    msg.set(b, 2);
    const m = readBinary(msg.buffer);
    dec.decode(new EncodedVideoChunk({ type: m.key ? 'key' : 'delta', timestamp: (ts += 33333), data: m.bytes }));
  }
  await dec.flush();
  return { decoder: true, supported: true, codec, colours, width: c.width, height: c.height, err };
})();
`;

const server = http.createServer((req, res) => {
  const send = (type, body) => {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  if (req.url === '/') return send('text/html; charset=utf-8', PAGE);
  if (req.url === '/t.js') return send('text/javascript', SCRIPT);
  if (req.url === '/screencore.js') return send('text/javascript', fs.readFileSync(path.join(ROOT, 'web', 'chat', 'screencore.js')));
  if (req.url === '/units.json') return send('application/json', JSON.stringify(STREAM.units.map((u) => ({ key: u.key, b64: u.bytes.toString('base64') }))));
  res.writeHead(404);
  res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
let chrome = null;
test.after(async () => {
  if (chrome) await chrome.close();
  await new Promise((r) => server.close(r));
});

test('the recorded stream, framed as the socket frames it, is decoded by the browser onto a canvas', { skip }, async (t) => {
  process.env.HOPRIG_SEAL_REAL = path.basename(findChrome()); // seal: only a real browser shows that its own WebCodecs decoder draws the recorded stream; it opens a page on 127.0.0.1 only
  try {
    chrome = await launchChrome();
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is started; nothing else of the file needs it
  }
  await chrome.goto(`http://127.0.0.1:${server.address().port}/`, 300);
  let r = null;
  for (let i = 0; i < 50 && !r; i++) {
    r = await chrome.evaluate('window.result ? window.result : null');
    if (!r) await chrome.sleep(100);
  }
  assert.ok(r, `the page ran: ${chrome.errors.join(' | ')}`);
  if (!r.decoder || !r.supported) return t.skip(`this Chrome has no H.264 decoder in WebCodecs (${JSON.stringify(r)}): the faked decoder's tests stand`);
  assert.equal(r.codec, 'avc1.42c01e');
  assert.equal(r.err, null);
  assert.deepEqual([r.width, r.height], [48, 80], 'the canvas at the stream\'s own size');
  assert.equal(r.colours.length, STREAM.units.length, 'one picture per access unit');
  r.colours.forEach((rgb, i) => {
    const want = COLOURS[STREAM.units[i].colour].rgb;
    assert.ok(rgb.every((v, k) => Math.abs(v - want[k]) <= 40), `picture ${i}: ${rgb} is not ${STREAM.units[i].colour}`);
  });
});
