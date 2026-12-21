// The route order of an iPhone run (src/ios/route.mjs): this Mac, a linked Mac that answers, a linked Mac woken by one
// packet, GitHub's Mac, the iPhone look; the live Simulator never goes to GitHub by itself; a pin is kept or said. The
// wake and the answers are the test's own (no packet, no ssh).
import assert from 'node:assert/strict';
import test from 'node:test';

const R = await import('../../src/ios/route.mjs');

const mac = (o = {}) => ({ name: 'macbook', label: 'MacBook', reach: false, wake: [], ...o });
const facts = (o = {}) => ({ os: 'linux', xcode: null, macs: [], cloud: 'ready', look: 'ready', ...o });

test('the order: this Mac, a linked Mac that answers, one to wake, GitHub\'s Mac, the iPhone look for a test', () => {
  const pick = (f, need = 'build') => R.chooseRoute(facts(f), { need }).id;
  assert.equal(pick({ os: 'darwin', xcode: '27.2', macs: [mac({ reach: true })] }), 'here');
  assert.equal(pick({ macs: [mac({ name: 'mini', label: 'Mac mini', wake: ['a4:83:e7:12:34:56'] }), mac({ reach: true })] }), 'linked');
  assert.equal(pick({ macs: [mac({ wake: ['a4:83:e7:12:34:56'] })] }), 'wake');
  assert.equal(pick({ macs: [mac()] }), 'cloud');
  assert.equal(pick({ cloud: 'missing' }, 'test'), 'look');
  assert.equal(pick({ cloud: 'missing' }, 'build'), null, 'the look builds nothing');
  // A Mac without Xcode is passed over, and says why.
  const r = R.chooseRoute(facts({ os: 'darwin', xcode: null }), { need: 'build' });
  assert.equal(r.id, 'cloud');
  assert.match(r.why[0], /no Xcode yet: Set up this computer, its iPhone kit/);
});

test('each route says in one line why it holds', () => {
  const line = (f, o = {}) => R.chooseRoute(facts(f), { need: 'build', ...o }).line;
  assert.equal(line({ os: 'darwin', xcode: '27.2' }), 'This Mac, with Xcode 27.2.');
  assert.equal(line({ macs: [mac({ reach: true })] }), 'MacBook (linked) answers: it runs there.');
  assert.match(line({ macs: [mac({ wake: ['a4:83:e7:12:34:56'] })] }), /^MacBook does not answer: Hoprig sends one wake packet and waits up to a minute/);
  assert.equal(line({ macs: [mac()] }), 'MacBook cannot be reached: GitHub\'s Mac runs it (about 10 to 20 minutes).');
  assert.equal(line({}), 'No Mac of yours is here: GitHub\'s Mac runs it (about 10 to 20 minutes).');
  assert.match(R.chooseRoute(facts({ macs: [mac()] }), { need: 'build' }).why[0], /kept no address to wake it/);
});

test('the live Simulator needs a Mac: never GitHub\'s Mac or the look by itself', () => {
  const r = R.chooseRoute(facts({ macs: [mac()] }), { need: 'live' });
  assert.equal(r.id, null);
  assert.match(r.line, /^The live Simulator needs a Mac: .*GitHub's Mac gives pictures and a short video of a test instead/);
  assert.equal(R.chooseRoute(facts({ macs: [mac({ reach: true })] }), { need: 'live' }).id, 'linked');
});

test('a pin is kept, or said when it cannot run; never swapped for another route', () => {
  const both = facts({ os: 'darwin', xcode: '27.2', macs: [mac({ reach: true })] });
  assert.equal(R.chooseRoute(both, { pin: 'github' }).id, 'cloud');
  assert.equal(R.chooseRoute(both, { pin: 'macbook' }).id, 'linked');
  assert.equal(R.chooseRoute(both, { pin: 'this' }).id, 'here');
  const none = R.chooseRoute(facts({ macs: [mac()] }), { pin: 'macbook' });
  assert.equal(none.id, null);
  assert.match(none.line, /^MacBook does not answer, and Hoprig kept no address to wake it\.$/);
  assert.match(R.chooseRoute(facts(), { pin: 'studio' }).line, /^No linked Mac is named studio: hoprig machines lists them\.$/);
  assert.equal(R.chooseRoute(facts(), { pin: 'this' }).line, 'This computer is not a Mac.');
  assert.match(R.chooseRoute(facts({ cloud: 'missing' }), { pin: 'github' }).line, /hoprig ios doctor says what is missing/);
});

test('a Mac that wakes becomes the route; one that does not is passed over with its line', async () => {
  const sent = [];
  let t = 0;
  const clock = { sleep: async (ms) => { t += ms; }, now: () => t };
  const f = facts({ macs: [mac({ wake: ['a4:83:e7:12:34:56'] })] });
  let calls = 0;
  const woke = await R.resolveRoute(f, { need: 'build' }, { ...clock, send: async (m) => sent.push(m), reach: async () => ++calls >= 2 });
  assert.equal(woke.id, 'linked');
  assert.equal(woke.mac, 'macbook');
  assert.equal(woke.line, 'MacBook woke up: it runs there.');
  assert.deepEqual(sent, [['a4:83:e7:12:34:56']], 'one packet');
  t = 0;
  const slept = await R.resolveRoute(f, { need: 'build' }, { ...clock, send: async () => {}, reach: async () => false });
  assert.equal(slept.id, 'cloud');
  assert.equal(slept.said[0], 'MacBook does not answer: one wake packet sent, waiting up to a minute.');
  assert.match(slept.said[1], /^MacBook did not wake within a minute \(it may be shut down, on battery, or on Wi-Fi without a sleep proxy\)\.$/);
  assert.equal(t, 60_000, 'waited one minute');
  const pinned = await R.resolveRoute(f, { need: 'build', pin: 'macbook' }, { ...clock, send: async () => {}, reach: async () => false });
  assert.equal(pinned.id, null);
  assert.equal(pinned.line, 'MacBook does not answer and did not wake.');
});

test('the facts: only Macs linked by SSH, asked side by side; Xcode is looked for only on a Mac', async () => {
  const machines = [
    { name: 'macbook', label: 'MacBook', via: 'ssh', target: 'me@mac', info: { platform: 'darwin', wake: ['a4:83:e7:12:34:56'] } },
    { name: 'box', label: 'Box', via: 'ssh', target: 'me@box', info: { platform: 'linux' } },
    { name: 'joined', label: 'Joined Mac', via: 'join', info: { platform: 'darwin' } },
  ];
  let asked = 0;
  const f = await R.routeFacts({ os: 'linux', xcodeHere: async () => { asked += 1; return '27.2'; }, machines, reach: async (m) => m.name === 'macbook' });
  assert.equal(asked, 0);
  assert.deepEqual(f, { os: 'linux', xcode: null, macs: [{ name: 'macbook', label: 'MacBook', reach: true, wake: ['a4:83:e7:12:34:56'] }] });
  const onMac = await R.routeFacts({ os: 'darwin', xcodeHere: async () => '27.2', machines: [], reach: async () => true });
  assert.equal(onMac.xcode, '27.2');
});
