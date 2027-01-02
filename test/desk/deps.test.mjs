// Desk's libraries (src/desk/deps.mjs, src/desk/deps/): exact versions, a lock with an integrity for every package from
// the npm registry, the install plan that runs no script, the check that an install is exactly the lock, and the Node
// flags of Desk's process. The install itself and the run under --permission are measured on the work server (the
// probe, test/desk/probe/permission.mjs): this file reads files only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-desk-deps-')));
const home = path.join(tmp, 'home');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: path.join(home, 'cfg'), HOPRIG_STATE_DIR: path.join(home, 'state'), HOPRIG_TOOLS_DIR: path.join(home, 'tools') });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const D = await import('../../src/desk/deps.mjs');
const P = await import('../../src/desk/paths.mjs');
const pkg = JSON.parse(fs.readFileSync(path.join(D.depsSource(), 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(D.depsSource(), 'package-lock.json'), 'utf8'));

// The Chat SDK and its adapters were in the first lock; they were measured and Desk's own Graph client won (api/graph.mjs
// says why), so they were dropped: Baileys is the one outside library.
test('Inbox\'s one library at its exact version, and a lock that is exactly that package.json', () => {
  assert.deepEqual(D.DESK_DEPS, { baileys: '7.4.0' });
  assert.equal(pkg.private, true);
  for (const v of Object.values(pkg.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, 'exact');
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(lock.lockfileVersion, 3);
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, 'the lock was made from this package.json');
  for (const [name, v] of Object.entries(pkg.dependencies)) assert.equal(lock.packages[`node_modules/${name}`].version, v, name);
});

test('every package of the lock comes from the npm registry with its integrity; the optional peers stay out', () => {
  const entries = Object.entries(lock.packages).filter(([k]) => k);
  assert.ok(entries.length > 40, `${entries.length} packages`);
  assert.ok(!entries.some(([k]) => /node_modules\/(chat|@chat-adapter\/[^/]+)$/.test(k)), 'no Chat SDK package is left');
  for (const [k, e] of entries) {
    assert.ok(k.startsWith('node_modules/'), k);
    assert.match(e.resolved, /^https:\/\/registry\.npmjs\.org\//, k);
    assert.match(e.integrity, /^sha512-[A-Za-z0-9+/]+=*$/, k);
    assert.equal(e.dev, undefined, k);
    assert.equal(e.link, undefined, k);
  }
  const names = new Set(entries.map(([k]) => k.split('node_modules/').pop()));
  for (const peer of ['sharp', 'jimp', 'audio-decode', 'better-sqlite3', 'link-preview-js', 'ai', 'zod', 'workflow', '@opentelemetry/api']) assert.ok(!names.has(peer), `${peer} is not installed`);
  // The old GPL libsignal-node is not in the tree; the licences are permissive ones (BlueOak: lru-cache).
  assert.ok(!names.has('libsignal-node') && !names.has('@whiskeysockets/libsignal-node'));
  for (const [k, e] of entries) assert.ok(['MIT', 'ISC', 'BSD-3-Clause', 'BSD-2-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0'].includes(e.license), `${k}: ${e.license}`);
});

test('the install plan: npm ci from the lock with no script, in <tools>/desk; staged files are the shipped ones', () => {
  const plan = D.installPlan();
  assert.equal(plan.dir, P.deskToolsDir());
  assert.equal(plan.dir, path.join(home, 'tools', 'desk'));
  assert.equal(plan.args[0], 'ci');
  assert.ok(plan.args.includes('--ignore-scripts'));
  assert.ok(!plan.args.some((a) => /^(install|-g|--global)$/.test(a)));
  assert.deepEqual(plan.copy.map((c) => path.basename(c.to)), ['package.json', 'package-lock.json']);
  D.stageInstall(plan);
  for (const c of plan.copy) assert.deepEqual(fs.readFileSync(c.to), fs.readFileSync(c.from));
  assert.equal(D.installed(plan.dir).ok, false, 'staged is not installed');
});

test('installed(): exactly the lock, or why not', () => {
  const dir = path.join(tmp, 'made-up-install');
  assert.deepEqual(D.installed(dir), { ok: false, why: 'not installed' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  assert.equal(D.installed(dir).why, 'an older lock');
  fs.copyFileSync(path.join(D.depsSource(), 'package-lock.json'), path.join(dir, 'package-lock.json'));
  const entries = Object.entries(lock.packages).filter(([k, e]) => k && !e.optional);
  for (const [k, e] of entries) {
    fs.mkdirSync(path.join(dir, k), { recursive: true });
    fs.writeFileSync(path.join(dir, k, 'package.json'), JSON.stringify({ name: k.split('node_modules/').pop(), version: e.version }));
  }
  assert.deepEqual(D.installed(dir), { ok: true, why: '' });
  fs.writeFileSync(path.join(dir, 'node_modules', 'baileys', 'package.json'), JSON.stringify({ name: 'baileys', version: '7.4.1' }));
  assert.match(D.installed(dir).why, /baileys is 7\.4\.1, the lock says 7\.4\.0/);
  fs.rmSync(path.join(dir, 'node_modules', 'baileys'), { recursive: true });
  assert.match(D.installed(dir).why, /baileys is missing/);
});

test('entryOf: the shapes of a package\'s package.json', () => {
  assert.equal(D.entryOf({ type: 'module', main: 'lib/index.js' }), 'lib/index.js', 'baileys 7.4.0');
  assert.equal(D.entryOf({ exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } }, main: './dist/index.js' }), './dist/index.js', 'chat and the adapters');
  assert.equal(D.entryOf({ exports: { '.': { import: { types: 'x.d.ts', default: './esm/i.js' }, require: './cjs/i.js' } } }), './esm/i.js');
  assert.equal(D.entryOf({ exports: './only.js' }), './only.js');
  assert.equal(D.entryOf({ exports: { import: './i.mjs', default: './d.js' } }), './i.mjs');
  assert.equal(D.entryOf({}), 'index.js');
});

test('importDep loads only Inbox\'s own libraries, from <tools>/desk', async () => {
  await assert.rejects(D.importDep('ws'), /not one of Inbox's libraries/);
  const dir = path.join(tmp, 'fake-tools');
  await assert.rejects(D.importDep('chat'), /not one of Inbox's libraries/, 'the Chat SDK is no longer one');
  const root = path.join(dir, 'node_modules', 'baileys');
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module', exports: { '.': { import: './dist/index.js' } } }));
  fs.writeFileSync(path.join(root, 'dist', 'index.js'), 'export const made = "up";\n');
  assert.equal((await D.importDep('baileys', dir)).made, 'up');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ main: '../../outside.js' }));
  await assert.rejects(D.importDep('baileys', dir), /outside/);
});

test('the flags of Inbox\'s process: permission on, reads in four folders, writes in the two Inbox folders, the network only where Node guards it', () => {
  const f = D.deskNodeFlags({ has: () => false });
  assert.equal(f[0], '--permission');
  const reads = f.filter((x) => x.startsWith('--allow-fs-read=')).map((x) => x.slice(16));
  const writes = f.filter((x) => x.startsWith('--allow-fs-write=')).map((x) => x.slice(17));
  assert.deepEqual(reads, [D.installDir(), P.deskToolsDir(), P.deskKeyDir(), P.deskDataDir()].map((p) => path.resolve(p)));
  assert.deepEqual(writes, [P.deskKeyDir(), P.deskDataDir()].map((p) => path.resolve(p)));
  for (const no of ['--allow-child-process', '--allow-worker', '--allow-addons', '--allow-wasi', '--allow-inspector', '--allow-ffi']) assert.ok(!f.includes(no), no);
  assert.ok(!f.includes('--allow-net'));
  assert.ok(D.deskNodeFlags({ has: (x) => x === '--allow-net' }).includes('--allow-net'));
  assert.ok(D.installDir().endsWith(path.sep + path.basename(D.installDir())) && fs.existsSync(path.join(D.installDir(), 'src', 'desk', 'deps.mjs')));
});
