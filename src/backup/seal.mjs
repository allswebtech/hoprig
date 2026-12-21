// The seal of a backup of Hoprig (docs/BACKUP.md): one file that only a recovery code or a passphrase opens.
//
// The file: one header line of JSON (format, version, the time made, a random id, the scrypt cost and salt, whether a
// code or a passphrase made it), then frames: [u32 length][u8 last][12-byte nonce][ciphertext][16-byte tag]. Each
// frame holds up to 1 MiB of the plain container (src/move/parts.mjs), compressed (deflate) and sealed with
// AES-256-GCM. What every frame authenticates beside its bytes: the SHA-256 of the header line, its own index and its
// last mark. So a changed header, a frame changed, moved, left out or added, a file cut short or with bytes after its
// end are each refused. The key: scrypt (N 2^17, r 8, p 1, the cost the gateway's own sealed export uses) of the code
// or passphrase, then HKDF-SHA256 with the purpose "hoprig backup v1". No value of Hoprig's state is outside the seal:
// the header holds only what is named above.
//
// A scheduled backup needs the key without anyone typing: the derived key and its salt are kept in Hoprig's settings
// folder (600), never the code itself, so the code is shown once and only the person keeps it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { replaceFile } from '../replacefile.mjs';

const fail = (status, message, code) => Object.assign(new Error(message), { status, code, details: { code } });

export const FORMAT = 'hoprig-backup';
export const VERSION = 1;
export const CHUNK = 1024 * 1024;
export const KDF = Object.freeze({ N: 2 ** 17, r: 8, p: 1 });
export const PURPOSE = 'hoprig backup v1';
export const PASSPHRASE_MIN = 12;
export const CODE_CHARS = 26;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// A frame never holds more than a chunk and what deflate adds to bytes it cannot make smaller.
const FRAME_MAX = 1 + 12 + CHUNK + 64 * 1024 + 16;
const HEAD_MAX = 4096;

/** A new recovery code: 26 characters of base32 (130 bits), in groups of four. */
export function makeCode() {
  const b = crypto.randomBytes(CODE_CHARS);
  const chars = [...b].map((x) => ALPHABET[x & 31]).join('');
  return chars.match(/.{1,4}/g).join('-');
}

/** A code as typed (any case, spaces and dashes) → its 26 characters, or null. */
export function cleanCode(text) {
  const c = String(text || '').toUpperCase().replace(/[\s-]/g, '');
  return new RegExp(`^[${ALPHABET}]{${CODE_CHARS}}$`).test(c) ? c : null;
}

/** What is wrong with a secret of `kind` ('code' | 'passphrase'), or null. */
export function secretFault(kind, text) {
  if (kind === 'code') return cleanCode(text) ? null : 'that is not a recovery code (26 letters and digits, in groups of four)';
  if (kind !== 'passphrase') return 'a backup is sealed with a recovery code or a passphrase';
  if (typeof text !== 'string' || [...text.normalize('NFC')].length < PASSPHRASE_MIN) return `a passphrase has at least ${PASSPHRASE_MIN} characters`;
  if (text.length > 1024) return 'a passphrase has at most 1024 characters';
  return null;
}

const secretBytes = (kind, text) => Buffer.from(kind === 'code' ? cleanCode(text) : String(text).normalize('NFC'), 'utf8');

const costOk = (k) => k && Number.isInteger(k.N) && k.N >= 2 ** 14 && k.N <= 2 ** 20 && (k.N & (k.N - 1)) === 0 && Number.isInteger(k.r) && k.r >= 1 && k.r <= 16 && Number.isInteger(k.p) && k.p >= 1 && k.p <= 4;

function derive(kind, text, salt, { N, r, p }) {
  return crypto.scryptSync(secretBytes(kind, text), salt, 32, { N, r, p, maxmem: 256 * N * r * p + (8 << 20) });
}

/**
 * A key for a secret: { kind, salt, N, r, p, master } (salt and master base64). Kept as it is by a scheduled backup.
 * `cost` only for a test that must not wait (the header carries it, so the opening side uses the same).
 */
export function makeKey(kind, text, cost = KDF) {
  const fault = secretFault(kind, text);
  if (fault) throw fail(400, fault, 'secret');
  const salt = crypto.randomBytes(16);
  return { kind, salt: salt.toString('base64'), N: cost.N, r: cost.r, p: cost.p, master: derive(kind, text, salt, cost).toString('base64') };
}

