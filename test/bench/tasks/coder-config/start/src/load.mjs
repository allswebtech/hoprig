import fs from 'node:fs';

// Reads the settings file and refuses one that misses a setting or holds one this app does not know.
const KNOWN = { name: 'string', timeout: 'number', workers: 'number', queue: 'string' };

export function loadConfig(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const k of Object.keys(c)) if (!(k in KNOWN)) throw new Error(`unknown setting: ${k}`);
  for (const [k, t] of Object.entries(KNOWN)) if (typeof c[k] !== t) throw new Error(`setting ${k} must be a ${t}`);
  return c;
}
