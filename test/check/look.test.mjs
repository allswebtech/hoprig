// The Check's look (src/check/look.mjs) against a small site of our own with planted faults, in the real browser of this
// computer (skipped where there is none). Nothing leaves the computer: the site answers on 127.0.0.1.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHROME_PATHS, findChrome, findShell, launchChrome, sandboxEnv } from '../../src/check/browser.mjs';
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
  '/logs': '<!doctype html><meta name=viewport content="width=device-width"><p>x</p><script>console.error("made-up console error")</script>',
  '/fetches': '<!doctype html><meta name=viewport content="width=device-width"><p>x</p><script>fetch("/api/products"); fetch("/api/fine")</script>',
  // paints late (as a Flutter app does, seconds after its load), never, or only on a canvas
  '/late': '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><script>setTimeout(function () { document.body.insertAdjacentHTML("beforeend", "<h1>Counter</h1>"); }, 2000)</script>',
  // the app's frame first (a bar, and a loading bar that moves), its content 1.5 s later: a tall page
  '/barfirst': '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><div style="height:56px;background:#2962ff"></div><div id="load" style="position:relative;height:6px"><div id="seg" style="position:absolute;left:0;width:120px;height:6px;background:#2962ff"></div></div><script>var i = 0; var t = setInterval(function () { i += 1; document.getElementById("seg").style.left = ((i * 97) % 260) + "px"; }, 100); setTimeout(function () { clearInterval(t); document.getElementById("load").remove(); document.body.insertAdjacentHTML("beforeend", "<h1>Counter</h1><div id=content style=height:2400px;background:#e8eaf6></div>"); }, 1500)</script>',
  // the planted faults of one page, with a dark theme: through the shell and through full Chrome
  '/faults': '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;background:#fff;font:16px sans-serif}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px}.g div{height:60px;background:#6750a4;border-radius:8px}</style><h1>Faults</h1><div class=g><div></div><div></div><div></div><div></div></div><svg width=80 height=40><circle cx=20 cy=20 r=16 fill=#c00 /></svg><script src="/missing.js"></script><script>console.error("made-up console error"); fetch("/api/products"); setTimeout(function () { throw new TypeError("items is undefined"); }, 50)</script>',
  '/never': '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><div id="app"></div><script src="/never.js"></script>',
  '/flat': '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#2a6"><p style="color:#2a6">same colour as the page</p>',
  '/canvas': '<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><canvas id="c" style="display:block;width:100vw;height:100vh"></canvas><script>setTimeout(function () { var c = document.getElementById("c"); c.width = innerWidth; c.height = innerHeight; var g = c.getContext("2d"); g.fillStyle = "#6750a4"; g.fillRect(0, 0, c.width, 56); g.beginPath(); g.arc(c.width - 40, c.height - 40, 28, 0, 7); g.fill(); }, 1200)</script>',
};
const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/api/products') { res.writeHead(500); return res.end('no'); }
  if (p === '/api/fine') { res.writeHead(200); return res.end('{}'); }
  if (p === '/favicon.ico') { res.writeHead(404); return res.end(); }
  if (p === '/private') { res.writeHead(401); return res.end(`<p>${PRIVATE_MARK}. Open it from your Hoprig.</p>`); }
  if (p === '/gone') { res.writeHead(500); return res.end('boom'); }
  if (p === '/never.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('/* an app whose script loads and never draws */'); }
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

test('the look starts full Chrome where one is installed, and asks for the headless shell only where none is', async () => {
  // A made-up computer: what the finder gives without and with `shell`, and what the look then asks to start.
  const asked = [];
  const on = (full, kept) => ({
    find: (o) => { asked.push(['find', o]); return full || (o?.shell ? kept : null); },
    launch: async (o) => { asked.push(['launch', o]); throw new Error('made-up: no start'); },
  });
  const r = await look(`${base}/clean`, on('/usr/bin/google-chrome', '/pw/chrome-headless-shell'));
  assert.equal(r.browser, false);
  assert.deepEqual(asked.splice(0), [['find', undefined], ['launch', { shell: false }]], 'full Chrome is there: the shell is not asked for');
  await look(`${base}/clean`, on(null, '/pw/chrome-headless-shell'));
  assert.deepEqual(asked.splice(0), [['find', undefined], ['launch', { shell: true }]], 'no full Chrome: the shell');
  const none = await look(`${base}/clean`, { find: on(null, null).find });
  assert.equal(none.browser, false);
  assert.deepEqual(asked.splice(0), [['find', undefined], ['find', { shell: true }]], 'neither: no browser, after the shell was looked for');
});

test('the time cap stops it and says it got only part', { skip }, async () => {
  const r = await look(`${base}/clean`, { capMs: -1 });
  assert.equal(r.partial, true);
  assert.deepEqual(r.sizes, []);
});

const PHONE = [{ id: 'phone', width: 390, height: 844 }];

test('a page that paints late is waited for: its picture shows it, and no blank problem', { skip }, async () => {
  const out = path.join(dir, 'late');
  const r = await look(`${base}/late`, { dir: out, sizes: PHONE, dark: false });
  assert.deepEqual(r.problems, [], 'drawn within the wait');
  assert.ok(r.seconds >= 2, `the picture was taken after it painted (2 s after its load), not at the load: ${r.seconds} s`);
  assert.equal(r.pictures.length, 1);
});

test('a page that draws its frame first and its content later is shot once it stands still: the picture holds the content', { skip }, async () => {
  const out = path.join(dir, 'barfirst');
  const r = await look(`${base}/barfirst`, { dir: out, sizes: PHONE, dark: false });
  assert.deepEqual(r.problems, []);
  assert.equal(r.pictures.length, 1);
  assert.ok(r.pictures[0].height > 2000, `the picture was taken with the content (a page 2400 px tall), not over the bar: ${r.pictures[0].height} px`);
});

test('a page that never paints is a problem in plain words, and the card never says No problems found over it', { skip }, async () => {
  const { verdict } = await import('../../src/check/verdict.mjs');
  const { launchChrome } = await import('../../src/check/browser.mjs');
  // A counted trace of where the time went, said when the wait is not bounded (it was 38 s once, on one Windows runner).
  const t0 = Date.now();
  const trace = [];
  const mark = (what) => trace.push(`${what} ${Date.now() - t0}`);
  const launch = async () => {
    mark('launch');
    const b = await launchChrome();
    mark('launched');
    const timed = (name) => async (...a) => { const out = await b[name](...a); mark(name); return out; };
    return { ...b, viewport: timed('viewport'), goto: timed('goto'), close: timed('close') };
  };
  const r = await look(`${base}/never`, { sizes: [...PHONE, { id: 'wide', width: 1440, height: 900 }], paintMs: 1500, dark: false, launch });
  assert.deepEqual(r.problems.map((p) => p.text), ['The page stayed blank at phone size.', 'The page stayed blank at wide size.']);
  assert.ok(Date.now() - t0 < 15000, `the wait is bounded: ms from the start: ${trace.join(', ')}; the look said ${r.seconds} s`);
  const v = verdict(r);
  assert.equal(v.headline, '2 problems found.');
  assert.ok(!/No problems/.test(v.headline));
  const flat = await look(`${base}/flat`, { sizes: PHONE, paintMs: 800, dark: false });
  assert.deepEqual(flat.problems.map((p) => p.text), ['The page stayed blank at phone size.'], 'one flat colour of any colour, text the same colour included');
});

test('an app that draws only on a canvas, after its load, counts as drawn', { skip }, async () => {
  const r = await look(`${base}/canvas`, { sizes: PHONE, dark: false });
  assert.deepEqual(r.problems, []);
});

test('through the proxy: the first knock goes to the probe address, and the browser signs in once with the ticket first', async () => {
  const went = [];
  const knocked = [];
  const stand = { launch: async () => ({ on() {}, viewport: async () => {}, goto: async (u) => { went.push(u); }, evaluate: async (x) => (x === 'document.readyState' ? 'complete' : { sw: 390, iw: 390, h: 800, widest: [] }), shot: async () => Buffer.alloc(1), close: async () => {} }), sizes: [{ id: 'phone', width: 390, height: 844 }, { id: 'wide', width: 1440, height: 900 }], dark: false, paintMs: 0 };
  const fetchImpl = async (u) => (knocked.push(u), { status: 200, text: async () => 'ok' });
  const r = await look('http://localhost:8830/', { ...stand, enter: 'http://localhost:8830/__hoprig/enter?t=one', probe: 'http://localhost:5100/', fetchImpl });
  assert.equal(r.reached, true);
  assert.deepEqual(knocked, ['http://localhost:5100/'], 'the private address is not knocked without the sign-in');
  assert.deepEqual(went, ['http://localhost:8830/__hoprig/enter?t=one', 'http://localhost:8830/', 'http://localhost:8830/'], 'the ticket once, then the address at each size');
});

// The look through the real browsers of this computer, where it keeps both full Chrome and Playwright's headless
// shell: full Chrome where it is installed, the shell where none is (a made-up list of places with no full Chrome in
// it). The browser that answered is asked for its version, which must be the version the expected program itself
// prints, so a start that ignored the finder's stand-ins fails. The runner gives each test a home of its own, so the
// shell Playwright keeps is looked for in the person's own home (read only); skipped where none is kept, where its
// sandbox cannot be on, with no full Chrome, or where both print the same version (nothing to tell them apart by).
const keptShell = findShell({ home: os.userInfo().homedir, env: {} });
const fullChrome = CHROME_PATHS.find((p) => fs.existsSync(p));
const shellSkip = (!keptShell && 'no headless shell kept here (Playwright has not brought its browsers)')
  || (!sandboxEnv(keptShell) && 'the headless shell cannot have its sandbox on here (no trusted helper)')
  || (!fullChrome && 'no full Chrome here to compare with');
test('the look starts full Chrome where it is installed, and the headless shell only where none is; both find the planted faults', { skip: shellSkip, timeout: 180_000 }, async (t) => {
  const versionOf = (text) => (String(text).match(/\d+\.\d+\.\d+\.\d+/) || [null])[0];
  process.env.HOPRIG_SEAL_REAL = `${path.basename(keptShell)},${path.basename(fullChrome)}`; // seal: the look through both real browsers, at a site on 127.0.0.1 and nothing else, and each one's --version
  try {
    const expect = { full: versionOf(execFileSync(fullChrome, ['--version'], { encoding: 'utf8' })), shell: versionOf(execFileSync(keptShell, ['--version'], { encoding: 'utf8' })) };
    if (!expect.full || !expect.shell || expect.full === expect.shell) return t.skip(`the two cannot be told apart by their versions here: ${JSON.stringify(expect)}`);
    const through = async (name, places) => {
      const how = { home: os.userInfo().homedir, env: {}, ...places };
      const out = path.join(dir, `pick-${name}`);
      const ran = [];
      const launch = async (o) => {
        const b = await launchChrome(o, how);
        ran.push(versionOf((await (await fetch(`http://127.0.0.1:${b.port}/json/version`)).json()).Browser));
        return b;
      };
      const r = await lookReal(`${base}/faults`, { dir: out, find: (o) => findChrome({ ...o, ...how }), launch });
      assert.ok(r.browser && !r.partial, r.browserError);
      assert.equal(r.pictures.length, 6, 'three sizes, light and dark');
      return { ran, problems: r.problems };
    };
    const full = await through('full', {});
    assert.deepEqual(full.ran, [expect.full], 'full Chrome is installed: the look starts it, not the shell');
    const shell = await through('shell', { chromePaths: [] });
    assert.deepEqual(shell.ran, [expect.shell], 'no full Chrome: the look starts the headless shell');
    assert.deepEqual(shell.problems, full.problems);
    assert.ok(full.problems.length >= 3, JSON.stringify(full.problems));
  } finally {
    delete process.env.HOPRIG_SEAL_REAL; // seal: both browsers are done
  }
});
