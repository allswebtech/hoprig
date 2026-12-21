// The panels this computer is linked to: Hoprig's key folder for hosting panels, <config>/host/ (mode 700).
//   links.json      the links, no secret in it: { links: [{ name, panel: 'cpanel' | 'whm', host, port, user, pin,
//                   token: { name, kind, expires, made }, linked, made: [WHM test accounts Hoprig made] }] }
//   <name>.env      the link's token, one TOKEN= line, mode 600, written whole through a temporary file
//   <name>.<what>.env  a password Hoprig made on that panel (a database user's, a test account's), one PASSWORD= line,
//                   mode 600; never shown. Unlinking keeps them: the passwords stay valid on the panel.
// The token is read only by the code that calls the panel (src/host/ops.mjs callOp): never printed, never logged,
// never part of an answer, a page or a command line. The sessions' guard holds this folder like the connectors' keys
// (lane HG5: hostKeyDir is the folder it names).
import fs from 'node:fs';
import path from 'node:path';
import { badValue } from '../connectors/secrets.mjs';
import { HostError } from './client.mjs';
import { NAME_RE } from '../connectors/model.mjs';
import { configDir } from '../paths.mjs';
import { parseEnv } from '../profiles.mjs';
import { replaceFile } from '../replacefile.mjs';

export const hostKeyDir = () => path.join(configDir(), 'host');
const listFile = () => path.join(hostKeyDir(), 'links.json');
const keyFile = (name) => {
  if (!NAME_RE.test(String(name))) throw new HostError('a link name is a-z, 0-9 and dashes, 32 characters at most', 'name');
  return path.join(hostKeyDir(), `${name}.env`);
};
const quote = (v) => `"${v.replace(/(["\\$`])/g, '\\$1')}"`;

function writeWhole(file, text) {
  fs.mkdirSync(hostKeyDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  replaceFile(tmp, file);
}

/** Every link, in the order they were made. */
export function listLinks() {
  try {
    const v = JSON.parse(fs.readFileSync(listFile(), 'utf8'));
    return Array.isArray(v?.links) ? v.links.filter((l) => l && NAME_RE.test(String(l.name))) : [];
  } catch {
    return [];
  }
}

export const getLink = (name) => listLinks().find((l) => l.name === name) || null;

/** A name for a new link from the panel's address: "cp.example.com" → "cp-example-com". */
export function nameFor(host) {
  const base = String(host).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'panel';
  return NAME_RE.test(base) ? base : 'panel';
}

/** The token of link `name`, or null. */
export function readKey(name) {
  try {
    const v = parseEnv(fs.readFileSync(keyFile(name), 'utf8')).TOKEN;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** Keep `link` (replacing one of its name) and its `token`: the key first, then the list that names it. */
export function saveLink(link, token) {
  const bad = badValue(token);
  if (bad) throw new HostError(bad.replace(/^a key/, 'a token'), 'token');
  writeWhole(keyFile(link.name), `TOKEN=${quote(token)}\n`);
  const links = listLinks().filter((l) => l.name !== link.name);
  links.push(link);
  writeWhole(listFile(), `${JSON.stringify({ links }, null, 1)}\n`);
}

/** Remove link `name` and its key at once. → whether there was one. */
export function removeLink(name) {
  const had = getLink(name) !== null;
  fs.rmSync(keyFile(name), { force: true });
  if (had) writeWhole(listFile(), `${JSON.stringify({ links: listLinks().filter((l) => l.name !== name) }, null, 1)}\n`);
  return had;
}

const SECRET_LABEL = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The file a password Hoprig made is kept in (the done line names it: the owner reads it in his own terminal). */
export const secretFile = (name, label) => {
  if (!SECRET_LABEL.test(String(label))) throw new HostError('a kept password is named by letters, digits, dashes and underscores', 'name');
  return keyFile(name).replace(/\.env$/, `.${label}.env`);
};

/** Keep a password Hoprig made on link `name`'s panel, as `label` (db-<user>, account-<user>). Never shown again. */
export function keepSecret(name, label, value) {
  writeWhole(secretFile(name, label), `PASSWORD=${quote(String(value))}\n`);
}

/** A password Hoprig kept for link `name` as `label`, or null. */
export function readSecret(name, label) {
  try {
    const v = parseEnv(fs.readFileSync(secretFile(name, label), 'utf8')).PASSWORD;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** Change link `name`'s record (never its key): `fn(link)` gives the new one. → the new link, or null when there is none. */
export function updateLink(name, fn) {
  const links = listLinks();
  const i = links.findIndex((l) => l.name === name);
  if (i < 0) return null;
  links[i] = { ...fn(links[i]), name };
  writeWhole(listFile(), `${JSON.stringify({ links }, null, 1)}\n`);
  return links[i];
}
