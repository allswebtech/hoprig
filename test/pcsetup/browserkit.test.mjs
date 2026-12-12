// Set up's browser kit (src/pcsetup/browserkit.mjs) in a temporary state folder, against a stand-in of Google's
// storage (vendor.mjs: a server on 127.0.0.1 handed in as the getter) and tiny zips made here whose "shell" is a
// shell script that prints an empty page. The pin is the test's own (the kit takes one as an argument), so the
// checksum is the one of the tiny zip. Playwright's folder is an empty one of the test's (PLAYWRIGHT_BROWSERS_PATH).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zipOf } from './archives.mjs';
import { vendor } from './vendor.mjs';

const { CHROME_SANDBOX, PLAYWRIGHT_MARK, SHELL_MARK, USERNS_RESTRICT, findChrome, findShell, isShell, sandboxEnv } = await import('../../src/check/browser.mjs');
const { look } = await import('../../src/check/look.mjs');
const { PLAYWRIGHT_CHROME, lightBrowser } = await import('../../src/connectors/runfile.mjs');
const { NO_SANDBOX, detectShell, installShell, removeShell, sweepShellLeftovers } = await import('../../src/pcsetup/browserkit.mjs');
const { DEV_TMP_PREFIX } = await import('../../src/workspace/layout.mjs');
const { SHELL_PLATFORMS, browsersDir, shellBin, shellPlace, shellPlatform, shellUrl } = await import('../../src/pcsetup/shellpin.mjs');
const { buildPlan } = await import('../../src/pcsetup/kits.mjs');
const { optionalExtras } = await import('../../src/pcsetup/optional.mjs');

const NOT_HERE = (process.platform === 'win32' && 'the stand-in shell is a shell script') || (!shellPlatform(process.platform, process.arch) && 'Chrome for Testing builds no shell for this computer');
const P = shellPlatform(process.platform, process.arch) || 'linux64';
// Made-up versions in Chrome's own shape (four numbers, the third one of four digits), never one of an address.
const NEW = '200.0.9000.2';
const OLD = '199.0.9000.1';
const DOM = '<html><head></head><body></body></html>';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** The finder's and the kit's view: a Linux that lets the shell make its own sandbox (no helper needed). */
const open = { readFile: (f, e) => (f === USERNS_RESTRICT ? '0\n' : fs.readFileSync(f, e)) };
/** A Linux that restricts user namespaces and has no Chrome helper. */
const closed = {
  platform: 'linux',
  readFile: (f, e) => (f === USERNS_RESTRICT ? '1\n' : fs.readFileSync(f, e)),
  stat: (f) => {
    if (f === CHROME_SANDBOX || f === path.posix.dirname(CHROME_SANDBOX)) throw Object.assign(new Error(`ENOENT: ${f}`), { code: 'ENOENT' });
    return fs.statSync(f);
  },
};

function world(tc) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'browserkit-')));
  tc.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const w = { root, home: path.join(root, 'home'), state: path.join(root, 'state'), pw: path.join(root, 'pw'), starts: path.join(root, 'starts') };
  fs.mkdirSync(w.home);
  fs.mkdirSync(w.pw);
  w.sys = { platform: process.platform, arch: process.arch, home: w.home, env: { PLAYWRIGHT_BROWSERS_PATH: w.pw }, stateDir: w.state, has: (b) => b === 'unzip' };
  w.how = { ...open, env: w.sys.env, home: w.home, stateDir: w.state };
  w.find = () => findShell(w.how);
  return w;
}

/** A zip of the shell for this computer: its one folder and a program that records how it was started. */
const zipFor = (w, { script, extra = [] } = {}) => zipOf([
  { name: `chrome-headless-shell-${P}/`, type: 'dir' },
  { name: shellBin(P), type: 'file', data: script ?? `#!/bin/sh\nprintf '%s\\n' "$@" >> '${w.starts}'\necho '${DOM}'\n`, mode: 0o100755 },
  ...extra,
]);
/** The test's pin of `version`: every platform names the same zip (only this computer's is asked). */
const pinFor = (zip, version = NEW, over = {}) => ({
  version,
  platforms: Object.fromEntries(SHELL_PLATFORMS.map((p) => [p, { url: shellUrl(version, p), size: zip.length, unpacked: 1_000_000, sha256: sha(zip), bin: shellBin(p), ...over }])),
});
const routeOf = (version) => new URL(shellUrl(version, P)).pathname;
const stepOf = (w, version = NEW) => ({ do: 'browser', state: w.state, version, home: w.home, platform: process.platform, arch: process.arch, tools: { platform: process.platform, has: (b) => b === 'unzip' } });

