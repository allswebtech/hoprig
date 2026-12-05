// The running preview beside the chat on a wide screen (web/chat/previewpane.js, design B lane 6), without a browser:
// the frame at Phone, Tablet and Full width, Reload, Open in a new tab and the address; the design's words instead of
// an empty box for a site that refuses a frame and for a temporary address; a preview that stopped says so; the pane
// comes back after a reload of the page while the preview runs, and Stop closes it; on a phone nothing is drawn. The
// sheet opens it when the site becomes ready, and Show beside the chat opens it again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
let wide = true;
globalThis.matchMedia = (q) => ({ matches: q.includes('min-width') ? wide : false });

const W = await import('../../web/chat/previewwords.js');
const { createPreviewPane, paneFits } = await import('../../web/chat/previewpane.js');
const { createPreview } = await import('../../web/chat/preview.js');
const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

const SITE = { project: 'shop', state: 'running', port: 5100, appKind: 'next', kind: 'computer', address: 'http://127.0.0.1:5100/', open: 'http://127.0.0.1:5100/', frame: 'allowed', tail: [], kinds: [], checking: 0, check: null };
const DOMAIN = { ...SITE, kind: 'domain', address: 'https://shop-pc-preview.example.com/', open: '/preview/go/ab12' };

function serve(state = SITE) {
  const calls = [];
  const s = { state };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    let data = {};
    if (u.startsWith('/api/preview/devices')) data = { mobile: false };
    else if (u === '/api/preview/start') data = s.state = { ...SITE, state: 'starting', open: null, address: null };
    else if (u === '/api/preview/stop') data = s.state = { ...SITE, state: 'stopped', open: null, address: null };
    else if (u === '/api/preview/reload') data = s.state;
    else if (u.startsWith('/api/preview?')) data = s.state;
    return { ok: true, status: 200, json: async () => data };
  };
  return { calls, s };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const say = (n) => texts(n).join(' | ');
const btn = (root, label) => byClass(root, 'btn').concat(byClass(root, 'dp-seg')).find((b) => texts(b).join('') === label || b.attrs['aria-label'] === label);
const frameOf = (p) => p.el.querySelector('iframe');
const pane = (put = () => {}) => createPreviewPane({ id: 'c1', put, onToggle() {} });

test('what the pane shows for each state, and how a width fits a narrower pane', () => {
  assert.equal(W.paneShows(SITE), 'frame');
  assert.equal(W.paneShows(DOMAIN), 'frame');
  assert.equal(W.paneShows({ ...SITE, frame: null }), 'frame', 'unknown: the frame is tried');
  assert.equal(W.paneShows({ ...SITE, frame: 'refused' }), 'refused');
  assert.equal(W.paneShows({ ...DOMAIN, kind: 'random' }), 'temporary');
  assert.equal(W.paneShows({ ...SITE, state: 'starting' }), 'wait');
  assert.equal(W.paneShows({ ...SITE, open: null, making: true }), 'wait');
  assert.equal(W.paneShows({ ...SITE, state: 'failed' }), 'gone');
  assert.equal(W.paneShows({ ...SITE, state: 'stopped' }), 'gone');
  assert.equal(W.paneShows(null), 'wait');
  assert.deepEqual(W.PANE_WIDTHS.map((w) => [w.label, w.width]), [['Phone', 390], ['Tablet', 768], ['Full', null]]);
  assert.equal(W.PANE_MIN_WIDTH, 900);
  assert.deepEqual(W.fitFrame(null, 640.4, 800), { box: [640, 800], frame: [640, 800], scale: 1 });
  assert.deepEqual(W.fitFrame(390, 640, 800), { box: [390, 800], frame: [390, 800], scale: 1 });
  const t = W.fitFrame(768, 600, 900);
  assert.equal(t.scale, 600 / 768);
  assert.deepEqual(t.box, [600, 900]);
  assert.deepEqual(t.frame, [768, 1152], 'the tablet layout made smaller, never cut');
  assert.equal(W.FRAME_REFUSED, 'This site does not allow being shown inside Hoprig.');
  assert.equal(W.OPEN_NEW_TAB, 'Open in a new tab');
});

