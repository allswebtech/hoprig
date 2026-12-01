// The few pages the private proxy shows by itself (src/preview/proxy.mjs). Plain words, no project name, no address of
// the dashboard, no button: a stranger learns nothing from them. Each is a whole HTML page with no script.
// The one exception is the waiting page (waitingPage): shown only to the signed-in owner of a preview that is still
// starting, it names the project and carries one fixed script of ours (allowed by its hash, nothing else may run).
import crypto from 'node:crypto';
import { AGAIN_WORDS, buildingWords, duration, stateWords } from './words.mjs';

const page = (title, line) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<meta name="robots" content="noindex"><title>${title}</title>` +
  `<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px/1.5 system-ui,sans-serif;color:#222;background:#fff}` +
  `main{padding:24px;text-align:center;max-width:22em}@media (prefers-color-scheme:dark){body{color:#ddd;background:#111}}</style></head>` +
  `<body><main><p>${line}</p></main></body></html>`;

export const PRIVATE = 'This preview is private. Open it from your Hoprig.';
export const NOT_RUNNING = 'This preview is not running.';
export const NOT_ANSWERING = 'The preview did not answer.';
export const TOO_MANY = 'Too many tries. Open it from your Hoprig again in a few minutes.';

export const privatePage = () => page('Private', PRIVATE);
export const notRunningPage = () => page('Not running', NOT_RUNNING);
export const notAnsweringPage = () => page('Not answering', NOT_ANSWERING);
export const tooManyPage = () => page('Too many tries', TOO_MANY);
export const notFoundPage = () => page('Not found', 'Not found.');

/** The headers every page of ours carries: no cache, no script, framed only by the dashboard's origins (none: nobody). */
export const pageHeaders = (ancestors = []) => ({
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

/** The reserved route the waiting page asks: { state: 'starting' | 'ready' | 'stopped' } (src/preview/proxy.mjs). */
export const STATE_PATH = '/__hoprig/state';
export const WAIT_ASK_MS = 2000;

// The waiting page's one script: the sheet's own words (words.mjs, the same functions, so one source), the seconds
// counted on, and every 2 s a look at the state route; when it is not "starting" any more, ONE reload (the proxy then
// gives the app, or the page that says why not).
const WAIT_SCRIPT = `(() => {
const AGAIN_WORDS = ${JSON.stringify(AGAIN_WORDS)};
${duration.toString()}
${buildingWords.toString()}
${stateWords.toString()}
const m = document.getElementById('w');
const t0 = Date.now() - Number(m.dataset.s || 0) * 1000;
const about = m.dataset.a ? Number(m.dataset.a) : null;
const kind = m.dataset.k || null;
const put = (c, t) => { m.querySelector(c).textContent = t; };
const paint = () => {
  const n = Math.round((Date.now() - t0) / 1000);
  const w = stateWords({ state: 'starting', appKind: kind, seconds: n, about });
  put('.h', w.head);
  put('.l', w.line);
  put('.s', /so far/.test(w.line) ? '' : duration(n) + ' so far');
};
let done = false;
const ask = async () => {
  if (done) return;
  try {
    const r = await fetch('${STATE_PATH}', { cache: 'no-store', credentials: 'same-origin' });
    const j = r.ok ? await r.json() : null;
    if (done || (j && j.state === 'starting')) return;
    done = true;
    location.reload();
  } catch { /* asked again in 2 s */ }
};
setInterval(paint, 1000);
setInterval(ask, ${WAIT_ASK_MS});
})();`;
export const WAIT_SCRIPT_HASH = `sha256-${crypto.createHash('sha256').update(WAIT_SCRIPT).digest('base64')}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The page a signed-in owner gets for a preview that is still starting (a tab opened early, a bookmark, the frame
 * beside the chat): o { name (the project's folder name), kind (the runner's kind: 'flutter' says "Building the app"),
 * seconds (so far), about (the measured start here, or null) }. It sets no cookie and runs nothing of the project.
 */
export function waitingPage({ name = '', kind = null, seconds = 0, about = null } = {}) {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  const a = Number(about) > 0 ? Math.round(Number(about)) : null;
  const w = stateWords({ state: 'starting', appKind: kind, seconds: n, about: a });
  const so = /so far/.test(w.line) ? '' : `${duration(n)} so far`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${esc(name || 'Preview')} · starting</title>` +
    `<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px/1.5 system-ui,sans-serif;color:#222;background:#fff}` +
    `main{padding:24px;text-align:center;max-width:24em}.n{font-weight:600;margin:0 0 8px}.h{margin:0}.l,.s{margin:4px 0 0;color:#666}` +
    `@media (prefers-color-scheme:dark){body{color:#ddd;background:#111}.l,.s{color:#aaa}}</style></head>` +
    `<body><main id="w" data-s="${n}" data-a="${a ?? ''}" data-k="${esc(kind || '')}" aria-live="polite">` +
    `<p class="n">${esc(name)}</p><p class="h">${esc(w.head)}</p><p class="l">${esc(w.line)}</p><p class="s">${esc(so)}</p></main>` +
    `<script>${WAIT_SCRIPT}</script></body></html>`;
}

/** The waiting page's headers: no cache, a retry hint, only its own script (by hash) and its own state route. */
export const waitingHeaders = (ancestors = []) => ({
  ...pageHeaders(ancestors),
  'Retry-After': '2',
  'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src '${WAIT_SCRIPT_HASH}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
});
