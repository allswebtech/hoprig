// What Hoprig reads before it offers a mobile app's devices (src/preview/deviceprobe.mjs): the project from its own
// files, the computer from made-up system numbers and a home of the test's own. Nothing is started.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { freeMemGB, lockedDirect, pluginsWithoutWeb, probeDevices, readComputer, readProject, realIo, virtualisation, yamlKeys } from '../../src/preview/deviceprobe.mjs';
import { chooseDevices } from '../../src/preview/devices.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'devprobe-'));
const put = (root, rel, text = '') => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const LOCK = `packages:
  camera:
    dependency: "direct main"
    description:
      name: camera
      url: "https://pub.dev"
    source: hosted
    version: "0.11.0"
  shared_preferences:
    dependency: "direct main"
    description:
      name: shared_preferences
    source: hosted
    version: "2.3.2"
  flutter_blue_plus:
    dependency: "direct main"
    source: hosted
    version: "1.32.0"
  plain_dart:
    dependency: "direct main"
    source: hosted
    version: "1.0.0"
  camera_android:
    dependency: transitive
    source: hosted
    version: "0.10.9"
sdks:
  dart: ">=3.4.0 <4.0.0"
`;
const plugin = (platforms) => `name: x\nflutter:\n  plugin:\n    platforms:\n${platforms.map((p) => `      ${p}:\n        pluginClass: X\n`).join('')}`;

// A Flutter app with android/, ios/ and web/, and a pub cache in the test's home.
function flutterApp() {
  const home = tmp();
  const dir = tmp();
  put(dir, 'pubspec.yaml', 'name: shop\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n');
  for (const d of ['android', 'ios', 'web']) fs.mkdirSync(path.join(dir, d));
  put(dir, 'pubspec.lock', LOCK);
  const hosted = path.join(home, '.pub-cache', 'hosted', 'pub.dev');
  put(hosted, 'camera-0.11.0/pubspec.yaml', `name: camera\nflutter:\n  plugin:\n    platforms:\n      android:\n        default_package: camera_android\n      ios:\n        default_package: camera_avfoundation\n      web:\n        default_package: camera_web\n`);
  put(hosted, 'shared_preferences-2.3.2/pubspec.yaml', plugin(['android', 'ios', 'web', 'linux']));
  put(hosted, 'flutter_blue_plus-1.32.0/pubspec.yaml', plugin(['android', 'ios', 'macos']));
  put(hosted, 'plain_dart-1.0.0/pubspec.yaml', 'name: plain_dart\nenvironment:\n  sdk: ">=3.0.0"\n');
  return { home, dir };
}

// System numbers made up; files read for real from the test's own folders.
function io(home, o = {}) {
  const real = realIo();
  return {
    ...real,
    platform: 'linux',
    arch: 'x64',
    env: {},
    home,
    read: (f) => (f === '/proc/meminfo' ? o.meminfo ?? 'MemTotal:       16000000 kB\nMemAvailable:   11534336 kB\n' : real.read(f)),
    exists: (f) => (f === '/dev/kvm' ? o.kvm !== undefined : real.exists(f)),
    canRW: (f) => (f === '/dev/kvm' ? o.kvm === 'rw' : real.canRW(f)),
    cpus: () => o.cpus ?? 4,
    load: () => o.load ?? 0.5,
    freeMem: () => 3 * 1024 ** 3,
    diskFree: () => (o.diskGB ?? 27) * 1024 ** 3,
    run: o.run,
    ...o.over,
  };
}
// The facts devplaces.mjs reads, for a home of the test's own (no workspace, nothing on PATH).
const sysOf = (home) => ({ ws: null, home, env: {}, platform: 'linux', arch: 'x64', exists: (f) => fs.existsSync(f), has: () => false, which: () => null, realpath: (p) => p, list: (d) => { try { return fs.readdirSync(d); } catch { return []; } } });

test('a pubspec\'s nested keys and a lock\'s direct packages are read plainly', () => {
  assert.deepEqual(yamlKeys(plugin(['android', 'ios']), ['flutter', 'plugin', 'platforms']), ['android', 'ios']);
  assert.deepEqual(yamlKeys('name: x\n# flutter:\nflutter:\n  assets:\n    - a.png\n', ['flutter', 'plugin', 'platforms']), []);
  assert.deepEqual(lockedDirect(LOCK).map((p) => p.name), ['camera', 'shared_preferences', 'flutter_blue_plus', 'plain_dart']);
  assert.deepEqual(lockedDirect(LOCK)[0], { name: 'camera', version: '0.11.0', source: 'hosted' });
});

