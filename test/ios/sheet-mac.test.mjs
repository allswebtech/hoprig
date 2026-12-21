// Preview's iPhone block on the Mac routes (src/ios/sheet.mjs): this Mac or a linked Mac that answers is the block's
// route, its one press runs the Simulator test there and the block shows the run and its two pictures; a run a
// restart cut is said; with no Mac the block is GitHub's as before. The Macs and gh are the test's own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fakeGh } from './fakegh.mjs';
import { fakeMac } from './fakemac.mjs';

const { makeIosSheet } = await import('../../src/ios/sheet.mjs');
const { saveRun, lastRun } = await import('../../src/ios/runs.mjs');

const made = [];
test.after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function app() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'iossheet-mac-')));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: shop_app\nflutter:\n');
  for (const d of ['lib', 'web', 'ios']) fs.mkdirSync(path.join(dir, d));
  return dir;
}
const macsOf = (facts, m) => ({ facts: async () => facts, mac: () => m.mac, send: async () => {}, reach: async () => false, wait: async () => {}, now: () => 0 });

test('this Mac: the block names it, its press runs the Simulator test here, the two pictures come back', async () => {
  const dir = app();
  const m = fakeMac();
  const sheet = makeIosSheet({ gh: fakeGh({ onGitHub: false }).gh, io: { wait: async () => {} }, macs: macsOf({ os: 'darwin', xcode: '27.2', macs: [] }, m) });
  // The run makes its own simulator on the same made-up Mac.
  const v = await sheet.view(dir);
  assert.deepEqual(v.mac, { route: 'here', line: 'This Mac, with Xcode 27.2.', name: 'this Mac' });
  assert.equal(v.press, 'run', 'a press even though GitHub\'s Mac is not ready');
  const started = await sheet.run(dir);
  assert.equal(started.run.state, 'running');
  assert.equal(started.run.job, 'test');
  await sheet.settled();
  const done = await sheet.view(dir);
  assert.equal(done.run.conclusion, 'success', done.run.why);
  assert.equal(done.run.pictures.length, 2);
  assert.match(done.run.pictures[0], /^\/api\/preview\/ios\/file\/\d+\/start\.png$/);
  assert.ok(m.lines().some((l) => l.startsWith('xcrun simctl launch ')));
});

test('a linked Mac that answers is the route; a run on a Mac that a restart cut is said, not followed', async () => {
  const dir = app();
  const facts = { os: 'linux', xcode: null, macs: [{ name: 'macbook', label: 'MacBook', reach: true, wake: [] }] };
  const sheet = makeIosSheet({ gh: fakeGh({ onGitHub: false }).gh, macs: macsOf(facts, fakeMac({ remote: true })) });
  saveRun(dir, { id: 42, job: 'test', runner: 'MacBook', state: 'running', conclusion: null, files: [] });
  const v = await sheet.view(dir);
  assert.deepEqual(v.mac, { route: 'linked', line: 'MacBook (linked) answers: it runs there.', name: 'MacBook' });
  assert.equal(lastRun(dir).conclusion, 'cancelled');
  assert.equal(v.run.why, 'The dashboard restarted while it ran.');
});

test('no Mac: the block is GitHub\'s as before, no Mac line', async () => {
  const sheet = makeIosSheet({ gh: fakeGh().gh, macs: macsOf({ os: 'linux', xcode: null, macs: [] }, fakeMac()) });
  const v = await sheet.view(app());
  assert.equal(v.mac, null);
});
