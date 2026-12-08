// What the program that is previewed sees, and what the browser gets back (the private proxy, src/preview/proxy.mjs).
// Pure rules, no network. An `entry` is { origin: 'https://<preview host>', port: <the dev server's port> }.
//
// To the program: Host is the local one (a dev server then needs no setting for the name it is shown under), Origin and
// Referer of the preview itself are the local ones, and nothing of Hoprig's goes with the request: not its cookies, not
// the forwarding headers a tunnel added, not Cloudflare's own. Nothing is added (no key, no token).
// To the browser: a redirect to the local address goes to the preview address, the app's own cookies stay on the
// preview host (no Domain), and only the dashboard may frame the page.

const LOCAL_NAMES = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'];
// Hoprig's own cookies: the dashboard's session and everything this feature makes.
const OURS = (name) => name === 'sid' || name.startsWith('hoprig_');
// A request header that is about one hop, not about the request. (`connection` and `upgrade` come back for a websocket.)
const HOP = new Set(['connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
// Who forwarded the request: a tunnel or a proxy in front of Hoprig. The program is told nothing of it.
const FORWARDING = new Set(['forwarded', 'via', 'x-real-ip', 'true-client-ip', 'cdn-loop', 'x-client-ip', 'x-original-forwarded-for']);

// The program's own port: `appPort` when the proxy reaches it through a forward (a preview of another computer, opened
// from the main computer: src/preview/hubopen.mjs), else the port it connects to. The program sees only its own.
export const appPortOf = (entry) => (Number.isInteger(entry.appPort) ? entry.appPort : entry.port);
const localOrigin = (entry) => `http://localhost:${appPortOf(entry)}`;
const hostOf = (origin) => {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
};

/** The cookie header without Hoprig's cookies ('' when nothing of the app's is left). */
export function stripOurCookies(header) {
  return String(header || '')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !OURS(p.slice(0, Math.max(p.indexOf('='), 0) || p.length).trim()))
    .join('; ');
}

/** True when `value` (an Origin or a Referer) is the preview's own address. */
const isOwn = (value, entry) => typeof value === 'string' && hostOf(value) === hostOf(entry.origin) && /^https?:\/\//i.test(value);

/**
 * The headers of a request to the program. `headers`: Node's (lower case). With `upgrade`, the websocket's own
 * connection headers stay.
 */
export function requestHeaders(headers, entry, { upgrade = false } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k === 'host' || k === 'cookie') continue;
    if (k.startsWith('x-forwarded-') || k.startsWith('cf-') || k.startsWith('x-hoprig-') || FORWARDING.has(k)) continue;
    if (HOP.has(k)) continue;
    out[k] = v;
  }
  if (upgrade) {
    out.connection = 'Upgrade';
    out.upgrade = 'websocket';
  }
  out.host = `localhost:${appPortOf(entry)}`;
  const jar = stripOurCookies(Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie);
  if (jar) out.cookie = jar;
  if (isOwn(out.origin, entry)) out.origin = localOrigin(entry);
  if (isOwn(out.referer, entry)) {
    try {
      const u = new URL(out.referer);
      out.referer = `${localOrigin(entry)}${u.pathname}${u.search}`;
    } catch {
      delete out.referer;
    }
  }
  return out;
}

/** A Location that points at the program's own local address, as the preview address; anything else as it is. */
export function rewriteLocation(value, entry) {
  if (typeof value !== 'string') return value;
  const m = /^(?:https?:)?\/\/(\[[0-9a-f:]+\]|[^/:?#]+):(\d+)(.*)$/is.exec(value) || /^(?:https?:)?\/\/(\[[0-9a-f:]+\]|[^/:?#]+)()(.*)$/is.exec(value);
  if (!m || !LOCAL_NAMES.includes(m[1].toLowerCase()) || Number(m[2]) !== appPortOf(entry)) return value;
  const rest = m[3] || '';
  return `${entry.origin}${rest.startsWith('/') || !rest ? rest || '/' : `/${rest}`}`;
}

// A Flutter debug web server (DWDS) writes into the app's bootstrap script the full address its debug client connects
// to, made from the Host it was asked under: localhost:<dev port>, as requestHeaders sets it (one Host for every page,
// so every page is one app to the tool). A page that cannot reach that address (a phone through the domain) never runs
// the app's main and no restart reaches it. The address is made the page's own (location.host): its debug client then
// connects through this proxy, as the page does. Proven on a real flutter run with a page that cannot reach it.
const DWDS_LINK = /(window\.\$dwdsDevHandlerPath = )"(ws|http)s?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)(\/[^"]*)"/;
export const DEBUG_LINK_MAX = 8 * 1024 * 1024;
/** May the answer to `pathname` carry the debug client's address (the bootstrap script DWDS writes it into)? */
export const mayCarryDebugLink = (pathname) => String(pathname).endsWith('.bootstrap.js');
/** The script with the debug client's address made the page's own; anything else as it is. */
export function debugLinkHere(js, entry) {
  return String(js).replace(DWDS_LINK, (all, set, scheme, port, rest) => (Number(port) !== appPortOf(entry) ? all : `${set}(location.protocol === "https:" ? "${scheme}s:" : "${scheme}:") + "//" + location.host + ${JSON.stringify(rest)}`));
}

const cookieName = (c) => c.slice(0, c.indexOf('=') < 0 ? c.length : c.indexOf('=')).trim();
// A cookie of the app, without Domain: it then belongs to the preview host only.
const withoutDomain = (c) => c.split(';').filter((p, i) => i === 0 || !/^\s*domain\s*=/i.test(p)).join(';');

/**
 * The headers of the answer. `ancestors`: the origins that may frame the page (the dashboard's own), none by default.
 * The answer is built from Node's `headers` (a Set-Cookie is a list).
 */
export function responseHeaders(headers, entry, { ancestors = [] } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (HOP.has(k)) continue;
    out[k] = v;
  }
  if (out.location !== undefined) out.location = rewriteLocation(out.location, entry);
  const cors = out['access-control-allow-origin'];
  if (typeof cors === 'string' && [`http://localhost:${appPortOf(entry)}`, `http://127.0.0.1:${appPortOf(entry)}`].includes(cors.toLowerCase())) out['access-control-allow-origin'] = entry.origin;
  if (out['set-cookie'] !== undefined) {
    const list = (Array.isArray(out['set-cookie']) ? out['set-cookie'] : [out['set-cookie']]).filter((c) => !OURS(cookieName(c))).map(withoutDomain);
    if (list.length) out['set-cookie'] = list;
    else delete out['set-cookie'];
  }
  // Framing: the app's own frame-ancestors is its choice. Otherwise only the dashboard's origins may frame the page.
  const csp = out['content-security-policy'];
  const own = (Array.isArray(csp) ? csp.join(',') : csp || '').toLowerCase().includes('frame-ancestors');
  if (!own) {
    delete out['x-frame-options'];
    const ours = `frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`;
    out['content-security-policy'] = csp ? [...(Array.isArray(csp) ? csp : [csp]), ours] : ours;
  }
  return out;
}
