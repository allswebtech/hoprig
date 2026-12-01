// What is in front on the Android device (src/preview/devicefront.mjs), for the device's Check (E7): the device's own
// answers in the shapes Android prints them, read through the made-up adb, and the app's package from its files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { ACTIVITIES, HOME, WINDOW, endLeft, fakeSdk } from './fakeandroid.mjs';

const box = sandbox('preview-devicefront');
test.after(() => endLeft(box));
const { appPackage, parseFront, readFront, whatIsInFront } = await import('../../src/preview/devicefront.mjs');

const APP = 'Window{8c3a1e2 u0 com.example.counter/com.example.counter.MainActivity}';

test('E7 parseFront: the app, another app, the launcher, a not-responding dialog, a stopped dialog, the shade', () => {
  const app = parseFront({ window: WINDOW(APP), activities: ACTIVITIES('com.example.counter/.MainActivity'), home: HOME });
  assert.deepEqual(app, { focus: 'com.example.counter/com.example.counter.MainActivity', focusPkg: 'com.example.counter', anr: null, stopped: null, resumed: 'com.example.counter', home: 'com.google.android.apps.nexuslauncher' });
  assert.deepEqual(whatIsInFront(app, 'com.example.counter'), { kind: 'app', name: 'com.example.counter' });
  const search = parseFront({ window: WINDOW('Window{9d8e7f6 u0 com.google.android.googlequicksearchbox/com.google.android.apps.search.googleapp.SearchActivity}'), activities: ACTIVITIES('com.google.android.googlequicksearchbox/com.google.android.apps.search.googleapp.SearchActivity'), home: HOME });
  assert.deepEqual(whatIsInFront(search, 'com.example.counter'), { kind: 'other', name: 'com.google.android.googlequicksearchbox' });
  const launcher = parseFront({ window: WINDOW('Window{1f2e3d4 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}'), activities: ACTIVITIES('com.google.android.apps.nexuslauncher/.NexusLauncherActivity'), home: HOME });
  assert.deepEqual(whatIsInFront(launcher, 'com.example.counter'), { kind: 'home', name: 'com.google.android.apps.nexuslauncher' });
  assert.equal(whatIsInFront(launcher, null).kind, 'home', 'the home screen is never the app, also without a package');
  const anr = parseFront({ window: WINDOW('Window{4f1e2d3 u0 Application Not Responding: com.android.systemui}'), activities: ACTIVITIES('com.example.counter/.MainActivity'), home: HOME });
  assert.deepEqual(whatIsInFront(anr, 'com.example.counter'), { kind: 'anr', name: 'com.android.systemui' });
  const stopped = parseFront({ window: WINDOW('Window{6a5b4c3 u0 Application Error: com.example.counter}'), activities: ACTIVITIES('com.example.counter/.MainActivity') });
  assert.deepEqual(whatIsInFront(stopped, 'com.example.counter'), { kind: 'stopped', name: 'com.example.counter' });
  const shade = parseFront({ window: WINDOW('Window{0a1b2c3 u0 NotificationShade}'), activities: ACTIVITIES('com.example.counter/.MainActivity') });
  assert.equal(whatIsInFront(shade, 'com.example.counter').kind, 'shade');
});

test('E7 parseFront: no focus (a window changing) falls to the resumed app; the app own popup is the app; a suffix', () => {
  const none = parseFront({ window: WINDOW('null'), activities: ACTIVITIES('com.example.counter/.MainActivity') });
  assert.equal(none.focus, null);
  assert.deepEqual(whatIsInFront(none, 'com.example.counter'), { kind: 'app', name: 'com.example.counter' });
  const popup = parseFront({ window: WINDOW('Window{2c3d4e5 u0 PopupWindow:6f2b1c3}'), activities: ACTIVITIES('com.example.counter/.MainActivity') });
  assert.equal(whatIsInFront(popup, 'com.example.counter').kind, 'app');
  const older = parseFront({ window: '', activities: '    mResumedActivity: ActivityRecord{1a2b3c4 u0 com.example.counter.debug/com.example.counter.MainActivity t7}\n' });
  assert.equal(whatIsInFront(older, 'com.example.counter').kind, 'app');
  assert.equal(whatIsInFront(null, 'com.example.counter').kind, 'unknown');
  assert.equal(whatIsInFront(parseFront({}), 'com.example.counter').kind, 'unknown');
  assert.equal(whatIsInFront(parseFront({ window: WINDOW('Window{9d8e7f6 u0 com.other.app/.Main}') }), null).kind, 'unknown', 'no package: it cannot tell');
});

test('E7 appPackage: applicationId (Kotlin or Groovy), namespace, the manifest, none', () => {
  const mk = (name, files) => {
    const d = path.join(box.root, name);
    for (const [f, t] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      fs.writeFileSync(path.join(d, f), t);
    }
    return d;
  };
  assert.equal(appPackage(mk('kts', { 'android/app/build.gradle.kts': 'android {\n    namespace = "com.example.ns"\n    defaultConfig {\n        applicationId = "com.example.counter"\n    }\n}\n' })), 'com.example.counter');
  assert.equal(appPackage(mk('groovy', { 'android/app/build.gradle': "android {\n    defaultConfig {\n        applicationId 'com.example.groovy'\n    }\n}\n" })), 'com.example.groovy');
  assert.equal(appPackage(mk('ns', { 'android/app/build.gradle.kts': 'android {\n    namespace = "com.example.onlyns"\n}\n' })), 'com.example.onlyns');
  assert.equal(appPackage(mk('man', { 'android/app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n    package="com.example.old">\n</manifest>\n' })), 'com.example.old');
  assert.equal(appPackage(mk('none', { 'pubspec.yaml': 'name: none\n' })), null);
});

test('E7 readFront: the three questions reach the made-up adb as arrays; a device that does not answer gives null', { skip: process.platform === 'win32' && 'the made-up programs are Node scripts started by their first line' }, async () => {
  const a = fakeSdk(path.join(box.root, 'android'));
  fs.rmSync(path.join(a.ctl, 'window.txt')); // the made-up device's launcher answer, there at first
  assert.equal(await readFront('emulator-5554', { sdk: a.sdk, env: a.env }), null);
  a.set('window.txt', WINDOW('Window{4f1e2d3 u0 Application Not Responding: com.android.systemui}'));
  a.set('activities.txt', ACTIVITIES('com.example.counter/.MainActivity'));
  a.set('home.txt', HOME);
  const f = await readFront('emulator-5554', { sdk: a.sdk, env: a.env });
  assert.equal(f.anr, 'com.android.systemui');
  assert.equal(f.resumed, 'com.example.counter');
  assert.equal(f.home, 'com.google.android.apps.nexuslauncher');
  const asked = a.calls().filter((c) => c.prog === 'adb').map((c) => c.args.join(' '));
  assert.ok(asked.includes('-s emulator-5554 shell dumpsys window'));
  assert.ok(asked.includes('-s emulator-5554 shell dumpsys activity activities'));
  assert.ok(asked.includes('-s emulator-5554 shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME'));
  assert.equal(await readFront('', { sdk: a.sdk, env: a.env }), null);
  assert.equal(await readFront('emulator-5554', { sdk: null }), null);
});
