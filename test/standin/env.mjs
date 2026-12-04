// The stand-in app's settings: its own environment first, then <dir>/.env for the names the environment does not have
// (as Next.js, Vite, Nuxt, react-scripts and Laravel do: a .env file never overwrites the process environment).
import fs from 'node:fs';
import path from 'node:path';

export function settings(dir, env = process.env) {
  const out = { ...env };
  let text = '';
  try {
    text = fs.readFileSync(path.join(dir, '.env'), 'utf8');
  } catch { /* no .env */ }
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    if (!Object.hasOwn(out, m[1])) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** The JSON file a DATABASE_URL of the form file:<path> names, relative to `dir`; null for anything else. */
export function dataFile(dir, url) {
  const m = /^file:(.+)$/.exec(String(url || ''));
  return m ? path.resolve(dir, m[1]) : null;
}
