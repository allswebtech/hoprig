// PC setup's iPhone kit (src/pcsetup/kits.mjs id 'ios', src/ios/mackit.mjs): shown on a Mac only; Xcode found, never
// downloaded (its next step named, no Apple ID anywhere); with Xcode, one plan for one yes: Xcode's command line tools,
// licence and first start under sudo, the iOS simulator without a sign-in, CocoaPods from Homebrew; idb only named.
// The Mac's answers are the test's own.
import assert from 'node:assert/strict';
import test from 'node:test';

const K = await import('../../src/pcsetup/kits.mjs');
const M = await import('../../src/ios/mackit.mjs');
const { detectKits } = await import('../../src/pcsetup/detect.mjs');

const RUNTIMES = JSON.stringify({ runtimes: [{ platform: 'iOS', version: '26.4', isAvailable: true }, { platform: 'iOS', version: '27.2', isAvailable: true }, { platform: 'watchOS', version: '12.0', isAvailable: true }] });
/** A Mac's answers: { xcode: version | null, app (Xcode.app there), apps (the names in Applications), select, license, first, runtimes, idb, pod } */
function mac(o = {}) {
  const f = { xcode: '27.2', app: true, apps: null, select: '/Applications/Xcode.app/Contents/Developer', license: true, first: true, runtimes: RUNTIMES, idb: false, pod: false, ...o };
  const apps = f.apps || (f.app ? ['Safari.app', 'Xcode.app'] : ['Safari.app']);
  const calls = [];
  const r = (ok, stdout = '') => ({ ok, code: ok ? 0 : 1, stdout, stderr: '' });
  return {
    calls,
    sys: {
      platform: 'darwin', pm: 'brew', arch: 'arm64', home: '/Users/me', env: {}, clt: true, root: false,
      exists: (p) => p.startsWith('/Applications/') && apps.includes(p.slice('/Applications/'.length)),
      list: (d) => (d === '/Applications' ? [...apps] : []),
      has: (b) => (b === 'idb' ? f.idb : b === 'pod' ? f.pod : b === 'brew'),
      run: async (argv) => {
        calls.push(argv.join(' '));
        const l = argv.join(' ');
        if (l === 'xcodebuild -version') return r(!!f.xcode, f.xcode ? `Xcode ${f.xcode}\nBuild version 27C52\n` : '');
        if (l === 'xcode-select -p') return r(true, `${f.select}\n`);
        if (l === 'xcodebuild -license check') return r(f.license);
        if (l === 'xcodebuild -checkFirstLaunchStatus') return r(f.first);
        if (l === 'xcrun simctl list runtimes --json') return r(true, f.runtimes);
        if (l === 'pod --version') return r(f.pod, '1.16.2\n');
        return r(false);
      },
    },
  };
}
const found = async (o) => (await detectKits(mac(o).sys, ['ios'])).ios;
const state = (rows) => Object.fromEntries(rows.map((r) => [r.id, r.state]));

test('a Mac with Xcode ready: every part found but CocoaPods and idb', async () => {
  const rows = await found();
  assert.deepEqual(state(rows), { xcode: 'ok', 'xcode-ready': 'ok', 'ios-runtime': 'ok', cocoapods: 'missing', idb: 'missing' });
  assert.equal(rows.find((r) => r.id === 'xcode').version, '27.2');
  assert.equal(rows.find((r) => r.id === 'ios-runtime').version, '27.2', 'the newest iOS runtime');
});

test('one yes sets up what Hoprig may: command line tools, licence, first start, the simulator, CocoaPods', async () => {
  const s = mac({ select: '/Library/Developer/CommandLineTools', license: false, first: false, runtimes: JSON.stringify({ runtimes: [] }) });
  const f = { ios: await detectKits(s.sys, ['ios']).then((x) => x.ios) };
  const plan = K.buildPlan(['ios'], f, s.sys);
  assert.deepEqual(plan.steps.map((x) => x.argv.join(' ')), [
    'brew install cocoapods',
    'sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
    'sudo xcodebuild -license accept',
    'sudo xcodebuild -runFirstLaunch',
    'xcodebuild -downloadPlatform iOS',
  ]);
  assert.equal(plan.admin, true, 'one password for sudo, under the same yes');
  assert.deepEqual(plan.cannot.map((c) => c.item), ['idb'], 'idb only named, with how to get it');
  assert.match(plan.cannot[0].why, /brew tap facebook\/fb, brew trust facebook\/fb, brew install idb-companion, then pipx install fb-idb/);
  assert.ok(!plan.steps.some((x) => /apple-?id|username|password|xcodes/i.test(x.argv.join(' '))), 'no step takes an Apple ID');
});

