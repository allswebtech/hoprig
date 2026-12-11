// Safe unpacking (src/pcsetup/unpack.mjs) with the computer's own tar and unzip, on tiny archives made here: a good
// archive lands in its one top folder; an absolute name, a `..`, a link or a hard link that leaves, a link target with
// a backslash, a colon or a NUL, or a second top folder is refused BEFORE anything is unpacked (the folder stays
// empty); a chain of links that leads outside only where the system follows it is refused after unpacking.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tarOf, tarXzOf, zipOf } from './archives.mjs';
import { FetchError } from '../../src/pcsetup/fetchkit.mjs';
import { checkTar, checkZip, missingTools, runTool, tarCommand, unpackChecked, walkInside } from '../../src/pcsetup/unpack.mjs';

const { which } = await import('../../src/setup/system.mjs');

// Windows: the product starts the system's own tar by its full path (unpack.mjs tarCommand), which the seal refuses
// unless it is named here; elsewhere tar is started by its name and nothing is added.
if (process.platform === 'win32') process.env.HOPRIG_SEAL_REAL = [process.env.HOPRIG_SEAL_REAL, 'tar'].filter(Boolean).join(','); // seal: the system's own tar unpacks the test's tiny archives, as it does for the kit

const GOOD = [
  { name: 'flutter/', type: 'dir' },
  { name: 'flutter/bin/', type: 'dir' },
  { name: 'flutter/bin/flutter', type: 'file', data: '#!/bin/sh\necho hi\n', mode: 0o755 },
  { name: 'flutter/version', type: 'file', data: '3.50.1\n' },
  { name: 'flutter/bin/dart', type: 'link', link: 'flutter' },
  { name: 'flutter/lib/', type: 'dir' },
  { name: 'flutter/lib/up', type: 'link', link: '../bin/flutter' },
];

// The shapes of the real kits' links: Flutter's `bin/dart -> flutter`, a macOS framework's `Versions/Current -> A` and
// the names through it (`FlutterMacOS -> Versions/Current/FlutterMacOS`, a folder `Headers -> Versions/Current/Headers`).
const FRAMEWORK = [
  { name: 'flutter/', type: 'dir' },
  { name: 'flutter/bin/', type: 'dir' },
  { name: 'flutter/bin/flutter', type: 'file', data: '#!/bin/sh\necho hi\n', mode: 0o755 },
  { name: 'flutter/bin/dart', type: 'link', link: 'flutter' },
  { name: 'flutter/fw/', type: 'dir' },
  { name: 'flutter/fw/Versions/', type: 'dir' },
  { name: 'flutter/fw/Versions/A/', type: 'dir' },
  { name: 'flutter/fw/Versions/A/Headers/', type: 'dir' },
  { name: 'flutter/fw/Versions/A/Headers/f.h', type: 'file', data: '#pragma once\n' },
  { name: 'flutter/fw/Versions/A/FlutterMacOS', type: 'file', data: 'lib' },
  { name: 'flutter/fw/Versions/Current', type: 'link', link: 'A' },
  { name: 'flutter/fw/FlutterMacOS', type: 'link', link: 'Versions/Current/FlutterMacOS' },
  { name: 'flutter/fw/Headers', type: 'link', link: 'Versions/Current/Headers' },
];
const FRAMEWORK_LINKS = { 'bin/dart': 'flutter', 'fw/Versions/Current': 'A', 'fw/FlutterMacOS': 'Versions/Current/FlutterMacOS', 'fw/Headers': 'Versions/Current/Headers' };

// Each link stays inside by its text; the system follows p (to flutter/) before the `..` after it, so e leads to x in
// the folder three levels above `into`. Windows folds a link's `..` as text, so there it stays inside (not run there:
// skipped).
const CHAIN = [
  { name: 'flutter/', type: 'dir' },
  { name: 'flutter/a/', type: 'dir' },
  { name: 'flutter/a/b/', type: 'dir' },
  { name: 'flutter/a/b/c/', type: 'dir' },
  { name: 'flutter/a/b/c/p', type: 'link', link: '../../..' },
  { name: 'flutter/a/b/c/e', type: 'link', link: 'p/../../../../x' },
];
const POSIX_LINKS = process.platform === 'win32' && 'Windows folds a link\'s .. as text: the chain stays inside there';
// macOS's own unzip (Apple's) makes every link last, relative to the folder it unpacks into, and on macOS 26 it stops
// at a link of the chain with "symlink error: Permission denied": there the archive is refused while it unpacks,
// before the walk. What unpackChecked says then (played below on every system).
const MAC_UNZIP_REFUSED = /^unzip could not unpack it \(symlink error: Permission denied\)$/;