test('a running site: the frame at the address Open goes to, sandboxed, the widths, the address, Open in a new tab', async () => {
  serve();
  const p = pane();
  assert.equal(p.show(SITE), true);
  assert.equal(p.isOpen(), true);
  const f = frameOf(p);
  assert.equal(f.attrs.src, SITE.open);
  assert.equal(f.attrs.referrerpolicy, 'no-referrer');
  assert.match(f.attrs.sandbox, /allow-scripts/);
  assert.doesNotMatch(f.attrs.sandbox, /allow-top-navigation/, 'it never moves the dashboard page away');
  assert.equal(say(p.el.querySelector('.pvp-addr')), SITE.address);
  const tab = p.el.querySelector('.pvp-tab');
  assert.equal(tab.attrs.href, SITE.open);
  assert.equal(tab.attrs.target, '_blank');
  assert.equal(btn(p.el, 'Full').attrs['aria-pressed'], 'true', 'a website starts at Full');
  btn(p.el, 'Phone').listeners.click();
  assert.equal(btn(p.el, 'Phone').attrs['aria-pressed'], 'true');
  assert.equal(btn(p.el, 'Full').attrs['aria-pressed'], 'false');
  assert.equal(frameOf(p).style.width, '390px');
  // The same state again (the pane's own look every few seconds) leaves the page in the frame where it is.
  p.sync({ ...SITE });
  assert.equal(frameOf(p), f, 'not loaded again');
  // On his domain: the dashboard's one-time link, the preview host's address shown.
  p.sync(DOMAIN);
  assert.equal(frameOf(p).attrs.src, '/preview/go/ab12');
  assert.equal(say(p.el.querySelector('.pvp-addr')), DOMAIN.address);
  p.close();
  assert.equal(p.isOpen(), false);
  assert.equal(frameOf(p), null, 'closing ends the page in the frame; the preview keeps running');
});

test('Reload: a website is loaded again, a Flutter app gets its hot restart', async () => {
  const { calls } = serve();
  const p = pane();
  p.show(SITE);
  const first = frameOf(p);
  btn(p.el, 'Reload the preview').listeners.click();
  assert.notEqual(frameOf(p), first);
  assert.equal(frameOf(p).attrs.src, SITE.open);
  assert.ok(!calls.some(([m]) => m === 'POST'));
  const fl = { ...SITE, appKind: 'flutter' };
  p.sync(fl);
  btn(p.el, 'Reload the preview').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/reload', { chat: 'c1' }]]);
  p.close();
});

test('Reload of a Flutter app follows the runner\'s answer: restarted in place, the frame loaded again, or a new start', async () => {
  const { s } = serve();
  const fl = { ...SITE, appKind: 'flutter' };
  const p = pane();
  p.show(fl);
  const first = frameOf(p);
  s.state = { ...fl, reloaded: 'restart' };
  btn(p.el, 'Reload the preview').listeners.click();
  await settle();
  assert.equal(frameOf(p), first, 'the tool restarted the app inside the frame: the frame is not touched');
  s.state = { ...fl, reloaded: 'waiting', restart: { state: 'waiting', at: 1 } };
  btn(p.el, 'Reload the preview').listeners.click();
  await settle();
  assert.notEqual(frameOf(p), first, 'no page of the app had connected: the frame is loaded again so that it connects');
  const second = frameOf(p);
  // The tool ended on the restart: the runner starts it again; the pane waits with the sheet's words, no frame meanwhile.
  s.state = { ...fl, state: 'starting', open: null, address: null, again: true, seconds: 3, about: 30, reloaded: 'again' };
  btn(p.el, 'Reload the preview').listeners.click();
  await settle();
  assert.equal(frameOf(p), null, 'no frame while it starts again');
  assert.match(say(p.el), /Starting… \| The app was started again\. Building the app: about 30 s on this computer\./);
  p.sync({ ...fl, again: true });
  assert.ok(frameOf(p) && frameOf(p) !== second, 'at Ready the frame is loaded anew');
  assert.equal(W.reloadToast({ reloaded: 'restart' }), 'Restarted');
  assert.equal(W.reloadToast({ reloaded: 'waiting' }), 'Restarting…', 'remembered: never a success word before the tool says so');
  assert.equal(W.reloadToast({ reloaded: 'again' }), 'The app was started again.');
  assert.match(W.reloadToast({ reloaded: 'failed', restart: { state: 'failed', why: 'no-answer' } }), /^The change is not in the app/);
  for (const r of ['restart', 'waiting', 'again', 'failed', 'page', undefined]) assert.notEqual(W.reloadToast({ reloaded: r }), 'Reloaded', `a Flutter Reload never says Reloaded (${r})`);
  p.close();
});

