// The pin of the browser kit (src/pcsetup/headless-shell.json, made by tools/headless-shell-pin.mjs at each release):
// the shipped file passes the tool's own --check, and the check refuses what the kit must never download by.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const { PIN_FILE, SHELL_PLATFORMS, checkPin, loadPin, shellBin, shellPlatform, shellUrl } = await import('../../src/pcsetup/shellpin.mjs');
const { chooseStable, googMd5 } = await import('../../tools/headless-shell-pin.mjs');

const TOOL = fileURLToPath(new URL('../../tools/headless-shell-pin.mjs', import.meta.url));
const shipped = () => JSON.parse(fs.readFileSync(PIN_FILE, 'utf8'));

test('the shipped pin passes the tool\'s --check: six platforms, Google\'s own https addresses, 64 hex digits each', () => {
  const out = execFileSync(process.execPath, [TOOL, '--check'], { encoding: 'utf8' });
  assert.match(out, /six platforms, Google's own addresses, a sha256 each/);
  const pin = shipped();
  assert.deepEqual(Object.keys(pin.platforms).sort(), [...SHELL_PLATFORMS].sort());
  for (const [p, e] of Object.entries(pin.platforms)) {
    assert.match(e.sha256, /^[0-9a-f]{64}$/, p);
    assert.equal(new URL(e.url).origin, 'https://storage.googleapis.com', p);
    assert.equal(e.url, shellUrl(pin.version, p));
    assert.equal(e.bin, shellBin(p));
  }
  assert.deepEqual(loadPin(), pin);
});

test('the check refuses a pin the kit must not download by', () => {
  const bad = (edit) => {
    const pin = structuredClone(shipped());
    edit(pin);
    return checkPin(pin);
  };
  assert.deepEqual(checkPin(shipped()), []);
  assert.ok(bad((p) => delete p.platforms.win32).some((e) => /exactly/.test(e)), 'five platforms');
  assert.ok(bad((p) => (p.platforms.extra = p.platforms.win64)).some((e) => /exactly/.test(e)), 'seven platforms');
  assert.ok(bad((p) => (p.platforms.linux64.sha256 = 'A'.repeat(64))).some((e) => /linux64: its sha256/.test(e)), 'upper-case hex');
  assert.ok(bad((p) => (p.platforms.linux64.sha256 = 'a'.repeat(63))).some((e) => /linux64: its sha256/.test(e)), '63 digits');
  assert.ok(bad((p) => (p.platforms.linux64.url = p.platforms.linux64.url.replace('https:', 'http:'))).some((e) => /linux64: its address/.test(e)), 'http');
  assert.ok(bad((p) => (p.platforms.linux64.url = p.platforms.linux64.url.replace('storage.googleapis.com', 'storage.example.com'))).some((e) => /linux64: its address/.test(e)), 'another host');
  assert.ok(bad((p) => (p.platforms.linux64.url = p.platforms.linux64.url.replace('storage.googleapis.com', 'storage.googleapis.com:8443'))).some((e) => /linux64: its address/.test(e)), 'another port');
  assert.ok(bad((p) => (p.platforms.linux64.url = p.platforms['mac-x64'].url)).some((e) => /linux64: its address/.test(e)), 'another platform\'s zip');
  assert.ok(bad((p) => (p.version = '1.2.3')).some((e) => /version/.test(e)), 'three numbers');
  assert.ok(bad((p) => (p.platforms.linux64.bin = '../chrome-headless-shell')).some((e) => /linux64: the program/.test(e)), 'the program outside its folder');
  assert.ok(bad((p) => (p.platforms.linux64.size = 4e8 + 1)).some((e) => /linux64: its size/.test(e)), 'over the ceiling');
  assert.deepEqual(checkPin(null), ['the pin is not an object']);
});

test('Google\'s list: Stable\'s six zips at Google\'s own addresses, anything else refused; the md5 of Google\'s storage header', () => {
  const version = '159.0.8154.59';
  const list = (edit = () => {}) => {
    const l = { channels: { Stable: { version, downloads: { 'chrome-headless-shell': SHELL_PLATFORMS.map((p) => ({ platform: p, url: shellUrl(version, p) })) } } } };
    edit(l);
    return JSON.stringify(l);
  };
  assert.equal(chooseStable(list()).version, version);
  assert.equal(chooseStable(list()).urls.linux64, shellUrl(version, 'linux64'));
  assert.throws(() => chooseStable(list((l) => (l.channels.Stable.downloads['chrome-headless-shell'][1].url = 'https://evil.example/x.zip'))), /not https:\/\/storage\.googleapis\.com/);
  assert.throws(() => chooseStable(list((l) => l.channels.Stable.downloads['chrome-headless-shell'].pop())), /no headless shell for win64/);
  assert.throws(() => chooseStable(list((l) => (l.channels.Stable.version = 'latest'))), /no Stable version/);
  assert.throws(() => chooseStable('{'), /not valid JSON/);
  // Node joins the two x-goog-hash headers Google's storage sends with ", ".
  assert.equal(googMd5({ 'x-goog-hash': 'crc32c=9D5bdQ==, md5=iCCQTYN1SLoP4Z/nYaAlpA==' }), '8820904d837548ba0fe19fe761a025a4');
  assert.equal(googMd5({ 'x-goog-hash': 'crc32c=9D5bdQ==' }), null);
});

test('Chrome for Testing\'s platform for each computer, none where it builds no shell', () => {
  assert.equal(shellPlatform('linux', 'x64'), 'linux64');
  assert.equal(shellPlatform('linux', 'arm64'), 'linux-arm64');
  assert.equal(shellPlatform('darwin', 'arm64'), 'mac-arm64');
  assert.equal(shellPlatform('darwin', 'x64'), 'mac-x64');
  assert.equal(shellPlatform('win32', 'x64'), 'win64');
  assert.equal(shellPlatform('win32', 'ia32'), 'win32');
  assert.equal(shellPlatform('win32', 'arm64'), null);
  assert.equal(shellPlatform('linux', 'arm'), null);
  assert.equal(shellPlatform('freebsd', 'x64'), null);
});
