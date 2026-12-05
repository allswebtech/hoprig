// How a candidate starts (docs/PREVIEW.md, the recipe): his own kept recipe, else his confirmed command, else the
// project's "preview" block (someone else's words until his yes: the runner asks), else the detected start.
//
//   recipeOf(dir) → { run?, port?, addressEnv: [], setup: [], health: '/', signin: null, locks: [], source }
//   cleanRecipe(v) → { recipe } | { error }
//
// run: the words ({port} where the port goes); addressEnv: the names of the settings that carry the preview's address
// (KEY, or KEY={address}/path); setup: the commands before the first start, each a list of words; health: the path
// that must answer before the link is given; signin: his hint shown beside the link (never a real password); locks:
// plain files inside the folder an earlier run may leave; source: 'kept' | 'confirmed' | 'project' | 'detected' | null.
// seed: the demo-data commands of the project's block (data.mjs runs them on the preview's own database); data: 'own'
// (the default: a database of the preview's own) | 'real' (his choice in the form: the database the app's files name);
// allowed: false while the project's block waits for his yes for exactly its words (allow.mjs).
// Detected: the address names from the .env files (addressNames), the install by lockfile while node_modules is
// missing, the lock files of its kind (Next.js: NEXT_LOCKS), Expo's web start (detect.mjs).
// No value of an environment key is ever read into a recipe: only names.
import fs from 'node:fs';
import path from 'node:path';
import { cleanPreview, readPreview, PORT_WORD, ADDRESS_NAME } from './manifest.mjs';
import { detect } from './detect.mjs';
import { store } from './store.mjs';
import { isAllowed } from '../ship/allow.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const base = () => ({ addressEnv: [], setup: [], seed: [], health: '/', signin: null, locks: [], data: 'own' });
const NAME_RE = ADDRESS_NAME;
const KEYS = ['run', 'port', 'addressEnv', 'setup', 'seed', 'health', 'signin', 'locks', 'data'];

