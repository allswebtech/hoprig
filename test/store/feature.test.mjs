// The dashboard's side of the stores: the three card acts (upload, promote, submit) only from the owner's page or her
// door, a step in the background and one at a time, the look at the reviews that runs only while a release waits, and
// Work's Progress rows that say in review, approved, rejected with the reason. Play is the mock, Apple the fake asc.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { playMock } from './playmock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { storeFeature, REVIEW_EVERY_MS } = await import('../../src/store/feature.mjs');
const { storeUnits, watchLine } = await import('../../src/store/watch.mjs');
const { playClient } = await import('../../src/store/play.mjs');
const { ascEnv } = await import('../../src/store/asc.mjs');
const { readState, writeState } = await import('../../src/store/state.mjs');
const { progress, progressLines } = await import('../../src/work/pulse.mjs');

const PKG = 'com.example.shop';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-storefeat-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (root, rel, text) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const ws = path.join(tmp, 'projects');
const ROOT = path.join(ws, 'phone', 'code', 'shop');
write(ROOT, 'pubspec.yaml', 'name: shop\nversion: 1.4.0+45\n');
write(ROOT, 'store/store.json', JSON.stringify({ android: { package: PKG }, ios: { appId: '1234567890' } }));
write(ROOT, 'store/android/en-US/changelogs/default.txt', 'Faster start.');
write(ROOT, 'build/app/outputs/bundle/release/app-release.aab', `versionCode=45;${'x'.repeat(100)}`);
write(ROOT, 'build/ios/ipa/shop.ipa', 'ipa');

function fakeAsc() {
  const rec = path.join(fs.mkdtempSync(path.join(tmp, 'asc-')), 'release.json');
  fs.copyFileSync(path.join(HERE, 'fixtures', 'asc-7.21.2', 'release.json'), rec);
  return { cmd: [process.execPath, path.join(HERE, 'fakeasc.mjs'), rec], env: ascEnv({ keyId: 'ABCDE12345', issuerId: '0a1b2c3d-0000-4000-8000-000000000001', file: path.join(tmp, 'k.p8') }, { configPath: path.join(tmp, 'none.json') }) };
}

async function setUp(t) {
  const mock = await playMock({ apps: { [PKG]: { uploaded: true } } });
  t.after(() => mock.close());
  let clock = 1_000_000;
  const ctx = { config: () => ({}), readJson: async (req) => req.body, caller: (req) => req.by || 'page', poke() {} };
  const f = storeFeature(ctx, { projectsDir: () => ws, deps: { play: playClient({ token: async () => mock.token, base: mock.url }), asc: fakeAsc() }, now: () => clock, tick: false });
  const call = async (method, url, req = {}) => {
    const r = f.routes.find(([m, re]) => m === method && re.test(url));
    return r[2]({ headers: {}, ...req }, url.match(r[1]));
  };
  return { mock, f, call, tick: (ms) => (clock += ms) };
}