async function install(w, zip, { version = NEW, pin = pinFor(zip, version), route } = {}, tc) {
  const v = await vendor(tc, { [routeOf(version)]: route || { headers: { 'content-length': String(zip.length) }, body: zip } });
  try {
    const r = await installShell(stepOf(w, version), { get: v.get, pin, how: w.how });
    return { r, v };
  } catch (e) {
    return { e, v };
  }
}

/** Every entry under `dir`, links not followed. */
function snap(dir) {
  const out = {};
  const walk = (d, rel) => {
    let names;
    try {
      names = fs.readdirSync(d).sort();
    } catch {
      return;
    }
    for (const n of names) {
      const p = path.join(d, n);
      const r = rel ? `${rel}/${n}` : n;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[r] = `link ${fs.readlinkSync(p)}`;
      else if (st.isDirectory()) {
        out[r] = 'dir';
        walk(p, r);
      } else out[r] = `file ${sha(fs.readFileSync(p))} ${st.mtimeMs}`;
    }
  };
  walk(dir, '');
  return out;
}

test('the shell lands in <state>/browsers/chrome-headless-shell-<version>, started once with its sandbox; the finder takes it first', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  const zip = zipFor(w);
  const { r, e, v } = await install(w, zip, {}, tc);
  assert.equal(e, undefined, e && e.message);
  assert.deepEqual(v.asked, [shellUrl(NEW, P)], 'only Google\'s own address in the pin was asked');
  const place = shellPlace(w.state, NEW);
  assert.ok(r.said.includes(`Chrome's headless shell ${NEW} is in `), r.said);
  assert.deepEqual(fs.readdirSync(browsersDir(w.state)), [`chrome-headless-shell-${NEW}`], 'no temporary folder is left');
  assert.deepEqual(fs.readdirSync(place).sort(), [`chrome-headless-shell-${P}`, SHELL_MARK].sort());
  const mark = JSON.parse(fs.readFileSync(path.join(place, SHELL_MARK), 'utf8'));
  assert.deepEqual(mark, { version: NEW, platform: P, sha256: sha(zip), bin: shellBin(P), size: fs.statSync(path.join(place, ...shellBin(P).split('/'))).size });
  const args = fs.readFileSync(w.starts, 'utf8').split('\n').filter(Boolean);
  assert.ok(args.includes('--dump-dom'), args.join(' '));
  assert.ok(!args.includes('--no-sandbox'), 'the sandbox is never switched off');
  assert.equal(w.find(), path.join(place, ...shellBin(P).split('/')));
  const d = await detectShell(w.sys, { pin: pinFor(zip), how: w.how });
  assert.deepEqual([d.state, d.version], ['ok', NEW]);
});

