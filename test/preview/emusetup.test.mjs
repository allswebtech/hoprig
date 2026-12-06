// Set up the Android emulator on a press, and Remove it (src/preview/emusetup.mjs), against a made-up SDK
// (fakeandroid.mjs): nothing is installed before his yes; the licences are answered Yes only for the texts shown; the
// commands run in order with exactly the missing parts; Hoprig's own phone is made; Remove takes exactly what Hoprig put
// there, never a phone or a part that was there before.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { alive, endLeft, fakeSdk } from './fakeandroid.mjs';
import { DEVICE, imageFor, licenceBlocks, makeEmuSetup, progressOf, recordFile, seenOf, stepWhy } from '../../src/preview/emusetup.mjs';

const box = sandbox('preview-emusetup');
test.after(() => endLeft(box));
// The made-up SDK's programs are Node scripts started by their own first line, and the emulator is not opened on
// Windows in this version.
const SKIP = process.platform === 'win32' && 'not on Windows in this version';
const LICENCES = 'License android-sdk-license:\nTerms and Conditions\nThis is the Android SDK licence.\n===\nLicense android-sdk-preview-license:\nPreview terms.';
const wait = async (fn, ms = 8000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};
// Every set-up of a test is stopped as Hoprig stops it after that test, also when it failed: a tool that hangs
// (install-hang, avd-hang) never outlives its test.
const made = [];
test.afterEach(async () => {
  for (const s of made.splice(0)) await s.close();
});
let n = 0;
const make = (parts, o = {}) => {
  fs.rmSync(recordFile(), { force: true });
  const a = fakeSdk(path.join(box.root, `s-${(n += 1)}`), { parts });
  const stopped = [];
  const s = makeEmuSetup({ sdk: () => a.sdk, env: () => a.env, arch: 'x64', home: box.home, stopEmulator: async () => stopped.push(true), ...o });
  made.push(s);
  return { a, s, stopped };
};
const IMAGE = imageFor('x64');
const readRecordNow = () => JSON.parse(fs.readFileSync(recordFile(), 'utf8'));
const tools = (a) => path.join(a.sdk, 'cmdline-tools', 'latest', 'bin');

test('the words: licence blocks, the progress line, a failed step', { skip: SKIP }, () => {
  const out = '2 of 2 SDK package licenses not accepted.\nReview licenses that have not been accepted (y/N)? \n1/2: License android-sdk-license:\n---------------------------------------\nTerms\n---------------------------------------\nAccept? (y/N): ';
  assert.deepEqual(licenceBlocks(out), [{ name: 'android-sdk-license', text: 'Terms' }]);
  assert.equal(progressOf('[=====       ] 20% Downloading emulator...\r[=========    ] 45% Downloading emulator...'), '45% Downloading emulator...');
  assert.equal(stepWhy('licences', 'ERROR: JAVA_HOME is not set and no java command could be found'), 'sdkmanager needs Java, and none was found. Android Studio brings its own; PC setup shows where Java is.');
  assert.equal(stepWhy('install', 'Warning: Failed to download package'), 'The download failed: check the internet connection, then press Set up again.');
  assert.equal(stepWhy('phone', 'Error: Package path is not valid.'), 'The phone could not be made: Error: Package path is not valid.');
});

