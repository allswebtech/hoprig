// Where a mobile app's preview opens (src/preview/devices.mjs, design B ADDENDUM 2 part 1): a test per Recommended rule
// and per kind of computer of the design's table of facts. The function is pure: facts in, rows out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ADD_WEB, KVM_GROUP, NOTHING_ASK, NO_JAVA_LINE, PHONE_ONLY_LINE, SETUP_LINE, SETUP_SDK_FIRST, chooseDevices, duration, liveLine, slowLine } from '../../src/preview/devices.mjs';

const ALL = ['android', 'iphone', 'web', 'phone'];
const flutter = (o = {}) => ({ kind: 'flutter', platforms: { android: true, ios: true, web: true }, noWeb: [], ...o });
// A Linux desktop with virtualisation, memory and processors to spare, everything set up, nothing measured.
const desk = (o = {}) => ({ os: 'linux', arch: 'x64', virt: true, memFreeGB: 20, cpus: 8, load: 1, diskFreeGB: 100, hub: false, ...o });
const haveAll = (o = {}) => ({ flutter: true, node: true, sdk: true, emulator: true, image: true, adb: true, sdkmanager: true, avd: 'hoprig-phone', gradle: true, xcode: false, iosRuntime: false, ...o });
const facts = (o = {}) => ({ project: flutter(o.project), computer: desk(o.computer), have: haveAll(o.have), phones: o.phones || [], measured: o.measured || {}, pick: o.pick || null, opens: o.opens || ALL });
const ids = (r) => r.rows.map((x) => x.id);
const row = (r, id) => r.rows.find((x) => x.id === id);
const away = (r, id) => (r.away.find((x) => x.id === id) || {}).line;

test('a website is not a mobile project: no rows at all, the sheet stays as it is', () => {
  assert.deepEqual(chooseDevices({ project: { kind: 'next' } }), { mobile: false });
  assert.deepEqual(chooseDevices({ project: { kind: null } }), { mobile: false });
  assert.deepEqual(chooseDevices(null), { mobile: false });
});

test('rule 1: his last pick comes first when it is still offered and passes the live test', () => {
  assert.equal(chooseDevices(facts({ pick: 'web' })).recommended, 'web');
  assert.equal(chooseDevices(facts({ pick: 'phone' })).recommended, 'phone');
  // A pick that fails the live test now is passed over.
  assert.equal(chooseDevices(facts({ pick: 'android', computer: { memFreeGB: 5 } })).recommended, 'web');
  // A pick that is no longer offered is passed over.
  assert.equal(chooseDevices(facts({ pick: 'web', project: { platforms: { android: true, ios: true, web: false } } })).recommended, 'android');
  assert.equal(chooseDevices(facts({ pick: 'nonsense' })).recommended, 'android');
});

test('rule 2: a phone of his connected to this computer is the one', () => {
  assert.equal(chooseDevices(facts({ phones: ['abc'] })).recommended, 'phone');
  assert.equal(chooseDevices(facts({ phones: ['abc'], have: { sdk: false, emulator: false, image: false } })).recommended, 'web', 'no APK can be built here: not the phone');
  assert.equal(chooseDevices(facts({ phones: ['abc'], opens: ['android', 'web'] })).recommended, 'android', 'this version cannot give the APK: not the phone');
});

test('rule 3: the project\'s kind decides for native code', () => {
  const nativeAndroid = { kind: 'android', platforms: { android: true } };
  assert.equal(chooseDevices(facts({ project: nativeAndroid, computer: { os: 'darwin', arch: 'arm64' }, have: { xcode: true, iosRuntime: true } })).recommended, 'android', 'native Android on a Mac: the emulator, not the iPhone');
  const nativeIos = { kind: 'ios', platforms: { ios: true } };
  assert.equal(chooseDevices(facts({ project: nativeIos, computer: { os: 'darwin', arch: 'arm64' }, have: { xcode: true, iosRuntime: true } })).recommended, 'iphone');
  const r = chooseDevices(facts({ project: nativeIos }));
  assert.equal(r.recommended, null, 'native iPhone code on Linux: nothing');
  assert.equal(away(r, 'iphone'), 'Needs a Mac (your Mac can, when it is on).');
  assert.equal(away(r, 'web'), 'Native Android or iPhone code has no web look.');
  assert.equal(away(r, 'phone'), 'The iPhone app is built on your Mac.');
  assert.equal(r.nothing, 'Nothing can open this app on this computer.');
  assert.equal(r.ask, NOTHING_ASK);
});

