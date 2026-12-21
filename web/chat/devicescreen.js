// The device's screen inside Hoprig (design B, ADDENDUM 2, part 3; lane 20): the video of a running device preview
// decoded by the browser's own WebCodecs decoder onto a canvas at the device's proportions, presses, long presses and
// swipes from pointer events (touch and mouse) in the device's pixels, a small bar (Back, Home, Recents, the keyboard,
// Reload, a picture), the device's state words while it starts and its failed line. A browser with no decoder gets the
// design's line and a picture each second instead (presses still work). A hidden page pauses the stream; a cut socket
// connects again by itself. One viewer per device: another screen that opens it is told, with Take over. It measures
// what the owner asked for: the delay from a press to the changed picture, and the frames a second; a stream that falls
// behind is dropped for a fresh one (the newest picture, not a queue).
// The socket and its framing: src/preview/screenfeature.mjs and screenwire.mjs. Used by the Preview sheet (full screen
// on a phone) and by the pane beside the chat (previewpane.js).
import { icon } from '../icons.js';
import { fill, h, wsUrl } from '../lib.js';
import { SCREEN_WORDS, screenMeasureWords, screenStateWords, screenStopped } from '../../src/preview/words.mjs';
import { GRID, MEASURE_MS, PRESSES_KEPT, QUEUE_MAX, SHOT_MS, againIn, changed, codecOf, deviceKey, fitBox, gesture, median, readBinary, startingFor, textPieces, toDevice } from './screencore.js';

const CLOSE = { busy: 4001, taken: 4002, off: 4404 };
/** The browser can decode the video itself (WebCodecs). */
export const hasDecoder = () => typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';

/**
 * o: { id (the preview's id), name (the device's name), full (a phone: the whole screen, with a way back), onClose(),
 *      reload() (the app's Reload: the sheet's hot restart; none: a fresh stream), pictures (the device sends pictures
 *      only: the iPhone simulator), keys (the device's keys of Back, Home and Recents; default all three) }
 * → { el, close(), stats() ({ pressMs, fps, decoder: 'video' | 'pictures' }) }
 */