test('nothing before his yes: Set up shows the parts, the commands and the licences, and installs nothing', { skip: SKIP }, async () => {
  const { a, s } = make(['tools']);
  a.set('licences', LICENCES);
  assert.equal(s.view().state, 'none');
  const v = await s.prepare();
  assert.equal(v.state, 'asking');
  assert.deepEqual(v.parts, ['emulator', 'platform-tools', IMAGE]);
  assert.equal(v.phone, 'hoprig-phone');
  assert.equal(v.size, 'about 2 GB to download, 7 GB on disk, about 10 min');
  assert.deepEqual(v.licences.map((l) => l.name), ['android-sdk-license', 'android-sdk-preview-license']);
  assert.match(v.licences[0].text, /This is the Android SDK licence\./);
  assert.equal(v.commands.length, 3);
  assert.match(v.commands[0], /sdkmanager --sdk_root=\S+ --licenses {3}\(Yes only to the licences shown here\)$/);
  assert.match(v.commands[1], /sdkmanager --sdk_root=\S+ --install emulator platform-tools 'system-images;android-37;google_apis;x86_64'$/);
  assert.match(v.commands[2], new RegExp(`avdmanager create avd -n hoprig-phone -k 'system-images;android-37;google_apis;x86_64' -d ${DEVICE}$`));
  // read only: every licence answered No, nothing installed, no licence file written
  assert.deepEqual(JSON.parse(a.read('answers')), ['n', 'n']);
  assert.deepEqual(a.calls().map((c) => c.args.filter((w) => !w.startsWith('--sdk_root='))), [['--licenses']]);
  assert.equal(fs.existsSync(path.join(a.sdk, 'emulator')), false);
  assert.equal(fs.existsSync(path.join(a.sdk, 'licenses')), false);
  await assert.rejects(s.run('wrong'), (e) => e.status === 409 && /changed/.test(e.message));
  assert.equal(a.calls().length, 1, 'a wrong yes runs nothing');
});

test('Set up without his first look is refused; without the SDK tools it says PC setup first', { skip: SKIP }, async () => {
  const { s } = make(['tools']);
  await assert.rejects(s.run('x'), (e) => e.status === 409 && /licences are shown/.test(e.message));
  const none = make([]);
  await assert.rejects(none.s.prepare(), (e) => e.status === 409 && /PC setup/.test(e.message));
});

test('his yes: the licences shown answered Yes, then the install of exactly the missing parts, then the phone, in order', { skip: SKIP }, async () => {
  const { a, s } = make(['tools', 'platform-tools']);
  a.set('licences', LICENCES);
  const v = await s.prepare();
  assert.deepEqual(v.parts, ['emulator', IMAGE], 'what is there is not installed again');
  const r = await s.run(v.seen);
  assert.equal(r.state, 'running');
  assert.ok(await wait(() => s.view().state === 'done'), JSON.stringify(s.view()));
  const calls = a.calls().map((c) => [c.prog, ...c.args.filter((w) => !w.startsWith('--sdk_root='))]);
  assert.deepEqual(calls, [
    ['sdkmanager', '--licenses'],
    ['sdkmanager', '--licenses'],
    ['sdkmanager', '--install', 'emulator', IMAGE],
    ['avdmanager', 'create', 'avd', '-n', 'hoprig-phone', '-k', IMAGE, '-d', DEVICE],
  ]);
  assert.deepEqual(JSON.parse(a.read('answers')), ['y', 'y']);
  assert.equal(a.read('avd-stdin'), 'no\n', 'the custom hardware question answered no');
  assert.ok(fs.existsSync(path.join(a.avd, 'hoprig-phone.ini')));
  assert.deepEqual(s.view().own, { parts: ['emulator', IMAGE], avd: 'hoprig-phone' });
  assert.equal(s.view().line, 'The Android emulator is set up on this computer.');
  assert.ok(a.calls().every((c) => c.args.every((w) => typeof w === 'string')));
});

test('a licence that changed after it was shown is answered No, and nothing is installed', { skip: SKIP }, async () => {
  const { a, s } = make(['tools']);
  a.set('licences', LICENCES);
  const v = await s.prepare();
  a.set('licences', `${LICENCES}\nA new sentence.`);
  await s.run(v.seen);
  assert.ok(await wait(() => s.view().state === 'failed'));
  assert.match(s.view().why, /^A licence changed since it was shown \(android-sdk-preview-license\): press Set up again to read it\.$/);
  assert.deepEqual(JSON.parse(a.read('answers')), ['y', 'n']);
  assert.equal(a.calls().filter((c) => c.args.includes('--install')).length, 0);
});

