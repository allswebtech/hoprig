// C3, demo data (src/preview/data.mjs dataPlan): which database the app's files name, and the preview's own one in its
// place, given through the program's environment. Nothing runs here. No password in the plan's JSON; the app's own
// database address in no environment of a default start. Made-up names and values only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-data');
test.after(() => box.cleanup());
const { dataPlan, dataAgain } = await import('../../src/preview/data.mjs');
const { recipeOf } = await import('../../src/preview/recipe.mjs');
const { idOf } = await import('../../src/preview/runner.mjs');

let n = 0;
const app = (files) => {
  const dir = path.join(box.workspace, `d${n++}`);
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return fs.realpathSync(dir);
};
const pkg = (scripts = {}, more = {}) => ({ name: 'shop-web', scripts: { dev: 'x', ...scripts }, dependencies: { next: '^16' }, ...more });
// A made-up password, two joined strings so that no line holds the shape of one.
const PASS = 'made-' + 'up-pass-7';
const none = () => false;
const tools = (...names) => (c) => names.includes(c);
const plan = (dir, o) => dataPlan(dir, recipeOf(dir), o);
const own = (dir) => path.join(box.state, 'previews', 'data', idOf(dir));
/** Every plan: no password in its JSON, and the app's own database address in none of its environment. */
const clean = (p, original) => {
  assert.ok(!JSON.stringify(p).includes(PASS), 'no password in the plan\'s JSON');
  for (const v of Object.values(p.env)) assert.notEqual(v, original);
};

test('C3 file: a SQLite or JSON file gets a file of the preview\'s own; seeded by the seed script', () => {
  const dir = app({ 'package.json': pkg({ seed: 'node seed.mjs' }), '.env': 'SITE_URL=http://localhost:3000\nDATABASE_URL=file:./real.json\n' });
  const p = plan(dir, { which: none });
  assert.deepEqual({ kind: p.kind, say: p.say, name: p.name, key: p.key, steps: p.steps, folder: p.folder }, { kind: 'file', say: 'DATA_OWN', name: 'real.json', key: 'DATABASE_URL', steps: [['npm', 'run', 'seed']], folder: own(dir) });
  assert.deepEqual(p.env, { DATABASE_URL: `file:${path.join(own(dir), 'real.json')}` });
  clean(p, 'file:./real.json');
  assert.deepEqual(dataAgain(p), { remove: own(dir) });
});

test('C3 file: Prisma on SQLite: db push without migrations, migrate deploy with them, its own seed', () => {
  const files = { 'package.json': pkg({}, { prisma: { seed: 'node prisma/seed.js' } }), '.env': 'DATABASE_URL="file:./dev.db"\n', 'prisma/schema.prisma': 'datasource db { provider = "sqlite" url = env("DATABASE_URL") }\n' };
  const a = plan(app(files), { which: none });
  assert.deepEqual([a.kind, a.say, a.steps], ['file', 'DATA_OWN', [['npx', 'prisma', 'db', 'push'], ['npx', 'prisma', 'db', 'seed']]]);
  const b = plan(app({ ...files, 'prisma/migrations/0001_init/migration.sql': '-- x' }), { which: none });
  assert.deepEqual(b.steps, [['npx', 'prisma', 'migrate', 'deploy'], ['npx', 'prisma', 'db', 'seed']]);
});

test('C3 server: PostgreSQL on this computer gets <name>_preview, made by createdb, the password only in the environment', () => {
  const url = `postgres://demo:${PASS}@localhost:5432/shop?schema=public`;
  const dir = app({ 'package.json': pkg({ 'db:migrate': 'x', 'db:seed': 'x' }), '.env': `DATABASE_URL=${url}\n` });
  const p = plan(dir, { which: tools('createdb') });
  assert.deepEqual({ kind: p.kind, say: p.say, name: p.name, make: p.make }, { kind: 'server', say: 'DATA_OWN', name: 'shop_preview', make: true });
  assert.deepEqual(p.steps, [['createdb', '-h', 'localhost', '-p', '5432', '-U', 'demo', 'shop_preview'], ['npm', 'run', 'db:migrate'], ['npm', 'run', 'db:seed']]);
  assert.equal(p.env.DATABASE_URL, `postgres://demo:${PASS}@localhost:5432/shop_preview?schema=public`);
  assert.equal(p.env.PGPASSWORD, PASS);
  assert.deepEqual(p.shown, { DATABASE_URL: 'postgres://demo:•••@localhost:5432/shop_preview?schema=public' });
  clean(p, url);
  assert.deepEqual(dataAgain(p), { say: 'DATA_AGAIN' });
});