test('a Flutter app: its platforms from its folders, the plugins with no web side from the lock and the pub cache', () => {
  const { home, dir } = flutterApp();
  const p = readProject(dir, io(home));
  assert.deepEqual(p, { kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: ['flutter_blue_plus'], lookIgnored: false });
  fs.rmSync(path.join(dir, 'web'), { recursive: true });
  assert.equal(readProject(dir, io(home)).platforms.web, false);
  // PUB_CACHE moves the cache; a package missing from it is not named.
  const other = tmp();
  assert.deepEqual(pluginsWithoutWeb(dir, io(home, { over: { env: { PUB_CACHE: other } } })), []);
});

test('Expo, a bare React Native app, native Android and native iPhone are mobile; a website is not', () => {
  const home = tmp();
  const expo = tmp();
  put(expo, 'package.json', JSON.stringify({ dependencies: { expo: '52', 'react-native': '0.76', 'react-native-web': '0.19' } }));
  assert.deepEqual(readProject(expo, io(home)), { kind: 'expo', platforms: { android: true, ios: true, web: true }, noWeb: [] });
  put(expo, 'app.json', JSON.stringify({ expo: { platforms: ['android', 'ios'] } }));
  assert.equal(readProject(expo, io(home)).platforms.web, false, 'app.json names the platforms');
  const rn = tmp();
  put(rn, 'package.json', JSON.stringify({ dependencies: { 'react-native': '0.76' } }));
  fs.mkdirSync(path.join(rn, 'android'));
  assert.deepEqual(readProject(rn, io(home)).platforms, { android: true, ios: false, web: false });
  const kt = tmp();
  put(kt, 'settings.gradle.kts', 'include(":app")\n');
  put(kt, 'app/build.gradle.kts', 'plugins { id("com.android.application") }\n');
  assert.equal(readProject(kt, io(home)).kind, 'android');
  const sw = tmp();
  fs.mkdirSync(path.join(sw, 'Shop.xcodeproj'));
  assert.equal(readProject(sw, io(home)).kind, 'ios');
  const site = tmp();
  put(site, 'package.json', JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '15' } }));
  assert.equal(readProject(site, io(home)), null);
  assert.equal(readProject(tmp(), io(home)), null);
});

test('the computer: virtualisation only when /dev/kvm is there and this user may use it; memory as the system counts it', async () => {
  const home = tmp();
  assert.equal(await virtualisation(io(home)), false, 'no /dev/kvm');
  assert.equal(await virtualisation(io(home, { kvm: 'r' })), false, 'there, not for this user');
  assert.equal(await virtualisation(io(home, { kvm: 'rw' })), true);
  assert.equal(await virtualisation(io(home, { over: { platform: 'darwin', arch: 'arm64' } })), true, 'Apple silicon');
  assert.equal(await virtualisation(io(home, { over: { platform: 'darwin', arch: 'x64' }, run: async () => ({ ok: true, stdout: '1\n' }) })), true, 'Intel Mac: Hypervisor.framework');
  assert.equal(await virtualisation(io(home, { over: { platform: 'win32' } })), null, 'Windows: cannot tell yet');
  assert.equal(await freeMemGB(io(home)), 11);
  assert.equal(await freeMemGB(io(home, { meminfo: '' })), 3, 'no MemAvailable: what Node counts');
  const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               65536.\nPages active:  1.\nPages inactive:                           131072.\n';
  assert.equal(await freeMemGB(io(home, { over: { platform: 'darwin' }, run: async () => ({ ok: true, stdout: vm }) })), 3);
});

test('what is installed: Flutter, the Android SDK with its emulator and a system image for this processor, a first Gradle build', async () => {
  const home = tmp();
  let c = await readComputer(io(home), { sys: sysOf(home) });
  assert.deepEqual(c.have, { flutter: false, node: true, sdk: false, emulator: false, image: false, adb: false, sdkmanager: false, avd: null, gradle: false, xcode: false, iosRuntime: false });
  put(home, 'flutter/bin/flutter', '');
  put(home, 'Android/Sdk/platform-tools/adb', '');
  c = await readComputer(io(home), { sys: sysOf(home) });
  assert.equal(c.have.flutter, true);
  assert.equal(c.have.sdk, true);
  assert.equal(c.have.emulator, false);
  put(home, 'Android/Sdk/emulator/emulator', '');
  fs.mkdirSync(path.join(home, 'Android/Sdk/system-images/android-37/google_apis/arm64-v8a'), { recursive: true });
  c = await readComputer(io(home), { sys: sysOf(home) });
  assert.equal(c.have.emulator, true);
  assert.equal(c.have.image, false, 'an image for another processor does not count');
  fs.mkdirSync(path.join(home, 'Android/Sdk/system-images/android-37/google_apis/x86_64'), { recursive: true });
  fs.mkdirSync(path.join(home, '.gradle/caches'), { recursive: true });
  c = await readComputer(io(home, { kvm: 'rw', cpus: 4, load: 4.56 }), { sys: sysOf(home), hub: true });
  assert.equal(c.have.image, true);
  assert.equal(c.have.gradle, true);
  assert.equal(c.have.adb, true);
  assert.equal(c.have.sdkmanager, false);
  assert.equal(c.have.avd, null);
  assert.deepEqual(c.computer, { os: 'linux', arch: 'x64', virt: true, kvm: 'ok', memFreeGB: 11, cpus: 4, load: 4.56, diskFreeGB: 27, hub: true });
  // the phones made here: one of his own is used as it is; Hoprig's own comes first when both are there
  put(home, '.android/avd/Medium_Phone.ini', 'path=x\n');
  put(home, 'Android/Sdk/cmdline-tools/latest/bin/sdkmanager', '');
  c = await readComputer(io(home), { sys: sysOf(home) });
  assert.deepEqual([c.have.avd, c.have.sdkmanager, c.computer.kvm], ['Medium_Phone', true, 'none']);
  put(home, '.android/avd/hoprig-phone.ini', 'path=y\n');
  assert.equal((await readComputer(io(home, { kvm: 'r' }), { sys: sysOf(home) })).have.avd, 'hoprig-phone');
  assert.equal((await readComputer(io(home, { kvm: 'r' }), { sys: sysOf(home) })).computer.kvm, 'noaccess');
});