test('with full Chrome installed the kit\'s shell stays unused: the look starts full Chrome, the connector its own Chrome; without it both take the kit\'s shell', { skip: NOT_HERE }, async (tc) => {
  // Measured: on some pages the shell finds other problems than full Chrome (look.mjs) and behaves differently in
  // Playwright MCP (connectors/runfile.mjs), so where full Chrome is there the kit changes neither.
  const w = world(tc);
  const { e } = await install(w, zipFor(w), {}, tc);
  assert.equal(e, undefined, e && e.message);
  const kitBin = path.join(shellPlace(w.state, NEW), ...shellBin(P).split('/'));
  const full = path.join(w.root, 'google-chrome'); // a made-up full Chrome
  fs.writeFileSync(full, '');
  const site = http.createServer((req, res) => res.end('<!doctype html><title>Site</title>'));
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  tc.after(() => site.close());
  for (const installed of [true, false]) {
    const how = { ...w.how, chromePaths: installed ? [full] : [] };
    const started = [];
    const r = await look(`http://127.0.0.1:${site.address().port}/`, { find: (o) => findChrome({ ...how, ...o }), launch: async (o) => { started.push(o); throw new Error('made-up: no start'); } });
    assert.equal(r.reached, true);
    assert.deepEqual(started, [{ shell: !installed }], installed ? 'full Chrome is there: the look starts it' : 'no full Chrome: the look asks for the shell');
    const finder = { isShell, findChrome: (o) => findChrome({ ...how, ...o }), sandboxEnv: (b) => sandboxEnv(b, how) };
    const light = lightBrowser({ finder, exists: (p) => installed && p === PLAYWRIGHT_CHROME });
    if (installed) assert.equal(light, null, 'Google Chrome is there: the run file is as without the kit');
    else assert.equal(light && light.args[1], kitBin, 'no Google Chrome: the connector starts the kit\'s shell');
  }
  assert.equal(findChrome({ ...w.how, chromePaths: [full], shell: true }), kitBin, 'the kit\'s shell is still what the finder gives when asked for a shell');
});

test('a wrong sha256: the download is thrown away and nothing is left that a finder could take', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  const zip = zipFor(w);
  const { e } = await install(w, zip, { pin: pinFor(zip, NEW, { sha256: '0'.repeat(64) }) }, tc);
  assert.equal(e && e.code, 'checksum', e && e.message);
  assert.equal(fs.existsSync(w.state), false, 'the folders the kit made are gone again');
  assert.equal(fs.existsSync(w.starts), false, 'nothing was started');
  assert.equal(w.find(), null);
});

test('a short file: refused, nothing left', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  const zip = zipFor(w);
  // No Content-Length, and fewer bytes than the pin says.
  const { e } = await install(w, zip, { pin: pinFor(zip, NEW, { size: zip.length + 7 }), route: (req, res) => res.end(zip) }, tc);
  assert.equal(e && e.code, 'size', e && e.message);
  assert.equal(fs.existsSync(w.state), false);
  assert.equal(w.find(), null);
});

test('an entry that tries to leave its folder, or any link: refused before anything is unpacked, nothing left', { skip: NOT_HERE }, async (tc) => {
  for (const extra of [
    [{ name: `chrome-headless-shell-${P}/../../escaped`, type: 'file', data: 'x' }],
    [{ name: `chrome-headless-shell-${P}/lib.so`, type: 'link', link: 'chrome-headless-shell' }],
    [{ name: 'beside', type: 'file', data: 'x' }],
  ]) {
    const w = world(tc);
    const { e } = await install(w, zipFor(w, { extra }), {}, tc);
    assert.equal(e && e.code, 'unpack', `${extra[0].name}: ${e && e.message}`);
    assert.equal(fs.existsSync(w.state), false, extra[0].name);
    assert.equal(fs.existsSync(path.join(w.root, 'escaped')), false);
    assert.equal(fs.existsSync(w.starts), false, 'nothing was started');
  }
});

