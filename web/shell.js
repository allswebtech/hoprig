// The frame every page is drawn in, and the shared parts of a page (style.css names the same components):
//   sidebar      desktop (>= 900 px): logo and name, the main pages, a divider, the second group
//   bottombar    phone: Home · Code · Work · More (More lists the other pages)
//   pagehead     the page's title, one sentence saying what it is for, at most one primary action
//   switcher     which computer, on a page that belongs to one computer, only when there are several
//   panel        a card with an icon, a title and one sentence
//   fold         "Advanced": closed until opened, remembered per viewer
//   radiocards   a question answered by picking one of a few cards
//   groupHead    a heading with a count over a group of rows
//   tabBar       the parts of a page, each with its own address; scrolls sideways on a phone
//   errorBox, okBox, steps, stepHeader, skeletonRows   a result, numbered steps, a step header, rows while loading
import { APP_NAME, COMMAND } from './brand.js';
import { icon } from './icons.js';
import { helpParts } from './helpline.js';
import { BARE, MACHINE_STATE, api, applyPageTheme, errorWords, fill, h, link, machine, needsYou, prefs, press, toast, wayLink } from './lib.js';
import { barPages, morePages, navPages, pageById, registeredHeadTools } from './registry.js';
import { store } from './store.js';
import { cameFrom, named, startOver, wayBack, windowWay } from './trail.js';

const app = typeof document !== 'undefined' ? document.getElementById('app') : null;

/** Home is the router's own page; every other navigation item is a registered page (registry.js). */
const HOME = { id: 'home', title: 'Home', icon: 'home', perComputer: false, count: 0 };

/** The navigation item a page lights up: itself, or the item it belongs to (navAs). */
const currentItem = (pageId) => (pageById(pageId) || {}).navAs || pageId;

const hrefOf = (p) => (p.id === 'home' ? '#/' : p.perComputer ? link(`#/${p.id}`) : `#/${p.id}`);

/** What a screen reader says for Home's number in the sidebar and the tab bar: the one "Needs you" number. */
export const badgeLabel = (n) => `${n} ${n === 1 ? 'thing needs' : 'things need'} you`;
/**
 * The other pages' numbers say their own thing, in a neutral colour: only Home's number is "Needs you" (the sessions
 * that cannot go on without you, the same as Home's Needs you group).
 */
export const BADGE_WORDS = Object.freeze({ operator: 'to look at', tia: 'to look at', connectors: 'to fix' });
export const pageBadgeLabel = (id, n) => (id === 'home' ? badgeLabel(n) : `${n} ${BADGE_WORDS[id] || 'to look at'}`);
/** Home's number: the sessions of every computer that need you (lib.js needsYou). */
export const needsCount = (all = store.all) => (all || []).reduce((n, m) => n + (m.sessions || []).filter(needsYou).length, 0);
// A first run (Home's welcome card, getstarted.js) shows no numbers in the menu: nothing is there to look at yet.
let quiet = false;
export function quietNav(on) {
  if (quiet === !!on) return;
  quiet = !!on;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('nav-changed'));
}
export const navBadge = (id, n) => (n && !quiet
  ? h(`span.nav-badge${id === 'home' ? '' : '.soft'}`, { 'aria-label': pageBadgeLabel(id, n) }, String(n))
  : null);

function navItem(p, current, cls) {
  return h(`a.${cls}`, { href: hrefOf(p), 'aria-current': current === p.id ? 'page' : null, onclick: startOver },
    icon(p.icon, { size: cls === 'side-item' ? 18 : 22 }),
    h('span', p.title),
    navBadge(p.id, p.id === 'home' ? needsCount() : p.count));
}

/**
 * The running version under the name in the sidebar (v0.4.18), from the version this dashboard reports (/api/settings),
 * and a small "Update" chip after it when a look already made found a newer Hoprig (/api/updates?known=1: nothing is
 * looked up for it). Asked once per page load; the line is made once and kept, like the navigation.
 */
