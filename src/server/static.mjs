// Static files: the page itself from web/, and xterm.js plus two of its addons and the code editor (monaco-editor)
// straight from node_modules (no CDN, no build step). A URL maps to a file only inside one of these folders and only
// for known file types.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_COMPRESS, compress, etagOf, hashOf, matches, pickEncoding } from './compress.mjs';
import { WASM_WORKER_POLICY } from './security.mjs';

const require = createRequire(import.meta.url);
export const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

// The workers that run WebAssembly: a worker follows the policy sent with its own script.
const WASM_WORKERS = new Set([path.join(WEB_DIR, 'tools', 'stt-worker.js')]);

// The package folder of an npm package, found through its main file.
const pkgDir = (name, main) => {
  try {
    const file = require.resolve(name);
    return file.slice(0, file.lastIndexOf(path.sep + main) + 1) || path.dirname(file);
  } catch {
    return null;
  }
};

// The worker files of the editor: the file names carry a hash that changes with each version, so they are listed.
const WORKER_RE = /^(editor|ts|json|css|html)\.worker-[A-Za-z0-9_-]+\.js$/;
let monacoFound;

/**
 * monaco-editor as installed: { version, dir (the real min/vs folder), base (its URL, with the version in it, so the
 * files can be cached for good), workers: { editor, ts, json, css, html } (URLs) }, or null. Found once: an update
 * replaces the whole install, and the dashboard takes it up only when it restarts (Settings → Version and updates says so).
 */