test('the three card acts run only from his page or her door; any other token is refused; the body is checked', async (t) => {
  const { f, call, mock } = await setUp(t);
  await assert.rejects(call('POST', '/api/store/p/shop/upload', { headers: { authorization: 'Bearer something' }, body: {} }), (e) => e.status === 403);
  await assert.rejects(call('POST', '/api/store/p/shop/upload', { by: 'computer', body: {} }), (e) => e.status === 403);
  await assert.rejects(call('POST', '/api/store/p/shop/upload', { body: { track: 'production' } }), (e) => e.status === 400 && /track is one of internal, closed, open/.test(e.message));
  await assert.rejects(call('POST', '/api/store/p/shop/upload', { body: { yes: true } }), (e) => e.status === 400);
  await assert.rejects(call('POST', '/api/store/p/shop/promote', { body: { share: 101 } }), (e) => e.status === 400);
  await assert.rejects(call('POST', '/api/store/p/nothing/submit', { body: {} }), (e) => e.status === 404);
  assert.equal(mock.calls.length, 0);
  const got = await call('POST', '/api/store/p/shop/upload', { by: 'self', body: { stores: ['play'] } });
  assert.deepEqual(got, { started: true, app: 'shop', what: 'upload' });
  await assert.rejects(call('POST', '/api/store/p/shop/promote', { body: { share: 10 } }), (e) => e.status === 409 && /already in a store step \(upload\)/.test(e.message));
  await f.idle();
  assert.equal(readState(ROOT, '1.4.0').play.steps['upload.commit'].state, 'done');
  const view = await call('GET', '/api/store', { by: 'self' });
  assert.deepEqual(view.apps.map((a) => [a.project, a.name, a.last.what, a.last.ok]), [['phone', 'shop', 'upload', true]]);
  assert.deepEqual(view.apps[0].releases[0].play.steps, { 'upload.edit': 'done', 'upload.bundle': 'done', 'upload.track': 'done', 'upload.commit': 'done' });
  await call('POST', '/api/store/p/shop/promote', { body: { share: 10 } });
  await f.idle();
  assert.equal(mock.app(PKG).tracks.production[0].userFraction, 0.1);
  await call('POST', '/api/store/p/shop/upload', { body: { stores: ['apple'] } });
  await f.idle();
  await call('POST', '/api/store/p/shop/submit', { body: {} });
  await f.idle();
  const s = readState(ROOT, '1.4.0');
  assert.equal(s.apple.steps['submit.send'].state, 'done');
  // A step that fails says why on the page, and the state keeps the step as failed.
  write(ROOT, 'store/android/en-US/changelogs/default.txt', 'x'.repeat(600));
  await call('POST', '/api/store/p/shop/upload', { body: { version: '1.4.1', stores: ['play'] } });
  await f.idle();
  const v2 = await call('GET', '/api/store');
  assert.equal(v2.apps[0].last.ok, false);
  assert.match(v2.apps[0].last.said, /the notes are 600 characters, more than the 500 Play takes/);
  assert.deepEqual(readState(ROOT, '1.4.1').play.steps, {}, 'nothing was sent: the texts are checked first');
  write(ROOT, 'store/android/en-US/changelogs/default.txt', 'Faster start.');
});

test('the reviews are looked at only while a release waits, at most every 30 minutes, and Work shows each as a row', async (t) => {
  const { f, mock, tick } = await setUp(t);
  // Play as the first test left it: version code 45 on production, in review.
  mock.app(PKG).tracks.production = [{ versionCodes: ['45'], status: 'inProgress', userFraction: 0.1 }];
  mock.review(PKG, 'production', 'RELEASE_LIFECYCLE_STATE_IN_REVIEW');
  const s = readState(ROOT, '1.4.0');
  assert.equal(s.play.review.state, 'sent');
  assert.equal(await f.lookReviews(), 1);
  assert.equal(await f.lookReviews(), 0, 'not again within the 30 minutes');
  let now = readState(ROOT, '1.4.0');
  assert.equal(now.play.review.state, 'in-review');
  assert.equal(now.apple.review.state, 'in-review');
  mock.review(PKG, 'production', 'RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED');
  tick(REVIEW_EVERY_MS);
  assert.equal(await f.lookReviews(), 1);
  now = readState(ROOT, '1.4.0');
  assert.equal(now.play.review.state, 'approved');
  assert.equal(now.apple.review.state, 'rejected');
  // Nothing waits for a store now (approved and rejected wait for him): the look asks no store.
  const asked = mock.calls.length;
  tick(REVIEW_EVERY_MS);
  assert.equal(await f.lookReviews(), 0);
  assert.equal(mock.calls.length, asked);
  const units = storeUnits(ws);
  assert.deepEqual(units.map((u) => [u.title, u.project, u.state, u.reason]), [
    ['Google Play: shop 1.4.0', 'phone', 'waiting', 'Approved: release it in the store when you want it out'],
    ['App Store: shop 1.4.0', 'phone', 'waiting', 'Rejected: Guideline 2.1: the demo account does not sign in'],
  ]);
  const p = progress({ units, finished: [] });
  assert.deepEqual(p.waiting.map((u) => u.why), ['store', 'store']);
  const lines = progressLines(p).join('\n');
  assert.match(lines, /Waits for you\n {2}Google Play: shop 1\.4\.0 \(phone\): Approved: release it in the store when you want it out\n {2}App Store: shop 1\.4\.0 \(phone\): Rejected: Guideline 2\.1/);
  // Live is done; in review waits; a release never sent is no row.
  now.play.review = { state: 'live', at: new Date().toISOString() };
  now.apple.review = { state: 'in-review', at: new Date().toISOString() };
  writeState(ROOT, now);
  const u2 = storeUnits(ws);
  assert.deepEqual(u2.map((u) => [u.state, u.reason]), [['done', 'Live'], ['waiting', 'In review']]);
  assert.equal(watchLine({ state: 'queued' }), 'Queued for review');
  assert.equal(watchLine({ state: 'rejected' }), 'Rejected');
});
