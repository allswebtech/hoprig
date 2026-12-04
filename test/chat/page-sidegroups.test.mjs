// The session list's date groups, pins and folds (web/chat/sidegroups.js, drawn by web/chat/sidebar.js), without a
// browser: the day borders with a fixed clock, a pinned row only once, a fold that hides rows but never the open
// session, the count on a folded group, the default grouping, Reset to defaults and the next-session keys' walk.
import assert from 'node:assert/strict';
import test from 'node:test';
import { byClass, texts } from './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {} };
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, x) => kept.set(k, String(x)), removeItem: (k) => kept.delete(k) };
globalThis.location = { hash: '', pathname: '/' };
const G = await import('../../web/chat/sidegroups.js');
const S = await import('../../web/chat/sidebar.js');

// Noon on a Wednesday, by this computer's own clock (the date groups go by the browser's time zone).
const NOW = new Date(2026, 11, 2, 12, 0).getTime();
let BASE = new Date(NOW);
const at = (daysBack, hour, minute = 0) => new Date(BASE.getFullYear(), BASE.getMonth(), BASE.getDate() - daysBack, hour, minute).getTime();

test('the date groups at the day borders: today from midnight, yesterday, the last seven days, older', () => {
  assert.equal(G.dateGroupOf(at(0, 0, 0), NOW), 'today', 'midnight is today');
  assert.equal(G.dateGroupOf(at(1, 23, 59), NOW), 'yesterday', 'a minute before midnight is yesterday');
  assert.equal(G.dateGroupOf(at(1, 0, 0), NOW), 'yesterday');
  assert.equal(G.dateGroupOf(at(2, 23, 59), NOW), 'week');
  assert.equal(G.dateGroupOf(at(6, 0, 0), NOW), 'week', 'six days back, today counted: the last seven days');
  assert.equal(G.dateGroupOf(at(7, 23, 59), NOW), 'older');
  assert.equal(G.dateGroupOf(0, NOW), 'older', 'a time not known');
  assert.equal(G.dateGroupOf(NOW + 60_000, NOW), 'today', 'another computer a minute ahead');
  // Over the turn of a month and a year, by the calendar.
  const jan = new Date(2027, 0, 1, 9).getTime();
  assert.equal(G.dateGroupOf(new Date(2026, 11, 31, 22).getTime(), jan), 'yesterday');
  assert.equal(G.dateGroupOf(new Date(2026, 11, 26, 1).getTime(), jan), 'week');
});

const machines = () => [
  { machine: null, machineLabel: 'Workstation', status: 'online', sessions: [
    { name: 'chat:a', kind: 'chat', chatId: 'a', display: 'Fix the cart', cwd: '/w/shop', status: 'waiting', statusAt: at(0, 10) },
    { name: 'api', kind: 'claude', cwd: '/w/api', status: 'attention', statusAt: at(0, 9) },
    { name: 'chat:p', kind: 'chat', chatId: 'p', display: 'Speed up the import', cwd: '/w/data', status: 'waiting', statusAt: at(1, 15) },
    { name: 'docs', kind: 'claude', cwd: '/w/docs', status: 'waiting', statusAt: at(3, 15) },
    { name: 'chat:o', kind: 'chat', chatId: 'o', display: 'Old idea', cwd: '/w/shop', status: 'attention', statusAt: at(20, 8) },
  ] },
  { machine: 'laptop', machineLabel: 'Laptop', status: 'online', sessions: [
    { name: 'blog', kind: 'claude', cwd: '/w/blog', status: 'waiting', statusAt: at(1, 9) },
  ] },
];
const names = (groups) => groups.map((g) => [g.label, (g.shown || g.sessions).map((s) => s.name)]);

test('Group by Date: Today, Yesterday, Last 7 days, Older in that order; None: one group without a heading', () => {
  assert.deepEqual(names(S.sideGroups(machines(), { group: 'date', multi: true, now: NOW })), [
    ['Today', ['chat:a', 'api']], ['Yesterday', ['chat:p', 'blog']], ['Last 7 days', ['docs']], ['Older', ['chat:o']],
  ]);
  assert.deepEqual(names(S.sideGroups(machines(), { group: 'none', multi: true, now: NOW })), [['', ['chat:a', 'api', 'chat:p', 'blog', 'docs', 'chat:o']]]);
  assert.deepEqual(S.sideGroups(machines(), { now: NOW }).map((g) => g.key), ['today', 'yesterday', 'week', 'older'], 'Date when nothing is said');
});