test('on a Mac, Xcode and its iOS runtimes are asked of Xcode\'s own tools, as arrays', async () => {
  const home = tmp();
  const asked = [];
  const run = async (argv) => {
    asked.push(argv);
    if (argv[0] === 'xcodebuild') return { ok: true, stdout: 'Xcode 17.1\n' };
    if (argv[0] === 'xcrun') return { ok: true, stdout: '== Runtimes ==\niOS 19.1 (19.1 - 23B80) - com.apple.CoreSimulator.SimRuntime.iOS-19-1\n' };
    return { ok: true, stdout: '' };
  };
  const c = await readComputer(io(home, { over: { platform: 'darwin', arch: 'arm64' }, run }), { sys: { ...sysOf(home), platform: 'darwin' } });
  assert.equal(c.have.xcode, true);
  assert.equal(c.have.iosRuntime, true);
  assert.deepEqual(asked.filter((a) => a[0] !== 'vm_stat'), [['xcodebuild', '-version'], ['xcrun', 'simctl', 'list', 'runtimes']]);
  const none = await readComputer(io(home, { over: { platform: 'darwin', arch: 'arm64' }, run: async () => ({ ok: false, stdout: '' }) }), { sys: { ...sysOf(home), platform: 'darwin' } });
  assert.equal(none.have.xcode, false);
});

test('the whole probe of a server like the design\'s table: no virtualisation, the SDK without an emulator → the web look', async () => {
  const { home, dir } = flutterApp();
  put(home, 'flutter/bin/flutter', '');
  put(home, 'Android/Sdk/platform-tools/adb', '');
  const f = await probeDevices(dir, { io: io(home, { cpus: 16, meminfo: 'MemAvailable:   27262976 kB\n' }), sys: () => sysOf(home), hub: () => false });
  assert.equal(f.project.kind, 'flutter');
  assert.deepEqual(f.phones, []);
  assert.equal(chooseDevices({ ...f, opens: ['web', 'android', 'phone'] }).recommended, 'phone', 'a plugin with no web side: the APK first');
  const r = chooseDevices({ ...f, opens: ['web', 'android'] });
  assert.equal(r.recommended, 'web');
  assert.equal(r.away.find((x) => x.id === 'android').line, 'This computer cannot run it (no hardware virtualisation).');
  assert.match(r.rows.find((x) => x.id === 'web').line, /flutter_blue_plus does not work in the web look/);
  // A website reads only its own files: no computer facts asked.
  const site = tmp();
  put(site, 'index.html', '<p>hi</p>');
  let asked = false;
  assert.deepEqual(await probeDevices(site, { io: io(home), sys: () => { asked = true; return sysOf(home); } }), { project: null });
  assert.equal(asked, false);
});

test('E5: the probe says whether a Java is here for an Android app, through PC setup\'s own look; a website is not asked', async () => {
  const { home, dir } = flutterApp();
  const asked = [];
  const java = async (sys) => { asked.push(sys.home); return false; };
  const f = await probeDevices(dir, { io: io(home), sys: () => sysOf(home), java });
  assert.equal(f.have.java, false);
  assert.deepEqual(asked, [home], 'asked with the facts of PC setup');
  assert.equal((await probeDevices(dir, { io: io(home), sys: () => sysOf(home), java: async () => true })).have.java, true);
  const site = tmp();
  put(site, 'index.html', '<p>hi</p>');
  await probeDevices(site, { io: io(home), sys: () => sysOf(home), java });
  assert.equal(asked.length, 1, 'a website: no Java looked for');
});
