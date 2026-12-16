// A9: one time and date form from one helper (lib.js): "14:02" and "Fri 18 Dec". Times were written three ways
// ("02:14", "02:14 AM", "As of 02:17 AM.") and dates two.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = globalThis.window || { addEventListener() {} };
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { ago, chatFullTime, clockAt, dateOf, dayWords, fullTime, timeAndDate, timeOf, until } = await import('../../web/lib.js');

const at = new Date(2026, 11, 18, 14, 2, 34).getTime(); // Fri 18 Dec 2026, 14:02:34 local
const now = new Date(2026, 11, 18, 20, 0).getTime();

test('a time is 24 hours, no seconds, no AM or PM', () => {
  assert.equal(timeOf(at), '14:02');
  assert.equal(timeOf(new Date(2026, 0, 1, 2, 5).getTime()), '02:05');
  assert.doesNotMatch(timeOf(at), /AM|PM|:34/);
});

test('a date is the short day, the day of the month and the short month; the year only in another year', () => {
  assert.equal(dateOf(at, now), 'Fri 18 Dec');
  assert.equal(dateOf(new Date(2025, 6, 4).getTime(), now), 'Fri 4 Jul 2025');
});

test('a moment: the time today, the date and the time on another day', () => {
  assert.equal(timeAndDate(at, now), '14:02');
  assert.equal(timeAndDate(at, new Date(2026, 11, 20, 9).getTime()), 'Fri 18 Dec 14:02');
  assert.match(clockAt(Date.now()), /^\d\d:\d\d$/, 'clockAt takes the same time form');
});

test('the date and the time together, and the seconds only where a line asks for them', () => {
  assert.equal(fullTime(at, now), 'Fri 18 Dec 14:02');
  assert.equal(timeOf(at, { seconds: true }), '14:02:34');
});

test('a time days away takes the same form; the chat keeps its own dates (the owner\'s word, 16 Dec 2026)', () => {
  assert.equal(until(at, new Date(2026, 11, 16, 9).getTime()), 'Fri 14:02');
  const later = new Date(2026, 11, 28, 9).getTime();
  assert.equal(ago(at, later, { dates: true }), new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }));
  assert.equal(dayWords(at, later), new Date(at).toLocaleDateString([], { day: 'numeric', month: 'long' }));
  assert.equal(chatFullTime(at), new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
});