test('rule 4: on a Mac the iPhone simulator, when it passes', () => {
  const mac = { os: 'darwin', arch: 'arm64' };
  assert.equal(chooseDevices(facts({ computer: mac, have: { xcode: true, iosRuntime: true } })).recommended, 'iphone');
  assert.equal(chooseDevices(facts({ computer: { ...mac, memFreeGB: 4.5 }, have: { xcode: true, iosRuntime: true } })).recommended, 'web', 'short of memory: neither device, the web look');
});

test('rule 5: elsewhere the Android emulator, when it passes the live test', () => {
  const r = chooseDevices(facts());
  assert.equal(r.recommended, 'android');
  assert.deepEqual(ids(r), ['android', 'web', 'look', 'phone']);
  assert.match(row(r, 'android').line, /^Recommended · not measured here yet · about 3 GB and 2 of 8 processors while it runs$/);
  assert.equal(row(r, 'android').press, 'Open');
  // Busy now: offered with its line, never Recommended.
  const busy = chooseDevices(facts({ computer: { load: 7.5 } }));
  assert.equal(busy.recommended, 'web');
  assert.match(row(busy, 'android').line, /Not recommended now: this computer is busy \(load 7\.5 on 8 processors\)\.$/);
});

test('rule 6: otherwise the web look; with plugins that have no web side, only when neither a device nor the APK is', () => {
  assert.equal(chooseDevices(facts({ computer: { virt: false } })).recommended, 'web');
  const plug = facts({ computer: { virt: false }, project: { noWeb: ['camera', 'firebase_messaging'] } });
  assert.equal(chooseDevices(plug).recommended, 'phone', 'the APK first');
  const noApk = chooseDevices({ ...plug, have: haveAll({ sdk: false }) });
  assert.equal(noApk.recommended, 'web');
  assert.match(row(noApk, 'web').line, /camera and firebase_messaging do not work in the web look$/);
  assert.match(row(chooseDevices({ ...plug, have: haveAll({ sdk: false }), project: flutter({ noWeb: ['camera'] }) }), 'web').line, /camera does not work in the web look$/);
});

test('rule 7: otherwise his own phone, else no row is marked and one plain line says so', () => {
  const noWeb = { platforms: { android: true, ios: true, web: false } };
  const r = chooseDevices(facts({ computer: { virt: false }, project: noWeb }));
  assert.equal(r.recommended, 'phone');
  assert.equal(row(r, 'phone').line, 'Recommended · APK for Android · not measured here yet');
  assert.equal(row(r, 'phone').press, 'Get');
  const web = r.away.find((x) => x.id === 'web');
  assert.deepEqual(web, { id: 'web', name: 'Web look', line: 'This app has no web version yet.', ask: ADD_WEB });
  const none = chooseDevices(facts({ computer: { virt: false, os: 'linux', arch: 'arm64' }, project: noWeb }));
  assert.equal(none.recommended, null);
  assert.equal(none.nothing, 'Nothing can open this app on this computer.');
  assert.ok(none.rows.every((x) => !x.recommended));
});