test('a newer pin removes the older folder once the new shell has started; a shell that does not start is not kept', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  const old = await install(w, zipFor(w), { version: OLD }, tc);
  assert.equal(old.e, undefined, old.e && old.e.message);
  const oldBin = path.join(shellPlace(w.state, OLD), ...shellBin(P).split('/'));
  assert.equal(w.find(), oldBin);
  const d = await detectShell(w.sys, { pin: pinFor(zipFor(w)), how: w.how });
  assert.deepEqual([d.state, d.version, d.quiet], ['missing', OLD, true], 'an older shell of the kit: brought up to the pin, never suggested');

  const broken = await install(w, zipFor(w, { script: '#!/bin/sh\necho "cannot open shared object file" >&2\nexit 127\n' }), {}, tc);
  assert.equal(broken.e && broken.e.code, 'start', broken.e && broken.e.message);
  assert.match(broken.e.message, /cannot open shared object file/);
  assert.deepEqual(fs.readdirSync(browsersDir(w.state)), [`chrome-headless-shell-${OLD}`], 'the older one stays, the new one is not kept');
  assert.equal(w.find(), oldBin);

  // Another older folder of the kit's name, a link by the kit's name to a folder outside, and a folder of another name.
  const OLDER = '198.0.9000.1';
  const LINKED = '197.0.9000.1';
  fs.mkdirSync(path.join(shellPlace(w.state, OLDER), 'part'), { recursive: true });
  fs.writeFileSync(path.join(shellPlace(w.state, OLDER), 'part', 'lib.so'), 'x');
  const outside = path.join(w.root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'precious'), 'x');
  fs.symlinkSync(outside, shellPlace(w.state, LINKED), 'dir');
  fs.mkdirSync(path.join(browsersDir(w.state), 'notes'));
  const good = await install(w, zipFor(w), {}, tc);
  assert.equal(good.e, undefined, good.e && good.e.message);
  const gone = /the shell ([0-9. and]+) that was here removed/.exec(good.r.said);
  assert.deepEqual(gone && gone[1].split(' and ').sort(), [OLD, OLDER].sort(), good.r.said);
  assert.deepEqual(fs.readdirSync(browsersDir(w.state)).sort(), [`chrome-headless-shell-${LINKED}`, `chrome-headless-shell-${NEW}`, 'notes'].sort(), 'the older folders went once the new one was in place; the link and the other folder stay');
  assert.equal(fs.lstatSync(shellPlace(w.state, LINKED)).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(path.join(outside, 'precious'), 'utf8'), 'x', 'nothing is removed through a link');
  assert.equal(w.find(), path.join(shellPlace(w.state, NEW), ...shellBin(P).split('/')));
});

test('a folder half there or changed is passed over by the finder, and the install puts a whole one in its place', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  const place = shellPlace(w.state, NEW);
  const bin = path.join(place, ...shellBin(P).split('/'));
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(w.find(), null, 'no mark file: half there');
  const mark = (m) => fs.writeFileSync(path.join(place, SHELL_MARK), JSON.stringify({ version: NEW, platform: P, sha256: '0'.repeat(64), bin: shellBin(P), size: fs.statSync(bin).size, ...m }));
  mark({ size: 12345 });
  assert.equal(w.find(), null, 'the program is not the size its mark names: changed');
  mark({ version: OLD });
  assert.equal(w.find(), null, 'the mark names another version');
  mark({ bin: '../../elsewhere/chrome-headless-shell' });
  assert.equal(w.find(), null, 'the mark names a program outside the folder');
  fs.writeFileSync(path.join(place, SHELL_MARK), '{"version":');
  assert.equal(w.find(), null, 'a mark that is cut off');
  // Playwright's folder without its own mark of a whole install is passed over too.
  const pwBin = path.join(w.pw, 'chromium_headless_shell-1300', `chrome-headless-shell-${P}`, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  fs.mkdirSync(path.dirname(pwBin), { recursive: true });
  fs.writeFileSync(pwBin, '');
  assert.equal(w.find(), null, 'Playwright\'s folder without INSTALLATION_COMPLETE');
  fs.writeFileSync(path.join(w.pw, 'chromium_headless_shell-1300', PLAYWRIGHT_MARK), '');
  assert.equal(w.find(), pwBin);
  fs.rmSync(path.join(w.pw, 'chromium_headless_shell-1300'), { recursive: true });

  const { r, e } = await install(w, zipFor(w), {}, tc);
  assert.equal(e, undefined, e && e.message);
  assert.ok(r.ok);
  assert.equal(w.find(), bin);
  assert.deepEqual(fs.readdirSync(browsersDir(w.state)), [`chrome-headless-shell-${NEW}`]);
});