test('a Flutter app starts at Phone; the width he picks is kept', () => {
  serve();
  store.clear();
  const p = pane();
  p.show({ ...SITE, appKind: 'flutter' });
  assert.equal(btn(p.el, 'Phone').attrs['aria-pressed'], 'true');
  btn(p.el, 'Tablet').listeners.click();
  p.close();
  const again = pane();
  // Kept per chat in this browser while it is open; a new pane picks the width again from the app.
  again.show(SITE);
  assert.equal(btn(again.el, 'Full').attrs['aria-pressed'], 'true');
  btn(again.el, 'Tablet').listeners.click();
  const json = JSON.parse(store.get('pref:chat.preview.c1'));
  assert.deepEqual(json, { width: 'tablet' });
  again.close();
});

test('Tablet is offered only when the pane has room for a tablet: at 1440 wide the pane is 595 px and Tablet would change nothing', () => {
  assert.equal(W.widthOffered(W.PANE_WIDTHS[1], 595), false);
  assert.equal(W.widthOffered(W.PANE_WIDTHS[1], 768), true);
  assert.equal(W.widthOffered(W.PANE_WIDTHS[0], 595), true, 'Phone fits');
  assert.equal(W.widthOffered(W.PANE_WIDTHS[2], 300), true, 'Full always');
  assert.equal(W.widthOffered(W.PANE_WIDTHS[1], 0), true, 'not measured yet: all offered');
  serve();
  store.clear();
  const p = pane();
  const stage = p.el.querySelector('.pvp-stage');
  let room = 595;
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: room, bottom: 743, width: room, height: 743 });
  p.show(SITE);
  assert.equal(btn(p.el, 'Tablet').hidden, true, 'no Tablet button in a 595 px pane');
  assert.equal(btn(p.el, 'Phone').hidden, false);
  assert.equal(btn(p.el, 'Full').hidden, false);
  assert.equal(btn(p.el, 'Full').attrs['aria-pressed'], 'true');
  // a wider pane (a wider screen): Tablet is back, and his pick of it is used
  room = 900;
  btn(p.el, 'Tablet').listeners.click();
  assert.equal(btn(p.el, 'Tablet').hidden, false);
  assert.equal(btn(p.el, 'Tablet').attrs['aria-pressed'], 'true');
  // narrower again: Full is shown pressed, his pick kept for later
  room = 595;
  btn(p.el, 'Phone').listeners.click();
  btn(p.el, 'Full').listeners.click();
  assert.equal(btn(p.el, 'Tablet').hidden, true);
  p.close();
});

test('a site that refuses a frame, and a temporary address: the design\'s words and Open in a new tab, never an empty box', () => {
  serve();
  const p = pane();
  p.show({ ...DOMAIN, frame: 'refused' });
  assert.equal(frameOf(p), null);
  assert.match(say(p.el), /This site does not allow being shown inside Hoprig\./);
  const open = byClass(p.el.querySelector('.pvp-stage'), 'btn').find((b) => texts(b).join('') === 'Open in a new tab');
  assert.equal(open.tag, 'a');
  assert.equal(open.attrs.href, DOMAIN.open);
  assert.equal(btn(p.el, 'Phone').disabled, true, 'no width for a page that is not there');
  p.sync({ ...DOMAIN, kind: 'random', open: '/preview/go/ab12-r', address: 'https://quiet-fox.trycloudflare.com/' });
  assert.equal(frameOf(p), null);
  assert.match(say(p.el), /A temporary address cannot be shown inside Hoprig/);
  assert.ok(byClass(p.el.querySelector('.pvp-stage'), 'btn').some((b) => texts(b).join('') === 'Open in a new tab'));
  // It becomes framable (another page host): the frame comes back.
  p.sync(DOMAIN);
  assert.equal(frameOf(p).attrs.src, DOMAIN.open);
  p.close();
});