test('fast and stable there, by numbers: a device slow or unstable here is offered, never Recommended, and says why', () => {
  const slow = chooseDevices(facts({ measured: { android: { readyS: 40, firstPictureS: 190, pressMs: 90, bad: 0 } } }));
  assert.equal(slow.recommended, 'web');
  assert.match(row(slow, 'android').line, /Slow on this computer last time: first picture in 3 min 10 s\.$/);
  assert.equal(slowLine({ firstPictureS: 10, pressMs: 400, bad: 0 }), 'Slow on this computer last time: 400 ms from a press to the screen.');
  assert.equal(slowLine({ firstPictureS: 10, pressMs: 90, bad: 2 }), 'Stopped or froze in 2 of its last 10 starts here.');
  assert.equal(slowLine({ firstPictureS: 10, pressMs: 90, bad: 1 }), null);
  const fast = chooseDevices(facts({ measured: { android: { readyS: 40, firstPictureS: 12, pressMs: 90, bad: 0 } } }));
  assert.equal(fast.recommended, 'android');
  assert.match(row(fast, 'android').line, /ready in about 40 s \(measured here\)/);
  assert.equal(duration(40), '40 s');
  assert.equal(duration(300), '5 min');
});

test('a device this version cannot open yet is listed with its line, has no button and is never Recommended', () => {
  const r = chooseDevices(facts({ opens: ['web'] }));
  assert.equal(r.recommended, 'web');
  assert.deepEqual(ids(r), ['web', 'android', 'look', 'phone']);
  assert.equal(row(r, 'android').press, null);
  assert.match(row(r, 'android').line, /Hoprig cannot open it from here yet\.$/);
  assert.equal(row(r, 'web').press, 'Open');
  assert.ok(r.rows.filter((x) => x.recommended).length === 1);
});

test('what is missing is said with what its set-up would take; the Android emulator has [Set up]', () => {
  const r = chooseDevices(facts({ have: { emulator: false, image: false } }));
  assert.deepEqual(row(r, 'android'), { id: 'android', name: 'Android emulator', state: 'setup', line: 'Not set up: about 2 GB to download, 7 GB on disk, about 10 min.', press: 'Set up', recommended: false });
  assert.equal(row(r, 'android').line, SETUP_LINE);
  assert.equal(r.recommended, 'web');
  // each part of the emulator counts: no phone made yet, no platform tools
  assert.equal(row(chooseDevices(facts({ have: { avd: null } })), 'android').press, 'Set up');
  assert.equal(row(chooseDevices(facts({ have: { adb: false } })), 'android').state, 'setup');
  // no sdkmanager: the SDK's command-line tools come first, from PC setup; no button here
  const noTools = row(chooseDevices(facts({ have: { emulator: false, sdkmanager: false } })), 'android');
  assert.deepEqual([noTools.line, noTools.press], [SETUP_SDK_FIRST, null]);
  // a version that cannot open it gives no [Set up] either
  assert.equal(row(chooseDevices(facts({ have: { emulator: false }, opens: ['web', 'phone'] })), 'android').press, null);
  const disk = chooseDevices(facts({ have: { emulator: false, image: false }, computer: { diskFreeGB: 3.14 } }));
  assert.equal(away(disk, 'android'), 'Needs 8 GB of free disk to be set up, this computer has 3.1.');
  const mac = chooseDevices(facts({ computer: { os: 'darwin', arch: 'arm64' }, have: { xcode: true, iosRuntime: false } }));
  assert.equal(row(mac, 'iphone').line, 'Not on this computer yet: the iOS simulator (about 8 GB, 10 to 30 min) comes with Set up this computer, its iPhone kit.');
  assert.equal(away(chooseDevices(facts({ computer: { os: 'darwin', arch: 'arm64' } })), 'iphone'), 'Needs Xcode: from the App Store, or Xcode.xip from Apple\'s download page in your browser; then Set up this computer, its iPhone kit.');
  assert.equal(row(chooseDevices(facts({ have: { flutter: false } })), 'web').line, 'Not on this computer yet: it needs Flutter (about 1 GB, from PC setup).');
  assert.equal(row(chooseDevices(facts({ have: { sdk: false, emulator: false, image: false } })), 'phone').line, 'Not on this computer yet: the APK needs the Android SDK (from PC setup).');
  const noFlutter = chooseDevices(facts({ have: { flutter: false }, opens: ['web', 'phone'] }));
  assert.equal(row(noFlutter, 'phone').line, 'Not on this computer yet: the APK needs Flutter (about 1 GB, from PC setup).');
  assert.equal(row(noFlutter, 'phone').press, null, 'no Flutter here: the APK cannot build');
  assert.notEqual(noFlutter.recommended, 'phone');
});

