// Home's weekly line (GET /api/work/week, src/work/use.mjs): what finished work cost this week beside last week, as ONE
// line, a small table by kind behind one press, and, only when the server sends it, the one row that asks whether code
// should go to a stronger model (Use <model> or Keep). Every number and word is the server's; nothing is worked out here.
// What it counts is kept on this computer and never sent anywhere.
import { api, fill, h } from './lib.js';

/**
 * The weekly area for the server's `week` ({ line, table, alarm, overrides, cache, moves }), or null when there is nothing to
 * show. `again(week)`: the page draws itself again with the server's new answer after a press.
 */
export function weekView(week, { again = () => {} } = {}) {
  if (!week || !week.line) return null;
  const press = (kind, action) => async () => {
    const got = await api('/api/work/week', { kind, action });
    again(got && got.week);
  };
  let open = false;
  const table = h('div.use-week-table', { hidden: true },
    h('table', h('thead', h('tr', h('th', 'Kind'), h('th', 'This week'), h('th', 'Last week'))),
      h('tbody', week.table.rows.map((r) => h('tr', h('th', { scope: 'row' }, r.label), h('td', r.nowText), h('td', r.beforeText))))),
    week.moves ? h('p.use-week-moves', week.moves) : null);
  const more = h('button.btn.small.secondary.use-week-more', {
    type: 'button', 'aria-expanded': 'false',
    onclick: () => {
      open = !open;
      table.hidden = !open;
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Hide' : 'See by kind';
    },
  }, 'See by kind');
  const a = week.alarm;
  const name = (m) => `${m[0].toUpperCase()}${m.slice(1)}`;
  return h('div.use-week', { role: 'group', 'aria-label': 'This week' },
    h('p.use-week-line', { role: 'status' }, week.line),
    week.cache ? h('p.use-week-cache', week.cache) : null,
    more, table,
    a ? h('div.use-week-alarm', h('p', a.text),
      h('div.use-week-actions', h('button.btn.small.primary', { type: 'button', onclick: press(a.kind, 'use') }, `Use ${name(a.model)}`),
        h('button.btn.small.secondary', { type: 'button', onclick: press(a.kind, 'keep') }, 'Keep'))) : null,
    (week.overrides || []).map((o) => h('p.use-week-chosen', `${o.label} runs on ${name(o.model)}, as you chose. `,
      h('button.btn.small.secondary.use-week-undo', { type: 'button', onclick: press(o.kind, 'undo') }, 'Undo'))));
}

/** A box for Home: it fills itself from the server and draws again after a press. Nothing shows when there is no week. */
export function weekArea() {
  const el = h('div.use-week-area');
  const paint = (week) => fill(el, weekView(week, { again: paint }));
  api('/api/work/week').then((r) => paint(r && r.week), () => {}); // an older computer: no such route, no line
  return el;
}