export const versionText = (v) => (v ? `v${String(v).replace(/^v/, '')}` : '');
export function versionLine({ version, update = null }) {
  return [
    version ? h('span.side-ver', { title: `${APP_NAME} ${version}` }, versionText(version)) : null,
    update ? h('a.side-ver-chip', { href: '#/settings/updates', title: `${APP_NAME} ${update} is available`, onclick: startOver }, 'Update') : null,
  ];
}
let verLine = null;
let verAsk = null;
/** What versionLine shows, asked once per page load. */
function versionFacts() {
  verAsk ??= api('~/api/settings').then(async (st) => {
    let update = null;
    try {
      const u = await api('~/api/updates?known=1');
      const it = (u.items || []).find((i) => i.id === COMMAND);
      update = it && it.updateAvailable && it.latest ? it.latest : null;
    } catch {} // an older computer or automations off: the version alone
    return { version: st && st.version, update };
  }, () => ({ version: null }));
  return verAsk;
}
/** The same line at the foot of More, the phone's list of the other pages. */
export function moreVersion() {
  const el = h('div.more-ver');
  versionFacts().then((f) => fill(el, versionLine(f)));
  return el;
}
function sideVersion() {
  if (verLine) return verLine;
  verLine = h('div.side-sub');
  versionFacts().then((f) => fill(verLine, versionLine(f)));
  return verLine;
}

function paintNav(side, bottom, pageId) {
  const current = currentItem(pageId);
  const main = [HOME, ...navPages('main')];
  const more = navPages('more');
  fill(side,
    h('a.side-brand', { href: '#/', onclick: startOver }, h('img.side-mark', { src: 'icon.svg', alt: '', width: 36, height: 36 }), h('span.side-name', APP_NAME)),
    sideVersion(),
    h('div.side-group', main.map((p) => navItem(p, current, 'side-item'))),
    h('div.side-group', h('div.side-group-title', 'More'), more.map((p) => navItem(p, current, 'side-item'))));
  const rest = morePages();
  const inMore = current === 'more' || rest.some((p) => p.id === current);
  // More's number is the sum of its rows' numbers (each row shows its own: app.js viewMore).
  const waiting = rest.reduce((n, p) => n + p.count, 0);
  fill(bottom,
    [HOME, ...barPages()].map((p) => navItem(p, current, 'tab')),
    h('a.tab', { href: '#/more', 'aria-current': inMore ? 'page' : null, onclick: startOver }, icon('grid', { size: 22 }), h('span', 'More'),
      navBadge('more', waiting)));
}

/** The label of the open computer for titles ("Providers · laptop"), or null on this computer. */
export const openLabel = () => {
  const d = store.data;
  return machine.current ? (d && d.machineLabel) || machine.current : null;
};

/**
 * Which computer a page shows: a pill in the page head naming it, and under it the list of computers. `target` is
 * the page ("#/providers"). Nothing while there is one computer.
 */
export function computerSwitcher(target) {
  if (!store.multi) return null;
  const cur = store.all.find((m) => m.machine === machine.current) || store.all[0];
  const pop = h('div.switch-pop.hidden', { role: 'menu', 'aria-label': 'Computers' },
    store.all.map((m) => h('a.switch-item', {
      href: link(target, m.machine), role: 'menuitem', 'aria-current': m.machine === machine.current ? 'true' : null,
    }, icon('cpu', { size: 16 }),
    h('span.switch-text', h('span.switch-name', m.machineLabel), h('span.switch-sub', m.status === 'online' ? `${m.sessions.length} session${m.sessions.length === 1 ? '' : 's'}` : MACHINE_STATE[m.status] || m.status)),
    m.machine === machine.current ? icon('check', { size: 16 }) : null)));
  const btn = h('button.switch-pill', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: `Computer: ${cur.machineLabel}`, onclick: (e) => {
    e.stopPropagation();
    const open = pop.classList.toggle('hidden') === false;
    btn.setAttribute('aria-expanded', String(open));
    if (open) setTimeout(() => document.addEventListener('click', () => {
      pop.classList.add('hidden');
      btn.setAttribute('aria-expanded', 'false');
    }, { once: true }), 0);
  } }, icon('cpu', { size: 15 }), h('span.switch-label', cur.machineLabel), icon('chevronDown', { size: 14 }));
  return h('div.switch-menu', btn, pop);
}

/** The light/dark button of the page head (the same choice as Settings → Appearance, kept on this device). */
function themeButton() {
  const dark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  const b = h('button.icon-btn', { type: 'button' });
  const paint = () => {
    const d = dark();
    b.title = d ? 'Light colours' : 'Dark colours';
    b.setAttribute('aria-label', b.title);
    fill(b, icon(d ? 'sun' : 'moon', { size: 16 }));
  };
  b.addEventListener('click', () => {
    prefs.set('page.theme', dark() ? 'light' : 'dark');
    applyPageTheme();
    paint();
  });
  paint();
  return b;
}

