// Meetings on Work's Today, from a calendar's private iCal address that the owner pastes once (Google Calendar: its
// "Secret address in iCal format"; any calendar that gives an .ics address). Read only: Hoprig never writes to the
// calendar. The address is a key to the calendar, so it is kept in Hoprig's key folder <config>/calendar (mode 700,
// the file mode 600), never returned by a route (only its host), never logged.
//
// What is read of the iCal text (RFC 5545), by code and no model: the events (VEVENT) with their start, end or
// duration, title and place; all-day events; times in UTC, in a named time zone (TZID) or floating (the Work time
// zone); repeating events (RRULE: daily, weekly with days, monthly by day of month or by weekday, yearly; INTERVAL,
// COUNT, UNTIL), with EXDATE and a changed or cancelled single occurrence (RECURRENCE-ID). Shown: today and tomorrow.
// Not read: VTIMEZONE blocks (a zone name the computer does not know reads as the Work time zone), BYSETPOS, BYWEEKNO,
// BYYEARDAY, RDATE, hourly and finer rules.
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { addDays, todayIn } from './model.mjs';

export const calendarDir = () => path.join(configDir(), 'calendar');
const addressFile = () => path.join(calendarDir(), 'ical.json');
export const MAX_BYTES = 10 * 1024 * 1024;
export const FETCH_MS = 15_000;
export const KEEP_MS = 15 * 60_000; // a calendar is read again after this long
const STEPS_MAX = 20_000; // occurrences looked at for one repeating event
const DAY = 86_400_000;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bad = (m, status = 400) => Object.assign(new Error(m), { status });

// ---------- the address ----------

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i;
const PRIVATE_IP = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/;
/** A calendar address as he pasted it: https, a public host, no user name. webcal:// is taken as https://. → the address. */
export function checkAddress(v) {
  const t = typeof v === 'string' ? v.trim().replace(/^webcals?:\/\//i, 'https://') : '';
  if (!t) throw bad('paste the private address of your calendar (it ends in .ics)');
  let u;
  try {
    u = new URL(t);
  } catch {
    throw bad('that is not an address: paste the whole address, starting with https://');
  }
  if (u.protocol !== 'https:') throw bad('the address starts with https://');
  if (u.username || u.password) throw bad('an address with a user name or password is not taken');
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (PRIVATE_HOST.test(h) || PRIVATE_IP.test(h) || h.includes(':')) throw bad('the calendar\'s address is on the internet: not this computer or its network');
  if (t.length > 2000) throw bad('that address is too long');
  return u.href;
}
export function readAddress() {
  try {
    const d = JSON.parse(fs.readFileSync(addressFile(), 'utf8'));
    return isObj(d) && typeof d.url === 'string' ? d.url : null;
  } catch {
    return null;
  }
}
export function keepAddress(url) {
  fs.mkdirSync(calendarDir(), { recursive: true, mode: 0o700 });
  const tmp = `${addressFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ url })}\n`, { mode: 0o600 });
  replaceFile(tmp, addressFile());
}
export const dropAddress = () => fs.rmSync(addressFile(), { force: true });

/** Read the calendar at `url`: its text, or a plain error (never the address in it). o: { fetch }. */
export async function fetchCalendar(url, o = {}) {
  const doFetch = o.fetch || globalThis.fetch;
  let res;
  let at = url;
  // Redirects are followed by hand, three at most, each to https and a public host: the address is a key, and it
  // would go over plain http otherwise.
  for (let hop = 0; ; hop++) {
    try {
      res = await doFetch(at, { headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(o.ms || FETCH_MS), redirect: 'manual' });
    } catch (e) {
      throw bad(`the calendar could not be reached (${e && e.name === 'TimeoutError' ? 'no answer in time' : 'no connection'})`, 502);
    }
    if (![301, 302, 303, 307, 308].includes(res.status)) break;
    const next = res.headers && res.headers.get ? res.headers.get('location') : null;
    if (!next || hop >= 3) throw bad('the calendar sent the request on too many times', 502);
    try {
      at = checkAddress(new URL(next, at).href);
    } catch {
      throw bad('the calendar sent the request on to an address without https, or to a private one', 502);
    }
  }
  if (res.status === 404 || res.status === 401 || res.status === 403) throw bad('the calendar does not give this address any more: paste its private address again', 502);
  if (!res.ok) throw bad(`the calendar answered with an error (${res.status})`, 502);
  const len = Number(res.headers && res.headers.get ? res.headers.get('content-length') : 0);
  if (len > MAX_BYTES) throw bad('the calendar is larger than 10 MB', 502);
  const text = res.body && typeof res.body.getReader === 'function' ? await bodyText(res.body) : await res.text();
  if (text.length > MAX_BYTES) throw bad('the calendar is larger than 10 MB', 502);
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) throw bad('that address does not give a calendar in iCal format', 502);
  return text;
}