test('no Xcode: it is named with where to get it, and the parts that need it wait; nothing downloads Xcode', async () => {
  const s = mac({ xcode: null, app: false });
  const f = { ios: (await detectKits(s.sys, ['ios'])).ios };
  assert.deepEqual(state(f.ios), { xcode: 'missing', 'xcode-ready': 'missing', 'ios-runtime': 'missing', cocoapods: 'missing', idb: 'missing' });
  const plan = K.buildPlan(['ios'], f, s.sys);
  assert.deepEqual(plan.steps.map((x) => x.argv.join(' ')), ['brew install cocoapods']);
  const why = Object.fromEntries(plan.cannot.map((c) => [c.item, c.why]));
  assert.equal(why.xcode, K.XCODE_GET);
  assert.match(why.xcode, /^Hoprig does not download Xcode \(Apple's download needs your Apple ID, which Hoprig never asks for\): install it from the App Store, or download Xcode\.xip in your browser/);
  assert.equal(why['xcode-ready'], 'Install Xcode first (Hoprig does not download it).');
  assert.equal(why['ios-runtime'], 'Install Xcode first (Hoprig does not download it).');
  assert.ok(!plan.steps.some((x) => /xcodes|mas |xip/.test(x.argv.join(' '))));
});

test('Xcode in Applications but not chosen yet: found, and its tools get chosen', async () => {
  const rows = await found({ xcode: null, select: '/Library/Developer/CommandLineTools' });
  assert.deepEqual([state(rows).xcode, state(rows)['xcode-ready']], ['ok', 'missing']);
  assert.match(rows.find((r) => r.id === 'xcode').detail, /not chosen yet/);
});

test('an Xcode kept under another name in Applications (Xcode-beta.app, Xcode-27.2.app) is found and its tools chosen', async () => {
  for (const [apps, name] of [[['Xcode-beta.app'], 'Xcode-beta.app'], [['Xcode-26.4.app', 'Xcode-27.2.app', 'Xcodes.txt'], 'Xcode-27.2.app'], [['Xcode-beta.app', 'Xcode.app'], 'Xcode.app']]) {
    const s = mac({ xcode: null, app: false, apps, select: '/Library/Developer/CommandLineTools' });
    const f = { ios: (await detectKits(s.sys, ['ios'])).ios };
    assert.deepEqual([state(f.ios).xcode, state(f.ios)['xcode-ready']], ['ok', 'missing'], name);
    assert.ok(K.buildPlan(['ios'], f, s.sys).steps.some((x) => x.argv.join(' ') === `sudo xcode-select -s /Applications/${name}/Contents/Developer`), name);
  }
});

// Last review of 0.5.0, should-fix 6: the last name by sort was taken, so a beta won over a renamed release
// (Xcode_27.1.app < Xcode-27.2.app < Xcode-beta.app).
test('of several Xcodes in Applications the highest version in the name is chosen, a beta last', () => {
  const pick = (apps) => M.xcodeAppOf({ exists: () => false, list: () => apps });
  assert.equal(pick(['Xcode-beta.app', 'Xcode_27.1.app', 'Xcode-27.2.app']), '/Applications/Xcode-27.2.app');
  assert.equal(pick(['Xcode-27.10.app', 'Xcode-27.9.app']), '/Applications/Xcode-27.10.app');
  assert.equal(pick(['Xcode-28.0-beta.app', 'Xcode-27.2.app']), '/Applications/Xcode-27.2.app', 'a release before a newer beta');
  assert.equal(pick(['Xcode-beta.app', 'Xcode-28.0-beta.app']), '/Applications/Xcode-28.0-beta.app', 'only betas: the highest');
  assert.equal(pick(['Xcode-beta.app']), '/Applications/Xcode-beta.app');
  assert.equal(pick(['Xcode-26.4.app', 'Xcode-old.app']), '/Applications/Xcode-26.4.app');
  assert.equal(pick([]), null);
});

test('the kit is a Mac\'s only: not shown, not offered and not named as left out on Linux and Windows', async () => {
  const kit = K.kitById('ios');
  for (const p of ['linux', 'win32']) {
    assert.equal(K.kitShown(kit, p), false);
    assert.equal(K.kitCovered(kit, p), false);
    assert.ok(!K.notCoveredHere(p).some((k) => k.id === 'ios'));
  }
  assert.equal(K.kitCovered(kit, 'darwin'), true);
  const linux = (await detectKits({ ...mac().sys, platform: 'linux' }, ['ios'])).ios;
  assert.ok(linux.every((r) => r.state === 'na' && r.detail === 'only on a Mac'));
  assert.equal(kit.defaultOn, false, 'optional');
});

test('the detects read the Mac and change nothing', async () => {
  const s = mac();
  await M.detectXcode(s.sys);
  await M.detectXcodeReady(s.sys);
  await M.detectIosRuntime(s.sys);
  assert.ok(s.calls.every((c) => /^(xcodebuild -version|xcode-select -p|xcodebuild -license check|xcodebuild -checkFirstLaunchStatus|xcrun simctl list runtimes --json)$/.test(c)), s.calls.join('\n'));
});
