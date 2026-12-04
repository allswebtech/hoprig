// The composer's menus (the + menu, the mode, the model with its Effort step), as the desktop app's: a small menu that
// opens at its control, above it (below where the top of the window leaves no room). The keyboard: 1-9 pick an item,
// one number per item through the whole menu (a menu of more than nine: the numbers are those of the section the
// keyboard is in, and only that section shows them, so no two items carry the same number), Up and Down move, Home and End, Enter picks, Escape closes and does nothing else
// (it never stops Claude), Tab closes. After a pick or Escape the keyboard is back where it was when the menu opened
// (the control that was pressed, or the message box a key opened it from). A press outside closes it. On a narrow
// touch screen the same menu is a sheet from the bottom, with its sections and the same words.
//
// A row may open a STEP (the model menu's Effort and More models): on a desktop a second small menu beside the first,
// on the side that has room; in a sheet the sheet's next view, with a way back. The right arrow or Enter opens it, the
// left arrow or Escape goes back to the row. A row may also be a SWITCH (Ultracode, Lead model): a press turns it on or
// off at once and the menu stays open; its `act(on)` answering false (it failed) turns it back.
import { icon } from '../icons.js';
import { add, fill, h, openSheet } from '../lib.js';
import { touchScreen } from './words.js';

let open = null; // { el, done(value, back) }

/** A sheet instead of a menu: a touch screen under 600 px, where a small menu would be too small for a finger. */
export const asSheet = () => touchScreen() && typeof innerWidth === 'number' && innerWidth < 600;

/** Close the open menu, if one is: as Escape does when `back` (the keyboard goes back), else as a press outside. */
export function closeMenu(back = false) {
  if (open) open.done(null, back);
}

/** Whether one of these menus is open now. */
export const menuOpen = () => !!open;

/**
 * Where the menu goes: above the control, inside the window (moved left where it would leave it); below the control
 * where there is no room above; its height cut to the room there is, with its own scrolling. → { left, top, maxHeight }
 */
export function placeMenu(ctl, size, view) {
  const pad = 8;
  const left = Math.max(pad, Math.min(ctl.left, view.width - size.width - pad));
  const above = ctl.top - 6 - pad;
  const below = view.height - ctl.bottom - 6 - pad;
  if (size.height <= above || above >= below) {
    const h0 = Math.min(size.height, above);
    return { left, top: ctl.top - 6 - h0, maxHeight: h0 };
  }
  return { left, top: ctl.bottom + 6, maxHeight: Math.min(size.height, below) };
}

/**
 * Where a step's menu goes: beside the first menu, at the right where it fits, else at the left, else over it (a
 * window narrower than both); its bottom level with the row that opened it, moved up or down to stay inside the
 * window, its height cut to the window. → { left, top, maxHeight }
 */
export function placeStep(row, menu, size, view) {
  const pad = 8;
  const gap = 4;
  const right = menu.right + gap;
  const leftSide = menu.left - gap - size.width;
  const left = right + size.width <= view.width - pad ? right : leftSide >= pad ? leftSide : Math.max(pad, Math.min(menu.left, view.width - size.width - pad));
  const h0 = Math.min(size.height, view.height - 2 * pad);
  const top = Math.max(pad, Math.min(row.bottom + 6 - h0, view.height - pad - h0));
  return { left, top, maxHeight: h0 };
}

// What a switch row shows: its words and the switch (the dashboard's other switches' look, chat.css .chat-switch).
const switchOf = () => h('span.chat-switch', { 'aria-hidden': 'true' });

/** Turn a switch row: its state at once, then `act`; an act that answers false (it failed) turns it back. */
function flip(b, it) {
  const on = b.getAttribute('aria-checked') !== 'true';
  b.setAttribute('aria-checked', String(on));
  Promise.resolve(it.act(on)).then((ok) => ok === false && b.setAttribute('aria-checked', String(!on)), () => b.setAttribute('aria-checked', String(!on)));
}

