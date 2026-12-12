// The browser module of the Check (src/check/browser.mjs), moved from tools/chrome.mjs: where it looks for a browser,
// and that the old address still hands out the same functions. Which browser it picks (CHROME, Chrome's headless
// shell where its sandbox can be on and the caller asks for it, full Chrome) is told with stand-ins for the disk and
// the system, never the computer's own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHROME_PATHS, CHROME_SANDBOX, PLAYWRIGHT_MARK, SHELL_MARK, findChrome, findShell, launchChrome, sandboxEnv } from '../../src/check/browser.mjs';
import * as old from '../../tools/chrome.mjs';

test('it also looks for a snap Chromium and for Edge', () => {
  assert.ok(CHROME_PATHS.includes('/snap/bin/chromium'), 'a snap Chromium');
  assert.ok(CHROME_PATHS.some((p) => /microsoft-edge/.test(p)), 'Edge on Linux');
  assert.ok(CHROME_PATHS.some((p) => /Microsoft Edge/.test(p)), 'Edge on macOS or Windows');
});

test('tools/chrome.mjs still hands out the same functions', () => {
  assert.equal(old.launchChrome, launchChrome);
  assert.equal(old.findChrome, findChrome);
});

// A made-up disk: the files that are there (folders follow from them), and the owner and mode of some of them.
const ROOTS = { isFile: () => false, uid: 0, mode: 0o40755 };
const HELPER = { isFile: () => true, uid: 0, mode: 0o104755 }; // root's, set-user-id, rwxr-xr-x: as Chrome's package installs it
// `marks`: every shell named is a whole install, as the finder asks (Playwright's INSTALLATION_COMPLETE beside it, the
// kit's mark file naming it with its size); `marks: false` leaves them out.
function disk(given, { restricted = '0', stats: own = { [CHROME_SANDBOX]: HELPER, [path.posix.dirname(CHROME_SANDBOX)]: ROOTS }, marks = true } = {}) {
  const parts = (p) => p.split(/[\\/]+/);
  const files = [...given];
  const stats = { ...own };
  const kitMarks = {};
  for (const f of marks ? given : []) {
    const sep = f.includes('\\') ? '\\' : '/';
    const pw = /^(.*[\\/]chromium_headless_shell-\d+)[\\/][^\\/]+[\\/]chrome-headless-shell(\.exe)?$/.exec(f);
    if (pw) files.push(`${pw[1]}${sep}${PLAYWRIGHT_MARK}`);
    const kit = /^(.*[\\/]browsers[\\/]chrome-headless-shell-([\d.]+))[\\/]([^\\/]+)[\\/](chrome-headless-shell(?:\.exe)?)$/.exec(f);
    if (kit) {
      kitMarks[`${kit[1]}${sep}${SHELL_MARK}`] = JSON.stringify({ version: kit[2], bin: `${kit[3]}/${kit[4]}`, size: 7 });
      stats[f] = { isFile: () => true, size: 7 };
    }
  }
  return {
    exists: (p) => files.includes(p),
    readdir: (dir) => {
      const d = parts(dir);
      const kids = [...new Set(files.map(parts).filter((f) => f.length > d.length && d.every((s, i) => s === f[i])).map((f) => f[d.length]))];
      if (!kids.length) throw Object.assign(new Error(`ENOENT ${dir}`), { code: 'ENOENT' });
      return kids;
    },
    readFile: (p) => {
      if (p === '/proc/sys/kernel/apparmor_restrict_unprivileged_userns' && restricted !== null) return `${restricted}\n`;
      if (kitMarks[p]) return kitMarks[p];
      throw Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
    },
    stat: (p) => {
      if (stats[p]) return stats[p];
      throw Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
    },
  };
}
// `shell: true` as the Playwright connector asks, and the Check's look where no full Chrome is; the screenshot tools
// ask without it.
const linux = { shell: true, platform: 'linux', home: '/home/a', stateDir: '/home/a/.local/state/hoprig', env: {}, chromePaths: ['/usr/bin/google-chrome'] };
const pwShell = (rev) => `/home/a/.cache/ms-playwright/chromium_headless_shell-${rev}/chrome-headless-shell-linux64/chrome-headless-shell`;

test('CHROME wins over a headless shell and over full Chrome', () => {
  const how = { ...linux, env: { CHROME: '/opt/mine/chrome' }, ...disk(['/opt/mine/chrome', pwShell(1255), '/usr/bin/google-chrome']) };
  assert.equal(findChrome(how), '/opt/mine/chrome');
});