/** A body as text, its bytes counted as they come: past MAX_BYTES it stops at once (no length header needed). */
async function bodyText(body) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  const parts = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_BYTES) {
        reader.cancel().catch(() => {});
        throw bad('the calendar is larger than 10 MB', 502);
      }
      parts.push(dec.decode(value, { stream: true }));
    }
  } catch (e) {
    if (e.status) throw e;
    throw bad(`the calendar could not be read to its end (${e && e.name === 'TimeoutError' ? 'no answer in time' : 'the connection broke'})`, 502);
  }
  parts.push(dec.decode());
  return parts.join('');
}

// ---------- reading iCal ----------

/** The lines of an iCal text, unfolded: [{ name, params, value }]. */
export function icalLines(text) {
  const raw = String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = [];
  for (const l of raw) {
    const m = /^([A-Za-z0-9-]+)((?:;[^:]*)?):(.*)$/.exec(l);
    if (!m) continue;
    const params = {};
    for (const p of m[2].split(';').slice(1)) {
      const i = p.indexOf('=');
      if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, '');
    }
    out.push({ name: m[1].toUpperCase(), params, value: m[3] });
  }
  return out;
}
const unescape = (s) => String(s).replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
// What is not text in a title from outside: control characters, marks that turn the text around.
const plain = (s) => unescape(s).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().slice(0, 200);

/** The events of an iCal text: [{ uid, title, where, start, end, allDay, rrule, exdates, recurrenceId, cancelled }]. */
export function parseEvents(text, tz = '') {
  const events = [];
  let ev = null;
  let depth = 0; // inside a VALARM or another block of an event
  for (const l of icalLines(text)) {
    if (l.name === 'BEGIN') {
      if (l.value.toUpperCase() === 'VEVENT') ev = { exdates: [] };
      else if (ev) depth++;
      continue;
    }
    if (l.name === 'END') {
      if (l.value.toUpperCase() === 'VEVENT' && ev) {
        if (ev.start) events.push(finish(ev));
        ev = null;
        depth = 0;
      } else if (ev && depth) depth--;
      continue;
    }
    if (!ev || depth) continue;
    if (l.name === 'UID') ev.uid = l.value;
    else if (l.name === 'SUMMARY') ev.title = plain(l.value);
    else if (l.name === 'LOCATION') ev.where = plain(l.value);
    else if (l.name === 'STATUS') ev.cancelled = /^CANCELLED$/i.test(l.value.trim());
    else if (l.name === 'DTSTART') ev.start = when(l, tz);
    else if (l.name === 'DTEND') ev.end = when(l, tz);
    else if (l.name === 'DURATION') ev.duration = duration(l.value);
    else if (l.name === 'RRULE') ev.rrule = rule(l.value);
    else if (l.name === 'EXDATE') for (const v of l.value.split(',')) {
      const w = when({ ...l, value: v }, tz);
      if (w) ev.exdates.push(w.ms);
    }
    else if (l.name === 'RECURRENCE-ID') ev.recurrenceId = when(l, tz);
  }
  return events;
}
function finish(ev) {
  const allDay = ev.start.allDay;
  let end = ev.end ? ev.end.ms : null;
  if (end === null) end = ev.start.ms + (ev.duration ?? (allDay ? DAY : 0));
  return { uid: ev.uid || '', title: ev.title || '(no title)', where: ev.where || '', start: ev.start, length: Math.max(0, end - ev.start.ms), allDay, rrule: ev.rrule || null, exdates: ev.exdates, recurrenceId: ev.recurrenceId ? ev.recurrenceId.ms : null, cancelled: !!ev.cancelled };
}