test('C3 server: without createdb it cannot be made here (DATA_MAKE); Prisma makes it itself; MongoDB too; MySQL by mysqladmin', () => {
  const url = `postgresql://demo:${PASS}@127.0.0.1/shop`;
  const a = plan(app({ 'package.json': pkg({ seed: 'x' }), '.env.local': `DATABASE_URL=${url}\n` }), { which: none });
  assert.deepEqual([a.kind, a.say, a.make, a.name], ['server', 'DATA_MAKE', false, 'shop_preview']);
  clean(a, url);
  const b = plan(app({ 'package.json': pkg(), '.env': `DATABASE_URL=${url}\n`, 'prisma/schema.prisma': 'x' }), { which: none });
  assert.deepEqual([b.say, b.steps], ['DATA_EMPTY', [['npx', 'prisma', 'db', 'push']]]);
  const m = plan(app({ 'package.json': pkg({ 'seed:demo': 'x' }), '.env': 'MONGODB_URI=mongodb://localhost:27017/shop\n' }), { which: none });
  assert.deepEqual([m.kind, m.say, m.env, m.steps], ['server', 'DATA_OWN', { MONGODB_URI: 'mongodb://localhost:27017/shop_preview' }, [['npm', 'run', 'seed:demo']]]);
  const my = plan(app({ 'package.json': pkg({ demo: 'x' }), 'yarn.lock': '', '.env': `MYSQL_URL=mysql://demo:${PASS}@localhost:3306/shop\n` }), { which: tools('mysqladmin') });
  assert.deepEqual(my.steps, [['mysqladmin', '-h', 'localhost', '-P', '3306', '-u', 'demo', 'create', 'shop_preview'], ['yarn', 'run', 'demo']]);
  assert.equal(my.env.MYSQL_PWD, PASS);
  clean(my, `mysql://demo:${PASS}@localhost:3306/shop`);
});

test('C3 remote: a database not on this computer gets none and no start (DATA_REMOTE, the key and its file)', () => {
  for (const url of [`postgres://demo:${PASS}@db.example.com:5432/shop`, 'mongodb+srv://cluster0.example.net/shop']) {
    const p = plan(app({ 'package.json': pkg({ seed: 'x' }), '.env': `DATABASE_URL=${url}\n` }), { which: tools('createdb') });
    assert.deepEqual({ kind: p.kind, say: p.say, key: p.key, file: p.file, env: p.env, steps: p.steps }, { kind: 'remote', say: 'DATA_REMOTE', key: 'DATABASE_URL', file: '.env', env: {}, steps: [] });
    clean(p, url);
  }
});

test('C3 Laravel and Django: DB_HOST with DB_DATABASE or DB_NAME; their own migrate and seed', () => {
  const lara = app({ artisan: 'x', 'composer.json': '{}', 'database/seeders/DatabaseSeeder.php': 'x', '.env': `DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_PORT=3306\nDB_DATABASE=shop\nDB_USERNAME=demo\nDB_PASSWORD=${PASS}\n` });
  const l = plan(lara, { which: tools('mysqladmin') });
  assert.deepEqual([l.kind, l.say, l.env.DB_DATABASE, l.key], ['server', 'DATA_OWN', 'shop_preview', 'DB_DATABASE']);
  assert.deepEqual(l.steps, [['mysqladmin', '-h', '127.0.0.1', '-P', '3306', '-u', 'demo', 'create', 'shop_preview'], ['php', 'artisan', 'migrate', '--force'], ['php', 'artisan', 'db:seed', '--force']]);
  clean(l, 'shop');
  const lite = plan(app({ artisan: 'x', 'composer.json': '{}', '.env': 'DB_CONNECTION=sqlite\n' }), { which: none });
  assert.deepEqual([lite.kind, lite.say, lite.steps], ['file', 'DATA_EMPTY', [['php', 'artisan', 'migrate', '--force']]]);
  assert.match(lite.env.DB_DATABASE, /database\.sqlite$/);
  const dj = app({ 'manage.py': 'x', 'shop/fixtures/demo.json': '[]', 'shop/fixtures/demo_orders.json': '[]', 'shop/fixtures/prod.json': '[]', '.env': 'DB_HOST=localhost\nDB_PORT=5432\nDB_NAME=shop\nDB_USER=demo\n' });
  const d = plan(dj, { which: tools('createdb') });
  assert.deepEqual([d.kind, d.env, d.say], ['server', { DB_NAME: 'shop_preview' }, 'DATA_OWN']);
  assert.deepEqual(d.steps, [['createdb', '-h', 'localhost', '-p', '5432', '-U', 'demo', 'shop_preview'], ['python3', 'manage.py', 'migrate'], ['python3', 'manage.py', 'loaddata', 'demo', 'demo_orders']]);
});

