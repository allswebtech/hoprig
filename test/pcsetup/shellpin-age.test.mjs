// The pin's age at a release: tools/headless-shell-pin.mjs writes the day it made the pin, and the release check
// (tools/release-notes.mjs) refuses a pin more than PIN_MAX_DAYS days old while Chrome for Testing's Stable is another
// version, so a release does not ship a shell that many security fixes behind.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const { PIN_FILE, PIN_MAX_DAYS, checkPin, pinAgeError } = await import('../../src/pcsetup/shellpin.mjs');
const { releaseNotes } = await import('../../tools/release-notes.mjs');

const pin = (pinned) => ({ version: '159.0.8154.107', ...(pinned === undefined ? {} : { pinned }) });
const day = (s) => new Date(`${s}T12:00:00Z`);

test('a pin of the current Stable is never too old; another Stable allows it 14 days', () => {
  assert.equal(PIN_MAX_DAYS, 14);
  assert.equal(pinAgeError(pin('2026-01-01'), '159.0.8154.107', day('2026-12-20')), null, 'still the Stable: any age');
  assert.equal(pinAgeError(pin(), '159.0.8154.107', day('2026-12-20')), null, 'still the Stable: no date needed');
  assert.equal(pinAgeError(pin('2026-12-06'), '159.0.8154.112', day('2026-12-20')), null, '14 days');
  const old = pinAgeError(pin('2026-12-05'), '159.0.8154.112', day('2026-12-20'));
  assert.match(old, /15 days old/);
  assert.match(old, /159\.0\.8154\.112/);
  assert.match(old, /node tools\/headless-shell-pin\.mjs/);
  assert.match(pinAgeError(pin(), '159.0.8154.112', day('2026-12-20')), /no date/, 'a pin without its day is refused once Stable moved');
  assert.match(pinAgeError(pin('20 Dec'), '159.0.8154.112', day('2026-12-20')), /no date/);
  assert.match(pinAgeError(pin('2026-12-19'), 'latest', day('2026-12-20')), /Stable version/, 'a list without a version is not a pass');
});

test('the release check refuses an old pin and passes a current one', () => {
  const base = { tag: 'v1.2.3', version: '1.2.3', skillVersion: '1.2.3', changelog: '## 1.2.3 (20 December 2026)\n\n- A change.\n' };
  assert.throws(() => releaseNotes({ ...base, pin: pin('2026-11-01'), stable: '159.0.8154.112', today: day('2026-12-20') }), /headless shell.*days old/);
  assert.match(releaseNotes({ ...base, pin: pin('2026-12-19'), stable: '159.0.8154.112', today: day('2026-12-20') }).notes, /A change/);
  assert.match(releaseNotes({ ...base, pin: pin('2026-01-01'), stable: '159.0.8154.107', today: day('2026-12-20') }).notes, /A change/);
});

test('the shipped pin carries the day it was made, not a day to come, and still passes the check', () => {
  const p = JSON.parse(fs.readFileSync(PIN_FILE, 'utf8'));
  assert.match(p.pinned, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Date.parse(`${p.pinned}T00:00:00Z`) <= Date.now());
  assert.deepEqual(checkPin(p), []);
});
