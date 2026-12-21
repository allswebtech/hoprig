// Stores, as a server feature (docs/STORES.md): { name, routes, start, close }.
//
//   GET  /api/store                       the workspace's apps for the stores, each release with its steps and what
//                                         the review said last (files only: nothing is asked of a store)
//   POST /api/store/p/<app>/upload  { stores?, track?, listing?, version? }   upload to the testing track and TestFlight
//   POST /api/store/p/<app>/promote { share, version? }                       Play: production, to that share of users
//   POST /api/store/p/<app>/submit  { version? }                              App Store: send the version to App Review
//
// The three POSTs are the three cards: each sends the app to a store, so it runs only on the owner's own page, or from
// Tia's door on the card he tapped (the door lets a card act through only inside his confirmed card). Any other token is
// refused. A step runs in the background (an upload takes minutes); the release's state file says how far it is, and a
// second step of the same app while one runs is refused.
//
// By itself, only while a release waits for a store's review: every REVIEW_EVERY_MS it asks that store once what its
// review says now (run.mjs lookReview) and keeps the answer in the state file, which Work's Progress shows as a row.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { bearerOf } from '../machines/tokens.mjs';
import { fromHerDoor } from '../server/herdoor.mjs';
import { projectsIn } from '../workspace/layout.mjs';
import { appsIn } from './apps.mjs';
import { STORES, listStates } from './state.mjs';
import { builtFiles } from './listing.mjs';
import { lookReview, promote, storesOf, submit, upload, versionOf } from './run.mjs';
import { WAITING } from './words.mjs';

export const REVIEW_EVERY_MS = 30 * 60_000;
const TRACK = ['internal', 'closed', 'open'];
const VERSION_RE = /^\d{1,5}(\.\d{1,5}){1,3}$/;

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { details: { code } } : {}) });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function body(b, allowed) {
  if (b === null || b === undefined) return {};
  if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
  if (b.version !== undefined && (typeof b.version !== 'string' || !VERSION_RE.test(b.version))) throw fail(400, 'version is numbers with dots, such as 1.4.0');
  return b;
}

/** The releases of an app, as the page and Work read them: no step's own words beyond its state. */
export function releasesOf(root) {
  return listStates(root).map((s) => ({
    version: s.version,
    ...Object.fromEntries(STORES.map((st) => [st, { steps: Object.fromEntries(Object.entries(s[st].steps).map(([n, v]) => [n, v.state])), review: s[st].review || null }])),
  }));
}

