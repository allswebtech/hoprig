// Several computers in one dashboard: the part the HTTP server calls.
//
// The server calls `handle(req, res)` at the top of every request and `upgrade(req, socket, head)` at the top of
// every WebSocket upgrade. Each resolves true when it answered, false when the server goes on as usual. After
// them, `authedByToken(req)` tells the server that a request came with a valid bearer token: such a request needs
// no cookie and no Origin check (it is not an ambient browser credential) and goes through the same validators.
//
// What a bearer token may reach: /api/* and /ws/term, except pairing, the token list, the machine list and relay
// (/m/..., so no chains: a machine never relays further), the password, login and logout.
//
// Routes answered here:
//   bearer or login  GET  /api/machine                       this computer: host name, OS, versions
//   bearer           POST /api/tokens/self/revoke            the token gives up its own right
//   login            GET  /api/joins, POST /api/joins { target } or { url, code, insecure, fingerprint } or { line, insecure }, POST /api/joins/<id>/leave
//                    POST /api/links/code, GET /api/links/code?id=  a code for a computer that connects by itself
//   link secret      POST /api/link/claim (the code instead), POST /api/link/leave, WebSocket /api/link
//                                                            this computer connecting by itself to another dashboard
//   no login         GET  /api/link/ca                       this hub's own certificate authority (public; hubcert.mjs)
//   no login         POST /api/pair/claim                    a pairing code for a token (rate-limited)
//   login            GET  /api/machines                      the other computers and their state
//                    POST /api/machine/label                 this computer's name next to the others
//                    GET  /api/machines/sessions             the sessions of every computer, in parallel
//                    GET  /api/machines/<name>/health        its health (health.mjs) through this hub's link, or since when it is not reached
//                    POST /api/machines/<name>/forward { gateway, confirm }, …/forward/stop, GET …/forward
//                                                            "Open its page": a forward on this computer's other loopback address to that gateway (forward.mjs)
//                    POST /api/machines/ssh                  add by SSH: { target, name?, label?, print? } (print, or hostKey:
//                                                            { now }: a print the owner compared, the owner's page only); an
//                                                            unknown or changed host key answers 422 with print and
//                                                            hostKey: { target, now, kept }
//                    POST /api/machines/url                  add by address + code: { url, code, name?, label? }
//                    POST /api/machines/ssh/key              add by SSH with a key file, step 1: { host, user, port, key, name?, label? }
//                                                            → { pending, name, target, print } (nothing logs in yet)
//                    POST /api/machines/ssh/key/confirm      step 2: { pending, print, confirm: <name> } → as /api/machines/ssh
//                    POST /api/machines/ssh/key/install      install there with that key: { pending, confirm: <name> }
//                                                            (the three: the owner's own page only, never Tia's door)
//                    GET  /api/machines/<name>/hostkey       a computer reached by SSH: { kept, now, same } prints (known: true
//                                                            for one added by a name ssh knows: ssh's own known-hosts)
//                    POST /api/machines/<name>/hostkey { print, confirm: <name> }   keep the key it shows now (the owner's page only)
//                    POST /api/machines/install              install hoprig there over SSH: { target, confirm: <target> }
//                                                            (a root login: 409 root-login, unless stayRoot: { sentence })
//                    GET  /api/machines/install?from=N       its output so far
//                    POST /api/machines/<name>/rename|test, POST /api/machines/<name>/remove { confirm: <name> }
//                    GET  /api/tokens, POST /api/tokens/<id>/revoke   who may control this computer
//                    POST /api/tokens/<id>/hub {hub}  the owner marks a token as his hub's (src/workspace/whomay.mjs)
//                    POST /api/pair/code, GET /api/pair/code?id=      a code for the page to show
//                    /m/<name>/api/*, /m/<name>/ws/term      relayed to that computer
//                    /m/<name>/<page or file>                this dashboard's own page (rewritten, see below)
import { RateLimiter } from '../server/auth.mjs';
import { meStatus } from '../server/devices.mjs';
import { sendJson } from '../server/compress.mjs';
import { createHub, HubError } from './hub.mjs';
import { JoinKeeper, joinByAddress, joinHub, leaveHub, loadJoined, publicJoined } from './join.mjs';
import { LinkHub, createLinkCode, linkCodeStatus } from './link.mjs';
import { saveConfig } from '../config.mjs';
import { hubCertificate, joinCommand } from './hubcert.mjs';
import { reachable } from '../addons/reach.mjs';
import { joinLine, parseJoinLine } from './joinline.mjs';
import { label as cleanLabel, machineName, tokenName } from './names.mjs';
import { claimCode, codeStatus, createCode, machineInfo } from './pairing.mjs';
import { OWNER_PAGE_HEADER, SELF_HEADER, errorBody, relayHttp, relayUpgrade, rejectUpgrade } from './relay.mjs';
import { SCREEN_PATH } from '../preview/screenwire.mjs';
import { getMachine } from './store.mjs';
import { keyAdder } from './keyadd.mjs';
import { installId } from '../server/installid.mjs';
import { Forwards, fromThisComputer } from './forward.mjs';
import { sshExtraOf } from './keys.mjs';
import { createHubMove } from './movehub.mjs';
import { NOTICE_PATH, applyNotice, cancelPending, followKeeper, followState, isHubToken, expectedNotOwn, markFollowed, regrantFor, stopFollowing } from './follow.mjs';
import { callJson } from './relay.mjs';
import { RAW_BODY, legEncrypted, relayLeg } from './legs.mjs';
import { LOOK_MS } from './health.mjs';
import { auditToken } from './tokenaudit.mjs';
import { neverClassOf } from '../assistant/door.mjs';
import { SHEET_STEP } from '../workspace/whomay.mjs';
import { backOpen, bearerOf, createToken, listTokens, markHub, machineBearerOf, revokeToken, touchToken, verifyToken } from './tokens.mjs';