/** "Connection lost — reconnecting…" while the last poll failed. */
export function connectionBanner(err) {
  return err && err.status !== 401 ? h('div.banner.warn', { role: 'status' }, icon('refresh', { size: 18 }), h('span', 'Connection lost — reconnecting…')) : null;
}

let stopFrame = () => {};
// The navigation is made once and kept: moving between pages changes the page, not the sidebar or the bottom bar.
const side = typeof document !== 'undefined' ? h('nav.sidebar', { 'aria-label': 'Pages' }) : null;
const bottom = typeof document !== 'undefined' ? h('nav.bottombar', { 'aria-label': 'Pages' }) : null;
/** The router calls this before drawing the next page: the frame's own listeners end with the page. */
export function endFrame() {
  stopFrame();
  stopFrame = () => {};
}

/**
 * Draw a page. `page`: the registered page id ('home' for Home) whose navigation item lights up. `back`: a hash for the
 * way back (sub-pages; `backOnPhoneOnly` when a desktop shows the way back on the page itself). `primary`: { label,
 * icon, href | onclick } — the page's one main action: a button in the page head on a desktop, the floating button
 * on a phone. `wide`: room for two columns (Settings). `fillWindow`: the page fills the window and its last part
 * stays at the bottom (Tia's chat). `primaryInHead`: a page of cards he reads and answers (Home, Work) keeps its main
 * action in the page head on a phone too, never floating over the first card's text. The page head holds, on the right, the page's tools, its main action, the
 * computer pill (a page of one computer, with several) and the light/dark button.
 */