test('a preview that died says so in the pane with the sheet\'s words; Ask the chat to fix it only fills the box; Start again', async () => {
  const put = [];
  const { calls } = serve();
  const p = pane((t) => put.push(t));
  p.show(SITE);
  const died = { ...SITE, state: 'failed', open: null, address: null, frame: null, command: 'npm run dev', reason: 'It stopped: exit code 1.', tail: ['boom'] };
  p.sync(died);
  assert.equal(frameOf(p), null);
  const w = say(p.el);
  assert.match(w, /It did not start \| It stopped: exit code 1\./);
  assert.match(w, /boom/);
  btn(p.el, 'Ask the chat to fix it').listeners.click();
  assert.deepEqual(put, [W.failedMessage(died)]);
  assert.ok(!calls.some(([, u]) => u.includes('/send')), 'nothing is sent');
  btn(p.el, 'Start again').listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u]) => u), ['/api/preview/start']);
  assert.match(say(p.el), /Starting…/);
  // Stopped by itself (a restart of Hoprig): its word, and Start again.
  p.sync({ ...SITE, state: 'stopped', open: null, address: null, reason: null });
  assert.match(say(p.el), /Stopped/);
  assert.ok(btn(p.el, 'Start again'));
  p.close();
});

test('Start again pressed while the pane looks again: the look that left before the press does not draw it failed again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  serve();
  const real = globalThis.fetch;
  const died = { ...SITE, state: 'failed', open: null, address: null, frame: null, command: 'npm run dev', reason: 'It stopped: exit code 1.', tail: ['boom'] };
  let release = null;
  globalThis.fetch = (url, init = {}) => (String(url).startsWith('/api/preview?')
    ? new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => died }); })
    : real(url, init));
  const p = pane();
  try {
    p.show(died);
    t.mock.timers.tick(3000); // the pane looks again; its answer is on the way
    await settle();
    assert.ok(release, 'a look is asked');
    btn(p.el, 'Start again').listeners.click();
    await settle();
    assert.match(say(p.el), /Starting…/);
    release(); // the look's answer, from before the press, comes now
    await settle();
    assert.match(say(p.el), /Starting…/, 'the start stays in the pane');
    assert.equal(!!btn(p.el, 'Start again'), false, 'no second Start for a preview that starts');
  } finally {
    globalThis.fetch = real;
    p.close();
  }
});

test('a link slower than the pane\'s pace: a look that answers after the next one was asked is still drawn', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  serve();
  const real = globalThis.fetch;
  const held = [];
  globalThis.fetch = (url, init = {}) => (String(url).startsWith('/api/preview?')
    ? new Promise((r) => held.push((s) => r({ ok: true, status: 200, json: async () => s })))
    : real(url, init));
  const p = pane();
  try {
    p.show({ ...SITE, state: 'starting', open: null, address: null });
    t.mock.timers.tick(3000);
    await settle();
    t.mock.timers.tick(3000); // the next look is asked before the first answered
    await settle();
    assert.equal(held.length, 2);
    held[0]({ ...SITE, state: 'failed', open: null, address: null, frame: null, reason: 'It stopped: exit code 1.', tail: [] });
    await settle();
    assert.match(say(p.el), /It did not start/, 'the first answer is drawn: it is newer than what the pane shows');
  } finally {
    globalThis.fetch = real;
    p.close();
  }
});

test('the pane comes back after a reload of the page while the preview runs; not after it ended', () => {
  serve();
  store.clear();
  const p = pane();
  p.show(SITE);
  p.stop(); // the page is reloaded: the pane is not closed by him
  const after = pane();
  after.sync(SITE);
  assert.equal(after.isOpen(), true, 'back, with the site in it');
  assert.equal(frameOf(after).attrs.src, SITE.open);
  after.stop();
  const ended = pane();
  ended.sync({ ...SITE, state: 'stopped', open: null });
  assert.equal(ended.isOpen(), false);
  assert.equal(store.get('pref:chat.preview.c1'), 'null', 'nothing to come back to');
  const later = pane();
  later.sync(SITE);
  assert.equal(later.isOpen(), false, 'he did not open it this time');
  // Closed by him: not back either.
  const mine = pane();
  mine.show(SITE);
  mine.close();
  const next = pane();
  next.sync(SITE);
  assert.equal(next.isOpen(), false);
});

