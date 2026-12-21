// Work → Today's meetings (calendar.mjs), its routes as part of Work's (behind the owner's login, never Tia's token):
//   GET  /api/work/calendar            { set: false } or { set: true, host, days: [{ date, events }], at, error? }
//                                      (read again after KEEP_MS; ?fresh=1 now)
//   POST /api/work/calendar { url }    check the address, read it once, keep it in the key folder
//   POST /api/work/calendar/remove {}  forget it
// No route returns the address: only its host ("calendar.google.com"), so he knows which one it is.
import { KEEP_MS, checkAddress, dropAddress, fetchCalendar, keepAddress, readAddress, todayAndTomorrow } from './calendar.mjs';
import { todayIn } from './model.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (status, message) => Object.assign(new Error(message), { status });
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** o: { readJson, ownerOnly, tz() (the Work time zone), now(), fetch (tests) }. → routes. */
export function calendarRoutes(o) {
  const now = () => (o.now ? o.now() : Date.now());
  // The last read, for KEEP_MS: { url, text, at, error, days, key }. `days` are worked out once a read and again only
  // on a new day or time zone (`key`): a paint of Today does not parse the calendar again.
  let kept = null;
  let reading = null; // the one read in flight, { url, p }: two pages at once ask the calendar once
  function refresh(url) {
    if (reading && reading.url === url) return reading.p;
    const r = { url };
    r.p = (async () => {
      const prev = kept && kept.url === url ? kept : null;
      try {
        kept = { url, text: await fetchCalendar(url, { fetch: o.fetch }), at: now(), error: null, days: null, key: null };
      } catch (e) {
        // The last good read stays shown, with the reason it is not newer.
        kept = { url, text: prev ? prev.text : null, days: prev ? prev.days : null, key: prev ? prev.key : null, at: now(), error: e.message };
      }
    })().finally(() => {
      if (reading === r) reading = null;
    });
    reading = r;
    return r.p;
  }
  async function look(fresh = false) {
    const stored = readAddress();
    if (!stored) {
      kept = null;
      return { set: false };
    }
    // The kept file is checked again as the route checked it: one put there another way is never read.
    let url;
    try {
      url = checkAddress(stored);
    } catch (e) {
      kept = null;
      return { set: true, host: hostOf(stored), days: [], at: new Date(now()).toISOString(), error: `the kept calendar address is not taken (${e.message}): paste your calendar's private address again` };
    }
    if (fresh || !kept || kept.url !== url || now() - kept.at > KEEP_MS) await refresh(url);
    const tz = o.tz();
    const key = `${tz}|${todayIn(tz, new Date(now()))}`;
    if (kept.text && kept.key !== key) {
      kept.days = todayAndTomorrow(kept.text, { tz, now: now() });
      kept.key = key;
    }
    return { set: true, host: hostOf(url), days: kept.text ? kept.days : [], at: new Date(kept.at).toISOString(), ...(kept.error ? { error: kept.error } : {}) };
  }
  return [
    ['GET', /^\/api\/work\/calendar$/, async (req, m, q) => {
      o.ownerOnly(req);
      return look(q && q.get && q.get('fresh') === '1');
    }],
    ['POST', /^\/api\/work\/calendar$/, async (req) => {
      o.ownerOnly(req);
      const b = await o.readJson(req);
      if (!isObj(b) || Object.keys(b).some((k) => k !== 'url')) throw fail(400, 'send { url }');
      const url = checkAddress(b.url);
      const text = await fetchCalendar(url, { fetch: o.fetch }); // a wrong address is said now, not kept
      keepAddress(url);
      kept = { url, text, at: now(), error: null, days: null, key: null };
      return look();
    }],
    ['POST', /^\/api\/work\/calendar\/remove$/, async (req) => {
      o.ownerOnly(req);
      await o.readJson(req);
      dropAddress();
      kept = null;
      return { set: false };
    }],
  ];
}
