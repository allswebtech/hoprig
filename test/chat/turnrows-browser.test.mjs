// The rows under a turn on a phone, in a REAL browser (headless Chrome, a touch screen 393 px wide), the page's own CSS
// and the timeline's own code (web/chat/timeline.js, chat.css, chat-input.css). The newest message and the last answer
// always show their row. A tap on an OLDER message shows the rows of its whole turn: the row under the message and the
// row under the answer, each with its time; a press on a time there opens its tip and keeps the rows; a second tap on
// the message hides them. Made-up turns; pages on 127.0.0.1 only; skipped where no Chrome is found.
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

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/chat/chat.css"><link rel="stylesheet" href="/web/chat/chat-input.css">
<body class="chat-mode"><div id="scroll" style="padding:12px"></div><script type="module" src="/t.js"></script></body>`;
const SCRIPT = `
import { createTimeline } from '/web/chat/timeline.js';
const scroll = document.getElementById('scroll');
const tl = createTimeline({ scroll, A: '/x', cwd: () => '/p', canRewind: () => true, rewind() {}, branch() {}, canBranch: () => true, who: () => 'Claude' });
scroll.append(tl.el);
const T = Date.now() - 3 * 3600_000;
const ev = [
  { kind: 'user', text: 'Add a cart page', messageId: 'm1', attachments: [], at: T },
  { kind: 'text', blockId: 'b1', text: 'The cart page is there.', at: T + 90_000 },
  { kind: 'turn-end', ok: true, durationMs: 90_000, at: T + 90_000 },
  { kind: 'user', text: 'Now a checkout button', messageId: 'm2', attachments: [], at: T + 600_000 },
  { kind: 'text', blockId: 'b2', text: 'The button is under the cart.', at: T + 660_000 },
  { kind: 'turn-end', ok: true, durationMs: 60_000, at: T + 660_000 },
];
tl.apply({ reset: true, events: ev.map((e, i) => ({ i, agent: null, ...e })), next: ev.length });
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const seen = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
const rowsOf = (turn) => {
  const mine = turn.querySelector('.chat-useracts');
  const answer = turn.querySelector('.chat-copyturn');
  const when = (row) => (seen(row) ? [...row.querySelectorAll('.when')].map((w) => w.innerText.trim()).filter(Boolean) : []);
  return { mine: seen(mine), answer: seen(answer), mineWhen: when(mine), answerWhen: when(answer) };
};
const centre = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
window.look = () => {
  const turns = [...document.querySelectorAll('.chat-turn')];
  return { touch: matchMedia('(hover: none) and (pointer: coarse)').matches, older: rowsOf(turns[0]), newer: rowsOf(turns[1]),
    tip: !!turns[0].querySelector('.chat-copyturn .when-on') };
};
window.at = (what) => {
  const older = document.querySelector('.chat-turn');
  const el = what === 'bubble' ? older.querySelector('.chat-user') : [...older.querySelectorAll('.chat-copyturn .when')].at(-1);
  return el ? centre(el) : null;
};
await frame();
window.ready = true;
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
  if (u.startsWith('/api/') || u.startsWith('/x/')) return send('application/json', '{}');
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

/** A tap of a finger at the middle of an element of the older turn ('bubble' or 'time'). */
const tap = async (what) => {
  const p = await chrome.evaluate(`window.at(${JSON.stringify(what)})`);
  assert.ok(p, `the ${what} is on the page`);
  await chrome.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await chrome.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await chrome.sleep(250);
  return chrome.evaluate('window.look()');
};

test('TT-1 a phone: a tap on an older message shows the rows of its whole turn, each with its time; again: gone', { skip }, async () => {
  process.env.HOPRIG_SEAL_REAL = path.basename(findChrome()); // seal: only a real browser lays out the page's own CSS; it opens a page on 127.0.0.1 only
  try {
    chrome = await launchChrome();
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is started; nothing else of the file needs it
  }
  await chrome.viewport(393, 852, { mobile: true, touch: true });
  await chrome.goto(`http://127.0.0.1:${server.address().port}/`, 300);
  for (let i = 0; i < 50 && !(await chrome.evaluate('!!window.ready')); i++) await chrome.sleep(100);
  const first = await chrome.evaluate('window.look()');
  assert.ok(first, `the page ran: ${chrome.errors.join(' | ')}`);
  assert.equal(first.touch, true, 'the page is on a touch screen (hover none, pointer coarse)');
  assert.deepEqual([first.newer.mine, first.newer.answer], [true, true], 'the newest message and the last answer show their row');
  assert.deepEqual([first.older.mine, first.older.answer], [false, false], 'an older turn shows no row before a tap');

  const on = await tap('bubble');
  assert.equal(on.older.mine, true, `the row under the tapped message: ${JSON.stringify(on.older)}`);
  assert.equal(on.older.answer, true, `the row under the answer of that turn: ${JSON.stringify(on.older)}`);
  assert.ok(on.older.mineWhen.some((w) => /ago$/.test(w)), `the time of the message: ${JSON.stringify(on.older)}`);
  assert.ok(on.older.answerWhen.some((w) => /ago$/.test(w)), `the time of the answer: ${JSON.stringify(on.older)}`);
  assert.ok(on.older.answerWhen.some((w) => /^took /.test(w)), `how long the turn took: ${JSON.stringify(on.older)}`);
  assert.deepEqual([on.newer.mine, on.newer.answer], [true, true], 'the newest turn keeps its rows');

  const tip = await tap('time');
  assert.equal(tip.tip, true, 'a press on the answer time opens its full date and time');
  assert.deepEqual([tip.older.mine, tip.older.answer], [true, true], `the rows stay while the tip is open: ${JSON.stringify(tip.older)}`);

  const off = await tap('bubble');
  assert.deepEqual([off.older.mine, off.older.answer], [false, false], `a second tap on the message hides both rows: ${JSON.stringify(off.older)}`);
  assert.deepEqual([off.newer.mine, off.newer.answer], [true, true], 'the newest turn keeps its rows');
});