test('a pinned session stands in Pinned at the top, in every grouping, and not a second time below', () => {
  const pins = ['~|docs', 'laptop|blog'];
  for (const group of ['date', 'folder', 'state', 'computer', 'none']) {
    const g = S.sideGroups(machines(), { group, multi: true, now: NOW, pins });
    assert.equal(g[0].label, 'Pinned', group);
    assert.deepEqual(g[0].sessions.map((s) => s.name).sort(), ['blog', 'docs'], group);
    const all = g.flatMap((x) => x.sessions.map((s) => `${s.machine ?? '~'}|${s.name}`));
    assert.equal(all.length, new Set(all).size, `${group}: each session once`);
  }
  assert.ok(!S.sideGroups(machines(), { group: 'date', multi: true, now: NOW, pins }).some((x) => x.label === 'Last 7 days'), 'a group left empty is not drawn');
});

test('pins are kept in this browser; a pin of a session that is gone is dropped, one of a computer not reached is kept', () => {
  kept.clear();
  const m = machines().map((x) => ({ ...x, sessions: x.sessions.map((s) => ({ ...s, machine: x.machine })) }));
  G.setPin(m[0].sessions[3], true); // docs
  G.setPin(m[1].sessions[0], true); // blog on the laptop
  G.setPin({ name: 'chat:gone', machine: null }, true);
  assert.deepEqual(G.getPins(), ['~|docs', 'laptop|blog', '~|chat:gone']);
  assert.deepEqual(G.livePins([m[0], { ...m[1], status: 'offline', sessions: [] }]), ['~|docs', 'laptop|blog'], 'the laptop cannot be reached: its pin waits');
  assert.deepEqual(G.getPins(), ['~|docs', 'laptop|blog'], 'the gone one is forgotten');
  assert.deepEqual(G.livePins([]), ['~|docs', 'laptop|blog'], 'no computer answered yet: nothing is dropped');
  G.setPin(m[0].sessions[3], false);
  assert.deepEqual(G.getPins(), ['laptop|blog']);
  kept.clear();
});

test('folds: Older starts closed, the others open; a closed group shows only the session open now', () => {
  const groups = S.sideGroups(machines(), { group: 'date', multi: true, now: NOW });
  let f = S.foldGroups(groups, 'date', {}, null);
  assert.deepEqual(f.map((g) => [g.fold, g.open]), [['date:today', true], ['date:yesterday', true], ['date:week', true], ['date:older', false]]);
  assert.deepEqual(f[3].shown, [], 'Older is closed: its rows are not drawn');
  f = S.foldGroups(groups, 'date', { 'date:today': false }, { chat: 'a', machine: null });
  assert.deepEqual(f[0].shown.map((s) => s.name), ['chat:a'], 'Today closed by the owner: the open session stays in view');
  assert.equal(S.foldGroups(groups, 'date', { 'date:older': true }, null)[3].open, true, 'a choice is kept');
  const none = S.foldGroups(S.sideGroups(machines(), { group: 'none', now: NOW }), 'none', { 'none:all': false }, null);
  assert.equal(none[0].open, true, 'None has no heading: it never folds');
});

test('the next and previous session keys walk the rows as drawn: pinned first, a closed group skipped', () => {
  const groups = S.sideGroups(machines(), { group: 'date', multi: true, now: NOW, pins: ['~|docs'] });
  const f = S.foldGroups(groups, 'date', { 'date:yesterday': false }, { chat: 'a', machine: null });
  const here = { chat: 'a', machine: null };
  assert.equal(S.sessionAfter(f, here, -1).name, 'docs', 'before the first of Today: the pinned one');
  assert.equal(S.sessionAfter(f, here, 1).name, 'api');
  // From the last drawn row (api: Yesterday and Older are closed) round to the pinned one.
  assert.deepEqual(f.flatMap((g) => g.shown.map((s) => s.name)), ['docs', 'chat:a', 'api']);
});

// The list on the page reads the real clock: from here the sessions are of the days before the real today.
const store = (extra = {}) => ((BASE = new Date()), { all: machines().map((m) => ({ ...m, sessions: m.sessions.map((s) => ({ ...s, machine: m.machine, machineLabel: m.machineLabel })) })), multi: true, subscribe: (f) => (f(), () => {}), refresh() {}, ...extra });
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
const headings = (el) => byClass(el, 'chat-side-gbtn').map((b) => [texts(b).join(''), b.getAttribute('aria-expanded')]);
const rowNames = (el) => byClass(el, 'chat-side-name').map((n) => texts(n).join(''));

