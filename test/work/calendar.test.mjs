// Today's meetings from a calendar's private iCal address (src/work/calendar.mjs, calendarfeature.mjs): read by code
// from a calendar in the shape Google Calendar gives (fixtures/calendar.ics: a time zone, a weekly stand-up with a day
// off and one moved, a monthly review on the second Tuesday, all-day, UTC, a cancelled one, COUNT and UNTIL, a daily
// one of many years, one across midnight). The address is checked, read once before it is kept, kept in the key
// folder and never shown; redirects to http are refused. Nothing leaves the computer: the calendar is a stand-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempWork } from './helpers.mjs';

const t = tempWork('work-calendar');
test.after(() => t.cleanup());
const C = await import('../../src/work/calendar.mjs');
const { calendarRoutes } = await import('../../src/work/calendarfeature.mjs');
const ICS = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'calendar.ics'), 'utf8');
const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-21T03:30:00Z'); // Monday 09:00 there
const ADDRESS = 'https://calendar.google.com/calendar/ical/someone%40example.invalid/private-0123456789abcdef/basic.ics';

const said = (days) => days.map((d) => `${d.date}: ${d.events.map((e) => `${e.allDay ? 'all day' : `${e.start}-${e.end}`} ${e.title}`).join(' | ')}`);

test('today and tomorrow: repeats, a day off, a moved one, all-day, UTC, cancelled, across midnight', () => {
  const t0 = Date.now();
  const days = C.todayAndTomorrow(ICS, { tz: TZ, now: NOW });
  assert.ok(Date.now() - t0 < 2000, 'a daily meeting of many years is quick');
  assert.deepEqual(said(days), [
    '2026-12-21: 07:00-07:30 Morning walk | 14:00-14:30 Call with the client, about the shop | 15:30-16:30 Stand-up (moved) | 23:00-00:30 Late release',
    '2026-12-22: all day Office closed | 23:00-00:30 Late release | 07:00-07:30 Morning walk',
  ]);
  const standup = days[0].events.find((e) => e.title === 'Stand-up (moved)');
  assert.equal(standup.where, '');
  // The Tuesday after: the stand-up is back, the review is on the second Tuesday of January, five lunches are over.
  const later = C.meetingsOf(C.parseEvents(ICS, TZ), { fromDay: '2027-01-12', days: 1, tz: TZ });
  assert.deepEqual(said(later), ['2027-01-12: 07:00-07:30 Morning walk | 10:00-10:15 Stand-up | 18:00-19:00 Monthly review']);
  const early = C.meetingsOf(C.parseEvents(ICS, TZ), { fromDay: '2026-12-05', days: 2, tz: TZ });
  assert.ok(said(early)[0].includes('Five lunches') && !said(early)[1].includes('Five lunches'), 'COUNT=5 ends on the fifth');
  assert.ok(said(early)[0].includes('Ended daily'), 'before its UNTIL');
});

test('a weekly meeting keeps its wall clock time over a change of summer time; a floating time is the Work time zone', () => {
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:w', 'DTSTART;TZID=Europe/Berlin:20261019T090000', 'DTEND;TZID=Europe/Berlin:20261019T093000', 'RRULE:FREQ=WEEKLY;BYDAY=MO', 'SUMMARY:Weekly', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:f', 'DTSTART:20261102T120000', 'DTEND:20261102T130000', 'SUMMARY:Floating', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const ev = C.parseEvents(ics, 'Europe/Berlin');
  const [before, after] = [C.occurrences(ev[0], Date.parse('2026-10-20T00:00:00Z')), C.occurrences(ev[0], Date.parse('2026-11-03T00:00:00Z'))];
  assert.equal(new Date(before[0]).toISOString(), '2026-10-19T07:00:00.000Z', 'summer time: +2');
  assert.equal(new Date(after.at(-1)).toISOString(), '2026-11-02T08:00:00.000Z', 'winter time: +1, still 09:00 there');
  assert.deepEqual(said(C.meetingsOf(ev, { fromDay: '2026-11-02', days: 1, tz: 'Europe/Berlin' })), ['2026-11-02: 09:00-09:30 Weekly | 12:00-13:00 Floating']);
});

test('a title from outside is text: no control character, no mark that turns it around', () => {
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:x', 'DTSTART:20261221T040000Z', 'SUMMARY:Pay\u202e now\u0007 please', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  assert.equal(C.parseEvents(ics, TZ)[0].title, 'Pay now please');
});

