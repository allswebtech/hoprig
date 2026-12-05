// Demo data of a preview (docs/PREVIEW.md "Demo data"): which database the app's files name, and the preview's own one
// in its place, given through the program's environment. Nothing runs here: the unit runs the steps on his press.
//
//   dataPlan(dir, recipe, { which }) → { kind: 'none' | 'file' | 'server' | 'remote', env, steps, say, name?, key?,
//                                        file?, folder?, touch?, make?, shown? }
//   dataAgain(plan) → { remove: folder } | { say: 'DATA_AGAIN' } | null      (Make the demo data again)
//
// Read from .env.local, .env.development, .env, .env.example (the first that names a key wins): DATABASE_URL,
// POSTGRES_URL, POSTGRES_PRISMA_URL, MYSQL_URL, MONGODB_URI, MONGO_URL, else DB_HOST with DB_DATABASE | DB_NAME (or
// Laravel's DB_CONNECTION=sqlite). kind: 'file' (SQLite or another file) → a file of the same name in `folder`
// (<state>/previews/data/<id>/, made by the unit; `touch`: an empty file the unit makes first); 'server' on this
// computer (PostgreSQL, MySQL, MariaDB, MongoDB) → the database <name>_preview there, made by createdb or mysqladmin when
// on the PATH (make), by MongoDB and Prisma themselves; 'remote' (not on this computer, or a kind Hoprig does not know)
// → none can be made and the preview does not start; 'none': the app names no database.
// steps (each a list of words, run once before the first start): create, migrate, seed; found by NAME: the scripts
// db:migrate, migrate, db:push and db:seed, seed, seed:demo, demo, demo:data; Prisma's schema and "prisma": { "seed" };
// Laravel's migrate and database/seeders; Django's migrate and fixtures named demo*; his own seed words first.
// say: the name of the sentence the page shows (DATA_OWN, DATA_EMPTY, DATA_MAKE, DATA_REMOTE, DATA_NONE, DATA_REAL:
// the page's words file). env: what the program gets; a password only there. Its JSON (and so any record or log of the
// plan) shows each value with the password as •••, as `shown` does for the page.
// recipe.data 'real' (his choice in the form, never the tool's): nothing is changed, DATA_REAL.
import fs from 'node:fs';
import path from 'node:path';
import { envLines } from './recipe.mjs';
import { idOf } from './runner.mjs';
import { markDir } from './store.mjs';
import { which as realWhich } from '../setup/system.mjs';