async function sha256Of(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

/**
 * What a store card of app `name` rests on (Tia's do_act before-state): { version } and, for an upload, the sha256 of
 * each build file ({ aab, ipa }, null when not built), so a rebuild or a new version between the card and his tap makes
 * the card stale. The version is the one the step will take (run.mjs versionOf), null when none is known. → null when the
 * workspace has no such app.
 */
export async function cardRests(name, { version = null, upload: sends = false, projectsDir = projectsIn() } = {}) {
  const a = appsIn(projectsDir).find((x) => x.name === name);
  if (!a) return null;
  let v = null;
  try {
    v = versionOf(a.root, version);
  } catch {
    /* not known: the step says so at the tap */
  }
  if (!sends) return { version: v };
  const built = builtFiles(a.root);
  return { version: v, aab: built.aab ? await sha256Of(built.aab) : null, ipa: built.ipa ? await sha256Of(built.ipa) : null };
}

/** Whether a release of `root` waits for a store's review. */
const waits = (root) => listStates(root).some((s) => STORES.some((st) => s[st].review && WAITING.includes(s[st].review.state)));

export function storeFeature(ctx, opts = {}) {
  const cfg = () => (ctx.config ? ctx.config() : {});
  const projectsDir = () => (opts.projectsDir ? opts.projectsDir() : projectsIn(cfg()));
  const deps = opts.deps || {};
  const running = new Map(); // app root → { what, startedAt }
  const last = new Map(); // app root → { what, ok, said, at }
  const now = opts.now || Date.now;
  let lookedAt = -Infinity;

  const readable = (req) => {
    if (fromHerDoor(ctx, req)) return;
    if (bearerOf(req) !== null || (ctx.caller && ctx.caller(req) !== 'page')) throw fail(403, 'Stores is the owner\'s own page');
  };
  // A card act: the owner's page, or her door inside the card he confirmed (the door holds that); no other token.
  const sends = readable;

  function app(name) {
    let n;
    try {
      n = decodeURIComponent(name);
    } catch {
      throw fail(404, 'no such app');
    }
    const a = appsIn(projectsDir()).find((x) => x.name === n);
    if (!a) throw fail(404, 'no such app for the stores in the workspace');
    return a;
  }

  /** Start `what` for app `a` in the background. → what the page reads at once. */
  function start(a, what, fn) {
    if (running.has(a.root)) throw fail(409, `${a.name} is already in a store step (${running.get(a.root).what}): wait for it`, 'busy');
    running.set(a.root, { what, startedAt: new Date(now()).toISOString() });
    const done = (ok, said) => {
      running.delete(a.root);
      last.set(a.root, { what, ok, said, at: new Date(now()).toISOString() });
      if (ctx.poke) ctx.poke();
    };
    Promise.resolve().then(fn).then((r) => done(true, r && typeof r.said === 'string' ? r.said : null), (e) => done(false, String(e.message).slice(0, 300)));
    return { started: true, app: a.name, what };
  }

  const view = () => ({
    apps: appsIn(projectsDir()).map((a) => ({ project: a.project, name: a.name, running: running.get(a.root) || null, last: last.get(a.root) || null, releases: releasesOf(a.root) })),
  });

  const routes = [
    ['GET', /^\/api\/store$/, async (req) => {
      readable(req);
      return view();
    }],
    ['POST', /^\/api\/store\/p\/([^/]+)\/upload$/, async (req, m) => {
      sends(req);
      const b = body(await ctx.readJson(req), ['stores', 'track', 'listing', 'version']);
      if (b.stores !== undefined && (!Array.isArray(b.stores) || !b.stores.length || b.stores.some((s) => !STORES.includes(s)))) throw fail(400, 'stores is a list of play and apple');
      if (b.track !== undefined && !TRACK.includes(b.track)) throw fail(400, `track is one of ${TRACK.join(', ')}`);
      if (b.listing !== undefined && typeof b.listing !== 'boolean') throw fail(400, 'listing is true or false');
      const a = app(m[1]);
      const stores = b.stores ? storesOf(a).filter((s) => b.stores.includes(s)) : storesOf(a);
      return start(a, 'upload', () => upload(a, { stores, track: b.track, listing: !!b.listing, version: b.version }, deps));
    }],
    ['POST', /^\/api\/store\/p\/([^/]+)\/promote$/, async (req, m) => {
      sends(req);
      const b = body(await ctx.readJson(req), ['share', 'version']);
      if (!Number.isInteger(b.share) || b.share < 1 || b.share > 100) throw fail(400, 'share is a whole number from 1 to 100');
      const a = app(m[1]);
      return start(a, 'promote', () => promote(a, { share: b.share, version: b.version }, deps));
    }],
    ['POST', /^\/api\/store\/p\/([^/]+)\/submit$/, async (req, m) => {
      sends(req);
      const b = body(await ctx.readJson(req), ['version']);
      const a = app(m[1]);
      return start(a, 'submit', () => submit(a, { version: b.version }, deps));
    }],
  ];

  /** Ask the stores once about the releases that wait for a review (at most every REVIEW_EVERY_MS). */
  async function lookReviews(force = false) {
    if (!force && now() - lookedAt < REVIEW_EVERY_MS) return 0;
    lookedAt = now();
    let n = 0;
    for (const a of appsIn(projectsDir())) {
      if (running.has(a.root) || !waits(a.root)) continue;
      for (const s of listStates(a.root).filter((x) => STORES.some((st) => x[st].review && WAITING.includes(x[st].review.state)))) {
        await lookReview(a, { version: s.version }, deps).catch(() => null);
        n++;
      }
    }
    return n;
  }

  let stopTick = null;
  return {
    name: 'store',
    routes,
    start() {
      if (ctx.onTick && opts.tick !== false) stopTick = ctx.onTick(() => lookReviews().catch(() => null));
    },
    async close() {
      if (stopTick) stopTick();
    },
    // For tests: the same look the tick makes, and the steps in flight.
    lookReviews,
    running: () => [...running.values()],
    idle: async () => {
      while (running.size) await new Promise((r) => setTimeout(r, 10));
    },
  };
}