/**
 * Open a menu at control `from`. sections: [{ label?, items: [{ value, label, sub?, current?, danger?, disabled?, icon?,
 * end?, step?, toggle?, on?, act? }] }] (an item with `current` set in its section is a choice: the one chosen is marked;
 * `end`: a muted word at its right; `step`: { label, note?, sections } opens a step; `toggle` with `on` and `act(on)`: a
 * switch). label: the menu's name for a screen reader; at: the section the keyboard starts in; opens: the value of a
 * step row to open at once (/effort); key: a key opened it (then a key for another step of the same menu, open
 * already, goes there instead of closing it); title, subtitle: the sheet's on a narrow touch screen; sheet: as a sheet
 * whatever the screen (the settings sheet's own pickers); checkEnd: the check of the one chosen at the right of its row
 * (the model menu, as the desktop app's), not before it.
 * → a Promise of the picked item's value, or null (closed without a pick)
 */
export function openMenu({ from, label, sections, at = 0, title = label, subtitle = '', key = false, sheet = false, opens = null, checkEnd = false }) {
  if (open && open.from === from) {
    // A key for another step of the menu that is open (Ctrl+Shift+E in the model menu): the keyboard goes there.
    // A second press of its control, or of the same key, closes it, as a drop-down does.
    if (key && (opens || null) !== open.opens() && open.goStep(opens)) return Promise.resolve(null);
    closeMenu(true);
    return Promise.resolve(null);
  }
  closeMenu();
  if (sheet || asSheet()) return sheetOf({ title, subtitle, sections, opens }); // `sheet`: opened from a sheet (the settings of a phone)
  const opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : from;
  const vv = typeof window !== 'undefined' && window.visualViewport;
  const view = () => ({ width: innerWidth, height: vv ? vv.height : innerHeight });
  const steps = new Map(); // a step row → its item

  /** One menu's element and its rows: groups (per section, the rows the keyboard reaches), all, numbered rows. */
  function panel(secs, name, note) {
    const sec = secs.filter((s) => s && s.items.length);
    const groups = [];
    const all = [];
    const valueOf = new Map(); // a row that picks → its item's value
    const el = h(`div.chat-menu${checkEnd ? '.chat-menu-checkend' : ''}`, { role: 'menu', 'aria-label': name },
      note ? h('p.chat-menu-note', note) : null);
    sec.forEach((s, si) => {
      const choice = s.items.some((it) => it.current !== undefined);
      const buttons = [];
      const g = h('div.chat-menu-group', { role: 'group', 'aria-label': s.label || name },
        s.label ? h('p.chat-menu-head', { 'aria-hidden': 'true' }, s.label) : null,
        s.items.map((it) => {
          const role = it.toggle ? 'switch' : it.step ? 'menuitem' : choice ? 'menuitemradio' : 'menuitem';
          const b = h(`button.chat-menu-item${it.danger ? '.chat-is-danger' : ''}${it.current ? '.chat-is-current' : ''}${it.step ? '.chat-menu-step' : ''}${it.toggle ? '.chat-menu-switch' : ''}`, {
            type: 'button', tabindex: '-1', disabled: !!it.disabled, role,
            ...(choice && !it.step && !it.toggle ? { 'aria-checked': String(!!it.current) } : {}),
            ...(it.toggle ? { 'aria-checked': String(!!it.on) } : {}),
            ...(it.step ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } : {}),
            onclick: (e) => (it.step ? openStep(e.currentTarget) : it.toggle ? flip(e.currentTarget, it) : done(it.value, true)),
          },
          // The mark: the check of the one chosen, else the item's own icon. A step row and a switch have none.
          it.step || it.toggle ? null : h('span.chat-menu-mark', { 'aria-hidden': 'true' }, it.current ? icon('check', { size: 15 }) : it.icon ? icon(it.icon, { size: 15 }) : null),
          h('span.chat-menu-main', h('span.chat-menu-label', it.label), it.sub ? h('span.chat-menu-sub', it.sub) : null),
          it.end ? h('span.chat-menu-end', it.end) : null,
          it.step ? h('span.chat-menu-go', { 'aria-hidden': 'true' }, icon('chevronRight', { size: 15 })) : it.toggle ? switchOf() : h('kbd.chat-menu-num', { 'aria-hidden': 'true' }));
          if (!it.disabled) {
            if (!it.step && !it.toggle) valueOf.set(b, it.value);
            if (it.step) steps.set(b, it);
            buttons.push(b);
            all.push(b);
          }
          return b;
        }));
      groups[si] = buttons;
      add(el, g);
    });
    return { el, groups, all, valueOf, numbered: null, shown: null };
  }

  const main = panel(sections, label, '');
  const el = main.el;
  add(document.body, el);
  const size = el.getBoundingClientRect(); // its whole height, measured once (later its height is cut to the room)
  const place = () => {
    const p = placeMenu(from.getBoundingClientRect(), { width: size.width, height: size.height }, view());
    Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, maxHeight: `${p.maxHeight}px` });
    if (step) placeIt(step);
  };
  let step = null; // the step open now: { el, row, value, … }
  function placeIt(s) {
    const p = placeStep(s.row.getBoundingClientRect(), el.getBoundingClientRect(), { width: s.size.width, height: s.size.height }, view());
    Object.assign(s.el.style, { left: `${p.left}px`, top: `${p.top}px`, maxHeight: `${p.maxHeight}px` });
  }
  function openStep(row) {
    if (step && step.row === row) return focusIn(step);
    closeStep(false);
    const it = steps.get(row);
    const s = panel(it.step.sections, it.step.label, it.step.note || '');
    s.el.classList.add('chat-menu-side');
    add(document.body, s.el);
    step = { ...s, row, value: it.value, size: s.el.getBoundingClientRect() };
    placeIt(step);
    row.setAttribute('aria-expanded', 'true');
    focusIn(step);
  }
  function closeStep(back) {
    if (!step) return;
    const { row } = step;
    step.el.remove();
    step = null;
    row.setAttribute('aria-expanded', 'false');
    if (back) row.focus({ preventScroll: true });
    number();
  }
  // In a menu, the keyboard starts on the one chosen, else on its first row.
  function focusIn(p, g = null) {
    const list = g || p.all;
    (list.find((b) => b.classList.contains('chat-is-current') || (b.getAttribute('role') === 'menuitemradio' && b.getAttribute('aria-checked') === 'true')) || list[0])?.focus({ preventScroll: true });
    number();
  }
  place();
  from.setAttribute('aria-expanded', 'true');

  let resolve;
  const answer = new Promise((r2) => (resolve = r2));
  const active = () => (step ? step : main);
  // The rows the number keys pick now: in the menu the keyboard is in, the whole menu's picking rows when nine or
  // fewer, else the section the keyboard is in. Step rows and switches carry no number.
  function numbered() {
    const p = active();
    const picks = (list) => list.filter((b) => p.valueOf.has(b));
    const all = picks(p.all);
    if (all.length <= 9) return all;
    return picks(p.groups[Math.max(0, p.groups.findIndex((g) => g.includes(document.activeElement)))] || []);
  }
  let shown = null;
  function number() {
    const list = numbered();
    if (list === shown) return;
    shown = list;
    for (const p of [main, step].filter(Boolean)) {
      for (const b of p.all) {
        const n = list.indexOf(b);
        const kbd = b.querySelector('.chat-menu-num');
        if (n >= 0 && n < 9) {
          b.setAttribute('aria-keyshortcuts', String(n + 1));
          if (kbd) fill(kbd, String(n + 1));
        } else {
          b.removeAttribute('aria-keyshortcuts');
          if (kbd) fill(kbd);
        }
        kbd?.classList.toggle('hidden', !(n >= 0 && n < 9));
      }
    }
  }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // the page's and the browser's own keys go on
    const p = active();
    const i = p.all.indexOf(document.activeElement);
    const k = e.key;
    let handled = true;
    if (k === 'Escape' && step) closeStep(true); // the step closes first, back on its row
    else if (k === 'Escape' || k === 'Tab') done(null, true);
    else if (k === 'ArrowLeft' && step) closeStep(true);
    else if (k === 'ArrowRight' && !step && steps.has(document.activeElement)) openStep(document.activeElement);
    else if (k === 'ArrowDown' || k === 'ArrowUp') {
      const n = p.all.length;
      if (n) p.all[(i < 0 ? (k === 'ArrowDown' ? 0 : n - 1) : (i + (k === 'ArrowDown' ? 1 : n - 1)) % n)].focus();
    } else if (k === 'Home') p.all[0]?.focus();
    else if (k === 'End') p.all[p.all.length - 1]?.focus();
    else if (/^[1-9]$/.test(k) && !e.isComposing) {
      const b = numbered()[Number(k) - 1];
      if (b) done(active().valueOf.get(b), true);
    } else if (k === 'Enter' || k === ' ') {
      handled = false; // the button's own click
    }
    // Every plain key stays in the menu: "?" or a number never reaches the page's keys while it is open.
    e.stopPropagation();
    if (handled) e.preventDefault();
    if (open && open.el === el) number(); // the keyboard may have moved to another section
  }
  const onDown = (e) => {
    if (!el.contains(e.target) && !(step && step.el.contains(e.target)) && !from.contains(e.target)) done(null, false);
  };
  const onAway = () => done(null, false);
  // Only a change of the width closes it: a touch screen's keyboard going away (the focus left the box for the menu)
  // changes the height alone, and the menu must not close as it opens. The control moved with the height: the menu
  // is placed at it again (the window's resize, and the visible part's own, which a phone's keyboard changes).
  const width = innerWidth;
  const onResize = () => (innerWidth !== width ? done(null, false) : place());
  function done(value, back) {
    if (!open || open.el !== el) return;
    open = null;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', onAway);
    window.removeEventListener('resize', onResize);
    vv?.removeEventListener?.('resize', onResize);
    if (step) step.el.remove();
    el.remove();
    from.setAttribute('aria-expanded', 'false');
    if (back && opener && opener.isConnected) opener.focus({ preventScroll: true });
    resolve(value);
  }
  /** Go to step `value` (null: back to the first menu). → whether there is such a step */
  const goStep = (value) => {
    if (!value) {
      if (!step) return false;
      closeStep(true);
      return true;
    }
    const row = [...steps.keys()].find((b) => steps.get(b).value === value);
    if (!row) return false;
    openStep(row);
    return true;
  };
  open = { el, from, done, goStep, opens: () => (step ? step.value : null) };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', onAway);
  window.addEventListener('resize', onResize);
  vv?.addEventListener?.('resize', onResize);
  focusIn(main, main.groups[Math.min(at, main.groups.length - 1)]?.length ? main.groups[Math.min(at, main.groups.length - 1)] : null);
  if (opens) goStep(opens);
  el.addEventListener('focusin', () => number()); // a pointer or a screen reader moved the focus
  return answer;
}

