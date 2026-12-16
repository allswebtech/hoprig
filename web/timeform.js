// The one time and date form of the pages: "14:02" (24 hours, no seconds) and "Fri 18 Dec" (with the year when it is
// not this year's). Every page that writes a time or a date takes it from here, through lib.js (this file imports
// nothing). The chat keeps its own forms (the owner's word, 16 Dec 2026). test/web/time-form-callers.test.mjs keeps
// the pages to it.
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');
/** "14:02"; with `seconds` "14:02:34" (a line that repeats within a minute). */
export const timeOf = (ms, { seconds = false } = {}) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`;
};
/** "Fri 18 Dec", and "Fri 18 Dec 2025" in another year; `weekday: false` "18 Dec" (a week's range, a day named already). */
export const dateOf = (ms, now = Date.now(), { weekday = true } = {}) => {
  const d = new Date(ms);
  return `${weekday ? `${DAYS[d.getDay()]} ` : ''}${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`}`;
};
/** "14:02" today, "Fri 18 Dec 14:02" on another day. */
export const timeAndDate = (ms, now = Date.now()) => (new Date(ms).toDateString() === new Date(now).toDateString() ? timeOf(ms) : `${dateOf(ms, now)} ${timeOf(ms)}`);
/** The date and the time, always both: "Fri 18 Dec 14:02". */
export const fullTime = (ms, now = Date.now()) => `${dateOf(ms, now)} ${timeOf(ms)}`;
/** A YYYY-MM-DD day (a calendar day, no time of its own) as a moment of this browser's clock, for dateOf. */
export const dayMs = (ymd) => {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
