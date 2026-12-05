// A connector's keys (D4): <config>/connectors/<name>.env, mode 600, written as the providers' files are (KEY=value
// lines, replaced whole through a temporary file). Read only by the server, for a chat's run file and for Test: never
// sent to a page, a log, a review or a command line. Remove deletes the file at once.
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../paths.mjs';
import { parseEnv } from '../profiles.mjs';
import { replaceFile } from '../replacefile.mjs';
import { NAME_RE } from './model.mjs';

export const SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const dir = () => path.join(configDir(), 'connectors');
const fileOf = (name) => {
  if (!NAME_RE.test(String(name))) throw new Error('not a connector name');
  return path.join(dir(), `${name}.env`);
};
const quote = (v) => `"${v.replace(/(["\\$`])/g, '\\$1')}"`;

/** What is wrong with a key's value, or null: one line, 4096 characters at most. Never says the value. */
export function badValue(v) {
  if (typeof v !== 'string' || !v) return 'a key is text';
  if (v.length > 4096) return 'a key is 4096 characters at most';
  if (/[\r\n\0]/.test(v)) return 'a key is one line';
  return null;
}

/** The keys of connector `name`: { NAME: value }, {} when there are none. */
export function readSecrets(name) {
  try {
    return parseEnv(fs.readFileSync(fileOf(name), 'utf8'));
  } catch {
    return {};
  }
}

/** Keep `values` ({ NAME: value }) for connector `name`, beside the ones it has (a value given replaces its own). */
export function writeSecrets(name, values) {
  const all = { ...readSecrets(name) };
  for (const [k, v] of Object.entries(values || {})) {
    if (!SECRET_NAME_RE.test(k)) throw new Error('a key name is A-Z, 0-9 and _');
    const bad = badValue(v);
    if (bad) throw new Error(bad);
    all[k] = v;
  }
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const file = fileOf(name);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${Object.entries(all).map(([k, v]) => `${k}=${quote(v)}`).join('\n')}\n`, { mode: 0o600 });
  replaceFile(tmp, file);
}

/** Whether connector `name` holds every key it needs (`names`). */
export const hasSecrets = (name, names) => {
  const s = readSecrets(name);
  return names.every((n) => typeof s[n] === 'string' && s[n] !== '');
};

/** Remove: the key file goes at once. */
export const deleteSecrets = (name) => fs.rmSync(fileOf(name), { force: true });
