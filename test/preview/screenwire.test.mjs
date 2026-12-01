// The device screen's small framing (src/preview/screenwire.mjs): the page's messages checked against the device's size
// before they reach the emulator module, and a recorded H.264 stream (test/preview/fixtures/screen.h264, made by hand by
// fixtures/h264.mjs: the work computer has no ffmpeg) cut into the access units the page decodes, however its bytes
// arrive.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { AccessUnits, FLAG_KEY, KEYS, KIND, TEXT_MAX, checkMessage, nalType, shotMessage, videoMessage } from '../../src/preview/screenwire.mjs';
import { FIXTURE, makeStream } from './fixtures/h264.mjs';

const SIZE = { width: 1080, height: 2400 };
const ok = (m) => checkMessage(JSON.stringify(m), SIZE);

test('input is passed on exactly when it is inside the device and of the closed list', () => {
  assert.deepEqual(ok({ t: 'tap', x: 0, y: 2399 }), { event: { type: 'tap', x: 0, y: 2399 } });
  assert.deepEqual(ok({ t: 'tap', x: 2399, y: 0 }), { event: { type: 'tap', x: 2399, y: 0 } }, 'the device turned');
  assert.deepEqual(ok({ t: 'swipe', x1: 10, y1: 2000, x2: 10, y2: 300, ms: 250 }), { event: { type: 'swipe', x1: 10, y1: 2000, x2: 10, y2: 300, ms: 250 } });
  assert.deepEqual(ok({ t: 'swipe', x1: 500, y1: 500, x2: 500, y2: 500, ms: 600 }), { event: { type: 'swipe', x1: 500, y1: 500, x2: 500, y2: 500, ms: 600 } }, 'a long press');
  for (const key of KEYS) assert.deepEqual(ok({ t: 'key', key }), { event: { type: 'key', key } });
  assert.deepEqual(ok({ t: 'text', text: 'नमस्ते hello' }), { event: { type: 'text', text: 'नमस्ते hello' } });
  for (const t of ['shot', 'pause', 'play', 'again']) assert.deepEqual(ok({ t }), { event: { type: t } });
});

test('input outside the screen, of another kind or too long is refused with why', () => {
  const bad = (m) => {
    const r = typeof m === 'string' ? checkMessage(m, SIZE) : ok(m);
    assert.ok(r.error && !r.event, JSON.stringify(m));
    return r.error;
  };
  assert.match(bad({ t: 'tap', x: 2400, y: 5 }), /outside/);
  assert.match(bad({ t: 'tap', x: 1500, y: 1500 }), /outside/, 'inside neither way round');
  assert.match(bad({ t: 'swipe', x1: 2000, y1: 5, x2: 5, y2: 2000, ms: 100 }), /outside/, 'the two ends in two ways round');
  bad({ t: 'tap', x: -1, y: 5 });
  bad({ t: 'tap', x: 1.5, y: 5 });
  bad({ t: 'tap', x: '5', y: 5 });
  bad({ t: 'tap', x: 5, y: 5, extra: 1 });
  assert.match(bad({ t: 'swipe', x1: 1, y1: 1, x2: 1, y2: 2400, ms: 100 }), /outside/);
  assert.match(bad({ t: 'swipe', x1: 1, y1: 1, x2: 1, y2: 2, ms: 0 }), /ms/);
  bad({ t: 'swipe', x1: 1, y1: 1, x2: 1, y2: 2, ms: 5001 });
  assert.match(bad({ t: 'key', key: 'power' }), /one of back, home, recents, enter, delete/);
  assert.match(bad({ t: 'text', text: 'x'.repeat(TEXT_MAX + 1) }), /at most 200/);
  bad({ t: 'text', text: '' });
  assert.match(bad({ t: 'text', text: 'a\nb' }), /keys, not text/);
  bad({ t: 'shot', x: 1 });
  bad({ t: 'shell', cmd: 'reboot' });
  bad('not json');
  bad(JSON.stringify({ t: 'text', text: 'x'.repeat(2000) }));
  assert.ok(checkMessage(JSON.stringify({ t: 'tap', x: 1, y: 1 }), null).error, 'no size known: nothing is inside');
});

test('the binary messages: a kind byte, a key flag, then the bytes as they are', () => {
  const v = videoMessage(Buffer.from([0, 0, 0, 1, 0x65]), true);
  assert.deepEqual([...v], [KIND.video, FLAG_KEY, 0, 0, 0, 1, 0x65]);
  assert.equal(videoMessage(Buffer.from([1]), false)[1], 0);
  assert.deepEqual([...shotMessage(Buffer.from([0x89, 0x50]))], [KIND.shot, 0x89, 0x50]);
});

test('the recorded stream is cut into its access units, whole or byte by byte, a key unit first', () => {
  const { bytes, units } = makeStream();
  assert.deepEqual(fs.readFileSync(FIXTURE), bytes, 'the kept file is the one fixtures/h264.mjs makes');
  const cut = (chunks) => {
    const a = new AccessUnits();
    const out = [];
    for (const c of chunks) out.push(...a.push(c));
    out.push(...a.flush());
    return out;
  };
  const want = units.map((u) => ({ unit: u.bytes, key: u.key }));
  assert.deepEqual(cut([bytes]), want);
  assert.deepEqual(cut([...bytes].map((b) => Buffer.from([b]))), want, 'byte by byte');
  const odd = [];
  for (let i = 0; i < bytes.length; i += 777) odd.push(bytes.subarray(i, i + 777));
  assert.deepEqual(cut(odd), want);
  assert.equal(nalType(want[0].unit), 7, 'a key unit begins with the sequence settings');
});

test('a quiet stream gives its last picture at once; bytes that went on after it wait for the next key unit', () => {
  const { units } = makeStream(['red', 'green'], 1);
  const a = new AccessUnits();
  assert.deepEqual(a.push(units[0].bytes), [], 'the last NAL is not known to be whole yet');
  assert.deepEqual(a.flush(), [{ unit: units[0].bytes, key: true }], 'the quiet moment gives it');
  // A P picture whose bytes come in two parts with a quiet moment between: the first part went out, so the picture is
  // lost, and so is everything up to the next key unit.
  const p = units[1].bytes;
  a.push(p.subarray(0, 6));
  a.flush();
  assert.deepEqual(a.push(p.subarray(6)), []);
  const later = a.push(units[2].bytes);
  assert.deepEqual(later, [], 'held back');
  assert.deepEqual(a.flush(), [{ unit: units[2].bytes, key: true }], 'the next key unit comes through');
});
