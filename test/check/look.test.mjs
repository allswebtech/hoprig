// The Check's look (src/check/look.mjs) against a small site of our own with planted faults, in the real browser of this
// computer (skipped where there is none). Nothing leaves the computer: the site answers on 127.0.0.1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findChrome } from '../../src/check/browser.mjs';
import { PRIVATE_MARK, look as lookReal } from '../../src/check/look.mjs';

const skip = !findChrome() && 'no Chrome or Chromium here';
// The real browser is started by its full path, which the test runner's seal refuses unless the test names it and says
// why; the browser opens pages on 127.0.0.1 only, the site of this very file.
async function look(address, o) {
  process.env.HOPRIG_SEAL_REAL = path.basename(findChrome() || 'none'); // seal: the Check drives a real browser at a site on 127.0.0.1 and nothing else
  try {
    return await lookReal(address, o);
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: the browser is done; nothing else of the file needs it
  }
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'look-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const pages = {
  '/clean': '<!doctype html><meta name=viewport content="width=device-width"><title>x</title><p>Hello</p>',
  '/dark': '<!doctype html><meta name=viewport content="width=device-width"><style>body{background:#fff}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style><p>Hello</p>',
  '/wide': '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0}</style><div class="hero" style="width:600px;height:20px;background:#c00"></div>',
  '/throws': '<!doctype html><meta name=viewport content="width=device-width"><p>x</p><script>setTimeout(function () { throw new TypeError("items is undefined"); }, 50)</script>',
  '/logs': '<!doctype html><meta name=viewport content="width=device-width"><script>console.error("made-up console error")</script>',
  '/fetches': '<!doctype html><meta name=viewport content="width=device-width"><script>fetch("/api/products"); fetch("/api/fine")</script>',
};
const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/api/products') { res.writeHead(500); return res.end('no'); }
  if (p === '/api/fine') { res.writeHead(200); return res.end('{}'); }
  if (p === '/favicon.ico') { res.writeHead(404); return res.end(); }
  if (p === '/private') { res.writeHead(401); return res.end(`<p>${PRIVATE_MARK}. Open it from your Hoprig.</p>`); }
  if (p === '/gone') { res.writeHead(500); return res.end('boom'); }
  if (pages[p]) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(pages[p]); }
  res.writeHead(404); res.end();
});
let base;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('a clean page: no problems, three sizes, a picture of each, and no dark theme found', { skip }, async () => {
  const out = path.join(dir, 'clean');
  const r = await look(`${base}/clean`, { dir: out });
  assert.ok(r.browser, r.browserError);
  assert.ok(!r.partial, r.browserError);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.sizes, ['phone', 'tablet', 'wide']);
  assert.equal(r.darkFound, false);
  assert.deepEqual(fs.readdirSync(out).sort(), ['phone-light.webp', 'tablet-light.webp', 'wide-light.webp']);
  const png = fs.readFileSync(path.join(out, 'phone-light.webp'));
  assert.equal(png.subarray(0, 4).toString(), 'RIFF');
  assert.equal(png.subarray(8, 12).toString(), 'WEBP');
});

test('a page with a dark theme keeps the dark pictures too', { skip }, async () => {
  const out = path.join(dir, 'dark');
  const r = await look(`${base}/dark`, { dir: out, sizes: [{ id: 'phone', width: 390, height: 844 }] });
  assert.equal(r.darkFound, true);
  assert.ok(fs.existsSync(path.join(out, 'phone-dark.webp')));
});

test('a box wider than the screen: sideways scroll at the phone only, with the widest element named', { skip }, async () => {
  const r = await look(`${base}/wide`, { dir: path.join(dir, 'wide') });
  const side = r.problems.filter((p) => p.kind === 'sideways');
  assert.equal(side.length, 1, JSON.stringify(r.problems));
  assert.equal(side[0].size, 'phone');
  assert.match(side[0].text, /^Scrolls sideways on a phone: the page is 600 px wide on a 390 px screen \(widest: div\.hero\)\.$/);
});

test('a thrown error and a console error are page errors with their place', { skip }, async () => {
  const a = await look(`${base}/throws`, { sizes: [{ id: 'phone', width: 390, height: 844 }] });
  assert.equal(a.problems.length, 1, JSON.stringify(a.problems));
  assert.match(a.problems[0].text, /^Page error: Uncaught TypeError: items is undefined|^Page error: TypeError: items is undefined/);
  const b = await look(`${base}/logs`, { sizes: [{ id: 'phone', width: 390, height: 844 }] });
  assert.match(b.problems[0].text, /^Page error: made-up console error/);
});

test('a request that answers 500 is named once for all sizes; the 200 and the missing favicon are not', { skip }, async () => {
  const r = await look(`${base}/fetches`, {});
  const q = r.problems.filter((p) => p.kind === 'request');
  assert.equal(q.length, 1, JSON.stringify(r.problems));
  assert.equal(q[0].text, 'Request failed: GET /api/products answered 500.');
});

test('nothing answers: not reached, and no browser is started', async () => {
  let started = false;
  const r = await look('http://127.0.0.1:9/', { launch: async () => { started = true; } });
  assert.equal(r.reached, false);
  assert.equal(started, false);
});

test('a page that answers 500 is a problem of its own', { skip }, async () => {
  const r = await look(`${base}/gone`, { sizes: [{ id: 'phone', width: 390, height: 844 }] });
  assert.equal(r.problems[0].text, 'The page itself answered 500.');
});

test('his address: private when it shows the private page, open when it shows the site', { skip: false }, async () => {
  const none = { launch: async () => ({ on() {}, viewport: async () => {}, goto: async () => {}, evaluate: async () => 'complete', shot: async () => Buffer.alloc(1), close: async () => {} }), sizes: [] };
  assert.equal((await look(`${base}/clean`, { ...none, publicAddress: `${base}/private` })).privateAddress, 'ok');
  const open = await look(`${base}/clean`, { ...none, publicAddress: `${base}/clean` });
  assert.equal(open.privateAddress, 'open');
  assert.equal(open.problems[0].kind, 'open');
  assert.equal((await look(`${base}/clean`, { ...none, publicAddress: 'http://127.0.0.1:9/' })).privateAddress, 'unreachable');
});

test('no browser on this computer: what needs none still runs, and the browser rows are not counted as passed', async () => {
  const r = await look(`${base}/clean`, { find: () => null });
  assert.equal(r.reached, true);
  assert.equal(r.browser, false);
  assert.deepEqual(r.sizes, []);
  assert.deepEqual(r.pictures, []);
});

test('the time cap stops it and says it got only part', { skip }, async () => {
  const r = await look(`${base}/clean`, { capMs: -1 });
  assert.equal(r.partial, true);
  assert.deepEqual(r.sizes, []);
});
