// Java in Android Studio at the workspace's own place (development/android/android-studio), the place PC setup puts or
// links Android Studio to: found with no JAVA_HOME and no java on PATH, through the workspace itself or through an SDK
// at the workspace's SDK place. The system is an object; nothing is run.
import assert from 'node:assert/strict';
import test from 'node:test';
import { findJava, javaPlaces } from '../../src/pcsetup/java.mjs';

const JAVA = (v) => ({ ok: true, code: 0, stdout: '', stderr: `openjdk version "${v}" 2026-07-15\n` });

/** A made-up Linux computer: `files` that exist, `runs` (a java binary → its version). */
function sys({ ws = null, env = {}, files = [], runs = {}, platform = 'linux' } = {}) {
  return {
    platform, home: '/home/dev', ws, env: { PATH: '/usr/bin', ...env }, // seal: facts handed to the finder; has/run are stubbed, no program is started
    has: () => false, which: () => null, list: () => [], realpath: () => null,
    exists: (f) => files.includes(f),
    run: async (argv) => (runs[argv[0]] ? JAVA(runs[argv[0]]) : { ok: false, code: 127, stdout: '', stderr: 'not found' }),
  };
}

const WS = '/home/dev/Workspace';
const JBR = `${WS}/development/android/android-studio/jbr`;

test('Java: the workspace place of Android Studio is looked at, through the workspace (the only Java there)', async () => {
  const j = await findJava(sys({ ws: WS, files: [`${JBR}/bin/java`], runs: { [`${JBR}/bin/java`]: '21.0.8' } }));
  assert.equal(j.state, 'ok');
  assert.equal(j.home, JBR, 'the home a build Hoprig starts gets as JAVA_HOME');
  assert.equal(j.text, 'Java 21.0.8, found in Android Studio (~/Workspace/development/android/android-studio/jbr)');
});

test('Java: an SDK at the workspace place development/sdk/android-sdk names its workspace, whose Android Studio is looked at', async () => {
  const j = await findJava(sys({ env: { ANDROID_HOME: `${WS}/development/sdk/android-sdk` }, files: [`${JBR}/bin/java`], runs: { [`${JBR}/bin/java`]: '21.0.8' } }));
  assert.equal([j.state, j.home].join(' '), `ok ${JBR}`);
  // ANDROID_SDK_ROOT and a trailing slash alike.
  const k = await findJava(sys({ env: { ANDROID_SDK_ROOT: `${WS}/development/sdk/android-sdk/` }, files: [`${JBR}/bin/java`], runs: { [`${JBR}/bin/java`]: '21.0.8' } }));
  assert.equal(k.home, JBR);
});

test('Java: the workspace place comes before the other Android Studio places and is listed once', () => {
  const homes = javaPlaces(sys({ ws: WS, env: { ANDROID_HOME: `${WS}/development/sdk/android-sdk` } })).map((p) => p.home);
  assert.equal(homes[0], null, 'PATH first, as before');
  assert.equal(homes[1], JBR);
  assert.equal(homes.filter((h) => h === JBR).length, 1);
  assert.ok(homes.indexOf(JBR) < homes.indexOf('/home/dev/android-studio/jbr'));
  // Another SDK place keeps the old guess beside it.
  assert.ok(javaPlaces(sys({ env: { ANDROID_HOME: '/data/tools/Sdk' } })).some((p) => p.home === '/data/tools/android-studio/jbr'));
});

test('Java: no workspace place is made up when there is no workspace and no SDK in one; macOS keeps its app places', async () => {
  assert.ok(!javaPlaces(sys({ env: { ANDROID_HOME: '/home/dev/Android/Sdk' } })).some((p) => p.home && p.home.includes('development/android')));
  assert.equal((await findJava(sys({}))).state, 'missing');
  assert.ok(!javaPlaces(sys({ ws: WS, platform: 'darwin' })).some((p) => p.home && p.home.includes('development/android')));
});
