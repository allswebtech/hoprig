// The mail libraries (IMAP, SMTP). They are installed only when an email account is added: a user of WhatsApp alone has
// none of them. As Inbox's other library (../deps.mjs): an exact lock (deps/), `npm ci --ignore-scripts` into a folder
// of its own (<tools>/desk/mail, inside what Inbox's process may read), imported from there alone. The install itself is
// the dashboard's (install.mjs): Inbox's process starts no program.
// Only node: imports and Desk's own modules, so Desk's process loads it under its permissions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { entryOf } from '../deps.mjs';
import { deskToolsDir } from '../paths.mjs';

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), 'deps');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
export const MAIL_DEPS = Object.freeze(readJson(path.join(source, 'package.json')).dependencies);
export const mailLibsDir = () => path.join(deskToolsDir(), 'mail');
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** Copy the package.json and the lock into `dir` (made mode 700). */
export function stageMail(dir = mailLibsDir()) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(source, f), path.join(dir, f));
  return dir;
}

/** Is `dir` exactly the lock? Read from the files. */
export function mailInstalled(dir = mailLibsDir()) {
  try {
    if (sha256(path.join(dir, 'package-lock.json')) !== sha256(path.join(source, 'package-lock.json'))) return false;
    return Object.entries(readJson(path.join(dir, 'package-lock.json')).packages)
      .every(([rel, want]) => !rel.startsWith('node_modules/') || want.optional || want.peer || readJson(path.join(dir, rel, 'package.json')).version === want.version);
  } catch {
    return false;
  }
}

/** The default export of one of the mail libraries, from its own folder. */
export async function importMail(name, dir = mailLibsDir()) {
  if (!Object.hasOwn(MAIL_DEPS, name)) throw new Error(`not one of Inbox's mail libraries: ${name}`);
  const root = path.join(dir, 'node_modules', name);
  const entry = path.resolve(root, entryOf(readJson(path.join(root, 'package.json'))));
  if (!entry.startsWith(root + path.sep)) throw new Error(`the entry of ${name} lies outside it`);
  return import(pathToFileURL(entry).href);
}
