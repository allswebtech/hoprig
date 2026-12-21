// The iPhone Simulator behind Preview's screen seam (src/ios/simulator.mjs), on a made-up Mac (fakemac.mjs): Hoprig's
// own phone made from the newest iOS runtime, a headless boot, ready only with a picture that is not blank, sizes in
// points, pictures instead of video, taps and text through idb, the Home key, one phone per computer, the idle stop.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BLANK } from '../preview/fakeandroid.mjs';
import { SCREEN, UDID, fakeMac } from './fakemac.mjs';

const S = await import('../../src/ios/simulator.mjs');
const ID = 'a1b2c3d4e5f6';

async function ready(o = {}, simO = {}) {
  const m = fakeMac(o);
  const sim = S.makeSimulator({ mac: m.mac, ...simO });
  assert.equal((await sim.start(ID)).state, 'starting');
  await sim.booting();
  return { m, sim };
}

test('the first Open makes hoprig-iphone from the newest iOS runtime and its plain iPhone, then boots it headless', async () => {
  const { m, sim } = await ready();
  const st = sim.status(ID);
  assert.equal(st.state, 'ready', st.error);
  assert.equal(st.serial, UDID);
  assert.deepEqual([st.width, st.height], [402, 874], 'points, as idb describes the screen');
  assert.ok(m.lines().includes('xcrun simctl create hoprig-iphone com.apple.CoreSimulator.SimDeviceType.iPhone-18 com.apple.CoreSimulator.SimRuntime.iOS-27-2'));
  assert.ok(m.lines().includes(`xcrun simctl boot ${UDID}`));
  assert.ok(m.lines().includes(`xcrun simctl bootstatus ${UDID} -b`));
  assert.ok(!m.lines().some((l) => /open -a Simulator/.test(l)), 'no Simulator window');
  await sim.close();
  assert.ok(m.lines().includes(`xcrun simctl shutdown ${UDID}`), 'it goes with Hoprig');
});

