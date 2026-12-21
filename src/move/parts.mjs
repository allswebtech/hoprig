// The bundle of a move (docs/MOVE.md) and its sealed parts.
//
// The bundle is ONE file in a plain container: for each file a header line of JSON ({ g, p, n, m }: the group, the
// path inside the group, the size, the mode) and then exactly n bytes; the end is a line { end: true }. The sender
// writes it to a file of its own state folder (600 in 700), then cuts it into parts of PART_BYTES, each sealed with
// transferkeys.mjs (purpose 'hoprig move v1': AES-256-GCM, the header authenticated, Ed25519 signature of the sender).
// The signed header of EVERY part holds the receiver's label and id, the one-time nonce of the receiver, and in its
// scope the part's index i, the number of parts n, the size and the SHA-256 of the whole. A part that is cut, changed,
// reordered, from another bundle or too old is refused, and the receiver opens every part and checks the hash of the
// whole before one byte of it is written anywhere (checkParts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { MOVE_PURPOSE, open, peerKeys, seal } from '../workspace/transferkeys.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code, details: { code } } : {}) });

export const PART_BYTES = 4 * 1024 * 1024;
/** What one move may carry, in bytes (said in the dry run when it is more). */
export const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
/** How old a part may be when the receiver checks the whole (each part was also checked on arrival, at 15 minutes). */
const WHOLE_AGE_MS = 6 * 3600_000;
export const GROUPS = Object.freeze(['settings', 'providers', 'gateway', 'links', 'records', 'schedules', 'map', 'credentials', 'signin']);

const SEG = /^[A-Za-z0-9._@+=,~ -]{1,200}$/;
/** A relative path of plain segments (none `.`, `..` or empty, no backslash, not absolute), or null. */
export function cleanPath(p) {
  if (typeof p !== 'string' || !p || p.length > 600 || p.startsWith('/') || p.includes('\\') || p.includes('\0')) return null;
  const parts = p.split('/');
  return parts.every((s) => SEG.test(s) && s !== '.' && s !== '..') ? parts.join('/') : null;
}

export const outDir = () => path.join(stateDir(), 'move-out');

function ownerOnlyDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}

// ---- the container ----

/**
 * Writes the container to `file` (600): add(g, p, data | { file }, mode), then end() → { size, sha }. `file` may also be
 * a sink { write(buf), end(), abort() } (a backup seals the bytes as they come, so no plain copy is ever on the disk);
 * `groups`: the groups it may hold (a backup has more than a move).
 */
export function containerWriter(file, { groups = GROUPS } = {}) {
  const sink = typeof file === 'string' ? null : file;
  let fd = null;
  if (!sink) {
    ownerOnlyDir(path.dirname(file));
    fd = fs.openSync(file, 'wx', 0o600);
  }
  const hash = crypto.createHash('sha256');
  let size = 0;
  const put = (buf) => {
    if (sink) sink.write(buf);
    else fs.writeSync(fd, buf);
    hash.update(buf);
    size += buf.length;
  };
  const head = (o) => put(Buffer.from(`${JSON.stringify(o)}\n`));
  // One file in: its header, then its bytes a chunk at a time. `pause` (or none) runs after each chunk.
  function* adding(g, p, source, mode) {
    if (!groups.includes(g)) throw fail(500, 'a group of the bundle is not known');
    if (!cleanPath(p)) throw fail(400, 'a file of the bundle has a name that is not allowed');
    if (Buffer.isBuffer(source)) {
      head({ g, p, n: source.length, m: mode });
      put(source);
      return source.length;
    }
    const src = fs.openSync(source.file, 'r');
    try {
      const n = fs.fstatSync(src).size;
      head({ g, p, n, m: mode });
      const buf = Buffer.alloc(1024 * 1024);
      let left = n;
      while (left > 0) {
        const k = fs.readSync(src, buf, 0, Math.min(buf.length, left), null);
        if (k <= 0) throw fail(409, 'a file changed while it was read: try again');
        put(Buffer.from(buf.subarray(0, k)));
        left -= k;
        if (left > 0) yield;
      }
      return n;
    } finally {
      fs.closeSync(src);
    }
  }
  return {
    add(g, p, source, mode = 0o600) {
      const it = adding(g, p, source, mode);
      for (;;) {
        const r = it.next();
        if (r.done) return r.value;
      }
    },
    /** The same bytes as add, with a turn of the event loop after each chunk (a backup inside the dashboard). */
    async addAsync(g, p, source, mode = 0o600) {
      const it = adding(g, p, source, mode);
      for (;;) {
        const r = it.next();
        await new Promise((ok) => setImmediate(ok));
        if (r.done) return r.value;
      }
    },
    end() {
      head({ end: true });
      if (sink) sink.end();
      else fs.closeSync(fd);
      return { size, sha: hash.digest('hex') };
    },
    abort() {
      if (sink) return sink.abort();
      try {
        fs.closeSync(fd);
      } catch {
        /* closed */
      }
      fs.rmSync(file, { force: true });
    },
  };
}

/**
 * Reads a container from chunks (an iterable or async iterable of Buffers). `onEntry(header)` returns a sink
 * { write(buf), end() } for a file, or null to skip its bytes. Throws 400 when the container is cut or not right.
 * `groups`: the groups it may hold.
 */
