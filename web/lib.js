// Shared helpers: DOM building (text only, never innerHTML with data), the one place that builds API and
// WebSocket URLs, per-device preferences, wording, sheets (dialogs) and toasts.
import { APP_NAME, REPO_URL } from './brand.js';
import { deskKeyOf, inTextField, keySet, modifierUp } from './desktop/keymap.js';
import { icon } from './icons.js';
import { keepTabIn } from './tabwrap.js';
import { chrome } from './sessionchrome.js';
import { wayOf } from './errorways.js';
import { DAYS, dateOf, fullTime, timeOf } from './timeform.js';

// ---------- DOM ----------

/** Children that render nothing: null, undefined, false, true and empty strings never become text. */
const isNothing = (c) => c === null || c === undefined || c === false || c === true || c === '';
const toNodes = (kids) => kids.flat(Infinity).filter((c) => !isNothing(c)).map((c) => (c instanceof Node ? c : document.createTextNode(String(c))));

/** h('div.card', {onclick}, child, 'text', ...) builds an element. */
export function h(spec, attrs, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs !== undefined && (attrs === null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  // A press (click, submit) whose handler returns a promise follows the press rule (press() below); `press`:
  // its words ({ busy, done }), or false for a control that stays quiet.
  const way = attrs && attrs.press;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false || k === 'press') continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), (k === 'onclick' || k === 'onsubmit') && way !== false && typeof v === 'function' ? press(el, v, way || {}) : v);
    else if (k === 'class') el.className = `${el.className} ${v}`.trim();
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v; // a textarea's text is a property, not an attribute
    else if (k === 'style') Object.assign(el.style, v); // CSSOM: allowed by the CSP, unlike style attributes
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...toNodes(children));
  return el;
}

/**
 * Replace the children of `el`. Use this (not replaceChildren) so a null child never shows up as "null".
 * A control marked `data-keep-focus` (an answer's button) that has the focus inside `el` gets it back on its new copy
 * with the same mark: the polling draws a card again whenever anything on it changes (a terminal attached, another
 * session's line), and a keyboard user who had reached Allow would otherwise be dropped to the page body.
 */
export function fill(el, ...children) {
  const kept = keptFocus(el);
  el.replaceChildren(...toNodes(children));
  if (kept) giveFocusBack(el, kept);
  return el;
}

function keptFocus(el) {
  const a = typeof document !== 'undefined' ? document.activeElement : null;
  if (!a || typeof a.getAttribute !== 'function' || typeof el.contains !== 'function') return null;
  const k = a.getAttribute('data-keep-focus');
  return k && el.contains(a) ? k : null;
}

function giveFocusBack(el, k) {
  if (typeof el.querySelectorAll !== 'function') return;
  const next = [...el.querySelectorAll('[data-keep-focus]')].find((x) => x.getAttribute('data-keep-focus') === k);
  if (next && !next.disabled) next.focus({ preventScroll: true });
}

/** Append children to `el`, skipping nothing-children. */
export function add(el, ...children) {
  el.append(...toNodes(children));
  return el;
}

/** A button with an icon and an optional text. */
export function btn(cls, { icon: name, label, title, onclick, type = 'button', disabled, ...rest } = {}) {
  return h(`button.btn${cls ? '.' + cls : ''}`, { type, title: title || (label ? null : name), 'aria-label': label ? null : title || name, onclick, disabled, ...rest },
    name ? icon(name, { size: 18 }) : null, label ? h('span', label) : null);
}

// ---------- a press that starts work: the one way every page shows it ----------

/** The line under a button whose work takes longer than about 8 seconds. */
export const STILL_WORKING = 'Still working: this can take a while.';
const PRESS_WORDS_MS = 1000; // a press's own busy words ("Saving…") once the wait is longer than a moment
const STILL_MS = 8000;
const DONE_MS = 3000;
const attrOf = (el, k) => (typeof el.getAttribute === 'function' ? el.getAttribute(k) : null);
const setAttr = (el, k, v) => (v === null ? typeof el.removeAttribute === 'function' && el.removeAttribute(k) : typeof el.setAttribute === 'function' && el.setAttribute(k, v));
const pressLineOf = (t) => {
  const n = t.previousSibling;
  return n && n.classList && n.classList.contains('press-line') ? n : null;
};
/**
 * One short line right before the button, as a Save bar's message stands: in a row that wraps it stays with its own
 * button, never beside the next one. `kind` ok, error, or '' while it works. Null where it has no place.
 */
function lineBeside(t, text, kind = '') {
  pressLineOf(t)?.remove();
  if (!text || typeof t.before !== 'function' || !t.parentNode) return null;
  const el = h(`span.press-line${kind ? `.${kind}` : ''}`, { role: kind === 'error' ? 'alert' : 'status' }, text);
  t.before(el);
  return el;
}
// A form sent by Enter has no submitter: its submit button is the one that shows the press (none found: the form).
const submitOf = (form) => {
  try {
    return typeof form.querySelector === 'function' ? form.querySelector('button[type=submit]') : null;
  } catch {
    return null; // a host that cannot look (a test's stand-in)
  }
};
// A server's refusal says itself what went wrong; a fault of the page is said plainly (its own words go to the console).
const failWords = (e) => (e && typeof e === 'object' && 'status' in e ? errorWords(e) || 'That did not work.' : 'That did not work. Try again, or reload the page.');

// The presses whose work may still ask the server, the latest last; the one running its handler now.
const presses = [];
let pressNow = null;
// A press owns a request when the request starts during its handler or while its work goes on, unless a sheet opened
// since stands between (the request is the sheet's: it shows its own progress) and the button is not in that sheet.
let sheetBuilding = 0; // a sheet's content is being built: what it asks the server is the sheet's own
const ownsNow = (p) => !sheetBuilding && (!sheetNow || sheetNow === p.sheet || (sheetEl && typeof sheetEl.contains === 'function' && sheetEl.contains(p.t)));
// After the handler's first part, only a write counts: the page's own reads (a poll, a reload) go on beside it.
// The press whose work goes on now, for an error toast its handler makes: its line beside the button says it instead.
function pressOfError() {
  const p = pressNow || [...presses].reverse().find((x) => x.asked());
  return p && !p.quiet() && p.t.isConnected && p.t.parentNode && typeof p.t.before === 'function' ? p : null;
}
function pressOfRequest(method) {
  if (pressNow) return ownsNow(pressNow) ? pressNow : null;
  if (method === 'GET') return null;
  for (let i = presses.length - 1; i >= 0; i--) if (ownsNow(presses[i])) return presses[i];
  return null;
}

/**
 * The press rule. `fn(e)` is a click or submit handler. While a request to the server that the press started runs,
 * the button shows that the press was taken (busy, with a spinner) and takes no second press; after a moment it says
 * its own words (`busy`: "Saving…"), after about 8 seconds that it still works. At the end: nothing extra (the page's
 * change says it), `done` ("Saved.") beside it for a moment, or, when the handler's promise fails, the failure in one
 * sentence beside it. A press that asks nothing of the server, one that waits for the person (a sheet, an edit in
 * place), a button that opens a menu (aria-haspopup) stay quiet. A form's submit marks its submit button. h() uses
 * this for every onclick and onsubmit; a listener added by hand wraps itself: el.addEventListener('click', press(el, fn)).
 */
// Buttons whose page shows its own steps beside them (the gateway page's placeBeside): the rule adds no line of its own.
const ownStepButtons = new WeakSet();
/** Marks `button`, during its press, as one whose page says its own steps and its end: busy and single, no line. */
export function ownSteps(button) {
  if (!button || typeof button !== 'object') return;
  ownStepButtons.add(button);
  pressLineOf(button)?.remove();
}

export function press(el, fn, { busy = '', done = '', lines = true } = {}) {
  let running = 0; // requests of this button's presses that run now
  return function pressed(e) {
    if (running) {
      e?.preventDefault?.();
      e?.stopImmediatePropagation?.();
      return undefined;
    }
    if (attrOf(el, 'aria-haspopup') !== null) return fn.call(this, e);
    const form = String(el.tagName || el.tag || '').toLowerCase() === 'form';
    const t = (e && e.submitter) || (form && submitOf(el)) || el;
    if (t.parentNode) pressLineOf(t)?.remove(); // the line of the last press goes when he tries again
    let words = '';
    let line = null;
    let timers = [];
    let asked = false;
    let settled = false;
    let failed = null;
    let told = false; // the handler said a failure itself (an error toast): it stands beside the button
    // `lines: false`, or a button marked by ownSteps(): the page says its own steps and its end. The button is busy and
    // single from its first request until the handler ends (its job, followed after that request), with no line.
    const quiet = () => lines === false || ownStepButtons.has(t);
    let handler = null;
    let held = false;
    const hadDisabled = attrOf(t, 'aria-disabled');
    const paint = () => {
      const on = running > 0;
      t.classList?.toggle('busy', on);
      setAttr(t, 'aria-busy', on ? 'true' : null);
      setAttr(t, 'aria-disabled', on ? 'true' : hadDisabled);
      if (on && words && !quiet()) {
        if (!line || line.textContent !== words) line = lineBeside(t, words);
      } else if (line) {
        line.remove();
        line = null;
      }
    };
    const finish = () => {
      const i = presses.indexOf(me);
      if (i >= 0) presses.splice(i, 1);
      if (!asked || told) return;
      if (quiet()) {
        // The page says how it ended; a fault of the page itself (not the server's answer) is still said.
        if (failed && !(failed.err && typeof failed.err === 'object' && 'status' in failed.err)) {
          if (typeof console !== 'undefined') console.error(failed.err);
          try {
            toast(failWords(failed.err), { kind: 'error', ms: 8000 });
          } catch { /* no page to show it on */ }
        }
        return;
      }
      if (!failed) {
        const l = done && t.isConnected !== false ? lineBeside(t, done, 'ok') : null;
        if (l) setTimeout(() => l.remove(), DONE_MS);
        return;
      }
      const err = failed.err;
      if (err && err.status === 401) return; // signed out: the page goes to the sign-in
      if (!(err && typeof err === 'object' && 'status' in err) && typeof console !== 'undefined') console.error(err);
      const said = failWords(err);
      if (t.isConnected && lineBeside(t, said, 'error')) return;
      try {
        toast(said, { kind: 'error', ms: 8000 }); // the button is gone (the page drew itself again): said all the same
      } catch { /* no page to show it on */ }
    };
    const me = {
      t,
      sheet: sheetNow,
      asked: () => asked,
      quiet,
      tell(text) {
        const l = lineBeside(t, text, 'error');
        if (l) {
          told = true;
          line = null; // the busy words went: the failure took their place
        }
        return l;
      },
      took(req) {
        asked = true;
        if (running++ === 0) {
          words = '';
          timers = [...(busy ? [setTimeout(() => ((words = busy), paint()), PRESS_WORDS_MS)] : []), setTimeout(() => ((words = STILL_WORKING), paint()), STILL_MS)];
        }
        paint();
        req.then(release, release);
        holdOn();
      },
    };
    function release() {
      if (--running === 0) {
        timers.forEach(clearTimeout);
        words = '';
      }
      paint();
      if (!running && settled) finish();
    }
    // A quiet press stays busy until its handler ends: what it follows after its request is the page's own.
    function holdOn() {
      if (held || !handler || !asked || !quiet()) return;
      held = true;
      running++;
      paint();
      handler.then(release, release);
    }
    let r;
    pressNow = me;
    try {
      r = fn.call(this, e);
    } finally {
      pressNow = null;
    }
    if (r && typeof r.then === 'function') {
      handler = r;
      holdOn();
      presses.push(me);
      r.then(() => {}, (x) => (failed = { err: x })).then(() => {
        settled = true;
        const i = presses.indexOf(me);
        if (i >= 0) presses.splice(i, 1);
        if (!running) finish();
      });
    } else {
      settled = true;
      if (!running) finish();
    }
    return r;
  };
}

