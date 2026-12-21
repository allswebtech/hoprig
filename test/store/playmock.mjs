// A mock of the Android Publisher API v3, built from Google's discovery document (the trimmed copy in
// fixtures/androidpublisher-v3.json, revision 20261216): it answers only the methods the document names, at the
// document's paths and HTTP methods, refuses a query parameter the method does not take and a body field its schema does
// not have, and keeps the state of a Play account in memory (apps, their tracks, listings, images, edits). Also the token
// address: it checks a service account's signed assertion with the public key it is given, or a refresh token.
// Nothing leaves the computer: it listens on 127.0.0.1 on a port of the system's choosing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

export const DOC = JSON.parse(fs.readFileSync(new URL('./fixtures/androidpublisher-v3.json', import.meta.url), 'utf8'));

/** A path template of the document ("androidpublisher/v3/applications/{packageName}/edits/{editId}:commit") as a matcher. */
function matcher(template) {
  const names = [];
  const re = template.replace(/^\//, '').split(/(\{\+?\w+\})/).map((bit) => {
    const p = /^\{(\+?)(\w+)\}$/.exec(bit);
    if (!p) return bit.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    names.push(p[2]);
    return p[1] ? '(.+)' : '([^/:]+)';
  }).join('');
  return { re: new RegExp(`^${re}$`), names };
}