test('its own phone is used again, also one booted already', async () => {
  const { m, sim } = await ready({ devices: [{ name: 'hoprig-iphone', udid: UDID, state: 'Booted', runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2' }] });
  assert.equal(sim.status(ID).state, 'ready');
  assert.ok(!m.lines().some((l) => l.includes('simctl create')));
});

test('without idb the size comes from the picture by the usual scale, and a press says what to set up', async () => {
  const { sim } = await ready({ idb: false });
  assert.deepEqual([sim.status(ID).width, sim.status(ID).height], [59, 128], 'the 118 x 256 picture at 2x');
  await assert.rejects(sim.input(ID, { type: 'tap', x: 10, y: 10 }), (e) => e.message === S.NO_IDB && e.details.code === 'no-idb');
  assert.ok(Buffer.isBuffer(await sim.shot(ID)), 'the picture still comes');
});

test('no iOS runtime: the start fails with the set-up step; a blank screen is not ready', async () => {
  const none = await ready({ runtimes: { runtimes: [] } });
  assert.equal(none.sim.status(ID).state, 'failed');
  assert.match(none.sim.status(ID).error, /no iOS simulator runtime yet: Set up this computer, its iPhone kit/);
  const blank = await ready({ screen: BLANK }, { bootMs: 50 });
  assert.equal(blank.sim.status(ID).state, 'failed');
  assert.match(blank.sim.status(ID).error, /screen stays blank/);
});

test('the picture goes through a file of the Mac (Xcode 27.1 takes - as a file name): one call, no file named - left', async () => {
  const { m, sim } = await ready();
  assert.equal(sim.status(ID).state, 'ready', sim.status(ID).error);
  assert.ok((await sim.shot(ID)).equals(SCREEN));
  const shots = m.calls.filter((c) => c.argv[0] === 'sh' && /simctl io/.test(c.argv[2] || ''));
  assert.equal(shots.length, 2, 'the first picture of the start and the shot, each one call');
  assert.deepEqual(shots[0].argv.slice(3), ['sh', UDID], 'the UDID is an argument of the line, not part of it');
  assert.ok(!m.lines().some((l) => / screenshot .* -$/.test(l)), 'never - for standard output');
  assert.ok(!m.state.files.has('-'));
});

test('no picture at all is said as that, not as a blank screen', async () => {
  const { sim } = await ready({ fail: { 'sh -c': { code: 1, err: 'An error was encountered processing the command (domain=NSCocoaErrorDomain, code=513)' } } }, { bootMs: 50 });
  assert.equal(sim.status(ID).state, 'failed');
  assert.doesNotMatch(sim.status(ID).error, /blank/);
  assert.match(sim.status(ID).error, /started, but gave no picture: An error was encountered .*code=513\)/);
});

test('a first boot: its first pictures may run into their time limit; the start waits for one within the boot time', async () => {
  const { m, sim } = await ready({ slowShots: 2 });
  assert.equal(sim.status(ID).state, 'ready', sim.status(ID).error);
  assert.equal(m.state.shots, 3, 'two slow pictures, then the one that came');
  const limits = m.calls.filter((c) => c.argv[0] === 'sh').map((c) => c.timeoutMs);
  assert.ok(limits[0] > 4 * 60_000, `the first picture of a start may take the boot time: ${limits[0]} ms`);
  await sim.shot(ID);
  assert.equal(m.calls.filter((c) => c.argv[0] === 'sh').pop().timeoutMs, 20_000, 'a picture of the ready phone keeps its 20 s');
});

test('a simctl list that runs into its time limit is said so, gets the boot time, and makes no second phone', async () => {
  const { m, sim } = await ready({ fail: { 'xcrun simctl list devices': { timedOut: true } } });
  assert.equal(sim.status(ID).state, 'failed');
  assert.doesNotMatch(sim.status(ID).error, /no iOS simulator runtime/);
  assert.match(sim.status(ID).error, /simctl list devices did not answer within 5 minutes/);
  assert.ok(!m.lines().some((l) => l.includes('simctl create')), 'no phone made beside the one it could not see');
  const slow = await ready({ fail: { 'xcrun simctl list runtimes': { timedOut: true } } });
  assert.match(slow.sim.status(ID).error, /simctl list runtimes did not answer within 5 minutes/);
  for (const c of slow.m.calls.filter((x) => x.argv[2] === 'list')) assert.equal(c.timeoutMs, S.BOOT_MS, c.argv.join(' '));
});

// Last review of 0.5.0, should-fix 7: a list that failed without a timeout read as empty, so a failed devices list made a
// second hoprig-iphone and a failed runtimes list said there is no runtime.
test('a simctl list that fails is said with its last line, and makes no second phone', async () => {
  const { m, sim } = await ready({ fail: { 'xcrun simctl list devices': { code: 1, err: 'An error was encountered processing the command.\nCoreSimulatorService connection became invalid.' } } });
  assert.equal(sim.status(ID).state, 'failed');
  assert.match(sim.status(ID).error, /simctl list devices failed: CoreSimulatorService connection became invalid/);
  assert.ok(!m.lines().some((l) => l.includes('simctl create')), 'no phone made beside the one it could not see');
  const rt = await ready({ fail: { 'xcrun simctl list runtimes': { code: 1, err: 'Unable to locate runtimes.' } } });
  assert.doesNotMatch(rt.sim.status(ID).error, /no iOS simulator runtime/);
  assert.match(rt.sim.status(ID).error, /simctl list runtimes failed: Unable to locate runtimes/);
});

test('two iOS runtimes of the same version: the one with an iPhone, whatever their order (Xcode 27.1 lists a one-device 27.2)', () => {
  const duo = { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4', version: '27.2', platform: 'iOS', isAvailable: true, supportedDeviceTypes: [{ name: 'iPhone Duo', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo' }] };
  const full = { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-2', version: '27.2', platform: 'iOS', isAvailable: true, supportedDeviceTypes: [
    { name: 'iPhone 17', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17' },
    { name: 'iPad Air', identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Air' },
  ] };
  const older = { identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1', version: '27.1', platform: 'iOS', isAvailable: true, supportedDeviceTypes: full.supportedDeviceTypes };
  for (const runtimes of [[duo, full, older], [full, duo, older], [older, duo, full]]) {
    assert.deepEqual(S.newestPhone({ runtimes }, {}), { runtime: full.identifier, type: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17', name: 'iPhone 17', version: '27.2' }, runtimes.map((r) => r.identifier).join(' '));
  }
  assert.equal(S.newestPhone({ runtimes: [duo] }, {}), null, 'no iPhone of a number: no phone');
  assert.equal(S.newestPhone({ runtimes: [duo, older] }, {}).runtime, older.identifier, 'an older runtime with an iPhone before a newer one without');
});

test('an idb check that runs into its time limit right after a first boot is asked again, not kept as no idb', async () => {
  const fail = { 'idb --help': { timedOut: true } };
  const { m, sim } = await ready({ fail });
  assert.equal(sim.status(ID).state, 'ready', sim.status(ID).error);
  delete fail['idb --help']; // the Mac has settled
  await sim.input(ID, { type: 'tap', x: 200, y: 400 });
  assert.ok(m.lines().includes(`idb ui tap --udid ${UDID} 200 400`));
  assert.equal(m.lines().filter((l) => l === 'idb --help').length, 2, 'asked again once, then kept');
  await sim.input(ID, { type: 'key', key: 'home' });
  assert.equal(m.lines().filter((l) => l === 'idb --help').length, 2);
});

test('pictures, not video; taps, swipes, text and Home through idb, in points; Back is refused', async () => {
  const { m, sim } = await ready();
  await assert.rejects(sim.screen(ID), (e) => e.details.code === 'pictures-only');
  const png = await sim.shot(ID);
  assert.ok(png.equals(SCREEN));
  await sim.input(ID, { type: 'tap', x: 200, y: 400 });
  await sim.input(ID, { type: 'swipe', x1: 200, y1: 700, x2: 200, y2: 200, ms: 300 });
  await sim.input(ID, { type: 'text', text: 'hello there' });
  await sim.input(ID, { type: 'key', key: 'home' });
  await sim.input(ID, { type: 'key', key: 'enter' });
  await assert.rejects(sim.input(ID, { type: 'key', key: 'back' }), (e) => e.details.code === 'no-key');
  const idb = m.calls.filter((c) => c.argv[0] === 'idb' && c.argv[1] === 'ui').map((c) => c.argv);
  assert.deepEqual(idb, [
    ['idb', 'ui', 'tap', '--udid', UDID, '200', '400'],
    ['idb', 'ui', 'swipe', '--udid', UDID, '200', '700', '200', '200', '--duration', '0.3'],
    ['idb', 'ui', 'text', '--udid', UDID, 'hello there'],
    ['idb', 'ui', 'button', 'HOME', '--udid', UDID],
    ['idb', 'ui', 'key', '40', '--udid', UDID],
  ]);
});

test('install and launch on the ready phone; before it is ready they are refused', async () => {
  const m = fakeMac();
  const sim = S.makeSimulator({ mac: m.mac });
  await assert.rejects(sim.install(ID, 'build/Runner.app'), (e) => e.details.code === 'not-ready');
  await sim.start(ID);
  await sim.booting();
  await sim.install(ID, 'build/Runner.app');
  await sim.launch(ID, 'com.example.shop');
  assert.deepEqual([m.state.installed, m.state.launched], [['build/Runner.app'], ['com.example.shop']]);
});

test('one phone per computer: another project takes it over as it is; Stop of a project that has it ends it', async () => {
  const { m, sim } = await ready();
  const other = 'ffffffffffff';
  assert.equal((await sim.start(other)).state, 'ready');
  assert.equal(sim.status(ID).state, 'off');
  assert.equal(m.lines().filter((l) => l.includes('simctl boot ')).length, 1, 'booted once');
  await sim.stop(ID);
  assert.equal(sim.status(other).state, 'ready', 'a stop of a project that does not have it does nothing');
  await sim.stop(other);
  assert.equal(sim.status(other).state, 'off');
});

test('stopped after 30 minutes unused, with its line', async () => {
  let t = 0;
  const { m, sim } = await ready({}, { now: () => t, idleMs: 30 });
  t = 31;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sim.status(ID).state, 'off');
  assert.equal(sim.status(ID).note, 'Stopped after 30 minutes unused.');
  assert.ok(m.lines().includes(`xcrun simctl shutdown ${UDID}`));
});

test('the newest runtime and phone are read from simctl\'s JSON; a PNG\'s size from its header', () => {
  assert.equal(S.newestPhone({ runtimes: [] }, {}), null);
  assert.deepEqual(S.pngSize(SCREEN), { width: 118, height: 256 });
  assert.equal(S.pngSize(Buffer.from('not a png at all, really')), null);
  assert.equal(S.ownDevice({ devices: { r: [{ name: 'hoprig-iphone', udid: 'not-a-udid', isAvailable: true }] } }), null);
});