const place = (tc) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'unpack-'));
  tc.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'into'));
  return d;
};

test('the real kits\' link shapes land, a .tar.xz and a .zip: a framework\'s Versions/Current and the names through it', async (tc) => {
  for (const [kind, bytes] of [['tar.xz', tarXzOf(FRAMEWORK)], ['zip', zipOf(FRAMEWORK)]]) {
    const d = place(tc);
    const file = path.join(d, `a.${kind}`);
    fs.writeFileSync(file, bytes);
    const top = await unpackChecked(file, kind, path.join(d, 'into'), 'flutter');
    assert.equal(fs.readFileSync(path.join(top, 'fw', 'Versions', 'A', 'FlutterMacOS'), 'utf8'), 'lib', kind);
    // Windows writes a link as a plain file where the account may not make links (the test above says so).
    if (process.platform === 'win32') continue;
    for (const [rel, to] of Object.entries(FRAMEWORK_LINKS)) assert.equal(fs.readlinkSync(path.join(top, rel)), to, `${kind}: ${rel}`);
    assert.equal(fs.readFileSync(path.join(top, 'fw', 'Headers', 'f.h'), 'utf8'), '#pragma once\n', `${kind}: through two links`);
  }
});

test('a good .tar.xz and a good .zip unpack into their one top folder, links kept inside', async (tc) => {
  for (const [kind, bytes] of [['tar.xz', tarXzOf(GOOD)], ['zip', zipOf(GOOD)]]) {
    const d = place(tc);
    const file = path.join(d, `a.${kind}`);
    fs.writeFileSync(file, bytes);
    const top = await unpackChecked(file, kind, path.join(d, 'into'), 'flutter');
    assert.equal(top, path.join(d, 'into', 'flutter'));
    assert.equal(fs.readFileSync(path.join(top, 'version'), 'utf8'), '3.50.1\n');
    // Windows' tar and unzip write a link as a plain file where the account may not make links (a real Windows run:
    // readlink of it said EINVAL); every other system keeps it a link, and so does Windows where it makes one.
    const dart = path.join(top, 'bin', 'dart');
    if (process.platform !== 'win32' || fs.lstatSync(dart).isSymbolicLink()) assert.equal(fs.readlinkSync(dart), 'flutter', kind);
    else assert.ok(fs.lstatSync(dart).isFile(), `${kind}: the link is there as a file, inside its folder`);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(top, 'bin', 'flutter')).mode & 0o111, 0o111, `${kind}: the program stays a program`);
  }
});