export async function readContainer(chunks, onEntry, { groups = GROUPS } = {}) {
  let buf = Buffer.alloc(0);
  let sink = null;
  let left = 0;
  let ended = false;
  for await (const c of chunks) {
    buf = buf.length ? Buffer.concat([buf, c]) : c;
    for (;;) {
      if (ended) {
        if (buf.length) throw fail(400, 'the bundle has more bytes after its end', 'bundle');
        break;
      }
      if (left > 0) {
        const k = Math.min(left, buf.length);
        if (!k) break;
        if (sink) sink.write(buf.subarray(0, k));
        buf = buf.subarray(k);
        left -= k;
        if (left === 0) {
          if (sink) sink.end();
          sink = null;
        }
        continue;
      }
      const nl = buf.indexOf(10);
      if (nl < 0) {
        if (buf.length > 4096) throw fail(400, 'the bundle is not right', 'bundle');
        break;
      }
      let h;
      try {
        h = JSON.parse(buf.subarray(0, nl).toString('utf8'));
      } catch {
        throw fail(400, 'the bundle is not right', 'bundle');
      }
      buf = buf.subarray(nl + 1);
      if (h && h.end === true) {
        ended = true;
        continue;
      }
      if (!h || !groups.includes(h.g) || !cleanPath(h.p) || !Number.isInteger(h.n) || h.n < 0) throw fail(400, 'a file of the bundle has a name that is not allowed', 'bundle');
      sink = onEntry(h);
      left = h.n;
      if (left === 0) {
        if (sink) sink.end();
        sink = null;
      }
    }
  }
  if (!ended || left > 0) throw fail(400, 'the bundle is cut short', 'bundle');
}

// ---- the sealed parts ----

/** The parts of the bundle file, sealed one by one for the receiver. An async generator of { i, n, sealed }. */
export async function* sealParts({ file, size, sha, me, to, nonce, now = Date.now(), partBytes = PART_BYTES }) {
  if (size > MAX_TOTAL) throw fail(413, 'a move carries at most 2 GB: leave the conversations or the logs out', 'too-big');
  const n = Math.max(1, Math.ceil(size / partBytes));
  const fd = fs.openSync(file, 'r');
  try {
    for (let i = 0; i < n; i++) {
      const len = Math.min(partBytes, size - i * partBytes);
      const plain = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const k = fs.readSync(fd, plain, got, len - got, i * partBytes + got);
        if (k <= 0) throw fail(409, 'the bundle file was cut: try again');
        got += k;
      }
      yield { i, n, sealed: seal({ me, to, nonce, scope: { move: 1, i, n, size, sha }, plain, now, purpose: MOVE_PURPOSE }) };
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Opens one part on the receiver `me`: the receiver, the sender's signature (against the brain's pin), the age. */
export function openPart(sealed, { me, dir, now = Date.now(), maxAge, peerOf }) {
  const r = open(sealed, {
    me,
    peerOf: peerOf || ((label, id) => {
      const p = peerKeys({ label, dir });
      if (p.id !== id) throw fail(403, 'the sender\'s id is not the one in your AI brain', 'key-changed');
      return p.ed25519;
    }),
    now,
    purpose: MOVE_PURPOSE,
    ...(maxAge ? { maxAge } : {}),
  });
  const s = r.header.scope;
  const ok = s && s.move === 1 && Number.isInteger(s.i) && Number.isInteger(s.n) && Number.isInteger(s.size) && typeof s.sha === 'string' && /^[0-9a-f]{64}$/.test(s.sha) && s.n >= 1 && s.n <= Math.ceil(MAX_TOTAL / PART_BYTES) + 1 && s.i >= 0 && s.i < s.n && s.size >= 0 && s.size <= MAX_TOTAL;
  if (!ok) throw fail(400, 'a part of the move has no index or no size', 'part');
  return { header: r.header, scope: s, plain: r.plain };
}

/**
 * All the parts, as the receiver holds them (`get(i)` → the sealed bytes of part i, or null), checked together BEFORE
 * anything is written: every part opens for this receiver, from the same sender, with the same nonce, number of parts,
 * size and hash; each index is where it says; the parts together are exactly `size` bytes and their SHA-256 is the
 * signed one. → { from, fromId, nonce, n, size, sha }. Throws 4xx on the first thing that is not right.
 */
export function checkParts({ get, n, me, dir, now = Date.now(), peerOf }) {
  const hash = crypto.createHash('sha256');
  let first = null;
  let size = 0;
  for (let i = 0; i < n; i++) {
    const sealed = get(i);
    if (!sealed) throw fail(409, `part ${i + 1} of ${n} did not arrive`, 'missing');
    const p = openPart(sealed, { me, dir, now, maxAge: WHOLE_AGE_MS, peerOf });
    const h = p.header;
    if (p.scope.i !== i || p.scope.n !== n) throw fail(403, 'the parts are not in the order they were made in', 'order');
    if (!first) first = { from: h.from, fromId: h.fromId, nonce: h.nonce, size: p.scope.size, sha: p.scope.sha };
    else if (h.from !== first.from || h.fromId !== first.fromId || h.nonce !== first.nonce || p.scope.size !== first.size || p.scope.sha !== first.sha) throw fail(403, 'the parts are not of one move', 'mixed');
    hash.update(p.plain);
    size += p.plain.length;
  }
  if (size !== first.size) throw fail(403, 'the parts together are not the size that was signed', 'size');
  if (hash.digest('hex') !== first.sha) throw fail(403, 'the parts together are not what was signed: the move was changed or cut', 'hash');
  return { ...first, n };
}

/** The plaintext chunks of the parts, in order, after checkParts passed (each opened again, in memory). */
export function* partChunks({ get, n, me, dir, now = Date.now(), peerOf }) {
  for (let i = 0; i < n; i++) yield openPart(get(i), { me, dir, now, maxAge: WHOLE_AGE_MS, peerOf }).plain;
}
