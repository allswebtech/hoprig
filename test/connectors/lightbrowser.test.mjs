// The Playwright connector on Chrome's headless shell (src/connectors/runfile.mjs lightBrowser, serverOf): only where
// the connector runs headless by its own rule (Linux without DISPLAY), Playwright MCP finds no Google Chrome of its own,
// and the browser finder picks the shell with its
// sandbox on, the chat's run file names the shell, the config file with full Chrome's first window and the init page
// that lets an empty tab draw its first frame (it never fails a tab); never --headless. Everywhere else (a desktop, macOS, Windows, Google Chrome installed, no shell) the connector
// starts exactly as before. The owner's own choice of browser, window or first page is never overridden. The finder
// is a stand-in here (check/browser.mjs has its own tests).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-lightbrowser-'));
process.env.HOPRIG_CONFIG_DIR = path.join(tmp, 'config');
process.env.HOPRIG_STATE_DIR = path.join(tmp, 'state');
const { FIRST_FRAME, FIRST_WINDOW, PLAYWRIGHT_CHROME, lightBrowser, serverOf, serversFor } = await import('../../src/connectors/runfile.mjs');
const { addDef } = await import('../../src/connectors/store.mjs');
const CATALOG = JSON.parse(fs.readFileSync(new URL('../../src/connectors/catalog.json', import.meta.url), 'utf8'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const SHELL = '/home/me/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const HELPER = { CHROME_DEVEL_SANDBOX: '/opt/google/chrome/chrome-sandbox' };
const LIGHT = ['--executable-path', SHELL, '--config', FIRST_WINDOW, '--init-page', FIRST_FRAME];
const entry = CATALOG.entries.find((e) => e.id === 'playwright');
const pw = (o = {}) => ({ name: 'playwright', kind: 'program', command: entry.command, args: entry.args, secrets: [], ...o });
const shell = () => ({ args: LIGHT, env: HELPER });
const none = () => null;
// As check/browser.mjs: the shell only when asked with { shell: true }, else full Chrome (its other callers' pictures).
const isShellName = (b) => /chrome-headless-shell(\.exe)?$/.test(b);
const finder = (bin, env = {}) => ({ findChrome: ({ shell = false } = {}) => (shell || !isShellName(bin) ? bin : '/usr/bin/google-chrome'), isShell: isShellName, sandboxEnv: () => env });
const SERVER = { platform: 'linux', env: {} }; // a Linux server: no DISPLAY
const noChrome = () => false; // a made-up disk without the Google Chrome Playwright MCP starts by itself

test('on a Linux without a display the run file starts the connector on the shell, with full Chrome\'s first window, the init page and the shell\'s sandbox helper, and no --headless', () => {
  const s = serverOf(pw(), { ...SERVER, browser: shell });
  assert.deepEqual(s, { type: 'stdio', command: 'npx', args: [...entry.args, ...LIGHT], env: HELPER });
  assert.ok(!s.args.includes('--headless'), '--headless would change the first viewport to 1280x720');
  assert.ok(!s.args.includes('--viewport-size'), '--viewport-size would make the screen the viewport\'s size');
  assert.deepEqual(JSON.parse(fs.readFileSync(FIRST_WINDOW, 'utf8')), { browser: { contextOptions: { viewport: { width: 780, height: 493 }, screen: { width: 800, height: 600 } } } }, 'full Chrome\'s first viewport and screen under Playwright MCP 0.0.86, measured');
});

test('without a shell the connector starts exactly as before', () => {
  assert.deepEqual(serverOf(pw(), { ...SERVER, browser: none }), { type: 'stdio', command: 'npx', args: entry.args });
});

test('where the connector opens a Chrome window (a Linux desktop, macOS, Windows) it starts exactly as before, even with a shell kept', () => {
  let asked = 0;
  const count = () => (asked++, shell());
  assert.deepEqual(serverOf(pw(), { platform: 'linux', env: { DISPLAY: ':0' }, browser: count }), { type: 'stdio', command: 'npx', args: entry.args });
  assert.deepEqual(serverOf(pw({ vars: { DISPLAY: ':1' } }), { platform: 'linux', env: {}, browser: count }).args, entry.args, 'a DISPLAY the connector itself is given');
  assert.deepEqual(serverOf(pw(), { platform: 'darwin', env: {}, browser: count }), { type: 'stdio', command: 'npx', args: entry.args });
  const NODE = 'C:\\Program Files\\nodejs\\node.exe';
  const LAUNCH = 'C:\\hoprig\\src\\connectors\\cmdlaunch.mjs';
  const s = serverOf(pw(), { platform: 'win32', env: { Path: 'C:\\tools', PATHEXT: '.CMD' }, exists: (p) => p === 'C:\\tools\\npx.cmd', node: NODE, launcher: LAUNCH, browser: count }); // seal: a made-up Windows PATH handed to a pure function, nothing is started with it
  assert.deepEqual(s, { type: 'stdio', command: NODE, args: [LAUNCH, 'npx', ...entry.args] });
  assert.equal(asked, 0, 'the finder is not even asked');
});

test('the finder decides: a shell with its sandbox gets the arguments; full Chrome, nothing, a shell without a sandbox, or a finder without the shell do not', () => {
  assert.deepEqual(lightBrowser({ finder: finder(SHELL, HELPER), exists: noChrome }), { args: LIGHT, env: HELPER });
  assert.deepEqual(lightBrowser({ finder: finder(SHELL), exists: noChrome }).env, {}, 'a Linux that lets the shell make its own namespace: no helper');
  assert.equal(lightBrowser({ finder: finder('/usr/bin/google-chrome'), exists: noChrome }), null, 'full Chrome: the connector picks its own Chrome, as before');
  assert.equal(lightBrowser({ finder: finder(null), exists: noChrome }), null, 'no browser at all');
  assert.equal(lightBrowser({ finder: finder(SHELL, null), exists: noChrome }), null, 'a shell whose sandbox could not be on is not used');
  assert.equal(lightBrowser({ finder: { findChrome: () => SHELL }, exists: noChrome }), null, 'a finder that knows no shell');
});

test('where Playwright MCP finds its own Google Chrome, the connector starts it exactly as before, with a shell kept', () => {
  // Measured with Playwright MCP 0.0.86 (window and first frame the same on 0.0.88): the shell downloads a PDF that full Chrome opens, gives a popup opened with a
  // size another window and screen, and logs no console error of the first page; so the shell only where that Chrome is not.
  assert.equal(PLAYWRIGHT_CHROME, '/opt/google/chrome/chrome', 'Playwright\'s own place for the chrome channel on Linux');
  const seen = [];
  const there = (p) => (seen.push(p), p === PLAYWRIGHT_CHROME);
  let asked = 0;
  const counting = { ...finder(SHELL, HELPER), findChrome: () => (asked++, SHELL) };
  assert.equal(lightBrowser({ finder: counting, exists: there }), null);
  assert.deepEqual(seen, [PLAYWRIGHT_CHROME]);
  assert.equal(asked, 0, 'the finder is not even asked');
  assert.deepEqual(serverOf(pw(), { ...SERVER, browser: () => lightBrowser({ finder: counting, exists: there }) }), { type: 'stdio', command: 'npx', args: entry.args }, 'the run file of 0.4.30');
  assert.deepEqual(lightBrowser({ finder: counting, exists: noChrome }), { args: LIGHT, env: HELPER }, 'without it: the shell');
});

test('with the real browser finder (check/browser.mjs) the connector gets the shell: it asks for it by name', async () => {
  const real = await import('../../src/check/browser.mjs');
  const dir = fs.mkdtempSync(path.join(tmp, 'disk-'));
  // The finder joins by the platform it is given (path.posix for this made-up Linux), on this computer's real disk:
  // the folders handed to it are this computer's, the parts it adds are Linux's.
  const lx = path.posix;
  const pwDir = path.join(dir, 'pw');
  const bin = lx.join(pwDir, 'chromium_headless_shell-1255', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
  const full = path.join(dir, 'google-chrome');
  for (const f of [bin, full]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); }
  fs.writeFileSync(path.join(dir, 'pw', 'chromium_headless_shell-1255', real.PLAYWRIGHT_MARK), ''); // Playwright's mark of a whole install
  // A made-up Linux that lets the shell make its own user namespace: no helper needed.
  const how = { platform: 'linux', home: dir, stateDir: path.join(dir, 'state'), env: { PLAYWRIGHT_BROWSERS_PATH: pwDir }, chromePaths: [full], readFile: (f, e) => (f.startsWith(dir) ? fs.readFileSync(f, e) : '0') };
  const finder = { isShell: real.isShell, findChrome: (o) => real.findChrome({ ...how, ...o }), sandboxEnv: (b) => real.sandboxEnv(b, how) };
  assert.equal(real.findChrome(how), full, 'without asking for the shell the finder gives full Chrome (the screenshot tools)');
  assert.deepEqual(lightBrowser({ finder, exists: noChrome }), { args: ['--executable-path', bin, '--config', FIRST_WINDOW, '--init-page', FIRST_FRAME], env: {} });
  // Set up's browser kit (pcsetup/browserkit.mjs) put a whole shell in Hoprig's own folder: the connector gets that one first.
  const kit = lx.join(path.join(dir, 'state'), 'browsers', 'chrome-headless-shell-159.0.8154.59');
  const kitBin = lx.join(kit, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
  fs.mkdirSync(path.dirname(kitBin), { recursive: true });
  fs.writeFileSync(kitBin, '#!/bin/sh\n');
  assert.equal(lightBrowser({ finder, exists: noChrome }).args[1], bin, 'without its mark file the kit\'s folder is passed over');
  fs.writeFileSync(path.join(kit, real.SHELL_MARK), JSON.stringify({ version: '159.0.8154.59', bin: 'chrome-headless-shell-linux64/chrome-headless-shell', size: 10 }));
  assert.deepEqual(lightBrowser({ finder, exists: noChrome }), { args: ['--executable-path', kitBin, '--config', FIRST_WINDOW, '--init-page', FIRST_FRAME], env: {} });
});

test('on Windows the same finder joins every part of the shell\'s path with a backslash: Playwright\'s and the kit\'s (path.win32, stand-ins for the disk)', async () => {
  const real = await import('../../src/check/browser.mjs');
  const W = path.win32;
  const local = 'C:\\Users\\me\\AppData\\Local';
  const pwRev = W.join(local, 'ms-playwright', 'chromium_headless_shell-1255');
  const pwBin = W.join(pwRev, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
  const kit = W.join(local, 'hoprig', 'state', 'browsers', 'chrome-headless-shell-159.0.8154.59');
  const kitBin = W.join(kit, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
  // The disk as exact strings: a path with another separator in it is not found, so the finder could not pass it on.
  const files = new Map([[pwBin, ''], [W.join(pwRev, real.PLAYWRIGHT_MARK), '']]);
  const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
  const kids = (d) => {
    const under = [...new Set([...files.keys()].filter((f) => f.startsWith(`${d}\\`)).map((f) => f.slice(d.length + 1).split('\\')[0]))];
    if (!under.length) throw enoent(d);
    return under;
  };
  const how = {
    platform: 'win32', home: 'C:\\Users\\me', stateDir: W.join(local, 'hoprig', 'state'), env: { LOCALAPPDATA: local }, chromePaths: [],
    exists: (f) => files.has(f), readdir: kids,
    readFile: (f) => { if (files.has(f)) return files.get(f); throw enoent(f); },
    stat: (f) => { if (files.has(f)) return { isFile: () => true, size: files.get(f).length }; throw enoent(f); },
  };
  const finder = { isShell: real.isShell, findChrome: (o) => real.findChrome({ ...how, ...o }), sandboxEnv: (b) => real.sandboxEnv(b, how) };
  assert.deepEqual(lightBrowser({ finder, exists: noChrome }), { args: ['--executable-path', pwBin, '--config', FIRST_WINDOW, '--init-page', FIRST_FRAME], env: {} });
  files.set(kitBin, '#!/bin/sh\n');
  files.set(W.join(kit, real.SHELL_MARK), JSON.stringify({ version: '159.0.8154.59', bin: 'chrome-headless-shell-win64/chrome-headless-shell.exe', size: 10 }));
  const got = lightBrowser({ finder, exists: noChrome }).args[1];
  assert.equal(got, kitBin, 'the kit\'s shell first');
  assert.ok(!got.includes('/'), got);
});

test('the owner\'s own choice of browser, window or first page wins: by argument or by Playwright\'s variable, and his variables over the helper', () => {
  for (const own of [['--browser', 'firefox'], ['--browser=msedge'], ['--executable-path', '/opt/x/chrome'], ['--cdp-endpoint', 'http://localhost:9222'], ['--extension'], ['--config', 'pw.json'], ['--headless'], ['--viewport-size', '1280x720'], ['--device', 'iPhone 15'], ['--mobile'], ['--init-page', 'mine.ts']]) {
    const args = [...entry.args, ...own];
    assert.deepEqual(serverOf(pw({ args }), { ...SERVER, browser: shell }).args, args, own.join(' '));
  }
  for (const k of ['EXECUTABLE_PATH', 'HEADLESS', 'VIEWPORT_SIZE', 'DEVICE', 'MOBILE', 'INIT_PAGE']) {
    const vars = { [`PLAYWRIGHT_MCP_${k}`]: '1' };
    assert.deepEqual(serverOf(pw({ vars }), { ...SERVER, browser: shell }), { type: 'stdio', command: 'npx', args: entry.args, env: vars }, k);
  }
  assert.deepEqual(serverOf(pw({ vars: { CHROME_DEVEL_SANDBOX: '/my/helper' } }), { ...SERVER, browser: shell }).env, { CHROME_DEVEL_SANDBOX: '/my/helper' });
});

test('Playwright\'s variable in the dashboard\'s own environment is his choice too: the connector starts as before, and an empty one is no choice', () => {
  let asked = 0;
  const count = () => (asked++, shell());
  for (const k of ['BROWSER', 'EXECUTABLE_PATH', 'CDP_ENDPOINT', 'EXTENSION', 'CONFIG', 'HEADLESS', 'VIEWPORT_SIZE', 'DEVICE', 'MOBILE', 'INIT_PAGE']) {
    assert.deepEqual(serverOf(pw(), { platform: 'linux', env: { [`PLAYWRIGHT_MCP_${k}`]: '1' }, browser: count }), { type: 'stdio', command: 'npx', args: entry.args }, k);
  }
  assert.equal(asked, 0, 'the finder is not even asked');
  assert.deepEqual(serverOf(pw(), { platform: 'linux', env: { PLAYWRIGHT_MCP_HEADLESS: '' }, browser: shell }).args, [...entry.args, ...LIGHT], 'Playwright reads an empty variable as not set');
  assert.deepEqual(serverOf(pw(), { platform: 'linux', env: { PLAYWRIGHT_MCP_ALLOWED_HOSTS: 'localhost' }, browser: shell }).args, [...entry.args, ...LIGHT], 'a variable that is not about the browser, the window or the first page');
});

test('only the Playwright connector: another program, an address, and a name that only looks like it stay as they are', () => {
  let asked = 0;
  const count = () => (asked++, shell());
  const other = { name: 'tool', kind: 'program', command: 'npx', args: ['-y', 'some-mcp@1.0.0'], secrets: [] };
  assert.deepEqual(serverOf(other, { ...SERVER, browser: count }).args, other.args);
  assert.deepEqual(serverOf({ ...other, args: ['-y', '@playwright/mcp-like@1.0.0'] }, { ...SERVER, browser: count }).args, ['-y', '@playwright/mcp-like@1.0.0']);
  assert.deepEqual(serverOf({ name: 'site', kind: 'address', url: 'https://example.com/mcp', transport: 'http', secrets: [] }, { browser: count }), { type: 'http', url: 'https://example.com/mcp' });
  assert.equal(asked, 0, 'the finder is not even asked');
  assert.deepEqual(serverOf(pw({ args: ['-y', '@playwright/mcp'] }), { ...SERVER, browser: shell }).args, ['-y', '@playwright/mcp', ...LIGHT], 'no version named');
});

// Playwright MCP runs the init page for every new tab, popups included, and a tab whose init page throws or never
// ends is dead for the session (0.0.86: "Failed to load init page ..." on every later call). Stand-in pages here.
const initPage = () => {
  assert.ok(fs.existsSync(FIRST_FRAME) && FIRST_FRAME.endsWith('first-frame.cjs'), 'shipped beside the run file\'s code (package files: src)');
  return createRequire(import.meta.url)(FIRST_FRAME).default; // Playwright MCP: const { default: func } = require(initPage)
};
const standIn = (url, evaluate, did) => ({ url: () => url, evaluate: async (f) => { did.push(['frame', String(f).includes('requestAnimationFrame')]); return evaluate(); }, mouse: { move: async () => did.push(['move']) } });

test('the init page lets an empty tab draw its first frame and touches nothing else, loaded as Playwright MCP loads it', async () => {
  const run = initPage();
  const did = [];
  await run({ page: standIn('about:blank', async () => {}, did) });
  assert.deepEqual(did, [['frame', true]], 'one frame, no pointer move');
  const onPage = [];
  await run({ page: standIn('http://localhost:3000/next', async () => {}, onPage) });
  assert.deepEqual(onPage, [], 'a tab already on a page (a popup) is left alone');
});

test('the init page never fails a tab: an empty tab that moves on, closes or never draws ends without an error, within a second', async (t) => {
  const run = initPage();
  const destroyed = () => Promise.reject(new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation'));
  await assert.doesNotReject(run({ page: standIn('about:blank', destroyed, []) }), 'a popup that goes on to another page by itself');
  await assert.doesNotReject(run({ page: standIn('about:blank', () => Promise.reject(new Error('Target page, context or browser has been closed')), []) }), 'a popup that closes itself');
  await assert.doesNotReject(run({ page: { url: () => { throw new Error('closed'); } } }), 'a page that cannot even say its address');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ended = false;
  const never = run({ page: standIn('about:blank', () => new Promise(() => {}), []) }).then(() => { ended = true; });
  await new Promise(setImmediate);
  t.mock.timers.tick(999);
  await new Promise(setImmediate);
  assert.equal(ended, false, 'it waits for the frame');
  t.mock.timers.tick(1);
  await never;
  assert.equal(ended, true, 'and gives up after a second, so the tab is not held');
});

test('a chat\'s run file carries it for the catalogue\'s Playwright entry, added as Hoprig adds it', () => {
  addDef({ name: 'playwright', kind: 'program', command: entry.command, args: entry.args, secrets: [], scope: 'all', source: { how: 'catalog', package: entry.package.name, version: entry.package.version } });
  const got = serversFor({ id: 'c-1', cwd: path.join(tmp, 'work') }, { ...SERVER, browser: shell });
  assert.deepEqual(got.playwright, { type: 'stdio', command: 'npx', args: [...entry.args, ...LIGHT], env: HELPER });
});