const BAD = {
  'an absolute path': [{ name: '/flutter/x', type: 'file', data: 'x' }],
  'a ..': [{ name: 'flutter/../../x', type: 'file', data: 'x' }],
  'a name outside the top folder': [{ name: 'flutter/a', type: 'file' }, { name: 'other/b', type: 'file' }],
  'a link that points outside': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '../../outside' }],
  'a link with an absolute target': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '/etc/passwd' }],
  'a link to the top folder\'s neighbour': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '../flutter2' }],
  // Windows reads these as ways out, and its tar writes a link's target as it is.
  'a link target with a drive letter': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: 'C:/Users/Public/' }],
  'a link target with backslashes': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '..\\..\\x' }],
  'a link target that starts with a backslash': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '\\x' }],
  // The listing prints the target as it is: the name and " -> " a second time, then a tail that stays inside.
  'a link target that holds the link\'s own name and " -> "': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '../../x flutter/out -> b/../../flutter/y/' }],
};
const BAD_TAR_ONLY = {
  'a hard link to outside': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/h', type: 'hard', link: '/etc/passwd' }],
  'a hard link with ..': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/h', type: 'hard', link: '../x' }],
  'a hard link with backslashes': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/h', type: 'hard', link: 'flutter/..\\..\\x' }],
  // An owner's name is printed as it is too: the first copy of " flutter/out -> " is then in the group's name.
  'a group name that holds the link\'s name and " -> "': [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/out', type: 'link', link: '../../x', uname: 'dev', gname: 'dev 0 x flutter/out -> b' }],
};

for (const [what, entries] of Object.entries({ ...BAD, ...BAD_TAR_ONLY })) {
  for (const kind of BAD_TAR_ONLY[what] ? ['tar.xz'] : ['tar.xz', 'zip']) {
    test(`refused before unpacking (${kind}): ${what}`, async (tc) => {
      const d = place(tc);
      const file = path.join(d, `a.${kind}`);
      fs.writeFileSync(file, kind === 'zip' ? zipOf(entries) : tarOf(entries));
      await assert.rejects(unpackChecked(file, kind, path.join(d, 'into'), 'flutter'), (e) => e instanceof FetchError && e.code === 'unpack');
      assert.deepEqual(fs.readdirSync(path.join(d, 'into')), [], 'nothing was unpacked');
      assert.deepEqual(fs.readdirSync(d).sort(), [`a.${kind}`, 'into'], 'nothing was written beside it');
    });
  }
}

test('the walk after unpacking refuses a link that leaves, and anything that is not a file, folder or link', (tc) => {
  const d = place(tc);
  const into = path.join(d, 'into');
  fs.mkdirSync(path.join(into, 'flutter'));
  fs.symlinkSync('../../..', path.join(into, 'flutter', 'up'));
  assert.throws(() => walkInside(into), (e) => e.code === 'unpack');
  fs.unlinkSync(path.join(into, 'flutter', 'up'));
  fs.symlinkSync('.', path.join(into, 'flutter', 'here'));
  walkInside(into);
});

test('the walk follows links as the system does: the real kits\' shapes pass, a chain that leads outside is refused', { skip: POSIX_LINKS }, (tc) => {
  const d = place(tc);
  const into = path.join(d, 'into');
  const top = path.join(into, 'flutter');
  const at = (rel) => path.join(top, ...rel.split('/'));
  for (const f of ['bin', 'fw/Versions/A/Headers', 'a/b/c']) fs.mkdirSync(at(f), { recursive: true });
  fs.writeFileSync(at('bin/flutter'), '');
  fs.writeFileSync(at('fw/Versions/A/FlutterMacOS'), '');
  for (const [rel, to] of Object.entries(FRAMEWORK_LINKS)) fs.symlinkSync(to, at(rel));
  fs.symlinkSync('../cache/dart-sdk/bin/dart', at('bin/later')); // leads nowhere yet, inside
  fs.symlinkSync('../../..', at('a/b/c/p')); // to flutter/ itself
  fs.symlinkSync('p/bin/dart', at('a/b/c/q')); // through p, inside
  walkInside(into);
  // Inside by text (flutter/), above `into` for real; the last two lead nowhere yet.
  for (const [name, to] of [['e2', 'p/../../../..'], ['e', 'p/../../../../x'], ['e3', 'p/../../../../nowhere/x']]) {
    fs.symlinkSync(to, at(`a/b/c/${name}`));
    assert.equal(path.resolve(at('a/b/c'), to).startsWith(into), true, `${name} stays inside by its text`);
    assert.throws(() => walkInside(into), (e) => e instanceof FetchError && e.code === 'unpack' && e.message === `after unpacking, ${path.join('flutter', 'a', 'b', 'c', name)} points outside: refused`, name);
    fs.unlinkSync(at(`a/b/c/${name}`));
  }
  walkInside(into);
});

test('a chain of links that leads outside, from a real .tar.xz and .zip: refused after unpacking', { skip: POSIX_LINKS }, async (tc) => {
  for (const [kind, bytes] of [['tar.xz', tarXzOf(CHAIN)], ['zip', zipOf(CHAIN)]]) {
    const d = place(tc);
    const deep = path.join(d, 'l1', 'l2', 'l3');
    fs.mkdirSync(path.join(deep, 'into'), { recursive: true });
    const file = path.join(deep, `a.${kind}`);
    fs.writeFileSync(file, bytes);
    const macUnzip = process.platform === 'darwin' && kind === 'zip';
    await assert.rejects(unpackChecked(file, kind, path.join(deep, 'into'), 'flutter'), (e) => e instanceof FetchError && e.code === 'unpack' && (/flutter.a.b.c.e points outside/.test(e.message) || (macUnzip && MAC_UNZIP_REFUSED.test(e.message))), kind);
    assert.deepEqual(fs.readdirSync(path.join(d, 'l1')), ['l2'], `${kind}: nothing written above the folder`);
  }
});

test('an unzip that stops at a link refuses the archive, in unzip\'s own words (macOS\'s answer, played)', async () => {
  const lines = {
    '-Z1': 'flutter/\nflutter/e\n',
    '-Z': 'Archive:  a.zip\nZip file size: 1 bytes, number of entries: 2\ndrwxr-xr-x  3.0 unx        0 bx stor 26-Jan-01 00:00 flutter/\nlrwxrwxrwx  3.0 unx        1 bx stor 26-Jan-01 00:00 flutter/e\n2 files\n',
    '-p': 'x',
  };
  // Apple's unzip says with perror why it could not make a link, and ends with an error.
  const run = async (argv) => (argv[1] === '-q' ? { ok: false, code: 50, stdout: '', stderr: 'symlink error: Permission denied\n' } : { ok: true, code: 0, stdout: lines[argv[1]], stderr: '' });
  await assert.rejects(unpackChecked('a.zip', 'zip', 'into', 'flutter', { run, zip: null, free: () => null }), (e) => e instanceof FetchError && e.code === 'unpack' && MAC_UNZIP_REFUSED.test(e.message));
});

test('a link target with a NUL, read by unzip: refused', async () => {
  const lines = {
    '-Z1': 'flutter/\nflutter/n\n',
    '-Z': 'Archive:  a.zip\nZip file size: 1 bytes, number of entries: 2\ndrwxr-xr-x  3.0 unx        0 bx stor 26-Jan-01 00:00 flutter/\nlrwxrwxrwx  3.0 unx        3 bx stor 26-Jan-01 00:00 flutter/n\n2 files\n',
    '-p': 'a\0b',
  };
  const run = async (argv) => ({ ok: true, code: 0, stdout: lines[argv[1]], stderr: '' });
  await assert.rejects(checkZip('a.zip', 'flutter', run), (e) => e instanceof FetchError && e.code === 'unpack' && /a link with a backslash, a colon or a NUL in its target \(flutter\/n → "a\\u0000b"\)/.test(e.message));
});

test('a line that holds the link\'s name and " -> " twice is refused, whichever copy is the real one', async () => {
  // GNU tar prints owner and group as the archive has them: the first copy is in the group's name, the second is the
  // real one. A link target that holds the name and " -> ": the first copy is the real one.
  const names = ['flutter/', 'flutter/out'];
  for (const link of ['lrwxrwxrwx dev/dev 0 x flutter/out -> b 0 2026-01-01 00:00 flutter/out -> ../../x', 'lrwxrwxrwx dev/dev 0 2026-01-01 00:00 flutter/out -> ../../x flutter/out -> b/']) {
    const long = ['drwxr-xr-x dev/dev 0 2026-01-01 00:00 flutter/', link];
    const run = async (argv) => ({ ok: true, stdout: `${(argv.includes('-v') ? long : names).join('\n')}\n`, stderr: '' });
    await assert.rejects(checkTar('x.tar', 'flutter', run), (e) => e instanceof FetchError && e.code === 'unpack' && e.message === 'the archive\'s entry flutter/out could not be read: refused', link);
  }
});

test('an archive that unpacks past its ceiling, or past the free space of the disk, is refused before anything is unpacked', async (tc) => {
  // flutter/a is deflated in the .zip: its size there is a few bytes, the ceiling counts the 4000 it unpacks to.
  const big = [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/a', type: 'file', data: 'x'.repeat(4000), deflate: true }, { name: 'flutter/b', type: 'file', data: 'y'.repeat(3000) }];
  assert.ok(zipOf(big).length < 3500, 'the .zip is smaller than what it unpacks to');
  for (const [kind, bytes] of [['tar.xz', tarXzOf(big)], ['zip', zipOf(big)]]) {
    const d = place(tc);
    const file = path.join(d, `a.${kind}`);
    fs.writeFileSync(file, bytes);
    const into = path.join(d, 'into');
    await assert.rejects(unpackChecked(file, kind, into, 'flutter', { most: 6999 }), (e) => e instanceof FetchError && e.code === 'size' && /unpacks to 7 kB, more than Hoprig.s ceiling/.test(e.message), kind);
    assert.deepEqual(fs.readdirSync(into), [], `${kind}: nothing unpacked`);
    await assert.rejects(unpackChecked(file, kind, into, 'flutter', { most: 7000, free: () => 6000 }), (e) => e.code === 'size' && /free/.test(e.message), kind);
    assert.deepEqual(fs.readdirSync(into), [], `${kind}: nothing unpacked`);
    const top = await unpackChecked(file, kind, into, 'flutter', { most: 7000, free: () => 7000 });
    assert.equal(fs.readFileSync(path.join(top, 'b'), 'utf8').length, 3000, `${kind}: at the ceiling it lands`);
  }
});

test('a stop ends the unpacking program at once, and unpackChecked says it was stopped', async (tc) => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 50);
  const t0 = Date.now();
  const r = await runTool(['sleep', '30'], { signal: ac.signal });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 5000, 'ended at the stop, not after 30 seconds');
  const d = place(tc);
  const file = path.join(d, 'a.tar.xz');
  fs.writeFileSync(file, tarXzOf(GOOD));
  const ac2 = new AbortController();
  // The listing goes through; the stop comes while tar unpacks.
  const run = (argv, o) => (argv.includes('-x') ? (ac2.abort(), runTool(['sleep', '30'], o)) : runTool(argv, o));
  await assert.rejects(unpackChecked(file, 'tar.xz', path.join(d, 'into'), 'flutter', { run, signal: ac2.signal }), (e) => e instanceof FetchError && e.code === 'stopped');
});

