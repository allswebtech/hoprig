// The running preview beside the chat on a wide screen (design B, section 5, lane 6): the site in a frame at Phone,
// Tablet or Full width, Reload, Open in a new tab, and the one address the sheet shows (read only). It is the diff pane's
// frame (diffpane.css: the same place, the same close; one of the two is open at a time). A site whose own headers refuse
// a frame, and a temporary address, show the design's words and Open in a new tab instead of an empty box. A site that
// stopped says so with the sheet's words. The pane stays open across a reload of the page while the preview runs (kept
// per chat in this browser); Stop and its close end it. On a phone nothing of this is drawn: Open goes to the preview's
// own tab, as the sheet does. A device preview (an emulator) shows the device's screen here instead (devicescreen.js).
import { icon } from '../icons.js';
import { api, at as atOf, fill, h, machine, prefs, toast } from '../lib.js';
import { FRAME_REFUSED, FRAME_TEMPORARY, IPHONE_SCREEN, OPEN_NEW_TAB, PANE_MIN_WIDTH, PANE_RELOAD, PANE_WIDTHS, failedMessage, fitFrame, isIphoneScreen, paneShows, reloadToast, reloadWords, screenName, stateWords, webBuildWords, widthOffered } from './previewwords.js';
import { createDeviceScreen } from './devicescreen.js';
import { failText } from './words.js';

/** The page is wide enough for the pane (on a phone the preview opens in its own tab). */
export const paneFits = () => typeof matchMedia === 'function' && matchMedia(`(min-width: ${PANE_MIN_WIDTH}px)`).matches;

const PAGE_POLL_MS = 3000; // while open, the pane asks how the preview stands: a site that died says so

/**
 * o: { id (the chat's id), put(text) (words into the message box, never sent), onToggle(open) }
 * → { el, show(s), sync(s), close(), isOpen(), listen(fn) (each state the pane reads itself: the bar button's dot), stop() }
 */
