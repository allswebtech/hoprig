// The Preview button's server side for what lane 5 (the page) and lane 13 (the Check) need, as a feature (design B):
// { name, routes, close }.
//
//   GET  /api/preview?chat=<id>              the chat's project: state (none, starting, running, stopped, failed), the
//                                            address to open and its kind, the kinds offered, the start words (command,
//                                            guess, needCommand), one-line reason and the last lines of output, the
//                                            last Check's one line
//   POST /api/preview/start { chat, command? }   start it (command: the words he typed, kept for this folder)
//   POST /api/preview/stop  { chat }             stop it
//   POST /api/preview/check { chat }             the Check (src/check/look.mjs): pictures at three sizes, page errors,
//                                            failed requests, sideways scroll; and the project's rows of `hoprig check`
//                                            (src/check/index.mjs projectRows: its tools in the box after his yes, and
//                                            for a public website the site rows over this preview); one at a time per
//                                            computer, a second press waits; the result is kept (the last 10 per project)
//   GET  /api/preview/check?chat=<id>        the last Check of the chat's project, or null
//   GET  /api/preview/check/<id>/<file>      one picture (WebP) of a kept Check
//
// The owner's own page only, for every route: a bearer token of any kind and the assistant's door are refused. The
// project is the chat's own folder, looked up by the chat's id; no path from the browser is used.
// The start, stop and state come from `previews`: the runner's adapter (src/preview/adapter.mjs: state(dir), start(dir,
// { command }), stop(dir), portOf(dir)), given by a function so that the order of the features does not matter. The state
// may carry `ask` ({ kind: 'confirm', text, seen, dir }): the project's own start words wait for his yes, which the page
// sends to POST /api/preview/command. A typed command goes through the adapter, which keeps it as that route does. The
// address to open comes from `addressOf` (the three kinds of lanes 3 and 4 plug in there).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bearerOf } from '../machines/tokens.mjs';
import { otherLoopback } from '../machines/forward.mjs';
import { stateDir } from '../paths.mjs';
import { look as realLook } from './look.mjs';
import { lastLine, verdict } from './verdict.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const KEEP = 10; // checks kept per project
const FILE_RE = /^(phone|tablet|wide)-(light|dark)\.webp$/;
const ID_RE = /^[0-9a-f]{22}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const TOOLS_MS = 3 * 60_000; // a tool's run in the box for the Check, which a person waits on

/**
 * The project's rows of `hoprig check` as the Check says them: a failed row's places are problems ("site: index.html: no
 * title"), a row not checked is a note, the rows that passed one note.
 */
export function rowsWords(rows) {
  const problems = [];
  const more = [];
  for (const r of rows) {
    if (r.state === 'failed') for (const p of r.places || []) problems.push({ kind: r.id, text: `${r.id}: ${p}` });
    else if (r.state === 'notchecked') more.push(`${r.id}: not checked: ${r.why}`);
  }
  const ok = rows.filter((r) => r.state === 'passed').map((r) => r.id);
  if (ok.length) more.push(`Also passed: ${ok.join(', ')}.`);
  return { problems, more };
}

/** The host name of a Host header: no port. */
export const hostName = (h) => String(h || '').toLowerCase().replace(/^(\[[^\]]*\]|[^:]*)(:\d+)?$/, '$1');

/**
 * Which address kind the sheet picks when the dashboard page is at `pageHost` (design B, section 2): this computer on a
 * loopback name, the owner's own domain when the page is on it, a random address on the temporary link, else none (he
 * is asked) unless random addresses are turned on.
 */
export function defaultKind(pageHost, { customHost = null, randomOn = false } = {}) {
  const h = hostName(pageHost);
  if (LOOPBACK.has(h)) return 'computer';
  if (customHost && h === hostName(customHost)) return 'domain';
  if (h.endsWith('.trycloudflare.com')) return 'random';
  return randomOn ? 'random' : null;
}

/** The kinds the sheet may show, each with whether it works now: `this computer` only for a page on this computer. */
export function kindsFor(pageHost, extra = []) {
  const here = LOOPBACK.has(hostName(pageHost));
  return [{ id: 'computer', label: 'This computer', offered: here }, ...extra];
}

/**
 * o: { chat (the chat feature: recordOf), previews (the adapter, or a function that gives it), look, dir (where Checks are
 * kept), addressOf, publicAddressOf, now, box (a function that gives the box; default the product's), rows (o for
 * projectRows, such as tools and site, for a test) }
 */