test('the address: https on the internet only; webcal is https; never shown, kept in the key folder', async () => {
  assert.equal(C.checkAddress(ADDRESS.replace('https://', 'webcal://')), ADDRESS);
  for (const [v, why] of [['http://calendar.example.com/a.ics', /https/], ['https://localhost/a.ics', /not this computer/], ['https://192.168.1.4/a.ics', /not this computer/], ['https://[::1]/a.ics', /not this computer/], ['https://u:p@example.com/a.ics', /user name/], ['', /paste/]]) {
    assert.throws(() => C.checkAddress(v), why, v);
  }
  const calls = [];
  const answers = { [ADDRESS]: { status: 200, ok: true, text: ICS } };
  const fetch = async (url, init) => {
    calls.push({ url, redirect: init.redirect });
    const a = answers[url] || { status: 404, ok: false, text: '' };
    return { status: a.status, ok: a.ok, headers: { get: (k) => (k === 'location' ? a.location || null : null) }, text: async () => a.text };
  };
  const routes = calendarRoutes({ readJson: async (req) => req.body, ownerOnly: () => {}, tz: () => TZ, now: () => NOW, fetch });
  const call = (method, p, body = {}) => {
    const r = routes.find(([m, re]) => m === method && re.test(p));
    return r[2]({ body }, r[1].exec(p), new URLSearchParams());
  };
  assert.deepEqual(await call('GET', '/api/work/calendar'), { set: false });
  await assert.rejects(call('POST', '/api/work/calendar', { url: 'https://calendar.google.com/wrong.ics' }), /does not give this address/);
  assert.equal(C.readAddress(), null, 'a wrong address is not kept');
  // A redirect to plain http is refused before anything is asked there.
  answers['https://calendar.google.com/moved.ics'] = { status: 302, ok: false, location: 'http://calendar.google.com/a.ics' };
  await assert.rejects(call('POST', '/api/work/calendar', { url: 'https://calendar.google.com/moved.ics' }), /without https/);
  assert.ok(!calls.some((c) => c.url.startsWith('http:')));
  const v = await call('POST', '/api/work/calendar', { url: ADDRESS });
  assert.equal(v.set, true);
  assert.equal(v.host, 'calendar.google.com');
  assert.equal(v.days[0].events.length, 4);
  assert.ok(calls.every((c) => c.redirect === 'manual'));
  const all = JSON.stringify([v, await call('GET', '/api/work/calendar')]);
  assert.ok(!all.includes('private-0123456789abcdef'), 'the address never leaves');
  const file = path.join(C.calendarDir(), 'ical.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).url, ADDRESS);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  // Read again only after a quarter of an hour: the GET above asked nothing.
  assert.equal(calls.filter((c) => c.url === ADDRESS).length, 1);
  assert.deepEqual(await call('POST', '/api/work/calendar/remove'), { set: false });
  assert.equal(C.readAddress(), null);
});

test('one event with a rule that gives no real time is left out: every other meeting still shows', () => {
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:bad', 'DTSTART;TZID=Europe/Berlin:20261201T090000', 'RRULE:FREQ=DAILY;INTERVAL=1e300', 'SUMMARY:Broken invite', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:bad2', 'DTSTART;TZID=Europe/Berlin:20261201T090000', 'RRULE:FREQ=MONTHLY;INTERVAL=1e300', 'SUMMARY:Broken monthly', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:good', 'DTSTART:20261221T080000Z', 'DTEND:20261221T083000Z', 'SUMMARY:Real meeting', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const days = C.todayAndTomorrow(ics, { tz: TZ, now: NOW });
  assert.ok(said(days)[0].includes('Real meeting'), said(days)[0]);
});

test('Today\'s look parses the calendar once a read and shares one read in flight', async () => {
  let reads = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const fetch = async (url) => {
    reads++;
    await gate;
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => ICS };
  };
  const routes = calendarRoutes({ readJson: async (req) => req.body, ownerOnly: () => {}, tz: () => TZ, now: () => NOW, fetch });
  const get = (fresh = false) => routes.find(([m, re]) => m === 'GET' && re.test('/api/work/calendar'))[2]({}, null, new URLSearchParams(fresh ? 'fresh=1' : ''));
  C.keepAddress(ADDRESS);
  const both = Promise.all([get(), get()]);
  release();
  const [a, b] = await both;
  assert.equal(reads, 1, 'two pages at once: one read');
  assert.deepEqual(a, b);
  // The days are worked out once a read (and again on a new day): the next paint gets the same ones, not parsed again.
  const c = await get();
  assert.equal(c.days, (await get()).days, 'not parsed again');
  assert.equal(reads, 1);
  C.dropAddress();
});

test('the kept address is checked again before it is read: one put in the key folder another way is never asked', async () => {
  let reads = 0;
  const fetch = async () => (reads++, { status: 200, ok: true, headers: { get: () => null }, text: async () => ICS });
  const routes = calendarRoutes({ readJson: async (req) => req.body, ownerOnly: () => {}, tz: () => TZ, now: () => NOW, fetch });
  const get = () => routes.find(([m, re]) => m === 'GET' && re.test('/api/work/calendar'))[2]({}, null, new URLSearchParams('fresh=1'));
  fs.mkdirSync(C.calendarDir(), { recursive: true });
  for (const url of ['http://calendar.google.com/a.ics', 'https://127.0.0.1/a.ics']) {
    fs.writeFileSync(path.join(C.calendarDir(), 'ical.json'), JSON.stringify({ url }));
    const before = reads;
    const v = await get();
    assert.equal(reads, before, url);
    assert.ok(v.error, url);
    assert.ok(!JSON.stringify(v).includes(url), 'never shown');
  }
  C.dropAddress();
});

test('a calendar without a length is read with a running count: refused past 10 MB without reading it whole', async () => {
  let pulled = 0;
  const chunk = new TextEncoder().encode(`BEGIN:VCALENDAR\r\n${'X'.repeat(1024 * 1024)}`);
  const body = new ReadableStream({
    pull(c) {
      pulled++;
      if (pulled > 40) return c.close();
      c.enqueue(chunk);
    },
  });
  const res = { status: 200, ok: true, headers: { get: () => null }, body, text: async () => assert.fail('the body is never read whole') };
  await assert.rejects(C.fetchCalendar(ADDRESS, { fetch: async () => res }), /larger than 10 MB/);
  assert.ok(pulled <= 13, `stopped after ${pulled} pieces`);
});
