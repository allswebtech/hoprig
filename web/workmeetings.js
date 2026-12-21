// Work → Today's "Meetings": today's and tomorrow's events of his calendar, read from its private iCal address
// (src/work/calendar.mjs), shown only once he has given one. Read only. The address is pasted once in Work settings
// (calendarPanel, at the foot of Tasks) and kept in Hoprig's key folder; the page shows only its host.
import { icon } from './icons.js';
import { api, btn, fill, h, toast } from './lib.js';
import { field, groupHead, panel, saveBar } from './shell.js';

export const CAL_HINT = 'Google Calendar: Settings, your calendar, Integrate calendar, Secret address in iCal format. Hoprig only reads it.';

/** "09:00 to 09:30", "From 22:00", "All day". */
export const timeText = (e) => (e.allDay ? 'All day' : e.end && e.end !== e.start ? `${e.start} to ${e.end}` : e.start);

/** The Meetings section into `slot`, when a calendar is set; nothing otherwise. */
export function paintMeetings(slot, { alive = () => true } = {}) {
  return api('/api/work/calendar').then((d) => {
    if (!alive()) return;
    if (!d.set) return fill(slot);
    const n = d.days.reduce((k, x) => k + x.events.length, 0);
    const day = (x, i) => h('div.wm-day',
      h('div.wm-day-name', h('strong', i === 0 ? 'Today' : 'Tomorrow')),
      x.events.length
        ? h('div.rows', x.events.map((e) => h('div.row.static.wm-event',
          h('span.row-icon', icon('clock')),
          h('span.row-main', h('span.row-title', e.title), h('span.row-sub', [timeText(e), e.where].filter(Boolean).join(' · '))))))
        : h('p.hint.wk-hint', 'No meetings'));
    fill(slot, h('section.wk-section', groupHead('Meetings', n), d.days.map(day), d.error ? h('p.hint.wk-hint', `Not read again just now: ${d.error}`) : null));
  }, () => fill(slot));
}

/** Work settings → "Meetings on Today": paste the private address once, or forget it. */
export function calendarPanel() {
  const box = h('div');
  async function load() {
    let d;
    try {
      d = await api('/api/work/calendar');
    } catch (e) {
      return fill(box, h('p.form-error', e.message));
    }
    if (d.set) {
      return fill(box, panel({ id: 'work-calendar', icon: 'clock', title: 'Meetings on Today', desc: `Read from your calendar at ${d.host}, only read.` },
        d.error ? h('p.form-error', d.error) : null,
        h('div.savebar', btn('secondary', { label: 'Remove the calendar', onclick: async () => {
          try {
            await api('/api/work/calendar/remove', {});
            load();
          } catch (e) {
            toast(e.message, { kind: 'error' });
          }
        } }))));
    }
    const url = h('input.field.mono', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', 'aria-label': 'Private address of your calendar' });
    fill(box, panel({ id: 'work-calendar', icon: 'clock', title: 'Meetings on Today', desc: 'Your meetings of today and tomorrow, above This week.' },
      field('Private address of your calendar', url, CAL_HINT),
      saveBar('Show my meetings', async () => {
        await api('/api/work/calendar', { url: url.value.trim() });
        load();
      }, 'Saved: your meetings show on Today')));
  }
  box.ready = load();
  return box;
}
