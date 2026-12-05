// C2, how a candidate starts (src/preview/recipe.mjs): his kept recipe, else the project's "preview" block (his yes for
// exactly it), else detected: the names that carry the address (from the .env files: names only, never a value), the
// install while node_modules is missing, the lock files by kind, Expo's web start. Made-up names and values only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('preview-recipe');
test.after(() => box.cleanup());
const { recipeOf, cleanRecipe, addressNames, NEXT_LOCKS } = await import('../../src/preview/recipe.mjs');
const { detect } = await import('../../src/preview/detect.mjs');
const { cleanPreview } = await import('../../src/preview/manifest.mjs');
const { allow } = await import('../../src/ship/allow.mjs');
const { store } = await import('../../src/preview/store.mjs');

let n = 0;
const app = (files) => {
  const dir = path.join(box.workspace, `r${n++}`);
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return fs.realpathSync(dir);
};
const pkg = (deps, scripts = { dev: 'x' }) => ({ name: 'shop-web', scripts, dependencies: deps });
// A made-up secret value, two joined strings so that no line holds its shape.
const SECRET = 'not-a-' + 'real-value-42';

test('C2: the address names come from the .env files: the known ones, and loopback *_URL names of the site; never a value', () => {
  const dir = app({
    'package.json': pkg({ next: '^16' }),
    '.env': `# made up\nDATABASE_URL=postgres://demo:${SECRET}@localhost:5432/shop\nAPI_URL=http://localhost:4000\nexport APP_WEB_URL="http://127.0.0.1:3000"\nFRONTEND_ORIGIN=https://shop.example.com\nAUTH_SECRET=${SECRET}\n`,
    '.env.local': 'NEXTAUTH_URL=http://localhost:3000 # sign-in\nREDIS_APP_URL=http://localhost:6379\n',
    '.env.example': 'SITE_URL=\n',
  });
  assert.deepEqual(addressNames(dir), ['APP_WEB_URL', 'NEXTAUTH_URL', 'SITE_URL']);
  const r = recipeOf(dir);
  assert.deepEqual(r.addressEnv, ['APP_WEB_URL', 'NEXTAUTH_URL', 'SITE_URL']);
  assert.equal(r.source, 'detected');
  assert.ok(!JSON.stringify(r).includes(SECRET), 'no value of the .env files is in the recipe');
  assert.ok(!JSON.stringify(r).includes('localhost:3000'));
});

test('C2: the install by lockfile runs first while node_modules is missing, and not once it is there', () => {
  const rows = [['package-lock.json', ['npm', 'ci']], ['pnpm-lock.yaml', ['pnpm', 'install', '--frozen-lockfile']], ['yarn.lock', ['yarn', 'install', '--frozen-lockfile']], ['bun.lock', ['bun', 'install', '--frozen-lockfile']], [null, ['npm', 'install']]];
  for (const [lock, words] of rows) {
    const dir = app({ 'package.json': pkg({ vite: '^6' }), ...(lock ? { [lock]: '{}' } : {}) });
    assert.deepEqual(recipeOf(dir).setup, [words], String(lock));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    assert.deepEqual(recipeOf(dir).setup, [], String(lock));
  }
  const py = app({ 'manage.py': 'x' });
  assert.deepEqual(recipeOf(py).setup, []);
});

test('C2: the lock files by kind: Next.js its dev and build locks, read from its own code; others none', () => {
  assert.deepEqual(NEXT_LOCKS, ['.next/dev/lock', '.next/lock']);
  assert.deepEqual(recipeOf(app({ 'package.json': pkg({ next: '^16' }) })).locks, NEXT_LOCKS);
  assert.deepEqual(recipeOf(app({ 'package.json': pkg({ vite: '^6' }) })).locks, []);
});

test('C2: an Expo app with react-dom and react-native-web starts its web version; without them it is not one', () => {
  const dir = app({ 'package.json': pkg({ expo: '52', 'react-dom': '18', 'react-native-web': '0.19' }, { start: 'expo start' }) });
  const d = detect(dir, 7440);
  assert.equal(d.kind, 'expo');
  assert.deepEqual(d.argv, ['npx', 'expo', 'start', '--web', '--port', '7440', '--host', 'localhost']);
  const r = recipeOf(dir);
  assert.deepEqual([r.kind, r.run, r.port], ['expo', ['npx', 'expo', 'start', '--web', '--port', '{port}', '--host', 'localhost'], '{port}']);
  assert.notEqual(detect(app({ 'package.json': pkg({ expo: '52' }, { start: 'expo start' }) }), 7440).kind, 'expo');
});

test('C2: the project block gives its own fields, someone else\'s words until his yes for exactly them', () => {
  const block = { run: ['npm', 'run', 'dev', '--', '--port', '{port}'], address_env: ['SITE_URL'], setup: [['npm', 'ci']], seed: [['npm', 'run', 'seed']], health: '/health', signin: 'demo / demo' };
  const dir = app({ 'package.json': pkg({ next: '^16' }), 'project.json': { preview: block }, 'node_modules/.keep': '' });
  const r = recipeOf(dir);
  assert.deepEqual({ run: r.run, addressEnv: r.addressEnv, setup: r.setup, seed: r.seed, health: r.health, signin: r.signin, source: r.source, allowed: r.allowed }, { run: block.run, addressEnv: ['SITE_URL'], setup: [['npm', 'ci']], seed: [['npm', 'run', 'seed']], health: '/health', signin: 'demo / demo', source: 'project', allowed: false });
  allow(dir, 'preview', cleanPreview(block).block);
  assert.equal(recipeOf(dir).allowed, true);
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ preview: { ...block, address_env: ['SITE_URL', 'AUTH_URL'] } }));
  assert.equal(recipeOf(dir).allowed, false, 'a changed block asks again');
});

test('C2: his kept recipe stands, with the lock files of its kind; his confirmed command gets the detected names', () => {
  const dir = app({ 'package.json': pkg({ next: '^16' }), '.env': 'SITE_URL=http://localhost:3000\n', 'node_modules/.keep': '' });
  const kept = cleanRecipe({ run: ['npm', 'run', 'dev'], addressEnv: ['APP_URL'], health: '/up', signin: 'demo' }).recipe;
  store.setRecipe(dir, kept);
  const r = recipeOf(dir);
  assert.deepEqual([r.source, r.addressEnv, r.health, r.signin, r.locks], ['kept', ['APP_URL'], '/up', 'demo', NEXT_LOCKS]);
  store.setRecipe(dir, null);
  store.setCommand(dir, { run: ['npm', 'run', 'dev'], port: 'auto' });
  const c = recipeOf(dir);
  assert.deepEqual([c.source, c.addressEnv, c.locks], ['confirmed', ['SITE_URL'], NEXT_LOCKS]);
});
