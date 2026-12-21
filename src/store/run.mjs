// The four things `hoprig store` and the dashboard do with an app, the same way for both: upload, promote, submit and
// look at the review. Each builds its store's client from the key kept once (keys.mjs), reads the release's state, runs
// the steps (release.mjs) and says what happened. `deps` is for tests only: { play (a client), asc ({ cmd, env }) }.
import path from 'node:path';
import { stateDir, toolsDir } from '../paths.mjs';
import { ascEnv, ensureAsc } from './asc.mjs';
import { tokenSource } from './google.mjs';
import { appleKey, playKey } from './keys.mjs';
import { builtFiles, flutterVersion, readIds } from './listing.mjs';
import { playClient } from './play.mjs';
import { appleReview, appleSubmit, appleUpload, playPromote, playReview, playUpload } from './release.mjs';
import { forget, listStates, readState, VERSION_RE, writeState } from './state.mjs';
import { DONE, next } from './words.mjs';

const fail = (message, code) => Object.assign(new Error(message), { code });

/** The release's version: the one asked for, else the Flutter project's, else the newest release with a state file. */
export function versionOf(root, asked = null) {
  if (asked) {
    if (!VERSION_RE.test(asked)) throw fail('a release version is numbers with dots, such as 1.4.0', 'version');
    return asked;
  }
  const f = flutterVersion(root);
  if (f) return f.name;
  const s = listStates(root)[0];
  if (s) return s.version;
  throw fail('the version of the release is not known here: name it with --version 1.4.0', 'version');
}

export function playOf(deps = {}) {
  if (deps.play) return deps.play;
  const key = playKey();
  if (!key) throw fail(next.playKey, 'no-key');
  return playClient({ token: tokenSource(key) });
}

export async function ascOf(deps = {}) {
  if (deps.asc) return deps.asc;
  const key = appleKey();
  if (!key) throw fail(next.appleKey, 'no-key');
  const bin = await ensureAsc({ tools: toolsDir() });
  return { cmd: [bin], env: ascEnv(key, { configPath: path.join(stateDir(), 'store', 'asc-none', 'config.json') }) };
}

const ctxOf = (app, version) => ({ root: app.root, project: app.name, ids: readIds(app.root), state: readState(app.root, version) });

/** Which stores an app is for (store/store.json), or the one asked for. */
export function storesOf(app, only = null) {
  const ids = readIds(app.root);
  const all = [...(ids.android ? ['play'] : []), ...(ids.ios ? ['apple'] : [])];
  const list = only ? all.filter((s) => s === only) : all;
  if (!list.length) throw fail(only ? `store/store.json names no ${only === 'play' ? 'Android package' : 'App Store Connect app'}` : next.idsFile, 'no-ids');
  return list;
}

/**
 * The build a store already has of this release: { build, whole } (whole: its upload ended), or null. Play: the version
 * code of the bundle sent; Apple: the build number App Store Connect gave.
 */
function sentBuild(state, s) {
  const st = state[s].steps;
  const done = (n) => st[n] && st[n].state === 'done';
  const num = (v) => (v === undefined || v === null || v === '' ? null : String(v));
  if (s === 'play') return done('upload.bundle') ? { build: num(st['upload.bundle'].versionCode), whole: done('upload.commit') } : null;
  return done('upload.build') ? { build: num(st['upload.build'].buildNumber), whole: !st['upload.groups'] || done('upload.groups') } : null;
}

/**
 * o: { stores, version, track, aab, ipa, listing, onPart }.
 * → { version, done: [store], same: [{ store, build }], rebuilt: [{ store, from, to }], said }
 * A release keeps its state by the version name, so a rebuild of the same name with a new build number (pubspec.yaml's
 * `+code`) starts that store's steps again: its upload, and after it its promote (Play) or its submit (Apple), which
 * then send the new build; the other store keeps its steps. The build a store already has is said in `same`, and
 * nothing is sent to it.
 */
export async function upload(app, o = {}, deps = {}) {
  const version = versionOf(app.root, o.version);
  const stores = o.stores || storesOf(app);
  const built = builtFiles(app.root);
  const f = flutterVersion(app.root);
  const code = f && f.name === version && f.code !== null ? String(f.code) : null;
  const done = [];
  const same = [];
  const rebuilt = [];
  for (const s of stores) {
    const ctx = ctxOf(app, version);
    const had = sentBuild(ctx.state, s);
    if (had && code !== null && had.build !== null && had.build !== code) {
      // every step of this store was made for the old build: the upload and all after it (promote, submit)
      ctx.state[s].review = null;
      forget(ctx, s, Object.keys(ctx.state[s].steps));
      rebuilt.push({ store: s, from: had.build, to: code });
    } else if (had && had.whole) {
      same.push({ store: s, build: had.build });
      continue;
    }
    if (s === 'play') await playUpload(ctx, { play: playOf(deps), aab: o.aab || built.aab, track: o.track || 'internal', listing: !!o.listing, onPart: o.onPart });
    else await appleUpload(ctx, { asc: await ascOf(deps), ipa: o.ipa || built.ipa });
    done.push(s);
  }
  const lines = [...rebuilt.map((x) => DONE.rebuilt(app.name, version, x.store, x.from, x.to)), ...same.map((x) => DONE.already(app.name, version, x.store, x.build))];
  return { version, done, same, rebuilt, said: lines.length ? lines.join(' ') : null };
}

/** o: { version, share }. */
export async function promote(app, o = {}, deps = {}) {
  const version = versionOf(app.root, o.version);
  await playPromote(ctxOf(app, version), { play: playOf(deps), share: o.share });
  return { version, share: o.share };
}

/** o: { version }. */
export async function submit(app, o = {}, deps = {}) {
  const version = versionOf(app.root, o.version);
  await appleSubmit(ctxOf(app, version), { asc: await ascOf(deps) });
  return { version };
}

/**
 * Ask each store what its review says of the release now and keep it in the state (review.state, reason, link, at).
 * A store that cannot be asked keeps what it said last. → { version, play, apple } (null where nothing was sent).
 */
export async function lookReview(app, o = {}, deps = {}) {
  const version = versionOf(app.root, o.version);
  const ctx = ctxOf(app, version);
  const out = { version, play: null, apple: null };
  let looked = false;
  for (const s of ['play', 'apple']) {
    const was = ctx.state[s].review;
    if (!was) continue;
    looked = true;
    let now = null;
    try {
      now = s === 'play' ? await playReview(ctx, playOf(deps)) : await appleReview(ctx, { asc: await ascOf(deps) });
    } catch (e) {
      out[s] = { ...was, error: String(e.message).slice(0, 200) };
      continue;
    }
    if (now) ctx.state[s].review = { ...was, ...now, at: new Date().toISOString() };
    out[s] = ctx.state[s].review;
  }
  if (looked) writeState(app.root, ctx.state);
  return out;
}
