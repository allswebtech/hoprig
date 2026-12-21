// The App Store Connect API key the person gives Hoprig once, for the signed build on GitHub's Mac and for the upload
// from this computer. It is the one Apple key of hoprig store (src/store/keys.mjs: <config>/store/AuthKey_<key id>.p8
// and apple.json), given once by either command; the key-folder guard (src/keywall.mjs) keeps that folder from a
// session's own tools in every mode. No Apple ID and no password, ever: the key is
// Apple's own way for a program (a .p8 file made in App Store Connect, Users and Access, Integrations).
//
//   saveKey({ from, keyId, issuerId }) → { keyId } or { error }   the .p8 copied in (mode 600), its ids beside it
//   readKey()  → { keyId, issuerId, p8 } or null                   for Hoprig's own process only: never printed
//   keyFacts() → { given, keyId }                                  what may be shown
//   secretsOf(key) → the signed job's secrets by their names in the workflow
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ISSUER_RE, KEY_ID_RE, appleKey, keepAppleKeyText } from '../store/keys.mjs';
import { SECRETS } from './workflow.mjs';

export { ISSUER_RE, KEY_ID_RE };
const BEGIN = '-----BEGIN ' + 'PRIVATE KEY-----';
const END = '-----END ' + 'PRIVATE KEY-----';
const P8_MAX = 4096;

/** The key id in Apple's file name (AuthKey_<id>.p8), or null. */
export const idFromName = (name) => {
  const m = /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(path.basename(String(name || '')));
  return m ? m[1] : null;
};

/** Copy his .p8 in, with its key id (from the file's name when he gives none) and the issuer id. */
export function saveKey({ from, keyId = null, issuerId }) {
  const id = keyId || idFromName(from);
  if (!id || !KEY_ID_RE.test(id)) return { error: 'The key id is 10 capital letters and digits (App Store Connect shows it beside the key; Apple names the file AuthKey_<key id>.p8).' };
  if (!ISSUER_RE.test(String(issuerId || ''))) return { error: 'The issuer id is the long id App Store Connect shows above the keys (8-4-4-4-12 letters and digits).' };
  let text;
  try {
    const st = fs.statSync(from);
    if (!st.isFile() || st.size > P8_MAX) return { error: 'That is not an App Store Connect key file (.p8).' };
    text = fs.readFileSync(from, 'utf8');
  } catch {
    return { error: 'Hoprig cannot read that file.' };
  }
  const t = text.replace(/\r\n/g, '\n').trim();
  if (!t.startsWith(BEGIN) || !t.endsWith(END)) return { error: 'That is not an App Store Connect key file (.p8).' };
  try {
    crypto.createPrivateKey(t);
  } catch {
    return { error: 'That is not an App Store Connect key file (.p8).' };
  }
  keepAppleKeyText(id, issuerId, `${t}\n`);
  return { keyId: id };
}

export function readKey() {
  const k = appleKey();
  if (!k) return null;
  try {
    const p8 = fs.readFileSync(k.file, 'utf8');
    return p8.includes(BEGIN) ? { keyId: k.keyId, issuerId: k.issuerId, p8, file: k.file } : null;
  } catch {
    return null;
  }
}

export function keyFacts() {
  const k = readKey();
  return k ? { given: true, keyId: k.keyId } : { given: false, keyId: null };
}

export const secretsOf = (k) => ({ [SECRETS.key]: k.p8, [SECRETS.keyId]: k.keyId, [SECRETS.issuer]: k.issuerId });
/** A mark of what was sent to a repository's secrets (never the values): sent again only when the key changed. */
export const secretsMark = (k, repo) => crypto.createHash('sha256').update(`${repo}\n${k.keyId}\n${k.issuerId}\n${k.p8}`).digest('hex');