/** What is wrong with `value` against schema `ref` of the document: [] when nothing. */
export function bodyProblems(ref, value, at = ref) {
  const s = DOC.schemas[ref];
  if (!s) return [`${at}: no schema ${ref}`];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${at}: not an object`];
  const out = [];
  for (const [k, v] of Object.entries(value)) {
    const p = s.properties && s.properties[k];
    if (!p) {
      out.push(`${at}.${k}: not a field of ${ref}`);
      continue;
    }
    out.push(...valueProblems(p, v, `${at}.${k}`));
  }
  return out;
}
function valueProblems(p, v, at) {
  if (p.$ref) return bodyProblems(p.$ref, v, at);
  if (p.type === 'array') return Array.isArray(v) ? v.flatMap((x, i) => valueProblems(p.items, x, `${at}[${i}]`)) : [`${at}: not an array`];
  if (p.type === 'string') {
    if (p.format === 'int64' && (typeof v === 'number' || /^\d+$/.test(v))) return [];
    if (typeof v !== 'string') return [`${at}: not a string`];
    return p.enum && !p.enum.includes(v) ? [`${at}: ${v} is not one of its values`] : [];
  }
  if (p.type === 'integer') return Number.isInteger(v) ? [] : [`${at}: not an integer`];
  if (p.type === 'number') return typeof v === 'number' ? [] : [`${at}: not a number`];
  if (p.type === 'boolean') return typeof v === 'boolean' ? [] : [`${at}: not a boolean`];
  return [];
}

const ROUTES = Object.entries(DOC.methods).flatMap(([name, m]) => {
  const list = [{ name, kind: 'call', http: m.httpMethod, ...matcher(m.path), m }];
  for (const [proto, u] of Object.entries((m.mediaUpload && m.mediaUpload.protocols) || {})) list.push({ name, kind: proto, http: m.httpMethod, ...matcher(u.path), m });
  return list;
});

/**
 * o: { token: the access token it accepts, publicKey (PEM of the service account it trusts), refresh (the refresh token
 * it trusts), apps: { [packageName]: { uploaded: true|false } } }. → { url, close, state, calls, review(pkg, track, state),
 * cutNextPart() }
 */
export async function playMock(o = {}) {
  const token = o.token || ['mock', 'token'].join('-');
  const apps = new Map(Object.entries(o.apps || {}).map(([pkg, a]) => [pkg, { uploaded: !!a.uploaded, codes: new Set(a.codes || []), tracks: {}, listings: {}, images: {}, review: {} }]));
  const edits = new Map();
  const sessions = new Map();
  const calls = [];
  let cut = 0;
  let editNo = 0;

  const send = (res, status, body, more = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...more });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const err = (res, status, message, word) => send(res, status, { error: { code: status, message, status: word } });

  const copy = (v) => structuredClone(v);
  function editOf(pkg, id) {
    const e = edits.get(id);
    return e && e.pkg === pkg && !e.gone ? e : null;
  }

  function onToken(req, res, body) {
    const f = new URLSearchParams(body);
    if (f.get('grant_type') === 'refresh_token') return f.get('refresh_token') === o.refresh ? send(res, 200, { access_token: token, expires_in: 3599, token_type: 'Bearer' }) : send(res, 400, { error: 'invalid_grant' });
    if (f.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return send(res, 400, { error: 'unsupported_grant_type' });
    const [h, c, s] = String(f.get('assertion')).split('.');
    const ok = o.publicKey && s && crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), o.publicKey, Buffer.from(s, 'base64url'));
    const claims = ok ? JSON.parse(Buffer.from(c, 'base64url').toString()) : null;
    if (!claims || claims.scope !== 'https://www.googleapis.com/auth/androidpublisher' || claims.aud !== 'https://oauth2.googleapis.com/token' || claims.exp - claims.iat > 3600) return send(res, 400, { error: 'invalid_grant' });
    return send(res, 200, { access_token: token, expires_in: 3599, token_type: 'Bearer' });
  }

  function onCall(route, p, q, req, res, raw) {
    const m = route.m;
    for (const k of q.keys()) if (k !== 'uploadType' && !(k in m.parameters)) return err(res, 400, `Unknown parameter ${k}`, 'INVALID_ARGUMENT');
    let body = null;
    if (route.kind === 'call' && m.request) {
      try {
        body = raw.length ? JSON.parse(raw.toString()) : {};
      } catch {
        return err(res, 400, 'Invalid JSON payload', 'INVALID_ARGUMENT');
      }
      const bad = bodyProblems(m.request.$ref, body);
      if (bad.length) return err(res, 400, `Invalid JSON payload: ${bad.join('; ')}`, 'INVALID_ARGUMENT');
    }
    const pkg = p.packageName || (p.parent && p.parent.split('/')[1]);
    const app = apps.get(pkg);
    if (!app) return err(res, 404, `Package not found: ${pkg}.`, 'NOT_FOUND');
    const name = route.name;
    if (name === 'applications.tracks.releases.list') {
      const track = p.parent.split('/')[3];
      const rel = (app.tracks[track] || []).map((r) => ({ track, releaseName: r.name || String((r.versionCodes || [])[0]), releaseLifecycleState: app.review[track] || (r.status === 'draft' ? 'RELEASE_LIFECYCLE_STATE_DRAFT' : 'RELEASE_LIFECYCLE_STATE_PUBLISHED'), activeArtifacts: (r.versionCodes || []).map((v) => ({ versionCode: Number(v) })) }));
      return send(res, 200, { releases: rel });
    }
    if (name === 'edits.insert') {
      // The rule of the API: an app with no upload made in the Play Console yet cannot be changed by it.
      if (!app.uploaded) return err(res, 403, 'The caller does not have permission. The app must have at least one upload made in the Play Console.', 'PERMISSION_DENIED');
      const id = `e${++editNo}${crypto.randomBytes(4).toString('hex')}`;
      edits.set(id, { id, pkg, tracks: copy(app.tracks), listings: copy(app.listings), images: copy(app.images), codes: new Set(app.codes), expiry: String(Math.floor(Date.now() / 1000) + 3600) });
      return send(res, 200, { id, expiryTimeSeconds: edits.get(id).expiry });
    }
    const e = editOf(pkg, p.editId);
    if (!e) return err(res, 404, 'This Edit has been deleted.', 'NOT_FOUND');
    switch (name) {
      case 'edits.get':
        return send(res, 200, { id: e.id, expiryTimeSeconds: e.expiry });
      case 'edits.delete':
        e.gone = true;
        return send(res, 204);
      case 'edits.validate':
        return send(res, 200, { id: e.id, expiryTimeSeconds: e.expiry });
      case 'edits.commit': {
        for (const [track, releases] of Object.entries(e.tracks)) for (const r of releases) for (const v of r.versionCodes || []) if (!e.codes.has(Number(v))) return err(res, 400, `Version code ${v} has not been uploaded.`, 'FAILED_PRECONDITION');
        Object.assign(app, { tracks: e.tracks, listings: e.listings, images: e.images, codes: e.codes });
        for (const [track, releases] of Object.entries(e.tracks)) if (releases.some((r) => r.status !== 'draft') && !app.review[track]) app.review[track] = 'RELEASE_LIFECYCLE_STATE_IN_REVIEW';
        e.gone = true;
        return send(res, 200, { id: e.id, expiryTimeSeconds: e.expiry });
      }
      case 'edits.bundles.list':
        return send(res, 200, { kind: 'androidpublisher#bundlesListResponse', bundles: [...e.codes].map((v) => ({ versionCode: v })) });
      case 'edits.bundles.upload': {
        if (route.kind !== 'resumable' || q.get('uploadType') !== 'resumable') return err(res, 400, 'Use the resumable upload', 'INVALID_ARGUMENT');
        const size = Number(req.headers['x-upload-content-length']);
        if (!Number.isSafeInteger(size) || size < 1) return err(res, 400, 'Missing X-Upload-Content-Length', 'INVALID_ARGUMENT');
        const sid = crypto.randomBytes(6).toString('hex');
        sessions.set(sid, { e, size, parts: [], have: 0 });
        return send(res, 200, undefined, { location: `${url}/upload-session/${sid}` });
      }
      case 'edits.tracks.get': {
        const t = e.tracks[p.track];
        return t ? send(res, 200, { track: p.track, releases: t }) : err(res, 404, 'Track not found', 'NOT_FOUND');
      }
      case 'edits.tracks.list':
        return send(res, 200, { kind: 'androidpublisher#tracksListResponse', tracks: Object.entries(e.tracks).map(([track, releases]) => ({ track, releases })) });
      case 'edits.tracks.update': {
        for (const r of body.releases || []) {
          if ('userFraction' in r && !(r.userFraction > 0 && r.userFraction < 1 && ['inProgress', 'halted'].includes(r.status))) return err(res, 400, 'userFraction must be in (0, 1) and only for inProgress or halted', 'INVALID_ARGUMENT');
          if (r.status === 'inProgress' && !('userFraction' in r)) return err(res, 400, 'An inProgress release needs a userFraction', 'INVALID_ARGUMENT');
        }
        e.tracks[p.track] = body.releases || [];
        return send(res, 200, { track: p.track, releases: e.tracks[p.track] });
      }
      case 'edits.listings.get': {
        const l = e.listings[p.language];
        return l ? send(res, 200, l) : err(res, 404, 'Listing not found', 'NOT_FOUND');
      }
      case 'edits.listings.list':
        return send(res, 200, { kind: 'androidpublisher#listingsListResponse', listings: Object.values(e.listings) });
      case 'edits.listings.update':
        e.listings[p.language] = { ...body, language: p.language };
        return send(res, 200, e.listings[p.language]);
      case 'edits.images.deleteall': {
        const k = `${p.language}/${p.imageType}`;
        const deleted = e.images[k] || [];
        e.images[k] = [];
        return send(res, 200, { deleted });
      }
      case 'edits.images.list':
        return send(res, 200, { images: e.images[`${p.language}/${p.imageType}`] || [] });
      case 'edits.images.upload': {
        if (route.kind !== 'simple' || q.get('uploadType') !== 'media') return err(res, 400, 'Use uploadType=media', 'INVALID_ARGUMENT');
        if (!/^image\//.test(String(req.headers['content-type']))) return err(res, 400, 'Not an image', 'INVALID_ARGUMENT');
        if (raw.length > Number(m.mediaUpload.maxSize)) return err(res, 413, 'Too large', 'INVALID_ARGUMENT');
        const k = `${p.language}/${p.imageType}`;
        const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
        const image = { id: sha256.slice(0, 16), sha256, sha1: crypto.createHash('sha1').update(raw).digest('hex'), url: `${url}/img/${sha256}` };
        (e.images[k] ||= []).push(image);
        return send(res, 200, { image });
      }
      default:
        return err(res, 501, `${name} is not in the mock`, 'UNIMPLEMENTED');
    }
  }

  function onPart(sid, req, res, raw) {
    const s = sessions.get(sid);
    if (!s) return err(res, 404, 'No such upload', 'NOT_FOUND');
    const range = String(req.headers['content-range'] || '');
    const status = /^bytes \*\/(\d+)$/.exec(range);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
    if (status || !m) return s.have ? send(res, 308, undefined, { range: `bytes=0-${s.have - 1}` }) : send(res, 308);
    const [from, to, size] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (size !== s.size || from !== s.have || to - from + 1 !== raw.length) return err(res, 400, 'Bad Content-Range', 'INVALID_ARGUMENT');
    if (cut > 0) {
      cut--;
      req.socket.destroy(); // the part is lost on the way
      return;
    }
    s.parts.push(raw);
    s.have = to + 1;
    if (s.have < s.size) return send(res, 308, undefined, { range: `bytes=0-${s.have - 1}` });
    const all = Buffer.concat(s.parts);
    const code = Number(/versionCode=(\d+)/.exec(all.toString('latin1'))?.[1] || 1);
    s.e.codes.add(code);
    sessions.delete(sid);
    return send(res, 200, { versionCode: code, sha1: crypto.createHash('sha1').update(all).digest('hex'), sha256: crypto.createHash('sha256').update(all).digest('hex') });
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), size: raw.length });
      if (u.pathname === '/token' && req.method === 'POST') return onToken(req, res, raw.toString());
      if (req.headers.authorization !== `Bearer ${token}`) return err(res, 401, 'Request had invalid authentication credentials.', 'UNAUTHENTICATED');
      const up = /^\/upload-session\/([0-9a-f]+)$/.exec(u.pathname);
      if (up && req.method === 'PUT') return onPart(up[1], req, res, raw);
      const pathname = decodeURIComponent(u.pathname.slice(1));
      for (const r of ROUTES) {
        if (r.http !== req.method) continue;
        const hit = r.re.exec(pathname);
        if (!hit) continue;
        const p = Object.fromEntries(r.names.map((n, i) => [n, hit[i + 1]]));
        return onCall(r, p, u.searchParams, req, res, raw);
      }
      return err(res, 404, `No method at ${req.method} ${u.pathname} in revision ${DOC.revision}`, 'NOT_FOUND');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    token,
    calls,
    app: (pkg) => apps.get(pkg),
    edits,
    /** What Play's review says of a track's release now. */
    review(pkg, track, state) {
      apps.get(pkg).review[track] = state;
    },
    cutNextPart(n = 1) {
      cut = n;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