// ---------- server URLs: every request goes through these two ----------

// The page shows several computers as one place. A screen of another computer has "#/m/<name>/..." in the
// address; while it is open, every API call goes to /m/<name>/api/... on this dashboard, which relays it there.
// A path starting with "~/" always means this dashboard itself (the list of computers, the sessions of all).

let MACHINE = typeof location !== 'undefined' ? ((location.pathname.match(/^\/m\/([a-z0-9][a-z0-9_-]{0,31})(?=\/)/) || [])[1] || null) : null;
/** The computer whose screen is open: null for this one. Set by the router. */
export const machine = {
  get current() {
    return MACHINE;
  },
  set(name) {
    MACHINE = name || null;
  },
};
/** API path `p` of computer `m` (null: this computer), whatever screen is open. */
export const at = (m, p) => (m ? `/m/${m}${p}` : `~${p}`);
/** API path of the computer a session (or account) belongs to; items from the shared poller carry `machine`. */
export const atOf = (item, p) => (item && 'machine' in item ? at(item.machine, p) : p);
export const url = (p) => (p.startsWith('~/') ? p.slice(1) : p.startsWith('/m/') || p === '/login' || !MACHINE ? p : `/m/${MACHINE}${p}`);
/** The WebSocket address of path `p` on computer `m` (null: this one), whatever screen is open (native desktop apps). */
export const wsAt = (m, p) => wsUrl(at(m, p));
export const wsUrl = (p) => `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${url(p)}`;
// ---------- bare mode: a page inside a window of the desktop ----------

// "/?bare=1#/…" is a page drawn as an app in a window of the desktop (web/desktop/): the frame has no navigation,
// no head tools and no floating buttons, the trail is not saved, the session poll is the desktop's, and Tia is the
// desktop's. The desktop is this same page one level up (framing is allowed for this origin only).
export const BARE = typeof location !== 'undefined' && new URLSearchParams(location.search).get('bare') === '1' && typeof window !== 'undefined' && window.parent !== window;
const bareQuery = BARE ? new URLSearchParams(location.search) : null;
const asHash = (v) => (typeof v === 'string' && /^#\/[^\s<>"']{0,500}$/.test(v) ? v : null);
/**
 * What a window says about itself in its address (web/desktop/apps.js frameSrc), null outside a window: `home` the
 * page its app starts at (the way back leads there; on it there is none, so a Terminal window never turns into
 * another page), `label` the app's name for that way back, `only` the computer whose sessions it shows ('~': this
 * one; the Sessions app of a computer's desktop).
 */
export const WINDOW = BARE
  ? {
    home: asHash(bareQuery.get('home')),
    label: (bareQuery.get('label') || '').replace(/[^\p{L}\p{N} ]/gu, '').slice(0, 40) || null,
    only: /^(~|[a-z0-9][a-z0-9_-]{0,31})$/.test(bareQuery.get('only') || '') ? bareQuery.get('only') : null,
  }
  : null;
/** Two in-page addresses that show the same place ("#/m/pc/" and "#/m/pc", "" and "#/"). */
export const samePlace = (a, b) => (a || '#/').replace(/\/+$/, '') === (b || '#/').replace(/\/+$/, '');
/** The desktop around a bare page, or null: only ever this same site's own page (a frame of another one is not). */
export function desktopParent() {
  if (!BARE) return null;
  try {
    return window.parent.location.origin === location.origin ? window.parent : null;
  } catch {
    return null;
  }
}
/** Tell the desktop something ({ type: 'hoprig:…' }); a page outside the desktop has nobody to tell. */
export function tellDesktop(msg) {
  const p = desktopParent();
  if (p) p.postMessage(msg, location.origin);
  return !!p;
}
/**
 * Ask the desktop to close the window this page is in: a session that ended on the window's own start page has no
 * page left to go back to (trail.js windowWay). False outside a window.
 */
export const closeWindow = () => tellDesktop({ type: 'hoprig:close' });
/** Open app `app` of the desktop at `hash` (on this page's computer, written without it): a window of the desktop
 * around this page, or the page itself outside the desktop. */
export function openApp(app, hash) {
  if (!tellDesktop({ type: 'hoprig:open', app, hash })) location.hash = link(hash);
}
/**
 * Go to page `hash` (written without the computer) in place. Inside the desktop, a window that shows that page
 * already comes forward instead (one window per session); else this window turns into it, as a page does.
 */
export function goTo(hash) {
  if (!tellDesktop({ type: 'hoprig:goto', hash: link(hash) })) location.hash = link(hash);
}
if (BARE) {
  // The desktop gives a window the keyboard (web/desktop/frames.js giveKeys): the page's own place for typing takes
  // it, as a press into it would (the terminal, the editor, a chat's message box). A page still being drawn is
  // waited for a moment.
  const takeKeys = () => {
    let n = 0;
    const take = () => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const el = document.querySelector('.xterm-helper-textarea, .monaco-editor textarea, textarea.chat-input, [autofocus]');
      if (el) el.focus();
      else if (++n < 30 && document.hasFocus()) setTimeout(take, 100);
    };
    take();
  };
  window.addEventListener('focus', takeKeys);
  window.addEventListener('message', (e) => {
    if (e.source === window.parent && e.origin === location.origin && e.data && e.data.type === 'hoprig:keys') takeKeys();
  });
  // The desktop's window keys work while the keyboard is inside a window too (web/desktop/wmkeys.js): taken before the
  // page sees them (a terminal would send them to its program), except the arrows in the code editor and a text box,
  // which keep them. The let-go of the keys ends a cycle through the windows.
  const keys = () => keySet(prefs.get('desktop.keys', 'alt-shift'));
  window.addEventListener('keydown', (e) => {
    // Escape while this window is being moved or resized on the desktop: the move is let go there (moves.js).
    if (e.key === 'Escape' && desktopParent()?.document.querySelector('.desk-busy')) {
      e.preventDefault();
      tellDesktop({ type: 'hoprig:escape' });
      return;
    }
    // F6, as between the panes of a desktop's app: the keyboard leaves the page for its window's title bar. Kept with
    // the keys off too, so a terminal or the editor (which keep Tab) is never a trap.
    if (e.key === 'F6' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && tellDesktop({ type: 'hoprig:leave' })) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const act = deskKeyOf(e, keys(), { inText: inTextField(document.activeElement) });
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    tellDesktop({ type: 'hoprig:key', act });
  }, true);
  window.addEventListener('keyup', (e) => {
    if (modifierUp(e, keys())) tellDesktop({ type: 'hoprig:keyup' });
  }, true);
}

/** An in-page link to a screen of computer `m` (default: the open one): "#/s/x" -> "#/m/laptop/s/x". */
export const link = (hash, m = MACHINE) => (m ? `#/m/${m}${hash.slice(1)}` : hash);

/** A part of the page's address, decoded; one with a broken percent sign (%E0%A4%A) stays as typed, so the page still draws. */
export function decodePart(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export class ApiError extends Error {
  // machine: the computer that answered (null: this one), so a way to a place opens it on that computer.
  constructor(message, status, data = {}, machine = null) {
    super(message);
    this.status = status;
    this.code = data.code || null; // e.g. offline, computer-not-allowed, not-installed (from another computer)
    this.data = data;
    this.machine = machine;
  }
}

/** The words of an error, of a result { error }, or a text as it is. */
export const errorWords = (e) => (isErrorLike(e) ? String(e.message || e.error || '') : e);
const isErrorLike = (e) => Boolean(e) && typeof e === 'object' && !Array.isArray(e) && !(typeof Node !== 'undefined' && e instanceof Node);

/** Where the way of an error's code leads (errorways.js), on the computer that answered; null without one. */
export function wayHref(err, w = wayOf(err)) {
  if (!w) return null;
  return w.perComputer ? link(w.href, err && err.machine !== undefined ? err.machine : MACHINE) : w.href;
}

/** The button to the place an error's code names, or null. It only opens the place: he changes it himself. */
export function wayLink(err) {
  const w = wayOf(err);
  return w ? h('a.btn.secondary.err-way', { href: wayHref(err, w) }, w.button || `Open ${w.label}`) : null;
}

/**
 * A server's error as the page shows it. The server writes sentences; some start small ("there is no AI brain…",
 * "give at least one folder"), and those plain first words get their capital. Anything else is shown as the server
 * wrote it: a name, an address, a path or a command ("nobody@testpc's host key", "http://…", "testpc did not answer",
 * "git could not…"), since a copied user or host name with a capital is another one.
 */
const PLAIN_START = new Set((
  'a accept accepting accounts act action acts add adding address after again also always amend an ' +
  'bringing pictures taking listing share stores track ' +
  'another anyway argument asked at automations bad before billed budgets busy bypass call cancelled cannot chats ' +
  'check checksum choose computers confirm confirmed conflict corrections could demo description did ' +
  'duplicate each effort empty enabled ended ending entries error evaluate event events every expect ' +
  'expired failed field figures files fingerprint fit folder for format frame from give groups has ' +
  'headers her history holds host hostkey hours identity insecure invalid is it item its kind kits label lead ' +
  'learned learning leaving level link list log looks machine mends method milestone mode model more ' +
  'moved moving name names neither network no not note nothing notify offline old on one only open options other others ' +
  'outside own owner pack part passphrase password paste path paths paused permission pick pin place places port ' +
  'priority project projects proposals provider pushing put query quick quiet reach redirect refused ' +
  'rejected reopening repo reports request restore resume revoke rules run runs sandbox save say schedules ' +
  'scope see seen send server session sessions set sign since size skill skills something stale start ' +
  'starting status stopped stopping taken takes task tasks tell that the there these this timeout to ' +
  'tokens too tools turning two type typed typing undo unknown unpack untrusted updates upload usage ' +
  'use used values variant version watch weekly what whether who with withdrawn work worktree write wrong your').split(' '));
const sentence = (s) => {
  const w = /^([a-z]+)(?=$|[\s,;!?]|[.:](?=\s|$))/.exec(s);
  return w && PLAIN_START.has(w[1]) ? s[0].toUpperCase() + s.slice(1) : s;
};

/**
 * JSON API call. A 401 means the sign-in has expired: go to the sign-in page, with the #part of the page that was
 * open, so that it opens again once signed in (web/login.js onwardTarget).
 */
export function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const req = request(path, body, method);
  pressOfRequest(method)?.took(req); // the button whose press asked shows it (press above)
  return req;
}