/** The offset of time zone `tz` from UTC at instant `ms`, in ms ('' or a zone the computer does not know: its own). */
const FORMATS = new Map(); // one formatter a zone: making one is slow, and a rule asks for thousands of times
function formatOf(tz) {
  let f = FORMATS.get(tz);
  if (!f) {
    const o = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
    try {
      f = new Intl.DateTimeFormat('en-US', { ...o, timeZone: tz || undefined });
    } catch {
      f = new Intl.DateTimeFormat('en-US', o);
    }
    if (FORMATS.size > 50) FORMATS.clear();
    FORMATS.set(tz, f);
  }
  return f;
}
export function zoneOffset(ms, tz) {
  const p = Object.fromEntries(formatOf(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
/** The instant of a wall clock time in zone `tz`. w: { y, mo (1-12), d, h, mi, s }. */
export function wallToMs(w, tz) {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  let ms = guess - zoneOffset(guess, tz);
  ms = guess - zoneOffset(ms, tz); // once more: the offset at the instant itself (a change of summer time between)
  return ms;
}
const knownZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
/** A DTSTART-like line: { ms, allDay, wall, zone } or null. */
function when(l, tz) {
  const v = String(l.value).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m || (l.params.VALUE || '').toUpperCase() === 'DATE') {
    m = m || /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const wall = { y: +m[1], mo: +m[2], d: +m[3], h: 0, mi: 0, s: 0 };
    return { ms: wallToMs(wall, tz), allDay: true, wall, zone: tz };
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  const wall = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6] };
  if (m[7]) return { ms: Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s), allDay: false, wall, zone: 'UTC' };
  const zone = l.params.TZID && knownZone(l.params.TZID) ? l.params.TZID : tz;
  return { ms: wallToMs(wall, zone), allDay: false, wall, zone };
}
function duration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
  if (!m) return null;
  const n = (i) => Number(m[i] || 0);
  return (m[1] === '-' ? -1 : 1) * (((n(2) * 7 + n(3)) * 24 + n(4)) * 3600 + n(5) * 60 + n(6)) * 1000;
}
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function rule(v) {
  const r = {};
  for (const part of String(v).split(';')) {
    const [k, x] = part.split('=');
    if (k && x !== undefined) r[k.toUpperCase()] = x;
  }
  const freq = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ) ? r.FREQ : null;
  if (!freq) return { unread: true };
  const byday = r.BYDAY ? r.BYDAY.split(',').map((d) => /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim())).filter(Boolean).map((x) => ({ n: x[1] ? Number(x[1]) : 0, day: WEEKDAYS.indexOf(x[2]) })) : [];
  return {
    freq,
    interval: Math.max(1, Number(r.INTERVAL) || 1),
    count: r.COUNT ? Number(r.COUNT) : null,
    until: r.UNTIL || null,
    byday,
    bymonthday: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number).filter((x) => x && Math.abs(x) <= 31) : [],
    // An INTERVAL that is no whole number of at most four digits is not read either (1e300 would step past every date).
    unread: !!(r.BYSETPOS || r.BYWEEKNO || r.BYYEARDAY || r.BYHOUR || r.BYMINUTE) || (r.INTERVAL !== undefined && !/^\d{1,4}$/.test(r.INTERVAL.trim())),
  };
}

// The days of a rule are counted on the event's own wall clock (a weekly meeting at 09:00 stays at 09:00 over a change
// of summer time), as plain day numbers (days since 1970-01-01) so no zone moves a day.
const dayNo = (w) => Math.floor(Date.UTC(w.y, w.mo - 1, w.d) / DAY);
const wallOf = (n, t) => {
  const d = new Date(n * DAY);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: t.h, mi: t.mi, s: t.s };
};
const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
/** The day numbers of month (y, mo) that rule r takes, for an event that starts on day `startDay`. */
function monthDays(r, y, mo, startWall) {
  const len = daysIn(y, mo);
  const first = dayNo({ y, mo, d: 1 });
  const out = new Set();
  if (r.bymonthday.length) for (const md of r.bymonthday) {
    const d = md > 0 ? md : len + md + 1;
    if (d >= 1 && d <= len) out.add(first + d - 1);
  }
  if (r.byday.length) for (const b of r.byday) {
    const days = [];
    for (let d = 1; d <= len; d++) if (new Date((first + d - 1) * DAY).getUTCDay() === b.day) days.push(first + d - 1);
    if (!b.n) days.forEach((x) => out.add(x));
    else {
      const x = b.n > 0 ? days[b.n - 1] : days[days.length + b.n];
      if (x !== undefined) out.add(x);
    }
  }
  if (!r.bymonthday.length && !r.byday.length && startWall.d <= len) out.add(first + startWall.d - 1);
  return [...out].sort((a, b) => a - b);
}

/**
 * The starts (ms) of event `e` that begin before `to`, in order. `from`: the days more than two before it are counted
 * (for COUNT) but not worked out to an instant, and not returned: a daily meeting of many years is quick.
 */