test('a listing whose lines end with \\r\\n (Windows\' tar) is read as the same entries', async () => {
  const names = ['flutter/', 'flutter/bin/dart', 'flutter/out'];
  const long = ['drwxr-xr-x  0 dev dev       0 Jan  1  2026 flutter/', 'lrwxrwxrwx  0 dev dev       0 Jan  1  2026 flutter/bin/dart -> flutter', 'lrwxrwxrwx  0 dev dev       0 Jan  1  2026 flutter/out -> ../../..'];
  // `tar -t -f` gives the names, `tar -t -v -f` the long lines: the first `n` of each, every line ended by \r\n.
  const run = (n) => async (argv) => ({ ok: true, stdout: `${(argv.includes('-v') ? long : names).slice(0, n).join('\r\n')}\r\n`, stderr: '' });
  assert.deepEqual(await checkTar('x.tar', 'flutter', run(2)), { entries: 2, bytes: 0 });
  await assert.rejects(checkTar('x.tar', 'flutter', run(3)), /a link that points outside \(flutter\/out → \.\.\/\.\.\/\.\.\)/);
});

test('Windows: the system\'s own tar by its full path; without it a GNU tar is told the path is local; elsewhere tar', async () => {
  const asked = [];
  const run = (stdout) => async (argv) => (asked.push(argv.join(' ')), { ok: true, code: 0, stdout, stderr: '' });
  const env = { SystemRoot: 'C:\\Windows', Path: 'C:\\Program Files\\Git\\usr\\bin;C:\\Windows\\System32' }; // seal: a made-up Windows PATH handed to a pure function
  const own = 'C:\\Windows\\System32\\tar.exe';
  assert.deepEqual(await tarCommand(run(''), { platform: 'win32', env, exists: (f) => f === own }), [own]);
  assert.deepEqual(asked, [], 'the system\'s own tar: nothing asked');
  assert.deepEqual(await tarCommand(run('tar (GNU tar) 1.35\n'), { platform: 'win32', env, exists: () => false }), ['tar', '--force-local']);
  assert.deepEqual(await tarCommand(run('bsdtar 3.7.7 - libarchive 3.7.7\n'), { platform: 'win32', env, exists: () => false }), ['tar']);
  assert.deepEqual(asked, ['tar --version', 'tar --version']);
  for (const platform of ['linux', 'darwin']) assert.deepEqual(await tarCommand(async () => assert.fail('nothing asked'), { platform }), ['tar']);
  // The words reach every start of the unpacking: the list, the long list and the unpacking itself.
  const seen = [];
  const lines = { '-t -f': 'flutter/\n', '-t -v -f': 'drwxr-xr-x  0 dev dev 0 Jan  1  2026 flutter/\n' };
  await assert.rejects(unpackChecked('C:\\a.tar.xz', 'tar.xz', 'C:\\into', 'flutter', { tar: [own], free: () => null, run: async (argv) => {
    seen.push(argv);
    const key = argv.slice(1, -1).join(' ');
    return argv.includes('-x') ? { ok: false, code: 2, stdout: '', stderr: 'made-up failure' } : { ok: true, code: 0, stdout: lines[key] || '', stderr: '' };
  } }), /tar could not unpack it \(made-up failure\)/);
  assert.deepEqual(seen.map((a) => a[0]), [own, own, own]);
});