async function request(path, body, method) {
  let r;
  try {
    r = await fetch(url(path), {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the computer. Check the connection.', 0);
  }
  if (r.status === 401 && !path.startsWith('/api/settings/password')) {
    // Inside a window of the desktop the whole desktop goes to the login, not this one window.
    if (!tellDesktop({ type: 'hoprig:logged-out' })) location.href = url('/login') + (location.hash || '');
    throw new ApiError('Signed out', 401);
  }
  const data = await r.json().catch(() => ({}));
  const from = (/^\/m\/([a-z0-9][a-z0-9_-]{0,31})\//.exec(url(path)) || [])[1] || null;
  if (!r.ok) throw new ApiError(data.error ? sentence(String(data.error)) : `Request failed (${r.status})`, r.status, data, from);
  return data;
}

/**
 * A GET that names the answer the page holds (`held`, from the last call): the server answers 304 while its answer is
 * the same (an ETag of the content), and the page goes on with what it had, at a few hundred bytes instead of the whole
 * answer. Returns { data, held, same }; `data` is a fresh copy each time, as a new answer would be. Anything but a 200
 * or that 304 is asked again through api(), which says what it is (and goes to the sign-in page on a 401).
 */
export async function askChanged(path, last = null) {
  let r = null;
  try {
    r = await fetch(url(path), { headers: last ? { 'If-None-Match': last.tag } : {} });
  } catch {
    /* api() below says that the computer cannot be reached */
  }
  if (r && r.status === 304 && last) return { data: structuredClone(last.data), held: last, same: true };
  if (r && r.ok) {
    const data = await r.json().catch(() => ({}));
    const tag = (r.headers && r.headers.get && r.headers.get('ETag')) || null;
    return { data, held: tag ? { tag, data: structuredClone(data) } : null, same: false };
  }
  return { data: await api(path), held: null, same: false };
}

// ---------- computers ----------

/** A small "which computer" tag, shown on sessions, accounts and settings once there is more than one. */
export const machinePill = (label, { state = 'online' } = {}) =>
  h(`span.mpill${state !== 'online' ? '.off' : ''}`, icon('cpu', { size: 13 }), label);

/** What a computer's state means, in plain words. */
export const MACHINE_STATE = {
  online: 'Online',
  offline: 'Offline',
  unauthorised: 'Not allowed any more',
  'too-old': `Needs a ${APP_NAME} update`,
  connecting: 'Connecting…',
  hostkey: 'Its host key changed',
};

// Why a computer that is not online cannot take work, by its state (src/machines/hub.mjs): only "offline" did not
// answer; the others answered and say what to do there (the New session sheet, the Operator's Computers part).
export const NOT_ONLINE = {
  offline: 'Did not answer when asked',
  unauthorised: 'It no longer lets this dashboard in. Add it again here: Computers → Add a computer',
  'too-old': 'Its Hoprig is too old for this dashboard: update it there',
  hostkey: 'Its host key changed: check it under Computers',
  connecting: 'Still connecting',
};

/** A QR code (rows of '1'/'0' from the server) as an SVG drawn with DOM calls. */
export function qrSvg(rows, size = 220) {
  const NS = 'http://www.w3.org/2000/svg';
  const n = rows.length;
  const q = 4; // quiet zone
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + q * 2} ${n + q * 2}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#ffffff');
  const path = document.createElementNS(NS, 'path');
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '1') d += `M${x + q} ${y + q}h1v1h-1z`;
  });
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000000');
  svg.append(bg, path);
  return svg;
}

/**
 * Copy text; true when it worked. The clipboard API first; where the browser has none (plain http to an address that
 * is not this computer, as a phone on the network address) or refuses it, a hidden read-only field is selected and
 * copied with execCommand, which needs no secure context. False only when both fail.
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* no clipboard API here: the field below */
  }
  let field = null;
  const had = document.activeElement;
  try {
    field = document.createElement('textarea');
    field.value = String(text);
    field.readOnly = true; // no keyboard on a phone
    field.setAttribute('readonly', '');
    field.setAttribute('aria-hidden', 'true');
    Object.assign(field.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0', border: '0', padding: '0', fontSize: '16px' });
    document.body.append(field);
    field.focus();
    field.select();
    field.setSelectionRange(0, field.value.length); // iOS selects only this way
    return document.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    if (field) field.remove();
    if (had && typeof had.focus === 'function') had.focus();
  }
}

// ---------- per-device preferences ----------

export const prefs = {
  get(k, dflt) {
    try {
      const v = localStorage.getItem(`pref:${k}`);
      return v === null ? dflt : JSON.parse(v);
    } catch {
      return dflt;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`pref:${k}`, JSON.stringify(v));
    } catch {
      /* private mode: the setting lasts until the page closes */
    }
  },
};

/** Page colours: follow the system, or the choice made in Settings (per device). */
export function applyPageTheme() {
  const t = prefs.get('page.theme', 'system');
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}
// A choice made in another tab, or in the desktop around this window, applies here at once.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'pref:page.theme') applyPageTheme();
  });
}

// ---------- wording ----------

/**
 * When something happened, in the one set of words of the whole dashboard: "just now", "5 min ago", "11 h ago", then
 * "2 days ago" (Home's card says how long a session waited, in the unit of its End sheet). `dates` (a message of a
 * chat, as the desktop apps say it): the units written out ("1 minute ago", "11 hours ago"), from one day on
 * "yesterday" (the day before), then the date in the person's own format ("Dec 3"; with its year when not this year's).
 */
export function ago(ms, now = Date.now(), { dates = false } = {}) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  if (!dates) return `${span(s * 1000)} ago`;
  const n = (k, unit) => `${k} ${unit}${k === 1 ? '' : 's'} ago`;
  if (s < 3600) return n(Math.max(1, Math.round(s / 60)), 'minute');
  if (s < 86400) return n(Math.floor(s / 3600), 'hour');
  const d = new Date(ms);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

/**
 * The full date and time of the chat, in the person's own format and time zone: "Dec 4, 2026, 2:53 PM". The chat keeps
 * its design (the owner's word, 16 Dec 2026); every other page writes fullTime ("Fri 4 Dec 14:53").
 */
export const chatFullTime = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** The line between messages when the day changes: "Today", "Yesterday", "December 3" (with its year when not this year's). */
export function dayWords(ms, now = Date.now()) {
  const d = new Date(ms);
  const t = new Date(now);
  if (d.toDateString() === t.toDateString()) return 'Today';
  t.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

/**
 * A time that says when ("11 h ago") and shows the full date and time as its tip: with the pointer on it, with the
 * keyboard's focus, and on a press (a phone). A screen reader gets the full time (`said`: the word before it, "Sent").
 * In a row of its own it is a small button (only the tip opens); `inside` another control it is a plain <time> with
 * the tip as its title. It moves on by itself (liveTimes).
 */
export function timeTip(ms, { said = '', inside = false } = {}) {
  const full = chatFullTime(ms);
  const t = h('time', { datetime: new Date(ms).toISOString() }, ago(ms, Date.now(), { dates: true }));
  liveTimes();
  if (inside) return (t.className = 'when', t.dataset.when = String(ms), t.setAttribute('title', full), t);
  const el = h('button.when', {
    type: 'button', press: false, 'aria-label': said ? `${said} ${full}` : full, dataset: { when: String(ms), tip: full },
    onclick: () => openTip(el),
  }, t);
  return el;
}
/** A press on a time or a tip's words opens its tip, or closes it when it was open; one tip is open at a time. */
function openTip(el) {
  const on = !el.classList.contains('when-on');
  closeTips();
  if (on) el.classList.add('when-on');
}
/** Closes the tips a press opened; a press elsewhere on the page (`e.target` outside them) does it too. */
export function closeTips(e) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  for (const x of document.querySelectorAll('.when-on')) if (!e || !x.contains(e.target)) x.classList.remove('when-on');
}
/** A few quiet words with a tip of their own, as timeTip shows its tip ("took 2 min 14 s", tip: when it began and ended). */
export const tipWords = (words, tip, cls = '') => h(`button.when${cls}`, {
  type: 'button', press: false, 'aria-label': `${words}: ${tip}`, dataset: { tip },
  onclick: (e) => openTip(e.currentTarget),
}, words);

/** Every time on the page moves on by itself: one timer for the whole page, idle while the tab is hidden. */
let timesTimer = null;
export function liveTimes(every = 30_000) {
  if (timesTimer || typeof setInterval !== 'function' || typeof document === 'undefined') return;
  const tick = () => document.visibilityState !== 'hidden' && document.body && tickTimes(document.body);
  timesTimer = setInterval(tick, every);
  timesTimer?.unref?.();
  document.addEventListener?.('visibilitychange', tick);
  document.addEventListener?.('click', closeTips, true);
}
/** The times under `root` say their words again ("just now" becomes "1 min ago"); the day lines too. */
export function tickTimes(root, now = Date.now()) {
  for (const el of root.querySelectorAll('.when')) {
    if (!el.dataset.when) continue; // a tip of words of its own (tipWords)
    const t = el.querySelector('time') || el;
    fill(t, ago(Number(el.dataset.when), now, { dates: true }));
  }
  for (const el of root.querySelectorAll('.chat-day')) if (el.dataset.day) fill(el, dayWords(Number(el.dataset.day), now));
}

/** A length of time in the one unit rule of the page: "5 min", "7 h", "1 day", "2 days" (ago() and Home's End sheet). */
export function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return `${d} day${d === 1 ? '' : 's'}`;
}

/**
 * A time in the future: "in 2 h 10 min" soon, "23:30" later today, "Mon 17:00" within six days, "1 Jan 05:30" further
 * (a weekday alone would read as this week's), with its year only when it is about a year away. Always the 24-hour
 * clock, as schedules write their rule ("Weekdays at 18:00"), so one list never mixes "18:00" with "06:00 PM".
 */