export function createDeviceScreen(o) {
  const video = !o.pictures && hasDecoder();
  let mode = video ? 'video' : 'pictures';
  const keys = new Set(o.keys || ['back', 'home', 'recents']);
  let ws = null;
  let ended = false; // closed by its owner: nothing connects again
  let tries = 0;
  let againTimer = null;
  let tick = null;
  let shotTimer = null;
  let device = null; // { width, height } in the device's pixels
  let picture = null; // { width, height } of the picture shown now
  let status = null; // the last { state, since, error }
  let decoder = null;
  let waitKey = true;
  let stamp = 0;
  let latest = null; // the newest decoded frame not drawn yet (older ones are closed: the newest picture, not a queue)
  let drawing = false;
  let frames = 0;
  let fps = null;
  let fpsAt = Date.now();
  const delays = [];
  let pending = null; // a press waiting for its changed picture: { at, before }
  let wantShot = false; // the picture press: the next PNG is downloaded
  let shotUrl = null;

  // ---------- what it is made of ----------
  const stateEl = h('p.pv-state.dscr-state', { role: 'status' });
  const lineEl = h('p.pv-line.dscr-line');
  const actionsEl = h('div.pv-actions.dscr-actions');
  const measureEl = h('p.pv-note.dscr-measure');
  const canvas = h('canvas.dscr-canvas', { tabindex: '0', 'aria-label': `Screen of ${o.name || 'the device'}` });
  const img = h('img.dscr-img', { alt: `Screen of ${o.name || 'the device'}`, tabindex: '0' });
  const stage = h('div.dscr-stage');
  const typing = h('input.dscr-type', { type: 'text', 'aria-label': 'Type on the device', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterkeyhint: 'enter' });
  // The name: its short true part ("Android emulator"), then the rest (" · 1080 × 2400"), which the CSS leaves out
  // where there is no room (E10); the whole name is its title.
  const nameEl = () => {
    const [short, ...rest] = String(o.name || 'Device').split(' · ');
    return h('span.dscr-name', { title: o.name || 'Device' }, h('span.dscr-name-short', short), rest.length ? h('span.dscr-name-more', ` · ${rest.join(' · ')}`) : null);
  };
  const press = (label, name, fn) => h('button.btn.icon.ghost', { type: 'button', title: label, 'aria-label': label, onclick: fn }, icon(name, { size: 17 }));
  const bar = h('div.dscr-bar',
    o.full ? press('Back to the chat', 'back', () => close()) : null,
    nameEl(),
    h('span.dscr-gap'),
    keys.has('back') ? press('Back', 'undo', () => key('back')) : null,
    keys.has('home') ? press('Home', 'home', () => key('home')) : null,
    keys.has('recents') ? press('Recents', 'grid', () => key('recents')) : null,
    press('Keyboard', 'text', () => typing.focus()),
    press('Reload', 'refresh', () => (o.reload ? o.reload() : send({ t: 'again' }))),
    press('Picture', 'download', () => {
      wantShot = true;
      send({ t: 'shot' });
    }));
  const el = h(`section.dscr${o.full ? '.dscr-full' : ''}`, { 'aria-label': 'Device screen' }, bar, stage, stateEl, lineEl, actionsEl, measureEl, typing);

  // ---------- words ----------
  function say(head, tone, line, ...actions) {
    fill(stateEl, head ? [h('span.pv-dot', { 'aria-hidden': 'true' }), head] : null);
    stateEl.dataset.tone = tone || '';
    stateEl.hidden = !head;
    fill(lineEl, line || '');
    lineEl.hidden = !line;
    fill(actionsEl, actions);
    actionsEl.hidden = !actions.length;
  }
  function sayState() {
    if (!status) return say(SCREEN_WORDS.waiting, 'busy', '');
    if (status.state === 'ready') {
      const note = o.pictures ? SCREEN_WORDS.iphone : mode === 'pictures' ? `${SCREEN_WORDS.noDecoder} ${SCREEN_WORDS.pictures}` : '';
      return picture ? say(null, '', note) : say(SCREEN_WORDS.waiting, 'busy', note);
    }
    const w = screenStateWords(status, startingFor(status.since, Date.now()));
    say(w.head, w.tone, w.line);
  }
  const sayMeasure = () => fill(measureEl, screenMeasureWords({ pressMs: median(delays), fps }));
  const takeOver = () => h('button.btn.primary', { type: 'button', onclick: () => connect(true) }, SCREEN_WORDS.takeOver);

  // ---------- the socket ----------
  function send(m) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  }
  function connect(take = false) {
    clearTimeout(againTimer);
    if (ended) return;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    const q = new URLSearchParams();
    if (take) q.set('take', '1');
    if (mode === 'pictures') q.set('video', '0');
    const s = new WebSocket(wsUrl(`/api/preview/${encodeURIComponent(o.id)}/screen${q.toString() ? `?${q}` : ''}`));
    s.binaryType = 'arraybuffer';
    ws = s;
    s.onopen = () => {
      tries = 0;
      if (typeof document !== 'undefined' && document.hidden) send({ t: 'pause' });
    };
    s.onmessage = (e) => (typeof e.data === 'string' ? onText(e.data) : onBinary(e.data));
    s.onclose = (e) => {
      if (ws !== s || ended) return;
      ws = null;
      resetDecoder();
      if (e.code === CLOSE.busy || e.code === CLOSE.taken) return say(SCREEN_WORDS.another, 'idle', '', takeOver());
      if (e.code === CLOSE.off) {
        status = { state: 'off' };
        return sayState();
      }
      // Cut (a phone that lost the network, a restart of Hoprig): it connects again by itself, saying so.
      say(screenStopped(SCREEN_WORDS.cut), 'busy', SCREEN_WORDS.again, h('button.btn.secondary', { type: 'button', onclick: () => connect() }, SCREEN_WORDS.reconnect));
      againTimer = setTimeout(() => connect(), againIn(tries++));
    };
  }
  function onText(text) {
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (m.t === 'state') {
      status = { state: m.state, since: m.since, error: m.error };
      if (m.width && m.height) device = { width: m.width, height: m.height };
      sayState();
    } else if (m.t === 'start') {
      device = { width: m.width, height: m.height };
      resetDecoder();
      sayState();
    } else if (m.t === 'end') {
      resetDecoder();
      say(screenStopped(m.why), 'busy', SCREEN_WORDS.again);
    }
  }
  function onBinary(data) {
    const m = readBinary(data);
    if (!m) return;
    if (m.kind === 'shot') return shot(m.bytes);
    if (mode === 'video') decode(m);
  }

  // ---------- the video ----------
  function resetDecoder() {
    waitKey = true;
    if (decoder && decoder.state !== 'closed') decoder.close();
    decoder = null;
    if (latest) latest.close();
    latest = null;
  }
  function toPictures() {
    // This browser has a decoder but not for this stream: the picture way, said once.
    resetDecoder();
    mode = 'pictures';
    connect();
    pictures();
  }
  function decode(m) {
    if (waitKey && !m.key) return;
    if (!decoder) {
      const codec = codecOf(m.bytes);
      if (!codec) return;
      try {
        decoder = new VideoDecoder({ output: show, error: () => (picture ? again() : toPictures()) });
        decoder.configure({ codec, optimizeForLatency: true });
      } catch {
        return toPictures();
      }
    }
    // Falling behind (a slow computer): a queue would show the past, so the stream starts fresh at the screen of now.
    if (decoder.decodeQueueSize > QUEUE_MAX) return again();
    waitKey = false;
    stamp += 33_333;
    try {
      decoder.decode(new EncodedVideoChunk({ type: m.key ? 'key' : 'delta', timestamp: stamp, data: m.bytes }));
    } catch {
      again();
    }
  }
  function again() {
    resetDecoder();
    send({ t: 'again' });
  }
  function show(frame) {
    if (latest) latest.close();
    latest = frame;
    if (drawing) return;
    drawing = true;
    const paint = () => {
      drawing = false;
      const f = latest;
      latest = null;
      if (!f) return;
      const w = f.displayWidth;
      const hgt = f.displayHeight;
      if (canvas.width !== w || canvas.height !== hgt) Object.assign(canvas, { width: w, height: hgt });
      const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
      if (ctx) ctx.drawImage(f, 0, 0);
      f.close();
      shown({ width: w, height: hgt }, canvas);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(paint);
    else paint();
  }

  // ---------- the picture way, and the picture press ----------
  function shot(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    if (wantShot) {
      wantShot = false;
      const a = h('a', { href: url, download: `${o.name || 'device'}-screen.png` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      if (mode === 'video') return;
    }
    if (mode !== 'pictures') return URL.revokeObjectURL(url);
    img.onload = () => {
      img.hidden = false;
      if (shotUrl && shotUrl !== url) URL.revokeObjectURL(shotUrl);
      shotUrl = url;
      shown({ width: img.naturalWidth, height: img.naturalHeight }, img);
    };
    img.src = url;
  }
  function pictures() {
    // The picture's place, hidden until the first one is there (never a broken-picture box).
    img.hidden = !picture;
    fill(stage, img);
    clearInterval(shotTimer);
    shotTimer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) send({ t: 'shot' });
    }, SHOT_MS);
  }

  // A picture was drawn: its size, the element in the stage at the device's proportions, the measures.
  function shown(size, node) {
    const first = !picture;
    picture = size;
    if (node.parentNode !== stage) fill(stage, node);
    fit();
    if (first) sayState();
    frames += 1;
    const now = Date.now();
    if (now - fpsAt >= 1000) {
      fps = mode === 'video' ? (frames * 1000) / (now - fpsAt) : null;
      frames = 0;
      fpsAt = now;
      sayMeasure();
    }
    if (pending) {
      if (now - pending.at > MEASURE_MS) pending = null;
      else if (changed(pending.before, small(node))) {
        delays.push(now - pending.at);
        if (delays.length > PRESSES_KEPT) delays.shift();
        pending = null;
        sayMeasure();
      }
    }
  }
  // A small copy of what is shown (GRID), for "the picture changed"; smoothed, so each pixel is the mean of its part.
  const tiny = h('canvas', { width: GRID.width, height: GRID.height });
  function small(node) {
    try {
      const c = tiny.getContext('2d', { willReadFrequently: true });
      if (!c) return null;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(node, 0, 0, GRID.width, GRID.height);
      return c.getImageData(0, 0, GRID.width, GRID.height).data;
    } catch {
      return null;
    }
  }
  function fit() {
    const node = mode === 'video' ? canvas : img;
    if (!picture || typeof stage.getBoundingClientRect !== 'function') return;
    const r = stage.getBoundingClientRect();
    const b = fitBox(r, picture.width, picture.height);
    node.style.width = `${Math.floor(b.width)}px`;
    node.style.height = `${Math.floor(b.height)}px`;
  }
  const watchSize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  watchSize?.observe(stage);

  // ---------- presses ----------
  function sent(m) {
    send(m);
    const node = mode === 'video' ? canvas : img;
    pending = picture ? { at: Date.now(), before: small(node) } : null;
  }
  function key(name) {
    sent({ t: 'key', key: name });
  }
  let down = null;
  const at = (e, node) => {
    const r = node.getBoundingClientRect();
    return { page: { x: e.clientX, y: e.clientY }, dev: toDevice(e.clientX, e.clientY, { left: r.left, top: r.top, width: r.width, height: r.height }, picture, device), at: e.timeStamp || Date.now() };
  };
  for (const node of [canvas, img]) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const p = at(e, node);
      if (!p.dev) return;
      down = p;
      if (typeof node.setPointerCapture === 'function' && e.pointerId !== undefined) node.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    node.addEventListener('pointerup', (e) => {
      if (!down) return;
      const p = at(e, node);
      const start = down;
      down = null;
      // Let go outside the picture: a press where it began (a tap, or a long press), never a swipe off the screen.
      sent(gesture(start, p.dev ? p : { ...start, at: p.at }));
    });
    node.addEventListener('pointercancel', () => (down = null));
    node.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press is the device's, not the browser's menu
    node.addEventListener('keydown', (e) => {
      const k = deviceKey(e.key);
      if (k) key(k);
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) sent({ t: 'text', text: e.key });
      else return;
      e.preventDefault();
    });
  }
  // The phone's own keyboard types into a hidden field: its text goes as text (Hindi and other keyboards too).
  typing.addEventListener('input', () => {
    for (const t of textPieces(typing.value)) sent({ t: 'text', text: t });
    typing.value = '';
  });
  typing.addEventListener('keydown', (e) => {
    const k = deviceKey(e.key);
    if (!k || (k === 'delete' && typing.value)) return;
    key(k);
    e.preventDefault();
  });

  // ---------- paused while hidden ----------
  const visibility = () => {
    if (document.hidden) send({ t: 'pause' });
    else send({ t: 'play' });
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', visibility);
  // The whole screen of a phone is over the page: another page of Hoprig (the address changed) or Esc ends it.
  const away = () => close();
  if (o.full && typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('hashchange', away);
  if (o.full) el.addEventListener('keydown', (e) => e.key === 'Escape' && (e.preventDefault(), close()));

  function close() {
    if (ended) return;
    ended = true;
    clearTimeout(againTimer);
    clearInterval(tick);
    clearInterval(shotTimer);
    watchSize?.disconnect();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', visibility);
    if (o.full && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('hashchange', away);
    resetDecoder();
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    el.remove();
    o.onClose?.();
  }

  say(SCREEN_WORDS.waiting, 'busy', '');
  if (mode === 'pictures') pictures();
  connect();
  // The seconds of a device that starts are counted on the page.
  tick = setInterval(() => status && status.state === 'starting' && sayState(), 1000);
  return { el, close, stats: () => ({ pressMs: median(delays), fps, decoder: mode }) };
}