test('a browser that never chose groups by Date; one that chose Folder before keeps Folder', () => {
  kept.clear();
  const side = S.createSidebar({ store: store(), current: null, newSession() {} });
  assert.deepEqual(byClass(side.el, 'chat-side-glabel').map((n) => texts(n).join('')).slice(0, 2), ['Today', 'Yesterday']);
  side.stop();
  kept.set('pref:chat.side.group', JSON.stringify('folder'));
  const old = S.createSidebar({ store: store(), current: null, newSession() {} });
  assert.ok(byClass(old.el, 'chat-side-glabel').map((n) => texts(n).join('')).includes('shop'), 'its folders, as before');
  old.stop();
  kept.clear();
});

test('a press on a heading folds its group (remembered), a folded group shows its count of sessions that need the owner, and the open session is never hidden', () => {
  kept.clear();
  // The open session is in Older, which starts closed: coming to it opens Older.
  const side = S.createSidebar({ store: store(), current: { chat: 'o', machine: null }, newSession() {} });
  document.body.append(side.el);
  assert.deepEqual(headings(side.el).map(([, x]) => x), ['true', 'true', 'true', 'true'], 'Older opened for the session open now');
  assert.ok(rowNames(side.el).includes('Old idea'));
  const today = byClass(side.el, 'chat-side-gbtn')[0];
  today.listeners.click();
  assert.equal(JSON.parse(kept.get('pref:chat.side.folds'))['date:today'], false, 'remembered in this browser');
  assert.ok(!rowNames(side.el).includes('Fix the cart') && !rowNames(side.el).includes('api'), 'its rows are not drawn');
  const head = byClass(side.el, 'chat-side-ghead')[0];
  assert.equal(texts(byClass(head, 'chat-side-gneeds')[0]).join(''), '1', 'the one that needs the owner is counted beside the heading');
  assert.equal(document.activeElement.dataset.fold, 'date:today', 'the keyboard stays on that heading');
  assert.equal(byClass(byClass(side.el, 'chat-side-ghead')[3], 'chat-side-gneeds').length, 0, 'an open group shows no count (its rows say it): Older holds one that needs the owner');
  // The keyboard: the left arrow closes, the right arrow opens a heading's group.
  const list = side.el.querySelector('.chat-side-list');
  const yest = () => byClass(side.el, 'chat-side-gbtn')[1];
  const click = (b) => b.listeners.click();
  for (const b of byClass(side.el, 'chat-side-gbtn')) b.click = () => click(b);
  list.listeners.keydown({ key: 'ArrowLeft', target: yest(), preventDefault() {} });
  assert.equal(yest().getAttribute('aria-expanded'), 'false');
  // Older holds the open session: closed by the owner, the open one stays.
  const older = byClass(side.el, 'chat-side-gbtn')[3];
  older.listeners.click();
  assert.deepEqual(rowNames(side.el).filter((n) => n === 'Old idea'), ['Old idea'], 'the open session stays in view');
  side.stop();
  side.el.remove();
  kept.clear();
});

test('a browser that refuses storage: folds and pins still hold for the life of the page, and Older can be opened', () => {
  const real = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('refused'); }, setItem() { throw new Error('refused'); }, removeItem() { throw new Error('refused'); } };
  try {
    G.setFold('date:older', true);
    assert.equal(G.isOpen(G.getFolds(), 'date:older'), true, 'a fold holds');
    G.setPin({ name: 'docs', machine: null }, true);
    assert.deepEqual(G.getPins(), ['~|docs'], 'a pin holds');
    G.setPin({ name: 'docs', machine: null }, false);
    G.resetFolds();
    assert.equal(G.isOpen(G.getFolds(), 'date:older'), false, 'Reset to defaults: Older closed again');
    const side = S.createSidebar({ store: store(), current: null, newSession() {} });
    const older = () => byClass(side.el, 'chat-side-gbtn').find((b) => texts(b).join('').startsWith('Older'));
    assert.equal(older().getAttribute('aria-expanded'), 'false');
    older().listeners.click();
    assert.equal(older().getAttribute('aria-expanded'), 'true', 'a press on Older opens it');
    assert.ok(rowNames(side.el).includes('Old idea'), 'and its rows are drawn');
    side.stop();
    G.resetFolds();
  } finally {
    globalThis.localStorage = real;
  }
});