export const URL_KEYS = Object.freeze(['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'MYSQL_URL', 'MONGODB_URI', 'MONGO_URL']);
// The first file that names a setting gives its value; .env.production is read for its database keys too (a remote one
// there stops the start: dbKeys below).
const ENV_ORDER = ['.env.development.local', '.env.local', '.env.development', '.env', '.env.production', '.env.example'];
const MIGRATE = ['db:migrate', 'migrate', 'db:push'];
const SEED = ['db:seed', 'seed', 'seed:demo', 'demo', 'demo:data'];
const DOT = '•••';
export const dataFolder = (dir) => path.join(markDir(), 'data', idOf(dir));

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const has = (dir, name) => {
  try {
    return fs.statSync(path.join(dir, name)).isFile();
  } catch {
    return false;
  }
};
const list = (p) => {
  try {
    return fs.readdirSync(p);
  } catch {
    return [];
  }
};
const pkgOf = (dir) => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
};
const manager = (dir) => (has(dir, 'pnpm-lock.yaml') ? 'pnpm' : has(dir, 'yarn.lock') ? 'yarn' : has(dir, 'bun.lock') || has(dir, 'bun.lockb') ? 'bun' : 'npm');

/** The settings of the .env files: name → { value, file }, the first file that names it wins. */
function settingsOf(dir) {
  const out = new Map();
  for (const f of ENV_ORDER) for (const [k, v] of envLines(path.join(dir, f))) if (!out.has(k)) out.set(k, { value: v, file: f });
  return out;
}

const LOOP = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0)$/i;
const SCHEMES = { postgres: 'pg', postgresql: 'pg', mysql: 'mysql', mariadb: 'mysql', mongodb: 'mongo' };
/** The parts of a database address: { scheme, user, pass, hosts: [{ host, port }], db, prefix, rest } or null. */
function parse(url) {
  const m = /^([a-z][a-z0-9+.-]*):\/\/(?:([^:@/?#]*)(?::([^@/?#]*))?@)?([^/?#]*)(\/([^/?#]*))?(.*)$/i.exec(url);
  if (!m) return null;
  const dec = (v) => {
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  const hosts = m[4].split(',').map((h) => {
    const x = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(h) || [];
    return { host: x[1] || '', port: x[2] || null };
  });
  return { scheme: m[1].toLowerCase(), user: m[2] ? dec(m[2]) : null, pass: m[3] !== undefined ? dec(m[3]) : null, hosts, db: m[6] || '', head: url.slice(0, url.length - m[7].length - (m[5] || '').length), rest: m[7] };
}
const withDb = (u, name) => `${u.head}/${name}${u.rest}`;
const masked = (v) => String(v).replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/?#]*:)[^@/?#]*@/i, `$1${DOT}@`);
const local = (hosts) => hosts.length > 0 && hosts.every((h) => LOOP.test(h.host));
const previewName = (db, dir) => `${(db || path.basename(dir)).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 50)}_preview`;

/** The env of a plan: the values for the program, and a JSON that shows none of its passwords. */
function envOf(values, secret) {
  const env = { ...values };
  Object.defineProperty(env, 'toJSON', { value: () => Object.fromEntries(Object.entries(env).map(([k, v]) => [k, secret.has(k) ? DOT : masked(v)])), enumerable: false });
  return env;
}

/** Make, migrate and seed: the steps found by name. */
function stepsOf(dir, recipe, { create = null } = {}) {
  const steps = create ? [create] : [];
  const j = pkgOf(dir);
  const scripts = j && j.scripts && typeof j.scripts === 'object' ? j.scripts : {};
  const run = (s) => [manager(dir), 'run', s];
  const prisma = has(dir, 'prisma/schema.prisma');
  let seed = (recipe && Array.isArray(recipe.seed) && recipe.seed.length ? recipe.seed.map((s) => [...s]) : null);
  if (has(dir, 'artisan') && has(dir, 'composer.json')) {
    steps.push(['php', 'artisan', 'migrate', '--force']);
    if (!seed && isDir(path.join(dir, 'database/seeders'))) seed = [['php', 'artisan', 'db:seed', '--force']];
  } else if (has(dir, 'manage.py')) {
    const venv = path.join(dir, '.venv', 'bin', 'python');
    const py = has(dir, path.relative(dir, venv)) ? venv : 'python3';
    steps.push([py, 'manage.py', 'migrate']);
    const fixtures = [dir, ...list(dir).map((n) => path.join(dir, n)).filter(isDir)].flatMap((d) => list(path.join(d, 'fixtures')))
      .map((f) => /^(demo[\w-]*)\.(json|ya?ml|xml)$/.exec(f)).filter(Boolean).map((m) => m[1]);
    if (!seed && fixtures.length) seed = [[py, 'manage.py', 'loaddata', ...[...new Set(fixtures)].sort()]];
  } else {
    const m = MIGRATE.find((s) => typeof scripts[s] === 'string');
    if (m) steps.push(run(m));
    else if (prisma) steps.push(list(path.join(dir, 'prisma/migrations')).length ? ['npx', 'prisma', 'migrate', 'deploy'] : ['npx', 'prisma', 'db', 'push']);
    const s = SEED.find((x) => typeof scripts[x] === 'string');
    if (!seed && s) seed = [run(s)];
    if (!seed && prisma && j && j.prisma && typeof j.prisma.seed === 'string') seed = [['npx', 'prisma', 'db', 'seed']];
  }
  return { steps: [...steps, ...(seed || [])], seeded: !!seed, prisma };
}

/** Every database address the files name, in any file: URL_KEYS, and any other setting whose value is the address of
 *  a database server (DIRECT_URL, SHADOW_DATABASE_URL, …: a migrate step may read it). [{ key, value, file }] */
function dbKeys(dir) {
  const out = [];
  for (const f of ENV_ORDER) {
    for (const [k, v] of envLines(path.join(dir, f))) {
      if (!v) continue;
      const u = parse(v);
      if (URL_KEYS.includes(k) || (u && (SCHEMES[u.scheme] || u.scheme === 'mongodb+srv'))) out.push({ key: k, value: v, file: f });
    }
  }
  return out;
}
/** The first database address that is not on this computer: { key, file } or null. A file (file:, a .db path) is local. */
function farKey(dir, set) {
  for (const x of dbKeys(dir)) {
    if (/^file:/.test(x.value) || (!/^[a-z][a-z0-9+.-]*:/i.test(x.value) && /\.(db|sqlite3?)$/i.test(x.value))) continue;
    const u = parse(x.value);
    if (!u || u.scheme === 'mongodb+srv' || !local(u.hosts)) return { key: x.key, file: x.file };
  }
  const host = (set.get('DB_HOST') || {}).value;
  if (host && !LOOP.test(host)) return { key: 'DB_HOST', file: set.get('DB_HOST').file };
  return null;
}

/** Which database the app's files name: { key, value, file, how: 'url' | 'db' } or null. */
function namedOf(set) {
  for (const k of URL_KEYS) if (set.has(k) && set.get(k).value) return { key: k, ...set.get(k), how: 'url' };
  const name = ['DB_DATABASE', 'DB_NAME'].find((k) => set.has(k) && set.get(k).value);
  const conn = (set.get('DB_CONNECTION') || {}).value || '';
  if (conn === 'sqlite') return { key: name || 'DB_DATABASE', value: name ? set.get(name).value : '', file: (set.get('DB_CONNECTION') || {}).file, how: 'sqlite' };
  if (set.has('DB_HOST') && name) return { key: name, ...set.get(name), how: 'db' };
  return null;
}

export function dataPlan(dir, recipe = {}, { which = realWhich } = {}) {
  const set = settingsOf(dir);
  const named = namedOf(set);
  if (!named) return { kind: 'none', env: envOf({}, new Set()), steps: [], say: 'DATA_NONE' };
  const at = { key: named.key, file: named.file };
  const remote = () => ({ kind: 'remote', env: envOf({}, new Set()), steps: [], say: 'DATA_REMOTE', ...at });
  // Any database address of the files that is not on this computer stops the start, naming that key (must-fix 7).
  const far = farKey(dir, set);
  if (far) return { ...remote(), key: far.key, file: far.file };
  const on = (cmd) => !!which(cmd);
  const folder = dataFolder(dir);
  const fileKind = (name, value, touch = false) => {
    if (recipe.data === 'real') return { kind: 'file', env: envOf({}, new Set()), steps: [], say: 'DATA_REAL', name, ...at };
    const { steps, seeded } = stepsOf(dir, recipe);
    return { kind: 'file', env: envOf({ [named.key]: value }, new Set()), steps, say: seeded ? 'DATA_OWN' : 'DATA_EMPTY', name, folder, ...(touch ? { touch: path.join(folder, name) } : {}), ...at };
  };
  // A file: file:<path> (Prisma, the stand-in), a plain path to a SQLite file, Laravel's sqlite.
  if (named.how === 'sqlite') {
    const name = named.value ? path.basename(named.value) : 'database.sqlite';
    return fileKind(name, path.join(folder, name), true);
  }
  const v = named.value;
  const fm = /^file:([^?#]+)(.*)$/.exec(v);
  if (fm) {
    const name = path.basename(fm[1]);
    return fileKind(name, `file:${path.join(folder, name)}${fm[2]}`);
  }
  if (named.how === 'url' && !/^[a-z][a-z0-9+.-]*:/i.test(v) && /\.(db|sqlite3?)$/i.test(v)) {
    const name = path.basename(v);
    return fileKind(name, path.join(folder, name), true);
  }
  // A database server: by address, or by DB_HOST and the other DB_ names.
  let kind;
  let u;
  if (named.how === 'url') {
    u = parse(v);
    if (!u || u.scheme === 'mongodb+srv' || !SCHEMES[u.scheme] || !local(u.hosts)) return remote();
    kind = SCHEMES[u.scheme];
  } else {
    const host = (set.get('DB_HOST') || {}).value || '';
    if (!LOOP.test(host)) return { ...remote(), key: 'DB_HOST', file: (set.get('DB_HOST') || {}).file };
    const conn = ((set.get('DB_CONNECTION') || {}).value || '').toLowerCase();
    const port = (set.get('DB_PORT') || {}).value || null;
    kind = { pgsql: 'pg', postgres: 'pg', postgresql: 'pg', mysql: 'mysql', mariadb: 'mysql', mongodb: 'mongo' }[conn] || { 5432: 'pg', 3306: 'mysql', 27017: 'mongo' }[port] || null;
    u = { user: (set.get('DB_USERNAME') || set.get('DB_USER') || {}).value || null, pass: (set.get('DB_PASSWORD') || {}).value || null, hosts: [{ host, port }], db: v };
  }
  const name = previewName(u.db, dir);
  if (recipe.data === 'real') return { kind: 'server', env: envOf({}, new Set()), steps: [], say: 'DATA_REAL', name: u.db, ...at };
  const values = {};
  if (named.how === 'url') {
    // Every database address that names the same database gets the preview's own (POSTGRES_URL beside
    // POSTGRES_PRISMA_URL, a DIRECT_URL a migrate step reads).
    for (const { key: k } of dbKeys(dir)) {
      const x = set.has(k) ? parse(set.get(k).value) : null;
      if (x && x.db === u.db && SCHEMES[x.scheme] === kind && local(x.hosts)) values[k] = withDb(x, name);
    }
  } else values[named.key] = name;
  const secret = new Set();
  const pass = u.pass || null;
  if (pass && kind === 'pg') (values.PGPASSWORD = pass, secret.add('PGPASSWORD'));
  if (pass && kind === 'mysql') (values.MYSQL_PWD = pass, secret.add('MYSQL_PWD'));
  const h = u.hosts[0];
  const prismaMakes = has(dir, 'prisma/schema.prisma') && named.how === 'url';
  let create = null;
  let make = kind === 'mongo' || prismaMakes;
  if (!make && kind === 'pg' && on('createdb')) create = ['createdb', '-h', h.host, ...(h.port ? ['-p', h.port] : []), ...(u.user ? ['-U', u.user] : []), name];
  if (!make && kind === 'mysql' && on('mysqladmin')) create = ['mysqladmin', '-h', h.host, ...(h.port ? ['-P', h.port] : []), ...(u.user ? ['-u', u.user] : []), 'create', name];
  if (create) make = true;
  const { steps, seeded } = stepsOf(dir, recipe, { create });
  const shown = Object.fromEntries(Object.entries(values).filter(([k]) => !secret.has(k)).map(([k, x]) => [k, masked(x)]));
  return { kind: 'server', env: envOf(values, secret), steps, say: !make ? 'DATA_MAKE' : seeded ? 'DATA_OWN' : 'DATA_EMPTY', name, make, shown, ...at };
}

/** Make the demo data again: a file one is removed (the unit makes and fills it at the next start); a server one is
 *  dropped by him (DATA_AGAIN). */
export function dataAgain(plan) {
  if (!plan) return null;
  if (plan.kind === 'file' && plan.folder) return { remove: plan.folder };
  if (plan.kind === 'server') return { say: 'DATA_AGAIN' };
  return null;
}
