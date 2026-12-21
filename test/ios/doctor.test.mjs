// `hoprig ios doctor` (src/ios/doctor.mjs): the routes this computer has, what each is missing, one next step, and
// the cost line from GitHub's own price page. A pure function: facts in, rows out.
import assert from 'node:assert/strict';
import test from 'node:test';

const D = await import('../../src/ios/doctor.mjs');

const flutterApp = { kind: 'flutter', name: 'shop', container: 'ios/Runner.xcworkspace', schemes: ['Runner'], team: null, web: true };
const repo = (visibility = 'public') => ({ name: 'shop-owner/shop-app', visibility, defaultBranch: 'main' });
const facts = (o = {}) => ({ os: 'linux', project: flutterApp, flutter: true, gh: { installed: true, signedIn: true, repo: repo(), onGitHub: true }, workflow: 'ours', key: { given: false }, runner: 'xcode-27', ...o });
const row = (d, id) => d.rows.find((r) => r.id === id);

test('everything there on Linux: the look and GitHub\'s Mac ready, the next step is a test run, free in a public repository', () => {
  const d = D.iosDoctor(facts());
  assert.deepEqual(d.rows.map((r) => [r.id, r.state]), [['look', 'ready'], ['cloud', 'ready'], ['key', 'missing']]);
  assert.match(row(d, 'look').line, /not a real iPhone/);
  assert.match(row(d, 'cloud').line, /^shop-owner\/shop-app, runner xcode-27/);
  assert.match(d.next, /^hoprig ios test: /);
  assert.equal(d.cost, 'Cost: free. GitHub\'s standard Mac runner costs nothing in a public repository (GitHub\'s price page, read 20 Dec 2026: https://docs.github.com/en/billing/reference/actions-runner-pricing).');
});