test('--remove-browser removes every folder of the kit, and its parent only when nothing else is in it; never through a link', { skip: NOT_HERE }, async (tc) => {
  const w = world(tc);
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', 'a.json'), '{}');
  fs.writeFileSync(path.join(w.home, 'mine.txt'), 'keep');
  const before = snap(w.root);
  const zip = zipFor(w);
  const { e } = await install(w, zip, {}, tc);
  assert.equal(e, undefined, e && e.message);
  fs.rmSync(w.starts);
  // An older version's folder (an older Hoprig's pin) goes too.
  fs.mkdirSync(path.join(shellPlace(w.state, OLD), 'part'), { recursive: true });
  fs.writeFileSync(path.join(shellPlace(w.state, OLD), 'part', 'lib.so'), 'x');
  const r = removeShell({ state: w.state, home: w.home });
  assert.equal(r.ok, true, r.said.join('; '));
  assert.equal(r.said.filter((l) => l.startsWith('removed Chrome\'s headless shell ')).length, 2, r.said.join('; '));
  assert.deepEqual(snap(w.root), before, 'everything else is as it was before the install');

  // Something else in the kit's folder stays, and so does the folder; a link by the kit's name is not followed or removed.
  await install(w, zip, {}, tc);
  fs.writeFileSync(path.join(browsersDir(w.state), 'notes.txt'), 'mine');
  const other = path.join(w.root, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'precious'), 'x');
  fs.symlinkSync(other, shellPlace(w.state, OLD), 'dir');
  const r2 = removeShell({ state: w.state, home: w.home });
  assert.equal(r2.ok, false, 'a link by the kit\'s name is said and left');
  assert.ok(r2.said.some((l) => /is a link, not Hoprig's folder: left as it is/.test(l)), r2.said.join('; '));
  assert.deepEqual(fs.readdirSync(browsersDir(w.state)).sort(), [`chrome-headless-shell-${OLD}`, 'notes.txt'].sort(), 'the pinned folder went, the link and the other file stay');
  assert.equal(fs.readFileSync(path.join(other, 'precious'), 'utf8'), 'x');
  fs.rmSync(shellPlace(w.state, OLD));
  fs.symlinkSync(other, shellPlace(w.state, NEW), 'dir');
  const r3 = removeShell({ state: w.state, home: w.home });
  assert.equal(r3.ok, false);
  assert.match(r3.said[0], /is a link, not Hoprig's folder: left as it is/);
  assert.equal(fs.readFileSync(path.join(other, 'precious'), 'utf8'), 'x');
  // `browsers` itself a link: nothing in it is touched.
  fs.rmSync(browsersDir(w.state), { recursive: true });
  const elsewhere = path.join(w.root, 'elsewhere');
  fs.mkdirSync(path.join(elsewhere, `chrome-headless-shell-${NEW}`), { recursive: true });
  fs.symlinkSync(elsewhere, browsersDir(w.state), 'dir');
  const r4 = removeShell({ state: w.state, home: w.home });
  assert.equal(r4.ok, false);
  assert.equal(fs.existsSync(path.join(elsewhere, `chrome-headless-shell-${NEW}`)), true);
  // Nothing there: nothing to do.
  const empty = removeShell({ state: path.join(w.root, 'none'), home: w.home });
  assert.equal(empty.ok, true);
  assert.equal(fs.existsSync(path.join(w.root, 'none')), false);
});

test('a Linux that restricts user namespaces and has no Chrome helper: one line, nothing planned, nothing downloaded', async (tc) => {
  const w = world(tc);
  const sys = { ...w.sys, platform: 'linux', arch: 'x64' };
  const zip = zipFor(w);
  const d = await detectShell(sys, { pin: pinFor(zip), how: closed });
  assert.deepEqual([d.state, d.hold], ['missing', NO_SANDBOX]);
  assert.equal(NO_SANDBOX.split('\n').length, 1);
  const plan = buildPlan(['browser'], { browser: [{ id: 'headless-shell', ...d }] }, { ...sys, pm: 'apt' });
  assert.deepEqual(plan.steps, []);
  assert.deepEqual(plan.cannot.map((c) => c.why), [NO_SANDBOX]);
  const v = await vendor(tc, {});
  await assert.rejects(installShell({ ...stepOf(w), platform: 'linux', arch: 'x64' }, { get: v.get, pin: pinFor(zip), how: closed }), (e) => e.code === 'sandbox');
  assert.deepEqual(v.asked, []);
  assert.equal(fs.existsSync(w.state), false);
});

test('the kit is suggested only where no shell is found and a project has a web UI', async (tc) => {
  const w = world(tc);
  const projects = path.join(w.root, 'projects');
  for (const [name, files] of Object.entries({ site: { 'package.json': JSON.stringify({ dependencies: { next: '16' } }) }, page: { 'public/index.html': '<p>' }, tool: { 'package.json': JSON.stringify({ dependencies: { yargs: '1' } }) } })) {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(projects, name, rel)), { recursive: true });
      fs.writeFileSync(path.join(projects, name, rel), text);
    }
  }
  const sys = { platform: 'linux', pm: 'apt', has: () => false, run: async () => ({ ok: false }) };
  const browser = (r) => ({ browser: [{ id: 'headless-shell', ...r }] });
  const said = async (found) => (await optionalExtras(sys, projects, found)).suggested.filter((s) => s.kit === 'browser');
  assert.deepEqual(await said(browser({ state: 'missing' })), [
    { kit: 'browser', project: 'page', reason: 'page has public/index.html' },
    { kit: 'browser', project: 'site', reason: 'site has package.json naming next' },
  ]);
  assert.deepEqual(await said(browser({ state: 'ok', detail: 'Playwright\'s' })), [], 'a shell is found');
  assert.deepEqual(await said(browser({ state: 'missing', quiet: true })), [], 'an older shell of the kit is in use');
  assert.deepEqual(await said(browser({ state: 'missing', hold: NO_SANDBOX })), [], 'it would install nothing here');
  fs.rmSync(path.join(projects, 'site'), { recursive: true });
  fs.rmSync(path.join(projects, 'page'), { recursive: true });
  assert.deepEqual(await said(browser({ state: 'missing' })), [], 'no project with a web UI');
});