test('the headless shell comes before full Chrome, and the newest revision wins', () => {
  const how = { ...linux, ...disk([pwShell(1208), pwShell(1255), pwShell(999), '/usr/bin/google-chrome']) };
  assert.equal(findChrome(how), pwShell(1255));
  assert.deepEqual(sandboxEnv(pwShell(1255), how), {}, 'a Linux that lets the shell make its own sandbox needs no helper');
  // A revision folder without the shell in it (an install cut off) is passed over for the next one.
  assert.equal(findChrome({ ...linux, ...disk(['/home/a/.cache/ms-playwright/chromium_headless_shell-1300/INSTALLATION_COMPLETE', pwShell(1255), '/usr/bin/google-chrome']) }), pwShell(1255));
  // PLAYWRIGHT_BROWSERS_PATH moves Playwright's folder, as it does for Playwright.
  const moved = '/srv/pw/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
  assert.equal(findChrome({ ...linux, env: { PLAYWRIGHT_BROWSERS_PATH: '/srv/pw' }, ...disk([moved, pwShell(1255), '/usr/bin/google-chrome']) }), moved);
  // Set up's own folder comes before Playwright's, newest version first (159.0.8154.59 is newer than 159.0.8154.6).
  const own = (v) => `/home/a/.local/state/hoprig/browsers/chrome-headless-shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`;
  assert.equal(findChrome({ ...linux, ...disk([own('159.0.8154.6'), own('159.0.8154.59'), pwShell(1255), '/usr/bin/google-chrome']) }), own('159.0.8154.59'));
  // A shell that is not a whole install (Set up's without its mark file, Playwright's without INSTALLATION_COMPLETE)
  // is passed over.
  assert.equal(findChrome({ ...linux, ...disk([own('159.0.8154.59'), pwShell(1255), '/usr/bin/google-chrome'], { marks: false }) }), '/usr/bin/google-chrome');
  // No shell kept: full Chrome, as before.
  assert.equal(findChrome({ ...linux, ...disk(['/usr/bin/google-chrome']) }), '/usr/bin/google-chrome');
  assert.equal(findShell({ ...linux, ...disk(['/usr/bin/google-chrome']) }), null);
});

test('the Windows .exe and the macOS folder of Playwright are found, and need no helper', () => {
  const win = 'C:\\Users\\a\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1255\\chrome-headless-shell-win64\\chrome-headless-shell.exe';
  const winHow = { shell: true, platform: 'win32', home: 'C:\\Users\\a', stateDir: 'C:\\Users\\a\\AppData\\Local\\hoprig\\state', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, chromePaths: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'], ...disk([win, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'], { restricted: '1', stats: {} }) };
  assert.equal(findChrome(winHow), win);
  assert.deepEqual(sandboxEnv(win, winHow), {});
  const mac = '/Users/a/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
  const macHow = { shell: true, platform: 'darwin', home: '/Users/a', stateDir: '/Users/a/.local/state/hoprig', env: {}, chromePaths: [CHROME_PATHS[0]], ...disk([mac, CHROME_PATHS[0]], { restricted: '1', stats: {} }) };
  assert.equal(findChrome(macHow), mac);
  assert.deepEqual(sandboxEnv(mac, macHow), {});
});

test('without shell (the screenshot tools, tools/chrome.mjs) it is full Chrome where a shell is kept, on Linux, macOS and Windows', () => {
  // Their result is the picture: in the shell a page that focuses an element on load shows a focus ring, so they stay
  // on the browser that took the pictures before.
  assert.equal(findChrome({ ...linux, shell: false, ...disk([pwShell(1255), '/usr/bin/google-chrome']) }), '/usr/bin/google-chrome');
  assert.equal(findChrome({ ...linux, shell: undefined, ...disk([pwShell(1255), '/usr/bin/google-chrome']) }), '/usr/bin/google-chrome', 'full Chrome when the caller says nothing');
  const own = '/home/a/.local/state/hoprig/browsers/chrome-headless-shell-159.0.8154.59/chrome-headless-shell-linux64/chrome-headless-shell';
  assert.equal(findChrome({ ...linux, shell: false, ...disk([own, '/usr/bin/google-chrome'], { restricted: '1' }) }), '/usr/bin/google-chrome');
  const win = 'C:\\Users\\a\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1255\\chrome-headless-shell-win64\\chrome-headless-shell.exe';
  const winChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  assert.equal(findChrome({ platform: 'win32', home: 'C:\\Users\\a', stateDir: 'C:\\Users\\a\\AppData\\Local\\hoprig\\state', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, chromePaths: [winChrome], ...disk([win, winChrome], { stats: {} }) }), winChrome);
  const mac = '/Users/a/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
  assert.equal(findChrome({ platform: 'darwin', home: '/Users/a', stateDir: '/Users/a/.local/state/hoprig', env: {}, chromePaths: [CHROME_PATHS[0]], ...disk([mac, CHROME_PATHS[0]], { stats: {} }) }), CHROME_PATHS[0]);
  // No full Chrome either: nothing, as before (a kept shell is not taken instead).
  assert.equal(findChrome({ ...linux, shell: false, ...disk([pwShell(1255)]) }), null);
});

