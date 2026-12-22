// The key file of one WhatsApp Cloud API number: `<config>/desk/api/<number>.env` (paths.mjs apiKeyFile), in Desk's key
// folder (mode 700, the file 600; no session's tools read it, src/keywall.mjs). KEY=value lines:
//   WHATSAPP_TOKEN            the system user's access token (pasted by the owner)
//   WHATSAPP_APP_SECRET       the app secret: checks Meta's webhook signatures, makes every call's appsecret_proof
//   WHATSAPP_VERIFY_TOKEN     made by Desk at the connect, pasted by the owner into Meta's callback settings
//   WHATSAPP_PHONE_NUMBER_ID  Meta's id of the number (not a secret; here so the number runs from one file)
//   WHATSAPP_BUSINESS_ID      the WhatsApp business account the number is under (its templates), when Meta named it
//   WHATSAPP_TOKEN_ENDS       the token's end date in ms since 1970, empty when it never ends
// The file is written whole through replaceFile, so a reader never sees half of it. Its values are never logged,
// returned by a route or put in an error.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../../replacefile.mjs';
import { apiKeyFile } from '../paths.mjs';

const VALUE = /^[\x21-\x7e]{1,2048}$/;
const LINES = { token: 'WHATSAPP_TOKEN', appSecret: 'WHATSAPP_APP_SECRET', verifyToken: 'WHATSAPP_VERIFY_TOKEN', phoneNumberId: 'WHATSAPP_PHONE_NUMBER_ID', businessId: 'WHATSAPP_BUSINESS_ID', tokenEnds: 'WHATSAPP_TOKEN_ENDS' };
const NEEDED = ['token', 'appSecret', 'verifyToken', 'phoneNumberId'];
const META_ID = /^[0-9]{1,40}$/;

/** A new verify token for Meta's callback handshake: 32 random bytes, base64url (43 characters). */
export const makeVerifyToken = () => crypto.randomBytes(32).toString('base64url');

function checked(v) {
  for (const k of ['token', 'appSecret', 'verifyToken']) if (typeof v[k] !== 'string' || !VALUE.test(v[k])) throw new Error(`not a ${k}`);
  if (typeof v.phoneNumberId !== 'string' || !META_ID.test(v.phoneNumberId)) throw new Error('not a phoneNumberId');
  if (v.businessId != null && (typeof v.businessId !== 'string' || !META_ID.test(v.businessId))) throw new Error('not a businessId');
  if (v.tokenEnds != null && (!Number.isSafeInteger(v.tokenEnds) || v.tokenEnds < 0)) throw new Error('not a tokenEnds');
  return { token: v.token, appSecret: v.appSecret, verifyToken: v.verifyToken, phoneNumberId: v.phoneNumberId, businessId: v.businessId ?? null, tokenEnds: v.tokenEnds ?? null };
}

/** Write the key file of number `id` (a Desk number id) whole. */
export function writeApiKeys(id, values) {
  const file = apiKeyFile(id);
  const v = checked(values);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const text = Object.entries(LINES).map(([k, name]) => `${name}=${v[k] ?? ''}`).join('\n') + '\n';
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  replaceFile(tmp, file);
}

/** The keys of number `id`, or null when its file is missing or lacks a needed line. */
export function readApiKeys(id) {
  let text;
  try {
    text = fs.readFileSync(apiKeyFile(id), 'utf8');
  } catch {
    return null;
  }
  const byName = new Map();
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) byName.set(line.slice(0, i), line.slice(i + 1));
  }
  const v = {};
  for (const [k, name] of Object.entries(LINES)) v[k] = byName.get(name) || null;
  if (NEEDED.some((k) => !v[k])) return null;
  v.tokenEnds = v.tokenEnds && /^[0-9]{1,16}$/.test(v.tokenEnds) ? Number(v.tokenEnds) : null;
  try {
    return checked(v);
  } catch {
    return null;
  }
}

/** Forget number `id`'s keys (Remove an API number). */
export function removeApiKeys(id) {
  fs.rmSync(apiKeyFile(id), { force: true });
}
