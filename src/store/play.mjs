// The Play client of `hoprig store`: the calls of the Android Publisher API v3 a release needs, and no others. Every
// change goes into an edit (edits.insert), is sent with edits.commit, and an edit that is not committed changes nothing
// in the store. The addresses are the discovery document's (revision 20261216, test/store/fixtures/androidpublisher-v3.json
// holds them and test/store/play.test.mjs holds this client to them through a mock built from it).
//
// A bundle goes by the resumable upload: one session address from Google, then the file in parts of PART bytes, each
// part answered 308 with the range Google has; a cut part is sent again from there. Google's own words in an error are
// outside text: they are kept as `detail` and never become our sentence.
import fs from 'node:fs';
import { GOOGLE } from './google.mjs';

export const PART = 8 * 1024 * 1024; // a multiple of 256 KiB, as the resumable protocol asks
export const API = 'androidpublisher/v3';
/** Our words for Play's tracks (closed testing is Play's "alpha", open testing its "beta"). */
export const TRACKS = Object.freeze({ internal: 'internal', closed: 'alpha', open: 'beta', production: 'production' });
export const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
export const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
/** Play's image kinds, as the API names them and as fastlane supply names the folders and files. */
export const IMAGE_TYPES = Object.freeze(['icon', 'featureGraphic', 'tvBanner', 'phoneScreenshots', 'sevenInchScreenshots', 'tenInchScreenshots', 'tvScreenshots', 'wearScreenshots']);

export class PlayError extends Error {
  constructor(message, { status = 0, reason = null, detail = null } = {}) {
    super(message);
    this.status = status;
    this.reason = reason; // Google's status word (NOT_FOUND, PERMISSION_DENIED ...), or null
    this.detail = detail; // Google's own message, outside text
  }
}

const enc = encodeURIComponent;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function checkPackage(p) {
  if (typeof p !== 'string' || !PACKAGE_RE.test(p) || p.length > 150) throw new PlayError('the package name is not an Android package name');
  return p;
}
function checkLanguage(l) {
  if (typeof l !== 'string' || !LANGUAGE_RE.test(l)) throw new PlayError('the language is not a language tag such as en-US');
  return l;
}
function checkTrack(t) {
  const name = TRACKS[t] || t;
  if (!Object.values(TRACKS).includes(name)) throw new PlayError(`the track is one of ${Object.keys(TRACKS).join(', ')}`);
  return name;
}

async function errorOf(res, what) {
  let j = null;
  try {
    j = await res.json();
  } catch {
    /* no body */
  }
  const e = j && j.error && typeof j.error === 'object' ? j.error : {};
  return new PlayError(`Play refused ${what} (HTTP ${res.status})`, { status: res.status, reason: typeof e.status === 'string' ? e.status.slice(0, 40) : null, detail: typeof e.message === 'string' ? e.message.slice(0, 500) : null });
}

/**
 * o: { token () → access token, fetch, base (tests only; Google's address otherwise), part (bytes), sleep, tries }.
 */
