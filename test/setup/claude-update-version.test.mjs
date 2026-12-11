// An update or install of Claude Code reports its version as a string (the real look of 11 Dec 2026 found "Updated:
// Claude Code [object Object]." on Health and in the activity log), and Claude Code's own updater, and every Claude
// Code session, get the native installer's folder on PATH (its warning "Native installation exists but ~/.local/bin is
// not in your PATH" under a service whose PATH lacks it).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fakeBin, pathWith, scratch } from './helpers.mjs';

const s = scratch();
test.after(s.cleanup);
const C = await import('../../src/claudecode.mjs');
const { nativeBinPath, withNativeBin } = await import('../../src/claudebin.mjs');

// The stand-in claude is a shell script found by its bare name on PATH; Windows finds programs by their extension.
const POSIX = { skip: process.platform === 'win32' && 'the stand-in claude is a shell script without an extension' };
const native = path.join(s.env.HOME, '.local', 'bin');

/** A stand-in claude that answers --version and writes the PATH it got for `update` and `install`. */
function standIn(version) {
  const bin = path.join(s.tmp, `bin-${version}`);
  const said = path.join(s.tmp, `path-${version}`);
  fakeBin(bin, { claude: `case "$1" in --version) echo "${version} (Claude Code)";; update|install) printf '%s' "$PATH" > "${said}"; echo "Successfully updated";; *) exit 0;; esac` });
  return { bin, said };
}

async function withPath(dir, fn) {
  const saved = process.env.PATH;
  process.env.PATH = pathWith(s.tmp, dir);
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}

test('claude update reports the version it runs now as a string, and its updater gets the native folder on PATH', POSIX, async () => {
  const { bin, said } = standIn('2.1.345');
  const r = await withPath(bin, () => C.claudeUpdate({}));
  assert.equal(r.ok, true);
  assert.equal(r.version, '2.1.345', 'the version itself, never an object');
  assert.equal(`ok: now ${r.version}`, 'ok: now 2.1.345', 'the words of the activity log');
  const got = fs.readFileSync(said, 'utf8').split(path.delimiter);
  assert.ok(got.includes(native), `the updater's PATH holds ${native}: ${got.join(path.delimiter)}`);
  assert.ok(got.indexOf(native) === got.length - 1, 'at the end: the person\'s own folders stay first');
});

test('a version the install cannot change reports the version that is there as a string', POSIX, async () => {
  const { bin } = standIn('2.1.341');
  const r = await withPath(bin, () => C.claudeInstallVersion('2.1.345'));
  assert.equal(r.ok, false, 'a Claude Code installed by something else is not switched from here');
  assert.equal(r.version, '2.1.341');
});

test('withNativeBin: the folder at the end of PATH once, only when the launcher is there unless an install asks', () => {
  const home = path.join(s.tmp, 'h');
  const dir = path.dirname(nativeBinPath(process.platform, home));
  const at = (env) => env.PATH.split(path.delimiter);
  const base = { PATH: ['/usr/bin', '/bin'].join(path.delimiter), KEEP: 'x' }; // seal: a value compared as text, no program is started with it
  assert.equal(withNativeBin(base, { home, exists: () => false }), base, 'no launcher there: unchanged');
  const added = withNativeBin(base, { home, exists: () => true });
  assert.deepEqual(at(added), ['/usr/bin', '/bin', dir]);
  assert.equal(added.KEEP, 'x');
  assert.equal(base.PATH, ['/usr/bin', '/bin'].join(path.delimiter), 'the given environment is not changed');
  assert.equal(withNativeBin(added, { home, exists: () => true }), added, 'once');
  assert.deepEqual(at(withNativeBin(base, { home, always: true, exists: () => false })), ['/usr/bin', '/bin', dir], 'an install: also before the launcher is there');
  assert.deepEqual(at(withNativeBin({}, { home, always: true })), [dir], 'no PATH at all');
  // Windows: the variable keeps its own name (Path), ";" between folders, and a folder named in other letter case or
  // with a trailing backslash is the same folder.
  const wdir = path.dirname(nativeBinPath('win32', home));
  const win = withNativeBin({ Path: 'C:\\Windows' }, { platform: 'win32', home, exists: () => true }); // seal: a value compared as text, no program is started with it
  assert.deepEqual(Object.keys(win), ['Path']);
  assert.equal(win.Path, `C:\\Windows;${wdir}`);
  const there = { Path: `C:\\Windows;${wdir.toUpperCase()}\\` }; // seal: a value compared as text, no program is started with it
  assert.equal(withNativeBin(there, { platform: 'win32', home, exists: () => true }), there);
});

test('every Claude Code start gets the native folder on PATH when its launcher is there (profileEnv)', async () => {
  const { profileEnv } = await import('../../src/profiles.mjs');
  const sub = { name: 'sub', kind: 'login', env: {}, file: null };
  const base = { PATH: ['/usr/bin', '/bin'].join(path.delimiter) }; // seal: a value compared as text, no program is started with it
  assert.equal(profileEnv(sub, base).PATH, base.PATH, 'no native install here: PATH as it was');
  fs.mkdirSync(native, { recursive: true });
  fs.writeFileSync(nativeBinPath(), '');
  try {
    assert.deepEqual(profileEnv(sub, base).PATH.split(path.delimiter), ['/usr/bin', '/bin', native]);
  } finally {
    fs.rmSync(nativeBinPath());
  }
});