export function createPreviewPane(o) {
  const home = o.machine !== undefined ? o.machine : machine.current ?? null; // the chat's computer (lib.js at)
  const papi = (p, ...rest) => api(atOf(home, p), ...rest);
  const key = `chat.preview.${o.id}`;
  const q = `chat=${encodeURIComponent(o.id)}`;
  let open = false;
  let now = null;
  let width = null; // the chosen width's id
  let src = null; // the address in the frame now: it is loaded again only when it changes or on Reload
  let timer = null;
  let opener = null;
  let heard = () => {};

  const title = h('h2.dp-title', 'Preview');
  const openTab = h('a.btn.icon.ghost.pvp-tab', { target: '_blank', rel: 'noopener', title: OPEN_NEW_TAB, 'aria-label': OPEN_NEW_TAB }, icon('external', { size: 16 }));
  const reloadBtn = h('button.btn.icon.ghost.pvp-reload', { type: 'button', title: PANE_RELOAD, 'aria-label': 'Reload the preview', onclick: () => reload() }, icon('refresh', { size: 16 }));
  const widthBtns = PANE_WIDTHS.map((w) => h('button.dp-seg', { type: 'button', 'aria-pressed': 'false', title: w.width ? `${w.label} (${w.width} px)` : 'The whole pane', onclick: () => setWidth(w.id) }, w.label));
  const addr = h('code.pvp-addr', { 'aria-label': 'Address' });
  const stage = h('div.pvp-stage');
  const el = h('section.chat-pvpane.hidden', { 'aria-label': 'Preview pane', onkeydown: (e) => {
    // The pane's Esc is its own: the page's Esc would stop Claude's turn (keys.js).
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  } },
  h('div.dp-head', title, h('span.pvp-gap'), reloadBtn, openTab,
    h('button.btn.icon.ghost.dp-close', { type: 'button', title: 'Close', 'aria-label': 'Close the preview pane', onclick: () => close() }, icon('x', { size: 17 }))),
  h('div.pvp-bar', h('div.dp-segs', { role: 'group', 'aria-label': 'Width' }, widthBtns), addr),
  stage);

  const keep = () => prefs.set(key, open ? { width } : null);
  // His pick, when the pane has room for it now; else Full (his pick is kept for a wider pane).
  const chosen = () => {
    const w = PANE_WIDTHS.find((x) => x.id === width);
    return w && widthOffered(w, stage.getBoundingClientRect().width) ? w : PANE_WIDTHS[2];
  };
  /** Only the widths that fit the pane are buttons (Tablet in a pane narrower than a tablet changes nothing). */
  function offerWidths() {
    const room = stage.getBoundingClientRect().width;
    const on = chosen().id;
    for (const [i, b] of widthBtns.entries()) {
      b.hidden = !widthOffered(PANE_WIDTHS[i], room);
      b.setAttribute('aria-pressed', String(PANE_WIDTHS[i].id === on));
    }
  }

  // ---------- the frame, fitted to its width ----------
  let frame = null;
  let box = null;
  function fit() {
    offerWidths();
    if (!frame || !box) return;
    const r = stage.getBoundingClientRect();
    const f = fitFrame(chosen().width, r.width, r.height);
    box.style.width = `${f.box[0]}px`;
    box.style.height = `${f.box[1]}px`;
    frame.style.width = `${f.frame[0]}px`;
    frame.style.height = `${f.frame[1]}px`;
    frame.style.transform = f.scale < 1 ? `scale(${f.scale})` : '';
  }
  const watchSize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  watchSize?.observe(stage);
  function setWidth(id) {
    width = id;
    keep();
    fit();
  }
  // ---------- a device's screen ----------
  let screen = null; // { id, v }: the viewer of the device while the pane shows it
  function unscreen() {
    const v = screen && screen.v;
    screen = null;
    v?.close();
  }
  function showScreen(s) {
    const id = (s.screen && s.screen.id) || s.id;
    if (screen && screen.id === id) return;
    unscreen();
    src = null;
    frame = null;
    box = null;
    // The viewer's Reload is the app's hot reload on the emulator or the iPhone simulator (`r` of flutter run:
    // src/preview/emuapp.mjs); the iPhone's screen is pictures, with Home its one key.
    const iphone = isIphoneScreen({ id });
    const v = createDeviceScreen({ id, name: screenName(s), reload: () => reloadApp(iphone), ...(iphone ? IPHONE_SCREEN : {}) });
    screen = { id, v };
    fill(stage, v.el);
  }
  const reloadApp = (iphone = false) => run(async () => {
    const r = await papi(`/api/preview/${iphone ? 'iphone' : 'emulator'}/reload`, { chat: o.id, how: 'reload' });
    toast(reloadWords(r.app && r.app.reload) || 'Reloaded.', { kind: r.reloaded === 'done' ? 'info' : 'error' });
  });

  function load(to) {
    unscreen();
    src = to;
    // Its own origin (another loopback name or a preview host), sandboxed: it may run, keep its own cookies and open
    // tabs, never move the dashboard page away.
    frame = h('iframe.pvp-frame', { src: to, title: `Preview of ${now && now.project ? now.project : 'the site'}`, referrerpolicy: 'no-referrer', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads' });
    box = h('div.pvp-box', frame);
    fill(stage, box);
    fit();
  }

  // ---------- what it shows ----------
  const words = (...kids) => {
    unscreen();
    src = null;
    frame = null;
    box = null;
    fill(stage, h('div.pvp-words', ...kids));
  };
  const start = () => run(async () => {
    const s = await papi('/api/preview/start', { chat: o.id });
    heard(s);
    paint(s);
  });
  function paint(s) {
    now = s;
    const shows = paneShows(s);
    const on = !!s && s.state === 'running' && !!s.open;
    fill(title, s && s.project ? `Preview · ${s.project}` : 'Preview');
    fill(addr, s && s.state === 'running' && s.address ? s.address : '');
    addr.hidden = !(s && s.state === 'running' && s.address);
    if (on) openTab.setAttribute('href', s.open);
    else openTab.removeAttribute('href');
    openTab.hidden = !on;
    reloadBtn.disabled = shows !== 'frame';
    for (const b of widthBtns) b.disabled = shows !== 'frame';
    if (shows === 'screen') return showScreen(s);
    const tab = () => h('a.btn.primary', { href: s.open, target: '_blank', rel: 'noopener' }, icon('external', { size: 15 }), OPEN_NEW_TAB);
    if (shows === 'frame') {
      if (src !== s.open) load(s.open);
      return;
    }
    if (shows === 'refused') return words(h('p.pv-line', FRAME_REFUSED), h('div.pv-actions', tab()));
    if (shows === 'temporary') return words(h('p.pv-line', FRAME_TEMPORARY), h('div.pv-actions', tab()));
    const w = stateWords(s);
    const webFail = webBuildWords(s);
    if (shows === 'wait') {
      return words(h('p.pv-state', { dataset: { tone: w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), w.head), w.line ? h('p.pv-line', w.line) : null);
    }
    // It stopped or did not start: the sheet's words, its last lines, and its two ways on.
    const bad = s.state === 'failed' || !!webFail;
    words(
      h('p.pv-state', { dataset: { tone: bad ? 'bad' : w.tone } }, h('span.pv-dot', { 'aria-hidden': 'true' }), webFail ? 'It did not start' : w.head),
      webFail ? h('p.pv-line', webFail) : w.line ? h('p.pv-line', w.line) : null,
      bad && s.tail && s.tail.length ? h('pre.pv-tail', s.tail.slice(-12).join('\n')) : null,
      h('div.pv-actions',
        bad ? h('button.btn.primary', { type: 'button', onclick: () => o.put(failedMessage(s)) }, 'Ask the chat to fix it') : null,
        h(`button.btn.${bad ? 'secondary' : 'primary'}`, { type: 'button', onclick: start }, 'Start again')));
  }
  let pressed = 0; // the presses: a look that left before one is not drawn over its answer (a later look still is)
  async function run(fn) {
    pressed += 1;
    try {
      await fn();
    } catch (e) {
      toast(failText(e), { from: e, kind: 'error' });
    }
  }
  // A Flutter web look restarts the app (R in its terminal) once a page of it has connected; the runner answers when
  // the tool has, and the tool restarts the app in this frame itself. No page connected yet: the frame is loaded again
  // so that it connects, and the remembered press is sent then ("Restarted" comes with a later look: preview.js news). It ended on it: the pane waits for its new start and loads the frame at Ready (paint). A
  // website loads its address again.
  function reload() {
    if (!now || paneShows(now) !== 'frame') return;
    if (now.appKind === 'flutter') {
      return run(async () => {
        const s = await papi('/api/preview/reload', { chat: o.id });
        if (s.reloaded === 'waiting' && paneShows(s) === 'frame') load(s.open);
        toast(reloadToast(s), { kind: s.reloaded === 'failed' ? 'error' : 'info' });
        heard(s);
        paint(s);
      });
    }
    load(now.open);
  }
  /** The frame is loaded again (the sheet's Reload when no page of the Flutter app had connected, so that one does). */
  function reloadPage() {
    if (open && now && paneShows(now) === 'frame') load(now.open);
  }
  async function poll() {
    const at = pressed;
    try {
      const s = await papi(`/api/preview?${q}`);
      if (!open || at !== pressed) return;
      heard(s);
      paint(s);
    } catch {
      /* the next look tries again */
    }
  }

  function show(s) {
    if (!paneFits()) return false;
    if (!open) {
      const a = document.activeElement;
      opener = a && a !== document.body && !el.contains(a) ? a : null;
      open = true;
      el.classList.remove('hidden');
      if (!width) width = (prefs.get(key, null) || {}).width || (s && s.appKind === 'flutter' ? 'phone' : 'full');
      setWidth(width);
      o.onToggle?.(true);
      clearInterval(timer);
      timer = setInterval(poll, PAGE_POLL_MS);
    }
    paint(s);
    return true;
  }
  function close() {
    if (!open) return;
    open = false;
    clearInterval(timer);
    timer = null;
    keep();
    el.classList.add('hidden');
    unscreen();
    fill(stage);
    src = null;
    frame = null;
    box = null;
    o.onToggle?.(false);
    if (opener && opener.isConnected && (el.contains(document.activeElement) || document.activeElement === document.body)) opener.focus();
    opener = null;
  }
  return {
    el,
    show,
    // A state read by the bar button: the open pane follows it; a pane kept open before a reload of the page comes back
    // when its preview still runs.
    sync(s) {
      if (open) return paint(s);
      if (!s || !prefs.get(key, null)) return;
      if ((s.state === 'running' && s.open) || paneShows(s) === 'screen') show(s);
      else if (s.state !== 'starting') prefs.set(key, null); // it ended while the page was away: nothing to come back to
    },
    close,
    reloadPage,
    isOpen: () => open,
    listen(fn) {
      heard = fn;
    },
    stop() {
      clearInterval(timer);
      watchSize?.disconnect();
      unscreen(); // a device's viewer holds the one socket of that device: it ends with the page, not behind it
    },
  };
}