export function occurrences(e, to, from = -Infinity) {
  const r = e.rrule;
  if (!r) return [e.start.ms];
  if (r.unread) return [e.start.ms]; // a rule this reader does not know: its first time only
  const w = e.start.wall;
  const zone = e.start.zone;
  const at = (n) => {
    const x = wallOf(n, w);
    if (!Number.isFinite(x.y)) return NaN; // a day past what a date can hold
    return zone === 'UTC' ? Date.UTC(x.y, x.mo - 1, x.d, x.h, x.mi, x.s) : wallToMs(x, zone);
  };
  let until = Infinity;
  if (r.until) {
    const u = when({ params: {}, value: r.until }, zone === 'UTC' ? '' : zone);
    if (u) until = u.ms + (u.allDay ? DAY - 1 : 0);
  }
  const start = dayNo(w);
  const out = [];
  let made = 0;
  const low = Number.isFinite(from) ? Math.floor(from / DAY) - 2 : -Infinity;
  const take = (n) => {
    if (n < start) return true;
    if (n < low) {
      if (n * DAY > until + DAY || (r.count !== null && made >= r.count)) return false;
      made++;
      return true;
    }
    const ms = at(n);
    if (!Number.isFinite(ms) || ms > until || ms >= to || (r.count !== null && made >= r.count)) return false;
    made++;
    out.push(ms);
    return true;
  };
  let steps = 0;
  if (r.freq === 'DAILY') {
    for (let n = start; steps++ < STEPS_MAX; n += r.interval) if (!take(n)) break;
  } else if (r.freq === 'WEEKLY') {
    const days = r.byday.length ? r.byday.map((b) => b.day) : [new Date(start * DAY).getUTCDay()];
    const weekStart = start - ((new Date(start * DAY).getUTCDay() + 6) % 7); // Monday of the first week
    outer: for (let wk = weekStart; steps++ < STEPS_MAX; wk += 7 * r.interval) {
      for (let i = 0; i < 7; i++) {
        const n = wk + i;
        if (!days.includes(new Date(n * DAY).getUTCDay())) continue;
        if (!take(n)) break outer;
      }
    }
  } else {
    // MONTHLY and YEARLY (yearly: the start's month, by its days of month or weekdays when given).
    let y = w.y;
    let mo = w.mo;
    outer: while (steps++ < STEPS_MAX) {
      for (const n of monthDays(r, y, mo, w)) if (!take(n)) break outer;
      if (r.freq === 'MONTHLY') {
        mo += r.interval;
        while (mo > 12) {
          mo -= 12;
          y++;
        }
      } else y += r.interval;
    }
  }
  return out;
}

/**
 * The meetings of the days from `fromDay` for `days` days in time zone `tz`: [{ date, events: [{ start, end, title,
 * where, allDay }] }], times as HH:MM on that day (an event from the day before or into the next shows its own time).
 */
export function meetingsOf(events, { fromDay, days = 2, tz = '' }) {
  const out = [];
  const startOf = (ymd) => wallToMs({ y: +ymd.slice(0, 4), mo: +ymd.slice(5, 7), d: +ymd.slice(8, 10), h: 0, mi: 0, s: 0 }, tz);
  const from = startOf(fromDay);
  const to = startOf(addDays(fromDay, days));
  // A changed single occurrence (RECURRENCE-ID) replaces the one the rule makes at that time; a cancelled one goes.
  const moved = new Map();
  for (const e of events) if (e.recurrenceId !== null) moved.set(`${e.uid}|${e.recurrenceId}`, e);
  const all = [];
  for (const e of events) {
    if (e.recurrenceId !== null) {
      if (!e.cancelled) all.push({ e, ms: e.start.ms });
      continue;
    }
    if (e.cancelled) continue;
    const ex = new Set(e.exdates);
    // One event that cannot be worked out (an invite from anyone lands in the calendar) is left out, never all of them.
    let starts;
    try {
      starts = occurrences(e, to, from);
    } catch {
      continue;
    }
    for (const ms of starts) {
      if (!Number.isFinite(ms) || ex.has(ms) || moved.has(`${e.uid}|${ms}`)) continue;
      all.push({ e, ms });
    }
  }
  const hm = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  for (let i = 0; i < days; i++) {
    const date = addDays(fromDay, i);
    const a = startOf(date);
    const b = startOf(addDays(date, 1));
    const list = all.filter(({ e, ms }) => ms < b && (ms + Math.max(e.length, 1) > a))
      .map(({ e, ms }) => ({ start: e.allDay ? null : hm(ms), end: e.allDay || !e.length ? null : hm(ms + e.length), title: e.title, where: e.where, allDay: e.allDay, at: ms }))
      .sort((x, y) => (x.allDay === y.allDay ? x.at - y.at || x.title.localeCompare(y.title) : x.allDay ? -1 : 1))
      .map(({ at, ...rest }) => rest);
    out.push({ date, events: list });
  }
  return out;
}

/** Today and tomorrow of an iCal text, in the Work time zone. */
export const todayAndTomorrow = (text, { tz = '', now = Date.now() } = {}) => meetingsOf(parseEvents(text, tz), { fromDay: todayIn(tz, new Date(now)), days: 2, tz });
