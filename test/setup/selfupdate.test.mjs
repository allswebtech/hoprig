import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { scratch } from './helpers.mjs';
import { sealedPath } from '../seal.mjs';

const s = scratch();
test.after(s.cleanup);
const U = await import('../../src/setup/selfupdate.mjs');
const { appRoot } = await import('../../src/setup/checks.mjs');
const { nodeNpm, showCommand } = await import('../../src/setup/system.mjs');

const { hoprigSource } = await import('../../src/paths.mjs');
const { appVersion } = await import('../../src/setup/checks.mjs');

test('how hoprig was installed, from its folder', () => {
  const git = path.join(s.tmp, 'checkout');
  fs.mkdirSync(path.join(git, '.git'), { recursive: true });
  assert.equal(U.installKind(git), 'git');
  const npm = path.join(s.tmp, 'prefix', 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(npm, { recursive: true });
  assert.equal(U.installKind(npm), 'npm');
  const other = path.join(s.tmp, 'copied', 'hoprig-0.1.0');
  fs.mkdirSync(other, { recursive: true });
  assert.equal(U.installKind(other), 'other');
});

test('update commands per kind and OS', () => {
  assert.deepEqual(U.updatePlan('git', '/src/hoprig', 'linux', null, null), [
    { argv: ['git', '-C', '/src/hoprig', 'pull', '--ff-only'], cwd: '/src/hoprig' },
    { argv: ['npm', 'install', '--omit=dev', '--no-audit', '--no-fund'], cwd: '/src/hoprig' },
  ]);
  // npm: beside the running folder, in the staging folder of its own global folder (the switch renames it in).
  const SRC = 'https://github.com/allswebtech/hoprig/archive/refs/heads/main.tar.gz';
  assert.deepEqual(U.updatePlan('npm', '/p/lib/node_modules/hoprig', 'linux', null, null), [{ argv: ['npm', 'install', '-g', '--prefix', '/p/lib/node_modules/.hoprig-stage', SRC], cwd: undefined }]);
  assert.deepEqual(U.updatePlan('npm', 'C:\\p\\node_modules\\hoprig', 'win32', null, null)[0].argv, ['cmd.exe', '/d', '/s', '/c', 'npm', 'install', '-g', '--prefix', 'C:\\p\\node_modules\\.hoprig-stage', SRC]);
  assert.deepEqual(U.updatePlan('other'), []);
  // npm 12 and newer: the address is allowed for this one command, and the terminal module is built afterwards in
  // the staged folder (that npm does not run its install script in a global install); a failed build does not
  // undo the update, it points to doctor.
  for (const older of [10, 11, null]) assert.equal(U.updatePlan('npm', '/x', 'linux', older, null).length, 1, String(older));
  const plan = U.updatePlan('npm', '/p/lib/node_modules/hoprig', 'linux', 12, null);
  assert.deepEqual(plan[0], { argv: ['npm', 'install', '-g', '--prefix', '/p/lib/node_modules/.hoprig-stage', '--allow-remote=root', SRC], cwd: undefined });
  assert.deepEqual(plan[1].argv, ['npm', 'rebuild', 'node-pty']);
  assert.equal(plan[1].cwd, '/p/lib/node_modules/.hoprig-stage/lib/node_modules/hoprig');
  assert.equal(U.updatePlan('npm', 'C:\\p\\node_modules\\hoprig', 'win32', 12, null)[1].cwd, 'C:\\p\\node_modules\\.hoprig-stage\\node_modules\\hoprig');
  assert.match(plan[1].ifFails, /terminal module was not built.*hoprig doctor/);
  assert.equal(U.updatePlan('git', '/src/hoprig', 'linux', 12, null).length, 2, 'a checkout needs nothing more: its package.json allows the module');
});

test('an update is staged in the global folder hoprig is in (the installer may have used ~/.local)', () => {
  assert.equal(U.globalPrefix('/home/u/.local/lib/node_modules/hoprig', 'linux'), '/home/u/.local');
  assert.equal(U.globalPrefix('/usr/local/lib/node_modules/hoprig', 'darwin'), '/usr/local');
  assert.equal(U.globalPrefix('C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\hoprig', 'win32'), 'C:\\Users\\u\\AppData\\Roaming\\npm');
  assert.equal(U.globalPrefix('/src/hoprig', 'linux'), null);
  assert.equal(U.globalPrefix('/x/node_modules/hoprig', 'linux'), null, 'a dependency of another project is not a global install');
  assert.deepEqual(U.updatePlan('npm', '/home/u/.local/lib/node_modules/hoprig', 'linux', 11, null)[0].argv.slice(0, 5), ['npm', 'install', '-g', '--prefix', '/home/u/.local/lib/node_modules/.hoprig-stage']);
});

test('an update installs with the npm beside the Node Hoprig runs on, not the npm of another Node found first', () => {
  // Another Node's npm comes first (a stand-in that never runs: only plans are made here). npm builds the terminal
  // module for its own Node, which the service's Node cannot load across a major version.
  const other = path.join(s.tmp, 'other-node', 'bin');
  fs.mkdirSync(other, { recursive: true });
  for (const f of ['npm', 'npm.cmd']) fs.writeFileSync(path.join(other, f), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = sealedPath(`${other}${path.delimiter}${saved}`);
  try {
    const own = nodeNpm(); // in a test: the runner's npm trap (HOPRIG_NODE_NPM), never this computer's npm
    assert.ok(own, 'the runner names the npm beside Node');
    const [install] = U.updatePlan('npm', path.join(s.tmp, 'p', 'lib', 'node_modules', 'hoprig'));
    assert.deepEqual(install.argv.slice(0, own.length), own);
    assert.deepEqual(U.updatePlan('git', '/src/hoprig')[1].argv.slice(0, own.length), own, 'a checkout too');
    // A Node laid out as its installer does (bin/node, lib/node_modules/npm) with an npm 12: that npm, with its flags.
    const node = path.join(s.tmp, 'this-node', 'bin', 'node');
    const npmDir = path.join(s.tmp, 'this-node', 'lib', 'node_modules', 'npm');
    fs.mkdirSync(path.join(npmDir, 'bin'), { recursive: true });
    fs.mkdirSync(path.dirname(node), { recursive: true });
    fs.writeFileSync(node, '');
    fs.writeFileSync(path.join(npmDir, 'bin', 'npm-cli.js'), '');
    fs.writeFileSync(path.join(npmDir, 'package.json'), JSON.stringify({ name: 'npm', version: '12.1.0' }));
    const plan = U.updatePlan('npm', '/p/lib/node_modules/hoprig', 'linux', 11, nodeNpm('linux', { node, instead: '' }));
    assert.equal(plan[0].argv[0], node);
    assert.ok(plan[0].argv.includes('--allow-remote=root'), 'the flags of that npm (12), not of the one asked first (11)');
    assert.equal(plan[1].argv[0], node);
    assert.deepEqual(plan[1].argv.slice(-2), ['rebuild', 'node-pty']);
  } finally {
    process.env.PATH = saved; // seal: put back as the runner set it
  }
});

test('update --dry-run says the plan and runs nothing', async () => {
  const { fakeItem } = await import('../automation/helpers.mjs');
  const items = [fakeItem('claude', { title: 'Claude Code', info: { installed: '2.1.0', latest: '2.2.0', updateAvailable: true, canUpdate: true } }), fakeItem('hoprig', { title: 'Hoprig', info: { installed: '0.4.27', latest: '0.4.28', updateAvailable: true, canUpdate: true } })];
  let out = '';
  const code = await U.selfUpdate(['--dry-run'], { write: (t) => { out += t; }, items, jobFile: path.join(s.tmp, 'dry-job.json') });
  assert.equal(code, 0, out);
  assert.match(out, /^Hoprig 0\.4\.27 → 0\.4\.28 · Claude Code 2\.1\.0 → 2\.2\.0\n/, 'in the plan\'s order');
  assert.match(out, /Dry run: nothing was changed/);
  assert.deepEqual(items.map((i) => i.calls.update), [0, 0]);
  for (const bad of [['--bogus'], ['hoprig', 'claude'], ['nothing']]) assert.equal(await U.selfUpdate(bad, { write: () => {} }), 2, bad.join(' '));
  assert.deepEqual(U.updateWords(['claude', '--now']), { item: 'claude', now: true, last: false, dryRun: false });
});

// ---- the newest version, from where the install and the update come from ----

const answer = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => body });

