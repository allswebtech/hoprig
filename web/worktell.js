// Settings → Notifications, what Work tells by itself (src/work/tellsettings.mjs): the four things and the digest in
// the one "Tell me when" list, each off until you turn it on, the quiet hours, and under "More" the minutes and hours
// and "Tia writes my digest". All of it is kept by the page's one Save, with the push address. The defaults are shown
// as they are; nothing here is on after an update.
import { fill, h } from './lib.js';
import { field, toggle } from './shell.js';

export const TELL_DEFAULTS = { finished: false, live: false, failed: false, waits: false, waitsMinutes: 15, digest: false, digestHours: 4, gapMinutes: 10, quietFrom: '', quietTo: '', tiaWords: false };
const ITEMS = [
  ['finished', 'Something finished and waits for your look', 'A session did a task: look at it and accept it.'],
  ['live', 'Something you accepted is done', 'Once, when you accept a task a session did here.'],
  ['failed', 'Something failed or stopped', 'With the reason in the coding tool\'s own words, cut short.'],
  ['waits', 'A session waits for your answer', { line: 'When it has waited longer than the minutes set under More.', more: 'Not held back by the gap.' }],
  ['digest', 'A digest while work runs', { line: 'What finished, what runs and when it will be done, what waits for you, what it used.', more: 'Never one with nothing new.' }],
];

/**
 * What the page's Save keeps as server.notify: the push address with its events and format, and Work's choices, also
 * without an address of his own (a paired phone gets Work's messages then). null when there is neither.
 */
export function notifySetting(st) {
  const work = Object.keys(st.work || {}).length ? { work: st.work } : null;
  if (st.url) return { url: st.url, events: st.events, ...(st.format !== 'auto' ? { format: st.format } : {}), ...(work || {}) };
  return work;
}

/**
 * The notice for a teller that cannot keep its record (GET /api/work/tell): nothing can be told then, and he should
 * know. `s`: { ok } or { ok: false, since, error }. → an element, or null.
 */
export function tellNotice(s) {
  if (!s || s.ok !== false) return null;
  return h('p.banner.warn', { role: 'status' }, h('span', 'Work cannot keep its record of what it told you, so it tells you nothing now. The dashboard\'s state folder needs to be writable again.'));
}

/**
 * The pieces of the page. `st.work` holds the choices (only what differs from the defaults is saved; the page's Save
 * keeps them with the push address, after `check()`, which throws the sentence of a number not taken). → { notice,
 * check, items (check boxes for the "Tell me when" list), quiet (a field),
 * more (the minutes, the hours and the digest's words) }.
 */
export function workTellParts(st, { status = null } = {}) {
  const w = () => ({ ...TELL_DEFAULTS, ...st.work });
  const set = (k, v) => {
    const next = { ...st.work, [k]: v };
    if (v === TELL_DEFAULTS[k]) delete next[k];
    st.work = next;
  };
  // Whether it can tell at all: filled in when the dashboard answers (a failed look says nothing here).
  const notice = h('div.wk-tell-notice');
  if (status) Promise.resolve().then(status).then((s) => fill(notice, tellNotice(s)), () => {});
  // A number the field does not take (empty, not whole, out of its range) is held here with its sentence: the page's
  // Save asks `check()` first and says it, rather than leaving it out and saying Saved.
  const bad = new Map();
  const num = (k, label, min, max, unit, hint) => field(label, h('input.field.wk-tell-num', { type: 'number', min, max, step: 1, value: w()[k], inputmode: 'numeric',
    oninput: (e) => {
      const v = String(e.target.value).trim();
      const n = Number(v);
      if (v !== '' && Number.isInteger(n) && n >= min && n <= max) {
        set(k, n);
        bad.delete(k);
      } else bad.set(k, `${label}: from ${min} to ${max} ${unit}.`);
    } }), hint);
  const time = (k, label) => h('label.wk-tell-time', h('span', label), h('input.field', { type: 'time', value: w()[k], onchange: (e) => set(k, e.target.value) }));
  return {
    notice,
    check: () => {
      if (bad.size) throw new Error([...bad.values()].join(' '));
    },
    // The chips of the list are short; what each one means is its tooltip.
    items: ITEMS.map(([k, label, hint]) => h('label.check', { title: typeof hint === 'string' ? hint : hint.line },
      h('input', { type: 'checkbox', checked: w()[k], 'data-key': `work-${k}`, onchange: (e) => set(k, e.target.checked) }),
      h('span', label))),
    quiet: field('Quiet hours', h('div.wk-tell-quiet', time('quietFrom', 'From'), time('quietTo', 'to')),
      'Nothing is sent then; what happened goes as one message when they end. Empty: none.'),
    more: [
      h('div.wk-tell-nums',
        num('waitsMinutes', 'Waits for your answer after', 1, 1440, 'minutes', 'Minutes (15 at first).'),
        num('digestHours', 'A digest every', 1, 24, 'hours', 'Hours, while work runs (4 at first).'),
        num('gapMinutes', 'At most one message in', 0, 240, 'minutes', 'Minutes (10 at first); what comes meanwhile goes as one message.')),
      toggle('Tia writes my digest', w().tiaWords, (v) => {
        set('tiaWords', v);
        return false; // kept by the page's Save
      }, { line: 'Tia writes the digest in your language, with one short call on her provider (it costs a little).',
        more: 'She uses the language you write to her in. On a provider billed by use she words it only inside your daily limit for paid use (Settings → Tia); with no limit set, or none left today, the plain digest goes. Every number and name in it is put in by the dashboard, never by her. Off: plain English, and no provider is asked.' }),
    ],
  };
}