export function monaco() {
  if (monacoFound !== undefined) return monacoFound;
  monacoFound = null;
  try {
    const vs = fs.realpathSync(path.dirname(require.resolve('monaco-editor'))); // <package>/min/vs/index.js
    const { version } = JSON.parse(fs.readFileSync(path.join(vs, '..', '..', 'package.json'), 'utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(String(version))) return null;
    const base = `/vendor/monaco/${version}/vs/`;
    const workers = {};
    for (const n of fs.readdirSync(path.join(vs, 'assets')).sort()) {
      const m = WORKER_RE.exec(n);
      if (m && !workers[m[1]]) workers[m[1]] = `${base}assets/${n}`;
    }
    monacoFound = { version, dir: vs, base, workers };
  } catch {
    /* not installed: the editor page says so */
  }
  return monacoFound;
}

/** What the editor page needs to load monaco: the same object without the folder on disk. */
export function monacoManifest() {
  const m = monaco();
  return m ? { version: m.version, base: m.base, workers: m.workers } : null;
}

/**
 * URL prefix → folder. Order matters: the first matching prefix wins. Only the code and style folders of the
 * terminal packages are reachable, never their package.json or anything else in node_modules.
 */
export function mounts() {
  const xterm = pkgDir('@xterm/xterm', path.join('lib', 'xterm.js'));
  const fit = pkgDir('@xterm/addon-fit', path.join('lib', 'addon-fit.js'));
  const uni = pkgDir('@xterm/addon-unicode11', path.join('lib', 'addon-unicode11.js'));
  const out = [];
  if (xterm) out.push(['/vendor/xterm/lib/', path.join(xterm, 'lib')], ['/vendor/xterm/css/', path.join(xterm, 'css')]);
  if (fit) out.push(['/vendor/addon-fit/lib/', path.join(fit, 'lib')]);
  if (uni) out.push(['/vendor/addon-unicode11/lib/', path.join(uni, 'lib')]);
  // The editor's min build, without the two folders the page never asks for (AMD copies of the workers, translations).
  const mon = monaco();
  if (mon) out.push([mon.base, mon.dir, { skip: ['language', 'nls'] }]);
  out.push(['/', WEB_DIR]);
  return out;
}

// Single files of src/ that a page imports, each under exactly its own URL (never a folder): pure modules the server
// and the page share, so their words have one source while the server's code loads without web/. The page reaches it
// by a relative import (web/chat/previewwords.js names ../../src/preview/words.mjs, which a browser resolves to this URL).
const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FILE_MOUNTS = {
  '/src/preview/words.mjs': path.join(SRC_DIR, 'preview', 'words.mjs'),
  '/src/addons/gatewayrules.mjs': path.join(SRC_DIR, 'addons', 'gatewayrules.mjs'), // web/gatewaydefine.js
  '/src/tools/stt/engine.mjs': path.join(SRC_DIR, 'tools', 'stt', 'engine.mjs'), // web/tools/stt-worker.js
};

export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
};

/** The file for a URL path, or null. Rejects encoded slashes, "..", NUL and anything outside the mount. */
export function resolveStatic(urlPath, table = mounts()) {
  if (typeof urlPath !== 'string' || !urlPath.startsWith('/')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || /%2f|%5c/i.test(urlPath)) return null;
  if (decoded.split('/').some((seg) => seg === '..' || seg === '.')) return null;
  if (Object.hasOwn(FILE_MOUNTS, decoded)) return FILE_MOUNTS[decoded];
  for (const [prefix, dir, { skip = [] } = {}] of table) {
    if (!decoded.startsWith(prefix)) continue;
    const rel = decoded.slice(prefix.length);
    if (skip.includes(rel.split('/')[0])) return null;
    const file = path.resolve(dir, rel || 'index.html');
    const root = path.resolve(dir) + path.sep;
    if (!file.startsWith(root)) return null;
    if (!TYPES[path.extname(file)]) return null;
    let real;
    try {
      real = fs.realpathSync(file);
      if (!real.startsWith(fs.realpathSync(dir) + path.sep) || !fs.statSync(real).isFile()) return null;
    } catch {
      return null;
    }
    return real;
  }
  return null;
}

/** True for a file whose URL carries its version (the editor's): it never changes under that URL. */
export function immutable(file) {
  const m = monaco();
  return Boolean(m) && file.startsWith(m.dir + path.sep);
}

// Text that compresses well; pictures (and the icon) are compressed already.
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.webmanifest', '.json', '.ttf']);
// A file of more than this is compressed beside the answers: its first request goes plain, the later ones compressed.
const WAIT_MAX = 1024 * 1024;
// What is known of each file served: { key (its size, change times and inode), size, hash, z: { br, gzip } (the
// compressed copies, or the promise of one) }. A new version of a file (a go-live, an update) has another key, so it is
// hashed and compressed again. The plain body is not kept: it is read from disk when it is sent.
const known = new Map();

const keyOf = (file) => {
  const st = fs.statSync(file);
  return { st, key: `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}` };
};

function versionOf(file) {
  const { st, key } = keyOf(file);
  let v = known.get(file);
  if (!v || v.key !== key) {
    v = { key, size: st.size, hash: hashOf(fs.readFileSync(file)), z: {} };
    known.set(file, v);
  }
  return v;
}

/** The copy of `file` (version `v`) in `enc`, made once; null while a big one is being made, or when it failed. */
async function compressedOf(file, v, enc) {
  if (!v.z[enc]) {
    const body = fs.readFileSync(file);
    if (hashOf(body) !== v.hash) return null; // changed since its look: the next request starts again
    v.z[enc] = compress(body, enc).catch(() => null);
    v.z[enc].then((z) => {
      v.z[enc] = z || false; // kept as bytes; false: it failed, sent plain from now on
    });
  }
  const z = v.z[enc];
  if (!(z instanceof Promise)) return z || null;
  return v.size > WAIT_MAX ? null : z;
}

/**
 * A file of the page, the terminal or the editor. Its validator (ETag) is the hash of its content, so a browser that
 * has it gets "304 Not Modified" and no body; text goes br or gzip as the request takes it, compressed once per version
 * of the file and kept in memory. A Range request gets the whole file, plain, as it always did.
 */
export async function sendFile(req, res, file, headOnly = false) {
  const v = versionOf(file);
  const text = TEXT.has(path.extname(file)) && v.size >= MIN_COMPRESS;
  const head = {
    'Content-Type': TYPES[path.extname(file)],
    // The page changes with each install: the browser asks every time, and the validator makes that answer a few
    // hundred bytes when nothing changed. The editor's files (several MB) are kept for good: a new version comes under
    // a new URL. "private": they are sent only after the login, so a shared cache in front of the dashboard must not keep them.
    'Cache-Control': immutable(file) ? 'private, max-age=31536000, immutable' : 'no-cache',
    ...(text ? { Vary: 'Accept-Encoding' } : {}),
    ...(WASM_WORKERS.has(file) ? { 'Content-Security-Policy': WASM_WORKER_POLICY } : {}),
  };
  const enc = text && !req.headers.range ? pickEncoding(req.headers['accept-encoding']) : null;
  if (matches(req.headers['if-none-match'], v.hash)) {
    // The validator the 200 would carry: the browser keeps the headers of a 304 with the body it has.
    res.writeHead(304, { ...head, ETag: etagOf(v.hash, enc) });
    return res.end();
  }
  const z = enc ? await compressedOf(file, v, enc) : null;
  if (z) {
    res.writeHead(200, { ...head, ETag: etagOf(v.hash, enc), 'Content-Encoding': enc, 'Content-Length': z.length });
    return res.end(headOnly ? undefined : z);
  }
  const body = headOnly ? null : fs.readFileSync(file);
  // Changed between the look and the read: sent without a validator rather than with the old one.
  const same = body && keyOf(file).key === v.key;
  res.writeHead(200, { ...head, ...(headOnly || same ? { ETag: etagOf(v.hash) } : {}), 'Content-Length': headOnly ? v.size : body.length });
  res.end(headOnly ? undefined : body);
}