export function frame({ title, place = null, intro = null, page = null, back: parent = null, backLabel: parentLabel = 'Back', backOnPhoneOnly: parentOnPhoneOnly = false, introOnPhone = true, actions = [], primary = null, body, extra = [], wide = false, fillWindow = false, primaryInHead = false }) {
  endFrame();
  // The way back is the page that sent you here (trail.js); without one, the page's own parent. `place` is what a
  // link back to this page says, when the title alone would not ("Setup" for a computer's Setup part).
  named(place || (typeof title === 'string' ? title : Array.isArray(title) && typeof title[0] === 'string' ? title[0] : ''));
  const way = page === 'home' && !parent ? null : wayBack(parent); // Home is where every trail starts
  const back = way ? way.hash : parent;
  const backLabel = way ? way.label : parentLabel;
  const backOnPhoneOnly = way ? false : parentOnPhoneOnly;
  // A page whose parent is a list beside it on a desktop (Settings): there the way back stays the page you came from.
  const from = !way && parentOnPhoneOnly ? cameFrom() : null;
  const backLink = (href, label, cls) => h(`a.pagehead-back${cls}`, { href, 'aria-label': `Back to ${label}` }, icon('back', { size: 16 }), h('span.pagehead-back-label', label));
  const reg = page ? pageById(page) : null;
  const switcher = h('div.switcher-slot');
  // Drawn again only when the computers or their names change, so an open list is not closed by the next poll.
  let switcherKey = null;
  const paintSwitcher = () => {
    const key = reg && reg.perComputer && store.multi ? JSON.stringify([machine.current, store.all.map((m) => [m.machine, m.machineLabel, m.status, m.sessions.length])]) : '';
    if (key === switcherKey) return;
    switcherKey = key;
    fill(switcher, key ? computerSwitcher(`#/${page}`) : null);
  };
  const paint = () => paintNav(side, bottom, page);
  paint();
  paintSwitcher();
  // The list of computers may arrive after the first paint; Home's number changes with the sessions.
  let needs = needsCount();
  const unsubscribe = store.subscribe(() => {
    paintSwitcher();
    if (needsCount() !== needs) {
      needs = needsCount();
      paint();
    }
  });
  window.addEventListener('nav-changed', paint);
  stopFrame = () => {
    unsubscribe();
    window.removeEventListener('nav-changed', paint);
  };
  const go = primary
    ? (cls) => (primary.href
      ? h(`a.btn.primary.${cls}`, { href: primary.href }, icon(primary.icon || 'plus', { size: 16 }), h('span', primary.label))
      : h(`button.btn.primary.${cls}`, { type: 'button', onclick: primary.onclick }, icon(primary.icon || 'plus', { size: 16 }), h('span', primary.label)))
    : () => null;
  // In a window of the desktop (lib.js BARE): no navigation, no floating button and no head icons (the desktop has
  // the theme, Tia and the computer); the window belongs to one computer, so no switcher either.
  if (BARE) {
    // The way back stays inside the window's app: to the page it starts at, and none on that page (trail.js).
    const inWindow = windowWay();
    const winBack = inWindow === undefined ? back : inWindow && inWindow.hash;
    const winLabel = inWindow ? inWindow.label : backLabel;
    const bareHead = h('header.pagehead',
      h('div.pagehead-text',
        winBack ? backLink(winBack, winLabel, '') : null,
        h('div.pagehead-title-row', h('h1.page-title', title)),
        intro ? h(`p.page-intro${introOnPhone ? '' : '.desktop-only'}`, intro) : null),
      h('div.head-tools', actions.length ? h('div.pagehead-actions', actions) : null, go('pagehead-primary')));
    fill(app, h('div.shell-main', h(`main.page${wide ? '.wide' : ''}${fillWindow ? '.fill' : ''}`, bareHead, body)), extra);
    document.body.classList.add('bare');
    document.body.classList.remove('has-nav', 'has-fab');
    return;
  }
  const head = h('header.pagehead',
    h('div.pagehead-text',
      back ? backLink(back, backLabel, backOnPhoneOnly ? '.phone-only' : '') : null,
      from ? backLink(from.hash, from.label, '.desktop-only') : null,
      h('div.pagehead-title-row',
        back ? null : h('img.pagehead-mark', { src: 'icon.svg', alt: '', width: 26, height: 26 }),
        h('h1.page-title', title)),
      intro ? h(`p.page-intro${introOnPhone ? '' : '.desktop-only'}`, intro) : null),
    h('div.head-tools', actions.length ? h('div.pagehead-actions', actions) : null, go(primaryInHead ? 'pagehead-primary.head-always' : 'pagehead-primary'), switcher,
      h('div.head-icons', registeredHeadTools().map((make) => {
        try {
          return make();
        } catch {
          return null;
        }
      }), themeButton())));
  const fab = primary && !primaryInHead ? go('fab') : null;
  fill(app, side, h('div.shell-main', h(`main.page${wide ? '.wide' : ''}${fillWindow ? '.fill' : ''}`, head, body)), extra, fab, bottom);
  document.body.classList.add('has-nav');
  // A phone: the floating button covers the right of the screen while the page scrolls under it. Its width goes to
  // the page (style.css, --fab-w), so the buttons on a card end before it and none of them can be under it.
  document.body.classList.toggle('has-fab', !!fab);
  if (fab) requestAnimationFrame(() => fab.offsetWidth && document.body.style.setProperty('--fab-w', `${fab.offsetWidth}px`));
}

/** A card with an icon, a title and one sentence; `tag` is a small word next to the title. */
export function panel({ id = null, icon: ic = null, title, desc = null, tag = null }, ...body) {
  return h('section.card.panel', { id },
    title ? h('div.panel-head', ic ? h('span.panel-icon', icon(ic)) : null,
      h('div', h('h2.panel-title', title, tag ? h('span.badge.soft.tag', tag) : null), desc ? h('p.panel-desc', desc) : null)) : null,
    ...body);
}

/** "Advanced" (or `label`): closed until opened; open or closed is remembered per viewer under `key`. */
export function fold(key, label, ...children) {
  const d = h('details.fold', { open: prefs.get(`fold.${key}`, false) },
    h('summary.fold-summary', h('span', label), icon('chevronDown', { size: 18 })),
    h('div.fold-body', children));
  d.addEventListener('toggle', () => prefs.set(`fold.${key}`, d.open));
  return d;
}

/** A question answered by one of a few cards: options [{ value, title, sub }]. */
export function radioCards(name, options, value, onchange, { labelledBy = null } = {}) {
  return h('div.radiocards', { role: 'radiogroup', 'aria-labelledby': labelledBy }, options.map((o) =>
    h(`label.radiocard${o.value === value ? '.on' : ''}`,
      h('input', { type: 'radio', name, value: o.value, checked: o.value === value, dataset: { keep: `${name}-${o.value}` }, onchange: () => onchange(o.value) }),
      h('span.radiocard-text', h('span.radiocard-title', o.title), o.sub ? h('span.radiocard-sub', o.sub) : null))));
}

