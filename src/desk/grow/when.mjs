// Clock words of the growth tools: the time of day in the owner's zone, quiet hours and send windows. Pure.
const MIN = 60_000;
export const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export function knownZone(zone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export const localZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Minutes after midnight at `at` in `zone`. */
export function minutesAt(at, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}
const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Is `at` inside { from, to }? A span over midnight is understood; from = to is no time at all. */
export function inSpan(at, { from, to }, zone) {
  const m = minutesAt(at, zone);
  const a = minutes(from);
  const b = minutes(to);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

/** `at`, or the first minute after it that is not quiet. */
export function afterQuiet(at, quiet, zone) {
  if (!quiet || !inSpan(at, quiet, zone)) return at;
  let t = at - (at % MIN);
  for (let i = 0; i < 26 * 60 && inSpan(t, quiet, zone); i += 1) t += MIN;
  return t;
}

/** Midnight of `at`'s day in `zone` (on the day a clock changes, off by that hour). */
export const dayStart = (at, zone) => at - (at % MIN) - minutesAt(at, zone) * MIN;