test('a missing tar, xz or unzip is named', () => {
  const sys = (have) => ({ platform: 'linux', has: (b) => have.includes(b) });
  assert.deepEqual(missingTools('tar.xz', sys(['tar'])), ['xz']);
  assert.deepEqual(missingTools('zip', sys([])), ['unzip']);
  assert.deepEqual(missingTools('tar.xz', { platform: 'darwin', has: () => true }), []);
});

// Windows reads a .zip with its own tar (bsdtar), by its full path; a computer with neither it nor unzip is told to
// install unzip. Elsewhere the system tar never stands in for unzip.
const OWN_TAR = 'C:\\Windows\\System32\\tar.exe';
const WIN = { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exists: (f) => f === OWN_TAR };

test('a missing unzip on Windows: the system\'s own tar reads a .zip instead; with neither, unzip is named', () => {
  const has = (have) => (b) => have.includes(b);
  assert.deepEqual(missingTools('zip', { ...WIN, has: has([]) }), [], 'the system\'s own tar is there');
  assert.deepEqual(missingTools('zip', { ...WIN, exists: () => false, has: has(['unzip']) }), [], 'no system tar, an unzip on PATH');
  assert.deepEqual(missingTools('zip', { ...WIN, exists: () => false, has: has(['tar']) }), ['unzip'], 'neither: a tar on PATH (often Git\'s GNU tar) does not count');
  for (const platform of ['linux', 'darwin']) assert.deepEqual(missingTools('zip', { platform, env: {}, exists: () => true, has: has(['tar']) }), ['unzip'], platform);
});

