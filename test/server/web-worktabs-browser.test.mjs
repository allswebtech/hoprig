// Work's tab strip in a REAL browser (headless Chrome) with the page's own CSS and the shell's own tabBar
// (web/shell.js): at 393 px and at 1280 px every one of Work's tabs is whole and inside the strip, none cut at its
// edge and none out of sight (WORKREST-1). Pages on 127.0.0.1 only; skipped where no Chrome is found.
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

// Work's own list of tabs, read from web/work.js, so a tab added there is measured here too.
const TABS = JSON.parse(/const TABS = (\[\[.*\]\]);/.exec(fs.readFileSync(path.join(ROOT, 'web/work.js'), 'utf8'))[1].replace(/'/g, '"'));
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/web/style.css"><link rel="stylesheet" href="/web/page-work.css">
<body><div id="box" style="padding:0 16px"></div><script type="module" src="/t.js"></script></body>`;
const SCRIPT = `
window.addEventListener('error', (e) => { window.result = { error: String(e.message) }; });
window.addEventListener('unhandledrejection', (e) => { window.result = { error: String(e.reason && (e.reason.stack || e.reason)) }; });
const { workTabs } = await import('/web/work.js');
const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
window.result = (async () => {
  const bar = workTabs('today');
  document.getElementById('box').append(bar);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const s = bar.getBoundingClientRect();
  const more = bar.querySelector('.wk-more');
  const shown = seen(more);
  let listed = [];
  if (shown) {
    more.click();
    for (let i = 0; i < 30 && !document.querySelector('dialog[open] .choice'); i++) await new Promise((r) => setTimeout(r, 50));
    listed = [...document.querySelectorAll('dialog[open] .choice-label')].map((e) => e.innerText.trim());
  }
  return {
    strip: { left: s.left, right: s.right, scroll: bar.scrollWidth, client: bar.clientWidth },
    more: shown,
    listed,
    tabs: [...bar.querySelectorAll('.tabs-item')].filter(seen).map((a) => {
      const r = a.getBoundingClientRect();
      return { word: a.innerText.trim(), left: r.left, right: r.right, cut: a.scrollWidth > a.clientWidth + 1 };
    }),
  };
})();
`;
// A run whose answer is long enough to be folded under "Show all" (web/workdo.js answerBox), drawn with the page's own CSS.
const RUN_SCRIPT = `
window.addEventListener('error', (e) => { window.result = { error: String(e.message) }; });
window.addEventListener('unhandledrejection', (e) => { window.result = { error: String(e.reason && (e.reason.stack || e.reason)) }; });
const { runCard } = await import('/web/workdo.js');
const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
window.result = (async () => {
  const answer = Array.from({ length: 12 }, (_, i) => 'Line ' + (i + 1) + ' of the answer.').join(String.fromCharCode(10));
  const card = runCard({ id: 'r1', state: 'done', title: 'Fix the form', startedAt: new Date().toISOString(), endedAt: null, folder: '.', project: 'shop', provider: 'sub', providerLabel: 'Main', model: null, here: false, changed: [], more: 0, commits: [], answer });
  document.getElementById('box').append(card);
  await frames();
  const more = card.querySelector('.wk-more');
  const box = card.querySelector('.wk-run-answer');
  const shown = !!more && seen(more);
  const before = box.getBoundingClientRect().height;
  if (shown) more.click();
  await frames();
  return { shown, folded: box.classList.contains('wk-folded'), before, after: box.getBoundingClientRect().height, label: more ? more.innerText.trim() : null };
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
  if (u === '/run') return send('text/html; charset=utf-8', PAGE.replace('/t.js', '/r.js'));
  if (u === '/r.js') return send('text/javascript', RUN_SCRIPT);
  if (u.startsWith('/api/')) return send('application/json', '{}');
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

test('WORKREST-1: at 393 px and 1280 px every Work tab is whole and inside the strip, none cut or out of sight', { skip }, async () => {
  process.env.HOPRIG_SEAL_REAL = path.basename(findChrome()); // seal: only a real browser lays out the page's own CSS; it opens a page on 127.0.0.1 only
  try {
    chrome = await launchChrome();
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is started; nothing else of the file needs it
  }
  assert.equal(TABS.length, 7, 'Work\'s seven tabs are read from web/work.js');
  for (const [w, h, mobile] of [[393, 852, true], [1280, 800, false]]) {
    await chrome.viewport(w, h, { mobile, touch: mobile });
    await chrome.goto(`http://127.0.0.1:${server.address().port}/`, 300);
    let r = null;
    for (let i = 0; i < 50 && !r; i++) {
      r = await chrome.evaluate('window.result || null');
      if (!r) await new Promise((res) => setTimeout(res, 100));
    }
    assert.ok(r && !r.error, `the strip was drawn at ${w} px: ${JSON.stringify(r)}`);
    // Every part is a tab in sight, or a choice under More (a phone); on a wide screen all are tabs and More is not drawn.
    const words = r.tabs.map((t) => t.word);
    for (const [, label] of TABS) assert.ok(words.includes(label) || r.listed.includes(label), `at ${w} px "${label}" is a tab in sight or under More: ${JSON.stringify({ words, listed: r.listed })}`);
    if (!mobile) assert.equal(r.more, false, 'no More on a wide screen');
    if (mobile) assert.ok(words.includes('More') && r.listed.length === 3, `on a phone More holds the other three: ${JSON.stringify(r.listed)}`);
    assert.ok(r.strip.scroll <= r.strip.client + 1, `at ${w} px the strip does not scroll sideways: ${JSON.stringify(r.strip)}`);
    for (const t of r.tabs) {
      assert.ok(t.left >= r.strip.left - 0.5 && t.right <= r.strip.right + 0.5, `at ${w} px "${t.word}" is inside the strip: ${JSON.stringify({ t, strip: r.strip })}`);
      assert.ok(t.right - t.left <= r.strip.right - r.strip.left + 0.5, `at ${w} px "${t.word}" is no wider than the strip`);
      assert.equal(t.cut, false, `at ${w} px "${t.word}" is not cut`);
    }
  }
});

// The Show all under a long answer of a run (web/workdo.js answerBox) carries .wk-more, as Work's More tab does: the rule
// that keeps that tab off a wide screen hid it on every screen, so the answer stayed folded with nothing to open it.
test('a long answer of a run has its Show all in sight at 393 px and 1280 px, and it opens the answer', { skip }, async () => {
  if (!chrome) {
    process.env.HOPRIG_SEAL_REAL = path.basename(findChrome()); // seal: only a real browser lays out the page's own CSS; it opens a page on 127.0.0.1 only
    try {
      chrome = await launchChrome();
    } finally {
      delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is started; nothing else of the file needs it
    }
  }
  for (const [w, h, mobile] of [[393, 852, true], [1280, 800, false]]) {
    await chrome.viewport(w, h, { mobile, touch: mobile });
    await chrome.goto(`http://127.0.0.1:${server.address().port}/run`, 300);
    let r = null;
    for (let i = 0; i < 50 && !r; i++) {
      r = await chrome.evaluate('window.result || null');
      if (!r) await new Promise((res) => setTimeout(res, 100));
    }
    assert.ok(r && !r.error, `the run was drawn at ${w} px: ${JSON.stringify(r)}`);
    assert.equal(r.shown, true, `at ${w} px Show all is in sight: ${JSON.stringify(r)}`);
    assert.equal(r.folded, false, `at ${w} px a press opens the answer`);
    assert.ok(r.after > r.before, `at ${w} px the whole answer shows: ${JSON.stringify(r)}`);
    assert.equal(r.label, 'Show less');
  }
});