const encKey = (master, salt) => Buffer.from(crypto.hkdfSync('sha256', master, salt, Buffer.from(PURPOSE), 32));
const aadOf = (headHash, i, last) => {
  const b = Buffer.alloc(5);
  b.writeUInt32BE(i);
  b[4] = last ? 1 : 0;
  return Buffer.concat([headHash, b]);
};

/**
 * Writes a sealed file: write(buf) the plain bytes as they come, end() → { bytes, frames }, abort(). The file is made
 * under a temporary name next to `outFile` (600) and gets its name only when it is whole.
 */
export function sealWriter(outFile, key, { now = Date.now() } = {}) {
  if (!key || !costOk(key) || !key.master || !key.salt) throw fail(500, 'the backup key is not usable', 'key');
  const salt = Buffer.from(key.salt, 'base64');
  const k = encKey(Buffer.from(key.master, 'base64'), salt);
  const header = { format: FORMAT, v: VERSION, made: now, id: crypto.randomBytes(8).toString('hex'), kdf: { name: 'scrypt', N: key.N, r: key.r, p: key.p, salt: key.salt }, secret: key.kind, chunk: CHUNK, zip: 'deflate' };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = `${outFile}.${crypto.randomBytes(4).toString('hex')}.part`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  let bytes = 0;
  let index = 0;
  let pending = [];
  let held = 0;
  const out = (b) => {
    fs.writeSync(fd, b);
    bytes += b.length;
  };
  out(Buffer.from(`${JSON.stringify(header)}\n`));
  // The frames are bound to the header line as the file holds it, read back the way openSealed reads it: the format,
  // the time, a random id, the salt and the cost, never a secret (the key and the master stay out of it).
  let headHash;
  try {
    headHash = crypto.createHash('sha256').update(readHeader(tmp).head).digest();
  } catch (e) {
    fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const frame = (plain, last) => {
    const nonce = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', k, nonce);
    c.setAAD(aadOf(headHash, index, last));
    const ct = Buffer.concat([c.update(zlib.deflateRawSync(plain)), c.final()]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(1 + 12 + ct.length + 16);
    out(Buffer.concat([len, Buffer.from([last ? 1 : 0]), nonce, ct, c.getAuthTag()]));
    index++;
  };
  const flush = (last) => {
    let all = Buffer.concat(pending);
    while (all.length >= CHUNK && !(last && all.length === CHUNK)) {
      frame(all.subarray(0, CHUNK), false);
      all = all.subarray(CHUNK);
    }
    pending = all.length ? [Buffer.from(all)] : [];
    held = all.length;
    if (last) frame(all, true);
  };
  let done = false;
  return {
    header,
    write(buf) {
      pending.push(Buffer.from(buf));
      held += buf.length;
      if (held >= CHUNK * 2) flush(false);
    },
    end() {
      flush(true);
      fs.closeSync(fd);
      replaceFile(tmp, outFile);
      done = true;
      return { bytes, frames: index, id: header.id };
    },
    abort() {
      if (done) return;
      try {
        fs.closeSync(fd);
      } catch {
        /* closed */
      }
      fs.rmSync(tmp, { force: true });
    },
  };
}

/** The header of a sealed file, read without any secret. Throws 400 when it is not a backup of Hoprig. */
export function readHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_MAX);
    const n = fs.readSync(fd, buf, 0, HEAD_MAX, 0);
    const nl = buf.subarray(0, n).indexOf(10);
    if (nl < 0) throw fail(400, 'this file is not a backup of Hoprig', 'format');
    let h;
    try {
      h = JSON.parse(buf.subarray(0, nl).toString('utf8'));
    } catch {
      throw fail(400, 'this file is not a backup of Hoprig', 'format');
    }
    if (!h || h.format !== FORMAT) throw fail(400, 'this file is not a backup of Hoprig', 'format');
    if (h.v !== VERSION) throw fail(400, h.v > VERSION ? 'this backup was made by a newer Hoprig: update Hoprig, then restore it' : 'this backup is of a format this Hoprig does not know', 'version');
    if (!h.kdf || h.kdf.name !== 'scrypt' || !costOk(h.kdf) || typeof h.kdf.salt !== 'string' || h.chunk !== CHUNK || h.zip !== 'deflate' || !['code', 'passphrase'].includes(h.secret)) throw fail(400, 'the header of this backup is not right', 'format');
    const salt = Buffer.from(h.kdf.salt, 'base64');
    if (salt.length < 16 || salt.length > 64) throw fail(400, 'the header of this backup is not right', 'format');
    return { header: h, head: buf.subarray(0, nl + 1), headLength: nl + 1, salt };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The key of a sealed file for `secret`, so a dry run and the restore after it derive it once (scrypt is the slow step).
 * Not checked here: a wrong one is refused at the first frame.
 */
export function keyOf(file, secret) {
  const { header, salt } = readHeader(file);
  const fault = secretFault(header.secret, secret);
  if (fault) throw fail(400, header.secret === 'code' ? 'that is not this backup\'s recovery code (26 letters and digits, in groups of four)' : 'that is not this backup\'s passphrase', 'secret');
  return { kind: header.secret, salt: header.kdf.salt, N: header.kdf.N, r: header.kdf.r, p: header.kdf.p, master: derive(header.secret, secret, salt, header.kdf).toString('base64') };
}

/**
 * Opens a sealed file with `secret` (the code or passphrase as typed) or a kept `key` of the same salt.
 * → { header, frames(): a generator of the plain chunks, checked one by one, verify() → { size, sha, frames } }.
 * A wrong secret is said at the first frame; nothing is ever written by this module.
 */
export function openSealed(file, { secret = null, key = null } = {}) {
  const { header, head, headLength, salt } = readHeader(file);
  let master;
  if (key && key.salt === header.kdf.salt && key.N === header.kdf.N && key.r === header.kdf.r && key.p === header.kdf.p && key.master) master = Buffer.from(key.master, 'base64');
  else if (secret !== null && secret !== undefined) {
    const fault = secretFault(header.secret, secret);
    if (fault) throw fail(400, header.secret === 'code' ? 'that is not this backup\'s recovery code (26 letters and digits, in groups of four)' : 'that is not this backup\'s passphrase', 'secret');
    master = derive(header.secret, secret, salt, header.kdf);
  } else throw fail(400, header.secret === 'code' ? 'this backup opens with its recovery code' : 'this backup opens with its passphrase', 'needs-secret');
  const k = encKey(master, salt);
  const headHash = crypto.createHash('sha256').update(head).digest();
  function* frames() {
    const fd = fs.openSync(file, 'r');
    try {
      let pos = headLength;
      const lenBuf = Buffer.alloc(4);
      for (let i = 0; ; i++) {
        const got = fs.readSync(fd, lenBuf, 0, 4, pos);
        if (got === 0) throw fail(400, 'the backup file is cut short', 'cut');
        if (got < 4) throw fail(400, 'the backup file is cut short', 'cut');
        const len = lenBuf.readUInt32BE(0);
        if (len < 1 + 12 + 16 || len > FRAME_MAX) throw fail(400, 'the backup file was changed or damaged', 'frame');
        const f = Buffer.alloc(len);
        if (fs.readSync(fd, f, 0, len, pos + 4) !== len) throw fail(400, 'the backup file is cut short', 'cut');
        pos += 4 + len;
        const last = f[0];
        if (last !== 0 && last !== 1) throw fail(400, 'the backup file was changed or damaged', 'frame');
        let plain;
        try {
          const d = crypto.createDecipheriv('aes-256-gcm', k, f.subarray(1, 13));
          d.setAAD(aadOf(headHash, i, last === 1));
          d.setAuthTag(f.subarray(len - 16));
          plain = Buffer.concat([d.update(f.subarray(13, len - 16)), d.final()]);
        } catch {
          if (i === 0) throw fail(403, header.secret === 'code' ? 'the recovery code is not right, or the file was changed' : 'the passphrase is not right, or the file was changed', 'wrong-secret');
          throw fail(400, 'the backup file was changed or damaged', 'frame');
        }
        let out;
        try {
          out = zlib.inflateRawSync(plain, { maxOutputLength: CHUNK });
        } catch {
          throw fail(400, 'the backup file was changed or damaged', 'frame');
        }
        if (last === 0 && out.length !== CHUNK) throw fail(400, 'the backup file was changed or damaged', 'frame');
        yield out;
        if (last === 1) {
          if (fs.readSync(fd, lenBuf, 0, 1, pos) !== 0) throw fail(400, 'the backup file has more bytes after its end', 'extra');
          return;
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return {
    header,
    frames,
    verify() {
      const h = crypto.createHash('sha256');
      let size = 0;
      let n = 0;
      for (const c of frames()) {
        h.update(c);
        size += c.length;
        n++;
      }
      return { size, sha: h.digest('hex'), frames: n };
    },
  };
}