export function checkFeature(ctx, o = {}) {
  // Without the runner (a build that has no Preview runner), the state says nothing runs and a start says so.
  const none = {
    state: () => ({ state: 'none', port: null, command: null, guess: null, needCommand: false, reason: null, tail: [] }),
    start: async () => { throw fail(501, 'Preview is not available here'); },
    stop: async () => {},
    portOf: () => null,
  };
  const previewsNow = () => (typeof o.previews === 'function' ? o.previews() : o.previews) || none;
  const previews = {
    state: (dir) => previewsNow().state(dir),
    start: (dir, x) => previewsNow().start(dir, x),
    stop: (dir) => previewsNow().stop(dir),
    portOf: (dir) => previewsNow().portOf(dir),
    close: () => (previewsNow().close ? previewsNow().close() : undefined),
  };
  const look = o.look || realLook;
  const root = () => (o.dir ? o.dir() : path.join(stateDir(), 'checks'));
  const now = o.now || Date.now;
  const ownerOnly = (req) => {
    if (bearerOf(req) !== null || (ctx.caller && ctx.caller(req) !== 'page')) throw fail(403, 'Preview is the owner\'s own page only');
  };
  const folderOf = (id) => {
    if (typeof id !== 'string' || !/^[0-9a-zA-Z_-]{1,80}$/.test(id)) throw fail(400, 'that is not a chat');
    const rec = o.chat && o.chat.recordOf ? o.chat.recordOf(id) : null;
    if (!rec || typeof rec.cwd !== 'string') throw fail(404, 'there is no such chat');
    return fs.realpathSync(rec.cwd);
  };
  const keyOf = (dir) => crypto.createHash('sha256').update(dir).digest('hex').slice(0, 10);
  const readResult = (key, id) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root(), key, id, 'result.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const lastOf = (dir) => {
    const key = keyOf(dir);
    let ids = [];
    try {
      ids = fs.readdirSync(path.join(root(), key)).filter((x) => ID_RE.test(x));
    } catch { /* none yet */ }
    return ids.map((id) => readResult(key, id)).filter(Boolean).sort((a, b) => b.at - a.at)[0] || null;
  };
  const prune = (key) => {
    const ids = fs.readdirSync(path.join(root(), key)).filter((x) => ID_RE.test(x));
    const rows = ids.map((id) => ({ id, at: (readResult(key, id) || { at: 0 }).at })).sort((a, b) => b.at - a.at);
    for (const x of rows.slice(KEEP)) fs.rmSync(path.join(root(), key, x.id), { recursive: true, force: true });
  };
  const shown = (res, key) => {
    const v = verdict(res);
    return {
      id: res.id, at: res.at, reached: res.reached, count: res.count, browser: res.browser, sizes: res.sizes, darkFound: res.darkFound, seconds: res.seconds,
      pictures: (res.pictures || []).map((p) => ({ ...p, url: `/api/preview/check/${res.id}/${p.file}` })), key,
      ...v, notes: [...v.notes, ...(Array.isArray(res.more) ? res.more : [])], last: lastLine(res, now()),
    };
  };
  // The box is found only when a tool of the project is to run in it.
  let theBox = null;
  const boxNow = async () => (theBox ||= o.box ? o.box() : (await import('../mission/seam.mjs')).box());
  const lazyBox = { check: async () => (await boxNow()).check(), run: async (...a) => (await boxNow()).run(...a) };
  const projectRowsOf = async (dir, address) => {
    try {
      const { projectRows } = await import('./index.mjs');
      return rowsWords(await projectRows({ dir, box: lazyBox, address, ...(o.rows || {}), tools: { timeoutMs: TOOLS_MS, ...((o.rows && o.rows.tools) || {}) } }));
    } catch (e) {
      return { problems: [], more: [`The project's lines could not be checked: ${String((e && e.message) || e).slice(0, 100)}`] };
    }
  };

  let running = 0; // checks under way or waiting on this computer
  let tail = Promise.resolve();
  const oneAtATime = (fn) => {
    running++;
    const p = tail.then(fn, fn);
    tail = p.catch(() => {});
    return p.finally(() => { running--; });
  };

  const addressesNow = () => (typeof o.addresses === 'function' ? o.addresses() : o.addresses) || null;
  const state = (req, dir) => {
    const s = previews.state(dir);
    const host = req.headers && req.headers.host;
    const kinds = o.kinds ? o.kinds(host) : kindsFor(host);
    const kind = (o.defaultKind ? o.defaultKind(host) : defaultKind(host)) || null;
    const port = previews.portOf ? previews.portOf(dir) : s.port;
    const ad = addressesNow();
    if (ad) {
      // The address follows how he opened Hoprig (src/preview/address.mjs): this computer straight, else through the private proxy.
      const who = { dir, project: path.basename(dir), s: { ...s, port }, host };
      ad.kick(who);
      const v = ad.view(who);
      const last = lastOf(dir);
      return { project: path.basename(dir), ...s, ...v, kinds: [], checking: running, check: last ? { at: last.at, reached: last.reached, count: last.count, browser: last.browser, last: lastLine(last, now()) } : null };
    }
    const address = s.state === 'running' && port
      ? (o.addressOf ? o.addressOf(dir, s, host) : (LOOPBACK.has(hostName(host)) ? `http://${otherLoopback(host)}:${port}/` : null))
      : null;
    const last = lastOf(dir);
    return { project: path.basename(dir), ...s, address, kind, kinds, checking: running, check: last ? { at: last.at, reached: last.reached, count: last.count, browser: last.browser, last: lastLine(last, now()) } : null };
  };
  const chatOf = (req, query, body) => folderOf(body ? body.chat : new URL(req.url, 'http://x').searchParams.get('chat'));

  const routes = [
    ['GET', /^\/api\/preview$/, async (req) => {
      ownerOnly(req);
      return state(req, chatOf(req));
    }],
    ['POST', /^\/api\/preview\/start$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = folderOf(b.chat);
      await previews.start(dir, b.command === undefined ? {} : { command: b.command });
      return state(req, dir);
    }],
    ['POST', /^\/api\/preview\/address$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      if (!['setup-domain', 'random', 'install-tunnel'].includes(b.action)) throw fail(400, 'that is not something this takes');
      const dir = folderOf(b.chat);
      const ad = addressesNow();
      if (!ad) throw fail(501, 'Preview addresses are not available here');
      const host = req.headers && req.headers.host;
      const s = previews.state(dir);
      if (s.state !== 'running') throw fail(409, 'The preview is not running.');
      const r = await ad.act({ dir, project: path.basename(dir), s: { ...s, port: previews.portOf(dir) }, host, action: b.action });
      return { ...state(req, dir), done: r.ok, ...(r.ok ? {} : { why: r.error || null }) };
    }],
    ['POST', /^\/api\/preview\/stop$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = folderOf(b.chat);
      await previews.stop(dir);
      return state(req, dir);
    }],
    ['POST', /^\/api\/preview\/check$/, async (req) => {
      ownerOnly(req);
      const b = await ctx.readJson(req);
      if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
      const dir = folderOf(b.chat);
      return oneAtATime(async () => {
        const port = previews.portOf ? previews.portOf(dir) : null;
        const key = keyOf(dir);
        const id = `${key}${crypto.randomBytes(6).toString('hex')}`;
        const out = path.join(root(), key, id);
        const r = port ? await look(`http://127.0.0.1:${port}/`, { dir: out, publicAddress: o.publicAddressOf ? o.publicAddressOf(dir) : addressesNow() && addressesNow().publicOf ? addressesNow().publicOf(previews.state(dir).id) : null }) : { reached: false, problems: [], sizes: [], pictures: [] };
        if (!r.reached) return shown({ ...r, id, at: now(), count: (r.problems || []).length }, key); // not kept: nothing was looked at
        const extra = await projectRowsOf(dir, `http://127.0.0.1:${port}/`);
        const problems = [...(r.problems || []), ...extra.problems];
        const res = { ...r, problems, more: extra.more, id, at: now(), count: problems.length };
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, 'result.json'), `${JSON.stringify(res)}\n`, { mode: 0o600 });
        prune(key);
        return shown(res, key);
      });
    }],
    ['GET', /^\/api\/preview\/check$/, async (req) => {
      ownerOnly(req);
      const dir = chatOf(req);
      const last = lastOf(dir);
      return last ? shown(last, keyOf(dir)) : null;
    }],
  ];
  // A picture: served as bytes by handle() (a route returns JSON).
  const handle = async (req, res) => {
    const m = /^\/api\/preview\/check\/([0-9a-f]{22})\/([a-z]+-[a-z]+\.webp)$/.exec((req.url || '').split('?')[0]);
    if (!m || req.method !== 'GET') return false;
    try {
      ownerOnly(req);
    } catch {
      res.writeHead(403).end();
      return true;
    }
    if (!ctx.authed || !ctx.authed(req)) return false; // the login gate answers
    const file = path.join(root(), m[1].slice(0, 10), m[1], m[2]);
    if (!FILE_RE.test(m[2]) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return true;
    }
    res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
    return true;
  };
  return { name: 'check', routes, handle, previews, close: () => (previews.close ? previews.close() : undefined), _state: state };
}