test('on a Linux that restricts user namespaces, only a helper that is root\'s, set-user-id and written by root only is used', () => {
  const files = [pwShell(1255), '/usr/bin/google-chrome'];
  const dir = path.posix.dirname(CHROME_SANDBOX);
  const withHelper = (helper, folder = ROOTS) => ({ ...linux, ...disk(files, { restricted: '1', stats: { [CHROME_SANDBOX]: helper, [dir]: folder } }) });
  assert.deepEqual(sandboxEnv(pwShell(1255), withHelper(HELPER)), { CHROME_DEVEL_SANDBOX: CHROME_SANDBOX });
  assert.equal(findChrome(withHelper(HELPER)), pwShell(1255));
  for (const [why, helper, folder] of [
    ['not root\'s', { ...HELPER, uid: 1000 }],
    ['not set-user-id', { ...HELPER, mode: 0o100755 }],
    ['writable by others', { ...HELPER, mode: 0o104757 }],
    ['writable by its group', { ...HELPER, mode: 0o104775 }],
    ['not a file', { ...HELPER, isFile: () => false }],
    ['in a folder others can change', HELPER, { ...ROOTS, mode: 0o40777 }],
  ]) {
    assert.equal(sandboxEnv(pwShell(1255), withHelper(helper, folder)), null, why);
    assert.equal(findChrome(withHelper(helper, folder)), '/usr/bin/google-chrome', why);
  }
  // Full Chrome never gets the variable: its own sandbox is as before.
  assert.deepEqual(sandboxEnv('/usr/bin/google-chrome', withHelper(HELPER)), {});
});

test('no helper on a restricted Linux: full Chrome is picked; with no full Chrome either, nothing', () => {
  const how = (files) => ({ ...linux, ...disk(files, { restricted: '1', stats: {} }) });
  assert.equal(findChrome(how([pwShell(1255), '/usr/bin/google-chrome'])), '/usr/bin/google-chrome');
  assert.equal(findChrome(how([pwShell(1255)])), null);
});

test('a headless shell that does not start: full Chrome is started once, the shell is passed over from then on, and the error names both', { skip: process.platform === 'win32' && 'POSIX shell stand-ins', timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-pick-'));
  try {
    const shell = path.join(dir, 'pw', 'chromium_headless_shell-1255', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    const full = path.join(dir, 'full', 'chrome');
    fs.mkdirSync(path.dirname(shell), { recursive: true });
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pw', 'chromium_headless_shell-1255', PLAYWRIGHT_MARK), ''); // Playwright's mark of a whole install
    // Each stand-in says what it was given (its sandbox variable and whether --no-sandbox was among its arguments) and
    // exits with an error, so nothing waits out the start time.
    const standIn = (name, code) => ['#!/bin/sh', 'case " $* " in *" --no-sandbox "*) n=yes;; *) n=no;; esac', `echo "${name}: sandbox helper [$CHROME_DEVEL_SANDBOX] no-sandbox $n" >&2`, `exit ${code}`].join('\n');
    fs.writeFileSync(shell, standIn('made-up shell', 5), { mode: 0o755 });
    fs.writeFileSync(full, standIn('made-up full', 6), { mode: 0o755 });
    const files = disk([], { restricted: '1' });
    const how = { shell: true, platform: 'linux', home: dir, stateDir: path.join(dir, 'state'), env: { PLAYWRIGHT_BROWSERS_PATH: path.join(dir, 'pw') }, chromePaths: [full], readFile: files.readFile, stat: files.stat };
    // Asked without shell (the screenshot tools): only full Chrome is started, with its environment as before.
    await assert.rejects(launchChrome({}, { ...how, shell: undefined }), (e) => {
      assert.match(e.message, /made-up full: sandbox helper \[\] no-sandbox no/, e.message);
      assert.doesNotMatch(e.message, /made-up shell|neither browser/, 'the shell is not started');
      return true;
    });
    await assert.rejects(launchChrome({ realHome: true }, { ...how, shell: undefined }), (e) => !/made-up shell/.test(e.message) && /made-up full/.test(e.message) ? true : assert.fail(e.message));

    assert.equal(findChrome(how), shell);
    const t = Date.now();
    await assert.rejects(launchChrome({ shell: true }, how), (e) => {
      assert.match(e.message, /neither browser started/);
      assert.ok(e.message.includes(shell) && e.message.includes(full), e.message);
      assert.match(e.message, /exited with code 5/);
      assert.match(e.message, /made-up shell: sandbox helper \[\/opt\/google\/chrome\/chrome-sandbox\] no-sandbox no/, 'the shell got the helper and never --no-sandbox');
      assert.match(e.message, /exited with code 6/);
      assert.match(e.message, /made-up full: sandbox helper \[[^\]]*\] no-sandbox no/, 'full Chrome was started after it');
      return true;
    });
    assert.ok(Date.now() - t < 20_000, `refused in ${Date.now() - t} ms`);
    assert.equal(findChrome(how), full, 'the shell is passed over for the rest of the process');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
