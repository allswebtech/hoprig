// The few pages the private proxy shows by itself (src/preview/proxy.mjs). Plain words, no project name, no address of
// the dashboard, no button: a stranger learns nothing from them. Each is a whole HTML page with no script.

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
