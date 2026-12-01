// The device screen's bar in a REAL browser (headless Chrome), the page's own CSS and the viewer's own code
// (web/chat/devicescreen.js): on a phone 393 px wide the name is not cut to a few letters (E10). Full screen there: the
// whole name on its own line beside the way back, the device's buttons under it. In a narrow pane beside the chat:
// the short true name, the size only where there is room. The viewer keeps the room of its measured line (F7), and the
// sheet of an app on the emulator shows every button above its picture at 393 px (F9). Pages on 127.0.0.1 only;
// skipped where no Chrome is found.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { findChrome, launchChrome } = await import('../../src/check/browser.mjs');
const skip = (process.platform === 'win32' && 'proven on Linux') || (!findChrome() && 'no Chrome on this computer')
  || (process.platform === 'darwin' && process.env.CI && 'Chrome on the public macOS test computers does not answer a page load within a minute; proven on Linux');

const NAME = 'Android emulator · 1080 × 2400';
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/chat/chat.css"><link rel="stylesheet" href="/web/chat/preview.css">
<body><div id="pane" style="display:flex;flex-direction:column;width:420px;height:600px"></div><script type="module" src="/t.js"></script></body>`;
const SCRIPT = `
import { createDeviceScreen } from '/web/chat/devicescreen.js';
const measure = (el) => {
  const name = el.querySelector('.dscr-name');
  const more = name.querySelector('.dscr-name-more');
  const bar = el.querySelector('.dscr-bar').getBoundingClientRect();
  const btns = [...el.querySelectorAll('.dscr-bar .btn')].map((b) => b.getBoundingClientRect());
  return {
    cut: name.scrollWidth > name.clientWidth + 1,
    width: Math.round(name.getBoundingClientRect().width),
    shown: name.innerText,
    more: more ? getComputedStyle(more).display : null,
    inside: btns.every((b) => b.left >= bar.left - 1 && b.right <= bar.right + 1),
    buttons: btns.length,
  };
};
window.result = (async () => {
  const full = createDeviceScreen({ id: 'p1', name: ${JSON.stringify(NAME)}, full: true });
  document.body.append(full.el);
  const pane = createDeviceScreen({ id: 'p2', name: ${JSON.stringify(NAME)} });
  document.getElementById('pane').append(pane.el);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = { full: measure(full.el), pane: measure(pane.el) };
  full.close();
  pane.close();
  return r;
})();
`;
// F7: the viewer keeps the room of its measured line from the start: the screen does not shrink when the line comes.
const VIEWER_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/chat/chat.css"><link rel="stylesheet" href="/web/chat/preview.css">
<body><div id="pane" style="display:flex;flex-direction:column;width:420px;height:600px"></div><script type="module" src="/viewer.js"></script></body>`;
const VIEWER_SCRIPT = `
import { createDeviceScreen } from '/web/chat/devicescreen.js';
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const stageOf = (el) => Math.round(el.querySelector('.dscr-stage').getBoundingClientRect().height);
window.result = (async () => {
  const out = {};
  for (const [name, o, where] of [['full', { full: true }, document.body], ['pane', {}, document.getElementById('pane')]]) {
    const v = createDeviceScreen({ id: name, name: 'Android emulator · 1080 × 2400', ...o });
    where.append(v.el);
    // the page settles first (its styles and icons): the same height twice, 200 ms apart
    let before = -1;
    for (let i = 0; i < 25 && before !== stageOf(v.el); i++) {
      before = stageOf(v.el);
      await new Promise((r) => setTimeout(r, 200));
      await frame();
    }
    v.el.querySelector('.dscr-measure').textContent = 'Press to screen: about 703 ms here · 11 frames a second';
    await frame();
    out[name] = { before, after: stageOf(v.el) };
    v.close();
  }
  return out;
})();
`;
// F9: the sheet of an app that runs on the emulator, on a phone 393 px wide: every button in sight, none sideways.
const RUN = { state: 'running', emulator: { state: 'ready', serial: 'emulator-5554' }, line: 'The app runs on the emulator.', command: 'flutter run -d emulator-5554', seconds: 40, reload: null };
const NONE = { project: 'app', state: 'none', port: null, command: null, guess: null, needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const DEVICES = { mobile: true, recommended: 'android', pick: 'android', nothing: null, ask: null, away: [], rows: [
  { id: 'android', name: 'Android emulator', state: 'offered', line: 'Recommended · ready in about 17 s (measured here)', press: 'Open', recommended: true },
  { id: 'web', name: 'Web look', state: 'offered', line: 'the web version, in a phone frame', press: 'Open', recommended: false },
] };
const SHOT = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2400"><rect width="1080" height="2400" fill="#eee"/></svg>';
const SHEET_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/chat/chat.css"><link rel="stylesheet" href="/web/chat/preview.css">
<body><script type="module" src="/sheet.js"></script></body>`;
const SHEET_SCRIPT = `
import { createPreview } from '/web/chat/preview.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
window.result = (async () => {
  const pv = createPreview({ id: 'c1', put() {} });
  document.body.append(pv.el);
  await wait(300);
  await pv.open();
  for (let i = 0; i < 40 && !document.querySelector('.pv-emushot'); i++) await wait(100);
  const img = document.querySelector('.pv-emushot');
  for (let i = 0; i < 40 && img && !img.complete; i++) await wait(100);
  await wait(300);
  const sheet = [...document.querySelectorAll('.pv')].at(-1);
  const scroller = (() => { for (let n = sheet; n; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible') return n; return null; })();
  const buttons = [...sheet.querySelectorAll('.btn')].filter((b) => b.offsetParent).map((b) => {
    const r = b.getBoundingClientRect();
    return { word: b.innerText.trim(), left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  });
  return { buttons, width: innerWidth, height: innerHeight, sideways: document.documentElement.scrollWidth > innerWidth + 1 || !!scroller, picture: !!img };
})();
`;
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const send = (type, body) => {
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const u = decodeURIComponent((req.url || '').split('?')[0]);
  if (u === '/') return send('text/html; charset=utf-8', PAGE);
  if (u === '/t.js') return send('text/javascript', SCRIPT);
  if (u === '/viewer') return send('text/html; charset=utf-8', VIEWER_PAGE);
  if (u === '/viewer.js') return send('text/javascript', VIEWER_SCRIPT);
  if (u === '/sheet') return send('text/html; charset=utf-8', SHEET_PAGE);
  if (u === '/sheet.js') return send('text/javascript', SHEET_SCRIPT);
  // The sheet's answers, as the dashboard gives them for an app that runs on the emulator (made up here).
  if (u === '/api/preview/devices') return send('application/json', JSON.stringify(DEVICES));
  if (u.startsWith('/api/preview/emulator/shot')) return send('image/svg+xml', SHOT);
  if (u.startsWith('/api/preview/emulator')) return send('application/json', JSON.stringify({ app: RUN, setup: { state: 'none' }, screen: { state: 'ready', width: 1080, height: 2400 } }));
  if (u === '/api/preview') return send('application/json', JSON.stringify(NONE));
  if (u.startsWith('/api/')) return send('application/json', '{}');
  // The page's own files, read from the repository's web/ and src/ folders only.
  const f = path.resolve(ROOT, `.${u}`);
  if ((f.startsWith(path.join(ROOT, 'web') + path.sep) || f.startsWith(path.join(ROOT, 'src') + path.sep)) && TYPES[path.extname(f)] && fs.existsSync(f)) return send(TYPES[path.extname(f)], fs.readFileSync(f));
  res.writeHead(404);
  res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
let chrome = null;
test.after(async () => {
  if (chrome) await chrome.close();
  await new Promise((r) => server.close(r));
});

test('E10 on a phone 393 px wide the viewer name is whole; in a narrow pane a short true name; never a few letters', { skip }, async () => {
  process.env.HOPRIG_SEAL_REAL = path.basename(findChrome()); // seal: only a real browser lays out the page's own CSS; it opens a page on 127.0.0.1 only
  try {
    chrome = await launchChrome();
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is started; nothing else of the file needs it
  }
  await chrome.viewport(393, 852, { mobile: true, touch: true });
  await chrome.goto(`http://127.0.0.1:${server.address().port}/`, 300);
  let r = null;
  for (let i = 0; i < 50 && !r; i++) {
    r = await chrome.evaluate('window.result ? window.result : null');
    if (!r) await chrome.sleep(100);
  }
  assert.ok(r, `the page ran: ${chrome.errors.join(' | ')}`);
  assert.equal(r.full.cut, false, `full screen: the name is not cut (${JSON.stringify(r.full)})`);
  assert.equal(r.full.shown, NAME, 'full screen: the whole name');
  assert.ok(r.full.inside && r.full.buttons >= 7, `full screen: every button in the bar (${JSON.stringify(r.full)})`);
  assert.equal(r.pane.cut, false, `a narrow pane: the short name is not cut (${JSON.stringify(r.pane)})`);
  assert.equal(r.pane.more, 'none', 'a narrow pane: the size is left out');
  assert.equal(r.pane.shown, 'Android emulator');
  assert.ok(r.pane.inside, `a narrow pane: every button in the bar (${JSON.stringify(r.pane)})`);
});

const look = async (where) => {
  await chrome.goto(`http://127.0.0.1:${server.address().port}${where}`, 300);
  let r = null;
  for (let i = 0; i < 80 && !r; i++) {
    r = await chrome.evaluate('window.result ? window.result : null');
    if (!r) await chrome.sleep(100);
  }
  assert.ok(r, `the page ran: ${chrome.errors.join(' | ')}`);
  return r;
};

test('F7 the viewer keeps the room of its measured line: the screen does not shrink when the line comes', { skip }, async () => {
  assert.ok(chrome, 'the browser of the first test');
  await chrome.viewport(393, 852, { mobile: true, touch: true });
  const r = await look('/viewer');
  assert.equal(r.full.after, r.full.before, `full screen on a phone: ${JSON.stringify(r.full)}`);
  assert.equal(r.pane.after, r.pane.before, `the pane beside the chat: ${JSON.stringify(r.pane)}`);
});

test('F9 on a phone 393 px wide the sheet of an app on the emulator shows every button, Stop among them, none sideways', { skip }, async () => {
  assert.ok(chrome, 'the browser of the first test');
  await chrome.viewport(393, 852, { mobile: true, touch: true });
  const r = await look('/sheet');
  const words = r.buttons.map((b) => b.word);
  assert.ok(r.picture, 'the picture of its screen is there');
  for (const w of ['Open', 'Check', 'Reload', 'Restart', 'Stop', 'Device']) assert.ok(words.includes(w), `${w} is on the sheet: ${words.join(', ')}`);
  for (const b of r.buttons.filter((x) => ['Open', 'Check', 'Reload', 'Restart', 'Stop', 'Device'].includes(x.word))) {
    assert.ok(b.left >= 0 && b.right <= r.width && b.top >= 0 && b.bottom <= r.height, `${b.word} in sight at ${r.width}x${r.height}: ${JSON.stringify(b)}`);
  }
  assert.equal(r.sideways, false, 'no sideways scroll');
});
