// The store keys, given once: Hoprig's key folder <config>/store/ (mode 700, each file mode 600), beside the other key
// folders of Hoprig's settings that a coding session is not let read (the key-folder guard of the hook).
//   play.json                 a Play service account's JSON key, or his own Google sign-in file (google.mjs)
//   apple.json                { keyId, issuerId } of his App Store Connect API key
//   AuthKey_<keyId>.p8        the key itself, as Apple gives it
// The Apple key has this one place for hoprig store and hoprig ios (both commands keep it here, both read it here). A key
// that hoprig ios kept before in apple/key.p8 and apple/key.json is moved here once (moveOldAppleKey).
// The files are copied in by `hoprig store key ...`; nothing here prints, logs or returns what is in them. The places
// where Apple's tools keep such a key are looked in by name only (findAppleKeys), so the doctor can say which file to give.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configDir } from '../paths.mjs';
import { replaceFile } from '../replacefile.mjs';
import { readGoogleKey } from './google.mjs';

export const keysDir = () => path.join(configDir(), 'store');
const playFile = () => path.join(keysDir(), 'play.json');
const appleFile = () => path.join(keysDir(), 'apple.json');
export const KEY_ID_RE = /^[A-Z0-9]{10}$/;
export const ISSUER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const P8_NAME = /^AuthKey_([A-Z0-9]{10})\.p8$/;
// Split, as in ios/signing.mjs: a scanner of the published code does not take the line for a key.
const PEM_BEGIN = '-----BEGIN ' + 'PRIVATE KEY-----';

function keep(file, text) {
  fs.mkdirSync(keysDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  replaceFile(tmp, file);
}

/** Keep the Google key file at `from` (checked first). → { kind: 'service' | 'user', email? }. */
export function keepPlayKey(from) {
  const raw = fs.readFileSync(from, 'utf8');
  const k = readGoogleKey(raw);
  keep(playFile(), raw);
  return k.kind === 'service' ? { kind: 'service', email: k.email } : { kind: 'user' };
}

/** The Play key that is kept, read: the key object of google.mjs, or null. */
export function playKey() {
  try {
    return readGoogleKey(fs.readFileSync(playFile(), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Keep the App Store Connect key at `from` (a file named AuthKey_<keyId>.p8, as Apple gives it) with its issuer id.
 * → { keyId }.
 */
export function keepAppleKey(from, issuerId) {
  const m = P8_NAME.exec(path.basename(from));
  if (!m) throw new Error('the key file is the one Apple gives, named AuthKey_<key id>.p8');
  if (!ISSUER_RE.test(String(issuerId))) throw new Error('the issuer id is the one App Store Connect shows above its keys (Users and Access, Integrations)');
  const raw = fs.readFileSync(from, 'utf8');
  if (!raw.includes(PEM_BEGIN) || raw.length > 4096) throw new Error('the key file is not an App Store Connect key');
  keepAppleKeyText(m[1], issuerId, raw);
  return { keyId: m[1] };
}

/** Keep an Apple key whose text and ids the caller has checked (hoprig ios key checks its own way). */
export function keepAppleKeyText(keyId, issuerId, text) {
  keep(path.join(keysDir(), `AuthKey_${keyId}.p8`), text);
  keep(appleFile(), `${JSON.stringify({ keyId, issuerId: issuerId.toLowerCase() }, null, 2)}\n`);
}

/**
 * The key hoprig ios kept before 0.5.0 (apple/key.p8 and apple/key.json in the key folder), moved once to the one place.
 * → { keyId } when it was moved now (the command says so once), else null. When this place already holds a key, the
 * old files go only if they hold the same key; another key is left where it is (an Apple key cannot be downloaded twice).
 */
export function moveOldAppleKey() {
  const dir = path.join(keysDir(), 'apple');
  let old;
  try {
    const ids = JSON.parse(fs.readFileSync(path.join(dir, 'key.json'), 'utf8'));
    const text = fs.readFileSync(path.join(dir, 'key.p8'), 'utf8');
    if (!KEY_ID_RE.test(ids.keyId) || !ISSUER_RE.test(ids.issuerId) || !text.includes(PEM_BEGIN)) return null;
    old = { keyId: ids.keyId, issuerId: ids.issuerId, text };
  } catch {
    return null;
  }
  const now = keptAppleKey();
  let moved = null;
  if (!now) {
    keepAppleKeyText(old.keyId, old.issuerId, old.text);
    moved = { keyId: old.keyId };
  } else if (now.keyId !== old.keyId || readOr(now.file) !== old.text) return null;
  for (const n of ['key.p8', 'key.json']) fs.rmSync(path.join(dir, n), { force: true });
  try {
    fs.rmdirSync(dir);
  } catch {
    /* something else is in it: left as it is */
  }
  return moved;
}

function readOr(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** The Apple key that is kept: { keyId, issuerId, file } or null (an old hoprig ios key is moved here first). */
export function appleKey() {
  moveOldAppleKey();
  return keptAppleKey();
}

function keptAppleKey() {
  try {
    const j = JSON.parse(fs.readFileSync(appleFile(), 'utf8'));
    if (!KEY_ID_RE.test(j.keyId) || !ISSUER_RE.test(j.issuerId)) return null;
    const file = path.join(keysDir(), `AuthKey_${j.keyId}.p8`);
    return fs.existsSync(file) ? { keyId: j.keyId, issuerId: j.issuerId, file } : null;
  } catch {
    return null;
  }
}

/** The App Store Connect key files in the places Apple's own tools keep them (names only, nothing read). */
export function findAppleKeys(home = os.homedir()) {
  const places = [['private_keys'], ['.private_keys'], ['.appstoreconnect', 'private_keys']].map((p) => path.join(home, ...p));
  const found = [];
  for (const d of places) {
    let names = [];
    try {
      names = fs.readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) if (P8_NAME.test(n)) found.push({ file: path.join(d, n), keyId: P8_NAME.exec(n)[1] });
  }
  return found;
}
