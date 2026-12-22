// Sending on a QR number (src/desk/qr/send.mjs): replies only, the pace and the caps, the id per outbox key, what
// Baileys is given, and how a failure of Baileys is said. Made-up data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-qrsend-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'state') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const Q = await import('../../../src/desk/qr/send.mjs');
const { SendError } = await import('../../../src/desk/transport.mjs');

const H = 60 * 60 * 1000;

test('replies only: within 24 hours of his last message, never a first message', () => {
  const now = Date.UTC(2026, 11, 21, 12);
  assert.equal(Q.canReply(now - 23 * H, now), true);
  assert.equal(Q.canReply(now - 24 * H, now), true, 'the edge is in');
  assert.equal(Q.canReply(now - 24 * H - 1, now), false);
  assert.equal(Q.canReply(null, now), false, 'he never wrote');
  assert.equal(Q.canReply(0, now), false);
});

test('typing: a rule 2 to 5 s, a person under 1.5 s', () => {
  assert.equal(Q.typingMs('rule', () => 0), 2000);
  assert.equal(Q.typingMs('rule', () => 0.9999), 4999);
  assert.equal(Q.typingMs('person', () => 0), 800);
  assert.ok(Q.typingMs('person', () => 0.9999) < 1500);
});

test('the caps: 30 rule answers and 120 sends in all in any 60 minutes, free again when the oldest leaves', () => {
  let t = 1_000_000;
  const p = Q.makePacer({ now: () => t });
  for (let i = 0; i < 30; i += 1) {
    assert.equal(p.check('rule').ok, true, `rule ${i}`);
    p.take('rule');
    t += 1000;
  }
  const no = p.check('rule');
  assert.equal(no.ok, false);
  assert.equal(no.retryAt, 1_000_000 + H);
  assert.equal(p.check('person').ok, true, 'a person still may');
  for (let i = 0; i < 90; i += 1) p.take('person');
  assert.equal(p.check('person').ok, false, '120 in all');
  t = 1_000_000 + H + 1;
  assert.equal(p.check('rule').ok, true, 'the first rule answer left the window');
  assert.equal(p.count(), 119);
});

test('one id per outbox key: the same key on the same number is the same WhatsApp id', () => {
  const a = Q.outId('n_test1', 'o_key1');
  assert.match(a, /^3EB0[0-9A-F]{18}$/);
  assert.equal(Q.outId('n_test1', 'o_key1'), a);
  assert.notEqual(Q.outId('n_test1', 'o_key2'), a);
  assert.notEqual(Q.outId('n_test2', 'o_key1'), a);
});

test('content: text, a file from the media folder with its caption, never a file from elsewhere, never a template', () => {
  const media = path.join(tmp, 'state', 'desk', 'media');
  fs.mkdirSync(media, { recursive: true });
  const pic = path.join(media, 'p1.jpg');
  fs.writeFileSync(pic, 'made-up picture');
  const pdf = path.join(media, 'rates.pdf');
  fs.writeFileSync(pdf, 'made-up pdf');
  const svg = path.join(media, 'x.svg');
  fs.writeFileSync(svg, '<svg/>');
  assert.deepEqual(Q.contentFor({ key: 'k', body: 'hello' }, { mediaDir: media }), { text: 'hello' });
  const img = Q.contentFor({ key: 'k', body: 'yeh dekho', media: { path: pic, type: 'image/jpeg' } }, { mediaDir: media });
  assert.equal(img.caption, 'yeh dekho');
  assert.equal(img.image.toString(), 'made-up picture');
  const doc = Q.contentFor({ key: 'k', media: { path: pdf, type: 'application/pdf', name: 'Rates.pdf' } }, { mediaDir: media });
  assert.equal(doc.fileName, 'Rates.pdf');
  assert.ok(Q.contentFor({ key: 'k', media: { path: svg, type: 'image/svg+xml' } }, { mediaDir: media }).document, 'SVG goes as a document');
  const outside = path.join(tmp, 'outside.txt');
  fs.writeFileSync(outside, 'not for sending');
  for (const p of [outside, path.join(media, '..', '..', '..', 'outside.txt'), path.join(media, 'missing.jpg')]) {
    assert.throws(() => Q.contentFor({ key: 'k', media: { path: p, type: 'image/jpeg' } }, { mediaDir: media }), (e) => e instanceof SendError && e.code === 'rejected', p);
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(media, 'link.jpg'));
    assert.throws(() => Q.contentFor({ key: 'k', media: { path: path.join(media, 'link.jpg'), type: 'image/jpeg' } }, { mediaDir: media }), /media folder/);
  }
  assert.throws(() => Q.contentFor({ key: 'k', template: { name: 'hello_world', language: 'en_US', params: [] } }, { mediaDir: media }), (e) => e.code === 'rejected');
  assert.equal(Q.fileKind('video/mp4'), 'video');
  assert.equal(Q.fileKind('audio/ogg'), 'audio');
  assert.equal(Q.fileKind(''), 'document');
});

test('a Baileys failure as the contract says it: closed, network, refused', () => {
  assert.equal(Q.sendErrorOf({ output: { statusCode: 428 } }).code, 'not-linked');
  assert.equal(Q.sendErrorOf(new Error('Connection Closed')).code, 'not-linked');
  assert.equal(Q.sendErrorOf({ output: { statusCode: 408 } }).code, 'network');
  assert.equal(Q.sendErrorOf(Object.assign(new Error('x'), { code: 'ECONNRESET' })).code, 'network');
  const r = Q.sendErrorOf(new Error('not-acceptable'));
  assert.equal(r.code, 'rejected');
  assert.equal(r.retry, false);
});