test('the newest version is read from the package.json the update would install, and nothing else is sent', async () => {
  const src = hoprigSource();
  assert.match(src.package, /^https:\/\/github\.com\/[^/]+\/hoprig\/archive\/refs\/heads\/main\.tar\.gz$/);
  assert.match(src.versionFile, /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/hoprig\/main\/package\.json$/);
  // The two name the same repository and branch, and the update installs exactly the package address.
  const [, repo] = /github\.com\/([^/]+\/[^/]+)\/archive/.exec(src.package);
  assert.ok(src.versionFile.includes(`/${repo}/main/`), 'the lookup reads the same repository and branch the install takes');
  assert.equal(U.updatePlan('npm', '/x', 'linux').at(0).argv.at(-1), src.package);
  const asked = [];
  const r = await U.newestVersion({ fetchImpl: async (url, init) => (asked.push([url, init]), { ok: true, status: 200, text: async () => '{"name":"hoprig","version":"0.3.1"}' }) });
  assert.deepEqual(r, { version: '0.3.1', note: null, pins: {} });
  const pinned = await U.newestVersion({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"version":"0.4.28","hoprig":{"pins":{"trouteai":"1.2.0","cloudflared":"2026.10.1"}}}' }) });
  assert.deepEqual(pinned.pins, { trouteai: '1.2.0', cloudflared: '2026.10.1' }, 'the pins of the Hoprig an update would install');
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], src.versionFile);
  assert.deepEqual(Object.keys(asked[0][1]), ['signal'], 'a plain GET with a time limit: no headers, no body of this computer');
});