/** A made-up run: the system's own tar answers from `listing` (the names, the long lines); anything else is missing, as unzip is on a new Windows image. */
function fakeRun(listing, into) {
  const seen = [];
  const run = async (argv) => {
    seen.push(argv);
    if (argv[0] !== OWN_TAR) return { ok: false, code: null, stdout: '', stderr: `spawn ${argv[0]} ENOENT` };
    if (argv.includes('-x')) {
      fs.mkdirSync(path.join(into, 'flutter'), { recursive: true });
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
    return { ok: true, code: 0, stdout: `${(argv.includes('-v') ? listing.long : listing.names).join('\n')}\n`, stderr: '' };
  };
  return { run, seen };
}

// The lines bsdtar 3.8.5 (libarchive 3.8.5) printed for the test's own zipOf archives: `-t -f` and `-t -v -f`.
const line = (mode, size, name) => `${mode}  0 0      0 ${String(size).padStart(11)} Nov 30  1979 ${name}`;
const BSD_GOOD = {
  names: ['flutter/', 'flutter/bin/', 'flutter/bin/flutter', 'flutter/version', 'flutter/bin/dart', 'flutter/lib/', 'flutter/lib/up'],
  long: [
    line('drwxr-xr-x', 0, 'flutter/'), line('drwxr-xr-x', 0, 'flutter/bin/'), line('-rwxr-xr-x', 18, 'flutter/bin/flutter'), line('-rw-r--r--', 7, 'flutter/version'),
    line('lrwxrwxrwx', 0, 'flutter/bin/dart -> flutter'), line('drwxr-xr-x', 0, 'flutter/lib/'), line('lrwxrwxrwx', 0, 'flutter/lib/up -> ../bin/flutter'),
  ],
};
const BSD_BAD = {
  'a link that points outside': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> ../../outside')] }, /a link that points outside \(flutter\/out → \.\.\/\.\.\/outside\)/],
  'a link with an absolute target': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> /etc/passwd')] }, /a link that points outside \(flutter\/out → \/etc\/passwd\)/],
  'a ..': [{ names: ['flutter/../../x'], long: [line('-rw-r--r--', 1, 'flutter/../../x')] }, /a path with \.\. \(flutter\/\.\.\/\.\.\/x\)/],
  'an absolute path': [{ names: ['/flutter/x'], long: [line('-rw-r--r--', 1, '/flutter/x')] }, /an absolute path \(\/flutter\/x\)/],
  'another top folder': [{ names: ['flutter/a', 'other/b'], long: [line('-rw-r--r--', 0, 'flutter/a'), line('-rw-r--r--', 0, 'other/b')] }, /other\/b, outside its flutter\/ folder/],
  // bsdtar prints a backslash doubled; Windows reads each of these as a way out.
  'a link target with a drive letter': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> C:/Users/Public/')] }, /a link with a backslash, a colon or a NUL in its target \(flutter\/out → "C:\/Users\/Public\/"\)/],
  'a link target with backslashes': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> ..\\\\..\\\\x')] }, /a link with a backslash, a colon or a NUL in its target \(flutter\/out → /],
  'a link target that starts with a backslash': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> \\\\x')] }, /a link with a backslash, a colon or a NUL in its target \(flutter\/out → /],
  'a link target to another computer': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> \\\\\\\\host\\\\share\\\\')] }, /a link with a backslash, a colon or a NUL in its target \(flutter\/out → /],
  // The line bsdtar printed for the BAD archive of the same name: the real target is all of what follows the first copy.
  'a link target that holds the link\'s own name and " -> "': [{ names: ['flutter/', 'flutter/out'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('lrwxrwxrwx', 0, 'flutter/out -> ../../x flutter/out -> b/../../flutter/y/')] }, /the archive's entry flutter\/out could not be read: refused/],
  // bsdtar marks a hard link '-' and names its target after " link to ".
  'a hard link with backslashes': [{ names: ['flutter/', 'flutter/h'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('-rw-r--r--', 0, 'flutter/h link to flutter/..\\\\..\\\\x')] }, /a link with a backslash, a colon or a NUL in its target \(flutter\/h → /],
  'a hard link whose target ends with its own name': [{ names: ['flutter/', 'flutter/h'], long: [line('drwxr-xr-x', 0, 'flutter/'), line('-rw-r--r--', 0, 'flutter/h link to ../x flutter/h')] }, /a hard link to outside \(flutter\/h → \.\.\/x flutter\/h\)/],
};

test('Windows: a .zip is listed and unpacked by the system\'s own tar, with a link inside kept; no unzip is started', async (tc) => {
  const d = place(tc);
  const into = path.join(d, 'into');
  const file = path.join(d, 'a.zip');
  const { run, seen } = fakeRun(BSD_GOOD, into);
  assert.equal(await unpackChecked(file, 'zip', into, 'flutter', { ...WIN, run, free: () => null }), path.join(into, 'flutter'));
  assert.deepEqual(seen, [[OWN_TAR, '-t', '-f', file], [OWN_TAR, '-t', '-v', '-f', file], [OWN_TAR, '-x', '-f', file, '-C', into, '--no-same-owner']]);
  // The sizes of bsdtar's lines are summed for the ceiling: 18 + 7 bytes.
  await assert.rejects(unpackChecked(file, 'zip', into, 'flutter', { ...WIN, run, most: 24 }), (e) => e.code === 'size' && /unpacks to 25 bytes/.test(e.message));
});

for (const [what, [listing, why]] of Object.entries(BSD_BAD)) {
  test(`Windows: a .zip read by the system's own tar is refused before unpacking: ${what}`, async (tc) => {
    const d = place(tc);
    const into = path.join(d, 'into');
    const { run, seen } = fakeRun(listing, into);
    await assert.rejects(unpackChecked(path.join(d, 'a.zip'), 'zip', into, 'flutter', { ...WIN, run, free: () => null }), (e) => e instanceof FetchError && e.code === 'unpack' && why.test(e.message));
    assert.deepEqual(seen.map((a) => a.slice(0, 3)), [[OWN_TAR, '-t', '-f'], [OWN_TAR, '-t', '-v']], 'listed, never unpacked');
    assert.deepEqual(fs.readdirSync(into), []);
  });
}

test('a .zip on Linux, on macOS, and on a Windows without its own tar: unzip, as before', async () => {
  for (const sys of [{ platform: 'linux', env: {}, exists: () => true }, { platform: 'darwin', env: {}, exists: () => true }, { ...WIN, exists: () => false }]) {
    const seen = [];
    const run = async (argv) => (seen.push(argv), { ok: false, code: 1, stdout: '', stderr: 'made-up failure' });
    await assert.rejects(unpackChecked('a.zip', 'zip', 'into', 'flutter', { ...sys, run, free: () => null }), /unzip could not read the archive \(made-up failure\)/, sys.platform);
    assert.deepEqual(seen.map((a) => a[0]), ['unzip', 'unzip'], sys.platform);
  }
});

// bsdtar for real, on the test's tiny .zip archives: macOS' own tar is bsdtar, and so is a bsdtar on PATH on Linux
// (libarchive-tools). Windows' own tar is the same program: the .zip tests above run through it there.
const BSDTAR = process.platform === 'darwin' ? ['tar'] : process.platform === 'linux' && which('bsdtar') ? ['bsdtar'] : null;
test('a .zip through a real bsdtar: the good one lands with its links, each bad one is refused, nothing unpacked', { skip: !BSDTAR && (process.platform === 'win32' ? 'Windows: the tests above use its own tar' : 'no bsdtar here') }, async (tc) => {
  // Every start is recorded: the list, the long list and the unpacking are bsdtar's (unzip would also pass the rest).
  let seen = [];
  const run = (argv, o) => (seen.push(argv[0]), runTool(argv, o));
  const through = async (entries, o = {}) => {
    const d = place(tc);
    const file = path.join(d, 'a.zip');
    fs.writeFileSync(file, zipOf(entries));
    seen = [];
    return { into: path.join(d, 'into'), d, go: () => unpackChecked(file, 'zip', path.join(d, 'into'), 'flutter', { zip: BSDTAR, run, ...o }) };
  };
  const listed = [BSDTAR[0], BSDTAR[0]];
  const unpacked = [...listed, BSDTAR[0]];
  let t = await through(GOOD);
  const top = await t.go();
  assert.deepEqual(seen, unpacked, 'listed and unpacked by bsdtar');
  assert.equal(fs.readFileSync(path.join(top, 'version'), 'utf8'), '3.50.1\n');
  assert.equal(fs.readlinkSync(path.join(top, 'bin', 'dart')), 'flutter');
  assert.equal(fs.readlinkSync(path.join(top, 'lib', 'up')), '../bin/flutter');
  assert.equal(fs.statSync(path.join(top, 'bin', 'flutter')).mode & 0o111, 0o111, 'the program stays a program');
  t = await through(FRAMEWORK);
  const fw = await t.go();
  assert.deepEqual(seen, unpacked);
  for (const [rel, to] of Object.entries(FRAMEWORK_LINKS)) assert.equal(fs.readlinkSync(path.join(fw, rel)), to, rel);
  for (const [what, entries] of Object.entries(BAD)) {
    t = await through(entries);
    await assert.rejects(t.go(), (x) => x instanceof FetchError && x.code === 'unpack', what);
    assert.deepEqual(seen, listed, `${what}: listed by bsdtar, never unpacked`);
    assert.deepEqual(fs.readdirSync(t.into), [], `${what}: nothing was unpacked`);
  }
  // A chain of links that leads outside only where the system follows it: unpacked, then refused by the walk.
  t = await through(CHAIN);
  await assert.rejects(t.go(), (x) => x instanceof FetchError && x.code === 'unpack' && /flutter.a.b.c.e points outside/.test(x.message));
  assert.deepEqual(seen, unpacked);
  assert.deepEqual(fs.readdirSync(t.d).sort(), ['a.zip', 'into'], 'nothing written beside the folder');
  // The sizes in bsdtar's lines hold the ceiling: 4000 + 3000 bytes unpacked, though flutter/a is deflated to a few.
  const big = [{ name: 'flutter/', type: 'dir' }, { name: 'flutter/a', type: 'file', data: 'x'.repeat(4000), deflate: true }, { name: 'flutter/b', type: 'file', data: 'y'.repeat(3000) }];
  assert.ok(zipOf(big).length < 3500, 'the .zip is smaller than what it unpacks to');
  t = await through(big, { most: 6999 });
  await assert.rejects(t.go(), (x) => x.code === 'size' && /unpacks to 7 kB, more than Hoprig.s ceiling/.test(x.message));
  assert.deepEqual(seen, listed);
  assert.deepEqual(fs.readdirSync(t.into), []);
  t = await through(big, { most: 7000 });
  assert.equal(fs.readFileSync(path.join(await t.go(), 'a'), 'utf8'), 'x'.repeat(4000), 'at the ceiling it lands, inflated');
  assert.deepEqual(seen, unpacked);
});