test('before the first Android build here the rows say what it costs (the design\'s stated figures)', () => {
  const r = chooseDevices(facts({ computer: { cpus: 4, load: 0.5 }, have: { gradle: false } }));
  assert.match(row(r, 'android').line, /first build about 5 min, uses all 4 processors, about 1-2 GB download; then about 3 GB and 2 of 4 processors/);
  assert.equal(row(r, 'phone').line, 'APK for Android · first build about 5 min');
});

test('the live test: the device\'s need plus 2 GB free, load below its processors less one, and a small hub only by numbers', () => {
  const c = desk();
  assert.equal(liveLine('android', c), null);
  assert.equal(liveLine('android', { ...c, memFreeGB: 5.94 }), 'Not recommended now: needs 6 GB free with Hoprig running, this computer has 5.9.');
  assert.equal(liveLine('iphone', { ...c, memFreeGB: 4.9 }), 'Not recommended now: needs 5 GB free with Hoprig running, this computer has 4.9.');
  assert.match(liveLine('android', { ...c, load: 7 }), /busy/);
  assert.equal(liveLine('android', { ...c, hub: true, cpus: 4, load: 1 }), 'Not recommended yet: this computer also serves your other computers, and it was not measured fast here yet.');
  assert.equal(liveLine('android', { ...c, hub: true, cpus: 4, load: 1 }, { firstPictureS: 10 }), null);
  assert.equal(liveLine('android', { ...c, hub: true, cpus: 16 }), null, 'a big hub: the plain live test');
});

// The design's table of facts, one computer each.
test('a Linux server without virtualisation: the web look Recommended, the emulator row says why not', () => {
  const server = facts({ computer: { virt: false, cpus: 16, memFreeGB: 26, diskFreeGB: 27 }, have: { emulator: false, image: false } });
  const r = chooseDevices(server);
  assert.equal(r.recommended, 'web');
  assert.equal(away(r, 'android'), 'This computer cannot run it (no hardware virtualisation).');
  assert.equal(away(r, 'iphone'), 'Needs a Mac (your Mac can, when it is on).');
  assert.deepEqual(ids(r), ['web', 'look', 'phone']);
  assert.equal(row(r, 'web').line, 'Recommended · not measured here yet · the web version, in a phone frame');
  // An ARM server: no APK either.
  const arm = chooseDevices(facts({ computer: { virt: false, arch: 'arm64', cpus: 8, memFreeGB: 12 }, have: { sdk: false, emulator: false, image: false } }));
  assert.equal(arm.recommended, 'web');
  assert.equal(away(arm, 'phone'), 'An APK cannot be built on this computer (Linux on ARM). Your other computers can.');
  assert.deepEqual(ids(arm), ['web', 'look']);
});

test('a Linux desktop with virtualisation and memory: the emulator; the same as a busy small hub: the web look', () => {
  assert.equal(chooseDevices(facts()).recommended, 'android');
  const hub = chooseDevices(facts({ computer: { cpus: 4, memFreeGB: 11, load: 4.56, hub: true } }));
  assert.equal(hub.recommended, 'web');
  assert.equal(row(hub, 'android').state, 'offered');
  assert.match(row(hub, 'android').line, /Not recommended now: this computer is busy \(load 4\.6 on 4 processors\)\.$/);
  const quietHub = chooseDevices(facts({ computer: { cpus: 4, memFreeGB: 11, load: 0.5, hub: true } }));
  assert.equal(quietHub.recommended, 'web', 'a quiet small hub: only measured numbers make it Recommended');
});