const BODY_MAX = 64 * 1024;
// Changes that can take minutes on the computer (git, and large files in Files), and the reads that wait for the
// doctor's look online there or its operating system's update check (Health, its line, Setup's status: health.mjs
// LOOK_MS): the hub waits longer for them.
const SLOW = /^\/api\/workspace\/drop(\/check)?$|^\/api\/code\/git\/(commit|stage|unstage|discard)$|^\/api\/files\/(copy|move|trash|delete|pack|unpack)$|^\/api\/health(\/line)?$|^\/api\/pcsetup\/status$/;
const TOKEN = Symbol('hoprig.token');
// The preview routes that answer a preview's state (src/check/feature.mjs): relayed with this dashboard's address in it.
const PREVIEW_STATE = /^\/api\/preview(\/(start|stop|restart|reload|pick|recipe))?$/;
// The All previews list and its Stop and Stop all: each row with this dashboard's address in it, too.
const PREVIEW_LIST = /^\/api\/previews(\/(stop|stop-all))?$/;

// Never reachable with a token, even where the server has the route.
const TOKEN_FORBIDDEN = [/^\/api\/assistant(?!\/run$)(\/|$)/, /^\/api\/machine\/label$/, /^\/api\/(login|logout|me)(\/|$)/, /^\/api\/settings\/password$/, /^\/api\/herrights$/, /^\/api\/hersignin(\/|$)/, /^\/api\/pair(\/|$)/, /^\/api\/tokens(\/|$)/, /^\/api\/devices(\/|$)/, /^\/api\/machines(\/|$)/, /^\/api\/joins(\/|$)/, /^\/api\/links?(\/|$)/, /^\/api\/accounts(\/|$)/, /^\/api\/gateways\/defined(\/|$)/, /^\/api\/hubprov(?!\/push$)(\/|$)/, /^\/api\/move(\/|$)/, /^\/api\/follow(\/|$)/];
// The one token-list change a token may make: revoke itself (a hub that removes this computer gives its right back).
/** The page's choice for a root login: true, or { name, noAdmin } from its sheet; anything else is no. */
const workUserOf = (w) => (w === true ? true : w && typeof w === 'object' ? { ...(typeof w.name === 'string' ? { name: w.name } : {}), noAdmin: w.noAdmin === true } : false);

export const SELF_REVOKE = '/api/tokens/self/revoke';
/** The id of the machine token a request came with (after the gate let it in), or null: the owner's own login. */
export const tokenIdOf = (req) => (req && req[TOKEN] ? req[TOKEN].id : null);
// The hub's push of providers (hubprov/push) is open to every token: the route itself says hub-mark-missing for a token
// that early builds made, and the hub mends the mark. What only the present hub's token may reach although the group is closed: the follow notice, the two staging steps of a
// move, and the three routes of Claude sign-in (a hub opens the sign-in sheet of a computer it controls; only the link and
// the one-time code pass, the credentials file is made on that computer), and Take the address out with its way back
// (accounts.mjs ownerPress: only with the hub's page mark). Nothing else under /api/accounts.
const HUB_ONLY = /^\/api\/(follow\/(notice|cancel)|move\/(expect|receive|peer|handedover|withdraw)|accounts\/claude-login\/(start|code|cancel)|accounts\/own-endpoint\/(remove|restore))$/;
/** May a token reach `p`? `entry`: the stored token (without it the hub-only routes stay shut). */
// The back right (tokens.mjs backRight) reaches only these four, and only before its end; never /ws/term.
export const BACK_ONLY = /^\/api\/move\/back\/(ask|state|part|step)$/;
export const tokenMayReach = (p, entry = null, now = Date.now()) => {
  if (entry && entry.back) return BACK_ONLY.test(p) && backOpen(entry, now);
  return p === SELF_REVOKE || (p.startsWith('/api/') && ((!!entry && HUB_ONLY.test(p) && isHubToken(entry)) || !TOKEN_FORBIDDEN.some((re) => re.test(p))));
};