export function until(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.round((ms - now) / 1000);
  if (s <= 60) return 'any moment';
  if (s < 3600) return `in ${Math.round(s / 60)} min`;
  const min = Math.round(s / 60); // whole minutes first: 1 h 59.7 min is "2 h 0 min", never "1 h 60 min"
  if (s < 12 * 3600) return `in ${Math.floor(min / 60)} h ${min % 60} min`;
  if (new Date(ms).toDateString() === new Date(now).toDateString()) return timeOf(ms);
  if (s < 6 * 86400) return `${DAYS[new Date(ms).getDay()]} ${timeOf(ms)}`;
  return `${dateOf(ms, s < 300 * 86400 ? ms : now, { weekday: false })} ${timeOf(ms)}`;
}

export function bytes(n) {
  if (!Number.isFinite(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}

// What waits for the owner, by what is asked (the card's ask.type): a question the coding tool puts to him and a plan
// to approve are no permission, so they do not read "OK".
const ASK_TEXT = { question: 'Needs your answer', plan: 'Needs your approval', mcp: 'Needs your answer' };

/** What a session is doing, in plain words, and how urgent it is (lower = needs you sooner). */
/**
 * A chat's own worktree (<project>/.claude/worktrees/<name>, branch worktree-<name>), from its folder: { project (the
 * project's folder), name, branch }, or null. Either separator.
 */
export function worktreeOf(cwd) {
  const m = /^(.*?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)(?:[\\/].*)?$/.exec(String(cwd || ''));
  return m ? { project: m[1], name: m[2], branch: `worktree-${m[2]}` } : null;
}

// A start that goes on for minutes runs nothing: the coding tool waits on its screen for an answer of its own (an API
// key, a folder to trust, its first theme) that no hook reports (TIAACTS-8). It needs the owner: Home, every count of
// Needs you and the session page read it the same (stateOf).
const LONG_START_MS = 2 * 60_000;
export const longStart = (s, now = Date.now()) => !!s && s.status === 'starting' && !s.startFailed && !s.startStopped && Number.isFinite(Number(s.statusAt)) && now - Number(s.statusAt) > LONG_START_MS;

export function stateOf(s) {
  // A provider that refused the sign-in is no limit: the words the chat says (web/chat/limit.js), still under Needs you.
  if (s.limit && s.limit.error === 'auth') return { key: 'limit', text: 'Sign-in refused', rank: 1 };
  if (s.limit || s.runLimit) return { key: 'limit', text: 'Limit reached', rank: 1 };
  // The coding tool ended at its start (src/startfail.mjs): its terminal is back at the shell, but this is no terminal.
  if (s.startFailed) return { key: 'failed', text: 'Did not start', rank: 0 };
  if (s.kind === 'shell') return { key: 'shell', text: 'Terminal', rank: 6 };
  // Answered a moment ago: the card stays where it was for a second, saying so (heldWord, below).
  // `done`: its pill takes the colour of what was answered (style.css .st-done), not the one of a question waiting.
  const word = heldWord(s);
  if (word) return { key: 'attention', text: word, rank: 0, ...(word === 'Allowed' ? { done: true } : {}) };
  switch (s.status) {
    // A notice is Claude Code's own question before it starts (src/askcard.mjs): nothing to allow, so not "OK".
    case 'attention': return { key: 'attention', text: (s.ask && ASK_TEXT[s.ask.type]) || (s.askCard && s.askCard.kind === 'notice' ? (s.askCard.notice && s.askCard.notice.type === 'trust' ? 'Trust this folder?' : 'Asks you first') : 'Needs your OK'), rank: 0 };
    // Waits for your message: its turn is over and nothing runs (also when it asks for more: it is the owner's turn). Ready: nothing of Claude yet (a new chat, a terminal not yet given a
    // prompt), so it has finished nothing.
    case 'waiting': return { key: 'waiting', text: s.endedInError ? 'Stopped with an error' : s.lastMessage ? 'Waits for your message' : 'Ready', rank: 2 };
    case 'starting': return longStart(s) ? { key: 'attention', text: 'Not started yet', rank: 0 } : { key: 'starting', text: 'Starting', rank: 3 };
    // `background`: the reply ended, but subagents or a workflow go on and Claude continues when they finish.
    case 'working': return { key: 'working', text: s.background ? 'Working in the background' : 'Working', rank: 4 };
    case 'ended': return { key: 'ended', text: 'Ended', rank: 5 };
    default: return { key: 'shell', text: s.status || 'Unknown', rank: 6 };
  }
}

/** What Home groups as "Needs you": a question waiting for an OK, or a limit. Every count of it uses this. */
export const needsYou = (s) => ['attention', 'limit', 'failed'].includes(stateOf(s).key);

/**
 * A session waiting for the owner, while a command it started still runs in the background (the run record's
 * bgCommands, hook.mjs): one plain line for the card. The state stays Finished — the owner
 * must still message it — and this line only says a command may carry on by itself. null when there is none.
 */
export const BG_COMMAND_LINE = 'A command it started still runs in the background. It may go on by itself when that ends.';
export const bgCommandNote = (s) => (s && Number(s.bgCommands) > 0 && stateOf(s).key === 'waiting' ? BG_COMMAND_LINE : null);

// A card held a second after his answer keeps the time it had, so it stays in its place (hold, below).
const sortTime = (s) => heldTime(s) ?? (s.statusAt || s.activity || 0);
export const needsYouFirst = (a, b) => stateOf(a).rank - stateOf(b).rank || sortTime(b) - sortTime(a);

/** The state chip: "● Working · 2 min ago". `text: false` (its group's heading says the state): "● 2 min ago". */
export function statusPill(s, { time = true, text = true } = {}) {
  const st = stateOf(s);
  const at = s.statusAt || s.activity;
  const when = time && at ? ago(at) : '';
  const cls = `span.pill.st-${st.key}${st.done ? '.st-done' : ''}`;
  // The time's tip: the full date and time, as under a message of a chat (timeTip).
  if (!text && when) return h(cls, { title: `${st.text} · ${fullTime(at)}` }, h('span.dot'), h('span.pill-time', { dataset: { at, bare: '1' } }, when));
  return h(cls, h('span.dot'), st.text, when ? h('span.pill-time', { dataset: { at }, title: fullTime(at) }, ` · ${when}`) : null);
}

/**
 * The status set: one word per state, the same on every page that shows one (Home's session cards, Providers' rows,
 * Computers' rows). The word has a dot in its colour (style.css `.st.st-<word>`); colour alone never says a state.
 * The detail goes on the line under the word. A session nobody wrote to yet is Ready: it has done nothing, so it is
 * not Done. "Sign in" is a provider's button, not a chip.
 */
export const STATUS = {
  session: ['Working', 'Needs you', 'At its limit', 'Stopped', 'Done', 'Ready'],
  computer: ['Online', 'Offline', 'Setting up'],
  provider: ['Ready', 'At its limit', 'Sign in'],
};
const STATUS_WORDS = new Set(Object.values(STATUS).flat());
/** The class of a word of the set: "Needs you" → "st-needs-you". */
export const statusClass = (word) => `st-${String(word).toLowerCase().replace(/[^a-z]+/g, '-')}`;
/** A word of the set with its dot: "● Online", with "· 2 min ago" when `at` is given. A word outside the set has no colour. */
export function statusMark(word, { at = null, title = null } = {}) {
  const when = at ? ago(at) : '';
  return h(`span.st${STATUS_WORDS.has(word) ? `.${statusClass(word)}` : ''}`, title ? { title } : {}, word,
    when ? h('span.pill-time', { dataset: { at }, title: fullTime(at) }, ` · ${when}`) : null);
}
// stateOf's key → the word of the set. The words stateOf gives stay the detail, when they say more than the word.
const SESSION_WORD = { attention: 'Needs you', limit: 'At its limit', failed: 'Stopped', starting: 'Working', working: 'Working', ended: 'Stopped' };
/**
 * A session's word of the set and its detail ({ word, detail }), or null for a terminal (a kind, not a state).
 * The words of the session page and the chat stay stateOf's.
 */
export function sessionStatus(s) {
  const st = stateOf(s);
  if (st.key === 'shell') return null;
  let word = SESSION_WORD[st.key] || 'Done';
  if (st.key === 'limit' && s.limit && s.limit.error === 'auth') word = 'Needs you'; // a sign-in to give, not a wait
  if (st.key === 'waiting') word = s.endedInError ? 'Stopped' : st.text === 'Ready' ? 'Ready' : 'Done';
  if (st.done) word = 'Done'; // answered a moment ago ("Allowed")
  const same = st.text === word || (word === 'Stopped' && st.text === 'Stopped with an error') || (word === 'At its limit' && st.text === 'Limit reached') || (word === 'Needs you' && st.text === 'Needs your OK');
  return { word, detail: same ? null : st.text };
}

export const KIND = { login: 'Plan', subscription: 'Plan', api: 'API', openai: 'OpenAI API', chatgpt: 'Codex sign-in', auto: 'Auto mode', unknown: 'Provider' };
/**
 * What a provider is, in words. The server's data decides, not a list in the page: a sign-in of a coding tool that
 * computer's Hoprig does not offer comes with `unusable` (src/profiles.mjs publicProfile) and is named without the
 * tool; the same kind from a computer that offers it (or an older one, which does not say) keeps its own name.
 */
export const kindLabel = (p) => (p.unusable && p.kind === 'chatgpt' ? 'Sign-in of another coding tool' : KIND[p.kind] || p.kind);

/** The coding tools by id, as the page names them. */
export const TOOL_NAMES = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
/** "Claude Code · OpenCode": the coding tools a provider serves (src/profiles.mjs servesTools), or '' when unknown. */
export const toolsText = (p) => (Array.isArray(p.tools) ? p.tools.map((t) => TOOL_NAMES[t] || t).join(' · ') : '');
/**
 * Providers a Claude Code session or chat may use: the ones that serve it. A computer too old to say (no `tools`)
 * has only Claude Code providers; Auto mode is Claude Code's.
 */
export const servesClaude = (p) => Boolean(p) && (p.virtual || !Array.isArray(p.tools) || p.tools.includes('claude'));

/**
 * What a session card is (the same rules as src/automation/cards.mjs): a coding session in a terminal has kind
 * "claude" whatever its coding tool, and `tool` names the tool (absent on older computers: Claude Code).
 */
export const isCodingCard = (s) => Boolean(s) && ['claude', 'codex', 'opencode'].includes(s.kind);
export const cardTool = (s) => (s && typeof s.tool === 'string' ? s.tool : s && (s.kind === 'claude' || s.kind === 'chat') ? 'claude' : s && isCodingCard(s) ? s.kind : null);
export const isClaudeCard = (s) => isCodingCard(s) && cardTool(s) === 'claude';
/** A provider that may take a session of coding tool `tool` (Auto mode only for Claude Code). */
export const servesTool = (p, tool) => (tool === 'claude' ? servesClaude(p) : Boolean(p) && !p.virtual && Array.isArray(p.tools) && p.tools.includes(tool));

/** The small chip with the coding tool's name, on a session or chat that is not Claude Code's. */
export function toolChip(s) {
  const t = cardTool(s);
  return (isCodingCard(s) || (s && s.kind === 'chat')) && t && t !== 'claude' ? h('span.badge.toolchip', TOOL_NAMES[t] || t) : null;
}
/** The same chip for a coding tool by its id (a conversation in a list, a chat's head); none for Claude Code. */
export const toolBadge = (t) => (t && t !== 'claude' ? h('span.badge.toolchip', TOOL_NAMES[t] || t) : null);
/** A session whose status is read from its screen's activity only (Working or Waiting; never "Needs your OK"). */
export const liveBasic = (s) => (s && s.liveStatus === 'basic'
  ? h('span.badge.soft', { title: 'Hoprig sees only whether the screen changes: Working or Waiting. A question or a limit shows in the terminal.' }, 'Live status: basic')
  : null);

/** How a session's account reads: "Auto · now on Work" for Auto sessions, else the account's name. */
export const profileText = (s) =>
  !s.profile ? '' : s.profile.name === 'auto' ? (s.autoOn ? `Auto · now on ${s.autoOn.label}` : 'Auto') : s.profile.label;
export const profileIcon = (p) => (p && p.name === 'auto' ? 'zap' : 'user');

/**
 * How soon a provider starts its answers, as the router measured it (src/routerstate.mjs speedVerdict), or null while
 * that is not known.
 */
export function speedWords(speed) {
  if (!speed) return null;
  if (speed.verdict === 'refusing') return 'Refusing now (too many requests)';
  const n = Math.max(1, Math.round(Number(speed.seconds) || 0));
  const secs = `${n} second${n === 1 ? '' : 's'}`;
  if (speed.verdict === 'slow') return `Slow now: about ${secs} to start an answer`;
  return speed.verdict === 'fast' ? `Answers in about ${secs}` : null;
}

// The one time and date form of the pages ("14:02", "Fri 18 Dec"): web/timeform.js, taken by every page from here.
export { DAYS, dateOf, dayMs, fullTime, timeAndDate, timeOf } from './timeform.js';

/** A clock time for a moment that is not soon: "14:30" today, "Thu 04:30" on another day. */
export function clockAt(ms) {
  const d = new Date(ms);
  const hm = timeOf(ms);
  return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString([], { weekday: 'short' })} ${hm}`;
}

/** Which window a limit is: the weekly one (at 100% or whose reset is the limit's end), the 5-hour one, or null. */
export function limitWindow(p) {
  const u = p && p.usage;
  const until = p && p.limited && p.limited.until;
  const near = (w) => w && Number.isFinite(w.resetsAt) && Number.isFinite(until) && Math.abs(w.resetsAt - until) < 120_000;
  if (!u) return null;
  if ((u.week && u.week.pct >= 100) || near(u.week)) return 'week';
  if ((u.fiveHour && u.fiveHour.pct >= 100) || near(u.fiveHour)) return 'fiveHour';
  return null;
}

/**
 * The models a limit of ONE model holds, in words ("Fable", "Fable and Opus"), or '' for a limit of the whole provider.
 * The server names them in the mark's `model` (src/autoswitch.mjs markModels: "fable" or "fable,opus").
 */
export function limitModels(l) {
  const names = (l && typeof l.model === 'string' ? l.model.split(',') : []).filter(Boolean).map((f) => f.charAt(0).toUpperCase() + f.slice(1));
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
}

/** "Fable at its limit", "Fable and Opus at their limits" (`verb`: "Fable is at its limit"): every line about such a limit. */
export const modelLimitWords = (models, verb = false) => {
  const two = models.includes(' and ');
  return `${models}${verb ? (two ? ' are' : ' is') : ''} at ${two ? 'their limits' : 'its limit'}`;
};

export function profileState(p) {
  if (p.virtual) return { key: 'free', text: 'Uses your providers in order; never stops at a limit' };
  // A provider with its own key that was signed out here: the key is gone, Sign in puts one back.
  if (p.signedOut) return { key: 'signin', text: 'Signed out' };
  // Claude answered that the key is no longer valid (the router marks that as a pause of ten minutes; it is no limit).
  if (p.signinRefused || (p.limited && p.limited.reason === 'auth')) {
    const at = p.signinRefused && p.signinRefused.at ? p.signinRefused.at : p.limited && p.limited.until ? p.limited.until - 10 * 60_000 : null;
    return { key: 'signin', text: at ? `Sign-in refused at ${clockAt(at)}` : 'Sign-in refused' };
  }
  // A sign-in provider whose sign-in is gone (or never finished): it cannot be used until someone signs in again.
  if (p.signedIn === false) return { key: 'signin', text: 'Not signed in' };
  // A hub's provider while that computer cannot be reached (src/hubprov): said in words, with the computer's name.
  if (p.hub && p.hubOffline) return { key: 'unusable', text: `${p.hubLabel || 'Your main computer'} is offline` };
  // A provider that serves no coding tool this computer's Hoprig offers (src/profiles.mjs): kept, never used.
  if (p.unusable) return { key: 'unusable', text: 'Not used by this version of Hoprig' };
  // Its PRERUN starts a gateway that was removed (src/server/accounts.mjs): its sessions end at the start.
  if (p.gatewayGone) return { key: 'unusable', text: `Its gateway ${p.gatewayGone.id} ${p.gatewayGone.notLoaded ? 'was not loaded' : 'was removed'}` };
  // The gateway Hoprig sets up cannot answer it (src/server/accounts.mjs gatewayNeeds): its copy was removed, or it holds
  // no account that is turned on. Its sessions would get no answer, so it is not counted as one that can work.
  if (p.gatewayNeeds) {
    const t = (p.viaGateway && p.viaGateway.title) || 'Its gateway';
    return { key: 'unusable', text: p.gatewayNeeds === 'install' ? `${t} is not installed` : `Needs an account in ${t}` };
  }
  // A Codex sign-in when Codex is not installed (or does not say whether it is signed in).
  if (p.kind === 'chatgpt' && p.signedIn == null) return { key: 'signin', text: 'Codex is not installed' };
  if (p.limited) {
    const l = p.limited;
    const when = l.until ? (l.exact === false ? `back about ${clockAt(l.until)}` : `back ${until(l.until)}`) : '';
    // A limit of one model ("Fable requires usage credits" too): the provider still works on the others, so it is not in
    // the group at a limit.
    const models = limitModels(l);
    if (models) return { key: p.inUse ? 'inuse' : 'free', text: `${modelLimitWords(models)}${when ? ` · ${when}` : ''} · other models free` };
    if (l.reason === 'billing_error') return { key: 'limit', text: l.until ? `Out of credit · try again ${clockAt(l.until)}` : 'Out of credit' };
    const win = limitWindow(p);
    const name = win === 'week' ? 'Weekly limit' : win === 'fiveHour' ? '5-hour limit' : 'At its limit';
    return { key: 'limit', text: when ? `${name} · ${when}` : name };
  }
  if (p.inUse) return { key: 'inuse', text: `In use · ${p.inUse} session${p.inUse > 1 ? 's' : ''}` };
  return { key: 'free', text: 'Available' };
}

export const insecure = () => location.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

// ---------- sheets (bottom sheets on phones, centered dialogs on wide screens) ----------

let sheetEl = null;
let sheetNow = null; // the open sheet: { resolve, result }
let sheetSkip = 0; // close events still to come from sheets that made way for the next one
// The page an address shows: the hash without its query ("#/providers?show=x" is the Providers page).
const pageOf = (hash) => String(hash || '#/').split('?')[0];
function sheetElement() {
  if (!sheetEl) {
    sheetEl = h('dialog.sheet', { 'aria-modal': 'true' });
    // Tap outside the panel closes it, and Escape does, but not a sheet that must be closed by its own button (`keep`).
    const kept = () => !!(sheetNow && sheetNow.keep);
    sheetEl.addEventListener('click', (e) => {
      if (e.target === sheetEl && !kept()) sheetEl.close();
    });
    sheetEl.addEventListener('cancel', (e) => {
      if (kept()) e.preventDefault();
    });
    sheetEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && kept()) e.preventDefault(); // a browser that no longer lets a second cancel be stopped
    });
    keepTabIn(sheetEl); // Tab stays in the sheet
    // A sheet belongs to the page it was opened on: an address that leaves that page (the browser's Back, a phone's
    // back gesture, a link) closes it with the page, as its Close button would. A kept sheet stays until its button.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('hashchange', () => {
        const s = sheetNow;
        if (s && !s.keep && sheetEl.open && pageOf(location.hash) !== s.page) sheetEl.close();
      });
    }
    // The browser reports a close a moment later. A sheet that made way for another one was answered already: its
    // report must not end the one that is open now.
    sheetEl.addEventListener('close', () => {
      placeToasts();
      if (sheetSkip > 0) return void sheetSkip--;
      const s = sheetNow;
      // A kept sheet the browser closed by itself (a phone's back gesture: Chrome lets a page stop that only once per
      // tap, or not at all) opens again: only its own buttons end it, and what it shows is not lost without a word.
      if (s && s.keep && !s.closing) {
        sheetEl.showModal();
        const again = sheetEl.querySelector('[autofocus]');
        if (again) again.focus();
        return;
      }
      sheetNow = null;
      if (s) s.resolve(s.result);
      // The focus goes back to what opened the sheet (else it lands on the page's body, far from where he was).
      if (s && s.opener && s.opener.isConnected && typeof s.opener.focus === 'function') s.opener.focus();
    });
    document.body.append(sheetEl);
  }
  return sheetEl;
}

// What a sheet's content asks the server while it is built is the sheet's: it shows its own progress (press above).
function built(build, close) {
  sheetBuilding++;
  try {
    return build(close);
  } finally {
    sheetBuilding--;
  }
}

/**
 * Open a sheet. `build(close)` returns its content. Resolves with the value passed to close(), or null. A sheet
 * opened while another is open takes its place: the earlier one resolves (null) at once. `wide`: room for two
 * columns on a desktop; `tall`: a form with several rows of choices (the whole height on a phone); `keep`: closed
 * only by its own buttons (no X, no Escape, no tap outside), for what is lost when it closes unread. When it closes,
 * the focus goes back to what had it when the first of a row of sheets opened.
 */
export function openSheet({ title, subtitle, wide = false, tall = false, keep = false }, build) {
  const d = sheetElement();
  // The sheet that is open, or was closed a moment ago and not reported yet, is answered now; its report is skipped.
  const before = sheetNow;
  const opener = before ? before.opener : document.activeElement;
  if (before) {
    sheetNow = null;
    sheetSkip++;
    if (d.open) d.close();
    before.resolve(before.result);
  } else if (d.open) d.close();
  return new Promise((resolve) => {
    const mine = { resolve, result: null, opener, keep, page: typeof location !== 'undefined' ? pageOf(location.hash) : null };
    const close = (value = null) => {
      if (sheetNow !== mine) return; // it made way already
      mine.result = value;
      mine.closing = true;
      d.close();
    };
    d.classList.toggle('wide', wide);
    d.classList.toggle('sheet-tall', tall);
    if (toastBox && toastBox.parentNode === d) document.body.append(toastBox); // not taken away with the old content
    fill(d,
      h('div.sheet-grip', { 'aria-hidden': 'true' }),
      h('header.sheet-head',
        h('div', h('h2.sheet-title', title), subtitle ? h('p.sheet-sub', subtitle) : null),
        keep ? null : btn('icon ghost', { icon: 'x', title: 'Close', onclick: () => close(null) })),
      h('div.sheet-body', built(build, close)),
    );
    sheetNow = mine;
    d.showModal();
    placeToasts();
    const focus = d.querySelector('[autofocus]');
    if (focus) focus.focus();
  });
}

/** Close the sheet that is open, if one is (it resolves as its Close button would). */
export function closeSheet() {
  if (sheetEl && sheetEl.open) sheetEl.close();
}

export function confirmSheet({ title, text, ok = 'OK', danger = false }) {
  return openSheet({ title }, (close) => [
    text ? h('p.sheet-text', text) : null,
    h('div.sheet-actions',
      // Cancel has the focus: Enter still says no, and the action is one Tab away (not behind the X).
      h('button.btn.secondary', { type: 'button', autofocus: true, onclick: () => close(false) }, 'Cancel'),
      h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'button', onclick: () => close(true) }, ok)),
  ]).then((v) => v === true);
}

/** A form with one field. `check(value)` returns an error message or ''. `danger`: the button that does it is red;
 * `label`: what the field is, for a screen reader (the title by default); `select`: [start, end] of the value chosen
 * when the sheet opens (a rename: the name without its extension). */
export function promptSheet({ title, text, value = '', ok = 'OK', placeholder = '', type = 'text', check = () => '', multiline = false, danger = false, label = null, select = null }) {
  return openSheet({ title }, (close) => {
    const named = { 'aria-label': label || title };
    const input = multiline
      ? h('textarea.field', { value, placeholder, autofocus: true, rows: 5, ...named })
      : h('input.field', { type, value, placeholder, autofocus: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...named });
    if (select) queueMicrotask(() => input.setSelectionRange(...select)); // after openSheet focuses it
    const err = h('p.form-error', { role: 'alert' });
    return h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const msg = check(input.value);
        if (msg) err.textContent = msg;
        else close(input.value);
      },
    },
    text ? h('p.sheet-text', text) : null,
    input, err,
    h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => close(null) }, 'Cancel'),
      h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'submit' }, ok)));
  });
}

/** A list of choices: [{ value, label, sub, icon, badge, disabled, current }]. */
/** `more`: { label, items } of rare choices, folded under the list (open when the current one is among them). */
export function chooseSheet({ title, subtitle, items, more = null }) {
  return openSheet({ title, subtitle }, (close) => {
    const row = (it) => h(`button.choice${it.current ? '.current' : ''}${it.danger ? '.danger' : ''}`, { type: 'button', disabled: it.disabled, onclick: () => close(it.value) },
      it.icon ? h('span.choice-icon', icon(it.icon)) : null,
      h('span.choice-main', h('span.choice-label', it.label, it.badge ? h('span.badge', it.badge) : null), it.sub ? h('span.choice-sub', it.sub) : null),
      it.current ? h('span.choice-end', icon('check')) : h('span.choice-end', icon('chevronRight')));
    const list = h('div.choice-list', items.map(row));
    if (!more || !more.items.length) return list;
    return [list, h('details.adv.choice-more', { open: more.items.some((it) => it.current) },
      h('summary', more.label), h('div.choice-list', more.items.map(row)))];
  });
}

// ---------- toasts ----------

let toastBox = null;
// An open sheet is a modal dialog: the browser makes everything outside it inert and draws it above the rest, so a
// toast on the body could not be pressed (Undo, Open). While a sheet is open the toasts are in it (still fixed to the
// screen's corner), and back on the body when it closes. A sheet still sliding in is a transformed box, which a fixed
// toast in it would be drawn inside of: they go in when it stands.
function placeToasts() {
  if (!toastBox) return;
  const sheet = sheetEl && sheetEl.open ? sheetEl : null;
  const moving = sheet && sheet.getAnimations ? sheet.getAnimations().find((a) => a.playState === 'running') : null;
  if (moving) return void moving.finished.then(placeToasts, placeToasts);
  const into = sheet || document.body;
  if (toastBox.parentNode !== into) into.append(toastBox);
}
// `text` may be the error itself (or `from` names it): its code's place (errorways.js) becomes the toast's button.
export function toast(text, { kind = 'info', ms = 3500, action = null, from = null } = {}) {
  if (!toastBox) toastBox = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
  placeToasts();
  const err = from || (isErrorLike(text) ? text : null);
  text = errorWords(text);
  // An error of a press that works now is said beside its button (press above), unless the toast has a button of its
  // own (Undo) or the error a place to open: that way is on the toast.
  const by = kind === 'error' && !action && !(err && wayOf(err)) ? pressOfError() : null;
  const beside = by ? by.tell(text) : null;
  if (beside) return beside;
  const way = !action && err ? wayOf(err) : null;
  if (way) {
    const to = wayHref(err, way);
    action = { label: way.button || `Open ${way.label}`, run: () => (location.hash = to) };
    ms = Math.max(ms, 8000);
  }
  // `action` { label, run, title }: one button on the toast (Undo); pressing it runs it and the toast goes.
  // `busy`: work that goes on (a restart); a spinner, never the tick of a success.
  const t = h(`div.toast.${kind}`, kind === 'busy' ? h('span.spinner.small', { 'aria-hidden': 'true' }) : icon(kind === 'error' ? 'alert' : 'check', { size: 18 }), h('span', text),
    action ? h('button.btn.ghost.small.toast-action', { type: 'button', ...(action.title ? { title: action.title, 'aria-label': action.title } : {}), onclick: () => {
      t.remove();
      action.run();
    } }, action.label) : null);
  // A tap on the toast itself (not its button) closes it.
  t.addEventListener('click', (e) => {
    if (!(e.target && e.target.closest && e.target.closest('.toast-action'))) t.remove();
  });
  toastBox.append(t);
  let timer = setTimeout(() => t.remove(), ms);
  if (action) {
    // A toast with a button stays while the pointer or the keyboard is on it, and a moment after.
    const hold = () => clearTimeout(timer);
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => t.remove(), 3000);
    };
    t.addEventListener('pointerenter', hold);
    t.addEventListener('focusin', hold);
    t.addEventListener('pointerleave', later);
    t.addEventListener('focusout', later);
  }
  return t;
}

// ---------- switching profiles (used by Home and the session view) ----------

/** Confirm, then continue session `s` under profile `p`. Resolves true when it was moved. */
export async function switchProfile(s, p) {
  const ok = await confirmSheet({
    title: `Continue on ${p.label}?`,
    text:
      `${TOOL_NAMES[cardTool(s)] || 'Claude'} in "${s.name}" stops and the same conversation continues on ${p.label}. ` +
      'The conversation is saved as it goes, so at most the reply being written right now is lost.',
    ok: 'Switch',
  });
  if (!ok) return false;
  try {
    await api(atOf(s, `/api/sessions/${encodeURIComponent(s.name)}/switch`), { profile: p.name });
    toast(`Continuing on ${p.label}`);
    return true;
  } catch (e) {
    toast(e.message, { kind: 'error' });
    return false;
  }
}

// Paid per use: the server says so (`paid`, src/profiles.mjs isPayPerUse). A computer too old to say it: an API
// provider counts as paid, the safe side.
export const isPaid = (p) => p.paid === true || (p.paid === undefined && p.kind === 'api');

/**
 * The order Auto mode starts with when the owner turns it on: Claude sign-ins, then keys on a plan (`billing`: plan),
 * then gateways and the rest; pay-per-use keys only with "also use pay-per-use providers" on, and then last. Returns
 * the names.
 */
export function startOrder(accounts, payPerUse = false) {
  const rank = (a) => (SUBSCRIPTION_KINDS.has(a.kind) ? 0 : isPaid(a) ? 3 : a.billing === 'plan' ? 1 : 2);
  return accounts.filter((a) => servesClaude(a) && (payPerUse || !isPaid(a))).map((a, i) => [rank(a), i, a.name]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]);
}

/**
 * Where sessions can go on, best first: the one chooser of the limit card's main button (limitBox) and of Home's
 * near-limit line (home.js accountsLine), so one screen never names two ways on. Providers that are signed in, real
 * (not Auto mode), not at a limit and serve Claude Code, in the order Auto mode uses (`autoPlace`); outside that
 * order, subscriptions before gateways, as Auto's own order starts. Not one almost used up (`nearLimit`): it would
 * stop the session again soon. `skip` leaves more out (the session's own one). `family`: the model family of the work that
 * stopped, where its own provider's mark says it ("fable"): a provider at the limit of another model only is a way on
 * for it. Without one, a provider at the limit of any model is no way on: the work may be on that very model.
 */
export function waysOn(profiles, skip = () => false, family = '') {
  const place = (p) => (Number.isInteger(p.autoPlace) ? p.autoPlace : 1000 + (SUBSCRIPTION_KINDS.has(p.kind) ? 0 : 1));
  const free = (p) => !p.limited || (!!family && !!limitModels(p.limited) && !p.limited.model.split(',').includes(family));
  return profiles.filter((p) => !skip(p) && p.signedIn !== false && !p.virtual && free(p) && !nearLimit(p) && servesClaude(p)).sort((a, b) => place(a) - place(b));
}
/** From this share of a limit a provider is "almost used up": Home's line warns, and it is no way on. */
export const NEAR = 90;
/** The limit a provider is nearest, when it is at NEAR or more: ['5-hour' | 'weekly', { pct }], else undefined. */
export function nearLimit(p) {
  const u = (p && p.usage) || {};
  return [['5-hour', u.fiveHour], ['weekly', u.week]].filter(([, x]) => x && Number.isFinite(x.pct) && x.pct >= NEAR).sort((x, y) => y[1].pct - x[1].pct)[0];
}
/** The words every paid way carries, whatever its label says ("API (pay as you go)" too). */
export const costWords = (p) => (isPaid(p) ? ' · costs money per use' : '');

/**
 * More actions for the "limit reached" box, added by the part that owns them (claudeaccount.js: sign in with another
 * Claude account). Each is fn(session, profiles, after) → buttons or null; a button of class "primary" leads.
 */
export const limitActions = [];

// The sessions whose "Other ways" he opened: the card is drawn anew with each look, and stays open.
const limitOpen = new Set();
/**
 * The limit text with its reset said as the 24-hour clock and the time left ("resets 18:00 (in 2 h 10 min)") where the
 * card knows the reset time: the provider's own usage figures. null where it does not: the tool's words stay.
 */
export function limitResetText(s, profiles, now = Date.now()) {
  const text = (s.limit && s.limit.text) || '';
  const said = s.limit && s.limit.resets;
  if (!said || !text.includes(said)) return null;
  const win = /week/i.test(text) ? 'week' : /5-hour|five.hour/i.test(text) ? 'fiveHour' : null;
  const p = win && s.profile && (profiles || []).find((x) => x.name === s.profile.name);
  const w = p && p.usage && p.usage[win];
  const at = w && (typeof w.resetsAt === 'number' ? w.resetsAt : Date.parse(w.resetsAt));
  if (!Number.isFinite(at) || at <= now) return null;
  const d = new Date(at);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const left = until(at, now);
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `;
  const words = `resets ${day}${clock}${left.startsWith('in ') || left === 'any moment' ? ` (${left.replace(/ /g, '\u00a0')})` : ''}`;
  return text.replace(new RegExp(`resets (?:at )?${said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), words);
}
/**
 * The red "limit reached" box with one button per other profile. The main button is the first free provider in
 * the order Auto mode uses (`autoPlace`), never a paid one, and stands alone; the others are under "Other ways".
 * Auto mode's button says where it would go next.
 */
export function limitBox(s, profiles, after) {
  if (!s.limit && !s.runLimit) return null;
  const text = (s.limit && s.limit.text) || (s.runLimit && s.runLimit.error) || '';
  // Not one that is not signed in: the session would stop there at once.
  const others = profiles.filter((p) => (!s.profile || p.name !== s.profile.name) && p.signedIn !== false && servesClaude(p));
  // A session stopped at its own provider's limit of one model (its row's mark names one family) is work on that model.
  const own = s.profile ? profiles.find((p) => p.name === s.profile.name) : null;
  const family = own && own.limited && typeof own.limited.model === 'string' && !own.limited.model.includes(',') ? own.limited.model : '';
  const free = waysOn(others, undefined, family);
  const main = free.find((p) => !isPaid(p)) || null;
  // Auto runs as the first free subscription of its order, else the router uses the first free provider of it.
  const inAuto = free.filter((p) => Number.isInteger(p.autoPlace));
  const autoNext = inAuto.find((p) => SUBSCRIPTION_KINDS.has(p.kind)) || inAuto[0] || null;
  // Every paid way says so in the same words. Auto mode in plain words: what it does each time, and where it goes next.
  const cost = costWords;
  const words = (p) => (p.virtual
    ? (autoNext ? `Go on with the next provider that has room each time (next: ${autoNext.label}${cost(autoNext)})` : 'Go on with the next provider that has room each time')
    : `Continue on ${p.label}${cost(p)}`);
  // The main one first, then Auto, then the rest; paid ones last.
  const rank = (p) => (p === main ? 0 : p.virtual ? 1 : isPaid(p) ? 3 : 2);
  const shown = others.map((p, i) => [rank(p), i, p]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]);
  const extra = toNodes(limitActions.map((fn) => fn(s, profiles, after)));
  const leads = extra.filter((b) => /(^|\s)primary(\s|$)/.test(b.className || ''));
  const moves = s.canSwitch
    ? shown.map((p) =>
      h(`button.btn.small.${p === main && !leads.length ? 'primary' : 'secondary'}`, {
        type: 'button',
        onclick: async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (await switchProfile(s, p)) after?.();
        },
      }, icon('swap', { size: 16 }), h('span', words(p))))
    : [];
  // One way in front (what leads, else the first free account), the others under "Other ways", so he is not asked to
  // tell three buttons apart. With nothing in front, nothing is folded away.
  const front = [...leads, ...(main && s.canSwitch ? [moves[shown.indexOf(main)]] : [])];
  const rest = [...moves, ...extra.filter((b) => !leads.includes(b))].filter((b) => !front.includes(b));
  const fold = front.length && rest.length
    ? h('details.limit-more', {
      open: limitOpen.has(askKey(s)),
      ontoggle: (e) => (e.currentTarget.open ? limitOpen.add(askKey(s)) : limitOpen.delete(askKey(s))),
    },
    // On a card: open the fold, not the session behind it.
    h('summary.limit-more-summary', { onclick: (e) => e.stopPropagation() }, 'Other ways', icon('chevronDown', { size: 16 })),
    h('div.limit-actions', rest))
    : null;
  return h('div.limitbox', { role: 'alert', ...chrome() },
    h('div.limit-head', icon('alert'), h('strong', 'Limit reached'), s.limit && s.limit.resets && !text.includes(s.limit.resets) ? h('span', ` · resets ${s.limit.resets}`) : null),
    text ? h('p.limit-text', limitResetText(s, profiles) || text) : null,
    s.autoMove ? h('p.limit-text', `Moving to ${s.autoMove} automatically…`) : null,
    fold ? [h('div.limit-actions', front), fold] : moves.length || extra.length ? h('div.limit-actions', leads, moves, extra.filter((b) => !leads.includes(b))) : null,
  );
}

// ---------- a question waiting for your OK (the session page's banner, Home's card, Workspace's row) ----------

// The question the owner answered a moment ago, per session. The page learns what the coding tool did with the
// answer only with its next look at the sessions; until then the card still says "needs your OK", and a second press
// would answer whatever came next. So the answers are not offered again until the card says something else: the tool
// went on, or asked again (another `askAt`). The server types an answer only into a permission question, so the
// question is answered; should the card say nothing new for ten seconds all the same, the answers return.
const ANSWERED_MS = 10_000;
const answered = new Map(); // `${computer}|${session}` → { ask, until }
const askKey = (s) => `${s.machine ?? ''}|${s.name}`;
const askOf = (s) => s.askAt || s.statusAt || 0;
// After his answer the card stays one second in its place as "Allowed" (or "Not allowed"), whatever the next look says,
// so the card under it does not slide up under his finger; then the page looks again and it moves.
const HOLD_MS = 1000;
const holding = new Map(); // `${computer}|${session}` → { word, until, at }
function heldWord(s, now = Date.now()) {
  const x = s && s.name ? holding.get(askKey(s)) : null;
  if (x && now < x.until) return x.word;
  if (x) holding.delete(askKey(s));
  return null;
}
function heldTime(s) {
  return heldWord(s) ? holding.get(askKey(s)).at : null;
}
function hold(s, word, after) {
  holding.set(askKey(s), { word, until: Date.now() + HOLD_MS, at: s.statusAt || s.activity || 0 });
  setTimeout(() => after?.(), HOLD_MS + 50);
}
const whoOf = (s) => s.display || s.name;
// The held card's line: what he pressed, as plain text (a green check for Allowed), never drawn like a button.
const doneLine = (word, attrs = {}) => h(`p.ok-how.ok-done${word === 'Allowed' ? '.ok-allowed' : ''}`, { role: 'status', ...attrs }, icon(word === 'Allowed' ? 'check' : 'x', { size: 16 }), h('span', word));

/** The owner answered this session's question a moment ago and its card has not changed since. */
export function answeredNow(s, now = Date.now()) {
  if (heldWord(s, now)) return true;
  const a = answered.get(askKey(s));
  if (a && a.ask === askOf(s) && now < a.until) return true;
  answered.delete(askKey(s));
  return false;
}

/**
 * The answers to Claude Code's permission question: Allow (Enter takes its first answer, "Yes"), the "Yes, and don't
 * ask again …" answer when the question on screen has one (s.always, read by the server from the screen; picked by
 * its number), and Do not allow (Esc). `after` runs once an answer was sent, and again a moment later (the coding
 * tool has gone on by then). Null unless the session needs an OK.
 * A question Claude puts to the owner and a plan to approve (s.ask.type, from the hook) are no permission: there is
 * nothing to allow, and Enter would pick an answer nobody read. They are answered in the terminal, so a card leads
 * there; the session page says so itself (`here`).
 * A chat (s.ask, from src/chat/feature.mjs) gets the same: Allow, Allow in this chat, Do not allow; a question or a
 * plan to approve is answered in the chat itself, so its card leads there.
 */
// After an answer the buttons are replaced, so the focused one is gone. Like handsOffBar, a short window moves focus
// to the "answer was sent" line on the next render, so a keyboard or screen-reader user is told there, not dropped to
// the page body.
let answerFocusUntil = 0;

/**
 * A permission note as the chat's card says it (web/chat/words.js): the hook writes "Claude needs your permission to
 * use Bash: <command>" (src/hook.mjs), the card reads "Claude wants to run: <command>". The command stays exact; any
 * other note is shown as it is.
 */
export function askNote(note) {
  const m = /^(\S+) needs your permission(?: to use (\S+?)(?::\s*([\s\S]*))?)?$/.exec(String(note || ''));
  if (!m) return String(note || '');
  const [, who, tool, what] = m;
  if (!tool) return `${who} wants your OK`;
  if (tool === 'Bash') return what ? `${who} wants to run: ${what}` : `${who} wants to run a command`;
  return `${who} wants to use ${tool}${what ? `: ${what}` : ''}`;
}

// A word longer than this may break inside itself; shorter ones stay whole, so a package name is never cut at its hyphen.
const WHOLE_WORD = 32;
/** A command as nodes: the mono font, a break only at a space (one word wider than a card breaks where it must). */
export function commandNodes(cmd) {
  const out = [];
  String(cmd).split(/( +)/).forEach((w) => out.push(w.length && w.length <= WHOLE_WORD && !/^ +$/.test(w) ? h('span.cmd-word', w) : w));
  return h('code.card-cmd', out);
}
/** askNote for a card: the command of "Claude wants to run: <command>" in its own mono part, the words as askNote says. */
export function askNoteNodes(note) {
  const said = askNote(note);
  const m = /^(\S+ wants to run: )([\s\S]+)$/.exec(said);
  return m && /^\S+ needs your permission to use Bash:/.test(String(note || '')) ? [m[1], commandNodes(m[2])] : said;
}

export function permissionActions(s, after, { here = false } = {}) {
  if (stateOf(s).key !== 'attention') return null;
  // A long start: its card says to open it (sessionitem.js); its own page says where it is answered.
  if (longStart(s) && !here) return null;
  if (s.kind === 'chat') return chatAnswers(s, after);
  // The answer keys are Claude Code's: in Codex and OpenCode the owner answers in the terminal.
  if (!isClaudeCard(s)) return null;
  // A live region, so a screen reader is told; focusable, so the keyboard lands here and not on the page body. Each
  // render within the window after an answer reclaims focus to this line if it fell to the body (the polling re-renders
  // replace the old line), but never steals it from somewhere the owner moved it. `word`: the held card's "Allowed".
  const sent = ({ focus = false, word = null } = {}) => {
    const line = word ? doneLine(word, { tabindex: '-1' }) : h('p.ok-how', { role: 'status', tabindex: '-1' }, 'Your answer was sent.');
    if (focus && answerFocusUntil > Date.now()) {
      setTimeout(() => {
        try {
          if (line.isConnected !== false && (document.activeElement === document.body || !document.activeElement)) line.focus();
        } catch { /* not focusable in this host */ }
      }, 0);
    }
    return line;
  };
  const held = heldWord(s);
  if (held) return h('div.ok-actions', sent({ focus: true, word: held }));
  const type = s.ask && s.ask.type;
  if (type === 'question' || type === 'plan') {
    if (here) return h('p.ok-how', type === 'plan' ? 'Read the plan in the terminal below and choose there.' : 'Answer in the terminal below: the arrow keys choose, Enter takes the answer.');
    return h('div.ok-actions', h('a.btn.small.primary', { href: link(`#/s/${encodeURIComponent(s.name)}`, s.machine ?? machine.current), onclick: (e) => e.stopPropagation() },
      icon('terminal', { size: 16 }), h('span', type === 'plan' ? 'Read the plan' : 'Answer')));
  }
  if (answeredNow(s)) return sent({ focus: true });
  // The server types an answer only into the dialog that shows this card's command or file, and only while one asker
  // waits (server.mjs): with more, or with nothing to find on the screen, the owner answers in the terminal.
  const what = s.ask && typeof s.ask.what === 'string' ? s.ask.what : '';
  if (!what || (s.ask && s.ask.waiting > 1)) {
    const why = s.ask && s.ask.waiting > 1 ? 'More than one question waits: answer them in the terminal' : 'Answer in the terminal';
    if (here) return h('p.ok-how', `${why} below.`);
    // A notice (Claude Code's own question before it starts, its words are the card's note): the page cannot answer
    // it, so the card says where it is answered and how to get there.
    const said = s.askCard && s.askCard.kind === 'notice' ? 'Claude Code asks this in its own window: press Answer to open it.' : `${why}.`;
    return h('div.ok-actions', h('p.ok-how', said), h('a.btn.small.primary', { href: link(`#/s/${encodeURIComponent(s.name)}`, s.machine ?? machine.current), onclick: (e) => e.stopPropagation() },
      icon('terminal', { size: 16 }), h('span', 'Answer')));
  }
  const box = h('div.ok-actions');
  const buttons = [];
  const answer = (body, said, word = 'Allowed') => async (e) => {
    e.preventDefault();
    e.stopPropagation(); // on a card: answer, do not open the session
    for (const b of buttons) b.disabled = true;
    try {
      // `owner`: the owner's own answer; `question`: typed only while a permission question is on the screen, `about`:
      // one that shows this command or file (server.mjs).
      await api(atOf(s, `/api/sessions/${encodeURIComponent(s.name)}/key`), { ...body, owner: true, question: true, about: what });
      answered.set(askKey(s), { ask: askOf(s), until: Date.now() + ANSWERED_MS });
      answerFocusUntil = Date.now() + 5000; // each render within the window reclaims focus if it fell to the body
      hold(s, word, after);
      fill(box, sent({ word }));
      // On the session page the message box is the stable landing spot (it survives the re-renders); on a card there
      // is none, so the live-region line takes focus and reclaims it across the re-renders.
      try {
        const msg = here && typeof document !== 'undefined' ? document.querySelector('textarea.msg') : null;
        if (msg) msg.focus();
        else box.querySelector?.('.ok-how')?.focus?.();
      } catch { /* not focusable in this host: the live region still tells a screen reader */ }
      toast(said);
      // Now, soon (the tool has gone on, or asked again) and once the wait is over (it did neither: the answers return).
      after?.();
      // (The look at the end of the hold is hold's own.)
      for (const ms of [1800, 4000, ANSWERED_MS + 100]) setTimeout(() => after?.(), ms);
    } catch (err) {
      for (const b of buttons) b.disabled = false;
      toast(err.message, { kind: 'error' });
      after?.(); // the question on the screen is not the one this card showed: look again
    }
  };
  const a = s.always && /^[1-9]$/.test(s.always.key) ? s.always : null;
  // Claude's own words without "Yes, (and)": "Always allow access to … from this project", "Allow reading from …",
  // "Allow, and don't ask again for …".
  // "Don't ask again for npm install commands" reads as the chat says it: "this kind of command" (its exact words stay
  // in the button's tooltip).
  const always = a ? (/^(?:always\s+)?allow\b/i.test(a.label) ? a.label : /^don'?t ask again for\b.*\bcommands?$/i.test(a.label) ? "Allow, and don't ask again for this kind of command" : `Allow, and ${a.label.charAt(0).toLowerCase()}${a.label.slice(1)}`) : '';
  // What "this kind" is, under the buttons: a rule that lasts says what it covers where a phone shows it too (a phone
  // shows no tooltip). "npm install" from "Don't ask again for npm install commands".
  const kind = a && always === "Allow, and don't ask again for this kind of command" ? (/^don'?t ask again for\s+(.*?)\s*\bcommands?$/i.exec(a.label) || [])[1] || '' : '';
  // What Allow and Do not allow act on, for a screen reader at the button: a held act's title and part, else the
  // command or file the card shows.
  const about = s.held && typeof s.held.what === 'string' && s.held.what ? `${s.held.title || 'an act that is yours'}: ${s.held.what}` : what;
  // The same mark on the same answer of the same question, drawn again (fill keeps the focus on it); a new question
  // gets new marks, so the focus never lands on an answer to something the owner has not read.
  const keep = (answerName) => `${askKey(s)}|${askOf(s)}|${answerName}`;
  buttons.push(
    // Allow is the number of "Yes": it takes that answer wherever the arrow is (Enter would take the one it is on).
    h('button.btn.small.primary', { type: 'button', 'data-keep-focus': keep('allow'), 'aria-label': about ? `Allow — ${about}` : null, onclick: answer({ key: '1' }, `Allowed. ${whoOf(s)} goes on.`) }, icon('check', { size: 16 }), h('span', 'Allow')),
    ...(a ? [h('button.btn.small.secondary', { type: 'button', 'data-keep-focus': keep('always'), title: a.text, onclick: answer({ key: a.key, expect: a.text }, `Allowed. ${whoOf(s)} goes on, and Claude will not ask again for this.`) },
      icon('checkAll', { size: 16 }), h('span', always))] : []),
    h('button.btn.small.secondary', { type: 'button', 'data-keep-focus': keep('no'), 'aria-label': about ? `Do not allow — ${about}` : null, onclick: answer({ key: 'Escape' }, `Not allowed. ${whoOf(s)} was told no.`, 'Not allowed') }, icon('x', { size: 16 }), h('span', 'Do not allow')));
  return fill(box, buttons, kind ? h('p.ok-scope', `This kind of command: ${kind}`) : null);
}

function chatAnswers(s, after) {
  const held = heldWord(s);
  if (held) return h('div.ok-actions', doneLine(held));
  const ask = s.ask;
  if (!ask || !s.chatId) return null;
  if (ask.type !== 'permission') {
    return h('div.ok-actions', h('a.btn.small.primary', { href: link(`#/chat/${s.chatId}`, s.machine ?? machine.current) }, icon('text', { size: 16 }),
      h('span', ask.type === 'plan' ? 'Read the plan' : 'Answer')));
  }
  const answer = (body, said, word = 'Allowed') => async (e) => {
    e.preventDefault();
    e.stopPropagation(); // on a card: answer, do not open the chat
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api(atOf(s, `/api/chats/${s.chatId}/answer`), { request: ask.request, ...body });
      hold(s, word, after);
      toast(said);
      after?.();
    } catch (err) {
      toast(err.message, { kind: 'error' });
    } finally {
      b.disabled = false;
    }
  };
  return h('div.ok-actions',
    h('button.btn.small.primary', { type: 'button', onclick: answer({ allow: true }, `Allowed. ${whoOf(s)} goes on.`) }, icon('check', { size: 16 }), h('span', 'Allow')),
    // The chat card's words (web/chat/asks.js), so one OK reads the same on Home and in the chat.
    ask.canAlways ? h('button.btn.small.secondary', { type: 'button', title: ask.always === 'edits' ? 'Claude changes files without asking for the rest of this session' : ask.alwaysText || 'The same kind of request is allowed for the rest of this session', onclick: answer({ allow: true, always: true }, `Allowed for this session. ${whoOf(s)} goes on.`) },
      icon('checkAll', { size: 16 }), h('span', ask.always === 'edits' ? 'Allow all edits in this session' : 'Allow in this session')) : null,
    h('button.btn.small.secondary', { type: 'button', onclick: answer({ allow: false }, `Not allowed. ${whoOf(s)} was told no.`, 'Not allowed') }, icon('x', { size: 16 }), h('span', 'Do not allow')));
}

// ---------- Auto mode: several subscriptions in the order ----------

const SUBSCRIPTION_KINDS = new Set(['subscription', 'login']);

/** True when the Auto order holds more than one subscription (an API account changes nothing). */
export const manySubscriptions = (accounts) => accounts.filter((a) => a && SUBSCRIPTION_KINDS.has(a.kind)).length > 1;

/** The calm note under the Auto order when it holds more than one subscription; null otherwise. */
export function subscriptionsNote(accounts, readme = REPO_URL) {
  if (!manySubscriptions(accounts)) return null;
  return h('p.banner.muted.subs-note', icon('info', { size: 18 }), h('span',
    'Going from one Claude plan to another restarts Claude as the next one. Whether continuing past a limit on a second Claude plan of yours is acceptable is yours to judge against Anthropic\'s terms — the surest order is one Claude plan, then an API provider. ',
    h('a', { href: `${readme}#is-this-allowed`, target: '_blank', rel: 'noopener' }, 'Is this allowed?')));
}

/** A path under the home folder of the computer as "~/…", the way the rest of the page writes it. */
export function tildePath(p, home = (typeof window !== 'undefined' && window.__home) || '') {
  const s = String(p || '');
  return home && (s === home || s.startsWith(`${home}/`)) ? `~${s.slice(home.length)}` : s;
}