test('the kit is suggested only where the Check\'s look or the Playwright connector would use it (Linux, macOS and Windows by stand-ins)', async (tc) => {
  const w = world(tc);
  const projects = path.join(w.root, 'projects');
  fs.mkdirSync(path.join(projects, 'site'), { recursive: true });
  fs.writeFileSync(path.join(projects, 'site', 'package.json'), JSON.stringify({ dependencies: { next: '16' } }));
  const pin = pinFor(zipFor(w));
  // The system's browsers are the test's stand-ins only; the test's own folders are read from the disk.
  const suggested = async ({ platform, arch, there = [], env = {} }) => {
    const sys = { ...w.sys, platform, arch, env: { ...w.sys.env, ...env } };
    const exists = (p) => there.includes(p) || (p.startsWith(w.root) && fs.existsSync(p));
    const d = await detectShell(sys, { pin, how: { ...open, exists } });
    const extras = await optionalExtras({ platform, pm: 'apt', has: () => false, run: async () => ({ ok: false }) }, projects, { browser: [{ id: 'headless-shell', ...d }] });
    return extras.suggested.some((s) => s.kit === 'browser');
  };
  const linux = { platform: 'linux', arch: 'x64' };
  assert.equal(await suggested({ ...linux, there: ['/usr/bin/google-chrome', PLAYWRIGHT_CHROME] }), false, 'Google Chrome is here: the look and the connector keep it');
  assert.equal(await suggested(linux), true, 'no browser and no shell: both would use the kit');
  assert.equal(await suggested({ ...linux, there: ['/usr/bin/chromium'] }), true, 'Chromium and no display: the connector finds no Google Chrome and would use the kit');
  // `pc setup` typed in a desktop terminal (DISPLAY set): the connector runs in the dashboard's service, which has no
  // display, so there it would use the kit all the same.
  assert.equal(await suggested({ ...linux, there: ['/usr/bin/chromium'], env: { DISPLAY: ':0' } }), true, 'Chromium and a desktop terminal: the look takes Chromium, the connector in the service would use the kit');
  assert.equal(await suggested({ ...linux, there: ['/usr/bin/google-chrome', PLAYWRIGHT_CHROME], env: { DISPLAY: ':0' } }), false, 'Google Chrome and a desktop terminal: the look and the connector keep it');
  assert.equal(await suggested({ ...linux, env: { CHROME: path.join(w.root, 'mychrome') }, there: [path.join(w.root, 'mychrome'), '/usr/bin/google-chrome', PLAYWRIGHT_CHROME] }), false);

  // A shell in Playwright's folder: used where it is, not suggested.
  const pwDir = path.join(w.pw, 'chromium_headless_shell-1300');
  fs.mkdirSync(path.join(pwDir, 'chrome-headless-shell-linux64'), { recursive: true });
  fs.writeFileSync(path.join(pwDir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'), '');
  fs.writeFileSync(path.join(pwDir, PLAYWRIGHT_MARK), '');
  assert.equal(await suggested(linux), false, 'a shell in Playwright\'s folder');
  fs.rmSync(pwDir, { recursive: true });
  // The kit already in place, whole: not suggested again.
  const place = shellPlace(w.state, NEW);
  fs.mkdirSync(path.join(place, 'chrome-headless-shell-linux64'), { recursive: true });
  fs.writeFileSync(path.join(place, ...shellBin('linux64').split('/')), 'bin');
  fs.writeFileSync(path.join(place, SHELL_MARK), JSON.stringify({ version: NEW, platform: 'linux64', sha256: '0'.repeat(64), bin: shellBin('linux64'), size: 3 }));
  assert.equal(await suggested(linux), false, 'the kit is here already');
  fs.rmSync(browsersDir(w.state), { recursive: true });
  assert.equal(await suggested(linux), true);

  const win = { platform: 'win32', arch: 'x64' };
  assert.equal(await suggested({ ...win, there: ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'] }), false, 'Windows with its Edge: the look takes Edge, the connector opens its window');
  assert.equal(await suggested({ ...win, there: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'] }), false, 'Windows with Google Chrome');
  assert.equal(await suggested(win), true, 'Windows with neither Edge nor Chrome: the look would use the kit');
  const mac = { platform: 'darwin', arch: 'arm64' };
  assert.equal(await suggested({ ...mac, there: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] }), false, 'macOS with Google Chrome');
  assert.equal(await suggested(mac), true, 'macOS without a full browser: the look would use the kit');
});

test('two removes at once: a folder the other one took after the listing is passed over, and the one that finds nothing left says so and ends with 0', (tc) => {
  const w = world(tc);
  const dir = browsersDir(w.state);
  for (const v of [NEW, OLD]) {
    fs.mkdirSync(path.join(shellPlace(w.state, v), `chrome-headless-shell-${P}`), { recursive: true });
    fs.writeFileSync(path.join(shellPlace(w.state, v), SHELL_MARK), '{}');
  }
  // The other remove, as a stand-in: it takes both folders right after this one listed them, before it looks at each.
  const list = fs.readdirSync;
  tc.after(() => (fs.readdirSync = list));
  let raced = false;
  fs.readdirSync = function (p, ...rest) {
    const names = list.call(this, p, ...rest);
    if (!raced && p === dir) {
      raced = true;
      for (const v of [NEW, OLD]) fs.rmSync(shellPlace(w.state, v), { recursive: true });
    }
    return names;
  };
  const r = removeShell({ state: w.state, home: w.home });
  fs.readdirSync = list;
  assert.equal(raced, true);
  assert.equal(r.ok, true, r.said.join('; '));
  assert.equal(r.said[0], 'no headless shell of Hoprig\'s is here: nothing to remove', r.said.join('; '));
  assert.ok(!r.said.some((l) => /undefined|left as it is/.test(l)), r.said.join('; '));
  assert.equal(fs.existsSync(dir), false, 'its empty folder went too');
});

test('the half downloads of killed runs go; a live run, a name only like it, and a file stay', (tc) => {
  const w = world(tc);
  const dir = browsersDir(w.state);
  const dead = 999999999; // above any pid_max: no such process
  const names = [`${DEV_TMP_PREFIX}${dead}-a1b2c3`, `${DEV_TMP_PREFIX}${process.pid}-d4e5f6`, `x${DEV_TMP_PREFIX.slice(1)}${dead}-g7h8i9`, `${DEV_TMP_PREFIX}${dead}j0k1l2`, `${DEV_TMP_PREFIX}-${dead}-m3n4o5`];
  for (const n of names) fs.mkdirSync(path.join(dir, n, 'into'), { recursive: true });
  fs.writeFileSync(path.join(dir, `${DEV_TMP_PREFIX}${dead}-file`), 'a file, not a folder');
  assert.equal(sweepShellLeftovers(dir), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...names.slice(1), `${DEV_TMP_PREFIX}${dead}-file`].sort());
});