// The dashboard's own JSON answer (server/compress.mjs): a GET's carries its validator and is compressed from 1 kB.
const send = (res, status, body, headers = {}) => sendJson(res.req, res, status, JSON.stringify(body), headers);

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return reject(new HubError(415, 'send JSON'));
    if (Number(req.headers['content-length'] || 0) > BODY_MAX) return reject(new HubError(413, 'too large'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) {
        reject(new HubError(413, 'too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(b && typeof b === 'object' && !Array.isArray(b) ? b : {});
      } catch {
        reject(new HubError(400, 'invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Claude Code's version on this computer, looked up at most every 10 minutes and waited for at most 4 s. */
function claudeVersionLookup() {
  let cache = null;
  let pending = null;
  return async () => {
    if (cache && Date.now() - cache.at < 10 * 60_000) return cache.v;
    pending ||= import('../claudecode.mjs')
      .then((cc) => cc.claudeInfo())
      .then((i) => (cache = { at: Date.now(), v: i.installed || null }).v)
      .catch(() => null)
      .finally(() => (pending = null));
    return Promise.race([pending, new Promise((r) => setTimeout(() => r(cache ? cache.v : null), 4000).unref())]);
  };
}

/**
 * The machines feature for the server's feature list (server.mjs): built from the server's ctx. `trusted(req)` tells
 * the server a request came with a valid bearer token.
 */
export function machinesFeature(ctx, opts = {}) {
  const m = createMachines({ levelConfig: () => (ctx.config ? ctx.config() : {}), authed: ctx.authed, originOk: ctx.originOk, clientIp: ctx.clientIp, localState: ctx.state, fromSelf: (req) => ctx.caller?.(req) === 'self', ...opts });
  // start: the reverse tunnels of the hubs this computer joined, kept by the service (they survive reboots).
  return { name: 'machines', handle: m.handle, upgrade: m.upgrade, trusted: m.authedByToken, start: () => m.joins.start(), close: m.close, machines: m };
}

/**
 * How long Computers → Health waits for a linked computer's whole health: past the doctor's look online there
 * (health.mjs LOOK_MS, its steps at their limits one after the other; on macOS `softwareupdate -l` alone takes about
 * 30 s, kept an hour), so it asks for that look (hub.mjs health). A proxy in front of a public link (Cloudflare's)
 * gives a request 100 s: a look longer than that ends there with the proxy's error on the page. The rooms keep their
 * 5 s on the light answer (src/operator/rooms.mjs).
 */
export const HEALTH_READ_MS = 120_000;
/** How long the relay waits with nothing moving for a request that may take minutes there (SLOW, uploads). */
export const SLOW_IDLE_MS = 150_000;
// The relayed reads whose answer may wait for the doctor's look online there: the relay asks for that look
// (?look=online, health.mjs onlineFor) because it waits SLOW_IDLE_MS for them, past health.mjs LOOK_MS.
const LOOK_ONLINE = /^\/api\/health(\/line)?$/;

/** How long the relay lets a request to `path` there sit with nothing moving. */
export const relayIdleOf = (path, idleMs = 30_000) => (RAW_BODY.test(path) || SLOW.test(path) ? Math.max(SLOW_IDLE_MS, idleMs) : idleMs);
/** The query the relay sends for `path` there: `search` as the page sent it, with look=online for LOOK_ONLINE. */
export function relaySearch(path, search, idleMs = 30_000) {
  if (!LOOK_ONLINE.test(path) || relayIdleOf(path, idleMs) < LOOK_MS) return search;
  const q = new URLSearchParams(search);
  q.set('look', 'online');
  return `?${q}`;
}

/**
 * @param {object} o
 * @param {(req) => boolean} o.authed      the browser's login (cookie) is valid
 * @param {(req) => boolean} o.originOk    the request comes from this site (server's Origin check, with its proxy settings)
 * @param {(req) => string}  [o.clientIp]  the client address for the pairing rate limit
 * @param {() => Promise<object>} [o.localState]  this computer's /api/state, for the sessions of all computers
 * @param {object} [o.hub]                  a hub (createHub) or its options; tests pass fake ssh and timeouts here
 * @param {() => Promise<string|null>} [o.claudeVersion]
 * @param {number} [o.relayIdleMs]        how long a relayed request may sit with nothing moving
 */
export function createMachines({ levelConfig = () => ({}), levelBody = null, authed, originOk, clientIp = (req) => (req.socket && req.socket.remoteAddress) || 'unknown', localState = null, fromSelf = () => false, hub: hubOpt = {}, claudeVersion = claudeVersionLookup(), pairLimiter = new RateLimiter(), relayIdleMs = 30_000, join: joinOpt = {}, certOf: certStandIn = null, preview = null } = {}) {
  // Computers linked directly (link.mjs): their WebSocket, and the hub's local port for each while it is up.
  const links = new LinkHub({ clientIp, onFollowed: markFollowed, regrant: regrantFor, notOwn: expectedNotOwn, ...(hubOpt.link || {}) });
  // This hub's own certificate, for the join line: Caddy's authority as the link routes hand it out.
  // `certOf` (the demo, tests): a stand-in for what this hub's certificate is, without looking at a real one.
  const certOf = certStandIn || ((base) => hubCertificate(base, { root: () => links.authorityPem() }));
  const hub = typeof hubOpt.probe === 'function' ? hubOpt : createHub({ ownCert: async () => (reachable().url ? certOf(reachable().url) : null), ...hubOpt, onRemove: (m) => m.via === 'link' && links.drop(m.linkId), linkEncrypted: (id) => links.encrypted(id), linkLive: (id) => links.live(id) });
  const joinSsh = joinOpt.ssh || hubOpt.ssh || {};
  // The old hub's one duty after a move: the notices of the computers that have not followed (follow.mjs).
  const follow = followKeeper({ endpointOf: (m) => hub.endpoint(m), ssh: joinSsh, ...(hubOpt.follow || {}) });
  follow.start();
  const joins = new JoinKeeper({ ssh: joinSsh, ...joinOpt });
  // id: this install's id (src/server/installid.mjs), so a hub tells one dashboard reached two ways (hub.mjs idOf).
  const info = async () => ({ ...machineInfo(), id: installId(), claude: await claudeVersion() });
  // "Open its page" of a gateway on another computer: a forward on this computer's 127.0.0.1 (forward.mjs).
  const sshOf = hubOpt.ssh || {};
  const forwards = hubOpt.forwards || new Forwards({ ssh: Object.fromEntries(Object.entries({ sshBin: sshOf.sshBin, spawnImpl: sshOf.spawnImpl, env: sshOf.env }).filter(([, v]) => v !== undefined)), extraOf: sshExtraOf });
  // A preview that runs on a computer reached by SSH, opened from this dashboard's page: this dashboard's own private
  // proxy shows it through a forward on this computer's 127.0.0.1 to the program's port there (src/preview/hubopen.mjs).
  // One forward per preview (its name: <computer>-<preview id>); the same kind of forward as a gateway's above.
  const previewForwards = hubOpt.previewForwards || new Forwards({ ssh: Object.fromEntries(Object.entries({ sshBin: sshOf.sshBin, spawnImpl: sshOf.spawnImpl, env: sshOf.env }).filter(([, v]) => v !== undefined)), extraOf: (x) => sshExtraOf(x.of), onStop: (sid) => previewOf()?.dropped(sid) });
  const previewOf = () => (typeof preview === 'function' ? preview() : preview) || null;
  const previewWays = (m) => ({
    computer: m.name,
    ssh: m.via === 'ssh',
    forward: async (sid, port) => (await previewForwards.open({ name: sid, target: m.target, of: m }, 'preview', port, { pageHost: '[::1]' })).port,
    unforward: (sid) => previewForwards.stop(sid),
  });
  const stopPreviewForwards = (name) => {
    for (const sid of [...previewForwards.map.keys()]) if (sid.startsWith(`${name}-`)) previewForwards.stop(sid);
  };
  // The move to an ordinary user on a computer this hub reaches by SSH (movehub.mjs).
  const hubMove = hubOpt.move || createHubMove({ ssh: { env: sshOf.env, spawnImpl: sshOf.spawnImpl, sshBin: sshOf.sshBin }, extraOf: sshExtraOf, onSwitched: (name) => hub.tunnels?.close?.(name) });
  const keys = keyAdder({ addBySsh: (o) => hub.addBySsh(o), ssh: { env: (hubOpt.ssh || {}).env, spawnImpl: (hubOpt.ssh || {}).spawnImpl, sshBin: (hubOpt.ssh || {}).sshBin, keyscanBin: (hubOpt.ssh || {}).keyscanBin } });
  /** A change to a computer carries the name its confirmation showed: { confirm: <that computer> }, else a 400. */
  const confirmed = (b, name) => {
    if (typeof name !== 'string' || !name || b.confirm !== name) throw new HubError(400, `confirm it for that computer: send confirm with its name (${typeof name === 'string' ? name.slice(0, 64) : ''})`, { code: 'confirm' });
  };
  /** A step that only the owner's own page takes: never Tia's door (her requests carry the owner's login in-process). */
  const ownPage = (req) => {
    if (fromSelf(req)) throw new HubError(403, 'adding a computer with a key file is the owner\'s own step, on this computer\'s page', { code: 'owner-only' });
  };

  /** A request with a bearer token: answer it here when it must not go further, else mark it and let it pass. */
  function gate(req, p) {
    const entry = verifyToken(bearerOf(req));
    if (!entry) return { status: 401, body: { error: 'this computer does not accept that token (unknown or revoked)', code: 'token' } };
    if (!tokenMayReach(p, entry) && (p !== '/ws/term' || entry.back)) return { status: 403, body: { error: 'not allowed from another dashboard', code: 'token-forbidden' } };
    // Her relay carries her mark: what her own door never gives her (sign-in, credentials, opening out, pairing, deleting work, her rights) is refused here too, whatever the other dashboard let through.
    if (req.headers && req.headers[SELF_HEADER] === '1' && !['owner', null].includes(neverClassOf(p))) {
      const sheet = /^\/api\/workspace\/(drop|group\/remove|rules)(\/|$)/.test(p);
      return { status: 403, body: { error: sheet ? `that is ${SHEET_STEP}` : 'that is the owner\'s own step, never Tia\'s', code: 'her-never' } };
    }
    req[TOKEN] = entry;
    touchToken(entry.id);
    return null;
  }

  async function claim(req, res) {
    const ip = clientIp(req);
    const wait = pairLimiter.retryAfter(ip);
    if (wait > 0) return send(res, 429, { error: `Too many tries. Wait ${Math.ceil(wait / 60000)} min.` }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
    const b = await readJson(req);
    pairLimiter.fail(ip); // counted before the check, as for the login
    const name = tokenName(b.name) || 'another computer';
    if (!claimCode(b.code, name)) return send(res, 403, { error: 'wrong or expired code', code: 'bad-code' });
    pairLimiter.succeed(ip);
    const { id, token } = createToken(name, { hub: true }); // the owner made the code to add this computer to that hub
    return send(res, 200, { hoprig: 'pair', ...(await info()), token, tokenId: id });
  }

  // ---- routes behind the login: [method, regex, handler(req, match, query)] ----
  const routes = [
    ['GET', /^\/api\/machine$/, () => info()],
    ['GET', /^\/api\/machines$/, async (req, m, q) => ({ self: { ...(await info()), label: hub.hubLabel() }, hubName: hub.hubName, machines: await hub.list({ fresh: q.get('fresh') === '1' }) })],
    ['POST', /^\/api\/machine\/label$/, async (req) => {
      const b = await readJson(req);
      const l = cleanLabel(b.label);
      if (!l) throw new HubError(400, 'the name must be 1 to 40 characters on one line');
      saveConfig({ server: { machineLabel: l } });
      return { label: l };
    }],
    ['GET', /^\/api\/machines\/sessions$/, () => hub.sessions(localState)],
    ['GET', /^\/api\/machines\/([^/]+)\/health$/, async (req, m) => hub.health(m[1], { timeoutMs: HEALTH_READ_MS })],
    ['POST', /^\/api\/machines\/([^/]+)\/forward$/, async (req, m) => {
      const b = await readJson(req);
      if (fromSelf(req)) throw new HubError(403, 'a gateway\'s page is opened only by its owner, on the page', { code: 'owner-only' });
      confirmed(b, m[1]);
      const mm = getMachine(m[1]);
      if (!mm) throw new HubError(404, 'no such computer');
      // Only a browser on this computer can use a forward on its 127.0.0.1; elsewhere the page says what to do.
      if (!fromThisComputer(req)) throw new HubError(409, 'This page is not open on the computer this dashboard runs on, so a forward here would not reach your browser. Open the dashboard on that computer, or open the gateway\'s page on the computer it runs on.', { code: 'not-here' });
      if (mm.via !== 'ssh') throw new HubError(409, `${mm.label || mm.name} is not added by SSH, so this dashboard cannot open a forward to it. Open the gateway's page on ${mm.label || mm.name} itself.`, { code: 'no-forward' });
      if (typeof b.gateway !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(b.gateway)) throw new HubError(400, 'say which gateway');
      // Its port as that computer itself says it, never a port from the browser.
      let r;
      try {
        r = await callJson(await hub.endpoint(mm), { machine: mm.label || mm.name, path: '/api/gatewayhost', token: mm.token, timeoutMs: 15_000 });
      } catch (e) {
        const { status, body } = errorBody(mm.label || mm.name, e);
        throw new HubError(status, body.error, { code: body.code });
      }
      const g = r.status === 200 && r.json && Array.isArray(r.json.gateways) ? r.json.gateways.find((x) => x.id === b.gateway) : null;
      if (!g || !Number.isInteger(g.port) || g.port < 1 || g.port > 65535) throw new HubError(404, 'that computer has no such gateway');
      if (!g.running) throw new HubError(409, `${g.title} is not running on ${mm.label || mm.name}: start it first`, { code: 'not-running' });
      return { forward: await forwards.open(mm, g.id, g.port, { pageHost: req.headers.host }) };
    }],
    ['POST', /^\/api\/machines\/([^/]+)\/forward\/stop$/, async (req, m) => {
      await readJson(req);
      return { stopped: forwards.stop(m[1]) };
    }],
    ['GET', /^\/api\/machines\/([^/]+)\/forward$/, async (req, m) => {
      const mm = getMachine(m[1]);
      if (!mm) throw new HubError(404, 'no such computer');
      // ssh: a forward can be opened; any other way of linking: the page says in one sentence where to open its page.
      return { forward: forwards.status(m[1]), here: fromThisComputer(req), via: mm.via === 'ssh' ? 'ssh' : 'other' };
    }],
    ['POST', /^\/api\/machines\/ssh$/, async (req) => {
      const b = await readJson(req);
      // A key and its options come only through the key routes below. A host key the owner compared and chose on the
      // page (hostKey: { now }, or print: <it>, as the page sends it) is kept in ssh's own known-hosts: his own page
      // only, never Tia's door.
      const chosen = b.print !== undefined ? { now: b.print } : b.hostKey;
      if (chosen !== undefined) {
        ownPage(req);
        if (!chosen || typeof chosen.now !== 'string') throw new HubError(400, 'send the print the page showed', { code: 'print' });
      }
      return hub.addBySsh({ target: b.target, name: b.name, label: b.label, ...(chosen !== undefined ? { hostKey: { now: chosen.now } } : {}) });
    }],
    ['POST', /^\/api\/machines\/ssh\/key$/, async (req) => {
      ownPage(req);
      return keys.begin(await readJson(req));
    }],
    ['POST', /^\/api\/machines\/ssh\/key\/confirm$/, async (req) => {
      ownPage(req);
      return keys.finish(await readJson(req));
    }],
    // A changed host key: both prints, then the kept one replaced only on his press (the owner's own page only).
    ['GET', /^\/api\/machines\/([^/]+)\/hostkey$/, async (req, m) => {
      ownPage(req);
      return keys.hostKey(m[1]);
    }],
    ['POST', /^\/api\/machines\/([^/]+)\/hostkey$/, async (req, m) => {
      ownPage(req);
      const b = await readJson(req);
      confirmed(b, m[1]);
      const r = await keys.replaceHostKey(m[1], b);
      hub.tunnels.close(m[1]); // the next request connects anew, with the key now kept
      // A new tunnel starts here: it gets the wait an add gives one, not the short limit of a list.
      return { ...r, machine: await hub.probe(getMachine(m[1]), { fresh: true, timeoutMs: hub.tunnelWaitMs }) };
    }],
    ['POST', /^\/api\/machines\/ssh\/key\/install$/, async (req) => {
      ownPage(req);
      const b = await readJson(req);
      return keys.install(b, (target, o) => hub.install(target, { ...o, stayRoot: b.stayRoot, workUser: workUserOf(b.workUser) }));
    }],
    ['POST', /^\/api\/machines\/url$/, async (req) => hub.addByUrl(await readJson(req))],
    ['POST', /^\/api\/machines\/install$/, async (req) => {
      const b = await readJson(req);
      confirmed(b, b.target);
      return hub.install(b.target, { stayRoot: b.stayRoot, workUser: workUserOf(b.workUser) });
    }],
    ['GET', /^\/api\/machines\/install$/, async (req, m, q) => hub.installStatus(Math.max(0, Number(q.get('from')) || 0))],
    // Its move to an ordinary user: the look, the start (the owner's own page, with the computer's name), its lines.
    ['GET', /^\/api\/machines\/([^/]+)\/move$/, async (req, m) => hubMove.look(m[1])],
    ['POST', /^\/api\/machines\/([^/]+)\/move$/, async (req, m) => {
      const b = await readJson(req);
      if (fromSelf(req)) throw new HubError(403, 'the move to an ordinary user is the owner\'s own step, on this page', { code: 'owner-only' });
      confirmed(b, m[1]);
      try {
        return await hubMove.start(m[1], { noAdmin: b.noAdmin === true });
      } catch (e) {
        throw e instanceof hubMove.MoveError ? new HubError(e.status, e.message) : e;
      }
    }],
    ['GET', /^\/api\/machines\/([^/]+)\/move\/job$/, async (req, m, q) => hubMove.status(m[1], Math.max(0, Number(q.get('from')) || 0))],
    ['POST', /^\/api\/machines\/([^/]+)\/rename$/, async (req, m) => hub.rename(m[1], await readJson(req))],
    ['POST', /^\/api\/machines\/([^/]+)\/remove$/, async (req, m) => {
      confirmed(await readJson(req), m[1]);
      forwards.stop(m[1]);
      stopPreviewForwards(m[1]);
      return hub.remove(m[1]);
    }],
    // "Make like this computer": this hub's session defaults, Auto mode, bypass switch and rules text go to that computer
    // (level.mjs), over its token with the page mark. The owner's own page only, never Tia's door.
    ['POST', /^\/api\/machines\/([^/]+)\/level$/, async (req, m) => {
      if (fromSelf(req)) throw new HubError(403, 'Making a computer like this one is the owner\'s own step, on this computer\'s page', { code: 'owner-only' });
      await readJson(req);
      const mm = getMachine(m[1]);
      if (!mm) throw new HubError(404, 'no such computer');
      const { levelPayload, LEVEL_PATH } = await import('./level.mjs');
      const ep = await hub.endpoint(mm);
      const r = await callJson(ep, { machine: mm.label || mm.name, method: 'POST', path: LEVEL_PATH, body: levelBody ? levelBody() : levelPayload(levelConfig()), token: mm.token, headers: { [OWNER_PAGE_HEADER]: '1' }, timeoutMs: 15_000 });
      if (r.status === 404) throw new HubError(409, `${mm.label || mm.name} runs a Hoprig too old for this step. Update it there: hoprig update`);
      if (r.status !== 200 || !r.json) throw new HubError(r.status >= 400 && r.status < 500 ? r.status : 502, (r.json && r.json.error) || `${mm.label || mm.name} did not take the settings (HTTP ${r.status}).`);
      return { ok: true, left: r.json.left || [], said: r.json.said || [] };
    }],
    ['POST', /^\/api\/machines\/([^/]+)\/test$/, async (req, m) => {
      await readJson(req);
      const mm = getMachine(m[1]);
      if (!mm) throw new HubError(404, 'no such computer');
      return { machine: await hub.probe(mm, { fresh: true }) };
    }],
    // ---- this computer joining another dashboard (join.mjs) ----
    ['GET', /^\/api\/joins$/, async () => ({ joined: loadJoined().map((h) => publicJoined(h, joins.status(h.id))) })],
    ['POST', /^\/api\/joins$/, async (req) => {
      const b = await readJson(req);
      // By the one pasted line ("Link to my main Hoprig"), by address and code (the direct link), or by SSH.
      if (b.line !== undefined) {
        const p = parseJoinLine(b.line);
        if (!p) throw new HubError(400, 'paste the whole line your main Hoprig shows, like https://pc.example.com#join=K7QM-4XP2');
        Object.assign(b, { url: p.url, code: p.code, fingerprint: p.fingerprint });
      }
      const h = b.url !== undefined
        ? await joinByAddress(b.url, b.code, { keeper: joins, insecure: b.insecure === true, onPage: true, fingerprint: typeof b.fingerprint === 'string' && b.fingerprint.trim() ? b.fingerprint.trim() : null })
        : await joinHub(b.target, { keeper: joins, ssh: joinSsh });
      return { joined: publicJoined(h, joins.status(h.id)), replaced: h.replaced === true };
    }],
    // ---- "Add a computer that connects by itself": the code it types (link.mjs) ----
    ['POST', /^\/api\/links\/code$/, async (req) => {
      await readJson(req);
      // With the line to type there: the hub's address and, for a hub with its own certificate, its fingerprint.
      const c = createLinkCode();
      // How this computer is reached from anywhere: the set public address, else the public link's (reach.mjs).
      // `via` 'temporary': the address changes whenever Hoprig or the computer restarts, and a computer linked to it must be linked again.
      const { url: base, via } = reachable();
      const cert = base ? await certOf(base) : null;
      const made = cert ? joinCommand(base, c.code, cert) : { line: null, note: null };
      const { line } = made;
      let { note } = made;
      // A public link's address has Cloudflare's publicly trusted certificate: a failed self-check there only means
      // the address does not answer yet (a new one can take a moment), never that a fingerprint is needed.
      if ((via === 'temporary' || via === 'custom') && cert && cert.kind !== 'own') note = cert.kind === 'unknown' ? 'This address did not answer here yet; a new one can take a minute. If linking fails, show a new line in a minute.' : null;
      const pin = cert && cert.kind === 'own' ? cert.pin : null;
      return { ...c, url: cert ? base : null, via: cert ? via : null, certificate: cert ? cert.kind : null, fingerprint: pin, command: line, line: cert ? joinLine(base, c.code, pin) : null, note, why: cert && cert.kind === 'unknown' ? cert.why : null };
    }],
    ['GET', /^\/api\/links\/code$/, async (req, m, q) => {
      const st = linkCodeStatus(String(q.get('id') || ''));
      return typeof st === 'string' ? { status: st } : { status: 'claimed', by: st.by };
    }],
    ['POST', /^\/api\/joins\/([0-9a-f]{12})\/leave$/, async (req, m) => {
      await readJson(req);
      return leaveHub(m[1], { keeper: joins, ssh: joinSsh });
    }],
    ['GET', /^\/api\/tokens$/, async () => ({ tokens: listTokens() })],
    ['POST', /^\/api\/tokens\/([0-9a-f]{12})\/revoke$/, async (req, m) => {
      await readJson(req);
      const gone = revokeToken(m[1]);
      if (!gone.length) throw new HubError(404, 'no such token');
      return { revoked: gone };
    }],
    ['POST', /^\/api\/tokens\/([0-9a-f]{12})\/hub$/, async (req, m) => {
      const b = await readJson(req);
      if (!b || typeof b !== 'object' || Object.keys(b).some((k) => k !== 'hub') || typeof b.hub !== 'boolean') throw new HubError(400, 'send { "hub": true } or { "hub": false }');
      const t = markHub(m[1], b.hub);
      if (!t) throw new HubError(404, 'no such token');
      return { token: t };
    }],
    // Who has not followed the new hub yet, and Stop (the owner's own page only: never Tia's door).
    ['GET', /^\/api\/follow\/state$/, async () => followState()],
    ['POST', /^\/api\/follow\/stop$/, async (req) => {
      await readJson(req);
      ownPage(req);
      return stopFollowing();
    }],
    ['POST', /^\/api\/pair\/code$/, async (req) => {
      await readJson(req);
      return createCode();
    }],
    ['GET', /^\/api\/pair\/code$/, async (req, m, q) => {
      const s = codeStatus(String(q.get('id') || ''));
      return typeof s === 'string' ? { status: s } : { status: 'claimed', by: s.claimedBy };
    }],
  ];
  const OURS = /^\/api\/(machine|machines|tokens|pair|joins|links|follow)(\/|$)/;

  async function own(req, res, url, p) {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !originOk(req)) return send(res, 403, { error: 'cross-site request refused' });
    if (!authed(req)) return send(res, 401, { error: 'log in first' });
    for (const [method, re, fn] of routes) {
      const m = re.exec(p);
      if (m && method === req.method) return send(res, 200, await fn(req, m, url.searchParams));
    }
    return send(res, 404, { error: 'not found' });
  }

  /** /m/<name>/...: relay the API, answer login questions here, serve this dashboard's own page for the rest. */
  async function machinePath(req, res, url, name, rest) {
    if (!machineName(name)) return send(res, 404, { error: 'no such computer' });
    if (rest === '/api/me') {
      const ok = authed(req);
      return send(res, meStatus(ok, req), { authed: ok });
    }
    if (rest === '/api/login' || rest === '/api/logout' || rest === '/login') {
      // The login is this dashboard's own: hand the request to the server under its plain path.
      req.url = rest + url.search;
      return false;
    }
    if (!rest.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
      if (authed(req) && !getMachine(name)) return send(res, 404, { error: 'no such computer' });
      // The page for another computer is this dashboard's own page; its script sees /m/<name>/ in the address and
      // sends every API call there (web/lib.js BASE). So /m/<name>/app.js is just /app.js.
      req.url = (rest || '/') + url.search;
      return false;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !originOk(req)) return send(res, 403, { error: 'cross-site request refused' });
    if (!authed(req)) return send(res, 401, { error: 'log in first' });
    const m = getMachine(name);
    if (!m) return send(res, 404, { error: 'no such computer' });
    // A Setup job's password never crosses a plain leg (legs.mjs).
    const leg = await relayLeg(req, m, legEncrypted(m, (id) => links.encrypted(id)), { path: rest });
    if (leg.refused) return send(res, leg.refused.status, leg.refused.body);
    let ep;
    try {
      ep = await hub.endpoint(m);
    } catch (e) {
      const { status, body } = errorBody(m.label || name, e);
      req.resume();
      return send(res, status, body);
    }
    // A request of this dashboard's own (Tia's door) says so to the other computer: a browser's never can (relay.mjs).
    // The owner's own page (signed in, this site's origin for a change: checked above) says so too; Tia's never does.
    const headers = fromSelf(req) ? { ...leg.headers, [SELF_HEADER]: '1' } : { ...leg.headers, [OWNER_PAGE_HEADER]: '1' };
    // A preview's state names that computer's own address and Open link, which this browser cannot reach: this
    // dashboard puts its own in (src/preview/hubopen.mjs), and a missing address's one press is made here.
    const pv = previewOf();
    const host = req.headers.host;
    if (pv && rest === '/api/preview/address' && req.method === 'POST') {
      if (fromSelf(req)) throw new HubError(403, 'Preview is the owner\'s own page only');
      const b = await readJson(leg.req);
      if (!['setup-domain', 'random', 'install-tunnel', 'local'].includes(b.action)) throw new HubError(400, 'that is not something this takes');
      if (typeof b.chat !== 'string' || (b.at !== undefined && typeof b.at !== 'string')) throw new HubError(400, 'say which chat');
      const q = new URLSearchParams({ chat: b.chat, ...(b.at ? { at: b.at } : {}) });
      const r = await callJson(ep, { machine: m.label || name, path: `/api/preview?${q}`, token: m.token, headers, timeoutMs: 15_000 });
      if (r.status !== 200 || !r.json) return send(res, r.status || 502, r.json || { error: 'no answer' });
      if (r.json.state !== 'running') return send(res, 409, { error: 'The preview is not running.' });
      const done = await pv.act({ ...previewWays(m), host, st: r.json, action: b.action }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      return send(res, 200, { ...(await pv.view({ ...previewWays(m), host, st: r.json })), done: !!done.ok, ...(done.ok ? {} : { why: done.error || null }) }, { 'Cache-Control': 'no-store' });
    }
    const route = rest.split('?')[0];
    const rewrite = !pv ? null : PREVIEW_STATE.test(route) ? (st) => pv.view({ ...previewWays(m), host, st })
      : PREVIEW_LIST.test(route) ? async (j) => (j && Array.isArray(j.list) ? { ...j, list: await pv.rows({ ...previewWays(m), host, list: j.list }) } : j) : null;
    await relayHttp(leg.req, res, ep, { machine: m.label || name, path: rest + relaySearch(rest, url.search, relayIdleMs), token: m.token, headers, rewrite, idleMs: relayIdleOf(rest, relayIdleMs) });
    return true;
  }

  return {
    hub,
    follow,
    forwards,
    joins,
    links,
    table: routes, // its routes behind the login, read by the inventory test of what Tia can do (test/assistant/inventory.test.mjs)

    /** Resolves true when this module answered the request; false to let the server handle it. */
    async handle(req, res) {
      let url;
      try {
        url = new URL(req.url, 'http://x');
      } catch {
        return false; // the server answers "bad url"
      }
      const p = url.pathname;
      try {
        if (machineBearerOf(req) !== null) {
          const refused = gate(req, p);
          if (refused) {
            send(res, refused.status, refused.body);
            return true;
          }
          if (p === '/api/machine' && req.method === 'GET') {
            send(res, 200, await info());
            return true;
          }
          if (p === NOTICE_PATH) {
            // Only the present hub's token reaches this (gate); the notice itself is checked against the AI brain (follow.mjs).
            if (req.method !== 'POST') send(res, 405, { error: 'method not allowed' });
            else send(res, 200, await applyNotice(await readJson(req), { callerTokenId: req[TOKEN].id }));
            return true;
          }
          if (p === '/api/follow/cancel' && req.method === 'POST') {
            await readJson(req);
            send(res, 200, cancelPending()); // only the present hub's token reaches this (gate, HUB_ONLY)
            return true;
          }
          if (p === SELF_REVOKE && req.method === 'POST') {
            send(res, 200, { revoked: revokeToken(req[TOKEN].id) });
            return true;
          }
          auditToken(req, res, p, req[TOKEN]); // a change it makes goes into this computer's Activity log
          return false;
        }
        // The follow notice is for the present hub's token alone: a cookie (the page, Tia's door), a session or a script gets 403.
        if (p === NOTICE_PATH) {
          send(res, 403, { error: 'only the main computer sends this', code: 'token-forbidden' });
          return true;
        }
        // The direct link's public requests: the code (claim) and leaving, each proven by what they carry.
        if (await links.handle(req, res, p, readJson, send)) return true;
        if (p === '/api/pair/claim' && req.method === 'POST') {
          await claim(req, res);
          return true;
        }
        const mm = /^\/m\/([^/]+)(\/.*)?$/.exec(p);
        if (mm) {
          if (mm[2] === undefined) {
            res.writeHead(302, { Location: `/m/${machineName(mm[1]) ? mm[1] : ''}/` });
            res.end();
            return true;
          }
          const answered = await machinePath(req, res, url, mm[1], mm[2]);
          return answered !== false;
        }
        if (OURS.test(p)) {
          await own(req, res, url, p);
          return true;
        }
        return false;
      } catch (e) {
        const status = Number.isInteger(e.status) ? e.status : 500;
        if (status === 500) console.error(`${req.method} ${p}: ${e.message}`);
        if (!res.headersSent) {
          const extra = {};
          for (const k of ['code', 'installCommand', 'canInstall', 'pending', 'hostKey', 'print']) if (e[k] !== undefined) extra[k] = e[k];
          send(res, status, { error: e.message || 'server error', ...extra });
        } else res.end();
        return true;
      }
    },

    /** Resolves true when this module took the upgrade (relayed or refused it); false to let the server handle it. */
    async upgrade(req, socket, head) {
      let url;
      try {
        url = new URL(req.url, 'http://x');
      } catch {
        return false;
      }
      const p = url.pathname;
      if (machineBearerOf(req) !== null) {
        const refused = gate(req, p);
        if (refused) {
          rejectUpgrade(socket, refused.status, refused.status === 401 ? 'Unauthorized' : 'Forbidden', JSON.stringify(refused.body));
          return true;
        }
        // A terminal, or a device's screen of a preview (src/preview/screenfeature.mjs takes it from here).
        if (p !== '/ws/term' && !SCREEN_PATH.test(p)) {
          rejectUpgrade(socket, 403, 'Forbidden');
          return true;
        }
        return false;
      }
      // A linked computer's WebSocket: the link secret in a header is its only credential (no cookie, no Origin).
      if (p === '/api/link') return links.upgrade(req, socket, head);
      const mm = /^\/m\/([^/]+)(\/.*)?$/.exec(p);
      if (!mm) return false;
      if ((mm[2] !== '/ws/term' && !SCREEN_PATH.test(mm[2] || '')) || !machineName(mm[1])) {
        rejectUpgrade(socket, 404, 'Not Found');
        return true;
      }
      if (!originOk(req)) {
        rejectUpgrade(socket, 403, 'Forbidden');
        return true;
      }
      if (!authed(req)) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return true;
      }
      const m = getMachine(mm[1]);
      if (!m) {
        rejectUpgrade(socket, 404, 'Not Found');
        return true;
      }
      try {
        const ep = await hub.endpoint(m);
        await relayUpgrade(req, socket, head, ep, { machine: m.label || m.name, path: `${mm[2]}${url.search}`, token: m.token });
      } catch (e) {
        const { status, body } = errorBody(m.label || m.name, e);
        rejectUpgrade(socket, status, 'Bad Gateway', JSON.stringify(body));
      }
      return true;
    },

    /** True when handle()/upgrade() found a valid bearer token on this request. */
    authedByToken: (req) => !!(req && req[TOKEN]),

    close() {
      follow.stop();
      forwards.closeAll();
      previewForwards.closeAll();
      hub.close();
      joins.close();
      links.close();
    },
  };
}