test('a version that cannot be read is unknown, with a plain note, never a wrong number', async () => {
  const cases = [
    [async () => { throw new TypeError('fetch failed'); }, /could not be read from raw\.githubusercontent\.com \(it could not be reached\)/],
    [async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }, /no answer in time/],
    [answer(404, 'Not Found'), /it answered 404/],
    [answer(200, '<html>'), /not a package file/],
    [answer(200, '{"name":"hoprig"}'), /names no version/],
    [answer(200, '{"version":"newest"}'), /names no version/],
    [answer(200, '{"version":7}'), /names no version/],
  ];
  for (const [fetchImpl, why] of cases) {
    const r = await U.newestVersion({ fetchImpl });
    assert.equal(r.version, null, String(why));
    assert.match(r.note, why);
  }
});

test('hoprig update on an npm install: newer, the same, older and unreadable', async () => {
  const { hoprigItem } = await import('../../src/automation/updateitems.mjs');
  const root = path.join(s.tmp, 'npmprefix', 'lib', 'node_modules', 'hoprig');
  fs.mkdirSync(root, { recursive: true });
  const current = appVersion();
  const [a, b, c] = current.split('.').map(Number);
  const go = async (newest) => {
    let out = '';
    const items = [hoprigItem({ root, newest: async () => newest, stream: async () => assert.fail('a dry run runs nothing') })];
    const code = await U.selfUpdate(['hoprig', '--dry-run'], { write: (t) => { out += t; }, items, jobFile: path.join(s.tmp, 'npm-job.json') });
    return { code, out };
  };
  const newer = await go({ version: `${a}.${b}.${c + 1}`, note: null });
  assert.equal(newer.code, 0, newer.out);
  assert.match(newer.out, new RegExp(`Hoprig ${current.replace(/\./g, '\\.')} → ${a}\\.${b}\\.${c + 1}`));
  for (const v of [current, `${a}.${Math.max(b - 1, 0)}.0`, '0.0.1']) {
    const same = await go({ version: v, note: null });
    assert.equal(same.code, 0, same.out);
    assert.match(same.out, /Everything this computer uses is up to date/);
  }
  const unread = await go({ version: null, note: 'The newest version could not be read from example.com (it could not be reached).' });
  // Asked for by name, it is tried as the page's Update now does: npm installs from the same place, and the staged
  // version decides. The line says that the version could not be read.
  assert.equal(unread.code, 0, unread.out);
  assert.match(unread.out, /Hoprig: The newest version could not be read from example\.com \(it could not be reached\)\./);
  assert.match(unread.out, /→ the newest \(its version could not be looked up\)/);
});

test('install.sh and install.ps1 install from the same place the update and its lookup read', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const from = hoprigSource().package;
  assert.ok(fs.readFileSync(path.join(root, 'install.sh'), 'utf8').includes(`SOURCE=\${HOPRIG_SOURCE:-${from}}`));
  assert.ok(fs.readFileSync(path.join(root, 'install.ps1'), 'utf8').includes(`else { '${from}' }`));
});