test('a tool that closed its input before the answer ends its step, never the dashboard', { skip: SKIP }, async () => {
  // Hoprig answers a (y/N) question on the tool's input. A tool that ended (or was stopped) between its question and
  // the answer has closed it: the write's error had no listener, and it ended the process the dashboard runs in.
  const closes = [
    "require('fs').closeSync(0);",
    "process.stdout.write('1 of 1 SDK package license not accepted.\\nReview licenses that have not been accepted (y/N)? ');",
    'setTimeout(() => process.exit(1), 300);',
  ].join(' ');
  const { s } = make(['tools'], { spawn: (cmd, args, opts) => spawn(process.execPath, ['-e', closes], opts) });
  const v = await s.prepare();
  assert.equal(v.state, 'failed');
  assert.match(v.why, /^The set-up stopped: /);
});

test('a phone that is there already is used as it is: no phone made, nothing to accept when nothing is missing', { skip: SKIP }, async () => {
  const { a, s } = make(['tools', 'emulator', 'platform-tools', 'image']);
  fs.writeFileSync(path.join(a.avd, 'Medium_Phone.ini'), 'path=x\n');
  const v = await s.prepare();
  assert.equal(v.state, 'done');
  assert.equal(a.calls().length, 0);
  // Remove takes nothing: Hoprig put nothing there
  const r = await s.remove();
  assert.equal(r.state, 'none');
  assert.equal(a.calls().length, 0);
  assert.ok(fs.existsSync(path.join(a.avd, 'Medium_Phone.ini')));
  assert.ok(fs.existsSync(path.join(a.sdk, 'emulator', 'emulator')));
});

test('Remove takes exactly what Hoprig put there: its phone, then its parts; the emulator stops first', { skip: SKIP }, async () => {
  const { a, s, stopped } = make(['tools', 'platform-tools']);
  fs.writeFileSync(path.join(a.avd, 'Mine.ini'), 'path=x\n'); // his own phone: a phone is there, none is made
  a.set('licences', LICENCES);
  const v = await s.prepare();
  assert.equal(v.phone, null);
  await s.run(v.seen);
  assert.ok(await wait(() => s.view().state === 'done'));
  assert.deepEqual(s.view().own, { parts: ['emulator', IMAGE], avd: null });
  const before = a.calls().length;
  const r = await s.remove();
  assert.equal(r.state, 'none');
  assert.deepEqual(stopped, [true]);
  const after = a.calls().slice(before).map((c) => [c.prog, ...c.args.filter((w) => !w.startsWith('--sdk_root='))]);
  assert.deepEqual(after, [['sdkmanager', '--uninstall', 'emulator', IMAGE]]);
  assert.ok(fs.existsSync(path.join(a.sdk, 'platform-tools', 'adb')), 'the platform tools were there before: kept');
  assert.ok(fs.existsSync(path.join(a.avd, 'Mine.ini')), 'his phone kept');
  assert.equal(fs.existsSync(recordFile()), false);
});

test('Remove of a full set-up deletes Hoprig\'s phone by its name, then the parts', { skip: SKIP }, async () => {
  const { a, s } = make(['tools']);
  a.set('licences', LICENCES);
  await s.run((await s.prepare()).seen);
  assert.ok(await wait(() => s.view().state === 'done'));
  const before = a.calls().length;
  await s.remove();
  const after = a.calls().slice(before).map((c) => [c.prog, ...c.args.filter((w) => !w.startsWith('--sdk_root='))]);
  assert.deepEqual(after, [['avdmanager', 'delete', 'avd', '-n', 'hoprig-phone'], ['sdkmanager', '--uninstall', 'emulator', 'platform-tools', IMAGE]]);
  assert.equal(fs.existsSync(path.join(a.avd, 'hoprig-phone.ini')), false);
  assert.ok(fs.existsSync(path.join(tools(a), 'sdkmanager')), 'the SDK tools stay (their own kit)');
});

