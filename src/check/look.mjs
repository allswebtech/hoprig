// The Check's look at a running site: opens the address in a headless browser of its own at three sizes, takes a
// picture of each (and of the dark theme where it differs), and collects what code can decide: the page answers, page
// errors, failed requests, sideways scrolling. It presses nothing and fills nothing in (that could change data), and
// follows no links (a later lane). It uses no model.
//
// look(address, o) → { reached, status, problems: [{ kind, size?, text }], sizes (looked at), pictures: [{ size, theme,
// file, width, height }], darkFound, browser, partial, privateAddress, seconds }
// The address is the dev server's own on a loopback name (the one the sheet's Open uses, src/check/feature.mjs): no
// cookie, no proxy, no tunnel between. Pictures are WebP
// files written to o.dir.
import fs from 'node:fs';
import path from 'node:path';
import { isBlank, isSteady } from './blank.mjs';
import { findChrome, launchChrome } from './browser.mjs';

export const SIZES = [
  { id: 'phone', width: 390, height: 844 },
  { id: 'tablet', width: 768, height: 1024 },
  { id: 'wide', width: 1440, height: 900 },
];
export const CAP_MS = 90_000;
// After its load a page gets this long to draw something that is not one flat colour (a Flutter web app draws on a
// canvas a few seconds after the load). Still flat then: a problem, never "No problems found" over a white picture.
export const PAINT_MS = 10_000;
const PAINT_EVERY_MS = 250;
// Drawn is not done: a page shows its frame (a bar) before its content. The picture is taken once two pictures this far
// apart are the same (blank.mjs isSteady) and not blank; a page that never stands still (an animation) at PAINT_MS.
export const STEADY_MS = 400;
export const PRIVATE_MARK = 'This preview is private';
/** Whether the look asks for the headless shell: only where the finder (`find`, findChrome) finds no full Chrome. Set up's browser kit asks the same (pcsetup/browserkit.mjs). */
export const lookTakesShell = (find = findChrome) => !find();
const SCREENS_MAX = 5; // a picture is the whole page up to five screens tall

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const originOf = (u) => {
  try {
    return new URL(u).origin;
  } catch {
    return '';
  }
};
const where = (url, line) => {
  try {
    const u = new URL(url);
    return `${u.pathname.split('/').filter(Boolean).pop() || '/'}:${Number(line) + 1}`;
  } catch {
    return '';
  }
};
const clip = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** One plain request for the page itself: { status } or { error }. */
async function answers(address, { fetchImpl = fetch, ms = 15_000 } = {}) {
  try {
    const res = await fetchImpl(address, { redirect: 'manual', signal: AbortSignal.timeout(ms) });
    return { status: res.status, text: (await res.text()).slice(0, 4000) };
  } catch (e) {
    return { error: clip((e && e.cause && e.cause.code) || (e && e.message) || 'no answer', 80) };
  }
}

// Runs in the page: how wide it is and the widest elements that stick out past the screen.
const MEASURE = `(() => {
  const iw = window.innerWidth;
  const sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/)[0] : (e.id ? '#' + e.id : ''));
  const wide = [];
  if (sw > iw + 1) for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.right > iw + 1) wide.push([Math.round(r.right), name(e)]);
  }
  wide.sort((a, b) => b[0] - a[0]);
  const seen = [];
  for (const [, n] of wide) if (!seen.includes(n)) seen.push(n);
  return { iw, sw, h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0), widest: seen.slice(0, 2) };
})()`;