// The names that carry a site's own address (C2); a *_URL or *_ORIGIN name of one of these words whose value is a
// loopback address; never a name of a database, a cache or another service's API.
export const ADDRESS_KNOWN = Object.freeze(['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_BASE_URL', 'NEXTAUTH_URL', 'AUTH_URL', 'SITE_URL', 'APP_URL', 'BASE_URL', 'PUBLIC_URL', 'ORIGIN', 'NUXT_PUBLIC_SITE_URL', 'VITE_SITE_URL', 'VITE_APP_URL']);
const SITE_WORDS = ['SITE', 'APP', 'BASE', 'PUBLIC', 'AUTH', 'WEB', 'FRONTEND'];
const NEVER_WORDS = ['API', 'DATABASE', 'DB', 'REDIS', 'MONGO'];
export const ENV_FILES = Object.freeze(['.env', '.env.local', '.env.development', '.env.example']);
// Next.js's dev lock and build lock, as Next.js 16.4.6 names them (its setup-dev-bundler.js and build/index.js).
export const NEXT_LOCKS = Object.freeze(['.next/dev/lock', '.next/lock']);
const LOCKS = { next: NEXT_LOCKS };
const ENV_MAX = 256 * 1024;
const isLoopback = (v) => /^https?:\/\/(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(v);

/** The lines of a .env file as [name, value]; the value is only looked at, never kept (here and in data.mjs). */
export function envLines(file) {
  let text;
  try {
    if (fs.statSync(file).size > ENV_MAX) return [];
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = /^(["'])(.*?)\1/.exec(v);
    v = q ? q[2] : v.replace(/\s+#.*$/, '');
    out.push([m[1], v]);
  }
  return out;
}

/** The names of the settings in the .env files of `dir` that carry the site's own address (sorted; names only). */
export function addressNames(dir) {
  const names = new Set();
  for (const f of ENV_FILES) {
    for (const [name, value] of envLines(path.join(dir, f))) {
      const parts = name.toUpperCase().split('_').filter(Boolean);
      if (parts.some((w) => NEVER_WORDS.includes(w))) continue;
      if (ADDRESS_KNOWN.includes(name)) names.add(name);
      else if (/_(URL|ORIGIN)$/.test(name) && parts.some((w) => SITE_WORDS.includes(w)) && isLoopback(value)) names.add(name);
    }
  }
  return [...names].sort();
}

const has = (dir, name) => {
  try {
    return fs.statSync(path.join(dir, name)).isFile();
  } catch {
    return false;
  }
};
/** The install by lockfile, while node_modules is missing: [words] or null. */
export function installOf(dir) {
  if (!has(dir, 'package.json') || fs.existsSync(path.join(dir, 'node_modules'))) return null;
  if (has(dir, 'pnpm-lock.yaml')) return ['pnpm', 'install', '--frozen-lockfile'];
  if (has(dir, 'yarn.lock')) return ['yarn', 'install', '--frozen-lockfile'];
  if (has(dir, 'bun.lock') || has(dir, 'bun.lockb')) return ['bun', 'install', '--frozen-lockfile'];
  if (has(dir, 'package-lock.json')) return ['npm', 'ci'];
  return ['npm', 'install'];
}
const INSTALLS = new Set(['install', 'i', 'ci', 'add']);
/** His or the project's steps, with the install first when node_modules is missing and no step installs already. */
const withInstall = (dir, steps) => {
  const i = installOf(dir);
  if (!i || steps.some((s) => s[0] === i[0] && INSTALLS.has(s[1]))) return steps;
  return [i, ...steps];
};

/** Check the shape of a recipe he keeps: { recipe } (canonical) or { error } in plain words. */
export function cleanRecipe(v) {
  if (!isObj(v)) return { error: 'a recipe is { "run": [...words] }' };
  for (const k of Object.keys(v)) if (!KEYS.includes(k)) return { error: `"${String(k).slice(0, 30)}" is not something a recipe takes` };
  const p = cleanPreview({ run: v.run, ...(v.port !== undefined ? { port: v.port } : {}) });
  if (p.error) return { error: p.error };
  const out = { ...base(), run: p.block.run, port: p.block.port };
  if (v.addressEnv !== undefined) {
    if (!Array.isArray(v.addressEnv) || v.addressEnv.length > 10 || v.addressEnv.some((n) => typeof n !== 'string' || !NAME_RE.test(n))) return { error: 'the address settings are names such as SITE_URL (at most 10)' };
    out.addressEnv = [...new Set(v.addressEnv)];
  }
  if (v.setup !== undefined) {
    if (!Array.isArray(v.setup) || v.setup.length > 10) return { error: 'the steps before the start are at most 10 commands' };
    const steps = [];
    for (const s of v.setup) {
      const c = cleanPreview({ run: s });
      if (c.error) return { error: c.error.replace('"preview.run"', 'a step before the start') };
      steps.push(c.block.run);
    }
    out.setup = steps;
  }
  if (v.seed !== undefined) {
    if (!Array.isArray(v.seed) || v.seed.length > 10) return { error: 'the demo-data steps are at most 10 commands' };
    const steps = [];
    for (const s of v.seed) {
      const c = cleanPreview({ run: s });
      if (c.error) return { error: c.error.replace('"preview.run"', 'a demo-data step') };
      steps.push(c.block.run);
    }
    out.seed = steps;
  }
  if (v.data !== undefined) {
    if (v.data !== 'own' && v.data !== 'real') return { error: 'the data is "own" (a database of the preview\'s own) or "real"' };
    out.data = v.data;
  }
  if (v.health !== undefined) {
    if (typeof v.health !== 'string' || !/^\/[^\s]{0,200}$/.test(v.health)) return { error: 'the health path starts with / and has no space' };
    out.health = v.health;
  }
  if (v.signin !== undefined && v.signin !== null) {
    if (typeof v.signin !== 'string' || v.signin.length > 200 || /[\r\n]/.test(v.signin)) return { error: 'the sign-in hint is one line of at most 200 characters' };
    out.signin = v.signin.trim() || null;
  }
  if (v.locks !== undefined) {
    if (!Array.isArray(v.locks) || v.locks.length > 10 || v.locks.some((f) => typeof f !== 'string' || !f || f.startsWith('/') || f.split('/').includes('..'))) return { error: 'the lock files are paths inside the folder' };
    out.locks = [...v.locks];
  }
  return { recipe: out };
}

/** The recipe of the folder `dir`. */
export function recipeOf(dir) {
  const d = detect(dir, PORT_WORD);
  const locks = (more = []) => [...new Set([...(d && LOCKS[d.kind] ? LOCKS[d.kind] : []), ...more])];
  const kept = store.recipe(dir);
  if (kept) {
    const c = cleanRecipe(kept);
    if (c.recipe) return { ...c.recipe, setup: withInstall(dir, c.recipe.setup), locks: locks(c.recipe.locks), allowed: true, source: 'kept' };
  }
  const found = { ...base(), addressEnv: addressNames(dir), setup: withInstall(dir, []), locks: locks() };
  const mine = store.command(dir);
  if (mine) return { ...found, run: [...mine.run], port: mine.port, allowed: true, source: 'confirmed' };
  const pj = readPreview(dir);
  if (pj.block) {
    const b = pj.block;
    return {
      ...found, run: [...b.run], port: b.port,
      ...(b.address_env ? { addressEnv: [...b.address_env] } : {}),
      setup: withInstall(dir, b.setup || []), seed: b.seed || [], health: b.health || '/', signin: b.signin ?? null,
      allowed: isAllowed(dir, 'preview', b), source: 'project',
    };
  }
  if (d) return { ...found, run: [...d.argv], port: PORT_WORD, kind: d.kind, allowed: true, source: 'detected' };
  return { ...base(), allowed: false, source: null };
}