/**
 * The same menu as a sheet from the bottom (a narrow touch screen). A step row shows the step in the same sheet, with
 * a Back row at its top; a switch turns at once and the sheet stays.
 */
function sheetOf({ title, subtitle, sections, opens = null }) {
  const body = h('div.chat-menu-sheet');
  const rows = (secs, close, go) => secs.filter((s) => s && s.items.length).map((s) => [
    s.label ? h('h3.chat-help-h', s.label) : null,
    h('div.choice-list', s.items.map((it) => {
      const role = it.toggle ? { role: 'switch', 'aria-checked': String(!!it.on) } : {};
      return h(`button.choice${it.current ? '.current' : ''}${it.danger ? '.danger' : ''}${it.toggle ? '.chat-menu-switch' : ''}`, { type: 'button', disabled: !!it.disabled, ...role, onclick: (e) => (it.step ? go(it) : it.toggle ? flip(e.currentTarget, it) : close(it.value)) },
        it.icon ? h('span.choice-icon', icon(it.icon)) : null,
        h('span.choice-main', h('span.choice-label', it.label), it.sub ? h('span.choice-sub', it.sub) : null),
        it.end ? h('span.chat-set-value', it.end) : null,
        h('span.choice-end', it.current ? icon('check') : it.step ? icon('chevronRight', { size: 16 }) : it.toggle ? switchOf() : null));
    })),
  ]);
  return openSheet({ title, subtitle }, (close) => {
    const first = () => fill(body, rows(sections, close, show));
    // A step: Back (to the first view) and the step's name, its note, its rows.
    function show(it) {
      fill(body,
        h('button.chat-menu-back', { type: 'button', onclick: () => first() }, icon('back', { size: 16 }), h('span', 'Back')),
        h('h3.chat-help-h', it.step.label),
        it.step.note ? h('p.chat-menu-note', it.step.note) : null,
        rows(it.step.sections, close, show));
    }
    const at = opens && sections.flatMap((s) => (s ? s.items : [])).find((it) => it.step && it.value === opens);
    if (at) show(at);
    else first();
    return body;
  }).then((x) => (x === undefined ? null : x));
}