/** A heading over a group of rows, with its count. */
export const groupHead = (text, count) => h('h2.group-head', h('span', text), count === undefined ? null : h('span.group-count', String(count)));

/** One row of a list that leads somewhere: { href | onclick, icon, title, sub, end }. */
export function listRow({ href = null, onclick = null, icon: ic = null, title, sub = null, end = null }) {
  const inner = [
    ic ? h('span.row-icon', icon(ic)) : null,
    h('span.row-main', h('span.row-title', title), sub ? h('span.row-sub', sub) : null),
    end,
    h('span.row-end', icon('chevronRight', { size: 18 })),
  ];
  return href ? h('a.row', { href }, inner) : h('button.row', { type: 'button', onclick }, inner);
}

/** An empty state that teaches: one sentence and one button. */
export const emptyState = (ic, text, action = null) => h('div.empty.compact', icon(ic, { size: 28 }), h('p', text), action);

// ---------- form pieces shared by the settings of every page ----------

/**
 * "Saved" for a moment next to a control whose change is kept at once (a switch, a choice, an order). `where` is the
 * element it shows in; the mark stays the same size while hidden, so nothing moves.
 */
export function savedMark() {
  const el = h('span.saved-mark', { role: 'status', 'aria-live': 'polite' });
  let t = null;
  el.show = (text = 'Saved') => {
    clearTimeout(t);
    el.textContent = text;
    el.classList.add('on');
    t = setTimeout(() => el.classList.remove('on'), 2200);
    // e.g. the Settings list redraws its one-line summaries (a page without its window, a test's, has none to tell)
    if (typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event('saved'));
  };
  return el;
}

/** Thrown by a switch's save for a Cancel, or a refusal the page shows in its own place: back, and nothing more said. */
export const NO_CHANGE = Symbol('no change');
// The error toasts on the page now: one that came during a save is the page saying the refusal itself.
const errorToasts = () => new Set(typeof document !== 'undefined' && document.body && typeof document.body.querySelectorAll === 'function' ? document.body.querySelectorAll('.toast.error') : []);

/**
 * The switch rule, as the press rule is a button's (lib.js press): a switch flips at once and `save(on)` keeps it.
 * When the save is refused (it throws), the switch goes back to what it was and the refusal is said once: the
 * server's own words in an error toast (an error with a place to open keeps its button), a fault of the page in one
 * plain sentence. Nothing more when the page said it itself during the save, or for a sign-in that ended (the page
 * goes to the sign-in). Every switch and tick that saves at once goes through here. Resolves to what `save` gave, or
 * NO_CHANGE once the switch went back.
 */
export async function keepSwitch(input, on, save) {
  const shown = errorToasts();
  try {
    return await save(on);
  } catch (e) {
    input.checked = !on;
    const refused = e && typeof e === 'object' && 'status' in e;
    if (e === NO_CHANGE || (refused && e.status === 401) || [...errorToasts()].some((t) => !shown.has(t))) return NO_CHANGE;
    if (!refused) console.error(e);
    toast(refused ? e : 'That did not work. Try again, or reload the page.', { kind: 'error', ms: 6000 });
    return NO_CHANGE;
  }
}

/**
 * A switch with its label and one sentence. `onchange(value)` may return a Promise: "Saved" shows next to the switch
 * once it settles without an error; false: nothing is kept now (a Save button keeps it), no "Saved". When it throws,
 * the switch goes back and the refusal is said (keepSwitch). A switch kept only in this browser shows it at once.
 */
/**
 * `hint`: a string or nodes (one line), or { line, more }: one line and the rest under a closed "More" (helpline.js).
 * `data`: the switch's data attributes (data-key: a page that draws again finds it by that and keeps the focus on it).
 */
export function toggle(label, checked, onchange, hint, data) {
  const mark = savedMark();
  const input = h('input.switch', { type: 'checkbox', role: 'switch', checked, dataset: data, onchange: async (e) => {
    const r = await keepSwitch(e.target, e.target.checked, onchange);
    if (r === false || r === NO_CHANGE) return;
    try {
      mark.show();
    } catch {
      /* the save was kept: a mark that cannot show (a test's stand-in page) changes nothing */
    }
  } });
  return h('label.switchrow',
    h('span.switchrow-text', h('span.switchrow-label', label, mark), ...helpParts(hint, { input, label })),
    input);
}