/** Collects the page's errors and failed requests for one load, from the browser's own events. */
function collector(origin) {
  const out = { errors: [], requests: [] };
  const sent = new Map();
  const on = (j) => {
    const p = j.params || {};
    if (j.method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails || {};
      const first = String((d.exception && d.exception.description) || d.text || 'error').split('\n')[0];
      out.errors.push(clip(`${first} (${where(d.url || '', d.lineNumber)})`.replace(' ()', '')));
    } else if (j.method === 'Runtime.consoleAPICalled' && p.type === 'error') {
      const f = p.stackTrace && p.stackTrace.callFrames && p.stackTrace.callFrames[0];
      const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      out.errors.push(clip(`${text} (${f ? where(f.url, f.lineNumber) : ''})`.replace(' ()', '')));
    } else if (j.method === 'Network.requestWillBeSent') {
      sent.set(p.requestId, { method: p.request.method, url: p.request.url });
    } else if (j.method === 'Network.responseReceived' && p.response.status >= 400) {
      const s = sent.get(p.requestId) || { method: 'GET', url: p.response.url };
      out.requests.push({ method: s.method, url: s.url, answered: p.response.status });
    } else if (j.method === 'Network.loadingFailed' && !p.canceled && !['WebSocket', 'EventSource'].includes(p.type)) {
      const s = sent.get(p.requestId);
      if (s) out.requests.push({ method: s.method, url: s.url, failed: p.errorText || 'it did not complete' });
    }
  };
  return { out, on, origin };
}

const requestText = (r, origin) => {
  let u = r.url;
  const same = originOf(r.url) === origin;
  try {
    const x = new URL(r.url);
    u = same ? `${x.pathname}${x.search}` : `${x.origin}${x.pathname}`;
  } catch { /* keep the address as it is */ }
  const what = r.failed ? `did not complete (${clip(r.failed, 60)})` : `answered ${r.answered}`;
  return `Request failed: ${r.method} ${clip(u, 100)} ${what}${same ? '' : ' (another site)'}.`;
};
const isFavicon = (r) => /\/favicon\.ico(\?|$)/.test(r.url); // a dev server without one is not a problem of the site

/**
 * o: { dir (where the pictures go), publicAddress (his domain or random address, to test that it is private), sizes,
 * dark (default true), capMs, launch and find (stand-ins for the browser module), fetchImpl,
 * enter (a one-time sign-in address of the private proxy: the browser loads it once, first; its cookie opens `address`),
 * probe (the address of the first knock, when `address` itself is private: the dev server under the proxy's Host) }
 */