test('a row: the dot, the name, and its folder small at its right (not when it is the name); Folder grouping as before', () => {
  kept.clear();
  const side = S.createSidebar({ store: store(), current: null, newSession() {} });
  const row = (name) => byClass(side.el, 'chat-side-row').find((r) => texts(byClass(r, 'chat-side-name')[0]).join('') === name);
  assert.deepEqual(byClass(row('Fix the cart'), 'chat-side-folder').map((n) => texts(n).join('')), ['shop']);
  assert.equal(byClass(row('api'), 'chat-side-folder').length, 0, 'the folder is the name: said once');
  assert.match(texts(byClass(row('Fix the cart'), 'chat-sr')[0]).join(''), /^, in shop, /, 'a screen reader hears the folder too');
  assert.match(row('blog').attrs.title, /· Laptop/, 'the computer in the row title, as before');
  side.stop();
  kept.set('pref:chat.side.group', JSON.stringify('folder'));
  const f = S.createSidebar({ store: store(), current: null, newSession() {} });
  assert.equal(byClass(f.el, 'chat-side-folder').length, 0, 'Folder grouping: the heading says the folder');
  f.stop();
  kept.clear();
});

test('a row menu has Pin and Unpin; the list menu shows the choice now, None after a hairline, and Reset to defaults keeps the pins', async () => {
  kept.clear();
  const press = (b) => b.listeners.click({ currentTarget: b, preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0 });
  const menuItems = () => byClass(byClass(document.body, 'desk-menu').filter((m) => m.parentNode).at(-1), 'desk-menu-item');
  const side = S.createSidebar({ store: store(), current: null, newSession() {} });
  document.body.append(side.el);
  const more = byClass(side.el, 'chat-side-more');
  press(more[0]);
  assert.equal(texts(menuItems()[0]).join(''), 'Pin');
  press(menuItems()[0]);
  assert.equal(byClass(side.el, 'chat-side-glabel').map((n) => texts(n).join(''))[0], 'Pinned');
  press(byClass(side.el, 'chat-side-more')[0]);
  assert.equal(texts(menuItems()[0]).join(''), 'Unpin', 'pinned: Unpin');
  press(byClass(side.el, 'chat-side-more')[0]);
  // The list's menu: Group by … Date with an arrow, its choices with a check on Date.
  press(byClass(side.el, 'chat-side-sort')[0]);
  const top = menuItems();
  assert.deepEqual(top.map((b) => texts(b).join('')), ['Group byDate', 'Sort byRecent activity', 'Archived', 'Select to delete', 'Trash', 'Reset to defaults', 'View all']);
  assert.equal(byClass(top[0], 'desk-menu-note').length, 1, 'the choice now, muted at its right');
  press(top[0]);
  const sub = byClass(document.body, 'desk-menu').filter((m) => m.parentNode).at(-1);
  assert.deepEqual(byClass(sub, 'desk-menu-item').map((b) => [texts(b).join(''), b.getAttribute('aria-checked')]), [['Date', 'true'], ['Folder', 'false'], ['State', 'false'], ['Computer', 'false'], ['None', 'false']]);
  assert.equal(byClass(sub, 'desk-menu-sep').length, 1, 'None after a hairline');
  press(byClass(sub, 'desk-menu-item')[1]); // Folder
  assert.equal(JSON.parse(kept.get('pref:chat.side.group')), 'folder');
  kept.set('pref:chat.side.folds', JSON.stringify({ 'folder:x': false }));
  press(byClass(side.el, 'chat-side-sort')[0]);
  press(menuItems().find((b) => texts(b).join('') === 'Reset to defaults'));
  assert.equal(JSON.parse(kept.get('pref:chat.side.group')), 'date');
  assert.equal(JSON.parse(kept.get('pref:chat.side.sort')), 'recent');
  assert.deepEqual(JSON.parse(kept.get('pref:chat.side.folds')), {});
  assert.equal(JSON.parse(kept.get('pref:chat.side.pins')).length, 1, 'the pins stay');
  assert.equal(byClass(side.el, 'chat-side-glabel').map((n) => texts(n).join(''))[0], 'Pinned');
  side.stop();
  side.el.remove();
  kept.clear();
});