test('the commands are shown with the home as ~ and are the same words that run', { skip: SKIP }, async () => {
  const a = fakeSdk(path.join(box.home, 'Android'), { parts: ['tools'] });
  fs.rmSync(recordFile(), { force: true });
  const s = makeEmuSetup({ sdk: () => a.sdk, env: () => a.env, arch: 'arm64', home: box.home });
  made.push(s);
  a.set('licences', '');
  const v = await s.prepare();
  assert.deepEqual(v.licences, []);
  assert.equal(v.seen, seenOf([]));
  assert.ok(v.commands.every((c) => c.startsWith('~/Android/sdk/cmdline-tools/latest/bin/')), v.commands.join('\n'));
  assert.match(v.commands[1], /arm64-v8a/);
});

test('Stop of the set-up during the download: what it had put there is recorded first, and Remove takes it', { skip: SKIP }, async () => {
  const { a, s } = make(['tools']);
  a.set('licences', LICENCES);
  a.set('install-hang');
  await s.run((await s.prepare()).seen);
  assert.ok(await wait(() => a.has('sdkmanager.pid')));
  const v = await s.cancel();
  assert.match(v.why, /What it had installed stays, and Remove takes it away\./);
  assert.ok(await wait(() => s.view().own.parts.length === 3), JSON.stringify(s.view()));
  assert.deepEqual(s.view().own, { parts: ['emulator', 'platform-tools', IMAGE], avd: null });
  assert.equal(s.view().state, 'failed');
  const r = await s.remove();
  assert.equal(r.state, 'none');
  assert.equal(fs.existsSync(path.join(a.sdk, 'emulator')), false, 'Remove took what the stopped set-up had put there');
});

test('the phone alone: no size said, one command; a phone made while Stop is pressed is recorded', { skip: SKIP }, async () => {
  const { a, s } = make(['tools', 'emulator', 'platform-tools', 'image']);
  const v = await s.prepare();
  assert.equal(v.state, 'asking');
  assert.deepEqual(v.parts, []);
  assert.equal(v.size, null, 'nothing is downloaded: no size words');
  assert.equal(v.commands.length, 1);
  assert.match(v.commands[0], /avdmanager create avd -n hoprig-phone/);
  a.set('avd-hang');
  await s.run(v.seen);
  assert.ok(await wait(() => a.has('avdmanager.pid')));
  await s.cancel();
  assert.ok(await wait(() => s.view().own.avd === 'hoprig-phone'), JSON.stringify(s.view()));
});

test('Hoprig stop ends a set-up that runs and records what it put there', { skip: SKIP }, async () => {
  const { a, s } = make(['tools']);
  a.set('licences', LICENCES);
  a.set('install-hang');
  await s.run((await s.prepare()).seen);
  assert.ok(await wait(() => a.has('sdkmanager.pid')));
  const pid = Number(a.read('sdkmanager.pid'));
  assert.ok(alive(pid));
  await s.close();
  assert.equal(alive(pid), false, 'sdkmanager ended with Hoprig');
  assert.deepEqual(readRecordNow(), { parts: ['emulator', 'platform-tools', IMAGE], avd: null });
});

test('the preview feature closes the set-up before the emulator', async () => {
  const { previewFeature } = await import('../../src/preview/feature.mjs');
  const order = [];
  const f = previewFeature({}, {
    runner: { close: () => order.push('runner') },
    apk: { close: () => order.push('apk') },
    emu: { app: { close: () => order.push('app') }, setup: { close: async () => order.push('setup') }, emulator: { close: async () => order.push('emulator') } },
  });
  await f.close();
  assert.deepEqual(order, ['runner', 'apk', 'app', 'setup', 'emulator']);
});