export async function look(address, o = {}) {
  const started = Date.now();
  const cap = o.capMs ?? CAP_MS;
  const sizes = o.sizes || SIZES;
  const r = { reached: false, status: null, problems: [], sizes: [], pictures: [], darkFound: false, browser: true, partial: false, privateAddress: null, seconds: 0 };
  const origin = originOf(address);
  const first = await answers(o.probe || address, o);
  if (first.error || !first.status) {
    r.seconds = Math.round((Date.now() - started) / 100) / 10;
    return r; // nothing answers: "Could not check: the preview is not running."
  }
  r.reached = true;
  r.status = first.status;
  if (first.status >= 400) r.problems.push({ kind: 'page', text: `The page itself answered ${first.status}.` });

  if (o.publicAddress) {
    const pub = await answers(o.publicAddress, o);
    r.privateAddress = pub.error ? 'unreachable' : pub.status === 401 || pub.status === 403 || (pub.text || '').includes(PRIVATE_MARK) ? 'ok' : 'open';
    if (r.privateAddress === 'open') r.problems.push({ kind: 'open', text: 'Your address opens without signing in: anyone with it can see your unfinished site.' });
  }

  // Full Chrome where one is installed, as before: on some pages the headless shell finds other problems (measured: it
  // asks for no declared icon or manifest, has no WebGL, and its page counts as focused). The shell
  // (src/check/browser.mjs) only where no full Chrome is, so the look runs there too.
  const find = o.find || findChrome;
  const shell = lookTakesShell(find);
  const hasBrowser = o.launch ? true : !shell || !!find({ shell: true });
  if (!hasBrowser) {
    r.browser = false;
    r.seconds = Math.round((Date.now() - started) / 100) / 10;
    return r;
  }
  let b;
  try {
    b = await (o.launch || launchChrome)({ shell });
  } catch (e) {
    r.browser = false;
    r.browserError = clip(e && e.message, 200);
    r.seconds = Math.round((Date.now() - started) / 100) / 10;
    return r;
  }
  const seen = new Set(); // one line for the same error or request at every size
  const add = (p) => {
    if (!seen.has(p.text)) {
      seen.add(p.text);
      r.problems.push(p);
    }
  };
  try {
    if (o.dir) fs.mkdirSync(o.dir, { recursive: true });
    if (o.enter) await b.goto(o.enter, 400); // signed in to the private proxy: its cookie is in this browser now
    for (const size of sizes) {
      if (Date.now() - started > cap) {
        r.partial = true;
        break;
      }
      const c = collector(origin);
      b.on(c.on);
      await b.viewport(size.width, size.height, { theme: 'light' });
      await b.goto(address, 400);
      for (let i = 0; i < 30; i++) {
        if ((await b.evaluate('document.readyState')) === 'complete') break;
        await sleep(300);
      }
      // Drawn and still? A picture of the screen that is not one flat colour (the picture itself: canvas apps too) and
      // the same as the one STEADY_MS before it, asked until PAINT_MS (or the time cap) runs out.
      const paintUntil = Math.min(Date.now() + (o.paintMs ?? PAINT_MS), started + cap);
      let last = await b.shot({ format: 'png' });
      let blank = isBlank(last);
      while (Date.now() < paintUntil) {
        await sleep(blank ? PAINT_EVERY_MS : STEADY_MS);
        const now = await b.shot({ format: 'png' });
        const wasDrawn = !blank;
        blank = isBlank(now);
        const steady = wasDrawn && !blank && isSteady(last, now);
        last = now;
        if (steady) break;
      }
      if (blank) add({ kind: 'blank', size: size.id, text: `The page stayed blank at ${size.id} size.` });
      await sleep(800); // what the page asks for once it has loaded
      const m = await b.evaluate(MEASURE);
      for (const e of c.out.errors) add({ kind: 'error', size: size.id, text: `Page error: ${e}.`.replace(/\.\.$/, '.') });
      for (const q of c.out.requests.filter((x) => !isFavicon(x))) add({ kind: 'request', size: size.id, text: requestText(q, origin) });
      if (m.sw > m.iw + 1) add({ kind: 'sideways', size: size.id, text: `Scrolls sideways ${size.id === 'wide' ? 'on a wide screen' : `on a ${size.id}`}: the page is ${m.sw} px wide on a ${m.iw} px screen${m.widest.length ? ` (widest: ${m.widest.join(', ')})` : ''}.` });
      r.sizes.push(size.id);
      const height = Math.min(Math.max(m.h, size.height), size.height * SCREENS_MAX);
      const shot = async () => b.shot({ format: 'webp', quality: 70, clip: { x: 0, y: 0, width: size.width, height } });
      const light = await shot();
      if (o.dir) {
        const file = `${size.id}-light.webp`;
        fs.writeFileSync(path.join(o.dir, file), light);
        r.pictures.push({ size: size.id, theme: 'light', file, width: size.width, height });
      }
      if (o.dark !== false) {
        await b.viewport(size.width, size.height, { theme: 'dark' });
        await sleep(400);
        const dark = await shot();
        if (!dark.equals(light)) {
          r.darkFound = true;
          if (o.dir) {
            const file = `${size.id}-dark.webp`;
            fs.writeFileSync(path.join(o.dir, file), dark);
            r.pictures.push({ size: size.id, theme: 'dark', file, width: size.width, height });
          }
        }
      }
    }
  } catch (e) {
    r.partial = true;
    r.browserError = clip(e && e.message, 200);
  } finally {
    await b.close().catch(() => {});
  }
  r.seconds = Math.round((Date.now() - started) / 100) / 10;
  return r;
}