test('each missing piece of the cloud route, in order, with its one next step', () => {
  const cases = [
    [{ gh: { installed: false } }, /needs GitHub's gh/, /PC setup/],
    [{ gh: { installed: true, signedIn: false } }, /not signed in/, /gh auth login/],
    [{ gh: { installed: true, signedIn: true, repo: null } }, /no GitHub repository/, /Put this project on GitHub/],
    [{ workflow: 'none', gh: { installed: true, signedIn: true, repo: repo(), onGitHub: false } }, /not in the app yet/, /it asks before it writes the workflow/],
    [{ workflow: 'ours', gh: { installed: true, signedIn: true, repo: repo(), onGitHub: false } }, /not yet on GitHub's main/, /Commit and push \.github\/workflows\/hoprig-ios\.yml to main/],
    [{ workflow: 'changed', gh: { installed: true, signedIn: true, repo: repo(), onGitHub: false } }, /another text, and not on GitHub/, /Commit and push/],
  ];
  for (const [o, line, next] of cases) {
    const d = D.iosDoctor(facts(o));
    assert.equal(row(d, 'cloud').state, 'missing', JSON.stringify(o));
    assert.match(row(d, 'cloud').line, line);
    assert.match(d.next, next);
  }
  // A changed copy that IS on GitHub is used as it is.
  assert.equal(row(D.iosDoctor(facts({ workflow: 'changed' })), 'cloud').state, 'ready');
});

test('no iPhone app, a Flutter app without a web version or without Flutter here, a plain Xcode project without a shared scheme', () => {
  const none = D.iosDoctor(facts({ project: { kind: null, why: 'Hoprig found no Flutter app and no Xcode project in this folder.', schemes: [] } }));
  assert.equal(row(none, 'look').state, 'not-for-this');
  assert.equal(row(none, 'cloud').line, 'Hoprig found no Flutter app and no Xcode project in this folder.');
  assert.equal(none.next, 'Hoprig found no Flutter app and no Xcode project in this folder.');
  assert.match(row(D.iosDoctor(facts({ project: { ...flutterApp, web: false } })), 'look').line, /no web version yet/);
  assert.match(row(D.iosDoctor(facts({ flutter: false })), 'look').line, /needs Flutter/);
  const x = D.iosDoctor(facts({ project: { kind: 'xcode', name: 'Shop', container: 'Shop.xcodeproj', schemes: [], team: null, web: false } }));
  assert.match(row(x, 'cloud').line, /no shared scheme/);
  assert.match(x.next, /Manage Schemes, tick Shared/);
  // A cloud row with a step of its own: that step comes before the look.
  assert.equal(D.iosDoctor(facts({ gh: { installed: true, signedIn: true, repo: null } })).next, 'Put this project on GitHub, then run this again.');
});

test('on a Mac: this Mac with Xcode is the route; without Xcode its kit is the next step; the key row says what it is for', () => {
  const d = D.iosDoctor(facts({ os: 'darwin', xcode: '27.2', key: { given: true, keyId: 'x' } }));
  assert.equal(row(d, 'mac').state, 'ready');
  assert.match(row(d, 'mac').line, /^Xcode 27\.2: builds, tests and publishes here; the iPhone simulator opens in Preview$/);
  assert.deepEqual(d.route, { id: 'here', mac: null, line: 'This Mac, with Xcode 27.2.' });
  assert.match(d.next, /^hoprig ios test: the iPhone simulator tests on this Mac/);
  const none = D.iosDoctor(facts({ os: 'darwin', xcode: null, gh: { installed: false } }));
  assert.equal(row(none, 'mac').state, 'missing');
  assert.equal(none.next, 'Set up this computer, its iPhone kit: hoprig pc setup --kits ios');
  assert.match(row(d, 'key').line, /for hoprig ios publish/);
  assert.match(row(D.iosDoctor(facts()), 'key').line, /needed only to publish: hoprig ios key/);
});

test('the cost line: a private repository, a larger runner, an unknown repository; the numbers from the price page', () => {
  assert.deepEqual(D.PRICES, { source: 'https://docs.github.com/en/billing/reference/actions-runner-pricing', read: '20 Dec 2026', standard: 0.062, larger: 0.102, included: 12 });
  assert.equal(D.costLine('private'), 'Cost: GitHub\'s standard Mac runner costs $0.062 a minute in a private repository after the usage your plan includes (GitHub Free includes $12 a month); a run of 10 to 20 minutes is about $0.62 to $1.24 (GitHub\'s price page, read 20 Dec 2026: https://docs.github.com/en/billing/reference/actions-runner-pricing).');
  assert.match(D.costLine('public', 'xcode-27-xlarge'), /^Cost: GitHub's larger Mac runner costs \$0\.102 a minute, also in a public repository; a run of 10 to 20 minutes is about \$1\.02 to \$2\.04/);
  assert.match(D.costLine(null), /^Cost: free in a public repository; in a private one GitHub's standard Mac runner costs \$0\.062 a minute/);
  assert.equal(D.costLine('public', 'xcode-27', { source: false }), 'Cost: free. GitHub\'s standard Mac runner costs nothing in a public repository.');
  assert.equal(D.isLarger('macos-26-large'), true);
  assert.equal(D.isLarger('xcode-27'), false);
});

test('the text: one row a line, the next step, the cost, and that no step asks for an Apple ID', () => {
  const t = D.doctorText(D.iosDoctor(facts()), 'shop');
  const lines = t.split('\n');
  assert.equal(lines[0], 'iPhone, for shop:');
  assert.match(lines[1], /^ {2}iPhone look {3}ready: /);
  assert.match(lines[2], /^ {2}GitHub's Mac {2}ready: /);
  assert.match(lines[3], /^ {2}Signing key {3}missing: /);
  assert.match(lines[4], /^Next step: hoprig ios test/);
  assert.match(lines[5], /^Cost: free\./);
  assert.equal(lines[6], 'No step asks for an Apple ID.');
});

test('linked Macs: one that answers is the route; one that sleeps is woken first; one without an address is said', () => {
  const macs = [{ name: 'mini', label: 'Mac mini', reach: false, wake: [] }, { name: 'macbook', label: 'MacBook', reach: false, wake: ['a4:83:e7:12:34:56'] }];
  const d = D.iosDoctor(facts({ macs }));
  assert.deepEqual(d.rows.filter((r) => r.id.startsWith('linked:')).map((r) => [r.name, r.state]), [['Mac mini', 'missing'], ['MacBook', 'asleep']]);
  assert.equal(d.route.id, 'wake');
  assert.match(d.route.line, /^MacBook does not answer: Hoprig sends one wake packet/);
  assert.match(d.next, /on MacBook/);
  const up = D.iosDoctor(facts({ macs: [{ ...macs[0], reach: true }] }));
  assert.deepEqual(up.route, { id: 'linked', mac: 'mini', line: 'Mac mini (linked) answers: it runs there.' });
  const text = D.doctorText(D.iosDoctor(facts({ macs })), 'shop');
  assert.match(text, /\n {2}MacBook {7}asleep: linked, it does not answer now/);
  assert.match(text, /\nRoute now: MacBook does not answer/);
  // No Mac at all on Linux: GitHub's Mac is the route.
  assert.equal(D.iosDoctor(facts()).route.id, 'cloud');
});