test('C3: no database named is DATA_NONE; his choice of the real one is DATA_REAL with nothing added; his seed words win', () => {
  const p = plan(app({ 'package.json': pkg({ seed: 'x' }), '.env': 'SITE_URL=http://localhost:3000\nAPI_URL=http://localhost:4000\n' }), { which: none });
  assert.deepEqual(p, { kind: 'none', env: {}, steps: [], say: 'DATA_NONE' });
  const dir = app({ 'package.json': pkg({ seed: 'x' }), '.env': 'DATABASE_URL=file:./real.json\n' });
  const r = dataPlan(dir, { ...recipeOf(dir), data: 'real' }, { which: none });
  assert.deepEqual([r.kind, r.say, r.env, r.steps], ['file', 'DATA_REAL', {}, []]);
  const s = dataPlan(dir, { ...recipeOf(dir), seed: [['node', 'tools/demo.mjs']] }, { which: none });
  assert.deepEqual(s.steps, [['node', 'tools/demo.mjs']]);
});

test('7: a second database key that is not on this computer makes the plan remote, naming that key', () => {
  const dir = app({ 'package.json': pkg(), '.env': 'DATABASE_URL=postgres://localhost:5432/shop\nMONGODB_URI=mongodb+srv://db.example.net/shop\n' });
  const p = plan(dir, { which: tools('createdb') });
  assert.equal(p.kind, 'remote');
  assert.equal(p.key, 'MONGODB_URI');
  assert.deepEqual(Object.keys(p.env), []);
});

test('P3: a database address under another name (DIRECT_URL) gets the preview own one too; a remote one stops the start', () => {
  const local = app({ 'package.json': pkg(), '.env': 'DATABASE_URL=postgres://localhost:5432/shop\nDIRECT_URL=postgres://localhost:5432/shop\n' });
  const a = plan(local, { which: tools('createdb') });
  assert.equal(a.kind, 'server');
  assert.match(a.env.DATABASE_URL, /\/shop_preview$/);
  assert.match(a.env.DIRECT_URL, /\/shop_preview$/, 'a migrate step that reads DIRECT_URL meets the preview own database');
  const far = app({ 'package.json': pkg(), '.env': 'DATABASE_URL=postgres://localhost:5432/shop\nDIRECT_URL=postgres://db.example.net:5432/shop\n' });
  const b = plan(far, { which: tools('createdb') });
  assert.equal(b.kind, 'remote');
  assert.equal(b.key, 'DIRECT_URL');
});

test('the database keys are read from .env.development.local and .env.production too', () => {
  const a = app({ 'package.json': pkg(), '.env.development.local': 'DATABASE_URL=postgres://db.example.net/shop\n' });
  assert.equal(plan(a, { which: none }).kind, 'remote');
  const b = app({ 'package.json': pkg(), '.env': 'DATABASE_URL=postgres://localhost/shop\n', '.env.production': 'DATABASE_URL=postgres://db.example.net/shop\n' });
  const p = plan(b, { which: tools('createdb') });
  assert.equal(p.kind, 'remote');
  assert.equal(p.file, '.env.production');
});