test('a Mac with Xcode: the iPhone simulator; my own phone is the iPhone app for an iPhone-only app', () => {
  const r = chooseDevices(facts({ computer: { os: 'darwin', arch: 'arm64', cpus: 10, memFreeGB: 12 }, have: { xcode: true, iosRuntime: true } }));
  assert.equal(r.recommended, 'iphone');
  assert.equal(row(r, 'iphone').line, 'Recommended · not measured here yet · the iPhone simulator of this Mac');
  const ios = chooseDevices(facts({ project: { platforms: { ios: true, web: false } }, computer: { os: 'darwin', arch: 'arm64' }, have: { xcode: true, iosRuntime: true } }));
  assert.equal(row(ios, 'phone').line, 'the iPhone app, built on this Mac · not measured here yet · Hoprig cannot open it from here yet.');
  assert.equal(row(ios, 'phone').press, null, 'the iPhone build is another lane: no button, never Recommended');
  assert.equal(away(ios, 'android'), 'This app is not built for Android.');
});

test('a small computer: the emulator is not offered, with the number, and the web look is Recommended', () => {
  const r = chooseDevices(facts({ computer: { cpus: 2, memFreeGB: 2.6, load: 0.2 } }));
  assert.equal(away(r, 'android'), 'Needs 4 GB free, this computer has 2.6.');
  assert.equal(away(chooseDevices(facts({ computer: { cpus: 2, memFreeGB: 6, load: 0.2 } })), 'android'), 'Needs 4 processors, this computer has 2.');
  assert.equal(r.recommended, 'web');
});

test('/dev/kvm there but not for this user: the kvm group line, not "no virtualisation"', () => {
  assert.equal(away(chooseDevices(facts({ computer: { virt: false, kvm: 'noaccess' } })), 'android'), KVM_GROUP);
  assert.equal(away(chooseDevices(facts({ computer: { virt: false, kvm: 'none' } })), 'android'), 'This computer cannot run it (no hardware virtualisation).');
});

test('a computer that cannot tell whether it can run an emulator does not offer it', () => {
  assert.equal(away(chooseDevices(facts({ computer: { os: 'win32', virt: null } })), 'android'), 'Hoprig cannot tell yet whether this computer can run it.');
});

test('exactly one row is Recommended, and it is first and has a button', () => {
  for (const f of [facts(), facts({ computer: { virt: false } }), facts({ opens: ['web'] }), facts({ computer: { os: 'darwin', arch: 'arm64' }, have: { xcode: true, iosRuntime: true } })]) {
    const r = chooseDevices(f);
    assert.equal(r.rows.filter((x) => x.recommended).length, 1);
    assert.equal(r.rows[0].id, r.recommended);
    assert.ok(r.rows[0].press);
    assert.equal(r.nothing, null);
    assert.equal(r.ask, null);
  }
});

test('only the phone missing: its own line with no download in it, and no 8 GB of free disk asked for it', () => {
  const r = chooseDevices(facts({ have: { avd: null }, computer: { diskFreeGB: 2 } }));
  assert.deepEqual(row(r, 'android'), { id: 'android', name: 'Android emulator', state: 'setup', line: PHONE_ONLY_LINE, press: 'Set up', recommended: false });
  assert.doesNotMatch(PHONE_ONLY_LINE, /GB|download,|min/);
  // a part missing too: the size words, and the disk test
  assert.equal(away(chooseDevices(facts({ have: { avd: null, image: false }, computer: { diskFreeGB: 2 } })), 'android'), 'Needs 8 GB of free disk to be set up, this computer has 2.');
});

test('E5: no Java on the computer: the emulator row says so in one sentence and has no Open; unknown is not missing', () => {
  const r = chooseDevices(facts({ have: { java: false } }));
  assert.deepEqual(row(r, 'android'), { id: 'android', name: 'Android emulator', state: 'setup', line: NO_JAVA_LINE, press: null, recommended: false });
  assert.notEqual(r.recommended, 'android');
  assert.equal(NO_JAVA_LINE.split(/[.!?] /).length, 1, 'one sentence');
  // not set up and no Java: still the Java line, since the set-up needs it too
  assert.equal(row(chooseDevices(facts({ have: { java: false, avd: null } })), 'android').line, NO_JAVA_LINE);
  for (const java of [true, null, undefined]) assert.equal(row(chooseDevices(facts({ have: { java } })), 'android').press, 'Open', String(java));
});
