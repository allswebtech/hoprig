// The dashboard's side of the private proxy (src/preview/proxy.mjs), as a server feature: { name, handle, close } and the
// proxy itself for the other parts of Preview (the runner and the address kinds):
//
//   GET /preview/go/<id>      the link behind Open: for the signed-in owner on this dashboard's own page, a one-time
//                             ticket and a redirect to the preview's own address (…/__hoprig/enter?t=…). A plain
//                             link, so that a phone's browser does not block it as a pop-up. A local preview (the
//                             computer itself) opens on the loopback name the page is NOT on, at its own proxy port.
//                             No such preview: the small page "This preview is not running." (a person reads it).
//                             Not signed in: a browser's page load goes to the sign-in page, which brings the person
//                             back to this link (login?back=/preview/go/<id>, made from the id only); anything else 401.
//   open(entry)               show a preview: starts the proxy's listener the first time (nothing listens before), then
//                             proxy.add(entry). entry: { id, origin, port, target?, ancestors? }; a local one
//                             { id, of, local: true, port } gets a listener of its own instead (proxy.local) → the entry
//   proxy                     stop(id), remove(id), has(id), ticket(id), frameBy(id, origin)
//   port()                    the proxy's port now (the address kinds put it in front of cloudflared); null when closed
//   configuredPort()          the fixed port of the settings (config "preview": { "port" }), 7435 when none is set
//
// The listener is the proxy's own, on this computer's loopback; it is never the dashboard's. A preview origin is never
// in the dashboard's allowed origins, so the dashboard still refuses a write or a socket that comes from a preview page
// (test/preview/proxyfeature.test.mjs pins it).
import { bearerOf } from '../machines/tokens.mjs';
import { isHttps, loopbackPeer, requestHost } from '../server/security.mjs';
import { store } from './store.mjs';
import { PreviewProxy } from './proxy.mjs';
import { notRunningPage, pageHeaders } from './pages.mjs';

export const DEFAULT_PORT = 7435;
const GO = /^\/preview\/go\/([A-Za-z0-9_-]{1,64})$/;
/** A page load of the browser (a link opened in a tab), not a script's request. */
const pageLoad = (req) => {
  const mode = req.headers['sec-fetch-mode'];
  if (mode !== undefined) return mode === 'navigate';
  return /text\/html/i.test(String(req.headers.accept || ''));
};

export function previewProxyFeature(ctx, opts = {}) {
  // status(id): how a preview stands (adapter.mjs proxyStatus): the proxy shows its waiting page while it starts
  // Each local preview's port is kept in the state folder (store.mjs), so it is the same after a restart when free.
  const proxy = opts.proxy || new PreviewProxy({ ...(opts.status ? { status: opts.status } : {}), keep: { get: (id) => store.localPort(id), set: (id, port) => store.setLocalPort(id, port) } });
  const cfg = () => (ctx.config ? ctx.config() : {});
  const configuredPort = () => {
    if (Number.isInteger(opts.port)) return opts.port;
    const p = cfg().preview && cfg().preview.port;
    return Number.isInteger(p) && p > 0 && p < 65536 ? p : DEFAULT_PORT;
  };
  let starting = null;
  let lastError = null; // why the listener could not be held at start (the Check and the page say it), else null
  /** The listener, started on first use. A held port is said in plain words. */
  const listening = () => {
    if (proxy.listening) return Promise.resolve();
    starting ||= proxy.listen(configuredPort()).then(
      () => {
        starting = null;
      },
      (e) => {
        starting = null;
        throw e.code === 'EADDRINUSE' ? new Error(`Port ${configuredPort()} is used by another program, so previews cannot start. Set another port in the settings ("preview": { "port": ... }).`) : e;
      },
    );
    return starting;
  };
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  /** The origin the owner's page is on: what may frame his preview. */
  const pageOrigin = (req) => {
    const trustProxy = (cfg().server || {}).trustProxy === true && loopbackPeer(req.socket && req.socket.remoteAddress);
    const host = requestHost(req, { trustProxy });
    return host ? `${isHttps(req, { trustProxy }) ? 'https' : 'http'}://${host}` : null;
  };

  return {
    name: 'preview-proxy',
    proxy,
    configuredPort,
    port: () => (proxy.listening ? proxy.port : null),
    error: () => lastError,
    // His own domain is on (opts.wanted): the wildcard rule sends the internet here, so Hoprig holds this port from the
    // start, not at the first preview. Nothing else may sit on it. Held by another program: said in error().
    start() {
      if (!(opts.wanted && opts.wanted())) return;
      return listening().then(() => { lastError = null; }, (e) => { lastError = e.message; });
    },
    /** The proxy's listener is up (started on first use) → its port: a random address's tunnel leads there. */
    async ready() {
      await listening();
      return proxy.port;
    },
    async open(entry) {
      if (entry && entry.local === true) await proxy.local(entry.id);
      else await listening();
      return proxy.add(entry);
    },
    async handle(req, res) {
      const m = GO.exec(String(req.url || '').split('?')[0]);
      if (!m) return false;
      if (req.method !== 'GET' && req.method !== 'HEAD') return false; // not this link: the dashboard's own 404
      if (!ctx.authed(req)) {
        if (pageLoad(req)) {
          res.writeHead(302, { Location: `/login?back=${encodeURIComponent(`/preview/go/${m[1]}`)}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          res.end();
        } else send(res, 401, { error: 'log in first' });
        return true;
      }
      // The owner's own page only: not a bearer token, not Tia's door, not another computer's relay.
      if (bearerOf(req) !== null || ctx.caller(req) !== 'page') {
        send(res, 403, { error: 'a preview opens from the owner\'s own page' });
        return true;
      }
      // A link he pressed is a navigation from the dashboard or from nothing (a typed or saved address). A script on a
      // page of another site, or of another preview on the same domain, is not him pressing.
      const site = req.headers['sec-fetch-site'];
      if (site !== undefined && site !== 'none' && site !== 'same-origin') {
        send(res, 403, { error: 'open a preview from the dashboard' });
        return true;
      }
      const trustProxy = (cfg().server || {}).trustProxy === true && loopbackPeer(req.socket && req.socket.remoteAddress);
      const url = proxy.ticket(m[1], { name: PreviewProxy.localName(requestHost(req, { trustProxy })) });
      if (!url) {
        res.writeHead(404, pageHeaders());
        res.end(req.method === 'HEAD' ? '' : notRunningPage());
        return true;
      }
      proxy.frameBy(m[1], pageOrigin(req));
      res.writeHead(302, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return true;
    },
    async close() {
      await proxy.close();
    },
  };
}