test('Esc closes the pane and is the pane\'s only (the page\'s Esc stops a turn)', () => {
  serve();
  const p = pane();
  p.show(SITE);
  let stopped = 0;
  p.el.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped++; } });
  assert.equal(p.isOpen(), false);
  assert.equal(stopped, 1);
});

test('on a phone nothing of the pane is drawn: show says no and a kept pane does not come back', () => {
  serve();
  wide = false;
  try {
    assert.equal(paneFits(), false);
    const p = pane();
    assert.equal(p.show(SITE), false);
    assert.equal(p.isOpen(), false);
    store.set('pref:chat.preview.c1', JSON.stringify({ width: 'full' }));
    p.sync(SITE);
    assert.equal(p.isOpen(), false);
  } finally {
    wide = true;
    store.clear();
  }
});

// ---------- the sheet ----------
const sheet = () => byClass(document.body, 'pv').at(-1);
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };

test('the sheet: the site that becomes ready opens beside the chat on a wide screen, and the sheet steps aside', async () => {
  const { s } = serve({ ...SITE, state: 'starting', open: null, address: null });
  const p = pane();
  const pv = createPreview({ id: 'c1', put() {}, pane: p });
  await settle();
  pv.open();
  await settle();
  assert.equal(p.isOpen(), false);
  s.state = SITE;
  for (let i = 0; i < 20 && !p.isOpen(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(p.isOpen(), true);
  assert.equal(frameOf(p).attrs.src, SITE.open);
  assert.ok(byClass(document.body, 'sheet').every((d) => !d.open), 'the sheet closed');
  p.close();
  closeAll();
});

test('the sheet: Show beside the chat on a wide screen opens the pane; Stop closes it; a phone has no such press', async () => {
  const { calls } = serve(SITE);
  const p = pane();
  const pv = createPreview({ id: 'c1', put() {}, pane: p });
  await settle();
  pv.open();
  await settle();
  const show = btn(sheet(), W.SHOW_BESIDE);
  assert.ok(show, 'Show beside the chat');
  assert.ok(btn(sheet(), 'Open'), 'Open stays');
  show.listeners.click();
  assert.equal(p.isOpen(), true);
  pv.open();
  await settle();
  btn(sheet(), 'Stop').listeners.click();
  await settle();
  assert.ok(calls.some(([m, u]) => m === 'POST' && u === '/api/preview/stop'));
  assert.equal(p.isOpen(), false, 'Stop closes the pane');
  closeAll();
  wide = false;
  try {
    const pv2 = createPreview({ id: 'c1', put() {}, pane: pane() });
    serve(SITE);
    await settle();
    pv2.open();
    await settle();
    assert.equal(btn(sheet(), W.SHOW_BESIDE), undefined);
    assert.ok(btn(sheet(), 'Open'), 'Open goes to the preview\'s own tab, as before');
    closeAll();
  } finally {
    wide = true;
  }
});

test('the chat page: the pane is the diff pane\'s frame and place, one of the two at a time, and its CSS is that frame', () => {
  const page = read('chat/page.js');
  assert.match(page, /import \{ createPreviewPane \} from '\.\/previewpane\.js'/);
  assert.match(page, /dock, termPane\.el\), diffPane\.el, pvPane\.el, rail\.el\)\)/);
  assert.match(page, /preview: \{ id, put: \(t\) => composer\.putBack\(t\), pane: pvPane \}/);
  assert.match(page, /if \(on\) diffPane\.close\(\);/);
  assert.match(page, /if \(on\) pvPane\.close\(\);/);
  assert.match(page, /wrap\.classList\.toggle\('chat-diff-open', diffPane\.isOpen\(\) \|\| pvPane\.isOpen\(\)\)/);
  const css = read('chat/diffpane.css');
  assert.match(css, /\.chat-diffpane, \.chat-pvpane \{\n  position: fixed;/);
  assert.match(css, /@media \(min-width: 1280px\) \{\n  \.chat-diffpane, \.chat-pvpane \{ position: static;/);
  assert.match(read('chat/preview.css'), /\.pvp-stage \{/);
});
