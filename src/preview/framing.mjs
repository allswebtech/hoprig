// Whether a running preview can be shown in the pane beside the chat (design B, sections 4 and 5), from the headers of
// its own first page. The private proxy lets the dashboard frame a page whose app says nothing about framing (it drops
// X-Frame-Options and adds frame-ancestors for the dashboard's origins: rewrite.mjs); an app's own frame-ancestors is
// its choice and is left alone. The local address goes to the dev server straight, so there its X-Frame-Options counts
// too. A page that refuses gets the design's words and Open in a new tab in the pane, never an empty box.
import http from 'node:http';

const lower = (v) => String(v || '').toLowerCase();

/**
 * 'refused' or 'allowed' for the answer headers `headers` (Node's: names in lower case). `direct`: the page opens the dev
 * server straight (no proxy); `origin`: the dashboard page's origin, which an app's own frame-ancestors may name.
 */
export function framing(headers, { direct = false, origin = null } = {}) {
  const csp = headers['content-security-policy'];
  const rules = (Array.isArray(csp) ? csp : csp ? [csp] : [])
    .flatMap((p) => String(p).split(/[;,]/))
    .map((d) => d.trim())
    .filter((d) => /^frame-ancestors(\s|$)/i.test(d));
  if (rules.length) {
    // Every policy must let the dashboard in: a wildcard, its scheme, or its exact origin.
    const o = lower(origin);
    const scheme = o ? `${o.split(':')[0]}:` : null;
    const lets = (d) => d.split(/\s+/).slice(1).map(lower).some((x) => x === '*' || (o && (x === o || x === scheme || x === `${o}/`)));
    return rules.every(lets) ? 'allowed' : 'refused';
  }
  // Without frame-ancestors the old header decides, where the browser sees it (the proxy removes it).
  if (direct && headers['x-frame-options'] !== undefined) return 'refused';
  return 'allowed';
}

/** The headers of the dev server's first page on 127.0.0.1 (else ::1) port `port`, or null when nothing answers. */
export async function frameHeaders(port, { timeout = 2000 } = {}) {
  const one = (host) =>
    new Promise((resolve) => {
      const q = http.get({ host, port, path: '/', timeout, headers: { accept: 'text/html' }, agent: false }, (r) => {
        r.destroy();
        resolve(r.headers);
      });
      q.once('error', () => resolve(null));
      q.once('timeout', () => (q.destroy(), resolve(null)));
    });
  return (await one('127.0.0.1')) || (await one('::1'));
}
