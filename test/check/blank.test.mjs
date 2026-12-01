// Is a picture still blank (src/check/blank.mjs): PNGs made here, with the row filters a browser uses.
import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { BLANK_PIXELS, STEADY_SHARE, changedShare, decodePng, drawnPixels, isBlank, isSteady } from '../../src/check/blank.mjs';

const crc = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
};
const chunk = (kind, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(kind, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(kind, 'latin1'), body])), 0);
  return Buffer.concat([head, body, tail]);
};
/** An RGBA PNG of w × h from pixel(x, y) → [r, g, b], each row with `filter` (0 none, 1 sub, 2 up). */
function png(w, h, pixel, filter = 0) {
  const stride = w * 4;
  const plain = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [r, g, b] = pixel(x, y);
    plain.set([r, g, b, 255], y * stride + x * 4);
  }
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y += 1) {
    raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i += 1) {
      const v = plain[y * stride + i];
      const left = i >= 4 ? plain[y * stride + i - 4] : 0;
      const up = y > 0 ? plain[(y - 1) * stride + i] : 0;
      raw[y * (stride + 1) + 1 + i] = (v - (filter === 1 ? left : filter === 2 ? up : 0)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('one flat colour is blank, whatever the colour; a little drawn is not', () => {
  for (const filter of [0, 1, 2]) {
    assert.equal(drawnPixels(png(40, 30, () => [255, 255, 255], filter)), 0);
    assert.equal(isBlank(png(40, 30, () => [34, 170, 102], filter)), true, 'a green page with nothing on it');
    const text = png(40, 30, (x, y) => (x >= 5 && x < 15 && y >= 5 && y < 9 ? [20, 20, 20] : [255, 255, 255]), filter);
    assert.equal(drawnPixels(text), 40, `filter ${filter}`);
    assert.equal(isBlank(text), false);
  }
  assert.equal(isBlank(png(40, 30, (x, y) => (x < 3 && y < 3 ? [0, 0, 0] : [255, 255, 255]))), true, `under ${BLANK_PIXELS} pixels is not a page`);
  assert.equal(isBlank(png(40, 30, (x) => (x === 10 ? [250, 250, 250] : [255, 255, 255]))), true, 'a soft edge of nothing is the same colour');
});

test('what is not a PNG it can read is never called blank', () => {
  assert.equal(decodePng(Buffer.from('RIFF....WEBP')), null);
  assert.equal(drawnPixels(Buffer.alloc(0)), null);
  assert.equal(isBlank(Buffer.from('not a picture')), false);
});

test('steady: the same picture, or one with a blinking caret, stands still; a moving bar or new content does not', () => {
  const W = 390;
  const H = 200;
  const page = (extra = () => null) => png(W, H, (x, y) => extra(x, y) || (y < 20 ? [30, 90, 200] : [255, 255, 255]));
  const base = page();
  assert.equal(changedShare(base, page()), 0);
  assert.equal(isSteady(base, page()), true);
  const caret = page((x, y) => (x >= 100 && x < 102 && y >= 60 && y < 76 ? [0, 0, 0] : null)); // 32 pixels
  assert.ok(changedShare(base, caret) <= STEADY_SHARE);
  assert.equal(isSteady(base, caret), true, 'a blinking caret is not a change of the page');
  const bar = (at) => page((x, y) => (y >= 20 && y < 24 && x >= at && x < at + 100 ? [30, 90, 200] : null));
  assert.equal(isSteady(bar(0), bar(150)), false, 'a loading bar that moves');
  assert.equal(isSteady(base, page((x, y) => (y > 40 && y < 120 && x < 300 ? [20, 20, 20] : null))), false, 'the content came');
  assert.equal(changedShare(base, png(W, H + 1, () => [255, 255, 255])), 1, 'pictures of two sizes are not the same');
  assert.equal(changedShare(base, Buffer.from('not a png')), 1);
});