/** A labelled input with one sentence under it. */
export const field = (label, input, hint) => h('label.fieldrow', h('span.field-label', label), input, hint ? h('span.hint', hint) : null);

/** A label and its value on one line. */
export const info = (label, value, hint) => h('div.inforow', h('div.inforow-top', h('span', label), h('strong', value)), hint ? h('p.hint', hint) : null);

/** A save button that shows progress and the server's answer. */
export function saveBar(label, fn, done = 'Saved') {
  const b = h('button.btn.primary', { type: 'button' }, label);
  const msg = h('p.form-error', { role: 'alert' });
  const mark = savedMark();
  b.addEventListener('click', press(b, async () => {
    b.disabled = true;
    msg.textContent = '';
    try {
      await fn();
      mark.show(done);
    } catch (e) {
      msg.textContent = e.message;
    } finally {
      b.disabled = false;
    }
  }));
  return h('div.savebar', msg, mark, b);
}

// ---------- results, steps, loading ----------

/**
 * What went wrong, in one sentence; with `retry`, a Try again button under it. `details`: the system's own error
 * text, folded under "Details" (a person reads the plain line; a helper still finds the cause).
 */
// `text` may be the error itself: when its code names a place (errorways.js), a button opens that place.
export const errorBox = (text, retry = null, details = '') => h('div.result',
  h('div.banner.error-box', { role: 'alert' }, icon('alert', { size: 18 }), h('span', errorWords(text))),
  details ? h('details.adv', h('summary', 'Details'), h('pre.output', String(details))) : null,
  errorButtons(wayLink(text), retry ? h('button.btn.secondary', { type: 'button', onclick: retry }, icon('refresh', { size: 18 }), h('span', 'Try again')) : null));
// The way and Try again side by side in one row; one of them alone stands as before.
const errorButtons = (way, again) => (way && again ? h('div.savebar.start', way, again) : way || again);

/** It worked: one sentence (text and nodes). */
export const okBox = (...text) => h('div.banner.ok-box', { role: 'status' }, icon('check', { size: 18 }), h('span', ...text));

/** Numbered steps a person follows in order: each item is the step's content. */
export const steps = (...items) => h('ol.numbered', items.map((it, i) => h('li', h('span.num-dot', String(i + 1)), h('div.num-body', it))));

/** Where a person is in a few steps ("1 Name · 2 Check · 3 Create"): `at` is the current one, from 0. */
export const stepHeader = (names, at) =>
  h('ol.stepper', names.map((t, n) => h(`li${n <= at ? '.on' : ''}`, { 'aria-current': n === at ? 'step' : null }, h('span', String(n + 1)), t)));

/** Rows while a list loads: the list's shape, so nothing jumps when it arrives. */
export const skeletonRows = (n = 3) => h('div.rows', { 'aria-busy': 'true', 'aria-label': 'Loading' },
  Array.from({ length: n }, () => h('div.row.static.skel-row', h('span.row-icon'), h('span.row-main', h('i'), h('i')))));

// ---------- the parts of a page ----------

/**
 * Tabs for the parts of a page, one look everywhere: `items` [{ id, label, href, icon?, count? }], `current` the id
 * shown. Each part has its own address (href). With `onPick(id)` a press shows the part in place (the address is
 * updated without drawing the page again); without it the address opens the part. `bar.update(items, current)`
 * draws it again (new counts).
 */
export function tabBar(label, items, current, onPick = null) {
  const bar = h('nav.tabs', { 'aria-label': label });
  let now = current;
  let list = items;
  const paint = () => fill(bar, list.map((it) => h('a.tabs-item', {
    href: it.href,
    'aria-current': it.id === now ? 'page' : null,
    onclick: onPick ? (e) => {
      e.preventDefault();
      history.replaceState(null, '', it.href);
      now = it.id;
      paint();
      onPick(it.id);
    } : null,
  }, it.icon ? icon(it.icon, { size: 16 }) : null, h('span', it.label), Number.isFinite(it.count) ? h('span.tabs-count', String(it.count)) : null)));
  bar.update = (next = list, cur = now) => {
    list = next;
    now = cur;
    paint();
  };
  paint();
  return bar;
}