export function playClient(o = {}) {
  const fetchFn = o.fetch || globalThis.fetch;
  const base = (o.base || GOOGLE.api).replace(/\/$/, '');
  const origin = new URL(base).origin;
  const part = o.part || PART;
  const sleep = o.sleep || sleepMs;
  const tries = o.tries || 3;
  const edit = (pkg, id) => `${API}/applications/${enc(checkPackage(pkg))}/edits/${enc(String(id))}`;

  const headers = async (more = {}) => ({ authorization: `Bearer ${await o.token()}`, ...more });

  /** One call, again after a 429 or a 5xx (at most `tries`), the answer's JSON (null for an empty answer). */
  async function call(method, path, { body, query, what, raw, type } = {}) {
    const url = new URL(`${base}/${path}`);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    for (let n = 1; ; n++) {
      const init = { method, headers: await headers(raw ? { 'content-type': type } : body !== undefined ? { 'content-type': 'application/json' } : {}) };
      if (raw) init.body = raw;
      else if (body !== undefined) init.body = JSON.stringify(body);
      const res = await fetchFn(url, init);
      if (res.ok) {
        const t = await res.text();
        return t ? JSON.parse(t) : null;
      }
      if ((res.status === 429 || res.status >= 500) && n < tries) {
        await sleep(1000 * n);
        continue;
      }
      throw await errorOf(res, what || `${method} ${path.replace(/^androidpublisher\/v3\//, '')}`);
    }
  }

  /** The resumable upload of the file `file` (size bytes) to the session Google opens at `start`. */
  async function resumable(start, file, size, what, onPart) {
    const res = await fetchFn(start, { method: 'POST', headers: await headers({ 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(size), 'content-type': 'application/json' }), body: '{}' });
    if (!res.ok) throw await errorOf(res, what);
    const at = res.headers.get('location');
    let session;
    try {
      session = new URL(at);
    } catch {
      throw new PlayError(`Play gave no upload address for ${what}`);
    }
    // The session address must be Google's own: the file goes nowhere else.
    if (session.origin !== origin) throw new PlayError(`Play gave an upload address on another host for ${what}`);
    const fd = fs.openSync(file, 'r');
    try {
      let from = 0;
      let cuts = 0;
      for (;;) {
        const n = Math.min(part, size - from);
        const buf = Buffer.alloc(n);
        fs.readSync(fd, buf, 0, n, from);
        let r;
        try {
          r = await fetchFn(session, { method: 'PUT', headers: await headers({ 'content-range': `bytes ${from}-${from + n - 1}/${size}`, 'content-type': 'application/octet-stream' }), body: buf });
        } catch (e) {
          if (++cuts > tries) throw new PlayError(`the upload of ${what} was cut ${cuts} times (${e.code || e.message})`);
          r = await fetchFn(session, { method: 'PUT', headers: await headers({ 'content-range': `bytes */${size}` }) }); // ask where it stands
        }
        if (r.status === 308) {
          const range = /bytes=0-(\d+)/.exec(r.headers.get('range') || '');
          from = range ? Number(range[1]) + 1 : 0;
          if (onPart) onPart(from, size);
          continue;
        }
        if (r.ok) {
          if (onPart) onPart(size, size);
          return JSON.parse(await r.text());
        }
        if (r.status >= 500 && ++cuts <= tries) {
          await sleep(1000 * cuts);
          continue;
        }
        throw await errorOf(r, what);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return {
    insertEdit: (pkg) => call('POST', `${API}/applications/${enc(checkPackage(pkg))}/edits`, { body: {}, what: 'a new edit' }),
    getEdit: (pkg, id) => call('GET', edit(pkg, id), { what: 'reading the edit' }),
    deleteEdit: (pkg, id) => call('DELETE', edit(pkg, id), { what: 'dropping the edit' }),
    validateEdit: (pkg, id) => call('POST', `${edit(pkg, id)}:validate`, { what: 'the check of the edit' }),
    commitEdit: (pkg, id, { notForReview = false } = {}) => call('POST', `${edit(pkg, id)}:commit`, { query: notForReview ? { changesNotSentForReview: true } : null, what: 'sending the edit' }),

    /** The bundle at `file` into edit `id`: { versionCode, sha1, sha256 }. */
    uploadBundle(pkg, id, file, onPart) {
      const size = fs.statSync(file).size;
      const start = new URL(`${base}/resumable/upload/${edit(pkg, id)}/bundles`);
      start.searchParams.set('uploadType', 'resumable');
      return resumable(start, file, size, 'the bundle', onPart);
    },
    listBundles: (pkg, id) => call('GET', `${edit(pkg, id)}/bundles`, { what: 'the bundles' }),

    getTrack: (pkg, id, track) => call('GET', `${edit(pkg, id)}/tracks/${enc(checkTrack(track))}`, { what: 'the track' }),
    /** The track's releases replaced by `releases` (TrackRelease objects). */
    updateTrack: (pkg, id, track, releases) => call('PUT', `${edit(pkg, id)}/tracks/${enc(checkTrack(track))}`, { body: { track: checkTrack(track), releases }, what: `the ${track} track` }),

    getListing: (pkg, id, lang) => call('GET', `${edit(pkg, id)}/listings/${enc(checkLanguage(lang))}`, { what: 'the listing' }),
    updateListing: (pkg, id, lang, listing) => call('PUT', `${edit(pkg, id)}/listings/${enc(checkLanguage(lang))}`, { body: { ...listing, language: checkLanguage(lang) }, what: `the ${lang} listing` }),

    deleteImages(pkg, id, lang, type) {
      if (!IMAGE_TYPES.includes(type)) throw new PlayError('not a Play image kind');
      return call('DELETE', `${edit(pkg, id)}/listings/${enc(checkLanguage(lang))}/${type}`, { what: `the ${lang} ${type}` });
    },
    /** One image (its bytes) of kind `type`: { image: { id, url, sha1, sha256 } }. */
    uploadImage(pkg, id, lang, type, bytes, contentType = 'image/png') {
      if (!IMAGE_TYPES.includes(type)) throw new PlayError('not a Play image kind');
      return call('POST', `upload/${edit(pkg, id)}/listings/${enc(checkLanguage(lang))}/${type}`, { query: { uploadType: 'media' }, raw: bytes, type: contentType, what: `an image of ${lang} ${type}` });
    },

    /** The releases of a track as Play's review sees them (applications.tracks.releases.list): [{ releaseName, releaseLifecycleState, ... }]. */
    async releases(pkg, track) {
      const j = await call('GET', `${API}/applications/${enc(checkPackage(pkg))}/tracks/${enc(checkTrack(track))}/releases`, { what: 'the releases of the track' });
      return Array.isArray(j && j.releases) ? j.releases : [];
    },
  };
}
